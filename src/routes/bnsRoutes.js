import express from 'express';
import { resolveBnsName } from '../services/bnsService.js';
import { badRequest, sendError } from '../utils/errors.js';
import { isValidBnsName } from '../utils/validators.js';

const router = express.Router();

router.get('/:name', async (req, res) => {
    try {
        const { name } = req.params;
        if (!isValidBnsName(name)) throw badRequest('Invalid BNS name');

        const bnsData = await resolveBnsName(name);

        if (bnsData == null)
            return res.status(404).json({ ethAddress: null, message: 'BNS name not found' });

        // 1. Check if the ETH address exists on the found BNS name
        if (bnsData.ethAddress) {
            return res.status(200).json({ ethAddress: bnsData.ethAddress });
        } else {
            // 2. Returning 200 OK because the name exists, but ethAddress is null
            return res.status(200).json({ ethAddress: null, message: 'ETH address not configured for this BNS name' });
        }
    } catch (error) {
        return sendError(res, error, 'BNS lookup');
    }
});


export default router;
