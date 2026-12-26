import React from 'react';
import { toast } from 'sonner';
import { Ban, Eye, FileText, Lock, Plus, Trash2 } from 'lucide-react';
import { createUid } from '@/src/db/database';
import { getDocumentStatusLabel } from '@/src/db/invoices';
import {
  cancelCloudAdjustmentNote,
  deleteCloudAdjustmentDraft,
  finalizeCloudAdjustmentNote,
  getCloudOriginalInvoiceAdjustedTotals,
  loadCloudAdjustmentNotes,
  saveCloudAdjustmentNoteDraft,
  type CloudAdjustmentNote,
} from '@/src/lib/cloudAdjustmentNotes';
import { listAllCloudRecords } from '@/src/lib/cloudData';
import type {
  AppSettings,
  AuditLogEntry,
  BusinessProfile,
  Product,
  SalesInvoice,
} from '@/src/db/types';
import { formatDateIN, formatINR, getTodayISO } from '@/src/lib/format';
import { calculateGstDocument, type GstLineInput } from '@/src/lib/gst';
import { generateSalesDocumentPdf } from '@/src/lib/pdf/invoicePdf';
import { GstLineEditor } from './GstLineEditor';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { OrderDocumentPreviewModal } from '@/src/components/shared/OrderDocumentPreviewModal';
import { SearchableSelect } from '@/src/components/shared/SearchableSelect';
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

interface AdjustmentNotesPanelProps {
  settings: AppSettings;
  businessProfile?: BusinessProfile;
  products: Product[];
}

export function AdjustmentNotesPanel({
  businessProfile,
  products,
}: AdjustmentNotesPanelProps) {
  const [search, setSearch] = React.useState('');
  const [kindFilter, setKindFilter] = React.useState('all');
  const [formOpen, setFormOpen] = React.useState(false);

  const [documentKind, setDocumentKind] = React.useState<'credit_note' | 'debit_note'>('credit_note');
  const [originalInvoiceUid, setOriginalInvoiceUid] = React.useState('');
  const [invoiceDate, setInvoiceDate] = React.useState(getTodayISO());
  const [adjustmentType, setAdjustmentType] = React.useState<'partial' | 'full'>('partial');
  const [adjustmentReason, setAdjustmentReason] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [lines, setLines] = React.useState<GstLineInput[]>([]);
  const [existingCredits, setExistingCredits] = React.useState(0);
  const [busy, setBusy] = React.useState(false);

  const [detailDoc, setDetailDoc] = React.useState<SalesInvoice | null>(null);
  const [finalizeTarget, setFinalizeTarget] = React.useState<SalesInvoice | null>(null);
  const [cancelTarget, setCancelTarget] = React.useState<SalesInvoice | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');
  const [deleteTarget, setDeleteTarget] = React.useState<SalesInvoice | null>(null);

  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);

  const [noteRows, setNoteRows] = React.useState<CloudAdjustmentNote[]>([]);
  const [finalizedInvoices, setFinalizedInvoices] = React.useState<SalesInvoice[]>([]);
  const [detailLogs, setDetailLogs] = React.useState<AuditLogEntry[]>([]);
  const [cloudLoading, setCloudLoading] = React.useState(true);
  const [cloudError, setCloudError] = React.useState<string | null>(null);

  const refreshCloudData = React.useCallback(async () => {
    setCloudError(null);
    try {
      const [notes, invoices] = await Promise.all([
        loadCloudAdjustmentNotes(),
        listAllCloudRecords<SalesInvoice>('salesInvoices'),
      ]);
      setNoteRows(notes);
      setFinalizedInvoices(invoices.map((row) => row.record).filter((invoice) => invoice.documentKind === 'tax_invoice' && invoice.status !== 'draft' && invoice.status !== 'cancelled').sort((a, b) => b.invoiceDate.localeCompare(a.invoiceDate)));
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : 'Unable to load adjustment notes from the central database.');
      throw error;
    } finally {
      setCloudLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshCloudData().catch(() => undefined);
  }, [refreshCloudData]);

  React.useEffect(() => {
    let active = true;
    if (!detailDoc) {
      setDetailLogs([]);
      return () => { active = false; };
    }
    void listAllCloudRecords<AuditLogEntry>('auditLogs').then((logs) => {
      if (active) setDetailLogs(logs.map((row) => row.record).filter((row) => row.entityUid === detailDoc.uid).sort((a, b) => b.timestamp.localeCompare(a.timestamp)));
    }).catch((error) => {
      if (active) toast.error(error instanceof Error ? error.message : 'Unable to load cloud audit history.');
    });
    return () => { active = false; };
  }, [detailDoc?.uid]);

  const allNotes = React.useMemo(() => noteRows.map((row) => row.record), [noteRows]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (allNotes ?? []).filter((n) => {
      if (kindFilter !== 'all' && n.documentKind !== kindFilter) return false;
      if (!q) return true;
      return (
        n.invoiceNumber.toLowerCase().includes(q) ||
        (n.originalInvoiceNumber ?? '').toLowerCase().includes(q) ||
        n.billToSnapshot.legalName.toLowerCase().includes(q)
      );
    });
  }, [allNotes, kindFilter, search]);

  const selectedOriginal = (finalizedInvoices ?? []).find((i) => i.uid === originalInvoiceUid);

  const liveGst = React.useMemo(
    () =>
      calculateGstDocument({
        supplierStateCode:
          selectedOriginal?.businessSnapshot.address.stateCode ??
          businessProfile?.address.stateCode ??
          '',
        placeOfSupplyStateCode: selectedOriginal?.placeOfSupplyStateCode ?? '',
        lines,
        roundOffEnabled: true,
        requireGstRateForAllLines: true,
      }),
    [selectedOriginal, businessProfile?.address.stateCode, lines]
  );

  const handleSelectOriginal = async (uid: string) => {
    setOriginalInvoiceUid(uid);
    const inv = (finalizedInvoices ?? []).find((i) => i.uid === uid);
    if (!inv) {
      setExistingCredits(0);
      setLines([]);
      return;
    }
    const adj = await getCloudOriginalInvoiceAdjustedTotals(inv.uid);
    setExistingCredits(adj.creditTotal);
    setLines(
      inv.items.map((item) => ({
        id: createUid('li'),
        productUid: item.productUid,
        productName: item.productName,
        description: item.description,
        hsnCode: item.hsnCode,
        unit: item.unit,
        customUnitLabel: item.customUnitLabel,
        quantity: adjustmentType === 'full' ? item.quantity : 0,
        rate: item.rate,
        discountPercent: 0,
        discountAmount: 0,
        gstRatePercent: item.gstRatePercent,
      }))
    );
  };

  const openCreate = (kind: 'credit_note' | 'debit_note') => {
    setDocumentKind(kind);
    setOriginalInvoiceUid('');
    setInvoiceDate(getTodayISO());
    setAdjustmentType('partial');
    setAdjustmentReason('');
    setNotes('');
    setLines([]);
    setExistingCredits(0);
    setFormOpen(true);
  };

  const handleSave = async () => {
    setBusy(true);
    try {
      const saved = await saveCloudAdjustmentNoteDraft({
        documentKind,
        originalInvoiceUid,
        invoiceDate,
        adjustmentType,
        adjustmentReason,
        lines,
        notes,
      });
      await refreshCloudData();
      toast.success(`Saved draft ${saved.invoiceNumber} linked to ${saved.originalInvoiceNumber}`);
      setFormOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save adjustment note.');
    } finally {
      setBusy(false);
    }
  };

  const handleFinalize = async () => {
    if (!finalizeTarget?.uid) return;
    setBusy(true);
    try {
      const current = noteRows.find((row) => row.uid === finalizeTarget.uid);
      if (!current) throw new Error('Adjustment note is no longer available in the central database. Refresh and try again.');
      const fin = await finalizeCloudAdjustmentNote(current);
      await refreshCloudData();
      toast.success(`Finalized ${fin.invoiceNumber}. Original invoice remained unchanged.`);
      setFinalizeTarget(null);
      if (detailDoc?.uid === fin.uid) setDetailDoc(fin);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to finalize note.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!cancelTarget?.uid) return;
    setBusy(true);
    try {
      const current = noteRows.find((row) => row.uid === cancelTarget.uid);
      if (!current) throw new Error('Adjustment note is no longer available in the central database. Refresh and try again.');
      const updated = await cancelCloudAdjustmentNote(current, cancelReason);
      await refreshCloudData();
      toast.success(`Cancelled ${updated.invoiceNumber}. Number preserved.`);
      setCancelTarget(null);
      setCancelReason('');
      if (detailDoc?.uid === updated.uid) setDetailDoc(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to cancel note.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget?.uid) return;
    setBusy(true);
    try {
      const current = noteRows.find((row) => row.uid === deleteTarget.uid);
      if (!current) throw new Error('Adjustment note is no longer available in the central database. Refresh and try again.');
      await deleteCloudAdjustmentDraft(current);
      await refreshCloudData();
      toast.success(`Deleted draft ${deleteTarget.invoiceNumber}`);
      if (detailDoc?.uid === deleteTarget.uid) setDetailDoc(null);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete draft.');
    } finally {
      setBusy(false);
    }
  };

  const openPdf = async (doc: SalesInvoice) => {
    try {
      const bytes = await generateSalesDocumentPdf(doc, businessProfile);
      const label = doc.documentKind === 'credit_note' ? 'Credit Note' : 'Debit Note';
      setPreviewTitle(`${label} — ${doc.invoiceNumber}`);
      setPreviewFile(`${doc.invoiceNumber.replace(/[\/\\]/g, '_')}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate PDF.');
    }
  };

  const invoiceOptions = (finalizedInvoices ?? []).map((inv) => ({
    value: inv.uid,
    label: `${inv.invoiceNumber} — ${inv.billToSnapshot.legalName}`,
    sublabel: `${formatDateIN(inv.invoiceDate)} | Total ${formatINR(inv.totalAmount)}`,
  }));

  return (
    <div className="space-y-4">
      {cloudError && (
        <div className="flex flex-col gap-3 rounded-md border border-destructive/40 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span className="text-destructive">{cloudError}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void refreshCloudData().catch(() => undefined)}>Retry cloud connection</Button>
        </div>
      )}
      {cloudLoading && <p className="text-sm text-muted-foreground">Loading adjustment notes from the central database…</p>}
      <div className="rounded-md border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
        Credit Notes and Debit Notes are issued as <strong>separate linked documents</strong>. The
        original finalized Tax Invoice is never modified.
      </div>

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Credit Notes &amp; Debit Notes</CardTitle>
            <CardDescription>
              Partial or full value/quantity adjustments linked to finalized tax invoices.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => openCreate('debit_note')}>
              <Plus className="h-4 w-4" />
              New Debit Note
            </Button>
            <Button type="button" onClick={() => openCreate('credit_note')}>
              <Plus className="h-4 w-4" />
              New Credit Note
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="search"
              placeholder="Search note no, original invoice, or party..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="sm:max-w-sm"
            />
            <SelectNative
              value={kindFilter}
              onChange={(e) => setKindFilter(e.target.value)}
              className="sm:w-40"
            >
              <option value="all">All Notes</option>
              <option value="credit_note">Credit Notes</option>
              <option value="debit_note">Debit Notes</option>
            </SelectNative>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Note Number</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Original Invoice</TableHead>
                <TableHead>Party</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead className="text-right">Taxable</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={9} className="py-10 text-center text-sm text-muted-foreground">
                    No credit or debit notes issued yet.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((n) => (
                  <TableRow key={n.uid}>
                    <TableCell className="font-mono text-xs font-medium text-navy-900 whitespace-nowrap">
                      {n.invoiceNumber}
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      {n.documentKind === 'credit_note' ? 'Credit Note' : 'Debit Note'}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {n.originalInvoiceNumber}
                    </TableCell>
                    <TableCell className="max-w-[160px] truncate text-sm">
                      {n.billToSnapshot.legalName}
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate text-xs text-muted-foreground">
                      {n.adjustmentReason}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatINR(n.taxableValue)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                      {formatINR(n.totalAmount)}
                    </TableCell>
                    <TableCell className="text-xs font-medium whitespace-nowrap">
                      {getDocumentStatusLabel(n.status)}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setDetailDoc(n)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void openPdf(n)}
                        >
                          <FileText className="h-3.5 w-3.5" />
                          PDF
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Create Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              New {documentKind === 'credit_note' ? 'Credit Note' : 'Debit Note'} Draft
            </DialogTitle>
            <DialogDescription>
              Must link to a finalized Tax Invoice. Original invoice stays permanently untouched.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Original Finalized Tax Invoice *</Label>
                <SearchableSelect
                  value={originalInvoiceUid}
                  onChange={(val) => void handleSelectOriginal(val)}
                  options={invoiceOptions}
                  placeholder="Select finalized tax invoice..."
                />
              </div>
              <div className="space-y-1.5">
                <Label>Note Date *</Label>
                <Input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Adjustment Scope</Label>
                <SelectNative
                  value={adjustmentType}
                  onChange={(e) => {
                    const next = e.target.value as 'partial' | 'full';
                    setAdjustmentType(next);
                    if (next === 'full' && selectedOriginal) {
                      setLines(
                        selectedOriginal.items.map((item) => ({
                          id: createUid('li'),
                          productUid: item.productUid,
                          productName: item.productName,
                          description: item.description,
                          hsnCode: item.hsnCode,
                          unit: item.unit,
                          quantity: item.quantity,
                          rate: item.rate,
                          discountPercent: 0,
                          discountAmount: 0,
                          gstRatePercent: item.gstRatePercent,
                        }))
                      );
                    }
                  }}
                >
                  <option value="partial">Partial Adjustment</option>
                  <option value="full">Full Adjustment</option>
                </SelectNative>
              </div>
            </div>

            {selectedOriginal && (
              <div className="rounded-md border border-border bg-muted/30 px-3.5 py-2 text-xs text-muted-foreground flex flex-wrap gap-x-6 gap-y-1">
                <span>
                  Party: <strong className="text-foreground">{selectedOriginal.billToSnapshot.legalName}</strong>
                </span>
                <span>
                  Original Total: <strong className="font-mono text-foreground">{formatINR(selectedOriginal.totalAmount)}</strong>
                </span>
                <span>
                  Existing Credits: <strong className="font-mono text-foreground">{formatINR(existingCredits)}</strong>
                </span>
              </div>
            )}

            <div className="space-y-1.5">
              <Label>Reason for Issue *</Label>
              <Input
                value={adjustmentReason}
                onChange={(e) => setAdjustmentReason(e.target.value)}
                placeholder="e.g. Shortage in delivered limestone weight / Rate revision"
              />
            </div>

            <GstLineEditor
              lines={lines}
              onChange={setLines}
              products={products}
              rateMode="selling"
            />

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 border-t border-border pt-3">
              <div className="lg:col-span-2 space-y-1.5">
                <Label>Additional Notes</Label>
                <Input
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional reference notes"
                />
              </div>
              <div className="rounded-md border border-border bg-muted/30 p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Taxable Adjustment</span>
                  <span className="font-mono tabular-nums">{formatINR(liveGst.taxableValue)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Tax Adjustment</span>
                  <span className="font-mono tabular-nums">{formatINR(liveGst.taxTotal)}</span>
                </div>
                <div className="flex justify-between border-t border-border pt-1.5 font-bold text-navy-900 text-sm">
                  <span>Note Total</span>
                  <span className="font-mono tabular-nums">{formatINR(liveGst.totalAmount)}</span>
                </div>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            <Button type="button" onClick={() => void handleSave()} disabled={busy}>
              Save Draft Note
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail Dialog */}
      <Dialog open={Boolean(detailDoc)} onOpenChange={(o) => !o && setDetailDoc(null)}>
        <DialogContent className="max-w-3xl max-h-[88vh] overflow-y-auto">
          {detailDoc && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono">{detailDoc.invoiceNumber}</DialogTitle>
                <DialogDescription>
                  {detailDoc.documentKind === 'credit_note' ? 'Credit Note' : 'Debit Note'} · Ref:{' '}
                  {detailDoc.originalInvoiceNumber} · {getDocumentStatusLabel(detailDoc.status)}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 text-xs">
                <div className="rounded-md border border-border bg-muted/20 p-3">
                  <div>
                    <strong>Reason:</strong> {detailDoc.adjustmentReason}
                  </div>
                  <div className="mt-1">
                    <strong>Party:</strong> {detailDoc.billToSnapshot.legalName} ·{' '}
                    <strong>Total:</strong> {formatINR(detailDoc.totalAmount)}
                  </div>
                </div>
                <div className="rounded-md border border-border p-3 space-y-1">
                  <div className="font-semibold text-navy-900">Audit Trail</div>
                  {(detailLogs ?? []).map((l) => (
                    <div key={l.uid} className="flex justify-between gap-2">
                      <span>{l.summary}</span>
                      <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                        {new Date(l.timestamp).toLocaleString('en-IN')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
              <DialogFooter className="flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => void openPdf(detailDoc)}>
                  <FileText className="h-4 w-4" />
                  Preview PDF
                </Button>
                {detailDoc.status === 'draft' && (
                  <>
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => setDeleteTarget(detailDoc)}
                    >
                      <Trash2 className="h-4 w-4" />
                      Delete Draft
                    </Button>
                    <Button type="button" onClick={() => setFinalizeTarget(detailDoc)}>
                      <Lock className="h-4 w-4" />
                      Finalize &amp; Assign Number
                    </Button>
                  </>
                )}
                {detailDoc.status !== 'draft' && detailDoc.status !== 'cancelled' && (
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={() => {
                      setCancelTarget(detailDoc);
                      setCancelReason('');
                    }}
                  >
                    <Ban className="h-4 w-4" />
                    Cancel
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(finalizeTarget)}
        onOpenChange={(o) => !o && setFinalizeTarget(null)}
        title="Finalize Adjustment Note?"
        description="Assigns the next consecutive FY Credit/Debit Note number and seals an immutable snapshot. The original invoice remains unchanged."
        confirmLabel="Finalize & Lock"
        busy={busy}
        onConfirm={handleFinalize}
      />

      <Dialog open={Boolean(cancelTarget)} onOpenChange={(o) => !o && setCancelTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel {cancelTarget?.invoiceNumber}</DialogTitle>
            <DialogDescription>Number is preserved and never reused.</DialogDescription>
          </DialogHeader>
          <Textarea
            rows={3}
            value={cancelReason}
            onChange={(e) => setCancelReason(e.target.value)}
            placeholder="Cancellation reason (min 5 characters)"
          />
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCancelTarget(null)}>
              Back
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleCancel()}
              disabled={busy}
            >
              Confirm Cancellation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.invoiceNumber}?`}
        description="Only unfinalized draft notes can be deleted."
        confirmLabel="Delete Draft"
        destructive
        busy={busy}
        onConfirm={handleDelete}
      />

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
