# ShopVerse v2

Zero-dependency Node.js (>= 22.5) e-commerce app: vanilla-JS SPA + REST API + SQLite + MySQL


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


E-COMMERCE-WEBSITE

🌐Live demo: https://e-commerce-6rgk.onrender.com
