import { logger } from '../utils/logger.js';
import pool from '../config/db.js';

// Created empty on first start. Rows are managed by hand — see the seed
// statements at the bottom of this file.
export async function ensureSupportedTokensSchema() {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS supported_tokens (
            id INT AUTO_INCREMENT PRIMARY KEY,
            chain_id INT NOT NULL,
            symbol VARCHAR(50) NOT NULL,
            name VARCHAR(255) NOT NULL,
            contract_address VARCHAR(42) NOT NULL,
            decimals INT NOT NULL,
            is_active TINYINT(1) DEFAULT 1,
            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
            updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            UNIQUE KEY unique_chain_symbol (chain_id, symbol),
            UNIQUE KEY unique_chain_contract (chain_id, contract_address),
            INDEX idx_contract_address (contract_address),
            INDEX idx_chain_active (chain_id, is_active)
        )
    `);

    const [rows] = await pool.query('SELECT COUNT(*) AS n FROM supported_tokens WHERE is_active = 1');
    if (Number(rows[0].n) === 0) {
        logger.warn('supported_tokens has no active rows — only native balances are returned and no ERC-20 notifications are sent');
    }
}

export async function getSupportedTokensByChain(chainId){
    const connection = await pool.getConnection();
    try {
        const [rows] = await connection.execute(
            'SELECT symbol, name, contract_address, decimals FROM supported_tokens WHERE chain_id = ? AND is_active = 1',
            [chainId]
        );
        return rows;
    } catch (error) {
        logger.error('Error fetching supported tokens: ' + error.message);
        throw error;
    } finally {
        connection.release();
    }
}

// export async function addSupportedToken({ chainId, symbol, name, contractAddress, decimals = 18 }) {
//     const connection = await pool.getConnection();
//     try {
//         await connection.execute(
//             `INSERT INTO supported_tokens (chain_id, symbol, name, contract_address, decimals)
//              VALUES (?, ?, ?, ?, ?)
//              ON DUPLICATE KEY UPDATE
//                 name = VALUES(name),
//                 contract_address = VALUES(contract_address),
//                 decimals = VALUES(decimals)`,
//             [chainId, symbol.toUpperCase(), name, contractAddress, decimals]
//         );
//     } catch (error) {
//         logger.error('Error adding supported token: ' + error.message);
//     } finally {
//         connection.release();
//     }
// }

// SQL migration:
//
// CREATE TABLE IF NOT EXISTS supported_tokens (
//     id INT AUTO_INCREMENT PRIMARY KEY,
//     chain_id INT NOT NULL,
//     symbol VARCHAR(50) NOT NULL,
//     name VARCHAR(255) NOT NULL,
//     contract_address VARCHAR(42) NOT NULL,
//     decimals INT NOT NULL,
//     is_active TINYINT(1) DEFAULT 1,
//     created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
//     updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
//     UNIQUE KEY unique_chain_symbol (chain_id, symbol),
//     UNIQUE KEY unique_chain_contract (chain_id, contract_address),
//     INDEX idx_contract_address (contract_address),
//     INDEX idx_chain_active (chain_id, is_active)
// );
//
// Seed data (run once):
//
// INSERT INTO supported_tokens (chain_id, symbol, name, contract_address, decimals) VALUES
//   (11155111, 'USDC', 'USD Coin',           '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238', 6),
//   (11155111, 'USDT', 'Tether USD',          '0x7169d38820Dfd117c3FA4f6De3bf382BB320F60D', 6),
//   (11155111, 'DAI',  'Dai Stablecoin',      '0x36328b91D9b25f843dB185F89cDD35Cd7807bFc8', 18),
//   (97,       'BDX',  'Beldex',              '0x405774b2f20202599bdec69c4002614125eac4c9', 9);
