# StoneLedger Cloud Setup (Feature Branch)

This branch contains the online migration foundation and selected cloud-backed ERP workflows. Do not switch production traffic to this branch until the full client data-access migration and verification are complete.

## Cloudflare resources

1. Create a Cloudflare D1 database named `stoneledger-db`.
2. Replace the placeholder `database_id` in `wrangler.toml` with the real D1 database ID.
3. Apply all seven D1 migrations in numeric order with `wrangler d1 migrations apply stoneledger-db --remote`:
   - `0001_cloud_core.sql`
   - `0002_cloud_legacy_import.sql`
   - `0003_atomic_cloud_writes.sql`
   - `0004_order_fulfillment_idempotency.sql`
   - `0005_unique_cloud_weighment_slips.sql`
   - `0006_unique_cloud_eway_bill_numbers.sql`
   - `0007_unique_cloud_lorry_hire_vouchers.sql`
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
- Cloud-backed screens currently include customers, suppliers, products, fleet masters, business profile, purchase/sales orders and invoices, payment/receivables workflows, financial reconciliation, trips and trip delivery fulfilment, weighbridge slips, dispatches, delivery challans, E-Way Bill preparation/portal-response workflows and Lorry Hire voucher creation.
- Trip delivery, linked purchase/sales order fulfilments, audit rows and trip balances are written in one optimistic, idempotent cloud batch.
- Weighbridge slip creation, official loading/delivery markers, sibling official-flag changes, trip updates, trip relations and audit rows are written in one cloud batch. Migration 0005 enforces case-insensitive unique slip numbers.
- The trip, weighbridge, dispatch and delivery-challan screens now read and write cloud records and refresh on browser focus. Their PDF generation reads the active business profile from cloud.
- Dispatch and Delivery Challan numbering uses the shared financial-year sequence with optimistic revisions. Dispatch creation and challan issuance atomically write sequence history, document records, relations and audit entries. Issuing a challan from a dispatch also links its associated trip when present. Customer acknowledgement is revision-guarded and audited.
- E-Way Bill drafts created from finalized Tax Invoices or Delivery Challans, Part A/Part B edits, validation, vehicle-change history, NIC bulk JSON exports, portal-response imports, status changes and audit events now use cloud records and optimistic revisions. Challan-to-EWB linkage is atomic. Government-generated status is only set when an imported portal response supplies a government EWB number; downloading JSON never marks an EWB as generated.
- Migration 0006 enforces case-insensitive uniqueness for EWB local references and imported government EWB numbers. Check for duplicates before applying it to any database with pre-existing EWB rows.
- Lorry Hire listing, creation, editing and cancellation use cloud records. Voucher numbering, sequence history, trip freight/expense snapshot updates, trip-to-voucher relations and audit events are written atomically with optimistic revisions. Editing retains the original voucher number and creation metadata, is restricted to the original financial year, and is blocked while active payment or advance allocations exist. Cancellation requires a reason, is blocked while active allocations exist, and reverses only the voucher's recorded trip-cost contribution. Migration 0007 enforces case-insensitive unique voucher numbers.
- Cloud payment and transporter-advance workflows support Lorry Hire allocations and reversals. Unit regression coverage now exercises voucher trip-cost reversal, advance adjustment/reversal and transporter eligibility; full end-to-end settlement verification against cloud-created vouchers is still required before finance/logistics can be declared complete.
- Remaining dispatch/transport integrations and complete accounting/settlement verification are outstanding. Do not treat the logistics module as complete.
- The encrypted backup/restore workflow and remaining ERP screens have not yet completed the cloud cutover. The authenticated preview deliberately blocks normal ERP use until the migration wizard is completed; this feature branch is not yet ready for daily invoicing.
- Preserve the local IndexedDB database until the cloud import and all module workflows have been independently verified. Do not run production D1 migrations or deploy this branch without explicit approval.
