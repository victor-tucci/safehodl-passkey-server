import { updateBnsName, deleteBnsName, findUserByRawId } from '../models/usersModel.js';
import { resolveBnsName } from '../services/bnsService.js';
import { generateEthAddress } from '../utils/ethAddressGenerator.js';
import { AppError, badRequest, sendError } from '../utils/errors.js';
import { isValidRawId, isValidBnsName, isValidAddress, toPubkeyHex } from '../utils/validators.js';
import { logger } from '../utils/logger.js';

// Every failure carries the same shape — { bnsVerified: false, bnsName,
// message, code } — so the app can branch on `code` instead of parsing text.
const bnsFailure = (status, bnsName, message, code) =>
    new AppError(status, message, { code, extra: { bnsVerified: false, bnsName } });

export const validateBnsName = async (req, res) => {
    try {
        const { rawId, bnsName } = req.body ?? {};
        if (!isValidRawId(rawId)) throw badRequest('Invalid credentials');
        if (!isValidBnsName(bnsName)) {
            throw bnsFailure(400, typeof bnsName === 'string' ? bnsName : null, 'Invalid BNS name', 'BNS_NAME_INVALID');
        }

        logger.info(`Updating BNS name for user: ${rawId} with BNS name: ${bnsName}`);

        const user = await findUserByRawId(rawId);
        if (!user) throw badRequest('Invalid credentials');

        // 1. Look the name up. A node outage is not "name not found".
        let bnsData;
        try {
            bnsData = await resolveBnsName(bnsName);
        } catch (error) {
            logger.error(`BNS lookup failed for ${bnsName}: ${error.message}`);
            throw bnsFailure(503, bnsName, 'BNS lookup is temporarily unavailable, please retry', 'BNS_UNAVAILABLE');
        }

        // 2. Name is not registered at all.
        if (bnsData == null) {
            throw bnsFailure(404, bnsName, 'BNS name not found', 'BNS_NOT_FOUND');
        }

        // 3. Name is purchased, but its owner has not set an ETH address on
        //    it yet — nothing to compare against. The user must add their
        //    SafeHodl wallet address to the BNS record first.
        const bnsEthAddress = typeof bnsData.ethAddress === 'string' ? bnsData.ethAddress.trim() : '';
        if (bnsEthAddress === '') {
            throw bnsFailure(
                400, bnsName,
                'This BNS name has no ETH address configured. Add your wallet address to the BNS name and try again',
                'BNS_ETH_ADDRESS_NOT_CONFIGURED'
            );
        }

        // 4. The record holds something that is not an ETH address.
        const normalizedBnsAddress = /^0x/i.test(bnsEthAddress) ? bnsEthAddress : `0x${bnsEthAddress}`;
        if (!isValidAddress(normalizedBnsAddress)) {
            logger.warn(`BNS name ${bnsName} has a malformed ETH address value: ${bnsEthAddress.slice(0, 80)}`);
            throw bnsFailure(400, bnsName, 'The ETH address configured for this BNS name is not valid', 'BNS_ETH_ADDRESS_INVALID');
        }

        // 5. Derive this user's wallet from their passkey public key (RPC call).
        const pubkeyXHex = toPubkeyHex(user.pubkeyX);
        const pubkeyYHex = toPubkeyHex(user.pubkeyY);
        if (!pubkeyXHex || !pubkeyYHex) {
            throw bnsFailure(503, bnsName, 'Unable to verify BNS name right now, please retry', 'WALLET_DERIVATION_UNAVAILABLE');
        }

        let ethAddress;
        try {
            ethAddress = await generateEthAddress(pubkeyXHex, pubkeyYHex);
        } catch (error) {
            logger.error(`Failed to derive ETH address for BNS validation: ${error.message}`);
            throw bnsFailure(503, bnsName, 'Unable to verify BNS name right now, please retry', 'WALLET_DERIVATION_UNAVAILABLE');
        }
        if (!isValidAddress(ethAddress)) {
            logger.error(`Derived wallet address is invalid for rawId=${rawId}: ${ethAddress}`);
            throw bnsFailure(503, bnsName, 'Unable to verify BNS name right now, please retry', 'WALLET_DERIVATION_UNAVAILABLE');
        }

        // 6. The name belongs to someone else's wallet.
        logger.debug(() => `BNS eth address=${normalizedBnsAddress} derived=${ethAddress}`);
        if (normalizedBnsAddress.toLowerCase() !== ethAddress.toLowerCase()) {
            throw bnsFailure(400, bnsName, 'BNS name eth address does not match', 'BNS_ADDRESS_MISMATCH');
        }

        // 7. Save. Zero rows means the user was removed since the check above.
        const affected = await updateBnsName(rawId, bnsName);
        if (affected === 0) throw badRequest('Invalid credentials');

        res.status(200).json({ bnsVerified: true, bnsName: bnsName, message: 'BNS name updated successfully' });
    } catch (error) {
        // Anything unexpected (DB failure etc.) is logged in full and returned
        // as a generic 500 by sendError.
        sendError(res, error, 'validateBnsName');
    }
};

export const removeBnsName = async (req, res) => {
    try {
        const { rawId } = req.body ?? {};
        if (!isValidRawId(rawId)) throw badRequest('Invalid credentials');

        logger.info(`Removing BNS name for user: ${rawId}`);

        const user = await findUserByRawId(rawId);
        if (!user) throw badRequest('Invalid credentials');

        await deleteBnsName(rawId);

        res.status(200).json({ bnsVerified: false, bnsName: null, message: 'BNS name removed successfully' });
    } catch (error) {
        sendError(res, error, 'removeBnsName');
    }
}
