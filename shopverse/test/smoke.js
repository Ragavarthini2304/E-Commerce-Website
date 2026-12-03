'use strict';
// End-to-end API tests (outbox email mode). Run: node --no-warnings test/smoke.js
process.env.DB_FILE = require('node:path').join(require('node:os').tmpdir(), `sv-test-${Date.now()}-${process.pid}.db`);
process.env.TRUST_PROXY = '1'; process.env.API_RATE_LIMIT = '100000'; process.env.BASE_URL = 'http://shop.test'; delete process.env.SMTP_URL;
const assert = require('node:assert/strict');
const sec = require('../lib/security');
const { db } = require('../lib/db');
const { server, ready } = require('../server');

let ipSeq = 10;
function client(port, ip = `10.0.0.${ipSeq++}`) {
  const jar = {};
  const call = async (method, path, body, extra = {}) => {
    const isBuf = Buffer.isBuffer(body);
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method, body: body ? (isBuf ? body : JSON.stringify(body)) : undefined,
      headers: { 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json', 'X-Requested-With': 'XMLHttpRequest', 'X-Forwarded-For': ip, cookie: Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; '), ...extra }
    });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); v ? (jar[k] = v) : delete jar[k]; }
    const text = await res.text(); let data; try { data = JSON.parse(text); } catch { data = {}; }
    return { status: res.status, data, text, jar, headers: res.headers };
  };
  call.jar = jar; return call;
}
const lastMail = (to, kind) => db.prepare('SELECT * FROM emails WHERE to_email = ? AND kind = ? ORDER BY id DESC').get(to, kind);
const tokenFrom = (m) => m.body.match(/token=([a-f0-9]+)/)[1];
const ADDR = { name: 'Test User', phone: '9876543210', line1: '12 MG Road', city: 'Pune', zip: '411001' };
const CARD = { number: '4242 4242 4242 4242', expiry: '12/39', cvv: '123', name: 'Test User' };

ready.then(() => server.listen(0, async () => {
  const port = server.address().port, base = `http://127.0.0.1:${port}`;
  const guest = client(port), user = client(port), admin = client(port);
  let n = 0; const ok = (m) => console.log(`  ✔ ${String(++n).padStart(2)}. ${m}`);
  try {
    /* ---------- catalog / basics ---------- */
    assert.equal((await guest('GET', '/api/products')).data.items.length, 12); ok('catalog is paginated');
    const sneaker = (await guest('GET', '/api/products/6')).data.product; assert.equal(sneaker.options[0].name, 'Size'); ok('products carry size/colour options');
    assert.equal((await guest('GET', '/api/orders')).status, 401); ok('orders need login (401)');
    assert.equal((await guest('POST', '/api/auth/login', { email: 'x@y.zz', password: 'nope' }, { 'X-Requested-With': '' })).status, 403); ok('CSRF header enforced');

    /* ---------- registration, anti-enumeration, email verification ---------- */
    assert.equal((await user('POST', '/api/auth/register', { name: 'T', email: 'weak@test.dev', password: 'abc' })).status, 422); ok('weak password rejected');
    const r1 = await user('POST', '/api/auth/register', { name: 'Test User', email: 'Test@Shop.dev', password: 'Str0ngPass' });
    const r2 = await guest('POST', '/api/auth/register', { name: 'Test User', email: 'test@shop.dev', password: 'Str0ngPass' });
    assert.equal(r1.status, 200); assert.equal(r2.status, 200); assert.deepEqual(r1.data, r2.data); assert.ok(!r1.jar.at); ok('registering a new vs. existing email gives an identical response (no enumeration)');
    const ve = lastMail('test@shop.dev', 'verify'); assert.ok(ve.body.includes('http://shop.test/verify-email?token=')); ok('verification email created');
    const evil = await guest('POST', '/api/auth/register', { name: 'Evil', email: 'evil@shop.dev', password: 'Str0ngPass', role: 'admin' });
    assert.equal(evil.status, 200); assert.equal(db.prepare("SELECT role FROM users WHERE email = 'evil@shop.dev'").get().role, 'user'); ok('role cannot be mass-assigned');
    const li = await user('POST', '/api/auth/login', { email: 'test@shop.dev', password: 'Str0ngPass' });
    assert.equal(li.status, 200); assert.equal(li.data.user.email_verified, false); ok('login works while unverified (flag exposed)');
    assert.equal((await user('POST', '/api/auth/verify-email', { token: tokenFrom(ve) })).status, 200);
    assert.equal((await user('GET', '/api/auth/me')).data.user.email_verified, true);
    assert.equal((await user('POST', '/api/auth/verify-email', { token: tokenFrom(ve) })).status, 400); ok('email verification works and the link is single-use');

    /* ---------- forgot / reset password ---------- */
    const f1 = await guest('POST', '/api/auth/forgot-password', { email: 'test@shop.dev' }), f2 = await guest('POST', '/api/auth/forgot-password', { email: 'nobody@shop.dev' });
    assert.deepEqual(f1.data, f2.data); assert.equal(lastMail('nobody@shop.dev', 'reset'), undefined); ok('forgot-password answers the same for unknown emails');
    const tk = tokenFrom(lastMail('test@shop.dev', 'reset'));
    assert.equal((await guest('POST', '/api/auth/reset-password', { token: tk, password: 'weak' })).status, 422);
    assert.equal((await guest('POST', '/api/auth/reset-password', { token: 'f'.repeat(64), password: 'NewStr0ngPw' })).status, 400); ok('reset rejects weak passwords and bad tokens');
    assert.equal((await guest('POST', '/api/auth/reset-password', { token: tk, password: 'NewStr0ngPw' })).status, 200);
    assert.equal((await user('POST', '/api/auth/refresh')).status, 401); ok('password reset signs out every existing session');
    assert.equal((await guest('POST', '/api/auth/reset-password', { token: tk, password: 'Another0ne1' })).status, 400); ok('reset link is single-use');
    assert.equal((await user('POST', '/api/auth/login', { email: 'test@shop.dev', password: 'NewStr0ngPw' })).status, 200);

    /* ---------- sessions: refresh race, replay, lockout ---------- */
    const rt = user.jar.rt;
    const [a, b] = await Promise.all([1, 2].map(() => fetch(`${base}/api/auth/refresh`, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest', cookie: `rt=${rt}` } })));
    assert.equal(a.status, 200); assert.equal(b.status, 200); ok('parallel refresh requests no longer log the user out');
    db.prepare('UPDATE refresh_tokens SET used_at = used_at - 60000 WHERE token_hash = ?').run(sec.sha256(rt));
    assert.equal((await fetch(`${base}/api/auth/refresh`, { method: 'POST', headers: { 'X-Requested-With': 'XMLHttpRequest', cookie: `rt=${rt}` } })).status, 401);
    assert.equal(db.prepare('SELECT COUNT(*) c FROM refresh_tokens WHERE user_id = (SELECT id FROM users WHERE email = ?)').get('test@shop.dev').c, 0); ok('replayed old refresh token revokes the whole session family');
    assert.equal((await user('POST', '/api/auth/login', { email: 'test@shop.dev', password: 'NewStr0ngPw' })).status, 200);

    const victimA = client(port, '10.9.9.1'), victimB = client(port, '10.9.9.2');
    for (let i = 0; i < 5; i++) await victimA('POST', '/api/auth/login', { email: 'demo@shopverse.dev', password: 'wrong' });
    assert.equal((await victimA('POST', '/api/auth/login', { email: 'demo@shopverse.dev', password: 'Demo@12345' })).status, 423);
    assert.equal((await victimB('POST', '/api/auth/login', { email: 'demo@shopverse.dev', password: 'Demo@12345' })).status, 200); ok("a stranger's failed attempts lock only their own device, not the real owner");

    /* ---------- admin: forced password change, RBAC ---------- */
    const al = await admin('POST', '/api/auth/login', { email: 'admin@shopverse.dev', password: 'Admin@12345' });
    assert.equal(al.data.user.must_change_password, true);
    const blocked = await admin('GET', '/api/admin/stats'); assert.equal(blocked.status, 403); assert.equal(blocked.data.code, 'PASSWORD_CHANGE_REQUIRED'); ok('default admin password must be changed before the admin API works');
    assert.equal((await admin('POST', '/api/account/password', { current: 'wrong', next: 'AdminNew@123' })).status, 422);
    assert.equal((await admin('POST', '/api/account/password', { current: 'Admin@12345', next: 'AdminNew@123' })).status, 200);
    assert.equal((await admin('GET', '/api/admin/stats')).status, 200); ok('after changing it, admin console is unlocked');
    assert.equal((await user('GET', '/api/admin/stats')).status, 403); assert.equal((await user('POST', '/api/admin/products', {})).status, 403); ok('normal users blocked from admin API (403)');

    /* ---------- products & uploads (admin) ---------- */
    assert.equal((await admin('POST', '/api/admin/products', { name: 'A', price: -5 })).status, 422);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
    const up = await admin('POST', '/api/admin/upload', png); assert.equal(up.status, 200); assert.match(up.data.url, /^\/uploads\/[a-f0-9]+\.png$/);
    const served = await fetch(base + up.data.url); assert.equal(served.status, 200); assert.equal(served.headers.get('content-type'), 'image/png'); ok('admin can upload an image and it is served');
    assert.equal((await admin('POST', '/api/admin/upload', Buffer.from('<?php echo 1; ?> not an image at all'))).status, 415);
    assert.equal((await user('POST', '/api/admin/upload', png)).status, 403); ok('uploads accept real images only, admins only');
    const np = await admin('POST', '/api/admin/products', { name: 'Test Gadget', category: 'Electronics', price: 500, stock: 5, description: 'x', color1: '#112233', color2: '#445566', emoji: '🧪', image_url: up.data.url, gallery: [up.data.url, '/images/glow-lamp.jpg'], options: [{ name: 'Colour', values: ['Red', 'Blue'] }] });
    assert.equal(np.status, 200); assert.equal(np.data.product.gallery.length, 2); assert.equal(np.data.product.options[0].values.length, 2); assert.equal(np.data.product.reviews, 0); ok('admin creates a product with gallery photos and options');
    assert.equal((await admin('POST', '/api/admin/products', { ...np.data.product, gallery: ['javascript:alert(1)'], options: [] })).status, 422); ok('image paths are validated');
    const adm = (await admin('GET', '/api/admin/products?q=gadget&limit=5')).data; assert.equal(adm.items.length, 1); assert.equal(adm.pages, 1); ok('admin product search + paging');

    /* ---------- cart validation ---------- */
    const cv = await guest('POST', '/api/cart/validate', { ids: [10, 6, 999] }); assert.equal(cv.data.items.length, 2); assert.equal(cv.data.items.find((i) => i.id === 10).price, 799); ok('cart prices/stock can be refreshed from the server');

    /* ---------- checkout: options, coupons, payments ---------- */
    const O = (items, extra = {}) => user('POST', '/api/orders', { items, address: ADDR, payment: { method: 'upi', upi: 'test@okbank' }, ...extra });
    assert.equal((await O([{ id: 6, qty: 1 }])).status, 422); assert.equal((await O([{ id: 6, qty: 1, options: { Size: 'UK 99' } }])).status, 422); ok('size/colour must be chosen from the offered options');
    assert.equal((await O([{ id: np.data.product.id, qty: 9, options: { Colour: 'Red' } }])).status, 409); ok('cannot order more than stock');
    assert.equal((await user('POST', '/api/orders', { items: [{ id: 10, qty: 1 }], address: ADDR, payment: { method: 'card', card: { ...CARD, number: '4242424242424241' } } })).status, 422); ok('invalid card numbers are rejected (Luhn)');

    const cp = await user('POST', '/api/coupons/validate', { code: 'welcome10', subtotal: 1598 }); assert.equal(cp.data.discount, 159); assert.equal(cp.data.total, 1698); ok('coupon preview calculates server-side');
    assert.equal((await user('POST', '/api/coupons/validate', { code: 'WELCOME10', subtotal: 100 })).status, 422); assert.equal((await user('POST', '/api/coupons/validate', { code: 'NOPE', subtotal: 5000 })).status, 422); ok('coupon minimum order and unknown codes rejected');

    const stock0 = (await guest('GET', '/api/products/10')).data.product.stock;
    const card = await user('POST', '/api/orders', { items: [{ id: 10, qty: 2, price: 1 }], address: ADDR, coupon: 'WELCOME10', payment: { method: 'card', card: CARD } });
    assert.equal(card.status, 200); const co = card.data.order;
    assert.equal(co.subtotal, 1598); assert.equal(co.discount, 159); assert.equal(co.tax, 259); assert.equal(co.total, 1698); assert.equal(co.payment_status, 'paid'); assert.equal(co.pay_detail, 'Visa •••• 4242'); ok('card order: totals, coupon and GST computed server-side; client price ignored');
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM orders').all()).includes('4242424242424242') && !JSON.stringify(db.prepare('SELECT * FROM audit_log').all()).includes('424242')); ok('full card number / CVV never stored');
    assert.equal((await O([{ id: 10, qty: 1 }], { coupon: 'WELCOME10' })).status, 422); ok('single-use coupon cannot be reused by the same customer');
    assert.equal((await guest('GET', '/api/products/10')).data.product.stock, stock0 - 2);

    const declined = await user('POST', '/api/orders', { items: [{ id: 10, qty: 1 }], address: ADDR, payment: { method: 'card', card: { ...CARD, number: '4000 0000 0000 0002' } } });
    assert.equal(declined.status, 402); assert.equal((await guest('GET', '/api/products/10')).data.product.stock, stock0 - 2); ok('declined payment → 402, order cancelled, stock restored');
    const cod = await user('POST', '/api/orders', { items: [{ id: 6, qty: 1, options: { Size: 'UK 8' } }], address: ADDR, payment: { method: 'cod' } });
    assert.equal(cod.data.order.payment_status, 'pending'); assert.equal(cod.data.order.items[0].variant, 'Size: UK 8'); ok('cash-on-delivery stays "pending"; chosen size saved on the order');

    /* ---------- saved addresses / profile ---------- */
    const ad = await user('POST', '/api/account/addresses', { ...ADDR, label: 'Home' }); assert.equal(ad.status, 200);
    await user('POST', '/api/account/addresses', { ...ADDR, label: 'Work', line1: '99 Office Park', is_default: true });
    const list = (await user('GET', '/api/account/addresses')).data.items; assert.equal(list.length, 2); assert.equal(list[0].label, 'Work'); ok('saved addresses with default');
    const viaSaved = await user('POST', '/api/orders', { items: [{ id: 17, qty: 1 }], addressId: ad.data.id, payment: { method: 'cod' } }); assert.equal(viaSaved.status, 200); assert.equal(viaSaved.data.order.ship_line1, ADDR.line1); ok('checkout using a saved address');
    assert.equal((await client(port)('GET', '/api/account/addresses')).status, 401); assert.equal((await admin('DELETE', `/api/account/addresses/${ad.data.id}`)).status, 404); ok("users can't touch other people's addresses");
    assert.equal((await user('PATCH', '/api/account', { name: 'Renamed User' })).data.user.name, 'Renamed User');

    /* ---------- order lifecycle, cancel, returns ---------- */
    const oid = co.id;
    assert.equal((await admin('PATCH', `/api/admin/orders/${oid}`, { status: 'delivered' })).status, 409); ok('illegal status jump rejected');
    for (const s of ['processing', 'shipped', 'delivered']) assert.equal((await admin('PATCH', `/api/admin/orders/${oid}`, { status: s })).status, 200);
    assert.equal((await client(port)('GET', `/api/orders/${oid}`)).status, 401); assert.equal((await victimB('GET', `/api/orders/${oid}`)).status, 404); ok("customers cannot read someone else's order");
    const ret = await user('POST', `/api/orders/${oid}/return`, { reason: 'Handle was cracked' }); assert.equal(ret.status, 200);
    assert.equal((await user('POST', `/api/orders/${oid}/return`, { reason: 'again please' })).status, 409); ok('return requested once for a delivered order');
    const rid = (await admin('GET', '/api/admin/returns')).data.items[0].id;
    assert.equal((await admin('PATCH', `/api/admin/returns/${rid}`, { status: 'refunded' })).status, 409);
    assert.equal((await admin('PATCH', `/api/admin/returns/${rid}`, { status: 'approved', note: 'Pickup tomorrow' })).status, 200);
    assert.equal((await admin('PATCH', `/api/admin/returns/${rid}`, { status: 'refunded' })).status, 200);
    const after = (await user('GET', `/api/orders/${oid}`)).data.order; assert.equal(after.payment_status, 'refunded'); assert.equal((await guest('GET', '/api/products/10')).data.product.stock, stock0); ok('return → approve → refund: payment refunded and stock restored');
    assert.ok(lastMail('test@shop.dev', 'return')); ok('customer is emailed about the return');
    assert.equal((await user('POST', `/api/orders/${cod.data.order.id}/cancel`)).status, 200);
    const used = db.prepare("SELECT used_count FROM coupons WHERE code = 'WELCOME10'").get().used_count; assert.equal(used, 1); ok('cancelling restores stock (coupon use stays counted for delivered orders)');
    const o2 = await user('POST', '/api/orders', { items: [{ id: 10, qty: 3 }], address: ADDR, coupon: 'FLAT200', payment: { method: 'cod' } });
    assert.equal(o2.data.order.discount, 200); await user('POST', `/api/orders/${o2.data.order.id}/cancel`);
    assert.equal(db.prepare("SELECT used_count FROM coupons WHERE code = 'FLAT200'").get().used_count, 0); ok('cancelling an order releases its coupon use');

    /* ---------- reviews & wishlist ---------- */
    assert.equal((await user('POST', '/api/products/11/reviews', { rating: 5, title: 'x', body: 'never bought this' })).status, 403); ok('only buyers can review');
    assert.equal((await user('POST', '/api/products/10/reviews', { rating: 9, title: '', body: 'great mugs here' })).status, 422);
    assert.equal((await user('POST', '/api/products/10/reviews', { rating: 5, title: 'Lovely', body: 'Great mugs, very sturdy.' })).status, 200);
    const pr = (await guest('GET', '/api/products/10')).data.product; assert.equal(pr.reviews, 434); assert.equal(pr.rating, 4.4);
    const rv = (await user('GET', '/api/products/10/reviews')).data; assert.equal(rv.items[0].verified, true); assert.equal(rv.items[0].mine, true); assert.equal(rv.items[0].name, 'Renamed U.'); ok('reviews: verified-buyer badge, masked name, rating recalculated');
    assert.equal((await victimB('DELETE', `/api/reviews/${rv.items[0].id}`)).status, 404); assert.equal((await admin('DELETE', `/api/reviews/${rv.items[0].id}`)).status, 200); assert.equal((await guest('GET', '/api/products/10')).data.product.reviews, 433); ok('only the author or an admin can delete a review');
    assert.equal((await user('POST', '/api/wishlist/3')).status, 200); assert.equal((await user('POST', '/api/wishlist/3')).status, 200);
    assert.equal((await user('GET', '/api/wishlist')).data.items.length, 1); await user('DELETE', '/api/wishlist/3'); assert.equal((await user('GET', '/api/wishlist')).data.items.length, 0); ok('wishlist add / list / remove');

    /* ---------- admin tools ---------- */
    const ord = (await admin('GET', '/api/admin/orders?q=test@shop&limit=2')).data; assert.ok(ord.total >= 4); assert.equal(ord.items.length, 2); assert.ok(ord.items[0].items.length); ok('admin order search, paging and full detail');
    const csv = await admin('GET', '/api/admin/orders.csv'); assert.match(csv.headers.get('content-type'), /csv/); assert.ok(csv.text.startsWith('Order,Date')); ok('orders export to CSV');
    const cc = await admin('POST', '/api/admin/coupons', { code: 'sale25', type: 'percent', value: 25, min_order: 0, max_discount: 300 }); assert.equal(cc.status, 200);
    assert.equal((await admin('POST', '/api/admin/coupons', { code: 'SALE25', type: 'percent', value: 25 })).status, 409); assert.equal((await user('GET', '/api/admin/coupons')).status, 403); ok('admin manages coupons');
    assert.ok((await admin('GET', '/api/admin/emails')).data.items.length > 5); assert.equal((await admin('GET', '/api/admin/users?q=test')).data.items.length >= 1, true); ok('admin outbox and user search');
    assert.equal((await admin('PATCH', '/api/admin/users/1', { role: 'user' })).status, 409); assert.equal((await user('PATCH', '/api/admin/users/1', { role: 'user' })).status, 403); ok('admin cannot demote self; users cannot change roles');

    /* ---------- SEO / routing ---------- */
    const pg = await (await fetch(`${base}/product/1`)).text(); assert.ok(pg.includes('<title>Aurora Wireless Headphones — ShopVerse</title>') && pg.includes('application/ld+json') && pg.includes('"priceCurrency":"INR"')); ok('product pages ship title, meta description and JSON-LD');
    assert.ok((await (await fetch(`${base}/admin`)).text()).includes('noindex')); assert.ok((await (await fetch(`${base}/sitemap.xml`)).text()).includes('/product/1')); assert.ok((await (await fetch(`${base}/robots.txt`)).text()).includes('Disallow: /admin')); ok('sitemap.xml, robots.txt and noindex on private pages');
    assert.equal((await fetch(`${base}/shop`)).status, 200); assert.equal((await fetch(`${base}/nothing.png`)).status, 404); { const t = await fetch(`${base}/..%2f..%2fetc/passwd`); assert.ok(t.status >= 400 || !(await t.text()).includes('root:')); } ok('clean URLs work; unknown files 404; path traversal blocked');

    console.log(`\n  All ${n} checks passed ✅\n`); process.exit(0);
  } catch (e) { console.error('\n  ✘ FAILED after check', n, '\n ', e.message, '\n', e.stack.split('\n').slice(1, 5).join('\n')); process.exit(1); }
}));
