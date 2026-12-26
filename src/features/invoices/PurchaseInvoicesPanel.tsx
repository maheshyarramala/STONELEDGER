import React from 'react';
import { toast } from 'sonner';
import { AlertTriangle, Ban, Eye, FileText, Lock, Plus } from 'lucide-react';
import { INDIAN_STATES } from '@/src/db/indianStates';
import {
} from '@/src/db/invoices';
import type {
  AppSettings,
  AuditLogEntry,
  BusinessProfile,
  Product,
  PurchaseInvoice,
  PurchaseOrder,
  Supplier,
  TransactionModel,
  Vehicle,
  Transporter,
} from '@/src/db/types';
import { formatDateIN, formatINR, getTodayISO, roundWeight } from '@/src/lib/format';
import { listAllCloudRecords, type CloudRecord } from '@/src/lib/cloudData';
import {
  cancelCloudPurchaseInvoice,
  finalizeCloudPurchaseInvoice,
  getCloudPurchaseOrderInvoicedQuantities,
  loadCloudPurchaseInvoiceRecords,
  saveCloudPurchaseInvoiceDraft,
} from '@/src/lib/cloudPurchaseInvoices';
import { loadCloudOrderAudit } from '@/src/lib/cloudOrders';
import {
  calculateGstDocument,
  detectPurchaseOrderMismatches,
  type GstLineInput,
} from '@/src/lib/gst';
import { generatePurchaseInvoiceRecordPdf } from '@/src/lib/pdf/invoicePdf';
import { GstLineEditor } from './GstLineEditor';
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
import { NumberInput } from '@/src/components/ui/number-input';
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

function getDocumentStatusLabel(status: PurchaseInvoice['status']): string {
  switch (status) {
    case 'draft': return 'Draft';
    case 'finalized': return 'Finalized';
    case 'paid': return 'Paid';
    case 'partially_paid': return 'Partially Paid';
    case 'cancelled': return 'Cancelled';
    case 'converted': return 'Converted';
    default: return status;
  }
}

interface PurchaseInvoicesPanelProps {
  settings: AppSettings;
  businessProfile?: BusinessProfile;
  suppliers: Supplier[];
  products: Product[];
  purchaseOrders: PurchaseOrder[];
}

export function PurchaseInvoicesPanel({
  settings,
  businessProfile,
  suppliers,
  products,
  purchaseOrders,
}: PurchaseInvoicesPanelProps) {
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('all');
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingUid, setEditingUid] = React.useState<string | undefined>(undefined);

  const [purchaseOrderUid, setPurchaseOrderUid] = React.useState('');
  const [supplierUid, setSupplierUid] = React.useState('');
  const [supplierInvoiceNumber, setSupplierInvoiceNumber] = React.useState('');
  const [supplierInvoiceDate, setSupplierInvoiceDate] = React.useState(getTodayISO());
  const [invoiceDate, setInvoiceDate] = React.useState(getTodayISO());
  const [paymentTermsDays, setPaymentTermsDays] = React.useState(15);
  const [transactionModel, setTransactionModel] = React.useState<TransactionModel>(
    settings.defaultTransactionModel
  );
  const [placeOfSupplyStateCode, setPlaceOfSupplyStateCode] = React.useState(
    businessProfile?.address.stateCode ?? ''
  );
  const [roundOffEnabled, setRoundOffEnabled] = React.useState(true);
  const [invoiceDiscountPercent, setInvoiceDiscountPercent] = React.useState(0);
  const [invoiceDiscountAmount, setInvoiceDiscountAmount] = React.useState(0);
  const [notes, setNotes] = React.useState('');
  const [lines, setLines] = React.useState<GstLineInput[]>([]);
  const [prevInvoicedByLine, setPrevInvoicedByLine] = React.useState<Record<string, number>>({});
  const [busy, setBusy] = React.useState(false);

  const [detailDoc, setDetailDoc] = React.useState<PurchaseInvoice | null>(null);
  const [finalizeTarget, setFinalizeTarget] = React.useState<PurchaseInvoice | null>(null);
  const [ackMismatch, setAckMismatch] = React.useState(false);
  const [mismatchNote, setMismatchNote] = React.useState('');
  const [cancelTarget, setCancelTarget] = React.useState<PurchaseInvoice | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');

  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);

  const [records, setRecords] = React.useState<PurchaseInvoice[]>([]);
  const [recordRows, setRecordRows] = React.useState<CloudRecord<PurchaseInvoice>[]>([]);
  const [detailLogs, setDetailLogs] = React.useState<AuditLogEntry[]>([]);
  const [savedVehicles, setSavedVehicles] = React.useState<Vehicle[]>([]);
  const [savedTransporters, setSavedTransporters] = React.useState<Transporter[]>([]);
  const [cloudLoading, setCloudLoading] = React.useState(true);
  const [cloudError, setCloudError] = React.useState<string | null>(null);

  const refreshCloudRecords = React.useCallback(async () => {
    setCloudError(null);
    try {
      const [invoiceRows, vehicles, transporters] = await Promise.all([
        loadCloudPurchaseInvoiceRecords(),
        listAllCloudRecords<Vehicle>('vehicles'),
        listAllCloudRecords<Transporter>('transporters'),
      ]);
      setRecordRows(invoiceRows);
      setRecords(invoiceRows.map((row) => row.record));
      setSavedVehicles(vehicles.map((row) => row.record));
      setSavedTransporters(transporters.map((row) => row.record));
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : 'Unable to load purchase invoices from the central database.');
      throw error;
    } finally {
      setCloudLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshCloudRecords().catch(() => undefined);
  }, [refreshCloudRecords]);

  React.useEffect(() => {
    let active = true;
    if (!detailDoc) {
      setDetailLogs([]);
      return;
    }
    loadCloudOrderAudit(detailDoc.uid)
      .then((logs) => { if (active) setDetailLogs(logs); })
      .catch((error) => { if (active) toast.error(error instanceof Error ? error.message : 'Unable to load audit history.'); });
    return () => { active = false; };
  }, [detailDoc?.uid, records]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (records ?? []).filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.invoiceNumber.toLowerCase().includes(q) ||
        r.supplierInvoiceNumber.toLowerCase().includes(q) ||
        r.supplierSnapshot.legalName.toLowerCase().includes(q) ||
        (r.purchaseOrderNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [records, search, statusFilter]);

  const selectedSupplier = suppliers.find((s) => s.uid === supplierUid);
  const linkedPo = purchaseOrders.find((o) => o.uid === purchaseOrderUid);

  const liveGst = React.useMemo(
    () =>
      calculateGstDocument({
        supplierStateCode: selectedSupplier?.address.stateCode ?? '',
        placeOfSupplyStateCode: placeOfSupplyStateCode || businessProfile?.address.stateCode || '',
        lines,
        invoiceDiscountPercent,
        invoiceDiscountAmount: invoiceDiscountPercent > 0 ? 0 : invoiceDiscountAmount,
        roundOffEnabled,
        requireGstRateForAllLines: true,
      }),
    [
      selectedSupplier?.address.stateCode,
      placeOfSupplyStateCode,
      businessProfile?.address.stateCode,
      lines,
      invoiceDiscountPercent,
      invoiceDiscountAmount,
      roundOffEnabled,
    ]
  );

  const liveMismatches = React.useMemo(() => {
    if (!linkedPo || lines.length === 0) return [];
    return detectPurchaseOrderMismatches({
      purchaseOrder: linkedPo,
      invoiceItems: liveGst.items,
      invoiceTaxableValue: liveGst.taxableValue,
      invoiceTaxTotal: liveGst.taxTotal,
      invoiceTotalAmount: liveGst.totalAmount,
      previouslyInvoicedByLineId: prevInvoicedByLine,
    });
  }, [linkedPo, lines.length, liveGst, prevInvoicedByLine]);

  const loadFromPO = async (poUid: string, excludeUid?: string) => {
    setPurchaseOrderUid(poUid);
    if (!poUid) {
      setPrevInvoicedByLine({});
      return;
    }
    const po = purchaseOrders.find((o) => o.uid === poUid);
    if (!po) return;
    setSupplierUid(po.supplierUid);
    setTransactionModel(po.transactionModel);
    setPaymentTermsDays(po.paymentTermsDays ?? 15);
    setPlaceOfSupplyStateCode(
      po.placeOfSupplyStateCode || businessProfile?.address.stateCode || ''
    );
    const prev = await getCloudPurchaseOrderInvoicedQuantities(po.uid, { excludeInvoiceUid: excludeUid });
    setPrevInvoicedByLine(prev);

    const nextLines: GstLineInput[] = po.items.map((item) => {
      const rem = Math.max(0, roundWeight(item.quantity - (prev[item.id] ?? 0)));
      return {
        id: 'li_' + crypto.randomUUID().replace(/-/g, ''),
        productUid: item.productUid,
        productName: item.productName,
        description: item.description,
        hsnCode: item.hsnCode,
        unit: item.unit,
        customUnitLabel: item.customUnitLabel,
        sourceOrderLineId: item.id,
        quantity: rem > 0 ? rem : item.quantity,
        rate: item.rate,
        discountPercent: item.discountPercent,
        discountAmount: item.discountPercent > 0 ? 0 : item.discountAmount,
        gstRatePercent: item.gstRatePercent,
      };
    });
    setLines(nextLines);
  };

  const openCreate = () => {
    setEditingUid(undefined);
    setPurchaseOrderUid('');
    setSupplierUid('');
    setSupplierInvoiceNumber('');
    setSupplierInvoiceDate(getTodayISO());
    setInvoiceDate(getTodayISO());
    setPaymentTermsDays(15);
    setTransactionModel(settings.defaultTransactionModel);
    setPlaceOfSupplyStateCode(businessProfile?.address.stateCode ?? '');
    setRoundOffEnabled(true);
    setInvoiceDiscountPercent(0);
    setInvoiceDiscountAmount(0);
    setNotes('');
    setPrevInvoicedByLine({});
    setLines([
      {
        id: createUid('li'),
        productUid: '',
        productName: '',
        description: '',
        hsnCode: '',
        unit: 'MT',
        quantity: 0,
        rate: 0,
        discountPercent: 0,
        discountAmount: 0,
        gstRatePercent: null,
      },
    ]);
    setFormOpen(true);
  };

  const openEdit = async (rec: PurchaseInvoice) => {
    setEditingId(rec.id);
    setPurchaseOrderUid(rec.purchaseOrderUid ?? '');
    setSupplierUid(rec.supplierUid);
    setSupplierInvoiceNumber(rec.supplierInvoiceNumber);
    setSupplierInvoiceDate(rec.supplierInvoiceDate ?? rec.invoiceDate);
    setInvoiceDate(rec.invoiceDate);
    setPaymentTermsDays(rec.paymentTermsDays ?? 15);
    setTransactionModel(rec.transactionModel);
    setPlaceOfSupplyStateCode(rec.placeOfSupplyStateCode);
    setRoundOffEnabled(rec.roundOffEnabled !== false);
    setInvoiceDiscountPercent(rec.invoiceDiscountPercent ?? 0);
    setInvoiceDiscountAmount(
      (rec.invoiceDiscountPercent ?? 0) > 0 ? 0 : (rec.invoiceDiscountAmount ?? 0)
    );
    setNotes(rec.notes);
    if (rec.purchaseOrderUid) {
      setPrevInvoicedByLine(
        await getPurchaseOrderInvoicedQuantities(rec.purchaseOrderUid, {
          excludeInvoiceUid: rec.uid,
        })
      );
    } else {
      setPrevInvoicedByLine({});
    }
    setLines(
      rec.items.map((item) => ({
        id: item.id,
        productUid: item.productUid,
        productName: item.productName,
        description: item.description,
        hsnCode: item.hsnCode,
        unit: item.unit,
        customUnitLabel: item.customUnitLabel,
        sourceOrderLineId: item.sourceOrderLineId,
        quantity: item.quantity,
        rate: item.rate,
        discountPercent: item.discountPercent ?? 0,
        discountAmount: (item.discountPercent ?? 0) > 0 ? 0 : item.discountAmount,
        gstRatePercent: item.gstRateConfigured === false ? null : item.gstRatePercent,
      }))
    );
    setFormOpen(true);
  };

  const handleSave = async () => {
    if (!supplierUid) {
      toast.error('Select a supplier / factory.');
      return;
    }
    setBusy(true);
    try {
      const current = editingUid ? recordRows.find((row) => row.record.uid === editingUid) : undefined;
      if (editingUid && !current) throw new Error('This draft has changed or was removed in the cloud. Refresh and reopen it.');
      const saved = await saveCloudPurchaseInvoiceDraft({
        supplierInvoiceNumber,
        supplierInvoiceDate,
        invoiceDate,
        paymentTermsDays,
        transactionModel,
        purchaseOrderUid: purchaseOrderUid || undefined,
        supplierUid,
        placeOfSupplyStateCode,
        lines,
        invoiceDiscountPercent,
        invoiceDiscountAmount,
        roundOffEnabled,
        notes,
        entrySource: purchaseOrderUid ? 'from_po' : 'manual',
      }, current);
      await refreshCloudRecords();
      toast.success(
        `Saved supplier bill record ${saved.invoiceNumber}${
          saved.hasMismatch ? ` (${saved.mismatches?.length ?? 0} PO mismatch warning(s))` : ''
        }`
      );
      setFormOpen(false);
      if (detailDoc?.uid === saved.uid) setDetailDoc(saved);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save supplier bill.');
    } finally {
      setBusy(false);
    }
  };

  const handleFinalize = async () => {
    if (!finalizeTarget) return;
    setBusy(true);
    try {
      const current = recordRows.find((row) => row.record.uid === finalizeTarget.uid);
      if (!current) throw new Error('Purchase invoice is no longer available. Refresh and retry.');
      const finalized = await finalizeCloudPurchaseInvoice(current, {
        acknowledgeMismatch: ackMismatch,
        mismatchNote,
      });
      await refreshCloudRecords();
      toast.success(`Finalized purchase record ${finalized.invoiceNumber}`);
      setFinalizeTarget(null);
      setAckMismatch(false);
      setMismatchNote('');
      if (detailDoc?.uid === finalized.uid) setDetailDoc(finalized);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to finalize.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      const current = recordRows.find((row) => row.record.uid === cancelTarget.uid);
      if (!current) throw new Error('Purchase invoice is no longer available. Refresh and retry.');
      const updated = await cancelCloudPurchaseInvoice(current, cancelReason);
      await refreshCloudRecords();
      toast.success(`Cancelled ${updated.invoiceNumber}`);
      setCancelTarget(null);
      setCancelReason('');
      if (detailDoc?.uid === updated.uid) setDetailDoc(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to cancel.');
    } finally {
      setBusy(false);
    }
  };

  const openPdf = async (rec: PurchaseInvoice) => {
    try {
      const bytes = await generatePurchaseInvoiceRecordPdf(rec, businessProfile);
      setPreviewTitle(`Purchase Invoice Record — ${rec.invoiceNumber}`);
      setPreviewFile(`${rec.invoiceNumber.replace(/[\/\\]/g, '_')}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate PDF.');
    }
  };

  const poOptions = purchaseOrders
    .filter((o) => o.status !== 'cancelled')
    .map((o) => ({
      value: o.uid,
      label: `${o.orderNumber} — ${o.supplierNameSnapshot}`,
      sublabel: `${o.totalQuantity} units | ${formatINR(o.totalAmount)}`,
    }));

  const supplierOptions = suppliers.map((s) => ({
    value: s.uid,
    label: s.factoryName,
    sublabel: `${s.address.city}, ${s.address.state} (${s.address.stateCode})`,
  }));

  return (
    <div className="space-y-4">
      {cloudError && (
        <Card>
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-destructive">{cloudError}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void refreshCloudRecords().catch(() => undefined)}>
              Retry cloud connection
            </Button>
          </CardContent>
        </Card>
      )}
      {cloudLoading && <p className="text-sm text-muted-foreground">Loading purchase invoices from the central database…</p>}
      <div className="rounded-md border border-border bg-muted/40 px-4 py-2.5 text-xs text-muted-foreground">
        <strong>Purchase Invoice Records</strong> log supplier-issued bills for inward limestone
        purchases and compare them against your PO. StoneLedger never generates a sales tax invoice
        for a purchase transaction.
      </div>

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Purchase Invoice Records (Supplier Bills)</CardTitle>
            <CardDescription>
              Record factory invoice numbers, dates, HSN, GST breakup, and detect PO mismatches.
            </CardDescription>
          </div>
          <Button type="button" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Record Supplier Bill
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="search"
              placeholder="Search internal ref, supplier bill no, factory, or PO..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="sm:max-w-sm"
            />
            <SelectNative
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="sm:w-40"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="finalized">Finalized</option>
              <option value="cancelled">Cancelled</option>
            </SelectNative>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Internal Ref</TableHead>
                <TableHead>Supplier Bill No</TableHead>
                <TableHead>Supplier / Factory</TableHead>
                <TableHead>Linked PO</TableHead>
                <TableHead className="text-right">Taxable</TableHead>
                <TableHead className="text-right">GST</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Check</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {cloudLoading ? (
                <TableRow><TableCell colSpan={9} className="py-10 text-center text-muted-foreground">Loading central records…</TableCell></TableRow>
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="py-10 text-center text-sm text-muted-foreground">
                    No purchase invoice records entered yet.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((rec) => (
                  <TableRow key={rec.uid}>
                    <TableCell className="font-mono text-xs font-medium text-navy-900 whitespace-nowrap">
                      {rec.invoiceNumber}
                    </TableCell>
                    <TableCell className="font-mono text-xs whitespace-nowrap">
                      {rec.supplierInvoiceNumber}
                    </TableCell>
                    <TableCell className="max-w-[170px] truncate text-sm">
                      {rec.supplierSnapshot.tradeName || rec.supplierSnapshot.legalName}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {rec.purchaseOrderNumber || 'Manual'}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatINR(rec.taxableValue)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                      {formatINR(rec.cgstTotal + rec.sgstTotal + rec.igstTotal)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                      {formatINR(rec.totalAmount)}
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      {rec.hasMismatch ? (
                        <span className="text-amber-700 font-medium">
                          {rec.mismatches?.length ?? 0} mismatch
                        </span>
                      ) : (
                        <span className="text-emerald-700">Matched</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs font-medium whitespace-nowrap">
                      {getDocumentStatusLabel(rec.status)}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setDetailDoc(rec)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void openPdf(rec)}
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

      {/* Form Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingId ? 'Edit Purchase Invoice Record' : 'Record Supplier Purchase Invoice'}
            </DialogTitle>
            <DialogDescription>
              Stores the supplier&apos;s original invoice reference and compares values against any
              linked Purchase Order.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Link Purchase Order (Optional)</Label>
                <SearchableSelect
                  value={purchaseOrderUid}
                  onChange={(val) => void loadFromPO(val)}
                  options={[{ value: '', label: 'Manual Entry (No linked PO)' }, ...poOptions]}
                  placeholder="Select PO to compare & auto-fill..."
                  disabled={Boolean(editingId)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Supplier / Factory *</Label>
                <SearchableSelect
                  value={supplierUid}
                  onChange={setSupplierUid}
                  options={supplierOptions}
                  placeholder="Select supplier..."
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="space-y-1.5">
                <Label>Supplier Invoice No *</Label>
                <Input
                  value={supplierInvoiceNumber}
                  onChange={(e) => setSupplierInvoiceNumber(e.target.value)}
                  placeholder="e.g. FAC/26-27/114"
                  className="font-mono"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Supplier Inv Date *</Label>
                <Input
                  type="date"
                  value={supplierInvoiceDate}
                  onChange={(e) => setSupplierInvoiceDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Posting Date *</Label>
                <Input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Place of Supply</Label>
                <SelectNative
                  value={placeOfSupplyStateCode}
                  onChange={(e) => setPlaceOfSupplyStateCode(e.target.value)}
                >
                  <option value="">Select state...</option>
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </SelectNative>
              </div>
            </div>

            <GstLineEditor
              lines={lines}
              onChange={setLines}
              products={products}
              rateMode="purchase"
            />

            {liveMismatches.length > 0 && (
              <div className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-1.5 text-xs text-amber-900">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  {liveMismatches.length} PO vs Supplier Bill Mismatch(es) Detected
                </div>
                <ul className="list-disc pl-5 space-y-0.5">
                  {liveMismatches.map((m, idx) => (
                    <li key={idx}>{m.message}</li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3 border-t border-border pt-3">
              <div className="lg:col-span-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label>Invoice Discount %</Label>
                  <NumberInput
                    min={0}
                    max={100}
                    blankWhenZero
                    value={invoiceDiscountPercent}
                    onValueChange={(val) => {
                      setInvoiceDiscountPercent(val ?? 0);
                      setInvoiceDiscountAmount(0);
                    }}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label>Fixed Discount (Rs.)</Label>
                  <NumberInput
                    min={0}
                    blankWhenZero
                    value={invoiceDiscountAmount}
                    onValueChange={(val) => {
                      setInvoiceDiscountAmount(val ?? 0);
                      setInvoiceDiscountPercent(0);
                    }}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label>Notes</Label>
                  <Input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional notes or weighbridge reference..."
                  />
                </div>
              </div>

              <div className="rounded-md border border-border bg-muted/30 p-3 text-xs space-y-1">
                <div className="font-semibold text-navy-900">
                  Supplier Bill Summary ({liveGst.isInterState ? 'IGST' : 'CGST+SGST'})
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Taxable Value</span>
                  <span className="font-mono tabular-nums">{formatINR(liveGst.taxableValue)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total GST Input</span>
                  <span className="font-mono tabular-nums">{formatINR(liveGst.taxTotal)}</span>
                </div>
                <div className="flex justify-between border-t border-border pt-1.5 font-bold text-navy-900 text-sm">
                  <span>Bill Total</span>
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
              {busy ? 'Saving...' : editingId ? 'Update Record' : 'Save Draft Record'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail Dialog */}
      <Dialog open={Boolean(detailDoc)} onOpenChange={(o) => !o && setDetailDoc(null)}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          {detailDoc && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono">{detailDoc.invoiceNumber}</DialogTitle>
                <DialogDescription>
                  Supplier Bill: {detailDoc.supplierInvoiceNumber} ·{' '}
                  {formatDateIN(detailDoc.supplierInvoiceDate ?? detailDoc.invoiceDate)} ·{' '}
                  {getDocumentStatusLabel(detailDoc.status)}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 text-xs">
                {detailDoc.hasMismatch && detailDoc.mismatches?.length ? (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-1 text-amber-900">
                    <div className="font-semibold">
                      PO Comparison Mismatches ({detailDoc.mismatches.length})
                    </div>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {detailDoc.mismatches.map((m, i) => (
                        <li key={i}>{m.message}</li>
                      ))}
                    </ul>
                    {detailDoc.mismatchNote && (
                      <div className="pt-1 font-medium">
                        Acknowledged: {detailDoc.mismatchNote}
                      </div>
                    )}
                  </div>
                ) : null}

                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product / HSN</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Rate</TableHead>
                      <TableHead className="text-right">Taxable</TableHead>
                      <TableHead className="text-right">GST</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detailDoc.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell>
                          <div className="font-medium">{item.productName}</div>
                          <div className="font-mono text-muted-foreground">
                            HSN: {item.hsnCode || 'Unset'}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {item.quantity} {item.unit}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {formatINR(item.rate)}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {formatINR(item.taxableValue)}
                        </TableCell>
                        <TableCell className="text-right font-mono tabular-nums">
                          {item.gstRatePercent}%
                        </TableCell>
                        <TableCell className="text-right font-mono font-semibold tabular-nums">
                          {formatINR(item.lineTotal)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>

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
                      variant="outline"
                      onClick={() => {
                        const r = detailDoc;
                        setDetailDoc(null);
                        void openEdit(r);
                      }}
                    >
                      Edit Draft
                    </Button>
                    <Button
                      type="button"
                      onClick={() => {
                        setFinalizeTarget(detailDoc);
                        setAckMismatch(false);
                        setMismatchNote('');
                      }}
                    >
                      <Lock className="h-4 w-4" />
                      Finalize Record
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

      {/* Finalize Dialog (with mismatch acknowledgement if needed) */}
      <Dialog open={Boolean(finalizeTarget)} onOpenChange={(o) => !o && setFinalizeTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Finalize {finalizeTarget?.invoiceNumber}?</DialogTitle>
            <DialogDescription>
              Locks the supplier bill snapshot and activates the payable balance.
            </DialogDescription>
          </DialogHeader>
          {finalizeTarget?.hasMismatch && (
            <div className="space-y-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              <div className="font-semibold">
                {finalizeTarget.mismatches?.length ?? 0} PO mismatch(es) must be acknowledged:
              </div>
              <label className="flex items-start gap-2 font-medium">
                <input
                  type="checkbox"
                  checked={ackMismatch}
                  onChange={(e) => setAckMismatch(e.target.checked)}
                  className="mt-0.5"
                />
                I verified the supplier bill differences and authorize finalizing this record.
              </label>
              <Input
                value={mismatchNote}
                onChange={(e) => setMismatchNote(e.target.value)}
                placeholder="Reason / remark for accepting difference"
              />
            </div>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setFinalizeTarget(null)}>
              Back
            </Button>
            <Button
              type="button"
              onClick={() => void handleFinalize()}
              disabled={busy || Boolean(finalizeTarget?.hasMismatch && !ackMismatch)}
            >
              Finalize &amp; Lock
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Cancel Dialog */}
      <Dialog open={Boolean(cancelTarget)} onOpenChange={(o) => !o && setCancelTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel {cancelTarget?.invoiceNumber}</DialogTitle>
            <DialogDescription>
              Internal reference number is preserved and never reused.
            </DialogDescription>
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
