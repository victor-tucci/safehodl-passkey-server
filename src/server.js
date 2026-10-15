import express from 'express';
import dotenv from 'dotenv';
dotenv.config();

import cors from 'cors';
import compression from 'compression';
import bodyParser from 'body-parser';
import { logger } from './utils/logger.js';

import mobileRoutes from './routes/mobileRoutes.js';
import authRoutes from './routes/authRoutes.js';
import tokensRoutes from './routes/tokensRoutes.js';
import balanceRoutes from './routes/balanceRoutes.js';
import bnsRoutes from './routes/bnsRoutes.js';
import feedbackRoutes from './routes/feedbackRoutes.js';
import webhookRoutes from "./routes/webhookRoutes.js";
import transactionHistoryRoutes from './routes/transactionHistoryRoutes.js';

import { stopCronJobs } from './services/scheduler.js';
import pool from './config/db.js';

const app = express();

app.use(cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
}));

// gzip JSON responses. Chart/metadata payloads are highly repetitive numeric
// data and compress ~66%. Drop this if a reverse proxy already handles gzip.
app.use(compression()); 

// Preserve the raw request body for Alchemy webhook HMAC verification.
// The verify callback runs during JSON parsing, before the body is exposed
// on req.body, so buf holds the exact bytes Alchemy signed.
app.use(bodyParser.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));


// Use mobile routes for passkey association files
app.use('/.well-known', mobileRoutes);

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
app.use('/api/*', (req, res) => {
    res.status(404).json({ message: 'Not found' });
});


//Listen on specified port
const PORT = process.env.PORT || 4000;
const server = app.listen(PORT, () => logger.info(`Server running on port ${PORT}`));

async function gracefulShutdown(signal) {
    try {
        // Stop scheduled jobs first, so nothing new starts
        // querying a pool that is about to close.
        stopCronJobs();

        // Stop accepting new requests
        server.close(async () => {
            try {
                // Close MySQL pool
                await pool.end();
                process.exit(0);
            } catch (dbError) {
                logger.error('Error closing DB pool: ' + dbError.message);
                process.exit(1);
            }
        });
        // Force shutdown timeout safety
        setTimeout(() => {
            logger.error('Forced shutdown due to timeout.');
            process.exit(1);
        }, 10000);

    } catch (error) {
        logger.error('Graceful shutdown failed: ' + error.message);
        process.exit(1);
    }
}

// Global Error Handler
app.use((err, req, res, next) => {
    logger.error('Unhandled Error: ' + err.message);
    res.status(500).json({ message: 'Internal Server Error' });
});

// Process Level Error Handling
process.on('uncaughtException', (error) => {
    logger.error('Uncaught Exception: ' + error.message);
    // A lingering process in an unknown state (e.g. a failed EADDRINUSE bind)
    // silently holds resources and confuses restarts. Exit so the process
    // supervisor/user can bring it back cleanly.
    process.exit(1);
});

process.on('unhandledRejection', (reason, promise) => {
    logger.error('Unhandled Rejection at: ' + promise + ' reason: ' + reason);
});

process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));