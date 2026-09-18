import { queuedGet } from './apiQueueService.js';
import { logger } from '../utils/logger.js';
import { upsertPriceHistory, getAllPriceHistories } from '../models/priceHistoryModel.js';
import { getCoinsWithIdsFromDB } from '../models/tokensModel.js';

const RANGE_CONFIG = {
    '1D': { days: 1, label: '1D' },
    '1W': { days: 7, label: '1W' },
    '1M': { days: 30, label: '1M' },
    '1Y': { days: 365, label: '1Y' },
    'ALL': { days: 'max', label: 'ALL' },
};

async function getCoinListWithIds() {
    try {
        return await getCoinsWithIdsFromDB();
    } catch (err) {
        logger.error('Failed to get coin list with ids from database: ' + err.message);
        return [];
    }
}

async function fetchMarketChart(coinId, days) {
    const response = await queuedGet(`https://api.coingecko.com/api/v3/coins/${coinId}/market_chart`, {
        params: {
            vs_currency: 'usd',
            days: days,
        },
        timeout: 15000,
    });
    return JSON.stringify(response.data.prices);
}

export async function updatePriceHistoryForRange(rangeType) {
    const config = RANGE_CONFIG[rangeType];
    if (!config) {
        logger.error(`Invalid range type: ${rangeType}`);
        return;
    }

    logger.info(`Starting price history update for ${rangeType}...`);

    try {
        const coins = await getCoinListWithIds();
        logger.info(`Fetched ${coins.length} coins for ${rangeType} update`);

        let successCount = 0;
        let failCount = 0;

        for (let i = 0; i < coins.length; i++) {
            const coin = coins[i];
            try {
                const chartData = await fetchMarketChart(coin.id, config.days);
                await upsertPriceHistory(coin.symbol, rangeType, chartData);
                successCount++;
            } catch (err) {
                logger.error(`Failed ${rangeType} chart for ${coin.id}: ${err.message}`);
                failCount++;
            }

            if ((i + 1) % 25 === 0) {
                logger.info(`Progress ${rangeType}: ${i + 1}/${coins.length} (${successCount} ok, ${failCount} fail)`);
            }
        }

        logger.success(`Completed ${rangeType}: ${successCount} success, ${failCount} failed`);
    } catch (error) {
        logger.error(`Error updating price history for ${rangeType}: ${error.message}`);
    }
}

// Currently unused, but kept for manual/one-off updates if needed
// export async function updateAllPriceHistories() {
//     const ranges = ['1D', '1W', '1M', '1Y', 'ALL'];
//     for (const range of ranges) {
//         await updatePriceHistoryForRange(range);
//     }
// }

export const VALID_RANGES = ['1D', '1W', '1M', '1Y', 'ALL'];

// Optional rangeTypes allows filtering; otherwise, all ranges are returned.
export async function getAllPriceHistoriesWithFallback(symbol, rangeTypes = null) {
    logger.debug(() => `Fetching price histories for ${symbol} with fallback...`);

    const rows = await getAllPriceHistories(symbol, rangeTypes);
    const resultMap = {};
    for (const row of rows) {
        resultMap[row.range_type] = {
            chart_data: row.chart_data,
            updated_at: row.updated_at,
        };
    }

    // for (const range of ranges) {
    //     if (resultMap[range]) continue;
    //     const data = await getPriceHistoryWithFallback(symbol, range);
    //     if (data) {
    //         resultMap[range] = data;
    //     }
    // }

    return resultMap;
}
