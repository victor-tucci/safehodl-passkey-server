import cron from 'node-cron';
import { logger } from '../utils/logger.js';
import { fetchCoinMarkets, fetchStableMetadata } from './coinsService.js';
import { updatePriceHistoryForRange } from './priceHistoryService.js';
import { seedAllFromOneYear } from '../models/priceHistoryModel.js';
import { syncUnsyncedAddressesToWebhooks } from './alchemySyncService.js';
import { backfillWalletAddresses } from './walletBackfillService.js';

const runningJobs = {
    market: false,
    metadata: false,
    alchemy: false,
    '1D': false,
    '1W': false,
    '1M': false,
    '1Y': false,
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

let stopping = false;

export function stopCronJobs() {
    stopping = true;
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
    if (stopping || scheduledTasks.length > 0) return;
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

    // 1Y every 2 AM (also extends the ALL series; ALL has no fetch of its own
    // because CoinGecko's public API rejects days=max)
    register('0 2 * * *', 'safeUpdatePriceHistory(1Y)', () => safeUpdatePriceHistory('1Y'));
}

async function safeSeedAllHistory() {
    try {
        const seeded = await seedAllFromOneYear();
        if (seeded > 0) logger.info(`Seeded ALL price history from 1Y for ${seeded} symbols`);
    } catch (error) {
        logger.error('seedAllFromOneYear error: ' + error.message);
    }
}

/**
 * Background work started by server.js once the DB schema is ready and the
 * HTTP server is listening. Never throws: each step logs its own failure and
 * the next one still runs.
 *
 * Order matters:
 *  1. Alchemy reconciliation + first market fetch — short, and what the API
 *     needs to be useful.
 *  2. Cron jobs. Previously they were only registered after the full backfill
 *     below, which takes hours on CoinGecko's rate limit (250 coins x 4 ranges
 *     at one request per 4s) — so prices and the hourly Alchemy reconciliation
 *     did not refresh for hours after every restart. The per-job runningJobs
 *     guards stop a cron tick from overlapping the backfill of the same job.
 *  3. Metadata and price-history backfill.
 */
export async function startBackgroundJobs() {
    logger.info('Starting initial startup sync...');

    // Fill walletAddress for users that have none, deriving it from their
    // passkey public key. Must run before the Alchemy sync below so the new
    // addresses are pushed to the webhooks in this same startup.
    try {
        await backfillWalletAddresses();
    } catch (error) {
        logger.error('Wallet address back-fill failed: ' + (error.stack || error.message));
    }

    // Bulk-push every existing user wallet into the Alchemy webhook(s)
    // once, then let the hourly cron keep it reconciled. This is the
    // "initial migration" step — new addresses start with alchemySynced=0.
    await safeSyncAlchemyAddresses();

    await safeFetchCoinMarkets();

    // Fill missing ALL rows from stored 1Y data (DB only, no API calls).
    await safeSeedAllHistory();

    startCronJobs();

    // Small delay to avoid API burst
    await new Promise(r => setTimeout(r, 10000).unref());

    const backfill = [
        () => safeFetchMetadata(),
        () => safeUpdatePriceHistory('1D'),
        () => safeUpdatePriceHistory('1W'),
        () => safeUpdatePriceHistory('1M'),
        () => safeUpdatePriceHistory('1Y'),
    ];
    for (const step of backfill) {
        if (stopping) return;
        await step();
    }

    logger.success('Initial startup sync finished');
}
