/* ShopVerse customer pages. Registered into SV.ROUTES; uses helpers exposed by core.js. */
(() => {
'use strict';
const { $, $$, html, raw, money, fmtDate, fmtDay, state, api, toast, go, pimg, stars, statusPill, fieldErr, pager, pcard, openModal, closeModal, cartAdd, FREE_SHIP, catMeta, formData, showFormErrors, submitting, afterAuth, actions, forms, changes, syncCart, ROUTES, saveCart, variantText, ICON } = SV;
const route = (re, fn, access) => ROUTES.push([re, fn, access]);
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();
const PW_HINT = 'Min 8 chars with upper, lower & a number';

/* ============================================================ home */
route(/^\/$/, async () => {
  const [feat, cats] = await Promise.all([api('/products?featured=1&limit=8'), api('/categories')]);
  const hero = feat.items.slice(0, 3);
  const perks = [['🚚', '#e0f2fe', 'Free delivery', `On every order above ${money(FREE_SHIP)}`], ['🔒', '#ede9fe', 'Secure checkout', 'Server-verified prices and stock'], ['📦', '#fef3c7', 'Live tracking', 'Follow your order step by step'], ['↩️', '#dcfce7', 'Easy returns', 'Return within 7 days of delivery']];
  return { title: 'ShopVerse — Shop the future', desc: 'Curated tech, fashion, home and fitness products with secure checkout and live order tracking.', view: html`
  <section class="hero"><i class="blob b1"></i><i class="blob b2"></i><i class="blob b3"></i>
    <div class="wrap"><div>
      <span class="pill"><b></b> New season drop is live</span>
      <h1>Discover products you'll <span class="grad-text">actually love.</span></h1>
      <p class="lead">Curated tech, fashion, home and fitness essentials — secure checkout, real-time order tracking and delivery that feels effortless.</p>
      <div class="cta"><a class="btn btn-primary" href="/shop">Shop now →</a><a class="btn btn-glass" href="/shop?sort=rating">Top rated</a></div>
      <div class="stats"><div><b data-count="${cats.items.reduce((n, c) => n + c.count, 0)}">0</b><span>Products</span></div><div><b data-count="4800" data-suffix="+">0</b><span>Happy customers</span></div><div><b data-count="49" data-div="10">0</b><span>Average rating</span></div></div>
    </div>
    <div class="collage" aria-hidden="true">${hero.map((p) => html`<div class="fcard">${pimg(p)}<h4>${p.name}</h4><small>${money(p.price)}</small></div>`)}</div></div></section>
  <div class="marquee" aria-hidden="true"><div>${[1, 2].map(() => ['⚡ Fast dispatch', '🔐 Encrypted sessions', '🎁 Coupons: WELCOME10', '⭐ 4.6 average rating', '🌍 Pan-India delivery', '💳 UPI · Card · COD'].map((t) => html`<span>${t}</span>`))}</div></div>
  <div class="wrap">
    <section class="section"><div class="sec-head reveal"><div><h2>Shop by <span class="grad-text">category</span></h2><p>Find exactly what you need.</p></div></div>
      <div class="cats">${cats.items.map((c) => { const [e, a, b] = catMeta(c.name); return html`<a class="cat reveal" href="/shop?category=${encodeURIComponent(c.name)}" style="--c1:${a};--c2:${b}"><h3>${c.name}</h3><small>${c.count} products</small><span class="em">${e}</span></a>`; })}</div></section>
    <section class="section"><div class="sec-head reveal"><div><h2>Trending <span class="grad-text">right now</span></h2><p>Customer favourites, hand-picked for you.</p></div><a class="btn btn-ghost btn-sm" href="/shop">View all →</a></div>
      <div class="grid">${feat.items.map(pcard)}</div></section>
    <div class="banner reveal"><div><h2>${state.user ? 'Use code WELCOME10 for 10% off.' : 'Create an account and get 10% off your first order.'}</h2><p>${state.user ? 'Valid on orders above ₹500 — apply it at checkout.' : 'Sign up in seconds, then use code WELCOME10 at checkout.'}</p></div>
      <a class="btn btn-dark" href="${state.user ? '/shop' : '/login'}">${state.user ? 'Keep shopping' : 'Get started free'} →</a></div>
    <section class="section"><div class="perks">${perks.map(([e, bg, t, d]) => html`<div class="perk reveal"><i style="background:${bg}">${e}</i><h4>${t}</h4><p>${d}</p></div>`)}</div></section>
  </div>` };
});

/* ============================================================ shop */
route(/^\/shop$/, async (_m, q) => {
  const params = new URLSearchParams({ limit: 12 });
  for (const k of ['q', 'category', 'sort', 'max', 'page']) if (q[k]) params.set(k, q[k]);
  const [res, cats] = await Promise.all([api('/products?' + params), api('/categories')]);
  const link = (patch) => '/shop?' + qs({ ...q, page: '', ...patch });
  const sorts = [['featured', 'Featured'], ['price-asc', 'Price: low → high'], ['price-desc', 'Price: high → low'], ['rating', 'Top rated'], ['newest', 'Newest']];
  return { title: `${q.category || 'Shop'}${q.q ? ` “${q.q}”` : ''} — ShopVerse`, desc: `Browse ${q.category || 'all'} products at ShopVerse.`, view: html`<div class="wrap page">
    <h1>${q.category || 'All products'}${q.q && html` <span class="grad-text">“${q.q}”</span>`}</h1>
    <div class="bar">
      <div class="chips"><a class="chip ${!q.category ? 'on' : ''}" href="${link({ category: '' })}">All</a>${cats.items.map((c) => html`<a class="chip ${q.category === c.name ? 'on' : ''}" href="${link({ category: c.name })}">${catMeta(c.name)[0]} ${c.name}</a>`)}</div>
      <label class="range"><span id="maxLbl">Max ${money(q.max || 10000)}</span><input type="range" id="maxRange" data-act-change="shop-max" min="500" max="10000" step="500" value="${q.max || 10000}" aria-label="Maximum price"></label>
      <select data-act-change="shop-sort" aria-label="Sort products">${sorts.map(([v, l]) => html`<option value="${v}" ${(q.sort || 'featured') === v ? 'selected' : ''}>${l}</option>`)}</select>
    </div>
    ${res.items.length ? html`<p class="hint" style="margin:-10px 0 18px">${res.total} product${res.total === 1 ? '' : 's'} found</p><div class="grid">${res.items.map(pcard)}</div>${pager(res, (p) => link({ page: p }))}`
      : html`<div class="empty"><div class="big">🔍</div><h3>No products match</h3><p>Try another keyword or clear the filters.</p><a class="btn btn-primary" style="margin-top:16px" href="/shop">Reset filters</a></div>`}
  </div>` };
});
const shopNav = (k, v) => { const p = new URLSearchParams(location.search); p.delete('page'); v ? p.set(k, v) : p.delete(k); go('/shop?' + p); };
changes['shop-sort'] = (el) => shopNav('sort', el.value === 'featured' ? '' : el.value);
changes['shop-max'] = (el) => shopNav('max', el.value === '10000' ? '' : el.value);
document.addEventListener('input', (e) => { if (e.target.id === 'maxRange') $('#maxLbl').textContent = 'Max ' + money(e.target.value); });

/* ============================================================ product */
const gallery = (p) => [p.image_url, ...(p.gallery || [])].filter(Boolean);
route(/^\/product\/(\d+)$/, async (m) => {
  const { product: p, related } = await api('/products/' + m[1]);
  state.products.set(p.id, p); state.pdpMax = Math.min(10, p.stock);
  const imgs = gallery(p), wished = state.wishlist.has(p.id);
  const stock = p.stock === 0 ? html`<span class="status s-cancelled">Out of stock</span>` : p.stock <= 10 ? html`<span class="status s-processing">Only ${p.stock} left — order soon</span>` : html`<span class="status s-delivered">In stock</span>`;
  return { title: `${p.name} — ShopVerse`, desc: p.description.slice(0, 155), mount: () => loadReviews(p.id), view: html`<div class="wrap page">
    <div class="crumbs"><a href="/">Home</a> / <a href="/shop?category=${encodeURIComponent(p.category)}">${p.category}</a> / ${p.name}</div>
    <div class="pdp"><div>
      ${imgs.length ? html`<div class="pimg" style="--c1:${p.color1};--c2:${p.color2}"><img id="pdpImg" src="${imgs[0]}" alt="${p.name}" referrerpolicy="no-referrer"></div>` : pimg(p)}
      ${imgs.length > 1 && html`<div class="thumbs">${imgs.map((src, i) => html`<button class="thumb ${i ? '' : 'on'}" data-act="gal" data-src="${src}" aria-label="Show photo ${i + 1}"><img src="${src}" alt="" loading="lazy" referrerpolicy="no-referrer"></button>`)}</div>`}
    </div><div>
      ${stock}<h1>${p.name}</h1><a href="#reviews" class="rate-link">${stars(p.rating, p.reviews)}</a>
      <div class="price grad-text">${money(p.price)}</div><p class="desc">${p.description}</p>
      <form id="pdpForm" novalidate>${p.options.map((d) => html`<fieldset class="opt"><legend>${d.name}</legend><div class="opts">${d.values.map((v) => html`<label class="chip-opt"><input type="radio" name="opt:${d.name}" value="${v}"><span>${v}</span></label>`)}</div></fieldset>`)}</form>
      <div class="buyrow"><div class="qty" id="pdpQty"><button data-act="pdp-dec" aria-label="Decrease">−</button><span id="pdpN">1</span><button data-act="pdp-inc" aria-label="Increase">+</button></div>
        <button class="btn btn-primary" data-act="pdp-add" data-id="${p.id}" style="flex:1;min-width:160px" ${p.stock === 0 ? 'disabled' : ''}>Add to cart</button>
        <button class="btn btn-ghost heart-btn ${wished ? 'on' : ''}" data-act="wish" data-id="${p.id}" aria-pressed="${wished}" aria-label="${wished ? 'Remove from' : 'Add to'} wishlist">${raw(ICON.heart)}</button></div>
      <div class="facts"><div class="fact"><b>🚚</b>Free over ${money(FREE_SHIP)}</div><div class="fact"><b>🔒</b>Secure payment</div><div class="fact"><b>↩️</b>7-day returns</div></div>
    </div></div>
    <section class="section" id="reviews"><div class="sec-head"><h2>Customer reviews</h2></div><div id="reviewBox"><div class="skel" style="height:140px"></div></div></section>
    ${related.length ? html`<section class="section"><div class="sec-head"><h2>You may also like</h2></div><div class="grid">${related.map(pcard)}</div></section>` : ''}
  </div>` };
});
actions.gal = (el) => { $('#pdpImg').src = el.dataset.src; $$('.thumb').forEach((t) => t.classList.toggle('on', t === el)); };
actions['pdp-inc'] = () => { const n = $('#pdpN'); n.textContent = Math.min(+n.textContent + 1, 10, state.pdpMax || 10); };
actions['pdp-dec'] = () => { const n = $('#pdpN'); n.textContent = Math.max(+n.textContent - 1, 1); };
actions['pdp-add'] = (el) => {
  const p = state.products.get(+el.dataset.id), fd = new FormData($('#pdpForm')), options = {};
  for (const d of p.options) { const v = fd.get('opt:' + d.name); if (!v) { toast(`Please choose a ${d.name.toLowerCase()}`, 'err'); $('#pdpForm').scrollIntoView({ block: 'center', behavior: 'smooth' }); return; } options[d.name] = v; }
  cartAdd(p, +$('#pdpN').textContent, options);
};

/* ---- reviews ---- */
async function loadReviews(pid) {
  const box = $('#reviewBox'); if (!box) return;
  const p = state.products.get(pid), r = await api(`/products/${pid}/reviews`).catch(() => null);
  if (!r || !$('#reviewBox')) return;
  const mine = r.items.find((x) => x.mine);
  box.innerHTML = html`<div class="rv-layout">
    <div class="rv-sum"><div class="big">${p.reviews ? p.rating.toFixed(1) : '–'}</div>${stars(p.rating, p.reviews)}<p class="hint">${p.reviews ? `${p.reviews.toLocaleString('en-IN')} ratings` : 'Be the first to review this product'}</p></div>
    <div>
      ${state.user ? (r.canReview ? html`<form class="rv-form" data-form="review" data-id="${pid}" novalidate><h4>${mine ? 'Edit your review' : 'Write a review'}</h4><div id="formErr"></div>
          <div class="starpick" id="starpick" data-v="${mine?.rating || 0}" role="radiogroup" aria-label="Your rating">${[1, 2, 3, 4, 5].map((i) => html`<button type="button" data-act="star" data-v="${i}" class="${i <= (mine?.rating || 0) ? 'on' : ''}" aria-label="${i} star${i > 1 ? 's' : ''}">★</button>`)}</div><input type="hidden" name="rating" value="${mine?.rating || ''}">
          <label class="field"><span>Title (optional)</span><input name="title" maxlength="80" value="${mine?.title || ''}"></label>
          <label class="field"><span>Your review</span><textarea name="body" rows="3" maxlength="1000" required>${mine?.body || ''}</textarea></label>
          <button class="btn btn-primary btn-sm" type="submit">${mine ? 'Update review' : 'Submit review'}</button></form>`
        : html`<p class="note">Only customers who have bought this product can review it.</p>`) : html`<p class="note"><a href="/login?next=${encodeURIComponent('/product/' + pid)}">Sign in</a> to write a review.</p>`}
      <div class="rv-list">${r.items.length ? r.items.map((x) => html`<article class="rv"><div class="rv-h"><span class="stars">${'★'.repeat(x.rating)}${'☆'.repeat(5 - x.rating)}</span><b>${x.title}</b></div><p>${x.body}</p>
        <small>${x.name} · ${fmtDay(x.created_at)} ${x.verified && html`<span class="status s-delivered">Verified purchase</span>`} ${(x.mine || state.user?.role === 'admin') && html`<button class="link-btn" data-act="review-del" data-id="${x.id}" data-pid="${pid}">Delete</button>`}</small></article>`)
        : html`<p class="hint">No written reviews yet.</p>`}</div>
    </div></div>`.s;
}
actions.star = (el) => { const v = +el.dataset.v, box = $('#starpick'); box.dataset.v = v; $$('button', box).forEach((b) => b.classList.toggle('on', +b.dataset.v <= v)); box.closest('form').elements.rating.value = v; };
actions['review-del'] = async (el) => {
  if (!confirm('Delete this review?')) return;
  try { await api('/reviews/' + el.dataset.id, { method: 'DELETE' }); toast('Review deleted'); go(location.pathname, { replace: true }); } catch (e) { toast(e.message, 'err'); }
};
forms.review = (f) => submitting(f, async () => {
  const d = formData(f); await api(`/products/${f.dataset.id}/reviews`, { method: 'POST', body: { rating: +d.rating || 0, title: d.title, body: d.body } });
  toast('Thanks for your review!'); await go(location.pathname, { replace: true });
});

/* ============================================================ auth */
let authNotice = '', authEmail = '';
route(/^\/login$/, (_m, q) => {
  if (state.user) { go(q.next || '/', { replace: true }); return null; }
  const login = state.authTab === 'login', notice = authNotice, email = authEmail; authNotice = '';
  return { title: 'Sign in — ShopVerse', view: html`<div class="auth">
    <div class="art"><span class="big">🛍️</span><h2>Welcome to <span class="grad-text">ShopVerse</span></h2><p>One secure account for faster checkout, saved addresses, order history and live delivery tracking.</p>
      <ul><li>🔐 <span>Passwords hashed with scrypt</span></li><li>🛡️ <span>HttpOnly cookies &amp; rotating session tokens</span></li><li>📦 <span>Track, return and review your orders</span></li></ul></div>
    <div class="form"><div class="card">
      <div class="tabs" role="tablist"><button class="${login ? 'on' : ''}" data-act="tab" data-tab="login" role="tab">Sign in</button><button class="${login ? '' : 'on'}" data-act="tab" data-tab="register" role="tab">Create account</button></div>
      ${notice && html`<div class="alert ok" role="status">${notice}</div>`}
      ${login ? html`<h2>Welcome back 👋</h2><p class="sub">Sign in to continue shopping.</p>
        <form data-form="login" data-next="${q.next || ''}" novalidate><div id="formErr"></div>
          <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required placeholder="you@example.com" value="${email}"></label>
          <label class="field"><span>Password</span><div class="pw"><input name="password" type="password" autocomplete="current-password" required placeholder="••••••••"><button type="button" data-act="togglepw">Show</button></div></label>
          <p class="forgot"><a href="/forgot-password">Forgot password?</a></p>
          <button class="btn btn-primary btn-block" type="submit">Sign in</button></form>
        <div class="demo">Try a demo: <button data-act="demo" data-e="demo@shopverse.dev" data-p="Demo@12345">Shopper</button><button data-act="demo" data-e="admin@shopverse.dev" data-p="Admin@12345">Admin</button></div>`
      : html`<h2>Create your account ✨</h2><p class="sub">Takes less than a minute.</p>
        <form data-form="register" novalidate><div id="formErr"></div>
          <label class="field"><span>Full name</span><input name="name" autocomplete="name" required maxlength="60" placeholder="Aarav Sharma"></label>
          <label class="field"><span>Email</span><input name="email" type="email" autocomplete="email" required placeholder="you@example.com"></label>
          <label class="field"><span>Password</span><div class="pw"><input name="password" id="regpw" type="password" autocomplete="new-password" required placeholder="${PW_HINT}"><button type="button" data-act="togglepw">Show</button></div>
            <div class="meter"><i id="meter"></i></div><div class="hint" id="meterTxt">Use 8+ characters with upper, lower and a number.</div></label>
          <button class="btn btn-primary btn-block" type="submit">Create account</button></form>`}
    </div></div></div>` };
});
actions.tab = (el) => { state.authTab = el.dataset.tab; SV.route(); };
actions.togglepw = (el) => { const i = el.previousElementSibling; i.type = i.type === 'password' ? 'text' : 'password'; el.textContent = i.type === 'password' ? 'Show' : 'Hide'; };
actions.demo = (el) => { const f = $('form[data-form=login]'); f.elements.email.value = el.dataset.e; f.elements.password.value = el.dataset.p; f.requestSubmit(); };
forms.login = (f) => submitting(f, async () => {
  const d = formData(f); if (!d.email || !d.password) throw new Error('Enter your email and password');
  await afterAuth((await api('/auth/login', { method: 'POST', body: d })).user, f.dataset.next);
});
forms.register = (f) => submitting(f, async () => {
  const d = formData(f); const res = await api('/auth/register', { method: 'POST', body: d });
  authNotice = res.message; authEmail = d.email; state.authTab = 'login'; SV.route();
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'regpw' || e.target.id === 'newpw') {
    const v = e.target.value; let s = 0;
    if (v.length >= 8) s++; if (/[a-z]/.test(v) && /[A-Z]/.test(v)) s++; if (/\d/.test(v)) s++; if (/[^A-Za-z0-9]/.test(v) || v.length >= 12) s++;
    const m = e.target.closest('.field').querySelector('.meter i'); m.style.width = s * 25 + '%'; m.style.background = ['#ef4444', '#ef4444', '#f59e0b', '#16a34a', '#12d6b0'][s];
    e.target.closest('.field').querySelector('.hint').textContent = v ? ['Too weak', 'Weak', 'Okay — add more variety', 'Strong', 'Excellent'][s] : 'Use 8+ characters with upper, lower and a number.';
  }
  if (e.target.id === 'cardNumber') e.target.value = e.target.value.replace(/\D/g, '').slice(0, 19).replace(/(.{4})/g, '$1 ').trim();
  if (e.target.id === 'cardExpiry') { let v = e.target.value.replace(/\D/g, '').slice(0, 4); if (v.length > 2) v = v.slice(0, 2) + '/' + v.slice(2); e.target.value = v; }
});
const authShell = (title, sub, body) => html`<div class="auth single"><div class="form"><div class="card"><h2>${title}</h2><p class="sub">${sub}</p>${body}</div></div></div>`;
route(/^\/forgot-password$/, () => ({ title: 'Forgot password — ShopVerse', view: authShell('Forgot your password?', "Enter your email and we'll send you a reset link.", html`<form data-form="forgot" novalidate><div id="formErr"></div><div id="doneMsg"></div>
  <label class="field"><span>Email</span><input name="email" type="email" required autocomplete="email" placeholder="you@example.com"></label>
  <button class="btn btn-primary btn-block" type="submit">Send reset link</button><p class="forgot" style="text-align:center;margin-top:14px"><a href="/login">← Back to sign in</a></p></form>`) }));
forms.forgot = (f) => submitting(f, async () => { const res = await api('/auth/forgot-password', { method: 'POST', body: formData(f) }); $('#doneMsg', f).innerHTML = html`<div class="alert ok" role="status">${res.message}</div>`.s; });
route(/^\/reset-password$/, (_m, q) => ({ title: 'Reset password — ShopVerse', view: authShell('Choose a new password', 'Pick something strong you have not used before.', q.token ? html`<form data-form="reset" data-token="${q.token}" novalidate><div id="formErr"></div>
  <label class="field"><span>New password</span><div class="pw"><input name="password" id="newpw" type="password" autocomplete="new-password" required placeholder="${PW_HINT}"><button type="button" data-act="togglepw">Show</button></div><div class="meter"><i></i></div><div class="hint">Use 8+ characters with upper, lower and a number.</div></label>
  <label class="field"><span>Confirm password</span><input name="confirm" type="password" autocomplete="new-password" required></label>
  <button class="btn btn-primary btn-block" type="submit">Update password</button></form>` : html`<div class="alert">This reset link is incomplete. <a href="/forgot-password">Request a new one</a>.</div>`) }));
forms.reset = (f) => submitting(f, async () => {
  const d = formData(f); if (d.password !== d.confirm) throw Object.assign(new Error('Passwords do not match'), { details: { confirm: 'Passwords do not match' } });
  await api('/auth/reset-password', { method: 'POST', body: { token: f.dataset.token, password: d.password } });
  authNotice = 'Password updated — sign in with your new password.'; state.authTab = 'login'; await go('/login');
});
route(/^\/verify-email$/, (_m, q) => ({ title: 'Verify email — ShopVerse', view: authShell('Verifying your email…', 'One moment please.', html`<div id="verifyMsg" class="center-note"><div class="spinner"></div></div>`),
  mount: async () => {
    const box = $('#verifyMsg'); const card = box.closest('.card');
    try { await api('/auth/verify-email', { method: 'POST', body: { token: q.token } }); card.querySelector('h2').textContent = 'Email verified ✅'; card.querySelector('.sub').textContent = 'Thanks — your address is confirmed.'; box.innerHTML = '<a class="btn btn-primary" href="/shop">Start shopping</a>';
      if (state.user) { state.user.email_verified = true; SV.renderHeader(); } }
    catch (e) { card.querySelector('h2').textContent = 'Link problem'; card.querySelector('.sub').textContent = e.message; box.innerHTML = state.user ? '<button class="btn btn-primary" data-act="resend-verify">Send a new link</button>' : '<a class="btn btn-primary" href="/login">Sign in to request a new link</a>'; }
  } }));

/* ============================================================ checkout */
let coupon = null;
const calc = () => { const sub = SV.cartSubtotal(), disc = coupon?.discount || 0, after = sub - disc, ship = after >= FREE_SHIP ? 0 : 79, tax = Math.round(after * 0.18); return { sub, disc, ship, tax, total: after + ship + tax }; };
const summaryHTML = () => { const c = calc(); return html`<h3>Order summary</h3>
  ${state.cart.map((i) => html`<div class="li">${pimg(i)}<div>${i.name}${i.variant && html`<br><small style="color:var(--muted)">${i.variant}</small>`}<br><small style="color:var(--muted)">Qty ${i.qty}</small></div><b>${money(i.price * i.qty)}</b></div>`)}
  <div class="coupon">${coupon ? html`<div class="coupon-on">🏷️ <b>${coupon.code}</b> — ${coupon.label} <button type="button" class="link-btn" data-act="coupon-remove">Remove</button></div>`
    : html`<div class="coupon-row"><input id="couponCode" placeholder="Coupon code" maxlength="20" aria-label="Coupon code" autocomplete="off"><button type="button" class="btn btn-ghost btn-sm" data-act="coupon-apply">Apply</button></div><small class="e" id="couponMsg"></small>`}</div>
  <div style="margin-top:12px"><div class="sum"><span>Subtotal</span><span>${money(c.sub)}</span></div>${c.disc ? html`<div class="sum disc"><span>Discount</span><span>−${money(c.disc)}</span></div>` : ''}<div class="sum"><span>Shipping</span><span>${c.ship ? money(c.ship) : 'FREE'}</span></div><div class="sum"><span>GST (18%)</span><span>${money(c.tax)}</span></div><div class="sum t"><span>Total</span><span>${money(c.total)}</span></div></div>
  <button class="btn btn-primary btn-block" style="margin-top:18px" type="submit">Place order • ${money(c.total)}</button>`; };
let saved = [];
route(/^\/checkout$/, async () => {
  coupon = null;
  if (!state.cart.length) return { title: 'Checkout — ShopVerse', view: html`<div class="wrap page"><div class="empty"><div class="big">🛒</div><h3>Nothing to check out</h3><p>Your cart is empty.</p><a class="btn btn-primary" style="margin-top:16px" href="/shop">Browse products</a></div></div>` };
  await syncCart(); // prices & stock are re-checked with the server before the customer pays
  if (!state.cart.length) return { title: 'Checkout — ShopVerse', view: html`<div class="wrap page"><div class="empty"><div class="big">🛒</div><h3>Your cart changed</h3><p>The items in your cart are no longer available.</p><a class="btn btn-primary" style="margin-top:16px" href="/shop">Browse products</a></div></div>` };
  saved = (await api('/account/addresses')).items;
  const def = saved.find((a) => a.is_default) || saved[0];
  const f = (k, label, extra = '', v = '') => html`<label class="field"><span>${label}</span><input name="${k}" value="${v}" ${raw(extra)}></label>`;
  return { title: 'Checkout — ShopVerse', view: html`<div class="wrap page"><h1>Secure checkout</h1>
    <form class="two" data-form="checkout" novalidate>
      <div><div class="panel" style="margin-bottom:22px"><h3>📍 Delivery address</h3><div id="formErr"></div>
        ${saved.length ? html`<div class="addr-pick">${saved.map((a) => html`<label class="addr-opt"><input type="radio" name="addr" value="${a.id}" data-act-change="co-addr" ${a.id === def.id ? 'checked' : ''}><span><b>${a.label}</b> · ${a.name}<br><small>${a.line1}, ${a.city} ${a.zip} · ${a.phone}</small></span></label>`)}
          <label class="addr-opt"><input type="radio" name="addr" value="new" data-act-change="co-addr"><span><b>＋ Use a new address</b></span></label></div>` : ''}
        <div id="newAddr" class="${saved.length ? 'hide' : ''}"><div class="row2">${f('name', 'Recipient name', 'maxlength="60" autocomplete="name"', state.user.name)}${f('phone', 'Phone', 'inputmode="tel" maxlength="15" autocomplete="tel"')}</div>
          ${f('line1', 'Street address', 'maxlength="120" autocomplete="address-line1"')}<div class="row2">${f('city', 'City', 'maxlength="60" autocomplete="address-level2"')}${f('zip', 'PIN / ZIP code', 'maxlength="10" autocomplete="postal-code"')}</div>
          <label class="check"><input type="checkbox" name="saveAddress" checked> Save this address for next time</label></div></div>
        <div class="panel"><h3>💳 Payment <span class="testbadge">TEST MODE</span></h3><div class="pay">
          ${[['upi', '📱', 'UPI'], ['card', '💳', 'Card'], ['cod', '💵', 'Cash on delivery']].map(([v, e, l]) => html`<label><input type="radio" name="payment" value="${v}" data-act-change="co-pay" ${v === 'upi' ? 'checked' : ''}><span><em>${e}</em>${l}</span></label>`)}</div>
          <div id="payUpi" class="payfields"><label class="field"><span>UPI ID</span><input name="upi" placeholder="name@bank" autocomplete="off"></label></div>
          <div id="payCard" class="payfields hide"><label class="field"><span>Card number</span><input name="cardNumber" id="cardNumber" inputmode="numeric" autocomplete="cc-number" placeholder="4242 4242 4242 4242" maxlength="23"></label>
            <div class="row2"><label class="field"><span>Expiry (MM/YY)</span><input name="cardExpiry" id="cardExpiry" inputmode="numeric" autocomplete="cc-exp" placeholder="12/30" maxlength="5"></label><label class="field"><span>CVV</span><input name="cardCvv" inputmode="numeric" autocomplete="cc-csc" maxlength="4" placeholder="123" type="password"></label></div>
            <label class="field"><span>Name on card</span><input name="cardName" autocomplete="cc-name" maxlength="60"></label></div>
          <p class="hint testnote">🧪 Demo store — <b>no real money is charged</b>. Card details are checked in memory and never stored. Try card <code>4242 4242 4242 4242</code> (any future expiry, any CVV) · <code>4000 0000 0000 0002</code> is declined · UPI <code>fail@upi</code> is declined.</p></div></div>
      <div class="panel sticky" id="summary">${summaryHTML()}</div>
    </form></div>` };
});
changes['co-addr'] = (el) => $('#newAddr').classList.toggle('hide', el.value !== 'new');
changes['co-pay'] = (el) => { $('#payUpi').classList.toggle('hide', el.value !== 'upi'); $('#payCard').classList.toggle('hide', el.value !== 'card'); };
actions['coupon-apply'] = async () => {
  const code = $('#couponCode').value.trim(); if (!code) return;
  try { const r = await api('/coupons/validate', { method: 'POST', body: { code, subtotal: SV.cartSubtotal() } }); coupon = r; $('#summary').innerHTML = summaryHTML().s; toast(`Coupon ${r.code} applied — you save ${money(r.discount)}`); }
  catch (e) { $('#couponMsg').textContent = e.message; }
};
actions['coupon-remove'] = () => { coupon = null; $('#summary').innerHTML = summaryHTML().s; };
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'couponCode') { e.preventDefault(); actions['coupon-apply'](); } });
forms.checkout = (f) => submitting(f, async () => {
  const d = formData(f), method = d.payment;
  const body = { items: state.cart.map((i) => ({ id: i.id, qty: i.qty, options: i.options || {} })), coupon: coupon?.code, payment: { method } };
  if (method === 'upi') body.payment.upi = d.upi;
  if (method === 'card') body.payment.card = { number: d.cardNumber, expiry: d.cardExpiry, cvv: d.cardCvv, name: d.cardName };
  if (d.addr && d.addr !== 'new') body.addressId = +d.addr; else { body.address = { name: d.name, phone: d.phone, line1: d.line1, city: d.city, zip: d.zip }; body.saveAddress = !!f.elements.saveAddress?.checked; }
  const { order } = await api('/orders', { method: 'POST', body });
  state.cart = []; coupon = null; saveCart(); await go(`/orders/${order.id}?new=1`);
});

/* ============================================================ orders */
const STEPS = [['placed', '🧾', 'Placed'], ['processing', '📦', 'Packed'], ['shipped', '🚚', 'Shipped'], ['delivered', '✅', 'Delivered']];
function tracker(o) {
  if (o.status === 'cancelled') return html`<div class="alert">❌ This order was cancelled${o.payment_status === 'refunded' ? ' and your payment has been refunded.' : o.payment_status === 'failed' ? ' because the payment failed.' : '.'}</div>`;
  const idx = STEPS.findIndex(([s]) => s === o.status);
  return html`<div class="track">${STEPS.map(([s, e, l], i) => html`<div class="step ${i <= idx ? 'done' : ''} ${i === idx && idx < 3 ? 'now' : ''}"><i>${e}</i>${l}</div>`)}</div>`;
}
const RETURN_TEXT = { requested: 'Return requested — waiting for review', approved: 'Return approved — keep the items ready for pickup', rejected: 'Return declined', refunded: 'Return received — refund issued' };
function orderCard(o, full) {
  const rr = o.return_request;
  return html`<article class="ocard">
    <div class="ohead"><div><a class="ono" href="/orders/${o.id}">${o.order_no}</a><div class="hint">${fmtDate(o.created_at)}</div></div>
      <div>${statusPill(o.status)} <span class="status s-${o.payment_status}">${o.payment_status}</span></div></div>
    ${tracker(o)}
    ${rr && html`<div class="rbox r-${rr.status}"><b>↩️ ${RETURN_TEXT[rr.status]}</b><br><small>Reason: ${rr.reason}${rr.admin_note ? ` · Store note: ${rr.admin_note}` : ''}</small></div>`}
    <div>${o.items.map((i) => html`<div class="li"><div class="pimg" style="--c1:#ece9ff;--c2:#ffe3ee"><span class="em">${i.emoji}</span></div><div><a href="/product/${i.product_id}">${i.name}</a>${i.variant && html`<br><small style="color:var(--muted)">${i.variant}</small>`}<br><small style="color:var(--muted)">${money(i.price)} × ${i.qty}</small></div><b>${money(i.price * i.qty)}</b></div>`)}</div>
    <div class="sum"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>${o.discount ? html`<div class="sum disc"><span>Discount (${o.coupon_code})</span><span>−${money(o.discount)}</span></div>` : ''}<div class="sum"><span>Shipping</span><span>${o.shipping ? money(o.shipping) : 'FREE'}</span></div><div class="sum"><span>GST</span><span>${money(o.tax)}</span></div><div class="sum t"><span>Total</span><span>${money(o.total)}</span></div>
    ${full && html`<p class="hint" style="margin-top:14px">💳 ${o.pay_detail || o.payment_method.toUpperCase()}${o.pay_ref && ` · Ref ${o.pay_ref}`}</p><p class="hint">📍 ${o.ship_name}, ${o.ship_line1}, ${o.ship_city} ${o.ship_zip} · ${o.ship_phone}</p>
      <ul class="tl">${[...o.events].reverse().map((e) => html`<li><b style="text-transform:capitalize">${e.status}</b> — ${e.note}<small>${fmtDate(e.created_at)}</small></li>`)}</ul>`}
    <div class="oact">${!full && html`<a class="btn btn-ghost btn-sm" href="/orders/${o.id}">Track details</a>`}<a class="btn btn-ghost btn-sm" href="/invoice/${o.id}">🧾 Invoice</a>
      ${['placed', 'processing'].includes(o.status) && html`<button class="btn btn-danger btn-sm" data-act="cancel" data-id="${o.id}">Cancel order</button>`}
      ${o.return_eligible && html`<button class="btn btn-ghost btn-sm" data-act="return-open" data-id="${o.id}" data-no="${o.order_no}">↩️ Return items</button>`}</div></article>`;
}
route(/^\/orders$/, async () => { const { items } = await api('/orders'); return { title: 'My orders — ShopVerse', view: html`<div class="wrap page"><h1>My orders</h1>${items.length ? items.map((o) => orderCard(o, false))
  : html`<div class="empty"><div class="big">📦</div><h3>No orders yet</h3><p>When you place an order it will appear here.</p><a class="btn btn-primary" style="margin-top:16px" href="/shop">Start shopping</a></div>`}</div>` }; }, 'user');
route(/^\/orders\/(\d+)$/, async (m, q) => { const { order } = await api('/orders/' + m[1]);
  return { title: order.order_no + ' — ShopVerse', confetti: !!q.new, view: html`<div class="wrap page"><div class="crumbs"><a href="/orders">← All orders</a></div>
    ${q.new && html`<div class="panel success" style="margin-bottom:22px"><div class="tick">✓</div><h2>Thank you! Your order is confirmed 🎉</h2><p style="color:var(--muted);margin-top:6px">We emailed the confirmation for <b class="ono">${order.order_no}</b> to ${state.user.email}.</p></div>`}
    ${orderCard(order, true)}</div>` }; }, 'user');
actions.cancel = async (el) => {
  if (!confirm('Cancel this order? Your items return to stock and any payment is refunded.')) return;
  try { await api(`/orders/${el.dataset.id}/cancel`, { method: 'POST' }); toast('Order cancelled'); SV.route(); } catch (e) { toast(e.message, 'err'); }
};
actions['return-open'] = (el) => openModal(html`<h3>Return items from ${el.dataset.no}</h3><p class="hint" style="margin-bottom:14px">Returns are accepted within 7 days of delivery. Once we receive the items your payment is refunded.</p>
  <form data-form="return" data-id="${el.dataset.id}" novalidate><div id="formErr"></div><label class="field"><span>Why are you returning this order?</span><textarea name="reason" rows="3" maxlength="300" required></textarea></label>
  <div class="mact"><button type="button" class="btn btn-ghost" data-act="modal-close">Cancel</button><button class="btn btn-primary" type="submit">Request return</button></div></form>`);
forms.return = (f) => submitting(f, async () => { await api(`/orders/${f.dataset.id}/return`, { method: 'POST', body: formData(f) }); closeModal(); toast('Return requested — we will email you'); SV.route(); });

/* ---- printable invoice ---- */
route(/^\/invoice\/(\d+)$/, async (m) => { const { order: o } = await api('/orders/' + m[1]);
  return { title: `Invoice ${o.order_no} — ShopVerse`, view: html`<div class="wrap page invoice-wrap"><div class="noprint inv-bar"><a href="/orders/${o.id}">← Back to order</a><button class="btn btn-primary btn-sm" data-act="print">🖨️ Print / Save as PDF</button></div>
    <article class="invoice"><header><div><div class="logo"><i>🛍️</i>ShopVerse</div><small>ShopVerse Demo Store · demo@shopverse.example</small></div><div class="r"><h2>INVOICE</h2><div class="ono">${o.order_no}</div><small>${fmtDate(o.created_at)}</small></div></header>
      <div class="inv-grid"><div><h5>Billed &amp; shipped to</h5><p>${o.ship_name}<br>${o.ship_line1}<br>${o.ship_city} ${o.ship_zip}<br>${o.ship_phone}</p></div><div><h5>Payment</h5><p>${o.pay_detail || o.payment_method.toUpperCase()}<br>Status: <b>${o.payment_status}</b>${o.pay_ref && html`<br>Ref: ${o.pay_ref}`}</p></div><div><h5>Order status</h5><p style="text-transform:capitalize">${o.status}</p></div></div>
      <table class="tbl"><thead><tr><th>Item</th><th class="r">Price</th><th class="r">Qty</th><th class="r">Amount</th></tr></thead><tbody>${o.items.map((i) => html`<tr><td>${i.name}${i.variant && html`<br><small>${i.variant}</small>`}</td><td class="r">${money(i.price)}</td><td class="r">${i.qty}</td><td class="r">${money(i.price * i.qty)}</td></tr>`)}</tbody></table>
      <div class="inv-tot"><div class="sum"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>${o.discount ? html`<div class="sum"><span>Discount (${o.coupon_code})</span><span>−${money(o.discount)}</span></div>` : ''}<div class="sum"><span>Shipping</span><span>${o.shipping ? money(o.shipping) : 'FREE'}</span></div><div class="sum"><span>GST (18%)</span><span>${money(o.tax)}</span></div><div class="sum t"><span>Total</span><span>${money(o.total)}</span></div></div>
      <footer>Demo invoice generated by a learning project — not a valid tax invoice.</footer></article></div>` }; }, 'user');
actions.print = () => window.print();

/* ============================================================ wishlist */
route(/^\/wishlist$/, async () => { const { items } = await api('/wishlist'); return { title: 'My wishlist — ShopVerse', view: html`<div class="wrap page"><h1>My wishlist ❤️</h1>${items.length ? html`<div class="grid">${items.map(pcard)}</div>`
  : html`<div class="empty"><div class="big">💝</div><h3>Nothing saved yet</h3><p>Tap the heart on any product to save it here.</p><a class="btn btn-primary" style="margin-top:16px" href="/shop">Discover products</a></div>`}</div>` }; }, 'user');

/* ============================================================ profile & addresses */
const addrForm = (a = {}) => html`<h3>${a.id ? 'Edit address' : 'Add address'}</h3><form data-form="address" data-id="${a.id || ''}" novalidate><div id="formErr"></div>
  <div class="row2"><label class="field"><span>Label</span><input name="label" value="${a.label || 'Home'}" maxlength="20"></label><label class="field"><span>Recipient name</span><input name="name" value="${a.name || state.user.name}" maxlength="60"></label></div>
  <div class="row2"><label class="field"><span>Phone</span><input name="phone" value="${a.phone || ''}" maxlength="15"></label><label class="field"><span>PIN / ZIP</span><input name="zip" value="${a.zip || ''}" maxlength="10"></label></div>
  <label class="field"><span>Street address</span><input name="line1" value="${a.line1 || ''}" maxlength="120"></label><label class="field"><span>City</span><input name="city" value="${a.city || ''}" maxlength="60"></label>
  <label class="check"><input type="checkbox" name="is_default" ${a.is_default ? 'checked' : ''}> Make this my default address</label>
  <div class="mact"><button type="button" class="btn btn-ghost" data-act="modal-close">Cancel</button><button class="btn btn-primary" type="submit">Save address</button></div></form>`;
let myAddrs = [];
route(/^\/profile$/, async (_m, q) => {
  myAddrs = (await api('/account/addresses')).items; const u = state.user;
  return { title: 'My profile — ShopVerse', view: html`<div class="wrap page"><h1>My profile</h1>
    ${u.must_change_password && html`<div class="alert warn" role="alert"><b>Action required:</b> you are signed in with the default password. Choose a new password below before using the admin console.</div>`}
    <div class="prof">
      <section class="panel"><h3>👤 Account</h3><form data-form="profile" novalidate><div id="formErr"></div><label class="field"><span>Full name</span><input name="name" value="${u.name}" maxlength="60"></label>
        <label class="field"><span>Email</span><input value="${u.email}" disabled></label>
        <p class="hint" style="margin-bottom:14px">${u.email_verified ? html`<span class="status s-delivered">Email verified</span>` : html`<span class="status s-processing">Not verified</span> <button type="button" class="link-btn" data-act="resend-verify">Resend verification email</button>`}</p>
        <button class="btn btn-primary btn-sm" type="submit">Save changes</button></form></section>
      <section class="panel"><h3>🔐 Change password</h3><form data-form="password" novalidate><div id="formErr"></div>
        <label class="field"><span>Current password</span><input name="current" type="password" autocomplete="current-password"></label>
        <label class="field"><span>New password</span><input name="next" id="newpw" type="password" autocomplete="new-password" placeholder="${PW_HINT}"><div class="meter"><i></i></div><div class="hint">Use 8+ characters with upper, lower and a number.</div></label>
        <label class="field"><span>Confirm new password</span><input name="confirm" type="password" autocomplete="new-password"></label>
        <button class="btn btn-primary btn-sm" type="submit">Update password</button><p class="hint" style="margin-top:10px">Changing your password signs you out on other devices.</p></form></section>
      <section class="panel wide"><div class="ph" style="margin-bottom:14px"><h3 style="margin:0">📍 Saved addresses</h3><button class="btn btn-ghost btn-sm" data-act="addr-new">＋ Add address</button></div>
        ${myAddrs.length ? html`<div class="addr-grid">${myAddrs.map((a) => html`<div class="addr-card ${a.is_default ? 'def' : ''}"><b>${a.label}</b> ${a.is_default && html`<span class="status s-delivered">Default</span>`}<p>${a.name}<br>${a.line1}<br>${a.city} ${a.zip}<br>${a.phone}</p>
          <div class="act"><button data-act="addr-edit" data-id="${a.id}">Edit</button>${!a.is_default && html`<button data-act="addr-default" data-id="${a.id}">Make default</button>`}<button class="d" data-act="addr-del" data-id="${a.id}">Delete</button></div></div>`)}</div>` : html`<p class="hint">No saved addresses yet. Add one to check out faster.</p>`}</section>
    </div></div>` };
}, 'user');
forms.profile = (f) => submitting(f, async () => { state.user = (await api('/account', { method: 'PATCH', body: formData(f) })).user; SV.renderHeader(); toast('Profile updated'); });
forms.password = (f) => submitting(f, async () => {
  const d = formData(f); if (d.next !== d.confirm) throw Object.assign(new Error('Passwords do not match'), { details: { confirm: 'Passwords do not match' } });
  const wasForced = state.user.must_change_password;
  state.user = (await api('/account/password', { method: 'POST', body: { current: d.current, next: d.next } })).user;
  toast('Password updated'); await go(wasForced && state.user.role === 'admin' ? '/admin' : '/profile');
});
actions['addr-new'] = () => openModal(addrForm());
actions['addr-edit'] = (el) => openModal(addrForm(myAddrs.find((a) => a.id === +el.dataset.id)));
actions['addr-default'] = async (el) => { const a = myAddrs.find((x) => x.id === +el.dataset.id); try { await api('/account/addresses/' + a.id, { method: 'PUT', body: { ...a, is_default: true } }); SV.route(); } catch (e) { toast(e.message, 'err'); } };
actions['addr-del'] = async (el) => { if (!confirm('Delete this address?')) return; try { await api('/account/addresses/' + el.dataset.id, { method: 'DELETE' }); toast('Address deleted'); SV.route(); } catch (e) { toast(e.message, 'err'); } };
forms.address = (f) => submitting(f, async () => {
  const d = formData(f), id = f.dataset.id; const body = { ...d, is_default: !!f.elements.is_default.checked };
  await api('/account/addresses' + (id ? '/' + id : ''), { method: id ? 'PUT' : 'POST', body }); closeModal(); toast('Address saved'); SV.route();
});

/* ============================================================ static pages */
const doc = (title, body) => ({ title: `${title} — ShopVerse`, view: html`<div class="wrap page doc"><h1>${title}</h1>${body}</div>` });
route(/^\/terms$/, () => doc('Terms of Service', html`<p class="hint">Last updated: December 2026 · Demo store for learning purposes.</p>
  <h3>1. About this store</h3><p>ShopVerse is a demonstration e-commerce project. Products, prices and orders are examples and no real goods are shipped or money collected.</p>
  <h3>2. Accounts</h3><p>You are responsible for keeping your password secret. Provide accurate details and tell us if you suspect unauthorised use of your account.</p>
  <h3>3. Orders &amp; pricing</h3><p>Prices are shown in Indian rupees and include no tax until checkout, where 18% GST and shipping are added. We may cancel orders affected by pricing errors or stock problems and refund any payment.</p>
  <h3>4. Returns &amp; refunds</h3><p>Delivered orders can be returned within 7 days. Once approved and received, the payment is refunded to the original method.</p>
  <h3>5. Reviews</h3><p>Only customers who bought a product may review it. Reviews must be honest and respectful; we may remove content that is abusive or misleading.</p>
  <h3>6. Changes</h3><p>We may update these terms from time to time. Continued use of the store means you accept the updated terms.</p>`));
route(/^\/privacy$/, () => doc('Privacy Policy', html`<p class="hint">Last updated: December 2026</p>
  <h3>What we collect</h3><p>Your name, email, delivery addresses, order history and wishlist. Passwords are stored only as salted scrypt hashes — we cannot read them.</p>
  <h3>Payments</h3><p>Card numbers and CVV are never stored. Only the card brand and last four digits are kept on your order for reference.</p>
  <h3>Cookies</h3><p>We use two essential, HttpOnly cookies to keep you signed in. We do not use advertising or tracking cookies. Your cart is saved in your browser's local storage.</p>
  <h3>Email</h3><p>We send account emails (verification, password reset) and order updates only.</p>
  <h3>Your choices</h3><p>You can edit or delete saved addresses in your profile at any time. Contact us to delete your account.</p>`));
route(/^\/help$/, () => doc('Help & Contact', html`<div class="faq">
  <details open><summary>How do I track my order?</summary><p>Sign in and open <a href="/orders">My Orders</a>. Each order shows a live tracking bar and a timeline of updates.</p></details>
  <details><summary>Can I cancel an order?</summary><p>Yes — until it ships. Open the order and choose “Cancel order”. Paid orders are refunded.</p></details>
  <details><summary>How do returns work?</summary><p>Within 7 days of delivery open the order and choose “Return items”. We review it, collect the items and refund your payment.</p></details>
  <details><summary>I forgot my password</summary><p>Use <a href="/forgot-password">Forgot password</a> and follow the emailed link.</p></details>
  <details><summary>Which coupons are available?</summary><p>Try <b>WELCOME10</b> (10% off orders above ₹500, once per customer) and <b>FLAT200</b> (₹200 off orders above ₹2,000).</p></details>
  <details><summary>Is the payment real?</summary><p>No. Payments run in test mode and no money moves.</p></details></div>
  <h3>Contact us</h3><p>Email <b>support@shopverse.example</b> — we reply within one working day (demo address).</p>`));
})();
