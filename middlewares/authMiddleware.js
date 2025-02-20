import jwt from 'jsonwebtoken';
import dotenv from 'dotenv';

dotenv.config();

export const authenticateUser = (req, res, next) => {
    try {
        const token = req.header('Authorization');

        if (!token) {
            return res.status(401).json({ message: 'Access denied. No token provided.' });
        }

        // Remove "Bearer " if present
        const authToken = token.startsWith('Bearer ') ? token.slice(7) : token;

        const verified = jwt.verify(authToken, process.env.JWT_SECRET);
        req.user = verified; // Store user data in request object
        next(); // Proceed to the next middleware/route
    } catch (error) {
        res.status(403).json({ message: 'Invalid or expired token.' });
    }
};
