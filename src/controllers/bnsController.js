import { updateBnsName, deleteBnsName } from '../models/usersModel.js';
import { findUserByRawId } from '../models/usersModel.js';
import { resolveBnsName } from '../services/bnsService.js';
import { generateEthAddress } from '../utils/ethAddressGenerator.js';
import { logger } from '../utils/logger.js';


export const validateBnsName = async (req, res) => {
    try {
        const { rawId, bnsName } = req.body;
        logger.info(`Updating BNS name for user: ${rawId} with BNS name: ${bnsName}`);

        const user = await findUserByRawId(rawId);
        if (!user) return res.status(400).json({ message: 'Invalid credentials' });

        const pubkeyXHex = "0x" + user.pubkeyX.toString('hex'); // Converts Buffer to hex string
        const pubkeyYHex = "0x" + user.pubkeyY.toString('hex');

        const bnsData = await resolveBnsName(bnsName);
        if (bnsData == null || bnsData.ethAddress == null) {
            return res.status(404).json({ bnsVerified: false, bnsName: bnsName, message: 'BNS name not found' });
        }

        const ethAddress = await generateEthAddress(pubkeyXHex, pubkeyYHex);

        if (ethAddress == null) {
            return res.status(404).json({ bnsVerified: false, bnsName: bnsName, message: 'Failed to generate ETH address' });
        }

        console.log("BNS name eth address:", bnsData.ethAddress);
        console.log("Generate ETH address:", ethAddress);
        if (bnsData.ethAddress.toLowerCase() !== ethAddress.toLowerCase()) {
            return res.status(400).json({ bnsVerified: false, bnsName: bnsName, message: 'BNS name eth address does not match' });
        }

        await updateBnsName(rawId, bnsName);

        res.status(200).json({ bnsVerified: true, bnsName: bnsName, message: 'BNS name updated successfully' });
    } catch (error) {
        logger.error(`Error updating BNS name: ${error.message}`);
        res.status(500).json({ message: error.message });
    }
};

export const removeBnsName = async (req, res) => {
    try {
        const { rawId } = req.body;
        logger.info(`Removing BNS name for user: ${rawId}`);

        const user = await findUserByRawId(rawId);
        if (!user) return res.status(400).json({ message: 'Invalid credentials' });

        await deleteBnsName(rawId);

        res.status(200).json({ bnsVerified: false, bnsName: null, message: 'BNS name removed successfully' });
    } catch (error) {
        logger.error(`Error removing BNS name: ${error.message}`);
        res.status(500).json({ message: error.message });
    }
}