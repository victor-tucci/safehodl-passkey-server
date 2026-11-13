import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { config, isJwtConfigured, isPasskeyLoginConfigured } from '../config/env.js';
import { unauthorized, unavailable } from '../utils/errors.js';
import { logger } from '../utils/logger.js';

// Passkey (WebAuthn) login: the server issues a random challenge, the device
// signs it with the passkey's private key, and the server verifies the
// signature against the P-256 public key stored at registration. Knowing a
// rawId alone is no longer enough to act as that user. A successful login
// returns a short-lived JWT used as a Bearer token on protected endpoints.

const JWT_ISSUER = 'safehodl-passkey-server';
const JWT_ALGORITHM = 'HS256';

// ---------------------------------------------------------------------------
// Challenges — single use, short lived, bound to the rawId that asked.
// Held in memory: with several server instances behind a load balancer this
// needs sticky sessions or a shared store (Redis / MySQL).
// ---------------------------------------------------------------------------
const MAX_PENDING_CHALLENGES = 10_000;
const pendingChallenges = new Map(); // challenge (base64url) -> { rawId, expiresAt }

function pruneChallenges(now = Date.now()) {
    for (const [challenge, entry] of pendingChallenges) {
        if (entry.expiresAt <= now) pendingChallenges.delete(challenge);
    }
    // Map iterates in insertion order, so this evicts the oldest first.
    while (pendingChallenges.size >= MAX_PENDING_CHALLENGES) {
        pendingChallenges.delete(pendingChallenges.keys().next().value);
    }
}

export function issueChallenge(rawId) {
    pruneChallenges();
    const challenge = crypto.randomBytes(32).toString('base64url');
    pendingChallenges.set(challenge, { rawId, expiresAt: Date.now() + config.auth.challengeTtlMs });
    return { challenge, expiresIn: Math.floor(config.auth.challengeTtlMs / 1000) };
}

function consumeChallenge(challenge, rawId) {
    const entry = pendingChallenges.get(challenge);
    if (!entry) return false;
    pendingChallenges.delete(challenge); // single use, even when the check below fails
    return entry.rawId === rawId && entry.expiresAt > Date.now();
}

// ---------------------------------------------------------------------------
// Assertion verification
// ---------------------------------------------------------------------------
const MAX_FIELD_LENGTH = 4096;

function decodeBase64(value, field) {
    if (typeof value !== 'string' || value.length === 0 || value.length > MAX_FIELD_LENGTH ||
        !/^[A-Za-z0-9_\-+/]+={0,2}$/.test(value)) {
        throw new Error(`${field} is not valid base64url`);
    }
    // Node's base64 decoder accepts both the standard and URL-safe alphabets.
    return Buffer.from(value, 'base64');
}

function publicKeyFromCoordinates(pubkeyX, pubkeyY) {
    return crypto.createPublicKey({
        key: {
            kty: 'EC',
            crv: 'P-256',
            x: Buffer.from(pubkeyX).toString('base64url'),
            y: Buffer.from(pubkeyY).toString('base64url'),
        },
        format: 'jwk',
    });
}

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;

function checkAssertion({ rawId, pubkeyX, pubkeyY, assertion }) {
    if (!assertion || typeof assertion !== 'object' || Array.isArray(assertion)) {
        throw new Error('assertion missing');
    }

    const clientDataBytes = decodeBase64(assertion.clientDataJSON, 'clientDataJSON');
    const authenticatorData = decodeBase64(assertion.authenticatorData, 'authenticatorData');
    const signature = decodeBase64(assertion.signature, 'signature');

    let clientData;
    try {
        clientData = JSON.parse(clientDataBytes.toString('utf8'));
    } catch {
        throw new Error('clientDataJSON is not JSON');
    }

    if (clientData?.type !== 'webauthn.get') throw new Error('unexpected clientData type');

    if (typeof clientData.challenge !== 'string') throw new Error('challenge missing');
    const challenge = decodeBase64(clientData.challenge, 'challenge').toString('base64url');
    if (!consumeChallenge(challenge, rawId)) throw new Error('unknown, expired or reused challenge');

    const { allowedOrigins, rpId, requireUserVerification } = config.auth;
    if (allowedOrigins.length > 0 && !allowedOrigins.includes(clientData.origin)) {
        throw new Error(`origin not allowed: ${String(clientData.origin).slice(0, 200)}`);
    }

    // authenticatorData = rpIdHash (32) | flags (1) | signCount (4) | ...
    if (authenticatorData.length < 37) throw new Error('authenticatorData too short');
    const expectedRpIdHash = crypto.createHash('sha256').update(rpId).digest();
    if (!crypto.timingSafeEqual(authenticatorData.subarray(0, 32), expectedRpIdHash)) {
        throw new Error('rpId hash mismatch');
    }
    const flags = authenticatorData[32];
    if (!(flags & FLAG_USER_PRESENT)) throw new Error('user presence flag not set');
    if (requireUserVerification && !(flags & FLAG_USER_VERIFIED)) {
        throw new Error('user verification flag not set');
    }

    // The authenticator signs authenticatorData || SHA-256(clientDataJSON)
    // with ECDSA P-256 / SHA-256, DER encoded.
    const signedData = Buffer.concat([
        authenticatorData,
        crypto.createHash('sha256').update(clientDataBytes).digest(),
    ]);
    const publicKey = publicKeyFromCoordinates(pubkeyX, pubkeyY);
    if (!crypto.verify('sha256', signedData, publicKey, signature)) {
        throw new Error('signature mismatch');
    }
}

/**
 * Verifies a WebAuthn assertion for `rawId` against the stored public key.
 * Throws a 401 AppError on any failure; the precise reason is only logged.
 */
export function verifyAssertion({ rawId, pubkeyX, pubkeyY, assertion }) {
    if (!isPasskeyLoginConfigured()) {
        throw unavailable('Passkey login is not configured on this server', { code: 'AUTH_NOT_CONFIGURED' });
    }
    try {
        checkAssertion({ rawId, pubkeyX, pubkeyY, assertion });
    } catch (error) {
        logger.warn(`[AUTH] Assertion rejected for rawId=${rawId}: ${error.message}`);
        throw unauthorized('Invalid credentials', { code: 'INVALID_ASSERTION' });
    }
}

// ---------------------------------------------------------------------------
// Session tokens
// ---------------------------------------------------------------------------
export function issueToken(user) {
    if (!isJwtConfigured()) {
        throw unavailable('Token login is not configured on this server', { code: 'AUTH_NOT_CONFIGURED' });
    }
    const expiresIn = config.auth.jwtExpiresInSeconds;
    const token = jwt.sign({ sub: user.rawId, uid: user.id }, config.auth.jwtSecret, {
        algorithm: JWT_ALGORITHM,
        issuer: JWT_ISSUER,
        expiresIn,
    });
    return { token, expiresIn };
}

/** Returns { rawId, userId } or throws a 401 AppError. */
export function verifyToken(token) {
    if (!isJwtConfigured()) throw unauthorized('Invalid or expired token', { code: 'INVALID_TOKEN' });
    try {
        // Pinning the algorithm blocks "alg: none" and algorithm-swap tokens.
        const payload = jwt.verify(token, config.auth.jwtSecret, {
            algorithms: [JWT_ALGORITHM],
            issuer: JWT_ISSUER,
        });
        if (typeof payload?.sub !== 'string') throw new Error('subject missing');
        return { rawId: payload.sub, userId: payload.uid };
    } catch {
        throw unauthorized('Invalid or expired token', { code: 'INVALID_TOKEN' });
    }
}

// Test hook.
export function _resetChallenges() {
    pendingChallenges.clear();
}
