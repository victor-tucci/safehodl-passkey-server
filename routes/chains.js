const API_KEY = "E6rdKvAmcRdAOPsAmWECwzphDQzTFRH-";
const CHAINS = [
  {
    network: "Ethereum",
    symbol: "ETH",
    url: `https://eth-sepolia.g.alchemy.com/v2/${API_KEY}`
  },
  // {
  //   network: "Binance smart chain",
  //   symbol: "BNB",
  //   url: `https://bnb-testnet.g.alchemy.com/v2/${API_KEY}`
  // },
  {
    network: "Polygon",
    symbol: "POL",
    url: `https://polygon-amoy.g.alchemy.com/v2/${API_KEY}`
  }
];

export default CHAINS;