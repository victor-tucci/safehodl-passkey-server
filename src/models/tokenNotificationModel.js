import pool from '../config/db.js';
import { logger } from '../utils/logger.js';

// Per-token push-notification preference (the bell on the app's Token
// Details screen). Notifications are ON by default, so only muted tokens are
// stored: muting inserts a row, unmuting deletes it. That makes both
// operations idempotent — the unique key turns a repeated mute into a no-op
// and a repeated unmute simply deletes nothing.
//
// token_address is the lowercase ERC-20 contract, or '' for the chain's native
// coin. Not NULL: MySQL treats NULLs as distinct inside a UNIQUE index, so a
// NULL sentinel would let duplicate native rows in (see NATIVE_LOG_INDEX).
export const NATIVE_TOKEN_ADDRESS = '';

// Bounds the rows one account can create through the API.
export const MAX_MUTED_TOKENS_PER_USER = 500;

let schemaChecked = false;

export async function ensureTokenNotificationSchema() {
    if (schemaChecked) return;

    // Requires the users table (FK); ensureSchemas creates it first.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS muted_token_notifications (
            id INT AUTO_INCREMENT PRIMARY KEY,
            user_id INT NOT NULL,
            chain_id INT NOT NULL,
            token_address VARCHAR(42) NOT NULL DEFAULT '',
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            UNIQUE KEY uniq_muted_token (user_id, chain_id, token_address),
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
        )
    `);

    schemaChecked = true;
    logger.info('Checked/Created muted_token_notifications table');
}

export const normalizeTokenAddress = (tokenAddress) =>
    typeof tokenAddress === 'string' ? tokenAddress.toLowerCase() : NATIVE_TOKEN_ADDRESS;

export async function countMutedTokens(userId) {
    const [rows] = await pool.query(
        'SELECT COUNT(*) AS n FROM muted_token_notifications WHERE user_id = ?',
        [userId]
    );
    return Number(rows[0].n);
}

export async function muteTokenNotifications(userId, chainId, tokenAddress) {
    await pool.query(
        `INSERT IGNORE INTO muted_token_notifications (user_id, chain_id, token_address)
         VALUES (?, ?, ?)`,
        [userId, chainId, normalizeTokenAddress(tokenAddress)]
    );
}

export async function unmuteTokenNotifications(userId, chainId, tokenAddress) {
    await pool.query(
        `DELETE FROM muted_token_notifications
         WHERE user_id = ? AND chain_id = ? AND token_address = ?`,
        [userId, chainId, normalizeTokenAddress(tokenAddress)]
    );
}

export async function listMutedTokens(userId) {
    const [rows] = await pool.query(
        `SELECT chain_id, token_address FROM muted_token_notifications
         WHERE user_id = ? ORDER BY chain_id, token_address`,
        [userId]
    );
    return rows.map((row) => ({ chainId: Number(row.chain_id), tokenAddress: row.token_address }));
}

// Throws on a database error: the caller decides what an unknown preference
// means (the notification service does not send a push it cannot clear).
export async function isTokenNotificationMuted(userId, chainId, tokenAddress) {
    const [rows] = await pool.query(
        `SELECT 1 FROM muted_token_notifications
         WHERE user_id = ? AND chain_id = ? AND token_address = ? LIMIT 1`,
        [userId, chainId, normalizeTokenAddress(tokenAddress)]
    );
    return rows.length > 0;
}
