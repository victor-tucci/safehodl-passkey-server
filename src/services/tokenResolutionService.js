import pool from '../config/db.js';
import { logger } from '../utils/logger.js';

const TRANSFER_EVENT_SIGNATURE =
    '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

const NETWORK_TO_CHAIN = {
    ethereum: 11155111,
    sepolia: 11155111,
    11155111: 11155111,
    binance: 97,
    bsc: 97,
    bsc_testnet: 97,
    97: 97,
};

const CHAIN_SYMBOLS = {
    11155111: 'ETH',
    97: 'BNB',
};

let tokenCache = new Map();
let cacheLoaded = false;

export async function loadTokenCache() {
    try {
        const [rows] = await pool.query(
            'SELECT chain_id, symbol, name, contract_address, decimals FROM supported_tokens WHERE is_active = 1'
        );

        tokenCache.clear();
        for (const row of rows) {
            const key = `${row.chain_id}:${row.contract_address.toLowerCase()}`;
            tokenCache.set(key, {
                symbol: row.symbol,
                name: row.name,
                decimals: row.decimals,
            });
        }

        cacheLoaded = true;
        logger.info(`Token cache loaded: ${rows.length} tokens`);
    } catch (error) {
        logger.error('Failed to load token cache: ' + error.message);
    }
}

export function resolveTokenFromLog(chainId, contractAddress) {
    if (!cacheLoaded) return null;
    const key = `${chainId}:${contractAddress.toLowerCase()}`;
    return tokenCache.get(key) || null;
}

export function getChainId(network) {
    if (!network) return null;
    return NETWORK_TO_CHAIN[network.toLowerCase()] || null;
}

export function getChainSymbol(chainId) {
    return CHAIN_SYMBOLS[chainId] || null;
}

export function isTransferEvent(log) {
    return log && log.topics && log.topics.length >= 3 &&
        log.topics[0] === TRANSFER_EVENT_SIGNATURE;
}

export function decodeTransferLog(log) {
    return {
        from: '0x' + log.topics[1].slice(26),
        to: '0x' + log.topics[2].slice(26),
        value: log.data,
        contractAddress: log.address,
        logIndex: log.logIndex != null ? Number(log.logIndex) : null,
    };
}
