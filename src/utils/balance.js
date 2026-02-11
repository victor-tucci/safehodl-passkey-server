import Web3 from "web3";
import chains from './chainList.js';
import { logger } from "./logger.js";


export const fetchBalance = async (network, address) => {
    const chain = chains.find(chain => chain.name.toLowerCase() === network.toLowerCase());
    if (!chain) {
        return "Invalid network";
    }
    const web3 = new Web3(chain.url);
    if (web3.utils.isAddress(address)) {  // Validate address
        try {
            const balance = await web3.eth.getBalance(address);
            const formattedBalance = web3.utils.fromWei(balance, "ether");
            return +formattedBalance;
        } catch (error) {
            logger.error("Error fetching balance:" + error);
            return "Error fetching balance";
        }
    } else {
        logger.error("Invalid address:" + address);
        return "Invalid address";
    }
}

export const fetchERC20Balance = async (network, tokenAddress, address) => {
    const chain = chains.find(chain => chain.name.toLowerCase() === network.toLowerCase());
    if (!chain) {
        return "Invalid network";
    }
    const web3 = new Web3(chain.url);
    // ABI for the ERC20 `balanceOf` method
    const erc20ABI = [
        {
            constant: true,
            inputs: [{ name: '_owner', type: 'address' }],
            name: 'balanceOf',
            outputs: [{ name: 'balance', type: 'uint256' }],
            type: 'function',
        },
        {
            constant: true,
            inputs: [],
            name: 'decimals',
            outputs: [{ name: '', type: 'uint8' }],
            type: 'function',
        }
    ];

    if (web3.utils.isAddress(tokenAddress) && web3.utils.isAddress(address)) {
        try {
            const tokenContract = new web3.eth.Contract(erc20ABI, tokenAddress);
            const balance = await tokenContract.methods.balanceOf(address).call();
            const decimals = await tokenContract.methods.decimals().call();
            const formattedBalance = Number(balance) / (10 ** Number(decimals));
            return +formattedBalance;
        } catch (error) {
            logger.error("Error fetching ERC20 balance:" + error);
            return "Error fetching ERC20 balance";
        }
    } else {
        logger.error("Invalid address or contract address:" + tokenAddress + " " + address);
        return "Invalid address or contract address";
    }
}

export async function getBalance(network, address) {
    const balance = await fetchBalance(network, address);

    if (balance === "Invalid address") {
        return { status: 400, error: balance };
    }
    if (balance === "Error fetching balance") {
        return { status: 500, error: balance };
    }
    if (balance === "Invalid network") {
        return { status: 400, error: balance };
    }

    return { status: 200, balance };
}