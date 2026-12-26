import React from 'react';
import { toast } from 'sonner';
import {
  Plus,
  Pencil,
  Trash2,
  Eye,
  FileText,
  CheckCircle2,
  XCircle,
  PackagePlus,
  ArrowLeft,
} from 'lucide-react';
import { createUid } from '@/src/db/database';
import { listAllCloudRecords, type CloudRecord } from '@/src/lib/cloudData';
import {
  loadCloudPurchaseOrders, loadCloudOrderFulfillments, loadCloudOrderAudit,
  changeCloudPurchaseOrderStatus, deleteCloudPurchaseOrder, recordCloudPurchaseReceipt,
} from '@/src/lib/cloudOrders';
import { saveCloudPurchaseOrder } from '@/src/lib/cloudPurchaseOrders';
import type {
  AppSettings,
  AuditLogEntry,
  OrderFulfillment,
  OrderStatus,
  PurchaseOrder,
  Supplier,
  Product,
  BusinessProfile,
  ExpenseRecord,
  TransactionModel,
} from '@/src/db/types';
import { formatDateIN, formatDateTimeIN, formatINR, formatQuantity, getTodayISO } from '@/src/lib/format';
import { calculateOrderTotals, determineInterState, type PricingLineInput } from '@/src/lib/pricing';
import { computeQuantitySummary } from '@/src/lib/quantity';
import { OrderExpenseSummaryCard } from './OrderExpenseSummary';
import { generatePurchaseOrderPdf, generatePurchaseSummaryPdf } from '@/src/lib/pdf/orderPdf';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { OrderDocumentPreviewModal } from '@/src/components/shared/OrderDocumentPreviewModal';
import { SearchableSelect } from '@/src/components/shared/SearchableSelect';
import { createEmptyLine, OrderLineEditor } from './OrderLineEditor';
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
import { Textarea } from '@/src/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/src/components/ui/table';

interface PurchaseOrdersViewProps {
  settings: AppSettings;
}

const PO_STATUS_LABELS: Record<OrderStatus, string> = {
  draft: 'Draft',
  confirmed: 'Confirmed',
  partially_fulfilled: 'Partially Received',
  fulfilled: 'Completed',
  cancelled: 'Cancelled',
};

export function PurchaseOrdersView({ settings }: PurchaseOrdersViewProps) {
  const [cloudOrderRows, setCloudOrderRows] = React.useState<CloudRecord<PurchaseOrder>[]>([]);
  const [suppliers, setSuppliers] = React.useState<Supplier[]>([]);
  const [products, setProducts] = React.useState<Product[]>([]);
  const [businessProfile, setBusinessProfile] = React.useState<BusinessProfile | undefined>();
  const [cloudExpenses, setCloudExpenses] = React.useState<ExpenseRecord[]>([]);
  const [cloudLoading, setCloudLoading] = React.useState(true);
  const [cloudError, setCloudError] = React.useState<string | null>(null);
  const purchaseOrders = React.useMemo(() => cloudOrderRows.map((row) => row.record), [cloudOrderRows]);
  const refreshCloudData = React.useCallback(async () => {
    setCloudError(null);
    const [orders, supplierRows, productRows, profileRows, expenseRows] = await Promise.all([
      loadCloudPurchaseOrders(),
      listAllCloudRecords<Supplier>('suppliers'),
      listAllCloudRecords<Product>('products'),
      listAllCloudRecords<BusinessProfile>('businessProfiles'),
      listAllCloudRecords<ExpenseRecord>('expenses'),
    ]);
    setCloudOrderRows(orders);
    setCloudExpenses(expenseRows.map((row) => row.record));
    setSuppliers(supplierRows.map((row) => row.record).sort((a, b) => a.factoryName.localeCompare(b.factoryName)));
    setProducts(productRows.map((row) => row.record).sort((a, b) => a.name.localeCompare(b.name)));
    setBusinessProfile(profileRows.map((row) => row.record).filter((row) => row.isActive).sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0]);
  }, []);
  React.useEffect(() => {
    let active = true;
    setCloudLoading(true);
    void refreshCloudData().catch((error) => {
      if (active) setCloudError(error instanceof Error ? error.message : 'Unable to load cloud purchase orders.');
    }).finally(() => { if (active) setCloudLoading(false); });
    return () => { active = false; };
  }, [refreshCloudData]);

  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'all' | OrderStatus>('all');
  const [selectedOrderUid, setSelectedOrderUid] = React.useState<string | null>(null);

  // Create / Edit modal state
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingOrder, setEditingOrder] = React.useState<PurchaseOrder | null>(null);
  const [orderDate, setOrderDate] = React.useState(getTodayISO());
  const [expectedLoadingDate, setExpectedLoadingDate] = React.useState('');
  const [transactionModel, setTransactionModel] = React.useState<TransactionModel>(
    settings.defaultTransactionModel
  );
  const [supplierUid, setSupplierUid] = React.useState('');
  const [supplierLocationId, setSupplierLocationId] = React.useState('');
  const [lines, setLines] = React.useState<PricingLineInput[]>([createEmptyLine()]);
  const [orderDiscountPercent, setOrderDiscountPercent] = React.useState(0);
  const [orderDiscountAmount, setOrderDiscountAmount] = React.useState(0);
  const [estimatedAllocatedExpenses, setEstimatedAllocatedExpenses] = React.useState(0);
  const [paymentTermsDays, setPaymentTermsDays] = React.useState(15);
  const [notes, setNotes] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  // Partial receipt modal state
  const [receiptOpen, setReceiptOpen] = React.useState(false);
  const [receiptDate, setReceiptDate] = React.useState(getTodayISO());
  const [receiptRef, setReceiptRef] = React.useState('');
  const [receiptVehicle, setReceiptVehicle] = React.useState('');
  const [receiptTransporter, setReceiptTransporter] = React.useState('');
  const [receiptNotes, setReceiptNotes] = React.useState('');
  const [receiptOverride, setReceiptOverride] = React.useState(false);
  const [receiptOverrideReason, setReceiptOverrideReason] = React.useState('');
  const [receiptQtyMap, setReceiptQtyMap] = React.useState<Record<string, { qty: number; short: number }>>({});
  const [receiptIdempotencyKey, setReceiptIdempotencyKey] = React.useState('');
  const [savingReceipt, setSavingReceipt] = React.useState(false);

  // Cancel & Delete dialogs
  const [deleteTarget, setDeleteTarget] = React.useState<PurchaseOrder | null>(null);
  const [cancelTarget, setCancelTarget] = React.useState<PurchaseOrder | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');

  // PDF Preview state
  const [pdfOpen, setPdfOpen] = React.useState(false);
  const [pdfTitle, setPdfTitle] = React.useState('');
  const [pdfFileName, setPdfFileName] = React.useState('');
  const [pdfBytes, setPdfBytes] = React.useState<Uint8Array | null>(null);

  const selectedOrder = React.useMemo(
    () => purchaseOrders?.find((po) => po.uid === selectedOrderUid) ?? null,
    [purchaseOrders, selectedOrderUid]
  );

  const [selectedOrderFulfillments, setSelectedOrderFulfillments] = React.useState<OrderFulfillment[]>([]);
  const [selectedOrderAudit, setSelectedOrderAudit] = React.useState<AuditLogEntry[]>([]);
  React.useEffect(() => {
    let active = true;
    if (!selectedOrderUid) { setSelectedOrderFulfillments([]); setSelectedOrderAudit([]); return; }
    void Promise.all([loadCloudOrderFulfillments(selectedOrderUid), loadCloudOrderAudit(selectedOrderUid)])
      .then(([fulfillments, audit]) => { if (active) { setSelectedOrderFulfillments(fulfillments); setSelectedOrderAudit(audit); } })
      .catch((error) => { if (active) toast.error(error instanceof Error ? error.message : 'Unable to load order history.'); });
    return () => { active = false; };
  }, [selectedOrderUid, cloudOrderRows]);

  const selectedSupplier = React.useMemo(
    () => suppliers?.find((s) => s.uid === supplierUid),
    [suppliers, supplierUid]
  );

  const formInterState = React.useMemo(() => {
    const loc = selectedSupplier?.locations.find((l) => l.id === supplierLocationId);
    const fromCode = loc?.stateCode || selectedSupplier?.address.stateCode;
    const toCode = businessProfile?.address.stateCode || fromCode;
    return determineInterState(fromCode, toCode);
  }, [selectedSupplier, supplierLocationId, businessProfile]);

  const liveTotals = React.useMemo(
    () =>
      calculateOrderTotals({
        lines,
        isInterState: formInterState,
        orderDiscountPercent,
        orderDiscountAmount,
      }),
    [lines, formInterState, orderDiscountPercent, orderDiscountAmount]
  );

  const openCreate = () => {
    setEditingOrder(null);
    setOrderDate(getTodayISO());
    setExpectedLoadingDate('');
    setTransactionModel(settings.defaultTransactionModel);
    setSupplierUid('');
    setSupplierLocationId('');
    setLines([createEmptyLine()]);
    setOrderDiscountPercent(0);
    setOrderDiscountAmount(0);
    setEstimatedAllocatedExpenses(0);
    setPaymentTermsDays(15);
    setNotes('');
    setFormOpen(true);
  };

  const openEdit = (po: PurchaseOrder) => {
    setEditingOrder(po);
    setOrderDate(po.orderDate);
    setExpectedLoadingDate(po.expectedLoadingDate ?? '');
    setTransactionModel(po.transactionModel);
    setSupplierUid(po.supplierUid);
    setSupplierLocationId(po.supplierLocationId ?? '');
    setLines(
      po.items.map((item) => ({
        id: item.id,
        productUid: item.productUid,
        productName: item.productName,
        description: item.description,
        hsnCode: item.hsnCode,
        unit: item.unit,
        customUnitLabel: item.customUnitLabel,
        unitConversionFactorToMT: item.unitConversionFactorToMT,
        quantity: item.quantity,
        dispatchedQuantity: item.dispatchedQuantity,
        cancelledQuantity: item.cancelledQuantity,
        shortQuantity: item.shortQuantity,
        rate: item.rate,
        masterRateSnapshot: item.masterRateSnapshot,
        discountPercent: item.discountPercent,
        discountAmount: item.discountPercent > 0 ? 0 : item.discountAmount,
        gstRatePercent: item.gstRatePercent,
      }))
    );
    setOrderDiscountPercent(po.orderDiscountPercent ?? 0);
    setOrderDiscountAmount(
      (po.orderDiscountPercent ?? 0) > 0 ? 0 : po.orderDiscountAmount ?? 0
    );
    setEstimatedAllocatedExpenses(po.estimatedAllocatedExpenses ?? 0);
    setPaymentTermsDays(po.paymentTermsDays ?? 15);
    setNotes(po.notes);
    setFormOpen(true);
  };

  const handleSaveOrder = async (targetStatus: 'draft' | 'confirmed') => {
    if (!supplierUid) {
      toast.error('Select a limestone factory / supplier.');
      return;
    }
    const validLines = lines.filter((l) => l.productUid && l.quantity > 0);
    if (validLines.length === 0) {
      toast.error('Select a product and enter quantity > 0 on at least one line.');
      return;
    }

    setSaving(true);
    try {
      const current = editingOrder ? cloudOrderRows.find((row) => row.uid === editingOrder.uid) : undefined;
      if (editingOrder && !current) throw new Error('This purchase order is no longer available in the cloud. Refresh and try again.');
      const saved = await saveCloudPurchaseOrder({
        orderDate,
        expectedLoadingDate,
        transactionModel,
        supplierUid,
        supplierLocationId: supplierLocationId || undefined,
        lines: validLines,
        orderDiscountPercent,
        orderDiscountAmount,
        estimatedAllocatedExpenses,
        paymentTermsDays,
        notes,
        status: targetStatus,
      }, current);
      toast.success(
        editingOrder
          ? `Updated PO ${saved.orderNumber}.`
          : `Created PO ${saved.orderNumber}.`
      );
      await refreshCloudData();
      setFormOpen(false);
      setSelectedOrderUid(saved.uid);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save purchase order.');
    } finally {
      setSaving(false);
    }
  };

  const openReceiptModal = (po: PurchaseOrder) => {
    setReceiptDate(getTodayISO());
    setReceiptRef('');
    setReceiptVehicle('');
    setReceiptTransporter('');
    setReceiptNotes('');
    setReceiptOverride(false);
    setReceiptOverrideReason('');
    setReceiptIdempotencyKey(createUid('idem_rcpt'));
    const map: Record<string, { qty: number; short: number }> = {};
    po.items.forEach((item) => {
      map[item.id] = { qty: 0, short: 0 };
    });
    setReceiptQtyMap(map);
    setReceiptOpen(true);
  };

  const handleRecordReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) return;
    setSavingReceipt(true);
    try {
      const allocs = selectedOrder.items.map((item) => ({
        lineItemId: item.id,
        quantity: receiptQtyMap[item.id]?.qty ?? 0,
        shortQuantity: receiptQtyMap[item.id]?.short ?? 0,
      }));
      const current = cloudOrderRows.find((row) => row.uid === selectedOrder.uid);
      if (!current) throw new Error('This purchase order is no longer available in the cloud. Refresh and retry.');
      const result = await recordCloudPurchaseReceipt(current, {
        orderUid: selectedOrder.uid,
        idempotencyKey: receiptIdempotencyKey,
        eventDate: receiptDate,
        referenceNumber: receiptRef,
        vehicleNumber: receiptVehicle,
        transporterName: receiptTransporter,
        lineAllocations: allocs,
        overrideAuthorized: receiptOverride,
        overrideReason: receiptOverrideReason,
        notes: receiptNotes,
      });
      toast.success(
        `Recorded receipt ${result.fulfillment.referenceNumber}. Remaining: ${result.order.remainingQuantity}.`
      );
      await refreshCloudData();
      setReceiptOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to record receipt.');
    } finally {
      setSavingReceipt(false);
    }
  };

  const previewOrderPdf = async (po: PurchaseOrder) => {
    setPdfTitle(`Purchase Order — ${po.orderNumber}`);
    setPdfFileName(po.orderNumber.replace(/[/\\]/g, '-'));
    setPdfBytes(null);
    setPdfOpen(true);
    try {
      const bytes = await generatePurchaseOrderPdf(po, businessProfile);
      setPdfBytes(bytes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate PDF.');
    }
  };

  const previewSummaryPdf = async () => {
    const list = filtered;
    setPdfTitle('Purchase Orders Summary');
    setPdfFileName(`Purchase-Summary-${getTodayISO()}`);
    setPdfBytes(null);
    setPdfOpen(true);
    try {
      const bytes = await generatePurchaseSummaryPdf(list, businessProfile);
      setPdfBytes(bytes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate summary PDF.');
    }
  };

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (purchaseOrders ?? []).filter((po) => {
      const matchesStatus = statusFilter === 'all' ? true : po.status === statusFilter;
      const matchesQuery =
        !q ||
        po.orderNumber.toLowerCase().includes(q) ||
        po.supplierNameSnapshot.toLowerCase().includes(q);
      return matchesStatus && matchesQuery;
    });
  }, [purchaseOrders, search, statusFilter]);

  const stats = React.useMemo(() => {
    const active = (purchaseOrders ?? []).filter((p) => p.status !== 'cancelled');
    return {
      total: active.length,
      openQty: active.reduce((s, p) => s + p.remainingQuantity, 0),
      taxableValue: active.reduce((s, p) => s + p.taxableValue, 0),
      partialCount: active.filter((p) => p.status === 'partially_fulfilled').length,
    };
  }, [purchaseOrders]);

  if (cloudLoading) return <div className="p-6 text-sm text-muted-foreground">Loading purchase orders from cloud…</div>;
  if (cloudError) return <div className="space-y-3 p-6"><p className="text-sm text-destructive">Cloud purchase orders could not be loaded: {cloudError}</p><Button onClick={() => { setCloudLoading(true); void refreshCloudData().catch((error) => setCloudError(error instanceof Error ? error.message : 'Cloud refresh failed')).finally(() => setCloudLoading(false)); }}>Retry cloud connection</Button></div>;

  // Detail View
  if (selectedOrder) {
    const qtySummary = computeQuantitySummary({
      ordered: selectedOrder.totalQuantity,
      fulfilled: selectedOrder.receivedQuantity,
      short: selectedOrder.shortQuantity,
      cancelled: selectedOrder.cancelledQuantity,
    });

    return (
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setSelectedOrderUid(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Purchase Orders
            </button>
            <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
              {selectedOrder.orderNumber}
            </h1>
            <p className="text-sm text-muted-foreground">
              {selectedOrder.supplierNameSnapshot} · {PO_STATUS_LABELS[selectedOrder.status]} ·{' '}
              {formatDateIN(selectedOrder.orderDate, settings.dateDisplayFormat)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button type="button" variant="outline" size="sm" onClick={() => void previewOrderPdf(selectedOrder)}>
              <FileText className="h-4 w-4" />
              PDF Preview
            </Button>
            {selectedOrder.status !== 'cancelled' && (
              <Button type="button" variant="outline" size="sm" onClick={() => openEdit(selectedOrder)}>
                <Pencil className="h-4 w-4" />
                Edit
              </Button>
            )}
            {selectedOrder.status === 'draft' && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={async () => {
                  try {
                    const current = cloudOrderRows.find((row) => row.uid === selectedOrder.uid);
                    if (!current) throw new Error('Purchase order not found in cloud.');
                    await changeCloudPurchaseOrderStatus(current, 'confirmed');
                    await refreshCloudData();
                    toast.success(`Confirmed PO ${selectedOrder.orderNumber}.`);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : 'Unable to confirm order.');
                  }
                }}
              >
                <CheckCircle2 className="h-4 w-4" />
                Confirm PO
              </Button>
            )}
            {selectedOrder.status !== 'cancelled' && (
              <Button type="button" size="sm" onClick={() => openReceiptModal(selectedOrder)}>
                <PackagePlus className="h-4 w-4" />
                Record Receipt
              </Button>
            )}
            {selectedOrder.status !== 'cancelled' && selectedOrder.status !== 'fulfilled' && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => {
                  setCancelReason('');
                  setCancelTarget(selectedOrder);
                }}
              >
                <XCircle className="h-4 w-4" />
                Cancel
              </Button>
            )}
          </div>
        </div>

        <OrderExpenseSummaryCard order={selectedOrder} expenses={cloudExpenses} orderType="purchase" />

        {/* Quantity Progress */}
        <Card>
          <CardHeader>
            <CardTitle>Receipt Quantity Progress</CardTitle>
            <CardDescription>
              Ordered vs received, short, cancelled, and remaining quantities.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-all duration-200"
                style={{ width: `${qtySummary.progressPercent}%` }}
              />
            </div>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-5 text-xs">
              <div>
                <div className="text-muted-foreground">Ordered</div>
                <div className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                  {qtySummary.ordered}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Received</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-emerald-700 tabular-nums">
                  {qtySummary.fulfilled}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Short</div>
                <div className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                  {qtySummary.short}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Remaining</div>
                <div className="mt-0.5 font-mono text-base font-semibold text-navy-900 tabular-nums">
                  {qtySummary.remaining}
                </div>
              </div>
              <div>
                <div className="text-muted-foreground">Completion</div>
                <div className="mt-0.5 font-mono text-base font-semibold tabular-nums">
                  {qtySummary.progressPercent}%
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Line Items */}
        <Card>
          <CardHeader>
            <CardTitle>Order Line Items &amp; Financial Summary</CardTitle>
            <CardDescription>
              GST ({selectedOrder.isInterState ? 'IGST' : 'CGST + SGST'}) is tracked separately from
              taxable purchase cost.
            </CardDescription>
          </CardHeader>
          <CardContent className="px-0 pb-4 space-y-4">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Product</TableHead>
                  <TableHead className="text-right">Ordered</TableHead>
                  <TableHead className="text-right">Received</TableHead>
                  <TableHead className="text-right">Rate</TableHead>
                  <TableHead className="text-right">Taxable</TableHead>
                  <TableHead className="text-right">GST</TableHead>
                  <TableHead className="pr-5 text-right">Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {selectedOrder.items.map((item) => (
                  <TableRow key={item.id}>
                    <TableCell className="pl-5">
                      <div className="font-medium">{item.productName}</div>
                      {item.hsnCode && (
                        <div className="font-mono text-xs text-muted-foreground">
                          HSN {item.hsnCode}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatQuantity(item.quantity, item.unit)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatQuantity(item.dispatchedQuantity, item.unit)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatINR(item.rate)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatINR(item.taxableValue)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {item.gstRatePercent}%
                    </TableCell>
                    <TableCell className="pr-5 text-right font-mono text-xs font-medium tabular-nums">
                      {formatINR(item.totalAmount)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>

            <div className="px-5 flex flex-col gap-2 sm:items-end text-xs">
              <div className="w-full sm:w-72 space-y-1.5 border-t border-border pt-3">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Taxable Purchase Cost (ex-GST)</span>
                  <span className="font-mono tabular-nums">{formatINR(selectedOrder.taxableValue)}</span>
                </div>
                {selectedOrder.isInterState ? (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">IGST</span>
                    <span className="font-mono tabular-nums">{formatINR(selectedOrder.igstTotal)}</span>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">CGST</span>
                      <span className="font-mono tabular-nums">{formatINR(selectedOrder.cgstTotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">SGST</span>
                      <span className="font-mono tabular-nums">{formatINR(selectedOrder.sgstTotal)}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between border-t border-border pt-1.5 font-semibold text-navy-900">
                  <span>Order Total</span>
                  <span className="font-mono tabular-nums">{formatINR(selectedOrder.totalAmount)}</span>
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Receipt History & Audit */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Receipt History ({selectedOrderFulfillments?.length ?? 0})</CardTitle>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Ref / Date</TableHead>
                    <TableHead>Vehicle</TableHead>
                    <TableHead className="pr-5 text-right">Qty</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {!selectedOrderFulfillments || selectedOrderFulfillments.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={3} className="py-8 text-center text-xs text-muted-foreground">
                        No factory receipts recorded yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    selectedOrderFulfillments.map((f) => (
                      <TableRow key={f.uid}>
                        <TableCell className="pl-5">
                          <div className="font-mono text-xs font-medium">{f.referenceNumber}</div>
                          <div className="text-[11px] text-muted-foreground">
                            {formatDateIN(f.eventDate, settings.dateDisplayFormat)}
                            {f.overrideAuthorized ? ' · Override' : ''}
                          </div>
                        </TableCell>
                        <TableCell className="font-mono text-xs text-muted-foreground">
                          {f.vehicleNumber || '—'}
                        </TableCell>
                        <TableCell className="pr-5 text-right font-mono text-xs tabular-nums">
                          {formatQuantity(f.totalQuantity, f.unit)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Order Audit Trail ({selectedOrderAudit?.length ?? 0})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2.5 text-xs">
              {(selectedOrderAudit ?? []).map((log) => (
                <div key={log.uid} className="border-b border-border pb-2 last:border-b-0 last:pb-0">
                  <div className="flex justify-between gap-2 text-muted-foreground">
                    <span className="capitalize font-medium text-foreground">{log.action}</span>
                    <span className="font-mono tabular-nums">{formatDateTimeIN(log.timestamp)}</span>
                  </div>
                  <div className="mt-0.5 text-muted-foreground">{log.summary}</div>
                </div>
              ))}
            </CardContent>
          </Card>
        </div>

        {/* Record Receipt Modal */}
        <Dialog open={receiptOpen} onOpenChange={setReceiptOpen}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Record Factory Receipt — {selectedOrder.orderNumber}</DialogTitle>
              <DialogDescription>
                Multiple partial receipts are supported. Remaining quantities update atomically.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleRecordReceipt} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="rcpt-date">Receipt date *</Label>
                  <Input
                    id="rcpt-date"
                    type="date"
                    value={receiptDate}
                    onChange={(e) => setReceiptDate(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rcpt-ref">Weighment / receipt ref</Label>
                  <Input
                    id="rcpt-ref"
                    value={receiptRef}
                    onChange={(e) => setReceiptRef(e.target.value)}
                    placeholder="e.g. WB-1024"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rcpt-veh">Vehicle number</Label>
                  <Input
                    id="rcpt-veh"
                    value={receiptVehicle}
                    onChange={(e) => setReceiptVehicle(e.target.value.toUpperCase())}
                    placeholder="e.g. AP39AB1234"
                    className="font-mono uppercase"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="rcpt-trans">Transporter (optional)</Label>
                  <Input
                    id="rcpt-trans"
                    value={receiptTransporter}
                    onChange={(e) => setReceiptTransporter(e.target.value)}
                  />
                </div>
              </div>

              <div className="rounded-md border border-border overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-3">Product</TableHead>
                      <TableHead className="text-right">Remaining</TableHead>
                      <TableHead className="text-right">Received Now</TableHead>
                      <TableHead className="pr-3 text-right">Short Qty</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {selectedOrder.items.map((item) => {
                      const rem = Math.max(
                        0,
                        item.quantity -
                          ((item.dispatchedQuantity ?? 0) +
                            (item.shortQuantity ?? 0) +
                            (item.cancelledQuantity ?? 0))
                      );
                      return (
                        <TableRow key={item.id}>
                          <TableCell className="pl-3 text-xs font-medium">
                            {item.productName} ({item.unit})
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {rem}
                          </TableCell>
                          <TableCell className="text-right">
                            <NumberInput
                              min={0}
                              blankWhenZero
                              className="h-8 w-24 ml-auto text-right font-mono tabular-nums"
                              value={receiptQtyMap[item.id]?.qty ?? 0}
                              onValueChange={(val) =>
                                setReceiptQtyMap((prev) => ({
                                  ...prev,
                                  [item.id]: {
                                    qty: val ?? 0,
                                    short: prev[item.id]?.short ?? 0,
                                  },
                                }))
                              }
                            />
                          </TableCell>
                          <TableCell className="pr-3 text-right">
                            <NumberInput
                              min={0}
                              blankWhenZero
                              className="h-8 w-24 ml-auto text-right font-mono tabular-nums"
                              value={receiptQtyMap[item.id]?.short ?? 0}
                              onValueChange={(val) =>
                                setReceiptQtyMap((prev) => ({
                                  ...prev,
                                  [item.id]: {
                                    qty: prev[item.id]?.qty ?? 0,
                                    short: val ?? 0,
                                  },
                                }))
                              }
                            />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>

              <div className="space-y-2 rounded-md border border-border bg-muted/30 p-3">
                <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
                  <input
                    type="checkbox"
                    checked={receiptOverride}
                    onChange={(e) => setReceiptOverride(e.target.checked)}
                    className="h-4 w-4 rounded border-input accent-primary"
                  />
                  Authorize over-receipt override (recorded permanently in audit trail)
                </label>
                {receiptOverride && (
                  <Input
                    value={receiptOverrideReason}
                    onChange={(e) => setReceiptOverrideReason(e.target.value)}
                    placeholder="Reason for accepting quantity above ordered balance"
                    required
                  />
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="rcpt-notes">Notes</Label>
                <Textarea
                  id="rcpt-notes"
                  value={receiptNotes}
                  onChange={(e) => setReceiptNotes(e.target.value)}
                />
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setReceiptOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={savingReceipt}>
                  {savingReceipt ? 'Recording...' : 'Save Receipt'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>

        <OrderDocumentPreviewModal
          open={pdfOpen}
          onOpenChange={setPdfOpen}
          title={pdfTitle}
          fileName={pdfFileName}
          pdfBytes={pdfBytes}
        />

        <ConfirmDialog
          open={Boolean(cancelTarget)}
          onOpenChange={(open) => !open && setCancelTarget(null)}
          title="Cancel Purchase Order"
          description={`Cancel PO ${cancelTarget?.orderNumber ?? ''}? Cancellation is audited and preserved.`}
          confirmLabel="Confirm Cancel"
          destructive
          onConfirm={async () => {
            if (!cancelTarget) return;
            try {
              const current = cloudOrderRows.find((row) => row.uid === cancelTarget.uid);
              if (!current) throw new Error('Purchase order not found in cloud.');
              await changeCloudPurchaseOrderStatus(current, 'cancelled', cancelReason || 'Cancelled from PO detail view');
              await refreshCloudData();
              toast.success(`Cancelled PO ${cancelTarget.orderNumber}.`);
              setCancelTarget(null);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Unable to cancel PO.');
            }
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Trade &amp; Billing · Limestone Factory Procurement
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
            Purchase Orders
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Create factory purchase orders, track partial receipts across multiple lorry trips, and
            generate offline A4 Purchase Order &amp; Summary PDFs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            type="button"
            variant="outline"
            onClick={() => void previewSummaryPdf()}
            disabled={filtered.length === 0}
          >
            <FileText className="h-4 w-4" />
            Summary PDF
          </Button>
          <Button type="button" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            New Purchase Order
          </Button>
        </div>
      </div>

      <Card>
        <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0">
          <div className="border-r border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Active POs</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{stats.total}</div>
          </div>
          <div className="sm:border-r sm:border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Partially received</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {stats.partialCount}
            </div>
          </div>
          <div className="border-r border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Remaining qty</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {stats.openQty}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Taxable value (ex-GST)</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {formatINR(stats.taxableValue, { decimals: false })}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Purchase Order Register</CardTitle>
            <CardDescription>{filtered.length} orders shown</CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <SelectNative
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | OrderStatus)}
              className="h-9 sm:w-44"
              aria-label="Filter by status"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="confirmed">Confirmed</option>
              <option value="partially_fulfilled">Partially Received</option>
              <option value="fulfilled">Completed</option>
              <option value="cancelled">Cancelled</option>
            </SelectNative>
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO # or factory..."
              className="h-9 sm:w-52"
              aria-label="Search purchase orders"
            />
          </div>
        </CardHeader>

        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">PO Number</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Supplier / Factory</TableHead>
                <TableHead className="text-right">Ordered</TableHead>
                <TableHead className="text-right">Remaining</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-5 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-12 text-center">
                    <div className="space-y-3">
                      <p className="text-sm text-muted-foreground">
                        {(purchaseOrders?.length ?? 0) === 0
                          ? 'No purchase orders yet. Create your first limestone factory PO.'
                          : 'No purchase orders match the current filter.'}
                      </p>
                      {(purchaseOrders?.length ?? 0) === 0 && (
                        <Button type="button" size="sm" onClick={openCreate}>
                          <Plus className="h-4 w-4" />
                          Create First PO
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((po) => (
                  <TableRow key={po.uid}>
                    <TableCell className="pl-5 font-mono text-xs font-medium text-navy-900 whitespace-nowrap">
                      {po.orderNumber}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                      {formatDateIN(po.orderDate, settings.dateDisplayFormat)}
                    </TableCell>
                    <TableCell className="font-medium">{po.supplierNameSnapshot}</TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {po.totalQuantity}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {po.remainingQuantity}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-medium tabular-nums">
                      {formatINR(po.totalAmount)}
                    </TableCell>
                    <TableCell className="text-xs font-medium whitespace-nowrap">
                      {PO_STATUS_LABELS[po.status]}
                    </TableCell>
                    <TableCell className="pr-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => setSelectedOrderUid(po.uid)}
                          title="Open details"
                          aria-label={`View ${po.orderNumber}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => void previewOrderPdf(po)}
                          title="PDF preview"
                          aria-label={`PDF ${po.orderNumber}`}
                        >
                          <FileText className="h-3.5 w-3.5" />
                        </Button>
                        {po.status === 'draft' && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            onClick={() => setDeleteTarget(po)}
                            title="Delete draft PO"
                            aria-label={`Delete ${po.orderNumber}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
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

      {/* Create / Edit Purchase Order Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingOrder ? `Edit PO ${editingOrder.orderNumber}` : 'New Purchase Order'}
            </DialogTitle>
            <DialogDescription>
              Select a saved limestone factory, add products, and review ex-GST vs tax totals.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="po-supplier">Limestone factory / supplier *</Label>
                <SearchableSelect
                  id="po-supplier"
                  value={supplierUid}
                  onChange={(val) => {
                    setSupplierUid(val);
                    const sup = suppliers?.find((s) => s.uid === val);
                    const defLoc = sup?.locations.find((l) => l.isDefault);
                    setSupplierLocationId(defLoc?.id ?? '');
                    if (sup) setPaymentTermsDays(sup.paymentTermsDays);
                  }}
                  options={(suppliers ?? [])
                    .filter((s) => s.isActive)
                    .map((s) => ({
                      value: s.uid,
                      label: s.factoryName,
                      sublabel: `${s.address.city}, ${s.address.state} (${s.address.stateCode})${
                        s.gstin ? ` · ${s.gstin}` : ''
                      }`,
                    }))}
                  placeholder="Select saved supplier..."
                  emptyText="No active suppliers found. Add one in Suppliers / Factories."
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="po-model">Transaction model</Label>
                <SelectNative
                  id="po-model"
                  value={transactionModel}
                  onChange={(e) => setTransactionModel(e.target.value as TransactionModel)}
                >
                  <option value="purchase_resale">Purchase and resale</option>
                  <option value="commission_agency">Commission / agency</option>
                  <option value="bill_to_ship_to">Bill-to / ship-to</option>
                </SelectNative>
              </div>

              {selectedSupplier && selectedSupplier.locations.length > 0 && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="po-location">Loading location</Label>
                  <SelectNative
                    id="po-location"
                    value={supplierLocationId}
                    onChange={(e) => setSupplierLocationId(e.target.value)}
                  >
                    <option value="">Primary Factory Address ({selectedSupplier.address.city})</option>
                    {selectedSupplier.locations.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.label} — {loc.city} ({loc.stateCode})
                      </option>
                    ))}
                  </SelectNative>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="po-date">Order date *</Label>
                <Input
                  id="po-date"
                  type="date"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="po-loadDate">Expected loading date</Label>
                <Input
                  id="po-loadDate"
                  type="date"
                  value={expectedLoadingDate}
                  onChange={(e) => setExpectedLoadingDate(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="po-terms">Payment terms (days)</Label>
                <NumberInput
                  id="po-terms"
                  integer
                  min={0}
                  max={365}
                  value={paymentTermsDays}
                  onValueChange={(val) => setPaymentTermsDays(val ?? 0)}
                  className="font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="border-t border-border pt-4">
              <OrderLineEditor
                lines={lines}
                products={products ?? []}
                mode="purchase"
                onChange={setLines}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 lg:grid-cols-2">
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="po-ordDiscPct">Order discount (%)</Label>
                    <NumberInput
                      id="po-ordDiscPct"
                      min={0}
                      max={100}
                      blankWhenZero
                      value={orderDiscountPercent}
                      onValueChange={(val) => {
                        setOrderDiscountPercent(val ?? 0);
                        setOrderDiscountAmount(0);
                      }}
                      className="font-mono tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="po-ordDiscAmt">Or fixed order disc. (₹)</Label>
                    <NumberInput
                      id="po-ordDiscAmt"
                      min={0}
                      blankWhenZero
                      disabled={orderDiscountPercent > 0}
                      value={orderDiscountPercent > 0 ? 0 : orderDiscountAmount}
                      onValueChange={(val) => setOrderDiscountAmount(val ?? 0)}
                      className="font-mono tabular-nums"
                    />
                  </div>
                </div>
                <div className="space-y-1">
                  <Label htmlFor="po-exp">Estimated allocated expenses (₹, optional)</Label>
                  <NumberInput
                    id="po-exp"
                    min={0}
                    blankWhenZero
                    value={estimatedAllocatedExpenses}
                    onValueChange={(val) => setEstimatedAllocatedExpenses(val ?? 0)}
                    className="font-mono tabular-nums"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="po-notes">Notes</Label>
                  <Textarea
                    id="po-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Weighbridge or loading instructions"
                  />
                </div>
              </div>

              <div className="rounded-md border border-border bg-muted/30 p-4 space-y-2 text-xs self-start">
                <div className="font-display text-sm font-semibold text-navy-900 pb-1">
                  Order Financial Preview ({formInterState ? 'Inter-state IGST' : 'Intra-state CGST/SGST'})
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal (gross)</span>
                  <span className="font-mono tabular-nums">{formatINR(liveTotals.subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total discounts</span>
                  <span className="font-mono tabular-nums">- {formatINR(liveTotals.discountTotal)}</span>
                </div>
                <div className="flex justify-between font-medium">
                  <span>Taxable purchase value (ex-GST)</span>
                  <span className="font-mono tabular-nums">{formatINR(liveTotals.taxableValue)}</span>
                </div>
                {formInterState ? (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">IGST</span>
                    <span className="font-mono tabular-nums">{formatINR(liveTotals.igstTotal)}</span>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">CGST</span>
                      <span className="font-mono tabular-nums">{formatINR(liveTotals.cgstTotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">SGST</span>
                      <span className="font-mono tabular-nums">{formatINR(liveTotals.sgstTotal)}</span>
                    </div>
                  </>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Round off</span>
                  <span className="font-mono tabular-nums">{formatINR(liveTotals.roundOff)}</span>
                </div>
                <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold text-navy-900">
                  <span>Grand Total</span>
                  <span className="font-mono tabular-nums">{formatINR(liveTotals.totalAmount)}</span>
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            {!editingOrder && (
              <Button
                type="button"
                variant="secondary"
                disabled={saving}
                onClick={() => void handleSaveOrder('draft')}
              >
                Save Draft
              </Button>
            )}
            <Button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveOrder(editingOrder ? 'draft' : 'confirmed')}
            >
              {saving ? 'Saving...' : editingOrder ? 'Save Changes' : 'Save & Confirm PO'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <OrderDocumentPreviewModal
        open={pdfOpen}
        onOpenChange={setPdfOpen}
        title={pdfTitle}
        fileName={pdfFileName}
        pdfBytes={pdfBytes}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Draft Purchase Order"
        description={`Delete draft PO ${deleteTarget?.orderNumber ?? ''}?`}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            const current = cloudOrderRows.find((row) => row.uid === deleteTarget.uid);
            if (!current) throw new Error('Purchase order not found in cloud.');
            await deleteCloudPurchaseOrder(current);
            await refreshCloudData();
            toast.success(`Deleted PO ${deleteTarget.orderNumber}.`);
            setDeleteTarget(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Unable to delete PO.');
          }
        }}
      />
    </div>
  );
}
