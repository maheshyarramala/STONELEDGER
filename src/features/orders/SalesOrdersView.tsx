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
  Truck,
  ArrowLeft,
} from 'lucide-react';
import {
} from '@/src/db/orders';
import type {
  AppSettings,
  AuditLogEntry,
  OrderCommissionConfig,
  OrderFulfillment,
  OrderStatus,
  SalesOrder,
  TransactionModel,
  BusinessProfile,
  Customer,
  Product,
  PurchaseOrder,
  ExpenseRecord,
  Supplier,
} from '@/src/db/types';
import {
  formatDateIN,
  formatDateTimeIN,
  formatINR,
  formatQuantity,
  getTodayISO,
} from '@/src/lib/format';
import {
  calculateCommissionIncome,
  calculateEstimatedMargin,
  calculateOrderTotals,
  determineInterState,
  type PricingLineInput,
} from '@/src/lib/pricing';
import { computeQuantitySummary } from '@/src/lib/quantity';
import { OrderExpenseSummaryCard } from './OrderExpenseSummary';
import { listAllCloudRecords } from '@/src/lib/cloudData';
import {
  changeCloudSalesOrderStatus,
  deleteCloudSalesOrder,
  loadCloudOrderAudit,
  loadCloudOrderFulfillments,
  loadCloudPurchaseOrders,
  recordCloudSalesDelivery,
  type CloudSalesOrder,
} from '@/src/lib/cloudOrders';
import { loadCloudSalesOrderRecords, saveCloudSalesOrder } from '@/src/lib/cloudSalesOrders';
import { generateSalesOrderPdf, generateSalesSummaryPdf } from '@/src/lib/pdf/orderPdf';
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

interface SalesOrdersViewProps {
  settings: AppSettings;
}

const SO_STATUS_LABELS: Record<OrderStatus, string> = {
  draft: 'Draft',
  confirmed: 'Confirmed',
  partially_fulfilled: 'Partially Delivered',
  fulfilled: 'Completed',
  cancelled: 'Cancelled',
};

const MODEL_LABELS: Record<TransactionModel, string> = {
  purchase_resale: 'Purchase & Resale',
  commission_agency: 'Commission / Agency',
  bill_to_ship_to: 'Bill-to / Ship-to',
};

export function SalesOrdersView({ settings }: SalesOrdersViewProps) {
  const [salesOrders, setSalesOrders] = React.useState<SalesOrder[]>();
  const [purchaseOrders, setPurchaseOrders] = React.useState<PurchaseOrder[]>([]);
  const [customers, setCustomers] = React.useState<Customer[]>([]);
  const [suppliers, setSuppliers] = React.useState<Supplier[]>([]);
  const [products, setProducts] = React.useState<Product[]>([]);
  const [businessProfile, setBusinessProfile] = React.useState<BusinessProfile>();
  const [cloudExpenses, setCloudExpenses] = React.useState<ExpenseRecord[]>([]);
  const [cloudOrderRows, setCloudOrderRows] = React.useState<CloudSalesOrder[]>([]);
  const [dataLoading, setDataLoading] = React.useState(true);
  const [dataError, setDataError] = React.useState<string | null>(null);

  const refreshCloudData = React.useCallback(async () => {
    setDataError(null);
    try {
      const [orders, purchaseRows, customerRows, supplierRows, productRows, profileRows, expenseRows] = await Promise.all([
        loadCloudSalesOrderRecords(),
        loadCloudPurchaseOrders(),
        listAllCloudRecords<Customer>('customers'),
        listAllCloudRecords<Supplier>('suppliers'),
        listAllCloudRecords<Product>('products'),
        listAllCloudRecords<BusinessProfile>('businessProfiles'),
        listAllCloudRecords<ExpenseRecord>('expenses'),
      ]);
      setCloudOrderRows(orders);
      setCloudExpenses(expenseRows.map((row) => row.record));
      setSalesOrders(orders.map((row) => row.record));
      setPurchaseOrders(purchaseRows.map((row) => row.record));
      setCustomers(customerRows.map((row) => row.record).sort((a, b) => a.legalName.localeCompare(b.legalName)));
      setSuppliers(supplierRows.map((row) => row.record).sort((a, b) => a.factoryName.localeCompare(b.factoryName)));
      setProducts(productRows.map((row) => row.record).sort((a, b) => a.name.localeCompare(b.name)));
      const profiles = profileRows.map((row) => row.record);
      setBusinessProfile(
        profiles.filter((profile) => profile.isActive).sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0]
        ?? profiles.sort((a, b) => (b.version ?? 1) - (a.version ?? 1))[0]
      );
    } catch (error) {
      setDataError(error instanceof Error ? error.message : 'Unable to load cloud sales-order data.');
      throw error;
    } finally {
      setDataLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshCloudData().catch(() => undefined);
  }, [refreshCloudData]);

  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState<'all' | OrderStatus>('all');
  const [modelFilter, setModelFilter] = React.useState<'all' | TransactionModel>('all');
  const [selectedOrderUid, setSelectedOrderUid] = React.useState<string | null>(null);

  // Create / Edit modal state
  const [formOpen, setFormOpen] = React.useState(false);
  const [editingOrder, setEditingOrder] = React.useState<SalesOrder | null>(null);
  const [orderDate, setOrderDate] = React.useState(getTodayISO());
  const [expectedDeliveryDate, setExpectedDeliveryDate] = React.useState('');
  const [transactionModel, setTransactionModel] = React.useState<TransactionModel>(
    settings.defaultTransactionModel
  );
  const [customerUid, setCustomerUid] = React.useState('');
  const [billingPartyUid, setBillingPartyUid] = React.useState('');
  const [shipToPartyUid, setShipToPartyUid] = React.useState('');
  const [deliveryLocationId, setDeliveryLocationId] = React.useState('');
  const [supplierUid, setSupplierUid] = React.useState('');
  const [linkedPurchaseOrderUid, setLinkedPurchaseOrderUid] = React.useState('');
  const [lines, setLines] = React.useState<PricingLineInput[]>([createEmptyLine()]);
  const [orderDiscountPercent, setOrderDiscountPercent] = React.useState(0);
  const [orderDiscountAmount, setOrderDiscountAmount] = React.useState(0);
  const [commissionMode, setCommissionMode] = React.useState<OrderCommissionConfig['mode']>('per_mt');
  const [commissionRate, setCommissionRate] = React.useState(0);
  const [commissionPrincipal, setCommissionPrincipal] = React.useState('');
  const [estimatedPurchaseCost, setEstimatedPurchaseCost] = React.useState(0);
  const [estimatedAllocatedExpenses, setEstimatedAllocatedExpenses] = React.useState(0);
  const [paymentTermsDays, setPaymentTermsDays] = React.useState(15);
  const [notes, setNotes] = React.useState('');
  const [specialInstructions, setSpecialInstructions] = React.useState('');
  const [saving, setSaving] = React.useState(false);

  // Partial delivery modal state
  const [deliveryOpen, setDeliveryOpen] = React.useState(false);
  const [deliveryDate, setDeliveryDate] = React.useState(getTodayISO());
  const [deliveryRef, setDeliveryRef] = React.useState('');
  const [deliveryVehicle, setDeliveryVehicle] = React.useState('');
  const [deliveryTransporter, setDeliveryTransporter] = React.useState('');
  const [deliveryDriver, setDeliveryDriver] = React.useState('');
  const [deliveryNotes, setDeliveryNotes] = React.useState('');
  const [deliveryOverride, setDeliveryOverride] = React.useState(false);
  const [deliveryOverrideReason, setDeliveryOverrideReason] = React.useState('');
  const [deliveryQtyMap, setDeliveryQtyMap] = React.useState<
    Record<string, { qty: number; short: number }>
  >({});
  const [deliveryIdempotencyKey, setDeliveryIdempotencyKey] = React.useState('');
  const [savingDelivery, setSavingDelivery] = React.useState(false);

  // Cancel & Delete dialogs
  const [deleteTarget, setDeleteTarget] = React.useState<SalesOrder | null>(null);
  const [cancelTarget, setCancelTarget] = React.useState<SalesOrder | null>(null);

  // PDF Preview state
  const [pdfOpen, setPdfOpen] = React.useState(false);
  const [pdfTitle, setPdfTitle] = React.useState('');
  const [pdfFileName, setPdfFileName] = React.useState('');
  const [pdfBytes, setPdfBytes] = React.useState<Uint8Array | null>(null);

  const selectedOrder = React.useMemo(
    () => salesOrders?.find((so) => so.uid === selectedOrderUid) ?? null,
    [salesOrders, selectedOrderUid]
  );

  const [selectedOrderFulfillments, setSelectedOrderFulfillments] = React.useState<OrderFulfillment[]>([]);
  const [selectedOrderAudit, setSelectedOrderAudit] = React.useState<AuditLogEntry[]>([]);

  React.useEffect(() => {
    let active = true;
    if (!selectedOrderUid) {
      setSelectedOrderFulfillments([]);
      setSelectedOrderAudit([]);
      return;
    }
    Promise.all([loadCloudOrderFulfillments(selectedOrderUid), loadCloudOrderAudit(selectedOrderUid)])
      .then(([fulfillments, audit]) => {
        if (active) {
          setSelectedOrderFulfillments(fulfillments);
          setSelectedOrderAudit(audit);
        }
      })
      .catch((error) => {
        if (active) toast.error(error instanceof Error ? error.message : 'Unable to load order history.');
      });
    return () => { active = false; };
  }, [selectedOrderUid, salesOrders]);

  const shipToCustomer = React.useMemo(() => {
    const targetUid = shipToPartyUid || customerUid;
    return customers?.find((c) => c.uid === targetUid);
  }, [customers, shipToPartyUid, customerUid]);

  const billingCustomer = React.useMemo(() => {
    const targetUid = billingPartyUid || customerUid;
    return customers?.find((c) => c.uid === targetUid);
  }, [customers, billingPartyUid, customerUid]);

  const formInterState = React.useMemo(() => {
    const posRule = businessProfile?.defaultPlaceOfSupplyRule ?? 'delivery_location';
    const selectedLoc = shipToCustomer?.deliveryAddresses.find((l) => l.id === deliveryLocationId);
    const posState =
      posRule === 'customer_billing'
        ? billingCustomer?.billingAddress.stateCode
        : selectedLoc?.stateCode || shipToCustomer?.billingAddress.stateCode;
    const bizState = businessProfile?.address.stateCode || billingCustomer?.billingAddress.stateCode;
    return determineInterState(bizState, posState);
  }, [businessProfile, billingCustomer, shipToCustomer, deliveryLocationId]);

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

  const liveCommission = React.useMemo(
    () =>
      transactionModel === 'commission_agency'
        ? calculateCommissionIncome({
            mode: commissionMode,
            rate: commissionRate,
            quantity: liveTotals.normalizedTotalMT ?? liveTotals.totalQuantity,
            taxableValue: liveTotals.taxableValue,
          })
        : 0,
    [transactionModel, commissionMode, commissionRate, liveTotals]
  );

  const liveMargin = React.useMemo(
    () =>
      calculateEstimatedMargin({
        transactionModel,
        salesTaxableValue: liveTotals.taxableValue,
        purchaseTaxableCost: estimatedPurchaseCost,
        commissionIncome: liveCommission,
        allocatedExpenses: estimatedAllocatedExpenses,
      }),
    [transactionModel, liveTotals.taxableValue, estimatedPurchaseCost, liveCommission, estimatedAllocatedExpenses]
  );

  const openCreate = () => {
    setEditingOrder(null);
    setOrderDate(getTodayISO());
    setExpectedDeliveryDate('');
    setTransactionModel(settings.defaultTransactionModel);
    setCustomerUid('');
    setBillingPartyUid('');
    setShipToPartyUid('');
    setDeliveryLocationId('');
    setSupplierUid('');
    setLinkedPurchaseOrderUid('');
    setLines([createEmptyLine()]);
    setOrderDiscountPercent(0);
    setOrderDiscountAmount(0);
    setCommissionMode('per_mt');
    setCommissionRate(0);
    setCommissionPrincipal('');
    setEstimatedPurchaseCost(0);
    setEstimatedAllocatedExpenses(0);
    setPaymentTermsDays(15);
    setNotes('');
    setSpecialInstructions('');
    setFormOpen(true);
  };

  const openEdit = (so: SalesOrder) => {
    setEditingOrder(so);
    setOrderDate(so.orderDate);
    setExpectedDeliveryDate(so.expectedDeliveryDate ?? '');
    setTransactionModel(so.transactionModel);
    setCustomerUid(so.customerUid);
    setBillingPartyUid(so.billingPartyUid);
    setShipToPartyUid(so.shipToPartyUid ?? so.customerUid);
    setDeliveryLocationId(so.deliveryLocationId ?? '');
    setSupplierUid(so.supplierUid ?? '');
    setLinkedPurchaseOrderUid(so.linkedPurchaseOrderUid ?? '');
    setLines(
      so.items.map((item) => ({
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
    setOrderDiscountPercent(so.orderDiscountPercent ?? 0);
    setOrderDiscountAmount(
      (so.orderDiscountPercent ?? 0) > 0 ? 0 : so.orderDiscountAmount ?? 0
    );
    setCommissionMode(so.commissionConfig?.mode ?? 'per_mt');
    setCommissionRate(so.commissionConfig?.rate ?? 0);
    setCommissionPrincipal(so.commissionConfig?.principalName ?? '');
    setEstimatedPurchaseCost(so.estimatedPurchaseCost ?? 0);
    setEstimatedAllocatedExpenses(so.estimatedAllocatedExpenses ?? 0);
    setPaymentTermsDays(so.paymentTermsDays);
    setNotes(so.notes);
    setSpecialInstructions(so.specialInstructions ?? '');
    setFormOpen(true);
  };

  const handleSaveOrder = async (targetStatus: 'draft' | 'confirmed') => {
    if (!customerUid) {
      toast.error('Select a customer / buyer.');
      return;
    }
    const validLines = lines.filter((l) => l.productUid && l.quantity > 0);
    if (validLines.length === 0) {
      toast.error('Select a product and enter quantity > 0 on at least one line.');
      return;
    }

    setSaving(true);
    try {
      const saved = await saveCloudSalesOrder({
        orderDate,
        expectedDeliveryDate,
        transactionModel,
        customerUid,
        billingPartyUid: billingPartyUid || customerUid,
        shipToPartyUid: shipToPartyUid || customerUid,
        deliveryLocationId: deliveryLocationId || undefined,
        supplierUid: supplierUid || undefined,
        linkedPurchaseOrderUid: linkedPurchaseOrderUid || undefined,
        commissionConfig:
          transactionModel === 'commission_agency'
            ? {
                mode: commissionMode,
                rate: commissionRate,
                principalName: commissionPrincipal,
              }
            : undefined,
        lines: validLines,
        orderDiscountPercent,
        orderDiscountAmount,
        estimatedPurchaseCost,
        estimatedAllocatedExpenses,
        paymentTermsDays,
        notes,
        specialInstructions,
        status: targetStatus,
      }, editingOrder ? cloudOrderRows.find((row) => row.record.uid === editingOrder.uid) : undefined);
      await refreshCloudData();
      toast.success(
        editingOrder
          ? `Updated SO ${saved.orderNumber}.`
          : `Created SO ${saved.orderNumber}.`
      );
      setFormOpen(false);
      setSelectedOrderUid(saved.uid);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save sales order.');
    } finally {
      setSaving(false);
    }
  };

  const openDeliveryModal = (so: SalesOrder) => {
    setDeliveryDate(getTodayISO());
    setDeliveryRef('');
    setDeliveryVehicle('');
    setDeliveryTransporter('');
    setDeliveryDriver('');
    setDeliveryNotes('');
    setDeliveryOverride(false);
    setDeliveryOverrideReason('');
    setDeliveryIdempotencyKey('idem_dlv_' + crypto.randomUUID().replace(/-/g, ''));
    const map: Record<string, { qty: number; short: number }> = {};
    so.items.forEach((item) => {
      map[item.id] = { qty: 0, short: 0 };
    });
    setDeliveryQtyMap(map);
    setDeliveryOpen(true);
  };

  const handleRecordDelivery = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrder) return;
    setSavingDelivery(true);
    try {
      const allocs = selectedOrder.items.map((item) => ({
        lineItemId: item.id,
        quantity: deliveryQtyMap[item.id]?.qty ?? 0,
        shortQuantity: deliveryQtyMap[item.id]?.short ?? 0,
      }));
      const current = cloudOrderRows.find((row) => row.record.uid === selectedOrder.uid);
      if (!current) throw new Error('This sales order is no longer available in the cloud. Refresh and retry.');
      const result = await recordCloudSalesDelivery(current, {
        orderUid: selectedOrder.uid,
        idempotencyKey: deliveryIdempotencyKey,
        eventDate: deliveryDate,
        referenceNumber: deliveryRef,
        vehicleNumber: deliveryVehicle,
        transporterName: deliveryTransporter,
        driverName: deliveryDriver,
        lineAllocations: allocs,
        overrideAuthorized: deliveryOverride,
        overrideReason: deliveryOverrideReason,
        notes: deliveryNotes,
      });
      await refreshCloudData();
      toast.success(
        `Recorded delivery ${result.fulfillment.referenceNumber}. Remaining: ${result.order.remainingQuantity}.`
      );
      setDeliveryOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to record delivery.');
    } finally {
      setSavingDelivery(false);
    }
  };

  const previewOrderPdf = async (
    so: SalesOrder,
    kind: 'Sales Order' | 'Order Confirmation'
  ) => {
    setPdfTitle(`${kind} — ${so.orderNumber}`);
    setPdfFileName(`${kind.replace(/\s+/g, '-')}-${so.orderNumber.replace(/[/\\]/g, '-')}`);
    setPdfBytes(null);
    setPdfOpen(true);
    try {
      const bytes = await generateSalesOrderPdf(so, { title: kind, businessFallback: businessProfile });
      setPdfBytes(bytes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate PDF.');
    }
  };

  const previewSummaryPdf = async () => {
    setPdfTitle('Sales Orders Summary');
    setPdfFileName(`Sales-Summary-${getTodayISO()}`);
    setPdfBytes(null);
    setPdfOpen(true);
    try {
      const bytes = await generateSalesSummaryPdf(filtered, businessProfile);
      setPdfBytes(bytes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate summary PDF.');
    }
  };

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (salesOrders ?? []).filter((so) => {
      const matchesStatus = statusFilter === 'all' ? true : so.status === statusFilter;
      const matchesModel = modelFilter === 'all' ? true : so.transactionModel === modelFilter;
      const matchesQuery =
        !q ||
        so.orderNumber.toLowerCase().includes(q) ||
        so.customerNameSnapshot.toLowerCase().includes(q);
      return matchesStatus && matchesModel && matchesQuery;
    });
  }, [salesOrders, search, statusFilter, modelFilter]);

  const stats = React.useMemo(() => {
    const active = (salesOrders ?? []).filter((s) => s.status !== 'cancelled');
    return {
      total: active.length,
      openQty: active.reduce((sum, s) => sum + s.remainingQuantity, 0),
      resaleTaxable: active
        .filter((s) => s.transactionModel !== 'commission_agency')
        .reduce((sum, s) => sum + s.taxableValue, 0),
      commissionIncome: active
        .filter((s) => s.transactionModel === 'commission_agency')
        .reduce((sum, s) => sum + (s.commissionAmount ?? 0), 0),
    };
  }, [salesOrders]);

  const customerOptions = (customers ?? [])
    .filter((c) => c.isActive)
    .map((c) => ({
      value: c.uid,
      label: c.legalName,
      sublabel: `${c.billingAddress.city}, ${c.billingAddress.state} (${c.billingAddress.stateCode})${
        c.gstin ? ` · ${c.gstin}` : ''
      }`,
    }));

  // Detail View
  if (selectedOrder) {
    const qtySummary = computeQuantitySummary({
      ordered: selectedOrder.totalQuantity,
      fulfilled: selectedOrder.dispatchedQuantity,
      short: selectedOrder.shortQuantity,
      cancelled: selectedOrder.cancelledQuantity,
    });

    const marginInfo = calculateEstimatedMargin({
      transactionModel: selectedOrder.transactionModel,
      salesTaxableValue: selectedOrder.taxableValue,
      purchaseTaxableCost: selectedOrder.estimatedPurchaseCost,
      commissionIncome: selectedOrder.commissionAmount,
      allocatedExpenses: selectedOrder.estimatedAllocatedExpenses,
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
              Back to Sales Orders
            </button>
            <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
              {selectedOrder.orderNumber}
            </h1>
            <p className="text-sm text-muted-foreground">
              {selectedOrder.customerNameSnapshot} · {MODEL_LABELS[selectedOrder.transactionModel]} ·{' '}
              {SO_STATUS_LABELS[selectedOrder.status]} ·{' '}
              {formatDateIN(selectedOrder.orderDate, settings.dateDisplayFormat)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void previewOrderPdf(selectedOrder, 'Sales Order')}
            >
              <FileText className="h-4 w-4" />
              SO PDF
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void previewOrderPdf(selectedOrder, 'Order Confirmation')}
            >
              <FileText className="h-4 w-4" />
              Confirmation PDF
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
                    const current = cloudOrderRows.find((row) => row.record.uid === selectedOrder.uid);
                    if (!current) throw new Error('Sales order is no longer available. Refresh and retry.');
                    await changeCloudSalesOrderStatus(current, 'confirmed');
                    await refreshCloudData();
                    toast.success(`Confirmed SO ${selectedOrder.orderNumber}.`);
                  } catch (err) {
                    toast.error(err instanceof Error ? err.message : 'Unable to confirm order.');
                  }
                }}
              >
                <CheckCircle2 className="h-4 w-4" />
                Confirm
              </Button>
            )}
            {selectedOrder.status !== 'cancelled' && (
              <Button type="button" size="sm" onClick={() => openDeliveryModal(selectedOrder)}>
                <Truck className="h-4 w-4" />
                Record Delivery
              </Button>
            )}
            {selectedOrder.status !== 'cancelled' && selectedOrder.status !== 'fulfilled' && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-destructive hover:text-destructive"
                onClick={() => setCancelTarget(selectedOrder)}
              >
                <XCircle className="h-4 w-4" />
                Cancel
              </Button>
            )}
          </div>
        </div>

        <OrderExpenseSummaryCard order={selectedOrder} expenses={cloudExpenses} orderType="sales" />

        {/* Quantity Progress + Estimated Margin */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle>Delivery Quantity Progress</CardTitle>
              <CardDescription>
                Multiple partial lorry deliveries update remaining tonnage atomically.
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
                  <div className="text-muted-foreground">Delivered</div>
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

          <Card>
            <CardHeader>
              <CardTitle>Estimated Margin (ex-GST)</CardTitle>
              <CardDescription>{MODEL_LABELS[selectedOrder.transactionModel]}</CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">
                  {selectedOrder.transactionModel === 'commission_agency'
                    ? 'Commission Income'
                    : 'Sales Taxable Value'}
                </span>
                <span className="font-mono tabular-nums">
                  {formatINR(marginInfo.recognizedRevenueExGst)}
                </span>
              </div>
              {selectedOrder.transactionModel !== 'commission_agency' && (
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Est. Purchase Cost</span>
                  <span className="font-mono tabular-nums">
                    - {formatINR(marginInfo.purchaseCostExGst)}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">Est. Allocated Expenses</span>
                <span className="font-mono tabular-nums">
                  - {formatINR(marginInfo.allocatedExpenses)}
                </span>
              </div>
              <div className="flex justify-between border-t border-border pt-2 font-semibold text-navy-900">
                <span>Estimated Margin</span>
                <span
                  className={`font-mono tabular-nums ${
                    marginInfo.estimatedMargin < 0 ? 'text-destructive' : ''
                  }`}
                >
                  {formatINR(marginInfo.estimatedMargin)}
                </span>
              </div>
              <p className="text-[11px] text-muted-foreground pt-1">{marginInfo.marginNote}</p>
            </CardContent>
          </Card>
        </div>

        {/* Party Relationships */}
        <Card>
          <CardHeader>
            <CardTitle>Transaction Parties</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 text-xs sm:grid-cols-3">
            <div>
              <div className="text-muted-foreground font-medium">Bill-to Party</div>
              <div className="mt-1 font-medium text-foreground">
                {selectedOrder.billingPartyNameSnapshot || selectedOrder.customerNameSnapshot}
              </div>
              <div className="text-muted-foreground">
                {selectedOrder.billingAddressSnapshot?.city},{' '}
                {selectedOrder.billingAddressSnapshot?.state} (
                {selectedOrder.billingAddressSnapshot?.stateCode})
              </div>
            </div>
            <div>
              <div className="text-muted-foreground font-medium">Ship-to / Delivery Site</div>
              <div className="mt-1 font-medium text-foreground">
                {selectedOrder.shipToNameSnapshot || selectedOrder.customerNameSnapshot}
              </div>
              <div className="text-muted-foreground">
                {selectedOrder.deliveryAddressSnapshot?.label
                  ? `${selectedOrder.deliveryAddressSnapshot.label} · `
                  : ''}
                {selectedOrder.deliveryAddressSnapshot?.city},{' '}
                {selectedOrder.deliveryAddressSnapshot?.state} (
                {selectedOrder.deliveryAddressSnapshot?.stateCode})
              </div>
            </div>
            <div>
              <div className="text-muted-foreground font-medium">Factory / Principal</div>
              <div className="mt-1 font-medium text-foreground">
                {selectedOrder.supplierNameSnapshot ||
                  selectedOrder.commissionConfig?.principalName ||
                  'Not linked'}
              </div>
              <div className="text-muted-foreground">
                Terms: {selectedOrder.paymentTermsDays} days
              </div>
            </div>
          </CardContent>
        </Card>

        {/* Line Items */}
        <Card>
          <CardHeader>
            <CardTitle>Order Line Items</CardTitle>
          </CardHeader>
          <CardContent className="px-0 pb-4 space-y-3">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-5">Product</TableHead>
                  <TableHead className="text-right">Ordered</TableHead>
                  <TableHead className="text-right">Delivered</TableHead>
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
          </CardContent>
        </Card>

        {/* Delivery History & Audit */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Delivery History ({selectedOrderFulfillments?.length ?? 0})</CardTitle>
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
                        No deliveries recorded yet.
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

        {/* Record Delivery Modal */}
        <Dialog open={deliveryOpen} onOpenChange={setDeliveryOpen}>
          <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>Record Partial Delivery — {selectedOrder.orderNumber}</DialogTitle>
              <DialogDescription>
                Each lorry delivery updates remaining order quantity atomically and blocks
                duplicate submissions.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleRecordDelivery} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="dlv-date">Delivery date *</Label>
                  <Input
                    id="dlv-date"
                    type="date"
                    value={deliveryDate}
                    onChange={(e) => setDeliveryDate(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="dlv-ref">Trip / challan ref</Label>
                  <Input
                    id="dlv-ref"
                    value={deliveryRef}
                    onChange={(e) => setDeliveryRef(e.target.value)}
                    placeholder="e.g. TRIP-101"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="dlv-veh">Vehicle number</Label>
                  <Input
                    id="dlv-veh"
                    value={deliveryVehicle}
                    onChange={(e) => setDeliveryVehicle(e.target.value.toUpperCase())}
                    placeholder="e.g. AP39AB1234"
                    className="font-mono uppercase"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="dlv-driver">Driver name</Label>
                  <Input
                    id="dlv-driver"
                    value={deliveryDriver}
                    onChange={(e) => setDeliveryDriver(e.target.value)}
                  />
                </div>
                <div className="space-y-1 sm:col-span-2">
                  <Label htmlFor="dlv-trans">Transporter (optional)</Label>
                  <Input
                    id="dlv-trans"
                    value={deliveryTransporter}
                    onChange={(e) => setDeliveryTransporter(e.target.value)}
                  />
                </div>
              </div>

              <div className="rounded-md border border-border overflow-hidden">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-3">Product</TableHead>
                      <TableHead className="text-right">Remaining</TableHead>
                      <TableHead className="text-right">Delivered Now</TableHead>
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
                              value={deliveryQtyMap[item.id]?.qty ?? 0}
                              onValueChange={(val) =>
                                setDeliveryQtyMap((prev) => ({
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
                              value={deliveryQtyMap[item.id]?.short ?? 0}
                              onValueChange={(val) =>
                                setDeliveryQtyMap((prev) => ({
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
                    checked={deliveryOverride}
                    onChange={(e) => setDeliveryOverride(e.target.checked)}
                    className="h-4 w-4 rounded border-input accent-primary"
                  />
                  Authorize over-delivery override (recorded permanently in audit trail)
                </label>
                {deliveryOverride && (
                  <Input
                    value={deliveryOverrideReason}
                    onChange={(e) => setDeliveryOverrideReason(e.target.value)}
                    placeholder="Reason for dispatching above remaining balance"
                    required
                  />
                )}
              </div>

              <div className="space-y-1">
                <Label htmlFor="dlv-notes">Notes</Label>
                <Textarea
                  id="dlv-notes"
                  value={deliveryNotes}
                  onChange={(e) => setDeliveryNotes(e.target.value)}
                />
              </div>

              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setDeliveryOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={savingDelivery}>
                  {savingDelivery ? 'Recording...' : 'Save Delivery'}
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
          title="Cancel Sales Order"
          description={`Cancel SO ${cancelTarget?.orderNumber ?? ''}? Cancellation is audited and preserved.`}
          confirmLabel="Confirm Cancel"
          destructive
          onConfirm={async () => {
            if (!cancelTarget) return;
            try {
              const current = cloudOrderRows.find((row) => row.record.uid === cancelTarget.uid);
              if (!current) throw new Error('Sales order is no longer available. Refresh and retry.');
              await changeCloudSalesOrderStatus(current, 'cancelled', 'Cancelled from SO detail view');
              await refreshCloudData();
              toast.success(`Cancelled SO ${cancelTarget.orderNumber}.`);
              setCancelTarget(null);
            } catch (err) {
              toast.error(err instanceof Error ? err.message : 'Unable to cancel SO.');
            }
          }}
        />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {dataError && (
        <Card>
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-destructive">{dataError}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => void refreshCloudData().catch(() => undefined)}>
              Retry cloud connection
            </Button>
          </CardContent>
        </Card>
      )}
      {dataLoading && (
        <div className="text-sm text-muted-foreground">Loading Sales Orders from the central database…</div>
      )}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Trade &amp; Billing · Customer Orders &amp; Deal Structures
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
            Sales Orders
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Support purchase &amp; resale, commission/agency, and bill-to/ship-to deals per order
            with partial lorry deliveries and offline A4 PDF generation.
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
            New Sales Order
          </Button>
        </div>
      </div>

      <Card>
        <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0">
          <div className="border-r border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Active SOs</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{stats.total}</div>
          </div>
          <div className="sm:border-r sm:border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Remaining qty</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {stats.openQty}
            </div>
          </div>
          <div className="border-r border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Resale taxable (ex-GST)</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {formatINR(stats.resaleTaxable, { decimals: false })}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Commission income</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {formatINR(stats.commissionIncome, { decimals: false })}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Sales Order Register</CardTitle>
            <CardDescription>{filtered.length} orders shown</CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <SelectNative
              value={modelFilter}
              onChange={(e) => setModelFilter(e.target.value as 'all' | TransactionModel)}
              className="h-9 sm:w-44"
              aria-label="Filter by transaction model"
            >
              <option value="all">All Deal Models</option>
              <option value="purchase_resale">Purchase &amp; Resale</option>
              <option value="commission_agency">Commission / Agency</option>
              <option value="bill_to_ship_to">Bill-to / Ship-to</option>
            </SelectNative>
            <SelectNative
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | OrderStatus)}
              className="h-9 sm:w-40"
              aria-label="Filter by status"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="confirmed">Confirmed</option>
              <option value="partially_fulfilled">Partially Delivered</option>
              <option value="fulfilled">Completed</option>
              <option value="cancelled">Cancelled</option>
            </SelectNative>
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SO # or customer..."
              className="h-9 sm:w-48"
              aria-label="Search sales orders"
            />
          </div>
        </CardHeader>

        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">SO Number</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Model</TableHead>
                <TableHead className="text-right">Rem. Qty</TableHead>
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
                        {(salesOrders?.length ?? 0) === 0
                          ? 'No sales orders yet. Create your first customer sales order.'
                          : 'No sales orders match the current filter.'}
                      </p>
                      {(salesOrders?.length ?? 0) === 0 && (
                        <Button type="button" size="sm" onClick={openCreate}>
                          <Plus className="h-4 w-4" />
                          Create First SO
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((so) => (
                  <TableRow key={so.uid}>
                    <TableCell className="pl-5 font-mono text-xs font-medium text-navy-900 whitespace-nowrap">
                      {so.orderNumber}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap tabular-nums">
                      {formatDateIN(so.orderDate, settings.dateDisplayFormat)}
                    </TableCell>
                    <TableCell className="font-medium">{so.customerNameSnapshot}</TableCell>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                      {MODEL_LABELS[so.transactionModel]}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {so.remainingQuantity} / {so.totalQuantity}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-medium tabular-nums">
                      {formatINR(so.totalAmount)}
                    </TableCell>
                    <TableCell className="text-xs font-medium whitespace-nowrap">
                      {SO_STATUS_LABELS[so.status]}
                    </TableCell>
                    <TableCell className="pr-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => setSelectedOrderUid(so.uid)}
                          title="Open details"
                          aria-label={`View ${so.orderNumber}`}
                        >
                          <Eye className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => void previewOrderPdf(so, 'Sales Order')}
                          title="PDF preview"
                          aria-label={`PDF ${so.orderNumber}`}
                        >
                          <FileText className="h-3.5 w-3.5" />
                        </Button>
                        {so.status === 'draft' && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-destructive hover:text-destructive"
                            onClick={() => setDeleteTarget(so)}
                            title="Delete draft SO"
                            aria-label={`Delete ${so.orderNumber}`}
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

      {/* Create / Edit Sales Order Modal */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-4xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingOrder ? `Edit SO ${editingOrder.orderNumber}` : 'New Sales Order'}
            </DialogTitle>
            <DialogDescription>
              Select transaction structure, separate bill-to / ship-to parties, and multi-item
              pricing.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="so-model">Transaction model *</Label>
                <SelectNative
                  id="so-model"
                  value={transactionModel}
                  onChange={(e) => setTransactionModel(e.target.value as TransactionModel)}
                >
                  <option value="purchase_resale">Purchase and resale</option>
                  <option value="commission_agency">Commission / agency</option>
                  <option value="bill_to_ship_to">Bill-to / ship-to</option>
                </SelectNative>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="so-customer">Customer / primary buyer *</Label>
                <SearchableSelect
                  id="so-customer"
                  value={customerUid}
                  onChange={(val) => {
                    setCustomerUid(val);
                    setBillingPartyUid(val);
                    setShipToPartyUid(val);
                    const c = customers?.find((item) => item.uid === val);
                    const defSite = c?.deliveryAddresses.find((l) => l.isDefault);
                    setDeliveryLocationId(defSite?.id ?? '');
                    if (c) setPaymentTermsDays(c.paymentTermsDays);
                  }}
                  options={customerOptions}
                  placeholder="Select saved customer..."
                  emptyText="No active customers. Add one in Customers."
                />
              </div>

              {transactionModel === 'bill_to_ship_to' && (
                <>
                  <div className="space-y-1.5">
                    <Label htmlFor="so-billTo">Bill-to party</Label>
                    <SearchableSelect
                      id="so-billTo"
                      value={billingPartyUid}
                      onChange={setBillingPartyUid}
                      options={customerOptions}
                      placeholder="Same as customer"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="so-shipTo">Ship-to party</Label>
                    <SearchableSelect
                      id="so-shipTo"
                      value={shipToPartyUid}
                      onChange={(val) => {
                        setShipToPartyUid(val);
                        setDeliveryLocationId('');
                      }}
                      options={customerOptions}
                      placeholder="Same as customer"
                    />
                  </div>
                </>
              )}

              {shipToCustomer && shipToCustomer.deliveryAddresses.length > 0 && (
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="so-delLoc">Delivery location (farm site)</Label>
                  <SelectNative
                    id="so-delLoc"
                    value={deliveryLocationId}
                    onChange={(e) => setDeliveryLocationId(e.target.value)}
                  >
                    <option value="">Billing Address ({shipToCustomer.billingAddress.city})</option>
                    {shipToCustomer.deliveryAddresses.map((loc) => (
                      <option key={loc.id} value={loc.id}>
                        {loc.label} — {loc.city} ({loc.stateCode})
                      </option>
                    ))}
                  </SelectNative>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="so-date">Order date *</Label>
                <Input
                  id="so-date"
                  type="date"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="so-delDate">Expected delivery date</Label>
                <Input
                  id="so-delDate"
                  type="date"
                  value={expectedDeliveryDate}
                  onChange={(e) => setExpectedDeliveryDate(e.target.value)}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="so-terms">Payment terms (days)</Label>
                <NumberInput
                  id="so-terms"
                  integer
                  min={0}
                  max={365}
                  value={paymentTermsDays}
                  onValueChange={(val) => setPaymentTermsDays(val ?? 0)}
                  className="font-mono tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="so-supplier">Linked factory / principal (optional)</Label>
                <SelectNative
                  id="so-supplier"
                  value={supplierUid}
                  onChange={(e) => setSupplierUid(e.target.value)}
                >
                  <option value="">None selected</option>
                  {(suppliers ?? []).map((s) => (
                    <option key={s.uid} value={s.uid}>
                      {s.factoryName}
                    </option>
                  ))}
                </SelectNative>
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="so-po">Link purchase order for cost estimate (optional)</Label>
                <SelectNative
                  id="so-po"
                  value={linkedPurchaseOrderUid}
                  onChange={(e) => {
                    const uid = e.target.value;
                    setLinkedPurchaseOrderUid(uid);
                    const po = purchaseOrders?.find((p) => p.uid === uid);
                    if (po) setEstimatedPurchaseCost(po.taxableValue);
                  }}
                >
                  <option value="">No linked PO</option>
                  {(purchaseOrders ?? [])
                    .filter((p) => p.status !== 'cancelled')
                    .map((p) => (
                      <option key={p.uid} value={p.uid}>
                        {p.orderNumber} — {p.supplierNameSnapshot} ({formatINR(p.taxableValue, { decimals: false })})
                      </option>
                    ))}
                </SelectNative>
              </div>
            </div>

            {transactionModel === 'commission_agency' && (
              <div className="rounded-md border border-border bg-muted/30 p-4 space-y-3">
                <div className="text-xs font-semibold text-navy-900">
                  Commission / Agency Agreement (Underlying goods value excluded from agent revenue)
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="space-y-1">
                    <Label htmlFor="so-commMode">Commission basis</Label>
                    <SelectNative
                      id="so-commMode"
                      value={commissionMode}
                      onChange={(e) =>
                        setCommissionMode(e.target.value as OrderCommissionConfig['mode'])
                      }
                    >
                      <option value="per_mt">Per MT / Unit (₹)</option>
                      <option value="percent">Percent of Taxable (%)</option>
                      <option value="fixed">Fixed Amount (₹)</option>
                    </SelectNative>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="so-commRate">Commission rate</Label>
                    <NumberInput
                      id="so-commRate"
                      min={0}
                      blankWhenZero
                      value={commissionRate}
                      onValueChange={(val) => setCommissionRate(val ?? 0)}
                      className="font-mono tabular-nums"
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="so-commPrincipal">Principal name</Label>
                    <Input
                      id="so-commPrincipal"
                      value={commissionPrincipal}
                      onChange={(e) => setCommissionPrincipal(e.target.value)}
                      placeholder="Factory / principal"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="border-t border-border pt-4">
              <OrderLineEditor
                lines={lines}
                products={products ?? []}
                mode="sales"
                onChange={setLines}
              />
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 lg:grid-cols-2">
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="so-ordDiscPct">Order discount (%)</Label>
                    <NumberInput
                      id="so-ordDiscPct"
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
                    <Label htmlFor="so-ordDiscAmt">Or fixed order disc. (₹)</Label>
                    <NumberInput
                      id="so-ordDiscAmt"
                      min={0}
                      blankWhenZero
                      disabled={orderDiscountPercent > 0}
                      value={orderDiscountPercent > 0 ? 0 : orderDiscountAmount}
                      onValueChange={(val) => setOrderDiscountAmount(val ?? 0)}
                      className="font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {transactionModel !== 'commission_agency' && (
                    <div className="space-y-1">
                      <Label htmlFor="so-cost">Est. purchase cost (₹ ex-GST)</Label>
                      <NumberInput
                        id="so-cost"
                        min={0}
                        blankWhenZero
                        value={estimatedPurchaseCost}
                        onValueChange={(val) => setEstimatedPurchaseCost(val ?? 0)}
                        className="font-mono tabular-nums"
                      />
                    </div>
                  )}
                  <div className="space-y-1">
                    <Label htmlFor="so-exp">Est. allocated expenses (₹)</Label>
                    <NumberInput
                      id="so-exp"
                      min={0}
                      blankWhenZero
                      value={estimatedAllocatedExpenses}
                      onValueChange={(val) => setEstimatedAllocatedExpenses(val ?? 0)}
                      className="font-mono tabular-nums"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <Label htmlFor="so-special">Special delivery instructions</Label>
                  <Input
                    id="so-special"
                    value={specialInstructions}
                    onChange={(e) => setSpecialInstructions(e.target.value)}
                    placeholder="e.g. Call farm supervisor 2 hours prior"
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="so-notes">Notes</Label>
                  <Textarea
                    id="so-notes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                  />
                </div>
              </div>

              <div className="rounded-md border border-border bg-muted/30 p-4 space-y-2 text-xs self-start">
                <div className="font-display text-sm font-semibold text-navy-900 pb-1">
                  Order Total &amp; Margin Preview ({formInterState ? 'IGST' : 'CGST/SGST'})
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal (gross)</span>
                  <span className="font-mono tabular-nums">{formatINR(liveTotals.subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Total discounts</span>
                  <span className="font-mono tabular-nums">
                    - {formatINR(liveTotals.discountTotal)}
                  </span>
                </div>
                <div className="flex justify-between font-medium">
                  <span>Taxable goods value (ex-GST)</span>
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
                <div className="flex justify-between border-t border-border pt-1.5 text-sm font-semibold text-navy-900">
                  <span>Grand Total</span>
                  <span className="font-mono tabular-nums">{formatINR(liveTotals.totalAmount)}</span>
                </div>
                <div className="flex justify-between border-t border-border pt-2 text-xs">
                  <span className="text-muted-foreground">
                    Est. {transactionModel === 'commission_agency' ? 'Commission' : 'Gross'} Margin (ex-GST)
                  </span>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      liveMargin.estimatedMargin < 0 ? 'text-destructive' : 'text-emerald-700'
                    }`}
                  >
                    {formatINR(liveMargin.estimatedMargin)}
                  </span>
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
              {saving ? 'Saving...' : editingOrder ? 'Save Changes' : 'Save & Confirm SO'}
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
        title="Delete Draft Sales Order"
        description={`Delete draft SO ${deleteTarget?.orderNumber ?? ''}?`}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleteTarget) return;
          try {
            const current = cloudOrderRows.find((row) => row.record.uid === deleteTarget.uid);
            if (!current) throw new Error('Sales order is no longer available. Refresh and retry.');
            await deleteCloudSalesOrder(current);
            await refreshCloudData();
            toast.success(`Deleted SO ${deleteTarget.orderNumber}.`);
            setDeleteTarget(null);
          } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Unable to delete SO.');
          }
        }}
      />
    </div>
  );
}
