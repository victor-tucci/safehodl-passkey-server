```
cp env.example .env
npm install
npm start
```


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
    UNIQUE KEY (pubkeyX(64)),UNIQUE KEY (pubkeyY(64)),
    CONSTRAINT chk_bns_verified CHECK (
        bnsVerified = 0 OR (bnsVerified = 1 AND bnsName IS NOT NULL)
    )
);
```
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





