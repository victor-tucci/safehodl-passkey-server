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
        console.log('Coin prices stored successfully');
    } catch (error) {
        console.error('Error storing coin prices:', error.message);
    } finally {
        connection.release();
    }
}

export async function getPricesForTokens(tokenList) {
    const connection = await pool.getConnection();

    const tokenListArray = tokenList.map(t => `'${t}'`).join(',');
    console.log('Fetching prices for tokens:', tokenListArray);

    try {
        const [rows] = await connection.execute(`SELECT * FROM tokens WHERE symbol IN (${tokenListArray})`);
        return rows;
    } finally {
        connection.release();
    }

};

// export default { storeCoinPrices, getPricesForTokens };