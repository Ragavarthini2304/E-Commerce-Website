# ShopVerse v2

Zero-dependency Node.js (>= 22.5) e-commerce app: vanilla-JS SPA + REST API + SQLite.

## Run
    node --no-warnings server.js        # http://localhost:3000
    npm test                            # 58 API/SEO checks

Demo logins: `demo@shopverse.dev / Demo@12345`; admin `admin@shopverse.dev / Admin@12345` (must be changed at first login).

## Features
Catalog (search, filters, sort, paging, variants, photo galleries) · reviews (verified buyers) · wishlist · cart re-priced by server · coupons (WELCOME10, FLAT200) ·
saved addresses & profile · register with email verification · forgot/reset password · checkout with **test-mode** payments · order emails (outbox) · printable invoices ·
cancel & return/refund flow · admin: overview, products (image upload, gallery, options), orders (search, paging, detail, CSV), returns, coupons, users, email outbox ·
clean URLs + SEO (titles, JSON-LD, sitemap, robots) · focus-trapped dialogs · mobile search.

## Test payments
Card `4242 4242 4242 4242` approved · `4000 0000 0000 0002` declined · UPI `fail@upi` declined · COD stays pending. No real money; card numbers are never stored.

## Environment variables
PORT, NODE_ENV, JWT_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD (required in production), BASE_URL (links in emails), SMTP_URL (`smtp://user:pass@host:25` or `smtps://…:465`; no STARTTLS), MAIL_FROM, TRUST_PROXY=1 (behind a proxy), API_RATE_LIMIT, DB_FILE.
Without SMTP_URL emails are only stored in Admin → Emails and printed to the console.

## Upgrading from v1
Stop the server, extract over the folder, start again. The database migrates itself; existing users count as verified; an admin still using `Admin@12345` is forced to change it.
Registration no longer signs the user in — they verify by email, then sign in.

## Known limits
SQLite only (the MySQL file is reference, not used) · mock payment gateway · SMTP client is minimal and untested against real servers · variants share one stock count per product.

## Deploying without losing accounts
Accounts, orders and uploaded photos are stored on disk (`data/shop.db`, uploads). Free hosts erase that disk on every restart/sleep/redeploy, so "my account no longer exists" after a day.
- Set `DATA_DIR` to a **persistent volume** (e.g. `/var/data`). Database, JWT secret and uploads then live there. See `render.yaml`.
- In production also set `JWT_SECRET` and `ADMIN_PASSWORD`; the server refuses to start without them.
- Never commit `data/` (see `.gitignore`). Free tiers without a disk need an external database — that requires porting to PostgreSQL/MySQL (not done).
