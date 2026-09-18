import { findUserByRawId, createUser, updateExpoPushToken } from '../models/usersModel.js';
import { syncWalletsToWebhooks } from '../services/alchemySyncService.js';
import { logger } from '../utils/logger.js';

export const register = async (req, res) => {
    try {
        const { name, rawId, X, Y, walletAddress } = req.body;

        if (!name || !rawId || typeof X !== 'string' || typeof Y !== 'string') {
            return res.status(400).json({ message: 'Missing or invalid required fields' });
        }

        const existingUser = await findUserByRawId(rawId);
        if (existingUser) return res.status(400).json({ message: 'User already exists' });

        const cleanX = X.startsWith('0x') ? X.slice(2) : X;
        const cleanY = Y.startsWith('0x') ? Y.slice(2) : Y;
        const pubkeyX = Buffer.from(cleanX, 'hex');
        const pubkeyY = Buffer.from(cleanY, 'hex');

        await createUser(name, rawId, pubkeyX, pubkeyY, walletAddress);

        // Keep the monitored Alchemy webhook(s) in sync with the DB as soon as
        // a wallet exists. Registration still succeeds if this fails — the new
        // address is left with alchemySynced = 0 and the hourly reconciliation
        // cron / next startup pushes it to Alchemy.
        if (walletAddress && typeof walletAddress === 'string') {
            const synced = await syncWalletsToWebhooks([walletAddress]);
            if (synced.length === 1) {
                logger.info(`[ALCHEMY] New wallet ${walletAddress} added to webhook(s) at signup`);
            } else {
                logger.warn(
                    `[ALCHEMY] Wallet ${walletAddress} NOT added to webhook(s) yet — will be retried by reconciliation`
                );
            }
        } else {
            logger.warn(`[ALCHEMY] Registration for rawId=${rawId} had no walletAddress to monitor`);
        }

        res.status(201).json({ message: 'User registered successfully', rawId: rawId });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const login = async (req, res) => {
    try {
        const { rawId } = req.body;
        const user = await findUserByRawId(rawId);
        if (!user) return res.status(400).json({ message: 'Invalid credentials' });

        const pubkeyXHex = "0x" + user.pubkeyX.toString('hex');
        const pubkeyYHex = "0x" + user.pubkeyY.toString('hex');

        logger.info(`Login: rawId=${user.rawId} name=${user.name} pubkeyX=${pubkeyXHex} pubkeyY=${pubkeyYHex} bnsVerified=${user.bnsVerified} walletAddress=${user.walletAddress}`);

        const data = {
            name: user.name,
            bnsVerified: Boolean(user.bnsVerified),
            bnsName: user.bnsName,
            rawId: user.rawId,
            pubkeyX: pubkeyXHex,
            pubkeyY: pubkeyYHex,
            walletAddress: user.walletAddress,
        }

        res.status(200).json({ message: 'Login successful', data });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const registerPushToken = async (req, res) => {
    try {
        const { rawId, expoPushToken } = req.body;

        if (!rawId || !expoPushToken) {
            return res.status(400).json({
                message: "rawId and expoPushToken are required"
            });
        }

        const affected = await updateExpoPushToken(rawId, expoPushToken);

        // Without this, an unknown rawId returned 200 and the client believed
        // it was registered for push while the server had stored nothing.
        if (affected === 0) {
            return res.status(404).json({
                message: "User not found for the supplied rawId"
            });
        }

        return res.status(200).json({
            message: "Push token saved successfully"
        });

    } catch (error) {
        return res.status(500).json({
            message: error.message
        });
    }
};
