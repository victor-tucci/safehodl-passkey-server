import test from 'node:test';
import assert from 'node:assert/strict';
import { computeVolumeChange24h } from '../src/utils/volumeChange.js';

const HOUR = 3600000;
const NOW = 100 * 24 * HOUR;
// market_chart?days=1 total_volumes: [ts, rolling 24h volume at ts]
const series = (from, to) => [[NOW - 24 * HOUR, from], [NOW - 12 * HOUR, (from + to) / 2], [NOW, to]];

test('compares rolling 24h volume now against 24h ago', () => {
    assert.equal(computeVolumeChange24h(series(800, 1000)), 25);
    assert.equal(computeVolumeChange24h(series(800, 600)), -25);
    assert.equal(computeVolumeChange24h(series(500, 500)), 0);
});

test('no usable data gives null (shown as no value), never 0', () => {
    assert.equal(computeVolumeChange24h(undefined), null);
    assert.equal(computeVolumeChange24h([]), null);
    assert.equal(computeVolumeChange24h([[NOW, 1000]]), null);
    assert.equal(computeVolumeChange24h([[NOW - 24 * HOUR, 0], [NOW, 50]]), null); // zero baseline
});

test('a series much shorter than 24h is treated as incomplete', () => {
    assert.equal(computeVolumeChange24h([[NOW - 2 * HOUR, 100], [NOW, 150]]), null);
});

test('ignores malformed points and unsorted input', () => {
    assert.equal(computeVolumeChange24h([[NOW, 1000], null, ['x', 5], [NOW - 24 * HOUR, 800]]), 25);
});
