'use strict';
const { db, PROD } = require('./db');
const { smtpSend } = require('./smtp');

const FROM = process.env.MAIL_FROM || 'ShopVerse <no-reply@shopverse.local>';
const BASE_URL = (process.env.BASE_URL || `http://localhost:${process.env.PORT || 3000}`).replace(/\/$/, '');
const SMTP_URL = process.env.SMTP_URL || '';

/**
 * Every email is recorded. Without SMTP_URL the full text is kept in the "outbox" (visible to admins in dev)
 * and printed to the console. With SMTP_URL the message is delivered and the stored body is redacted,
 * so password-reset links are never readable by anyone with database or admin access.
 */
async function sendMail(to, subject, text, kind = 'general') {
  const id = db.prepare('INSERT INTO emails (to_email, subject, body, kind, status) VALUES (?, ?, ?, ?, ?)')
    .run(to, subject, SMTP_URL ? '[delivered via SMTP — body not stored]' : text, kind, SMTP_URL ? 'sending' : 'outbox').lastInsertRowid;
  if (!SMTP_URL) { if (!PROD) console.log(`\n  📧 [outbox] To: ${to}\n     Subject: ${subject}\n     ${text.split('\n').join('\n     ')}\n`); return; }
  try { await smtpSend({ url: SMTP_URL, from: FROM, to, subject, text }); db.prepare("UPDATE emails SET status = 'sent' WHERE id = ?").run(id); }
  catch (e) { console.error('Mail failed:', e.message); db.prepare("UPDATE emails SET status = 'failed' WHERE id = ?").run(id); }
}
const mailSafe = (...a) => sendMail(...a).catch((e) => console.error('Mail error:', e.message)); // never let email problems break a request
module.exports = { sendMail, mailSafe, BASE_URL, SMTP_URL };
