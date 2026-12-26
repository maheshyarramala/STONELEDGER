import React from 'react';
import { toast } from 'sonner';
import { ExternalLink, Eye, FileText, FolderOpen, RefreshCw } from 'lucide-react';
import { listAllCloudRecords, subscribeCloudDataChanges } from '@/src/lib/cloudData';
import { getDocumentStatusLabel } from '@/src/db/invoices';
import { EWB_STATUS_LABELS } from '@/src/db/ewayBills';
import type { ModuleId } from '@/src/config/navigation';
import type {
  AdvanceRecord,
  AppSettings,
  AuditLogEntry,
  BusinessProfile,
  DeliveryChallan,
  Dispatch,
  DocumentRelation,
  EwayBillRecord,
  ExpenseRecord,
  LorryHireRecord,
  PaymentRecord,
  PurchaseInvoice,
  PurchaseOrder,
  ReceiptRecord,
  SalesInvoice,
  SalesOrder,
  Trip,
  Weighment,
} from '@/src/db/types';
import { formatDateIN, formatINR } from '@/src/lib/format';
import {
  generatePurchaseInvoiceRecordPdf,
  generateSalesDocumentPdf,
} from '@/src/lib/pdf/invoicePdf';
import {
  generatePurchaseOrderPdf,
  generatePurchaseSummaryPdf,
  generateSalesOrderPdf,
  generateSalesSummaryPdf,
} from '@/src/lib/pdf/orderPdf';
import {
  generateDeliveryChallanPdf,
  generateEwayBillSummaryPdf,
  generateLorryHireVoucherPdf,
  generateTripSheetPdf,
  generateWeighbridgeSlipPdf,
} from '@/src/lib/pdf/transportPdf';
import {
  generateAdvanceStatementPdf,
  generateCustomerReceiptPdf,
  generateExpenseVoucherPdf,
  generatePaymentVoucherPdf,
} from '@/src/lib/pdf/financePdf';
import { DISPATCH_STATUS_LABELS, TRIP_STATUS_LABELS } from '@/src/lib/transport';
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
import { SelectNative } from '@/src/components/ui/select-native';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/src/components/ui/table';

type DocEntryKind =
  | 'tax_invoice'
  | 'proforma_invoice'
  | 'purchase_invoice'
  | 'credit_note'
  | 'debit_note'
  | 'purchase_order'
  | 'sales_order'
  | 'order_confirmation'
  | 'lorry_hire'
  | 'trip_sheet'
  | 'weighbridge_slip'
  | 'delivery_challan'
  | 'dispatch'
  | 'eway_bill'
  | 'payment_receipt'
  | 'payment_voucher'
  | 'expense_voucher'
  | 'advance_voucher';

interface UnifiedDocumentRow {
  uid: string;
  kind: DocEntryKind;
  kindLabel: string;
  number: string;
  date: string;
  financialYear: string;
  partyName: string;
  amount: number | null;
  metricText?: string;
  status: string;
  statusLabel: string;
  isImmutable: boolean;
  linkedRef: string;
  vehicleNumber?: string;
  transporterName?: string;
  tripNumber?: string;
  moduleLink: ModuleId;
  rawSalesInv?: SalesInvoice;
  rawPurchaseInv?: PurchaseInvoice;
  rawPo?: PurchaseOrder;
  rawSo?: SalesOrder;
  rawLorryHire?: LorryHireRecord;
  rawTrip?: Trip;
  rawWeighment?: Weighment;
  rawChallan?: DeliveryChallan;
  rawDispatch?: Dispatch;
  rawEwb?: EwayBillRecord;
  rawReceipt?: ReceiptRecord;
  rawPayment?: PaymentRecord;
  rawExpense?: ExpenseRecord;
  rawAdvance?: AdvanceRecord;
}

const KIND_LABELS: Record<DocEntryKind, string> = {
  tax_invoice: 'Tax Invoice',
  proforma_invoice: 'Proforma Invoice',
  purchase_invoice: 'Purchase Invoice',
  credit_note: 'Credit Note',
  debit_note: 'Debit Note',
  purchase_order: 'Purchase Order',
  sales_order: 'Sales Order',
  order_confirmation: 'Order Confirmation',
  lorry_hire: 'Lorry Hire Voucher',
  trip_sheet: 'Trip Sheet',
  weighbridge_slip: 'Weighbridge Slip',
  delivery_challan: 'Delivery Challan',
  dispatch: 'Dispatch Record',
  eway_bill: 'E-Way Bill Summary',
  payment_receipt: 'Customer Receipt',
  payment_voucher: 'Payment Voucher',
  expense_voucher: 'Expense Voucher',
  advance_voucher: 'Advance Voucher',
};

function getUnifiedStatusLabel(kind: DocEntryKind, status: string): string {
  if (kind === 'trip_sheet') {
    return TRIP_STATUS_LABELS[status as Trip['status']] ?? status;
  }
  if (kind === 'dispatch') {
    return DISPATCH_STATUS_LABELS[status as Dispatch['status']] ?? status;
  }
  if (kind === 'eway_bill') {
    return EWB_STATUS_LABELS[status as EwayBillRecord['status']] ?? status;
  }
  if (kind === 'weighbridge_slip') {
    return status === 'estimated'
      ? 'Estimated'
      : status === 'official'
        ? 'Official'
        : 'Recorded';
  }
  return getDocumentStatusLabel(status as SalesInvoice['status']);
}

interface DocumentCentreViewProps {
  settings: AppSettings;
  onNavigate: (id: ModuleId) => void;
}

export function DocumentCentreView({ settings, onNavigate }: DocumentCentreViewProps) {
  const [search, setSearch] = React.useState('');
  const [kindFilter, setKindFilter] = React.useState('all');
  const [fyFilter, setFyFilter] = React.useState('all');
  const [statusFilter, setStatusFilter] = React.useState('all');
  const [dateFrom, setDateFrom] = React.useState('');
  const [dateTo, setDateTo] = React.useState('');

  const [detailRow, setDetailRow] = React.useState<UnifiedDocumentRow | null>(null);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);

  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [data, setData] = React.useState<{
    biz?: BusinessProfile;
    salesInvoices: SalesInvoice[];
    purchaseInvoices: PurchaseInvoice[];
    purchaseOrders: PurchaseOrder[];
    salesOrders: SalesOrder[];
    lorryHires: LorryHireRecord[];
    trips: Trip[];
    weighments: Weighment[];
    deliveryChallans: DeliveryChallan[];
    dispatches: Dispatch[];
    ewayBills: EwayBillRecord[];
    receipts: ReceiptRecord[];
    payments: PaymentRecord[];
    expenses: ExpenseRecord[];
    advances: AdvanceRecord[];
    auditLogs: AuditLogEntry[];
    documentRelations: DocumentRelation[];
  } | null>(null);

  const loadDocuments = React.useCallback(async () => {
    setLoadError(null);
    try {
      const [
        bizRows,
        salesInvoices,
        purchaseInvoices,
        purchaseOrders,
        salesOrders,
        lorryHires,
        trips,
        weighments,
        deliveryChallans,
        dispatches,
        ewayBills,
        receipts,
        payments,
        expenses,
        advances,
        auditLogs,
        documentRelations,
      ] = await Promise.all([
        listAllCloudRecords<BusinessProfile>('businessProfiles'),
        listAllCloudRecords<SalesInvoice>('salesInvoices'),
        listAllCloudRecords<PurchaseInvoice>('purchaseInvoices'),
        listAllCloudRecords<PurchaseOrder>('purchaseOrders'),
        listAllCloudRecords<SalesOrder>('salesOrders'),
        listAllCloudRecords<LorryHireRecord>('lorryHires'),
        listAllCloudRecords<Trip>('trips'),
        listAllCloudRecords<Weighment>('weighments'),
        listAllCloudRecords<DeliveryChallan>('deliveryChallans'),
        listAllCloudRecords<Dispatch>('dispatches'),
        listAllCloudRecords<EwayBillRecord>('ewayBills'),
        listAllCloudRecords<ReceiptRecord>('receipts'),
        listAllCloudRecords<PaymentRecord>('payments'),
        listAllCloudRecords<ExpenseRecord>('expenses'),
        listAllCloudRecords<AdvanceRecord>('advances'),
        listAllCloudRecords<AuditLogEntry>('auditLogs', { order: 'desc' }),
        listAllCloudRecords<DocumentRelation>('documentRelations'),
      ]);
      const profiles = bizRows.map((r) => r.record);
      const biz =
        profiles.find((p) => p.isActive) ??
        [...profiles].sort((a, b) => (b.version ?? 0) - (a.version ?? 0))[0];
      setData({
        biz,
        salesInvoices: salesInvoices.map((r) => r.record),
        purchaseInvoices: purchaseInvoices.map((r) => r.record),
        purchaseOrders: purchaseOrders.map((r) => r.record),
        salesOrders: salesOrders.map((r) => r.record),
        lorryHires: lorryHires.map((r) => r.record),
        trips: trips.map((r) => r.record),
        weighments: weighments.map((r) => r.record),
        deliveryChallans: deliveryChallans.map((r) => r.record),
        dispatches: dispatches.map((r) => r.record),
        ewayBills: ewayBills.map((r) => r.record),
        receipts: receipts.map((r) => r.record),
        payments: payments.map((r) => r.record),
        expenses: expenses.map((r) => r.record),
        advances: advances.map((r) => r.record),
        auditLogs: auditLogs.map((r) => r.record),
        documentRelations: documentRelations.map((r) => r.record),
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to load documents from Cloudflare D1.');
    }
  }, []);

  React.useEffect(() => {
    void loadDocuments();
    return subscribeCloudDataChanges(() => {
      void loadDocuments();
    });
  }, [loadDocuments]);

  const detailLogs = React.useMemo<AuditLogEntry[]>(() => {
    if (!detailRow || !data) return [];
    return data.auditLogs
      .filter((log) => log.entityUid === detailRow.uid)
      .sort((a, b) => (b.timestamp ?? '').localeCompare(a.timestamp ?? ''));
  }, [detailRow, data]);

  const detailRelations = React.useMemo<DocumentRelation[]>(() => {
    if (!detailRow || !data) return [];
    return data.documentRelations.filter(
      (rel) => rel.sourceUid === detailRow.uid || rel.targetUid === detailRow.uid
    );
  }, [detailRow, data]);

  const rows = React.useMemo<UnifiedDocumentRow[]>(() => {
    if (!data) return [];
    const list: UnifiedDocumentRow[] = [];

    for (const inv of data.salesInvoices) {
      const kind = inv.documentKind as DocEntryKind;
      list.push({
        uid: inv.uid,
        kind,
        kindLabel: KIND_LABELS[kind],
        number: inv.invoiceNumber,
        date: inv.invoiceDate ?? '',
        financialYear: inv.financialYear ?? '',
        partyName: inv.billToSnapshot?.legalName ?? '',
        amount: inv.totalAmount,
        status: inv.status,
        statusLabel: getUnifiedStatusLabel(kind, inv.status),
        isImmutable: Boolean(inv.isImmutable),
        linkedRef: inv.originalInvoiceNumber || inv.salesOrderNumber || inv.sourceProformaNumber || '—',
        vehicleNumber: inv.vehicleNumber || '',
        transporterName: inv.transporterName || '',
        moduleLink: 'invoices',
        rawSalesInv: inv,
      });
    }

    for (const pi of data.purchaseInvoices) {
      list.push({
        uid: pi.uid,
        kind: 'purchase_invoice',
        kindLabel: KIND_LABELS.purchase_invoice,
        number: pi.invoiceNumber,
        date: pi.invoiceDate ?? '',
        financialYear: pi.financialYear ?? '',
        partyName: pi.supplierSnapshot?.tradeName || pi.supplierSnapshot?.legalName || '',
        amount: pi.totalAmount,
        status: pi.status,
        statusLabel: getUnifiedStatusLabel('purchase_invoice', pi.status),
        isImmutable: Boolean(pi.isImmutable),
        linkedRef: `Bill: ${pi.supplierInvoiceNumber}${pi.purchaseOrderNumber ? ` | ${pi.purchaseOrderNumber}` : ''}`,
        moduleLink: 'invoices',
        rawPurchaseInv: pi,
      });
    }

    for (const po of data.purchaseOrders) {
      list.push({
        uid: po.uid,
        kind: 'purchase_order',
        kindLabel: KIND_LABELS.purchase_order,
        number: po.orderNumber,
        date: po.orderDate ?? '',
        financialYear: po.financialYear ?? '',
        partyName: po.supplierNameSnapshot ?? '',
        amount: po.totalAmount,
        status: po.status,
        statusLabel: getUnifiedStatusLabel('purchase_order', po.status),
        isImmutable: false,
        linkedRef: po.linkedSalesOrderUid ? 'Linked SO' : '—',
        moduleLink: 'purchase-orders',
        rawPo: po,
      });
    }

    for (const so of data.salesOrders) {
      list.push({
        uid: so.uid,
        kind: 'sales_order',
        kindLabel: KIND_LABELS.sales_order,
        number: so.orderNumber,
        date: so.orderDate ?? '',
        financialYear: so.financialYear ?? '',
        partyName: so.customerNameSnapshot ?? '',
        amount: so.totalAmount,
        status: so.status,
        statusLabel: getUnifiedStatusLabel('sales_order', so.status),
        isImmutable: false,
        linkedRef: so.transactionModel.replace(/_/g, ' '),
        moduleLink: 'sales-orders',
        rawSo: so,
      });
      if (so.status !== 'draft' && so.status !== 'cancelled') {
        list.push({
          uid: so.uid,
          kind: 'order_confirmation',
          kindLabel: KIND_LABELS.order_confirmation,
          number: `${so.orderNumber} (OC)`,
          date: so.orderDate ?? '',
          financialYear: so.financialYear ?? '',
          partyName: so.customerNameSnapshot ?? '',
          amount: so.totalAmount,
          status: so.status,
          statusLabel: getUnifiedStatusLabel('order_confirmation', so.status),
          isImmutable: false,
          linkedRef: so.orderNumber,
          moduleLink: 'sales-orders',
          rawSo: so,
        });
      }
    }

    for (const lh of data.lorryHires) {
      list.push({
        uid: lh.uid,
        kind: 'lorry_hire',
        kindLabel: KIND_LABELS.lorry_hire,
        number: lh.voucherNumber,
        date: lh.hireDate ?? '',
        financialYear: lh.financialYear ?? '',
        partyName: lh.transporterNameSnapshot ?? '',
        amount: lh.grandTotalPayable,
        status: lh.status,
        statusLabel: getUnifiedStatusLabel('lorry_hire', lh.status),
        isImmutable: false,
        linkedRef: [lh.tripNumber, lh.vehicleNumberSnapshot].filter(Boolean).join(' · ') || '—',
        vehicleNumber: lh.vehicleNumberSnapshot,
        transporterName: lh.transporterNameSnapshot,
        tripNumber: lh.tripNumber,
        moduleLink: 'transport',
        rawLorryHire: lh,
      });
    }

    for (const t of data.trips) {
      list.push({
        uid: t.uid,
        kind: 'trip_sheet',
        kindLabel: KIND_LABELS.trip_sheet,
        number: t.tripNumber,
        date: t.loadingDate ?? '',
        financialYear: t.financialYear ?? '',
        partyName: t.customerNameSnapshot || t.supplierNameSnapshot || t.transporterNameSnapshot || '—',
        amount: t.totalTripExpenses,
        status: t.status,
        statusLabel: getUnifiedStatusLabel('trip_sheet', t.status),
        isImmutable: false,
        linkedRef: [t.salesOrderNumber, t.purchaseOrderNumber, t.vehicleNumberSnapshot].filter(Boolean).join(' · ') || '—',
        vehicleNumber: t.vehicleNumberSnapshot,
        transporterName: t.transporterNameSnapshot,
        tripNumber: t.tripNumber,
        moduleLink: 'transport',
        rawTrip: t,
      });
    }

    for (const w of data.weighments) {
      const wStatus = w.isEstimated ? 'estimated' : w.isOfficialLoading || w.isOfficialDelivery ? 'official' : 'recorded';
      const dateStr = w.weighmentDate ?? '';
      const fy = dateStr.length >= 7
        ? (() => {
            const yr = Number(dateStr.slice(0, 4));
            const mo = Number(dateStr.slice(5, 7));
            return mo >= 4 ? `${yr}-${String(yr + 1).slice(-2)}` : `${yr - 1}-${String(yr).slice(-2)}`;
          })()
        : settings.activeFinancialYear;
      list.push({
        uid: w.uid,
        kind: 'weighbridge_slip',
        kindLabel: KIND_LABELS.weighbridge_slip,
        number: w.slipNumber,
        date: dateStr,
        financialYear: fy,
        partyName: w.weighbridgeName ?? '',
        amount: null,
        metricText: `${w.netWeightMT.toFixed(3)} ${w.unit ?? 'MT'}`,
        status: wStatus,
        statusLabel: getUnifiedStatusLabel('weighbridge_slip', wStatus),
        isImmutable: false,
        linkedRef: [w.tripNumber, w.vehicleNumber].filter(Boolean).join(' · ') || '—',
        vehicleNumber: w.vehicleNumber,
        tripNumber: w.tripNumber,
        moduleLink: 'transport',
        rawWeighment: w,
      });
    }

    for (const dc of data.deliveryChallans) {
      list.push({
        uid: dc.uid,
        kind: 'delivery_challan',
        kindLabel: KIND_LABELS.delivery_challan,
        number: dc.challanNumber,
        date: dc.challanDate ?? '',
        financialYear: dc.financialYear ?? '',
        partyName: dc.consigneeName ?? '',
        amount: null,
        metricText: `${dc.totalQuantity} ${dc.unit}`,
        status: dc.status,
        statusLabel: getUnifiedStatusLabel('delivery_challan', dc.status),
        isImmutable: Boolean(dc.isImmutable),
        linkedRef: [dc.tripNumber, dc.vehicleNumber, dc.salesInvoiceNumber].filter(Boolean).join(' · ') || '—',
        vehicleNumber: dc.vehicleNumber,
        transporterName: dc.transporterName,
        tripNumber: dc.tripNumber,
        moduleLink: 'dispatches',
        rawChallan: dc,
      });
    }

    for (const d of data.dispatches) {
      list.push({
        uid: d.uid,
        kind: 'dispatch',
        kindLabel: KIND_LABELS.dispatch,
        number: d.challanNumber,
        date: d.dispatchDate ?? '',
        financialYear: d.financialYear ?? '',
        partyName: d.transporterName || d.deliveryLocation || '—',
        amount: null,
        metricText: `${d.dispatchedQuantityMT} ${d.unit ?? 'MT'}`,
        status: d.status,
        statusLabel: getUnifiedStatusLabel('dispatch', d.status),
        isImmutable: false,
        linkedRef: [d.tripNumber, d.vehicleNumber, d.salesInvoiceNumber].filter(Boolean).join(' · ') || '—',
        vehicleNumber: d.vehicleNumber,
        transporterName: d.transporterName,
        tripNumber: d.tripNumber,
        moduleLink: 'dispatches',
        rawDispatch: d,
      });
    }

    for (const ewb of data.ewayBills) {
      list.push({
        uid: ewb.uid,
        kind: 'eway_bill',
        kindLabel: KIND_LABELS.eway_bill,
        number: ewb.portalEwbNumber ? `${ewb.localRefNumber} (#${ewb.portalEwbNumber})` : ewb.localRefNumber,
        date: ewb.docDate ?? '',
        financialYear: ewb.financialYear ?? '',
        partyName: ewb.toTradeName || ewb.fromTradeName || '—',
        amount: ewb.totalInvoiceValue,
        status: ewb.status,
        statusLabel: getUnifiedStatusLabel('eway_bill', ewb.status),
        isImmutable: Boolean(ewb.portalEwbNumber),
        linkedRef: [ewb.docNumber, ewb.vehicleNumber].filter(Boolean).join(' · ') || '—',
        vehicleNumber: ewb.vehicleNumber,
        transporterName: ewb.transporterName,
        moduleLink: 'eway-bill',
        rawEwb: ewb,
      });
    }

    for (const r of data.receipts) {
      list.push({
        uid: r.uid,
        kind: 'payment_receipt',
        kindLabel: KIND_LABELS.payment_receipt,
        number: r.receiptNumber,
        date: r.receiptDate ?? '',
        financialYear: r.financialYear ?? '',
        partyName: r.customerNameSnapshot ?? '',
        amount: r.amount,
        status: r.status ?? 'issued',
        statusLabel: r.status === 'reversed' ? 'Reversed' : 'Issued',
        isImmutable: true,
        linkedRef: r.referenceNumber || r.paymentRefNumber || '—',
        moduleLink: 'payments',
        rawReceipt: r,
      });
    }

    for (const p of data.payments) {
      if (p.partyType === 'customer' && p.linkedReceiptUid) continue;
      list.push({
        uid: p.uid,
        kind: 'payment_voucher',
        kindLabel: KIND_LABELS.payment_voucher,
        number: p.referenceNumber,
        date: p.paymentDate ?? '',
        financialYear: p.financialYear ?? '',
        partyName: p.partyNameSnapshot ?? '',
        amount: p.amount,
        status: p.status ?? 'posted',
        statusLabel: p.status === 'reversed' ? 'Reversed' : p.status === 'cancelled' ? 'Cancelled' : 'Posted',
        isImmutable: false,
        linkedRef: p.bankOrUpiRef || p.mode,
        moduleLink: 'payments',
        rawPayment: p,
      });
    }

    for (const ex of data.expenses) {
      list.push({
        uid: ex.uid,
        kind: 'expense_voucher',
        kindLabel: KIND_LABELS.expense_voucher,
        number: ex.expenseNumber,
        date: ex.expenseDate ?? '',
        financialYear: ex.financialYear ?? '',
        partyName: ex.paidTo || '—',
        amount: ex.amount,
        status: ex.status ?? 'posted',
        statusLabel: ex.status === 'cancelled' ? 'Cancelled' : 'Posted',
        isImmutable: false,
        linkedRef: ex.linkedTripNumber || ex.categoryLabel || ex.category,
        moduleLink: 'expenses',
        rawExpense: ex,
      });
    }

    for (const adv of data.advances) {
      list.push({
        uid: adv.uid,
        kind: 'advance_voucher',
        kindLabel: KIND_LABELS.advance_voucher,
        number: adv.advanceNumber,
        date: adv.advanceDate ?? '',
        financialYear: adv.financialYear ?? '',
        partyName: adv.partyNameSnapshot ?? '',
        amount: adv.originalAmount,
        status: adv.status,
        statusLabel: adv.status.replace(/_/g, ' '),
        isImmutable: false,
        linkedRef: adv.referenceNumber || adv.partyType,
        moduleLink: 'payments',
        rawAdvance: adv,
      });
    }

    return list.sort((a, b) => (b.date ?? '').localeCompare(a.date ?? '') || (b.number ?? '').localeCompare(a.number ?? ''));
  }, [data, settings.activeFinancialYear]);

  const availableFYs = React.useMemo(() => {
    const s = new Set<string>([settings.activeFinancialYear]);
    for (const r of rows) {
      if (r.financialYear) s.add(r.financialYear);
    }
    return Array.from(s).sort().reverse();
  }, [rows, settings.activeFinancialYear]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (kindFilter !== 'all' && r.kind !== kindFilter) return false;
      if (fyFilter !== 'all' && r.financialYear !== fyFilter) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (dateFrom && r.date < dateFrom) return false;
      if (dateTo && r.date > dateTo) return false;
      if (!q) return true;
      return (
        (r.number ?? '').toLowerCase().includes(q) ||
        (r.partyName ?? '').toLowerCase().includes(q) ||
        (r.linkedRef ?? '').toLowerCase().includes(q) ||
        (r.vehicleNumber ?? '').toLowerCase().includes(q) ||
        (r.transporterName ?? '').toLowerCase().includes(q) ||
        (r.tripNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [rows, search, kindFilter, fyFilter, statusFilter, dateFrom, dateTo]);

  const openRowPdf = async (row: UnifiedDocumentRow) => {
    try {
      let bytes: Uint8Array;
      if (row.rawSalesInv) {
        bytes = await generateSalesDocumentPdf(row.rawSalesInv, data?.biz);
      } else if (row.rawPurchaseInv) {
        bytes = await generatePurchaseInvoiceRecordPdf(row.rawPurchaseInv, data?.biz);
      } else if (row.rawPo) {
        bytes = await generatePurchaseOrderPdf(row.rawPo, data?.biz);
      } else if (row.rawSo) {
        bytes = await generateSalesOrderPdf(row.rawSo, {
          title: row.kind === 'order_confirmation' ? 'Order Confirmation' : 'Sales Order',
          businessFallback: data?.biz,
        });
      } else if (row.rawLorryHire) {
        bytes = await generateLorryHireVoucherPdf(row.rawLorryHire, data?.biz);
      } else if (row.rawTrip) {
        const linkedWeighments = (data?.weighments ?? []).filter(
          (w) => w.tripUid === row.rawTrip!.uid
        );
        bytes = await generateTripSheetPdf(row.rawTrip, linkedWeighments, data?.biz);
      } else if (row.rawWeighment) {
        bytes = await generateWeighbridgeSlipPdf(row.rawWeighment, data?.biz);
      } else if (row.rawChallan) {
        bytes = await generateDeliveryChallanPdf(row.rawChallan, data?.biz);
      } else if (row.rawEwb) {
        bytes = await generateEwayBillSummaryPdf(row.rawEwb, data?.biz);
      } else if (row.rawReceipt) {
        bytes = await generateCustomerReceiptPdf(row.rawReceipt, data?.biz);
      } else if (row.rawPayment) {
        const title =
          row.rawPayment.partyType === 'supplier'
            ? 'SUPPLIER PAYMENT VOUCHER'
            : row.rawPayment.partyType === 'transporter'
              ? 'TRANSPORTER PAYMENT VOUCHER'
              : 'PAYMENT VOUCHER';
        bytes = await generatePaymentVoucherPdf(row.rawPayment, title, data?.biz);
      } else if (row.rawExpense) {
        bytes = await generateExpenseVoucherPdf(row.rawExpense, data?.biz);
      } else if (row.rawAdvance) {
        bytes = await generateAdvanceStatementPdf([row.rawAdvance], data?.biz);
      } else if (row.rawDispatch) {
        if (row.rawDispatch.deliveryChallanUid) {
          const dc = (data?.deliveryChallans ?? []).find(
            (c) => c.uid === row.rawDispatch!.deliveryChallanUid
          );
          if (dc) {
            bytes = await generateDeliveryChallanPdf(dc, data?.biz);
          } else {
            throw new Error('Open this dispatch in Dispatches & Challans to issue its Delivery Challan PDF.');
          }
        } else {
          throw new Error('No Delivery Challan PDF linked to this dispatch yet. Issue a Delivery Challan in Dispatches & Challans.');
        }
      } else {
        throw new Error('No PDF generator available for this document.');
      }

      setPreviewTitle(`${row.kindLabel} — ${row.number}`);
      setPreviewFile(`${row.number.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate PDF.');
    }
  };

  const openSummaryPdf = async (type: 'purchase' | 'sales') => {
    try {
      const bytes =
        type === 'purchase'
          ? await generatePurchaseSummaryPdf(data?.purchaseOrders ?? [], data?.biz)
          : await generateSalesSummaryPdf(data?.salesOrders ?? [], data?.biz);
      setPreviewTitle(type === 'purchase' ? 'Purchase Summary Report' : 'Sales Summary Report');
      setPreviewFile(`${type}_summary_${settings.activeFinancialYear}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate summary PDF.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            System &amp; Records · Cloud A4 Archive
          </p>
          <div className="flex items-center gap-2">
            <FolderOpen className="h-6 w-6 text-primary" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
              A4 Document Centre
            </h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Unified searchable library for invoices, proformas, supplier bills, credit/debit notes,
            orders, lorry hire vouchers, trip sheets, weighbridge slips, delivery challans,
            dispatches, and E-Way Bill preparation summaries.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => void loadDocuments()}>
            <RefreshCw className="h-4 w-4" />
            Refresh
          </Button>
          <Button type="button" variant="outline" onClick={() => void openSummaryPdf('purchase')}>
            <FileText className="h-4 w-4" />
            Purchase Summary PDF
          </Button>
          <Button type="button" variant="outline" onClick={() => void openSummaryPdf('sales')}>
            <FileText className="h-4 w-4" />
            Sales Summary PDF
          </Button>
        </div>
      </div>

      {loadError && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
          <span>{loadError}</span>
          <Button type="button" size="sm" variant="outline" onClick={() => void loadDocuments()}>
            Retry
          </Button>
        </div>
      )}

      <Card>
        <CardHeader className="pb-3">
          <CardTitle>All Business Documents ({filtered.length})</CardTitle>
          <CardDescription>
            Every PDF is generated from saved Cloudflare D1 records and immutable snapshots.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-6">
            <Input
              type="search"
              placeholder="Search doc no, party, vehicle, transporter, trip..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="lg:col-span-2"
            />
            <SelectNative value={kindFilter} onChange={(e) => setKindFilter(e.target.value)}>
              <option value="all">All Document Types</option>
              <option value="tax_invoice">Tax Invoices</option>
              <option value="proforma_invoice">Proforma Invoices</option>
              <option value="purchase_invoice">Purchase Invoices</option>
              <option value="credit_note">Credit Notes</option>
              <option value="debit_note">Debit Notes</option>
              <option value="purchase_order">Purchase Orders</option>
              <option value="sales_order">Sales Orders</option>
              <option value="order_confirmation">Order Confirmations</option>
              <option value="lorry_hire">Lorry Hire Vouchers</option>
              <option value="trip_sheet">Trip Sheets</option>
              <option value="weighbridge_slip">Weighbridge Slips</option>
              <option value="delivery_challan">Delivery Challans</option>
              <option value="dispatch">Dispatch Records</option>
              <option value="eway_bill">E-Way Bill Summaries</option>
              <option value="payment_receipt">Customer Receipts</option>
              <option value="payment_voucher">Payment Vouchers</option>
              <option value="expense_voucher">Expense Vouchers</option>
              <option value="advance_voucher">Advance Vouchers</option>
            </SelectNative>
            <SelectNative value={fyFilter} onChange={(e) => setFyFilter(e.target.value)}>
              <option value="all">All FYs</option>
              {availableFYs.map((fy) => (
                <option key={fy} value={fy}>
                  FY {fy}
                </option>
              ))}
            </SelectNative>
            <SelectNative value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              <option value="confirmed">Confirmed</option>
              <option value="issued">Issued</option>
              <option value="converted">Converted</option>
              <option value="finalized">Finalized</option>
              <option value="planned">Planned</option>
              <option value="assigned">Vehicle Assigned</option>
              <option value="loaded">Loaded</option>
              <option value="dispatched">Dispatched</option>
              <option value="in_transit">In Transit</option>
              <option value="partially_delivered">Partially Delivered</option>
              <option value="delivered">Delivered</option>
              <option value="completed">Completed</option>
              <option value="local_draft">EWB Local Draft</option>
              <option value="ready_for_export">EWB Ready for Export</option>
              <option value="exported">EWB Exported</option>
              <option value="government_ewb_generated">Gov EWB Generated</option>
              <option value="official">Official Weighment</option>
              <option value="estimated">Estimated Weighment</option>
              <option value="cancelled">Cancelled</option>
            </SelectNative>
            <div className="flex gap-1.5">
              <Input
                type="date"
                aria-label="From date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
              />
              <Input
                type="date"
                aria-label="To date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
              />
            </div>
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-md border border-border px-4 py-10 text-center text-sm text-muted-foreground">
              No documents match your active filters.
            </div>
          ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Document No</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Party</TableHead>
                <TableHead>Reference</TableHead>
                <TableHead className="text-right">Value / Qty</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {false ? (
                <TableRow>
                  <TableCell colSpan={8} className="py-10 text-center text-sm text-muted-foreground">
                    No documents match your active filters.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((row, idx) => (
                  <TableRow key={`${row.kind}-${row.uid}-${idx}`}>
                    <TableCell className="font-mono text-xs font-medium text-navy-900 whitespace-nowrap">
                      {row.number}
                    </TableCell>
                    <TableCell className="text-xs whitespace-nowrap">{row.kindLabel}</TableCell>
                    <TableCell className="text-xs whitespace-nowrap">
                      {formatDateIN(row.date)}
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate text-sm font-medium">
                      {row.partyName}
                    </TableCell>
                    <TableCell className="max-w-[180px] truncate font-mono text-xs text-muted-foreground">
                      {row.linkedRef}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap">
                      {row.amount !== null ? formatINR(row.amount) : (row.metricText ?? '—')}
                    </TableCell>
                    <TableCell className="text-xs font-medium whitespace-nowrap">
                      {row.statusLabel}
                    </TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setDetailRow(row)}
                        >
                          <Eye className="h-3.5 w-3.5" />
                          View
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => void openRowPdf(row)}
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
          )}
        </CardContent>
      </Card>

      {/* Detail Modal */}
      <Dialog open={Boolean(detailRow)} onOpenChange={(o) => !o && setDetailRow(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          {detailRow && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono">{detailRow.number}</DialogTitle>
                <DialogDescription>
                  {detailRow.kindLabel} · FY {detailRow.financialYear} ·{' '}
                  {formatDateIN(detailRow.date)}
                  {detailRow.isImmutable ? ' · Immutable Snapshot' : ''}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 text-xs">
                <div className="rounded-md border border-border bg-muted/20 p-3 grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-muted-foreground">Party:</span>{' '}
                    <strong className="text-foreground">{detailRow.partyName}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground">
                      {detailRow.amount !== null ? 'Total:' : 'Quantity:'}
                    </span>{' '}
                    <strong className="font-mono text-foreground">
                      {detailRow.amount !== null
                        ? formatINR(detailRow.amount)
                        : (detailRow.metricText ?? '—')}
                    </strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Status:</span>{' '}
                    <strong className="text-foreground">{detailRow.statusLabel}</strong>
                  </div>
                  <div>
                    <span className="text-muted-foreground">Reference:</span>{' '}
                    <span className="font-mono">{detailRow.linkedRef}</span>
                  </div>
                  {detailRow.vehicleNumber && (
                    <div>
                      <span className="text-muted-foreground">Vehicle:</span>{' '}
                      <span className="font-mono">{detailRow.vehicleNumber}</span>
                    </div>
                  )}
                  {detailRow.transporterName && (
                    <div>
                      <span className="text-muted-foreground">Transporter:</span>{' '}
                      <span>{detailRow.transporterName}</span>
                    </div>
                  )}
                </div>

                {(detailRelations ?? []).length > 0 && (
                  <div className="rounded-md border border-border p-3 space-y-1">
                    <div className="font-semibold text-navy-900">Linked Documents</div>
                    {(detailRelations ?? []).map((rel) => (
                      <div key={rel.uid} className="font-mono text-[11px] text-muted-foreground">
                        {rel.sourceNumber} &rarr; {rel.targetNumber} (
                        {rel.relationType.replace(/_/g, ' ')})
                      </div>
                    ))}
                  </div>
                )}

                <div className="rounded-md border border-border p-3 space-y-1">
                  <div className="font-semibold text-navy-900">Audit Events</div>
                  {(detailLogs ?? []).length === 0 ? (
                    <div className="text-muted-foreground">No audit entries recorded.</div>
                  ) : (
                    (detailLogs ?? []).map((log) => (
                      <div key={log.uid} className="flex justify-between gap-2">
                        <span>{log.summary}</span>
                        <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                          {new Date(log.timestamp).toLocaleString('en-IN')}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
              <DialogFooter className="flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    onNavigate(detailRow.moduleLink);
                    setDetailRow(null);
                  }}
                >
                  <ExternalLink className="h-4 w-4" />
                  Open in Module
                </Button>
                <Button type="button" onClick={() => void openRowPdf(detailRow)}>
                  <FileText className="h-4 w-4" />
                  Preview / Download PDF
                </Button>
              </DialogFooter>
            </>
          )}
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
