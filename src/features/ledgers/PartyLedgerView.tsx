import React from 'react';
import { toast } from 'sonner';
import { BookMarked, BookOpen, Download, FileText, Plus, RefreshCw } from 'lucide-react';
import { listAllCloudRecords, subscribeCloudDataChanges } from '@/src/lib/cloudData';
import { saveCloudFinancialAdjustment } from '@/src/lib/cloudWorkspace';
import {
  AGEING_BUCKET_LABELS,
  buildCustomerLedger,
  buildSupplierLedger,
  type AgeingBucketId,
  type PartyLedgerResult,
} from '@/src/lib/finance';
import { downloadCsv } from '@/src/lib/finance/csv';
import { generatePartyLedgerPdf } from '@/src/lib/pdf/financePdf';
import { formatDateIN, formatINR, getTodayISO } from '@/src/lib/format';
import type {
  AdvanceAllocationRecord,
  AdvanceRecord,
  AppSettings,
  BusinessProfile,
  Customer,
  FinancialAdjustmentRecord,
  OpeningBalanceRecord,
  PaymentRecord,
  PurchaseInvoice,
  SalesInvoice,
  Supplier,
} from '@/src/db/types';
import { OrderDocumentPreviewModal } from '@/src/components/shared/OrderDocumentPreviewModal';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/src/components/ui/dialog';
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
import { Textarea } from '@/src/components/ui/textarea';

interface PartyLedgerViewProps {
  mode: 'customer' | 'supplier';
  settings: AppSettings;
}

export function PartyLedgerView({ mode, settings }: PartyLedgerViewProps) {
  const [selectedPartyUid, setSelectedPartyUid] = React.useState('');
  const [fyFilter, setFyFilter] = React.useState('all');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');
  const [docTypeFilter, setDocTypeFilter] = React.useState('all');
  const [asOfDate, setAsOfDate] = React.useState(getTodayISO());

  // Financial adjustment modal
  const [adjOpen, setAdjOpen] = React.useState(false);
  const [adjDate, setAdjDate] = React.useState(getTodayISO());
  const [adjType, setAdjType] = React.useState<'debit' | 'credit'>('credit');
  const [adjAmount, setAdjAmount] = React.useState('');
  const [adjRef, setAdjRef] = React.useState('');
  const [adjReason, setAdjReason] = React.useState('');

  // PDF preview
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);

  const [savingAdj, setSavingAdj] = React.useState(false);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [data, setData] = React.useState<{
    biz?: BusinessProfile;
    customers: Customer[];
    suppliers: Supplier[];
    salesInvoices: SalesInvoice[];
    purchaseInvoices: PurchaseInvoice[];
    payments: PaymentRecord[];
    advances: AdvanceRecord[];
    advanceAllocations: AdvanceAllocationRecord[];
    openingBalances: OpeningBalanceRecord[];
    adjustments: FinancialAdjustmentRecord[];
  } | null>(null);

  const loadLedgerData = React.useCallback(async () => {
    setLoadError(null);
    try {
      const [
        bizRows,
        customers,
        suppliers,
        salesInvoices,
        purchaseInvoices,
        payments,
        advances,
        advanceAllocations,
        openingBalances,
        adjustments,
      ] = await Promise.all([
        listAllCloudRecords<BusinessProfile>('businessProfiles'),
        listAllCloudRecords<Customer>('customers'),
        listAllCloudRecords<Supplier>('suppliers'),
        listAllCloudRecords<SalesInvoice>('salesInvoices'),
        listAllCloudRecords<PurchaseInvoice>('purchaseInvoices'),
        listAllCloudRecords<PaymentRecord>('payments'),
        listAllCloudRecords<AdvanceRecord>('advances'),
        listAllCloudRecords<AdvanceAllocationRecord>('advanceAllocations'),
        listAllCloudRecords<OpeningBalanceRecord>('openingBalances'),
        listAllCloudRecords<FinancialAdjustmentRecord>('financialAdjustments'),
      ]);
      const profiles = bizRows.map((r) => r.record);
      const biz =
        profiles.find((p) => p.isActive) ??
        [...profiles].sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
      setData({
        biz,
        customers: customers.map((r) => r.record),
        suppliers: suppliers.map((r) => r.record),
        salesInvoices: salesInvoices.map((r) => r.record),
        purchaseInvoices: purchaseInvoices.map((r) => r.record),
        payments: payments.map((r) => r.record),
        advances: advances.map((r) => r.record),
        advanceAllocations: advanceAllocations.map((r) => r.record),
        openingBalances: openingBalances.map((r) => r.record),
        adjustments: adjustments.map((r) => r.record),
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load ledger data from Cloudflare D1.');
    }
  }, []);

  React.useEffect(() => {
    void loadLedgerData();
    return subscribeCloudDataChanges(() => {
      void loadLedgerData();
    });
  }, [loadLedgerData]);

  const parties = React.useMemo(() => {
    if (!data) return [];
    return mode === 'customer'
      ? data.customers.map((c) => ({ uid: c.uid, name: c.legalName, gstin: c.gstin || '' }))
      : data.suppliers.map((s) => ({ uid: s.uid, name: s.factoryName || s.legalName, gstin: s.gstin || '' }));
  }, [data, mode]);

  const availableFYs = React.useMemo(() => {
    const years = new Set<string>([settings.activeFinancialYear]);
    if (data) {
      for (const x of data.salesInvoices) if (x.financialYear) years.add(x.financialYear);
      for (const x of data.purchaseInvoices) if (x.financialYear) years.add(x.financialYear);
      for (const x of data.payments) if (x.financialYear) years.add(x.financialYear);
      for (const x of data.openingBalances) if (x.financialYear) years.add(x.financialYear);
      for (const x of data.adjustments) if (x.financialYear) years.add(x.financialYear);
    }
    return Array.from(years).filter(Boolean).sort((a, b) => b.localeCompare(a));
  }, [data, settings.activeFinancialYear]);

  React.useEffect(() => {
    if (parties.length > 0 && !parties.some((p) => p.uid === selectedPartyUid)) {
      setSelectedPartyUid(parties[0].uid);
    }
  }, [parties, selectedPartyUid]);

  const ledger = React.useMemo<PartyLedgerResult | null>(() => {
    if (!data || !selectedPartyUid) return null;
    if (mode === 'customer') {
      const cust = data.customers.find((c) => c.uid === selectedPartyUid);
      if (!cust) return null;
      return buildCustomerLedger({
        customer: cust,
        salesInvoices: data.salesInvoices,
        payments: data.payments,
        advances: data.advances,
        advanceAllocations: data.advanceAllocations,
        openingBalances: data.openingBalances,
        adjustments: data.adjustments,
        asOfDate,
        financialYear: fyFilter,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        docTypeFilter,
      });
    }
    const sup = data.suppliers.find((s) => s.uid === selectedPartyUid);
    if (!sup) return null;
    return buildSupplierLedger({
      supplier: sup,
      purchaseInvoices: data.purchaseInvoices,
      payments: data.payments,
      advances: data.advances,
      advanceAllocations: data.advanceAllocations,
      openingBalances: data.openingBalances,
      adjustments: data.adjustments,
      asOfDate,
      financialYear: fyFilter,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
      docTypeFilter,
    });
  }, [data, mode, selectedPartyUid, asOfDate, fyFilter, dateFrom, dateTo, docTypeFilter]);

  const periodLabel = fyFilter === 'all' ? 'All FYs' : `FY ${fyFilter}`;

  const handleSaveAdjustment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ledger || savingAdj) return;
    setSavingAdj(true);
    try {
      await saveCloudFinancialAdjustment({
        adjustmentDate: adjDate,
        partyType: mode,
        partyUid: ledger.partyUid,
        partyNameSnapshot: ledger.partyName,
        adjustmentType: adjType,
        amount: parseFloat(adjAmount),
        reason: adjReason,
        linkedDocumentNumber: adjRef || undefined,
      });
      toast.success('Financial adjustment saved to cloud.');
      setAdjOpen(false);
      setAdjAmount('');
      setAdjReason('');
      setAdjRef('');
      await loadLedgerData();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save adjustment.');
    } finally {
      setSavingAdj(false);
    }
  };

  const handleExportPdf = async () => {
    if (!ledger) return;
    try {
      const bytes = await generatePartyLedgerPdf(ledger, periodLabel, data?.biz);
      setPreviewTitle(`${mode === 'customer' ? 'Customer' : 'Supplier'} Statement — ${ledger.partyName}`);
      setPreviewFile(`${mode}_ledger_${ledger.partyName.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate PDF.');
    }
  };

  const handleExportCsv = () => {
    if (!ledger) return;
    downloadCsv(
      `${mode}_ledger_${ledger.partyName.replace(/[^a-zA-Z0-9_-]/g, '_')}.csv`,
      ['Date', 'Type', 'Reference', 'Description', 'Debit', 'Credit', 'Running Balance', 'Side'],
      ledger.entries.map((e) => [
        e.date,
        e.documentLabel,
        e.reference,
        e.description,
        e.debit,
        e.credit,
        e.runningBalance,
        e.balanceSide,
      ])
    );
  };

  const Icon = mode === 'customer' ? BookOpen : BookMarked;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Finance &amp; Books · Account Statement</p>
          <div className="flex items-center gap-2">
            <Icon className="h-6 w-6 text-primary" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
              {mode === 'customer' ? 'Customer Ledger' : 'Supplier Ledger'}
            </h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Chronological debit/credit running balance from confirmed opening balances, finalized invoices, notes, receipts, payments, and adjustments.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void loadLedgerData()}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          <Button type="button" variant="outline" disabled={!ledger} onClick={() => setAdjOpen(true)}>
            <Plus className="h-4 w-4" />
            Record Adjustment
          </Button>
          <Button type="button" variant="outline" disabled={!ledger} onClick={handleExportCsv}>
            <Download className="h-4 w-4" />
            CSV
          </Button>
          <Button type="button" disabled={!ledger} onClick={() => void handleExportPdf()}>
            <FileText className="h-4 w-4" />
            Statement PDF
          </Button>
        </div>
      </div>

      {loadError && (
        <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-800">
          {loadError}
        </div>
      )}

      {/* Filters */}
      <Card>
        <CardContent className="p-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div className="space-y-1 lg:col-span-2">
            <Label>{mode === 'customer' ? 'Customer' : 'Supplier / Factory'}</Label>
            <SelectNative value={selectedPartyUid} onChange={(e) => setSelectedPartyUid(e.target.value)}>
              {parties.length === 0 && <option value="">No parties available</option>}
              {parties.map((p) => (
                <option key={p.uid} value={p.uid}>
                  {p.name}{p.gstin ? ` (${p.gstin})` : ''}
                </option>
              ))}
            </SelectNative>
          </div>
          <div className="space-y-1">
            <Label>Financial Year</Label>
            <SelectNative value={fyFilter} onChange={(e) => setFyFilter(e.target.value)}>
              <option value="all">All FYs</option>
              {availableFYs.map((fy) => (
                <option key={fy} value={fy}>FY {fy}</option>
              ))}
            </SelectNative>
          </div>
          <div className="space-y-1">
            <Label>Entry Type</Label>
            <SelectNative value={docTypeFilter} onChange={(e) => setDocTypeFilter(e.target.value)}>
              <option value="all">All Entries</option>
              <option value="opening_balance">Opening Balance</option>
              {mode === 'customer' ? (
                <>
                  <option value="tax_invoice">Tax Invoices</option>
                  <option value="receipt">Receipts</option>
                </>
              ) : (
                <>
                  <option value="purchase_invoice">Supplier Invoices</option>
                  <option value="payment">Payments</option>
                </>
              )}
              <option value="credit_note">Credit Notes</option>
              <option value="debit_note">Debit Notes</option>
              <option value="adjustment">Adjustments</option>
              <option value="reversal">Reversals</option>
            </SelectNative>
          </div>
          <div className="space-y-1">
            <Label>From / To</Label>
            <div className="flex gap-1">
              <Input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} aria-label="From date" />
              <Input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} aria-label="To date" />
            </div>
          </div>
          <div className="space-y-1">
            <Label>Ageing As Of</Label>
            <Input type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
          </div>
        </CardContent>
      </Card>

      {!ledger ? (
        <Card>
          <CardContent className="py-12 text-center text-sm text-muted-foreground">
            Add a {mode} first to view their account ledger and ageing statement.
          </CardContent>
        </Card>
      ) : (
        <>
          {/* KPI Strip */}
          <Card>
            <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-5 sm:divide-y-0 sm:divide-x">
              <div className="px-4 py-3.5">
                <div className="text-xs text-muted-foreground">Opening Balance</div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums">
                  {formatINR(ledger.openingBalanceAmount)} {ledger.openingBalanceSide}
                </div>
              </div>
              <div className="px-4 py-3.5">
                <div className="text-xs text-muted-foreground">Total Debits</div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums">{formatINR(ledger.totalDebits)}</div>
              </div>
              <div className="px-4 py-3.5">
                <div className="text-xs text-muted-foreground">Total Credits</div>
                <div className="mt-1 font-mono text-base font-semibold tabular-nums">{formatINR(ledger.totalCredits)}</div>
              </div>
              <div className="px-4 py-3.5">
                <div className="text-xs text-muted-foreground">Closing Balance</div>
                <div className="mt-1 font-mono text-base font-semibold text-navy-900 tabular-nums">
                  {formatINR(ledger.closingBalance)} {ledger.closingSide}
                </div>
              </div>
              <div className="px-4 py-3.5">
                <div className="text-xs text-muted-foreground">Unallocated Advance</div>
                <div className="mt-1 font-mono text-base font-semibold text-emerald-700 tabular-nums">{formatINR(ledger.unallocatedAdvance)}</div>
              </div>
            </div>
          </Card>

          {/* Ageing Buckets */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Ageing Summary (As of {formatDateIN(asOfDate)})</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-2 gap-3 sm:grid-cols-6">
              {(['not_due', '1_30', '31_60', '61_90', '90_plus'] as AgeingBucketId[]).map((b) => (
                <div key={b} className="rounded-md border border-border bg-muted/20 p-3">
                  <div className="text-[11px] text-muted-foreground">{AGEING_BUCKET_LABELS[b]}</div>
                  <div className="mt-1 font-mono text-sm font-semibold tabular-nums">{formatINR(ledger.ageing[b])}</div>
                </div>
              ))}
              <div className="rounded-md border border-navy-900/20 bg-navy-900/5 p-3">
                <div className="text-[11px] font-medium text-navy-900">Total Overdue / Due</div>
                <div className="mt-1 font-mono text-sm font-bold text-navy-900 tabular-nums">{formatINR(ledger.ageing.total)}</div>
              </div>
            </CardContent>
          </Card>

          {/* Chronological Ledger Table */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Chronological Account Ledger ({ledger.entries.length})</CardTitle>
              <CardDescription>
                Drafts, proformas, and cancelled invoices are excluded from ledger balances.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Date</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Reference</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead className="text-right">Debit (Dr)</TableHead>
                    <TableHead className="text-right">Credit (Cr)</TableHead>
                    <TableHead className="pr-5 text-right">Running Balance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ledger.entries.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                        No ledger transactions for this party in the selected range.
                      </TableCell>
                    </TableRow>
                  ) : (
                    ledger.entries.map((e) => (
                      <TableRow key={e.id}>
                        <TableCell className="pl-5 text-xs whitespace-nowrap">{formatDateIN(e.date)}</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">{e.documentLabel}</TableCell>
                        <TableCell className="font-mono text-xs text-navy-900 whitespace-nowrap">{e.reference}</TableCell>
                        <TableCell className="max-w-[260px] truncate text-xs text-muted-foreground">{e.description}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{e.debit > 0 ? formatINR(e.debit) : '—'}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{e.credit > 0 ? formatINR(e.credit) : '—'}</TableCell>
                        <TableCell className="pr-5 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap">
                          {formatINR(e.runningBalance)} <span className="text-muted-foreground">{e.balanceSide}</span>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {/* Invoice-wise Outstanding */}
          {ledger.outstandingInvoices.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Open / Unpaid Invoices ({ledger.outstandingInvoices.length})</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">Invoice No</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Due Date</TableHead>
                      <TableHead className="text-right">Original</TableHead>
                      <TableHead className="text-right">Settled</TableHead>
                      <TableHead className="text-right">Balance Due</TableHead>
                      <TableHead className="pr-5 text-right">Ageing</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ledger.outstandingInvoices.map((inv) => (
                      <TableRow key={inv.uid}>
                        <TableCell className="pl-5 font-mono text-xs font-medium">{inv.number}</TableCell>
                        <TableCell className="text-xs">{formatDateIN(inv.date)}</TableCell>
                        <TableCell className="text-xs">{formatDateIN(inv.dueDate)}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(inv.originalAmount)}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(inv.settledAmount)}</TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold tabular-nums text-amber-700">{formatINR(inv.balanceDue)}</TableCell>
                        <TableCell className="pr-5 text-right text-xs">
                          {inv.daysOverdue > 0 ? `${inv.daysOverdue}d overdue (${AGEING_BUCKET_LABELS[inv.bucket]})` : 'Not due'}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </>
      )}

      {/* Adjustment Modal */}
      <Dialog open={adjOpen} onOpenChange={setAdjOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Record Financial Adjustment</DialogTitle>
            <DialogDescription>Standalone ledger debit/credit adjustment for {ledger?.partyName}.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSaveAdjustment(e)} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Date</Label>
                <Input type="date" required value={adjDate} onChange={(e) => setAdjDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Type</Label>
                <SelectNative value={adjType} onChange={(e) => setAdjType(e.target.value as 'debit' | 'credit')}>
                  <option value="credit">Credit Adjustment (Cr)</option>
                  <option value="debit">Debit Adjustment (Dr)</option>
                </SelectNative>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Amount (INR)</Label>
                <Input type="number" step="0.01" min="0.01" required value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} className="font-mono" />
              </div>
              <div className="space-y-1">
                <Label>Ref Document (Optional)</Label>
                <Input value={adjRef} onChange={(e) => setAdjRef(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Reason</Label>
              <Textarea rows={2} required value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="e.g. Early payment discount, rounding write-off..." />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAdjOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={savingAdj}>{savingAdj ? 'Saving...' : 'Save Adjustment'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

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
