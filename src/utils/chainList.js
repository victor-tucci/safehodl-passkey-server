import dotenv from 'dotenv';
dotenv.config();

const API_KEY = process.env.API_KEY;
export const MULTICALL3_ADDRESS =
  "0xcA11bde05977b3631167028862bE2a173976CA11";

const chains = [
    {
        name: "ethereum",
        chainId: 11155111,
        symbol: "ETH",
        url: `https://sepolia.infura.io/v3/${API_KEY}`,
    },
    {
        name: "binance",
        chainId: 97,
        symbol: "BNB",
        url: `https://bsc-testnet.infura.io/v3/${API_KEY}`,
    },
];

export default chains;

