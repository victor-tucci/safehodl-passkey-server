import axios from 'axios';
import { config } from '../config/env.js';
import { unavailable } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

/**
 * Resolves a BNS name.
 * Returns the lookup result, or null when the name does not exist.
 * Throws a 503 AppError when the BNS node cannot be reached — "the node is
 * down" must not be reported to users as "this name does not exist".
 */
export async function resolveBnsName(name) {
    // The RPC node requires '.bdx' extension
    const lookupName = name.toLowerCase().endsWith('.bdx') ? name : `${name}.bdx`;

    let response;
    try {
        response = await axios.post(config.bnsRpcUrl, {
            jsonrpc: "2.0",
            id: "0",
            method: "bns_lookup",
            params: { name: lookupName }
        }, {
            headers: { 'Content-Type': 'application/json' },
            timeout: 10_000,
            maxContentLength: 1024 * 1024,
        });
    } catch (error) {
        logger.error("Error resolving BNS name: " + error.message);
        throw unavailable('BNS lookup is temporarily unavailable', { code: 'BNS_UNAVAILABLE' });
    }

    if (response.data?.error || !response.data?.result) {
        logger.debug(() => `BNS lookup miss for ${lookupName}: ` + (response.data?.error?.message || "No result data"));
        return null;
    }

    const result = response.data.result;
    return {
        ...result,
        ethAddress: result.eth_addr_value || null // Map to what the routes expect
    };
}
