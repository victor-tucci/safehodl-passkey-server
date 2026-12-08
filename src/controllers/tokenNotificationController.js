import { findUserByRawId } from '../models/usersModel.js';
import {
    listMutedTokens,
    muteTokenNotifications,
    unmuteTokenNotifications,
    isTokenNotificationMuted,
    countMutedTokens,
    normalizeTokenAddress,
    MAX_MUTED_TOKENS_PER_USER,
    NATIVE_TOKEN_ADDRESS,
} from '../models/tokenNotificationModel.js';
import { getChainId } from '../services/tokenResolutionService.js';
import { badRequest, AppError, sendError } from '../utils/errors.js';
import { isValidRawId, isValidAddress, isString } from '../utils/validators.js';
import { logger } from '../utils/logger.js';

// Bell on the app's Token Details screen: turns receive notifications for one
// token on or off. Same conventions as the other account endpoints: POST with
// the rawId in the body, protected by authenticate + bindRawIdToToken.

async function requireUser(rawId) {
    if (!rawId) throw badRequest('rawId is required');
    if (!isValidRawId(rawId)) throw badRequest('Invalid rawId');
    const user = await findUserByRawId(rawId);
    if (!user) throw new AppError(404, 'User not found for the supplied rawId');
    return user;
}

// The token is identified the way the app knows it: its network name (the
// same names the webhook flow maps to a chain id) and its contract address,
// empty for the native coin.
function parseToken({ network, tokenAddress }) {
    const chainId = isString(network) ? getChainId(network) : null;
    if (!chainId) throw badRequest('Unsupported network');

    if (tokenAddress == null || tokenAddress === NATIVE_TOKEN_ADDRESS) {
        return { chainId, tokenAddress: NATIVE_TOKEN_ADDRESS };
    }
    if (!isValidAddress(tokenAddress)) throw badRequest('Invalid tokenAddress');
    return { chainId, tokenAddress: normalizeTokenAddress(tokenAddress) };
}

// POST /api/auth/token-notifications  { rawId }
// -> { mutedTokens: [{ chainId, tokenAddress }] }  (every other token is on)
export const getTokenNotificationPreferences = async (req, res) => {
    try {
        const user = await requireUser(req.body?.rawId);
        const mutedTokens = await listMutedTokens(user.id);
        res.set('Cache-Control', 'no-store');
        return res.status(200).json({ mutedTokens });
    } catch (error) {
        return sendError(res, error, 'getTokenNotificationPreferences');
    }
};

// POST /api/auth/token-notification  { rawId, network, tokenAddress, enabled }
// -> { chainId, tokenAddress, enabled }  — the state now stored. Idempotent:
// sending the current state again changes nothing.
export const setTokenNotificationPreference = async (req, res) => {
    try {
        const body = req.body ?? {};
        if (typeof body.enabled !== 'boolean') throw badRequest('enabled must be true or false');
        const { chainId, tokenAddress } = parseToken(body);
        const user = await requireUser(body.rawId);

        if (body.enabled) {
            await unmuteTokenNotifications(user.id, chainId, tokenAddress);
        } else {
            const alreadyMuted = await isTokenNotificationMuted(user.id, chainId, tokenAddress);
            if (!alreadyMuted) {
                if (await countMutedTokens(user.id) >= MAX_MUTED_TOKENS_PER_USER) {
                    throw badRequest('Too many muted tokens', { code: 'MUTED_TOKEN_LIMIT' });
                }
                await muteTokenNotifications(user.id, chainId, tokenAddress);
            }
        }

        logger.info(
            `[NOTIFY] user ${user.id} turned ${body.enabled ? 'on' : 'off'} notifications for ` +
            `chain ${chainId} token ${tokenAddress || 'native'}`
        );
        res.set('Cache-Control', 'no-store');
        return res.status(200).json({ chainId, tokenAddress, enabled: body.enabled });
    } catch (error) {
        return sendError(res, error, 'setTokenNotificationPreference');
    }
};
