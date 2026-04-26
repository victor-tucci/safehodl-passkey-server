import pool from '../config/db.js';

export const findUserByRawId = async (rawId) => {
    const connection = await pool.getConnection();
    try {
        const [rows] = await connection.execute('SELECT * FROM users WHERE rawId = ?', [rawId]);
        return rows[0];
    } finally {
        connection.release();
    }

};

export const createUser = async (name, rawId, pubkeyX, pubkeyY) => {
    const connection = await pool.getConnection();
    try {
        await connection.execute(
            'INSERT INTO users (name, rawId, pubkeyX, pubkeyY) VALUES (?, ?, ?, ?)',
            [name, rawId, pubkeyX, pubkeyY]
        );
    } finally {
        connection.release();
    }
};

export const updateBnsName = async (rawId, bnsName) => {
    const connection = await pool.getConnection();
    try {
        await connection.execute(
            'UPDATE users SET bnsName = ?, bnsVerified = true WHERE rawId = ?',
            [bnsName, rawId]
        );
    } finally {
        connection.release();
    }
};

export const deleteBnsName = async (rawId) => {
    const connection = await pool.getConnection();
    try {
        await connection.execute(
            'UPDATE users SET bnsName = null, bnsVerified = false WHERE rawId = ?',
            [rawId]
        );
    } finally {
        connection.release();
    }
};
