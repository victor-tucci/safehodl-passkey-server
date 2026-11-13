import crypto from 'crypto';
import { config } from '../config/env.js';
import { verifyToken } from '../services/authService.js';
import { sendError, unauthorized, forbidden } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

// Webhook verification — validates the HMAC-SHA256 signature from Alchemy.
// Requires ALCHEMY_WEBHOOK_SECRET in .env. Every Alchemy webhook has its own
// signing key, so with one webhook per network the variable may hold several
// comma-separated keys; a request is accepted when any of them matches. When
// no secret is set the endpoint is misconfigured, so webhooks are rejected
// rather than accepted unauthenticated (fail closed).
export async function verifyWebhookAuth(req, res, next) {
    // Read at request time so a secret set after module load (tests) is seen.
    const secrets = String(process.env.ALCHEMY_WEBHOOK_SECRET || '')
        .split(',').map((secret) => secret.trim()).filter(Boolean);

    if (secrets.length === 0) {
        logger.error('ALCHEMY_WEBHOOK_SECRET not set — rejecting webhook');
        return res.status(500).json({ message: 'Webhook verification misconfigured' });
    }

    // Alchemy signs the raw request body bytes, not the JSON-parsed object.
    // server.js captures req.rawBody via the JSON parser's verify callback.
    const rawBody = req.rawBody;
    if (!Buffer.isBuffer(rawBody)) {
        logger.error('rawBody unavailable — cannot verify webhook');
        return res.status(500).json({ message: 'Webhook verification misconfigured' });
    }

    const signature = req.headers['x-alchemy-signature'];
    if (typeof signature !== 'string' || signature === '') {
        return res.status(403).json({ message: 'Missing webhook signature' });
    }

    const received = Buffer.from(signature, 'utf8');
    let matched = false;
    for (const secret of secrets) {
        const expected = Buffer.from(
            crypto.createHmac('sha256', secret).update(rawBody).digest('hex'),
            'utf8'
        );
        // timingSafeEqual throws if the buffers differ in length. No early
        // exit, so timing does not reveal which key matched.
        if (received.length === expected.length && crypto.timingSafeEqual(received, expected)) {
            matched = true;
        }
    }

    if (!matched) {
        logger.warn('[WEBHOOK] HMAC signature mismatch — webhook rejected');
        return res.status(403).json({ message: 'Invalid webhook signature' });
    }

    logger.debug('[WEBHOOK] HMAC signature verified');
    next();
}

// Bearer-token authentication for account endpoints.
//  - A token that is present must be valid (401 otherwise), in every mode.
//  - A missing token is tolerated only while AUTH_REQUIRED is off, so the
//    current mobile build keeps working until it is updated.
export function authenticate(req, res, next) {
    try {
        const header = req.headers.authorization;
        if (typeof header === 'string' && header !== '') {
            const [scheme, token] = header.split(' ');
            if (!/^Bearer$/i.test(scheme) || !token) throw unauthorized('Malformed Authorization header');
            req.auth = verifyToken(token);
            return next();
        }
        if (config.auth.required) {
            throw unauthorized('Authentication required', { code: 'AUTH_REQUIRED' });
        }
        return next();
    } catch (error) {
        return sendError(res, error, 'authenticate');
    }
}

// The rawId in the body must be the one the token was issued for — a logged-in
// user must not be able to act on someone else's account.
export function bindRawIdToToken(req, res, next) {
    if (!req.auth) return next();
    if (req.body == null || typeof req.body !== 'object') req.body = {};
    if (req.body.rawId == null) {
        req.body.rawId = req.auth.rawId;
        return next();
    }
    if (req.body.rawId !== req.auth.rawId) {
        return sendError(res, forbidden('Token does not belong to this user'), 'bindRawIdToToken');
    }
    return next();
}
