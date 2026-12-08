import axios from 'axios';
import {insertNotification, updateDeliveryStatus,} from '../models/notificationModel.js';
import { isTokenNotificationMuted } from '../models/tokenNotificationModel.js';
import pool from '../config/db.js';
import { retryWithBackoff } from '../utils/retryHelper.js';
import { logger } from '../utils/logger.js';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const EXPO_RECEIPTS_URL = 'https://exp.host/--/api/v2/push/getReceipts';
const RECEIPT_CHECK_DELAY_MS = 2000;

async function getExpoPushToken(userId) {
    const connection = await pool.getConnection();
    try {
        const [rows] = await connection.execute(
            'SELECT expoPushToken FROM users WHERE id = ? LIMIT 1',
            [userId]
        );
        return rows[0]?.expoPushToken || null;
    } catch (error) {
        logger.error('Failed to look up push token: ' + error.message);
        return null;
    } finally {
        connection.release();
    }
}

function truncateAddress(address) {
    if (!address || address.length < 12) return address || 'unknown';
    return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function buildReceiveTitle(amount, symbol) {
    return `${amount} ${symbol} Received`;
}

function buildReceiveBody(fromAddress) {
    return `From ${truncateAddress(fromAddress)}`;
}

async function sendExpoPush(expoPushToken, title, body, data = {}) {
    const response = await retryWithBackoff(
        () => axios.post(
            EXPO_PUSH_URL,
            {
                to: expoPushToken,
                sound: 'default',
                title,
                body,
                data,
            },
            {
                timeout: 10_000,
                headers: {
                    Accept: 'application/json',
                    'Accept-Encoding': 'gzip, deflate',
                    'Content-Type': 'application/json',
                },
            }
        ),
        { retries: 3, initialDelay: 1000 }
    );
    logger.debug(() => `Expo push response: ${JSON.stringify(response.data)}`);
    return response.data;
}

async function checkExpoReceipt(ticketId) {
    try {
        const response = await axios.post(
            EXPO_RECEIPTS_URL,
            { ids: [ticketId] },
            {
                timeout: 10_000,
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                },
            }
        );
        const receipt = response.data?.data?.[ticketId];
        return receipt || null;
    } catch (error) {
        logger.error('Failed to check Expo receipt: ' + error.message);
        return null;
    }
}

async function cleanupStaleToken(userId) {
    const connection = await pool.getConnection();
    try {
        await connection.execute(
            'UPDATE users SET expoPushToken = NULL WHERE id = ?',
            [userId]
        );
        logger.warn(`Cleaned up stale push token for user ${userId}`);
    } catch (error) {
        logger.error('Failed to cleanup stale token: ' + error.message);
    } finally {
        connection.release();
    }
}

export async function sendReceiveNotification({
    userId, chainId, txHash, logIndex,
    tokenSymbol, tokenContractAddress, amount,
    fromAddress, toAddress,
}) {
    const title = buildReceiveTitle(amount, tokenSymbol);
    const body = buildReceiveBody(fromAddress);

    // Deduplication is enforced by the uniq_notification_event index rather
    // than a prior SELECT, so concurrent processing of the same transfer can
    // never produce two pushes.
    const { id: notificationId, duplicate } = await insertNotification({
        userId, chainId, type: 'receive', tokenSymbol, tokenContractAddress,
        amount, fromAddress, toAddress, txHash, logIndex, title, body,
    });

    if (duplicate) {
        logger.info(`[WEBHOOK] Duplicate skipped by unique index: chain=${chainId} tx=${txHash} log=${logIndex}`);
        return { notificationId: null, delivered: false, duplicate: true };
    }

    // The user turned this token's bell off on the Token Details screen. The
    // event is still recorded (status 'muted'), so it is never pushed later —
    // turning the bell back on resumes pushes for new transfers only. If the
    // preference cannot be read the error propagates and nothing is sent: a
    // push the user may have switched off is not sent on a guess.
    if (await isTokenNotificationMuted(userId, chainId, tokenContractAddress)) {
        await updateDeliveryStatus(notificationId, 'muted');
        logger.info(`[WEBHOOK] Push muted by user ${userId} for ${tokenSymbol} on chain ${chainId}`);
        return { notificationId, delivered: false, muted: true };
    }

    const pushToken = await getExpoPushToken(userId);

    if (!pushToken) {
        logger.warn(`No push token for user ${userId}, skipping push`);
        await updateDeliveryStatus(notificationId, 'skipped');
        return { notificationId, delivered: false };
    }


    try {
        const result = await sendExpoPush(pushToken, title, body, {
            txHash, token: tokenSymbol, amount, type: 'receive',
        });

        const ticketId = result?.data?.id;
        const expoStatus = result?.data?.status;

        if (expoStatus === 'error') {
            logger.error(`[WEBHOOK] Expo rejected push: ${result?.data?.message}`);
            await updateDeliveryStatus(notificationId, 'failed');
            return { notificationId, delivered: false };
        }

        await updateDeliveryStatus(notificationId, 'sent', ticketId);
        logger.info(`[WEBHOOK] Push accepted by Expo (ticket ${ticketId})`);

        // Check receipt asynchronously (fire-and-forget)
        if (ticketId) {
            const receiptTimer = setTimeout(async () => {
                // Runs detached from any request: nothing may escape as an
                // unhandled rejection.
                try {
                    const receipt = await checkExpoReceipt(ticketId);
                    logger.debug(() => `Expo receipt for ${ticketId}: ${JSON.stringify(receipt)}`);
                    if (receipt?.status === 'error') {
                        await updateDeliveryStatus(notificationId, 'failed', ticketId);
                        // Expo reports the reason in details.error; older
                        // responses carried it in message.
                        if (receipt.details?.error === 'DeviceNotRegistered' ||
                            receipt.message === 'DeviceNotRegistered') {
                            await cleanupStaleToken(userId);
                        }
                    }
                } catch (error) {
                    logger.error('Expo receipt check failed: ' + error.message);
                }
            }, RECEIPT_CHECK_DELAY_MS);
            // Do not keep the process alive during shutdown for a receipt check.
            receiptTimer.unref();
        }

        logger.info(`Receive notification sent: ${title} (user ${userId})`);
        return { notificationId, delivered: true };
    } catch (error) {
        await updateDeliveryStatus(notificationId, 'failed');
        logger.error(`Failed to send receive notification: ${error.message}`);
        return { notificationId, delivered: false };
    }
}
