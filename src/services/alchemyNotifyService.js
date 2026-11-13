import axios from 'axios';
import { logger } from '../utils/logger.js';
import { retryWithBackoff } from '../utils/retryHelper.js';

// Alchemy Notify (webhook) management API. Addresses are managed per webhook,
// and each webhook is scoped to a single network.
// Auth uses the Notify AUTH TOKEN from the Alchemy dashboard (Notify tab →
// "AUTH TOKEN"), sent as the X-Alchemy-Token header — this is NOT the same as
// an app/RPC API key.
// Docs: https://www.alchemy.com/docs/data/webhooks/webhooks-api-endpoints
// Overridable via env so tests can point at a mock upstream.
const ALCHEMY_API_BASE_URL =
    process.env.ALCHEMY_API_BASE_URL || 'https://dashboard.alchemy.com/api';

const API_KEY = process.env.ALCHEMY_API_KEY || '';

const DEFAULT_BATCH_SIZE = Number(process.env.ALCHEMY_SYNC_BATCH_SIZE) || 500;

// One webhook per network you want to monitor. Empty/unset IDs are skipped,
// so you can add webhooks later without touching code.
const NETWORK_WEBHOOKS = {
    sepolia: process.env.ALCHEMY_WEBHOOK_ID_SEPOLIA,
    bsc_testnet: process.env.ALCHEMY_WEBHOOK_ID_BSC_TESTNET,
    bsc_mainnet: process.env.ALCHEMY_WEBHOOK_ID_BSC_MAINNET,
};

export function getConfiguredWebhooks() {
    return Object.entries(NETWORK_WEBHOOKS)
        .filter(([, webhookId]) => typeof webhookId === 'string' && webhookId.length > 0)
        .map(([network, webhookId]) => ({ network, webhookId }));
}

export function isValidEthereumAddress(address) {
    return typeof address === 'string' && /^0x[a-fA-F0-9]{40}$/.test(address);
}

// Lowercase and dedupe addresses before sending. Alchemy accepts either checksummed
// or all-lowercase, and our DB lookups on incoming webhooks are also lowercase.
function cleanAddresses(addresses) {
    const cleaned = [];
    for (const address of addresses || []) {
        const normalized = String(address).trim().toLowerCase();
        if (isValidEthereumAddress(normalized) && !cleaned.includes(normalized)) {
            cleaned.push(normalized);
        }
    }
    return cleaned;
}

async function requestAlchemy(path, { method = 'GET', data, params } = {}) {
    if (!API_KEY) {
        throw new Error(
            'ALCHEMY_API_KEY is not set. Add it to .env to manage Alchemy webhook addresses.'
        );
    }

    const response = await axios({
        url: `${ALCHEMY_API_BASE_URL}${path}`,
        method,
        params,
        data,
        timeout: 15_000,
        headers: {
            'Content-Type': 'application/json',
            'X-Alchemy-Token': API_KEY,
        },
    });

    return response.data;
}

// PATCH — add/remove a subset of addresses without touching the rest of the list.
// Idempotent: re-adding an already-present address is a no-op.
export async function addAddressesToWebhook(webhookId, addresses) {
    const cleaned = cleanAddresses(addresses);
    if (cleaned.length === 0) {
        logger.debug(() => `[ALCHEMY] No valid addresses to add to ${webhookId}`);
        return { addresses_added: [] };
    }

    logger.info(`[ALCHEMY] Adding ${cleaned.length} address(es) to webhook ${webhookId}`);
    return requestAlchemy('/update-webhook-addresses', {
        method: 'PATCH',
        data: {
            webhook_id: webhookId,
            addresses_to_add: cleaned,
            addresses_to_remove: [],
        },
    });
}

// COMMENTED OUT — not used by production. Kept only for manual webhook
// management; see git history / test/alchemySync.test.js for coverage.
//
// export async function removeAddressesFromWebhook(webhookId, addresses) {
//     const cleaned = cleanAddresses(addresses);
//     if (cleaned.length === 0) {
//         logger.debug(() => `[ALCHEMY] No valid addresses to remove from ${webhookId}`);
//         return { addresses_removed: [] };
//     }
//
//     logger.info(`[ALCHEMY] Removing ${cleaned.length} address(es) from webhook ${webhookId}`);
//     return requestAlchemy('/update-webhook-addresses', {
//         method: 'PATCH',
//         data: {
//             webhook_id: webhookId,
//             addresses_to_add: [],
//             addresses_to_remove: cleaned,
//         },
//     });
// }
//
// // PUT — fully replace the webhook's address list with the given set.
// export async function replaceWebhookAddresses(webhookId, addresses) {
//     const cleaned = cleanAddresses(addresses);
//     logger.info(`[ALCHEMY] Replacing address list on webhook ${webhookId} (${cleaned.length} address(es))`);
//     return requestAlchemy('/update-webhook-addresses', {
//         method: 'PUT',
//         data: {
//             webhook_id: webhookId,
//             addresses: cleaned,
//         },
//     });
// }
//
// // Reads the addresses currently bound to a webhook, following pagination.
// // GET /webhook-addresses — paginated via cursors.after / limit / pageKey.
// export async function getWebhookAddresses(webhookId) {
//     const addresses = [];
//     let after = null;
//
//     for (;;) {
//         const result = await requestAlchemy('/webhook-addresses', {
//             // Alchemy caps this endpoint's limit at 100.
//             params: { webhook_id: webhookId, limit: 100, ...(after ? { after } : {}) },
//         });
//
//         const batch = Array.isArray(result?.data) ? result.data : [];
//         for (const entry of batch) {
//             if (isValidEthereumAddress(entry)) addresses.push(String(entry).toLowerCase());
//         }
//
//         const nextAfter = result?.pagination?.cursors?.after;
//         const totalCount = Number(result?.pagination?.total_count || 0);
//         if (!nextAfter || addresses.length >= totalCount) break;
//         after = nextAfter;
//     }
//
//     return addresses;
// }
//
// // POST — programmatically create an ADDRESS_ACTIVITY webhook for a network.
// // Returns the response, which contains `data.id` (use it as ALCHEMY_WEBHOOK_ID_<NETWORK>).
// export async function createAddressActivityWebhook({ network, webhookUrl, addresses = [] }) {
//     logger.info(`[ALCHEMY] Creating ADDRESS_ACTIVITY webhook on ${network}`);
//     return requestAlchemy('/create-webhook', {
//         method: 'POST',
//         data: {
//             network,
//             webhook_type: 'ADDRESS_ACTIVITY',
//             webhook_url: webhookUrl,
//             addresses: cleanAddresses(addresses),
//         },
//     });
// }

// Loops through `addresses` in batches and PATCHes them onto the webhook.
// Returns the number of addresses handed to Alchemy (valid + deduped), so the
// caller can decide what to mark as synced.
export async function syncAddressesToWebhook(webhookId, addresses, options = {}) {
    const {
        batchSize = DEFAULT_BATCH_SIZE,
        betweenBatchDelayMs = 250,
        retry = { retries: 5, initialDelay: 2000, factor: 2, maxDelay: 30000 },
    } = options;
    const cleaned = cleanAddresses(addresses);
    if (cleaned.length === 0) return { webhookId, added: 0 };

    let added = 0;

    for (let i = 0; i < cleaned.length; i += batchSize) {
        const batch = cleaned.slice(i, i + batchSize);

        // 429/5xx are retried with backoff; 4xx errors surface immediately.
        await retryWithBackoff(
            () => addAddressesToWebhook(webhookId, batch),
            retry
        );

        added += batch.length;
        logger.info(`[ALCHEMY] Webhook ${webhookId}: synced ${added}/${cleaned.length}`);

        // Gentle pacing so large migrations don't hammer the API.
        if (i + batchSize < cleaned.length && betweenBatchDelayMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, betweenBatchDelayMs));
        }
    }

    return { webhookId, added };
}