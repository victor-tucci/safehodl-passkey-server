import { logger } from '../utils/logger.js';
import pool from '../config/db.js';



export async function storeCoinPrices(prices) {
    const connection = await pool.getConnection();
    try {
        const query = `
      INSERT INTO tokens (name, symbol, current_price, image_url)
      VALUES (?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        name = VALUES(name),
        current_price = VALUES(current_price),
        image_url = VALUES(image_url),
        updated_at = CURRENT_TIMESTAMP
    `;
        const queries = prices.map(price => {
            return connection.execute(query, [
                price.name,
                price.token.toUpperCase(),
                price.price,
                price.image
            ]);
        });
        await Promise.all(queries);
        logger.success('Coin prices stored successfully');
    } catch (error) {
        logger.error('Error storing coin prices:' + error.message);
    } finally {
        connection.release();
    }
}

export async function getSymbolsFromDB() {
    const connection = await pool.getConnection();
    try {
        const query = `SELECT symbol FROM tokens`;
        const [rows] = await connection.execute(query);
        return rows;
    } catch (error) {
        logger.error('Error fetching symbols:' + error.message);
        return [];
    } finally {
        connection.release();
    }
}

export async function getPricesAndLogosFromDB(tokenList) {
    const connection = await pool.getConnection();

    if (!tokenList || tokenList.length === 0) {
        connection.release();
        return [];
    }

    try {
        const placeholders = tokenList.map(() => '?').join(',');
        const [rows] = await connection.execute(`SELECT * FROM tokens WHERE symbol IN (${placeholders})`, tokenList);
        return rows;
    } catch (error) {
        logger.error('Error fetching prices and logos:' + error.message);
        return [];
    } finally {
        connection.release();
    }

};

// export default { storeCoinPrices, getPricesForTokens };