'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

const { DATA } = require('./paths');

function loadSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') throw new Error('Set JWT_SECRET in production (a random secret stored on disk would be lost on restart and log everyone out).');
  const file = path.join(DATA, '.jwt_secret');
  try { return fs.readFileSync(file, 'utf8'); } catch {
    const s = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(file, s, { mode: 0o600 });
    return s;
  }
}
const SECRET = loadSecret();

/* ---------- Password hashing (scrypt, per-user salt) ---------- */
const N = 16384;
async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64, { N, r: 8, p: 1 });
  return `scrypt$${N}$${salt.toString('hex')}$${key.toString('hex')}`;
}
async function verifyPassword(pw, stored) {
  const [alg, n, salt, hash] = String(stored).split('$');
  if (alg !== 'scrypt') return false;
  const expected = Buffer.from(hash, 'hex');
  const key = await scrypt(pw, Buffer.from(salt, 'hex'), expected.length, { N: Number(n), r: 8, p: 1 });
  return crypto.timingSafeEqual(key, expected);
}
let dummy;
async function dummyVerify(pw) { dummy ??= await hashPassword('dummy-password'); await verifyPassword(pw, dummy); }

/* ---------- JWT (HS256) ---------- */
const b64u = (v) => Buffer.from(v).toString('base64url');
const mac = (data) => crypto.createHmac('sha256', SECRET).update(data).digest();
function signJWT(payload, ttlSec) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify({ ...payload, iat: now, exp: now + ttlSec }));
  return `${head}.${body}.${mac(`${head}.${body}`).toString('base64url')}`;
}
function verifyJWT(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [h, p, s] = parts;
  const given = Buffer.from(s, 'base64url');
  const expected = mac(`${h}.${p}`);
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  try {
    if (JSON.parse(Buffer.from(h, 'base64url')).alg !== 'HS256') return null;
    const payload = JSON.parse(Buffer.from(p, 'base64url'));
    return payload.exp > Math.floor(Date.now() / 1000) ? payload : null;
  } catch { return null; }
}

const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
const randomToken = () => crypto.randomBytes(32).toString('hex');

/* ---------- Cookies ---------- */
function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
function cookie(name, value, { maxAge, path = '/', secure }) {
  return `${name}=${encodeURIComponent(value)}; Path=${path}; Max-Age=${maxAge}; HttpOnly; SameSite=Strict${secure ? '; Secure' : ''}`;
}

/* ---------- Rate limiting (sliding fixed window, in memory) ---------- */
const buckets = new Map();
function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset < now) { b = { count: 0, reset: now + windowMs }; buckets.set(key, b); }
  b.count++;
  return { ok: b.count <= limit, retryAfter: Math.ceil((b.reset - now) / 1000) };
}
setInterval(() => { const now = Date.now(); for (const [k, b] of buckets) if (b.reset < now) buckets.delete(k); }, 60000).unref();

/* ---------- Password policy ---------- */
function passwordProblems(pw) {
  const p = [];
  if (typeof pw !== 'string' || pw.length < 8) p.push('at least 8 characters');
  if (typeof pw === 'string' && pw.length > 100) p.push('at most 100 characters');
  if (!/[a-z]/.test(pw || '')) p.push('a lowercase letter');
  if (!/[A-Z]/.test(pw || '')) p.push('an uppercase letter');
  if (!/\d/.test(pw || '')) p.push('a number');
  return p;
}

module.exports = { hashPassword, verifyPassword, dummyVerify, signJWT, verifyJWT, sha256, randomToken, parseCookies, cookie, rateLimit, passwordProblems };
