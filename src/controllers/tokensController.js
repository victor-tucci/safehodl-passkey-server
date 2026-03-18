import { getGasTokens } from '../models/gasTokensmodel.js';
import { getSymbolsFromDB, getPricesAndLogosFromDB } from '../models/tokensModel.js';
import { logger } from '../utils/logger.js';

export async function getGasToken(req, res) {
    const { network } = req.params;
    try {
        const networkLower = network.toLowerCase();
        const gasToken = await getGasTokens(networkLower);
        if (gasToken.length > 0) {
            res.status(200).json({ gasToken });
        } else {
            res.status(200).json({ gasToken: gasToken, message: 'Gas token not found' });
        }
    } catch (error) {
        logger.error('Error fetching gas token:' + error.message);
        res.status(500).json({ message: 'Internal server error' });
    }
}

export async function getSupportedSymbols(req, res) {
    try {
        const symbols = await getSymbolsFromDB();
        const symbolList = symbols.map(token => token.symbol);
        if (symbolList.length > 0) {
            res.status(200).json({ symbols: symbolList });
        } else {
            res.status(404).json({ message: 'Symbols not found' });
        }
    } catch (error) {
        logger.error('Error fetching symbols:' + error.message);
        res.status(500).json({ message: 'Internal server error' });
    }
}

export async function getPricesAndLogos(req, res) {
    try {
        const { userId, tokens } = req.body;

        if (!tokens || !Array.isArray(tokens)) {
            return res.status(400).json({ message: 'Tokens array is required' });
        }

        const tokenList = tokens.map(token => typeof token === 'string' ? token.toUpperCase() : token);
        const prices = await getPricesAndLogosFromDB(tokenList);

        const notFoundTokens = tokenList.filter(token => !prices.some(price => price.symbol === token));
        if (notFoundTokens.length > 0) {
            logger.warn('Prices not found for tokens:' + notFoundTokens);
        }

        if (prices.length === 0) return res.status(400).json({ message: 'No prices found for any tokens' });

        res.status(200).json({ userId: userId, metadata: prices, notFoundTokens: notFoundTokens });

    } catch (error) {
        logger.error('Error fetching prices:' + error.message);
        res.status(500).json({ message: 'Internal server error' });
    }
}