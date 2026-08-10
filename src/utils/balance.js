import { Web3 } from "web3";
import chains from './chainList.js';
import { providers } from './providers.js';
import { ERC20_ABI } from '../abi/erc20Abi.js';
import { logger } from "./logger.js";

const contractCache = new Map();

// Cache ERC20 decimals per network and contract to reduce repeated RPC calls.
const decimalsCache = new Map();

function getContract(web3, network, address) {
    const key = `${network}:${address.toLowerCase()}`;
    if (!contractCache.has(key)) {
        contractCache.set(key, new web3.eth.Contract(ERC20_ABI, address.toLowerCase()));
    }
    return contractCache.get(key);
}

async function getDecimals(contract, network, address) {
    const key = `${network}:${address.toLowerCase()}`;
    if (!decimalsCache.has(key)) {
        decimalsCache.set(key, Number(await contract.methods.decimals().call()));
    }
    return decimalsCache.get(key);
}

export const fetchBalance = async (network, address) => {
    const chain = chains.find(chain => chain.name.toLowerCase() === network.toLowerCase());
    if (!chain) throw new Error("Invalid network");

    const web3 = providers[chain.name];
    if (!web3.utils.isAddress(address)) throw new Error("Invalid address");

    try {
        const balance = await web3.eth.getBalance(address);
        return Number(web3.utils.fromWei(balance, "ether"));
    } catch (error) {
        logger.error({ operation: 'fetchBalance', network, wallet: address, error: error.message });
        throw new Error("Error fetching balance");
    }
}

export const fetchERC20Balance = async (network, tokenAddress, address) => {
    const chain = chains.find(chain => chain.name.toLowerCase() === network.toLowerCase());
    if (!chain) throw new Error("Invalid network");

    const web3 = providers[chain.name];
    const normalizedToken = tokenAddress.toLowerCase();
    const normalizedUser = address.toLowerCase();
    if (!web3.utils.isAddress(normalizedToken) || !web3.utils.isAddress(normalizedUser)) {
        logger.error({ operation: 'fetchERC20Balance', network, contract: tokenAddress, wallet: address, error: 'invalid address' });
        throw new Error("Invalid address or contract address");
    }

    try {
        const contract = getContract(web3, chain.name, normalizedToken);
// Reuse cached decimals to reduce RPC calls.
        const [balance, decimals] = await Promise.all([
            contract.methods.balanceOf(normalizedUser).call(),
            getDecimals(contract, chain.name, normalizedToken),
        ]);
        return Number(balance) / (10 ** Number(decimals));
    } catch (error) {
        logger.error({ operation: 'fetchERC20Balance', network, contract: tokenAddress, wallet: address, error: error.message });
        throw new Error("Error fetching ERC20 balance");
    }
}

export async function getBalance(network, address) {
    try {
        const balance = await fetchBalance(network, address);
        return { status: 200, balance };
    } catch (error) {
        if (error.message === "Invalid address" || error.message === "Invalid network") {
            return { status: 400, error: error.message };
        }
        return { status: 500, error: error.message };
    }
}
