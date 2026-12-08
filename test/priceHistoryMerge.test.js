import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeAllHistory } from '../src/utils/priceHistoryMerge.js';

const DAY = 86400000;

test('empty ALL is seeded with the 1Y series', () => {
    const oneYear = [[10 * DAY, 1], [11 * DAY, 2]];
    assert.deepEqual(mergeAllHistory([], oneYear), oneYear);
    assert.deepEqual(mergeAllHistory(null, oneYear), oneYear);
});

test('older ALL points are kept, overlapping window is replaced by fresh 1Y', () => {
    const existing = [[1 * DAY, 100], [2 * DAY, 101], [3 * DAY, 102], [3 * DAY + 5000, 999]];
    const fresh = [[3 * DAY, 200], [4 * DAY, 201], [4 * DAY + 7000, 202]];
    assert.deepEqual(mergeAllHistory(existing, fresh), [
        [1 * DAY, 100], [2 * DAY, 101],
        [3 * DAY, 200], [4 * DAY, 201], [4 * DAY + 7000, 202],
    ]);
});

test('ALL grows across repeated daily merges', () => {
    let all = [];
    for (let d = 0; d < 5; d++) {
        const window = [[(d + 1) * DAY, d], [(d + 2) * DAY, d + 0.5]]; // rolling 2-day "year"
        all = mergeAllHistory(all, window);
    }
    assert.deepEqual(all.map(p => p[0] / DAY), [1, 2, 3, 4, 5, 6]);
});

test('empty or invalid fresh data leaves ALL unchanged', () => {
    const existing = [[1 * DAY, 1], [2 * DAY, 2]];
    assert.deepEqual(mergeAllHistory(existing, []), existing);
    assert.deepEqual(mergeAllHistory(existing, undefined), existing);
    assert.deepEqual(mergeAllHistory(existing, [[null, 1], 'x']), existing);
});

test('unsorted input is sorted', () => {
    assert.deepEqual(mergeAllHistory([], [[3, 1], [1, 2], [2, 3]]), [[1, 2], [2, 3], [3, 1]]);
});
