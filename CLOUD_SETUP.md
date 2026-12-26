# StoneLedger Cloud Setup (Feature Branch)

This branch contains the online migration foundation and selected cloud-backed ERP workflows. Do not switch production traffic to this branch until the full client data-access migration and verification are complete.

## Cloudflare resources

1. Create a Cloudflare D1 database named `stoneledger-db`.
2. Replace the placeholder `database_id` in `wrangler.toml` with the real D1 database ID.
3. Apply all five D1 migrations in numeric order with `wrangler d1 migrations apply stoneledger-db --remote`:
   - `0001_cloud_core.sql`
   - `0002_cloud_legacy_import.sql`
   - `0003_atomic_cloud_writes.sql`
   - `0004_order_fulfillment_idempotency.sql`
   - `0005_unique_cloud_weighment_slips.sql`
4. Configure these Pages/Worker secrets and variables in Cloudflare (never commit their values):
   - `SETUP_SECRET` — long random one-time account-bootstrap secret.
   - `RESEND_API_KEY` — Resend API key used only by the server.
   - `MAIL_FROM` — verified sender identity accepted by your email provider.
   - `APP_BASE_URL` — deployed StoneLedger URL, without a trailing slash.
5. Deploy a preview from this feature branch and complete the one-time setup flow shown by the preview login screen.

## Current implementation status

- One shared account, username/password authentication, email-only password reset, hashed sessions, single-use reset links, Origin validation and database-backed rate limits are implemented.
- The authenticated versioned record API, cloud audit log, cloud record status endpoint and staged legacy-import API are implemented.
- The migration wizard inventories all 38 IndexedDB collections, creates a deterministic SHA-256 source digest, uploads resumable chunks into staging, verifies the server-side digest and count, and finalizes the import only if the live cloud record store is empty. The original IndexedDB data is never deleted or modified by this copy operation.
- Cloud-backed screens currently include customers, suppliers, products, fleet masters, business profile, purchase/sales orders and invoices, payment/receivables workflows, financial reconciliation, trips and trip delivery fulfilment, weighbridge slips, dispatches and delivery challans.
- Trip delivery, linked purchase/sales order fulfilments, audit rows and trip balances are written in one optimistic, idempotent cloud batch.
- Weighbridge slip creation, official loading/delivery markers, sibling official-flag changes, trip updates, trip relations and audit rows are written in one cloud batch. Migration 0005 enforces case-insensitive unique slip numbers.
- The trip, weighbridge, dispatch and delivery-challan screens now read and write cloud records and refresh on browser focus. Their PDF generation reads the active business profile from cloud.
- Dispatch and Delivery Challan numbering uses the shared financial-year sequence with optimistic revisions. Dispatch creation and challan issuance atomically write sequence history, document records, relations and audit entries. Issuing a challan from a dispatch also links its associated trip when present. Customer acknowledgement is revision-guarded and audited.
- E-Way Bill creation/linking from dispatches and delivery challans is still pending cloud migration; the Dispatch & Delivery Challans screen intentionally disables its EWB action rather than calling the legacy local database.
- Dispatches, delivery challans, E-Way Bill workflows, lorry hire and other remaining dependencies are not yet fully migrated. Do not treat the logistics module as complete.
- The encrypted backup/restore workflow and remaining ERP screens have not yet completed the cloud cutover. The authenticated preview deliberately blocks normal ERP use until the migration wizard is completed; this feature branch is not yet ready for daily invoicing.
- Preserve the local IndexedDB database until the cloud import and all module workflows have been independently verified. Do not run production D1 migrations or deploy this branch without explicit approval.
