// Central configuration. Importing this module loads .env exactly once, before
// any other module reads process.env, and exposes typed, validated settings.
import 'dotenv/config';

const bool = (value, fallback = false) => {
    if (value == null || value === '') return fallback;
    return ['1', 'true', 'yes', 'on'].includes(String(value).trim().toLowerCase());
};

const list = (value) =>
    String(value || '').split(',').map((entry) => entry.trim()).filter(Boolean);

const positiveInt = (value, fallback) => {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

// Express "trust proxy": a hop count (1), true, or a subnet/IP list. Must be
// set when running behind nginx / a load balancer, otherwise every client
// shares the proxy's IP and rate limiting is useless (or, if set wrongly,
// spoofable through X-Forwarded-For).
const trustProxy = (value) => {
    if (value == null || value === '') return false;
    if (/^\d+$/.test(value)) return Number(value);
    if (['true', 'false'].includes(String(value).toLowerCase())) return bool(value);
    return value;
};

const MIN_JWT_SECRET_LENGTH = 32;

export const config = {
    isProduction: process.env.NODE_ENV === 'production',
    port: positiveInt(process.env.PORT, 4000),
    trustProxy: trustProxy(process.env.TRUST_PROXY),

    db: {
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASS || '',
        database: process.env.DB_NAME || 'testDB',
        connectionLimit: positiveInt(process.env.DB_POOL_SIZE, 50),
    },

    cors: {
        // Empty = allow any origin (native mobile clients do not use CORS at
        // all; restrict this if a browser front-end is ever added).
        origins: list(process.env.CORS_ORIGINS),
    },

    rateLimit: {
        windowMs: positiveInt(process.env.RATE_LIMIT_WINDOW_MS, 60_000),
        general: positiveInt(process.env.RATE_LIMIT_MAX, 300),
        auth: positiveInt(process.env.RATE_LIMIT_AUTH_MAX, 30),
        write: positiveInt(process.env.RATE_LIMIT_WRITE_MAX, 10),
    },

    auth: {
        // When false (default) the legacy rawId-only flow keeps working and
        // tokens are optional. When true, login needs a passkey assertion and
        // the protected endpoints need a Bearer token.
        required: bool(process.env.AUTH_REQUIRED, false),
        jwtSecret: process.env.JWT_SECRET || '',
        jwtExpiresInSeconds: positiveInt(process.env.JWT_EXPIRES_IN_SECONDS, 12 * 60 * 60),
        rpId: (process.env.WEBAUTHN_RP_ID || '').trim(),
        allowedOrigins: list(process.env.WEBAUTHN_ALLOWED_ORIGINS),
        requireUserVerification: bool(process.env.WEBAUTHN_REQUIRE_UV, true),
        challengeTtlMs: positiveInt(process.env.AUTH_CHALLENGE_TTL_SECONDS, 120) * 1000,
    },

    // Reject registrations whose walletAddress is not the address the factory
    // derives from the submitted passkey public key (needs the Infura RPC).
    verifyWalletOnRegister: bool(process.env.VERIFY_WALLET_ON_REGISTER, false),

    bnsRpcUrl: process.env.BNS_RPC_URL || 'http://publicnode3.rpcnode.stream:29095/json_rpc',

    webhookSecrets: list(process.env.ALCHEMY_WEBHOOK_SECRET),
};

export const isJwtConfigured = () => config.auth.jwtSecret.length >= MIN_JWT_SECRET_LENGTH;
export const isPasskeyLoginConfigured = () => isJwtConfigured() && config.auth.rpId !== '';

// Returns problems instead of throwing so the caller decides what is fatal.
export function validateConfig() {
    const errors = [];
    const warnings = [];

    if (config.auth.required) {
        if (!isJwtConfigured()) {
            errors.push(`AUTH_REQUIRED=true needs JWT_SECRET of at least ${MIN_JWT_SECRET_LENGTH} characters`);
        }
        if (!config.auth.rpId) {
            errors.push('AUTH_REQUIRED=true needs WEBAUTHN_RP_ID (the passkey relying-party domain)');
        }
        if (config.auth.allowedOrigins.length === 0) {
            warnings.push('WEBAUTHN_ALLOWED_ORIGINS is empty — passkey assertion origins are not checked');
        }
    } else {
        warnings.push(
            'AUTH_REQUIRED is off — account endpoints accept a bare rawId without proof of passkey ownership'
        );
        if (config.auth.jwtSecret && !isJwtConfigured()) {
            warnings.push(`JWT_SECRET is shorter than ${MIN_JWT_SECRET_LENGTH} characters — token login is disabled`);
        }
    }

    if (config.isProduction) {
        if (!process.env.DB_PASS) errors.push('DB_PASS must be set in production');
        if (!process.env.DB_USER || process.env.DB_USER === 'root') {
            warnings.push('DB_USER is root/unset — use a dedicated least-privilege MySQL user');
        }
        if (config.cors.origins.length === 0) {
            warnings.push('CORS_ORIGINS is empty — any web origin may call the API');
        }
    }

    if (config.webhookSecrets.length === 0) {
        warnings.push('ALCHEMY_WEBHOOK_SECRET is not set — incoming Alchemy webhooks will be rejected');
    }
    if (!process.env.API_KEY) {
        warnings.push('API_KEY (Infura) is not set — balances and BNS validation will fail');
    }
    if (!process.env.ALCHEMY_RPC_API_KEY && !process.env.ALCHEMY_API_KEY) {
        warnings.push('ALCHEMY_RPC_API_KEY is not set — transaction history will be empty');
    }
    if (/^http:\/\//i.test(config.bnsRpcUrl)) {
        warnings.push('BNS_RPC_URL uses plain http — BNS ownership checks can be tampered with in transit');
    }

    return { errors, warnings };
}
