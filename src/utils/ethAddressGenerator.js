import dotenv from 'dotenv';
dotenv.config();

import Web3 from 'web3'; // Ensure Web3.js is correctly imported
import SafeHodlFactory from "../abi/SafeHodlFactory.json" with { type: "json" };

const SALT = 21

const SECP256R1_VERIFIER = "0x8999C00F8ca1DB25c86260fdd77889fb9b2CEcaf";
const SAFEHODL_FACTORY = "0x0cA86987e13568500BCC4238a9d6F8988BAF6A86";

export const generateEthAddress = async (pubkeyX, pubkeyY) => {

    const web3 = new Web3(`https://eth-sepolia.g.alchemy.com/v2/${process.env.API_KEY}`);

    const SafeHodlFactoryIn = new web3.eth.Contract(SafeHodlFactory.abi, SAFEHODL_FACTORY);

    const prefix = "0x04";
    const publicKey = prefix + pubkeyX.slice(2) + pubkeyY.slice(2);

    try {
        const estimatedAddress = await SafeHodlFactoryIn.methods.getAddress(
            SECP256R1_VERIFIER,
            publicKey,
            SALT
        ).call();

        return estimatedAddress; //  Return the resolved value
    } catch (error) {
        console.error("Error in getEstimateAddress:", error);
        throw error;
    }

}