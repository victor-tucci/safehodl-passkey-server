import pool from '../config/db.js';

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

export const updateExpoPushToken = async (rawId, expoPushToken) => {
    await pool.query(
        `UPDATE users
         SET expoPushToken = ?
         WHERE rawId = ?`,
        [expoPushToken, rawId]
    );
};

export const updateBnsName = async (rawId, bnsName) => {
    await pool.query(
        'UPDATE users SET bnsName = ?, bnsVerified = true WHERE rawId = ?',
        [bnsName, rawId]
    );
};

export const deleteBnsName = async (rawId) => {
    await pool.query(
        'UPDATE users SET bnsName = null, bnsVerified = false WHERE rawId = ?',
        [rawId]
    );
};

// Uses indexed walletAddress lookup; avoid LOWER() to preserve index usage.
export const findUserByWalletAddress = async (walletAddress) => {
    const [rows] = await pool.query(
        `SELECT id, name, rawId, walletAddress, expoPushToken
         FROM users
         WHERE walletAddress = ?
         LIMIT 1`,
        [walletAddress]
    );

    return rows[0];
};