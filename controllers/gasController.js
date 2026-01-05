import {getGasTokens, getTokenSymbols} from '../models/gasTokenModel.js';

export const gastokenRoutes = async (req, res) => {
    try {
        const { network } = req.body;
        const networkLower = network.toLowerCase();
        const tokens = await getGasTokens(networkLower);
        res.status(200).json({ tokens });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
}

export const tokenSymbolRoutes = async (req, res) => {
    try {
        const symbols = await getTokenSymbols();
        const symbolList = symbols.map(token => token.symbol);
        res.status(200).json({ symbols: symbolList });
    } catch (error) {
        res.status(500).json({ message: error.message });
    }
};