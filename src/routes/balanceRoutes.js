import express from 'express';
import { fetchBalance, fetchERC20Balance } from '../utils/balance.js';

const router = express.Router();

router.get('/:network/:address', async (req, res) => {
    try {
        const { network, address } = req.params;
        const balance = await fetchBalance(network, address);
        res.status(200).json({ balance });
    } catch (error) {
        console.error(error);
        if (error.message === "Invalid address" || error.message === "Invalid network") {
            return res.status(400).json({ error: error.message });
        }
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.get('/:network/:tokenAddress/:address', async (req, res) => {
    try {
        const { network, tokenAddress, address } = req.params;
        const balance = await fetchERC20Balance(network, tokenAddress, address);
        res.status(200).json({ balance });
    } catch (error) {
        console.error(error);
        if (error.message === "Invalid address or contract address" || error.message === "Invalid network") {
            return res.status(400).json({ error: error.message });
        }
        res.status(500).json({ error: 'Internal server error' });
    }
});

export default router;