import dotenv from 'dotenv';
dotenv.config();

import Web3 from 'web3';
import SafeHodlFactory from "../abi/SafeHodlFactory.json" with { type: "json" };
import chains from './chainList.js';

const SALT = 21

const SECP256R1_VERIFIER = "0xaFadeEdE03b38E629f1353A955b2F9ACDa0adef1";
const SAFEHODL_FACTORY = "0x7259A0AB40178E45E22F072E59423838f30985a4";

const ethereumChain = chains.find(c => c.name === "ethereum");

export const generateEthAddress = async (pubkeyX, pubkeyY) => {

    const web3 = new Web3(ethereumChain.url);

    const SafeHodlFactoryIn = new web3.eth.Contract(SafeHodlFactory.abi, SAFEHODL_FACTORY);

    const prefix = "0x04";
    const publicKey = prefix + pubkeyX.slice(2) + pubkeyY.slice(2);

    try {
        const estimatedAddress = await SafeHodlFactoryIn.methods.getAddress(
            SECP256R1_VERIFIER,
            publicKey,
            SALT
        ).call();

        return estimatedAddress;
    } catch (error) {
        console.error("Error in getEstimateAddress:", error);
        throw error;
    }
}
