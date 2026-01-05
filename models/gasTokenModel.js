import pool from '../config/db.js';


export async function getGasTokens(network) {
    const query = `SELECT * FROM gas_tokens WHERE network = ?`;
    const [rows] = await pool.query(query, [network]);
    return rows;
}

export async function getTokenSymbols(){
    const query = `SELECT symbol FROM tokens`;
    const [rows] = await pool.query(query);
    return rows;
}

// export { getGasTokens, getTokenSymbols };