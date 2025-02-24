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
    rawId VARCHAR(255) NOT NULL UNIQUE,
    pubkeyX BLOB NOT NULL,
    pubkeyY BLOB NOT NULL,
    UNIQUE KEY (pubkeyX(64)),UNIQUE KEY (pubkeyY(64))
    );
```