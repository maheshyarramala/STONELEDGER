# StoneLedger Cloud Setup (Feature Branch)

This branch introduces the server foundation for the online migration. Do not switch production traffic to this branch until the full client data-access migration and verification are complete.

## Cloudflare resources

1. Create a Cloudflare D1 database named `stoneledger-db`.
2. Replace the placeholder `database_id` in `wrangler.toml` with the real D1 database ID.
3. Apply the schema with `wrangler d1 migrations apply stoneledger-db --remote`.
4. Configure these **Pages/Worker secrets and variables** in Cloudflare (never commit their values):
   - `SETUP_SECRET` — long random one-time account-bootstrap secret.
   - `RESEND_API_KEY` — Resend API key used only by the server.
   - `MAIL_FROM` — verified sender identity accepted by your email provider.
   - `APP_BASE_URL` — deployed StoneLedger URL, without a trailing slash.
5. Deploy a preview from this feature branch and complete the one-time setup flow shown by the preview login screen.

## Current implementation status

- D1 schema for the single shared account, sessions, reset tokens, generic ERP records, and cloud audit log is present.
- Server-side password hashing uses PBKDF2-SHA256 with 310,000 iterations and per-password random salts.
- Sessions use random bearer tokens stored only as SHA-256 hashes in D1 and delivered through Secure, HttpOnly, SameSite=Strict cookies.
- Password reset links are single-use, expire after 30 minutes, and revoke all active sessions.
- Reset responses do not disclose whether an email address is registered.
- Login and reset requests have database-backed rate limits and all state-changing auth requests validate the request Origin.
- The sign-in/setup/recovery UI, authenticated versioned record API, cloud record status endpoint, and staged legacy-import API are present. A migration wizard now inventories all 38 IndexedDB collections, creates a deterministic SHA-256 source digest, uploads resumable chunks into staging, verifies the server-side digest and count, and finalizes the import only if the live cloud record store is empty. The original IndexedDB data is never deleted or modified by this copy operation.\n\n**Important: this is not yet the application cutover.** The 19 ERP modules and backup/restore screens still use Dexie/IndexedDB. The authenticated preview deliberately shows only the migration wizard. Do not use this branch for daily invoicing until the cloud data adapter, cross-device refresh/concurrency, server-aware encrypted backup/restore, and all module workflows are migrated and tested. Apply all four D1 migrations in numeric order before testing cloud features: `0001_cloud_core.sql`, `0002_cloud_legacy_import.sql`, `0003_atomic_cloud_writes.sql`, and `0004_order_fulfillment_idempotency.sql`. Migration 0004 adds a database-level unique idempotency constraint for order receipts/deliveries; D1 will reject duplicate keys even if two devices submit simultaneously.
