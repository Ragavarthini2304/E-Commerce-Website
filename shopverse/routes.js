'use strict';
// Customer-facing routes: auth, account, addresses, catalog, reviews, wishlist.
const { db, tx, audit, PROD } = require('./lib/db');
const sec = require('./lib/security');
const { mailSafe, BASE_URL } = require('./lib/mailer');
const { HttpError, isInt, str } = require('./lib/util');

const ACCESS_TTL = 15 * 60;
const REFRESH_TTL = 7 * 24 * 3600;
const REFRESH_GRACE_MS = 10_000;      // old refresh token still accepted briefly so parallel tabs/requests don't log the user out
const IP_FAIL_LIMIT = 5, IP_LOCK_MS = 15 * 60 * 1000;
const ACCOUNT_FAIL_LIMIT = 20;        // failures from ALL addresses before the account itself is paused
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,255}\.[^\s@]{2,}$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const IMG_RE = /^(https:\/\/|\/images\/|\/uploads\/)[^\s"'<>]+$/;
const GENERIC_REGISTER = 'Almost there! If this email can be registered, we have sent a verification link to it. Verify, then sign in.';

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, created_at: u.created_at, email_verified: !!u.email_verified, must_change_password: !!u.must_change_password });

/* ------------------------------------------------------------ sessions & tokens */
function issueSession(ctx, user) {
  const access = sec.signJWT({ sub: user.id, role: user.role }, ACCESS_TTL);
  const refresh = sec.randomToken();
  db.prepare('DELETE FROM refresh_tokens WHERE expires_at < ? OR (used_at IS NOT NULL AND used_at < ?)').run(Date.now(), Date.now() - REFRESH_GRACE_MS);
  db.prepare('INSERT INTO refresh_tokens (token_hash, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)')
    .run(sec.sha256(refresh), user.id, Date.now() + REFRESH_TTL * 1000, String(ctx.req.headers['user-agent'] || '').slice(0, 120));
  ctx.res.setHeader('Set-Cookie', [
    sec.cookie('at', access, { maxAge: ACCESS_TTL, secure: ctx.secure }),
    sec.cookie('rt', refresh, { maxAge: REFRESH_TTL, path: '/api/auth', secure: ctx.secure })
  ]);
}
function clearSession(ctx) {
  ctx.res.setHeader('Set-Cookie', [
    sec.cookie('at', '', { maxAge: 0, secure: ctx.secure }),
    sec.cookie('rt', '', { maxAge: 0, path: '/api/auth', secure: ctx.secure })
  ]);
}
function createToken(userId, kind, ttlMs) {
  const raw = sec.randomToken();
  db.prepare('DELETE FROM user_tokens WHERE user_id = ? AND kind = ?').run(userId, kind);
  db.prepare('INSERT INTO user_tokens (token_hash, user_id, kind, expires_at) VALUES (?, ?, ?, ?)').run(sec.sha256(raw), userId, kind, Date.now() + ttlMs);
  return raw;
}
function consumeToken(raw, kind) {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const hash = sec.sha256(raw);
  const row = db.prepare('SELECT * FROM user_tokens WHERE token_hash = ? AND kind = ?').get(hash, kind);
  if (!row) return null;
  db.prepare('DELETE FROM user_tokens WHERE token_hash = ?').run(hash);
  return row.expires_at > Date.now() ? row : null;
}
const sendVerification = (user) => mailSafe(user.email, 'Verify your ShopVerse email',
  `Hi ${user.name},\n\nPlease confirm your email address:\n${BASE_URL}/verify-email?token=${createToken(user.id, 'verify', 24 * 3600e3)}\n\nThis link expires in 24 hours. If you did not create an account, ignore this email.`, 'verify');
const pwProblems = (pw) => { const p = sec.passwordProblems(pw); if (p.length) throw new HttpError(422, 'Password needs ' + p.join(', '), { password: 'Password needs ' + p.join(', ') }); };

/* ------------------------------------------------------------ auth */
async function register({ body, ...ctx }) {
  const { name, email, password } = body;
  const errors = {};
  if (!str(name, 2, 60)) errors.name = 'Name must be 2–60 characters';
  if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) errors.email = 'Enter a valid email address';
  const pw = sec.passwordProblems(password);
  if (pw.length) errors.password = 'Password needs ' + pw.join(', ');
  if (Object.keys(errors).length) throw new HttpError(422, 'Please fix the highlighted fields', errors);

  const mail = email.trim().toLowerCase();
  const hash = await sec.hashPassword(password); // always hash so timing doesn't reveal whether the email exists
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(mail)) {
    await mailSafe(mail, 'Someone tried to sign up with your email', 'Someone just tried to create a ShopVerse account with this address, but you already have one.\nIf it was you, simply sign in (or use "Forgot password"). If not, you can ignore this message.', 'notice');
  } else {
    const r = db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'user')").run(name.trim(), mail, hash);
    audit(r.lastInsertRowid, 'register', mail);
    await sendVerification({ id: r.lastInsertRowid, name: name.trim(), email: mail });
  }
  return { ok: true, message: GENERIC_REGISTER }; // identical response either way: no account enumeration
}

async function login({ body, ...ctx }) {
  const { email, password } = body;
  if (typeof email !== 'string' || typeof password !== 'string' || password.length > 200) throw new HttpError(400, 'Email and password are required');
  const mail = email.trim().toLowerCase();
  const key = `${mail}|${ctx.ip}`;
  const att = db.prepare('SELECT * FROM login_attempts WHERE key = ?').get(key);
  if (att && att.locked_until > Date.now()) throw new HttpError(423, `Too many failed attempts from this device. Try again in ${Math.ceil((att.locked_until - Date.now()) / 60000)} min.`);
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(mail);
  if (user && user.locked_until > Date.now()) throw new HttpError(423, `This account is paused after many failed attempts. Try again in ${Math.ceil((user.locked_until - Date.now()) / 60000)} min, or reset your password.`);
  const ok = user ? await sec.verifyPassword(password, user.password_hash) : (await sec.dummyVerify(password), false);
  if (!ok) {
    // Locks are per (email + IP): a stranger typing wrong passwords cannot lock the real owner out from their own device.
    const fails = (att?.fails || 0) + 1;
    db.prepare('INSERT INTO login_attempts (key, fails, locked_until, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(key) DO UPDATE SET fails = excluded.fails, locked_until = excluded.locked_until, updated_at = excluded.updated_at')
      .run(key, fails >= IP_FAIL_LIMIT ? 0 : fails, fails >= IP_FAIL_LIMIT ? Date.now() + IP_LOCK_MS : 0, Date.now());
    if (user) {
      const total = user.failed_attempts + 1;
      db.prepare('UPDATE users SET failed_attempts = ?, locked_until = ? WHERE id = ?').run(total >= ACCOUNT_FAIL_LIMIT ? 0 : total, total >= ACCOUNT_FAIL_LIMIT ? Date.now() + IP_LOCK_MS : 0, user.id);
      audit(user.id, fails >= IP_FAIL_LIMIT ? 'login_locked' : 'login_failed', ctx.ip);
    }
    throw new HttpError(401, 'Invalid email or password');
  }
  db.prepare('DELETE FROM login_attempts WHERE key = ?').run(key);
  db.prepare('UPDATE users SET failed_attempts = 0, locked_until = 0 WHERE id = ?').run(user.id);
  issueSession(ctx, user);
  audit(user.id, 'login', ctx.ip);
  return { user: publicUser(user) };
}

function refresh(ctx) {
  const token = ctx.cookies.rt;
  const row = token && db.prepare('SELECT * FROM refresh_tokens WHERE token_hash = ?').get(sec.sha256(token));
  if (!row || row.expires_at < Date.now()) { clearSession(ctx); throw new HttpError(401, 'Session expired'); }
  if (row.used_at) {
    if (Date.now() - row.used_at > REFRESH_GRACE_MS) { // an old token replayed after the grace window means it may have been stolen
      db.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').run(row.user_id);
      audit(row.user_id, 'refresh_token_reuse', ctx.ip); clearSession(ctx);
      throw new HttpError(401, 'Session expired');
    }
  } else db.prepare('UPDATE refresh_tokens SET used_at = ? WHERE token_hash = ?').run(Date.now(), row.token_hash);
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
  if (!user) { clearSession(ctx); throw new HttpError(401, 'Session expired'); }
  issueSession(ctx, user);
  return { user: publicUser(user) };
}
function logout(ctx) {
  if (ctx.cookies.rt) db.prepare('DELETE FROM refresh_tokens WHERE token_hash = ?').run(sec.sha256(ctx.cookies.rt));
  clearSession(ctx);
  return { ok: true };
}

function verifyEmail({ body }) {
  const t = consumeToken(body.token, 'verify');
  if (!t) throw new HttpError(400, 'This verification link is invalid or has expired. Request a new one from your profile.');
  db.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').run(t.user_id);
  audit(t.user_id, 'email_verified');
  return { ok: true };
}
async function resendVerification({ user }) {
  if (user.email_verified) return { ok: true, message: 'Your email is already verified.' };
  await sendVerification(user);
  return { ok: true, message: 'Verification email sent.' };
}
async function forgotPassword({ body }) {
  const user = typeof body.email === 'string' && db.prepare('SELECT * FROM users WHERE email = ?').get(body.email.trim().toLowerCase());
  if (user) await mailSafe(user.email, 'Reset your ShopVerse password', `Hi ${user.name},\n\nUse this link to choose a new password (valid for 1 hour):\n${BASE_URL}/reset-password?token=${createToken(user.id, 'reset', 3600e3)}\n\nIf you did not ask for this, you can ignore this email — your password stays the same.`, 'reset');
  return { ok: true, message: 'If that email belongs to an account, a reset link is on its way.' }; // same answer whether or not it exists
}
async function resetPassword({ body, ip }) {
  pwProblems(body.password);
  const t = consumeToken(body.token, 'reset');
  if (!t) throw new HttpError(400, 'This reset link is invalid or has expired. Please request a new one.');
  const hash = await sec.hashPassword(body.password);
  db.prepare('UPDATE users SET password_hash = ?, failed_attempts = 0, locked_until = 0, must_change_password = 0 WHERE id = ?').run(hash, t.user_id);
  db.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').run(t.user_id); // sign out everywhere
  audit(t.user_id, 'password_reset', ip);
  const u = db.prepare('SELECT email, name FROM users WHERE id = ?').get(t.user_id);
  await mailSafe(u.email, 'Your ShopVerse password was changed', `Hi ${u.name},\n\nYour password was just changed. If this wasn't you, reset it again immediately.`, 'notice');
  return { ok: true };
}

/* ------------------------------------------------------------ account */
async function changePassword({ body, user, ...ctx }) {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  if (typeof body.current !== 'string' || !(await sec.verifyPassword(body.current, row.password_hash))) throw new HttpError(422, 'Current password is incorrect', { current: 'Current password is incorrect' });
  pwProblems(body.next);
  if (body.next === body.current) throw new HttpError(422, 'Choose a password different from the current one', { next: 'Must differ from the current password' });
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?').run(await sec.hashPassword(body.next), user.id);
  db.prepare('DELETE FROM refresh_tokens WHERE user_id = ?').run(user.id); // other devices are signed out
  issueSession(ctx, { ...row, must_change_password: 0 });
  audit(user.id, 'password_change', ctx.ip);
  await mailSafe(row.email, 'Your ShopVerse password was changed', `Hi ${row.name},\n\nYour password was just changed. If this wasn't you, reset it immediately.`, 'notice');
  return { user: publicUser({ ...row, must_change_password: 0 }) };
}
function updateProfile({ body, user }) {
  if (!str(body.name, 2, 60)) throw new HttpError(422, 'Name must be 2–60 characters', { name: 'Name must be 2–60 characters' });
  db.prepare('UPDATE users SET name = ? WHERE id = ?').run(body.name.trim(), user.id);
  return { user: publicUser({ ...user, name: body.name.trim() }) };
}

function cleanAddress(a = {}) {
  const e = {};
  if (!str(a.name, 2, 60)) e.name = 'Enter the recipient name';
  if (typeof a.phone !== 'string' || !/^[0-9+\-\s]{7,15}$/.test(a.phone.trim())) e.phone = 'Enter a valid phone number';
  if (!str(a.line1, 5, 120)) e.line1 = 'Enter your street address';
  if (!str(a.city, 2, 60)) e.city = 'Enter your city';
  if (typeof a.zip !== 'string' || !/^[A-Za-z0-9\- ]{3,10}$/.test(a.zip.trim())) e.zip = 'Enter a valid PIN / ZIP code';
  if (a.label !== undefined && !str(a.label, 1, 20)) e.label = 'Label max 20 characters';
  if (Object.keys(e).length) throw new HttpError(422, 'Please fix the highlighted fields', e);
  return { label: (a.label || 'Home').trim(), name: a.name.trim(), phone: a.phone.trim(), line1: a.line1.trim(), city: a.city.trim(), zip: a.zip.trim() };
}
const listAddresses = ({ user }) => ({ items: db.prepare('SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, id DESC').all(user.id) });
function saveAddress(user, a, makeDefault, id) {
  const c = cleanAddress(a);
  return tx(() => {
    const count = db.prepare('SELECT COUNT(*) c FROM addresses WHERE user_id = ?').get(user.id).c;
    if (!id && count >= 10) throw new HttpError(409, 'You can save up to 10 addresses');
    const def = makeDefault || (!id && count === 0) ? 1 : 0;
    if (def) db.prepare('UPDATE addresses SET is_default = 0 WHERE user_id = ?').run(user.id);
    if (id) {
      const r = db.prepare('UPDATE addresses SET label=?, name=?, phone=?, line1=?, city=?, zip=?, is_default = CASE WHEN ? THEN 1 ELSE is_default END WHERE id=? AND user_id=?').run(c.label, c.name, c.phone, c.line1, c.city, c.zip, def, id, user.id);
      if (!r.changes) throw new HttpError(404, 'Address not found');
      return id;
    }
    return db.prepare('INSERT INTO addresses (user_id, label, name, phone, line1, city, zip, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(user.id, c.label, c.name, c.phone, c.line1, c.city, c.zip, def).lastInsertRowid;
  });
}
const createAddress = ({ body, user }) => ({ id: saveAddress(user, body, !!body.is_default) });
const updateAddress = ({ body, params, user }) => ({ id: saveAddress(user, body, !!body.is_default, params[0]) });
function deleteAddress({ params, user }) {
  const a = db.prepare('SELECT * FROM addresses WHERE id = ? AND user_id = ?').get(params[0], user.id);
  if (!a) throw new HttpError(404, 'Address not found');
  db.prepare('DELETE FROM addresses WHERE id = ?').run(a.id);
  if (a.is_default) db.prepare('UPDATE addresses SET is_default = 1 WHERE id = (SELECT id FROM addresses WHERE user_id = ? ORDER BY id DESC LIMIT 1)').run(user.id);
  return { ok: true };
}

/* ------------------------------------------------------------ products */
const SORTS = { featured: 'featured DESC, reviews DESC', 'price-asc': 'price ASC', 'price-desc': 'price DESC', rating: 'rating DESC, reviews DESC', newest: 'id DESC' };
const parse = (s, d) => { try { return JSON.parse(s); } catch { return d; } };
const productView = (p) => ({ ...p, featured: !!p.featured, active: !!p.active, gallery: parse(p.gallery, []), options: parse(p.options, []) });
const escLike = (v) => `%${String(v).slice(0, 60).replace(/[\\%_]/g, '\\$&')}%`;

function listProducts({ query }) {
  const where = ['active = 1'], params = [];
  if (query.q) { where.push("(name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\')"); params.push(escLike(query.q), escLike(query.q)); }
  if (query.category) { where.push('category = ?'); params.push(String(query.category)); }
  if (query.min) { where.push('price >= ?'); params.push(parseInt(query.min, 10) || 0); }
  if (query.max) { where.push('price <= ?'); params.push(parseInt(query.max, 10) || 1e9); }
  if (query.featured === '1') where.push('featured = 1');
  const limit = Math.min(Math.max(parseInt(query.limit, 10) || 12, 1), 50);
  const page = Math.max(parseInt(query.page, 10) || 1, 1);
  const w = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) c FROM products WHERE ${w}`).get(...params).c;
  const items = db.prepare(`SELECT * FROM products WHERE ${w} ORDER BY ${SORTS[query.sort] || SORTS.featured} LIMIT ? OFFSET ?`).all(...params, limit, (page - 1) * limit).map(productView);
  return { items, total, page, pages: Math.max(Math.ceil(total / limit), 1) };
}
function getProduct({ params }) {
  const p = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(params[0]);
  if (!p) throw new HttpError(404, 'Product not found');
  const related = db.prepare('SELECT * FROM products WHERE active = 1 AND category = ? AND id != ? ORDER BY rating DESC LIMIT 4').all(p.category, p.id).map(productView);
  return { product: productView(p), related };
}
const categories = () => ({ items: db.prepare('SELECT category name, COUNT(*) count FROM products WHERE active = 1 GROUP BY category ORDER BY category').all() });

function cleanOptions(opts) {
  if (opts == null || opts === '') return [];
  if (!Array.isArray(opts) || opts.length > 3) throw new HttpError(422, 'Please fix the highlighted fields', { options: 'Up to 3 option groups (e.g. Size, Colour)' });
  return opts.map((o) => {
    const name = String(o?.name || '').trim(), values = [...new Set((Array.isArray(o?.values) ? o.values : []).map((v) => String(v).trim()).filter(Boolean))];
    if (!name || name.length > 20 || !values.length || values.length > 12 || values.some((v) => v.length > 20)) throw new HttpError(422, 'Please fix the highlighted fields', { options: 'Each option needs a name and 1–12 values (max 20 characters each)' });
    return { name, values };
  });
}
function cleanProduct(b) {
  const e = {};
  if (!str(b.name, 2, 80)) e.name = 'Name must be 2–80 characters';
  if (!str(b.category, 2, 30)) e.category = 'Category is required (max 30 chars)';
  if (!isInt(b.price, 1, 10_000_000)) e.price = 'Price must be a whole number ≥ 1';
  if (!isInt(b.stock, 0, 100_000)) e.stock = 'Stock must be a whole number ≥ 0';
  if (typeof b.description !== 'string' || b.description.length > 1000) e.description = 'Description max 1000 characters';
  if (!HEX_RE.test(b.color1 || '') || !HEX_RE.test(b.color2 || '')) e.color1 = 'Colours must be hex like #6c4cf5';
  const emoji = String(b.emoji || '🛍️').trim().slice(0, 8) || '🛍️';
  const image = b.image_url ? String(b.image_url).trim() : null;
  if (image && (!IMG_RE.test(image) || image.length > 300)) e.image_url = 'Image must be an https:// URL, or a /images/ or /uploads/ path';
  const gallery = Array.isArray(b.gallery) ? b.gallery.map(String) : [];
  if (gallery.length > 6 || gallery.some((g) => !IMG_RE.test(g) || g.length > 300)) e.gallery = 'Up to 6 valid image paths';
  if (Object.keys(e).length) throw new HttpError(422, 'Please fix the highlighted fields', e);
  const options = cleanOptions(b.options);
  return [b.name.trim(), b.category.trim(), b.price, b.stock, emoji, b.color1, b.color2, image, b.featured ? 1 : 0, b.active === false ? 0 : 1, b.description.trim(), JSON.stringify(gallery), JSON.stringify(options)];
}

/* ------------------------------------------------------------ reviews */
function recalcRating(pid) {
  const a = db.prepare('SELECT COUNT(*) c, COALESCE(SUM(rating), 0) s FROM reviews WHERE product_id = ?').get(pid);
  const p = db.prepare('SELECT base_rating br, base_reviews bn FROM products WHERE id = ?').get(pid);
  const n = (p.bn || 0) + a.c;
  db.prepare('UPDATE products SET rating = ?, reviews = ? WHERE id = ?').run(n ? Math.round((((p.br || 0) * (p.bn || 0) + a.s) / n) * 10) / 10 : 0, n, pid);
}
const hasPurchased = (uid, pid) => !!db.prepare("SELECT 1 FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE o.user_id = ? AND oi.product_id = ? AND o.status != 'cancelled' LIMIT 1").get(uid, pid);
const maskName = (n) => { const p = n.trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0]; };

function listReviews({ params, user }) {
  const rows = db.prepare('SELECT r.id, r.user_id, r.rating, r.title, r.body, r.created_at, u.name FROM reviews r JOIN users u ON u.id = r.user_id WHERE r.product_id = ? ORDER BY r.id DESC LIMIT 50').all(params[0]);
  const verified = new Set(db.prepare("SELECT DISTINCT o.user_id FROM order_items oi JOIN orders o ON o.id = oi.order_id WHERE oi.product_id = ? AND o.status != 'cancelled'").all(params[0]).map((r) => r.user_id));
  return {
    items: rows.map((r) => ({ id: r.id, rating: r.rating, title: r.title, body: r.body, created_at: r.created_at, name: maskName(r.name), verified: verified.has(r.user_id), mine: user?.id === r.user_id })),
    canReview: !!user && hasPurchased(user.id, params[0]), mine: rows.find((r) => r.user_id === user?.id) ? true : false
  };
}
function saveReview({ params, body, user }) {
  const pid = params[0];
  if (!db.prepare('SELECT 1 FROM products WHERE id = ? AND active = 1').get(pid)) throw new HttpError(404, 'Product not found');
  if (!hasPurchased(user.id, pid)) throw new HttpError(403, 'Only customers who bought this product can review it');
  const e = {};
  if (!isInt(body.rating, 1, 5)) e.rating = 'Choose a rating from 1 to 5 stars';
  if (typeof body.title !== 'string' || body.title.length > 80) e.title = 'Title max 80 characters';
  if (typeof body.body !== 'string' || body.body.trim().length < 5 || body.body.length > 1000) e.body = 'Write 5–1000 characters';
  if (Object.keys(e).length) throw new HttpError(422, 'Please fix the highlighted fields', e);
  tx(() => {
    db.prepare(`INSERT INTO reviews (product_id, user_id, rating, title, body) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(product_id, user_id) DO UPDATE SET rating = excluded.rating, title = excluded.title, body = excluded.body`).run(pid, user.id, body.rating, body.title.trim(), body.body.trim());
    recalcRating(pid);
  });
  return { ok: true };
}
function deleteReview({ params, user }) {
  const r = db.prepare('SELECT * FROM reviews WHERE id = ?').get(params[0]);
  if (!r || (r.user_id !== user.id && user.role !== 'admin')) throw new HttpError(404, 'Review not found');
  tx(() => { db.prepare('DELETE FROM reviews WHERE id = ?').run(r.id); recalcRating(r.product_id); });
  if (user.role === 'admin') audit(user.id, 'review_delete', `review ${r.id}`);
  return { ok: true };
}

/* ------------------------------------------------------------ wishlist */
const wishlist = ({ user }) => ({ items: db.prepare('SELECT p.* FROM wishlist w JOIN products p ON p.id = w.product_id WHERE w.user_id = ? AND p.active = 1 ORDER BY w.created_at DESC').all(user.id).map(productView) });
function wishAdd({ params, user }) {
  if (!db.prepare('SELECT 1 FROM products WHERE id = ? AND active = 1').get(params[0])) throw new HttpError(404, 'Product not found');
  db.prepare('INSERT OR IGNORE INTO wishlist (user_id, product_id) VALUES (?, ?)').run(user.id, params[0]);
  return { ok: true };
}
const wishRemove = ({ params, user }) => { db.prepare('DELETE FROM wishlist WHERE user_id = ? AND product_id = ?').run(user.id, params[0]); return { ok: true }; };

/* ------------------------------------------------------------ route table */
// [method, pattern, access, handler, flag]   access: null | 'user' | 'admin'   flag: 'auth' (strict rate limit)
const routes = [
  ['POST', /^\/api\/auth\/register$/, null, register, 'auth'],
  ['POST', /^\/api\/auth\/login$/, null, login, 'auth'],
  ['POST', /^\/api\/auth\/refresh$/, null, refresh],
  ['POST', /^\/api\/auth\/logout$/, null, logout],
  ['POST', /^\/api\/auth\/verify-email$/, null, verifyEmail, 'auth'],
  ['POST', /^\/api\/auth\/resend-verification$/, 'user', resendVerification, 'auth'],
  ['POST', /^\/api\/auth\/forgot-password$/, null, forgotPassword, 'auth'],
  ['POST', /^\/api\/auth\/reset-password$/, null, resetPassword, 'auth'],
  ['GET', /^\/api\/auth\/me$/, 'user', ({ user }) => ({ user: publicUser(user) })],

  ['POST', /^\/api\/account\/password$/, 'user', changePassword, 'auth'],
  ['PATCH', /^\/api\/account$/, 'user', updateProfile],
  ['GET', /^\/api\/account\/addresses$/, 'user', listAddresses],
  ['POST', /^\/api\/account\/addresses$/, 'user', createAddress],
  ['PUT', /^\/api\/account\/addresses\/(\d+)$/, 'user', updateAddress],
  ['DELETE', /^\/api\/account\/addresses\/(\d+)$/, 'user', deleteAddress],

  ['GET', /^\/api\/categories$/, null, categories],
  ['GET', /^\/api\/products$/, null, listProducts],
  ['GET', /^\/api\/products\/(\d+)$/, null, getProduct],
  ['GET', /^\/api\/products\/(\d+)\/reviews$/, null, listReviews],
  ['POST', /^\/api\/products\/(\d+)\/reviews$/, 'user', saveReview],
  ['DELETE', /^\/api\/reviews\/(\d+)$/, 'user', deleteReview],

  ['GET', /^\/api\/wishlist$/, 'user', wishlist],
  ['POST', /^\/api\/wishlist\/(\d+)$/, 'user', wishAdd],
  ['DELETE', /^\/api\/wishlist\/(\d+)$/, 'user', wishRemove]
];

module.exports = { routes, helpers: { publicUser, productView, cleanProduct, cleanAddress, recalcRating, EMAIL_RE, escLike, parse } };
