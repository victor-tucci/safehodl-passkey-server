import Bottleneck from 'bottleneck';
import axios from 'axios';
import { logger } from '../utils/logger.js';
import { retryWithBackoff } from '../utils/retryHelper.js';

// Global CoinGecko request limiter
const limiter = new Bottleneck({
    maxConcurrent: 1, // only 1 request at a time
    minTime: 4000,    // wait 4 sec between requests
});

// Wrapped GET request
export async function queuedGet(url, config = {}) {
    return limiter.schedule(async () => {
        try {
            logger.info(`CoinGecko Request: ${url}`);

            const response = await retryWithBackoff(async () => {
                return axios.get(url, config);
            });

            return response;

        } catch (error) {
            logger.error(`CoinGecko API Error: ${error.message}`);
            throw error;
        }
    });
}