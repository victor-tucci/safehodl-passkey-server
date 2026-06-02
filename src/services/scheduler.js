import cron from 'node-cron';
import { logger } from '../utils/logger.js';
import { fetchCoinMarkets, fetchStableMetadata } from './coinsService.js';
import { updatePriceHistoryForRange } from './priceHistoryService.js';

const runningJobs = {
    market: false,
    metadata: false,
    '1D': false,
    '1W': false,
    '1M': false,
    '1Y': false,
    'ALL': false,
};

async function safeFetchCoinMarkets() {
    if (runningJobs.market) {
        return;
    }

    runningJobs.market = true;

    try {
        await fetchCoinMarkets();
    } catch (error) {
        logger.error('safeFetchCoinMarkets error: ' + error.message);
    } finally {
        runningJobs.market = false;
    }
}

async function safeFetchMetadata() {
    if (runningJobs.metadata) {
        return;
    }

    runningJobs.metadata = true;

    try {
        await fetchStableMetadata();
    } catch (error) {
        logger.error('safeFetchMetadata error: ' + error.message);
    } finally {
        runningJobs.metadata = false;
    }
}

async function safeUpdatePriceHistory(range) {
    if (runningJobs[range]) {
        return;
    }

    runningJobs[range] = true;

    try {
        await updatePriceHistoryForRange(range);
    } catch (error) {
        logger.error(`${range} update error: ` + error.message);
    } finally {
        runningJobs[range] = false;
    }
}

function startCronJobs() {
    logger.success('Starting cron jobs...');

    // Market prices every 15 minutes
    cron.schedule('*/15 * * * *', async () => {
        await safeFetchCoinMarkets();
    });

    // Metadata monthly
    cron.schedule('0 0 1 * *', async () => {
        await safeFetchMetadata();
    });

    // 1D every 15 minutes
    cron.schedule('*/15 * * * *', async () => {
        await safeUpdatePriceHistory('1D');
    });

    // 1W every 6 hours
    cron.schedule('0 */6 * * *', async () => {
        await safeUpdatePriceHistory('1W');
    });

    // 1M every 12 hours
    cron.schedule('0 */12 * * *', async () => {
        await safeUpdatePriceHistory('1M');
    });

    // 1Y every 2 AM
    cron.schedule('0 2 * * *', async () => {
        await safeUpdatePriceHistory('1Y');
    });

        // ALL every Sunday at 3 AM
    cron.schedule('0 3 * * 0', async () => {
        await safeUpdatePriceHistory('ALL');
    });
}

(async () => {
    try {
        logger.info('Starting initial startup sync...');

        // Step 1: Fetch market prices first
        await safeFetchCoinMarkets();

        // Step 2: Small delay to avoid API burst
        await new Promise(r => setTimeout(r, 10000));

        // Step 3: Fetch metadata
        await safeFetchMetadata();

        // Step 4: Update histories ONE BY ONE
        await safeUpdatePriceHistory('1D');

        await safeUpdatePriceHistory('1W');

        await safeUpdatePriceHistory('1M');

        await safeUpdatePriceHistory('1Y');

        await safeUpdatePriceHistory('ALL');


         // Start cron jobs ONLY AFTER startup sync finishes
        startCronJobs();

    } catch (error) {
        logger.error('Startup initialization error: ' + error.message);
    }
})();

