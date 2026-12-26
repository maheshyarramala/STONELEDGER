import React from 'react';
import { toast } from 'sonner';
import { RefreshCw, FileText, Download, Cloud } from 'lucide-react';
import type {
  AdvanceAllocationRecord,
  AdvanceRecord,
  BusinessProfile,
  Customer,
  FinancialAdjustmentRecord,
  ExpenseRecord,
  OpeningBalanceRecord,
  PaymentRecord,
  PaymentEventRecord,
  PaymentAllocationRecord,
  LorryHireRecord,
  PurchaseInvoice,
  SalesInvoice,
  Supplier,
} from '@/src/db/types';
import { listAllCloudRecords } from '@/src/lib/cloudData';
import { buildCustomerLedger, buildSupplierLedger, AGEING_BUCKET_LABELS } from '@/src/lib/finance';
import { reconcileCloudInvoices, reconcileCloudTransporterSettlements } from '@/src/lib/cloudInvoiceReconciliation';
import { generatePartyLedgerPdf } from '@/src/lib/pdf/financePdf';
import { downloadCsv } from '@/src/lib/finance/csv';
import { formatDateIN, formatINR, getTodayISO } from '@/src/lib/format';
import { OrderDocumentPreviewModal } from '@/src/components/shared/OrderDocumentPreviewModal';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/src/components/ui/card';
import { SelectNative } from '@/src/components/ui/select-native';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/src/components/ui/table';

type Workspace = {
  biz?: BusinessProfile;
  customers: Customer[];
  suppliers: Supplier[];
  salesInvoices: SalesInvoice[];
  purchaseInvoices: PurchaseInvoice[];
  payments: PaymentRecord[];
  paymentEvents: PaymentEventRecord[];
  paymentAllocations: PaymentAllocationRecord[];
  lorryHires: LorryHireRecord[];
  expenses: ExpenseRecord[];
  advances: AdvanceRecord[];
  advanceAllocations: AdvanceAllocationRecord[];
  openingBalances: OpeningBalanceRecord[];
  adjustments: FinancialAdjustmentRecord[];
};

const BUCKETS = ['not_due', '1_30', '31_60', '61_90', '90_plus'] as const;

export function CloudFinanceReconciliation() {
  const [workspace, setWorkspace] = React.useState<Workspace | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const [error, setError] = React.useState('');
  const [mode, setMode] = React.useState<'customer' | 'supplier'>('customer');
  const [selectedUid, setSelectedUid] = React.useState('');
  const [asOfDate, setAsOfDate] = React.useState(getTodayISO());
  const [financialYear, setFinancialYear] = React.useState('all');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);

  const load = React.useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true); else setLoading(true);
    setError('');
    try {
      const [profiles, customers, suppliers, salesInvoices, purchaseInvoices, payments, paymentEvents, paymentAllocations, lorryHires, expenses, advances, advanceAllocations, openingBalances, adjustments] = await Promise.all([
        listAllCloudRecords<BusinessProfile>('businessProfiles'),
        listAllCloudRecords<Customer>('customers'),
        listAllCloudRecords<Supplier>('suppliers'),
        listAllCloudRecords<SalesInvoice>('salesInvoices'),
        listAllCloudRecords<PurchaseInvoice>('purchaseInvoices'),
        listAllCloudRecords<PaymentRecord>('payments'),
        listAllCloudRecords<PaymentEventRecord>('paymentEvents'),
        listAllCloudRecords<PaymentAllocationRecord>('paymentAllocations'),
        listAllCloudRecords<LorryHireRecord>('lorryHires'),
        listAllCloudRecords<ExpenseRecord>('expenses'),
        listAllCloudRecords<AdvanceRecord>('advances'),
        listAllCloudRecords<AdvanceAllocationRecord>('advanceAllocations'),
        listAllCloudRecords<OpeningBalanceRecord>('openingBalances'),
        listAllCloudRecords<FinancialAdjustmentRecord>('financialAdjustments'),
      ]);
      const biz = profiles.map((x) => x.record).filter((x) => x.isActive).sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0];
      setWorkspace({
        biz,
        customers: customers.map((x) => x.record),
        suppliers: suppliers.map((x) => x.record),
        salesInvoices: salesInvoices.map((x) => x.record),
        purchaseInvoices: purchaseInvoices.map((x) => x.record),
        payments: payments.map((x) => x.record),
        paymentEvents: paymentEvents.map((x) => x.record),
        paymentAllocations: paymentAllocations.map((x) => x.record),
        lorryHires: lorryHires.map((x) => x.record),
        expenses: expenses.map((x) => x.record),
        advances: advances.map((x) => x.record),
        advanceAllocations: advanceAllocations.map((x) => x.record),
        openingBalances: openingBalances.map((x) => x.record),
        adjustments: adjustments.map((x) => x.record),
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Unable to load cloud finance records.';
      setError(message);
      if (isRefresh) toast.error(message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => { void load(); }, [load]);

  const customerLedgers = React.useMemo(() => {
    if (!workspace) return [];
    return workspace.customers.map((customer) => buildCustomerLedger({
      customer,
      salesInvoices: workspace.salesInvoices,
      payments: workspace.payments,
      advances: workspace.advances,
      advanceAllocations: workspace.advanceAllocations,
      openingBalances: workspace.openingBalances,
      adjustments: workspace.adjustments,
      asOfDate,
      financialYear,
      dateFrom,
      dateTo,
    }));
  }, [workspace, asOfDate, financialYear, dateFrom, dateTo]);

  const supplierLedgers = React.useMemo(() => {
    if (!workspace) return [];
    return workspace.suppliers.map((supplier) => buildSupplierLedger({
      supplier,
      purchaseInvoices: workspace.purchaseInvoices,
      payments: workspace.payments,
      advances: workspace.advances,
      advanceAllocations: workspace.advanceAllocations,
      openingBalances: workspace.openingBalances,
      adjustments: workspace.adjustments,
      asOfDate,
      financialYear,
      dateFrom,
      dateTo,
    }));
  }, [workspace, asOfDate, financialYear, dateFrom, dateTo]);

  const reconciliationIssues = React.useMemo(() => workspace ? reconcileCloudInvoices({
    salesInvoices: workspace.salesInvoices,
    purchaseInvoices: workspace.purchaseInvoices,
    payments: workspace.payments,
    advanceAllocations: workspace.advanceAllocations,
    advances: workspace.advances,
    paymentAllocations: workspace.paymentAllocations,
    expenses: workspace.expenses,
    lorryHires: workspace.lorryHires,
  }) : [], [workspace]);
  const transporterSettlementIssues = React.useMemo(() => workspace ? reconcileCloudTransporterSettlements({ lorryHires: workspace.lorryHires, payments: workspace.payments, paymentAllocations: workspace.paymentAllocations, advances: workspace.advances, advanceAllocations: workspace.advanceAllocations, paymentEvents: workspace.paymentEvents }) : [], [workspace]);
  const allReconciliationIssues = [...reconciliationIssues, ...transporterSettlementIssues];
  const reconciliationErrors = allReconciliationIssues.filter((issue) => issue.severity === 'error').length;
  const reconciliationWarnings = allReconciliationIssues.filter((issue) => issue.severity === 'warning').length;

  const ledgers = mode === 'customer' ? customerLedgers : supplierLedgers;
  const selectedLedger = ledgers.find((x) => x.partyUid === selectedUid) ?? null;
  React.useEffect(() => {
    if (ledgers.length && !ledgers.some((x) => x.partyUid === selectedUid)) setSelectedUid(ledgers[0].partyUid);
    if (!ledgers.length) setSelectedUid('');
  }, [ledgers, selectedUid]);

  const customerOutstanding = customerLedgers.reduce((sum, x) => sum + x.netOutstanding, 0);
  const supplierOutstanding = supplierLedgers.reduce((sum, x) => sum + x.netOutstanding, 0);
  const customerAdvances = customerLedgers.reduce((sum, x) => sum + x.unallocatedAdvance, 0);
  const supplierAdvances = supplierLedgers.reduce((sum, x) => sum + x.unallocatedAdvance, 0);
  const ageingTotals = ledgers.reduce((acc, ledger) => {
    for (const key of BUCKETS) acc[key] += ledger.ageing[key];
    acc.total += ledger.ageing.total;
    return acc;
  }, { not_due: 0, '1_30': 0, '31_60': 0, '61_90': 0, '90_plus': 0, total: 0 });

  const exportPdf = async () => {
    if (!selectedLedger || !workspace) return;
    try {
      const period = [financialYear === 'all' ? 'All financial years' : financialYear, dateFrom || 'Start', dateTo || asOfDate].join(' · ');
      const bytes = await generatePartyLedgerPdf(selectedLedger, 'Cloud Statement · ' + period, workspace.biz);
      setPreviewTitle((mode === 'customer' ? 'Customer' : 'Supplier') + ' Statement — ' + selectedLedger.partyName);
      setPreviewFile(mode + '_cloud_statement_' + selectedLedger.partyName.replace(/[^a-zA-Z0-9_-]/g, '_') + '.pdf');
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'PDF generation failed.');
    }
  };

  const exportCsv = () => {
    if (!selectedLedger) return;
    downloadCsv(
      mode + '_cloud_statement_' + selectedLedger.partyName.replace(/[^a-zA-Z0-9_-]/g, '_') + '_' + (financialYear === 'all' ? 'all_fy' : financialYear) + '.csv',
      ['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Running Balance', 'Side'],
      selectedLedger.entries.map((entry) => [entry.date, entry.documentLabel, entry.reference, entry.description, entry.debit, entry.credit, entry.runningBalance, entry.balanceSide]),
    );
  };

  if (loading) return <div className="py-12 text-center text-sm text-muted-foreground">Loading financial reconciliation from the central database…</div>;
  if (error && !workspace) return <Card><CardContent className="space-y-3 p-6"><p className="text-sm text-destructive">{error}</p><Button onClick={() => void load()}>Retry cloud load</Button></CardContent></Card>;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2"><Cloud className="h-5 w-5 text-primary" /><h2 className="text-lg font-semibold">Central Cloud Reconciliation</h2></div>
          <p className="text-xs text-muted-foreground">Live statements, invoice ageing, advances and confirmed opening balances from the central database. No IndexedDB report data is used here.</p>
        </div>
        <Button variant="outline" size="sm" disabled={refreshing} onClick={() => void load(true)}><RefreshCw className={'mr-2 h-4 w-4 ' + (refreshing ? 'animate-spin' : '')} />Refresh cloud data</Button>
      </div>
      {error && <p className="text-xs text-destructive">{error}</p>}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Customer receivables</p><p className="mt-1 font-mono text-lg font-semibold">{formatINR(customerOutstanding)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Supplier payables</p><p className="mt-1 font-mono text-lg font-semibold">{formatINR(supplierOutstanding)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Customer available advances</p><p className="mt-1 font-mono text-lg font-semibold">{formatINR(customerAdvances)}</p></CardContent></Card>
        <Card><CardContent className="p-4"><p className="text-xs text-muted-foreground">Supplier available advances</p><p className="mt-1 font-mono text-lg font-semibold">{formatINR(supplierAdvances)}</p></CardContent></Card>
      </div>

      <Card>
        <CardHeader className="pb-2"><CardTitle className="text-sm">Invoice ageing · as of selected date</CardTitle></CardHeader>
        <CardContent className="grid grid-cols-2 gap-2 sm:grid-cols-5">
          {BUCKETS.map((key) => <div key={key} className="rounded-md border p-3"><p className="text-xs text-muted-foreground">{AGEING_BUCKET_LABELS[key]}</p><p className="mt-1 font-mono text-sm font-semibold">{formatINR(ageingTotals[key])}</p></div>)}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span>Invoice &amp; payment integrity checks</span>
            <span className="text-xs font-normal text-muted-foreground">{reconciliationErrors} errors · {reconciliationWarnings} warnings</span>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {allReconciliationIssues.length === 0 ? (
            <p className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">No allocation or invoice-balance mismatches found in the currently cloud-backed records.</p>
          ) : (
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {allReconciliationIssues.map((issue) => (
                <div key={issue.id} className="flex flex-col gap-1 rounded-md border p-3 text-xs sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-medium">{issue.documentNumber} · {issue.severity === 'error' ? 'Error' : 'Review'}</p>
                    <p className="text-muted-foreground">{issue.message}</p>
                  </div>
                  {issue.amount !== undefined && <span className="shrink-0 font-mono font-semibold">{formatINR(issue.amount)}</span>}
                </div>
              ))}
            </div>
          )}
          <p className="text-xs text-muted-foreground">Checks compare invoice allocations and balances, supplier expense settlements and Lorry Hire-linked expense sources, customer and supplier advance allocations, and transporter payouts against their source documents. Drafts, cancelled documents, and reversed transactions are excluded; reversed rows are checked for reversal audit details. This is a diagnostic report; it does not alter accounting records.</p>
        </CardContent>
      </Card>

      <div className="flex flex-col gap-3 rounded-lg border p-4 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="w-full space-y-1 sm:w-48"><Label>Statement type</Label><SelectNative value={mode} onChange={(e) => setMode(e.target.value as 'customer' | 'supplier')}><option value="customer">Customer</option><option value="supplier">Supplier</option></SelectNative></div>
        <div className="min-w-0 flex-1 space-y-1"><Label>Party</Label><SelectNative value={selectedUid} onChange={(e) => setSelectedUid(e.target.value)}><option value="">Select party</option>{ledgers.map((ledger) => <option key={ledger.partyUid} value={ledger.partyUid}>{ledger.partyName}</option>)}</SelectNative></div>
        <div className="space-y-1"><Label>Financial year</Label><SelectNative value={financialYear} onChange={(e) => setFinancialYear(e.target.value)}><option value="all">All financial years</option>{Array.from(new Set([...(workspace?.salesInvoices.map(x=>x.financialYear)??[]),...(workspace?.purchaseInvoices.map(x=>x.financialYear)??[]),...(workspace?.payments.map(x=>x.financialYear)??[]),...(workspace?.openingBalances.map(x=>x.financialYear)??[]),...(workspace?.adjustments.map(x=>x.financialYear)??[])].filter(Boolean))).sort().reverse().map(fy=><option key={fy} value={fy}>{fy}</option>)}</SelectNative></div>
        <div className="space-y-1"><Label>From date</Label><Input type="date" value={dateFrom} max={dateTo || undefined} onChange={(e) => setDateFrom(e.target.value)} /></div>
        <div className="space-y-1"><Label>To date</Label><Input type="date" value={dateTo} min={dateFrom || undefined} onChange={(e) => setDateTo(e.target.value)} /></div>
        <div className="space-y-1"><Label>Ageing as-of date</Label><Input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} /></div>
        <Button type="button" variant="ghost" size="sm" onClick={() => { setFinancialYear('all'); setDateFrom(''); setDateTo(''); setAsOfDate(getTodayISO()); }}>Reset filters</Button>
        <div className="flex gap-2"><Button type="button" variant="outline" size="sm" disabled={!selectedLedger} onClick={exportCsv}><Download className="mr-2 h-4 w-4" />CSV</Button><Button type="button" size="sm" disabled={!selectedLedger} onClick={() => void exportPdf()}><FileText className="mr-2 h-4 w-4" />Statement PDF</Button></div>
      </div>

      {selectedLedger ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Card><CardContent className="p-3"><p className="text-xs text-muted-foreground">Opening balance</p><p className="font-mono text-sm font-semibold">{formatINR(selectedLedger.openingBalanceAmount)} {selectedLedger.openingBalanceSide}</p></CardContent></Card>
            <Card><CardContent className="p-3"><p className="text-xs text-muted-foreground">Statement closing</p><p className="font-mono text-sm font-semibold">{formatINR(selectedLedger.closingBalance)} {selectedLedger.closingSide}</p></CardContent></Card>
            <Card><CardContent className="p-3"><p className="text-xs text-muted-foreground">Net {mode === 'customer' ? 'receivable' : 'payable'}</p><p className="font-mono text-sm font-semibold">{formatINR(selectedLedger.netOutstanding)}</p></CardContent></Card>
            <Card><CardContent className="p-3"><p className="text-xs text-muted-foreground">Available advance</p><p className="font-mono text-sm font-semibold">{formatINR(selectedLedger.unallocatedAdvance)}</p></CardContent></Card>
          </div>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Statement entries · {selectedLedger.partyName}</CardTitle><p className="text-xs text-muted-foreground">{financialYear === 'all' ? 'All financial years' : financialYear} · {dateFrom || 'Beginning'} to {dateTo || asOfDate}</p></CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <Table><TableHeader><TableRow><TableHead className="pl-4">Date</TableHead><TableHead>Type</TableHead><TableHead>Reference</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead><TableHead className="pr-4 text-right">Balance</TableHead></TableRow></TableHeader>
                <TableBody>
                  {selectedLedger.entries.length === 0 ? <TableRow><TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">No statement entries found for this party.</TableCell></TableRow> : selectedLedger.entries.map((entry) => <TableRow key={entry.id}><TableCell className="whitespace-nowrap pl-4 text-xs">{formatDateIN(entry.date)}</TableCell><TableCell className="text-xs">{entry.documentLabel}</TableCell><TableCell className="font-mono text-xs">{entry.reference}</TableCell><TableCell className="max-w-64 text-xs">{entry.description}</TableCell><TableCell className="text-right font-mono text-xs">{entry.debit ? formatINR(entry.debit) : '—'}</TableCell><TableCell className="text-right font-mono text-xs">{entry.credit ? formatINR(entry.credit) : '—'}</TableCell><TableCell className="whitespace-nowrap pr-4 text-right font-mono text-xs font-semibold">{formatINR(entry.runningBalance)} {entry.balanceSide}</TableCell></TableRow>)}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm">Outstanding invoices and ageing</CardTitle></CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <Table><TableHeader><TableRow><TableHead className="pl-4">Invoice</TableHead><TableHead>Date</TableHead><TableHead>Due date</TableHead><TableHead className="text-right">Settled</TableHead><TableHead>Age bucket</TableHead><TableHead className="pr-4 text-right">Outstanding</TableHead></TableRow></TableHeader>
                <TableBody>
                  {selectedLedger.outstandingInvoices.length === 0 ? <TableRow><TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">No outstanding invoices.</TableCell></TableRow> : selectedLedger.outstandingInvoices.map((invoice) => <TableRow key={invoice.uid}><TableCell className="pl-4 font-mono text-xs">{invoice.number}</TableCell><TableCell className="text-xs">{formatDateIN(invoice.date)}</TableCell><TableCell className="text-xs">{formatDateIN(invoice.dueDate)}</TableCell><TableCell className="text-right font-mono text-xs">{formatINR(invoice.settledAmount)}</TableCell><TableCell className="text-xs">{AGEING_BUCKET_LABELS[invoice.bucket]}</TableCell><TableCell className="pr-4 text-right font-mono text-xs font-semibold">{formatINR(invoice.balanceDue)}</TableCell></TableRow>)}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </>
      ) : <Card><CardContent className="p-8 text-center text-sm text-muted-foreground">Select a party to view its cloud statement.</CardContent></Card>}

      <OrderDocumentPreviewModal open={previewOpen} onOpenChange={setPreviewOpen} title={previewTitle} fileName={previewFile} pdfBytes={previewBytes} />
    </div>
  );
}
