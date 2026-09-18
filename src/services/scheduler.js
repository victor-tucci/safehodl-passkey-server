import cron from 'node-cron';
import { logger } from '../utils/logger.js';
import { fetchCoinMarkets, fetchStableMetadata } from './coinsService.js';
import { updatePriceHistoryForRange } from './priceHistoryService.js';
import { ensureTokensSchema } from '../models/tokensModel.js';
import { ensurePriceHistorySchema } from '../models/priceHistoryModel.js';
import { ensureFeedbackSchema } from '../models/feedbackModel.js';
import { ensureNotificationSchema } from '../models/notificationModel.js';
import { ensureUsersSchema } from '../models/usersModel.js';
import { loadTokenCache } from './tokenResolutionService.js';
import { syncUnsyncedAddressesToWebhooks } from './alchemySyncService.js';

const runningJobs = {
    market: false,
    metadata: false,
    alchemy: false,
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

async function safeSyncAlchemyAddresses() {
    if (runningJobs.alchemy) {
        logger.warn('syncAlchemyAddresses skipped — previous run still in progress');
        return;
    }

    runningJobs.alchemy = true;
    const start = Date.now();
    logger.info('syncAlchemyAddresses started');

    try {
        await syncUnsyncedAddressesToWebhooks();
    } catch (error) {
        logger.error('syncAlchemyAddresses error: ' + error.message);
    } finally {
        runningJobs.alchemy = false;
        logger.info('syncAlchemyAddresses completed in ' + (Date.now() - start) + 'ms');
    }
}

// Track jobs so graceful shutdown can stop them before closing the DB pool.
const scheduledTasks = [];

function register(expression, label, job) {
    scheduledTasks.push(cron.schedule(expression, job));
    logger.info(`Cron registered: ${label} — ${expression}`);
}

export function stopCronJobs() {
    for (const task of scheduledTasks) {
        try {
            task.stop();
        } catch (error) {
            logger.error('Failed to stop cron task: ' + error.message);
        }
    }
    scheduledTasks.length = 0;
}

function startCronJobs() {
    logger.success('Starting cron jobs...');

    // Market prices every 15 minutes
    register('*/15 * * * *', 'safeFetchCoinMarkets', () => safeFetchCoinMarkets());

    // Reconcile addresses against Alchemy webhooks hourly (self-heals any
    // failed signup-time add).
    register('0 * * * *', 'syncAlchemyAddresses', () => safeSyncAlchemyAddresses());

    // Metadata monthly
    register('0 0 1 * *', 'safeFetchMetadata', () => safeFetchMetadata());

    // 1D every 15 minutes
    register('*/15 * * * *', 'safeUpdatePriceHistory(1D)', () => safeUpdatePriceHistory('1D'));

    // 1W every 6 hours
    register('0 */6 * * *', 'safeUpdatePriceHistory(1W)', () => safeUpdatePriceHistory('1W'));

    // 1M every 12 hours
    register('0 */12 * * *', 'safeUpdatePriceHistory(1M)', () => safeUpdatePriceHistory('1M'));

    // 1Y every 2 AM
    register('0 2 * * *', 'safeUpdatePriceHistory(1Y)', () => safeUpdatePriceHistory('1Y'));

    // ALL every Sunday at 3 AM
    register('0 3 * * 0', 'safeUpdatePriceHistory(ALL)', () => safeUpdatePriceHistory('ALL'));
}

(async () => {
    try {
        logger.info('Starting initial startup sync...');

        await ensureTokensSchema();
        await ensurePriceHistorySchema();
        await ensureFeedbackSchema();
        await ensureNotificationSchema();
        await ensureUsersSchema();

        logger.info('Database schema ensured');

        // Load token cache for notification service
        await loadTokenCache();

        // Bulk-push every existing user wallet into the Alchemy webhook(s)
        // once, then let the hourly cron keep it reconciled. This is the
        // "initial migration" step — new addresses start with alchemySynced=0.
        await safeSyncAlchemyAddresses();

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

