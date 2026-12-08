import { ensureUsersSchema } from '../models/usersModel.js';
import { ensureTokensSchema } from '../models/tokensModel.js';
import { ensurePriceHistorySchema } from '../models/priceHistoryModel.js';
import { ensureFeedbackSchema } from '../models/feedbackModel.js';
import { ensureNotificationSchema } from '../models/notificationModel.js';
import { ensureSupportedTokensSchema } from '../models/supportedTokensModel.js';
import { ensureGasTokensSchema } from '../models/gasTokensmodel.js';
import { ensureTokenNotificationSchema } from '../models/tokenNotificationModel.js';
import { logger } from '../utils/logger.js';

// Creates/migrates every table the server owns, in dependency order:
// feedback and notifications have foreign keys to users, price history and
// live stats to tokens — so the parents must exist first. (users used to be
// created last, which broke startup on an empty database.)
// Throws on failure: serving requests against a half-built schema only moves
// the error to the first user.
export async function ensureSchemas() {
    await ensureUsersSchema();
    await ensureTokensSchema();
    await ensurePriceHistorySchema();
    await ensureFeedbackSchema();
    await ensureNotificationSchema();
    await ensureTokenNotificationSchema();
    await ensureSupportedTokensSchema();
    await ensureGasTokensSchema();
    logger.info('Database schema ensured');
}
