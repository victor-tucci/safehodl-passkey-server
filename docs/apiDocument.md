# SafeHodl Passkey Server API Documentation

Base URL: `<host>:<port>` (Default: `http://localhost:4000`)

## API Endpoints Summary

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| **POST** | `/api/auth/register` | Register a new user |
| **POST** | `/api/auth/login` | Login user |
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
  "Y": "0xPublic_Key_Y_Coordinate_Hex"
}
```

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
