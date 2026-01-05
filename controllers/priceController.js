import axios from 'axios';
import { getPricesForTokens, storeCoinPrices } from '../models/priceModel.js';

export const getPrice = async (req, res) => {
    try {
        const { userId, tokens } = req.body;
        const tokenList = tokens.map(token => token.toUpperCase());
        const prices = await getPricesForTokens(tokenList);

        const notFoundTokens = tokenList.filter(token => !prices.some(price => price.symbol === token));
        if (notFoundTokens.length > 0) {
            console.warn('Prices not found for tokens:', notFoundTokens);
        }

        if (!prices) return res.status(400).json({ message: 'No prices found for any tokens' });

        res.status(200).json({ userId:userId, prices: prices, notFoundTokens: notFoundTokens });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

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
        console.log('Fetched coin prices length:', prices.length);
        // Here you can store the prices in your database if needed
        await storeCoinPrices(prices);
    } catch (error) {
        console.error('Error fetching coin markets:', error.message);
    }
}

// export default { getPrice, fetchCoinMarkets };