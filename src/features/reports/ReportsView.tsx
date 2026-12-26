import React from 'react';
import { CloudFinanceReconciliation } from './CloudFinanceReconciliation';
import { toast } from 'sonner';
import { AlertTriangle, BarChart3, Download, FileText, RefreshCw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { listAllCloudRecords, subscribeCloudDataChanges } from '@/src/lib/cloudData';
import {
  AGEING_BUCKET_LABELS,
  buildTransporterPayableSummaries,
  computeFinancialReport,
  EXPENSE_CATEGORY_LABELS,
} from '@/src/lib/finance';
import { downloadCsv } from '@/src/lib/finance/csv';
import {
  generateExpenseReportPdf,
  generateGstSummaryPdf,
  generateOutstandingReportPdf,
  generateProfitAndLossPdf,
  generatePurchaseReportPdf,
  generateSalesReportPdf,
} from '@/src/lib/pdf/financePdf';
import { formatINR, formatQuantity, getTodayISO, roundCurrency } from '@/src/lib/format';
import type {
  AdvanceRecord,
  AppSettings,
  BusinessProfile,
  Customer,
  ExpenseCategoryRecord,
  ExpenseRecord,
  FinancialAdjustmentRecord,
  LorryHireRecord,
  OpeningBalanceRecord,
  PaymentRecord,
  PurchaseInvoice,
  PurchaseOrder,
  SalesInvoice,
  SalesOrder,
  Supplier,
  Transporter,
  Trip,
} from '@/src/db/types';
import { OrderDocumentPreviewModal } from '@/src/components/shared/OrderDocumentPreviewModal';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { SelectNative } from '@/src/components/ui/select-native';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/src/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';

interface ReportsViewProps {
  settings: AppSettings;
}

export function ReportsView({ settings }: ReportsViewProps) {
  const [activeTab, setActiveTab] = React.useState('sales');
  const [fyFilter, setFyFilter] = React.useState(settings.activeFinancialYear);
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [asOfDate, setAsOfDate] = React.useState(getTodayISO());

  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);

  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [raw, setRaw] = React.useState<{
    biz?: BusinessProfile;
    salesInvoices: SalesInvoice[];
    purchaseInvoices: PurchaseInvoice[];
    purchaseOrders: PurchaseOrder[];
    salesOrders: SalesOrder[];
    trips: Trip[];
    lorryHires: LorryHireRecord[];
    payments: PaymentRecord[];
    advances: AdvanceRecord[];
    manualExpenses: ExpenseRecord[];
    customers: Customer[];
    suppliers: Supplier[];
    transporters: Transporter[];
    openingBalances: OpeningBalanceRecord[];
    adjustments: FinancialAdjustmentRecord[];
    categoryLabels: Record<string, string>;
  } | null>(null);

  const loadReports = React.useCallback(async () => {
    setLoadError(null);
    try {
      const [
        bizRows,
        salesInvoices,
        purchaseInvoices,
        purchaseOrders,
        salesOrders,
        trips,
        lorryHires,
        payments,
        advances,
        manualExpenses,
        customers,
        suppliers,
        transporters,
        openingBalances,
        adjustments,
        categories,
      ] = await Promise.all([
        listAllCloudRecords<BusinessProfile>('businessProfiles'),
        listAllCloudRecords<SalesInvoice>('salesInvoices'),
        listAllCloudRecords<PurchaseInvoice>('purchaseInvoices'),
        listAllCloudRecords<PurchaseOrder>('purchaseOrders'),
        listAllCloudRecords<SalesOrder>('salesOrders'),
        listAllCloudRecords<Trip>('trips'),
        listAllCloudRecords<LorryHireRecord>('lorryHires'),
        listAllCloudRecords<PaymentRecord>('payments'),
        listAllCloudRecords<AdvanceRecord>('advances'),
        listAllCloudRecords<ExpenseRecord>('expenses'),
        listAllCloudRecords<Customer>('customers'),
        listAllCloudRecords<Supplier>('suppliers'),
        listAllCloudRecords<Transporter>('transporters'),
        listAllCloudRecords<OpeningBalanceRecord>('openingBalances'),
        listAllCloudRecords<FinancialAdjustmentRecord>('financialAdjustments'),
        listAllCloudRecords<ExpenseCategoryRecord>('expenseCategories'),
      ]);
      const profiles = bizRows.map((r) => r.record);
      const biz =
        profiles.find((p) => p.isActive) ??
        [...profiles].sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
      const categoryLabels: Record<string, string> = { ...EXPENSE_CATEGORY_LABELS };
      for (const c of categories) categoryLabels[c.record.slug] = c.record.label;
      setRaw({
        biz,
        salesInvoices: salesInvoices.map((r) => r.record),
        purchaseInvoices: purchaseInvoices.map((r) => r.record),
        purchaseOrders: purchaseOrders.map((r) => r.record),
        salesOrders: salesOrders.map((r) => r.record),
        trips: trips.map((r) => r.record),
        lorryHires: lorryHires.map((r) => r.record),
        payments: payments.map((r) => r.record),
        advances: advances.map((r) => r.record),
        manualExpenses: manualExpenses.map((r) => r.record),
        customers: customers.map((r) => r.record),
        suppliers: suppliers.map((r) => r.record),
        transporters: transporters.map((r) => r.record),
        openingBalances: openingBalances.map((r) => r.record),
        adjustments: adjustments.map((r) => r.record),
        categoryLabels,
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load reports from Cloudflare D1.');
    }
  }, []);

  React.useEffect(() => {
    void loadReports();
    return subscribeCloudDataChanges(() => {
      void loadReports();
    });
  }, [loadReports]);

  const report = React.useMemo(() => {
    if (!raw) return null;
    return computeFinancialReport({
      ...raw,
      financialYear: fyFilter,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      asOfDate,
    });
  }, [raw, fyFilter, dateFrom, dateTo, asOfDate]);

  const transporterSummaries = React.useMemo(() => {
    if (!raw) return [];
    return buildTransporterPayableSummaries({
      transporters: raw.transporters,
      lorryHires: raw.lorryHires,
      payments: raw.payments,
      advances: raw.advances,
    });
  }, [raw]);

  const availableFYs = React.useMemo(() => {
    const s = new Set<string>([settings.activeFinancialYear]);
    for (const i of raw?.salesInvoices ?? []) if (i.financialYear) s.add(i.financialYear);
    for (const i of raw?.purchaseInvoices ?? []) if (i.financialYear) s.add(i.financialYear);
    return Array.from(s).sort().reverse();
  }, [raw, settings.activeFinancialYear]);

  const periodLabel = fyFilter === 'all' ? 'All FYs' : `FY ${fyFilter}`;

  const openPdf = async (fn: () => Promise<Uint8Array>, title: string, file: string) => {
    try {
      const bytes = await fn();
      setPreviewTitle(title);
      setPreviewFile(file);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF generation failed.');
    }
  };

  if (loadError && !report) {
    return (
      <div role="alert" className="mx-auto max-w-lg rounded-md border border-rose-200 bg-rose-50 p-6 text-center space-y-3">
        <p className="text-sm font-medium text-rose-800">{loadError}</p>
        <Button type="button" variant="outline" size="sm" onClick={() => void loadReports()}>
          <RefreshCw className="h-4 w-4" /> Retry Loading Reports
        </Button>
      </div>
    );
  }

  if (!report) {
    return <div className="py-12 text-center text-sm text-muted-foreground">Computing live reports from Cloudflare D1...</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Finance &amp; Books · Management Analytics</p>
          <div className="flex items-center gap-2">
            <BarChart3 className="h-6 w-6 text-primary" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">Financial Reports</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Sales, purchases, tonnage, receivables/payables ageing, expenses, transparent Management P&amp;L, and GST Summary — computed from Cloudflare D1.
          </p>
        </div>
      </div>

      {/* Period Filter Bar */}
      <Card>
        <CardContent className="p-4 grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div className="space-y-1">
            <Label>Financial Year</Label>
            <SelectNative value={fyFilter} onChange={(e) => setFyFilter(e.target.value)}>
              <option value="all">All Financial Years</option>
              {availableFYs.map((fy) => (
                <option key={fy} value={fy}>FY {fy}</option>
              ))}
            </SelectNative>
          </div>
          <div className="space-y-1">
            <Label>From Date</Label>
            <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>To Date</Label>
            <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label>Ageing As-Of Date</Label>
            <Input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="sales">Sales</TabsTrigger>
          <TabsTrigger value="purchases">Purchases</TabsTrigger>
          <TabsTrigger value="quantities">Quantities &amp; Transport</TabsTrigger>
          <TabsTrigger value="outstanding">Receivables &amp; Payables</TabsTrigger>
          <TabsTrigger value="expenses">Expenses</TabsTrigger>
          <TabsTrigger value="pnl">Management P&amp;L</TabsTrigger>
          <TabsTrigger value="gst">GST Summary</TabsTrigger>
          <TabsTrigger value="cloud-reconciliation">Cloud Reconciliation</TabsTrigger>
        </TabsList>

        {/* SALES */}
        <TabsContent value="sales" className="mt-4 space-y-4">
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadCsv(
                  `sales_by_customer_${periodLabel}.csv`,
                  ['Customer', 'Invoices', 'Taxable Value', 'Gross Value'],
                  report.sales.byCustomer.map((c) => [c.name, c.count, c.taxableValue, c.grossValue])
                )
              }
            >
              <Download className="h-4 w-4" />
              CSV
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() =>
                void openPdf(
                  () => generateSalesReportPdf(report, periodLabel, raw?.biz),
                  'Sales Report',
                  `sales_report_${periodLabel}.pdf`
                )
              }
            >
              <FileText className="h-4 w-4" />
              Sales PDF
            </Button>
          </div>
          <Card>
            <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
              <KpiCell label="Finalized Invoices" value={String(report.sales.invoiceCount)} />
              <KpiCell label="Taxable Sales (Ex-GST)" value={formatINR(report.sales.taxableValue)} />
              <KpiCell label="GST Collected" value={formatINR(report.sales.gstCollected)} />
              <KpiCell label="Net Sales (After CN/DN)" value={formatINR(report.sales.netSalesTaxable)} />
            </div>
          </Card>

          {report.sales.byMonth.length > 0 && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Monthly Sales (Excl. GST)</CardTitle></CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={report.sales.byMonth}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="month" fontSize={11} />
                    <YAxis fontSize={11} />
                    <Tooltip formatter={(v) => formatINR(Number(v ?? 0))} />
                    <Bar dataKey="taxableValue" name="Taxable Sales" fill="#0f2442" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Sales by Customer</CardTitle></CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Customer</TableHead>
                    <TableHead className="text-right">Invoices</TableHead>
                    <TableHead className="text-right">Taxable Value</TableHead>
                    <TableHead className="pr-5 text-right">Gross Value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.sales.byCustomer.length === 0 ? (
                    <TableRow><TableCell colSpan={4} className="py-6 text-center text-sm text-muted-foreground">No finalized sales invoices in this period.</TableCell></TableRow>
                  ) : report.sales.byCustomer.map((c) => (
                    <TableRow key={c.customerUid}>
                      <TableCell className="pl-5 font-medium">{c.name}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{c.count}</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(c.taxableValue)}</TableCell>
                      <TableCell className="pr-5 text-right font-mono text-xs font-semibold tabular-nums">{formatINR(c.grossValue)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* PURCHASES */}
        <TabsContent value="purchases" className="mt-4 space-y-4">
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadCsv(
                  `purchases_by_supplier_${periodLabel}.csv`,
                  ['Supplier', 'Bills', 'Taxable Value', 'Gross Value'],
                  report.purchases.bySupplier.map((s) => [s.name, s.count, s.taxableValue, s.grossValue])
                )
              }
            >
              <Download className="h-4 w-4" />
              CSV
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() =>
                void openPdf(
                  () => generatePurchaseReportPdf(report, periodLabel, raw?.biz),
                  'Purchase Report',
                  `purchase_report_${periodLabel}.pdf`
                )
              }
            >
              <FileText className="h-4 w-4" />
              Purchase PDF
            </Button>
          </div>
          <Card>
            <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
              <KpiCell label="Supplier Invoices" value={String(report.purchases.invoiceCount)} />
              <KpiCell label="Purchases (Ex-GST)" value={formatINR(report.purchases.taxableValue)} />
              <KpiCell label="GST Recorded" value={formatINR(report.purchases.gstRecorded)} />
              <KpiCell label="PO vs Invoice Diff" value={formatINR(report.purchases.poVsInvoiceDiff)} />
            </div>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Purchases by Supplier / Factory</CardTitle></CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Supplier</TableHead>
                    <TableHead className="text-right">Bills</TableHead>
                    <TableHead className="text-right">Taxable Value</TableHead>
                    <TableHead className="pr-5 text-right">Gross Value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.purchases.bySupplier.length === 0 ? (
                    <TableRow><TableCell colSpan={4} className="py-6 text-center text-sm text-muted-foreground">No supplier invoices in this period.</TableCell></TableRow>
                  ) : report.purchases.bySupplier.map((s) => (
                    <TableRow key={s.supplierUid}>
                      <TableCell className="pl-5 font-medium">{s.name}</TableCell>
                      <TableCell className="text-right font-mono text-xs">{s.count}</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(s.taxableValue)}</TableCell>
                      <TableCell className="pr-5 text-right font-mono text-xs font-semibold tabular-nums">{formatINR(s.grossValue)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* QUANTITIES & TRANSPORT */}
        <TabsContent value="quantities" className="mt-4 space-y-4">
          <Card>
            <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
              <KpiCell label="Trips Recorded" value={String(report.quantities.tripCount)} />
              <KpiCell label="Delivered Tonnage" value={formatQuantity(report.quantities.totalDeliveredMT, 'MT')} />
              <KpiCell label="Short Quantity" value={formatQuantity(report.quantities.totalShortQty, 'MT')} />
              <KpiCell label="Excess Quantity" value={formatQuantity(report.quantities.totalExcessQty, 'MT')} />
            </div>
          </Card>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">By Vehicle</CardTitle></CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">Vehicle</TableHead>
                      <TableHead className="text-right">Trips</TableHead>
                      <TableHead className="text-right">Loaded (MT)</TableHead>
                      <TableHead className="pr-5 text-right">Delivered (MT)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.quantities.byVehicle.map((v) => (
                      <TableRow key={v.vehicleNumber}>
                        <TableCell className="pl-5 font-mono text-xs">{v.vehicleNumber}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{v.trips}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{v.loadedQty.toFixed(3)}</TableCell>
                        <TableCell className="pr-5 text-right font-mono text-xs">{v.deliveredQty.toFixed(3)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">By Transporter</CardTitle></CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">Transporter</TableHead>
                      <TableHead className="text-right">Trips</TableHead>
                      <TableHead className="text-right">Loaded (MT)</TableHead>
                      <TableHead className="pr-5 text-right">Delivered (MT)</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.quantities.byTransporter.map((t) => (
                      <TableRow key={t.name}>
                        <TableCell className="pl-5 text-sm font-medium">{t.name}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{t.trips}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{t.loadedQty.toFixed(3)}</TableCell>
                        <TableCell className="pr-5 text-right font-mono text-xs">{t.deliveredQty.toFixed(3)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* RECEIVABLES & PAYABLES */}
        <TabsContent value="outstanding" className="mt-4 space-y-4">
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                void openPdf(
                  () =>
                    generateOutstandingReportPdf(
                      'CUSTOMER OUTSTANDING & AGEING',
                      (() => {
                        const grouped = new Map<string, { name: string; docCount: number; totalValue: number; balanceDue: number }>();
                        for (const inv of raw?.salesInvoices ?? []) {
                          if (inv.documentKind !== 'tax_invoice' || inv.status === 'draft' || inv.status === 'cancelled') continue;
                          const cur = grouped.get(inv.customerUid) ?? {
                            name: inv.billToSnapshot?.legalName || 'Unknown Customer',
                            docCount: 0,
                            totalValue: 0,
                            balanceDue: 0,
                          };
                          cur.docCount += 1;
                          cur.totalValue = roundCurrency(cur.totalValue + inv.totalAmount);
                          cur.balanceDue = roundCurrency(cur.balanceDue + inv.balanceDue);
                          grouped.set(inv.customerUid, cur);
                        }
                        return Array.from(grouped.values())
                          .map((c) => ({
                            name: c.name,
                            docCount: c.docCount,
                            totalValue: c.totalValue,
                            settled: roundCurrency(Math.max(0, c.totalValue - c.balanceDue)),
                            balanceDue: c.balanceDue,
                          }))
                          .sort((a, b) => b.balanceDue - a.balanceDue);
                      })(),
                      report.receivablesPayables.customerAgeing,
                      asOfDate,
                      raw?.biz
                    ),
                  'Customer Outstanding Report',
                  `customer_outstanding_${asOfDate}.pdf`
                )
              }
            >
              <FileText className="h-4 w-4" />
              Customer Ageing PDF
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                void openPdf(
                  () =>
                    generateOutstandingReportPdf(
                      'TRANSPORTER PAYABLES',
                      transporterSummaries.map((t) => ({
                        name: t.transporterName,
                        docCount: t.voucherCount,
                        totalValue: t.totalPayable,
                        settled: roundCurrency(t.totalAdvancesPaid + t.totalPaymentsSettled),
                        balanceDue: t.balancePayable,
                      })),
                      null,
                      asOfDate,
                      raw?.biz
                    ),
                  'Transporter Payables Report',
                  `transporter_payables_${asOfDate}.pdf`
                )
              }
            >
              <FileText className="h-4 w-4" />
              Transporter Payables PDF
            </Button>
          </div>
          <Card>
            <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
              <KpiCell label="Customer Receivables" value={formatINR(report.receivablesPayables.customerOutstanding)} />
              <KpiCell label="Supplier Payables" value={formatINR(report.receivablesPayables.supplierOutstanding)} />
              <KpiCell label="Transporter Payables" value={formatINR(report.receivablesPayables.transporterOutstanding)} />
              <KpiCell label="Unallocated Receipts" value={formatINR(report.receivablesPayables.unallocatedReceipts)} />
            </div>
          </Card>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Customer Ageing (As of {asOfDate})</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-3 gap-2">
                {(['not_due', '1_30', '31_60', '61_90', '90_plus'] as const).map((k) => (
                  <div key={k} className="rounded-md border border-border p-2.5">
                    <div className="text-[11px] text-muted-foreground">{AGEING_BUCKET_LABELS[k]}</div>
                    <div className="font-mono text-xs font-semibold tabular-nums">{formatINR(report.receivablesPayables.customerAgeing[k])}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Supplier Ageing (As of {asOfDate})</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-3 gap-2">
                {(['not_due', '1_30', '31_60', '61_90', '90_plus'] as const).map((k) => (
                  <div key={k} className="rounded-md border border-border p-2.5">
                    <div className="text-[11px] text-muted-foreground">{AGEING_BUCKET_LABELS[k]}</div>
                    <div className="font-mono text-xs font-semibold tabular-nums">{formatINR(report.receivablesPayables.supplierAgeing[k])}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        {/* EXPENSES */}
        <TabsContent value="expenses" className="mt-4 space-y-4">
          <div className="flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                downloadCsv(
                  `expenses_by_category_${periodLabel}.csv`,
                  ['Category', 'Entries', 'Total Amount'],
                  report.expenses.byCategory.map((c) => [c.label, c.count, c.amount])
                )
              }
            >
              <Download className="h-4 w-4" />
              CSV
            </Button>
            <Button
              type="button"
              size="sm"
              onClick={() =>
                void openPdf(
                  () => generateExpenseReportPdf(report, periodLabel, raw?.biz),
                  'Expense Report',
                  `expense_report_${periodLabel}.pdf`
                )
              }
            >
              <FileText className="h-4 w-4" />
              Expense PDF
            </Button>
          </div>
          <Card>
            <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
              <KpiCell label="Before GST" value={formatINR(report.expenses.totalBeforeGst)} />
              <KpiCell label="GST Recorded" value={formatINR(report.expenses.totalGst)} />
              <KpiCell label="Freight / Transport" value={formatINR(report.expenses.freightTotal)} />
              <KpiCell label="Other Operating" value={formatINR(report.expenses.otherOperatingTotal)} />
            </div>
          </Card>
          {report.expenses.byCategory.length > 0 && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Expenses by Category</CardTitle></CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={report.expenses.byCategory}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" fontSize={10} />
                    <YAxis fontSize={11} />
                    <Tooltip formatter={(v) => formatINR(Number(v ?? 0))} />
                    <Bar dataKey="amount" name="Amount" fill="#334155" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* MANAGEMENT P&L */}
        <TabsContent value="pnl" className="mt-4 space-y-4">
          <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              <strong>MANAGEMENT REPORT — NOT AN AUDITED FINANCIAL STATEMENT.</strong> GST input/output is strictly excluded from revenue, cost, and margin. Commission/agency underlying goods value is never counted as sales revenue.
            </span>
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              onClick={() =>
                void openPdf(
                  () => generateProfitAndLossPdf(report, periodLabel, raw?.biz),
                  'Management P&L Summary',
                  `management_pnl_${periodLabel}.pdf`
                )
              }
            >
              <FileText className="h-4 w-4" />
              P&amp;L PDF
            </Button>
          </div>
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Component (Strictly Excl. GST)</TableHead>
                    <TableHead className="pr-5 text-right">Amount</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  <PnlRow label="A. Purchase & Resale Revenue" value={report.profitAndLoss.resaleRevenueExGst} />
                  <PnlRow label="A. Purchase & Resale Purchase Cost" value={-report.profitAndLoss.resalePurchaseCostExGst} />
                  <PnlRow label="B. Commission / Agency Income (Goods value excluded)" value={report.profitAndLoss.commissionIncomeExGst} />
                  <PnlRow label="C. Bill-to / Ship-to Revenue" value={report.profitAndLoss.billToShipToRevenueExGst} />
                  <PnlRow label="C. Bill-to / Ship-to Purchase Cost" value={-report.profitAndLoss.billToShipToCostExGst} />
                  <PnlRow label="Freight & Transport Expenses (Single-Source, Ex-GST)" value={-report.profitAndLoss.freightExpensesExGst} />
                  <PnlRow label="Other Operating Expenses (Ex-GST)" value={-report.profitAndLoss.otherExpensesExGst} />
                  <PnlRow label="Estimated Operating Margin (Accrual Basis)" value={report.profitAndLoss.estimatedOperatingMargin} bold />
                  <PnlRow label={`Realized Operating Margin (${(report.profitAndLoss.collectionRealizationRatio * 100).toFixed(1)}% Collected)`} value={report.profitAndLoss.realizedOperatingMargin} bold />
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Separate GST Tracking (Not Included Above)</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-sm">
              <div className="flex justify-between rounded-md border border-border p-3">
                <span className="text-muted-foreground">Output GST Collected</span>
                <strong className="font-mono">{formatINR(report.profitAndLoss.gstCollected)}</strong>
              </div>
              <div className="flex justify-between rounded-md border border-border p-3">
                <span className="text-muted-foreground">Recorded GST on Purchases &amp; Expenses</span>
                <strong className="font-mono">{formatINR(report.profitAndLoss.gstRecordedOnPurchasesAndExpenses)}</strong>
              </div>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="cloud-reconciliation" className="mt-4 space-y-4"><CloudFinanceReconciliation /></TabsContent>

        {/* GST SUMMARY */}
        <TabsContent value="gst" className="mt-4 space-y-4">
          <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900 flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>
              <strong>NOT AN OFFICIAL GSTR RETURN.</strong> Recorded GST on purchases/expenses is shown for management tracking only. Verify ITC eligibility on the official GST portal / with your CA before claiming.
            </span>
          </div>
          <div className="flex justify-end">
            <Button
              type="button"
              size="sm"
              onClick={() =>
                void openPdf(
                  () => generateGstSummaryPdf(report, periodLabel, raw?.biz),
                  'GST Summary Report',
                  `gst_summary_${periodLabel}.pdf`
                )
              }
            >
              <FileText className="h-4 w-4" />
              GST Summary PDF
            </Button>
          </div>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Output GST by Rate (Sales)</CardTitle></CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">GST Rate</TableHead>
                    <TableHead className="text-right">Taxable Value</TableHead>
                    <TableHead className="text-right">CGST</TableHead>
                    <TableHead className="text-right">SGST</TableHead>
                    <TableHead className="text-right">IGST</TableHead>
                    <TableHead className="pr-5 text-right">Total GST</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {report.gstSummary.salesByRate.length === 0 ? (
                    <TableRow><TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">No GST sales recorded in this period.</TableCell></TableRow>
                  ) : report.gstSummary.salesByRate.map((r) => (
                    <TableRow key={r.ratePercent}>
                      <TableCell className="pl-5 font-mono text-xs">{r.ratePercent}%</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(r.taxableValue)}</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(r.cgst)}</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(r.sgst)}</TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(r.igst)}</TableCell>
                      <TableCell className="pr-5 text-right font-mono text-xs font-semibold tabular-nums">{formatINR(r.totalGst)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Output vs Recorded Input Comparison</CardTitle>
              <CardDescription>Indicative only — verify ITC before filing.</CardDescription>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-md border border-border p-3">
                <div className="text-xs text-muted-foreground">Net Output GST</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums">{formatINR(report.gstSummary.netOutputGst)}</div>
              </div>
              <div className="rounded-md border border-border p-3">
                <div className="text-xs text-muted-foreground">Purchase Input GST</div>
                <div className="mt-1 font-mono text-sm font-semibold tabular-nums">{formatINR(report.gstSummary.inputCgst + report.gstSummary.inputSgst + report.gstSummary.inputIgst)}</div>
              </div>
              <div className="rounded-md border border-border p-3">
                <div className="text-xs text-muted-foreground">Expense GST (Unverified)</div>
                <div className="mt-1 font-mono text-sm font-semibold text-amber-700 tabular-nums">{formatINR(report.gstSummary.expenseGstUnverified)}</div>
              </div>
              <div className="rounded-md border border-navy-900/20 bg-navy-900/5 p-3">
                <div className="text-xs font-medium text-navy-900">Net GST Comparison</div>
                <div className="mt-1 font-mono text-sm font-bold text-navy-900 tabular-nums">{formatINR(report.gstSummary.netGstComparison)}</div>
              </div>
            </CardContent>
          </Card>

          {report.cashFlow.monthlySeries.length > 0 && (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-sm">Monthly Cash Flow vs Trade</CardTitle></CardHeader>
              <CardContent className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={report.cashFlow.monthlySeries}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="month" fontSize={11} />
                    <YAxis fontSize={11} />
                    <Tooltip formatter={(v) => formatINR(Number(v ?? 0))} />
                    <Legend />
                    <Bar dataKey="collections" name="Collections" fill="#047857" />
                    <Bar dataKey="payments" name="Payments" fill="#b45309" />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>

      <OrderDocumentPreviewModal
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        title={previewTitle}
        fileName={previewFile}
        pdfBytes={previewBytes}
      />
    </div>
  );
}

function KpiCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-5 py-3.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 font-mono text-lg font-semibold text-navy-900 tabular-nums">{value}</div>
    </div>
  );
}

function PnlRow({ label, value, bold }: { label: string; value: number; bold?: boolean }) {
  return (
    <TableRow className={bold ? 'bg-muted/40' : ''}>
      <TableCell className={`pl-5 text-sm ${bold ? 'font-semibold text-navy-900' : ''}`}>{label}</TableCell>
      <TableCell className={`pr-5 text-right font-mono text-sm tabular-nums ${bold ? 'font-bold text-navy-900' : value < 0 ? 'text-rose-700' : ''}`}>
        {formatINR(value)}
      </TableCell>
    </TableRow>
  );
}
