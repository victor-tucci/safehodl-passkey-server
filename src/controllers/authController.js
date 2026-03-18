import { findUserByRawId, createUser } from '../models/usersModel.js';

export const register = async (req, res) => {
    try {
        const { name, rawId, X, Y } = req.body;
        
        if (!name || !rawId || typeof X !== 'string' || typeof Y !== 'string') {
            return res.status(400).json({ message: 'Missing or invalid required fields' });
        }

        const existingUser = await findUserByRawId(rawId);
        if (existingUser) return res.status(400).json({ message: 'User already exists' });

        // Convert hex string to Buffer (safely handling optional "0x" prefix)
        const cleanX = X.startsWith('0x') ? X.slice(2) : X;
        const cleanY = Y.startsWith('0x') ? Y.slice(2) : Y;
        const pubkeyX = Buffer.from(cleanX, 'hex');
        const pubkeyY = Buffer.from(cleanY, 'hex');

        await createUser(name, rawId, pubkeyX, pubkeyY);

        res.status(201).json({ message: 'User registered successfully', rawId: rawId });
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
        const data = {
            name: user.name,
            bnsVerified: Boolean(user.bnsVerified), // MySQL returns TINYINT (1/0), cast to exactly true/false
            bnsName: user.bnsName,
            rawId: user.rawId,
            pubkeyX: pubkeyXHex,
            pubkeyY: pubkeyYHex
        }

        res.status(200).json({ message: 'Login successful', data });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};