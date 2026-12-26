import { expect, test, type Page } from '@playwright/test';

const ALL_MODULE_HASHES = [
  { hash: 'dashboard', heading: /Operations & Financial Dashboard/i },
  { hash: 'business-profile', heading: /Business Profile/i },
  { hash: 'customers', heading: /Customers/i },
  { hash: 'suppliers', heading: /Suppliers|Factories/i },
  { hash: 'products', heading: /Products/i },
  { hash: 'purchase-orders', heading: /Purchase Orders/i },
  { hash: 'sales-orders', heading: /Sales Orders/i },
  { hash: 'invoices', heading: /Invoices/i },
  { hash: 'transport', heading: /Lorry|Transport/i },
  { hash: 'dispatches', heading: /Dispatch/i },
  { hash: 'eway-bill', heading: /E-Way Bill/i },
  { hash: 'payments', heading: /Payments/i },
  { hash: 'expenses', heading: /Expenses/i },
  { hash: 'customer-ledger', heading: /Customer Ledger/i },
  { hash: 'supplier-ledger', heading: /Supplier Ledger/i },
  { hash: 'reports', heading: /Reports/i },
  { hash: 'documents', heading: /Document Centre/i },
  { hash: 'backup', heading: /Backup, Restore & Data Health/i },
  { hash: 'settings', heading: /Settings & Cloud Database/i },
];

interface StoredRow {
  uid: string;
  record: Record<string, unknown>;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * In-memory Cloudflare D1 + Auth API simulator scoped per Playwright test.
 * Ensures E2E verifies real login, optimistic revisions, reload persistence,
 * session expiry, and cloud failure handling without ever touching production D1.
 */
async function attachCloudApiMock(
  page: Page,
  options: { startAuthenticated?: boolean; migrationCompleted?: boolean } = {}
) {
  let authenticated = options.startAuthenticated ?? true;
  let force401 = false;
  const tables = new Map<string, Map<string, StoredRow>>();
  const now = new Date().toISOString();

  // Seed initial settings record so the workspace boots straight into the dashboard
  const settingsMap = new Map<string, StoredRow>();
  settingsMap.set('app_settings', {
    uid: 'app_settings',
    revision: 1,
    createdAt: now,
    updatedAt: now,
    record: {
      uid: 'app_settings',
      key: 'app_settings',
      activeFinancialYear: '2026-27',
      defaultQuantityUnit: 'MT',
      defaultTransactionModel: 'purchase_resale',
      dateDisplayFormat: 'DD/MM/YYYY',
      backupReminderDays: 7,
      showDecimalsInSummary: false,
      lastBackupAt: null,
      createdAt: now,
      updatedAt: now,
    },
  });
  tables.set('settings', settingsMap);

  const ensureTable = (name: string) => {
    let map = tables.get(name);
    if (!map) {
      map = new Map();
      tables.set(name, map);
    }
    return map;
  };

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = url.pathname;
    const method = req.method();

    const respond = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(body),
      });

    if (path === '/api/auth/status') {
      return respond({ configured: true });
    }

    if (path === '/api/auth/me') {
      if (!authenticated || force401) {
        return respond({ authenticated: false, error: 'Sign in required.' }, 200);
      }
      return respond({
        authenticated: true,
        user: { username: 'owner', email: 'owner@example.com' },
      });
    }

    if (path === '/api/auth/login' && method === 'POST') {
      const body = (req.postDataJSON() ?? {}) as { username?: string; password?: string };
      if (body.username === 'owner' && body.password === 'StrongPass#2026') {
        authenticated = true;
        force401 = false;
        return respond({
          authenticated: true,
          user: { username: 'owner', email: 'owner@example.com' },
        });
      }
      return respond({ error: 'Invalid credentials.' }, 401);
    }

    if (path === '/api/auth/logout' && method === 'POST') {
      authenticated = false;
      return respond({ success: true });
    }

    if (!authenticated || force401) {
      return respond({ error: 'Your session has expired. Sign in again.' }, 401);
    }

    if (path === '/api/data/status') {
      const counts: Record<string, number> = {};
      let total = 0;
      for (const [tName, map] of tables.entries()) {
        counts[tName] = map.size;
        total += map.size;
      }
      return respond({
        total,
        tables: counts,
        migrationCompleted: options.migrationCompleted ?? true,
        completedMigrations: (options.migrationCompleted ?? true) ? 1 : 0,
      });
    }

    if (path === '/api/data/batch' && method === 'POST') {
      const body = (req.postDataJSON() ?? {}) as {
        operations: Array<{
          action: 'create' | 'update' | 'delete';
          table: string;
          uid: string;
          expectedRevision: number;
          record?: Record<string, unknown>;
        }>;
      };
      const ts = new Date().toISOString();
      const results: Array<{ table: string; uid: string; action: string; revision: number | null }> = [];
      for (const op of body.operations) {
        const map = ensureTable(op.table);
        const existing = map.get(op.uid);
        if (op.action === 'create') {
          if (existing) return respond({ error: 'Already exists', code: 'REVISION_CONFLICT' }, 409);
          map.set(op.uid, {
            uid: op.uid,
            record: op.record ?? { uid: op.uid },
            revision: 1,
            createdAt: ts,
            updatedAt: ts,
          });
          results.push({ table: op.table, uid: op.uid, action: 'create', revision: 1 });
        } else if (op.action === 'update') {
          if (!existing || existing.revision !== op.expectedRevision) {
            return respond({ error: 'Changed elsewhere', code: 'REVISION_CONFLICT' }, 409);
          }
          map.set(op.uid, {
            uid: op.uid,
            record: op.record ?? existing.record,
            revision: existing.revision + 1,
            createdAt: existing.createdAt,
            updatedAt: ts,
          });
          results.push({ table: op.table, uid: op.uid, action: 'update', revision: existing.revision + 1 });
        } else {
          if (!existing || existing.revision !== op.expectedRevision) {
            return respond({ error: 'Changed elsewhere', code: 'REVISION_CONFLICT' }, 409);
          }
          map.delete(op.uid);
          results.push({ table: op.table, uid: op.uid, action: 'delete', revision: null });
        }
      }
      return respond({ success: true, committedAt: ts, results });
    }

    const match = path.match(/^\/api\/data\/([^/]+)(?:\/([^/]+))?$/);
    if (match) {
      const table = decodeURIComponent(match[1]);
      const uid = match[2] ? decodeURIComponent(match[2]) : null;
      const map = ensureTable(table);

      if (!uid && method === 'GET') {
        const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit') ?? 100)));
        const offset = Math.max(0, Number(url.searchParams.get('offset') ?? 0));
        const desc = (url.searchParams.get('order') ?? 'asc').toLowerCase() === 'desc';
        let rows = Array.from(map.values());
        rows.sort((a, b) =>
          desc
            ? b.createdAt.localeCompare(a.createdAt) || b.uid.localeCompare(a.uid)
            : a.createdAt.localeCompare(b.createdAt) || a.uid.localeCompare(b.uid)
        );
        const sliced = rows.slice(offset, offset + limit);
        return respond({
          table,
          records: sliced,
          limit,
          offset,
          total: rows.length,
          hasMore: offset + sliced.length < rows.length,
        });
      }

      if (uid && method === 'GET') {
        const row = map.get(uid);
        if (!row) return respond({ error: 'Record not found.' }, 404);
        return respond({ table, ...row });
      }

      if (uid && method === 'PUT') {
        const body = (req.postDataJSON() ?? {}) as {
          record: Record<string, unknown>;
          expectedRevision: number;
        };
        const existing = map.get(uid);
        const ts = new Date().toISOString();
        if (body.expectedRevision === 0) {
          if (existing) return respond({ error: 'Already exists' }, 409);
          map.set(uid, { uid, record: body.record, revision: 1, createdAt: ts, updatedAt: ts });
          return respond({ success: true, uid, revision: 1, updatedAt: ts });
        }
        if (!existing || existing.revision !== body.expectedRevision) {
          return respond({ error: 'Changed elsewhere' }, 409);
        }
        const nextRev = existing.revision + 1;
        map.set(uid, {
          uid,
          record: body.record,
          revision: nextRev,
          createdAt: existing.createdAt,
          updatedAt: ts,
        });
        return respond({ success: true, uid, revision: nextRev, updatedAt: ts });
      }

      if (uid && method === 'DELETE') {
        const body = (req.postDataJSON() ?? {}) as { expectedRevision: number };
        const existing = map.get(uid);
        if (!existing || existing.revision !== body.expectedRevision) {
          return respond({ error: 'Changed elsewhere' }, 409);
        }
        map.delete(uid);
        return respond({
          success: true,
          uid,
          deletedRevision: body.expectedRevision,
          deletedAt: new Date().toISOString(),
        });
      }
    }

    return respond({ error: `Unhandled mocked route: ${method} ${path}` }, 404);
  });

  return {
    expireSession: () => {
      force401 = true;
    },
  };
}

test.describe('StoneLedger Cloud E2E — Auth Gate, All 19 Modules, Persistence & Safety', () => {
  test('blocks unauthenticated users behind sign-in gate and opens cloud workspace after login', async ({
    page,
  }) => {
    await attachCloudApiMock(page, { startAuthenticated: false });
    await page.goto('/');

    await expect(page.getByRole('button', { name: /Sign In/i })).toBeVisible();
    await page.getByLabel(/Username/i).fill('owner');
    await page.getByLabel(/Password/i).fill('StrongPass#2026');
    await page.getByRole('button', { name: /Sign In/i }).click();

    await expect(page.getByRole('heading', { name: /Operations & Financial Dashboard/i })).toBeVisible();
  });

  test('navigates all 19 ERP modules against shared cloud API without page errors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await attachCloudApiMock(page, { startAuthenticated: true });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Operations & Financial Dashboard/i })).toBeVisible();

    for (const mod of ALL_MODULE_HASHES) {
      await page.goto(`/#/${mod.hash}`);
      await expect(page.getByRole('heading', { name: mod.heading }).first()).toBeVisible();
    }

    expect(pageErrors).toEqual([]);
  });

  test('persists settings changes in cloud D1 across full page reload', async ({ page }) => {
    await attachCloudApiMock(page, { startAuthenticated: true });
    await page.goto('/#/settings');
    await expect(page.getByRole('heading', { name: /Settings & Cloud Database/i })).toBeVisible();

    const reminderInput = page.locator('#backupReminderDays');
    await reminderInput.fill('15');
    await page.getByRole('button', { name: /Save Settings/i }).click();
    await expect(page.getByText(/Settings saved to Cloudflare D1/i)).toBeVisible();

    await page.reload();
    await page.goto('/#/settings');
    await expect(page.locator('#backupReminderDays')).toHaveValue('15');
  });

  test('creates customer in cloud, exports encrypted .stledger backup, rejects wrong passphrase, keeps cloud overwrite disabled, and leaks zero secrets', async ({
    page,
  }) => {
    await attachCloudApiMock(page, { startAuthenticated: true });

    await page.goto('/#/customers');
    await expect(page.getByRole('heading', { name: /Customers/i }).first()).toBeVisible();
    await page.getByRole('button', { name: /Add Customer/i }).first().click();
    await page.locator('#cust-legalName').fill('E2E Cloud Poultry Farm');
    await page.locator('#cust-bill-line1').fill('Survey 14, NH-65');
    await page.locator('#cust-bill-city').fill('Sangareddy');
    await page.locator('#cust-bill-state').selectOption('36');
    await page.locator('#cust-bill-pinCode').fill('502001');
    await page.getByRole('button', { name: /Save Customer/i }).click();
    await expect(page.getByText('E2E Cloud Poultry Farm').first()).toBeVisible();

    // Persists after reload from cloud API
    await page.reload();
    await page.goto('/#/customers');
    await expect(page.getByText('E2E Cloud Poultry Farm').first()).toBeVisible();

    // Create encrypted backup from D1 records
    await page.goto('/#/backup');
    await expect(page.getByRole('heading', { name: /Backup, Restore & Data Health/i })).toBeVisible();
    const pass = 'TestBackupPass#2026';
    await page.locator('#backup-passphrase').fill(pass);
    await page.locator('#backup-confirm').fill(pass);

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Create Encrypted Backup/i }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(
      /^StoneLedger_Backup_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}\.stledger$/
    );
    const filePath = await download.path();
    expect(filePath).toBeTruthy();

    const storageDump = await page.evaluate(() => ({
      local: JSON.stringify(localStorage),
      session: JSON.stringify(sessionStorage),
    }));
    expect(storageDump.local).not.toContain(pass);
    expect(storageDump.session).not.toContain(pass);

    // Reject wrong passphrase
    await page.getByRole('tab', { name: /Restore Backup/i }).click();
    await page.locator('#restore-file').setInputFiles(filePath!);
    await page.locator('#restore-passphrase').fill('WrongPass#0000');
    await page.getByRole('button', { name: /Decrypt & Preview Backup/i }).click();
    await expect(page.getByText(/Unable to decrypt backup/i).first()).toBeVisible();

    // Valid decrypt preview shows Cloud Overwrite Disabled guard
    await page.locator('#restore-passphrase').fill(pass);
    await page.getByRole('button', { name: /Decrypt & Preview Backup/i }).click();
    await expect(page.getByRole('heading', { name: /Restore Preview/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Cloud Overwrite Disabled/i })).toBeDisabled();
  });

  test('returns cleanly to sign-in when session expires (HTTP 401)', async ({ page }) => {
    const mock = await attachCloudApiMock(page, { startAuthenticated: true });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Operations & Financial Dashboard/i })).toBeVisible();

    mock.expireSession();
    await page.goto('/#/customers');
    await expect(page.getByRole('button', { name: /Sign In/i })).toBeVisible();
  });

  test('renders honest Cloud Unavailable state when offline instead of falling back to IndexedDB', async ({
    page,
    context,
  }) => {
    const manifestResponse = await page.request.get('/manifest.webmanifest');
    expect(manifestResponse.status()).toBe(200);
    const manifest = await manifestResponse.json();
    expect(manifest.short_name).toBe('StoneLedger');

    await attachCloudApiMock(page, { startAuthenticated: true });
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Operations & Financial Dashboard/i })).toBeVisible();

    await context.setOffline(true);
    await expect(
      page.getByRole('status').filter({ hasText: /Offline:/i }).first()
    ).toBeVisible();
    await expect(
      page.getByRole('status').filter({ hasText: /not queued locally/i }).first()
    ).toBeVisible();
    await context.setOffline(false);
  });

  test('renders key ERP views without horizontal overflow on tablet (768x1024)', async ({ page }) => {
    await page.setViewportSize({ width: 768, height: 1024 });
    await attachCloudApiMock(page, { startAuthenticated: true });
    for (const hash of ['dashboard', 'invoices', 'customer-ledger', 'reports', 'eway-bill']) {
      await page.goto(`/#/${hash}`);
      await page.waitForLoadState('domcontentloaded');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth + 1
      );
      expect(overflow, `Horizontal overflow detected on #/${hash} at 768px`).toBe(false);
    }
  });

  test('surfaces stale-revision conflict error without silently overwriting settings', async ({
    page,
  }) => {
    await attachCloudApiMock(page, { startAuthenticated: true });
    await page.goto('/#/settings');
    await expect(page.getByRole('heading', { name: /Settings & Cloud Database/i })).toBeVisible();

    // Force a 409 conflict on the next save attempt
    await page.route('**/api/data/batch', (route) =>
      route.fulfill({
        status: 409,
        contentType: 'application/json',
        body: JSON.stringify({
          error: 'This record was updated in another session. Refresh and retry.',
          code: 'REVISION_CONFLICT',
        }),
      })
    );

    await page.locator('#backupReminderDays').fill('21');
    await page.getByRole('button', { name: /Save Settings/i }).click();
    await expect(page.getByText(/updated in another session|conflict|refresh/i).first()).toBeVisible();
  });
});
