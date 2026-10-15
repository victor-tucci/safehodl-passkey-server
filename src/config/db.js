import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { logger } from '../utils/logger.js';

dotenv.config();

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASS || '',
    database: process.env.DB_NAME || 'testDB',
    waitForConnections: true,
    connectionLimit: 50,  // Adjust based on load (try 50-100)
    queueLimit: 0,        // 0 means no limit on queued queries
    // Count matched rows on UPDATE, not just changed ones. Otherwise an
    // idempotent re-registration (same expoPushToken as before) returns
    // affectedRows=0 and registerPushToken misreports "User not found".
    flags: ['FOUND_ROWS'],
});

logger.info('Connected to MySQL!');
export default pool;
