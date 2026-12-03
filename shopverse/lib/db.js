'use strict';
const { DatabaseSync } = require('node:sqlite');
const path = require('node:path');
const fs = require('node:fs');
const { hashPassword, verifyPassword } = require('./security');

const PROD = process.env.NODE_ENV === 'production';
const { DATA } = require('./paths');
const file = process.env.DB_FILE || path.join(DATA, 'shop.db');
fs.mkdirSync(path.dirname(file), { recursive: true });
const db = new DatabaseSync(file);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
db.exec(fs.readFileSync(path.join(__dirname, '..', 'database', 'schema.sqlite.sql'), 'utf8'));

/* ---- lightweight migrations: safe on brand-new and on existing databases ---- */
const hasCol = (t, c) => db.prepare(`PRAGMA table_info(${t})`).all().some((r) => r.name === c);
function addColumn(t, c, ddl) { if (hasCol(t, c)) return false; db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${ddl}`); return true; }
if (addColumn('users', 'email_verified', 'INTEGER NOT NULL DEFAULT 0')) db.exec('UPDATE users SET email_verified = 1'); // existing accounts predate verification
addColumn('users', 'must_change_password', 'INTEGER NOT NULL DEFAULT 0');
addColumn('refresh_tokens', 'used_at', 'INTEGER');
addColumn('products', 'gallery', "TEXT NOT NULL DEFAULT '[]'");
const optionsAdded = addColumn('products', 'options', "TEXT NOT NULL DEFAULT '[]'");
if (addColumn('products', 'base_rating', 'REAL')) db.exec('UPDATE products SET base_rating = rating');
if (addColumn('products', 'base_reviews', 'INTEGER')) db.exec('UPDATE products SET base_reviews = reviews');
addColumn('orders', 'discount', 'INTEGER NOT NULL DEFAULT 0');
addColumn('orders', 'coupon_code', 'TEXT');
addColumn('orders', 'pay_ref', 'TEXT');
addColumn('orders', 'pay_detail', 'TEXT');
addColumn('order_items', 'variant', "TEXT NOT NULL DEFAULT ''");

function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}
function audit(userId, action, detail = '') {
  db.prepare('INSERT INTO audit_log (user_id, action, detail) VALUES (?, ?, ?)').run(userId ?? null, action, String(detail).slice(0, 200));
}

const PRODUCTS = [
  ['Aurora Wireless Headphones', 'Electronics', 4999, 40, '🎧', '#6c4cf5', '#4cc9f0', 4.8, 1284, 1, 'Active noise cancelling, 40-hour battery and studio-grade drivers. Fold-flat design with memory-foam cushions for all-day comfort.'],
  ['Pulse Smartwatch Pro', 'Electronics', 6499, 25, '⌚', '#0ea5e9', '#6366f1', 4.6, 932, 1, 'AMOLED display, GPS, heart-rate and sleep tracking with a 7-day battery. Water resistant to 50 metres.'],
  ['Nimbus Bluetooth Speaker', 'Electronics', 2799, 60, '🔊', '#06b6d4', '#8b5cf6', 4.5, 640, 0, '360° room-filling sound with deep bass, IP67 waterproofing and 20 hours of playtime.'],
  ['Vertex Mechanical Keyboard', 'Electronics', 3899, 35, '⌨️', '#7c3aed', '#ec4899', 4.7, 518, 1, 'Hot-swappable tactile switches, per-key RGB and a CNC aluminium frame. Built for typists and gamers.'],
  ['Lumen 4K Webcam', 'Electronics', 3299, 18, '📷', '#4f46e5', '#22d3ee', 4.4, 271, 0, 'Crisp 4K video with auto-light correction and dual noise-reducing microphones for sharper calls.'],
  ['Stride Runner Sneakers', 'Fashion', 3499, 80, '👟', '#ff4d8d', '#ff9f43', 4.7, 2210, 1, 'Responsive foam cushioning with a breathable knit upper. Light enough for race day, comfy enough for every day.'],
  ['Urban Denim Jacket', 'Fashion', 2999, 30, '🧥', '#3b82f6', '#14b8a6', 4.3, 389, 0, 'Classic mid-wash denim with a modern tailored fit and soft-brushed lining.'],
  ['Solstice Sunglasses', 'Fashion', 1499, 90, '🕶️', '#f97316', '#ec4899', 4.5, 702, 1, 'Polarised lenses, UV400 protection and a feather-light titanium-blend frame.'],
  ['Voyager Travel Backpack', 'Fashion', 1899, 45, '🎒', '#f43f5e', '#f59e0b', 4.6, 855, 0, '28L water-resistant pack with a padded laptop sleeve, hidden passport pocket and USB pass-through.'],
  ['Zen Ceramic Mug Set', 'Home', 799, 120, '☕', '#10b981', '#84cc16', 4.4, 433, 0, 'Set of four hand-glazed stoneware mugs. Microwave and dishwasher safe.'],
  ['Glow Smart Lamp', 'Home', 1299, 55, '💡', '#f59e0b', '#ef4444', 4.6, 612, 1, '16 million colours, voice-assistant ready and circadian schedules that wake you gently.'],
  ['Cozy Knit Throw', 'Home', 1099, 70, '🛋️', '#14b8a6', '#6366f1', 4.8, 376, 0, 'Chunky, ultra-soft knit blanket in a generous 150×200 cm size. Machine washable.'],
  ['Bloom Indoor Planter', 'Home', 649, 8, '🪴', '#22c55e', '#06b6d4', 4.2, 198, 0, 'Self-watering ceramic planter with a bamboo stand. Perfect for herbs and small succulents.'],
  ['FlexFit Yoga Mat', 'Fitness', 899, 100, '🧘', '#a855f7', '#ec4899', 4.5, 1015, 0, '6mm non-slip eco mat with alignment lines and a carry strap.'],
  ['IronGrip Dumbbell Set', 'Fitness', 3999, 22, '🏋️', '#ef4444', '#f97316', 4.7, 447, 1, 'Adjustable 2–24 kg set with quick-lock dial. Replaces fifteen pairs of weights.'],
  ['HydroFlask Steel Bottle', 'Fitness', 599, 150, '🥤', '#0ea5e9', '#22d3ee', 4.6, 1760, 0, 'Triple-insulated 750ml bottle that keeps drinks icy for 24 hours or hot for 12.'],
  ['The Pragmatic Coder', 'Books', 549, 75, '📘', '#2563eb', '#7c3aed', 4.9, 3012, 1, 'A practical guide to writing clean, testable code and shipping software that lasts.'],
  ['Mindful Mornings', 'Books', 399, 3, '📗', '#16a34a', '#a3e635', 4.4, 521, 0, 'Simple routines to start each day with focus, calm and intention.']
];

// Local photos in public/images, matched by product name. Applied to new and existing databases.
const IMAGES = {
  'Aurora Wireless Headphones': 'aurora-headphones', 'Pulse Smartwatch Pro': 'pulse-smartwatch', 'Nimbus Bluetooth Speaker': 'nimbus-speaker',
  'Vertex Mechanical Keyboard': 'vertex-keyboard', 'Stride Runner Sneakers': 'stride-sneakers', 'Solstice Sunglasses': 'solstice-sunglasses',
  'Voyager Travel Backpack': 'voyager-backpack', 'Glow Smart Lamp': 'glow-lamp', 'FlexFit Yoga Mat': 'flexfit-yoga-mat',
  'IronGrip Dumbbell Set': 'irongrip-dumbbells', 'HydroFlask Steel Bottle': 'hydroflask-bottle', 'The Pragmatic Coder': 'pragmatic-coder',
  'Mindful Mornings': 'mindful-mornings', 'Bloom Indoor Planter': 'bloom-planter', 'Lumen 4K Webcam': 'lumen-webcam',
  'Cozy Knit Throw': 'cozy-knit-throw', 'Urban Denim Jacket': 'urban-denim-jacket', 'Zen Ceramic Mug Set': 'zen-mug-set'
};
// Selectable options (size / colour). Stock is tracked per product, not per option combination.
const SIZES = (vals) => ({ name: 'Size', values: vals });
const OPTIONS = {
  'Stride Runner Sneakers': [SIZES(['UK 6', 'UK 7', 'UK 8', 'UK 9', 'UK 10'])],
  'Urban Denim Jacket': [SIZES(['S', 'M', 'L', 'XL'])],
  'Pulse Smartwatch Pro': [{ name: 'Strap colour', values: ['Black', 'Navy', 'Olive'] }],
  'HydroFlask Steel Bottle': [{ name: 'Colour', values: ['Rose', 'Black', 'Blue'] }],
  'FlexFit Yoga Mat': [{ name: 'Colour', values: ['Blue', 'Purple', 'Grey'] }],
  'Aurora Wireless Headphones': [{ name: 'Colour', values: ['Lavender', 'Graphite'] }]
};

const ready = (async function seed() {
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@shopverse.dev').toLowerCase();
  const adminPass = process.env.ADMIN_PASSWORD || 'Admin@12345';
  const defaultAdminPw = !process.env.ADMIN_PASSWORD;
  let fresh = false;
  if (db.prepare('SELECT COUNT(*) c FROM users').get().c === 0) {
    if (PROD && defaultAdminPw) throw new Error('Refusing to start in production with the default admin password. Set ADMIN_PASSWORD (and optionally ADMIN_EMAIL).');
    const ins = db.prepare('INSERT INTO users (name, email, password_hash, role, email_verified, must_change_password) VALUES (?, ?, ?, ?, 1, ?)');
    ins.run('Store Admin', adminEmail, await hashPassword(adminPass), 'admin', defaultAdminPw ? 1 : 0);
    if (!PROD) ins.run('Demo Shopper', 'demo@shopverse.dev', await hashPassword('Demo@12345'), 'user', 0);
  }
  // Existing databases: any admin still using the published default password must change it.
  for (const u of db.prepare("SELECT id, password_hash FROM users WHERE role = 'admin' AND must_change_password = 0").all()) {
    if (await verifyPassword('Admin@12345', u.password_hash)) db.prepare('UPDATE users SET must_change_password = 1 WHERE id = ?').run(u.id);
  }
  if (db.prepare('SELECT COUNT(*) c FROM products').get().c === 0) {
    fresh = true;
    const ins = db.prepare(`INSERT INTO products (name, category, price, stock, emoji, color1, color2, rating, reviews, featured, description)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    tx(() => PRODUCTS.forEach((p) => ins.run(...p)));
  }
  db.exec('UPDATE products SET base_rating = COALESCE(base_rating, rating), base_reviews = COALESCE(base_reviews, reviews)');
  const setImg = db.prepare('UPDATE products SET image_url = ? WHERE name = ? AND image_url IS NULL');
  for (const [name, file] of Object.entries(IMAGES)) setImg.run(`/images/${file}.jpg`, name);
  if (fresh || optionsAdded) {
    const setOpt = db.prepare('UPDATE products SET options = ? WHERE name = ?');
    for (const [name, opts] of Object.entries(OPTIONS)) setOpt.run(JSON.stringify(opts), name);
  }
  if (db.prepare('SELECT COUNT(*) c FROM coupons').get().c === 0) {
    const c = db.prepare('INSERT INTO coupons (code, type, value, min_order, max_discount, usage_limit, per_user_limit) VALUES (?, ?, ?, ?, ?, ?, ?)');
    c.run('WELCOME10', 'percent', 10, 500, 500, 0, 1);
    c.run('FLAT200', 'flat', 200, 2000, 0, 0, 3);
  }
})();

ready.then(() => {
  const n = db.prepare('SELECT COUNT(*) c FROM users').get().c;
  console.log(`  Database: ${file} (${n} users)`);
  if (PROD && !process.env.DB_FILE && !process.env.DATA_DIR) console.warn('  ⚠ DATA_DIR/DB_FILE not set: on hosts with a temporary disk every account and order is LOST on restart. Point DATA_DIR at a persistent volume.');
});

module.exports = { db, tx, audit, ready, PROD };
