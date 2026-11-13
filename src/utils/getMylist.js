import { Web3 } from 'web3';

import chains, { MULTICALL3_ADDRESS } from "./chainList.js";
import { providers } from './providers.js';
import { logger } from './logger.js';
import { getSupportedTokensByChain } from '../models/supportedTokensModel.js';
import { getTokenBalancesWithMulticall } from "../services/multicallService.js";

async function fetchBalances(chain, address) {

    logger.debug(`fetchBalances() -> ${chain.name}`);

    if (!Web3.utils.isAddress(address)) {
        throw new Error("Invalid wallet address");
    }

    try {
        const web3 = providers[chain.name];

        // The native balance RPC and the supported-token DB lookup are
        // independent; running them in sequence added a full round trip.
        const [nativeBalance, supportedTokens] = await Promise.all([
            web3.eth.getBalance(address),
            getSupportedTokensByChain(chain.chainId),
        ]);

        const rows = [];

        rows.push({
            Chain: chain.name,
            Symbol: chain.symbol,
            Balance: Number(web3.utils.fromWei(nativeBalance, 'ether')),
            Decimals: 18,
            Contract: '',
        });

        logger.debug(() => `nativeBalance: ${nativeBalance} formatted: ${Number(web3.utils.fromWei(nativeBalance, 'ether'))}`);
        logger.debug(() => `Supported tokens for ${chain.name}: ${supportedTokens.map(t => t.symbol).join(', ')}`);

        const validTokens = supportedTokens.filter(token => {
            const addr = token.contract_address.toLowerCase();
            if (!Web3.utils.isAddress(addr)) {
                logger.warn({
                    operation: 'fetchBalances',
                    chain: chain.name,
                    token: token.symbol,
                    contract: token.contract_address,
                    error: 'invalid contract address',
                });
                return false;
            }
            token.contract_address = addr;
            return true;
        });

        const results = await getTokenBalancesWithMulticall(web3, MULTICALL3_ADDRESS, address, validTokens);

        for (const result of results) {

            const { token, balance } = result;
            

            logger.debug(() => `Token: ${token.symbol}, Balance: ${balance}`);

            if (balance == 0) continue;

            const decimals = token.decimals || 18;
            const formatted =
                Number(balance) / (10 ** Number(decimals));

            if (formatted === 0) continue;

            rows.push({
                Chain: chain.name,
                Symbol: token.symbol,
                Balance: formatted,
                Decimals: decimals,
                Contract: token.contract_address,
            });
        }

        return rows;
    } catch (error) {
        logger.error(JSON.stringify({
            operation: 'fetchBalances',
            chain: chain.name,
            wallet: address,
            error: error.message,
            code: error.code,
        }));
        logger.debug(() => `Full error: ${error.stack || error}`);
        // Rethrow: returning [] here made an RPC outage indistinguishable
        // from an empty wallet. getMylist reports the chain as failed.
        throw error;
    }
}

// Rapid duplicate requests for the same wallet each spawned independent
// Infura/multicall calls (e.g. when the app polls and the user re-opens a
// screen). Coalesce concurrent lookups and reuse a short-lived result so a
// burst of taps collapses into a single RPC run.
const BALANCE_CACHE_TTL_MS = 3000;
const balanceCache = new Map();
const inFlightBalances = new Map();

const MAX_CACHED_WALLETS = 5000;

// Returns { rows, failedChains, totalChains }. `failedChains` lists the chains
// whose lookup failed (their rows are absent, not zero).
export const getMylist = async (address) => {
    if (!address || typeof address !== 'string') {
        return { rows: [], failedChains: [], totalChains: chains.length };
    }
    const key = address.toLowerCase();

    const cached = balanceCache.get(key);
    if (cached && Date.now() - cached.at < BALANCE_CACHE_TTL_MS) {
        return cached.result;
    }

    if (inFlightBalances.has(key)) {
        return inFlightBalances.get(key);
    }

    const promise = (async () => {
        logger.debug(() => `getMylist() called for ${address}`);

        const results = await Promise.allSettled(
            chains.map(chain => fetchBalances(chain, address))
        );
        const rows = results
            .filter(r => r.status === 'fulfilled')
            .map(r => r.value)
            .flat();
        const failedChains = chains
            .filter((_, index) => results[index].status === 'rejected')
            .map(chain => chain.name);

        const result = { rows, failedChains, totalChains: chains.length };

        // Only complete results are cached, so a transient RPC failure is
        // retried on the next request instead of being served for the TTL.
        if (failedChains.length === 0) {
            // Entries are only read while fresh; drop stale ones so the map
            // cannot grow with every address ever queried.
            if (balanceCache.size >= MAX_CACHED_WALLETS) {
                const now = Date.now();
                for (const [cachedKey, entry] of balanceCache) {
                    if (now - entry.at >= BALANCE_CACHE_TTL_MS) balanceCache.delete(cachedKey);
                }
                if (balanceCache.size >= MAX_CACHED_WALLETS) balanceCache.clear();
            }
            balanceCache.set(key, { result, at: Date.now() });
        }
        return result;
    })();
    inFlightBalances.set(key, promise);
    try {
        return await promise;
    } finally {
        inFlightBalances.delete(key);
    }
}
