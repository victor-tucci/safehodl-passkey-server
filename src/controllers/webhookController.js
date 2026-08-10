import { processTransactionWebhook } from "../services/transactionService.js";
import { logger } from "../utils/logger.js";

export const infuraWebhook = async (req, res) => {
    try {
        // Log the webhook payload for debugging.
        logger.debug(() => `INFURA WEBHOOK ${JSON.stringify(req.body, null, 2)}`);

        // Process the received webhook data.
        await processTransactionWebhook(req.body);

        return res.status(200).json({
            success: true,
            message: "Webhook received"
        });
    } catch (error) {
        logger.error("Webhook Error: " + error.message);

        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};