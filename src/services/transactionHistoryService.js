import dotenv from 'dotenv';
dotenv.config();

import { logger } from '../utils/logger.js';

// On-chain transaction history. All Alchemy JSON-RPC access lives here so the
// mobile app only ever talks to this server (see docs/apiDocument.md).

// ALCHEMY_API_KEY is the Notify auth token (X-Alchemy-Token) and is NOT valid
// for RPC, so the RPC key has its own variable; the fallback exists only for
// setups where one app key legitimately serves both.
const getRpcApiKey = () => process.env.ALCHEMY_RPC_API_KEY || process.env.ALCHEMY_API_KEY || '';

// Overridable via env so tests can point at a mock upstream.
const rpcUrl = (network) =>
    (process.env.ALCHEMY_RPC_BASE_URL || 'https://{network}.g.alchemy.com/v2/{key}')
        .replace('{network}', network)
        .replace('{key}', getRpcApiKey());

export const HISTORY_CHAINS = ['ethereum', 'bsc', 'amoy', 'sepolia'];

const CHAIN_CONFIG = {
    // network: Alchemy slug used for the RPC host. legacyNetwork: value stored
    // on each row's `network` field, kept identical to the legacy history
    // values so the UI's network label/currency helpers keep working.
    ethereum: { network: 'eth-sepolia', legacyNetwork: 'sepolia', nativeSymbol: 'ETH', nativeName: 'Ethereum' },
    sepolia: { network: 'eth-sepolia', legacyNetwork: 'sepolia', nativeSymbol: 'ETH', nativeName: 'Ethereum' },
    bsc: { network: 'bnb-testnet', legacyNetwork: 'bsc testnet', nativeSymbol: 'BNB', nativeName: 'Binance' },
    amoy: { network: 'polygon-amoy', legacyNetwork: 'amoy', nativeSymbol: 'POL', nativeName: 'Polygon' },
};

// Chain key (and the app-level network names stored on locally recorded
// transactions) -> Alchemy network slug, used by getTransactionDetail.
const DETAIL_NETWORK = {
    ethereum: 'eth-sepolia',
    sepolia: 'eth-sepolia',
    'eth-sepolia': 'eth-sepolia',
    bsc: 'bnb-testnet',
    'bsc testnet': 'bnb-testnet',
    binance: 'bnb-testnet',
    'bnb-testnet': 'bnb-testnet',
    amoy: 'polygon-amoy',
    polygon: 'polygon-amoy',
    'polygon-amoy': 'polygon-amoy',
};

const TRANSFER_CATEGORIES = ['external', 'erc20'];
// Matches the previous history volume: 100 per direction, two directions per chain.
const MAX_TRANSFERS_PER_DIRECTION = '0x64'; // 100

// Without a timeout a stalled upstream holds the client request open forever.
const RPC_TIMEOUT_MS = 15_000;

const toNumber = (value) => {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value !== '') {
        const parsed = Number(value);
        if (!Number.isNaN(parsed)) return parsed;
        if (value.startsWith('0x')) return Number(value);
    }
    return 0;
};

/**
 * Single JSON-RPC call. Returns `null` instead of throwing so one failing
 * source never discards the others.
 */
const alchemyRpc = async (network, method, params) => {
    try {
        const res = await fetch(rpcUrl(network), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
            signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
        });

        if (!res.ok) {
            const errorData = await res.json().catch(() => ({}));
            logger.error(`Alchemy API Error (${res.status}) ${method}: ${errorData?.error?.message || 'Unknown error'}`);
            return null;
        }

        const json = await res.json();
        if (json?.error) {
            logger.error(`Alchemy RPC Error ${method}: ${json.error.message || json.error}`);
            return null;
        }
        return json?.result ?? null;
    } catch (err) {
        logger.error(`Failed to call Alchemy ${method}: ${err.message}`);
        return null;
    }
};

/**
 * JSON-RPC batch (one HTTP request, array payload). Results are returned in the
 * same order as `calls` by matching the response ids back to the request index.
 */
const alchemyBatch = async (network, calls) => {
    if (calls.length === 0) return [];

    try {
        const res = await fetch(rpcUrl(network), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(calls.map((call, index) => ({ jsonrpc: '2.0', id: index, ...call }))),
            signal: AbortSignal.timeout(RPC_TIMEOUT_MS),
        });

        if (!res.ok) {
            const errorData = await res.json().catch(() => ({}));
            logger.error(`Alchemy Batch Error (${res.status}): ${errorData?.error?.message || 'Unknown error'}`);
            return [];
        }

        const json = await res.json();
        if (!Array.isArray(json)) {
            if (json?.error) logger.error(`Alchemy Batch Error: ${json.error.message || json.error}`);
            return [];
        }

        const ordered = new Array(calls.length).fill(null);
        for (const entry of json) {
            if (entry && typeof entry.id === 'number' && entry.id < calls.length) {
                ordered[entry.id] = entry.error ? null : entry.result;
            }
        }
        return ordered;
    } catch (err) {
        logger.error(`Failed to call Alchemy batch: ${err.message}`);
        return [];
    }
};

const fetchTransfers = async (network, address, direction) => {
    const result = await alchemyRpc(network, 'alchemy_getAssetTransfers', [
        {
            fromBlock: '0x0',
            toBlock: 'latest',
            [direction]: address,
            category: TRANSFER_CATEGORIES,
            maxCount: MAX_TRANSFERS_PER_DIRECTION,
            order: 'desc',
            withMetadata: true,
            excludeZeroValue: false,
        },
    ]);

    return Array.isArray(result?.transfers) ? result.transfers : [];
};

// eth_getBlockByNumber returns an ISO-8601 timestamp on Alchemy's transfer
// metadata but a hex unix timestamp from the block itself; normalise to ISO.
const blockTimestampToIso = (value) => {
    if (/^0x[0-9a-fA-F]+$/.test(value)) {
        const ms = Number(value) * 1000;
        if (!Number.isFinite(ms) || ms <= 0) return null;
        const date = new Date(ms);
        return Number.isNaN(date.getTime()) ? null : date.toISOString();
    }
    return Number.isNaN(Date.parse(value)) ? null : value;
};

// Alchemy omits block timestamps on some networks (bnb-testnet) even with
// withMetadata, so missing ones are resolved with a batched eth_getBlockByNumber.
const resolveTimestamps = async (network, transfers) => {
    const blockNums = [
        ...new Set(
            transfers
                .filter(t => !t?.metadata?.blockTimestamp && t?.blockNum)
                .map(t => t.blockNum)
        ),
    ];
    if (blockNums.length === 0) return;

    const blocks = await alchemyBatch(
        network,
        blockNums.map(blockNum => ({ method: 'eth_getBlockByNumber', params: [blockNum, false] }))
    );

    const timestampByBlock = new Map();
    blockNums.forEach((blockNum, index) => {
        const raw = blocks[index]?.timestamp;
        if (typeof raw !== 'string') return;
        const iso = blockTimestampToIso(raw);
        if (iso) timestampByBlock.set(blockNum, iso);
    });

    for (const transfer of transfers) {
        const iso = timestampByBlock.get(transfer?.blockNum);
        if (iso && !transfer.metadata?.blockTimestamp) {
            transfer.metadata = { ...(transfer.metadata || {}), blockTimestamp: iso };
        }
    }
};

// Alchemy returns `null` asset/decimals for some ERC-20 transfers; metadata is
// fetched only for the contracts that are actually missing something.
const resolveTokenMetadata = async (network, transfers) => {
    const metadataByContract = new Map();

    const contracts = [
        ...new Set(
            transfers
                .filter(t => t?.category === 'erc20' && (!t.asset || t.rawContract?.decimal == null || t.value == null))
                .map(t => t?.rawContract?.address)
                .filter(address => typeof address === 'string' && address !== '')
        ),
    ];
    if (contracts.length === 0) return metadataByContract;

    const results = await alchemyBatch(
        network,
        contracts.map(contract => ({ method: 'alchemy_getTokenMetadata', params: [contract] }))
    );

    contracts.forEach((contract, index) => {
        const result = results[index];
        if (result) metadataByContract.set(contract, result);
    });

    return metadataByContract;
};

// Native transfers previously carried an inline fee; Alchemy's transfers
// endpoint carries no gas data, so fees come from batched receipts instead.
const resolveNativeFees = async (network, transfers) => {
    const feeByHash = new Map();
    const nativeTransfers = transfers.filter(t => t?.category === 'external' && t?.hash);
    if (nativeTransfers.length === 0) return feeByHash;

    const receipts = await alchemyBatch(
        network,
        nativeTransfers.map(t => ({ method: 'eth_getTransactionReceipt', params: [t.hash] }))
    );

    const missingGasPriceIndexes = [];
    nativeTransfers.forEach((transfer, index) => {
        const receipt = receipts[index];
        if (!receipt) return;
        const gasUsed = toNumber(receipt.gasUsed);
        if (receipt.effectiveGasPrice != null) {
            feeByHash.set(transfer.hash, ((gasUsed * toNumber(receipt.effectiveGasPrice)) / 1e18).toFixed(8));
        } else {
            missingGasPriceIndexes.push(index);
        }
    });

    // Pre-EIP-1559 receipts have no effectiveGasPrice; fall back to the tx's gasPrice.
    if (missingGasPriceIndexes.length > 0) {
        const txs = await alchemyBatch(
            network,
            missingGasPriceIndexes.map(index => ({
                method: 'eth_getTransactionByHash',
                params: [nativeTransfers[index].hash],
            }))
        );
        missingGasPriceIndexes.forEach((transferIndex, position) => {
            const receipt = receipts[transferIndex];
            const gasPrice = txs[position]?.gasPrice;
            if (gasPrice == null) return;
            feeByHash.set(
                nativeTransfers[transferIndex].hash,
                ((toNumber(receipt.gasUsed) * toNumber(gasPrice)) / 1e18).toFixed(8)
            );
        });
    }

    return feeByHash;
};

const formatDate = (dateStr) => {
    if (!dateStr) return 'Unknown';
    const txDate = new Date(dateStr);
    const today = new Date();
    if (txDate.toDateString() === today.toDateString()) return 'Today';
    return txDate.toLocaleDateString();
};

const mapTransfer = (transfer, index, chain, config, fromAddress, feeByHash, metadataByContract) => {
    const isNative = transfer.category === 'external';
    const isSent = String(transfer.from || '').toLowerCase() === fromAddress.toLowerCase();
    const blockTimestamp = transfer.metadata?.blockTimestamp;

    let amount = '0';
    let token;
    let tokenName;
    let fee;

    if (isNative) {
        amount = String(transfer.value ?? 0);
        token = config.nativeSymbol;
        tokenName = config.nativeName;
        fee = feeByHash.get(transfer.hash) || '0';
    } else {
        const contractAddress = transfer.rawContract?.address;
        const tokenMetadata = contractAddress ? metadataByContract.get(contractAddress) : undefined;
        const decimals =
            transfer.rawContract?.decimal != null
                ? Number(transfer.rawContract.decimal)
                : tokenMetadata?.decimals ?? null;

        if (transfer.value != null) {
            amount = String(transfer.value);
        } else if (transfer.rawContract?.value != null && decimals != null && !Number.isNaN(decimals)) {
            amount = String(Number(transfer.rawContract.value) / Math.pow(10, decimals));
        }

        token = transfer.asset || tokenMetadata?.symbol || 'TOKEN';
        tokenName = tokenMetadata?.name || transfer.asset || 'TOKEN';
        // ERC-20 transfers never carry a fee; the detail endpoint resolves it on demand.
        fee = 'N/A';
    }

    return {
        id: transfer.hash || `tx-${chain}-${isNative ? 'native' : 'erc20'}-${index}`,
        hash: transfer.hash,
        type: isSent ? 'Sent' : 'Received',
        date: formatDate(blockTimestamp),
        fullDate: blockTimestamp,
        fromTo: isSent ? 'To' : 'From',
        from: transfer.from,
        to: transfer.to ?? '',
        address: isSent ? transfer.to : transfer.from,
        amount,
        fee,
        token,
        tokenName,
        category: isNative ? 'Native' : 'ERC20',
        network: config.legacyNetwork,
        timestamp: blockTimestamp ? new Date(blockTimestamp).getTime() || 0 : 0,
    };
};

export const isSupportedChain = (chain) => Boolean(CHAIN_CONFIG[String(chain || '').toLowerCase()]);
export const isSupportedDetailNetwork = (network) => Boolean(DETAIL_NETWORK[String(network || '').toLowerCase()]);
export const isValidAddress = (address) => /^0x[a-fA-F0-9]{40}$/.test(String(address || ''));
export const isValidTxHash = (hash) => /^0x[a-fA-F0-9]{64}$/.test(String(hash || ''));

export const getTransactions = async (fromAddress, chain = 'ethereum') => {
    const config = CHAIN_CONFIG[String(chain).toLowerCase()];
    if (!config) {
        logger.error(`Unsupported chain: ${chain}`);
        return [];
    }

    logger.debug(() => `Fetching transactions for ${fromAddress} on ${chain}`);

    try {
        // One request per direction: Alchemy filters on fromAddress/toAddress
        // separately, so both sides of the wallet's activity are requested together.
        const [sent, received] = await Promise.all([
            fetchTransfers(config.network, fromAddress, 'fromAddress'),
            fetchTransfers(config.network, fromAddress, 'toAddress'),
        ]);

        // Self transfers match both directions; keep the first occurrence.
        const seenIds = new Set();
        const transfers = [...sent, ...received].filter(transfer => {
            const key = transfer?.uniqueId || `${transfer?.hash}:${transfer?.category}`;
            if (seenIds.has(key)) return false;
            seenIds.add(key);
            return true;
        });

        const [metadataByContract, , feeByHash] = await Promise.all([
            resolveTokenMetadata(config.network, transfers),
            resolveTimestamps(config.network, transfers),
            resolveNativeFees(config.network, transfers),
        ]);

        const nativeCount = transfers.filter(t => t.category === 'external').length;
        const erc20Count = transfers.filter(t => t.category === 'erc20').length;
        logger.debug(() => `Fetched ${nativeCount} native and ${erc20Count} ERC20 txs for ${chain}`);

        // Combine and sort by timestamp descending
        return transfers
            .map((transfer, index) =>
                mapTransfer(transfer, index, String(chain).toLowerCase(), config, fromAddress, feeByHash, metadataByContract)
            )
            .sort((a, b) => b.timestamp - a.timestamp);
    } catch (err) {
        logger.error(`Failed to fetch transactions for chain ${chain}: ${err.message}`);
        return [];
    }
};

/**
 * Fetches several chains in parallel and returns one merged, time-sorted list.
 * The per-chain logic (dedupe within a chain, fee/metadata resolution) is
 * unchanged; this is the fan-out the mobile app used to do itself.
 *
 * Merged rows are de-duplicated with a chain-aware identity of
 * {normalized chain, transaction hash, log ordinal}. The hash alone is not
 * enough: one transaction can contain several Transfer logs (ERC-20), and the
 * same hash can legitimately appear on different chains. Both cases stay
 * separate, while a chain requested twice (e.g. `?chains=ethereum,ethereum`)
 * collapses to a single copy. Response fields, fee mapping and sorting are
 * untouched.
 */
export const getTransactionsForChains = async (fromAddress, chains = ['ethereum', 'bsc', 'amoy']) => {
    const results = await Promise.all(chains.map(chain => getTransactions(fromAddress, chain)));

    const seen = new Set();
    const merged = [];

    for (const rows of results) {
        // Ordinal of each hash within this chain's (already de-duplicated)
        // result, i.e. the closest thing to a log index the mapped row carries.
        const ordinalByHash = new Map();

        for (const row of rows) {
            const hashKey = row.hash || row.id || '';
            const ordinal = ordinalByHash.get(hashKey) || 0;
            ordinalByHash.set(hashKey, ordinal + 1);

            const identity = `${String(row.network || '').trim().toLowerCase()}|${hashKey}|${ordinal}`;
            if (seen.has(identity)) continue;
            seen.add(identity);
            merged.push(row);
        }
    }

    return merged.sort((a, b) => b.timestamp - a.timestamp);
};

export const getTransactionDetail = async (txHash, chain = 'sepolia') => {
    const network = DETAIL_NETWORK[String(chain).toLowerCase()];
    if (!network || !txHash) return null;

    try {
        const [receipt, transaction] = await Promise.all([
            alchemyRpc(network, 'eth_getTransactionReceipt', [txHash]),
            alchemyRpc(network, 'eth_getTransactionByHash', [txHash]),
        ]);

        if (!receipt) return null;

        const receiptGasUsed = toNumber(receipt.gasUsed);
        const gasPrice = toNumber(receipt.effectiveGasPrice ?? transaction?.gasPrice ?? 0);
        const detail = {
            transaction_fee: ((receiptGasUsed * gasPrice) / 1e18).toString(),
            receipt_gas_used: String(receiptGasUsed),
            gas_price: String(gasPrice),
            status: receipt.status,
            blockNumber: receipt.blockNumber,
            hash: receipt.transactionHash ?? txHash,
        };

        logger.debug(() => `Fetched tx detail for ${txHash} on ${chain}`);
        return detail;
    } catch (err) {
        logger.error(`Failed to fetch tx detail for ${txHash}: ${err.message}`);
        return null;
    }
};
