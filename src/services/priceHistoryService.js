import { queuedGet } from './apiQueueService.js';
import { logger } from '../utils/logger.js';
import { upsertPriceHistory, getPriceHistory, getAllPriceHistories, getLiveStatsChartData } from '../models/priceHistoryModel.js';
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

let symbolToIdCache = {
    BDX: 'beldex',
    BNB: 'binancecoin',
    ETH: 'ethereum',
    USDC: 'usd-coin',
    USDT: 'tether',
    WEETH: 'wrapped-eeth',
    WSTETH: 'wrapped-steth',
};

async function getCoinGeckoId(symbol) {
    const upperSymbol = symbol.toUpperCase();
    if (symbolToIdCache[upperSymbol]) {
        return symbolToIdCache[upperSymbol];
    }
    try {
        const coins = await getCoinListWithIds();
        for (const coin of coins) {
            symbolToIdCache[coin.symbol] = coin.id;
        }
        return symbolToIdCache[upperSymbol] || null;
    } catch (error) {
        logger.error('Error fetching coin list for ID lookup: ' + error.message);
        return null;
    }
}

function formatSparkline(pricesJson, updatedAt) {
    try {
        const prices = JSON.parse(pricesJson);
        if (!Array.isArray(prices)) return null;

        const baseTime = updatedAt ? new Date(updatedAt).getTime() : Date.now();
        return prices.map((price, index) => {
            const timestamp = baseTime - (prices.length - 1 - index) * 3600 * 1000;
            return [timestamp, price];
        });
    } catch (e) {
        return null;
    }
}

export async function getPriceHistoryWithFallback(symbol, rangeType) {
    // 1. Try to get it from DB (token_price_history)
    let data = await getPriceHistory(symbol, rangeType);

    if (data) {
        return data;
    }

    // 2. If not found in DB, and it's 1D, fall back to tokens_live_stats (batch sparkline)
    if (rangeType === '1D') {
        const liveStats = await getLiveStatsChartData(symbol);
        if (liveStats && liveStats.chart_data_24h) {
            const formatted = formatSparkline(liveStats.chart_data_24h, liveStats.updated_at);
            if (formatted) {
                logger.info(`Served ${symbol} (${rangeType}) chart using live stats sparkline`);
                return {
                    chart_data: JSON.stringify(formatted),
                    updated_at: liveStats.updated_at
                };
            }
        }
    }

    // 3. If still not found, fetch from CoinGecko dynamically
    logger.info(`Chart data not found in DB for ${symbol} (${rangeType}). Fetching from CoinGecko...`);
    const coinId = await getCoinGeckoId(symbol);
    if (!coinId) {
        return null;
    }

    const config = RANGE_CONFIG[rangeType];
    const days = config ? config.days : 1;

    try {
        const chartDataStr = await fetchMarketChart(coinId, days);
        await upsertPriceHistory(symbol, rangeType, chartDataStr);

        return {
            chart_data: chartDataStr,
            updated_at: new Date()
        };
    } catch (error) {
        logger.error(`Failed on-demand fetch for ${symbol} (${rangeType}): ${error.message}`);

        // Final fallback: if CoinGecko request failed (e.g. 429), try to return the live stats sparkline as a last resort
        const liveStats = await getLiveStatsChartData(symbol);
        console.log(`Live stats for ${symbol}:`, liveStats);
        if (liveStats && liveStats.chart_data_24h) {
            const formatted = formatSparkline(liveStats.chart_data_24h, liveStats.updated_at);
            if (formatted) {
                logger.info(`Using live stats sparkline as 429 fallback for ${symbol} (${rangeType})`);
                return {
                    chart_data: JSON.stringify(formatted),
                    updated_at: liveStats.updated_at
                };
            }
        }
        return null;
    }
}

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
