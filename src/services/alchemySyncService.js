import { markAlchemySynced, getUnsyncedWalletAddresses } from '../models/usersModel.js';
import { logger } from '../utils/logger.js';
import {
    getConfiguredWebhooks,
    isValidEthereumAddress,
    syncAddressesToWebhook,
} from './alchemyNotifyService.js';

// Adds the given wallet addresses to EVERY configured network webhook, then
// marks them synced in the DB. Returns the list of addresses that are now
// synced to all configured webhooks ([] when any webhook failed).
export async function syncWalletsToWebhooks(addresses, options = {}) {
    // `retry` overrides the per-request backoff (signup passes a short one so
    // the HTTP response is not held up by a slow or failing Alchemy).
    const { batchSize = 500, betweenBatchDelayMs = 250, retry } = options;
    const webhooks = getConfiguredWebhooks();

    if (webhooks.length === 0) {
        logger.warn(
            '[ALCHEMY] No webhooks configured — add ALCHEMY_WEBHOOK_ID_* to .env. Addresses left unsynced.'
        );
        return [];
    }

    const validAddresses = addresses
        .map((address) => String(address).trim().toLowerCase())
        .filter(isValidEthereumAddress);

    if (validAddresses.length === 0) {
        logger.debug(() => '[ALCHEMY] No valid wallet addresses to sync');
        return [];
    }

    const unique = [...new Set(validAddresses)];
    const synced = [];

    for (let i = 0; i < unique.length; i += batchSize) {
        const batch = unique.slice(i, i + batchSize);
        let batchOk = true;

        // The address must land on every configured webhook (one per network)
        // before we consider the batch synced. Any failure leaves alchemySynced
        // = 0 so the startup/hourly reconciliation retries it.
        for (const webhook of webhooks) {
            try {
                // syncAddressesToWebhook already retries 429/5xx with backoff.
                // Wrapping it in a second retry loop multiplied the attempts
                // (6 x 6) and could block for many minutes on an outage.
                await syncAddressesToWebhook(webhook.webhookId, batch, { betweenBatchDelayMs, retry });
            } catch (error) {
                batchOk = false;
                logger.error(
                    `[ALCHEMY] Failed to sync batch to ${webhook.network} (${webhook.webhookId}): ${error.message}`
                );
                break;
            }
        }

        if (batchOk) {
            await markAlchemySynced(batch);
            synced.push(...batch);
            logger.success(`[ALCHEMY] Synced ${batch.length} address(es) (total ${synced.length}/${unique.length})`);
        } else {
            logger.warn(
                `[ALCHEMY] Batch of ${batch.length} address(es) left unsynced — will be retried later`
            );
        }

        if (i + batchSize < unique.length && betweenBatchDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, betweenBatchDelayMs));
        }
    }

    return synced;
}

// Pulls every DB address that isn't flagged as synced and pushes it to Alchemy.
// Runs at server startup and on the hourly reconciliation cron, so a failed
// add during registration is eventually retried.
export async function syncUnsyncedAddressesToWebhooks(options = {}) {
    const addresses = await getUnsyncedWalletAddresses();

    if (addresses.length === 0) {
        logger.info('[ALCHEMY] No unsynced addresses — nothing to do');
        return { attempted: 0, synced: 0 };
    }

    logger.info(`[ALCHEMY] Starting reconciliation for ${addresses.length} unsynced address(es)`);
    const synced = await syncWalletsToWebhooks(addresses, options);
    logger.info(`[ALCHEMY] Reconciliation done — ${synced.length}/${addresses.length} address(es) synced`);

    return { attempted: addresses.length, synced: synced.length };
}