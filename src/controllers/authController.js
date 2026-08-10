import { findUserByRawId, createUser, updateExpoPushToken } from '../models/usersModel.js';
import { sendPushNotification } from "../utils/sendPushNotification.js";

export const register = async (req, res) => {
    try {
        const { name, rawId, X, Y, walletAddress } = req.body;
        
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

        await createUser(name, rawId, pubkeyX, pubkeyY, walletAddress);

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
            pubkeyY: pubkeyYHex,
            walletAddress: user.walletAddress,
        }

        res.status(200).json({ message: 'Login successful', data });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};

export const registerPushToken = async (req, res) => {
    try {
        const { rawId, expoPushToken } = req.body;

        if (!rawId || !expoPushToken) {
            return res.status(400).json({
                message: "rawId and expoPushToken are required"
            });
        }

        const user = await findUserByRawId(rawId);

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        await updateExpoPushToken(rawId, expoPushToken);

        return res.status(200).json({
            message: "Push token saved successfully"
        });

    } catch (error) {
        return res.status(500).json({
            message: error.message
        });
    }
};

export const testNotification = async (req, res) => {
    try {
        const { rawId } = req.body;

        const user = await findUserByRawId(rawId);

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        if (!user.expoPushToken) {
            return res.status(400).json({
                message: "User has no Expo Push Token"
            });
        }

        await sendPushNotification(
            user.expoPushToken,
            "SafeHodl",
            "🎉 Congratulations! Your backend sent this notification."
        );

        console.log(`Notification sent to user ${user.name} with rawId ${rawId}`);

        return res.json({
            message: "Notification sent."
        });

    } catch (error) {
        return res.status(500).json({
            message: error.message
        });
    }
};

export const sendTransactionNotification = async (req, res) => {
    try {
        const { rawId, type, token, amount, txHash } = req.body;

        if (!rawId || !type || !token || !amount) {
            return res.status(400).json({
                message: "rawId, type, token and amount are required"
            });
        }

        const user = await findUserByRawId(rawId);

        if (!user) {
            return res.status(404).json({
                message: "User not found"
            });
        }

        if (!user.expoPushToken) {
            return res.status(400).json({
                message: "User has no Expo Push Token"
            });
        }

        let title = "";
        let body = "";

        if (type === "success") {
            title = "Transaction Successful";
            body = `Your ${amount} ${token} transaction was completed successfully.`;
        } else if (type === "failed") {
            title = "Transaction Failed";
            body = `Your ${amount} ${token} transaction could not be completed.`;
        } else {
            return res.status(400).json({
                message: "Invalid notification type"
            });
        }

        await sendPushNotification(
            user.expoPushToken,
            title,
            body,
            {
                txHash,
                type,
            }
        );

        console.log(
            `Transaction notification sent to ${user.name}`
        );

        return res.status(200).json({
            success: true,
            message: "Notification sent"
        });

    } catch (error) {
        console.error(error);

        return res.status(500).json({
            message: error.message
        });
    }
};

