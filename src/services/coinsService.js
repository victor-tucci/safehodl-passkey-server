import { queuedGet } from './apiQueueService.js';
import { storeCoinPrices } from '../models/tokensModel.js';
import { logger } from '../utils/logger.js';
import { storeCoinMetadata, getCoinsWithIdsFromDB } from '../models/tokensModel.js';

export async function fetchCoinMarkets() {
    try {
        const response = await queuedGet('https://api.coingecko.com/api/v3/coins/markets', {
            params: {
                vs_currency: 'usd',
                order: 'market_cap_desc',
                per_page: 250,
                page: 1,
                sparkline: true, // Fetch chart data in batch
            },
            timeout: 10000
        });

        const prices = response.data.map(coin => {
            const sparkline = coin.sparkline_in_7d?.price || [];
            const pricesArray = sparkline.length > 24 ? sparkline.slice(-24) : sparkline;

            // CoinGecko sends null when it has no 24h change. Store that as NULL
            // so the app can show "no data" instead of a made-up "0.00%".
            const priceChangePct = Number.isFinite(coin.price_change_percentage_24h)
                ? coin.price_change_percentage_24h
                : null;

            return {
                coingecko_id: coin.id,
                name: coin.name,
                token: coin.symbol.toUpperCase(),
                price: coin.current_price || 0,
                image: coin.image,
                market_cap: coin.market_cap || 0,
                volume_24h: coin.total_volume || 0,
                price_change_24h: priceChangePct, // percent (price_change_percentage_24h), or null
                market_cap_change_24h: coin.market_cap_change_percentage_24h || 0,
                chart_data: JSON.stringify(pricesArray)
            };
        });
        // Here you can store the prices in your database if needed
        await storeCoinPrices(prices);
    } catch (error) {
        logger.error('Error fetching coin markets:' + error.message);
    }
}

export async function fetchStableMetadata() {
    try {
        // First get the list of top 250 coins to get their IDs
        const response = await queuedGet('https://api.coingecko.com/api/v3/coins/markets', {
            params: { vs_currency: 'usd', order: 'market_cap_desc', per_page: 250, page: 1, sparkline: false },
            timeout: 10000
        });

        const metadataArray = [];

        // Loop through the 250 coins with robust rate limit handling
        for (const coin of response.data) {
            let success = false;
            let retries = 3; // Max 3 retries per coin

            while (!success && retries > 0) {
                try {
                    const detailRes = await queuedGet(`https://api.coingecko.com/api/v3/coins/${coin.id}?localization=false&tickers=false&market_data=false&community_data=true&developer_data=false&sparkline=false`,
                        {
                            timeout: 10000
                        });
                    const data = detailRes.data;

                    metadataArray.push({
                        symbol: coin.symbol.toUpperCase(),
                        description: data.description?.en || '',
                        website: data.links?.homepage?.[0] || '',
                        twitter: data.links?.twitter_screen_name ? `https://twitter.com/${data.links.twitter_screen_name}` : '',
                        explorer: data.links?.blockchain_site?.[0] || ''
                    });
                    success = true;
                } catch (err) {
                    if (err.response && err.response.status === 429) {
                        logger.warn(`Rate limit hit (429) for ${coin.id}. Waiting 60 seconds before retrying...`);
                        await new Promise(r => setTimeout(r, 60000)); // Wait 60 seconds
                        retries--;
                    } else {
                        logger.error(`Failed metadata for ${coin.id}: ` + err.message);
                        break; // Break the while loop if it's not a rate limit error
                    }
                }
            }
        }

        await storeCoinMetadata(metadataArray);
    } catch (error) {
        logger.error('Error fetching stable metadata: ' + error.message);
    }
}

// Prevent duplicate metadata fetches from queuing multiple RPC jobs.
const inFlightMetadata = new Set();

// The details endpoint triggers this for any coin without metadata. Without a
// cooldown, repeatedly requesting such a coin would keep the (rate-limited,
// shared) CoinGecko queue busy and starve the price cron jobs.
const METADATA_RETRY_COOLDOWN_MS = 10 * 60 * 1000;
const lastMetadataAttempt = new Map();

export async function fetchSingleMetadata(symbol) {
    const upperSymbol = symbol.toUpperCase();

    if (inFlightMetadata.has(upperSymbol)) {
        logger.debug(() => `On-demand metadata for ${upperSymbol} already in flight, skipping`);
        return;
    }
    const lastAttempt = lastMetadataAttempt.get(upperSymbol);
    if (lastAttempt && Date.now() - lastAttempt < METADATA_RETRY_COOLDOWN_MS) return;
    if (lastMetadataAttempt.size > 5000) lastMetadataAttempt.clear();
    lastMetadataAttempt.set(upperSymbol, Date.now());

    inFlightMetadata.add(upperSymbol);

    try {
        // Use the stored CoinGecko ID instead of fetching the full markets list.
        const coins = await getCoinsWithIdsFromDB();
        const coin = coins.find(c => c.symbol.toUpperCase() === upperSymbol);
        if (!coin) {
            logger.warn(`Coin not found for on-demand metadata: ${symbol}`);
            return;
        }
        const detailRes = await queuedGet(
            `https://api.coingecko.com/api/v3/coins/${coin.id}?localization=false&tickers=false&market_data=false&community_data=true&developer_data=false&sparkline=false`,
            { timeout: 10000 }
        );
        const data = detailRes.data;
        const metadata = [{
            symbol: upperSymbol,
            description: data.description?.en || '',
            website: data.links?.homepage?.[0] || '',
            twitter: data.links?.twitter_screen_name ? `https://twitter.com/${data.links.twitter_screen_name}` : '',
            explorer: data.links?.blockchain_site?.[0] || ''
        }];
        await storeCoinMetadata(metadata);
    } catch (error) {
        logger.error(`Error fetching on-demand metadata for ${symbol}: ${error.message}`);
    } finally {
        inFlightMetadata.delete(upperSymbol);
    }
}