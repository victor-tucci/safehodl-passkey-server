# SafeHodl Passkey Server API Documentation

Base URL: `<host>:<port>` (Default: `http://localhost:4000`)

## API Endpoints Summary

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **POST** | `/api/auth/register` | Register a new user |
| **POST** | `/api/auth/challenge` | Get a one-time passkey login challenge |
| **POST** | `/api/auth/login` | Login user (optionally with a passkey assertion) |
| **POST** | `/api/auth/register-push-token` | Save the Expo push token (protected) |
| **POST** | `/api/feedback/submit` | Submit feedback (protected) |
| **GET** | `/health` | Liveness / DB readiness probe |
| **GET** | `/api/tokens/gas/:network` | Get gas tokens for a network |
| **GET** | `/api/tokens/` | Get list of supported symbols |
| **GET** | `/api/tokens/balances/:address` | Get token balances across chains (Alchemy) |
| **POST** | `/api/tokens/metadata` | Get token prices and logos |
| **GET** | `/api/balance/:network/:address` | Get native wallet balance |
| **GET** | `/api/balance/:network/:tokenAddress/:address` | Get ERC20 token balance |
| **GET** | `/.well-known/apple-app-site-association` | iOS Universal Links association |
| **GET** | `/.well-known/assetlinks.json` | Android App Links association |
| **GET** | `/api/bns-lookup/:name` | Resolve BNS name to ETH address |
| **POST** | `/api/auth/validate-bns-name` | Validate and link BNS name to user |
| **POST** | `/api/auth/remove-bns-name` | Remove BNS name from user |
| **POST** | `/api/auth/token-notifications` | List tokens whose notifications are off (protected) |
| **POST** | `/api/auth/token-notification` | Turn one token's notifications on or off (protected) |
| **GET** | `/api/transactions/:address` | Get on-chain transaction history for a wallet |
| **GET** | `/api/transactions/detail/:hash` | Get fee/gas details for one transaction |

## Errors, limits and authentication

- Every error body is `{ "message": "..." }`, sometimes with a machine-readable
  `code`. 5xx responses never contain internal details.
- `400` invalid input (including malformed JSON) · `401` missing/invalid token
  or assertion · `403` token belongs to another user · `413` body too large ·
  `429` rate limit exceeded · `502`/`503` an upstream (RPC, BNS node) is down.
- Rate limits are per IP per minute: 300 for the API, 30 for `/api/auth/*`,
  10 for `/api/feedback/submit` (configurable, see `env.example`).

### Passkey login and Bearer tokens

1. `POST /api/auth/challenge` with `{ "rawId": "..." }` returns
   `{ "challenge": "<base64url>", "expiresIn": 120 }`. A challenge is single
   use and only valid for that `rawId`.
2. Sign it with the passkey and send the result to `POST /api/auth/login`:
   ```json
   {
     "rawId": "Credential_ID_String",
     "assertion": {
       "clientDataJSON": "<base64url>",
       "authenticatorData": "<base64url>",
       "signature": "<base64url>"
     }
   }
   ```
   The response is the normal login response plus `"token"` and `"expiresIn"`
   (seconds). A rejected assertion returns `401` with code `INVALID_ASSERTION`.
3. Send `Authorization: Bearer <token>` on the protected endpoints:
   `/api/auth/register-push-token`, `/api/auth/validate-bns-name`,
   `/api/auth/remove-bns-name`, `/api/auth/token-notifications`,
   `/api/auth/token-notification`, `/api/feedback/submit`. The token must belong
   to the `rawId` in the body (`rawId` may be omitted when a token is sent).

`AUTH_REQUIRED=false` (default): steps 1–3 are optional and the legacy
rawId-only requests keep working. `AUTH_REQUIRED=true`: login without an
assertion returns `401 ASSERTION_REQUIRED`, protected endpoints without a token
return `401 AUTH_REQUIRED`.

## Authentication (`/api/auth`)

### Register User
Register a new user with their passkey credentials.

**Endpoint:** `POST /api/auth/register`

**Request Body:**
```json
{
  "name": "User Name",
  "rawId": "Credential_ID_String",
  "X": "0xPublic_Key_X_Coordinate_Hex",
  "Y": "0xPublic_Key_Y_Coordinate_Hex",
  "walletAddress": "0xSmart_Account_Address"
}
```
`X` and `Y` must be 32-byte hex (optional `0x`). `walletAddress` is optional;
when present it must be a valid address that is not already registered.

**Response (201 Created):**
```json
{
  "message": "User registered successfully",
  "rawId": "Credential_ID_String"
}
```

**Response (400 Bad Request):**
```json
{
  "message": "User already exists"
}
```

---

### Login User
Authenticate a user using their credential ID.

**Endpoint:** `POST /api/auth/login`

**Request Body:**
```json
{
  "rawId": "Credential_ID_String"
}
```

**Response (200 OK):**
```json
{
  "message": "Login successful",
  "data": {
    "name": "User Name",
    "bnsVerified": true,
    "bnsName": "user.bdx",
    "rawId": "Credential_ID_String",
    "pubkeyX": "0xPublic_Key_X_Hex",
    "pubkeyY": "0xPublic_Key_Y_Hex"
  }
}
```

**Response (400 Bad Request):**
```json
{
  "message": "Invalid credentials"
}
```

---

### Validate and Link BNS Name
Validates a BNS name, resolves it to an ETH address, compares it with the generated ETH address from passkey credentials, and links it to the user if they match.

**Endpoint:** `POST /api/auth/validate-bns-name`

**Request Body:**
```json
{
  "rawId": "Credential_ID_String",
  "bnsName": "user.bdx"
}
```

**Response (200 OK):**
```json
{
  "bnsVerified": true,
  "bnsName": "user.bdx",
  "message": "BNS name updated successfully"
}
```

**Response (400/404 Errors):**
```json
{
  "bnsVerified": false,
  "bnsName": "user.bdx",
  "message": "Error description (e.g. BNS name not found)"
}
```

---

### Remove BNS Name
Unlink and remove the BNS name associated with a user.

**Endpoint:** `POST /api/auth/remove-bns-name`

**Request Body:**
```json
{
  "rawId": "Credential_ID_String"
}
```

**Response (200 OK):**
```json
{
  "bnsVerified": false,
  "bnsName": null,
  "message": "BNS name removed successfully"
}
```

**Response (400 Bad Request):**
```json
{
  "message": "Invalid credentials"
}
```

---

### Token Notifications (bell on Token Details)
Receive notifications are **on** for every token by default. The server stores
only the tokens a user turned off, and checks that list before every push: a
transfer of a muted token is still recorded in `notifications` (with
`delivery_status = 'muted'`) but no push is sent, and it is never pushed later.
Turning the bell back on resumes pushes for new transfers. A token is
identified by its `network` (`ethereum`/`sepolia`, `binance`/`bsc`) and
`tokenAddress` (the ERC-20 contract; `""` or omitted for the native coin).

#### List muted tokens
**Endpoint:** `POST /api/auth/token-notifications` (protected)

**Request Body:**
```json
{ "rawId": "Credential_ID_String" }
```

**Response (200 OK):**
```json
{
  "mutedTokens": [
    { "chainId": 11155111, "tokenAddress": "" },
    { "chainId": 97, "tokenAddress": "0xabcdef0123456789abcdef0123456789abcdef01" }
  ]
}
```

#### Turn one token on or off
**Endpoint:** `POST /api/auth/token-notification` (protected)

**Request Body:**
```json
{
  "rawId": "Credential_ID_String",
  "network": "binance",
  "tokenAddress": "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01",
  "enabled": false
}
```

**Response (200 OK)** — the state now stored. Idempotent: repeating a request
changes nothing and never creates duplicate rows.
```json
{
  "chainId": 97,
  "tokenAddress": "0xabcdef0123456789abcdef0123456789abcdef01",
  "enabled": false
}
```

**Errors:** `400` invalid `rawId`, unsupported `network`, malformed
`tokenAddress`, non-boolean `enabled`, or more than 500 muted tokens
(`code: MUTED_TOKEN_LIMIT`) · `403` token belongs to another user · `404`
unknown `rawId`.

## BNS Lookups (`/api/bns-lookup`)

### Resolve BNS Name
Fetch the ETH address associated with a registered Beldex Name Service (BNS) name.

**Endpoint:** `GET /api/bns-lookup/:name`

**Parameters:**
- `name`: The BNS name to resolve (e.g., `user.bdx`)

**Response (200 OK):**
```json
{
  "ethAddress": "0x123..."
}
```
*(Alternatively, returns ethAddress: null with 200 OK if name exists but no ETH address is set)*

**Response (503):** `{ "message": "BNS lookup is temporarily unavailable", "code": "BNS_UNAVAILABLE" }`
when the BNS node cannot be reached (this is not "name not found").

**Response (404 Not Found):**
```json
{
  "message": "BNS name not found or API unavailable"
}
```

## Tokens & Market Data (`/api/tokens`)

### Get Gas Tokens
Get the gas token information for a specific network.

**Endpoint:** `GET /api/tokens/gas/:network`

**Parameters:**
- `network`: Name of the network (e.g., `ethereum`, `polygon`)

**Response (200 OK):**
```json
{
  "gasToken": [
    {
      "network": "ethereum",
      "symbol": "ETH",
      ...
    }
  ]
}
```

**Response (404 Not Found):**
```json
{
  "message": "Gas token not found"
}
```

---

### Get Supported Symbols
Get a list of all supported token symbols.

**Endpoint:** `GET /api/tokens/`

**Response (200 OK):**
```json
{
  "symbols": ["ETH", "BTC", "USDT", ...]
}
```

---

### Get Wallet Balances
Get token balances across supported chains for a given address.

**Endpoint:** `GET /api/tokens/balances/:address`

**Parameters:**
- `address`: The wallet address to check.

**Response (200 OK):**
```json
{
  "rows": [
    {
      "Chain": "Ethereum",
      "Symbol": "ETH",
      "Balance": 1.5,
      "Contract": "0x..."
    },
    ...
  ]
}
```
If some chains could not be queried the response also carries
`"failedChains": ["binance"]` — rows for those chains are missing, not zero.
`400` for an invalid address; `502` (`BALANCE_UPSTREAM_FAILED`) when every
chain failed.

---

### Get Token Metadata (Prices & Logos)
Fetch current prices and logos for a list of tokens.

**Endpoint:** `POST /api/tokens/metadata`

**Request Body:**
```json
{
  "userId": "optional_user_id",
  "tokens": ["ETH", "BTC", "BDX"]
}
```

**Response (200 OK):**
```json
{
  "userId": "optional_user_id",
  "metadata": [
    {
      "name": "Bitcoin",
      "symbol": "BTC",
      "price": 65000,
      "image": "https://..."
    },
  ],
  "notFoundTokens": ["UNKNOWN_TOKEN"]
}
```


## Transaction History (`/api/transactions`)

All Alchemy JSON-RPC access (asset transfers, token metadata, block timestamps,
receipts) happens in `src/services/transactionHistoryService.js` — clients only
call these endpoints.

### Get Transaction History
Get the merged, deduplicated and time-sorted transfer history of a wallet
across one or more chains (sent + received, native + ERC-20). The server fans
out to every requested chain in parallel.

**Endpoint:** `GET /api/transactions/:address?chains=<chain,chain,...>`

**Parameters:**
- `address`: The wallet address to check.
- `chains` (query): Comma-separated list of `ethereum`, `sepolia`, `bsc`,
  `amoy`. When `chains` is missing or empty, the legacy `chain=<name>` (single)
  parameter is used instead. If neither yields a supported chain the request is
  rejected with `400` (`No chains specified` / `Unsupported chain: <name>`).

**Response (200 OK):**
```json
{
  "transactions": [
    {
      "id": "0x...",
      "hash": "0x...",
      "type": "Sent",
      "date": "Today",
      "fullDate": "2026-10-08T04:53:00.000Z",
      "fromTo": "To",
      "from": "0x...",
      "to": "0x...",
      "address": "0x...",
      "amount": "0.5",
      "fee": "0.00002100",
      "token": "ETH",
      "tokenName": "Ethereum",
      "category": "Native",
      "network": "sepolia",
      "timestamp": 1791435180000
    }
  ]
}
```
*`network` carries the legacy history value (`sepolia`, `bsc testnet`, `amoy`);
`fee` is `N/A` for ERC-20 rows (resolved on demand by the detail endpoint).*

**Response (400 Bad Request):**
```json
{ "message": "Invalid address" }
```
or
```json
{ "message": "Unsupported chain: <chain>" }
```

---

### Get Transaction Detail
Get fee/gas details for a single transaction (used to resolve the fee of
ERC-20 transfers, which carry none in the history rows).

**Endpoint:** `GET /api/transactions/detail/:hash?network=<network>`

**Parameters:**
- `hash`: The transaction hash.
- `network` (query): Any legacy or Alchemy network name (`sepolia`,
  `eth-sepolia`, `bsc testnet`, `bnb-testnet`, `amoy`, `polygon-amoy`, ...).

**Response (200 OK):**
```json
{
  "detail": {
    "transaction_fee": "0.000021",
    "receipt_gas_used": "21000",
    "gas_price": "1000000000",
    "status": "0x1",
    "blockNumber": "0xb5095b",
    "hash": "0x..."
  }
}
```
*`detail` is `null` when the transaction cannot be found on-chain.*

**Response (400 Bad Request):**
```json
{ "message": "Invalid transaction hash" }
```
or
```json
{ "message": "Unsupported network: <network>" }
```

## Wallet Balance (`/api/balance`)

### Get Native Balance
Get the native token balance for a specific network and address.

**Endpoint:** `GET /api/balance/:network/:address`

**Parameters:**
- `network`: Name of the network (e.g., `ethereum`, `polygon`)
- `address`: The wallet address to check.

**Response (200 OK):**
```json
{
  "balance": 1.23456
}
```

**Response (400 Bad Request):**
```json
{
  "error": "Invalid network"
}
```
or
```json
{
  "error": "Invalid address"
}
```

---

### Get ERC20 Token Balance
Get the balance of a specific ERC20 token.

**Endpoint:** `GET /api/balance/:network/:tokenAddress/:address`

**Parameters:**
- `network`: Name of the network.
- `tokenAddress`: Contract address of the ERC20 token.
- `address`: The wallet address to check.

**Response (200 OK):**
```json
{
  "balance": 1000.50
}
```

**Response (400 Bad Request):**
```json
{
  "error": "Invalid network"
}
```
or
```json
{
  "error": "Invalid address or contract address"
}
```


### Apple App Site Association
Used for iOS Universal Links.

**Endpoint:** `GET /.well-known/apple-app-site-association`

**Response:** standard Apple JSON format.

---

### Android Asset Links
Used for Android App Links.

**Endpoint:** `GET /.well-known/assetlinks.json`

**Response:** standard Android JSON format.
