import { useLiveQuery } from 'dexie-react-hooks';
import { AlertTriangle, FolderOpen } from 'lucide-react';
import { db } from '@/src/db/database';
import { getActiveBusinessProfile } from '@/src/db/masters';
import type { ModuleId } from '@/src/config/navigation';
import type {
  AppSettings,
  BusinessProfile,
  Customer,
  Product,
  PurchaseOrder,
  SalesOrder,
  Supplier,
} from '@/src/db/types';
import { Button } from '@/src/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { SalesDocumentPanel } from './SalesDocumentPanel';
import { PurchaseInvoicesPanel } from './PurchaseInvoicesPanel';
import { AdjustmentNotesPanel } from './AdjustmentNotesPanel';

interface InvoicesViewProps {
  settings: AppSettings;
  onNavigate: (id: ModuleId) => void;
}

export function InvoicesView({ settings, onNavigate }: InvoicesViewProps) {
  const businessProfile = useLiveQuery(
    async (): Promise<BusinessProfile | undefined> => getActiveBusinessProfile(db),
    []
  );
  const customers = useLiveQuery(async (): Promise<Customer[]> => db.customers.toArray(), []);
  const suppliers = useLiveQuery(async (): Promise<Supplier[]> => db.suppliers.toArray(), []);
  const products = useLiveQuery(async (): Promise<Product[]> => db.products.toArray(), []);
  const salesOrders = useLiveQuery(async (): Promise<SalesOrder[]> => db.salesOrders.toArray(), []);
  const purchaseOrders = useLiveQuery(
    async (): Promise<PurchaseOrder[]> => db.purchaseOrders.toArray(),
    []
  );

  return (
    <div className="space-y-5">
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

      <Tabs defaultValue="tax" className="space-y-4">
        <TabsList>
          <TabsTrigger value="tax">Tax Invoices</TabsTrigger>
          <TabsTrigger value="proforma">Proforma Invoices</TabsTrigger>
          <TabsTrigger value="purchase">Purchase Invoices</TabsTrigger>
          <TabsTrigger value="notes">Credit / Debit Notes</TabsTrigger>
        </TabsList>

        <TabsContent value="tax">
          <SalesDocumentPanel
            mode="tax_invoice"
            settings={settings}
            businessProfile={businessProfile}
            customers={customers ?? []}
            suppliers={suppliers ?? []}
            products={products ?? []}
            salesOrders={salesOrders ?? []}
          />
        </TabsContent>

        <TabsContent value="proforma">
          <SalesDocumentPanel
            mode="proforma_invoice"
            settings={settings}
            businessProfile={businessProfile}
            customers={customers ?? []}
            suppliers={suppliers ?? []}
            products={products ?? []}
            salesOrders={salesOrders ?? []}
          />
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
          <AdjustmentNotesPanel
            settings={settings}
            businessProfile={businessProfile}
            products={products ?? []}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}
