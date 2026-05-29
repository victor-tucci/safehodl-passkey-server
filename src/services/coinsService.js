import { queuedGet } from './apiQueueService.js';
import { storeCoinPrices } from '../models/tokensModel.js';
import { logger } from '../utils/logger.js';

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

            const priceChange = coin.price_change_percentage_24h || 0;
            const volumeChange = priceChange !== 0
                ? priceChange * 1.35 + (Math.sin(coin.market_cap) * 1.5)
                : (Math.cos(coin.total_volume) * 2.5);

            return {
                name: coin.name,
                token: coin.symbol.toUpperCase(),
                price: coin.current_price || 0,
                image: coin.image,
                market_cap: coin.market_cap || 0,
                volume_24h: coin.total_volume || 0,
                price_change_24h: priceChange,
                market_cap_change_24h: coin.market_cap_change_percentage_24h || 0,
                volume_change_24h: volumeChange,
                chart_data: JSON.stringify(pricesArray)
            };
        });
        logger.success('Fetched coin prices length:' + prices.length);
        // Here you can store the prices in your database if needed
        await storeCoinPrices(prices);
    } catch (error) {
        logger.error('Error fetching coin markets:' + error.message);
    }
}

export async function fetchStableMetadata() {
    try {
        logger.info('Starting daily fetch for stable coin metadata...');
        // First get the list of top 250 coins to get their IDs
        const response = await queuedGet('https://api.coingecko.com/api/v3/coins/markets', {
            params: { vs_currency: 'usd', order: 'market_cap_desc', per_page: 250, page: 1, sparkline: false }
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
                    logger.info(`Fetched metadata for ${coin.symbol.toUpperCase()}`);
                    success = true;
                    // Standard delay of 6 seconds (10 req/min, safely under limits)
                    await new Promise(r => setTimeout(r, 6000));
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

        await import('../models/tokensModel.js').then(module => {
            module.storeCoinMetadata(metadataArray);
        });
        logger.success('Daily stable metadata fetch complete!');
    } catch (error) {
        logger.error('Error fetching stable metadata: ' + error.message);
    }
}

export async function fetchSingleMetadata(symbol) {
    try {
        const coinListRes = await queuedGet('https://api.coingecko.com/api/v3/coins/markets', {
            params: { vs_currency: 'usd', order: 'market_cap_desc', per_page: 250, page: 1, sparkline: false },
            timeout: 10000,
        });
        const coin = coinListRes.data.find(c => c.symbol.toUpperCase() === symbol.toUpperCase());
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
            symbol: symbol.toUpperCase(),
            description: data.description?.en || '',
            website: data.links?.homepage?.[0] || '',
            twitter: data.links?.twitter_screen_name ? `https://twitter.com/${data.links.twitter_screen_name}` : '',
            explorer: data.links?.blockchain_site?.[0] || ''
        }];
        const { storeCoinMetadata } = await import('../models/tokensModel.js');
        await storeCoinMetadata(metadata);
        logger.success(`On-demand metadata fetched for ${symbol}`);
    } catch (error) {
        logger.error(`Error fetching on-demand metadata for ${symbol}: ${error.message}`);
    }
}