import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';

// No database or network needed: the pool is created lazily and nothing here
// runs a query. Env is set before the modules under test are imported.
const RP_ID = 'passkey.example.test';
const ORIGIN = 'https://passkey.example.test';
process.env.JWT_SECRET = 'test-secret-test-secret-test-secret-0123456789';
process.env.WEBAUTHN_RP_ID = RP_ID;
process.env.WEBAUTHN_ALLOWED_ORIGINS = ORIGIN;
process.env.AUTH_REQUIRED = 'false';
process.env.ALCHEMY_WEBHOOK_SECRET = 'key-one, key-two';

const { config } = await import('../src/config/env.js');
const auth = await import('../src/services/authService.js');
const validators = await import('../src/utils/validators.js');
const { AppError, sendError, errorHandler } = await import('../src/utils/errors.js');
const { authenticate, bindRawIdToToken, verifyWebhookAuth } = await import('../src/middleware/authMiddleware.js');
const pool = (await import('../src/config/db.js')).default;

test.after(async () => {
    await pool.end();
});

// ---------------------------------------------------------------------------
// A software "authenticator": P-256 key pair + WebAuthn assertion builder.
// ---------------------------------------------------------------------------
function createPasskey() {
    const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
    const jwk = publicKey.export({ format: 'jwk' });
    return {
        privateKey,
        pubkeyX: Buffer.from(jwk.x, 'base64url'),
        pubkeyY: Buffer.from(jwk.y, 'base64url'),
    };
}

function sign(passkey, challenge, overrides = {}) {
    const clientDataJSON = Buffer.from(JSON.stringify({
        type: overrides.type ?? 'webauthn.get',
        challenge,
        origin: overrides.origin ?? ORIGIN,
    }));
    const authenticatorData = Buffer.concat([
        crypto.createHash('sha256').update(overrides.rpId ?? RP_ID).digest(),
        Buffer.from([overrides.flags ?? 0x05]), // UP | UV
        Buffer.alloc(4),
    ]);
    const signature = crypto.sign(
        'sha256',
        Buffer.concat([authenticatorData, crypto.createHash('sha256').update(clientDataJSON).digest()]),
        overrides.privateKey ?? passkey.privateKey
    );
    return {
        clientDataJSON: clientDataJSON.toString('base64url'),
        authenticatorData: authenticatorData.toString('base64url'),
        signature: signature.toString('base64url'),
    };
}

const RAW_ID = 'credential-id-AAAA1111';

function attempt(passkey, overrides = {}, rawId = RAW_ID) {
    const { challenge } = auth.issueChallenge(overrides.challengeFor ?? rawId);
    const assertion = sign(passkey, challenge, overrides);
    return () => auth.verifyAssertion({ rawId, pubkeyX: passkey.pubkeyX, pubkeyY: passkey.pubkeyY, assertion });
}

const rejects401 = (fn) => assert.throws(fn, (error) => error instanceof AppError && error.status === 401);

test('valid passkey assertion is accepted', () => {
    assert.doesNotThrow(attempt(createPasskey()));
});

test('a challenge cannot be replayed', () => {
    const passkey = createPasskey();
    const { challenge } = auth.issueChallenge(RAW_ID);
    const assertion = sign(passkey, challenge);
    const verify = () => auth.verifyAssertion({ rawId: RAW_ID, pubkeyX: passkey.pubkeyX, pubkeyY: passkey.pubkeyY, assertion });
    assert.doesNotThrow(verify);
    rejects401(verify);
});

test('assertion signed by a different key is rejected', () => {
    rejects401(attempt(createPasskey(), { privateKey: createPasskey().privateKey }));
});

test('challenge issued for another rawId is rejected', () => {
    rejects401(attempt(createPasskey(), { challengeFor: 'someone-else-9999' }));
});

test('made-up challenge is rejected', () => {
    const passkey = createPasskey();
    const assertion = sign(passkey, crypto.randomBytes(32).toString('base64url'));
    rejects401(() => auth.verifyAssertion({ rawId: RAW_ID, pubkeyX: passkey.pubkeyX, pubkeyY: passkey.pubkeyY, assertion }));
});

test('wrong rpId, origin, type, or missing user verification is rejected', () => {
    rejects401(attempt(createPasskey(), { rpId: 'evil.example' }));
    rejects401(attempt(createPasskey(), { origin: 'https://evil.example' }));
    rejects401(attempt(createPasskey(), { type: 'webauthn.create' }));
    rejects401(attempt(createPasskey(), { flags: 0x01 })); // UP only
    rejects401(attempt(createPasskey(), { flags: 0x00 }));
});

test('expired challenge is rejected', () => {
    const passkey = createPasskey();
    const original = config.auth.challengeTtlMs;
    config.auth.challengeTtlMs = -1;
    try {
        rejects401(attempt(passkey));
    } finally {
        config.auth.challengeTtlMs = original;
    }
});

test('malformed assertion fields are rejected, not thrown as 500s', () => {
    const passkey = createPasskey();
    for (const assertion of [null, 'x', [], {}, { clientDataJSON: {}, authenticatorData: 1, signature: null },
        { clientDataJSON: 'bm90LWpzb24', authenticatorData: 'AAAA', signature: 'AAAA' }]) {
        rejects401(() => auth.verifyAssertion({ rawId: RAW_ID, pubkeyX: passkey.pubkeyX, pubkeyY: passkey.pubkeyY, assertion }));
    }
});

test('JWT round trip; tampered, unsigned and foreign tokens are rejected', () => {
    const { token, expiresIn } = auth.issueToken({ rawId: RAW_ID, id: 7 });
    assert.equal(expiresIn, config.auth.jwtExpiresInSeconds);
    assert.deepEqual(auth.verifyToken(token), { rawId: RAW_ID, userId: 7 });

    const [header, payload, signature] = token.split('.');
    const forgedPayload = Buffer.from(JSON.stringify({ sub: 'victim', iss: 'safehodl-passkey-server' })).toString('base64url');
    rejects401(() => auth.verifyToken(`${header}.${forgedPayload}.${signature}`));

    const noneHeader = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    rejects401(() => auth.verifyToken(`${noneHeader}.${payload}.`));
    rejects401(() => auth.verifyToken('garbage'));
});

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------
function mockRes() {
    const res = { statusCode: null, body: null };
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (obj) => { res.body = obj; return res; };
    return res;
}

function run(middleware, req) {
    const res = mockRes();
    let nextCalled = false;
    middleware(req, res, () => { nextCalled = true; });
    return { res, nextCalled };
}

test('authenticate: missing token passes only while AUTH_REQUIRED is off', () => {
    config.auth.required = false;
    assert.equal(run(authenticate, { headers: {} }).nextCalled, true);

    config.auth.required = true;
    try {
        const { res, nextCalled } = run(authenticate, { headers: {} });
        assert.equal(nextCalled, false);
        assert.equal(res.statusCode, 401);
    } finally {
        config.auth.required = false;
    }
});

test('authenticate: a bad token is rejected in both modes, a good one sets req.auth', () => {
    const bad = run(authenticate, { headers: { authorization: 'Bearer nope' } });
    assert.equal(bad.res.statusCode, 401);

    const { token } = auth.issueToken({ rawId: RAW_ID, id: 1 });
    const req = { headers: { authorization: `Bearer ${token}` } };
    assert.equal(run(authenticate, req).nextCalled, true);
    assert.equal(req.auth.rawId, RAW_ID);
});

test('bindRawIdToToken: token cannot act on another rawId', () => {
    const other = run(bindRawIdToToken, { auth: { rawId: RAW_ID }, body: { rawId: 'another-user-123' } });
    assert.equal(other.res.statusCode, 403);

    assert.equal(run(bindRawIdToToken, { auth: { rawId: RAW_ID }, body: { rawId: RAW_ID } }).nextCalled, true);

    const req = { auth: { rawId: RAW_ID }, body: {} };
    assert.equal(run(bindRawIdToToken, req).nextCalled, true);
    assert.equal(req.body.rawId, RAW_ID);
});

test('webhook HMAC: any configured signing key is accepted, others rejected', async () => {
    const rawBody = Buffer.from('{"type":"ADDRESS_ACTIVITY"}');
    const signWith = (key) => crypto.createHmac('sha256', key).update(rawBody).digest('hex');
    const call = async (signature) => {
        const res = mockRes();
        let nextCalled = false;
        await verifyWebhookAuth({ rawBody, headers: { 'x-alchemy-signature': signature } }, res, () => { nextCalled = true; });
        return { res, nextCalled };
    };

    assert.equal((await call(signWith('key-one'))).nextCalled, true);
    assert.equal((await call(signWith('key-two'))).nextCalled, true);
    assert.equal((await call(signWith('key-three'))).res.statusCode, 403);
    assert.equal((await call('short')).res.statusCode, 403);
    assert.equal((await call(undefined)).res.statusCode, 403);
});

// ---------------------------------------------------------------------------
// Validation / error handling / SQL
// ---------------------------------------------------------------------------
test('validators reject non-strings and malformed values', () => {
    const { isValidRawId, isValidAddress, parsePubkeyCoordinate, isValidExpoPushToken, isValidBnsName, isValidSymbol } = validators;

    for (const bad of [undefined, null, 1, {}, { rawId: 1 }, ['a'], '', 'has space', "x' OR '1'='1", 'a'.repeat(256)]) {
        assert.equal(isValidRawId(bad), false, `rawId ${JSON.stringify(bad)}`);
    }
    assert.equal(isValidRawId('alchemy-test-1-1700000000000'), true);
    assert.equal(isValidRawId('q83vEjRWeJASNFZ4kBI0Vg=='), true);

    assert.equal(isValidAddress('0x' + 'a'.repeat(40)), true);
    assert.equal(isValidAddress('0x' + 'a'.repeat(39)), false);
    assert.equal(isValidAddress({}), false);

    assert.equal(parsePubkeyCoordinate('0x' + 'ab'.repeat(32)).length, 32);
    assert.equal(parsePubkeyCoordinate('ab'.repeat(32)).length, 32);
    assert.equal(parsePubkeyCoordinate('0x' + 'ab'.repeat(31)), null);
    assert.equal(parsePubkeyCoordinate('0x' + 'zz'.repeat(32)), null);
    assert.equal(parsePubkeyCoordinate(123), null);

    assert.equal(isValidExpoPushToken('ExponentPushToken[xxxxxxxxxxxxxxxxxxxxxx]'), true);
    assert.equal(isValidExpoPushToken('ExpoPushToken[abc-DEF_123]'), true);
    assert.equal(isValidExpoPushToken('https://attacker.example/hook'), false);
    assert.equal(isValidExpoPushToken({ to: 'x' }), false);

    assert.equal(isValidBnsName('victor.bdx'), true);
    assert.equal(isValidBnsName('victor'), true);
    assert.equal(isValidBnsName('../etc'), false);

    assert.equal(isValidSymbol('BTC'), true);
    assert.equal(isValidSymbol({ symbol: 1 }), false);
});

test('object bound to a SQL placeholder is not expanded into SQL', () => {
    const sql = pool.pool.format('SELECT * FROM users WHERE rawId = ? LIMIT 1', [{ rawId: 1 }]);
    assert.ok(!sql.includes('`rawId` = 1'), sql);
    assert.ok(sql.includes("'[object Object]'"), sql);
});

test('internal errors are not leaked to the client', () => {
    const res = mockRes();
    const sqlError = Object.assign(new Error("ER_NO_SUCH_TABLE: Table 'prod.users' doesn't exist"), { code: 'ER_NO_SUCH_TABLE' });
    sendError(res, sqlError, 'test');
    assert.equal(res.statusCode, 500);
    assert.deepEqual(res.body, { message: 'Internal server error' });

    const res2 = mockRes();
    sendError(res2, new AppError(400, 'Invalid address', { code: 'X' }), 'test');
    assert.equal(res2.statusCode, 400);
    assert.deepEqual(res2.body, { message: 'Invalid address', code: 'X' });
});

// ---------------------------------------------------------------------------
// HTTP level: real express app with the auth router (no DB is reached).
// ---------------------------------------------------------------------------
test('HTTP: malformed / hostile bodies get 4xx, challenge endpoint works', async () => {
    const express = (await import('express')).default;
    const authRoutes = (await import('../src/routes/authRoutes.js')).default;

    const app = express();
    app.use(express.json({ limit: '50kb' }));
    app.use('/api/auth', authRoutes);
    app.use(errorHandler);

    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}/api/auth`;
    const post = async (path, body, raw = false) => {
        const response = await fetch(base + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: raw ? body : JSON.stringify(body),
        });
        return { status: response.status, body: await response.json() };
    };

    try {
        const malformed = await post('/login', '{"rawId": ', true);
        assert.equal(malformed.status, 400);
        assert.equal(malformed.body.message, 'Malformed JSON body');

        const huge = await post('/login', { rawId: 'a'.repeat(100_000) });
        assert.equal(huge.status, 413);

        // The object-injection payloads never reach SQL.
        assert.equal((await post('/login', { rawId: { rawId: 1 } })).status, 400);
        assert.equal((await post('/register-push-token', { rawId: { rawId: 1 }, expoPushToken: 'ExpoPushToken[x]' })).status, 400);
        assert.equal((await post('/remove-bns-name', { rawId: ['a'] })).status, 400);
        assert.equal((await post('/register', { name: 'n', rawId: 'credential-1234', X: '0x12', Y: '0x34' })).status, 400);
        assert.equal((await post('/login', null, true)).status, 400);

        const issued = await post('/challenge', { rawId: RAW_ID });
        assert.equal(issued.status, 200);
        assert.equal(Buffer.from(issued.body.challenge, 'base64url').length, 32);
        assert.ok(issued.body.expiresIn > 0);

        // Protected route with a token for a different user.
        const { token } = auth.issueToken({ rawId: 'someone-else-9999', id: 2 });
        const crossUser = await fetch(base + '/remove-bns-name', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ rawId: RAW_ID }),
        });
        assert.equal(crossUser.status, 403);
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
});
