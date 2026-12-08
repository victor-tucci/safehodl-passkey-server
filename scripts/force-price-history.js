import dotenv from 'dotenv';
dotenv.config();

import pool from '../src/config/db.js';
import { logger } from '../src/utils/logger.js';
import { getCoinsWithIdsFromDB } from '../src/models/tokensModel.js';
import { getPriceHistory, upsertPriceHistory } from '../src/models/priceHistoryModel.js';
import { fetchMarketChart, updatePriceHistoryForRange } from '../src/services/priceHistoryService.js';
import { mergeAllHistory } from '../src/utils/priceHistoryMerge.js';

/*
 * Force-refresh the 1Y range and rebuild ALL from a days=max fetch for every
 * token with a CoinGecko id.
 *
 *   npm run history:force
 *   npm run history:force -- --only=1y
 *   npm run history:force -- --only=all
 *
 * ALL is merged into the existing series, so a days=max response that is
 * capped to 365 days never drops older points already stored.
 */
const onlyArg = process.argv.find((arg) => arg.startsWith('--only='));
const ONLY = onlyArg ? onlyArg.split('=')[1].toLowerCase() : null;
const RUN_1Y = ONLY === null || ONLY === '1y';
const RUN_ALL = ONLY === null || ONLY === 'all';

async function forceAllMax() {
    const coins = await getCoinsWithIdsFromDB();
    logger.info(`ALL(max) refresh started for ${coins.length} coins`);

    let success = 0;
    let failed = 0;
    let skipped = 0;

    for (let i = 0; i < coins.length; i++) {
        const coin = coins[i];
        try {
            const chartJson = await fetchMarketChart(coin.id, 'max');
            const fresh = JSON.parse(chartJson);

            if (!Array.isArray(fresh) || fresh.length === 0) {
                skipped++;
                logger.warn(`ALL(max) returned no points for ${coin.id}; existing ALL left unchanged`);
                continue;
            }

            const existingJson = await getPriceHistory(coin.symbol, 'ALL');
            const existing = existingJson ? JSON.parse(existingJson) : [];
            const merged = mergeAllHistory(existing, fresh);

            if (merged.length === 0) {
                skipped++;
                continue;
            }

            await upsertPriceHistory(coin.symbol, 'ALL', JSON.stringify(merged));
            success++;
            logger.info(`ALL(max) updated ${coin.symbol}: ${merged.length} points`);
        } catch (error) {
            failed++;
            logger.error(`ALL(max) failed for ${coin.id}: ${error.message}`);
        }

        if ((i + 1) % 25 === 0) {
            logger.info(`ALL(max) progress ${i + 1}/${coins.length} (${success} ok, ${failed} fail, ${skipped} skip)`);
        }
    }

    logger.success(`ALL(max) completed: ${success} success, ${failed} failed, ${skipped} skipped`);
}

async function main() {
    if (RUN_1Y) {
        await updatePriceHistoryForRange('1Y');
    }

    if (RUN_ALL) {
        await forceAllMax();
    }

    process.exit(0);
}

main().catch(async (error) => {
    logger.error('Force price history failed: ' + error.message);
    try {
        await pool.end();
    } catch {
        // ignore pool close errors on fatal paths
    }
    process.exit(1);
});
