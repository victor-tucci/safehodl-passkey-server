import { Web3 } from 'web3';

import chains, { MULTICALL3_ADDRESS } from "./chainList.js";
import { providers } from './providers.js';
import { ERC20_ABI } from '../abi/erc20Abi.js';
import { logger } from './logger.js';
import { getSupportedTokensByChain } from '../models/supportedTokensModel.js';
import { getTokenBalancesWithMulticall } from "../services/multicallService.js";

async function fetchBalances(chain, address) {

    logger.debug(`fetchBalances() -> ${chain.name}`);

    if (!Web3.utils.isAddress(address)) {
        throw new Error("Invalid wallet address");
    }

    try {
        const web3 = providers[chain.name];

        // The native balance RPC and the supported-token DB lookup are
        // independent; running them in sequence added a full round trip.
        const [nativeBalance, supportedTokens] = await Promise.all([
            web3.eth.getBalance(address),
            getSupportedTokensByChain(chain.chainId),
        ]);

        const rows = [];

        rows.push({
            Chain: chain.name,
            Symbol: chain.symbol,
            Balance: Number(web3.utils.fromWei(nativeBalance, 'ether')),
            Decimals: 18,
            Contract: '',
        });

        logger.debug(() => `nativeBalance: ${nativeBalance} formatted: ${Number(web3.utils.fromWei(nativeBalance, 'ether'))}`);
        logger.debug(() => `Supported tokens for ${chain.name}: ${supportedTokens.map(t => t.symbol).join(', ')}`);

        const validTokens = supportedTokens.filter(token => {
            const addr = token.contract_address.toLowerCase();
            if (!Web3.utils.isAddress(addr)) {
                logger.warn({
                    operation: 'fetchBalances',
                    chain: chain.name,
                    token: token.symbol,
                    contract: token.contract_address,
                    error: 'invalid contract address',
                });
                return false;
            }
            token.contract_address = addr;
            return true;
        });

        const results = await getTokenBalancesWithMulticall(web3, MULTICALL3_ADDRESS, address, validTokens);

        for (const result of results) {

            const { token, balance } = result;
            

            logger.debug(() => `Token: ${token.symbol}, Balance: ${balance}`);

            if (balance == 0) continue;

            const decimals = token.decimals || 18;
            const formatted =
                Number(balance) / (10 ** Number(decimals));

            if (formatted === 0) continue;

            rows.push({
                Chain: chain.name,
                Symbol: token.symbol,
                Balance: formatted,
                Decimals: decimals,
                Contract: token.contract_address,
            });
        }

        return rows;
    } catch (error) {
        logger.error(JSON.stringify({
            operation: 'fetchBalances',
            chain: chain.name,
            wallet: address,
            error: error.message,
            code: error.code,
        }));
        logger.debug(() => `Full error: ${error.stack || error}`);
        return [];
    }
}

export const getMylist = async (address) => {

    logger.debug(() => `getMylist() called for ${address}`);

    const results = await Promise.allSettled(
        chains.map(chain => fetchBalances(chain, address))
    );
    return results
        .filter(r => r.status === 'fulfilled')
        .map(r => r.value)
        .flat();
}
