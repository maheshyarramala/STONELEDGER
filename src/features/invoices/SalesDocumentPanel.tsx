import React from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  ArrowRightLeft,
  Ban,
  CheckCircle2,
  Eye,
  FileText,
  Lock,
  Plus,
  Trash2,
} from 'lucide-react';
import { createUid } from '@/src/db/database';
import { INDIAN_STATES } from '@/src/db/indianStates';
import { getDocumentStatusLabel } from '@/src/db/invoices';
import {
  cancelCloudSalesDocument,
  convertCloudProformaToTaxInvoiceDraft,
  deleteCloudSalesDraft,
  finalizeCloudSalesInvoice,
  getCloudSalesOrderInvoicedQuantities,
  issueCloudProforma,
  loadCloudSalesInvoiceRecords,
  saveCloudSalesInvoiceDraft,
  type CloudSalesInvoice,
} from '@/src/lib/cloudSalesInvoices';
import { listAllCloudRecords } from '@/src/lib/cloudData';
import type {
  AppSettings,
  AuditLogEntry,
  BusinessProfile,
  Customer,
  Product,
  SalesInvoice,
  SalesOrder,
  Supplier,
  Transporter,
  Vehicle,
  TransactionModel,
} from '@/src/db/types';
import { formatDateIN, formatINR, getTodayISO, roundWeight } from '@/src/lib/format';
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

interface SalesDocumentPanelProps {
  mode: 'tax_invoice' | 'proforma_invoice';
  settings: AppSettings;
  businessProfile?: BusinessProfile;
  customers: Customer[];
  suppliers: Supplier[];
  products: Product[];
  salesOrders: SalesOrder[];
}

export function SalesDocumentPanel({
  mode,
  settings,
  businessProfile,
  customers,
  suppliers,
  products,
  salesOrders,
}: SalesDocumentPanelProps) {
  const isProforma = mode === 'proforma_invoice';

  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('all');
  const [fyFilter, setFyFilter] = React.useState(settings.activeFinancialYear);

  const [formOpen, setFormOpen] = React.useState(false);
  const [editingUid, setEditingUid] = React.useState<string | undefined>(undefined);
  const [salesOrderUid, setSalesOrderUid] = React.useState('');
  const [customerUid, setCustomerUid] = React.useState('');
  const [billToPartyUid, setBillToPartyUid] = React.useState('');
  const [shipToPartyUid, setShipToPartyUid] = React.useState('');
  const [supplierUid, setSupplierUid] = React.useState('');
  const [transactionModel, setTransactionModel] = React.useState<TransactionModel>(
    settings.defaultTransactionModel
  );
  const [invoiceDate, setInvoiceDate] = React.useState(getTodayISO());
  const [dueDate, setDueDate] = React.useState('');
  const [paymentTermsDays, setPaymentTermsDays] = React.useState(15);
  const [placeOfSupplyStateCode, setPlaceOfSupplyStateCode] = React.useState(
    businessProfile?.address.stateCode ?? ''
  );
  const [reverseCharge, setReverseCharge] = React.useState(false);
  const [roundOffEnabled, setRoundOffEnabled] = React.useState(true);
  const [invoiceDiscountPercent, setInvoiceDiscountPercent] = React.useState(0);
  const [invoiceDiscountAmount, setInvoiceDiscountAmount] = React.useState(0);
  const [vehicleNumber, setVehicleNumber] = React.useState('');
  const [transporterName, setTransporterName] = React.useState('');
  const [termsAndConditions, setTermsAndConditions] = React.useState(
    businessProfile?.defaultInvoiceTerms ?? ''
  );
  const [declaration, setDeclaration] = React.useState(businessProfile?.defaultGstNote ?? '');
  const [notes, setNotes] = React.useState('');
  const [lines, setLines] = React.useState<GstLineInput[]>([]);
  const [maxQtyByLineId, setMaxQtyByLineId] = React.useState<Record<string, number> | undefined>(
    undefined
  );
  const [busy, setBusy] = React.useState(false);

  const [detailDoc, setDetailDoc] = React.useState<SalesInvoice | null>(null);
  const [cancelTarget, setCancelTarget] = React.useState<SalesInvoice | null>(null);
  const [cancelReason, setCancelReason] = React.useState('');
  const [deleteTarget, setDeleteTarget] = React.useState<SalesInvoice | null>(null);
  const [finalizeTarget, setFinalizeTarget] = React.useState<SalesInvoice | null>(null);

  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);

  const [cloudRows, setCloudRows] = React.useState<CloudSalesInvoice[]>([]);
  const [savedVehicles, setSavedVehicles] = React.useState<Vehicle[]>([]);
  const [savedTransporters, setSavedTransporters] = React.useState<Transporter[]>([]);
  const [detailAuditLogs, setDetailAuditLogs] = React.useState<AuditLogEntry[]>([]);
  const [detailNotes, setDetailNotes] = React.useState<SalesInvoice[]>([]);
  const [cloudLoading, setCloudLoading] = React.useState(true);
  const [cloudError, setCloudError] = React.useState<string | null>(null);

  const refreshCloudData = React.useCallback(async () => {
    setCloudError(null);
    try {
      const [documents, vehicles, transporters] = await Promise.all([
        loadCloudSalesInvoiceRecords(mode),
        listAllCloudRecords<Vehicle>('vehicles'),
        listAllCloudRecords<Transporter>('transporters'),
      ]);
      setCloudRows(documents);
      setSavedVehicles(vehicles.map((row) => row.record));
      setSavedTransporters(transporters.map((row) => row.record));
    } catch (error) {
      setCloudError(error instanceof Error ? error.message : 'Unable to load sales documents from the central database.');
      throw error;
    } finally {
      setCloudLoading(false);
    }
  }, [mode]);

  React.useEffect(() => {
    void refreshCloudData().catch(() => undefined);
  }, [refreshCloudData]);

  React.useEffect(() => {
    let active = true;
    if (!detailDoc) {
      setDetailAuditLogs([]);
      setDetailNotes([]);
      return () => { active = false; };
    }
    void Promise.all([
      listAllCloudRecords<AuditLogEntry>('auditLogs'),
      isProforma ? Promise.resolve([]) : listAllCloudRecords<SalesInvoice>('salesInvoices'),
    ]).then(([logs, invoices]) => {
      if (!active) return;
      setDetailAuditLogs(logs.map((row) => row.record).filter((row) => row.entityUid === detailDoc.uid).sort((a, b) => b.timestamp.localeCompare(a.timestamp)));
      setDetailNotes(invoices.map((row) => row.record).filter((row) => row.originalInvoiceUid === detailDoc.uid));
    }).catch((error) => {
      if (active) toast.error(error instanceof Error ? error.message : 'Unable to load cloud document history.');
    });
    return () => { active = false; };
  }, [detailDoc?.uid, isProforma]);

  const docs = React.useMemo(() => cloudRows.map((row) => row.record), [cloudRows]);

  const availableFYs = React.useMemo(() => {
    const set = new Set<string>([settings.activeFinancialYear]);
    for (const d of docs ?? []) set.add(d.financialYear);
    return Array.from(set).sort().reverse();
  }, [docs, settings.activeFinancialYear]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (docs ?? []).filter((d) => {
      if (fyFilter !== 'all' && d.financialYear !== fyFilter) return false;
      if (statusFilter !== 'all' && d.status !== statusFilter) return false;
      if (!q) return true;
      return (
        d.invoiceNumber.toLowerCase().includes(q) ||
        d.billToSnapshot.legalName.toLowerCase().includes(q) ||
        (d.salesOrderNumber ?? '').toLowerCase().includes(q)
      );
    });
  }, [docs, fyFilter, statusFilter, search]);

  const summary = React.useMemo(() => {
    const active = filtered.filter((d) => d.status !== 'cancelled');
    return {
      count: filtered.length,
      draftCount: filtered.filter((d) => d.status === 'draft').length,
      taxable: active.reduce((s, d) => s + d.taxableValue, 0),
      gst: active.reduce((s, d) => s + (d.cgstTotal + d.sgstTotal + d.igstTotal), 0),
      total: active.reduce((s, d) => s + d.totalAmount, 0),
    };
  }, [filtered]);

  const liveGst = React.useMemo(
    () =>
      calculateGstDocument({
        supplierStateCode: businessProfile?.address.stateCode ?? '',
        placeOfSupplyStateCode,
        lines,
        invoiceDiscountPercent,
        invoiceDiscountAmount: invoiceDiscountPercent > 0 ? 0 : invoiceDiscountAmount,
        roundOffEnabled,
        requireGstRateForAllLines: true,
      }),
    [
      businessProfile?.address.stateCode,
      placeOfSupplyStateCode,
      lines,
      invoiceDiscountPercent,
      invoiceDiscountAmount,
      roundOffEnabled,
    ]
  );

  const loadFromSalesOrder = async (soUid: string, excludeInvUid?: string) => {
    setSalesOrderUid(soUid);
    if (!soUid) {
      setMaxQtyByLineId(undefined);
      return;
    }
    const so = salesOrders.find((o) => o.uid === soUid);
    if (!so) return;

    setCustomerUid(so.customerUid);
    setBillToPartyUid(so.billingPartyUid || so.customerUid);
    setShipToPartyUid(so.shipToPartyUid || so.customerUid);
    setSupplierUid(so.supplierUid || '');
    setTransactionModel(so.transactionModel);
    setPlaceOfSupplyStateCode(
      so.placeOfSupplyStateCode ||
        so.deliveryAddressSnapshot?.stateCode ||
        so.billingAddressSnapshot?.stateCode ||
        ''
    );
    setPaymentTermsDays(so.paymentTermsDays);
    setInvoiceDiscountPercent(so.orderDiscountPercent ?? 0);
    setInvoiceDiscountAmount(
      (so.orderDiscountPercent ?? 0) > 0 ? 0 : (so.orderDiscountAmount ?? 0)
    );

    const invoicedByLine = !isProforma
      ? await getCloudSalesOrderInvoicedQuantities(so.uid, excludeInvUid)
      : {};

    const maxMap: Record<string, number> = {};
    const nextLines: GstLineInput[] = [];
    for (const item of so.items) {
      const remaining = Math.max(0, roundWeight(item.quantity - (invoicedByLine[item.id] ?? 0)));
      maxMap[item.id] = remaining;
      if (isProforma || remaining > 0) {
        const prod = products.find((p) => p.uid === item.productUid);
        nextLines.push({
          id: createUid('li'),
          productUid: item.productUid,
          productName: item.productName,
          description: item.description,
          hsnCode: item.hsnCode || prod?.hsnCode || '',
          unit: item.unit,
          customUnitLabel: item.customUnitLabel,
          sourceOrderLineId: item.id,
          quantity: isProforma ? item.quantity : remaining,
          rate: item.rate,
          discountPercent: item.discountPercent,
          discountAmount: item.discountPercent > 0 ? 0 : item.discountAmount,
          gstRatePercent:
            typeof item.gstRatePercent === 'number' ? item.gstRatePercent : (prod?.gstRatePercent ?? null),
        });
      }
    }
    setMaxQtyByLineId(!isProforma ? maxMap : undefined);
    setLines(nextLines);
    if (!isProforma && nextLines.length === 0) {
      toast.info(`Sales Order ${so.orderNumber} is already fully invoiced.`);
    }
  };

  const openCreate = () => {
    setEditingUid(undefined);
    setSalesOrderUid('');
    setCustomerUid('');
    setBillToPartyUid('');
    setShipToPartyUid('');
    setSupplierUid('');
    setTransactionModel(settings.defaultTransactionModel);
    setInvoiceDate(getTodayISO());
    setDueDate('');
    setPaymentTermsDays(15);
    setPlaceOfSupplyStateCode(businessProfile?.address.stateCode ?? '');
    setReverseCharge(false);
    setRoundOffEnabled(true);
    setInvoiceDiscountPercent(0);
    setInvoiceDiscountAmount(0);
    setVehicleNumber('');
    setTransporterName('');
    setTermsAndConditions(businessProfile?.defaultInvoiceTerms ?? '');
    setDeclaration(businessProfile?.defaultGstNote ?? '');
    setNotes('');
    setMaxQtyByLineId(undefined);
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

  const openEdit = async (doc: SalesInvoice) => {
    setEditingUid(doc.uid);
    setSalesOrderUid(doc.salesOrderUid ?? '');
    setCustomerUid(doc.customerUid);
    setBillToPartyUid(doc.billToSnapshot.uid || doc.customerUid);
    setShipToPartyUid(doc.shipToSnapshot.uid || doc.customerUid);
    setSupplierUid(doc.supplierUid ?? '');
    setTransactionModel(doc.transactionModel);
    setInvoiceDate(doc.invoiceDate);
    setDueDate(doc.dueDate ?? '');
    setPaymentTermsDays(doc.paymentTermsDays ?? 15);
    setPlaceOfSupplyStateCode(doc.placeOfSupplyStateCode);
    setReverseCharge(doc.reverseCharge);
    setRoundOffEnabled(doc.roundOffEnabled !== false);
    setInvoiceDiscountPercent(doc.invoiceDiscountPercent ?? 0);
    setInvoiceDiscountAmount(
      (doc.invoiceDiscountPercent ?? 0) > 0 ? 0 : (doc.invoiceDiscountAmount ?? 0)
    );
    setVehicleNumber(doc.vehicleNumber ?? '');
    setTransporterName(doc.transporterName ?? '');
    setTermsAndConditions(doc.termsAndConditions ?? '');
    setDeclaration(doc.declaration ?? '');
    setNotes(doc.notes ?? '');

    if (!isProforma && doc.salesOrderUid) {
      const so = salesOrders.find((o) => o.uid === doc.salesOrderUid);
      if (so) {
        const invoiced = await getCloudSalesOrderInvoicedQuantities(so.uid, doc.uid);
        const maxMap: Record<string, number> = {};
        for (const item of so.items) {
          maxMap[item.id] = Math.max(0, roundWeight(item.quantity - (invoiced[item.id] ?? 0)));
        }
        setMaxQtyByLineId(maxMap);
      }
    } else {
      setMaxQtyByLineId(undefined);
    }

    setLines(
      doc.items.map((item) => ({
        id: item.id,
        productUid: item.productUid,
        productName: item.productName,
        description: item.description,
        hsnCode: item.hsnCode,
        unit: item.unit,
        customUnitLabel: item.customUnitLabel,
        sourceOrderLineId: item.sourceOrderLineId,
        sourceProformaLineId: item.sourceProformaLineId,
        quantity: item.quantity,
        rate: item.rate,
        discountPercent: item.discountPercent ?? 0,
        discountAmount: (item.discountPercent ?? 0) > 0 ? 0 : item.discountAmount,
        gstRatePercent: item.gstRateConfigured === false ? null : item.gstRatePercent,
      }))
    );
    setFormOpen(true);
  };

  const buildSaveInput = () => ({
    id: editingUid,
    documentKind: mode,
    invoiceDate,
    dueDate: dueDate || undefined,
    paymentTermsDays,
    transactionModel,
    salesOrderUid: salesOrderUid || undefined,
    customerUid,
    billToPartyUid: billToPartyUid || customerUid,
    shipToPartyUid: shipToPartyUid || customerUid,
    supplierUid: supplierUid || undefined,
    placeOfSupplyStateCode,
    reverseCharge,
    vehicleNumber: vehicleNumber.trim().toUpperCase() || undefined,
    transporterName: transporterName.trim() || undefined,
    lines,
    invoiceDiscountPercent,
    invoiceDiscountAmount,
    roundOffEnabled,
    termsAndConditions,
    declaration,
    notes,
  });

  const handleSave = async () => {
    if (!customerUid) {
      toast.error('Select a customer first.');
      return;
    }
    setBusy(true);
    try {
      const current = editingUid ? cloudRows.find((row) => row.uid === editingUid) : undefined;
      const saved = await saveCloudSalesInvoiceDraft(buildSaveInput(), current);
      await refreshCloudData();
      toast.success(
        editingUid
          ? `Updated ${saved.invoiceNumber}`
          : isProforma
          ? `Created Proforma ${saved.invoiceNumber}`
          : `Saved draft ${saved.invoiceNumber} (final invoice number not yet consumed)`
      );
      setFormOpen(false);
      if (detailDoc?.uid === saved.uid) setDetailDoc(saved);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save document.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveAndPost = async () => {
    if (!customerUid) {
      toast.error('Select a customer first.');
      return;
    }
    setBusy(true);
    try {
      const current = editingUid ? cloudRows.find((row) => row.uid === editingUid) : undefined;
      const saved = await saveCloudSalesInvoiceDraft(buildSaveInput(), current);
      const latestRows = await loadCloudSalesInvoiceRecords('tax_invoice');
      const latest = latestRows.find((row) => row.uid === saved.uid);
      if (!latest) throw new Error('Saved draft could not be reloaded from the central database.');
      const posted = await finalizeCloudSalesInvoice(latest);
      await refreshCloudData();
      toast.success(
        `Posted Tax Invoice ${posted.invoiceNumber}${
          posted.vehicleNumber ? ` (Vehicle ${posted.vehicleNumber})` : ''
        } with immutable snapshot.`
      );
      setFormOpen(false);
      if (detailDoc?.uid === posted.uid) setDetailDoc(posted);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to post invoice.');
    } finally {
      setBusy(false);
    }
  };

  const handleFinalizeConfirm = async () => {
    if (!finalizeTarget?.uid) return;
    setBusy(true);
    try {
      const current = cloudRows.find((row) => row.uid === finalizeTarget.uid);
      if (!current) throw new Error('Document is no longer available in the central database. Refresh and try again.');
      const updated = isProforma
        ? await issueCloudProforma(current)
        : await finalizeCloudSalesInvoice(current);
      await refreshCloudData();
      toast.success(
        isProforma
          ? `Issued Proforma ${updated.invoiceNumber}`
          : `Finalized Tax Invoice ${updated.invoiceNumber} with immutable snapshot.`
      );
      setFinalizeTarget(null);
      if (detailDoc?.uid === updated.uid) setDetailDoc(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to finalize.');
    } finally {
      setBusy(false);
    }
  };

  const handleConvertProforma = async (proforma: SalesInvoice) => {
    setBusy(true);
    try {
      const { proforma: updatedProforma, taxInvoiceDraft } =
        await convertCloudProformaToTaxInvoiceDraft(proforma.uid);
      await refreshCloudData();
      toast.success(
        `Converted ${updatedProforma.invoiceNumber} to Draft Tax Invoice ${taxInvoiceDraft.invoiceNumber}. Switch to Tax Invoices tab to review & finalize.`
      );
      if (detailDoc?.uid === updatedProforma.uid) setDetailDoc(updatedProforma);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to convert proforma.');
    } finally {
      setBusy(false);
    }
  };

  const handleCancelConfirm = async () => {
    if (!cancelTarget?.uid) return;
    setBusy(true);
    try {
      const current = cloudRows.find((row) => row.uid === cancelTarget.uid);
      if (!current) throw new Error('Document is no longer available in the central database. Refresh and try again.');
      const updated = await cancelCloudSalesDocument(current, cancelReason);
      await refreshCloudData();
      toast.success(`Cancelled ${updated.invoiceNumber}. Number preserved.`);
      setCancelTarget(null);
      setCancelReason('');
      if (detailDoc?.uid === updated.uid) setDetailDoc(updated);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to cancel document.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteConfirm = async () => {
    if (!deleteTarget?.uid) return;
    setBusy(true);
    try {
      const current = cloudRows.find((row) => row.uid === deleteTarget.uid);
      if (!current) throw new Error('Document is no longer available in the central database. Refresh and try again.');
      await deleteCloudSalesDraft(current);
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
      setPreviewTitle(`${isProforma ? 'Proforma Invoice' : 'Tax Invoice'} — ${doc.invoiceNumber}`);
      setPreviewFile(`${doc.invoiceNumber.replace(/[\/\\]/g, '_')}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate PDF.');
    }
  };

  const confirmedOrders = salesOrders.filter(
    (so) => so.status !== 'cancelled' && (isProforma || so.status !== 'draft')
  );
  const orderOptions = confirmedOrders.map((so) => ({
    value: so.uid,
    label: `${so.orderNumber} — ${so.customerNameSnapshot}`,
    sublabel: `${so.totalQuantity} units | ${formatINR(so.totalAmount)} | ${so.status}`,
  }));
  const customerOptions = customers.map((c) => ({
    value: c.uid,
    label: c.legalName,
    sublabel: `${c.billingAddress.city}, ${c.billingAddress.state} (${c.billingAddress.stateCode})`,
  }));
  const supplierOptions = suppliers.map((s) => ({
    value: s.uid,
    label: s.factoryName,
    sublabel: s.gstin || 'Unregistered',
  }));

  return (
    <div className="space-y-4">
      {cloudError && (
        <div className="flex flex-col gap-3 rounded-md border border-destructive/40 p-4 text-sm sm:flex-row sm:items-center sm:justify-between">
          <span className="text-destructive">{cloudError}</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void refreshCloudData().catch(() => undefined)}>Retry cloud connection</Button>
        </div>
      )}
      {cloudLoading && <p className="text-sm text-muted-foreground">Loading sales documents from the central database…</p>}
      {isProforma && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
          <strong>Proforma Invoices are NOT Tax Invoices.</strong> They use a separate{' '}
          <span className="font-mono">SL-PRO</span> sequence, never consume tax-invoice numbers, and
          never create receivables. Convert to a Tax Invoice draft when ready to bill.
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">
              {isProforma ? 'Proformas' : 'Tax Invoices'}
            </div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-navy-900">
              {summary.count}
            </div>
            <div className="text-[11px] text-muted-foreground">{summary.draftCount} draft(s)</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Taxable Value (Ex-GST)</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
              {formatINR(summary.taxable, { decimals: false })}
            </div>
            <div className="text-[11px] text-muted-foreground">Excl. cancelled</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">GST Tax Amount</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
              {formatINR(summary.gst, { decimals: false })}
            </div>
            <div className="text-[11px] text-muted-foreground">Separate from revenue</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <div className="text-xs text-muted-foreground">Grand Total (Incl. GST)</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-navy-900">
              {formatINR(summary.total, { decimals: false })}
            </div>
            <div className="text-[11px] text-muted-foreground">FY {fyFilter}</div>
          </CardContent>
        </Card>
      </div>

      {/* Toolbar & Table */}
      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>{isProforma ? 'Proforma Invoices' : 'Sales Tax Invoices'}</CardTitle>
            <CardDescription>
              {isProforma
                ? 'Generate quotations/proformas from sales orders and convert safely without duplicate billing.'
                : 'Draft freely without consuming invoice numbers. Finalize to lock immutable GST snapshots.'}
            </CardDescription>
          </div>
          <Button type="button" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            {isProforma ? 'New Proforma' : 'New Tax Invoice'}
          </Button>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="search"
              placeholder="Search number, customer, or SO..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="sm:max-w-xs"
            />
            <SelectNative
              value={fyFilter}
              onChange={(e) => setFyFilter(e.target.value)}
              className="sm:w-36"
            >
              <option value="all">All FYs</option>
              {availableFYs.map((fy) => (
                <option key={fy} value={fy}>
                  FY {fy}
                </option>
              ))}
            </SelectNative>
            <SelectNative
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="sm:w-40"
            >
              <option value="all">All Statuses</option>
              <option value="draft">Draft</option>
              {isProforma ? (
                <>
                  <option value="issued">Issued</option>
                  <option value="converted">Converted</option>
                </>
              ) : (
                <>
                  <option value="finalized">Finalized</option>
                  <option value="partially_paid">Partially Paid</option>
                  <option value="paid">Paid</option>
                </>
              )}
              <option value="cancelled">Cancelled</option>
            </SelectNative>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Number</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Bill To Party</TableHead>
                <TableHead>Linked SO</TableHead>
                <TableHead>Supply</TableHead>
                <TableHead className="text-right">Taxable</TableHead>
                <TableHead className="text-right">GST</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="py-10 text-center text-sm text-muted-foreground">
                    No {isProforma ? 'proforma invoices' : 'tax invoices'} found for the selected
                    filters.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((doc) => {
                  const tax = doc.cgstTotal + doc.sgstTotal + doc.igstTotal;
                  return (
                    <TableRow key={doc.uid}>
                      <TableCell className="font-mono text-xs font-medium text-navy-900 whitespace-nowrap">
                        {doc.invoiceNumber}
                      </TableCell>
                      <TableCell className="text-xs whitespace-nowrap">
                        {formatDateIN(doc.invoiceDate)}
                      </TableCell>
                      <TableCell className="max-w-[180px] truncate text-sm font-medium">
                        {doc.billToSnapshot.legalName}
                      </TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                        {doc.salesOrderNumber || 'Direct'}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                        {doc.isInterState ? 'IGST' : 'CGST+SGST'}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums">
                        {formatINR(doc.taxableValue)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs tabular-nums text-muted-foreground">
                        {formatINR(tax)}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                        {formatINR(doc.totalAmount)}
                      </TableCell>
                      <TableCell className="text-xs font-medium whitespace-nowrap">
                        <span
                          className={
                            doc.status === 'cancelled'
                              ? 'text-destructive'
                              : doc.status === 'finalized' || doc.status === 'paid'
                              ? 'text-emerald-700'
                              : doc.status === 'converted'
                              ? 'text-primary'
                              : 'text-muted-foreground'
                          }
                        >
                          {getDocumentStatusLabel(doc.status)}
                        </span>
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setDetailDoc(doc)}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => void openPdf(doc)}
                          >
                            <FileText className="h-3.5 w-3.5" />
                            PDF
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Create / Edit Dialog */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {editingUid
                ? `Edit ${isProforma ? 'Proforma Invoice' : 'Draft Tax Invoice'}`
                : isProforma
                ? 'New Proforma Invoice'
                : 'New Sales Tax Invoice'}
            </DialogTitle>
            <DialogDescription>
              {isProforma
                ? 'Separate SL-PRO numbering. Never treated as a tax invoice or receivable.'
                : 'Post directly to assign the consecutive invoice number & lock the GST snapshot, or save as draft.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-5">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Link Sales Order (Optional)</Label>
                <SearchableSelect
                  value={salesOrderUid}
                  onChange={(val) => void loadFromSalesOrder(val)}
                  options={[
                    { value: '', label: 'Direct Entry (No linked Sales Order)' },
                    ...orderOptions,
                  ]}
                  placeholder="Select confirmed sales order..."
                  disabled={Boolean(editingUid)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Transaction Model</Label>
                <SelectNative
                  value={transactionModel}
                  onChange={(e) => setTransactionModel(e.target.value as TransactionModel)}
                >
                  <option value="purchase_resale">Purchase &amp; Resale</option>
                  <option value="commission_agency">Commission / Agency</option>
                  <option value="bill_to_ship_to">Bill-to / Ship-to</option>
                </SelectNative>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label>Customer / Primary Party *</Label>
                <SearchableSelect
                  value={customerUid}
                  onChange={(val) => {
                    setCustomerUid(val);
                    if (!billToPartyUid) setBillToPartyUid(val);
                    if (!shipToPartyUid) setShipToPartyUid(val);
                    const c = customers.find((x) => x.uid === val);
                    if (c) {
                      setPlaceOfSupplyStateCode(c.billingAddress.stateCode);
                      setPaymentTermsDays(c.paymentTermsDays);
                    }
                  }}
                  options={customerOptions}
                  placeholder="Select customer..."
                />
              </div>
              <div className="space-y-1.5">
                <Label>Bill-To Party</Label>
                <SearchableSelect
                  value={billToPartyUid}
                  onChange={setBillToPartyUid}
                  options={customerOptions}
                  placeholder="Same as customer"
                />
              </div>
              <div className="space-y-1.5">
                <Label>Ship-To Party</Label>
                <SearchableSelect
                  value={shipToPartyUid}
                  onChange={setShipToPartyUid}
                  options={customerOptions}
                  placeholder="Same as customer"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              <div className="space-y-1.5">
                <Label>Document Date *</Label>
                <Input
                  type="date"
                  value={invoiceDate}
                  onChange={(e) => setInvoiceDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Due Date</Label>
                <Input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>Terms (Days)</Label>
                <NumberInput
                  integer
                  min={0}
                  max={365}
                  value={paymentTermsDays}
                  onValueChange={(val) => setPaymentTermsDays(val ?? 0)}
                  className="font-mono tabular-nums"
                />
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label>Place of Supply *</Label>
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

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Vehicle Number (Auto-loads in E-Way Bill)</Label>
                <Input
                  list="sl-invoice-vehicle-list"
                  value={vehicleNumber}
                  onChange={(e) => {
                    const val = e.target.value.toUpperCase();
                    setVehicleNumber(val);
                    const match = savedVehicles.find(
                      (v) => v.registrationNumber.replace(/\s+/g, '').toUpperCase() === val.replace(/\s+/g, '')
                    );
                    if (match?.transporterNameSnapshot && !transporterName) {
                      setTransporterName(match.transporterNameSnapshot);
                    }
                  }}
                  placeholder="e.g. AP39UC3069"
                  className="font-mono uppercase"
                />
                <datalist id="sl-invoice-vehicle-list">
                  {savedVehicles.map((v) => (
                    <option key={v.uid} value={v.registrationNumber}>
                      {v.transporterNameSnapshot || v.vehicleType}
                    </option>
                  ))}
                </datalist>
              </div>
              <div className="space-y-1.5">
                <Label>Transporter Name (Optional)</Label>
                <Input
                  list="sl-invoice-transporter-list"
                  value={transporterName}
                  onChange={(e) => setTransporterName(e.target.value)}
                  placeholder="e.g. Sri Sai Roadlines"
                />
                <datalist id="sl-invoice-transporter-list">
                  {savedTransporters.map((t) => (
                    <option key={t.uid} value={t.name}>
                      {t.transporterId || t.gstin || ''}
                    </option>
                  ))}
                </datalist>
              </div>
            </div>

            {(transactionModel === 'commission_agency' || transactionModel === 'bill_to_ship_to') && (
              <div className="space-y-1.5 sm:max-w-sm">
                <Label>Principal / Dispatching Factory (Optional)</Label>
                <SearchableSelect
                  value={supplierUid}
                  onChange={setSupplierUid}
                  options={[{ value: '', label: 'None' }, ...supplierOptions]}
                  placeholder="Select factory..."
                />
              </div>
            )}

            <GstLineEditor
              lines={lines}
              onChange={setLines}
              products={products}
              rateMode="selling"
              maxQtyByLineId={maxQtyByLineId}
            />

            {/* Discounts & Options */}
            <div className="grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-4">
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
                <Label>Fixed Invoice Disc (Rs.)</Label>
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
              <label className="flex items-center gap-2 pt-6 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={reverseCharge}
                  onChange={(e) => setReverseCharge(e.target.checked)}
                />
                Reverse Charge Applicable
              </label>
              <label className="flex items-center gap-2 pt-6 text-xs font-medium text-foreground">
                <input
                  type="checkbox"
                  checked={roundOffEnabled}
                  onChange={(e) => setRoundOffEnabled(e.target.checked)}
                />
                Enable Invoice Round-Off
              </label>
            </div>

            {/* Live GST Validation & Summary */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              <div className="lg:col-span-2 space-y-2">
                {(liveGst.validationErrors.length > 0 || liveGst.validationWarnings.length > 0) && (
                  <div className="rounded-md border border-amber-300 bg-amber-50 p-3 space-y-1 text-xs text-amber-900">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      GST Validation Notices ({liveGst.validationErrors.length} blocking,{' '}
                      {liveGst.validationWarnings.length} warnings)
                    </div>
                    <ul className="list-disc pl-5 space-y-0.5">
                      {liveGst.validationErrors.map((e, i) => (
                        <li key={`err-${i}`} className="text-red-800 font-medium">
                          {e}
                        </li>
                      ))}
                      {liveGst.validationWarnings.map((w, i) => (
                        <li key={`warn-${i}`}>{w}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label>Terms &amp; Conditions</Label>
                    <Textarea
                      rows={2}
                      value={termsAndConditions}
                      onChange={(e) => setTermsAndConditions(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Declaration / GST Note</Label>
                    <Textarea
                      rows={2}
                      value={declaration}
                      onChange={(e) => setDeclaration(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label>Internal / Invoice Notes</Label>
                  <Input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional notes printed on document"
                  />
                </div>
              </div>

              <div className="rounded-md border border-border bg-muted/30 p-3.5 space-y-1.5 text-xs">
                <div className="font-semibold text-navy-900 mb-2">
                  Live GST Summary ({liveGst.isInterState ? 'Inter-State' : 'Intra-State'})
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal (Gross)</span>
                  <span className="font-mono tabular-nums">{formatINR(liveGst.subtotal)}</span>
                </div>
                {liveGst.discountTotal > 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Total Discount</span>
                    <span className="font-mono tabular-nums">
                      -{formatINR(liveGst.discountTotal)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between border-t border-border pt-1.5">
                  <span className="font-medium">Taxable Value</span>
                  <span className="font-mono font-medium tabular-nums">
                    {formatINR(liveGst.taxableValue)}
                  </span>
                </div>
                {liveGst.isInterState ? (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">IGST</span>
                    <span className="font-mono tabular-nums">{formatINR(liveGst.igstTotal)}</span>
                  </div>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">CGST</span>
                      <span className="font-mono tabular-nums">{formatINR(liveGst.cgstTotal)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">SGST</span>
                      <span className="font-mono tabular-nums">{formatINR(liveGst.sgstTotal)}</span>
                    </div>
                  </>
                )}
                {liveGst.roundOff !== 0 && (
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Round Off</span>
                    <span className="font-mono tabular-nums">{formatINR(liveGst.roundOff)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-navy-900/20 pt-2 text-sm font-bold text-navy-900">
                  <span>Grand Total</span>
                  <span className="font-mono tabular-nums">{formatINR(liveGst.totalAmount)}</span>
                </div>
                <div className="pt-1 text-[11px] text-muted-foreground leading-snug">
                  {liveGst.amountInWords}
                </div>
              </div>
            </div>
          </div>

          <DialogFooter className="flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setFormOpen(false)}>
              Cancel
            </Button>
            {isProforma ? (
              <Button type="button" onClick={() => void handleSave()} disabled={busy}>
                {busy ? 'Saving...' : editingUid ? 'Update Document' : 'Save Proforma'}
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => void handleSave()}
                  disabled={busy}
                >
                  {busy ? 'Saving...' : editingUid ? 'Update Draft' : 'Save as Draft'}
                </Button>
                <Button
                  type="button"
                  onClick={() => void handleSaveAndPost()}
                  disabled={busy}
                >
                  <Lock className="h-4 w-4" />
                  {busy ? 'Posting...' : 'Save & Post Invoice'}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Detail Dialog */}
      <Dialog open={Boolean(detailDoc)} onOpenChange={(o) => !o && setDetailDoc(null)}>
        <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
          {detailDoc && (
            <>
              <DialogHeader>
                <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
                  <div>
                    <DialogTitle className="font-mono">{detailDoc.invoiceNumber}</DialogTitle>
                    <DialogDescription>
                      {isProforma ? 'Proforma Invoice' : 'Sales Tax Invoice'} ·{' '}
                      {formatDateIN(detailDoc.invoiceDate)} ·{' '}
                      {getDocumentStatusLabel(detailDoc.status)}
                      {detailDoc.isImmutable ? ' · Immutable Snapshot Locked' : ''}
                    </DialogDescription>
                  </div>
                </div>
              </DialogHeader>

              <div className="space-y-4 text-sm">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="rounded-md border border-border bg-muted/20 p-3 text-xs space-y-1">
                    <div className="font-semibold text-navy-900">Bill To</div>
                    <div className="font-medium">{detailDoc.billToSnapshot.legalName}</div>
                    <div className="text-muted-foreground">
                      GSTIN: {detailDoc.billToSnapshot.gstin || 'Unregistered'}
                    </div>
                    <div className="text-muted-foreground">
                      {detailDoc.billToSnapshot.address.city},{' '}
                      {detailDoc.billToSnapshot.address.state} (
                      {detailDoc.billToSnapshot.address.stateCode})
                    </div>
                  </div>
                  <div className="rounded-md border border-border bg-muted/20 p-3 text-xs space-y-1">
                    <div className="font-semibold text-navy-900">Ship To &amp; References</div>
                    <div className="font-medium">{detailDoc.shipToSnapshot.legalName}</div>
                    <div className="text-muted-foreground">
                      Place of Supply: {detailDoc.placeOfSupplyStateName || ''}{' '}
                      ({detailDoc.placeOfSupplyStateCode}) ·{' '}
                      {detailDoc.isInterState ? 'IGST' : 'CGST + SGST'}
                    </div>
                    <div className="text-muted-foreground">
                      SO: {detailDoc.salesOrderNumber || 'Direct'}
                      {detailDoc.sourceProformaNumber
                        ? ` | From Proforma: ${detailDoc.sourceProformaNumber}`
                        : ''}
                      {detailDoc.convertedToInvoiceNumber
                        ? ` | Converted to: ${detailDoc.convertedToInvoiceNumber}`
                        : ''}
                    </div>
                    {(detailDoc.vehicleNumber || detailDoc.transporterName) && (
                      <div className="text-muted-foreground">
                        Vehicle: <span className="font-mono font-medium text-foreground">{detailDoc.vehicleNumber || '—'}</span>
                        {detailDoc.transporterName ? ` | Transporter: ${detailDoc.transporterName}` : ''}
                      </div>
                    )}
                  </div>
                </div>

                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Product / HSN</TableHead>
                      <TableHead className="text-right">Qty</TableHead>
                      <TableHead className="text-right">Rate</TableHead>
                      <TableHead className="text-right">Taxable</TableHead>
                      <TableHead className="text-right">GST %</TableHead>
                      <TableHead className="text-right">Tax</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {detailDoc.items.map((item) => (
                      <TableRow key={item.id}>
                        <TableCell className="text-xs">
                          <div className="font-medium">{item.productName}</div>
                          <div className="text-muted-foreground font-mono">
                            HSN: {item.hsnCode || 'Unset'}
                          </div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {item.quantity} {item.unit}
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
                        <TableCell className="text-right font-mono text-xs tabular-nums">
                          {formatINR(item.cgstAmount + item.sgstAmount + item.igstAmount)}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                          {formatINR(item.lineTotal)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>

                <div className="flex justify-end">
                  <div className="w-full max-w-xs space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Taxable Value</span>
                      <span className="font-mono tabular-nums">
                        {formatINR(detailDoc.taxableValue)}
                      </span>
                    </div>
                    {detailDoc.isInterState ? (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">IGST</span>
                        <span className="font-mono tabular-nums">
                          {formatINR(detailDoc.igstTotal)}
                        </span>
                      </div>
                    ) : (
                      <>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">CGST</span>
                          <span className="font-mono tabular-nums">
                            {formatINR(detailDoc.cgstTotal)}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">SGST</span>
                          <span className="font-mono tabular-nums">
                            {formatINR(detailDoc.sgstTotal)}
                          </span>
                        </div>
                      </>
                    )}
                    {detailDoc.roundOff !== 0 && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Round Off</span>
                        <span className="font-mono tabular-nums">
                          {formatINR(detailDoc.roundOff)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between border-t border-border pt-1.5 text-sm font-bold text-navy-900">
                      <span>Grand Total</span>
                      <span className="font-mono tabular-nums">
                        {formatINR(detailDoc.totalAmount)}
                      </span>
                    </div>
                  </div>
                </div>

                {!isProforma && (detailNotes ?? []).length > 0 && (
                  <div className="rounded-md border border-border p-3 space-y-1.5">
                    <div className="text-xs font-semibold text-navy-900">
                      Linked Credit / Debit Notes
                    </div>
                    {(detailNotes ?? []).map((n) => (
                      <div key={n.uid} className="flex justify-between text-xs">
                        <span className="font-mono">
                          {n.invoiceNumber} (
                          {n.documentKind === 'credit_note' ? 'Credit Note' : 'Debit Note'} ·{' '}
                          {getDocumentStatusLabel(n.status)})
                        </span>
                        <span className="font-mono tabular-nums">{formatINR(n.totalAmount)}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="rounded-md border border-border p-3 space-y-1.5">
                  <div className="text-xs font-semibold text-navy-900">Audit Trail</div>
                  {(detailAuditLogs ?? []).length === 0 ? (
                    <div className="text-xs text-muted-foreground">No audit entries recorded.</div>
                  ) : (
                    <ul className="space-y-1 text-xs">
                      {(detailAuditLogs ?? []).map((log) => (
                        <li key={log.uid} className="flex flex-col sm:flex-row sm:justify-between gap-1">
                          <span>{log.summary}</span>
                          <span className="font-mono text-[11px] text-muted-foreground shrink-0">
                            {new Date(log.timestamp).toLocaleString('en-IN')}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <DialogFooter className="flex-wrap gap-2">
                <Button type="button" variant="outline" onClick={() => void openPdf(detailDoc)}>
                  <FileText className="h-4 w-4" />
                  Preview PDF
                </Button>
                {detailDoc.status === 'draft' && !detailDoc.isImmutable && (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        const d = detailDoc;
                        setDetailDoc(null);
                        void openEdit(d);
                      }}
                    >
                      Edit Draft
                    </Button>
                    <Button
                      type="button"
                      variant="destructive"
                      onClick={() => setDeleteTarget(detailDoc)}
                    >
                      <Trash2 className="h-4 w-4" />
                      Delete Draft
                    </Button>
                    <Button type="button" onClick={() => setFinalizeTarget(detailDoc)}>
                      {isProforma ? (
                        <>
                          <CheckCircle2 className="h-4 w-4" />
                          Issue Proforma
                        </>
                      ) : (
                        <>
                          <Lock className="h-4 w-4" />
                          Finalize &amp; Assign Number
                        </>
                      )}
                    </Button>
                  </>
                )}
                {isProforma &&
                  (detailDoc.status === 'draft' || detailDoc.status === 'issued') &&
                  !detailDoc.convertedToInvoiceUid && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => void handleConvertProforma(detailDoc)}
                      disabled={busy}
                    >
                      <ArrowRightLeft className="h-4 w-4" />
                      Convert to Tax Invoice Draft
                    </Button>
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
                    Cancel Document
                  </Button>
                )}
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Finalize Confirmation */}
      <ConfirmDialog
        open={Boolean(finalizeTarget)}
        onOpenChange={(o) => !o && setFinalizeTarget(null)}
        title={isProforma ? 'Issue Proforma Invoice?' : 'Finalize Tax Invoice?'}
        description={
          isProforma
            ? 'Issuing locks this proforma snapshot for audit. It will NOT consume tax-invoice numbering or create a receivable.'
            : 'Finalizing atomically assigns the next consecutive financial-year Tax Invoice number and locks an immutable snapshot. Changes afterwards require a Credit or Debit Note.'
        }
        confirmLabel={isProforma ? 'Issue Proforma' : 'Finalize & Lock'}
        busy={busy}
        onConfirm={handleFinalizeConfirm}
      />

      {/* Cancel Dialog */}
      <Dialog open={Boolean(cancelTarget)} onOpenChange={(o) => !o && setCancelTarget(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Cancel {cancelTarget?.invoiceNumber}</DialogTitle>
            <DialogDescription>
              The document number will be permanently preserved and never reused.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label>Cancellation Reason (min 5 characters) *</Label>
            <Textarea
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Explain why this document is being cancelled..."
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCancelTarget(null)}>
              Back
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => void handleCancelConfirm()}
              disabled={busy}
            >
              Confirm Cancellation
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Draft Confirm */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(o) => !o && setDeleteTarget(null)}
        title={`Delete ${deleteTarget?.invoiceNumber}?`}
        description="Only unfinalized draft records can be deleted."
        confirmLabel="Delete Draft"
        destructive
        busy={busy}
        onConfirm={handleDeleteConfirm}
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
