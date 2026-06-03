import pool from '../config/db.js';

export const ensureFeedbackSchema = async () => {
    const connection = await pool.getConnection();
    try {
        await connection.execute(`
            CREATE TABLE IF NOT EXISTS feedback (
                id INT AUTO_INCREMENT PRIMARY KEY,
                rawId VARCHAR(255) NOT NULL,
                rating TINYINT NOT NULL CHECK (rating >= 1 AND rating <= 5),
                subject VARCHAR(255),
                feedback TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, 
                FOREIGN KEY (rawId) REFERENCES users(rawId) ON DELETE CASCADE
            )
        `);
    } finally {
        connection.release();
    }
};

export const createFeedback = async (rawId, rating, subject, feedback) => {
    const connection = await pool.getConnection();
    try {
        await connection.execute(
            'INSERT INTO feedback (rawId, rating, subject, feedback) VALUES (?, ?, ?, ?)',
            [rawId, rating, subject, feedback]
        );
    } finally {
        connection.release();
    }
};

// export const getFeedbackByRawId = async (rawId) => {
//     const connection = await pool.getConnection();
//     try {
//         const [rows] = await connection.execute(
//             'SELECT * FROM feedback WHERE rawId = ? ORDER BY created_at DESC',
//             [rawId]
//         );
//         return rows;
//     } finally {
//         connection.release();
//     }
// };
