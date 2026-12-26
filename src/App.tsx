import React from 'react';
import { Toaster, toast } from 'sonner';
import { createDefaultSettings } from '@/src/db/database';
import type { AppSettings } from '@/src/db/types';
import {
  fetchCloudStatus,
  notifyCloudDataChanged,
  subscribeCloudDataChanges,
  type CloudDatabaseStatus,
} from '@/src/lib/cloudData';
import { loadCloudAppSettings } from '@/src/lib/cloudWorkspace';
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
import type { AuthenticatedCloudUser } from '@/src/features/auth/AuthGate';

const VALID_MODULE_IDS = new Set<string>(NAV_MODULES.map((m) => m.id));

function readModuleFromHash(): ModuleId {
  if (typeof window === 'undefined') return 'dashboard';
  const raw = window.location.hash.replace(/^#\/?/, '').trim();
  return VALID_MODULE_IDS.has(raw) ? (raw as ModuleId) : 'dashboard';
}

export interface AppProps {
  user?: AuthenticatedCloudUser;
  onSignOut?: () => void;
}

export default function App({ user, onSignOut }: AppProps = {}) {
  const [activeModule, setActiveModule] = React.useState<ModuleId>(() => readModuleFromHash());
  const [cloudReady, setCloudReady] = React.useState(false);
  const [cloudError, setCloudError] = React.useState<string | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const [settings, setSettings] = React.useState<AppSettings>(() => createDefaultSettings());
  const [settingsRevision, setSettingsRevision] = React.useState(0);
  const [cloudStatus, setCloudStatus] = React.useState<CloudDatabaseStatus | null>(null);

  const loadCloudState = React.useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    setCloudError(null);
    try {
      const [loadedSettings, status] = await Promise.all([
        loadCloudAppSettings(),
        fetchCloudStatus(),
      ]);
      setSettings(loadedSettings.settings);
      setSettingsRevision(loadedSettings.revision);
      setCloudStatus(status);
      setCloudReady(true);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Unable to load workspace from Cloudflare D1.';
      if (showSpinner) {
        toast.error(msg);
      } else {
        setCloudError(msg);
      }
    } finally {
      if (showSpinner) setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    void loadCloudState(false);
  }, [loadCloudState]);

  React.useEffect(() => {
    return subscribeCloudDataChanges((tables) => {
      if (tables.includes('settings')) {
        void loadCloudAppSettings()
          .then((res) => {
            setSettings(res.settings);
            setSettingsRevision(res.revision);
          })
          .catch(() => {
            // Active views surface errors directly on user action
          });
      }
      void fetchCloudStatus()
        .then(setCloudStatus)
        .catch(() => {
          // ignore silent background count refresh failure
        });
    });
  }, []);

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

  const handleGlobalRefresh = React.useCallback(async () => {
    await loadCloudState(true);
    notifyCloudDataChanged(['settings']);
    toast.success('Synced latest records from StoneLedger Cloud.');
  }, [loadCloudState]);

  if (cloudError) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="max-w-md rounded-lg border border-border bg-card p-6 text-center space-y-4">
          <h1 className="font-display text-xl font-bold text-navy-900">
            Cloud Database Unavailable
          </h1>
          <p className="text-sm text-muted-foreground">{cloudError}</p>
          <p className="text-xs text-muted-foreground">
            StoneLedger uses Cloudflare D1 as its single source of truth and never falls back silently
            to local browser storage.
          </p>
          <div className="flex justify-center gap-2">
            <Button type="button" onClick={() => void loadCloudState(false)}>
              Retry Connection
            </Button>
            {onSignOut && (
              <Button type="button" variant="outline" onClick={onSignOut}>
                Sign Out
              </Button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!cloudReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="space-y-2 text-center">
          <div className="font-display text-lg font-bold tracking-[0.04em] text-navy-900">
            STONELEDGER
          </div>
          <p className="text-sm text-muted-foreground">Loading shared cloud workspace...</p>
        </div>
      </div>
    );
  }

  const currentModule = getModuleById(activeModule);

  return (
    <>
      <AppShell
        activeModule={activeModule}
        onSelectModule={handleNavigate}
        activeFY={settings.activeFinancialYear}
        user={user}
        cloudRecordCount={cloudStatus?.total}
        refreshing={refreshing}
        onRefresh={() => void handleGlobalRefresh()}
        onSignOut={onSignOut}
      >
        {activeModule === 'dashboard' && (
          <DashboardView settings={settings} onNavigate={handleNavigate} />
        )}
        {activeModule === 'business-profile' && (
          <BusinessProfileView settings={settings} />
        )}
        {activeModule === 'customers' && <CustomersView />}
        {activeModule === 'suppliers' && <SuppliersView />}
        {activeModule === 'products' && <ProductsView />}
        {activeModule === 'purchase-orders' && (
          <PurchaseOrdersView settings={settings} />
        )}
        {activeModule === 'sales-orders' && (
          <SalesOrdersView settings={settings} />
        )}
        {activeModule === 'invoices' && (
          <InvoicesView settings={settings} onNavigate={handleNavigate} />
        )}
        {activeModule === 'transport' && <TransportView />}
        {activeModule === 'dispatches' && <DispatchesView onNavigate={handleNavigate} />}
        {activeModule === 'eway-bill' && <EwayBillCentreView />}
        {activeModule === 'payments' && <PaymentsView settings={settings} />}
        {activeModule === 'expenses' && <ExpensesView settings={settings} />}
        {activeModule === 'customer-ledger' && (
          <PartyLedgerView mode="customer" settings={settings} />
        )}
        {activeModule === 'supplier-ledger' && (
          <PartyLedgerView mode="supplier" settings={settings} />
        )}
        {activeModule === 'reports' && <ReportsView settings={settings} />}
        {activeModule === 'documents' && (
          <DocumentCentreView settings={settings} onNavigate={handleNavigate} />
        )}
        {activeModule === 'backup' && (
          <BackupRestoreView
            settings={settings}
            settingsRevision={settingsRevision}
            onSettingsUpdated={(next, rev) => {
              setSettings(next);
              setSettingsRevision(rev);
            }}
          />
        )}
        {activeModule === 'settings' && (
          <SettingsView
            settings={settings}
            settingsRevision={settingsRevision}
            onSettingsUpdated={(next, rev) => {
              setSettings(next);
              setSettingsRevision(rev);
            }}
          />
        )}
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
