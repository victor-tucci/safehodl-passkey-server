import { getGasTokens } from '../models/gasTokensmodel.js';
import { getSymbolsFromDB, getPricesAndLogosFromDB, getCoinDetails } from '../models/tokensModel.js';
import { getAllPriceHistoriesWithFallback, VALID_RANGES } from '../services/priceHistoryService.js';
import { fetchSingleMetadata } from '../services/coinsService.js';
import { logger } from '../utils/logger.js';

export async function getCoinDetailsEndpoint(req, res) {
    const { symbol } = req.params;
    try {
        const details = await getCoinDetails(symbol);
        if (details) {
            // If metadata is missing, fetch it on-demand in the background
            if (!details.description && !details.website && !details.twitter && !details.explorer) {
                fetchSingleMetadata(symbol);
            }
            res.status(200).json({ success: true, data: details });
        } else {
            res.status(404).json({ success: false, message: 'Coin not found' });
        }
    } catch (error) {
        logger.error('Error in getCoinDetailsEndpoint:' + error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
}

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

export async function getChartData(req, res) {
    const { symbol } = req.params;
    logger.debug(() => `Received request for chart data: ${symbol} range=${req.query.range || 'all'}`);

// Fetch only the requested chart ranges to reduce response size.
    const requestedRanges = req.query.range
        ? String(req.query.range)
            .split(',')
            .map(r => r.trim().toUpperCase())
            .filter(r => VALID_RANGES.includes(r))
        : null;

    if (req.query.range && (!requestedRanges || requestedRanges.length === 0)) {
        return res.status(400).json({
            success: false,
            message: `Invalid range. Expected one of: ${VALID_RANGES.join(', ')}`,
        });
    }

    try { 
        const resultMap = await getAllPriceHistoriesWithFallback(symbol, requestedRanges);

        if (Object.keys(resultMap).length === 0) {
            return res.status(404).json({ success: false, message: 'Chart data not found for this symbol' });
        }

        const data = {};
        for (const [range, entry] of Object.entries(resultMap)) {
            data[range] = {
                chart_data: JSON.parse(entry.chart_data),
            };
        }

        res.status(200).json({
            success: true,
            data,
        });
    } catch (error) {
        logger.error('Error in getChartData:' + error.message);
        res.status(500).json({ success: false, message: 'Internal server error' });
    }
}