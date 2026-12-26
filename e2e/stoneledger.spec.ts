import { expect, test } from '@playwright/test';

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
  { hash: 'settings', heading: /Settings & Local Database/i },
];

test.describe('StoneLedger E2E — Navigation, Backup/Restore Safety & Real Offline Operation', () => {
  test('launches cleanly and navigates across all 19 ERP modules without page errors', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Operations & Financial Dashboard/i })).toBeVisible();
    await expect(page.getByText(/19 of 19 ERP modules/i)).toBeVisible();

    for (const mod of ALL_MODULE_HASHES) {
      await page.goto(`/#/${mod.hash}`);
      await expect(page.getByRole('heading', { name: mod.heading }).first()).toBeVisible();
    }

    expect(pageErrors).toEqual([]);
  });

  test('persists settings changes across page reload', async ({ page }) => {
    await page.goto('/#/settings');
    await expect(page.getByRole('heading', { name: /Settings & Local Database/i })).toBeVisible();

    const reminderInput = page.locator('#backupReminderDays');
    await reminderInput.fill('15');
    await page.getByRole('button', { name: /Save Settings/i }).click();
    await expect(page.getByText(/Settings saved to local database/i)).toBeVisible();

    await page.reload();
    await page.goto('/#/settings');
    await expect(page.locator('#backupReminderDays')).toHaveValue('15');
  });

  test('creates customer, backs up encrypted .stledger, rejects wrong passphrase, restores safely, and leaks zero secrets', async ({
    page,
  }) => {
    // 1. Save a customer record
    await page.goto('/#/customers');
    await expect(page.getByRole('heading', { name: /Customers/i }).first()).toBeVisible();
    await page.getByRole('button', { name: /Add Customer/i }).first().click();
    await page.locator('#cust-legalName').fill('E2E Test Poultry Farm');
    await page.locator('#cust-bill-line1').fill('Survey 14, NH-65');
    await page.locator('#cust-bill-city').fill('Sangareddy');
    await page.locator('#cust-bill-state').selectOption('36');
    await page.locator('#cust-bill-pinCode').fill('502001');
    await page.getByRole('button', { name: /Save Customer/i }).click();
    await expect(page.getByText('E2E Test Poultry Farm').first()).toBeVisible();

    // 2. Create encrypted backup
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

    // Confirm passphrase is never stored in localStorage or sessionStorage
    const storageDump = await page.evaluate(() => ({
      local: JSON.stringify(localStorage),
      session: JSON.stringify(sessionStorage),
    }));
    expect(storageDump.local).not.toContain(pass);
    expect(storageDump.session).not.toContain(pass);

    // 3. Reject wrong passphrase on Restore tab
    await page.getByRole('tab', { name: /Restore Backup/i }).click();
    await page.locator('#restore-file').setInputFiles(filePath!);
    await page.locator('#restore-passphrase').fill('WrongPass#0000');
    await page.getByRole('button', { name: /Decrypt & Preview Backup/i }).click();
    await expect(page.getByText(/Unable to decrypt backup/i).first()).toBeVisible();

    // 4. Decrypt & preview with correct passphrase, verify confirmation gate, execute Full Replace Restore
    await page.locator('#restore-passphrase').fill(pass);
    await page.getByRole('button', { name: /Decrypt & Preview Backup/i }).click();
    await expect(page.getByRole('heading', { name: /Restore Preview/i })).toBeVisible();
    await expect(page.getByText(/Schema Compatible \(Exact\)/i)).toBeVisible();

    const confirmBtn = page.getByRole('button', { name: /Confirm Full Replace Restore/i });
    await expect(confirmBtn).toBeDisabled();
    await page.getByRole('checkbox').check();
    await expect(confirmBtn).toBeEnabled();
    await confirmBtn.click();

    await expect(page.getByText(/Restore complete:/i).first()).toBeVisible();
    await expect(page.getByRole('button', { name: /Download Safety Backup/i })).toBeVisible();

    // 5. Verify restored customer still exists after reload
    await page.reload();
    await page.goto('/#/customers');
    await expect(page.getByText('E2E Test Poultry Farm').first()).toBeVisible();
  });

  test('serves manifest, activates service worker, reloads offline, navigates all 19 modules, saves records, opens reports, and creates encrypted backup offline', async ({
    page,
    context,
  }) => {
    const manifestResponse = await page.request.get('/manifest.webmanifest');
    expect(manifestResponse.status()).toBe(200);
    const manifest = await manifestResponse.json();
    expect(manifest.short_name).toBe('StoneLedger');
    expect(manifest.display).toBe('standalone');
    expect(manifest.theme_color).toBe('#0F2442');

    // First online load — register SW
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /Operations & Financial Dashboard/i })).toBeVisible();

    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready;
      }
    });

    // Reload once online so the SW takes control of this client
    await page.reload();
    const hasController = await page.evaluate(async () => {
      if (!('serviceWorker' in navigator)) return false;
      await navigator.serviceWorker.ready;
      return Boolean(navigator.serviceWorker.controller);
    });
    expect(hasController).toBe(true);

    // Go completely offline
    await context.setOffline(true);

    // Hard reload while offline — must serve app shell from Service Worker!
    await page.reload();
    await expect(page.getByRole('heading', { name: /Operations & Financial Dashboard/i })).toBeVisible();
    await expect(
      page.getByRole('status').filter({ hasText: /Offline Mode/i }).first()
    ).toBeVisible();

    // Navigate all 19 modules offline
    for (const mod of ALL_MODULE_HASHES) {
      await page.goto(`/#/${mod.hash}`);
      await expect(page.getByRole('heading', { name: mod.heading }).first()).toBeVisible();
    }

    // Create and save a record offline
    await page.goto('/#/customers');
    await page.getByRole('button', { name: /Add Customer/i }).first().click();
    await page.locator('#cust-legalName').fill('Offline Saved Farm');
    await page.locator('#cust-bill-line1').fill('Village Road 5');
    await page.locator('#cust-bill-city').fill('Zaheerabad');
    await page.locator('#cust-bill-state').selectOption('36');
    await page.locator('#cust-bill-pinCode').fill('502220');
    await page.getByRole('button', { name: /Save Customer/i }).click();
    await expect(page.getByText('Offline Saved Farm').first()).toBeVisible();

    // Open Reports offline
    await page.goto('/#/reports');
    await expect(page.getByRole('heading', { name: /Reports/i }).first()).toBeVisible();

    // Open E-Way Bill Centre offline
    await page.goto('/#/eway-bill');
    await expect(page.getByRole('heading', { name: /E-Way Bill/i }).first()).toBeVisible();

    // Create encrypted backup offline
    await page.goto('/#/backup');
    await page.locator('#backup-passphrase').fill('OfflinePass#2026');
    await page.locator('#backup-confirm').fill('OfflinePass#2026');
    const dlPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: /Create Encrypted Backup/i }).click();
    const dl = await dlPromise;
    expect(dl.suggestedFilename()).toMatch(/\.stledger$/);

    await context.setOffline(false);
  });

  test('renders Install App instructions and developer contact in Settings without automatic popup', async ({
    page,
  }) => {
    await page.goto('/#/settings');
    await page.getByRole('tab', { name: /Install App & About/i }).click();
    await expect(page.getByText(/Chrome \/ Edge \(Desktop\)/i)).toBeVisible();
    await expect(page.getByText(/yarramalamaheshbabu@gmail.com/i)).toBeVisible();
    await expect(page.getByText(/19 of 19 Ready/i)).toBeVisible();
  });
});
