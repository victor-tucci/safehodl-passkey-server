import { logger } from '../utils/logger.js';
import {
    getTransactionsForChains,
    getTransactionDetail,
    isSupportedChain,
    isSupportedDetailNetwork,
    isValidAddress,
    isValidTxHash,
} from '../services/transactionHistoryService.js';

const MAX_CHAINS_PER_REQUEST = 8;

// `chains=ethereum,bsc,amoy` (preferred) or legacy `chain=ethereum`.
// The legacy `chain` parameter is honoured when `chains` is missing or empty;
// if neither yields a valid chain the request is rejected with a 400.
const parseChains = (query) => {
    const parse = (value) =>
        String(value ?? '').split(',').map(chain => chain.trim()).filter(Boolean);

    const chains = parse(query.chains);
    if (chains.length > 0) {
        return chains;
    }

    return parse(query.chain);
};

// GET /api/transactions/:address?chains=ethereum,bsc,amoy
export const getTransactionsEndpoint = async (req, res) => {
    const { address } = req.params;
    const chains = parseChains(req.query);

    if (!isValidAddress(address)) {
        return res.status(400).json({ message: 'Invalid address' });
    }
    if (chains.length === 0) {
        return res.status(400).json({ message: 'No chains specified' });
    }
    // Each chain costs several upstream RPC calls; cap the fan-out one request can trigger.
    if (chains.length > MAX_CHAINS_PER_REQUEST) {
        return res.status(400).json({ message: `At most ${MAX_CHAINS_PER_REQUEST} chains per request` });
    }

    const unsupported = chains.find(chain => !isSupportedChain(chain));
    if (unsupported) {
        return res.status(400).json({ message: `Unsupported chain: ${unsupported}` });
    }

    try {
        logger.debug(() => `GET /api/transactions ${address} chains=${chains.join(',')}`);

        const transactions = await getTransactionsForChains(address, chains);
        // History changes with every transaction — never cache.
        res.set('Cache-Control', 'no-store');
        res.status(200).json({ transactions });
    } catch (error) {
        logger.error('Error fetching transaction history: ' + error.message);
        res.status(500).json({ message: 'Internal server error' });
    }
};

// GET /api/transactions/detail/:hash?network=sepolia
export const getTransactionDetailEndpoint = async (req, res) => {
    const { hash } = req.params;
    const network = String(req.query.network || 'sepolia');

    if (!isValidTxHash(hash)) {
        return res.status(400).json({ message: 'Invalid transaction hash' });
    }
    if (!isSupportedDetailNetwork(network)) {
        return res.status(400).json({ message: `Unsupported network: ${network}` });
    }

    try {
        logger.debug(() => `GET /api/transactions/detail ${hash} network=${network}`);

        const detail = await getTransactionDetail(hash, network);
        res.set('Cache-Control', 'no-store');
        res.status(200).json({ detail });
    } catch (error) {
        logger.error('Error fetching transaction detail: ' + error.message);
        res.status(500).json({ message: 'Internal server error' });
    }
};
