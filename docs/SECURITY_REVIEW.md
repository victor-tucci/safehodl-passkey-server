# SafeHodl passkey server — review and hardening notes

Date: 2026-11-13 · Branch: `multicall-balances-webhooks` (changes are uncommitted in the working tree)

## What was wrong

### Security

| # | Finding | Status |
| - | ------- | ------ |
| 1 | **No authentication.** `/login` returned the account for any `rawId`; `/register-push-token`, `/validate-bns-name`, `/remove-bns-name` and `/feedback/submit` acted on any `rawId`. A credential ID is not a secret, the passkey signature was never checked, and `JWT_SECRET` was unused. Anyone who learns a `rawId` could redirect that user's push notifications or unlink their BNS name. | Fixed, opt-in (`AUTH_REQUIRED`) |
| 2 | `walletAddress` at registration was trusted. A caller could register another person's wallet under their own credential and receive that wallet's incoming-transfer notifications. | Duplicate wallets now rejected; derivation check opt-in (`VERIFY_WALLET_ON_REGISTER`) |
| 3 | No input type checks. Objects/arrays in JSON bodies reached SQL placeholders. With mysql2 releases that escape via `sqlstring`, `{"rawId": {"rawId": 1}}` becomes `WHERE rawId = \`rawId\` = 1` (matches every row). The locked mysql2 3.22.3 stringifies instead, so this was not exploitable with the current lockfile, but `package.json` allows `^3.12.0`. | Fixed (validation + `stringifyObjects`) |
| 4 | `X`/`Y` went through `Buffer.from(hex)` unvalidated, which silently truncates at the first non-hex character and accepts any length. | Fixed (exactly 32 bytes of hex) |
| 5 | 500 responses returned `error.message` (SQL errors, table names, upstream details). | Fixed (generic message, full detail logged) |
| 6 | No rate limiting; no security headers; `X-Powered-By` exposed; CORS `*` with PUT/DELETE. | Fixed |
| 7 | One `ALCHEMY_WEBHOOK_SECRET`, but each Alchemy webhook (one per network) has its own signing key. | Fixed (comma-separated list) |
| 8 | Push tokens, public keys and full webhook payloads written to logs. | Reduced |
| 9 | Outbound calls (BNS node, Expo, Alchemy Notify, Alchemy RPC) had no timeout. | Fixed |
| 10 | `/details/:symbol` triggered a CoinGecko call for every request on a coin without metadata, starving the shared rate-limited queue. | Fixed (10-minute cooldown per symbol) |

### Flow and error handling

- **Startup ran as an import side effect** of `scheduler.js`, in parallel with `app.listen`. Requests were served before the schema existed, a failed step aborted everything after it, and nothing was fatal.
- **Empty database could not start**: `feedback` (FK to `users`) was created before `users`, and `notifications` was never created, only altered.
- **Cron jobs were registered only after the full price-history backfill**, which takes hours at CoinGecko's rate limit. After every restart, prices and the hourly Alchemy reconciliation did not refresh for hours.
- **Signup blocked on Alchemy** with a retry loop nested inside another (6 × 6 attempts, up to 30 s backoff each). An Alchemy outage could hold a registration request open for many minutes.
- **Failures looked like empty data.** Model functions swallowed DB errors and returned `[]`/`null`, so an outage produced `404 Symbols not found` or `Coin not found`. Balance lookups returned an empty list on RPC failure, which a wallet shows as zero balance. A BNS node outage was reported as "BNS name not found".
- A malformed log in a webhook threw, returned 500, and made Alchemy redeliver it indefinitely.
- Malformed JSON bodies returned 500. Concurrent duplicate registration returned 500 with the SQL error.
- `db.js` logged "Connected to MySQL!" without connecting.

## What changed

New files: `src/config/env.js` (single config loader + validation), `src/config/schema.js` (ordered schema bootstrap), `src/utils/errors.js`, `src/utils/validators.js`, `src/middleware/rateLimiters.js`, `src/services/authService.js`, `test/security.test.js`, `env.example`.

Startup order is now: validate config → connect to MySQL → ensure schema (parents first) → load token cache → listen → Alchemy reconciliation and first market fetch → cron jobs → backfill in the background. A bad config or unreachable database exits with a clear message.

New dependencies: `helmet`, `express-rate-limit`, `jsonwebtoken`. Removed: `body-parser` (replaced by `express.json`). Run `npm install`.

### Passkey login (opt-in)

1. `POST /api/auth/challenge { rawId }` → `{ challenge, expiresIn }` (random, single use, 2 minutes, bound to the rawId).
2. The app signs the challenge with the passkey (`navigator.credentials.get` / the native equivalent).
3. `POST /api/auth/login { rawId, assertion: { clientDataJSON, authenticatorData, signature } }` (base64url). The server checks type, challenge, origin, RP ID hash, user-presence/verification flags and the P-256 signature against the stored public key, then returns `token` and `expiresIn` alongside the usual `data`.
4. The app sends `Authorization: Bearer <token>` on `/register-push-token`, `/validate-bns-name`, `/remove-bns-name` and `/feedback/submit`. The token must belong to the `rawId` in the body (403 otherwise).

With `AUTH_REQUIRED=false` (default) the old rawId-only calls still work; a supplied assertion or token is always verified. With `AUTH_REQUIRED=true`, login without an assertion and protected calls without a token get 401.

### Client-visible behaviour changes (with `AUTH_REQUIRED` off)

- Invalid input now gets 400 where it previously got 500 or a misleading 200/404.
- `GET /api/tokens/balances/:address`: 400 for an invalid address; 502 when every chain fails; on partial failure the response carries an extra `failedChains` array.
- BNS lookup/validation returns 503 (`BNS_UNAVAILABLE`) when the BNS node is unreachable, instead of 404.
- DB failures on token endpoints return 500 instead of 404.
- 429 when rate limits are exceeded (defaults per IP per minute: 300 general, 30 auth, 10 feedback).
- Registration rejects a `walletAddress` that is already registered, and `X`/`Y` that are not 32-byte hex.
- Unknown non-API paths return a JSON 404.

## Verification

Run in a scratch copy against a local MariaDB 10.11 (empty database):

- `test/security.test.js` (new, 17 tests), `test/transactionHistory.test.js` (15) and `test/alchemySync.test.js` (8) all pass.
- The server boots on an empty database and creates all tables.
- Every endpoint was exercised over HTTP in both modes, including a full challenge → signed assertion → token flow with a generated P-256 key, replay and wrong-key rejection, cross-user token rejection, and signed/duplicate/unsigned webhooks.

Not verified: a real device passkey (the assertion was produced by a software key in the standard WebAuthn format), real MySQL 8 (MariaDB was used), and the live Infura/Alchemy/CoinGecko/Expo/BNS upstreams.

## Before turning on `AUTH_REQUIRED=true`

1. Replace `JWT_SECRET`: the current value in `.env` is 11 characters; at least 32 are required. `openssl rand -base64 48`.
2. Set `WEBAUTHN_RP_ID` to the domain the app's passkeys are bound to (the domain serving `/.well-known/apple-app-site-association`).
3. Set `WEBAUTHN_ALLOWED_ORIGINS`. iOS reports `https://<rp id>`; Android native reports `android:apk-key-hash:<base64url SHA-256 of the signing cert>`. Log one real login to confirm the exact values.
4. Ship the app change (challenge → assertion → Bearer token), then flip the flag.

## Still open

- **Registration is unauthenticated** (rate-limited only). Enable `VERIFY_WALLET_ON_REGISTER=true` once you confirm every wallet is `factory.getAddress(verifier, pubkey, salt=21)`; it needs the Infura key and adds one RPC call per signup.
- **Check the production `users` schema.** A comment in `test/alchemySync.test.js` says the deployed table stores `pubkeyX`/`pubkeyY` as utf8mb4 `VARCHAR`, not `BLOB`. If so, key bytes that are not valid UTF-8 are rejected or altered, and signature verification will fail for those users.
- **BNS node is plain `http://`.** The BNS ownership check trusts that response; move to HTTPS or a node you run (`BNS_RPC_URL`).
- Balances and transaction history are public by address (on-chain data) but consume Infura/Alchemy quota; they are only rate-limited per IP. Set `TRUST_PROXY` correctly behind nginx or the limit applies to the proxy's IP.
- Challenges and rate-limit counters are in process memory. With more than one instance they need a shared store (Redis).
- `volume_change_24h` in `coinsService.js` is synthesised with `Math.sin`/`Math.cos`, not real market data, and is served to clients.
- The 1D price-history job needs about 17 minutes (250 coins, one request per 4 s) on a 15-minute schedule, and shares the CoinGecko queue with every other job.
- `gas_tokens` and `supported_tokens` are still created by hand (README SQL).
- `apple-app-site-association` uses app ID `…com.adi52.abstractionkitrnpasskeysexample`, which looks like an example bundle ID.
- Infura and Alchemy API keys are embedded in request URLs; keep debug logging off in production.
- `docs/apiDocument.md` still lists the `/api/balance/...` routes, which are disabled in code.
