import { logger } from '../utils/logger.js';
import pool from '../config/db.js';
import { ensureColumns, ensureUniqueIndex } from '../utils/schemaHelpers.js';



let schemaChecked = false;
export async function ensureTokensSchema() {
    if (schemaChecked) return;
    const connection = await pool.getConnection();
    try {
        const tables = [
            `CREATE TABLE IF NOT EXISTS tokens (
                id INT AUTO_INCREMENT PRIMARY KEY,
                coingecko_id VARCHAR(255) UNIQUE,
                name VARCHAR(255) NOT NULL,
                symbol VARCHAR(50) UNIQUE,
                current_price DOUBLE DEFAULT 0,
                image_url VARCHAR(255),
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )`,
            `CREATE TABLE IF NOT EXISTS tokens_live_stats (
                symbol VARCHAR(20) NOT NULL PRIMARY KEY,
                market_cap DECIMAL(20, 2) DEFAULT 0,
                volume_24h DECIMAL(20, 2) DEFAULT 0,
                price_change_24h DOUBLE DEFAULT 0,
                market_cap_change_24h DOUBLE DEFAULT 0,
                volume_change_24h DOUBLE DEFAULT 0,
                chart_data_24h TEXT,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (symbol) REFERENCES tokens(symbol) ON DELETE CASCADE ON UPDATE CASCADE
            )`,
            `CREATE TABLE IF NOT EXISTS tokens_metadata (
                id INT AUTO_INCREMENT PRIMARY KEY,
                symbol VARCHAR(50) UNIQUE,
                description TEXT,
                website VARCHAR(255),
                twitter VARCHAR(255),
                explorer VARCHAR(255),
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
                FOREIGN KEY (symbol) REFERENCES tokens(symbol) ON DELETE CASCADE ON UPDATE CASCADE
            )`
        ];
        for (const query of tables) {
            await connection.execute(query);
        }
        // Back-fill columns on tables created from an older schema.
        const addedTokenColumns = await ensureColumns('tokens', {
            coingecko_id: 'VARCHAR(255) NULL',
            image_url: 'VARCHAR(255)',
            updated_at: 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP',
        });
        if (addedTokenColumns.includes('coingecko_id')) {
            await ensureUniqueIndex('tokens', 'uniq_tokens_coingecko_id', '`coingecko_id`');
        }
        await ensureColumns('tokens_live_stats', {
            market_cap: 'DECIMAL(20, 2) DEFAULT 0',
            volume_24h: 'DECIMAL(20, 2) DEFAULT 0',
            price_change_24h: 'DOUBLE DEFAULT 0',
            market_cap_change_24h: 'DOUBLE DEFAULT 0',
            volume_change_24h: 'DOUBLE DEFAULT 0',
            chart_data_24h: 'TEXT',
            updated_at: 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP',
        });
        await ensureColumns('tokens_metadata', {
            description: 'TEXT',
            website: 'VARCHAR(255)',
            twitter: 'VARCHAR(255)',
            explorer: 'VARCHAR(255)',
            updated_at: 'TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP',
        });

        logger.info('Checked/Created all token tables');
        schemaChecked = true;
    } catch (error) {
        logger.error('Error ensuring database schema: ' + error.message);
        throw error;
    } finally {
        connection.release();
    }
}

export async function storeCoinPrices(prices) {

    const connection = await pool.getConnection();

    try {
        // BULK INSERT FOR tokens
        const tokenValues = prices.map(price => [
            price.coingecko_id,
            price.name,
            price.token.toUpperCase(),
            price.price,
            price.image
        ]);

        const tokenQuery = `
            INSERT INTO tokens
            (coingecko_id, name, symbol, current_price, image_url)
            VALUES ?
            ON DUPLICATE KEY UPDATE
                coingecko_id = VALUES(coingecko_id),
                name = VALUES(name),
                symbol = VALUES(symbol),
                current_price = VALUES(current_price),
                image_url = VALUES(image_url),
                updated_at = CURRENT_TIMESTAMP
        `;

        await connection.query(tokenQuery, [tokenValues]);

        // BULK INSERT FOR live stats
        const statsValues = prices.map(price => [
            price.token.toUpperCase(),
            price.market_cap,
            price.volume_24h,
            price.price_change_24h,
            price.market_cap_change_24h || 0,
            null, // volume_change_24h: set by the 1D chart job (updateVolumeChange24h), not here
            price.chart_data
        ]);

        const statsQuery = `
            INSERT INTO tokens_live_stats
            (
                symbol,
                market_cap,
                volume_24h,
                price_change_24h,
                market_cap_change_24h,
                volume_change_24h,
                chart_data_24h
            )
            VALUES ?
            ON DUPLICATE KEY UPDATE
                market_cap = VALUES(market_cap),
                volume_24h = VALUES(volume_24h),
                price_change_24h = VALUES(price_change_24h),
                market_cap_change_24h = VALUES(market_cap_change_24h),
                -- volume_change_24h is owned by the 1D chart job; don't overwrite it here.
                chart_data_24h = VALUES(chart_data_24h),
                updated_at = CURRENT_TIMESTAMP
        `;

        await connection.query(statsQuery, [statsValues]);

    } catch (error) {

        logger.error('Error storing bulk coin prices and stats: ' + error.message);
        throw error;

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
        throw error;
    } finally {
        connection.release();
    }
}

export async function getPricesAndLogosFromDB(tokenList) {
    if (!tokenList || tokenList.length === 0) {
        return [];
    }

    try {
        const placeholders = tokenList.map(() => '?').join(',');

        const query = `
            SELECT t.symbol, t.name, t.current_price, t.image_url,
                   s.price_change_24h
            FROM tokens t
            LEFT JOIN tokens_live_stats s ON t.symbol = s.symbol
            WHERE t.symbol IN (${placeholders})
        `;
        const [rows] = await pool.query(query, tokenList);
        return rows;
    } catch (error) {
        logger.error('Error fetching prices and logos:' + error.message);
        throw error;
    }
};

export async function getCoinDetails(symbol) {
    const connection = await pool.getConnection();
    try {
        const query = `
            SELECT 
                t.id, t.name, t.symbol, t.current_price, t.image_url, t.updated_at,
                s.market_cap, s.volume_24h, s.price_change_24h, s.market_cap_change_24h, s.volume_change_24h, s.chart_data_24h,
                m.description, m.website, m.twitter, m.explorer
            FROM tokens t
            LEFT JOIN tokens_live_stats s ON t.symbol = s.symbol
            LEFT JOIN tokens_metadata m ON t.symbol = m.symbol
            WHERE t.symbol = ?
        `;
        const [rows] = await connection.execute(query, [symbol.toUpperCase()]);
        return rows[0] || null;
    } catch (error) {
        logger.error('Error fetching coin details:' + error.message);
        throw error;
    } finally {
        connection.release();
    }
}

export async function storeCoinMetadata(metadata) {
    if (!metadata || metadata.length === 0) return;

    try {
// Use one bulk upsert instead of multiple sequential row queries.
        const values = metadata.map(data => [
            data.symbol.toUpperCase(),
            data.description,
            data.website,
            data.twitter,
            data.explorer
        ]);

        const query = `
      INSERT INTO tokens_metadata (symbol, description, website, twitter, explorer)
      VALUES ?
      ON DUPLICATE KEY UPDATE
        description = VALUES(description),
        website = VALUES(website),
        twitter = VALUES(twitter),
        explorer = VALUES(explorer),
        updated_at = CURRENT_TIMESTAMP
    `;

        await pool.query(query, [values]);
    } catch (error) {
        logger.error('Error storing coin metadata:' + error.message);
    }
}

// 24h volume change, computed by the 1D price-history job from CoinGecko's
// market_chart `total_volumes` series. null = not enough data.
export async function updateVolumeChange24h(symbol, volumeChange) {
    await pool.query(
        'UPDATE tokens_live_stats SET volume_change_24h = ? WHERE symbol = ?',
        [volumeChange, String(symbol).toUpperCase()]
    );
}

// Coins the app can actually show: native coins of the supported chains plus
// active rows of supported_tokens (the same sources GET /balances uses), so
// charts are only fetched for tokens a wallet can hold.
export async function getWalletCoinsWithIdsFromDB(nativeSymbols = []) {
    const natives = nativeSymbols.map(s => String(s).toUpperCase());
    const [rows] = await pool.query(
        `SELECT t.coingecko_id AS id, t.symbol
         FROM tokens t
         WHERE t.coingecko_id IS NOT NULL
           AND (
               UPPER(t.symbol) IN (SELECT UPPER(symbol) FROM supported_tokens WHERE is_active = 1)
               ${natives.length > 0 ? 'OR UPPER(t.symbol) IN (?)' : ''}
           )`,
        natives.length > 0 ? [natives] : []
    );
    return rows.map(row => ({ id: row.id, symbol: row.symbol.toUpperCase() }));
}

export async function getCoinsWithIdsFromDB() {
    const connection = await pool.getConnection();
    try {
        const query = `SELECT coingecko_id AS id, symbol FROM tokens WHERE coingecko_id IS NOT NULL`;
        const [rows] = await connection.execute(query);
        return rows.map(row => ({
            id: row.id,
            symbol: row.symbol.toUpperCase()
        }));
    } catch (error) {
        logger.error('Error fetching coin list with ids from DB: ' + error.message);
        throw error;
    } finally {
        connection.release();
    }
}

// export default { storeCoinPrices, getPricesForTokens };