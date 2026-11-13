```
cp env.example .env
npm install
npm start
```

Requires Node >= 20.10. `env.example` documents every setting. On startup the
server validates its configuration, connects to MySQL, creates/migrates its
tables (`users`, `tokens*`, `token_price_history`, `feedback`, `notifications`,
`supported_tokens`, `gas_tokens`)
and only then starts listening; a bad config or unreachable database exits
with an error. `gas_tokens` and `supported_tokens` are created empty; their rows are
managed by hand (seed SQL in `src/models/supportedTokensModel.js`).

Tests: `npm test` (`test:alchemy` needs a MySQL database; `test:security` and
`test:history` do not).

Security model, the opt-in passkey login (`AUTH_REQUIRED`) and open items are
described in `docs/SECURITY_REVIEW.md` and `docs/apiDocument.md`.


# Create table for users

```
 CREATE TABLE users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    bnsName VARCHAR(255),
    bnsVerified TINYINT(1) DEFAULT 0,
    rawId VARCHAR(255) NOT NULL UNIQUE,
    pubkeyX BLOB NOT NULL,
    pubkeyY BLOB NOT NULL,
     walletAddress VARCHAR(255),
     alchemySynced TINYINT(1) DEFAULT 0,
     expoPushToken TEXT,
     UNIQUE KEY (pubkeyX(64)),UNIQUE KEY (pubkeyY(64)),
    CONSTRAINT chk_bns_verified CHECK (
        bnsVerified = 0 OR (bnsVerified = 1 AND bnsName IS NOT NULL)
    )
);
```

> `alchemySynced` is added automatically on server startup (`ensureUsersSchema`).
> It tracks which wallets have been pushed to the Alchemy Notify webhook(s).
# Create table for tokens

```
CREATE TABLE tokens (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    symbol VARCHAR(20) NOT NULL,
    current_price DECIMAL(18, 8) NOT NULL,
    image_url VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY unique_symbol (symbol)
);
```

# Create table for gas tokens

```
CREATE TABLE gas_tokens (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    symbol VARCHAR(20) NOT NULL,
    network VARCHAR(50) NOT NULL,
    image_url VARCHAR(255),
    is_active TINYINT(1) DEFAULT 1,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
```

# Create table for tokens_live_stats

```
CREATE TABLE tokens_live_stats (
    symbol VARCHAR(20) NOT NULL PRIMARY KEY,
    market_cap DECIMAL(20, 2) DEFAULT 0,
    volume_24h DECIMAL(20, 2) DEFAULT 0,
    price_change_24h DOUBLE DEFAULT 0,
    market_cap_change_24h DOUBLE DEFAULT 0,
    volume_change_24h DOUBLE DEFAULT 0,
    chart_data_24h TEXT,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
```

# Create table for tokens_metadata

```
CREATE TABLE tokens_metadata (
    id INT AUTO_INCREMENT PRIMARY KEY,
    symbol VARCHAR(50) UNIQUE,
    description TEXT,
    website VARCHAR(255),
    twitter VARCHAR(255),
    explorer VARCHAR(255),
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);
```

# Create table for token_price_history

```
CREATE TABLE token_price_history (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    symbol VARCHAR(20) NOT NULL,
    range_type ENUM('1D', '1W', '1M', '1Y', 'ALL') NOT NULL,
    chart_data LONGTEXT NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY unique_symbol_range (symbol, range_type)
);
```
# Create table for feedback

```
CREATE TABLE feedback (
    id INT AUTO_INCREMENT PRIMARY KEY,
    rawId VARCHAR(255) NOT NULL,
    rating TINYINT NOT NULL CHECK (rating >= 1 AND rating <= 5),
    subject VARCHAR(255),
    feedback TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (rawId) REFERENCES users(rawId)
);
```

# Create table for notifications

```
CREATE TABLE IF NOT EXISTS notifications (
    id INT AUTO_INCREMENT PRIMARY KEY,
    user_id INT NOT NULL,
    chain_id INT NOT NULL,
    type ENUM('receive', 'send_success', 'send_failed') NOT NULL,
    token_symbol VARCHAR(20) NOT NULL,
    token_contract_address VARCHAR(42),
    amount VARCHAR(78) NOT NULL,
    from_address VARCHAR(42),
    to_address VARCHAR(42),
    tx_hash VARCHAR(66),
    log_index INT NULL,
    title VARCHAR(255) NOT NULL,
    body TEXT NOT NULL,
    is_read TINYINT(1) DEFAULT 0,
    delivery_status VARCHAR(20) DEFAULT 'pending',
    push_ticket_id VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id),
    INDEX idx_notifications_user (user_id, created_at),
    INDEX idx_notifications_tx (chain_id, tx_hash)
);
```

# Alchemy Notify — webhook address management

Every user wallet address stored in `users.walletAddress` is automatically pushed
to the Alchemy Notify `ADDRESS_ACTIVITY` webhook(s), so address monitoring stays
in sync with the DB.

## Flow

1. **Signup** (`POST /api/auth/register`) — after the row is inserted, the new
   `walletAddress` is added to every configured webhook immediately.
2. **Initial migration / bulk load** — on server startup (and via the migration
   script below) every address with `alchemySynced = 0` is pushed to the webhooks
   in batches (default 500), then stamped `alchemySynced = 1`.
3. **Reconciliation** — an hourly cron re-pushes any address whose push failed
   (e.g. a transient network error at signup), so failures self-heal.

## Environment variables

| Variable | Description |
| --- | --- |
| `ALCHEMY_API_KEY` | Alchemy Notify auth token (sent as `X-Alchemy-Token`) |
| `ALCHEMY_WEBHOOK_ID_SEPOLIA` | Webhook ID for Ethereum Sepolia (leave empty if unused) |
| `ALCHEMY_WEBHOOK_ID_BSC_TESTNET` | Webhook ID for BSC testnet |
| `ALCHEMY_WEBHOOK_ID_BSC_MAINNET` | Webhook ID for BSC mainnet |
| `ALCHEMY_SYNC_BATCH_SIZE` | Addresses per PATCH call (default `500`) |
| `ALCHEMY_WEBHOOK_SECRET` | Signing key(s) for HMAC-verifying incoming webhooks. Each webhook has its own key — comma-separate them |

One webhook per network is expected; each is configured once in the Alchemy
dashboard (or created via the Notify API) and its ID is set in `.env`.

## Migration script

```bash
npm run sync:alchemy            # push all unsynced addresses to webhooks
npm run sync:alchemy -- --force # reset alchemySynced=0 for all users, then re-push (idempotent)
```

## Managing addresses programmatically

The client lives in `src/services/alchemyNotifyService.js` and supports:

- `addAddressesToWebhook(webhookId, addresses)` / `removeAddressesFromWebhook(...)`
  — incremental `PATCH https://dashboard.alchemy.com/api/update-webhook-addresses`
- `replaceWebhookAddresses(webhookId, addresses)` — full replace via `PUT`
- `getWebhookAddresses(webhookId)` — read the list back (paginated)
- `createAddressActivityWebhook({ network, url, addresses })` — create a webhook via API
- `syncAddressesToWebhook(webhookId, addresses, { batchSize })` — batched add loop

Remove a user's address (account deletion) with:

```bash
curl -X PATCH https://dashboard.alchemy.com/api/update-webhook-addresses \
  -H "Authorization: Bearer $ALCHEMY_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"webhook_id":"wh_...","addresses_to_add":[],"addresses_to_remove":["0xUser..."]}'
```

## Incoming webhook → push notifications

`POST /api/webhooks/alchemy` (HMAC-verified via `ALCHEMY_WEBHOOK_SECRET`) is the
receiving side: `src/controllers/webhookController.js` normalizes
`ADDRESS_ACTIVITY` payloads and `src/services/transactionService.js` maps matched
transfers to user push notifications (see `docs/apiDocument.md`).

# Transaction history (`/api/transactions`)

The mobile app's transaction-history screen is backed entirely by this server —
the app never talks to Alchemy directly.

- `GET /api/transactions/:address?chains=<ethereum,bsc,amoy>` — merged,
  deduplicated, time-sorted transfer list (native + ERC-20) across the
  requested chains; the server fans out to each chain in parallel. When
  `chains` is missing or empty, legacy `chain=<name>` (single) is used instead;
  a request with no supported chain returns `400`.
- `GET /api/transactions/detail/:hash?network=<network>` — fee/gas details for
  one transaction.

Both endpoints are `Cache-Control: no-store` and are documented in
`docs/apiDocument.md`. Implementation:
`src/services/transactionHistoryService.js`.

## Environment variables

| Variable | Description |
| --- | --- |
| `ALCHEMY_RPC_API_KEY` | Alchemy **app/RPC** API key used for JSON-RPC history calls. Required. |
| `ALCHEMY_RPC_BASE_URL` | Optional RPC URL template with `{network}` / `{key}` placeholders — tests point it at a mock upstream. |




