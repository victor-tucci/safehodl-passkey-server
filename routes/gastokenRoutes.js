import express from 'express';
const router = express.Router();
import { gastokenRoutes, tokenSymbolRoutes } from '../controllers/gasController.js';


router.post('/gastokens', gastokenRoutes);
router.get('/symbols', tokenSymbolRoutes);

export default router;
