/* ShopVerse admin console. Every route here is access 'admin' (enforced again by the server). */
(() => {
'use strict';
const { $, $$, html, raw, money, fmtDate, state, api, toast, go, pimg, statusPill, pager, openModal, closeModal, formData, submitting, actions, forms, changes, ROUTES } = SV;
const qs = (o) => new URLSearchParams(Object.entries(o).filter(([, v]) => v !== '' && v != null)).toString();
const TABS = [['/admin', '📊', 'Overview'], ['/admin/products', '🛍️', 'Products'], ['/admin/orders', '🧾', 'Orders'], ['/admin/returns', '↩️', 'Returns'], ['/admin/coupons', '🏷️', 'Coupons'], ['/admin/users', '👥', 'Users'], ['/admin/emails', '✉️', 'Emails']];
const shell = (path, title, body, head = '') => html`<div class="wrap page"><div class="ph"><h1>Admin console</h1>${head}</div>
  <nav class="atabs" aria-label="Admin sections">${TABS.map(([p, e, l]) => html`<a href="${p}" class="${p === path ? 'on' : ''}" ${p === path ? 'aria-current=page' : ''}>${e} ${l}</a>`)}</nav>${body}</div>`;
const route = (re, path, title, fn) => ROUTES.push([re, async (m, q) => { const r = await fn(q, m); return { title: `${title} — Admin — ShopVerse`, view: shell(path, title, r.body, r.head), mount: r.mount }; }, 'admin']);
const filterBar = (action, q, fields, extra = '') => html`<form class="fbar" data-form="afilter" data-path="${action}" role="search">${fields.map((f) => f.type === 'select'
  ? html`<select name="${f.name}" aria-label="${f.label}" data-act-change="afilter-auto"><option value="">${f.label}</option>${f.options.map(([v, l]) => html`<option value="${v}" ${q[f.name] === v ? 'selected' : ''}>${l}</option>`)}</select>`
  : html`<input name="${f.name}" type="search" placeholder="${f.label}" aria-label="${f.label}" value="${q[f.name] || ''}" maxlength="60">`)}<button class="btn btn-ghost btn-sm" type="submit">Filter</button>${extra}</form>`;
forms.afilter = (f) => go(f.dataset.path + '?' + qs(formData(f)));
changes['afilter-auto'] = (el) => el.closest('form').requestSubmit();
const empty = (t) => html`<p class="hint" style="padding:22px;text-align:center">${t}</p>`;
const fail = (e) => toast(e.message, 'err');

/* ---------------------------------------------------------- overview */
route(/^\/admin$/, '/admin', 'Overview', async () => {
  const s = await api('/admin/stats'), max = Math.max(...s.days.map((d) => d.revenue), 1);
  const kpi = [['💰', 'Revenue', money(s.revenue)], ['🧾', 'Orders', s.orders], ['👥', 'Customers', s.customers], ['🛍️', 'Active products', s.products], ['↩️', 'Open returns', s.pendingReturns]];
  return { body: html`<div class="kpis">${kpi.map(([e, l, v]) => html`<div class="kpi"><i>${e}</i><span>${l}</span><b>${v}</b></div>`)}</div>
    <div class="agrid"><section class="panel"><h3>Revenue — last 7 days</h3><div class="bars" role="img" aria-label="Revenue per day">${s.days.map((d) => html`<div class="bar-col" title="${d.date}: ${money(d.revenue)} · ${d.orders} orders"><i style="height:${Math.max(d.revenue / max * 100, 3)}%"></i><small>${d.date.slice(5)}</small></div>`)}</div></section>
      <section class="panel"><h3>Orders by status</h3>${s.byStatus.length ? s.byStatus.map((b) => html`<div class="sum"><span>${statusPill(b.status)}</span><span>${b.count}</span></div>`) : empty('No orders yet')}</section>
      <section class="panel"><h3>Top sellers</h3>${s.topProducts.length ? s.topProducts.map((p) => html`<div class="sum"><span>${p.emoji} ${p.name}</span><span>${p.sold} sold · ${money(p.revenue)}</span></div>`) : empty('No sales yet')}</section>
      <section class="panel"><h3>Low stock</h3>${s.lowStock.length ? s.lowStock.map((p) => html`<div class="sum"><span>${p.emoji} ${p.name}</span><span class="status ${p.stock === 0 ? 's-cancelled' : 's-processing'}">${p.stock} left</span></div>`) : empty('All stocked up 🎉')}</section>
      <section class="panel wide"><h3>Recent activity</h3>${s.activity.map((a) => html`<div class="sum"><span><b>${a.action}</b> ${a.detail} <small style="color:var(--muted)">by ${a.name || 'system'}</small></span><span>${fmtDate(a.created_at)}</span></div>`)}</section></div>` };
});

/* ---------------------------------------------------------- products */
let pform = { image_url: '', gallery: [] }, adminProducts = new Map();
route(/^\/admin\/products$/, '/admin/products', 'Products', async (q) => {
  const res = await api('/admin/products?' + qs({ q: q.q, category: q.category, state: q.state, page: q.page }));
  adminProducts = new Map(res.items.map((p) => [p.id, p]));
  const link = (page) => '/admin/products?' + qs({ ...q, page });
  return { head: html`<button class="btn btn-primary btn-sm" data-act="prod-edit">＋ New product</button>`, body: html`
    ${filterBar('/admin/products', q, [{ name: 'q', label: 'Search name or category' }, { type: 'select', name: 'category', label: 'All categories', options: res.categories.map((c) => [c, c]) }, { type: 'select', name: 'state', label: 'Any state', options: [['active', 'Active'], ['archived', 'Archived'], ['low', 'Low stock']] }])}
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Product</th><th>Category</th><th class="r">Price</th><th class="r">Stock</th><th>State</th><th></th></tr></thead><tbody>
    ${res.items.map((p) => html`<tr><td><div class="cellp">${pimg(p)}<b>${p.name}</b></div></td><td>${p.category}</td><td class="r">${money(p.price)}</td><td class="r">${p.stock}</td><td>${p.active ? html`<span class="status s-delivered">Active</span>` : html`<span class="status s-cancelled">Archived</span>`}</td>
      <td class="r"><button class="btn btn-ghost btn-sm" data-act="prod-edit" data-id="${p.id}">Edit</button> ${p.active && html`<button class="btn btn-danger btn-sm" data-act="prod-archive" data-id="${p.id}">Archive</button>`}</td></tr>`)}</tbody></table>${res.items.length ? '' : empty('No products match')}</div>
    <p class="hint">${res.total} product${res.total === 1 ? '' : 's'}</p>${pager(res, link)}` };
});
const optText = (o) => (o || []).map((d) => `${d.name}: ${d.values.join(', ')}`).join('; ');
const parseOpts = (t) => t.split(';').map((s) => s.trim()).filter(Boolean).map((s) => { const i = s.indexOf(':'); return { name: s.slice(0, i).trim(), values: s.slice(i + 1).split(',').map((v) => v.trim()).filter(Boolean) }; }).filter((d) => d.name && d.values.length);
const photoMgr = () => html`<div class="photos">${[pform.image_url, ...pform.gallery].filter(Boolean).map((src, i) => html`<div class="ph-item ${i ? '' : 'main'}"><img src="${src}" alt=""><span>${i ? '' : 'Main'}</span>${i ? html`<button type="button" data-act="photo-main" data-i="${i - 1}" title="Make main">★</button>` : ''}<button type="button" class="d" data-act="photo-del" data-i="${i - 1}" aria-label="Remove photo">✕</button></div>`)}
  <label class="ph-add">＋ Upload<input type="file" accept="image/jpeg,image/png,image/webp" data-act-change="photo-upload" multiple hidden></label></div>`;
const redrawPhotos = () => { $('#photoBox').innerHTML = photoMgr().s; };
actions['prod-edit'] = (el) => {
  const p = el.dataset.id ? adminProducts.get(+el.dataset.id) : { name: '', category: '', price: '', stock: '', emoji: '🛍️', color1: '#6c4cf5', color2: '#4cc9f0', description: '', featured: 0, active: 1, options: [], gallery: [] };
  pform = { image_url: p.image_url || '', gallery: [...(p.gallery || [])] };
  const f = (k, l, type = 'text', extra = '') => html`<label class="field"><span>${l}</span><input name="${k}" type="${type}" value="${p[k] ?? ''}" ${raw(extra)}></label>`;
  openModal(html`<h3>${p.id ? 'Edit product' : 'New product'}</h3><form data-form="product" data-id="${p.id || ''}" novalidate><div id="formErr"></div>
    ${f('name', 'Name', 'text', 'maxlength="80"')}<div class="row2">${f('category', 'Category', 'text', 'maxlength="30"')}${f('emoji', 'Emoji (fallback icon)', 'text', 'maxlength="8"')}</div>
    <div class="row2">${f('price', 'Price (₹)', 'number', 'min="1"')}${f('stock', 'Stock', 'number', 'min="0"')}</div>
    <div class="row2">${f('color1', 'Colour 1', 'color')}${f('color2', 'Colour 2', 'color')}</div>
    <label class="field"><span>Description</span><textarea name="description" rows="3" maxlength="1000">${p.description}</textarea></label>
    <div class="field"><span>Photos (first is the main photo)</span><div id="photoBox">${photoMgr()}</div></div>
    <label class="field"><span>Options (optional) — e.g. <code>Size: S, M, L; Colour: Red, Blue</code></span><input name="options" value="${optText(p.options)}" maxlength="300"></label>
    <label class="check"><input type="checkbox" name="featured" ${p.featured ? 'checked' : ''}> Featured on home page</label>
    <label class="check"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Visible in store</label>
    <div class="mact"><button type="button" class="btn btn-ghost" data-act="modal-close">Cancel</button><button class="btn btn-primary" type="submit">Save product</button></div></form>`, { wide: true });
};
changes['photo-upload'] = async (el) => {
  for (const file of el.files) {
    if (pform.gallery.length >= 5 && pform.image_url) { toast('Maximum 6 photos', 'err'); break; }
    if (file.size > 3 * 1024 * 1024) { toast(`${file.name} is larger than 3 MB`, 'err'); continue; }
    try { const { url } = await api('/admin/upload', { method: 'POST', body: file }); if (!pform.image_url) pform.image_url = url; else pform.gallery.push(url); redrawPhotos(); } catch (e) { fail(e); }
  }
};
actions['photo-del'] = (el) => { const i = +el.dataset.i; if (i < 0) { pform.image_url = pform.gallery.shift() || ''; } else pform.gallery.splice(i, 1); redrawPhotos(); };
actions['photo-main'] = (el) => { const i = +el.dataset.i, old = pform.image_url; pform.image_url = pform.gallery[i]; pform.gallery.splice(i, 1); if (old) pform.gallery.unshift(old); redrawPhotos(); };
forms.product = (f) => submitting(f, async () => {
  const d = formData(f), id = f.dataset.id;
  const body = { name: d.name, category: d.category, emoji: d.emoji, price: +d.price, stock: +d.stock, color1: d.color1, color2: d.color2, description: d.description, image_url: pform.image_url || null, gallery: pform.gallery, options: parseOpts(d.options || ''), featured: !!f.elements.featured.checked, active: !!f.elements.active.checked };
  if (!d.price || !d.stock && d.stock !== '0') throw Object.assign(new Error('Please fix the highlighted fields'), { details: { price: !d.price ? 'Price is required' : undefined, stock: d.stock === '' ? 'Stock is required' : undefined } });
  await api('/admin/products' + (id ? '/' + id : ''), { method: id ? 'PUT' : 'POST', body });
  closeModal(); toast('Product saved'); SV.route();
});
actions['prod-archive'] = async (el) => { if (!confirm('Archive this product? It disappears from the store but order history is kept.')) return; try { await api('/admin/products/' + el.dataset.id, { method: 'DELETE' }); toast('Product archived'); SV.route(); } catch (e) { fail(e); } };

/* ---------------------------------------------------------- orders */
const ORDER_STATUS = ['placed', 'processing', 'shipped', 'delivered', 'cancelled'];
const NEXT = { placed: ['processing', 'cancelled'], processing: ['shipped', 'cancelled'], shipped: ['delivered'], delivered: [], cancelled: [] };
let adminOrders = new Map();
route(/^\/admin\/orders$/, '/admin/orders', 'Orders', async (q) => {
  const res = await api('/admin/orders?' + qs({ q: q.q, status: q.status, page: q.page }));
  adminOrders = new Map(res.items.map((o) => [o.id, o]));
  const link = (page) => '/admin/orders?' + qs({ ...q, page });
  return { head: html`<a class="btn btn-ghost btn-sm" href="/api/admin/orders.csv?${qs({ q: q.q, status: q.status })}" download>⬇ Export CSV</a>`, body: html`
    ${filterBar('/admin/orders', q, [{ name: 'q', label: 'Order no, name or email' }, { type: 'select', name: 'status', label: 'Any status', options: ORDER_STATUS.map((s) => [s, s]) }])}
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Order</th><th>Customer</th><th>Date</th><th class="r">Total</th><th>Payment</th><th>Status</th><th></th></tr></thead><tbody>
    ${res.items.map((o) => html`<tr><td><b class="ono">${o.order_no}</b></td><td>${o.customer}<br><small style="color:var(--muted)">${o.email}</small></td><td>${fmtDate(o.created_at)}</td><td class="r">${money(o.total)}</td><td><span class="status s-${o.payment_status}">${o.payment_status}</span></td><td>${statusPill(o.status)}</td>
      <td class="r"><button class="btn btn-ghost btn-sm" data-act="order-open" data-id="${o.id}">Details</button></td></tr>`)}</tbody></table>${res.items.length ? '' : empty('No orders match')}</div>
    <p class="hint">${res.total} order${res.total === 1 ? '' : 's'}</p>${pager(res, link)}` };
});
actions['order-open'] = (el) => {
  const o = adminOrders.get(+el.dataset.id), next = NEXT[o.status];
  openModal(html`<h3>${o.order_no} ${statusPill(o.status)}</h3><p class="hint">${o.customer} · ${o.email} · ${fmtDate(o.created_at)}</p>
    ${o.items.map((i) => html`<div class="sum"><span>${i.emoji} ${i.name}${i.variant && ` (${i.variant})`} × ${i.qty}</span><span>${money(i.price * i.qty)}</span></div>`)}
    <div class="sum"><span>Subtotal</span><span>${money(o.subtotal)}</span></div>${o.discount ? html`<div class="sum disc"><span>Discount (${o.coupon_code})</span><span>−${money(o.discount)}</span></div>` : ''}<div class="sum"><span>Shipping + GST</span><span>${money(o.shipping + o.tax)}</span></div><div class="sum t"><span>Total</span><span>${money(o.total)}</span></div>
    <p class="hint" style="margin-top:12px">💳 ${o.pay_detail || o.payment_method.toUpperCase()} — <b>${o.payment_status}</b>${o.pay_ref && ` · ${o.pay_ref}`}</p>
    <p class="hint">📍 ${o.ship_name}, ${o.ship_line1}, ${o.ship_city} ${o.ship_zip} · ${o.ship_phone}</p>
    ${o.return_request && html`<div class="rbox r-${o.return_request.status}"><b>↩️ Return ${o.return_request.status}</b> — ${o.return_request.reason}</div>`}
    <ul class="tl">${[...o.events].reverse().map((e) => html`<li><b style="text-transform:capitalize">${e.status}</b> — ${e.note}<small>${fmtDate(e.created_at)}</small></li>`)}</ul>
    <div class="mact">${next.length ? html`<select id="newStatus" aria-label="Change status">${next.map((s) => html`<option value="${s}">${s}</option>`)}</select><button class="btn btn-primary" data-act="order-status" data-id="${o.id}">Update status</button>` : ''}<button class="btn btn-ghost" data-act="modal-close">Close</button></div>`, { wide: true });
};
actions['order-status'] = async (el) => {
  const s = $('#newStatus').value; if (s === 'cancelled' && !confirm('Cancel this order? Stock is restored and paid orders are refunded.')) return;
  try { await api('/admin/orders/' + el.dataset.id, { method: 'PATCH', body: { status: s } }); closeModal(); toast('Order updated'); SV.route(); } catch (e) { fail(e); }
};

/* ---------------------------------------------------------- returns */
let adminReturns = new Map();
route(/^\/admin\/returns$/, '/admin/returns', 'Returns', async (q) => {
  const res = await api('/admin/returns?' + qs({ status: q.status, page: q.page }));
  adminReturns = new Map(res.items.map((r) => [r.id, r]));
  const link = (page) => '/admin/returns?' + qs({ ...q, page });
  const acts = { requested: [['approved', 'Approve', 'btn-primary'], ['rejected', 'Reject', 'btn-danger']], approved: [['refunded', 'Mark received & refund', 'btn-primary']], rejected: [], refunded: [] };
  return { body: html`${filterBar('/admin/returns', q, [{ type: 'select', name: 'status', label: 'Any status', options: ['requested', 'approved', 'rejected', 'refunded'].map((s) => [s, s]) }])}
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Order</th><th>Customer</th><th>Reason</th><th class="r">Amount</th><th>Status</th><th></th></tr></thead><tbody>
    ${res.items.map((r) => html`<tr><td><b class="ono">${r.order_no}</b><br><small style="color:var(--muted)">${fmtDate(r.created_at)}</small></td><td>${r.customer}<br><small style="color:var(--muted)">${r.email}</small></td><td style="max-width:260px">${r.reason}${r.admin_note && html`<br><small style="color:var(--muted)">Note: ${r.admin_note}</small>`}</td><td class="r">${money(r.total)}</td><td><span class="status s-${r.status}">${r.status}</span></td>
      <td class="r">${acts[r.status].map(([s, l, c]) => html`<button class="btn ${c} btn-sm" data-act="return-set" data-id="${r.id}" data-s="${s}">${l}</button> `)}</td></tr>`)}</tbody></table>${res.items.length ? '' : empty('No return requests')}</div>${pager(res, link)}` };
});
actions['return-set'] = (el) => {
  const s = el.dataset.s, id = el.dataset.id;
  openModal(html`<h3>${s === 'refunded' ? 'Refund this return' : s === 'approved' ? 'Approve return' : 'Reject return'}</h3>
    ${s === 'refunded' ? html`<p class="hint" style="margin-bottom:12px">Confirms the items were received, marks the payment as refunded and restocks the products.</p>` : ''}
    <form data-form="return-set" data-id="${id}" data-s="${s}" novalidate><div id="formErr"></div><label class="field"><span>Note to customer (optional)</span><textarea name="note" rows="3" maxlength="300"></textarea></label>
    <div class="mact"><button type="button" class="btn btn-ghost" data-act="modal-close">Cancel</button><button class="btn btn-primary" type="submit">Confirm</button></div></form>`);
};
forms['return-set'] = (f) => submitting(f, async () => { await api('/admin/returns/' + f.dataset.id, { method: 'PATCH', body: { status: f.dataset.s, note: formData(f).note } }); closeModal(); toast('Return updated'); SV.route(); });

/* ---------------------------------------------------------- coupons */
let coupons = new Map();
route(/^\/admin\/coupons$/, '/admin/coupons', 'Coupons', async () => {
  const { items } = await api('/admin/coupons'); coupons = new Map(items.map((c) => [c.id, c]));
  return { head: html`<button class="btn btn-primary btn-sm" data-act="coupon-edit">＋ New coupon</button>`, body: html`<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Code</th><th>Discount</th><th class="r">Min order</th><th>Limits</th><th>Expires</th><th>Status</th><th></th></tr></thead><tbody>
    ${items.map((c) => html`<tr><td><b class="ono">${c.code}</b></td><td>${c.type === 'percent' ? c.value + '%' : money(c.value)}${c.type === 'percent' && c.max_discount ? html` <small>(max ${money(c.max_discount)})</small>` : ''}</td><td class="r">${money(c.min_order)}</td><td><small>${c.usage_limit ? `${c.usage_limit} total` : 'Unlimited'} · ${c.per_user_limit}/customer</small></td><td>${c.expires_at || '—'}</td><td>${c.active ? html`<span class="status s-delivered">Active</span>` : html`<span class="status s-cancelled">Off</span>`}</td>
      <td class="r"><button class="btn btn-ghost btn-sm" data-act="coupon-edit" data-id="${c.id}">Edit</button> <button class="btn btn-danger btn-sm" data-act="coupon-del" data-id="${c.id}">Delete</button></td></tr>`)}</tbody></table>${items.length ? '' : empty('No coupons yet')}</div>` };
});
actions['coupon-edit'] = (el) => {
  const c = el.dataset.id ? coupons.get(+el.dataset.id) : { code: '', type: 'percent', value: 10, min_order: 0, max_discount: 0, usage_limit: 0, per_user_limit: 1, expires_at: '', active: 1 };
  const n = (k, l, extra = '') => html`<label class="field"><span>${l}</span><input name="${k}" type="number" min="0" value="${c[k] ?? 0}" ${raw(extra)}></label>`;
  openModal(html`<h3>${c.id ? 'Edit coupon' : 'New coupon'}</h3><form data-form="coupon" data-id="${c.id || ''}" novalidate><div id="formErr"></div>
    <div class="row2"><label class="field"><span>Code</span><input name="code" value="${c.code}" maxlength="20" style="text-transform:uppercase"></label>
    <label class="field"><span>Type</span><select name="type"><option value="percent" ${c.type === 'percent' ? 'selected' : ''}>Percent off</option><option value="flat" ${c.type === 'flat' ? 'selected' : ''}>Flat ₹ off</option></select></label></div>
    <div class="row2">${n('value', 'Value (% or ₹)')}${n('min_order', 'Minimum order (₹)')}</div><div class="row2">${n('max_discount', 'Max discount ₹ (0 = none)')}${n('usage_limit', 'Total uses (0 = unlimited)')}</div>
    <div class="row2">${n('per_user_limit', 'Uses per customer')}<label class="field"><span>Expires (YYYY-MM-DD)</span><input name="expires_at" value="${c.expires_at || ''}" placeholder="optional"></label></div>
    <label class="check"><input type="checkbox" name="active" ${c.active ? 'checked' : ''}> Active</label>
    <div class="mact"><button type="button" class="btn btn-ghost" data-act="modal-close">Cancel</button><button class="btn btn-primary" type="submit">Save coupon</button></div></form>`);
};
forms.coupon = (f) => submitting(f, async () => {
  const d = formData(f), id = f.dataset.id, body = { code: d.code, type: d.type, expires_at: d.expires_at || '', active: !!f.elements.active.checked };
  for (const k of ['value', 'min_order', 'max_discount', 'usage_limit', 'per_user_limit']) body[k] = d[k] === '' ? 0 : +d[k];
  await api('/admin/coupons' + (id ? '/' + id : ''), { method: id ? 'PUT' : 'POST', body }); closeModal(); toast('Coupon saved'); SV.route();
});
actions['coupon-del'] = async (el) => { if (!confirm('Delete this coupon? (If it was used it is switched off instead.)')) return; try { await api('/admin/coupons/' + el.dataset.id, { method: 'DELETE' }); toast('Coupon removed'); SV.route(); } catch (e) { fail(e); } };

/* ---------------------------------------------------------- users */
route(/^\/admin\/users$/, '/admin/users', 'Users', async (q) => {
  const res = await api('/admin/users?' + qs({ q: q.q, page: q.page })), link = (page) => '/admin/users?' + qs({ ...q, page });
  return { body: html`${filterBar('/admin/users', q, [{ name: 'q', label: 'Search name or email' }])}
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Email</th><th>Joined</th><th class="r">Orders</th><th>Verified</th><th>Role</th></tr></thead><tbody>
    ${res.items.map((u) => html`<tr><td><b>${u.name}</b></td><td>${u.email}</td><td>${fmtDate(u.created_at)}</td><td class="r">${u.orders}</td><td>${u.email_verified ? '✅' : '—'}</td>
      <td>${u.id === state.user.id ? html`<span class="status s-delivered">admin (you)</span>` : html`<select data-act-change="role" data-id="${u.id}" aria-label="Role for ${u.name}"><option value="user" ${u.role === 'user' ? 'selected' : ''}>user</option><option value="admin" ${u.role === 'admin' ? 'selected' : ''}>admin</option></select>`}</td></tr>`)}</tbody></table>${res.items.length ? '' : empty('No users match')}</div>
    <p class="hint">${res.total} user${res.total === 1 ? '' : 's'}</p>${pager(res, link)}` };
});
changes.role = async (el) => { try { await api('/admin/users/' + el.dataset.id, { method: 'PATCH', body: { role: el.value } }); toast('Role updated'); } catch (e) { fail(e); SV.route(); } };

/* ---------------------------------------------------------- emails */
let emails = new Map();
route(/^\/admin\/emails$/, '/admin/emails', 'Emails', async () => {
  const { items } = await api('/admin/emails'); emails = new Map(items.map((e) => [e.id, e]));
  return { body: html`<p class="hint" style="margin-bottom:14px">Outbox of every email the store sends. Without an <code>SMTP_URL</code> setting nothing leaves the server — emails are only recorded here (and printed in the server console in development).</p>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>When</th><th>To</th><th>Subject</th><th>Status</th><th></th></tr></thead><tbody>
    ${items.map((e) => html`<tr><td>${fmtDate(e.created_at)}</td><td>${e.to_email}</td><td>${e.subject}</td><td><span class="status s-${e.status === 'sent' ? 'delivered' : e.status === 'failed' ? 'cancelled' : 'processing'}">${e.status}</span></td><td class="r"><button class="btn btn-ghost btn-sm" data-act="email-open" data-id="${e.id}">View</button></td></tr>`)}</tbody></table>${items.length ? '' : empty('No emails yet')}</div>` };
});
actions['email-open'] = (el) => { const e = emails.get(+el.dataset.id); openModal(html`<h3>${e.subject}</h3><p class="hint">To: ${e.to_email} · ${fmtDate(e.created_at)}</p><pre class="mail">${e.body || '(body not stored)'}</pre><div class="mact"><button class="btn btn-ghost" data-act="modal-close">Close</button></div>`, { wide: true }); };
})();
