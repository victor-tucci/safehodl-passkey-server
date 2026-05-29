import express from 'express';
import dotenv from 'dotenv';
dotenv.config();

import cors from 'cors';
import bodyParser from 'body-parser';
import { logger } from './utils/logger.js';

import mobileRoutes from './routes/mobileRoutes.js';
import authRoutes from './routes/authRoutes.js';
import tokensRoutes from './routes/tokensRoutes.js';
import balanceRoutes from './routes/balanceRoutes.js';
import bnsRoutes from './routes/bnsRoutes.js';
import feedbackRoutes from './routes/feedbackRoutes.js';

import './services/scheduler.js';
import pool from './config/db.js';

const app = express();

app.use(cors({
    origin: '*',
    methods: ['GET', 'POST', 'PUT', 'DELETE'],
}));
app.use(bodyParser.json());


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

// Handle 404 errors
app.use('/api/*', (req, res) => {
    res.status(404).json({ message: 'Not found' });
});

// Handle 404
app.use('/api/*', (req, res) => {
    res.status(404).json({ message: 'Not found' });
});



//Listen on specified port
const PORT = process.env.PORT || 4000;
const server = app.listen(PORT, () => logger.info(`Server running on port ${PORT}`));

async function gracefulShutdown(signal) {
    logger.warn(`${signal} received. Starting graceful shutdown...`);
    try {
        // Stop accepting new requests
        server.close(async () => {
            logger.info('HTTP server closed.');
            try {
                // Close MySQL pool
                await pool.end();
                logger.info('Database pool closed.');
                logger.success('Graceful shutdown completed.');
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
    // Ideally, you should restart the process here, but to "not stop" we log it.
});

process.on('unhandledRejection', (reason, promise) => {
    logger.error('Unhandled Rejection at: ' + promise + ' reason: ' + reason);
});

process.on('SIGINT', () => gracefulShutdown('SIGINT'));

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));