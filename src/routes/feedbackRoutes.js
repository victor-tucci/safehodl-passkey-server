import express from 'express';
import { submitFeedback } from '../controllers/feedbackController.js';
import { authenticate, bindRawIdToToken } from '../middleware/authMiddleware.js';
import { writeLimiter } from '../middleware/rateLimiters.js';

const router = express.Router();

router.post('/submit', writeLimiter, authenticate, bindRawIdToToken, submitFeedback);

export default router;
