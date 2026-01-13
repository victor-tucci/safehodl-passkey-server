import express from 'express';

const router = express.Router();

import chains from './chains.js';

router.get('/', (req, res) => {
    res.json(chains);
});

export default router;