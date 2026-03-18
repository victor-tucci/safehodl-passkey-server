import { Alchemy } from 'alchemy-sdk';
import { formatUnits } from 'ethers';

import chains from './chainList.js';
import { logger } from './logger.js';

import { getSymbolsFromDB } from '../models/tokensModel.js';


function isSpamToken(metadata) {
    if (!metadata?.symbol) return true;
    if (metadata.symbol.length > 10) return true;
    if (!metadata.decimals) return true;
    return false;
}

async function fetchBalances(chain, address, availableSymbols) {
    try {
        const alchemy = new Alchemy({ url: chain.url });

        // ✅ Native balance (convert BigNumber → bigint)
        const nativeBalanceBN = await alchemy.core.getBalance(address);
        const nativeBalance = formatUnits(
            nativeBalanceBN.toBigInt(),
            18
        );
        // logger.info(`Native: ${nativeBalance} Symbol: ${chain.symbol}`);

        const result = await alchemy.core.getTokenBalances(address);

        const rows = [];

        rows.push({
            Chain: chain.name,
            Symbol: chain.symbol,
            Balance: +nativeBalance,
            Decimals: 18,
            Contract: '',
        });

        for (const token of result.tokenBalances) {
            if (token.tokenBalance === "0x0") continue;

            const meta = await alchemy.core.getTokenMetadata(
                token.contractAddress
            );

            if (!meta.decimals) continue;

            const decimals = meta?.decimals;

            // token.tokenBalance is hex string → OK
            const balance = Number(
                formatUnits(token.tokenBalance, decimals)
            );

            // ❌ skip zero / dust balances
            if (balance === 0) continue;

            if (isSpamToken(meta)) continue;

            //Check the symbols with available tokens on coinmarketcap or coingecko to avoid spam tokens
            // console.log(`Checking token symbol: ${meta.symbol.toUpperCase()}`);
            // if (!availableSymbols.includes(meta.symbol.toUpperCase())) continue;

            rows.push({
                Chain: chain.name,
                Symbol: meta?.symbol || "Unknown",
                Balance: balance,
                Decimals: decimals,
                Contract: token.contractAddress,
            });
        }

        // logger.info(`${chain.name} — ${rows.length} tokens`);
        return rows;

    } catch (error) {
        logger.error(`Error fetching ${chain.name}:` + error.message);
        return [];
    }
}

export const getMylist = async (address) => {
    const availableSymbols = await getSymbolsFromDB();
    const symbolList = availableSymbols.map(token => token.symbol);
    const rows = [];
    for (const chain of chains) {
        rows.push(...await fetchBalances(chain, address, symbolList));
    }
    return rows;
}