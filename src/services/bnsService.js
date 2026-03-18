import axios from 'axios';
import { logger } from '../utils/logger.js';

export async function resolveBnsName(name) {
    try {
        // The RPC node requires '.bdx' extension
        const lookupName = name.endsWith('.bdx') ? name : `${name}.bdx`;

        const response = await axios.post('http://publicnode3.rpcnode.stream:29095/json_rpc', {
            jsonrpc: "2.0",
            id: "0",
            method: "bns_lookup",
            params: { name: lookupName }
        }, {
            headers: { 'Content-Type': 'application/json' }
        });

        if (response.data.error || !response.data.result) {
            logger.error(`BNS lookup error for ${lookupName}: ` + (response.data.error?.message || "No result data"));
            return null;
        }

        const result = response.data.result;
        return {
            ...result,
            ethAddress: result.eth_addr_value || null // Map to what the routes expect
        };
    } catch (error) {
        logger.error("Error resolving BNS name: " + error.message);
        return null;
    }
}

