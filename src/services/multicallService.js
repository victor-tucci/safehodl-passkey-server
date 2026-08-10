import { ERC20_ABI } from "../abi/erc20Abi.js";
import { MULTICALL3_ABI } from "../abi/multicall3Abi.js";

/**
 * Fetch ERC20 balances using Multicall3
 *
 * @param {Web3} web3
 * @param {string} multicallAddress
 * @param {string} walletAddress
 * @param {Array} supportedTokens
 * @returns {Array<{token: Object, balance: string}>}
 */
const BALANCE_OF_ABI = ERC20_ABI.find((entry) => entry.name === "balanceOf");

// Multicall3 is deployed at the same address on every chain, so one contract
// instance per Web3 provider is enough. Rebuilding it (and an ERC20 contract
// per token) on every request meant re-parsing ABIs on each balance lookup.
const multicallCache = new WeakMap();

function getMulticall(web3, multicallAddress) {
    let contract = multicallCache.get(web3);
    if (!contract) {
        contract = new web3.eth.Contract(MULTICALL3_ABI, multicallAddress);
        multicallCache.set(web3, contract);
    }
    return contract;
}

export async function getTokenBalancesWithMulticall(
    web3,
    multicallAddress,
    walletAddress,
    supportedTokens
) {
    const multicall = getMulticall(web3, multicallAddress);

    // balanceOf(walletAddress) encodes to the same calldata for every token —
    // only the target address differs — so encode once and reuse. Previously
    // this built a throwaway ERC20 contract per token just to reach
    // .encodeABI().
    const callData = web3.eth.abi.encodeFunctionCall(BALANCE_OF_ABI, [walletAddress]);

    const calls = supportedTokens.map((token) => ({
        target: token.contract_address,
        allowFailure: true,
        callData,
    }));

    // Execute one Multicall request
    const results = await multicall.methods
        .aggregate3(calls)
        .call();

    // Decode balances
    return results.map((result, index) => {
        const token = supportedTokens[index];

        if (!result.success || result.returnData === "0x") {
            return {
                token,
                balance: "0",
            };
        }

        const balance = web3.eth.abi.decodeParameter(
            "uint256",
            result.returnData
        );

        return {
            token,
            balance,
        };
    });
}