import React from 'react';
import { toast } from 'sonner';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  FileJson,
  FileText,
  Plus,
  Route,
  ShieldAlert,
  Trash2,
  Upload,
} from 'lucide-react';
import type { BusinessProfile, EwayBillEvent, EwayBillRecord, EwbLineItem, EwbStatus } from '@/src/db/types';
import { EWB_STATUS_LABELS, createCloudEwbFromDeliveryChallan, createCloudEwbFromSalesInvoice, createCloudManualEwbDraft, deleteCloudEwb, exportCloudEwayBills, importCloudEwbPortalResponse, loadCloudEwayBillWorkspace, saveCloudEwbPartA, saveCloudEwbPartB, transitionCloudEwbStatus, validateCloudEwb, type CloudEwayBill } from '@/src/lib/cloudEwayBills';
import { formatDateIN, formatINR } from '@/src/lib/format';
import {
  estimateRule138ValidityDays,
  EWB_SCHEMA_VERSION,
} from '@/src/lib/ewb/schemaAdapter';
import {
  EWB_DOC_TYPES,
  EWB_SUB_SUPPLY_TYPES,
  EWB_TRANS_MODES,
  EWB_TRANSACTION_TYPES,
  validateEwayBillRecord,
} from '@/src/lib/ewb/validation';
import { generateEwayBillSummaryPdf } from '@/src/lib/pdf/transportPdf';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { Textarea } from '@/src/components/ui/textarea';

export function EwayBillCentreView() {
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('all');
  const [selectedIds, setSelectedIds] = React.useState<string[]>([]);

  const [createOpen, setCreateOpen] = React.useState(false);
  const [createSource, setCreateSource] = React.useState<'invoice' | 'challan' | 'manual'>('invoice');
  const [pickedInvoiceUid, setPickedInvoiceUid] = React.useState('');
  const [pickedChallanUid, setPickedChallanUid] = React.useState('');
  const [createDistanceKm, setCreateDistanceKm] = React.useState(0);

  const [activeEwb, setActiveEwb] = React.useState<EwayBillRecord | null>(null);
  const [activeRow, setActiveRow] = React.useState<CloudEwayBill | null>(null);
  const [cloudRows, setCloudRows] = React.useState<CloudEwayBill[]>([]);
  const [eligibleInvoices, setEligibleInvoices] = React.useState<import('@/src/db/types').SalesInvoice[]>([]);
  const [challans, setChallans] = React.useState<import('@/src/db/types').DeliveryChallan[]>([]);
  const [events, setEvents] = React.useState<EwayBillEvent[]>([]);
  const [activeProfile, setActiveProfile] = React.useState<BusinessProfile | undefined>();
  const [loading, setLoading] = React.useState(true);
  const [editorTab, setEditorTab] = React.useState('part-a');

  const [exportModalOpen, setExportModalOpen] = React.useState(false);
  const [exportJsonText, setExportJsonText] = React.useState('');
  const [exportFileName, setExportFileName] = React.useState('');
  const [exportErrors, setExportErrors] = React.useState<string[]>([]);

  const [importModalOpen, setImportModalOpen] = React.useState(false);
  const [importJsonText, setImportJsonText] = React.useState('');
  const [importFileName, setImportFileName] = React.useState('');
  const [manualMatchId, setManualMatchId] = React.useState('');

  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');

  // Editor controlled states
  const [editPartA, setEditPartA] = React.useState<Partial<EwayBillRecord>>({});
  const [editPartB, setEditPartB] = React.useState({
    transMode: '1' as '1' | '2' | '3' | '4',
    vehicleNumber: '',
    vehicleType: 'R' as 'R' | 'O',
    transporterId: '',
    transporterName: '',
    transDocNumber: '',
    transDocDate: '',
    transDistanceKm: 0,
    vehicleChangeReason: '',
  });
  const [statusReason, setStatusReason] = React.useState('');

  const refreshCloud = React.useCallback(async () => {
    const data = await loadCloudEwayBillWorkspace(); setCloudRows(data.ewbs); setEligibleInvoices(data.invoices); setChallans(data.challans); setActiveProfile(data.profile);
    setEvents(data.events.map(row => row.record).filter(evt => !activeEwb || evt.ewayBillUid === activeEwb.uid));
    if (activeEwb) { const row = data.ewbs.find(x => x.uid === activeEwb.uid); if (row) { setActiveRow(row); setActiveEwb(row.record); } }
    setLoading(false);
    return data;
  }, [activeEwb?.uid]);
  React.useEffect(() => { void refreshCloud().catch(err => toast.error(err instanceof Error ? err.message : 'Cloud EWB load failed.')); }, [refreshCloud]);
  React.useEffect(() => { const refresh = () => { if (document.visibilityState === 'visible') void refreshCloud(); }; window.addEventListener('focus', refresh); document.addEventListener('visibilitychange', refresh); return () => { window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh); }; }, [refreshCloud]);
  const ewbs = React.useMemo(() => cloudRows.map(row => row.record), [cloudRows]);

  const openEditor = (rec: EwayBillRecord, rowOverride?: CloudEwayBill) => {
    setActiveRow(rowOverride ?? cloudRows.find(row => row.uid === rec.uid) ?? null);
    setEvents(cloudRows.length ? events.filter(evt => evt.ewayBillUid === rec.uid) : []);
    setActiveEwb(rec);
    setEditorTab('part-a');
    setEditPartA({ ...rec });
    setEditPartB({
      transMode: rec.transMode,
      vehicleNumber: rec.vehicleNumber || '',
      vehicleType: rec.vehicleType || 'R',
      transporterId: rec.transporterId || '',
      transporterName: rec.transporterName || '',
      transDocNumber: rec.transDocNumber || '',
      transDocDate: rec.transDocDate || rec.docDate || '',
      transDistanceKm: rec.transDistanceKm || 0,
      vehicleChangeReason: '',
    });
    setStatusReason('');
  };

  // Dashboard metrics strictly from actual stored records
  const counts = React.useMemo(() => {
    return {
      total: ewbs.length,
      draft: ewbs.filter((e) => e.status === 'local_draft').length,
      ready: ewbs.filter((e) => e.status === 'ready_for_export').length,
      exported: ewbs.filter((e) => e.status === 'exported').length,
      govGenerated: ewbs.filter((e) => Boolean(e.portalEwbNumber) && e.status !== 'cancelled').length,
      partBPending: ewbs.filter((e) => e.status === 'part_b_pending').length,
      updated: ewbs.filter((e) => e.status === 'updated').length,
      cancelled: ewbs.filter((e) => e.status === 'cancelled').length,
      errors: ewbs.filter((e) => e.status === 'validation_failed' || (e.validationErrors?.length ?? 0) > 0).length,
    };
  }, [ewbs]);

  const handleCreate = async () => {
    try {
      if (!Number.isFinite(createDistanceKm) || createDistanceKm < 0) {
        throw new Error('Approximate Distance (km) cannot be negative.');
      }
      const dist = Math.max(0, Math.round(createDistanceKm));
      let created: EwayBillRecord;
      if (createSource === 'invoice') {
        if (!pickedInvoiceUid) throw new Error('Select a finalized Tax Invoice.');
        created = await createCloudEwbFromSalesInvoice(pickedInvoiceUid, dist);
      } else if (createSource === 'challan') {
        if (!pickedChallanUid) throw new Error('Select a Delivery Challan.');
        created = await createCloudEwbFromDeliveryChallan(pickedChallanUid, dist);
      } else {
        created = await createCloudManualEwbDraft(dist);
      }
      toast.success(
        `Created ${created.localRefNumber}${
          created.vehicleNumber ? ` (Vehicle ${created.vehicleNumber} auto-loaded)` : ''
        } · ${dist} km.`
      );
      setCreateOpen(false);
      setCreateDistanceKm(0);
      const refreshed = await refreshCloud();
      openEditor(created, refreshed.ewbs.find(row => row.uid === created.uid));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create E-Way Bill draft.');
    }
  };

  const handleSavePartA = async () => {
    if (!activeEwb) return;
    try {
      if (!activeRow) throw new Error('Cloud revision unavailable. Refresh and retry.');
      const { record, report } = await saveCloudEwbPartA(activeRow, editPartA);
      await refreshCloud(); setActiveEwb(record);
      toast.success(
        report.isValidLocally
          ? 'Part A saved. Local checks passed.'
          : `Part A saved (${report.structuralErrors.length} error(s) remaining).`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save Part A.');
    }
  };

  const handleSavePartB = async () => {
    if (!activeEwb) return;
    if (!Number.isFinite(editPartB.transDistanceKm) || editPartB.transDistanceKm < 0) {
      toast.error('Approximate Distance (km) is required to calculate Valid Upto.');
      return;
    }
    try {
      if (!activeRow) throw new Error('Cloud revision unavailable. Refresh and retry.');
      const { record, report } = await saveCloudEwbPartB(activeRow, editPartB);
      await refreshCloud(); setActiveEwb(record);
      toast.success(
        report.partBComplete ? 'Part B saved & complete.' : 'Part B saved (incomplete).'
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save Part B.');
    }
  };

  const handleRunValidation = async () => {
    if (!activeEwb) return;
    try {
      if (!activeRow) throw new Error('Cloud revision unavailable. Refresh and retry.');
      const { report, record } = await validateCloudEwb(activeRow);
      await refreshCloud(); setActiveEwb(record);
      if (report.isValidLocally) {
        toast.success(`Local validation passed (${report.businessWarnings.length} warning(s)).`);
      } else {
        toast.warning(`Found ${report.structuralErrors.length} structural error(s).`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Validation failed.');
    }
  };

  const handleExport = async (ids: string[]) => {
    try {
      const rows = ids.map(id => cloudRows.find(row => row.uid === id)).filter((row): row is CloudEwayBill => Boolean(row));
      const { exportRecord, json, payloadErrors } = await exportCloudEwayBills(rows, activeProfile?.gstin);
      setExportJsonText(json);
      setExportFileName(exportRecord.fileName);
      setExportErrors(payloadErrors);
      setExportModalOpen(true);
      await refreshCloud();
      toast.success(
        `Exported ${ids.length} record(s). Status remains NOT YET GOVERNMENT-GENERATED until portal response is imported.`
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'JSON export failed.');
    }
  };

  const downloadExportFile = () => {
    const blob = new Blob([exportJsonText], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = exportFileName || 'eway_bill_export.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportJsonText(text);
    setImportFileName(file.name);
  };

  const handleProcessImport = async () => {
    try {
      const res = await importCloudEwbPortalResponse({
        rawJson: importJsonText,
        sourceFileName: importFileName || 'pasted_response.json',
        manualTargetUid: manualMatchId || undefined,
      });
      if (res.error) {
        toast.error(res.error);
        return;
      }
      toast.success(`Imported response: ${res.matchedCount} matched, ${res.unmatchedCount} unmatched.`);
      await refreshCloud();
      setImportModalOpen(false);
      setImportJsonText('');
      setImportFileName('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Import failed.');
    }
  };

  const downloadPdf = async (rec: EwayBillRecord) => {
    try {
      const bytes = await generateEwayBillSummaryPdf(rec, activeProfile);
      const safeName = `${rec.localRefNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`;
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const blob = new Blob([copy], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Downloaded ${safeName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF download failed.');
    }
  };

  const openPdf = async (rec: EwayBillRecord) => {
    try {
      const bytes = await generateEwayBillSummaryPdf(rec, activeProfile);
      setPreviewTitle(`E-Way Bill Summary — ${rec.localRefNumber}`);
      setPreviewFile(`${rec.localRefNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF generation failed.');
    }
  };

  const handleDelete = async (rec: EwayBillRecord) => {
    try {
      const row = cloudRows.find(item => item.uid === rec.uid);
      if (!row) throw new Error('Cloud revision unavailable. Refresh and retry.');
      await deleteCloudEwb(row); await refreshCloud();
      toast.success('Deleted cloud draft.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Cannot delete record.');
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const filtered = ewbs
    .filter((e) => {
      if (statusFilter !== 'all' && e.status !== statusFilter) return false;
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        e.localRefNumber.toLowerCase().includes(q) ||
        (e.docNumber || '').toLowerCase().includes(q) ||
        (e.vehicleNumber || '').toLowerCase().includes(q) ||
        (e.toTradeName || '').toLowerCase().includes(q) ||
        (e.portalEwbNumber || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

  const updateEwbItem = (index: number, patch: Partial<EwbLineItem>) => {
    setEditPartA((previous) => ({
      ...previous,
      items: (previous.items ?? []).map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item),
    }));
  };
  const addEwbItem = () => {
    const item: EwbLineItem = {
      id: crypto.randomUUID(), productName: '', productDesc: '', hsnCode: '',
      quantity: 0, qtyUnit: 'NOS', taxableAmount: 0,
      cgstRate: 0, sgstRate: 0, igstRate: 0, cessRate: 0, cessNonadvol: 0,
    };
    setEditPartA((previous) => ({ ...previous, items: [...(previous.items ?? []), item] }));
  };
  const updateEwbAddress = (side: 'fromAddress' | 'toAddress', field: 'line1' | 'line2' | 'city' | 'state' | 'stateCode' | 'pinCode', value: string) => {
    setEditPartA((previous) => ({
      ...previous,
      [side]: {
        ...(previous[side] ?? { line1: '', city: '', state: '', stateCode: '', pinCode: '' }),
        [field]: value,
      },
    }));
  };
  const liveReport = activeEwb ? validateEwayBillRecord(activeEwb) : null;
  const validityEst = activeEwb
    ? estimateRule138ValidityDays({
        distanceKm: editPartB.transDistanceKm,
        vehicleType: editPartB.vehicleType,
      })
    : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Logistics &amp; Compliance · Offline Preparation &amp; NIC Schema v{EWB_SCHEMA_VERSION}
          </p>
          <div className="flex items-center gap-2">
            <Route className="h-6 w-6 text-primary" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
              E-Way Bill Centre
            </h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Offline Part A/B preparation, 3-tier validation, NIC bulk JSON export, and real
            government portal response import. Exported files are never marked as generated.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button type="button" variant="outline" className="h-9" onClick={() => setImportModalOpen(true)}>
            <Upload className="h-4 w-4" />
            Import Portal Response
          </Button>
          {selectedIds.length > 0 && (
            <Button type="button" variant="outline" className="h-9" onClick={() => void handleExport(selectedIds)}>
              <FileJson className="h-4 w-4" />
              Export JSON ({selectedIds.length})
            </Button>
          )}
          <Button type="button" className="h-9" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" />
            New E-Way Bill Draft
          </Button>
        </div>
      </div>

      {/* Live Dashboard KPIs */}
      <Card>
        <div className="grid grid-cols-2 divide-x divide-y divide-border sm:grid-cols-3 lg:grid-cols-5">
          {[
            ['Total Records', counts.total],
            ['Drafts', counts.draft],
            ['Ready for Export', counts.ready],
            ['Exported (Not Gov)', counts.exported],
            ['Gov-Generated', counts.govGenerated],
            ['Part B Pending', counts.partBPending],
            ['Vehicle Updated', counts.updated],
            ['Validation Errors', counts.errors],
            ['Cancelled', counts.cancelled],
            ['Schema Version', EWB_SCHEMA_VERSION],
          ].map(([label, val]) => (
            <div key={String(label)} className="px-3 py-2.5 sm:px-4 sm:py-3">
              <div className="text-[11px] font-medium text-muted-foreground">{label}</div>
              <div className="mt-0.5 sm:mt-1 font-mono text-base sm:text-lg font-semibold text-navy-900 tabular-nums">
                {val}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Register Table */}
      <Card>
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>E-Way Bill Register ({filtered.length})</CardTitle>
            <CardDescription>
              Local preparation status is strictly separated from imported government portal status.
            </CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center shrink-0">
            <Input
              className="h-9 w-full sm:w-56"
              placeholder="Search ref / doc / vehicle / EWB#..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <SelectNative
              className="h-9 w-full sm:w-44"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="all">All Statuses</option>
              {Object.entries(EWB_STATUS_LABELS).map(([k, lbl]) => (
                <option key={k} value={k}>
                  {lbl}
                </option>
              ))}
            </SelectNative>
          </div>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          {filtered.length === 0 ? (
            <div className="border-t border-border px-4 py-10 text-center text-sm text-muted-foreground">
              No E-Way Bill records yet. Create one from a finalized Tax Invoice, Delivery Challan,
              or manually.
            </div>
          ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10 pl-4"></TableHead>
                <TableHead>Local Ref / Gov EWB#</TableHead>
                <TableHead>Source Doc</TableHead>
                <TableHead>Recipient / Vehicle</TableHead>
                <TableHead className="text-right">Value</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-5 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {false ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-10 text-center text-sm text-muted-foreground">
                    No E-Way Bill records yet.
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((rec) => (
                  <TableRow key={rec.uid}>
                    <TableCell className="pl-4">
                      <input
                        type="checkbox"
                        aria-label={`Select ${rec.localRefNumber}`}
                        checked={selectedIds.includes(rec.uid)}
                        onChange={() => toggleSelect(rec.uid)}
                      />
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      <div className="font-semibold text-navy-900">{rec.localRefNumber}</div>
                      {rec.portalEwbNumber ? (
                        <div className="text-emerald-700 font-semibold">
                          Gov EWB: {rec.portalEwbNumber}
                        </div>
                      ) : (
                        <div className="text-amber-700 text-[10.5px]">Not gov-generated</div>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs">
                      <div>{rec.docType} {rec.docNumber || '—'}</div>
                      <div className="text-muted-foreground">{formatDateIN(rec.docDate)}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="font-medium">{rec.toTradeName || '—'}</div>
                      <div className="font-mono text-muted-foreground">
                        {rec.vehicleNumber || 'Part B Pending'}
                      </div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatINR(rec.totalInvoiceValue)}
                    </TableCell>
                    <TableCell className="text-xs font-medium">
                      {EWB_STATUS_LABELS[rec.status] ?? rec.status}
                    </TableCell>
                    <TableCell className="pr-5 text-right whitespace-nowrap">
                      <Button type="button" variant="ghost" size="sm" onClick={() => openEditor(rec)}>
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        title="Download PDF"
                        aria-label="Download PDF"
                        onClick={() => void downloadPdf(rec)}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        title="Preview PDF"
                        aria-label="Preview PDF"
                        onClick={() => void openPdf(rec)}
                      >
                        <FileText className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        title="Export JSON"
                        aria-label="Export JSON"
                        onClick={() => void handleExport([rec.uid])}
                      >
                        <FileJson className="h-3.5 w-3.5" />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        title="Delete Draft"
                        aria-label="Delete Draft"
                        onClick={() => void handleDelete(rec)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          )}
        </CardContent>
      </Card>

      {/* Create Draft Dialog */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>New E-Way Bill Preparation Draft</DialogTitle>
            <DialogDescription>
              Source document values are snapshotted at creation so later edits never silently alter history.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <SelectNative value={createSource} onChange={(e) => setCreateSource(e.target.value as 'invoice' | 'challan' | 'manual')}>
              <option value="invoice">From Finalized Tax Invoice</option>
              <option value="challan">From Delivery Challan</option>
              <option value="manual">Manual Standalone Entry</option>
            </SelectNative>
            {createSource === 'invoice' && (
              <SelectNative value={pickedInvoiceUid} onChange={(e) => setPickedInvoiceUid(e.target.value)}>
                <option value="">Select Tax Invoice...</option>
                {eligibleInvoices.map((inv) => (
                  <option key={inv.uid} value={inv.uid}>
                    {inv.invoiceNumber} — {inv.billToSnapshot.legalName} ({formatINR(inv.totalAmount)})
                    {inv.vehicleNumber ? ` · ${inv.vehicleNumber}` : ''}
                  </option>
                ))}
              </SelectNative>
            )}
            {createSource === 'challan' && (
              <SelectNative value={pickedChallanUid} onChange={(e) => setPickedChallanUid(e.target.value)}>
                <option value="">Select Delivery Challan...</option>
                {challans.map((dc) => (
                  <option key={dc.uid} value={dc.uid}>
                    {dc.challanNumber} — {dc.consigneeName}
                  </option>
                ))}
              </SelectNative>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="ewb-create-distance">Approx. Distance (km) *</Label>
              <NumberInput
                id="ewb-create-distance"
                integer
                min={0}
                blankWhenZero
                placeholder="e.g. 250 (0 = portal auto-distance where supported)"
                value={createDistanceKm}
                onValueChange={(val) => setCreateDistanceKm(val ?? 0)}
                className="font-mono tabular-nums"
              />
              {createDistanceKm > 0 ? (() => {
                const days = Math.max(1, Math.ceil(createDistanceKm / 200));
                const d = new Date();
                d.setDate(d.getDate() + days);
                const validIso = d.toISOString().slice(0, 10);
                return (
                  <p className="text-[11px] text-emerald-700 font-medium">
                    Regular cargo validity: {days} day{days > 1 ? 's' : ''} (200 km/day) · Valid upto{' '}
                    {formatDateIN(validIso, 'DD MMM YYYY')}
                  </p>
                );
              })() : (
                <p className="text-[11px] text-muted-foreground">
                  1 day per 200 km (up to 200 km = 1 day, 201–400 km = 2 days).
                </p>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button type="button" onClick={() => void handleCreate()}>Create E-Way Bill</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Full Editor Dialog */}
      <Dialog open={Boolean(activeEwb)} onOpenChange={(o) => !o && setActiveEwb(null)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          {activeEwb && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono">
                  {activeEwb.localRefNumber} — {EWB_STATUS_LABELS[activeEwb.status]}
                </DialogTitle>
                <DialogDescription>
                  {activeEwb.portalEwbNumber
                    ? `Portal EWB #${activeEwb.portalEwbNumber} (Valid upto: ${activeEwb.portalValidUpto || 'Not supplied'})`
                    : 'Local preparation record — NOT a government-generated E-Way Bill'}
                </DialogDescription>
              </DialogHeader>

              <Tabs value={editorTab} onValueChange={setEditorTab}>
                <TabsList>
                  <TabsTrigger value="part-a">Part A (Goods)</TabsTrigger>
                  <TabsTrigger value="part-b">Part B (Transport)</TabsTrigger>
                  <TabsTrigger value="validation">Validation Report</TabsTrigger>
                  <TabsTrigger value="history">History &amp; Status</TabsTrigger>
                </TabsList>

                <TabsContent value="part-a" className="space-y-3 pt-2">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                    <div className="space-y-1">
                      <Label>Doc Type</Label>
                      <SelectNative
                        value={editPartA.docType || 'INV'}
                        onChange={(e) => setEditPartA((p) => ({ ...p, docType: e.target.value }))}
                      >
                        {EWB_DOC_TYPES.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                      </SelectNative>
                    </div>
                    <div className="space-y-1">
                      <Label>Sub-Supply Type</Label>
                      <SelectNative
                        value={editPartA.subSupplyType || '1'}
                        onChange={(e) => setEditPartA((p) => ({ ...p, subSupplyType: e.target.value }))}
                      >
                        {EWB_SUB_SUPPLY_TYPES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                      </SelectNative>
                    </div>
                    <div className="space-y-1">
                      <Label>Document Number</Label>
                      <Input value={editPartA.docNumber || ''} onChange={(e) => setEditPartA((p) => ({ ...p, docNumber: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>Document Date</Label>
                      <Input type="date" value={editPartA.docDate || ''} onChange={(e) => setEditPartA((p) => ({ ...p, docDate: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>IRN</Label>
                      <Input
                        value={editPartA.portalIrn || ''}
                        onChange={(e) => setEditPartA((p) => ({ ...p, portalIrn: e.target.value.trim() }))}
                        placeholder="Enter or edit IRN"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Ack No</Label>
                      <Input
                        value={editPartA.portalAckNumber || ''}
                        onChange={(e) => setEditPartA((p) => ({ ...p, portalAckNumber: e.target.value.trim() }))}
                        placeholder="Enter or edit acknowledgement number"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Transaction Type</Label>
                      <SelectNative
                        value={String(editPartA.transactionType || 1)}
                        onChange={(e) => setEditPartA((p) => ({ ...p, transactionType: Number(e.target.value) as 1 | 2 | 3 | 4 }))}
                      >
                        {EWB_TRANSACTION_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </SelectNative>
                    </div>
                    <div className="space-y-1">
                      <Label>HSN Code (Never auto-filled)</Label>
                      <Input value={editPartA.hsnCode || ''} onChange={(e) => setEditPartA((p) => ({ ...p, hsnCode: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>From Trade Name</Label>
                      <Input value={editPartA.fromTradeName || ''} onChange={(e) => setEditPartA((p) => ({ ...p, fromTradeName: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>From GSTIN</Label>
                      <Input value={editPartA.fromGstin || ''} onChange={(e) => setEditPartA((p) => ({ ...p, fromGstin: e.target.value.toUpperCase() }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>To Trade Name</Label>
                      <Input value={editPartA.toTradeName || ''} onChange={(e) => setEditPartA((p) => ({ ...p, toTradeName: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>To GSTIN (or URP)</Label>
                      <Input value={editPartA.toGstin || ''} onChange={(e) => setEditPartA((p) => ({ ...p, toGstin: e.target.value.toUpperCase() }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>Product Name</Label>
                      <Input value={editPartA.productName || ''} onChange={(e) => setEditPartA((p) => ({ ...p, productName: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>Quantity ({editPartA.unit || 'MT'})</Label>
                      <NumberInput
                        min={0}
                        blankWhenZero
                        value={editPartA.quantity ?? 0}
                        onValueChange={(val) => setEditPartA((p) => ({ ...p, quantity: val ?? 0 }))}
                        className="font-mono tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Taxable Value (₹)</Label>
                      <NumberInput
                        min={0}
                        blankWhenZero
                        value={editPartA.taxableValue ?? 0}
                        onValueChange={(val) => setEditPartA((p) => ({ ...p, taxableValue: val ?? 0 }))}
                        className="font-mono tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Total Invoice Value (₹)</Label>
                      <NumberInput
                        min={0}
                        blankWhenZero
                        value={editPartA.totalInvoiceValue ?? 0}
                        onValueChange={(val) => setEditPartA((p) => ({ ...p, totalInvoiceValue: val ?? 0 }))}
                        className="font-mono tabular-nums"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {(['fromAddress', 'toAddress'] as const).map((side) => {
                      const address = editPartA[side] ?? { line1: '', line2: '', city: '', state: '', stateCode: '', pinCode: '' };
                      const title = side === 'fromAddress' ? 'Supplier / From Address' : 'Recipient / To Address';
                      return (
                        <div key={side} className="rounded-md border border-border p-3 space-y-2">
                          <div className="font-semibold text-sm">{title}</div>
                          <div className="space-y-1"><Label>Address Line 1 *</Label><Input value={address.line1 || ''} onChange={(e) => updateEwbAddress(side, 'line1', e.target.value)} /></div>
                          <div className="space-y-1"><Label>Address Line 2</Label><Input value={address.line2 || ''} onChange={(e) => updateEwbAddress(side, 'line2', e.target.value)} /></div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1"><Label>City / Place *</Label><Input value={address.city || ''} onChange={(e) => updateEwbAddress(side, 'city', e.target.value)} /></div>
                            <div className="space-y-1"><Label>State</Label><Input value={address.state || ''} onChange={(e) => updateEwbAddress(side, 'state', e.target.value)} /></div>
                            <div className="space-y-1"><Label>State Code *</Label><Input value={address.stateCode || ''} maxLength={2} onChange={(e) => updateEwbAddress(side, 'stateCode', e.target.value.replace(/[^0-9]/g, '').slice(0, 2))} /></div>
                            <div className="space-y-1"><Label>PIN Code *</Label><Input value={address.pinCode || ''} maxLength={6} inputMode="numeric" onChange={(e) => updateEwbAddress(side, 'pinCode', e.target.value.replace(/[^0-9]/g, '').slice(0, 6))} /></div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  <div className="rounded-md border border-border p-3 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div><div className="font-semibold text-sm">Goods Line Items</div><p className="text-xs text-muted-foreground">Enter actual HSN, quantity, taxable value and tax rates for every consignment item. Values are not guessed.</p></div>
                      <Button type="button" size="sm" variant="outline" onClick={addEwbItem}><Plus className="h-3.5 w-3.5 mr-1" /> Add Item</Button>
                    </div>
                    {(editPartA.items ?? []).length === 0 ? <p className="text-xs text-amber-700">No goods lines yet. Add at least one item before validation and export.</p> : (editPartA.items ?? []).map((item, index) => (
                      <div key={item.id} className="rounded-md bg-muted/30 p-3 space-y-2">
                        <div className="flex items-center justify-between"><span className="font-medium text-xs">Item {index + 1}</span><Button type="button" size="sm" variant="ghost" onClick={() => setEditPartA((previous) => ({ ...previous, items: (previous.items ?? []).filter((_, itemIndex) => itemIndex !== index) }))}><Trash2 className="h-3.5 w-3.5" /><span className="sr-only">Remove item {index + 1}</span></Button></div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div className="space-y-1"><Label>Product Name *</Label><Input value={item.productName} onChange={(e) => updateEwbItem(index, { productName: e.target.value, productDesc: item.productDesc || e.target.value })} /></div>
                          <div className="space-y-1"><Label>HSN Code *</Label><Input value={item.hsnCode} onChange={(e) => updateEwbItem(index, { hsnCode: e.target.value.replace(/[^0-9]/g, '') })} /></div>
                          <div className="space-y-1"><Label>Quantity *</Label><NumberInput min={0} value={item.quantity} onValueChange={(value) => updateEwbItem(index, { quantity: value ?? 0 })} /></div>
                          <div className="space-y-1"><Label>UQC *</Label><Input value={item.qtyUnit} onChange={(e) => updateEwbItem(index, { qtyUnit: e.target.value.toUpperCase() })} placeholder="NOS / KGS / MTS" /></div>
                          <div className="space-y-1"><Label>Taxable Amount (₹) *</Label><NumberInput min={0} value={item.taxableAmount} onValueChange={(value) => updateEwbItem(index, { taxableAmount: value ?? 0 })} /></div>
                          <div className="space-y-1"><Label>CGST Rate (%)</Label><NumberInput min={0} value={item.cgstRate} onValueChange={(value) => updateEwbItem(index, { cgstRate: value ?? 0 })} /></div>
                          <div className="space-y-1"><Label>SGST Rate (%)</Label><NumberInput min={0} value={item.sgstRate} onValueChange={(value) => updateEwbItem(index, { sgstRate: value ?? 0 })} /></div>
                          <div className="space-y-1"><Label>IGST Rate (%)</Label><NumberInput min={0} value={item.igstRate} onValueChange={(value) => updateEwbItem(index, { igstRate: value ?? 0 })} /></div>
                          <div className="space-y-1"><Label>Cess Rate (%)</Label><NumberInput min={0} value={item.cessRate} onValueChange={(value) => updateEwbItem(index, { cessRate: value ?? 0 })} /></div>
                          <div className="space-y-1"><Label>Non-ad valorem Cess (₹)</Label><NumberInput min={0} value={item.cessNonadvol ?? 0} onValueChange={(value) => updateEwbItem(index, { cessNonadvol: value ?? 0 })} /></div>
                        </div>
                      </div>
                    ))}
                    <div className="text-xs text-muted-foreground">Document totals are calculated from saved goods lines. Verify them against the source document before export.</div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button type="button" onClick={() => void handleSavePartA()}>Save Part A Draft</Button>
                  </div>
                </TabsContent>

                <TabsContent value="part-b" className="space-y-3 pt-2">
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-xs">
                    <div className="space-y-1">
                      <Label>Transport Mode</Label>
                      <SelectNative
                        value={editPartB.transMode}
                        onChange={(e) => setEditPartB((p) => ({ ...p, transMode: e.target.value as '1' | '2' | '3' | '4' }))}
                      >
                        {EWB_TRANS_MODES.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                      </SelectNative>
                    </div>
                    <div className="space-y-1">
                      <Label>Vehicle Type</Label>
                      <SelectNative
                        value={editPartB.vehicleType}
                        onChange={(e) => setEditPartB((p) => ({ ...p, vehicleType: e.target.value as 'R' | 'O' }))}
                      >
                        <option value="R">Regular (R)</option>
                        <option value="O">Over-Dimensional Cargo (O)</option>
                      </SelectNative>
                    </div>
                    <div className="space-y-1">
                      <Label>Vehicle Number</Label>
                      <Input value={editPartB.vehicleNumber} onChange={(e) => setEditPartB((p) => ({ ...p, vehicleNumber: e.target.value }))} placeholder="AP39AB1234" />
                    </div>
                    <div className="space-y-1">
                      <Label>Approx. Distance (km) *</Label>
                      <NumberInput
                        integer
                        min={0}
                        blankWhenZero
                        value={editPartB.transDistanceKm}
                        onValueChange={(val) => setEditPartB((p) => ({ ...p, transDistanceKm: val ?? 0 }))}
                        className="font-mono tabular-nums"
                      />
                    </div>
                    <div className="space-y-1">
                      <Label>Transporter ID / GSTIN</Label>
                      <Input value={editPartB.transporterId} onChange={(e) => setEditPartB((p) => ({ ...p, transporterId: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>Transporter Name</Label>
                      <Input value={editPartB.transporterName} onChange={(e) => setEditPartB((p) => ({ ...p, transporterName: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>Transport Doc No (LR / RR)</Label>
                      <Input value={editPartB.transDocNumber} onChange={(e) => setEditPartB((p) => ({ ...p, transDocNumber: e.target.value }))} />
                    </div>
                    <div className="space-y-1">
                      <Label>Transport Doc Date</Label>
                      <Input type="date" value={editPartB.transDocDate} onChange={(e) => setEditPartB((p) => ({ ...p, transDocDate: e.target.value }))} />
                    </div>
                    <div className="sm:col-span-2 space-y-1">
                      <Label>Reason (if changing vehicle)</Label>
                      <Input value={editPartB.vehicleChangeReason} onChange={(e) => setEditPartB((p) => ({ ...p, vehicleChangeReason: e.target.value }))} placeholder="e.g. Transshipment / breakdown" />
                    </div>
                  </div>
                  {validityEst && validityEst.days !== null && (
                    <div className="rounded-md border border-emerald-200 bg-emerald-50/60 p-2.5 text-xs text-emerald-900">
                      <strong>Calculated Validity:</strong> {validityEst.days} day
                      {validityEst.days > 1 ? 's' : ''} ({editPartB.transDistanceKm} km ÷{' '}
                      {editPartB.vehicleType === 'O' ? 20 : 200} km/day) · Valid Upto:{' '}
                      <strong>
                        {(() => {
                          const baseIso = (activeEwb.portalEwbDate || activeEwb.createdAt || '').slice(0, 10);
                          const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(baseIso);
                          if (!m) return '-';
                          const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
                          dt.setUTCDate(dt.getUTCDate() + validityEst.days!);
                          return formatDateIN(dt.toISOString().slice(0, 10), 'DD MMM YYYY');
                        })()}
                      </strong>
                    </div>
                  )}
                  <div className="flex justify-end">
                    <Button type="button" onClick={() => void handleSavePartB()}>Save Part B</Button>
                  </div>
                </TabsContent>

                <TabsContent value="validation" className="space-y-3 pt-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="font-semibold text-navy-900">3-Tier Offline Validation Report</span>
                    <Button type="button" size="sm" variant="outline" onClick={() => void handleRunValidation()}>
                      Re-Run Validation
                    </Button>
                  </div>
                  {liveReport && (
                    <div className="space-y-3">
                      <div className="rounded-md border border-red-200 bg-red-50/70 p-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold text-red-800">
                          <ShieldAlert className="h-4 w-4" />
                          1. Local Structural Errors ({liveReport.structuralErrors.length})
                        </div>
                        {liveReport.structuralErrors.length === 0 ? (
                          <div className="text-emerald-700 flex items-center gap-1">
                            <CheckCircle2 className="h-3.5 w-3.5" /> Passed all local structural checks.
                          </div>
                        ) : (
                          liveReport.structuralErrors.map((err, i) => <div key={i}>• {err}</div>)
                        )}
                      </div>

                      <div className="rounded-md border border-amber-200 bg-amber-50/70 p-3 space-y-1">
                        <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                          <AlertTriangle className="h-4 w-4" />
                          2. Business-Rule Warnings ({liveReport.businessWarnings.length})
                        </div>
                        {liveReport.businessWarnings.length === 0 ? (
                          <div className="text-muted-foreground">No warnings.</div>
                        ) : (
                          liveReport.businessWarnings.map((w, i) => <div key={i}>• {w}</div>)
                        )}
                      </div>

                      <div className="rounded-md border border-border bg-muted/20 p-3 space-y-1">
                        <div className="font-semibold text-navy-900">
                          3. Portal-Only Checks (Cannot Be Guaranteed Offline)
                        </div>
                        {liveReport.portalChecks.map((p, i) => (
                          <div key={i} className="text-muted-foreground">• {p}</div>
                        ))}
                      </div>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="history" className="space-y-3 pt-2 text-xs">
                  <div className="rounded-md border border-border p-3 space-y-2">
                    <div className="font-semibold text-navy-900">Manual Status Change / Cancel</div>
                    <div className="flex flex-wrap gap-2">
                      <Input
                        className="flex-1"
                        placeholder="Reason / portal evidence note..."
                        value={statusReason}
                        onChange={(e) => setStatusReason(e.target.value)}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={async () => {
                          try {
                            if (!activeRow) throw new Error('Cloud revision unavailable. Refresh and retry.');
                            const next = await transitionCloudEwbStatus(
                              activeRow,
                              'awaiting_portal_submission' as EwbStatus,
                              statusReason
                            );
                            await refreshCloud(); setActiveEwb(next);
                            toast.success('Updated status.');
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : 'Status update failed.');
                          }
                        }}
                      >
                        Mark Awaiting Portal
                      </Button>
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={async () => {
                          try {
                            if (!activeRow) throw new Error('Cloud revision unavailable. Refresh and retry.');
                            const next = await transitionCloudEwbStatus(activeRow, 'cancelled', statusReason);
                            await refreshCloud(); setActiveEwb(next);
                            toast.success('Marked cancelled.');
                          } catch (err) {
                            toast.error(err instanceof Error ? err.message : 'Cancellation failed.');
                          }
                        }}
                      >
                        Cancel Record
                      </Button>
                    </div>
                  </div>

                  {(activeEwb.partBHistory ?? []).length > 0 && (
                    <div className="rounded-md border border-border p-3 space-y-1">
                      <div className="font-semibold text-navy-900">Vehicle Update History</div>
                      {(activeEwb.partBHistory ?? []).map((vh) => (
                        <div key={vh.id} className="font-mono text-[11px] text-muted-foreground">
                          {vh.previousVehicleNumber} &rarr; {vh.newVehicleNumber} ({vh.reason})
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="rounded-md border border-border p-3 space-y-1">
                    <div className="font-semibold text-navy-900">Audit Events</div>
                    {events.length === 0 ? (
                      <div className="text-muted-foreground">No events yet.</div>
                    ) : (
                      events
                        .slice()
                        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
                        .map((evt) => (
                          <div key={evt.uid} className="flex justify-between gap-2 border-b border-border/50 py-1 last:border-b-0">
                            <span>{evt.summary}</span>
                            <span className="font-mono text-[10.5px] text-muted-foreground shrink-0">
                              {new Date(evt.createdAt).toLocaleString('en-IN')}
                            </span>
                          </div>
                        ))
                    )}
                  </div>
                </TabsContent>
              </Tabs>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* JSON Export Preview Dialog */}
      <Dialog open={exportModalOpen} onOpenChange={setExportModalOpen}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>NIC Bulk JSON Export Preview (v{EWB_SCHEMA_VERSION})</DialogTitle>
            <DialogDescription>
              Verify against the latest schema on ewaybillgst.gov.in before uploading. Status stays
              &ldquo;Exported (Not Gov-Generated)&rdquo; until you import a real portal response.
            </DialogDescription>
          </DialogHeader>
          {exportErrors.length > 0 && (
            <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-0.5">
              <strong>Payload Structural Warnings:</strong>
              {exportErrors.map((err, i) => <div key={i}>• {err}</div>)}
            </div>
          )}
          <pre className="max-h-80 overflow-auto rounded-md border border-border bg-slate-950 p-3 font-mono text-[11px] text-slate-100">
            {exportJsonText}
          </pre>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(exportJsonText);
                toast.success('Copied JSON payload to clipboard.');
              }}
            >
              <Copy className="h-4 w-4" />
              Copy JSON
            </Button>
            <Button type="button" onClick={downloadExportFile}>
              <Download className="h-4 w-4" />
              Download {exportFileName}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Government Portal Response Import Dialog */}
      <Dialog open={importModalOpen} onOpenChange={setImportModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Import Government Portal Response JSON</DialogTitle>
            <DialogDescription>
              Upload or paste an authentic JSON response downloaded from ewaybillgst.gov.in. Raw
              data is preserved and missing values are never fabricated.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <Input type="file" accept=".json,application/json" onChange={(e) => void handleImportFile(e)} />
            <Textarea
              rows={7}
              className="font-mono text-xs"
              placeholder='Paste portal JSON response (e.g. {"ewayBillNo":"...","docNo":"...","validUpto":"..."})'
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
            />
            <div className="space-y-1">
              <Label className="text-xs">Optional: Force match single entry to local record</Label>
              <SelectNative value={manualMatchId} onChange={(e) => setManualMatchId(e.target.value)}>
                <option value="">Auto-match by localRef / docNo / ewbNo</option>
                {ewbs.map((e) => (
                  <option key={e.uid} value={e.uid}>
                    {e.localRefNumber} — {e.docNumber}
                  </option>
                ))}
              </SelectNative>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setImportModalOpen(false)}>Cancel</Button>
            <Button type="button" onClick={() => void handleProcessImport()}>Parse &amp; Import</Button>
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
