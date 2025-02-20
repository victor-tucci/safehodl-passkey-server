import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { findUserByRawId, createUser } from '../models/userModel.js';

export const signup = async (req, res) => {
    try {
        const {name, rawId, X, Y } = req.body;
        const existingUser = await findUserByRawId(rawId);
        if (existingUser) return res.status(400).json({ message: 'User already exists' });

        // Convert hex string to Buffer (removing "0x" prefix)
        const pubkeyX = Buffer.from(X.slice(2), 'hex');
        const pubkeyY = Buffer.from(Y.slice(2), 'hex');
        console.log(pubkeyX, pubkeyY);

        await createUser(name, rawId, pubkeyX, pubkeyY);

        res.status(201).json({ message: 'User registered successfully' });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const login = async (req, res) => {
    try {
        const { rawId } = req.body;
        const user = await findUserByRawId(rawId);
        if (!user) return res.status(400).json({ message: 'Invalid credentials' });
        
        const pubkeyXHex = "0x" + user.pubkeyX.toString('hex'); // Converts Buffer to hex string
        const pubkeyYHex = "0x" + user.pubkeyY.toString('hex');

        // const token = jwt.sign({ id: user.id, email: user.email }, process.env.JWT_SECRET, { expiresIn: '1h' });
        const data ={
            name: user.name,
            rawId: user.rawId,
            pubkeyX: pubkeyXHex,
            pubkeyY: pubkeyYHex
        }

        res.json({ message: 'Login successful', data });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};
