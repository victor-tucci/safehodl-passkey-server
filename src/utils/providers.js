import { Web3 } from "web3";
import chains from "./chainList.js";

export const providers = Object.fromEntries(
    chains.map(chain => {
        return [
            chain.name,
            new Web3(chain.url)
        ];
    })
);
