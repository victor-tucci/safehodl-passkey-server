// Load .env before LOG_LEVEL / NODE_ENV are read below.
import 'dotenv/config';
import chalk from 'chalk';

// Debug logs are disabled by default to reduce overhead and avoid exposing sensitive data.
const DEBUG_ENABLED =
  process.env.LOG_LEVEL === 'debug' || process.env.NODE_ENV !== 'production';

export const logger = {
  info: (msg) => console.log(chalk.blue('[INFO]'), msg),
  success: (msg) => console.log(chalk.green('[SUCCESS]'), msg),
  warn: (msg) => console.warn(chalk.yellow('[WARN]'), msg),
  error: (msg) => console.error(chalk.red('[ERROR]'), msg),
  // Accepts a thunk so the message is never built when debug is off.
  debug: (msg) => {
    if (!DEBUG_ENABLED) return;
    console.log(chalk.gray('[DEBUG]'), typeof msg === 'function' ? msg() : msg);
  },
  isDebug: () => DEBUG_ENABLED,
};

// export default logger;
