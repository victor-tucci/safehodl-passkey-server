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
        logger.warn('Market fetch already running. Skipping...');
        return;
    }

    runningJobs.market = true;

    try {
        logger.info('Starting market fetch...');
        await fetchCoinMarkets();
    } catch (error) {
        logger.error('safeFetchCoinMarkets error: ' + error.message);
    } finally {
        runningJobs.market = false;
    }
}

async function safeFetchMetadata() {
    if (runningJobs.metadata) {
        logger.warn('Metadata fetch already running. Skipping...');
        return;
    }

    runningJobs.metadata = true;

    try {
        logger.info('Starting metadata fetch...');
        await fetchStableMetadata();
    } catch (error) {
        logger.error('safeFetchMetadata error: ' + error.message);
    } finally {
        runningJobs.metadata = false;
    }
}

async function safeUpdatePriceHistory(range) {
    if (runningJobs[range]) {
        logger.warn(`${range} update already running. Skipping...`);
        return;
    }

    runningJobs[range] = true;

    try {
        logger.info(`Starting ${range} price history update...`);
        await updatePriceHistoryForRange(range);
    } catch (error) {
        logger.error(`${range} update error: ` + error.message);
    } finally {
        runningJobs[range] = false;
    }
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

        logger.success('Initial startup sync completed');

    } catch (error) {
        logger.error('Startup initialization error: ' + error.message);
    }
})();

cron.schedule('*/15 * * * *', async () => {
    logger.info('Running cron job: fetching dynamic coin markets...');
    await safeFetchCoinMarkets();
});

cron.schedule('0 0 1 * *', async () => {
    logger.info('Running cron job: monthly metadata fetch...');
    await safeFetchMetadata();
});

cron.schedule('*/15 * * * *', async () => {
    logger.info('Running cron job: updating 1D price history...');
    await safeUpdatePriceHistory('1D');
});

cron.schedule('0 */6 * * *', async () => {
    logger.info('Running cron job: updating 1W price history...');
    await safeUpdatePriceHistory('1W');
});

cron.schedule('0 */12 * * *', async () => {
    logger.info('Running cron job: updating 1M price history...');
    await safeUpdatePriceHistory('1M');
});

cron.schedule('0 2 * * *', async () => {
    logger.info('Running cron job: updating 1Y price history...');
    await safeUpdatePriceHistory('1Y');
});

cron.schedule('0 3 * * 0', async () => {
    logger.info('Running cron job: updating ALL price history...');
    await safeUpdatePriceHistory('ALL');
});
