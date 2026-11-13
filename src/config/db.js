import mysql from 'mysql2/promise';
import { config } from './env.js';

const pool = mysql.createPool({
    ...config.db,
    waitForConnections: true,
    queueLimit: 0,        // 0 means no limit on queued queries
    connectTimeout: 10_000,
    // Never expand a JS object bound to a `?` into `key` = 'value' SQL.
    // mysql2 releases that escape with sqlstring turn a JSON body like
    // {"rawId": {"rawId": 1}} into `WHERE rawId = `rawId` = 1`, which matches
    // every row. The currently locked release (3.22.x) already stringifies
    // objects in that position; this keeps it that way whatever version the
    // ^3.12.0 range resolves to. Request validation rejects such bodies first.
    stringifyObjects: true,
    // Count matched rows on UPDATE, not just changed ones. Otherwise an
    // idempotent re-registration (same expoPushToken as before) returns
    // affectedRows=0 and registerPushToken misreports "User not found".
    flags: ['FOUND_ROWS'],
});

// createPool() is lazy — nothing is connected until the first query. Call this
// at startup so a wrong host/password fails fast with a clear message instead
// of surfacing later as 500s.
export async function assertDatabaseConnection() {
    const connection = await pool.getConnection();
    try {
        await connection.ping();
    } finally {
        connection.release();
    }
}

export default pool;
