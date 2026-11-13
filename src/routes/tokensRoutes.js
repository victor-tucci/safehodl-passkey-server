import express from 'express';
import { logger } from '../utils/logger.js';

import { getGasToken, getSupportedSymbols, getPricesAndLogos, getCoinDetailsEndpoint, getChartData } from '../controllers/tokensController.js';
import { getMylist } from '../utils/getMylist.js';
import { AppError, badRequest, sendError } from '../utils/errors.js';
import { isValidAddress } from '../utils/validators.js';
const router = express.Router();

// Use ETag caching to avoid sending unchanged cron-refreshed data.
const cacheFor = (seconds) => (req, res, next) => {
    res.set('Cache-Control', `public, max-age=${seconds}`);
    next();
};

// Mounted at /api/tokens

// GET /api/tokens/gas/:network
router.get('/gas/:network', cacheFor(3600), getGasToken);

// GET /api/tokens
router.get('/', cacheFor(3600), getSupportedSymbols);

// GET /api/tokens/balances/:address
router.get('/balances/:address', async (req, res) => {
    logger.debug(() => `GET /api/tokens/balances ${req.params.address}`);

    // Balances must never be cached — they change with every transaction.
    res.set('Cache-Control', 'no-store');

    try {
        const address = req.params.address;
        if (!isValidAddress(address)) throw badRequest('Invalid address');

        const { rows, failedChains, totalChains } = await getMylist(address);

        // Every chain failed: an empty list here would be shown to the user
        // as a zero balance, so report the outage instead.
        if (failedChains.length === totalChains) {
            throw new AppError(502, 'Unable to fetch balances right now', { code: 'BALANCE_UPSTREAM_FAILED' });
        }

        // failedChains is additive: rows for those chains are missing, not zero.
        res.status(200).json({ rows, ...(failedChains.length > 0 ? { failedChains } : {}) });
    } catch (error) {
        sendError(res, error, 'GET /api/tokens/balances');
    }
});

// POST /api/tokens/metadata
router.post('/metadata', getPricesAndLogos);

// GET /api/tokens/details/:symbol
// Cache for 5 minutes since prices refresh every 15 minutes.
router.get('/details/:symbol', cacheFor(300), getCoinDetailsEndpoint);

// GET /api/tokens/chart/:symbol
router.get('/chart/:symbol', cacheFor(300), getChartData);

export default router;
