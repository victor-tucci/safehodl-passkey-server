import { findUserByWalletAddress } from "../models/usersModel.js";
import { sendPushNotification } from "../utils/sendPushNotification.js";
import { logger } from "../utils/logger.js";

export const processTransactionWebhook = async (payload) => {
    const transaction = {
        hash: payload.transactionHash,
        to: payload.to,
        from: payload.from,
        value: payload.value,
        network: payload.network,
    };

    logger.debug(() => `Extracted transaction: ${JSON.stringify(transaction)}`);

    const user = await findUserByWalletAddress(transaction.to);

    if (!user) {
        logger.debug(() => `No SafeHodl user found for wallet: ${transaction.to}`);
        return;
    }

    // Wallet address, rawId and push token are all sensitive — debug only.
    logger.debug(() => `User found: ${JSON.stringify({
        id: user.id,
        name: user.name,
        rawId: user.rawId,
        walletAddress: user.walletAddress,
        expoPushToken: user.expoPushToken,
    })}`);

    if (!user.expoPushToken) {
        logger.debug(() => `User ${user.name} has no Expo Push Token.`);
        return;
    }

    try {
        const expoResponse = await sendPushNotification(
            user.expoPushToken,
            "Coins Received",
            "You received assets in your SafeHodl wallet."
        );

        logger.debug(() => `Expo response: ${JSON.stringify(expoResponse)}`);
        logger.info(`Receive notification sent to ${user.name}`);
    } catch (err) {
        logger.error("sendPushNotification failed: " + err.message);
    }
};
