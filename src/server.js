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

import { fetchCoinMarkets } from './services/coinsService.js';


// Initialize Express app
const app = express();
app.use(cors({
    origin: '*', // or use '*' to allow all origins
    methods: ['GET', 'POST', 'PUT', 'DELETE'], // specify allowed methods if needed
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


// Handle 404 errors
app.use('/api/*', (req, res) => {
    res.status(404).json({ message: 'Not found' });
});


// Fetch  List of coins from the API
fetchCoinMarkets();

// Fetch every 10 minutes
setInterval(async () => {
    await fetchCoinMarkets();
}, 10 * 60 * 1000); // 10 minutes



// Listen on specified port
const PORT = process.env.PORT || 4000;
app.listen(PORT, () => logger.info(`Server running on port ${PORT}`));