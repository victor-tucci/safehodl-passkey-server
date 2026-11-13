// Must stay first: loads .env before any other module reads process.env.
import { config, validateConfig } from './config/env.js';

import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import { logger } from './utils/logger.js';
import { errorHandler, notFoundHandler } from './utils/errors.js';
import { generalLimiter } from './middleware/rateLimiters.js';

import mobileRoutes from './routes/mobileRoutes.js';
import authRoutes from './routes/authRoutes.js';
import tokensRoutes from './routes/tokensRoutes.js';
import balanceRoutes from './routes/balanceRoutes.js';
import bnsRoutes from './routes/bnsRoutes.js';
import feedbackRoutes from './routes/feedbackRoutes.js';
import webhookRoutes from "./routes/webhookRoutes.js";
import transactionHistoryRoutes from './routes/transactionHistoryRoutes.js';

import { startBackgroundJobs, stopCronJobs } from './services/scheduler.js';
import { loadTokenCache } from './services/tokenResolutionService.js';
import { ensureSchemas } from './config/schema.js';
import pool, { assertDatabaseConnection } from './config/db.js';

const app = express();

app.disable('x-powered-by');
// Needed behind a reverse proxy so req.ip (and therefore rate limiting) sees
// the real client address. Leave unset when clients connect directly.
app.set('trust proxy', config.trustProxy);

// Security response headers (HSTS, nosniff, frame-ancestors, ...).
app.use(helmet());

app.use(cors({
    origin: config.cors.origins.length > 0 ? config.cors.origins : '*',
    methods: ['GET', 'POST'],
    allowedHeaders: ['Content-Type', 'Authorization'],
}));

// gzip JSON responses. Chart/metadata payloads are highly repetitive numeric
// data and compress ~66%. Drop this if a reverse proxy already handles gzip.
app.use(compression());

// Liveness/readiness probe for the process supervisor / load balancer.
app.get('/health', generalLimiter, async (_req, res) => {
    try {
        await pool.query('SELECT 1');
        res.status(200).json({ status: 'ok' });
    } catch {
        res.status(503).json({ status: 'unavailable' });
    }
});

// Preserve the raw request body for Alchemy webhook HMAC verification.
// The verify callback runs during JSON parsing, before the body is exposed
// on req.body, so buf holds the exact bytes Alchemy signed. Webhook batches
// can be large; every other endpoint takes small bodies, so they get a tight
// limit (the second parser is a no-op for requests the first already parsed).
app.use('/api/webhooks', express.json({
    limit: '2mb',
    verify: (req, _res, buf) => { req.rawBody = buf; },
}));
app.use(express.json({ limit: '50kb' }));

// Use mobile routes for passkey association files
app.use('/.well-known', mobileRoutes);

app.use('/api', generalLimiter);

// Login and Register routes
app.use('/api/auth', authRoutes);

// Get gasTokens and symbols and myTokensList and prices,logos
app.use('/api/tokens', tokensRoutes);

// Get wallet balance
app.use('/api/balance', balanceRoutes);

// Get BNS address
app.use('/api/bns-lookup', bnsRoutes);

// Feedback routes
app.use('/api/feedback', feedbackRoutes);

// On-chain transaction history (Alchemy RPC stays server-side)
app.use('/api/transactions', transactionHistoryRoutes);

// Webhook routes
app.use("/api/webhooks", webhookRoutes);

// Handle 404 errors
app.use(notFoundHandler);

// Global error handler — must be registered after every route. Also turns
// malformed / oversized JSON bodies into 400 / 413 instead of a 500.
app.use(errorHandler);

let server;
let shuttingDown = false;

async function gracefulShutdown(signal, exitCode = 0) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received — shutting down`);

    // Force shutdown timeout safety
    setTimeout(() => {
        logger.error('Forced shutdown due to timeout.');
        process.exit(1);
    }, 10000).unref();

    try {
        // Stop scheduled jobs first, so nothing new starts
        // querying a pool that is about to close.
        stopCronJobs();

        // Stop accepting new requests and let in-flight ones finish
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }

        // Close MySQL pool
        await pool.end();
        process.exit(exitCode);
    } catch (error) {
        logger.error('Graceful shutdown failed: ' + error.message);
        process.exit(1);
    }
}

// Startup order: config -> database -> schema -> caches -> listen -> jobs.
// The server only starts accepting requests once it can actually serve them.
async function start() {
    const { errors, warnings } = validateConfig();
    warnings.forEach((warning) => logger.warn(`[CONFIG] ${warning}`));
    if (errors.length > 0) {
        errors.forEach((error) => logger.error(`[CONFIG] ${error}`));
        throw new Error('Invalid configuration — see errors above');
    }

    await assertDatabaseConnection();
    logger.info('Connected to MySQL');

    await ensureSchemas();

    // Token cache for the webhook notification path (logs its own failure;
    // unknown tokens are simply not notified until it loads).
    await loadTokenCache();

    await new Promise((resolve, reject) => {
        server = app.listen(config.port, resolve);
        // e.g. EADDRINUSE — without this handler it surfaces as an uncaughtException.
        server.once('error', reject);
    });
    logger.info(`Server running on port ${config.port}`);

    // Long-running sync/backfill must not delay or break request serving.
    startBackgroundJobs().catch((error) => {
        logger.error('Startup sync error: ' + (error.stack || error.message));
    });
}

// Process Level Error Handling
process.on('uncaughtException', (error) => {
    logger.error('Uncaught Exception: ' + (error.stack || error.message));
    // A lingering process in an unknown state silently holds resources and
    // confuses restarts. Exit so the process supervisor/user can bring it
    // back cleanly.
    process.exit(1);
});

process.on('unhandledRejection', (reason) => {
    logger.error('Unhandled Rejection: ' + (reason?.stack || reason));
});

process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));

start().catch((error) => {
    logger.error('Startup failed: ' + (error.stack || error.message));
    process.exit(1);
});
