import rateLimit from 'express-rate-limit';
import { config } from '../config/env.js';

const build = (limit, options = {}) =>
    rateLimit({
        windowMs: config.rateLimit.windowMs,
        limit,
        standardHeaders: 'draft-7',
        legacyHeaders: false,
        message: { message: 'Too many requests, please try again later' },
        ...options,
    });

// Everything under /api except the Alchemy webhook, which is authenticated by
// HMAC and legitimately arrives in bursts from a handful of Alchemy IPs.
export const generalLimiter = build(config.rateLimit.general, {
    skip: (req) => req.path.startsWith('/webhooks/'),
});

// Login / register / challenge: slows credential-id enumeration.
export const authLimiter = build(config.rateLimit.auth);

// Endpoints that write user-supplied rows or fan out to paid upstream APIs.
export const writeLimiter = build(config.rateLimit.write);
