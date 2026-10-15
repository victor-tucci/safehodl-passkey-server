import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

// ---------------------------------------------------------------------------
// Mock Alchemy JSON-RPC upstream. The service under test talks to this instead
// of the real Alchemy hosts (base URL is overridden via env before use).
// ---------------------------------------------------------------------------
const PORT = 9438;
const RECV_BLOCK_TS = 1714653600; // 2024-05-02T10:00:00Z

const USER = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const TOKEN_CONTRACT = '0x3333333333333333333333333333333333333333';

const TX_SEND = `0x${'aa'.repeat(32)}`;
const TX_RECV = `0x${'bb'.repeat(32)}`;
const TX_ERC20 = `0x${'cc'.repeat(32)}`;
const TX_SELF = `0x${'dd'.repeat(32)}`;
const TX_BSC = `0x${'11'.repeat(32)}`;
const TX_AMOY = `0x${'22'.repeat(32)}`;

const SENT = [
    {
        hash: TX_SEND,
        category: 'external',
        from: USER,
        to: OTHER,
        value: 0.5,
        blockNum: '0x100',
        uniqueId: 'u-send',
        metadata: { blockTimestamp: '2024-05-01T10:00:00.000Z' },
    },
    // Self transfer: present in both directions, must be deduplicated.
    {
        hash: TX_SELF,
        category: 'external',
        from: USER,
        to: USER,
        value: 0.1,
        blockNum: '0x300',
        uniqueId: 'u-self',
        metadata: { blockTimestamp: '2024-04-30T10:00:00.000Z' },
    },
];

const RECEIVED = [
    {
        hash: TX_RECV,
        category: 'external',
        from: OTHER,
        to: USER,
        value: 1.25,
        blockNum: '0x200',
        uniqueId: 'u-recv',
        // No block timestamp on purpose — exercises the eth_getBlockByNumber path.
        metadata: {},
    },
    {
        hash: TX_ERC20,
        category: 'erc20',
        from: OTHER,
        to: USER,
        value: 25,
        asset: null,
        blockNum: '0x400',
        uniqueId: 'u-erc20',
        rawContract: { address: TOKEN_CONTRACT, decimal: null, value: null },
        metadata: { blockTimestamp: '2024-05-03T10:00:00.000Z' },
    },
    SENT[1],
];

// Per-chain datasets keyed by the Alchemy network slug used in the RPC host.
const TRANSFERS_BY_NETWORK = {
    'eth-sepolia': { sent: SENT, received: RECEIVED },
    'bnb-testnet': {
        sent: [],
        received: [
            {
                hash: TX_BSC,
                category: 'external',
                from: OTHER,
                to: USER,
                value: 3,
                blockNum: '0x10',
                uniqueId: 'u-bsc',
                metadata: { blockTimestamp: '2024-05-04T10:00:00.000Z' },
            },
        ],
    },
    'polygon-amoy': {
        sent: [
            {
                hash: TX_AMOY,
                category: 'external',
                from: USER,
                to: OTHER,
                value: 7,
                blockNum: '0x20',
                uniqueId: 'u-amoy',
                metadata: { blockTimestamp: '2024-05-05T10:00:00.000Z' },
            },
        ],
        received: [],
    },
};

const GAS_RECEIPT = (hash, blockNumber) => ({
    gasUsed: '0x5208',
    effectiveGasPrice: '0x3b9aca00',
    status: '0x1',
    blockNumber,
    transactionHash: hash,
});

const RECEIPTS = {
    [TX_SEND]: { gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', status: '0x1', blockNumber: '0x100', transactionHash: TX_SEND },
    [TX_RECV]: { gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', status: '0x1', blockNumber: '0x200', transactionHash: TX_RECV },
    // Legacy receipt: no effectiveGasPrice -> fee falls back to the tx gasPrice.
    [TX_SELF]: { gasUsed: '0x5208', status: '0x1', blockNumber: '0x300', transactionHash: TX_SELF },
    [TX_BSC]: GAS_RECEIPT(TX_BSC, '0x10'),
    [TX_AMOY]: GAS_RECEIPT(TX_AMOY, '0x20'),
};

const TX_BY_HASH = {
    [TX_SEND]: { gasPrice: '0x3b9aca00' },
    [TX_RECV]: { gasPrice: '0x3b9aca00' },
    [TX_SELF]: { gasPrice: '0x77359400' },
};

const TOKEN_METADATA = { name: 'Test Token', symbol: 'TTT', decimals: 18 };

const handleRpc = (network, method, params = []) => {
    switch (method) {
        case 'alchemy_getAssetTransfers': {
            // When forced, every network answers with the same hash so the
            // cross-chain de-duplication can be exercised. The shared uniqueId
            // makes both directions collapse to a single row per chain.
            if (state.forceHash) {
                return {
                    transfers: [{
                        hash: state.forceHash,
                        category: 'external',
                        from: USER,
                        to: OTHER,
                        value: 1,
                        blockNum: '0x1',
                        uniqueId: `u-forced-${network}`,
                        metadata: { blockTimestamp: '2024-05-06T10:00:00.000Z' },
                    }],
                };
            }
            const dataset = TRANSFERS_BY_NETWORK[network] || { sent: [], received: [] };
            const opts = params[0] || {};
            if (opts.fromAddress) return { transfers: dataset.sent };
            if (opts.toAddress) return { transfers: dataset.received };
            return { transfers: [] };
        }
        case 'eth_getBlockByNumber':
            return { timestamp: params[0] === '0x200' ? `0x${RECV_BLOCK_TS.toString(16)}` : '0x0' };
        case 'alchemy_getTokenMetadata':
            return params[0] === TOKEN_CONTRACT ? TOKEN_METADATA : null;
        case 'eth_getTransactionReceipt':
            return RECEIPTS[params[0]] ?? null;
        case 'eth_getTransactionByHash':
            return TX_BY_HASH[params[0]] ?? null;
        default:
            return null;
    }
};

function createMockAlchemy(state) {
    return http.createServer((req, res) => {
        const pathname = new URL(req.url, `http://127.0.0.1:${PORT}`).pathname;
        const network = pathname.replace(/^\//, '');
        state.paths.push(network);

        // Simulate an upstream provider outage for the selected networks.
        if (state.failing.has(network)) {
            res.writeHead(503, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'upstream unavailable' }));
            return;
        }

        let raw = '';
        req.on('data', (chunk) => { raw += chunk; });
        req.on('end', () => {
            const send = (payload) => {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify(payload));
            };

            let body;
            try {
                body = JSON.parse(raw);
            } catch {
                res.writeHead(400, { 'Content-Type': 'application/json' });
                res.end(JSON.stringify({ error: 'bad json' }));
                return;
            }

            if (Array.isArray(body)) {
                send(body.map((entry) => ({ jsonrpc: '2.0', id: entry.id, result: handleRpc(network, entry.method, entry.params) })));
            } else {
                send({ jsonrpc: '2.0', id: body.id, result: handleRpc(network, body.method, body.params) });
            }
        });
    });
}

const state = {
    paths: [],
    server: null,
    service: null,
    controller: null,
    failing: new Set(),
    forceHash: null,
};

before(async () => {
    state.server = createMockAlchemy(state);
    await new Promise((resolve) => state.server.listen(PORT, '127.0.0.1', resolve));

    // Point the service at the mock before importing it. dotenv never
    // overwrites variables already present in process.env.
    process.env.ALCHEMY_RPC_BASE_URL = `http://127.0.0.1:${PORT}/{network}`;
    process.env.ALCHEMY_RPC_API_KEY = 'test-key';

    state.service = await import('../src/services/transactionHistoryService.js');
    state.controller = await import('../src/controllers/transactionHistoryController.js');
});

after(async () => {
    await new Promise((resolve) => state.server.close(resolve));
    delete process.env.ALCHEMY_RPC_BASE_URL;
    delete process.env.ALCHEMY_RPC_API_KEY;
});

test('getTransactions returns mapped, deduplicated, time-sorted rows', async () => {
    state.paths.length = 0;
    const { getTransactions } = state.service;
    const rows = await getTransactions(USER, 'ethereum');

    assert.equal(rows.length, 4);

    // Newest first: ERC-20 (May 3), received (May 2 via block lookup),
    // sent (May 1), self transfer (Apr 30).
    const [erc20, received, sent, self] = rows;

    assert.deepEqual(
        {
            hash: erc20.hash,
            type: erc20.type,
            fromTo: erc20.fromTo,
            address: erc20.address,
            amount: erc20.amount,
            fee: erc20.fee,
            token: erc20.token,
            tokenName: erc20.tokenName,
            category: erc20.category,
            network: erc20.network,
            fullDate: erc20.fullDate,
            timestamp: erc20.timestamp,
        },
        {
            hash: TX_ERC20,
            type: 'Received',
            fromTo: 'From',
            address: OTHER,
            amount: '25',
            fee: 'N/A',
            token: 'TTT',
            tokenName: 'Test Token',
            category: 'ERC20',
            network: 'sepolia',
            fullDate: '2024-05-03T10:00:00.000Z',
            timestamp: Date.parse('2024-05-03T10:00:00.000Z'),
        }
    );

    assert.equal(received.hash, TX_RECV);
    assert.equal(received.type, 'Received');
    assert.equal(received.amount, '1.25');
    assert.equal(received.fee, '0.00002100');
    assert.equal(received.token, 'ETH');
    assert.equal(received.tokenName, 'Ethereum');
    assert.equal(received.category, 'Native');
    assert.equal(received.network, 'sepolia');
    assert.equal(received.fullDate, new Date(RECV_BLOCK_TS * 1000).toISOString());
    assert.equal(received.timestamp, RECV_BLOCK_TS * 1000);

    assert.equal(sent.hash, TX_SEND);
    assert.equal(sent.type, 'Sent');
    assert.equal(sent.fromTo, 'To');
    assert.equal(sent.address, OTHER);
    assert.equal(sent.amount, '0.5');
    assert.equal(sent.fee, '0.00002100');

    assert.equal(self.hash, TX_SELF);
    assert.equal(self.type, 'Sent');
    assert.equal(self.address, USER);
    assert.equal(self.fee, '0.00004200');

    for (const row of rows) {
        assert.equal(row.id, row.hash);
        assert.equal(row.from.length, 42);
        assert.equal(typeof row.date, 'string');
        assert.notEqual(row.date, '');
    }
    // Chain 'ethereum' must resolve to the Alchemy eth-sepolia host path.
    assert.ok(state.paths.length > 0);
    assert.ok(state.paths.every((p) => p === 'eth-sepolia'));
});

test('getTransactionsForChains merges all requested chains in time order', async () => {
    state.paths.length = 0;
    const { getTransactionsForChains } = state.service;
    const rows = await getTransactionsForChains(USER, ['ethereum', 'bsc', 'amoy']);

    // amoy (May 5) > bsc (May 4) > eth erc20 (May 3) > eth recv (May 2) >
    // eth send (May 1) > eth self (Apr 30).
    assert.deepEqual(
        rows.map((row) => row.hash),
        [TX_AMOY, TX_BSC, TX_ERC20, TX_RECV, TX_SEND, TX_SELF]
    );
    assert.deepEqual(
        [...new Set(rows.map((row) => row.network))].sort(),
        ['amoy', 'bsc testnet', 'sepolia']
    );
    assert.deepEqual(
        [...new Set(state.paths)].sort(),
        ['bnb-testnet', 'eth-sepolia', 'polygon-amoy']
    );
});

test('getTransactions returns [] for an unsupported chain', async () => {
    const { getTransactions, isSupportedChain } = state.service;
    assert.deepEqual(await getTransactions(USER, 'dogechain'), []);
    assert.equal(isSupportedChain('dogechain'), false);
    assert.equal(isSupportedChain('ethereum'), true);
});

test('getTransactionDetail returns fee and gas fields', async () => {
    const { getTransactionDetail } = state.service;
    const detail = await getTransactionDetail(TX_SEND, 'sepolia');

    assert.deepEqual(detail, {
        transaction_fee: '0.000021',
        receipt_gas_used: '21000',
        gas_price: '1000000000',
        status: '0x1',
        blockNumber: '0x100',
        hash: TX_SEND,
    });
});

test('getTransactionDetail returns null for unknown networks or missing receipts', async () => {
    const { getTransactionDetail } = state.service;
    assert.equal(await getTransactionDetail(TX_SEND, 'dogechain'), null);
    assert.equal(await getTransactionDetail(`0x${'ee'.repeat(32)}`, 'sepolia'), null);
});

test('input validation helpers reject malformed values', async () => {
    const { isValidAddress, isValidTxHash, isSupportedDetailNetwork } = state.service;
    assert.equal(isValidAddress(USER), true);
    assert.equal(isValidAddress('0x123'), false);
    assert.equal(isValidAddress(undefined), false);
    assert.equal(isValidTxHash(TX_SEND), true);
    assert.equal(isValidTxHash('not-a-hash'), false);
    assert.equal(isSupportedDetailNetwork('bsc testnet'), true);
    assert.equal(isSupportedDetailNetwork('unknown'), false);
});

// ---------------------------------------------------------------------------
// Upstream failure handling.
// ---------------------------------------------------------------------------

test('getTransactionsForChains survives a partial upstream failure', async () => {
    state.failing.clear();
    state.forceHash = null;
    state.failing.add('polygon-amoy');

    try {
        const rows = await state.service.getTransactionsForChains(USER, ['ethereum', 'bsc', 'amoy']);

        assert.ok(rows.length > 0);
        assert.equal(rows.some(row => row.network === 'amoy'), false);
        assert.deepEqual(
            [...new Set(rows.map(row => row.network))].sort(),
            ['bsc testnet', 'sepolia']
        );
    } finally {
        state.failing.clear();
    }
});

test('getTransactionsForChains returns [] when every upstream fails', async () => {
    state.failing.clear();
    state.forceHash = null;
    state.failing.add('eth-sepolia');
    state.failing.add('bnb-testnet');
    state.failing.add('polygon-amoy');

    try {
        const rows = await state.service.getTransactionsForChains(USER, ['ethereum', 'bsc', 'amoy']);
        assert.deepEqual(rows, []);
    } finally {
        state.failing.clear();
    }
});

// ---------------------------------------------------------------------------
// Merged de-duplication.
// ---------------------------------------------------------------------------

test('getTransactionsForChains collapses a chain requested twice', async () => {
    state.failing.clear();
    state.forceHash = null;

    const single = await state.service.getTransactionsForChains(USER, ['ethereum']);
    const doubled = await state.service.getTransactionsForChains(USER, ['ethereum', 'ethereum']);

    assert.ok(single.length > 0);
    assert.equal(doubled.length, single.length);
    assert.deepEqual(doubled.map(row => row.hash), single.map(row => row.hash));
});

test('getTransactionsForChains keeps identical hashes on different chains separate', async () => {
    state.failing.clear();
    state.forceHash = `0x${'ab'.repeat(32)}`;

    try {
        const rows = await state.service.getTransactionsForChains(USER, ['ethereum', 'bsc', 'amoy']);

        // Same hash everywhere, but it must not be de-duplicated across chains.
        assert.equal(rows.length, 3);
        assert.equal(new Set(rows.map(row => row.hash)).size, 1);
        assert.deepEqual(
            [...new Set(rows.map(row => row.network))].sort(),
            ['amoy', 'bsc testnet', 'sepolia']
        );
    } finally {
        state.forceHash = null;
    }
});

// ---------------------------------------------------------------------------
// Controller validation and legacy ?chain= compatibility.
// ---------------------------------------------------------------------------

const callHistoryEndpoint = async (address, query) => {
    const res = {
        statusCode: null,
        body: null,
        headers: {},
        set(key, value) { this.headers[key] = value; return this; },
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
    };
    await state.controller.getTransactionsEndpoint({ params: { address }, query }, res);
    return res;
};

test('controller rejects a malformed address with 400', async () => {
    const res = await callHistoryEndpoint('0x123', { chains: 'ethereum' });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { message: 'Invalid address' });
});

test('controller rejects an unsupported chain with 400', async () => {
    const res = await callHistoryEndpoint(USER, { chains: 'ethereum,dogechain' });
    assert.equal(res.statusCode, 400);
    assert.deepEqual(res.body, { message: 'Unsupported chain: dogechain' });
});

test('controller returns 400 when no chain parameter yields a chain', async () => {
    state.failing.clear();
    state.forceHash = null;

    const emptyChains = await callHistoryEndpoint(USER, { chains: '' });
    assert.equal(emptyChains.statusCode, 400);
    assert.deepEqual(emptyChains.body, { message: 'No chains specified' });

    const noParams = await callHistoryEndpoint(USER, {});
    assert.equal(noParams.statusCode, 400);
    assert.deepEqual(noParams.body, { message: 'No chains specified' });
});

test('controller honours legacy ?chain= when ?chains= is empty', async () => {
    state.failing.clear();
    state.forceHash = null;
    state.paths.length = 0;

    const res = await callHistoryEndpoint(USER, { chains: '', chain: 'bsc' });

    assert.equal(res.statusCode, 200);
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.ok(res.body.transactions.length > 0);
    assert.ok(res.body.transactions.every(tx => tx.network === 'bsc testnet'));
    assert.deepEqual([...new Set(state.paths)], ['bnb-testnet']);
});

test('controller honours legacy ?chain= on its own', async () => {
    state.failing.clear();
    state.forceHash = null;
    state.paths.length = 0;

    const res = await callHistoryEndpoint(USER, { chain: 'ethereum' });

    assert.equal(res.statusCode, 200);
    assert.ok(res.body.transactions.every(tx => tx.network === 'sepolia'));
});
