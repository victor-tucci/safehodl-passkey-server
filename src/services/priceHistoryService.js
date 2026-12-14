import { queuedGet } from './apiQueueService.js';
import { logger } from '../utils/logger.js';
import { upsertPriceHistory, getAllPriceHistories, getPriceHistory } from '../models/priceHistoryModel.js';
import {
    getCoinsWithIdsFromDB,
    getWalletCoinsWithIdsFromDB,
    updateVolumeChange24h,
} from '../models/tokensModel.js';
import chains from '../utils/chainList.js';
import { computeVolumeChange24h } from '../utils/volumeChange.js';
import { mergeAllHistory } from '../utils/priceHistoryMerge.js';

const RANGE_CONFIG = {
    '1D': { days: 1, label: '1D' },
    '1W': { days: 7, label: '1W' },
    '1M': { days: 30, label: '1M' },
    '1Y': { days: 365, label: '1Y' },
    // No 'ALL' entry: CoinGecko's public API rejects days=max (>365 days).
    // ALL is built from successive 1Y fetches, see mergeIntoAllHistory().
};

// Charts are only shown for tokens a wallet can hold (native coins + active
// supported_tokens), so only those are fetched: ~1 CoinGecko call per wallet
// token per run instead of one per coin in `tokens` (~250). If that list comes
// back empty or fails, fall back to every coin so charts never go missing.
async function getCoinListWithIds() {
    try {
        const walletCoins = await getWalletCoinsWithIdsFromDB(chains.map(c => c.symbol));
        if (walletCoins.length > 0) return walletCoins;
        logger.warn('No wallet coins matched the tokens table; fetching charts for all coins');
    } catch (err) {
        logger.error('Failed to get wallet coin list, fetching charts for all coins: ' + err.message);
    }
    try {
        return await getCoinsWithIdsFromDB();
    } catch (err) {
        logger.error('Failed to get coin list with ids from database: ' + err.message);
        return [];
    }
}

async function requestMarketChart(coinId, days) {
    const url = `https://api.coingecko.com/api/v3/coins/${coinId}/market_chart`;
    const startedAt = Date.now();
    logger.info('[PriceHistory][CoinGecko] Request ' + JSON.stringify({
        coinId,
        url,
        queryParams: { vs_currency: 'usd', days },
        daysIsMax: String(days).toLowerCase() === 'max',
        requestedAt: new Date(startedAt).toISOString(),
    }));
    try {
        const response = await queuedGet(url, {
            params: {
                vs_currency: 'usd',
                days: days,
            },
            timeout: 15000,
        });

        const responseTimeMs = Date.now() - startedAt;
        const prices = Array.isArray(response?.data?.prices) ? response.data.prices : [];
        const first = prices[0];
        const last = prices[prices.length - 1];
        logger.info('[PriceHistory][CoinGecko] Response ' + JSON.stringify({
            coinId,
            url,
            days,
            status: response?.status,
            statusText: response?.statusText,
            rateLimited: response?.status === 429,
            retryAfter: response?.headers?.['retry-after'] ?? null,
            responseTimeMs,
            bodyKeys: response?.data && typeof response.data === 'object' ? Object.keys(response.data) : null,
            pricePointCount: prices.length,
            firstTimestamp: Array.isArray(first) ? first[0] : null,
            firstTimestampISO: Array.isArray(first) && Number.isFinite(first[0]) ? new Date(first[0]).toISOString() : null,
            lastTimestamp: Array.isArray(last) ? last[0] : null,
            lastTimestampISO: Array.isArray(last) && Number.isFinite(last[0]) ? new Date(last[0]).toISOString() : null,
            firstPrice: Array.isArray(first) ? first[1] : null,
            lastPrice: Array.isArray(last) ? last[1] : null,
        }));

        if (prices.length === 0) {
            logger.warn('[PriceHistory][CoinGecko] Empty prices array ' + JSON.stringify({
                coinId,
                url,
                days,
                status: response?.status,
                responseBodyPreview: JSON.stringify(response?.data ?? null).slice(0, 1000),
            }));
        }

        if (String(days).toLowerCase() === 'max') {
            logger.warn('[PriceHistory][CoinGecko] days=max requested; CoinGecko public API rejects ranges >365 days. ' +
                'ALL history should be built from successive 1Y fetches (see mergeIntoAllHistory).');
        }

        const totalVolumes = Array.isArray(response?.data?.total_volumes) ? response.data.total_volumes : [];
        return { prices, totalVolumes };
    } catch (error) {
        const responseTimeMs = Date.now() - startedAt;
        const status = error?.response?.status;
        const isTimeout = error?.code === 'ECONNABORTED' || error?.code === 'ETIMEDOUT' || /timeout|timed out/i.test(String(error?.message));
        logger.error('[PriceHistory][CoinGecko] Request failed ' + JSON.stringify({
            coinId,
            url,
            days,
            status: status ?? null,
            rateLimited: status === 429,
            retryAfter: error?.response?.headers?.['retry-after'] ?? null,
            isTimeout,
            code: error?.code ?? null,
            responseTimeMs,
            message: error?.message,
            responseBodyPreview: error?.response?.data ? JSON.stringify(error.response.data).slice(0, 1000) : null,
        }));
        throw error;
    }
}

// Price series as a JSON string (the stored chart_data format).
export async function fetchMarketChart(coinId, days) {
    const { prices } = await requestMarketChart(coinId, days);
    return JSON.stringify(prices);
}

// Merge a fresh 1Y series into the stored ALL series so ALL keeps growing
// beyond 365 days. Failures are logged and don't fail the 1Y update.
async function mergeIntoAllHistory(symbol, oneYearJson) {
    try {
        const existing = await getPriceHistory(symbol, 'ALL');
        const existingParsed = existing ? JSON.parse(existing) : [];
        const freshParsed = JSON.parse(oneYearJson);
        const merged = mergeAllHistory(existingParsed, freshParsed);
        const first = merged[0];
        const last = merged[merged.length - 1];
        logger.info('[PriceHistory][ALL] Merge result ' + JSON.stringify({
            symbol,
            existingPointCount: Array.isArray(existingParsed) ? existingParsed.length : 0,
            freshOneYearPointCount: Array.isArray(freshParsed) ? freshParsed.length : 0,
            mergedPointCount: merged.length,
            firstTimestamp: Array.isArray(first) ? first[0] : null,
            firstTimestampISO: Array.isArray(first) && Number.isFinite(first[0]) ? new Date(first[0]).toISOString() : null,
            lastTimestamp: Array.isArray(last) ? last[0] : null,
            lastTimestampISO: Array.isArray(last) && Number.isFinite(last[0]) ? new Date(last[0]).toISOString() : null,
            spanDays: Array.isArray(first) && Array.isArray(last) && Number.isFinite(first[0]) && Number.isFinite(last[0])
                ? Math.round((last[0] - first[0]) / (1000 * 60 * 60 * 24))
                : null,
        }));
        if (merged.length > 0) {
            await upsertPriceHistory(symbol, 'ALL', JSON.stringify(merged));
        } else {
            logger.warn(`[PriceHistory][ALL] Merge produced no points for ${symbol}; existing ALL left unchanged`);
        }
    } catch (err) {
        logger.error(`Failed to merge ALL history for ${symbol}: ${err.message}`);
    }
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
                const { prices, totalVolumes } = await requestMarketChart(coin.id, config.days);
                const chartData = JSON.stringify(prices);
                await upsertPriceHistory(coin.symbol, rangeType, chartData);
                if (rangeType === '1D') {
                    // Same response carries the 24h volume series: no extra API call.
                    // A failure here must not fail the chart update.
                    try {
                        await updateVolumeChange24h(coin.symbol, computeVolumeChange24h(totalVolumes));
                    } catch (err) {
                        logger.error(`Failed to store volume change for ${coin.symbol}: ${err.message}`);
                    }
                }
                if (rangeType === '1Y') {
                    await mergeIntoAllHistory(coin.symbol, chartData);
                }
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
