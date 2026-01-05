import express from 'express';
const router = express.Router();
import { getPrice } from '../controllers/priceController.js';


router.post('/', getPrice);

export default router;
