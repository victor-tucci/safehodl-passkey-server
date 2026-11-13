import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import dotenv from 'dotenv';
dotenv.config();

// ---------------------------------------------------------------------------
// Mock Alchemy Notify API. The service under test talks to this instead of the
// real dashboard.alchemy.com (base URL is overridden via env before import).
// ---------------------------------------------------------------------------
const PORT = 9437;

function createMockAlchemy() {
    const state = {
        addresses: new Map(), // webhookId -> Set<address>
        failWebhooks: new Set(),
        retryOnceWebhooks: new Set(),
        patchCounts: {},
        putCounts: {},
        createdWebhooks: [],
    };

    const getSet = (webhookId) => {
        if (!state.addresses.has(webhookId)) state.addresses.set(webhookId, new Set());
        return state.addresses.get(webhookId);
    };

    const server = http.createServer((req, res) => {
        state.lastHeaders = req.headers;
        // Note: returning inline from async handlers — finally handles draining.
        readBody(req).then((raw) => {
            const url = new URL(req.url, `http://127.0.0.1:${PORT}`);
            const base = url.pathname;
            let body = {};
            if (raw) {
                try {
                    body = JSON.parse(raw);
                } catch {
                    res.writeHead(400, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify({ error: 'bad json' }));
                    return;
                }
            }

            const send = (status, payload) => {
                res.writeHead(status, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(payload));
            };

            if (base === '/api/create-webhook' && req.method === 'POST') {
                const webhook = {
                    id: 'wh_created_' + (body.network || 'unknown'),
                    network: body.network,
                    webhook_type: body.webhook_type,
                    webhook_url: body.webhook_url,
                    addresses: body.addresses || [],
                };
                state.createdWebhooks.push(webhook);
                for (const address of webhook.addresses) getSet(webhook.id).add(address);
                return send(200, { data: webhook, success: true });
            }

            if (base === '/api/update-webhook-addresses' && (req.method === 'PATCH' || req.method === 'PUT')) {
                const webhookId = body.webhook_id;
                if (state.retryOnceWebhooks.has(webhookId)) {
                    state.retryOnceWebhooks.delete(webhookId);
                    return send(503, { error: 'temporary failure (retry test)' });
                }
                if (state.failWebhooks.has(webhookId)) {
                    return send(400, { error: `rejected webhook ${webhookId}` });
                }

                if (req.method === 'PATCH') {
                    state.patchCounts[webhookId] = (state.patchCounts[webhookId] || 0) + 1;
                    const set = getSet(webhookId);
                    let added = 0;
                    let removed = 0;
                    for (const address of body.addresses_to_add || []) {
                        if (!set.has(address)) {
                            set.add(address);
                            added += 1;
                        }
                    }
                    for (const address of body.addresses_to_remove || []) {
                        if (set.delete(address)) removed += 1;
                    }
                    return send(200, { data: { addresses_added: added, addresses_removed: removed } });
                }

                // PUT replaces the whole list.
                state.putCounts[webhookId] = (state.putCounts[webhookId] || 0) + 1;
                getSet(webhookId).clear();
                for (const address of body.addresses || []) getSet(webhookId).add(address);
                return send(200, { data: { addresses_added: (body.addresses || []).length } });
            }

            if (base === '/api/webhook-addresses' && req.method === 'GET') {
                const webhookId = url.searchParams.get('webhook_id') || body.webhook_id;
                const set = [...getSet(webhookId)];
                return send(200, {
                    data: set,
                    pagination: { cursors: {}, total_count: set.length },
                });
            }

            send(404, { error: `no mock route for ${req.method} ${base}` });
        }).catch((error) => {
            res.writeHead(500, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: error.message }));
        });
    });

    const ready = new Promise((resolve) => server.listen(PORT, resolve));

    return {
        ready,
        baseUrl: `http://127.0.0.1:${PORT}/api`,
        state,
        reset() {
            state.addresses.clear();
            state.failWebhooks.clear();
            state.retryOnceWebhooks.clear();
            state.patchCounts = {};
            state.putCounts = {};
            state.createdWebhooks = [];
        },
        setFail(webhookId) {
            state.failWebhooks.add(webhookId);
        },
        clearFail(webhookId) {
            state.failWebhooks.delete(webhookId);
        },
        setRetryOnce(webhookId) {
            state.retryOnceWebhooks.add(webhookId);
        },
        getAddresses(webhookId) {
            return [...(state.addresses.get(webhookId) || new Set())];
        },
        getPatchCount(webhookId) {
            return state.patchCounts[webhookId] || 0;
        },
        close() {
            return new Promise((resolve) => server.close(resolve));
        },
    };
}

function readBody(req) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        req.on('data', (chunk) => chunks.push(chunk));
        req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
        req.on('error', reject);
    });
}

// ---------------------------------------------------------------------------
// Boot the mock, point the real modules at it, then import them fresh.
// ---------------------------------------------------------------------------
const mock = createMockAlchemy();
await mock.ready;

process.env.ALCHEMY_API_BASE_URL = mock.baseUrl;
process.env.ALCHEMY_API_KEY = 'test-alchemy-api-key';
process.env.ALCHEMY_WEBHOOK_ID_SEPOLIA = 'wh_mock_sepolia';
process.env.ALCHEMY_WEBHOOK_ID_BSC_TESTNET = 'wh_mock_bsc';
process.env.ALCHEMY_WEBHOOK_ID_BSC_MAINNET = 'wh_mock_fail';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const notify = await import(path.join(__dirname, '../src/services/alchemyNotifyService.js'));
const sync = await import(path.join(__dirname, '../src/services/alchemySyncService.js'));
const users = await import(path.join(__dirname, '../src/models/usersModel.js'));
const { register } = await import(path.join(__dirname, '../src/controllers/authController.js'));
const pool = (await import(path.join(__dirname, '../src/config/db.js'))).default;

const ALL_WEBHOOKS = ['wh_mock_sepolia', 'wh_mock_bsc', 'wh_mock_fail'];

// ---------------------------------------------------------------------------
// DB helpers. Test users are created with distinctive rawIds and removed after
// every test; alchemySynced of pre-existing rows is restored at the end so a
// mock-driven sync never marks a real user as pushed to the real webhooks.
// ---------------------------------------------------------------------------
const TEST_RAW_ID_PREFIX = 'alchemy-test-';
const createdRawIds = [];
let userCounter = 0;

async function snapshotFlags() {
    const [rows] = await pool.query('SELECT id, alchemySynced FROM users');
    return rows;
}

// Captured before any test mutates rows. Mock-driven syncs may stamp real
// (pre-existing) users as synced, which would wrongly skip them when the real
// Alchemy webhooks are configured — so we restore the exact prior flags.
const flagSnapshot = await snapshotFlags();
async function restoreFlags() {
    for (const row of flagSnapshot) {
        await pool.query('UPDATE users SET alchemySynced = ? WHERE id = ?', [row.alchemySynced, row.id]);
    }
}

function randomPubkeyHex() {
    // Keep bytes in printable-ASCII range: the deployed users table stores
    // pubkeyX/pubkeyY as utf8mb4 VARCHAR(255), so fully random bytes are
    // rejected by MySQL's charset validation (pre-existing quirk, unrelated
    // to the Alchemy sync feature under test).
    // 32 bytes: register() only accepts real P-256 coordinate lengths.
    const bytes = crypto.randomBytes(32).map((b) => 0x41 + (b % 0x3e));
    return '0x' + bytes.toString('hex');
}

function makeTestAddress(n) {
    return '0x' + n.toString(16).padStart(40, '0');
}

async function insertTestUser() {
    userCounter += 1;
    const rawId = `${TEST_RAW_ID_PREFIX}${userCounter}-${Date.now()}`;
    await users.createUser(
        'test-user',
        rawId,
        Buffer.from(randomPubkeyHex().slice(2), 'hex'),
        Buffer.from(randomPubkeyHex().slice(2), 'hex'),
        makeTestAddress(100000 + userCounter)
    );
    createdRawIds.push(rawId);
    return rawId;
}

async function deleteTestUsers() {
    for (const rawId of createdRawIds) {
        await pool.query('DELETE FROM users WHERE rawId = ?', [rawId]).catch(() => {});
    }
    createdRawIds.length = 0;
}

async function getSynced(rawId) {
    const user = await users.findUserByRawId(rawId);
    return user ? Number(user.alchemySynced) : -1;
}

test.beforeEach(() => {
    mock.reset();
});
test.after(async () => {
    await deleteTestUsers();
    await restoreFlags();
    await mock.close();
    await pool.end();
});

test('syncWalletsToWebhooks pushes addresses to every webhook in batches', async () => {
    const addresses = [];
    for (let i = 0; i < 1202; i++) addresses.push(makeTestAddress(i + 1));
    addresses.push(addresses[5]);            // duplicate
    addresses.push(makeTestAddress(1).toUpperCase()); // case-variant duplicate
    addresses.push('0x123');                 // invalid -> filtered

    const synced = await sync.syncWalletsToWebhooks(addresses);

    assert.equal(synced.length, 1202, '1202 unique addresses synced (1205 in, dupes+invalid out)');
    for (const webhookId of ALL_WEBHOOKS) {
        assert.equal(mock.getAddresses(webhookId).length, 1202, `${webhookId} holds all 1202`);
        assert.equal(mock.getPatchCount(webhookId), 3, `${webhookId} received 3 batch PATCHes (500/batch)`);
    }
});

test('syncUnsyncedAddressesToWebhooks migrates DB addresses and stamps alchemySynced', async () => {
    const rawId1 = await insertTestUser();
    const rawId2 = await insertTestUser();
    const user1 = await users.findUserByRawId(rawId1);
    const user2 = await users.findUserByRawId(rawId2);
    const addr1 = user1.walletAddress;
    const addr2 = user2.walletAddress;

    const first = await sync.syncUnsyncedAddressesToWebhooks();
    assert.ok(first.synced >= 2, `synced at least our 2 test users (got ${first.synced})`);
    assert.equal(await getSynced(rawId1), 1);
    assert.equal(await getSynced(rawId2), 1);
    for (const webhookId of ALL_WEBHOOKS) {
        assert.ok(mock.getAddresses(webhookId).includes(addr1.toLowerCase()));
        assert.ok(mock.getAddresses(webhookId).includes(addr2.toLowerCase()));
    }

    const second = await sync.syncUnsyncedAddressesToWebhooks();
    assert.deepEqual(second, { attempted: 0, synced: 0 }, 'idempotent — nothing left unsynced');
});

test('a failing webhook leaves addresses unsynced; next run completes the migration', async () => {
    const rawId1 = await insertTestUser();
    const rawId2 = await insertTestUser();
    const user1 = await users.findUserByRawId(rawId1);
    const addr1 = user1.walletAddress;

    mock.setFail('wh_mock_fail');
    const failed = await sync.syncUnsyncedAddressesToWebhooks();
    assert.equal(failed.synced, 0, 'nothing marked synced while any webhook fails');
    assert.equal(await getSynced(rawId1), 0, 'address remains unsynced in DB');
    assert.ok(mock.getAddresses('wh_mock_sepolia').includes(addr1.toLowerCase()));
    assert.ok(
        !mock.getAddresses('wh_mock_fail').includes(addr1.toLowerCase()),
        'failing webhook did not accept the address'
    );

    mock.clearFail('wh_mock_fail');
    const retried = await sync.syncUnsyncedAddressesToWebhooks();
    assert.equal(retried.synced, 2, 'reconciliation retries and completes');
    assert.equal(await getSynced(rawId1), 1);
    assert.ok(mock.getAddresses('wh_mock_fail').includes(addr1.toLowerCase()));
    void rawId2;
});

test('register adds the new wallet to webhooks at signup and returns 201', async () => {
    const rawId = `${TEST_RAW_ID_PREFIX}reg-${Date.now()}`;
    createdRawIds.push(rawId);
    const address = makeTestAddress(500001);

    const res = { statusCode: null, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (obj) => { res.body = obj; return res; };

    await register(
        { body: { name: 'req-test', rawId, X: randomPubkeyHex(), Y: randomPubkeyHex(), walletAddress: address } },
        res
    );

    assert.equal(res.statusCode, 201);
    assert.equal(await getSynced(rawId), 1, 'new wallet stamped alchemySynced = 1');
    for (const webhookId of ALL_WEBHOOKS) {
        assert.ok(mock.getAddresses(webhookId).includes(address), `${webhookId} got the new wallet`);
    }
});

test('register still succeeds when the webhook push fails', async () => {
    const rawId = `${TEST_RAW_ID_PREFIX}regfail-${Date.now()}`;
    createdRawIds.push(rawId);
    const address = makeTestAddress(500002);

    mock.setFail('wh_mock_fail');

    const res = { statusCode: null, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (obj) => { res.body = obj; return res; };

    await register(
        { body: { name: 'req-test-fail', rawId, X: randomPubkeyHex(), Y: randomPubkeyHex(), walletAddress: address } },
        res
    );

    assert.equal(res.statusCode, 201, 'registration succeeds even if webhook push fails');
    assert.equal(await getSynced(rawId), 0, 'row left unsynced for the reconciliation cron');
});

test('transient 503 is retried with backoff', async () => {
    mock.setRetryOnce('wh_mock_bsc');
    const addresses = [makeTestAddress(600001), makeTestAddress(600002), makeTestAddress(600003)];

    const result = await notify.syncAddressesToWebhook('wh_mock_bsc', addresses);
    assert.deepEqual(result, { webhookId: 'wh_mock_bsc', added: 3 });
    assert.ok(mock.getAddresses('wh_mock_bsc').includes('0x' + (600001).toString(16).padStart(40, '0')));
});

// COMMENTED OUT — these methods were removed (not used in production).
//
// test('removeAddressesFromWebhook removes from the webhook set', async () => {
//     const address = makeTestAddress(700001);
//     await notify.addAddressesToWebhook('wh_mock_bsc', [address]);
//     assert.ok(mock.getAddresses('wh_mock_bsc').includes(address));
//
//     const result = await notify.removeAddressesFromWebhook('wh_mock_bsc', [address]);
//     assert.ok(result);
//     assert.ok(!mock.getAddresses('wh_mock_bsc').includes(address));
// });
//
// test('getWebhookAddresses reads the list back', async () => {
//     const address = makeTestAddress(800001);
//     await notify.addAddressesToWebhook('wh_mock_sepolia', [address]);
//     const list = await notify.getWebhookAddresses('wh_mock_sepolia');
//     assert.ok(list.includes(address));
// });
//
// test('replaceWebhookAddresses replaces the whole list via PUT', async () => {
//     const a = makeTestAddress(850001);
//     const b = makeTestAddress(850002);
//     await notify.addAddressesToWebhook('wh_mock_bsc', [a]);
//     await notify.replaceWebhookAddresses('wh_mock_bsc', [b]);
//     assert.ok(mock.getAddresses('wh_mock_bsc').includes(b));
//     assert.ok(!mock.getAddresses('wh_mock_bsc').includes(a));
//     assert.ok(mock.state.putCounts['wh_mock_bsc'] >= 1);
// });
//
// test('createAddressActivityWebhook posts the right payload', async () => {
//     const address = makeTestAddress(900001);
//     const res = await notify.createAddressActivityWebhook({
//         network: 'BSC_MAINNET',
//         webhookUrl: 'https://example.com/webhooks/alchemy-address-activity',
//         addresses: [address, '0xinvalid'],
//     });
//
//     assert.equal(res.data.network, 'BSC_MAINNET');
//     assert.equal(res.data.webhook_type, 'ADDRESS_ACTIVITY');
//     assert.equal(res.data.webhook_url, 'https://example.com/webhooks/alchemy-address-activity');
//     assert.equal(res.data.addresses.length, 1, 'invalid address filtered');
//     assert.ok(mock.getAddresses(res.data.id).includes(address));
//     assert.deepEqual(res.addresses, undefined);
//     assert.ok(res.data.id.startsWith('wh_created_'));
// });

test('isValidEthereumAddress accepts checksummed and rejects junk', () => {
    assert.ok(notify.isValidEthereumAddress('0xAb5801a7D398351b8bE11C439e05C5B3259aeC9B'));
    assert.ok(notify.isValidEthereumAddress('0xaa488a450dfe15b7729feea251f9b5a9c5ec9e06'));
    assert.equal(notify.isValidEthereumAddress('0x123'), false);
    assert.equal(notify.isValidEthereumAddress('not-an-address'), false);
    assert.equal(notify.isValidEthereumAddress(null), false);
});

test('requests authenticate with the X-Alchemy-Token header (not Bearer)', async () => {
    // Real Notify API uses X-Alchemy-Token; Authorization: Bearer is rejected.
    await notify.addAddressesToWebhook('wh_mock_bsc', [makeTestAddress(950001)]);
    assert.equal(mock.state.lastHeaders['x-alchemy-token'], 'test-alchemy-api-key');
    assert.equal(mock.state.lastHeaders['authorization'], undefined);
});