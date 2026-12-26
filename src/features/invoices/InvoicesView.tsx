import React from 'react';
import { AlertTriangle, FolderOpen } from 'lucide-react';
import type { ModuleId } from '@/src/config/navigation';
import type {
  AppSettings,
  BusinessProfile,
  Customer,
  Product,
  SalesOrder,
  PurchaseOrder,
  Supplier,
} from '@/src/db/types';
import { Button } from '@/src/components/ui/button';
import { listAllCloudRecords } from '@/src/lib/cloudData';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { PurchaseInvoicesPanel } from './PurchaseInvoicesPanel';
import { SalesDocumentPanel } from './SalesDocumentPanel';

interface InvoicesViewProps {
  settings: AppSettings;
  onNavigate: (id: ModuleId) => void;
}

export function InvoicesView({ settings, onNavigate }: InvoicesViewProps) {
  const [businessProfile, setBusinessProfile] = React.useState<BusinessProfile>();
  const [suppliers, setSuppliers] = React.useState<Supplier[]>([]);
  const [products, setProducts] = React.useState<Product[]>([]);
  const [purchaseOrders, setPurchaseOrders] = React.useState<PurchaseOrder[]>([]);
  const [customers, setCustomers] = React.useState<Customer[]>([]);
  const [salesOrders, setSalesOrders] = React.useState<SalesOrder[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);

  const refreshCloudMasters = React.useCallback(async () => {
    setLoadError(null);
    try {
      const [profileRows, supplierRows, productRows, purchaseOrderRows, customerRows, salesOrderRows] = await Promise.all([
        listAllCloudRecords<BusinessProfile>('businessProfiles'),
        listAllCloudRecords<Supplier>('suppliers'),
        listAllCloudRecords<Product>('products'),
        listAllCloudRecords<PurchaseOrder>('purchaseOrders'),
        listAllCloudRecords<Customer>('customers'),
        listAllCloudRecords<SalesOrder>('salesOrders'),
      ]);
      const profiles = profileRows.map((row) => row.record);
      setBusinessProfile(
        profiles.filter((profile) => profile.isActive).sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0]
        ?? profiles.sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0]
      );
      setSuppliers(supplierRows.map((row) => row.record));
      setProducts(productRows.map((row) => row.record));
      setPurchaseOrders(purchaseOrderRows.map((row) => row.record));
      setCustomers(customerRows.map((row) => row.record));
      setSalesOrders(salesOrderRows.map((row) => row.record));
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Unable to load invoice master data from the central database.');
      throw error;
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshCloudMasters().catch(() => undefined);
  }, [refreshCloudMasters]);

  return (
    <div className="space-y-5">
      {loadError && (
        <div className="flex flex-col gap-3 rounded-md border border-destructive/40 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span className="text-destructive">{loadError}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void refreshCloudMasters().catch(() => undefined)}>Retry cloud connection</Button>
        </div>
      )}
      {loading && <p className="text-sm text-muted-foreground">Loading invoice masters from the central database…</p>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Trade &amp; Billing · FY {settings.activeFinancialYear}
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
            GST Invoices &amp; Billing
          </h1>
          <p className="text-sm text-muted-foreground">
            Tax Invoices, Proforma Invoices, Supplier Purchase Invoice Records, and Credit/Debit
            Notes with immutable snapshots.
          </p>
        </div>

        <Button type="button" variant="outline" onClick={() => onNavigate('documents')}>
          <FolderOpen className="h-4 w-4" />
          Open Document Centre
        </Button>
      </div>

      {!businessProfile && (
        <div className="flex flex-col gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              Business Profile is not configured yet. Configure legal name, GSTIN, and state code
              before finalizing Tax Invoices.
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onNavigate('business-profile')}
          >
            Set Up Profile
          </Button>
        </div>
      )}

      <Tabs defaultValue="tax" className="space-y-4" >
        <TabsList>
          <TabsTrigger value="tax">Tax Invoices</TabsTrigger>
          <TabsTrigger value="proforma">Proforma Invoices</TabsTrigger>
          <TabsTrigger value="purchase">Purchase Invoices</TabsTrigger>
          <TabsTrigger value="notes">Credit / Debit Notes</TabsTrigger>
        </TabsList>

        <TabsContent value="tax">
          <SalesDocumentPanel mode="tax_invoice" settings={settings} businessProfile={businessProfile} customers={customers} suppliers={suppliers} products={products} salesOrders={salesOrders} />
        </TabsContent>

        <TabsContent value="proforma">
          <SalesDocumentPanel mode="proforma_invoice" settings={settings} businessProfile={businessProfile} customers={customers} suppliers={suppliers} products={products} salesOrders={salesOrders} />
        </TabsContent>

        <TabsContent value="purchase">
          <PurchaseInvoicesPanel
            settings={settings}
            businessProfile={businessProfile}
            suppliers={suppliers ?? []}
            products={products ?? []}
            purchaseOrders={purchaseOrders ?? []}
          />
        </TabsContent>

        <TabsContent value="notes">
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
            <strong>Credit / Debit Notes are temporarily unavailable during cloud migration.</strong>
            <p className="mt-1">Original-invoice adjustment limits, immutable snapshots, sequence allocation and linked document history must be cloud-backed before this workflow is enabled.</p>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  );
}
