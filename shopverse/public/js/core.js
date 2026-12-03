/* ShopVerse front-end core: helpers, API client, router (clean URLs), cart, header, events. Pages live in pages.js / admin.js. */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);
// Auto-escaping template tag: every ${value} is HTML-escaped unless it is itself output of html``.
class Raw { constructor(s) { this.s = s; } }
const val = (v) => v instanceof Raw ? v.s : Array.isArray(v) ? v.map(val).join('') : (v === false || v == null) ? '' : esc(v);
const html = (strs, ...vals) => new Raw(strs.reduce((a, s, i) => a + s + (i < vals.length ? val(vals[i]) : ''), ''));
const raw = (s) => new Raw(s);
const money = (n) => '₹' + Number(n).toLocaleString('en-IN');
const fmtDate = (iso) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
const fmtDay = (iso) => new Date(iso).toLocaleDateString('en-IN', { dateStyle: 'medium' });
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } }
};
const FREE_SHIP = 999;
const state = { user: null, cart: store.get('sv_cart2', []), products: new Map(), wishlist: new Set(), authTab: 'login', pdpMax: 10 };
const ICON = {
  search: '<svg width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>',
  cart: '<svg width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" viewBox="0 0 24 24"><path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.5L21 8H6"/><circle cx="10" cy="20.5" r="1.2"/><circle cx="17" cy="20.5" r="1.2"/></svg>',
  heart: '<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 5 6.4 5c2 0 3.7 1.1 5.6 3.2C13.9 6.1 15.6 5 17.6 5 21 5 23.1 8.3 21.6 11.7 19.5 16.4 12 21 12 21z"/></svg>',
  plus: '<svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
  x: '<svg width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg>'
};
const CAT = { Electronics: ['💻', '#6c4cf5', '#4cc9f0'], Fashion: ['👟', '#ff4d8d', '#ff9f43'], Home: ['🛋️', '#12b886', '#4cc9f0'], Fitness: ['🏋️', '#ff7a3d', '#ef4444'], Books: ['📚', '#7c3aed', '#ec4899'] };
const catMeta = (n) => CAT[n] || ['🛍️', '#6c4cf5', '#ff4d8d'];

/* =========================================================== API */
let refreshing = null;
const refreshSession = () => (refreshing ??= fetch('/api/auth/refresh', { method: 'POST', credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } }).then((r) => r.ok).catch(() => false).finally(() => { refreshing = null; }));
async function api(path, { method = 'GET', body } = {}, retry = true) {
  const isFile = body instanceof Blob;
  const res = await fetch('/api' + path, {
    method, credentials: 'same-origin',
    headers: { 'Content-Type': isFile ? 'application/octet-stream' : 'application/json', 'X-Requested-With': 'XMLHttpRequest' },
    body: body === undefined ? undefined : isFile ? body : JSON.stringify(body)
  });
  if (res.status === 401 && retry && !path.startsWith('/auth/')) {
    if (await refreshSession()) return api(path, { method, body }, false); // one shared refresh, however many requests were waiting
    if (state.user) { state.user = null; renderHeader(); }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (data.code === 'PASSWORD_CHANGE_REQUIRED') { toast(data.error, 'err'); go('/profile?force=1'); }
    throw Object.assign(new Error(data.error || 'Request failed'), { status: res.status, details: data.details, code: data.code });
  }
  return data;
}

/* =========================================================== toast, confetti, modal, focus */
function toast(msg, type = 'ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + (type === 'err' ? 'err' : '');
  el.textContent = (type === 'err' ? '⚠️ ' : '✨ ') + msg;
  $('#toasts').append(el);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 350); }, 3200);
}
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#6c4cf5', '#ff4d8d', '#ff9f43', '#12d6b0', '#4cc9f0'];
  for (let i = 0; i < 70; i++) {
    const c = document.createElement('i');
    c.className = 'confetti';
    c.style.cssText = `left:${Math.random() * 100}vw;background:${colors[i % 5]};animation-duration:${2 + Math.random() * 2.5}s;animation-delay:${Math.random() * .6}s;border-radius:${i % 3 ? '2px' : '50%'}`;
    document.body.append(c); setTimeout(() => c.remove(), 5500);
  }
}
const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
let lastFocus = null;
function trapFocus(e, container) {
  if (e.key !== 'Tab') return;
  const items = $$(FOCUSABLE, container).filter((el) => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0], last = items[items.length - 1];
  if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
}
function openModal(view, { wide } = {}) {
  lastFocus = document.activeElement;
  $('#modal').innerHTML = html`<div class="mbox ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${view}</div>`.s;
  $('#modal').classList.add('on'); document.body.style.overflow = 'hidden';
  ($('#modal input:not([type=hidden]), #modal select, #modal textarea, #modal button') || $('#modal .mbox'))?.focus();
}
function closeModal() {
  if (!$('#modal').classList.contains('on')) return;
  $('#modal').classList.remove('on'); $('#modal').innerHTML = '';
  if (!$('#drawer').classList.contains('on')) document.body.style.overflow = '';
  lastFocus?.focus?.();
}

/* =========================================================== shared components */
const pimg = (p, cls = '') => html`<div class="pimg ${cls}" style="--c1:${p.color1};--c2:${p.color2}">${p.image_url
  ? html`<img src="${p.image_url}" alt="${p.name}" loading="lazy" referrerpolicy="no-referrer">` : html`<span class="em" aria-hidden="true">${p.emoji}</span>`}</div>`;
const stars = (r, n) => !n ? html`<div class="stars none">No reviews yet</div>` : html`<div class="stars" title="${r} out of 5">${'★'.repeat(Math.round(r))}${'☆'.repeat(5 - Math.round(r))}<span>${r.toFixed(1)} (${n.toLocaleString('en-IN')})</span></div>`;
const statusPill = (s) => html`<span class="status s-${s}">${s}</span>`;
const fieldErr = (d, k) => d && d[k] ? html`<small class="e">${d[k]}</small>` : '';
const variantText = (p, opts) => (p.options || []).map((d) => `${d.name}: ${opts?.[d.name]}`).join(' · ');
function pager(res, href) {
  if (res.pages < 2) return '';
  const nums = []; for (let i = 1; i <= res.pages; i++) if (i === 1 || i === res.pages || Math.abs(i - res.page) <= 1) nums.push(i); else if (nums[nums.length - 1] !== '…') nums.push('…');
  return html`<nav class="pager" aria-label="Pagination">${res.page > 1 && html`<a class="pg" href="${href(res.page - 1)}" aria-label="Previous page">‹</a>`}${nums.map((i) => i === '…' ? html`<span class="pg gap">…</span>` : html`<a class="pg ${i === res.page ? 'on' : ''}" href="${href(i)}" ${i === res.page ? 'aria-current=page' : ''}>${i}</a>`)}${res.page < res.pages && html`<a class="pg" href="${href(res.page + 1)}" aria-label="Next page">›</a>`}</nav>`;
}
function pcard(p) {
  state.products.set(p.id, p);
  const tag = p.stock === 0 ? html`<span class="tag out">Sold out</span>` : p.stock <= 10 ? html`<span class="tag low">Only ${p.stock} left</span>` : p.featured ? html`<span class="tag hot">🔥 Popular</span>` : '';
  const wished = state.wishlist.has(p.id), needsOpts = p.options?.length > 0;
  return html`<article class="pcard tilt reveal">
    <a href="/product/${p.id}" aria-label="${p.name}">${pimg(p)}${tag}</a>
    <button class="heart ${wished ? 'on' : ''}" data-act="wish" data-id="${p.id}" aria-pressed="${wished}" aria-label="${wished ? 'Remove from' : 'Add to'} wishlist">${raw(ICON.heart)}</button>
    <div class="pbody"><small>${p.category}</small>
      <h3><a href="/product/${p.id}">${p.name}</a></h3>${stars(p.rating, p.reviews)}
      <div class="pfoot"><span class="price">${money(p.price)}</span>
        <button class="add" data-act="${needsOpts ? 'choose' : 'add'}" data-id="${p.id}" aria-label="${needsOpts ? 'Choose options for' : 'Add'} ${p.name}${needsOpts ? '' : ' to cart'}" ${p.stock === 0 ? 'disabled' : ''}>${raw(ICON.plus)}</button></div>
    </div></article>`;
}
const skeleton = (n = 8) => html`<div class="grid">${Array.from({ length: n }, () => html`<div class="skel"></div>`)}</div>`;

/* =========================================================== cart */
const cartCount = () => state.cart.reduce((n, i) => n + i.qty, 0);
const cartSubtotal = () => state.cart.reduce((n, i) => n + i.price * i.qty, 0);
const lineKey = (id, variant) => `${id}|${variant}`;
function saveCart() {
  store.set('sv_cart2', state.cart); renderDrawer();
  const b = $('#cartBadge'); if (b) { b.textContent = cartCount(); b.hidden = !cartCount(); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }
}
function cartAdd(p, qty = 1, options = {}) {
  if (p.stock < 1) return toast('Sorry, this item is out of stock', 'err');
  const variant = variantText(p, options), key = lineKey(p.id, variant);
  const inCart = state.cart.filter((i) => i.id === p.id).reduce((n, i) => n + i.qty, 0);
  const line = state.cart.find((i) => i.key === key);
  const room = Math.min(10, p.stock) - (inCart - (line?.qty || 0));
  const next = Math.min((line?.qty || 0) + qty, room);
  if (next <= (line?.qty || 0)) return toast(`Maximum available quantity reached (${Math.min(10, p.stock)})`, 'err');
  if (line) { line.qty = next; line.stock = p.stock; line.price = p.price; }
  else state.cart.push({ key, id: p.id, name: p.name, price: p.price, qty: next, stock: p.stock, emoji: p.emoji, color1: p.color1, color2: p.color2, image_url: p.image_url, options, variant });
  saveCart(); toast(`${p.name} added to cart`);
}
function cartSet(key, qty) {
  const l = state.cart.find((i) => i.key === key); if (!l) return;
  if (qty < 1) state.cart = state.cart.filter((i) => i.key !== key);
  else {
    const others = state.cart.filter((i) => i.id === l.id && i.key !== key).reduce((n, i) => n + i.qty, 0);
    l.qty = Math.max(1, Math.min(qty, 10, l.stock - others));
  }
  saveCart();
}
// Browser carts go stale: re-check prices & stock with the server and tell the shopper what changed.
let cartSync = null;
function syncCart() {
  if (!state.cart.length) return Promise.resolve([]);
  return (cartSync ??= api('/cart/validate', { method: 'POST', body: { ids: [...new Set(state.cart.map((i) => i.id))] } }).then(({ items }) => {
    const by = new Map(items.map((p) => [p.id, p])), notes = [];
    state.cart = state.cart.filter((l) => {
      const p = by.get(l.id);
      if (!p || !p.active || p.stock < 1) { notes.push(`${l.name} is no longer available and was removed`); return false; }
      if (p.price !== l.price) notes.push(`${l.name}: price changed from ${money(l.price)} to ${money(p.price)}`);
      if (l.qty > p.stock) { notes.push(`${l.name}: only ${p.stock} left`); l.qty = p.stock; }
      Object.assign(l, { price: p.price, stock: p.stock, name: p.name, image_url: p.image_url, emoji: p.emoji, color1: p.color1, color2: p.color2 });
      return true;
    });
    if (notes.length) { saveCart(); notes.forEach((n) => toast(n, 'err')); }
    return notes;
  }).catch(() => []).finally(() => { cartSync = null; }));
}

/* =========================================================== header / footer / drawer */
function renderHeader() {
  const u = state.user, p = location.pathname;
  const on = (x) => (x === '/' ? p === '/' : p === x || p.startsWith(x + '/')) ? 'on' : '';
  $('#header').innerHTML = html`<header class="hdr"><div class="wrap">
    <a class="logo" href="/"><i>🛍️</i><span>Shop<span class="grad-text">Verse</span></span></a>
    <nav class="nav" aria-label="Main"><a class="${on('/')}" href="/">Home</a><a class="${on('/shop')}" href="/shop">Shop</a>
      ${u && html`<a class="${on('/orders')}" href="/orders">My Orders</a>`}${u?.role === 'admin' && html`<a class="${on('/admin')}" href="/admin">Admin</a>`}</nav>
    <div class="sp"></div>
    <form class="search" data-form="search" role="search">${raw(ICON.search)}<input name="q" placeholder="Search products…" aria-label="Search products" maxlength="60" autocomplete="off" value="${p === '/shop' ? new URLSearchParams(location.search).get('q') || '' : ''}"></form>
    <a class="ibtn" href="/wishlist" aria-label="Wishlist">${raw(ICON.heart)}<span class="badge" id="wishBadge" ${state.wishlist.size ? '' : 'hidden'}>${state.wishlist.size}</span></a>
    <button class="ibtn" data-act="cart-open" aria-label="Open cart">${raw(ICON.cart)}<span class="badge" id="cartBadge" ${cartCount() ? '' : 'hidden'}>${cartCount()}</span></button>
    ${u ? html`<div class="userbox" id="userbox"><button class="avatar" data-act="menu" aria-label="Account menu" aria-haspopup="true">${u.name.trim()[0].toUpperCase()}</button>
      <div class="menu"><div class="who"><b>${u.name}</b><small>${u.email}</small>${u.role === 'admin' ? html` · <span class="status s-shipped">admin</span>` : ''}</div>
        <a href="/profile">👤 Profile &amp; addresses</a><a href="/orders">📦 My orders</a><a href="/wishlist">❤️ Wishlist</a>${u.role === 'admin' ? html`<a href="/admin">📊 Admin dashboard</a>` : ''}<button data-act="logout">↩︎ Sign out</button></div></div>`
      : html`<a class="btn btn-dark btn-sm" href="/login">Sign in</a>`}
  </div></header>
  ${u && !u.email_verified && html`<div class="topbar">📧 Please verify your email address — we sent a link to <b>${u.email}</b>. <button data-act="resend-verify">Resend email</button></div>`}`.s;
  const wb = $('#wishBadge'); if (wb) wb.hidden = !state.wishlist.size;
}
function renderFooter() {
  $('#footer').innerHTML = html`<footer class="footer"><div class="wrap">
    <div><div class="logo" style="color:#fff"><i>🛍️</i>ShopVerse</div><p style="margin-top:12px;max-width:340px">A full-stack demo store with secure JWT sessions, role-based access, live order tracking and an admin console.</p></div>
    <div><h4>Explore</h4><a href="/shop">All products</a><a href="/shop?category=Electronics">Electronics</a><a href="/shop?category=Fashion">Fashion</a><a href="/orders">Track orders</a></div>
    <div><h4>Support</h4><a href="/help">Help &amp; contact</a><a href="/terms">Terms of service</a><a href="/privacy">Privacy policy</a><a href="/sitemap.xml">Sitemap</a></div>
    <div class="copy"><span>© ${new Date().getFullYear()} ShopVerse. Built for learning — payments run in test mode.</span><span>Node.js · SQLite · MySQL</span></div></div></footer>`.s;
}
function renderDrawer() {
  const sub = cartSubtotal(), left = Math.max(FREE_SHIP - sub, 0), pct = Math.min(sub / FREE_SHIP * 100, 100);
  $('#drawer').innerHTML = html`<div class="dh"><h3>Your cart <span style="color:var(--muted);font-weight:500">(${cartCount()})</span></h3><button class="ibtn" data-act="cart-close" aria-label="Close cart">${raw(ICON.x)}</button></div>
    <div class="db">${state.cart.length ? html`
      <div class="ship">${left ? html`Add <b>${money(left)}</b> more for <b>free delivery</b> 🚚` : html`🎉 You've unlocked <b>free delivery</b>!`}<div class="tr"><i style="width:${pct}%"></i></div></div>
      ${state.cart.map((i) => html`<div class="ci">${pimg(i)}<div><h4>${i.name}</h4>${i.variant && html`<div class="var">${i.variant}</div>`}<b>${money(i.price)}</b>
        <div class="qty"><button data-act="dec" data-key="${i.key}" aria-label="Decrease">−</button><span>${i.qty}</span><button data-act="inc" data-key="${i.key}" aria-label="Increase">+</button></div></div>
        <div><b>${money(i.price * i.qty)}</b><button class="rm" data-act="rm" data-key="${i.key}">Remove</button></div></div>`)}`
      : html`<div class="empty"><div class="big">🛒</div><h3>Your cart is empty</h3><p>Fill it with something you'll love.</p><a class="btn btn-primary" style="margin-top:18px" href="/shop" data-act="cart-close">Start shopping</a></div>`}</div>
    ${state.cart.length ? html`<div class="df"><div class="sum"><span>Subtotal</span><span>${money(sub)}</span></div><p class="hint" style="margin-bottom:12px">Shipping, coupons &amp; 18% GST are calculated at checkout.</p>
      <a class="btn btn-primary btn-block" href="/checkout" data-act="cart-close">Checkout securely →</a></div>` : ''}`.s;
}
async function openCart(open) {
  if (open) { renderDrawer(); lastFocus = document.activeElement; }
  $('#drawer').classList.toggle('on', open); $('#overlay').classList.toggle('on', open); document.body.style.overflow = open ? 'hidden' : '';
  if (open) { $('#drawer button')?.focus(); if (await syncCart().then((n) => n.length)) renderDrawer(); } else lastFocus?.focus?.();
}

/* =========================================================== router (History API, clean URLs) */
const ROUTES = [];            // [regex, handler(match, query), access?]  — pages.js and admin.js register theirs
let navToken = 0;
function go(url, { replace = false } = {}) { history[replace ? 'replaceState' : 'pushState'](null, '', url); return route(true); }
function setMeta(desc) { let m = $('meta[name=description]'); if (!m) { m = document.createElement('meta'); m.name = 'description'; document.head.append(m); } m.content = desc || 'ShopVerse — a modern online store.'; }
async function route(fresh = false) {
  const token = ++navToken;
  const path = location.pathname, q = Object.fromEntries(new URLSearchParams(location.search)), app = $('#app');
  if ($('#drawer').classList.contains('on')) { $('#drawer').classList.remove('on'); $('#overlay').classList.remove('on'); document.body.style.overflow = ''; }
  closeModal();
  if (state.user?.must_change_password && path !== '/profile') { history.replaceState(null, '', '/profile?force=1'); return route(); }
  renderHeader();
  const found = ROUTES.find(([re]) => re.test(path));
  if (!found) { document.title = 'Page not found — ShopVerse'; app.innerHTML = html`<div class="wrap page"><div class="empty"><div class="big">🧭</div><h3>Page not found</h3><a class="btn btn-primary" style="margin-top:16px" href="/">Back home</a></div></div>`.s; return; }
  const [re, fn, access] = found;
  if (access && !state.user) { history.replaceState(null, '', '/login?next=' + encodeURIComponent(path + location.search)); return route(); }
  if (access === 'admin' && state.user.role !== 'admin') { document.title = 'Admins only — ShopVerse'; app.innerHTML = html`<div class="wrap page"><div class="empty"><div class="big">⛔</div><h3>Admins only</h3><p>You don't have permission to view this page.</p><a class="btn btn-primary" style="margin-top:16px" href="/">Go home</a></div></div>`.s; return; }
  if (fresh || !app.firstElementChild || !path.startsWith('/admin')) app.innerHTML = `<div class="wrap page">${skeleton().s}</div>`;
  try {
    const out = await fn(path.match(re), q);
    if (token !== navToken || !out) return;
    document.title = out.title || 'ShopVerse'; setMeta(out.desc);
    app.innerHTML = out.view.s;
    if (fresh) window.scrollTo({ top: 0 });
    afterRender(); out.mount?.();
    if (out.confetti) confetti();
  } catch (err) {
    if (token !== navToken) return;
    if (err.status === 401) { history.replaceState(null, '', '/login?next=' + encodeURIComponent(path + location.search)); return route(); }
    if (err.code === 'PASSWORD_CHANGE_REQUIRED') return;
    app.innerHTML = html`<div class="wrap page"><div class="empty"><div class="big">😕</div><h3>${err.status === 404 ? "We couldn't find that" : 'Something went wrong'}</h3><p>${err.message}</p><a class="btn btn-primary" style="margin-top:16px" href="/">Back home</a></div></div>`.s;
  }
}
const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: .12 });
function afterRender() {
  $$('.reveal').forEach((el, i) => { el.style.transitionDelay = Math.min(i % 8, 7) * 55 + 'ms'; io.observe(el); });
  $$('[data-count]').forEach((el) => {
    const end = +el.dataset.count, div = +el.dataset.div || 1, suf = el.dataset.suffix || '', t0 = performance.now();
    const tick = (t) => { const p = Math.min((t - t0) / 1400, 1), v = end * (1 - Math.pow(1 - p, 3)); el.textContent = (div > 1 ? (v / div).toFixed(1) : Math.round(v).toLocaleString('en-IN')) + suf; if (p < 1) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
  });
}

/* =========================================================== forms & events */
const formData = (form) => { const o = {}; for (const [k, v] of new FormData(form)) o[k] = typeof v === 'string' ? v.trim() : v; return o; };
function showFormErrors(form, err) {
  const box = $('#formErr', form) || $('.formErr', form);
  if (box) box.innerHTML = html`<div class="alert" role="alert">${err.message}</div>`.s;
  $$('.field', form).forEach((f) => { f.classList.remove('err'); $('.e', f)?.remove(); });
  for (const [k, msg] of Object.entries(err.details || {})) {
    const input = form.elements[k]; const f = (input?.closest ? input : input?.[0])?.closest('.field'); if (!f) continue;
    f.classList.add('err'); f.insertAdjacentHTML('beforeend', html`<small class="e">${msg}</small>`.s);
  }
  (form.querySelector('.field.err input, .field.err select, .field.err textarea') || box)?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
}
async function submitting(form, fn) {
  const btn = $('[type=submit]', form); const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = 'Please wait…'; }
  try { await fn(); } catch (err) { if (err.code !== 'PASSWORD_CHANGE_REQUIRED') showFormErrors(form, err); } finally { if (btn?.isConnected) { btn.disabled = false; btn.textContent = label; } }
}
async function loadWishlist() {
  try { state.wishlist = new Set(state.user ? (await api('/wishlist')).items.map((p) => p.id) : []); } catch { state.wishlist = new Set(); }
  renderHeader();
}
async function afterAuth(user, next) {
  state.user = user; toast(`Welcome, ${user.name.split(' ')[0]}!`);
  await loadWishlist();
  const target = user.must_change_password ? '/profile?force=1' : next && next.startsWith('/') && !next.startsWith('//') ? next : user.role === 'admin' ? '/admin' : '/';
  await go(target);
}

const actions = {
  add: (el) => { const p = state.products.get(+el.dataset.id); if (p) cartAdd(p); },
  choose: (el) => { toast('Please choose your options first'); go('/product/' + el.dataset.id); },
  inc: (el) => { const l = state.cart.find((i) => i.key === el.dataset.key); if (l) cartSet(l.key, l.qty + 1); },
  dec: (el) => { const l = state.cart.find((i) => i.key === el.dataset.key); if (l) cartSet(l.key, l.qty - 1); },
  rm: (el) => cartSet(el.dataset.key, 0),
  'cart-open': () => openCart(true), 'cart-close': () => openCart(false),
  menu: () => $('#userbox').classList.toggle('open'),
  logout: async () => { await api('/auth/logout', { method: 'POST' }).catch(() => {}); state.user = null; state.wishlist = new Set(); toast('Signed out'); await go('/'); },
  go: (el) => go(el.dataset.go),
  'modal-close': closeModal,
  wish: async (el) => {
    if (!state.user) { toast('Sign in to save items to your wishlist'); return go('/login?next=' + encodeURIComponent(location.pathname + location.search)); }
    const id = +el.dataset.id, had = state.wishlist.has(id);
    try {
      await api('/wishlist/' + id, { method: had ? 'DELETE' : 'POST' });
      had ? state.wishlist.delete(id) : state.wishlist.add(id);
      $$(`[data-act="wish"][data-id="${id}"]`).forEach((h) => { h.classList.toggle('on', !had); h.setAttribute('aria-pressed', String(!had)); });
      const wb = $('#wishBadge'); wb.textContent = state.wishlist.size; wb.hidden = !state.wishlist.size;
      toast(had ? 'Removed from wishlist' : 'Saved to wishlist ❤️');
      if (location.pathname === '/wishlist' && had) route();
    } catch (e) { toast(e.message, 'err'); }
  },
  'resend-verify': async () => { try { toast((await api('/auth/resend-verification', { method: 'POST' })).message); } catch (e) { toast(e.message, 'err'); } }
};
const forms = {
  search(f) { const q = new FormData(f).get('q').trim(); go('/shop' + (q ? '?q=' + encodeURIComponent(q) : '')); }
};
const changes = {};
window.SV = { $, $$, esc, Raw, html, raw, money, fmtDate, fmtDay, store, state, FREE_SHIP, ICON, CAT, catMeta, api, toast, confetti, openModal, closeModal, pimg, stars, statusPill, fieldErr, pager, pcard, skeleton, variantText,
  cartAdd, cartSet, cartCount, cartSubtotal, saveCart, syncCart, renderHeader, openCart, ROUTES, go, route, formData, showFormErrors, submitting, afterAuth, loadWishlist, actions, forms, changes, afterRender };

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (el && actions[el.dataset.act]) { if (el.tagName === 'A' && el.dataset.act !== 'cart-close') e.preventDefault(); actions[el.dataset.act](el, e); }
  const a = e.target.closest('a[href]');
  if (a && !e.defaultPrevented && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0 && !a.target && !a.hasAttribute('download')) {
    const u = new URL(a.href, location.href);
    if (u.origin === location.origin && !u.pathname.startsWith('/api/') && !/\.[a-z0-9]+$/i.test(u.pathname)) { e.preventDefault(); if (u.pathname + u.search !== location.pathname + location.search) go(u.pathname + u.search); else route(); }
  }
  if (!e.target.closest('#userbox')) $('#userbox')?.classList.remove('open');
  if (e.target.id === 'overlay') openCart(false);
  if (e.target.id === 'modal') closeModal();
});
document.addEventListener('submit', (e) => { const f = e.target.closest('[data-form]'); if (f && forms[f.dataset.form]) { e.preventDefault(); forms[f.dataset.form](f); } });
document.addEventListener('change', (e) => { const el = e.target; if (el.dataset?.actChange && changes[el.dataset.actChange]) changes[el.dataset.actChange](el); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { openCart(false); closeModal(); }
  if ($('#modal').classList.contains('on')) trapFocus(e, $('#modal')); else if ($('#drawer').classList.contains('on')) trapFocus(e, $('#drawer'));
});
document.addEventListener('mousemove', (e) => { // subtle 3D tilt on product cards
  const c = e.target.closest?.('.tilt'); if (!c || matchMedia('(hover:none)').matches) return;
  const r = c.getBoundingClientRect(), x = (e.clientX - r.left) / r.width - .5, y = (e.clientY - r.top) / r.height - .5;
  c.style.transform = `perspective(800px) rotateY(${x * 7}deg) rotateX(${-y * 7}deg) translateY(-6px)`;
});
document.addEventListener('mouseout', (e) => { const c = e.target.closest?.('.tilt'); if (c && !c.contains(e.relatedTarget)) c.style.transform = ''; });
window.addEventListener('popstate', () => route());

document.addEventListener('DOMContentLoaded', async () => { // runs after pages.js / admin.js have registered their routes
  try { state.user = (await api('/auth/me')).user; }
  catch { state.user = (await refreshSession()) ? (await api('/auth/me').catch(() => ({}))).user || null : null; }
  renderFooter(); renderDrawer();
  if (state.user) await loadWishlist();
  syncCart(); route(true);
});
})();
