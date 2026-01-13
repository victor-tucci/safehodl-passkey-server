import express from 'express';

const router = express.Router();

/**
 * Beldex transaction callback
 * Example:
 * GET /beldexlikedaemoncallback/tx?cryptoCode=bdx&hash=abc123
 */
router.get('/beldexlikedaemoncallback/tx', async (req, res) => {
    console.log('Received BDX TX callback with query:', req.query);
  try {
    const { cryptoCode, hash } = req.query;

    // Basic validation
    if (!cryptoCode || !hash) {
      return res.status(400).json({
        success: false,
        message: 'Missing required query parameters: cryptoCode or hash'
      });
    }

    if (cryptoCode.toLowerCase() !== 'bdx') {
      return res.status(400).json({
        success: false,
        message: 'Unsupported cryptoCode'
      });
    }

    if (cryptoCode.toLowerCase() !== 'bdx') {
      return res.status(400).json({
        success: false,
        message: 'Unsupported cryptoCode'
      });
    }

    // Log for debugging / audit
    console.log('[BDX TX CALLBACK]', {
      cryptoCode,
      hash
    });

    /**
     * TODO:
     * 1. Call wallet RPC: get_transfer_by_txid
     * 2. Extract account_index, address_index, amount
     * 3. Credit user
     * 4. Store txid to avoid double processing
     */

    // Acknowledge callback
    return res.status(200).json({
      success: true,
      message: 'Transaction callback received',
      txid: hash
    });

  } catch (error) {
    console.error('BDX TX CALLBACK ERROR:', error);

    return res.status(500).json({
      success: false,
      message: 'Internal server error'
    });
  }
});

export default router;
