import pool from '../config/db.js';
import { ensureColumns } from '../utils/schemaHelpers.js';

// Creates the users table (fresh installs) and back-fills the alchemySynced
// column on existing databases. MySQL has no ADD COLUMN IF NOT EXISTS, so the
// column's presence is checked via information_schema instead.
export const ensureUsersSchema = async () => {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS users (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(255) NOT NULL,
            bnsName VARCHAR(255),
            bnsVerified TINYINT(1) DEFAULT 0,
            rawId VARCHAR(255) NOT NULL UNIQUE,
            pubkeyX BLOB NOT NULL,
            pubkeyY BLOB NOT NULL,
            walletAddress VARCHAR(255),
            alchemySynced TINYINT(1) DEFAULT 0,
            expoPushToken TEXT,
            UNIQUE KEY (pubkeyX(64)),
            UNIQUE KEY (pubkeyY(64)),
            CONSTRAINT chk_bns_verified CHECK (
                bnsVerified = 0 OR (bnsVerified = 1 AND bnsName IS NOT NULL)
            )
        )
    `);

    // Older databases were created before some of these columns existed.
    // Add whichever are missing (no AFTER clause: it fails when the column it
    // points at is itself missing, which is what broke startup before).
    const expectedColumns = {
        bnsName: 'VARCHAR(255)',
        bnsVerified: 'TINYINT(1) DEFAULT 0',
        walletAddress: 'VARCHAR(255)',
        alchemySynced: 'TINYINT(1) DEFAULT 0',
        expoPushToken: 'TEXT',
    };

    await ensureColumns('users', expectedColumns);
};

// pool.query() handles connection management for single queries.
export const findUserByRawId = async (rawId) => {
    const [rows] = await pool.query('SELECT * FROM users WHERE rawId = ? LIMIT 1', [rawId]);
    return rows[0];
};

export const createUser = async (name, rawId, pubkeyX, pubkeyY, walletAddress) => {
    await pool.query(
        'INSERT INTO users (name, rawId, pubkeyX, pubkeyY, walletAddress) VALUES (?, ?, ?, ?, ?)',
        [name, rawId, pubkeyX, pubkeyY, walletAddress]
    );
};

// Returns affectedRows so the caller can tell "saved" from "no such user" —
// an UPDATE matching zero rows is not an error, and previously reported success.
export const updateExpoPushToken = async (rawId, expoPushToken) => {
    const [result] = await pool.query(
        `UPDATE users
         SET expoPushToken = ?
         WHERE rawId = ?`,
        [expoPushToken, rawId]
    );
    return result.affectedRows;
};

export const updateBnsName = async (rawId, bnsName) => {
    const [result] = await pool.query(
        'UPDATE users SET bnsName = ?, bnsVerified = true WHERE rawId = ?',
        [bnsName, rawId]
    );
    return result.affectedRows;
};

export const deleteBnsName = async (rawId) => {
    await pool.query(
        'UPDATE users SET bnsName = null, bnsVerified = false WHERE rawId = ?',
        [rawId]
    );
};

// Users whose walletAddress is still empty, paged by id (startup back-fill).
export const getUsersWithoutWallet = async (afterId = 0, limit = 200) => {
    const [rows] = await pool.query(
        `SELECT id, pubkeyX, pubkeyY
         FROM users
         WHERE (walletAddress IS NULL OR walletAddress = '') AND id > ?
         ORDER BY id
         LIMIT ?`,
        [Number(afterId) || 0, Number(limit) || 200]
    );
    return rows;
};

// Writes the address only when the row is still empty, so an address stored
// by a registration in the meantime is never overwritten. alchemySynced is
// reset so the reconciliation pushes the new address to the webhooks.
export const setWalletAddressIfEmpty = async (id, walletAddress) => {
    const [result] = await pool.query(
        `UPDATE users
         SET walletAddress = ?, alchemySynced = 0
         WHERE id = ? AND (walletAddress IS NULL OR walletAddress = '')`,
        [walletAddress, id]
    );
    return result.affectedRows > 0;
};

// Case-insensitive lookup: EVM addresses can be mixed-case (EIP-55) but
// incoming webhooks/payloads often send lowercase.  LOWER() trades a small
// index-scan penalty for correctness.
export const findUserByWalletAddress = async (walletAddress) => {
    const [rows] = await pool.query(
        `SELECT id, name, rawId, walletAddress, expoPushToken
         FROM users
         WHERE LOWER(walletAddress) = LOWER(?)
         LIMIT 1`,
        [walletAddress]
    );

    return rows[0];
};

// Distinct lowercase addresses not yet pushed to Alchemy (alchemySynced = 0).
// New registrations default to 0 and are reconciled on startup / hourly cron,
// so a failed Notify call self-heals without manual intervention.
export const getUnsyncedWalletAddresses = async () => {
    const [rows] = await pool.query(
        `SELECT DISTINCT LOWER(walletAddress) AS walletAddress
         FROM users
         WHERE walletAddress IS NOT NULL
           AND walletAddress <> ''
           AND (alchemySynced IS NULL OR alchemySynced = 0)`
    );
    return rows.map((row) => row.walletAddress);
};

export const getAllWalletAddresses = async () => {
    const [rows] = await pool.query(
        `SELECT DISTINCT LOWER(walletAddress) AS walletAddress
         FROM users
         WHERE walletAddress IS NOT NULL AND walletAddress <> ''`
    );
    return rows.map((row) => row.walletAddress);
};

// Marks addresses as pushed to Alchemy once they've landed on ALL configured
// webhooks. Column use is per user row; the IN (...) update covers them all.
export const markAlchemySynced = async (walletAddresses) => {
    const addresses = walletAddresses.map((address) => String(address).toLowerCase());
    if (addresses.length === 0) return 0;

    const placeholders = addresses.map(() => '?').join(', ');
    const [result] = await pool.query(
        `UPDATE users
         SET alchemySynced = 1
         WHERE LOWER(walletAddress) IN (${placeholders})`,
        addresses
    );
    return result.affectedRows;
};

// Resets the flag so an address is re-pushed (e.g. after adding a new network
// webhook that the address is not on yet). Re-pushing is idempotent.
export const resetAlchemySynced = async (walletAddresses) => {
    const addresses = walletAddresses.map((address) => String(address).toLowerCase());
    if (addresses.length === 0) return 0;

    const placeholders = addresses.map(() => '?').join(', ');
    const [result] = await pool.query(
        `UPDATE users
         SET alchemySynced = 0
         WHERE LOWER(walletAddress) IN (${placeholders})`,
        addresses
    );
    return result.affectedRows;
};