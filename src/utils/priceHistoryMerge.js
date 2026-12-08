// CoinGecko's public API only serves the last 365 days of history, so
// `days=max` is rejected (HTTP 401). Instead, the ALL range is built up over
// time: every 1Y fetch is merged into the stored ALL series.
//
// Points are [timestampMs, price] pairs, as returned by /market_chart.
// The fresh 1Y series wins for the window it covers; stored ALL points older
// than that window are kept. This avoids duplicate days and drops the stale
// "latest price" point CoinGecko appends to each response.
export function mergeAllHistory(existingAll, freshOneYear) {
    const fresh = sanitize(freshOneYear);
    if (fresh.length === 0) return sanitize(existingAll);

    const windowStart = fresh[0][0];
    const older = sanitize(existingAll).filter(([ts]) => ts < windowStart);
    return older.concat(fresh);
}

function sanitize(points) {
    if (!Array.isArray(points)) return [];
    return points
        .filter(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
        .sort((a, b) => a[0] - b[0]);
}
