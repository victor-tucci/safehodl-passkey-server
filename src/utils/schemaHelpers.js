import pool from '../config/db.js';
import { logger } from './logger.js';

// CREATE TABLE IF NOT EXISTS does nothing for a table that already exists, so
// databases created from an older version of the schema keep missing the
// columns added since. MySQL has no ADD COLUMN IF NOT EXISTS; the presence of
// each column is checked via information_schema and missing ones are added.
//
// `columns` maps column name -> definition. Table/column names and
// definitions are code constants, never request input.
export async function ensureColumns(table, columns) {
    const [rows] = await pool.query(
        `SELECT COLUMN_NAME AS name
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
        [table]
    );
    const existing = new Set(rows.map((row) => String(row.name).toLowerCase()));

    const added = [];
    for (const [column, definition] of Object.entries(columns)) {
        if (existing.has(column.toLowerCase())) continue;
        await pool.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
        logger.info(`Added missing column ${table}.${column}`);
        added.push(column);
    }
    return added;
}

export async function ensureUniqueIndex(table, indexName, columnsSql) {
    const [rows] = await pool.query(
        `SELECT COUNT(*) AS n
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?`,
        [table, indexName]
    );
    if (Number(rows[0].n) > 0) return false;
    await pool.query(`ALTER TABLE \`${table}\` ADD UNIQUE KEY \`${indexName}\` (${columnsSql})`);
    logger.info(`Created unique index ${indexName} on ${table}`);
    return true;
}
