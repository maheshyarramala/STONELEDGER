# STONELEDGER

**Every Trip. Every Invoice. Every Rupee.**\n\n> **Feature branch preview:** This branch is the in-progress online migration. It adds Cloudflare D1/authentication foundations, but the ERP modules still use the original local database. Do not use this preview for live business records. The production `main` branch remains unchanged.

Indian limestone supply, GST billing, transport, E-Way Bill preparation, and business accounting ERP built for small GST-registered businesses supplying limestone from factories to poultry farms.

---

## Key Highlights

- **100% Local & Offline-First**: All business records are stored locally in the browser using IndexedDB (`stoneledger_erp_db`, schema v6, 38 tables, 17 document sequence series).
- **Zero Mandatory Backend**: No required server, paid database, login service, cloud synchronization, API key, or subscription.
- **Complete 19-Module ERP**: Covers masters, orders, GST invoicing, lorry transport, weighbridge slips, delivery challans, offline E-Way Bill JSON workflow, payments, expenses, ledgers, financial reports, A4 PDF documents, encrypted backup/restore, and settings.
- **Encrypted Backup & Restore (`.stledger`)**: Client-side Web Crypto API encryption (`AES-256-GCM` + `PBKDF2-SHA256`), fresh random salt and IV per backup, SHA-256 integrity checks, restore preview, older schema auto-migration, and atomic Full Replace Restore with automatic pre-restore safety backup.
- **Installable PWA**: Web App Manifest, standalone display mode, maskable/adaptive PNG & SVG icons, prompt-based service worker updates (never reloads mid-form), and offline asset caching without storing sensitive financial records in Cache Storage.

---

## All 19 ERP Modules

| Section | Module | Purpose |
| --- | --- | --- |
| Overview | Dashboard | Live KPIs, sales/purchase & expense charts, overdue reminders, backup notice |
| Masters | Business Profile | Legal/trade name, GSTIN, PAN, bank details, logo, signature, numbering defaults |
| Masters | Customers | Poultry farms/buyers, GSTIN, multiple delivery sites, payment terms |
| Masters | Suppliers / Factories | Limestone factories/quarries, loading locations, bank details |
| Masters | Products & HSN | Limestone varieties, units (`MT`/`KG`/custom), user-configured HSN & GST rates |
| Trade & Billing | Purchase Orders | Multi-item POs, transaction models, partial receipt tracking |
| Trade & Billing | Sales Orders | Separate bill-to & ship-to, commission/agency & resale models, partial delivery |
| Trade & Billing | Invoices | Tax Invoices, Proformas, Purchase Invoice Records, Credit & Debit Notes, immutable snapshots |
| Logistics & Compliance | Lorry & Transport | Transporters, vehicles, drivers, lorry hire vouchers, trip sheets, weighbridge slips |
| Logistics & Compliance | Dispatch & Deliveries | Multi-trip order fulfillment, delivery challans, short/rejected quantities, POD |
| Logistics & Compliance | E-Way Bill Centre | Offline Part A/B drafts, validation, single/bulk JSON export, portal response import |
| Finance & Books | Payments & Receipts | Customer receipts, supplier/transporter payments, advances, partial allocations |
| Finance & Books | Expenses | Unified freight/loading/weighbridge/office expenses linked to trips/orders |
| Finance & Books | Customer Ledger | Running debit/credit statements, overdue ageing, PDF & CSV export |
| Finance & Books | Supplier Ledger | Factory payable statements, cross-links to POs/bills, PDF & CSV export |
| Finance & Books | Reports | Sales, purchases, GST summary, tonnage, trips, expenses, transparent P&L |
| System & Records | Document Centre | A4 PDF library with preview, print, and download from saved snapshots |
| System & Records | Backup & Restore | Encrypted `.stledger` backup, verification, Full Replace Restore, Data Health & storage |
| System & Records | Settings | Active FY, units, numbering formats, DB health, audit log, Install App & About |

---

## Tech Stack

- **UI**: React 19, TypeScript, Tailwind CSS v4, Radix UI, Lucide Icons, Recharts, Sonner
- **Build & PWA**: Vite 8, `vite-plugin-pwa` (Workbox)
- **Local Database**: Dexie 4 (IndexedDB, schema v6, 38 tables)
- **Validation & Forms**: React Hook Form, Zod
- **PDF Engine**: `pdf-lib` (client-side A4 generation, offline)
- **Encryption**: Web Crypto API (`AES-256-GCM`, `PBKDF2-SHA256`, `SHA-256`)
- **Testing**: Vitest (unit & integration), `fake-indexeddb`, Playwright (E2E)

---

## Commands

```bash
# Install dependencies
npm install

# Run development server (port 3000)
npm run dev

# Type-check without emitting files
npm run lint

# Run unit & integration tests (Vitest)
npm test

# Build production bundle (dist/)
npm run build

# Preview production build locally
npm run preview

# Run Playwright E2E tests (requires Chromium installed via `npx playwright install chromium`)
npm run test:e2e
```

---

## Cloudflare Pages Deployment

StoneLedger is configured as a static SPA for Cloudflare Pages:

- **Build command**: `npm run build`
- **Build output directory**: `dist`
- **SPA fallback**: `public/_redirects` routes all paths to `/index.html` with HTTP `200`
- **Security & cache headers**: `public/_headers` configures strict CSP, `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, immutable asset caching, and `no-cache` for `/sw.js`

---

## Installing & Using Offline (PWA)

1. Open StoneLedger once over HTTPS (or `localhost`) while online so the service worker caches the app shell.
2. **Chrome / Edge (Desktop)**: Click the install icon in the address bar (or Menu → Install StoneLedger).
3. **Android (Chrome)**: Tap the menu button → **Install app** / **Add to Home screen**.
4. **iPhone / iPad (Safari)**: Tap **Share** → **Add to Home Screen**.
5. Updates are prompt-based: when a new version is ready, a non-intrusive bar lets you reload **after** saving any active form.

*You can view install instructions anytime under **Settings → Install App & About**.*

---

## Encrypted Backup & Restore Guide

1. Open **Backup & Restore**.
2. Enter a strong passphrase (minimum 8 characters) and select your PBKDF2 iteration level (default: 250,000).
3. Click **Create Encrypted Backup** to encrypt all 38 tables, sequences, immutable snapshots, audit logs, and inline attachments into a `.stledger` file (`StoneLedger_Backup_YYYY-MM-DD_HH-mm.stledger`).
4. **Save the file outside your browser** (USB drive, computer folder, or private backup storage).
5. To restore, open the **Restore Backup** tab, select the `.stledger` file, enter the passphrase, click **Decrypt & Preview Backup**, inspect the compatibility report and record counts, confirm **Full Replace Restore**, and reload the workspace.

> **Data-Loss Warning**: Local IndexedDB data lives exclusively inside this browser profile. Clearing site data, using incognito/private browsing, resetting the browser, or losing the device will erase unsaved local records. If you forget a backup passphrase, the encrypted `.stledger` file cannot be recovered.

---

## Offline Scope & Known Limitations

- **Works fully offline**: Masters, orders, GST calculations, invoices, credit/debit notes, lorry trips, weighbridge entries, dispatches, challans, payments, expenses, ledgers, reports, A4 PDF downloads, and encrypted `.stledger` backup/restore.
- **Requires internet**: Submitting E-Way Bill JSON to the official government GST portal, downloading official government E-Way Bill responses, and verifying live GSTIN registration or legal updates.
- **Local storage limits**: Browser storage quotas vary by device/OS; large numbers of high-resolution photo attachments increase backup file size and IndexedDB usage. Use **Backup & Restore → Storage & Data Health** to monitor quota usage and request persistent storage.
- **Security**: Never stores encryption passphrases or sensitive financial data in Service Worker Cache Storage. Passphrases are never logged, saved, or sent anywhere.

---

## Developer Contact

- **Email**: `yarramalamaheshbabu@gmail.com`
