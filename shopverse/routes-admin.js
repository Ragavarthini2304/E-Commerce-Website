'use strict';
// Admin-only routes. Every route here is declared with access 'admin'.
const fs = require('node:fs');
const path = require('node:path');
const { db, tx, audit } = require('./lib/db');
const sec = require('./lib/security');
const { mailSafe } = require('./lib/mailer');
const { HttpError, isInt, money } = require('./lib/util');
const { helpers } = require('./routes');
const { shared } = require('./routes-orders');
const { productView, cleanProduct, escLike } = helpers;
const { orderView, restock, releaseCoupon, NOTES } = shared;

const STATUS_FLOW = { placed: ['processing', 'cancelled'], processing: ['shipped', 'cancelled'], shipped: ['delivered'], delivered: [], cancelled: [] };
const pageArgs = (q, def = 15) => { const limit = Math.min(Math.max(parseInt(q.limit, 10) || def, 1), 100), page = Math.max(parseInt(q.page, 10) || 1, 1); return { limit, page, offset: (page - 1) * limit }; };
const paged = (items, total, { page, limit }) => ({ items, total, page, pages: Math.max(Math.ceil(total / limit), 1) });

/* ------------------------------------------------------------ products */
function adminProducts({ query }) {
  const where = ['1=1'], params = [], pg = pageArgs(query);
  if (query.q) { where.push("(name LIKE ? ESCAPE '\\' OR category LIKE ? ESCAPE '\\')"); params.push(escLike(query.q), escLike(query.q)); }
  if (query.category) { where.push('category = ?'); params.push(query.category); }
  if (query.state === 'active') where.push('active = 1'); else if (query.state === 'archived') where.push('active = 0'); else if (query.state === 'low') where.push('active = 1 AND stock <= 10');
  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) c FROM products WHERE ${w}`).get(...params).c;
  const items = db.prepare(`SELECT * FROM products WHERE ${w} ORDER BY active DESC, id DESC LIMIT ? OFFSET ?`).all(...params, pg.limit, pg.offset).map(productView);
  return { ...paged(items, total, pg), categories: db.prepare('SELECT DISTINCT category FROM products ORDER BY category').all().map((r) => r.category) };
}
function createProduct({ body, user }) {
  const r = db.prepare(`INSERT INTO products (name, category, price, stock, emoji, color1, color2, image_url, featured, active, description, gallery, options, rating, reviews, base_rating, base_reviews)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0)`).run(...cleanProduct(body));
  audit(user.id, 'product_create', r.lastInsertRowid);
  return { product: productView(db.prepare('SELECT * FROM products WHERE id = ?').get(r.lastInsertRowid)) };
}
function updateProduct({ body, params, user }) {
  if (!db.prepare('SELECT 1 FROM products WHERE id = ?').get(params[0])) throw new HttpError(404, 'Product not found');
  db.prepare('UPDATE products SET name=?, category=?, price=?, stock=?, emoji=?, color1=?, color2=?, image_url=?, featured=?, active=?, description=?, gallery=?, options=? WHERE id=?').run(...cleanProduct(body), params[0]);
  audit(user.id, 'product_update', params[0]);
  return { product: productView(db.prepare('SELECT * FROM products WHERE id = ?').get(params[0])) };
}
function deleteProduct({ params, user }) {
  if (!db.prepare('UPDATE products SET active = 0, featured = 0 WHERE id = ?').run(params[0]).changes) throw new HttpError(404, 'Product not found'); // archive keeps order history intact
  audit(user.id, 'product_archive', params[0]);
  return { ok: true };
}

/* ------------------------------------------------------------ image upload (raw binary body) */
const MAX_UPLOAD = 3 * 1024 * 1024;
function sniff(b) {
  if (b.length > 12 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b.length > 12 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (b.length > 12 && b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP') return 'webp';
  return null;
}
function upload({ raw, user }) {
  if (!raw?.length) throw new HttpError(400, 'No file received');
  const ext = sniff(raw); // trust the file's real bytes, not the name or content-type the client claims
  if (!ext) throw new HttpError(415, 'Only JPG, PNG or WebP images are allowed');
  const dir = require('./lib/paths').UPLOADS;
  fs.mkdirSync(dir, { recursive: true });
  const name = `${sec.randomToken().slice(0, 20)}.${ext}`;
  fs.writeFileSync(path.join(dir, name), raw);
  audit(user.id, 'image_upload', name);
  return { url: `/uploads/${name}` };
}

/* ------------------------------------------------------------ orders */
function orderQuery(query) {
  const where = [], params = [];
  if (query.status && STATUS_FLOW[query.status]) { where.push('o.status = ?'); params.push(query.status); }
  if (query.q) { where.push("(o.order_no LIKE ? ESCAPE '\\' OR u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\')"); const l = escLike(query.q); params.push(l, l, l); }
  return { w: where.length ? 'WHERE ' + where.join(' AND ') : '', params };
}
function adminOrders({ query }) {
  const { w, params } = orderQuery(query), pg = pageArgs(query, 15);
  const total = db.prepare(`SELECT COUNT(*) c FROM orders o JOIN users u ON u.id = o.user_id ${w}`).get(...params).c;
  const rows = db.prepare(`SELECT o.*, u.name customer, u.email FROM orders o JOIN users u ON u.id = o.user_id ${w} ORDER BY o.id DESC LIMIT ? OFFSET ?`).all(...params, pg.limit, pg.offset);
  return paged(rows.map((o) => orderView(o)), total, pg);
}
const csvCell = (v) => { let s = String(v ?? ''); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }; // also blocks spreadsheet formula injection
function ordersCsv({ query }) {
  const { w, params } = orderQuery(query);
  const rows = db.prepare(`SELECT o.*, u.name customer, u.email FROM orders o JOIN users u ON u.id = o.user_id ${w} ORDER BY o.id DESC LIMIT 5000`).all(...params);
  const head = ['Order', 'Date', 'Customer', 'Email', 'Items', 'Subtotal', 'Discount', 'Coupon', 'Shipping', 'GST', 'Total', 'Payment', 'Payment status', 'Status', 'City'];
  const lines = [head.join(',')];
  for (const o of rows) {
    const items = db.prepare('SELECT name, variant, qty FROM order_items WHERE order_id = ?').all(o.id).map((i) => `${i.name}${i.variant ? ` (${i.variant})` : ''} x${i.qty}`).join('; ');
    lines.push([o.order_no, o.created_at, o.customer, o.email, items, o.subtotal, o.discount, o.coupon_code, o.shipping, o.tax, o.total, o.payment_method, o.payment_status, o.status, o.ship_city].map(csvCell).join(','));
  }
  return { __raw: { type: 'text/csv; charset=utf-8', filename: `orders-${new Date().toISOString().slice(0, 10)}.csv`, body: lines.join('\r\n') } };
}
function setOrderStatus({ params, body, user }) {
  const result = tx(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(params[0]);
    if (!o) throw new HttpError(404, 'Order not found');
    if (!STATUS_FLOW[o.status].includes(body.status)) throw new HttpError(409, `Cannot move an order from “${o.status}” to “${body.status}”`);
    let pay = o.payment_status;
    if (body.status === 'delivered' && o.payment_method === 'cod') pay = 'paid';
    if (body.status === 'cancelled') { if (pay === 'paid') pay = 'refunded'; restock(o.id); releaseCoupon(o.id); }
    db.prepare('UPDATE orders SET status = ?, payment_status = ? WHERE id = ?').run(body.status, pay, o.id);
    db.prepare('INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)').run(o.id, body.status, NOTES[body.status]);
    audit(user.id, 'order_status', `${o.order_no} → ${body.status}`);
    return { o, order: orderView(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
  });
  const cust = db.prepare('SELECT email, name FROM users WHERE id = ?').get(result.o.user_id);
  if (cust && ['shipped', 'delivered', 'cancelled'].includes(body.status))
    mailSafe(cust.email, `Your order ${result.o.order_no} is ${body.status}`, `Hi ${cust.name},\n\n${NOTES[body.status]}.\nOrder: ${result.o.order_no}\n`, 'order');
  return { order: result.order };
}

/* ------------------------------------------------------------ returns */
const RETURN_FLOW = { requested: ['approved', 'rejected'], approved: ['refunded'], rejected: [], refunded: [] };
function adminReturns({ query }) {
  const pg = pageArgs(query), w = query.status && RETURN_FLOW[query.status] ? 'WHERE r.status = ?' : '', p = w ? [query.status] : [];
  const total = db.prepare(`SELECT COUNT(*) c FROM returns r ${w}`).get(...p).c;
  const items = db.prepare(`SELECT r.*, o.order_no, o.total, o.payment_method, u.name customer, u.email FROM returns r JOIN orders o ON o.id = r.order_id JOIN users u ON u.id = r.user_id ${w} ORDER BY r.id DESC LIMIT ? OFFSET ?`).all(...p, pg.limit, pg.offset);
  return paged(items, total, pg);
}
function setReturn({ params, body, user }) {
  const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
  const info = tx(() => {
    const r = db.prepare('SELECT * FROM returns WHERE id = ?').get(params[0]);
    if (!r) throw new HttpError(404, 'Return not found');
    if (!RETURN_FLOW[r.status]?.includes(body.status)) throw new HttpError(409, `Cannot move a return from “${r.status}” to “${body.status}”`);
    db.prepare("UPDATE returns SET status = ?, admin_note = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id = ?").run(body.status, note || r.admin_note, r.id);
    const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(r.order_id);
    if (body.status === 'refunded') {
      db.prepare("UPDATE orders SET payment_status = 'refunded' WHERE id = ?").run(o.id);
      restock(o.id);
      db.prepare('INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)').run(o.id, 'returned', 'Return received — payment refunded');
    }
    audit(user.id, 'return_' + body.status, o.order_no);
    return { r, o };
  });
  const cust = db.prepare('SELECT email, name FROM users WHERE id = ?').get(info.r.user_id);
  const msg = { approved: 'Your return was approved. Please keep the items ready for pickup.', rejected: 'Unfortunately your return request was declined.', refunded: `We received your return and refunded ${money(info.o.total)}.` }[body.status];
  mailSafe(cust.email, `Update on your return for ${info.o.order_no}`, `Hi ${cust.name},\n\n${msg}${note ? `\n\nNote from the store: ${note}` : ''}\n`, 'return');
  return { ok: true };
}

/* ------------------------------------------------------------ coupons */
function cleanCoupon(b) {
  const e = {};
  if (typeof b.code !== 'string' || !/^[A-Za-z0-9]{3,20}$/.test(b.code.trim())) e.code = 'Code: 3–20 letters or numbers';
  if (!['percent', 'flat'].includes(b.type)) e.type = 'Choose percent or flat';
  if (!isInt(b.value, 1, b.type === 'percent' ? 90 : 100000)) e.value = b.type === 'percent' ? 'Percent must be 1–90' : 'Amount must be 1–100000';
  for (const [k, max] of [['min_order', 1e7], ['max_discount', 1e7], ['usage_limit', 1e6], ['per_user_limit', 100]]) if (!isInt(b[k] ?? 0, 0, max)) e[k] = 'Must be a whole number ≥ 0';
  if (b.expires_at && !/^\d{4}-\d{2}-\d{2}$/.test(b.expires_at)) e.expires_at = 'Use YYYY-MM-DD';
  if (Object.keys(e).length) throw new HttpError(422, 'Please fix the highlighted fields', e);
  return [b.code.trim().toUpperCase(), b.type, b.value, b.min_order ?? 0, b.max_discount ?? 0, b.usage_limit ?? 0, b.per_user_limit ?? 1, b.expires_at || null, b.active === false ? 0 : 1];
}
const listCoupons = () => ({ items: db.prepare('SELECT * FROM coupons ORDER BY id DESC').all() });
function createCoupon({ body, user }) {
  const v = cleanCoupon(body);
  if (db.prepare('SELECT 1 FROM coupons WHERE code = ?').get(v[0])) throw new HttpError(409, 'That code already exists', { code: 'Code already exists' });
  db.prepare('INSERT INTO coupons (code, type, value, min_order, max_discount, usage_limit, per_user_limit, expires_at, active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(...v);
  audit(user.id, 'coupon_create', v[0]);
  return { ok: true };
}
function updateCoupon({ body, params, user }) {
  const v = cleanCoupon(body);
  if (db.prepare('SELECT 1 FROM coupons WHERE code = ? AND id != ?').get(v[0], params[0])) throw new HttpError(409, 'That code already exists', { code: 'Code already exists' });
  if (!db.prepare('UPDATE coupons SET code=?, type=?, value=?, min_order=?, max_discount=?, usage_limit=?, per_user_limit=?, expires_at=?, active=? WHERE id=?').run(...v, params[0]).changes) throw new HttpError(404, 'Coupon not found');
  audit(user.id, 'coupon_update', v[0]);
  return { ok: true };
}
function deleteCoupon({ params, user }) {
  const c = db.prepare('SELECT * FROM coupons WHERE id = ?').get(params[0]);
  if (!c) throw new HttpError(404, 'Coupon not found');
  if (db.prepare('SELECT 1 FROM coupon_redemptions WHERE coupon_id = ?').get(c.id)) db.prepare('UPDATE coupons SET active = 0 WHERE id = ?').run(c.id); // keep history
  else db.prepare('DELETE FROM coupons WHERE id = ?').run(c.id);
  audit(user.id, 'coupon_delete', c.code);
  return { ok: true };
}

/* ------------------------------------------------------------ users, emails, stats */
function adminUsers({ query }) {
  const pg = pageArgs(query), where = [], p = [];
  if (query.q) { where.push("(name LIKE ? ESCAPE '\\' OR email LIKE ? ESCAPE '\\')"); p.push(escLike(query.q), escLike(query.q)); }
  const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
  const total = db.prepare(`SELECT COUNT(*) c FROM users ${w}`).get(...p).c;
  const items = db.prepare(`SELECT u.id, u.name, u.email, u.role, u.email_verified, u.created_at, (SELECT COUNT(*) FROM orders o WHERE o.user_id = u.id) orders FROM users u ${w} ORDER BY u.id LIMIT ? OFFSET ?`).all(...p, pg.limit, pg.offset);
  return paged(items, total, pg);
}
function setRole({ params, body, user }) {
  if (!['user', 'admin'].includes(body.role)) throw new HttpError(422, 'Invalid role');
  if (Number(params[0]) === user.id) throw new HttpError(409, 'You cannot change your own role');
  if (!db.prepare('UPDATE users SET role = ? WHERE id = ?').run(body.role, params[0]).changes) throw new HttpError(404, 'User not found');
  audit(user.id, 'role_change', `user ${params[0]} → ${body.role}`);
  return { ok: true };
}
const listEmails = () => ({ items: db.prepare('SELECT * FROM emails ORDER BY id DESC LIMIT 100').all() });

function stats() {
  const one = (sql, ...p) => db.prepare(sql).get(...p);
  const rev = one("SELECT COALESCE(SUM(total),0) v, COUNT(*) c FROM orders WHERE status != 'cancelled'");
  const days = [];
  for (let i = 6; i >= 0; i--) days.push({ date: new Date(Date.now() - i * 864e5).toISOString().slice(0, 10), revenue: 0, orders: 0 });
  for (const r of db.prepare("SELECT date(created_at) d, SUM(total) v, COUNT(*) c FROM orders WHERE status != 'cancelled' AND date(created_at) >= ? GROUP BY d").all(days[0].date)) {
    const day = days.find((x) => x.date === r.d); if (day) { day.revenue = r.v; day.orders = r.c; }
  }
  return {
    revenue: rev.v, orders: rev.c,
    customers: one("SELECT COUNT(*) c FROM users WHERE role = 'user'").c,
    products: one('SELECT COUNT(*) c FROM products WHERE active = 1').c,
    pendingReturns: one("SELECT COUNT(*) c FROM returns WHERE status IN ('requested','approved')").c,
    byStatus: db.prepare('SELECT status, COUNT(*) count FROM orders GROUP BY status').all(), days,
    topProducts: db.prepare("SELECT oi.name, oi.emoji, SUM(oi.qty) sold, SUM(oi.qty * oi.price) revenue FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.status != 'cancelled' GROUP BY oi.product_id ORDER BY sold DESC LIMIT 5").all(),
    lowStock: db.prepare('SELECT id, name, emoji, stock FROM products WHERE active = 1 AND stock <= 10 ORDER BY stock LIMIT 6').all(),
    activity: db.prepare('SELECT a.action, a.detail, a.created_at, u.name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 8').all()
  };
}

const routes = [
  ['GET', /^\/api\/admin\/stats$/, 'admin', stats],
  ['GET', /^\/api\/admin\/products$/, 'admin', adminProducts],
  ['POST', /^\/api\/admin\/products$/, 'admin', createProduct],
  ['PUT', /^\/api\/admin\/products\/(\d+)$/, 'admin', updateProduct],
  ['DELETE', /^\/api\/admin\/products\/(\d+)$/, 'admin', deleteProduct],
  ['POST', /^\/api\/admin\/upload$/, 'admin', upload, 'raw'],
  ['GET', /^\/api\/admin\/orders$/, 'admin', adminOrders],
  ['GET', /^\/api\/admin\/orders\.csv$/, 'admin', ordersCsv],
  ['PATCH', /^\/api\/admin\/orders\/(\d+)$/, 'admin', setOrderStatus],
  ['GET', /^\/api\/admin\/returns$/, 'admin', adminReturns],
  ['PATCH', /^\/api\/admin\/returns\/(\d+)$/, 'admin', setReturn],
  ['GET', /^\/api\/admin\/coupons$/, 'admin', listCoupons],
  ['POST', /^\/api\/admin\/coupons$/, 'admin', createCoupon],
  ['PUT', /^\/api\/admin\/coupons\/(\d+)$/, 'admin', updateCoupon],
  ['DELETE', /^\/api\/admin\/coupons\/(\d+)$/, 'admin', deleteCoupon],
  ['GET', /^\/api\/admin\/users$/, 'admin', adminUsers],
  ['PATCH', /^\/api\/admin\/users\/(\d+)$/, 'admin', setRole],
  ['GET', /^\/api\/admin\/emails$/, 'admin', listEmails]
];
module.exports = { routes };
