import express from 'express';
import { getTransactionsEndpoint, getTransactionDetailEndpoint } from '../controllers/transactionHistoryController.js';

const router = express.Router();

// Mounted at /api/transactions

// GET /api/transactions/detail/:hash?network=<network>
router.get('/detail/:hash', getTransactionDetailEndpoint);

// GET /api/transactions/:address?chains=<chain,chain,...>
router.get('/:address', getTransactionsEndpoint);

export default router;
