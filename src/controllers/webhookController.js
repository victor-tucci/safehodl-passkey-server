import { processTransactionWebhook } from "../services/transactionService.js";
import { logger } from "../utils/logger.js";

const ALCHEMY_NETWORK_TO_INTERNAL = {
    ETH_SEPOLIA: 'sepolia',
    BNB_TESTNET: 'bsc_testnet',
};

function normalizeAlchemyWebhook(body) {
    if (!body || typeof body !== 'object') return [];

    if (body.type !== 'ADDRESS_ACTIVITY') {
        logger.warn(`[WEBHOOK] Ignored non-ADDRESS_ACTIVITY payload (type=${body?.type})`);
        return [];
    }

    if (!Array.isArray(body.event?.activity)) {
        // Alchemy's dashboard "Send Test Notification" is a reachability ping:
        // state = { "event": { "eventDetails": "<EVENT_DETAILS>" } } with no
        // activity array, so there is nothing to process. It still proves the
        // URL + HMAC work. Real on-chain activity carries event.activity[].
        if (body.event && Object.prototype.hasOwnProperty.call(body.event, 'eventDetails')) {
            logger.info('[WEBHOOK] Alchemy test/ping webhook — URL + signature verified (nothing to process)');
        } else {
            logger.warn('[WEBHOOK] ADDRESS_ACTIVITY payload without event.activity — ignored');
        }
        return [];
    }

    const network = ALCHEMY_NETWORK_TO_INTERNAL[body.event.network];
    if (!network) {
        logger.warn(`[WEBHOOK] Ignored activity on unsupported network: ${body.event.network}`);
        return [];
    }

    const payloads = [];
    let dropped = 0;
    for (const activity of body.event.activity) {
        if (!activity || typeof activity !== 'object' || typeof activity.hash !== 'string') {
            dropped++;
            continue;
        }

        const isNative = activity.category === 'external' || activity.category === 'internal';
        const rawValue = isNative
            ? activity.rawContract?.rawValue ?? activity.rawContract?.value ?? undefined
            : undefined;

        payloads.push({
            transactionHash: activity.hash,
            to: activity.toAddress,
            from: activity.fromAddress,
            network,
            value: rawValue,
            logs: activity.log ? [activity.log] : [],
        });
    }

    if (dropped > 0) {
        logger.warn(`[WEBHOOK] Dropped ${dropped} invalid activity entrie(s)`);
    }
    logger.info(`[WEBHOOK] Normalized ${payloads.length} activity entrie(s) on ${body.event.network}`);
    return payloads;
}

export const alchemyWebhook = async (req, res) => {
    try {
        logger.debug(() => `[WEBHOOK] Raw payload ${JSON.stringify(req.body, null, 2)}`);

        const payloads = normalizeAlchemyWebhook(req.body);

        if (payloads.length === 0) {
            logger.warn('[WEBHOOK] Nothing to process — acknowledged');
            return res.status(200).json({ received: true });
        }

        for (const payload of payloads) {
            await processTransactionWebhook(payload);
        }

        logger.info(`[WEBHOOK] Processed ${payloads.length} payload(s)`);
        return res.status(200).json({ received: true });
    } catch (error) {
        logger.error('[WEBHOOK] Processing failed: ' + (error.stack || error.message));

        // Non-2xx makes Alchemy redeliver; the unique index on notifications
        // keeps the retry from producing duplicate pushes.
        return res.status(500).json({
            success: false,
            message: 'Webhook processing failed'
        });
    }
};