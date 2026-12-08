import { findUserByRawId, findUserByWalletAddress, createUser, updateExpoPushToken } from '../models/usersModel.js';
import { syncWalletsToWebhooks } from '../services/alchemySyncService.js';
import { issueChallenge, verifyAssertion, issueToken } from '../services/authService.js';
import { generateEthAddress } from '../utils/ethAddressGenerator.js';
import { config } from '../config/env.js';
import { badRequest, unauthorized, unavailable, AppError, sendError } from '../utils/errors.js';
import {
    isValidRawId, isValidName, isValidAddress, isValidExpoPushToken, parsePubkeyCoordinate, toPubkeyHex,
} from '../utils/validators.js';
import { logger } from '../utils/logger.js';

const DUPLICATE_ENTRY = 'ER_DUP_ENTRY';

// The wallet is a counterfactual SafeHodl account derived from the passkey
// public key. Without this check a caller could register someone else's wallet
// address under their own credential and receive that wallet's notifications.
async function assertWalletMatchesPubkey(walletAddress, xHex, yHex) {
    let derived;
    try {
        derived = await generateEthAddress(`0x${xHex}`, `0x${yHex}`);
    } catch (error) {
        logger.error(`[REGISTER] Could not derive wallet address: ${error.message}`);
        throw unavailable('Unable to verify wallet address right now, please retry');
    }
    if (!derived || String(derived).toLowerCase() !== walletAddress.toLowerCase()) {
        logger.warn(`[REGISTER] walletAddress ${walletAddress} does not match derived ${derived}`);
        throw badRequest('walletAddress does not match the passkey public key');
    }
}

// Pushing the wallet to Alchemy must never fail or stall the signup itself:
// one quick attempt here, and the hourly reconciliation retries the rest.
async function syncNewWallet(walletAddress) {
    try {
        const synced = await syncWalletsToWebhooks([walletAddress], {
            retry: { retries: 1, initialDelay: 500 },
        });
        if (synced.length === 1) {
            logger.info(`[ALCHEMY] New wallet ${walletAddress} added to webhook(s) at signup`);
        } else {
            logger.warn(
                `[ALCHEMY] Wallet ${walletAddress} NOT added to webhook(s) yet — will be retried by reconciliation`
            );
        }
    } catch (error) {
        logger.error(`[ALCHEMY] Signup sync failed for ${walletAddress}: ${error.message} — will be retried by reconciliation`);
    }
}

export const register = async (req, res) => {
    try {
        const { name, rawId, X, Y, walletAddress } = req.body ?? {};

        const pubkeyX = parsePubkeyCoordinate(X);
        const pubkeyY = parsePubkeyCoordinate(Y);
        if (!isValidName(name) || !isValidRawId(rawId) || !pubkeyX || !pubkeyY) {
            throw badRequest('Missing or invalid required fields');
        }

        const hasWallet = walletAddress != null && walletAddress !== '';
        if (hasWallet && !isValidAddress(walletAddress)) {
            throw badRequest('Invalid walletAddress');
        }

        const existingUser = await findUserByRawId(rawId);
        if (existingUser) throw badRequest('User already exists');

        if (hasWallet) {
            if (config.verifyWalletOnRegister) {
                await assertWalletMatchesPubkey(walletAddress, pubkeyX.toString('hex'), pubkeyY.toString('hex'));
            }
            if (await findUserByWalletAddress(walletAddress)) {
                throw badRequest('Wallet address already registered');
            }
        }

        try {
            await createUser(name.trim(), rawId, pubkeyX, pubkeyY, hasWallet ? walletAddress : null);
        } catch (error) {
            // Two concurrent registrations can both pass the checks above; the
            // UNIQUE keys (rawId, pubkeyX, pubkeyY) arbitrate.
            if (error?.code === DUPLICATE_ENTRY) throw badRequest('User already exists');
            throw error;
        }

        if (hasWallet) {
            await syncNewWallet(walletAddress);
        } else {
            logger.warn(`[ALCHEMY] Registration for rawId=${rawId} had no walletAddress to monitor`);
        }

        res.status(201).json({ message: 'User registered successfully', rawId: rawId });
    } catch (error) {
        sendError(res, error, 'register');
    }
};

// POST /api/auth/challenge { rawId } -> { challenge, expiresIn }
// A challenge is issued whether or not the rawId exists, so this endpoint
// cannot be used to probe which credential ids are registered.
export const challenge = async (req, res) => {
    try {
        const { rawId } = req.body ?? {};
        if (!isValidRawId(rawId)) throw badRequest('rawId is required');

        res.set('Cache-Control', 'no-store');
        res.status(200).json(issueChallenge(rawId));
    } catch (error) {
        sendError(res, error, 'challenge');
    }
};

export const login = async (req, res) => {
    try {
        const { rawId, assertion } = req.body ?? {};
        if (!isValidRawId(rawId)) throw badRequest('Invalid credentials');

        const user = await findUserByRawId(rawId);
        if (!user) throw badRequest('Invalid credentials');

        // Passkey proof. Optional while AUTH_REQUIRED is off (legacy clients
        // send only rawId); when supplied it is always verified.
        let session = null;
        if (assertion != null) {
            verifyAssertion({ rawId, pubkeyX: user.pubkeyX, pubkeyY: user.pubkeyY, assertion });
            session = issueToken(user);
        } else if (config.auth.required) {
            throw unauthorized('Passkey assertion required', { code: 'ASSERTION_REQUIRED' });
        }

        const pubkeyXHex = toPubkeyHex(user.pubkeyX);
        const pubkeyYHex = toPubkeyHex(user.pubkeyY);
        if (!pubkeyXHex || !pubkeyYHex) {
            logger.error(`[LOGIN] Invalid stored pubkey coordinates for rawId=${user.rawId}`);
            throw unavailable('Unable to complete login right now, please retry');
        }

        logger.info(`Login: rawId=${user.rawId} walletAddress=${user.walletAddress} verified=${Boolean(session)}`);

        const data = {
            name: user.name,
            bnsVerified: Boolean(user.bnsVerified),
            bnsName: user.bnsName,
            rawId: user.rawId,
            pubkeyX: pubkeyXHex,
            pubkeyY: pubkeyYHex,
            walletAddress: user.walletAddress,
        }

        res.set('Cache-Control', 'no-store');
        res.status(200).json({ message: 'Login successful', data, ...(session || {}) });
    } catch (error) {
        sendError(res, error, 'login');
    }
};

export const registerPushToken = async (req, res) => {
    try {
        const { rawId, expoPushToken } = req.body ?? {};

        if (!rawId || !expoPushToken) {
            throw badRequest("rawId and expoPushToken are required");
        }
        if (!isValidRawId(rawId) || !isValidExpoPushToken(expoPushToken)) {
            throw badRequest("Invalid rawId or expoPushToken");
        }

        const affected = await updateExpoPushToken(rawId, expoPushToken);

        // Without this, an unknown rawId returned 200 and the client believed
        // it was registered for push while the server had stored nothing.
        if (affected === 0) {
            throw new AppError(404, "User not found for the supplied rawId");
        }

        return res.status(200).json({
            message: "Push token saved successfully"
        });

    } catch (error) {
        return sendError(res, error, 'registerPushToken');
    }
};
