import pool from '../config/db.js';
import { logger } from '../utils/logger.js';


export async function ensureGasTokensSchema() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS gas_tokens (
            id INT AUTO_INCREMENT PRIMARY KEY,
            name VARCHAR(100) NOT NULL,
            symbol VARCHAR(20) NOT NULL,
            network VARCHAR(50) NOT NULL,
            image_url VARCHAR(255),
            is_active TINYINT(1) DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        )
    `);
}

export async function getGasTokens(network) {
    const connection = await pool.getConnection();
    try {
        const query = `SELECT * FROM gas_tokens WHERE network = ?`;
        const [rows] = await connection.execute(query, [network]);

        if (!rows || rows.length === 0) {
            return [];
        }

        return rows;
    } catch (error) {
        logger.error('Error fetching gas tokens:' + error.message);
        throw error;
    } finally {
        connection.release();
    }
}