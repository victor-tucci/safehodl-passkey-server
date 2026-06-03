import cron from 'node-cron';
import { logger } from '../utils/logger.js';
import { fetchCoinMarkets, fetchStableMetadata } from './coinsService.js';
import { updatePriceHistoryForRange } from './priceHistoryService.js';
import { ensureDatabaseSchema } from '../models/tokensModel.js';
import { ensurePriceHistorySchema } from '../models/priceHistoryModel.js';
import { ensureFeedbackSchema } from '../models/feedbackModel.js';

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
        logger.warn('safeFetchCoinMarkets skipped — previous run still in progress');
        return;
    }

    runningJobs.market = true;
    const start = Date.now();
    logger.info('safeFetchCoinMarkets started');

    try {
        await fetchCoinMarkets();
    } catch (error) {
        logger.error('safeFetchCoinMarkets error: ' + error.message);
    } finally {
        runningJobs.market = false;
        logger.info('safeFetchCoinMarkets completed in ' + (Date.now() - start) + 'ms');
    }
}

async function safeFetchMetadata() {
    if (runningJobs.metadata) {
        logger.warn('safeFetchMetadata skipped — previous run still in progress');
        return;
    }

    runningJobs.metadata = true;
    const start = Date.now();
    logger.info('safeFetchMetadata started');

    try {
        await fetchStableMetadata();    
    } catch (error) {
        logger.error('safeFetchMetadata error: ' + error.message);
    } finally {
        runningJobs.metadata = false;
        logger.info('safeFetchMetadata completed in ' + (Date.now() - start) + 'ms');
    }
}

async function safeUpdatePriceHistory(range) {
    if (runningJobs[range]) {
        logger.warn(`safeUpdatePriceHistory(${range}) skipped — previous run still in progress`);
        return;
    }

    runningJobs[range] = true;
    const start = Date.now();
    logger.info(`safeUpdatePriceHistory(${range}) started`);

    try {
        await updatePriceHistoryForRange(range);
    } catch (error) {
        logger.error(`${range} update error: ` + error. message);
    } finally {
        runningJobs[range] = false;
        logger.info(`safeUpdatePriceHistory(${range}) completed in ${Date.now() - start}ms`);
    }
}

function startCronJobs() {
    logger.success('Starting cron jobs...');

    // Market prices every 15 minutes
    cron.schedule('*/15 * * * *', async () => {
        await safeFetchCoinMarkets();
    });
    logger.info('Cron registered: safeFetchCoinMarkets — */15 * * * *');

    // Metadata monthly
    cron.schedule('0 0 1 * *', async () => {
        await safeFetchMetadata();
    });
    logger.info('Cron registered: safeFetchMetadata — 0 0 1 * *');

    // 1D every 15 minutes
    cron.schedule('*/15 * * * *', async () => {
        await safeUpdatePriceHistory('1D');
    });
    logger.info('Cron registered: safeUpdatePriceHistory(1D) — */15 * * * *');

    // 1W every 6 hours
    cron.schedule('0 */6 * * *', async () => {
        await safeUpdatePriceHistory('1W');
    });
    logger.info('Cron registered: safeUpdatePriceHistory(1W) — 0 */6 * * *');

    // 1M every 12 hours
    cron.schedule('0 */12 * * *', async () => {
        await safeUpdatePriceHistory('1M');
    });
    logger.info('Cron registered: safeUpdatePriceHistory(1M) — 0 */12 * * *');

    // 1Y every 2 AM
    cron.schedule('0 2 * * *', async () => {
        await safeUpdatePriceHistory('1Y');
    });
    logger.info('Cron registered: safeUpdatePriceHistory(1Y) — 0 2 * * *');

    // ALL every Sunday at 3 AM
    cron.schedule('0 3 * * 0', async () => {
        await safeUpdatePriceHistory('ALL');
    });
    logger.info('Cron registered: safeUpdatePriceHistory(ALL) — 0 3 * * 0');
}

(async () => {
    try {
        logger.info('Starting initial startup sync...');

        await ensureTokensSchema();
        await ensurePriceHistorySchema();
        await ensureFeedbackSchema();

        logger.info('Database schema ensured');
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

