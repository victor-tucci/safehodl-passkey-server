import { logger } from '../utils/logger.js';
import pool from '../config/db.js';

let schemaChecked = false;

export async function ensurePriceHistorySchema() {
    if (schemaChecked) return;
    const connection = await pool.getConnection();
    try {
        const createTableQuery = `
            CREATE TABLE IF NOT EXISTS token_price_history (
                id BIGINT AUTO_INCREMENT PRIMARY KEY,
                symbol VARCHAR(20) NOT NULL,
                range_type ENUM('1D', '1W', '1M', '1Y', 'ALL') NOT NULL,
                chart_data LONGTEXT NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                UNIQUE KEY unique_symbol_range (symbol, range_type),
                FOREIGN KEY (symbol) REFERENCES tokens(symbol) ON DELETE CASCADE ON UPDATE CASCADE
            )
        `;
        await connection.execute(createTableQuery);
        logger.info('Checked/Created token_price_history table');
        schemaChecked = true;
    } catch (error) {
        logger.error('Error ensuring price history schema: ' + error.message);
        throw error;
    } finally {
        connection.release();
    }
}

export async function upsertPriceHistory(symbol, rangeType, chartData) {
    // await ensurePriceHistorySchema();
    const connection = await pool.getConnection();
    try {
        const query = `
            INSERT INTO token_price_history (symbol, range_type, chart_data)
            VALUES (?, ?, ?)
            ON DUPLICATE KEY UPDATE
                chart_data = VALUES(chart_data),
                updated_at = CURRENT_TIMESTAMP
        `;
        await connection.execute(query, [symbol.toUpperCase(), rangeType, chartData]);
    } catch (error) {
        logger.error(`Error upserting price history for ${symbol} ${rangeType}: ${error.message}`);
        // Rethrow so the cron counts this coin as failed, not as updated.
        throw error;
    } finally {
        connection.release();
    }
}

// Returns the stored chart_data string for one symbol/range, or null.
export async function getPriceHistory(symbol, rangeType) {
    const [rows] = await pool.query(
        `SELECT chart_data FROM token_price_history WHERE symbol = ? AND range_type = ?`,
        [symbol.toUpperCase(), rangeType]
    );
    return rows.length > 0 ? rows[0].chart_data : null;
}

// Copies 1Y into ALL for every symbol that has no ALL row yet, so the ALL
// chart is populated right away instead of after the next 1Y cron run.
// Existing ALL rows are never touched. Returns the number of rows seeded.
export async function seedAllFromOneYear() {
    const [result] = await pool.query(
        `INSERT IGNORE INTO token_price_history (symbol, range_type, chart_data)
         SELECT symbol, 'ALL', chart_data
         FROM token_price_history
         WHERE range_type = '1Y'`
    );
    return result.affectedRows;
}

// Fetch only requested ranges to reduce database and network load.
export async function getAllPriceHistories(symbol, rangeTypes = null) {
    logger.debug(() => `Fetching price histories for ${symbol} (${rangeTypes ? rangeTypes.join(',') : 'all ranges'})`);
    try {
        if (rangeTypes && rangeTypes.length > 0) {
            const placeholders = rangeTypes.map(() => '?').join(',');
            const [rows] = await pool.query(
                `SELECT range_type, chart_data, updated_at
                 FROM token_price_history
                 WHERE symbol = ? AND range_type IN (${placeholders})`,
                [symbol.toUpperCase(), ...rangeTypes]
            );
            return rows;
        }

        const [rows] = await pool.query(
            `SELECT range_type, chart_data, updated_at
             FROM token_price_history
             WHERE symbol = ?`,
            [symbol.toUpperCase()]
        );
        return rows;
    } catch (error) {
        logger.error(`Error fetching all price histories for ${symbol}: ${error.message}`);
        throw error;
    }
}
