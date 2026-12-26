import React from 'react';
import { toast } from 'sonner';
import { Download, FileText, Plus, Receipt, RotateCcw } from 'lucide-react';
import {
  computeUnifiedExpenses,
  EXPENSE_CATEGORY_LABELS,
  PAYMENT_MODE_LABELS,
  type UnifiedExpenseRow,
} from '@/src/lib/finance';
import { downloadCsv } from '@/src/lib/finance/csv';
import { generateExpenseVoucherPdf } from '@/src/lib/pdf/financePdf';
import { formatDateIN, formatINR, getTodayISO, roundCurrency } from '@/src/lib/format';
import type { AppSettings, BusinessProfile, ExpenseGstTreatment, ExpenseRecord, PaymentMode } from '@/src/db/types';
import type { CloudRecord } from '@/src/lib/cloudData';
import { cancelCloudExpense, ensureCloudExpenseCategories, loadCloudExpenseWorkspace, saveCloudExpense, saveCloudExpenseCategory, type CloudExpenseWorkspace } from '@/src/lib/cloudExpenses';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { Textarea } from '@/src/components/ui/textarea';

interface ExpensesViewProps {
  settings: AppSettings;
}

export function ExpensesView({ settings }: ExpensesViewProps) {
  const [activeTab, setActiveTab] = React.useState('expenses');
  const [search, setSearch] = React.useState('');
  const [categoryFilter, setCategoryFilter] = React.useState('all');
  const [sourceFilter, setSourceFilter] = React.useState('all');

  // Add/Edit Expense Modal
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editingRecord, setEditingRecord] = React.useState<CloudRecord<ExpenseRecord> | null>(null);
  const [expenseDate, setExpenseDate] = React.useState(getTodayISO());
  const [category, setCategory] = React.useState('loading');
  const [description, setDescription] = React.useState('');
  const [amountBeforeGst, setAmountBeforeGst] = React.useState('');
  const [gstTreatment, setGstTreatment] = React.useState<ExpenseGstTreatment>('none');
  const [gstRatePercent, setGstRatePercent] = React.useState('');
  const [paidAmount, setPaidAmount] = React.useState('');
  const [paymentMode, setPaymentMode] = React.useState<PaymentMode>('cash');
  const [paidTo, setPaidTo] = React.useState('');
  const [referenceNumber, setReferenceNumber] = React.useState('');
  const [linkedTripUid, setLinkedTripUid] = React.useState('');
  const [linkedPoUid, setLinkedPoUid] = React.useState('');
  const [linkedSoUid, setLinkedSoUid] = React.useState('');
  const [notes, setNotes] = React.useState('');

  // Custom Category
  const [newCatLabel, setNewCatLabel] = React.useState('');
  const [newCatTransport, setNewCatTransport] = React.useState(false);

  // Cancel Modal
  const [cancelTarget, setCancelTarget] = React.useState<{ uid: string; number: string } | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');

  // PDF preview
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);

  const [data, setData] = React.useState<CloudExpenseWorkspace | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const refresh = React.useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      let workspace = await loadCloudExpenseWorkspace();
      await ensureCloudExpenseCategories(workspace.categories);
      workspace = await loadCloudExpenseWorkspace();
      setData(workspace);
    } catch (error) {
      setLoadError(error instanceof Error ? error.message : 'Unable to load cloud expenses.');
    } finally {
      setLoading(false);
    }
  }, []);
  React.useEffect(() => { void refresh(); }, [refresh]);

  const categoryLabels = React.useMemo(() => {
    const map: Record<string, string> = { ...EXPENSE_CATEGORY_LABELS };
    for (const c of data?.categories ?? []) map[c.record.slug] = c.record.label;
    return map;
  }, [data?.categories]);

  const unifiedRows = React.useMemo<UnifiedExpenseRow[]>(() => {
    if (!data) return [];
    return computeUnifiedExpenses({
      manualExpenses: data.expenses.map(x => x.record),
      lorryHires: data.lorryHires.map(x => x.record),
      trips: data.trips.map(x => x.record),
      categoryLabels,
      includeCancelled: true,
    });
  }, [data, categoryLabels]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return unifiedRows.filter((r) => {
      if (categoryFilter !== 'all' && r.category !== categoryFilter) return false;
      if (sourceFilter !== 'all' && r.sourceType !== sourceFilter) return false;
      if (!q) return true;
      return (
        r.expenseNumber.toLowerCase().includes(q) ||
        r.description.toLowerCase().includes(q) ||
        r.paidTo.toLowerCase().includes(q) ||
        (r.linkedTripNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [unifiedRows, search, categoryFilter, sourceFilter]);

  const totals = React.useMemo(() => {
    const active = filtered.filter((r) => r.status !== 'cancelled');
    return {
      beforeGst: roundCurrency(active.reduce((s, r) => s + r.amountBeforeGst, 0)),
      gst: roundCurrency(active.reduce((s, r) => s + r.gstAmount, 0)),
      total: roundCurrency(active.reduce((s, r) => s + r.totalAmount, 0)),
      unpaid: roundCurrency(active.reduce((s, r) => s + r.balanceDue, 0)),
    };
  }, [filtered]);

  const beforeGstNum = parseFloat(amountBeforeGst) || 0;
  const gstRateNum = parseFloat(gstRatePercent) || 0;
  const computedGst = gstTreatment === 'none' ? 0 : roundCurrency((beforeGstNum * gstRateNum) / 100);
  const computedTotal = roundCurrency(beforeGstNum + computedGst);

  const openAdd = () => {
    setEditingRecord(null);
    setExpenseDate(getTodayISO());
    setCategory('loading');
    setDescription('');
    setAmountBeforeGst('');
    setGstTreatment('none');
    setGstRatePercent('');
    setPaidAmount('');
    setPaymentMode('cash');
    setPaidTo('');
    setReferenceNumber('');
    setLinkedTripUid('');
    setLinkedPoUid('');
    setLinkedSoUid('');
    setNotes('');
    setModalOpen(true);
  };

  const openEdit = (row: UnifiedExpenseRow) => {
    if (!row.rawExpense) return;
    const e = row.rawExpense;
    setEditingRecord(data?.expenses.find(x => x.uid === e.uid) ?? null);
    setExpenseDate(e.expenseDate);
    setCategory(e.category);
    setDescription(e.description ?? '');
    setAmountBeforeGst(String(e.amountBeforeGst ?? e.amount));
    setGstTreatment(e.gstTreatment ?? 'none');
    setGstRatePercent(e.gstRatePercent ? String(e.gstRatePercent) : '');
    setPaidAmount(String(e.paidAmount ?? e.amount));
    setPaymentMode(e.paymentMode);
    setPaidTo(e.paidTo);
    setReferenceNumber(e.referenceNumber ?? '');
    setLinkedTripUid(e.linkedTripUid ?? '');
    setLinkedPoUid(e.linkedPurchaseOrderUid ?? '');
    setLinkedSoUid(e.linkedSalesOrderUid ?? '');
    setNotes(e.notes ?? '');
    setModalOpen(true);
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const paidVal = paidAmount.trim() === '' ? computedTotal : parseFloat(paidAmount);
      await saveCloudExpense({
        expenseDate,
        category,
        categoryLabel: categoryLabels[category] ?? category,
        description,
        amountBeforeGst: beforeGstNum,
        gstRatePercent: gstTreatment === 'none' ? null : gstRateNum,
        gstAmount: computedGst,
        gstTreatment,
        paidAmount: paidVal,
        paymentMode,
        paidTo,
        referenceNumber,
        linkedTripUid: linkedTripUid || undefined,
        linkedPurchaseOrderUid: linkedPoUid || undefined,
        linkedSalesOrderUid: linkedSoUid || undefined,
        notes,
      }, editingRecord);
      toast.success(editingRecord ? 'Expense updated.' : 'Expense recorded.');
      setModalOpen(false);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save expense.');
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveCloudExpenseCategory(newCatLabel, newCatTransport);
      await refresh();
      toast.success(`Added category "${newCatLabel.trim()}".`);
      setNewCatLabel('');
      setNewCatTransport(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to add category.');
    }
  };

  const handleConfirmCancel = async () => {
    if (!cancelTarget) return;
    try {
      const current = data?.expenses.find(x => x.uid === cancelTarget.uid);
      if (!current) throw new Error('Expense changed or was removed. Refresh and try again.');
      await cancelCloudExpense(current, cancelReason);
      await refresh();
      toast.success(`Cancelled ${cancelTarget.number}.`);
      setCancelTarget(null);
      setCancelReason('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Cancellation failed.');
    }
  };

  const handleExportCsv = () => {
    downloadCsv(
      `stoneledger_expenses_${settings.activeFinancialYear}.csv`,
      ['Voucher', 'Date', 'Category', 'Source', 'Paid To', 'Description', 'Before GST', 'GST', 'Total', 'Paid', 'Balance', 'Status'],
      filtered.map((r) => [
        r.expenseNumber,
        r.date,
        r.categoryLabel,
        r.sourceLabel,
        r.paidTo,
        r.description,
        r.amountBeforeGst,
        r.gstAmount,
        r.totalAmount,
        r.paidAmount,
        r.balanceDue,
        r.status,
      ])
    );
  };

  const openVoucherPdf = async (row: UnifiedExpenseRow) => {
    if (!row.rawExpense) {
      toast.info('This freight record originates from Lorry & Transport (Bundle 5). Open it there for its Lorry Hire Voucher PDF.');
      return;
    }
    try {
      const bytes = await generateExpenseVoucherPdf(row.rawExpense, data?.businessProfiles[0]?.record as BusinessProfile | undefined);
      setPreviewTitle(`Expense Voucher — ${row.expenseNumber}`);
      setPreviewFile(`${row.expenseNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate voucher PDF.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Finance &amp; Books · Single-Source Expense Ledger</p>
          <div className="flex items-center gap-2">
            <Receipt className="h-6 w-6 text-primary" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">Expenses</h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Manual expenses unified with Bundle 5 lorry hire vouchers and unvouchered trip expenses — zero double-counting.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={handleExportCsv}>
            <Download className="h-4 w-4" />
            Export CSV
          </Button>
          <Button type="button" onClick={openAdd}>
            <Plus className="h-4 w-4" />
            Record Expense
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <Card>
        <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Expenses (Before GST)</div>
            <div className="mt-1 font-mono text-lg font-semibold text-navy-900 tabular-nums">{formatINR(totals.beforeGst)}</div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">GST Recorded (ITC Tracked)</div>
            <div className="mt-1 font-mono text-lg font-semibold text-slate-700 tabular-nums">{formatINR(totals.gst)}</div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Total Expense Value</div>
            <div className="mt-1 font-mono text-lg font-semibold text-navy-900 tabular-nums">{formatINR(totals.total)}</div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Unpaid / Payable</div>
            <div className="mt-1 font-mono text-lg font-semibold text-amber-700 tabular-nums">{formatINR(totals.unpaid)}</div>
          </div>
        </div>
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="expenses">All Expenses ({filtered.length})</TabsTrigger>
          <TabsTrigger value="categories">Categories ({Object.keys(categoryLabels).length})</TabsTrigger>
        </TabsList>

        <TabsContent value="expenses" className="mt-4 space-y-3">
          <div className="flex items-center justify-between text-sm">{loading ? <span className="text-muted-foreground">Loading cloud expenses…</span> : loadError ? <span className="text-destructive">{loadError}</span> : <span className="text-muted-foreground">Live cloud data · {data?.expenses.length ?? 0} manual expense records</span>}<Button type="button" variant="outline" size="sm" onClick={() => void refresh()}>Refresh</Button></div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <Input
              type="search"
              placeholder="Search voucher, payee, trip..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="sm:col-span-2"
            />
            <SelectNative value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)}>
              <option value="all">All Categories</option>
              {Object.entries(categoryLabels).map(([slug, label]) => (
                <option key={slug} value={slug}>{label}</option>
              ))}
            </SelectNative>
            <SelectNative value={sourceFilter} onChange={(e) => setSourceFilter(e.target.value)}>
              <option value="all">All Sources</option>
              <option value="manual">Manual Entries</option>
              <option value="lorry_hire">Lorry Hire (Bundle 5)</option>
              <option value="trip">Trip Sheet (Unvouchered)</option>
            </SelectNative>
          </div>

          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Voucher / Ref</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Source</TableHead>
                    <TableHead>Paid To</TableHead>
                    <TableHead className="text-right">Before GST</TableHead>
                    <TableHead className="text-right">GST</TableHead>
                    <TableHead className="text-right">Total</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-5 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {loading ? <TableRow><TableCell colSpan={10} className="py-10 text-center">Loading cloud records…</TableCell></TableRow> : loadError ? <TableRow><TableCell colSpan={10} className="py-10 text-center text-destructive">Cloud data unavailable. Use Refresh to retry.</TableCell></TableRow> : filtered.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className="py-10 text-center text-sm text-muted-foreground">
                        No expenses recorded yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filtered.map((r) => (
                      <TableRow key={`${r.sourceType}-${r.uid}`}>
                        <TableCell className="pl-5 font-mono text-xs font-medium text-navy-900 whitespace-nowrap">{r.expenseNumber}</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">{formatDateIN(r.date)}</TableCell>
                        <TableCell className="text-xs whitespace-nowrap">{r.categoryLabel}</TableCell>
                        <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{r.sourceLabel}</TableCell>
                        <TableCell className="max-w-[160px] truncate text-sm">{r.paidTo}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(r.amountBeforeGst)}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">{formatINR(r.gstAmount)}</TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">{formatINR(r.totalAmount)}</TableCell>
                        <TableCell className={`text-xs font-medium ${r.status === 'cancelled' ? 'text-rose-700' : r.paymentStatus === 'paid' ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {r.status === 'cancelled' ? 'cancelled' : r.paymentStatus}
                        </TableCell>
                        <TableCell className="pr-5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {r.sourceType === 'manual' && (
                              <>
                                <Button type="button" variant="ghost" size="sm" onClick={() => void openVoucherPdf(r)}>
                                  <FileText className="h-3.5 w-3.5" />
                                </Button>
                                {r.status !== 'cancelled' && (
                                  <>
                                    <Button type="button" variant="ghost" size="sm" onClick={() => openEdit(r)}>
                                      Edit
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      onClick={() => {
                                        setCancelReason('');
                                        setCancelTarget({ uid: r.uid, number: r.expenseNumber });
                                      }}
                                    >
                                      <RotateCcw className="h-3.5 w-3.5" />
                                    </Button>
                                  </>
                                )}
                              </>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="categories" className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader className="pb-3">
              <CardTitle>Expense Categories</CardTitle>
              <CardDescription>16 built-in limestone &amp; transport categories plus any custom categories you add.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Category Label</TableHead>
                    <TableHead>Group</TableHead>
                    <TableHead className="pr-5 text-right">Type</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data?.categories ?? []).map(({ record: c }) => (
                    <TableRow key={c.uid}>
                      <TableCell className="pl-5 font-medium text-sm">{c.label}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{c.isTransportCategory ? 'Transport / Freight' : 'Operating'}</TableCell>
                      <TableCell className="pr-5 text-right text-xs text-muted-foreground">{c.isSystem ? 'Default' : 'Custom'}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="text-base">Add Custom Category</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={(e) => void handleAddCategory(e)} className="space-y-3">
                <div className="space-y-1">
                  <Label>Category Name</Label>
                  <Input required value={newCatLabel} onChange={(e) => setNewCatLabel(e.target.value)} placeholder="e.g. Toll & Weighment Permit" />
                </div>
                <label className="flex items-center gap-2 text-xs cursor-pointer">
                  <input type="checkbox" checked={newCatTransport} onChange={(e) => setNewCatTransport(e.target.checked)} />
                  <span>Include in Transport / Freight expenses</span>
                </label>
                <Button type="submit" className="w-full">Add Category</Button>
              </form>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Add / Edit Expense Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editingRecord ? 'Edit Expense' : 'Record Expense'}</DialogTitle>
            <DialogDescription>
              Duplicate vendor references and duplicate lorry freight against an already-vouchered trip are blocked automatically.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSaveExpense(e)} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label>Date</Label>
                <Input type="date" required value={expenseDate} onChange={(e) => setExpenseDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Category</Label>
                <SelectNative value={category} onChange={(e) => setCategory(e.target.value)}>
                  {Object.entries(categoryLabels).map(([slug, label]) => (
                    <option key={slug} value={slug}>{label}</option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Payment Mode</Label>
                <SelectNative value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as PaymentMode)}>
                  {Object.entries(PAYMENT_MODE_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>{v}</option>
                  ))}
                </SelectNative>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Paid To / Vendor</Label>
                <Input required value={paidTo} onChange={(e) => setPaidTo(e.target.value)} placeholder="Vendor / pump / labour contractor" />
              </div>
              <div className="space-y-1">
                <Label>Vendor Bill / Ref No (Optional)</Label>
                <Input value={referenceNumber} onChange={(e) => setReferenceNumber(e.target.value)} placeholder="Checked for duplicates per FY" />
              </div>
            </div>

            <div className="space-y-1">
              <Label>Description</Label>
              <Input required value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Details of expense" />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="space-y-1">
                <Label>Amount (Ex-GST)</Label>
                <Input type="number" step="0.01" min="0.01" required value={amountBeforeGst} onChange={(e) => setAmountBeforeGst(e.target.value)} className="font-mono" />
              </div>
              <div className="space-y-1">
                <Label>GST Treatment</Label>
                <SelectNative value={gstTreatment} onChange={(e) => setGstTreatment(e.target.value as ExpenseGstTreatment)}>
                  <option value="none">No GST</option>
                  <option value="taxable_itc_unverified">GST (ITC Unverified)</option>
                  <option value="taxable_itc_eligible">GST (ITC Eligible)</option>
                  <option value="rcm">RCM Applicable</option>
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>GST %</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  disabled={gstTreatment === 'none'}
                  value={gstRatePercent}
                  onChange={(e) => setGstRatePercent(e.target.value)}
                  placeholder="0"
                  className="font-mono"
                />
              </div>
              <div className="space-y-1">
                <Label>Amount Paid Now</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0"
                  value={paidAmount}
                  onChange={(e) => setPaidAmount(e.target.value)}
                  placeholder={computedTotal.toFixed(2)}
                  className="font-mono"
                />
              </div>
            </div>

            <div className="rounded-md border border-border bg-muted/30 px-3 py-2 text-xs flex flex-wrap justify-between gap-2">
              <span>GST: <strong className="font-mono">{formatINR(computedGst)}</strong></span>
              <span>Total Expense: <strong className="font-mono text-navy-900">{formatINR(computedTotal)}</strong></span>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label>Link Trip (Optional)</Label>
                <SelectNative value={linkedTripUid} onChange={(e) => setLinkedTripUid(e.target.value)}>
                  <option value="">None</option>
                  {(data?.trips ?? []).map(({ record: t }) => (
                    <option key={t.uid} value={t.uid}>{t.tripNumber} ({t.vehicleNumberSnapshot})</option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Link PO (Optional)</Label>
                <SelectNative value={linkedPoUid} onChange={(e) => setLinkedPoUid(e.target.value)}>
                  <option value="">None</option>
                  {(data?.purchaseOrders ?? []).map(({ record: po }) => (
                    <option key={po.uid} value={po.uid}>{po.orderNumber}</option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Link SO (Optional)</Label>
                <SelectNative value={linkedSoUid} onChange={(e) => setLinkedSoUid(e.target.value)}>
                  <option value="">None</option>
                  {(data?.salesOrders ?? []).map(({ record: so }) => (
                    <option key={so.uid} value={so.uid}>{so.orderNumber}</option>
                  ))}
                </SelectNative>
              </div>
            </div>

            <div className="space-y-1">
              <Label>Notes</Label>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit">{editingRecord ? 'Save Changes' : 'Save Expense'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cancel Dialog */}
      <Dialog open={Boolean(cancelTarget)} onOpenChange={(o) => !o && setCancelTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel Expense {cancelTarget?.number}</DialogTitle>
            <DialogDescription>Cancelled expenses are excluded from totals and preserved in the audit trail.</DialogDescription>
          </DialogHeader>
          <Textarea rows={3} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Cancellation reason (min 5 chars)..." />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCancelTarget(null)}>Close</Button>
            <Button type="button" variant="destructive" onClick={() => void handleConfirmCancel()}>Confirm Cancel</Button>
          </DialogFooter>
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
