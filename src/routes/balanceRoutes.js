import express from 'express';
import { fetchBalance, fetchERC20Balance } from '../utils/balance.js';

const router = express.Router();

router.get('/:network/:address', async (req, res) => {
    try {
        const { network, address } = req.params;
        const balance = await fetchBalance(network, address);

        if (balance === "Invalid address") {
            return res.status(400).json({ error: balance });
        }
        if (balance === "Error fetching balance") {
            return res.status(500).json({ error: balance });
        }
        if (balance === "Invalid network") {
            return res.status(400).json({ error: balance });
        }

        res.status(200).json({ balance });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

router.get('/:network/:tokenAddress/:address', async (req, res) => {
    try {
        const { network, tokenAddress, address } = req.params;
        const balance = await fetchERC20Balance(network, tokenAddress, address);

        if (balance === "Invalid address or contract address") {
            return res.status(400).json({ error: balance });
        }
        if (balance === "Error fetching ERC20 balance") {
            return res.status(500).json({ error: balance });
        }
        if (balance === "Invalid network") {
            return res.status(400).json({ error: balance });
        }

        res.status(200).json({ balance });
    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Internal server error' });
    }
});

export default router;