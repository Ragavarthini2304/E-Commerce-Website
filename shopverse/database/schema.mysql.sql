-- NOTE: reference only, NOT used by the app and NOT updated for v2 tables (reviews, wishlist, coupons, addresses, returns, emails, user_tokens, login_attempts).
-- The running app uses SQLite (database/schema.sqlite.sql). Port this file before switching to MySQL.
-- MySQL 8 / MariaDB version of the same schema (use if you swap lib/db.js to mysql2).
-- For PostgreSQL: replace AUTO_INCREMENT with GENERATED ALWAYS AS IDENTITY and DATETIME with TIMESTAMPTZ.
CREATE TABLE users (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(60) NOT NULL,
  email VARCHAR(255) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('user','admin') NOT NULL DEFAULT 'user',
  failed_attempts INT NOT NULL DEFAULT 0,
  locked_until BIGINT NOT NULL DEFAULT 0,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE refresh_tokens (
  token_hash CHAR(64) PRIMARY KEY,
  user_id INT NOT NULL, expires_at BIGINT NOT NULL, user_agent VARCHAR(120),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE TABLE products (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(80) NOT NULL, category VARCHAR(30) NOT NULL,
  price INT NOT NULL CHECK (price > 0), stock INT NOT NULL DEFAULT 0 CHECK (stock >= 0),
  emoji VARCHAR(8) NOT NULL DEFAULT '🛍️', color1 CHAR(7) NOT NULL, color2 CHAR(7) NOT NULL, image_url VARCHAR(300),
  rating DECIMAL(2,1) NOT NULL DEFAULT 4.5, reviews INT NOT NULL DEFAULT 0,
  featured TINYINT(1) NOT NULL DEFAULT 0, active TINYINT(1) NOT NULL DEFAULT 1,
  description TEXT NOT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_category (category)
);
CREATE TABLE orders (
  id INT AUTO_INCREMENT PRIMARY KEY, order_no VARCHAR(24) NOT NULL UNIQUE, user_id INT NOT NULL,
  status ENUM('placed','processing','shipped','delivered','cancelled') NOT NULL DEFAULT 'placed',
  payment_method VARCHAR(10) NOT NULL, payment_status VARCHAR(10) NOT NULL DEFAULT 'pending',
  subtotal INT NOT NULL, shipping INT NOT NULL, tax INT NOT NULL, total INT NOT NULL,
  ship_name VARCHAR(60), ship_phone VARCHAR(15), ship_line1 VARCHAR(120), ship_city VARCHAR(60), ship_zip VARCHAR(10),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (user_id) REFERENCES users(id), INDEX idx_user (user_id)
);
CREATE TABLE order_items (
  id INT AUTO_INCREMENT PRIMARY KEY, order_id INT NOT NULL, product_id INT NOT NULL,
  name VARCHAR(80) NOT NULL, emoji VARCHAR(8) NOT NULL, price INT NOT NULL, qty INT NOT NULL CHECK (qty > 0),
  FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE, FOREIGN KEY (product_id) REFERENCES products(id)
);
CREATE TABLE order_events (
  id INT AUTO_INCREMENT PRIMARY KEY, order_id INT NOT NULL, status VARCHAR(12) NOT NULL, note VARCHAR(200),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);
CREATE TABLE audit_log (
  id INT AUTO_INCREMENT PRIMARY KEY, user_id INT, action VARCHAR(40) NOT NULL, detail VARCHAR(200),
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
