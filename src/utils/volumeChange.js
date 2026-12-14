// 24h volume change from CoinGecko's /coins/{id}/market_chart?days=1 response.
//
// Each `total_volumes` point is [timestampMs, rolling 24h volume at that time],
// covering the last 24h. So the first point is the rolling 24h volume ~24h ago
// and the last point is the rolling 24h volume now:
//
//   change % = (last − first) / first × 100
//
// This is how CoinGecko / CoinMarketCap define "volume change 24h". Both points
// come from the same series, so they share one source and methodology.

// A series covering less than this is treated as incomplete (no value).
const MIN_SPAN_MS = 20 * 60 * 60 * 1000; // 20h

export function computeVolumeChange24h(totalVolumes) {
    if (!Array.isArray(totalVolumes)) return null;

    const points = totalVolumes.filter(p =>
        Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && p[1] > 0
    );
    if (points.length < 2) return null;

    points.sort((a, b) => a[0] - b[0]);
    const [firstTs, firstVolume] = points[0];
    const [lastTs, lastVolume] = points[points.length - 1];
    if (lastTs - firstTs < MIN_SPAN_MS) return null;

    return ((lastVolume - firstVolume) / firstVolume) * 100;
}
