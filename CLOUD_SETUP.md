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
- The sign-in/setup/recovery UI and authenticated versioned record list/write endpoints are present. The existing Dexie business modules are **not yet migrated**. Existing local records are not deleted or changed by this foundation. Do not enter business data in the preview. Next work must migrate every module to the cloud API, add atomic multi-record operations and verified legacy import/export, then run the full test suite before Dexie is removed.
