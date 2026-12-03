'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { db, ready, PROD } = require('./lib/db');
const sec = require('./lib/security');
const { HttpError } = require('./lib/util');
const { BASE_URL } = require('./lib/mailer');
const routes = [...require('./routes').routes, ...require('./routes-orders').routes, ...require('./routes-admin').routes];

const PORT = Number(process.env.PORT) || 3000;
const TRUST_PROXY = process.env.TRUST_PROXY === '1';          // set behind nginx/Cloudflare etc. so rate limits see the real client IP
const API_LIMIT = Number(process.env.API_RATE_LIMIT) || 300;   // requests / minute / IP
const PUBLIC = path.join(__dirname, 'public');
const { UPLOADS } = require('./lib/paths');
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.ico': 'image/x-icon', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml; charset=utf-8' };

function securityHeaders(res) {
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  if (PROD) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
}
function send(res, status, data) {
  if (data && data.__raw) { // file-style responses (CSV export)
    const { type, body, filename } = data.__raw;
    res.writeHead(status, { 'Content-Type': type, 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
    return res.end(body);
  }
  const body = JSON.stringify(data);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}
function readBody(req, limit, raw = false) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new HttpError(413, 'Request too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      const buf = Buffer.concat(chunks);
      if (raw) return resolve(buf);
      if (!buf.length) return resolve({});
      try { const j = JSON.parse(buf.toString('utf8')); resolve(j && typeof j === 'object' && !Array.isArray(j) ? j : {}); } catch { reject(new HttpError(400, 'Malformed JSON')); }
    });
    req.on('error', reject);
  });
}
const clientIp = (req) => (TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';

function authenticate(cookies) {
  const payload = sec.verifyJWT(cookies.at);
  if (!payload) return null;
  // Role is always re-read from the database so demotions apply immediately.
  return db.prepare('SELECT id, name, email, role, created_at, email_verified, must_change_password FROM users WHERE id = ?').get(payload.sub) || null;
}

async function handleApi(req, res, url) {
  const ip = clientIp(req);
  const secure = PROD || req.headers['x-forwarded-proto'] === 'https';
  const rl = sec.rateLimit(`api:${ip}`, API_LIMIT, 60_000);
  if (!rl.ok) { res.setHeader('Retry-After', rl.retryAfter); throw new HttpError(429, 'Too many requests — slow down'); }

  if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    // CSRF defence in depth: SameSite=Strict cookies + custom header + same-origin check.
    if (req.headers['x-requested-with'] !== 'XMLHttpRequest') throw new HttpError(403, 'Missing CSRF header');
    const origin = req.headers.origin;
    if (origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Cross-origin request blocked');
  }

  let match = null, pathMatched = false;
  for (const r of routes) {
    const m = url.pathname.match(r[1]);
    if (m) { pathMatched = true; if (r[0] === req.method) { match = { r, m }; break; } }
  }
  if (!match) throw new HttpError(pathMatched ? 405 : 404, pathMatched ? 'Method not allowed' : 'Not found');
  const [, , access, handler, flag] = match.r;

  if (flag === 'auth') {
    const a = sec.rateLimit(`auth:${ip}`, 10, 60_000);
    if (!a.ok) { res.setHeader('Retry-After', a.retryAfter); throw new HttpError(429, `Too many attempts. Try again in ${a.retryAfter}s.`); }
  }
  const cookies = sec.parseCookies(req.headers.cookie);
  const user = authenticate(cookies);
  if (access && !user) throw new HttpError(401, 'Please sign in to continue');
  if (access === 'admin' && user.role !== 'admin') throw new HttpError(403, 'Administrator access required');
  if (access === 'admin' && user.must_change_password) throw new HttpError(403, 'Change the default admin password before using the admin console', undefined, 'PASSWORD_CHANGE_REQUIRED');

  let body = {}, raw;
  if (flag === 'raw') raw = await readBody(req, 3 * 1024 * 1024, true);
  else if (['POST', 'PUT', 'PATCH'].includes(req.method)) body = await readBody(req, 100 * 1024);
  const result = await handler({ req, res, body, raw, query: Object.fromEntries(url.searchParams), params: match.m.slice(1).map(Number), user, cookies, ip, secure });
  send(res, 200, result);
}

/* ---------------- SEO: per-page <title>, description, canonical, JSON-LD (the SPA still renders the content) ---------------- */
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PRIVATE = /^\/(admin|checkout|orders|profile|wishlist|login|forgot-password|reset-password|verify-email|invoice)/;
const STATIC_TITLES = { '/shop': 'Shop all products', '/terms': 'Terms of Service', '/privacy': 'Privacy Policy', '/help': 'Help & Contact' };
function pageHead(pathname) {
  let title = 'ShopVerse — Shop the future', desc = 'ShopVerse is a modern online store: curated tech, fashion, home and fitness products with secure checkout and live order tracking.', ld = '';
  const m = pathname.match(/^\/product\/(\d+)$/);
  if (m) {
    const p = db.prepare('SELECT * FROM products WHERE id = ? AND active = 1').get(m[1]);
    if (p) {
      title = `${p.name} — ShopVerse`; desc = p.description.slice(0, 155);
      const img = p.image_url ? (p.image_url.startsWith('/') ? BASE_URL + p.image_url : p.image_url) : undefined;
      const obj = { '@context': 'https://schema.org', '@type': 'Product', name: p.name, description: p.description, category: p.category, sku: String(p.id), image: img,
        offers: { '@type': 'Offer', priceCurrency: 'INR', price: p.price, availability: p.stock > 0 ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock', url: `${BASE_URL}/product/${p.id}` } };
      if (p.reviews > 0) obj.aggregateRating = { '@type': 'AggregateRating', ratingValue: p.rating, reviewCount: p.reviews };
      ld = `<script type="application/ld+json">${JSON.stringify(obj).replace(/</g, '\\u003c')}</script>`;
    }
  } else if (STATIC_TITLES[pathname]) title = `${STATIC_TITLES[pathname]} — ShopVerse`;
  const robots = PRIVATE.test(pathname) ? '<meta name="robots" content="noindex, nofollow">' : '';
  return { title: esc(title), head: `<meta name="description" content="${esc(desc)}"><link rel="canonical" href="${esc(BASE_URL + pathname)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta property="og:type" content="website">${robots}${ld}` };
}
function serveIndex(req, res, pathname) {
  const { title, head } = pageHead(pathname);
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace('<!--TITLE-->', title).replace('<!--SEO-->', head);
  res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
  res.end(req.method === 'HEAD' ? undefined : html);
}
function sitemap(res) {
  const urls = ['/', '/shop', '/help', '/terms', '/privacy', ...db.prepare('SELECT DISTINCT category c FROM products WHERE active = 1').all().map((r) => '/shop?category=' + encodeURIComponent(r.c)), ...db.prepare('SELECT id FROM products WHERE active = 1').all().map((r) => '/product/' + r.id)];
  res.writeHead(200, { 'Content-Type': MIME['.xml'] });
  res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `<url><loc>${esc(BASE_URL + u)}</loc></url>`).join('\n')}\n</urlset>`);
}

function serveStatic(req, res, url) {
  const pathname = decodeURIComponent(url.pathname);
  if (pathname === '/sitemap.xml') return sitemap(res);
  if (pathname === '/robots.txt') { res.writeHead(200, { 'Content-Type': MIME['.txt'] }); return res.end(`User-agent: *\nDisallow: /api/\nDisallow: /admin\nDisallow: /checkout\nDisallow: /orders\nDisallow: /profile\nSitemap: ${BASE_URL}/sitemap.xml\n`); }
  if (!path.extname(pathname)) return serveIndex(req, res, pathname); // clean URLs: the SPA handles /product/5, /shop, ...
  const root = pathname.startsWith('/uploads/') ? UPLOADS : PUBLIC, rel = pathname.startsWith('/uploads/') ? pathname.slice(9) : pathname;
  const file = path.normalize(path.join(root, rel));
  if (!file.startsWith(root + path.sep) || path.basename(file) === 'index.html') { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); } // path-traversal guard
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': ext === '.js' || ext === '.css' ? 'no-cache' : 'public, max-age=3600' });
    res.end(req.method === 'HEAD' ? undefined : data);
  });
}

const server = http.createServer(async (req, res) => {
  securityHeaders(res);
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, 'Method not allowed');
    serveStatic(req, res, url);
  } catch (err) {
    if (err instanceof HttpError) return send(res, err.status, { error: err.message, details: err.details, code: err.code });
    console.error(err);
    send(res, 500, { error: 'Something went wrong on our side' });
  }
});

if (require.main === module) {
  ready.then(() => server.listen(PORT, () => {
    console.log(`\n  🛍️  ShopVerse running at http://localhost:${PORT}`);
    if (!PROD) { console.log('  Admin : admin@shopverse.dev / Admin@12345   (you must change this password at first login)'); console.log('  Demo  : demo@shopverse.dev  / Demo@12345'); }
    console.log(`  Emails: ${process.env.SMTP_URL ? 'sent via SMTP' : 'saved to the outbox (Admin → Emails) and printed here — set SMTP_URL to send real email'}\n`);
  })).catch((e) => { console.error('\n  ✘ ' + e.message + '\n'); process.exit(1); });
}
module.exports = { server, ready };
