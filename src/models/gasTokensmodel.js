import pool from '../config/db.js';
import { logger } from '../utils/logger.js';


export async function getGasTokens(network) {
    const connection = await pool.getConnection();
    try {
        const query = `SELECT * FROM gas_tokens WHERE network = ?`;
        const [rows] = await connection.execute(query, [network]);

        if (!rows || rows.length === 0) {
            logger.warn('no network find');
            return [];
        }

        return rows;
    } catch (error) {
        logger.error('Error fetching gas tokens:' + error.message);
        return [];
    } finally {
        connection.release();
    }
}