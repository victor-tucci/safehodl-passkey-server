import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import bodyParser from 'body-parser';
import authRoutes from './routes/authRoutes.js';
import priceRoutes from './routes/priceRoutes.js';
import mobileRoutes from './routes/mobileRoutes.js';
import chainListRoutes from './routes/chainListRoutes.js';
import beldexCallbackRouter from './routes/beldexCallback.js';
import gastokenRoutes from './routes/gastokenRoutes.js';
import { fetchCoinMarkets } from './controllers/priceController.js';

dotenv.config();

const app = express();
app.use(cors({    
    origin: '*', // or use '*' to allow all origins
    methods: ['GET', 'POST', 'PUT', 'DELETE'], // specify allowed methods if needed
}));
app.use(bodyParser.json());

app.use('/api/chains', chainListRoutes);
app.use(beldexCallbackRouter);
app.use('/api/auth', authRoutes);
app.use('/api/prices', priceRoutes);
app.use('/api/tokens', gastokenRoutes);
app.use('/.well-known', mobileRoutes);


// Initial fetch
fetchCoinMarkets();

// Fetch every 10 minutes
setInterval(async () => {
  await fetchCoinMarkets();
}, 10 * 60 * 1000); // 10 minutes

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
