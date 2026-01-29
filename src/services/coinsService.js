import axios from 'axios';
import { storeCoinPrices } from '../models/tokensModel.js';
import { logger } from '../utils/logger.js';

export async function fetchCoinMarkets() {
    try {
        const response = await axios.get('https://api.coingecko.com/api/v3/coins/markets', {
            params: {
                vs_currency: 'usd',
                order: 'market_cap_desc',
                per_page: 250,
                page: 1,
                sparkline: false,
            }
        });
        const prices = response.data.map(coin => ({
            name: coin.name,
            token: coin.symbol.toUpperCase(),
            price: coin.current_price,
            image: coin.image
        }));
        logger.success('Fetched coin prices length:' + prices.length);
        // Here you can store the prices in your database if needed
        await storeCoinPrices(prices);
    } catch (error) {
        logger.error('Error fetching coin markets:' + error.message);
    }
}