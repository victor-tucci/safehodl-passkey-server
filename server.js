import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import bodyParser from 'body-parser';
import authRoutes from './routes/authRoutes.js';
import mobileRoutes from './routes/mobileRoutes.js';

dotenv.config();

const app = express();
app.use(cors({    
    origin: '*', // or use '*' to allow all origins
    methods: ['GET', 'POST', 'PUT', 'DELETE'], // specify allowed methods if needed
}));
app.use(bodyParser.json());

app.use('/api/auth', authRoutes);
app.use('/.well-known', mobileRoutes);

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
