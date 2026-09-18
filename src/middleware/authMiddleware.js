import crypto from 'crypto';
import { logger } from '../utils/logger.js';

// Webhook verification — validates HMAC-SHA256 signature from Alchemy.
// Requires ALCHEMY_WEBHOOK_SECRET in .env. When the secret is unset the
// endpoint is misconfigured, so webhooks are rejected rather than accepted
// unauthenticated (fail closed).
export async function verifyWebhookAuth(req, res, next) {
    const webhookSecret = process.env.ALCHEMY_WEBHOOK_SECRET;

    if (!webhookSecret) {
        logger.error('ALCHEMY_WEBHOOK_SECRET not set — rejecting webhook');
        return res.status(500).json({ message: 'Webhook verification misconfigured' });
    }

    // Alchemy signs the raw request body bytes, not the JSON-parsed object.
    // server.js captures req.rawBody via bodyParser's verify callback.
    const rawBody = req.rawBody;
    if (!Buffer.isBuffer(rawBody)) {
        logger.error('rawBody unavailable — cannot verify webhook');
        return res.status(500).json({ message: 'Webhook verification misconfigured' });
    }

    const signature = req.headers['x-alchemy-signature'];
    if (!signature) {
        return res.status(403).json({ message: 'Missing webhook signature' });
    }

    const expected = crypto
        .createHmac('sha256', webhookSecret)
        .update(rawBody)
        .digest('hex');

    // timingSafeEqual throws if the buffers differ in length, so reject
    // malformed signatures before comparing.
    const received = Buffer.from(signature, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (received.length !== expectedBuf.length) {
        logger.warn('[WEBHOOK] Malformed signature length — webhook rejected');
        return res.status(403).json({ message: 'Invalid webhook signature' });
    }

    if (!crypto.timingSafeEqual(received, expectedBuf)) {
        logger.warn('[WEBHOOK] HMAC signature mismatch — webhook rejected');
        return res.status(403).json({ message: 'Invalid webhook signature' });
    }

    logger.info('[WEBHOOK] HMAC signature verified');
    next();
}
