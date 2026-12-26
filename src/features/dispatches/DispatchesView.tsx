import React from 'react';
import { toast } from 'sonner';
import { FileText, PackageCheck, Plus, RefreshCw, Route } from 'lucide-react';
import { listAllCloudRecords } from '@/src/lib/cloudData';
import { acknowledgeCloudDeliveryChallan, issueCloudDeliveryChallan, loadCloudDispatchWorkspace, saveCloudDispatch, type CloudDispatch, type CloudDeliveryChallan } from '@/src/lib/cloudDispatches';
import type { ModuleId } from '@/src/config/navigation';
import type { BusinessProfile, DeliveryChallan, Dispatch, DispatchStatus } from '@/src/db/types';
import { formatDateIN, getTodayISO } from '@/src/lib/format';
import { ALLOWED_DISPATCH_TRANSITIONS, DISPATCH_STATUS_LABELS } from '@/src/lib/transport';
import { generateDeliveryChallanPdf } from '@/src/lib/pdf/transportPdf';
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

interface DispatchesViewProps {
  onNavigate?: (id: ModuleId) => void;
}

export function DispatchesView({ onNavigate }: DispatchesViewProps) {
  const [tab, setTab] = React.useState('dispatches');
  const [dispatchModal, setDispatchModal] = React.useState(false);
  const [editDispatch, setEditDispatch] = React.useState<Dispatch | null>(null);
  const [challanModal, setChallanModal] = React.useState(false);
  const [ackChallan, setAckChallan] = React.useState<DeliveryChallan | null>(null);
  const [ackBy, setAckBy] = React.useState('');
  const [ackDate, setAckDate] = React.useState(getTodayISO());

  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');

  // Dispatch form
  const [dDate, setDDate] = React.useState(getTodayISO());
  const [dSoUid, setDSoUid] = React.useState('');
  const [dInvUid, setDInvUid] = React.useState('');
  const [dTripUid, setDTripUid] = React.useState('');
  const [dVeh, setDVeh] = React.useState('');
  const [dDriver, setDDriver] = React.useState('');
  const [dQty, setDQty] = React.useState('');
  const [dRecQty, setDRecQty] = React.useState('0');
  const [dShortQty, setDShortQty] = React.useState('0');
  const [dRejQty, setDRejQty] = React.useState('0');
  const [dRetQty, setDRetQty] = React.useState('0');
  const [dStatus, setDStatus] = React.useState<DispatchStatus>('prepared');
  const [dNotes, setDNotes] = React.useState('');

  // Challan form
  const [cDate, setCDate] = React.useState(getTodayISO());
  const [cSoUid, setCSoUid] = React.useState('');
  const [cDispUid, setCDispUid] = React.useState('');
  const [cInvUid, setCInvUid] = React.useState('');
  const [cReason, setCReason] = React.useState('Supply of Limestone');
  const [cConsignee, setCConsignee] = React.useState('');
  const [cGstin, setCGstin] = React.useState('');
  const [cCity, setCCity] = React.useState('');
  const [cState, setCState] = React.useState('');
  const [cStateCode, setCStateCode] = React.useState('');
  const [cPin, setCPin] = React.useState('');
  const [cTransporter, setCTransporter] = React.useState('');
  const [cVehicle, setCVehicle] = React.useState('');
  const [cDriver, setCDriver] = React.useState('');
  const [cProduct, setCProduct] = React.useState('');
  const [cHsn, setCHsn] = React.useState('');
  const [cQty, setCQty] = React.useState('');
  const [cRemarks, setCRemarks] = React.useState('');

  const [dispatchRows, setDispatchRows] = React.useState<CloudDispatch[]>([]);
  const [challanRows, setChallanRows] = React.useState<CloudDeliveryChallan[]>([]);
  const [salesOrders, setSalesOrders] = React.useState<import('@/src/db/types').SalesOrder[]>([]);
  const [salesInvoices, setSalesInvoices] = React.useState<import('@/src/db/types').SalesInvoice[]>([]);
  const [trips, setTrips] = React.useState<import('@/src/db/types').Trip[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const refresh = React.useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    try {
      const data = await loadCloudDispatchWorkspace();
      setDispatchRows(data.dispatches); setChallanRows(data.challans);
      setSalesOrders(data.salesOrders); setSalesInvoices(data.salesInvoices); setTrips(data.trips);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Unable to load cloud dispatch records.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);
  React.useEffect(() => { void refresh(); }, [refresh]);
  React.useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') void refresh(true); };
    window.addEventListener('focus', onFocus); document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [refresh]);
  const dispatches = React.useMemo(() => dispatchRows.map(row => row.record), [dispatchRows]);
  const challans = React.useMemo(() => challanRows.map(row => row.record), [challanRows]);

  const taxInvoices = salesInvoices.filter(
    (inv) => inv.documentKind === 'tax_invoice' && inv.status !== 'cancelled' && inv.status !== 'draft'
  );

  const openNewDispatch = () => {
    setEditDispatch(null);
    setDDate(getTodayISO());
    setDSoUid('');
    setDInvUid('');
    setDTripUid('');
    setDVeh('');
    setDDriver('');
    setDQty('');
    setDRecQty('0');
    setDShortQty('0');
    setDRejQty('0');
    setDRetQty('0');
    setDStatus('prepared');
    setDNotes('');
    setDispatchModal(true);
  };

  const openEditDispatch = (d: Dispatch) => {
    setEditDispatch(d);
    setDDate(d.dispatchDate);
    setDSoUid(d.salesOrderUid || '');
    setDInvUid(d.salesInvoiceUid || '');
    setDTripUid(d.tripUid || '');
    setDVeh(d.vehicleNumber);
    setDDriver(d.driverName || '');
    setDQty(String(d.dispatchedQuantityMT));
    setDRecQty(String(d.receivedQuantityMT));
    setDShortQty(String(d.shortQuantityMT));
    setDRejQty(String(d.rejectedQuantityMT));
    setDRetQty(String(d.returnedQuantityMT ?? 0));
    setDStatus(d.status);
    setDNotes(d.notes || '');
    setDispatchModal(true);
  };

  const handleSaveDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const current = editDispatch ? dispatchRows.find(row => row.uid === editDispatch.uid) : undefined;
      if (editDispatch && !current) throw new Error('Dispatch revision unavailable. Refresh and retry.');
      const saved = await saveCloudDispatch({
        dispatchDate: dDate,
        salesOrderUid: dSoUid || undefined,
        salesInvoiceUid: dInvUid || undefined,
        tripUid: dTripUid || undefined,
        vehicleNumber: dVeh,
        driverName: dDriver,
        dispatchedQuantityMT: Number(dQty) || 0,
        receivedQuantityMT: Number(dRecQty) || 0,
        shortQuantityMT: Number(dShortQty) || 0,
        rejectedQuantityMT: Number(dRejQty) || 0,
        returnedQuantityMT: Number(dRetQty) || 0,
        status: dStatus,
        notes: dNotes,
      }, current);
      if (saved.invoiceRequirementWarning) {
        toast.warning(saved.invoiceRequirementWarning);
      }
      toast.success(editDispatch ? 'Dispatch updated in cloud.' : 'Dispatch created in cloud.');
      setDispatchModal(false);
      await refresh(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save dispatch.');
    }
  };

  const openNewChallan = (fromDispatch?: Dispatch) => {
    setCDate(getTodayISO());
    setCSoUid(fromDispatch?.salesOrderUid || '');
    setCDispUid(fromDispatch?.uid || '');
    setCInvUid(fromDispatch?.salesInvoiceUid || '');
    setCReason('Supply of Limestone');
    const linkedSo = salesOrders.find((s) => s.uid === (fromDispatch?.salesOrderUid || ''));
    setCConsignee(linkedSo?.shipToNameSnapshot || linkedSo?.customerNameSnapshot || '');
    setCGstin(linkedSo?.customerGstinSnapshot || '');
    setCCity(linkedSo?.deliveryAddressSnapshot?.city || '');
    setCState(linkedSo?.deliveryAddressSnapshot?.state || '');
    setCStateCode(linkedSo?.deliveryAddressSnapshot?.stateCode || '');
    setCPin(linkedSo?.deliveryAddressSnapshot?.pinCode || '');
    setCTransporter(fromDispatch?.transporterName || '');
    setCVehicle(fromDispatch?.vehicleNumber || '');
    setCDriver(fromDispatch?.driverName || '');
    setCProduct(linkedSo?.items[0]?.productName || '');
    setCHsn(linkedSo?.items[0]?.hsnCode || '');
    setCQty(String(fromDispatch?.dispatchedQuantityMT || ''));
    setCRemarks('');
    setChallanModal(true);
  };

  const handleSaveChallan = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await issueCloudDeliveryChallan({
        challanDate: cDate,
        reasonForMovement: cReason,
        salesOrderUid: cSoUid || undefined,
        dispatchUid: cDispUid || undefined,
        salesInvoiceUid: cInvUid || undefined,
        consigneeName: cConsignee,
        consigneeGstin: cGstin,
        deliveryAddress: {
          line1: cCity,
          city: cCity,
          state: cState,
          stateCode: cStateCode,
          pinCode: cPin,
        },
        transporterName: cTransporter,
        vehicleNumber: cVehicle,
        driverName: cDriver,
        items: [
          {
            id: `dc_line_${Date.now()}`,
            productUid: '',
            productName: cProduct || 'Limestone',
            hsnCode: cHsn,
            unit: 'MT',
            quantity: Number(cQty) || 0,
          },
        ],
        remarks: cRemarks,
      });
      toast.success('Delivery Challan issued to cloud (distinct non-invoice document).');
      setChallanModal(false);
      await refresh(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create Delivery Challan.');
    }
  };

  const openChallanPdf = async (dc: DeliveryChallan) => {
    try {
      const profiles = await listAllCloudRecords<BusinessProfile>('businessProfiles');
      const biz = profiles.map(row => row.record).find(profile => profile.isActive);
      if (!biz) throw new Error('No active business profile is available in the cloud.');
      const bytes = await generateDeliveryChallanPdf(dc, biz);
      setPreviewTitle(`Delivery Challan — ${dc.challanNumber}`);
      setPreviewFile(`${dc.challanNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF generation failed.');
    }
  };

  const handleAckChallan = async () => {
    if (!ackChallan) return;
    try {
      const current = challanRows.find(row => row.uid === ackChallan.uid);
      if (!current) throw new Error('Challan revision unavailable. Refresh and retry.');
      await acknowledgeCloudDeliveryChallan(current, ackBy, ackDate);
      toast.success('Customer acknowledgement saved to cloud.');
      await refresh(true);
      setAckChallan(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to record acknowledgement.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">
          Logistics &amp; Compliance · Goods Movement &amp; Non-Invoice Challans
        </p>
        <div className="flex items-center gap-2">
          <PackageCheck className="h-6 w-6 text-primary" aria-hidden="true" />
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
            Dispatch &amp; Delivery Challans
          </h1>
        </div>
        <p className="text-sm text-muted-foreground">
          Track dispatches, partial/short/rejected/returned quantities, and distinct FY-numbered
          Delivery Challans (never presented as GST tax invoices).
        </p>
      </div>

      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        {loading && <p className="text-xs text-muted-foreground">Loading dispatches and challans from cloud…</p>}
        <TabsList>
          <TabsTrigger value="dispatches">Dispatches ({dispatches.length})</TabsTrigger>
          <TabsTrigger value="challans">Delivery Challans ({challans.length})</TabsTrigger>
        </TabsList>

        <TabsContent value="dispatches">
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Dispatch Register</CardTitle>
                <CardDescription>
                  Link dispatches to sales orders, trips, invoices (optional workflow warning), and challans.
                </CardDescription>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => void refresh(true)} disabled={refreshing} title="Refresh cloud records"><RefreshCw className="h-4 w-4" /></Button>
                <Button type="button" onClick={openNewDispatch}>
                <Plus className="h-4 w-4" />
                New Dispatch
                </Button>
              </div>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Ref No</TableHead>
                    <TableHead>Date / Vehicle</TableHead>
                    <TableHead>Order / Invoice</TableHead>
                    <TableHead className="text-right">Disp / Recv / Short</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-5 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dispatches.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">
                        No dispatches recorded yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    dispatches
                      .slice()
                      .sort((a, b) => b.dispatchDate.localeCompare(a.dispatchDate))
                      .map((d) => (
                        <TableRow key={d.uid}>
                          <TableCell className="pl-5 font-mono text-xs font-semibold text-navy-900">
                            <div>{d.challanNumber}</div>
                            {d.deliveryChallanNumber && (
                              <div className="text-[11px] font-normal text-muted-foreground">
                                DC: {d.deliveryChallanNumber}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            <div>{formatDateIN(d.dispatchDate)}</div>
                            <div className="font-mono text-muted-foreground">{d.vehicleNumber}</div>
                          </TableCell>
                          <TableCell className="font-mono text-xs">
                            <div>{d.salesOrderNumber || '—'}</div>
                            <div className={d.salesInvoiceNumber ? 'text-emerald-700' : 'text-amber-700'}>
                              {d.salesInvoiceNumber || 'No Invoice Linked'}
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {d.dispatchedQuantityMT} / {d.receivedQuantityMT} / {d.shortQuantityMT} MT
                          </TableCell>
                          <TableCell className="text-xs font-medium">
                            {DISPATCH_STATUS_LABELS[d.status] ?? d.status}
                          </TableCell>
                          <TableCell className="pr-5 text-right whitespace-nowrap">
                            <Button type="button" variant="ghost" size="sm" onClick={() => openEditDispatch(d)}>
                              Update
                            </Button>
                            {!d.deliveryChallanUid && (
                              <Button type="button" variant="ghost" size="sm" onClick={() => openNewChallan(d)}>
                                + Challan
                              </Button>
                            )}
                          </TableCell>
                        </TableRow>
                      ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="challans">
          <Card>
            <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle>Delivery Challans</CardTitle>
                <CardDescription>
                  FY-numbered movement documents clearly marked &ldquo;Not a Tax Invoice&rdquo;.
                </CardDescription>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => void refresh(true)} disabled={refreshing} title="Refresh cloud records"><RefreshCw className="h-4 w-4" /></Button>
                <Button type="button" onClick={() => openNewChallan()}>
                <Plus className="h-4 w-4" />
                Issue Delivery Challan
                </Button>
              </div>
            </CardHeader>
            <CardContent className="px-0 pb-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Challan No</TableHead>
                    <TableHead>Date / Vehicle</TableHead>
                    <TableHead>Consignee</TableHead>
                    <TableHead className="text-right">Quantity</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-5 text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {challans.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="py-10 text-center text-sm text-muted-foreground">
                        No Delivery Challans issued yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    challans
                      .slice()
                      .sort((a, b) => b.challanDate.localeCompare(a.challanDate))
                      .map((dc) => (
                        <TableRow key={dc.uid}>
                          <TableCell className="pl-5 font-mono text-xs font-semibold text-navy-900">
                            <div>{dc.challanNumber}</div>
                            {dc.ewayBillRef && (
                              <div className="text-[11px] font-normal text-muted-foreground">
                                EWB: {dc.ewayBillRef}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-xs">
                            <div>{formatDateIN(dc.challanDate)}</div>
                            <div className="font-mono text-muted-foreground">{dc.vehicleNumber}</div>
                          </TableCell>
                          <TableCell className="text-xs font-medium">{dc.consigneeName}</TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {dc.totalQuantity} {dc.unit}
                          </TableCell>
                          <TableCell className="text-xs font-medium capitalize">{dc.status}</TableCell>
                          <TableCell className="pr-5 text-right whitespace-nowrap">
                            {dc.status !== 'delivered' && dc.status !== 'cancelled' && (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                onClick={() => {
                                  setAckChallan(dc);
                                  setAckBy('');
                                  setAckDate(getTodayISO());
                                }}
                              >
                                Acknowledge
                              </Button>
                            )}
                            <Button type="button" variant="ghost" size="sm" disabled title="E-Way Bill cloud linking is the next migration group">
                              <Route className="h-3.5 w-3.5" /> EWB
                            </Button>
                            <Button type="button" variant="ghost" size="sm" onClick={() => void openChallanPdf(dc)}>
                              <FileText className="h-3.5 w-3.5" />
                              PDF
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Dispatch Modal */}
      <Dialog open={dispatchModal} onOpenChange={setDispatchModal}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editDispatch ? `Update Dispatch — ${editDispatch.challanNumber}` : 'New Dispatch'}</DialogTitle>
            <DialogDescription>
              A finalized sales invoice is optional during dispatch preparation; a warning is recorded when unlinked.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveDispatch} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Dispatch Date *</Label>
                <Input type="date" required value={dDate} onChange={(e) => setDDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Status</Label>
                <SelectNative value={dStatus} onChange={(e) => setDStatus(e.target.value as DispatchStatus)}>
                  {(editDispatch
                    ? [editDispatch.status, ...(ALLOWED_DISPATCH_TRANSITIONS[editDispatch.status] ?? [])]
                    : (['planned', 'prepared', 'loading_confirmed', 'dispatched'] as DispatchStatus[])
                  ).map((st) => (
                    <option key={st} value={st}>
                      {DISPATCH_STATUS_LABELS[st] ?? st}
                    </option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Trip</Label>
                <SelectNative value={dTripUid} onChange={(e) => {
                  setDTripUid(e.target.value);
                  const t = trips.find((x) => x.uid === e.target.value);
                  if (t) {
                    setDVeh(t.vehicleNumberSnapshot);
                    setDDriver(t.driverNameSnapshot || '');
                    setDQty(String(t.loadedQuantity || t.expectedQuantity || ''));
                    if (t.salesOrderUid) setDSoUid(t.salesOrderUid);
                  }
                }}>
                  <option value="">Optional...</option>
                  {trips.map((t) => (
                    <option key={t.uid} value={t.uid}>
                      {t.tripNumber} — {t.vehicleNumberSnapshot}
                    </option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Sales Order</Label>
                <SelectNative value={dSoUid} onChange={(e) => setDSoUid(e.target.value)}>
                  <option value="">Optional...</option>
                  {salesOrders.map((s) => (
                    <option key={s.uid} value={s.uid}>{s.orderNumber} — {s.customerNameSnapshot}</option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Finalized Sales Invoice (Optional)</Label>
                <SelectNative value={dInvUid} onChange={(e) => setDInvUid(e.target.value)}>
                  <option value="">Not linked yet (warning shown)</option>
                  {taxInvoices.map((inv) => (
                    <option key={inv.uid} value={inv.uid}>{inv.invoiceNumber} — {inv.billToSnapshot.legalName}</option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Vehicle Number *</Label>
                <Input required value={dVeh} onChange={(e) => setDVeh(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Driver</Label>
                <Input value={dDriver} onChange={(e) => setDDriver(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Dispatched Qty (MT) *</Label>
                <Input required type="number" step="0.001" value={dQty} onChange={(e) => setDQty(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Received Qty (MT)</Label>
                <Input type="number" step="0.001" value={dRecQty} onChange={(e) => setDRecQty(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Short Qty (MT)</Label>
                <Input type="number" step="0.001" value={dShortQty} onChange={(e) => setDShortQty(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Rejected / Returned Qty (MT)</Label>
                <div className="flex gap-1.5">
                  <Input placeholder="Rej" type="number" step="0.001" value={dRejQty} onChange={(e) => setDRejQty(e.target.value)} />
                  <Input placeholder="Ret" type="number" step="0.001" value={dRetQty} onChange={(e) => setDRetQty(e.target.value)} />
                </div>
              </div>
            </div>
            <Textarea rows={2} placeholder="Notes / delivery remarks" value={dNotes} onChange={(e) => setDNotes(e.target.value)} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDispatchModal(false)}>Cancel</Button>
              <Button type="submit">Save Dispatch</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delivery Challan Modal */}
      <Dialog open={challanModal} onOpenChange={setChallanModal}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Issue Delivery Challan</DialogTitle>
            <DialogDescription>
              Distinct movement document — clearly labeled NOT A TAX INVOICE.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveChallan} className="space-y-3">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Challan Date *</Label>
                <Input type="date" required value={cDate} onChange={(e) => setCDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Reason for Movement *</Label>
                <Input required value={cReason} onChange={(e) => setCReason(e.target.value)} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label>Consignee Name *</Label>
                <Input required value={cConsignee} onChange={(e) => setCConsignee(e.target.value)} />
              </div>
              <Input placeholder="Consignee GSTIN (optional)" value={cGstin} onChange={(e) => setCGstin(e.target.value)} />
              <Input placeholder="Delivery City *" required value={cCity} onChange={(e) => setCCity(e.target.value)} />
              <Input placeholder="State *" required value={cState} onChange={(e) => setCState(e.target.value)} />
              <Input placeholder="State Code (e.g. 37) *" required value={cStateCode} onChange={(e) => setCStateCode(e.target.value)} />
              <Input placeholder="PIN Code" value={cPin} onChange={(e) => setCPin(e.target.value)} />
              <Input placeholder="Vehicle Number *" required value={cVehicle} onChange={(e) => setCVehicle(e.target.value)} />
              <Input placeholder="Transporter Name" value={cTransporter} onChange={(e) => setCTransporter(e.target.value)} />
              <Input placeholder="Driver Name" value={cDriver} onChange={(e) => setCDriver(e.target.value)} />
              <Input placeholder="Product Name *" required value={cProduct} onChange={(e) => setCProduct(e.target.value)} />
              <Input placeholder="HSN Code (optional)" value={cHsn} onChange={(e) => setCHsn(e.target.value)} />
              <Input placeholder="Quantity (MT) *" required type="number" step="0.001" value={cQty} onChange={(e) => setCQty(e.target.value)} />
            </div>
            <Textarea rows={2} placeholder="Remarks" value={cRemarks} onChange={(e) => setCRemarks(e.target.value)} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setChallanModal(false)}>Cancel</Button>
              <Button type="submit">Issue Challan</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Acknowledgement Dialog */}
      <Dialog open={Boolean(ackChallan)} onOpenChange={(o) => !o && setAckChallan(null)}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Acknowledge Delivery — {ackChallan?.challanNumber}</DialogTitle>
          </DialogHeader>
          <div className="space-y-3">
            <Input placeholder="Received / Acknowledged By" value={ackBy} onChange={(e) => setAckBy(e.target.value)} />
            <Input type="date" value={ackDate} onChange={(e) => setAckDate(e.target.value)} />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAckChallan(null)}>Cancel</Button>
            <Button type="button" onClick={() => void handleAckChallan()}>Confirm</Button>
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
