import pool from '../config/db.js';
import { logger } from '../utils/logger.js';

// Native transfers have no log index. NULL cannot be used as the sentinel:
// MySQL treats NULLs as distinct within a UNIQUE index, so (chain, tx, NULL)
// could be inserted repeatedly and the constraint would never fire for native
// receives — exactly the case we most need deduplicated.
export const NATIVE_LOG_INDEX = -1;

const DUPLICATE_ENTRY = 'ER_DUP_ENTRY';

let schemaChecked = false;

export async function ensureNotificationSchema() {
    if (schemaChecked) return;

    try {
        // Existing native rows were written with NULL before the sentinel
        // existed; normalise them or the unique index cannot be created
        // meaningfully.
        const [normalised] = await pool.query(
            'UPDATE notifications SET log_index = ? WHERE log_index IS NULL',
            [NATIVE_LOG_INDEX]
        );
        if (normalised.affectedRows > 0) {
            logger.info(`Normalised ${normalised.affectedRows} native notification log_index values to ${NATIVE_LOG_INDEX}`);
        }

        const [existing] = await pool.query(
            `SELECT COUNT(*) AS count FROM information_schema.STATISTICS
             WHERE TABLE_SCHEMA = DATABASE()
               AND TABLE_NAME = 'notifications'
               AND INDEX_NAME = 'uniq_notification_event'`
        );

        if (existing[0].count === 0) {
            await pool.query(
                `ALTER TABLE notifications
                 ADD UNIQUE KEY uniq_notification_event (chain_id, tx_hash, log_index)`
            );
            logger.info('Created unique index uniq_notification_event on notifications');
        }

        schemaChecked = true;
    } catch (error) {
        // The unique index is what makes notification insertion idempotent.
        // Without it, duplicate webhook deliveries produce duplicate pushes.
        // A duplicate-key failure here means real duplicate rows exist and must
        // be reconciled by hand — do not mask either case, refuse to start.
        logger.error('Failed to ensure notification schema: ' + error.message);
        throw error;
    }
}

/**
 * Insert a notification, relying on the unique index for deduplication.
 *
 * The previous find-then-insert was a check-then-act race: two concurrent
 * webhooks for the same transfer could both pass the check and both insert.
 * Letting the database arbitrate makes this atomic.
 *
 * @returns {{ id: number|null, duplicate: boolean }}
 */
export async function insertNotification({
    userId, chainId, type, tokenSymbol, tokenContractAddress,
    amount, fromAddress, toAddress, txHash, logIndex, title, body,
}) {
    try {
        const [result] = await pool.query(
            `INSERT INTO notifications
                (user_id, chain_id, type, token_symbol, token_contract_address,
                 amount, from_address, to_address, tx_hash, log_index,
                 title, body, delivery_status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')`,
            [
                userId, chainId, type, tokenSymbol, tokenContractAddress || null,
                amount, fromAddress || null, toAddress || null,
                // txHash is validated in processTransactionWebhook (never NULL
                // here) — a NULL tx_hash would make the unique index treat every
                // row as distinct and silently disable deduplication.
                txHash || null, logIndex != null ? logIndex : NATIVE_LOG_INDEX,
                title, body,
            ]
        );
        return { id: result.insertId, duplicate: false };
    } catch (error) {
        if (error.code === DUPLICATE_ENTRY) {
            return { id: null, duplicate: true };
        }
        logger.error('Failed to insert notification: ' + error.message);
        throw error;
    }
}

export async function updateDeliveryStatus(notificationId, status, pushTicketId = null) {
    const connection = await pool.getConnection();
    try {
        await connection.execute(
            'UPDATE notifications SET delivery_status = ?, push_ticket_id = ? WHERE id = ?',
            [status, pushTicketId, notificationId]
        );
    } catch (error) {
        logger.error('Failed to update delivery status: ' + error.message);
    } finally {
        connection.release();
    }
}
