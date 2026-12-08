import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';

import dotenv from 'dotenv';
dotenv.config();

// Per-token notification bell: API validation (no database needed) and, when a
// MySQL database is reachable (same DB_* settings as the server), storage and
// the webhook -> push gate. Test users are removed afterwards.
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-test-secret-test-secret-0123456789';

const express = (await import('express')).default;
const authRoutes = (await import('../src/routes/authRoutes.js')).default;
const { errorHandler } = await import('../src/utils/errors.js');
const auth = await import('../src/services/authService.js');
const pool = (await import('../src/config/db.js')).default;
const users = await import('../src/models/usersModel.js');
const prefs = await import('../src/models/tokenNotificationModel.js');
const { ensureSchemas } = await import('../src/config/schema.js');
const { sendReceiveNotification } = await import('../src/services/notificationService.js');
const { processTransactionWebhook } = await import('../src/services/transactionService.js');

const SEPOLIA = 11155111;
const BSC_TESTNET = 97;
const TOKEN = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';

// ---------------------------------------------------------------------------
// HTTP harness: the real auth router, as server.js mounts it.
// ---------------------------------------------------------------------------
const app = express();
app.use(express.json({ limit: '50kb' }));
app.use('/api/auth', authRoutes);
app.use(errorHandler);
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}/api/auth`;

const post = async (path, body, headers = {}) => {
    const response = await fetch(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
};

// ---------------------------------------------------------------------------
// Database (optional)
// ---------------------------------------------------------------------------
let dbAvailable = false;
try {
    const connection = await pool.getConnection();
    connection.release();
    await ensureSchemas();
    dbAvailable = true;
} catch (error) {
    console.warn(`[tokenNotifications.test] No database (${error.message}); storage tests are skipped.`);
}
const dbTest = (name, fn) => test(name, { skip: !dbAvailable && 'database not reachable' }, fn);

const createdRawIds = [];
let counter = 0;
async function createTestUser() {
    counter += 1;
    const rawId = `token-notif-test-${counter}-${Date.now()}`;
    const coordinate = () => Buffer.from(crypto.randomBytes(32).map((b) => 0x41 + (b % 0x3e)));
    const wallet = `0x${crypto.randomBytes(20).toString('hex')}`;
    await users.createUser('notif-test', rawId, coordinate(), coordinate(), wallet);
    createdRawIds.push(rawId);
    const user = await users.findUserByRawId(rawId);
    return { rawId, id: user.id, wallet };
}

test.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (dbAvailable && createdRawIds.length > 0) {
        const placeholders = createdRawIds.map(() => '?').join(', ');
        const [rows] = await pool.query(`SELECT id FROM users WHERE rawId IN (${placeholders})`, createdRawIds);
        const ids = rows.map((row) => row.id);
        if (ids.length > 0) {
            const idList = ids.map(() => '?').join(', ');
            await pool.query(`DELETE FROM notifications WHERE user_id IN (${idList})`, ids);
            await pool.query(`DELETE FROM muted_token_notifications WHERE user_id IN (${idList})`, ids);
            await pool.query(`DELETE FROM users WHERE id IN (${idList})`, ids);
        }
    }
    await pool.end();
});

// ---------------------------------------------------------------------------
// Validation (runs without a database: rejected before any query)
// ---------------------------------------------------------------------------
test('set: rejects bad input with 400', async () => {
    const valid = { rawId: 'credential-id-AAAA1111', network: 'ethereum', tokenAddress: '', enabled: false };

    for (const body of [
        { ...valid, enabled: 'false' },
        { ...valid, enabled: undefined },
        { ...valid, network: 'solana' },
        { ...valid, network: { $ne: 1 } },
        { ...valid, tokenAddress: '0x1234' },
        { ...valid, tokenAddress: ['0x'] },
        { ...valid, rawId: { rawId: 1 } },
        { ...valid, rawId: 'x' },
    ]) {
        const { status, body: json } = await post('/token-notification', body);
        assert.equal(status, 400, `expected 400 for ${JSON.stringify(body)}, got ${status} ${JSON.stringify(json)}`);
        assert.ok(json.message);
    }
});

test('get: rejects a missing or malformed rawId with 400', async () => {
    assert.equal((await post('/token-notifications', {})).status, 400);
    assert.equal((await post('/token-notifications', { rawId: ['a'] })).status, 400);
});

test('a token issued to another user cannot change this user\'s preferences', async () => {
    const { token } = auth.issueToken({ rawId: 'someone-else-9999', id: 2 });
    const headers = { Authorization: `Bearer ${token}` };
    const set = await post('/token-notification', { rawId: 'credential-id-AAAA1111', network: 'ethereum', enabled: false }, headers);
    assert.equal(set.status, 403);
    const get = await post('/token-notifications', { rawId: 'credential-id-AAAA1111' }, headers);
    assert.equal(get.status, 403);
});

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------
dbTest('tokens are on by default; off/on round trip is stored per token', async () => {
    const user = await createTestUser();

    const initial = await post('/token-notifications', { rawId: user.rawId });
    assert.equal(initial.status, 200);
    assert.deepEqual(initial.body, { mutedTokens: [] });

    // Native ETH off (no tokenAddress = native coin).
    const off = await post('/token-notification', { rawId: user.rawId, network: 'ethereum', enabled: false });
    assert.equal(off.status, 200);
    assert.deepEqual(off.body, { chainId: SEPOLIA, tokenAddress: '', enabled: false });

    // An ERC-20 on BSC off; the contract is stored lowercase.
    const tokenOff = await post('/token-notification', { rawId: user.rawId, network: 'binance', tokenAddress: TOKEN, enabled: false });
    assert.equal(tokenOff.status, 200);
    assert.equal(tokenOff.body.tokenAddress, TOKEN.toLowerCase());

    let list = await post('/token-notifications', { rawId: user.rawId });
    assert.deepEqual(list.body.mutedTokens, [
        { chainId: BSC_TESTNET, tokenAddress: TOKEN.toLowerCase() },
        { chainId: SEPOLIA, tokenAddress: '' },
    ]);

    // Back on.
    const on = await post('/token-notification', { rawId: user.rawId, network: 'ethereum', tokenAddress: '', enabled: true });
    assert.equal(on.status, 200);
    assert.deepEqual(on.body, { chainId: SEPOLIA, tokenAddress: '', enabled: true });

    list = await post('/token-notifications', { rawId: user.rawId });
    assert.deepEqual(list.body.mutedTokens, [{ chainId: BSC_TESTNET, tokenAddress: TOKEN.toLowerCase() }]);
});

dbTest('repeating a request never creates duplicate rows', async () => {
    const user = await createTestUser();
    for (let i = 0; i < 3; i += 1) {
        assert.equal((await post('/token-notification', { rawId: user.rawId, network: 'bsc', tokenAddress: TOKEN, enabled: false })).status, 200);
        assert.equal((await post('/token-notification', { rawId: user.rawId, network: 'binance', tokenAddress: TOKEN.toLowerCase(), enabled: false })).status, 200);
    }
    assert.equal(await prefs.countMutedTokens(user.id), 1);

    for (let i = 0; i < 2; i += 1) {
        assert.equal((await post('/token-notification', { rawId: user.rawId, network: 'binance', tokenAddress: TOKEN, enabled: true })).status, 200);
    }
    assert.equal(await prefs.countMutedTokens(user.id), 0);
});

dbTest('an unknown rawId gets 404', async () => {
    assert.equal((await post('/token-notifications', { rawId: 'credential-unknown-0000' })).status, 404);
    assert.equal((await post('/token-notification', { rawId: 'credential-unknown-0000', network: 'ethereum', enabled: false })).status, 404);
});

// ---------------------------------------------------------------------------
// Notification gate
// ---------------------------------------------------------------------------
const hash = () => `0x${crypto.randomBytes(32).toString('hex')}`;

const statusOf = async (userId, txHash) => {
    const [rows] = await pool.query('SELECT delivery_status FROM notifications WHERE user_id = ? AND tx_hash = ?', [userId, txHash]);
    return rows.map((row) => row.delivery_status);
};

dbTest('a muted token is recorded but not pushed; unmuting resumes for new transfers', async () => {
    const user = await createTestUser(); // no push token: an allowed push ends as 'skipped'
    const event = (txHash) => ({
        userId: user.id, chainId: BSC_TESTNET, txHash, logIndex: 4,
        tokenSymbol: 'TTT', tokenContractAddress: TOKEN, amount: '1.5',
        fromAddress: '0x2222222222222222222222222222222222222222', toAddress: user.wallet,
    });

    await prefs.muteTokenNotifications(user.id, BSC_TESTNET, TOKEN);
    const mutedTx = hash();
    const muted = await sendReceiveNotification(event(mutedTx));
    assert.equal(muted.muted, true);
    assert.equal(muted.delivered, false);
    assert.deepEqual(await statusOf(user.id, mutedTx), ['muted']);

    // Other tokens of the same user are unaffected.
    const otherTx = hash();
    const other = await sendReceiveNotification({ ...event(otherTx), tokenContractAddress: null, tokenSymbol: 'BNB', logIndex: -1 });
    assert.equal(other.muted, undefined);
    assert.deepEqual(await statusOf(user.id, otherTx), ['skipped']);

    await prefs.unmuteTokenNotifications(user.id, BSC_TESTNET, TOKEN);

    // The muted event is not pushed after the fact (still a duplicate)…
    const redelivered = await sendReceiveNotification(event(mutedTx));
    assert.equal(redelivered.duplicate, true);
    assert.deepEqual(await statusOf(user.id, mutedTx), ['muted']);

    // …while new transfers go through again.
    const resumedTx = hash();
    const resumed = await sendReceiveNotification(event(resumedTx));
    assert.equal(resumed.muted, undefined);
    assert.deepEqual(await statusOf(user.id, resumedTx), ['skipped']);
});

dbTest('webhook flow: a muted native coin is not pushed', async () => {
    const user = await createTestUser();
    await post('/token-notification', { rawId: user.rawId, network: 'ethereum', enabled: false });

    const txHash = hash();
    await processTransactionWebhook({
        transactionHash: txHash,
        network: 'ethereum',
        from: '0x3333333333333333333333333333333333333333',
        to: user.wallet,
        value: '0xde0b6b3a7640000', // 1 ETH
        logs: [],
    });
    assert.deepEqual(await statusOf(user.id, txHash), ['muted']);
});
