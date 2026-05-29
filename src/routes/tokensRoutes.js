import express from 'express';
import { logger } from '../utils/logger.js';

import { getGasToken, getSupportedSymbols, getPricesAndLogos, getCoinDetailsEndpoint, getChartData } from '../controllers/tokensController.js';
import { getMylist } from '../utils/getMylist.js';
const router = express.Router();

// Mounted at /api/tokens

// GET /api/tokens/gas/:network
router.get('/gas/:network', getGasToken);

// GET /api/tokens
router.get('/', getSupportedSymbols);

// GET /api/tokens/balances/:address
router.get('/balances/:address', async (req, res) => {
    try {
        const address = req.params.address;
        // console.log({ address });
        const rows = await getMylist(address);
        res.status(200).json({ rows });
    } catch (error) {
        logger.error('Error fetching my tokens list:' + error.message);
        res.status(500).json({ message: 'Internal server error' });
    }
})

// POST /api/tokens/metadata
router.post('/metadata', getPricesAndLogos);

// GET /api/tokens/details/:symbol
router.get('/details/:symbol', getCoinDetailsEndpoint);

// GET /api/tokens/chart/:symbol?range=1D
router.get('/chart/:symbol', getChartData);

export default router;