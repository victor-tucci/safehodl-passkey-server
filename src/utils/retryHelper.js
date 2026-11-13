import { logger } from './logger.js';

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export async function retryWithBackoff(
    fn,
    options = {}
) {

    const {
        retries = 5,
        initialDelay = 2000,
        factor = 2,
        maxDelay = 30000,
    } = options;

    let attempt = 0;
    let delay = initialDelay;

    while (attempt <= retries) {

        try {

            return await fn();

        } catch (error) {

            attempt++;

            const status = error?.response?.status;

            // No HTTP response at all: the request died in transit (timeout,
            // reset, DNS hiccup). Safe to retry for the idempotent calls this
            // helper is used for.
            const networkError =
                !error?.response &&
                ['ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN', 'EPIPE'].includes(error?.code);

            const retryable =
                networkError ||
                status === 429 ||
                status === 500 ||
                status === 502 ||
                status === 503 ||
                status === 504;

            if (!retryable || attempt > retries) {

                logger.error(
                    `Retry failed after ${attempt} attempts: ${error.message}`
                );

                throw error;
            }


            await sleep(delay);

            delay = Math.min(delay * factor, maxDelay);
        }
    }
}