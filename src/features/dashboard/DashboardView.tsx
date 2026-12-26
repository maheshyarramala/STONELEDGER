import React from 'react';
import { AlertCircle, ArrowRight, Cloud, RefreshCw, ShieldAlert, ShieldCheck, X } from 'lucide-react';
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
import { fetchCloudStatus, listAllCloudRecords, subscribeCloudDataChanges } from '@/src/lib/cloudData';
import { NAV_MODULES, type ModuleId } from '@/src/config/navigation';
import {
  computeFinancialReport,
  EXPENSE_CATEGORY_LABELS,
  PAYMENT_MODE_LABELS,
} from '@/src/lib/finance';
import { getBackupReminderStatus } from '@/src/lib/backup';
import { formatDateIN, formatINR, formatQuantity, getTodayISO } from '@/src/lib/format';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/input';
import { SelectNative } from '@/src/components/ui/select-native';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/src/components/ui/table';
import type {
  AdvanceRecord,
  AppSettings,
  BusinessProfile,
  Customer,
  Dispatch,
  EwayBillRecord,
  ExpenseCategoryRecord,
  ExpenseRecord,
  FinancialAdjustmentRecord,
  LorryHireRecord,
  OpeningBalanceRecord,
  PaymentRecord,
  Product,
  PurchaseInvoice,
  PurchaseOrder,
  SalesInvoice,
  SalesOrder,
  Supplier,
  Transporter,
  Trip,
} from '@/src/db/types';

interface DashboardViewProps {
  settings: AppSettings;
  onNavigate: (id: ModuleId) => void;
}

type ModuleFilter = 'all' | 'ready' | 'planned';

export function DashboardView({ settings, onNavigate }: DashboardViewProps) {
  const [moduleFilter, setModuleFilter] = React.useState<ModuleFilter>('all');
  const [moduleSearch, setModuleSearch] = React.useState('');
  const [fyFilter, setFyFilter] = React.useState(settings.activeFinancialYear);
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [backupBannerDismissed, setBackupBannerDismissed] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [raw, setRaw] = React.useState<{
    salesInvoices: SalesInvoice[];
    purchaseOrders: PurchaseOrder[];
    salesOrders: SalesOrder[];
    purchaseInvoices: PurchaseInvoice[];
    trips: Trip[];
    lorryHires: LorryHireRecord[];
    dispatches: Dispatch[];
    ewayBills: EwayBillRecord[];
    payments: PaymentRecord[];
    advances: AdvanceRecord[];
    manualExpenses: ExpenseRecord[];
    customers: Customer[];
    suppliers: Supplier[];
    transporters: Transporter[];
    openingBalances: OpeningBalanceRecord[];
    adjustments: FinancialAdjustmentRecord[];
    categoryLabels: Record<string, string>;
    totalTables: number;
    totalCloudRecords: number;
    hasBusinessProfile: boolean;
    productCount: number;
  } | null>(null);
  const backupReminder = React.useMemo(() => getBackupReminderStatus(settings), [settings]);

  const loadDashboard = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [
        salesInvoices,
        purchaseOrders,
        salesOrders,
        purchaseInvoices,
        trips,
        lorryHires,
        dispatches,
        ewayBills,
        payments,
        advances,
        manualExpenses,
        customers,
        suppliers,
        transporters,
        openingBalances,
        adjustments,
        categories,
        cloudStatus,
        businessProfiles,
        products,
      ] = await Promise.all([
        listAllCloudRecords<SalesInvoice>('salesInvoices'),
        listAllCloudRecords<PurchaseOrder>('purchaseOrders'),
        listAllCloudRecords<SalesOrder>('salesOrders'),
        listAllCloudRecords<PurchaseInvoice>('purchaseInvoices'),
        listAllCloudRecords<Trip>('trips'),
        listAllCloudRecords<LorryHireRecord>('lorryHires'),
        listAllCloudRecords<Dispatch>('dispatches'),
        listAllCloudRecords<EwayBillRecord>('ewayBills'),
        listAllCloudRecords<PaymentRecord>('payments'),
        listAllCloudRecords<AdvanceRecord>('advances'),
        listAllCloudRecords<ExpenseRecord>('expenses'),
        listAllCloudRecords<Customer>('customers'),
        listAllCloudRecords<Supplier>('suppliers'),
        listAllCloudRecords<Transporter>('transporters'),
        listAllCloudRecords<OpeningBalanceRecord>('openingBalances'),
        listAllCloudRecords<FinancialAdjustmentRecord>('financialAdjustments'),
        listAllCloudRecords<ExpenseCategoryRecord>('expenseCategories'),
        fetchCloudStatus(),
        listAllCloudRecords<BusinessProfile>('businessProfiles'),
        listAllCloudRecords<Product>('products'),
      ]);
      const categoryLabels: Record<string, string> = { ...EXPENSE_CATEGORY_LABELS };
      for (const c of categories) categoryLabels[c.record.slug] = c.record.label;
      setRaw({
        salesInvoices: salesInvoices.map((r) => r.record),
        purchaseOrders: purchaseOrders.map((r) => r.record),
        salesOrders: salesOrders.map((r) => r.record),
        purchaseInvoices: purchaseInvoices.map((r) => r.record),
        trips: trips.map((r) => r.record),
        lorryHires: lorryHires.map((r) => r.record),
        dispatches: dispatches.map((r) => r.record),
        ewayBills: ewayBills.map((r) => r.record),
        payments: payments.map((r) => r.record),
        advances: advances.map((r) => r.record),
        manualExpenses: manualExpenses.map((r) => r.record),
        customers: customers.map((r) => r.record),
        suppliers: suppliers.map((r) => r.record),
        transporters: transporters.map((r) => r.record),
        openingBalances: openingBalances.map((r) => r.record),
        adjustments: adjustments.map((r) => r.record),
        categoryLabels,
        totalTables: 38,
        totalCloudRecords: cloudStatus.total,
        hasBusinessProfile: businessProfiles.length > 0,
        productCount: products.length,
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load dashboard data from Cloudflare D1.');
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadDashboard();
    return subscribeCloudDataChanges(() => {
      void loadDashboard();
    });
  }, [loadDashboard]);

  const today = getTodayISO();
  const report = React.useMemo(() => {
    if (!raw) return null;
    return computeFinancialReport({
      ...raw,
      financialYear: fyFilter,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      asOfDate: today,
    });
  }, [raw, fyFilter, dateFrom, dateTo, today]);

  const showDecimals = settings.showDecimalsInSummary;

  const quickStats = React.useMemo(() => {
    if (!raw) return { todaySales: 0, pendingDeliveries: 0, ewbPending: 0 };
    const todaySales = raw.salesInvoices
      .filter((i) => i.documentKind === 'tax_invoice' && i.status !== 'draft' && i.status !== 'cancelled' && i.invoiceDate === today)
      .reduce((s, i) => s + i.taxableValue, 0);
    const pendingDeliveries = raw.dispatches.filter((d) => ['prepared', 'in_transit'].includes(d.status)).length;
    const ewbPending = raw.ewayBills.filter((e) => ['local_draft', 'ready_for_export'].includes(e.status)).length;
    return { todaySales, pendingDeliveries, ewbPending };
  }, [raw, today]);

  const recentPayments = React.useMemo(
    () =>
      [...(raw?.payments ?? [])]
        .sort((a, b) => b.paymentDate.localeCompare(a.paymentDate))
        .slice(0, 5),
    [raw?.payments]
  );

  const recentExpenses = React.useMemo(
    () => (report?.expenses.unifiedRows ?? []).slice(0, 5),
    [report?.expenses.unifiedRows]
  );

  const kpiRows = [
    {
      label: "Today's sales",
      value: formatINR(quickStats.todaySales, { decimals: showDecimals }),
      detail: 'Excl. GST',
    },
    {
      label: 'Net sales (period)',
      value: formatINR(report?.sales.netSalesTaxable ?? 0, { decimals: showDecimals }),
      detail: 'Excl. GST, after CN/DN',
    },
    {
      label: 'Total purchases',
      value: formatINR(report?.purchases.taxableValue ?? 0, { decimals: showDecimals }),
      detail: 'Supplier bills, excl. GST',
    },
    {
      label: 'Delivered tonnage',
      value: formatQuantity(report?.quantities.totalDeliveredMT ?? 0, 'MT'),
      detail: `${report?.quantities.tripCount ?? 0} active/completed trips`,
    },
    {
      label: 'Customer receivables',
      value: formatINR(report?.receivablesPayables.customerOutstanding ?? 0, { decimals: showDecimals }),
      detail: `${report?.receivablesPayables.overdueCustomerCount ?? 0} overdue`,
    },
    {
      label: 'Supplier payables',
      value: formatINR(report?.receivablesPayables.supplierOutstanding ?? 0, { decimals: showDecimals }),
      detail: `${report?.receivablesPayables.overdueSupplierCount ?? 0} overdue`,
    },
    {
      label: 'Collections received',
      value: formatINR(report?.cashFlow.collections ?? 0, { decimals: showDecimals }),
      detail: 'Receipts in period',
    },
    {
      label: 'Payments paid out',
      value: formatINR(report?.cashFlow.totalOutflows ?? 0, { decimals: showDecimals }),
      detail: 'Supplier, transporter & other',
    },
    {
      label: 'Transporter payable',
      value: formatINR(report?.receivablesPayables.transporterOutstanding ?? 0, { decimals: showDecimals }),
      detail: 'From Bundle 5 lorry hires',
    },
    {
      label: 'Total expenses (ex-GST)',
      value: formatINR(report?.expenses.totalBeforeGst ?? 0, { decimals: showDecimals }),
      detail: `Freight: ${formatINR(report?.expenses.freightTotal ?? 0, { decimals: false })}`,
    },
    {
      label: 'Est. operating margin',
      value: formatINR(report?.profitAndLoss.estimatedOperatingMargin ?? 0, { decimals: showDecimals }),
      detail: 'Excl. GST & agency goods value',
    },
    {
      label: 'EWB / Deliveries pending',
      value: `${quickStats.ewbPending} / ${quickStats.pendingDeliveries}`,
      detail: 'Draft EWB / in-transit loads',
    },
  ];

  const availableFYs = React.useMemo(() => {
    const s = new Set<string>([settings.activeFinancialYear]);
    for (const i of raw?.salesInvoices ?? []) if (i.financialYear) s.add(i.financialYear);
    for (const i of raw?.purchaseInvoices ?? []) if (i.financialYear) s.add(i.financialYear);
    return Array.from(s).sort().reverse();
  }, [raw, settings.activeFinancialYear]);

  const filteredModules = NAV_MODULES.filter((mod) => {
    const matchesFilter = moduleFilter === 'all' ? true : mod.status === moduleFilter;
    const q = moduleSearch.trim().toLowerCase();
    const matchesSearch =
      !q ||
      mod.label.toLowerCase().includes(q) ||
      mod.groupLabel.toLowerCase().includes(q) ||
      mod.summary.toLowerCase().includes(q);
    return matchesFilter && matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* Header + Live Period Filters */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Financial Year {fyFilter === 'all' ? 'All FYs' : fyFilter} · Shared Cloudflare D1 Workspace
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900 sm:text-[28px]">
            Operations &amp; Financial Dashboard
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Computed live from Cloudflare D1 across all 38 collections. GST input and output taxes remain
            strictly separate from estimated and realized operating margin.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center shrink-0">
          <SelectNative
            value={fyFilter}
            onChange={(e) => setFyFilter(e.target.value)}
            className="col-span-2 h-9 w-full sm:w-36"
            aria-label="Filter financial year"
          >
            <option value="all">All FYs</option>
            {availableFYs.map((fy) => (
              <option key={fy} value={fy}>FY {fy}</option>
            ))}
          </SelectNative>
          <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="h-9 w-full sm:w-36" aria-label="From date" />
          <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="h-9 w-full sm:w-36" aria-label="To date" />
          <Button type="button" className="col-span-2 h-9 w-full sm:w-auto" onClick={() => onNavigate('reports')}>
            Full Reports
            <ArrowRight className="h-4 w-4" />
          </Button>
        </div>
      </div>

      {loadError && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          <span><strong>Cloud read failed:</strong> {loadError}</span>
          <Button type="button" size="sm" variant="outline" className="h-7 bg-white text-xs" onClick={() => void loadDashboard()}>
            <RefreshCw className="h-3.5 w-3.5" /> Retry
          </Button>
        </div>
      )}

      {loading && !raw && (
        <div className="rounded-md border border-border bg-card px-4 py-6 text-center text-sm text-muted-foreground">
          Loading dashboard totals from Cloudflare D1...
        </div>
      )}

      {/* Subtle dismissible backup reminder */}
      {backupReminder.isOverdue && !backupBannerDismissed && (
        <div className="relative flex flex-col gap-2.5 rounded-md border border-amber-200 bg-amber-50/80 px-3.5 py-3 pr-10 text-xs text-amber-950 sm:flex-row sm:items-center sm:justify-between sm:px-4 sm:py-2.5 sm:pr-4">
          <div className="flex items-start gap-2 sm:items-center">
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 sm:mt-0" aria-hidden="true" />
            <span className="leading-snug">
              <strong>Backup reminder:</strong> {backupReminder.statusLabel}. Save an encrypted{' '}
              <span className="font-mono">.stledger</span> copy outside the cloud workspace to keep an
              independent archive.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 bg-white text-xs sm:h-7"
              onClick={() => onNavigate('backup')}
            >
              Open Backup &amp; Restore
            </Button>
            <button
              type="button"
              onClick={() => setBackupBannerDismissed(true)}
              aria-label="Dismiss backup reminder"
              className="absolute right-2 top-2 rounded p-1.5 text-amber-800 hover:bg-amber-100 sm:static sm:p-1"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* KPI Summary Grid */}
      <Card>
        <div className="grid grid-cols-1 divide-y divide-border sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4">
          {kpiRows.map((kpi, idx) => {
            const borderRight = (idx + 1) % 4 !== 0 ? 'lg:border-r lg:border-border' : '';
            const smBorderRight = idx % 2 === 0 ? 'sm:border-r sm:border-border' : '';
            const borderBottom = idx < 8 ? 'lg:border-b lg:border-border' : '';
            const smBorderBottom = idx < 10 ? 'sm:border-b sm:border-border' : '';
            return (
              <div
                key={kpi.label}
                className={`px-5 py-4 ${borderRight} ${smBorderRight} ${borderBottom} ${smBorderBottom}`}
              >
                <div className="text-xs font-medium text-muted-foreground">{kpi.label}</div>
                <div className="mt-1.5 font-mono text-xl font-semibold tracking-tight text-foreground tabular-nums">
                  {report ? kpi.value : '—'}
                </div>
                <div className="mt-1 text-[11.5px] text-slate-500">{kpi.detail}</div>
              </div>
            );
          })}
        </div>
      </Card>

      {/* Recharts Analytics */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Monthly Sales vs Purchases &amp; Cash Flow</CardTitle>
            <CardDescription>Sales/purchases excl. GST compared against recorded collections &amp; payouts.</CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            {(report?.cashFlow.monthlySeries ?? []).length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                No transactions in the selected period yet.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report?.cashFlow.monthlySeries ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="month" fontSize={11} />
                  <YAxis fontSize={11} />
                  <Tooltip formatter={(v) => formatINR(Number(v ?? 0))} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="sales" name="Sales" fill="#0f2442" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="purchases" name="Purchases" fill="#64748b" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="collections" name="Collections" fill="#047857" radius={[2, 2, 0, 0]} />
                  <Bar dataKey="payments" name="Payments" fill="#b45309" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Expenses by Category</CardTitle>
            <CardDescription>Unified single-source expenses including Bundle 5 lorry hires once.</CardDescription>
          </CardHeader>
          <CardContent className="h-64">
            {(report?.expenses.byCategory ?? []).length === 0 ? (
              <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
                No expenses recorded in the selected period.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={report?.expenses.byCategory.slice(0, 8) ?? []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" fontSize={10} />
                  <YAxis fontSize={11} />
                  <Tooltip formatter={(v) => formatINR(Number(v ?? 0))} />
                  <Bar dataKey="amount" name="Amount" fill="#334155" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Recent Payments / Expenses + Due Reminders */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader className="pb-2 flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm">Recent Payments &amp; Receipts</CardTitle>
            <Button type="button" variant="ghost" size="sm" onClick={() => onNavigate('payments')}>View all</Button>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableBody>
                {recentPayments.length === 0 ? (
                  <TableRow><TableCell className="py-6 text-center text-xs text-muted-foreground">No payments yet.</TableCell></TableRow>
                ) : recentPayments.map((p) => {
                  const isInflow = p.direction === 'received_from_customer' || p.direction === 'refund_received';
                  const isVoid = p.status === 'reversed' || p.status === 'cancelled';
                  return (
                    <TableRow key={p.uid} className={isVoid ? 'opacity-65' : undefined}>
                      <TableCell className="pl-4 py-2.5">
                        <div className={`text-xs font-medium truncate max-w-[140px] ${isVoid ? 'line-through text-muted-foreground' : 'text-navy-900'}`}>
                          {p.partyNameSnapshot}
                        </div>
                        <div className="text-[11px] text-muted-foreground font-mono">
                          {formatDateIN(p.paymentDate)} · {PAYMENT_MODE_LABELS[p.mode] ?? p.mode}
                          {isVoid ? ` · ${p.status === 'cancelled' ? 'Cancelled' : 'Reversed'}` : ''}
                        </div>
                      </TableCell>
                      <TableCell className={`pr-4 text-right font-mono text-xs font-semibold tabular-nums ${isVoid ? 'line-through text-muted-foreground' : isInflow ? 'text-emerald-700' : 'text-amber-700'}`}>
                        {isInflow ? '+' : '-'}{formatINR(p.amount, { decimals: false })}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2 flex-row items-center justify-between space-y-0">
            <CardTitle className="text-sm">Recent Expenses</CardTitle>
            <Button type="button" variant="ghost" size="sm" onClick={() => onNavigate('expenses')}>View all</Button>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableBody>
                {recentExpenses.length === 0 ? (
                  <TableRow><TableCell className="py-6 text-center text-xs text-muted-foreground">No expenses yet.</TableCell></TableRow>
                ) : recentExpenses.map((ex) => (
                  <TableRow key={`${ex.sourceType}-${ex.uid}`}>
                    <TableCell className="pl-4 py-2.5">
                      <div className="text-xs font-medium text-navy-900 truncate max-w-[140px]">{ex.categoryLabel}</div>
                      <div className="text-[11px] text-muted-foreground truncate max-w-[140px]">{ex.paidTo} · {formatDateIN(ex.date)}</div>
                    </TableCell>
                    <TableCell className="pr-4 text-right font-mono text-xs font-semibold tabular-nums">
                      {formatINR(ex.totalAmount, { decimals: false })}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm flex items-center gap-1.5">
              <AlertCircle className="h-4 w-4 text-amber-600" />
              Due &amp; Overdue Reminders
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableBody>
                {(report?.receivablesPayables.upcomingDueInvoices ?? []).length === 0 ? (
                  <TableRow><TableCell className="py-6 text-center text-xs text-muted-foreground">All invoices settled.</TableCell></TableRow>
                ) : report!.receivablesPayables.upcomingDueInvoices.slice(0, 5).map((item, i) => (
                  <TableRow key={`${item.kind}-${item.number}-${i}`}>
                    <TableCell className="pl-4 py-2.5">
                      <div className="text-xs font-medium truncate max-w-[140px]">{item.partyName}</div>
                      <div className="text-[11px] text-muted-foreground font-mono">{item.number} · Due {formatDateIN(item.dueDate)}</div>
                    </TableCell>
                    <TableCell className={`pr-4 text-right font-mono text-xs font-semibold tabular-nums ${item.kind === 'receivable' ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {formatINR(item.balanceDue, { decimals: false })}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      {/* Bundle Progress + Storage Notice */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 items-stretch">
        <Card className="lg:col-span-2 flex flex-col">
          <CardHeader>
            <CardTitle>Masters Setup &amp; Quick Navigation</CardTitle>
            <CardDescription>
              All 19 of 19 ERP modules are synced to Cloudflare D1. Configure masters once for seamless auto-fill.
            </CardDescription>
          </CardHeader>
          <CardContent className="flex-1 space-y-4">
            <div className="grid grid-cols-2 gap-4 border-y border-border py-4 sm:grid-cols-4">
              <button type="button" onClick={() => onNavigate('business-profile')} className="text-left group">
                <div className="text-xs text-muted-foreground group-hover:text-primary">Business Profile</div>
                <div className="mt-1 text-sm font-semibold text-navy-900">{raw?.hasBusinessProfile ? 'Configured' : 'Not set'}</div>
              </button>
              <button type="button" onClick={() => onNavigate('customers')} className="text-left group">
                <div className="text-xs text-muted-foreground group-hover:text-primary">Customers</div>
                <div className="mt-1 font-mono text-lg font-semibold text-navy-900">{raw?.customers.length ?? 0}</div>
              </button>
              <button type="button" onClick={() => onNavigate('suppliers')} className="text-left group">
                <div className="text-xs text-muted-foreground group-hover:text-primary">Suppliers</div>
                <div className="mt-1 font-mono text-lg font-semibold text-navy-900">{raw?.suppliers.length ?? 0}</div>
              </button>
              <button type="button" onClick={() => onNavigate('products')} className="text-left group">
                <div className="text-xs text-muted-foreground group-hover:text-primary">Products &amp; HSN</div>
                <div className="mt-1 font-mono text-lg font-semibold text-navy-900">{raw?.productCount ?? 0}</div>
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
              <span>
                Cloud-backed ERP on Cloudflare D1 with AES-256-GCM encrypted{' '}
                <span className="font-mono text-xs">.stledger</span> backup export.
              </span>
              <Button type="button" variant="outline" size="sm" onClick={() => onNavigate('backup')}>
                Backup &amp; Cloud Health
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="flex flex-col">
          <CardHeader>
            <div className="flex items-center gap-2 text-navy-900">
              <Cloud className="h-4 w-4 text-primary" aria-hidden="true" />
              <CardTitle>Cloud Storage Notice</CardTitle>
            </div>
          </CardHeader>
          <CardContent className="flex flex-1 flex-col justify-between space-y-4 text-sm text-muted-foreground">
            <p>
              All business records are stored in your shared Cloudflare D1 cloud database (
              {raw?.totalCloudRecords ?? 0} records across {raw?.totalTables ?? 38} collections).
            </p>
            <div className="flex items-start gap-2 border-t border-border pt-3 text-xs text-foreground">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
              <span>
                Authenticated access with revision-guarded writes across devices. Export encrypted{' '}
                <span className="font-mono">.stledger</span> backups regularly as an independent copy.
              </span>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 19-Module ERP Roadmap Table */}
      <Card>
        <CardHeader className="gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>All 19 ERP Modules</CardTitle>
            <CardDescription>Click any row to open it.</CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="inline-flex items-center gap-1 rounded-md bg-muted p-1">
              {(
                [
                  { id: 'all', label: `All (${NAV_MODULES.length})` },
                  { id: 'ready', label: `Ready (${NAV_MODULES.filter((m) => m.status === 'ready').length})` },
                  { id: 'planned', label: `Upcoming (${NAV_MODULES.filter((m) => m.status === 'planned').length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setModuleFilter(tab.id)}
                  className={`whitespace-nowrap shrink-0 rounded-sm px-2.5 py-1 text-xs font-medium transition-colors ${
                    moduleFilter === tab.id ? 'bg-card text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <Input
              type="search"
              value={moduleSearch}
              onChange={(e) => setModuleSearch(e.target.value)}
              placeholder="Search modules..."
              className="h-9 sm:w-52"
            />
          </div>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Module</TableHead>
                <TableHead>Section</TableHead>
                <TableHead>Database Tables</TableHead>
                <TableHead className="text-right">Bundle</TableHead>
                <TableHead className="pr-5 text-right">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredModules.map((mod) => (
                <TableRow
                  key={mod.id}
                  className="cursor-pointer"
                  onClick={() => onNavigate(mod.id)}
                >
                  <TableCell className="pl-5 font-medium text-foreground whitespace-nowrap">{mod.label}</TableCell>
                  <TableCell className="text-muted-foreground whitespace-nowrap">{mod.groupLabel}</TableCell>
                  <TableCell className="font-mono text-xs text-slate-600">
                    {mod.tables.slice(0, 3).join(', ')}
                    {mod.tables.length > 3 ? ` +${mod.tables.length - 3}` : ''}
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs text-muted-foreground tabular-nums">Bundle {mod.bundle}</TableCell>
                  <TableCell className="pr-5 text-right whitespace-nowrap text-xs font-medium">
                    {mod.status === 'ready' ? (
                      <span className="text-emerald-700">Available</span>
                    ) : (
                      <span className="text-slate-500">Scheduled</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
