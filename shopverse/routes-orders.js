'use strict';
// Cart validation, coupons, checkout/payment, orders, returns.
const { db, tx, audit } = require('./lib/db');
const sec = require('./lib/security');
const payments = require('./lib/payments');
const { mailSafe } = require('./lib/mailer');
const { HttpError, isInt, str, money } = require('./lib/util');
const { helpers } = require('./routes');
const { cleanAddress, productView, parse } = helpers;

const FREE_SHIP = 999, SHIPPING = 79, GST = 0.18, RETURN_WINDOW_DAYS = 7;
const NOTES = { placed: 'Order placed', processing: 'Seller is preparing your items', shipped: 'Package handed to courier', delivered: 'Delivered — enjoy!', cancelled: 'Order cancelled' };

/* ------------------------------------------------------------ shared helpers (also used by admin routes) */
function orderView(o, withItems = true) {
  if (!o) return null;
  const out = { ...o };
  if (withItems) {
    out.items = db.prepare('SELECT product_id, name, emoji, variant, price, qty FROM order_items WHERE order_id = ?').all(o.id);
    out.events = db.prepare('SELECT status, note, created_at FROM order_events WHERE order_id = ? ORDER BY id').all(o.id);
    out.return_request = db.prepare('SELECT id, reason, status, admin_note, created_at, updated_at FROM returns WHERE order_id = ? ORDER BY id DESC LIMIT 1').get(o.id) || null;
    const d = out.events.find((e) => e.status === 'delivered');
    out.return_eligible = o.status === 'delivered' && !out.return_request && !!d && Date.now() - new Date(d.created_at).getTime() < RETURN_WINDOW_DAYS * 864e5;
  }
  return out;
}
function restock(orderId) {
  for (const it of db.prepare('SELECT product_id, qty FROM order_items WHERE order_id = ?').all(orderId))
    db.prepare('UPDATE products SET stock = stock + ? WHERE id = ?').run(it.qty, it.product_id);
}
function releaseCoupon(orderId) {
  const r = db.prepare('SELECT * FROM coupon_redemptions WHERE order_id = ?').get(orderId);
  if (!r) return;
  db.prepare('DELETE FROM coupon_redemptions WHERE id = ?').run(r.id);
  db.prepare('UPDATE coupons SET used_count = MAX(used_count - 1, 0) WHERE id = ?').run(r.coupon_id);
}
function evalCoupon(code, subtotal, userId) {
  const bad = (m) => new HttpError(422, m, { coupon: m });
  const c = typeof code === 'string' && db.prepare('SELECT * FROM coupons WHERE code = ?').get(code.trim());
  if (!c || !c.active) throw bad('That coupon code is not valid');
  if (c.expires_at && new Date(c.expires_at + 'T23:59:59').getTime() < Date.now()) throw bad('This coupon has expired');
  if (c.usage_limit && c.used_count >= c.usage_limit) throw bad('This coupon has reached its usage limit');
  if (subtotal < c.min_order) throw bad(`Add ${money(c.min_order - subtotal)} more to use this coupon (minimum order ${money(c.min_order)})`);
  const used = db.prepare('SELECT COUNT(*) c FROM coupon_redemptions WHERE coupon_id = ? AND user_id = ?').get(c.id, userId).c;
  if (c.per_user_limit && used >= c.per_user_limit) throw bad('You have already used this coupon');
  let d = c.type === 'percent' ? Math.floor((subtotal * c.value) / 100) : c.value;
  if (c.type === 'percent' && c.max_discount) d = Math.min(d, c.max_discount);
  return { coupon: c, discount: Math.min(d, subtotal) };
}
const totals = (subtotal, discount) => { const after = subtotal - discount; const shipping = after >= FREE_SHIP ? 0 : SHIPPING; const tax = Math.round(after * GST); return { shipping, tax, total: after + shipping + tax }; };

/* ------------------------------------------------------------ cart & coupons */
// Lets the browser refresh stale prices/stock held in its saved cart.
function validateCart({ body }) {
  const ids = [...new Set((Array.isArray(body.ids) ? body.ids : []).filter((i) => isInt(i, 1, 1e9)))].slice(0, 30);
  if (!ids.length) return { items: [] };
  const rows = db.prepare(`SELECT * FROM products WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids).map(productView);
  return { items: rows.map((p) => ({ id: p.id, name: p.name, price: p.price, stock: p.stock, active: p.active, image_url: p.image_url, emoji: p.emoji, color1: p.color1, color2: p.color2, options: p.options })) };
}
function checkCoupon({ body, user }) {
  const sub = Number.isInteger(body.subtotal) ? body.subtotal : 0;
  const { coupon, discount } = evalCoupon(body.code, sub, user.id);
  return { code: coupon.code, discount, label: coupon.type === 'percent' ? `${coupon.value}% off` : `${money(coupon.value)} off`, ...totals(sub, discount) };
}

/* ------------------------------------------------------------ checkout */
function failOrder(id, why) {
  tx(() => {
    restock(id); releaseCoupon(id);
    db.prepare("UPDATE orders SET status = 'cancelled', payment_status = 'failed' WHERE id = ?").run(id);
    db.prepare('INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)').run(id, 'cancelled', why);
  });
}

async function createOrder({ body, user }) {
  if (!Array.isArray(body.items) || body.items.length < 1 || body.items.length > 30) throw new HttpError(400, 'Your cart is empty');
  const pay = typeof body.payment === 'string' ? { method: body.payment } : body.payment || {};
  if (!['upi', 'card', 'cod'].includes(pay.method)) throw new HttpError(422, 'Choose a payment method', { payment: 'Choose a payment method' });

  // normalise lines: same product + same options merge together
  const lines = new Map();
  for (const it of body.items) {
    if (!it || !isInt(it.id, 1, 1e9) || !isInt(it.qty, 1, 10)) throw new HttpError(400, 'Invalid cart item');
    const opts = it.options && typeof it.options === 'object' && !Array.isArray(it.options) ? it.options : {};
    const key = `${it.id}|${JSON.stringify(Object.keys(opts).sort().map((k) => [k, String(opts[k])]))}`;
    const cur = lines.get(key) || { id: it.id, opts, qty: 0 };
    cur.qty = Math.min(cur.qty + it.qty, 10); lines.set(key, cur);
  }

  let addr;
  if (body.addressId) {
    const a = db.prepare('SELECT * FROM addresses WHERE id = ? AND user_id = ?').get(body.addressId, user.id);
    if (!a) throw new HttpError(422, 'Saved address not found', { address: 'Saved address not found' });
    addr = a;
  } else addr = cleanAddress(body.address);
  payments.validate(pay); // card/UPI format checks happen before any stock is touched

  const orderId = tx(() => {
    let subtotal = 0;
    const items = [];
    for (const { id, opts, qty } of lines.values()) {
      const p = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(id);
      if (!p) throw new HttpError(409, 'A product in your cart is no longer available');
      const defs = parse(p.options, []);
      const chosen = [];
      for (const d of defs) {
        const v = opts[d.name];
        if (typeof v !== 'string' || !d.values.includes(v)) throw new HttpError(422, `Please choose a ${d.name.toLowerCase()} for “${p.name}”`, { options: `Choose ${d.name} for ${p.name}` });
        chosen.push(`${d.name}: ${v}`);
      }
      if (!db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?').run(qty, id, qty).changes) throw new HttpError(409, `Only ${p.stock} left of “${p.name}”`);
      subtotal += p.price * qty; // price always comes from the database, never from the browser
      items.push({ p, qty, variant: chosen.join(' · ') });
    }
    let discount = 0, coupon = null;
    if (body.coupon) ({ coupon, discount } = evalCoupon(body.coupon, subtotal, user.id));
    const t = totals(subtotal, discount);
    const orderNo = `SV-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${sec.randomToken().slice(0, 5).toUpperCase()}`;
    const r = db.prepare(`INSERT INTO orders (order_no, user_id, payment_method, payment_status, subtotal, discount, coupon_code, shipping, tax, total, ship_name, ship_phone, ship_line1, ship_city, ship_zip)
                          VALUES (?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(orderNo, user.id, pay.method, subtotal, discount, coupon?.code || null, t.shipping, t.tax, t.total, addr.name, addr.phone, addr.line1, addr.city, addr.zip);
    const id = r.lastInsertRowid;
    const ins = db.prepare('INSERT INTO order_items (order_id, product_id, name, emoji, variant, price, qty) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const { p, qty, variant } of items) ins.run(id, p.id, p.name, p.emoji, variant, p.price, qty);
    if (coupon) {
      db.prepare('INSERT INTO coupon_redemptions (coupon_id, user_id, order_id) VALUES (?, ?, ?)').run(coupon.id, user.id, id);
      db.prepare('UPDATE coupons SET used_count = used_count + 1 WHERE id = ?').run(coupon.id);
    }
    db.prepare('INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)').run(id, 'placed', NOTES.placed);
    return id;
  });

  // Payment happens AFTER the order is created and stock reserved (same flow as real gateways); failure rolls the order back.
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  const res = payments.charge({ method: pay.method, amount: order.total, card: pay.card, upi: pay.upi });
  if (!res.ok) { failOrder(orderId, 'Payment failed'); audit(user.id, 'payment_failed', order.order_no); throw new HttpError(402, res.error, { payment: res.error }); }
  db.prepare('UPDATE orders SET payment_status = ?, pay_ref = ?, pay_detail = ? WHERE id = ?').run(pay.method === 'cod' ? 'pending' : 'paid', res.ref, res.detail, orderId);
  audit(user.id, 'order_create', order.order_no);

  if (!body.addressId && body.saveAddress) { try { db.prepare('INSERT INTO addresses (user_id, label, name, phone, line1, city, zip, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(user.id, 'Home', addr.name, addr.phone, addr.line1, addr.city, addr.zip, db.prepare('SELECT COUNT(*) c FROM addresses WHERE user_id = ?').get(user.id).c === 0 ? 1 : 0); } catch { /* optional */ } }
  const full = orderView(db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId));
  await mailSafe(user.email, `Order confirmed — ${full.order_no}`,
    `Hi ${user.name},\n\nThanks for your order!\n\n${full.items.map((i) => `• ${i.name}${i.variant ? ` (${i.variant})` : ''} × ${i.qty} — ${money(i.price * i.qty)}`).join('\n')}\n\nSubtotal: ${money(full.subtotal)}${full.discount ? `\nDiscount (${full.coupon_code}): −${money(full.discount)}` : ''}\nShipping: ${full.shipping ? money(full.shipping) : 'FREE'}\nGST: ${money(full.tax)}\nTotal: ${money(full.total)} (${full.pay_detail})\n\nDeliver to: ${full.ship_name}, ${full.ship_line1}, ${full.ship_city} ${full.ship_zip}\n`, 'order');
  return { order: full };
}

/* ------------------------------------------------------------ orders */
const myOrders = ({ user }) => ({ items: db.prepare('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC').all(user.id).map((o) => orderView(o)) });
function getOrder({ params, user }) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ?').get(params[0]);
  if (!o || (o.user_id !== user.id && user.role !== 'admin')) throw new HttpError(404, 'Order not found'); // 404 (not 403) so order IDs can't be probed
  return { order: orderView(o) };
}
function cancelOrder({ params, user }) {
  return tx(() => {
    const o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params[0], user.id);
    if (!o) throw new HttpError(404, 'Order not found');
    if (!['placed', 'processing'].includes(o.status)) throw new HttpError(409, 'This order can no longer be cancelled');
    db.prepare("UPDATE orders SET status = 'cancelled', payment_status = CASE payment_status WHEN 'paid' THEN 'refunded' ELSE payment_status END WHERE id = ?").run(o.id);
    db.prepare('INSERT INTO order_events (order_id, status, note) VALUES (?, ?, ?)').run(o.id, 'cancelled', 'Cancelled by customer');
    restock(o.id); releaseCoupon(o.id);
    audit(user.id, 'order_cancel', o.order_no);
    return { order: orderView(db.prepare('SELECT * FROM orders WHERE id = ?').get(o.id)) };
  });
}
function requestReturn({ params, body, user }) {
  const o = db.prepare('SELECT * FROM orders WHERE id = ? AND user_id = ?').get(params[0], user.id);
  if (!o) throw new HttpError(404, 'Order not found');
  const v = orderView(o);
  if (v.return_request) throw new HttpError(409, 'A return was already requested for this order');
  if (!v.return_eligible) throw new HttpError(409, `Returns are only available for delivered orders within ${RETURN_WINDOW_DAYS} days of delivery`);
  if (!str(body.reason, 5, 300)) throw new HttpError(422, 'Please tell us why (5–300 characters)', { reason: 'Please tell us why (5–300 characters)' });
  db.prepare('INSERT INTO returns (order_id, user_id, reason) VALUES (?, ?, ?)').run(o.id, user.id, body.reason.trim());
  audit(user.id, 'return_request', o.order_no);
  return { order: orderView(o) };
}

const routes = [
  ['POST', /^\/api\/cart\/validate$/, null, validateCart],
  ['POST', /^\/api\/coupons\/validate$/, 'user', checkCoupon],
  ['POST', /^\/api\/orders$/, 'user', createOrder],
  ['GET', /^\/api\/orders$/, 'user', myOrders],
  ['GET', /^\/api\/orders\/(\d+)$/, 'user', getOrder],
  ['POST', /^\/api\/orders\/(\d+)\/cancel$/, 'user', cancelOrder],
  ['POST', /^\/api\/orders\/(\d+)\/return$/, 'user', requestReturn]
];
module.exports = { routes, shared: { orderView, restock, releaseCoupon, NOTES } };
