import connection from '../config/db.js';

export const findUserByRawId = async (rawId) => {
    const [rows] = await connection.execute('SELECT * FROM users WHERE rawId = ?', [rawId]);
    console.log({rows});
    return rows[0];
};

export const createUser = async (name, rawId, pubkeyX, pubkeyY) => {
    await connection.execute('INSERT INTO users (name, rawId, pubkeyX, pubkeyY) VALUES (?, ?, ?, ?)', 
    [name, rawId, pubkeyX, pubkeyY]);
};
