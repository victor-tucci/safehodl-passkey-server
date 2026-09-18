import express from "express";
import { alchemyWebhook } from "../controllers/webhookController.js";
import { verifyWebhookAuth } from "../middleware/authMiddleware.js";

const router = express.Router();

router.post("/alchemy", verifyWebhookAuth, alchemyWebhook);

export default router;
