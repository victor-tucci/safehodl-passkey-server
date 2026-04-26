```
cp env.example .env
npm install
npm start
```


# Create table

```
 CREATE TABLE users (
    id INT AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(255) NOT NULL,
    bnsName VARCHAR(255),
    bnsVerified TINYINT(1) DEFAULT 0,
    rawId VARCHAR(255) NOT NULL UNIQUE,
    pubkeyX BLOB NOT NULL,
    pubkeyY BLOB NOT NULL,
    UNIQUE KEY (pubkeyX(64)),UNIQUE KEY (pubkeyY(64)),
    CONSTRAINT chk_bns_verified CHECK (
        bnsVerified = 0 OR (bnsVerified = 1 AND bnsName IS NOT NULL)
    )
);
```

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