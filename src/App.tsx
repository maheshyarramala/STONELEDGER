import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Toaster } from 'sonner';
import { db, initializeDatabase, createDefaultSettings } from '@/src/db/database';
import { getModuleById, NAV_MODULES, type ModuleId } from '@/src/config/navigation';
import { AppShell } from '@/src/components/layout/AppShell';
import { DashboardView } from '@/src/features/dashboard/DashboardView';
import { BusinessProfileView } from '@/src/features/business-profile/BusinessProfileView';
import { CustomersView } from '@/src/features/customers/CustomersView';
import { SuppliersView } from '@/src/features/suppliers/SuppliersView';
import { ProductsView } from '@/src/features/products/ProductsView';
import { PurchaseOrdersView } from '@/src/features/orders/PurchaseOrdersView';
import { SalesOrdersView } from '@/src/features/orders/SalesOrdersView';
import { InvoicesView } from '@/src/features/invoices/InvoicesView';
import { TransportView } from '@/src/features/transport/TransportView';
import { DispatchesView } from '@/src/features/dispatches/DispatchesView';
import { EwayBillCentreView } from '@/src/features/eway-bill/EwayBillCentreView';
import { PaymentsView } from '@/src/features/payments/PaymentsView';
import { ExpensesView } from '@/src/features/expenses/ExpensesView';
import { PartyLedgerView } from '@/src/features/ledgers/PartyLedgerView';
import { ReportsView } from '@/src/features/reports/ReportsView';
import { DocumentCentreView } from '@/src/features/documents/DocumentCentreView';
import { BackupRestoreView } from '@/src/features/backup/BackupRestoreView';
import { SettingsView } from '@/src/features/settings/SettingsView';
import { ModuleBlueprintView } from '@/src/features/shared/ModuleBlueprintView';
import { Button } from '@/src/components/ui/button';

const VALID_MODULE_IDS = new Set<string>(NAV_MODULES.map((m) => m.id));

function readModuleFromHash(): ModuleId {
  if (typeof window === 'undefined') return 'dashboard';
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  return VALID_MODULE_IDS.has(raw) ? (raw as ModuleId) : 'dashboard';
}

export default function App() {
  const [activeModule, setActiveModule] = React.useState<ModuleId>(() => readModuleFromHash());
  const [dbReady, setDbReady] = React.useState(false);
  const [dbError, setDbError] = React.useState<string | null>(null);

  const bootDatabase = React.useCallback(async () => {
    setDbError(null);
    try {
      await initializeDatabase(db);
      setDbReady(true);
    } catch (err) {
      const obj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : null;
      const msg =
        err instanceof Error
          ? err.message
          : obj && typeof obj.message === 'string'
            ? `${typeof obj.name === 'string' ? `${obj.name}: ` : ''}${obj.message}`
            : 'Failed to open local IndexedDB database in this browser.';
      setDbError(msg);
    }
  }, []);

  React.useEffect(() => {
    void bootDatabase();
  }, [bootDatabase]);

  React.useEffect(() => {
    const onHashChange = () => {
      setActiveModule(readModuleFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const handleNavigate = React.useCallback((id: ModuleId) => {
    setActiveModule(id);
    if (typeof window !== 'undefined') {
      const nextHash = `#/${id}`;
      if (window.location.hash !== nextHash) {
        window.location.hash = nextHash;
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
  }, []);

  const settings = useLiveQuery(
    () => (dbReady ? db.settings.get('app_settings') : undefined),
    [dbReady]
  );

  if (dbError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="max-w-md rounded-lg border border-border bg-card p-6 text-center space-y-4">
          <h1 className="font-display text-xl font-bold text-navy-900">
            Local Database Unavailable
          </h1>
          <p className="text-sm text-muted-foreground">{dbError}</p>
          <p className="text-xs text-muted-foreground">
            Ensure IndexedDB is enabled in your browser and private browsing restrictions are not
            blocking storage.
          </p>
          <Button type="button" onClick={() => void bootDatabase()}>
            Retry Connection
          </Button>
        </div>
      </div>
    );
  }

  if (!dbReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="space-y-2 text-center">
          <div className="font-display text-lg font-bold tracking-[0.04em] text-navy-900">
            STONELEDGER
          </div>
          <p className="text-sm text-muted-foreground">Opening local IndexedDB workspace...</p>
        </div>
      </div>
    );
  }

  const resolvedSettings = settings ?? createDefaultSettings();
  const currentModule = getModuleById(activeModule);

  return (
    <>
      <AppShell
        activeModule={activeModule}
        onSelectModule={handleNavigate}
        activeFY={resolvedSettings.activeFinancialYear}
      >
        {activeModule === 'dashboard' && (
          <DashboardView settings={resolvedSettings} onNavigate={handleNavigate} />
        )}
        {activeModule === 'business-profile' && (
          <BusinessProfileView settings={resolvedSettings} />
        )}
        {activeModule === 'customers' && <CustomersView />}
        {activeModule === 'suppliers' && <SuppliersView />}
        {activeModule === 'products' && <ProductsView />}
        {activeModule === 'purchase-orders' && (
          <PurchaseOrdersView settings={resolvedSettings} />
        )}
        {activeModule === 'sales-orders' && (
          <SalesOrdersView settings={resolvedSettings} />
        )}
        {activeModule === 'invoices' && (
          <InvoicesView settings={resolvedSettings} onNavigate={handleNavigate} />
        )}
        {activeModule === 'transport' && <TransportView />}
        {activeModule === 'dispatches' && <DispatchesView onNavigate={handleNavigate} />}
        {activeModule === 'eway-bill' && <EwayBillCentreView />}
        {activeModule === 'payments' && <PaymentsView settings={resolvedSettings} />}
        {activeModule === 'expenses' && <ExpensesView settings={resolvedSettings} />}
        {activeModule === 'customer-ledger' && (
          <PartyLedgerView mode="customer" settings={resolvedSettings} />
        )}
        {activeModule === 'supplier-ledger' && (
          <PartyLedgerView mode="supplier" settings={resolvedSettings} />
        )}
        {activeModule === 'reports' && <ReportsView settings={resolvedSettings} />}
        {activeModule === 'documents' && (
          <DocumentCentreView settings={resolvedSettings} onNavigate={handleNavigate} />
        )}
        {activeModule === 'backup' && <BackupRestoreView settings={resolvedSettings} />}
        {activeModule === 'settings' && <SettingsView settings={resolvedSettings} />}
        {![
          'dashboard',
          'business-profile',
          'customers',
          'suppliers',
          'products',
          'purchase-orders',
          'sales-orders',
          'invoices',
          'transport',
          'dispatches',
          'eway-bill',
          'payments',
          'expenses',
          'customer-ledger',
          'supplier-ledger',
          'reports',
          'documents',
          'backup',
          'settings',
        ].includes(activeModule) && (
          <ModuleBlueprintView module={currentModule} onNavigate={handleNavigate} />
        )}
      </AppShell>
      <Toaster position="top-right" richColors closeButton />
    </>
  );
}
