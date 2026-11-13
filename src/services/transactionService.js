import { findUserByWalletAddress } from '../models/usersModel.js';
import {
    getChainId, getChainSymbol, isTransferEvent, decodeTransferLog,
    resolveTokenFromLog,
} from './tokenResolutionService.js';
import { decodeAmount, isValidAmount } from '../utils/amountDecoder.js';
import { sendReceiveNotification } from './notificationService.js';
import { NATIVE_LOG_INDEX } from '../models/notificationModel.js';
import { logger } from '../utils/logger.js';

export const processTransactionWebhook = async (payload) => {
    if (!payload || typeof payload !== 'object') {
        logger.warn('Webhook received with no payload');
        return;
    }

    const transactionHash = payload.transactionHash;
    const to = payload.to;
    const from = payload.from;
    const rawValue = payload.value;
    const network = payload.network;
    const logs = Array.isArray(payload.logs) ? payload.logs : [];

    // transactionHash feeds the uniq_notification_event dedup key. A NULL or
    // malformed value here could let MySQL unique index treat every row as
    // distinct, so malformed webhooks are dropped before reaching the insert.
    if (typeof transactionHash !== 'string' || !/^0x[a-fA-F0-9]{64}$/.test(transactionHash)) {
        logger.warn(`Invalid transactionHash: ${transactionHash}`);
        return;
    }

    if (!network || typeof network !== 'string') {
        logger.warn(`Webhook missing/invalid network: ${network}`);
        return;
    }

    const chainId = getChainId(network);
    if (!chainId) {
        logger.warn(`Unknown network in webhook: ${network}`);
        return;
    }

    const chainSymbol = getChainSymbol(chainId);
    if (!chainSymbol) {
        logger.warn(`No native symbol for chain_id ${chainId}`);
        return;
    }

    logger.info(`[WEBHOOK] Processing tx=${transactionHash} network=${network} logs=${logs.length}`);

    const notifications = [];

    // Process ALL Transfer logs
    for (const log of logs) {
        if (!isTransferEvent(log)) continue;

        const transfer = decodeTransferLog(log);

        const token = resolveTokenFromLog(chainId, transfer.contractAddress);
        if (!token) {
            logger.debug(() => `Unknown token contract ${transfer.contractAddress} on chain ${chainId}`);
            continue;
        }

        if (!isValidAmount(transfer.value)) continue;

        const user = await findUserByWalletAddress(transfer.to);
        if (!user) continue;

        const amount = decodeAmount(transfer.value, token.decimals);
        if (amount === '0') continue;

        logger.info(`[WEBHOOK] Queued ERC-20 notification: ${amount} ${token.symbol} to ${transfer.to} (log=${transfer.logIndex})`);
        notifications.push({
            userId: user.id,
            chainId,
            txHash: transactionHash,
            logIndex: transfer.logIndex,
            tokenSymbol: token.symbol,
            tokenContractAddress: transfer.contractAddress,
            amount,
            fromAddress: transfer.from,
            toAddress: transfer.to,
        });
    }

    // Process native transfer (if value > 0 AND recipient is SafeHODL wallet)
    // `to` is null for contract creations; only look up real addresses.
    if (rawValue && isValidAmount(rawValue) && typeof to === 'string' && /^0x[a-fA-F0-9]{40}$/.test(to)) {
        const nativeValue = BigInt(rawValue);
        if (nativeValue > 0n) {
            const user = await findUserByWalletAddress(to);
            if (user) {
                const amount = decodeAmount(rawValue, 18);
                if (amount !== '0') {
                    logger.info(`[WEBHOOK] Queued native notification: ${amount} ${chainSymbol} to ${to}`);
                    notifications.push({
                        userId: user.id,
                        chainId,
                        txHash: transactionHash,
                        // Sentinel, not NULL — see NATIVE_LOG_INDEX. A NULL here
                        // would slip straight past the unique index.
                        logIndex: NATIVE_LOG_INDEX,
                        tokenSymbol: chainSymbol,
                        tokenContractAddress: null,
                        amount,
                        fromAddress: from,
                        toAddress: to,
                    });
                }
            }
        }
    }

    if (notifications.length === 0) {
        logger.debug(() => `No relevant notifications for tx ${transactionHash}`);
        return;
    }

    logger.info(`Processing ${notifications.length} notification(s) for tx ${transactionHash}`);

    for (const notif of notifications) {
        try {
            await sendReceiveNotification(notif);
        } catch (error) {
            logger.error(`Failed to send notification for ${notif.tokenSymbol}: ${error.message}`);
        }
    }
};
