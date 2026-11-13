import { logger } from './logger.js';

// An error whose message is safe to show to API clients. Anything that is not
// an AppError is treated as an internal fault: logged in full, reported to the
// client as a generic 500 (SQL text, upstream URLs and stack details never
// leave the server).
export class AppError extends Error {
    constructor(status, message, { code, extra } = {}) {
        super(message);
        this.name = 'AppError';
        this.status = status;
        this.code = code;
        this.extra = extra;
    }
}

export const badRequest = (message, options) => new AppError(400, message, options);
export const unauthorized = (message = 'Unauthorized', options) => new AppError(401, message, options);
export const forbidden = (message = 'Forbidden', options) => new AppError(403, message, options);
export const unavailable = (message = 'Service temporarily unavailable', options) =>
    new AppError(503, message, options);

const describe = (error) => (error && (error.stack || error.message)) || String(error);

// Single place that turns any thrown value into an HTTP response.
export function sendError(res, error, context = 'Request') {
    if (error instanceof AppError) {
        if (error.status >= 500) logger.error(`${context}: ${error.message}`);
        return res.status(error.status).json({
            ...(error.extra || {}),
            message: error.message,
            ...(error.code ? { code: error.code } : {}),
        });
    }

    // express.json() failures
    if (error?.type === 'entity.parse.failed') {
        return res.status(400).json({ message: 'Malformed JSON body' });
    }
    if (error?.type === 'entity.too.large') {
        return res.status(413).json({ message: 'Request body too large' });
    }
    if (error?.type === 'encoding.unsupported' || error?.type === 'charset.unsupported') {
        return res.status(415).json({ message: 'Unsupported encoding' });
    }

    logger.error(`${context} failed: ${describe(error)}`);
    return res.status(500).json({ message: 'Internal server error' });
}

// Wraps an async route so a rejected promise reaches the error middleware
// instead of becoming an unhandled rejection (Express 4 does not do this).
export const asyncHandler = (handler) => (req, res, next) =>
    Promise.resolve(handler(req, res, next)).catch(next);

export function notFoundHandler(_req, res) {
    res.status(404).json({ message: 'Not found' });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, next) {
    if (res.headersSent) return next(error);
    return sendError(res, error, `${req.method} ${req.path}`);
}
