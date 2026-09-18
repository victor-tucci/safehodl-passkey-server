import dotenv from 'dotenv';
dotenv.config();

import { ensureUsersSchema, resetAlchemySynced, getAllWalletAddresses } from '../src/models/usersModel.js';
import { syncUnsyncedAddressesToWebhooks } from '../src/services/alchemySyncService.js';
import { getConfiguredWebhooks } from '../src/services/alchemyNotifyService.js';
import { logger } from '../src/utils/logger.js';

/*
 * Initial bulk migration: pushes every wallet address in the users table into
 * the configured Alchemy Notify webhook(s) in batches, then stamps each row
 * alchemySynced = 1.
 *
 *   npm run sync:alchemy            # push all unsynced addresses
 *   npm run sync:alchemy -- --force # reset flag and re-push everything
 *
 * Idempotent: PATCH re-adds are safe, so re-running is harmless.
 */
const FORCE = process.argv.includes('--force');
const FORCE_ADDR = process.argv.find((arg) => arg.startsWith('--addr='));

async function main() {
    const webhooks = getConfiguredWebhooks();
    if (webhooks.length === 0) {
        logger.warn('No Alchemy webhooks configured. Set ALCHEMY_WEBHOOK_ID_<NETWORK> in .env first.');
        process.exit(1);
    }
    logger.info(`Configured Alchemy webhooks: ${webhooks.map((w) => `${w.network}=${w.webhookId}`).join(', ')}`);

    // Make sure the column used to track synced addresses exists.
    await ensureUsersSchema();

    // --force resets the whole table so everything is re-pushed (use after
    // wiping/recreating a webhook, or when adding a brand-new network).
    if (FORCE) {
        logger.warn('--force: resetting alchemySynced for ALL users before syncing...');
        await resetAlchemySynced(await getAllWalletAddresses());
    }

    if (FORCE_ADDR) {
        const address = FORCE_ADDR.replace('--addr=', '').toLowerCase();
        logger.warn(`--addr: resetting alchemySynced for ${address} before syncing...`);
        await resetAlchemySynced([address]);
    }

    const { attempted, synced } = await syncUnsyncedAddressesToWebhooks();

    logger.info('==== Alchemy webhook sync summary ====');
    logger.success(`Attempted: ${attempted}`);
    logger.success(`Synced:    ${synced}`);
    process.exit(0);
}

main().catch((error) => {
    logger.error('Migration failed: ' + error.message);
    process.exit(1);
});