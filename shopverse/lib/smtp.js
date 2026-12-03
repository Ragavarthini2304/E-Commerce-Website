'use strict';
// Minimal SMTP client (smtp:// plain for local relays/MailHog, smtps:// implicit TLS e.g. port 465). No STARTTLS.
const net = require('node:net');
const tls = require('node:tls');
const os = require('node:os');

const clean = (s) => String(s).replace(/[\r\n]+/g, ' ').trim();
const enc = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`);
const addr = (s) => (String(s).match(/<([^>]+)>/)?.[1] || clean(s));

async function smtpSend({ url, from, to, subject, text }) {
  const u = new URL(url);
  const secure = u.protocol === 'smtps:';
  const opts = { host: u.hostname, port: Number(u.port) || (secure ? 465 : 25), servername: u.hostname };
  const sock = await new Promise((res, rej) => { const s = (secure ? tls : net).connect(opts, () => res(s)); s.once('error', rej); });
  sock.setEncoding('utf8'); sock.setTimeout(15000, () => sock.destroy(new Error('SMTP timeout')));
  let buf = ''; const waiters = []; let dead = null;
  const flush = () => {
    for (;;) {
      const m = buf.match(/^(?:\d{3}-[^\r\n]*\r\n)*\d{3} [^\r\n]*\r\n/);
      if (!m) break; buf = buf.slice(m[0].length); waiters.shift()?.res(m[0]);
    }
  };
  sock.on('data', (d) => { buf += d; flush(); });
  sock.on('error', (e) => { dead = e; waiters.splice(0).forEach((w) => w.rej(e)); });
  sock.on('close', () => { dead ??= new Error('SMTP connection closed'); waiters.splice(0).forEach((w) => w.rej(dead)); });
  const read = () => new Promise((res, rej) => { if (dead) return rej(dead); waiters.push({ res, rej }); flush(); });
  const cmd = async (line, ok) => {
    if (line !== null) sock.write(line + '\r\n');
    const r = await read();
    if (!r.startsWith(String(ok))) throw new Error(`SMTP ${clean(r)}`);
    return r;
  };
  try {
    await cmd(null, 220);
    await cmd(`EHLO ${clean(os.hostname())}`, 250);
    if (u.username) {
      await cmd('AUTH LOGIN', 334);
      await cmd(Buffer.from(decodeURIComponent(u.username)).toString('base64'), 334);
      await cmd(Buffer.from(decodeURIComponent(u.password)).toString('base64'), 235);
    }
    await cmd(`MAIL FROM:<${addr(from)}>`, 250);
    await cmd(`RCPT TO:<${addr(to)}>`, 250);
    await cmd('DATA', 354);
    const body = Buffer.from(text).toString('base64').replace(/(.{76})/g, '$1\r\n');
    const msg = [`From: ${clean(from)}`, `To: ${clean(to)}`, `Subject: ${enc(clean(subject))}`, `Date: ${new Date().toUTCString()}`,
      'MIME-Version: 1.0', 'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '', body].join('\r\n');
    sock.write(msg.replace(/^\./gm, '..') + '\r\n.\r\n');
    const r = await read(); if (!r.startsWith('250')) throw new Error(`SMTP ${clean(r)}`);
    sock.write('QUIT\r\n');
  } finally { sock.end(); }
}
module.exports = { smtpSend };
