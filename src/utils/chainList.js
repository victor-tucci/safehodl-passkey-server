import dotenv from 'dotenv';
dotenv.config();

const API_KEY = process.env.API_KEY;

const chains = [
    {
        name: "ethereum",
        symbol: "ETH",
        url: `https://eth-sepolia.g.alchemy.com/v2/${API_KEY}`
    },
    {
        name: "binance",
        symbol: "BNB",
        url: `https://bnb-testnet.g.alchemy.com/v2/${API_KEY}`
    },
    // {
    //     name: "polygon",
    //     symbol: "POL",
    //     url: `https://polygon-amoy.g.alchemy.com/v2/${API_KEY}`
    // }
];
export default chains;