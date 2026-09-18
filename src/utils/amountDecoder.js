const ZERO = 0n;

function hexToBigInt(hex) {
    if (typeof hex === 'bigint') return hex;
    if (typeof hex === 'number') return BigInt(Math.floor(hex));
    const s = typeof hex === 'string' ? hex.trim() : String(hex);
    if (s.startsWith('0x') || s.startsWith('0X')) {
        return BigInt(s);
    }
    return BigInt(s);
}

function formatDecimal(integer, fraction, maxDecimals) {
    const intStr = integer.toString();
    if (fraction === '' || maxDecimals === 0) return intStr;

    const trimmed = fraction.slice(0, maxDecimals);
    const stripped = trimmed.replace(/0+$/, '');
    if (stripped === '') return intStr;
    return `${intStr}.${stripped}`;
}

export function decodeAmount(value, decimals, maxDecimals = 6) {
    const bigintValue = hexToBigInt(value);
    if (bigintValue === ZERO) return '0';

    const divisor = 10n ** BigInt(decimals);
    const integer = bigintValue / divisor;
    const remainder = bigintValue % divisor;

    if (remainder === ZERO) return integer.toString();

    const fractionStr = remainder.toString().padStart(decimals, '0');
    return formatDecimal(integer.toString(), fractionStr, maxDecimals);
}

export function isValidAmount(value) {
    try {
        const bigintValue = hexToBigInt(value);
        return bigintValue > ZERO;
    } catch {
        return false;
    }
}
