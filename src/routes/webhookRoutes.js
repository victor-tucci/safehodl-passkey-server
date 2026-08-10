import express from "express";
import { infuraWebhook } from "../controllers/webhookController.js";

const router = express.Router();

router.post("/infura", infuraWebhook);

export default router;