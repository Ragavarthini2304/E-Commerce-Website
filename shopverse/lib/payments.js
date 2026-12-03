'use strict';
const crypto = require('node:crypto');
const { HttpError } = require('./util');

/**
 * TEST-MODE payment gateway (no money moves). It has the same shape as a real provider call
 * (validate -> charge -> reference) so Razorpay/Stripe can replace charge() later.
 *   Card 4000 0000 0000 0002 -> declined      UPI fail@upi -> declined      everything else valid -> approved
 * Card numbers / CVV are validated in memory and NEVER stored or logged; only brand + last 4 digits are kept.
 */
const luhn = (n) => { let s = 0, alt = false; for (let i = n.length - 1; i >= 0; i--) { let d = +n[i]; if (alt) { d *= 2; if (d > 9) d -= 9; } s += d; alt = !alt; } return s % 10 === 0; };
const brand = (n) => (n[0] === '4' ? 'Visa' : /^(5[1-5]|2[2-7])/.test(n) ? 'Mastercard' : /^3[47]/.test(n) ? 'Amex' : /^(60|65|81|82|508)/.test(n) ? 'RuPay' : 'Card');

function validate(pay) {
  if (pay.method === 'cod') return;
  const e = {};
  if (pay.method === 'card') {
    const c = pay.card || {};
    const num = String(c.number || '').replace(/[\s-]/g, '');
    if (!/^\d{13,19}$/.test(num) || !luhn(num)) e.cardNumber = 'Enter a valid card number';
    const m = String(c.expiry || '').match(/^(0[1-9]|1[0-2])\s*\/\s*(\d{2})$/);
    const now = new Date();
    if (!m || +m[2] + 2000 < now.getFullYear() || (+m[2] + 2000 === now.getFullYear() && +m[1] < now.getMonth() + 1)) e.cardExpiry = 'Enter a valid expiry (MM/YY)';
    if (!/^\d{3,4}$/.test(String(c.cvv || ''))) e.cardCvv = 'Enter the 3–4 digit CVV';
    if (typeof c.name !== 'string' || c.name.trim().length < 2 || c.name.length > 60) e.cardName = 'Enter the name on the card';
  } else if (pay.method === 'upi') {
    if (!/^[a-zA-Z0-9._-]{2,}@[a-zA-Z]{2,}$/.test(String(pay.upi || ''))) e.upi = 'Enter a valid UPI ID (e.g. name@bank)';
  }
  if (Object.keys(e).length) throw new HttpError(422, 'Please check your payment details', e);
}

function charge({ method, amount, card, upi }) {
  const ref = 'TXN' + crypto.randomBytes(6).toString('hex').toUpperCase();
  if (method === 'card') {
    const num = String(card.number).replace(/[\s-]/g, '');
    if (num === '4000000000000002') return { ok: false, error: 'Your card was declined. Please try another card.' };
    return { ok: true, ref, detail: `${brand(num)} •••• ${num.slice(-4)}`, amount };
  }
  if (method === 'upi') {
    if (upi.toLowerCase() === 'fail@upi') return { ok: false, error: 'The UPI payment was declined. Please try again.' };
    return { ok: true, ref, detail: `UPI ${upi.replace(/^(.{2}).*(@.*)$/, '$1•••$2')}`, amount };
  }
  return { ok: true, ref: null, detail: 'Cash on delivery', amount };
}
module.exports = { validate, charge };
