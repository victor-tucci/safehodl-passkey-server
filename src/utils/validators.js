// Request-input validation. Every value that reaches SQL or an upstream API is
// checked to be a plain string/number of the expected shape first — a JSON
// body can carry objects and arrays where a string is expected.

export const isString = (value) => typeof value === 'string';

export const isValidAddress = (value) => isString(value) && /^0x[a-fA-F0-9]{40}$/.test(value);

export const isValidTxHash = (value) => isString(value) && /^0x[a-fA-F0-9]{64}$/.test(value);

// WebAuthn credential id as sent by the app (base64 / base64url text).
export const isValidRawId = (value) => isString(value) && /^[A-Za-z0-9_\-+/=]{8,255}$/.test(value);

export const isValidName = (value) =>
    isString(value) && value.trim().length > 0 && value.length <= 100 && !/[\u0000-\u001f\u007f]/.test(value);

// P-256 coordinate: exactly 32 bytes of hex, optional 0x prefix. Returns the
// bytes, or null when malformed. (Buffer.from(x, 'hex') silently truncates at
// the first non-hex character, so it must never see unvalidated input.)
export function parsePubkeyCoordinate(value) {
    if (!isString(value)) return null;
    const hex = value.startsWith('0x') || value.startsWith('0X') ? value.slice(2) : value;
    if (!/^[a-fA-F0-9]{64}$/.test(hex)) return null;
    return Buffer.from(hex, 'hex');
}

// Stored coordinates are BLOBs on some deployments and 0x-prefixed text on
// others. Always emit exactly one prefix so callers never see 0x0x....
export function toPubkeyHex(value) {
    const hex = Buffer.isBuffer(value)
        ? value.toString('hex')
        : isString(value) ? value.replace(/^(0x)+/i, '') : '';
    if (!/^[a-fA-F0-9]{64}$/.test(hex)) return null;
    return `0x${hex.toLowerCase()}`;
}

export const isValidBnsName = (value) =>
    isString(value) && /^[a-z0-9][a-z0-9-]{0,63}(\.bdx)?$/i.test(value);

export const isValidExpoPushToken = (value) =>
    isString(value) &&
    (/^Expo(nent)?PushToken\[[^\]\s]{1,200}\]$/.test(value) ||
        /^[a-z\d]{8}-[a-z\d]{4}-[a-z\d]{4}-[a-z\d]{4}-[a-z\d]{12}$/i.test(value));

export const isValidSymbol = (value) =>
    isString(value) && value.length > 0 && value.length <= 50 && !/[\s\u0000-\u001f\u007f]/.test(value);

export const isBoundedText = (value, maxLength) =>
    isString(value) && value.trim().length > 0 && value.length <= maxLength;
