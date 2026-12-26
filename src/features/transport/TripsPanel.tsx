import React from 'react';
import { toast } from 'sonner';
import { ArrowRightLeft, FileText, PackageCheck, Plus, RefreshCw, Trash2 } from 'lucide-react';
import type { BusinessProfile, Driver, PurchaseOrder, SalesOrder, TransactionModel, Trip, TripStatus, Transporter, Vehicle, Weighment } from '@/src/db/types';
import { listAllCloudRecords } from '@/src/lib/cloudData';
import { createCloudTrip, deleteCloudTrip, loadCloudTrips, recordCloudTripDelivery, transitionCloudTrip, type CloudTrip } from '@/src/lib/cloudTrips';
import { formatDateIN, formatINR, getTodayISO } from '@/src/lib/format';
import { ALLOWED_TRIP_TRANSITIONS, TRIP_STATUS_LABELS } from '@/src/lib/transport';
import { generateTripSheetPdf } from '@/src/lib/pdf/transportPdf';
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

export function TripsPanel() {
  const [search, setSearch] = React.useState('');
  const [statusFilter, setStatusFilter] = React.useState('all');
  const [modalOpen, setModalOpen] = React.useState(false);
  const [statusTrip, setStatusTrip] = React.useState<Trip | null>(null);
  const [nextStatus, setNextStatus] = React.useState<TripStatus>('assigned');
  const [statusNote, setStatusNote] = React.useState('');
  const [fulfillTrip, setFulfillTrip] = React.useState<Trip | null>(null);
  const [deliveryDate, setDeliveryDate] = React.useState(getTodayISO());
  const [deliveryQty, setDeliveryQty] = React.useState('');
  const [deliveryShort, setDeliveryShort] = React.useState('0');
  const [deliveryExcess, setDeliveryExcess] = React.useState('0');
  const [deliveryOverride, setDeliveryOverride] = React.useState(false);
  const [deliveryReason, setDeliveryReason] = React.useState('');
  const [deliveryNotes, setDeliveryNotes] = React.useState('');
  const [deliveryKey, setDeliveryKey] = React.useState('');


  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');

  // Form states
  const [loadingDate, setLoadingDate] = React.useState(getTodayISO());
  const [txModel, setTxModel] = React.useState<TransactionModel>('purchase_resale');
  const [poUid, setPoUid] = React.useState('');
  const [soUid, setSoUid] = React.useState('');
  const [vehicleUid, setVehicleUid] = React.useState('');
  const [vehicleFallback, setVehicleFallback] = React.useState('');
  const [transporterUid, setTransporterUid] = React.useState('');
  const [driverUid, setDriverUid] = React.useState('');
  const [driverFallback, setDriverFallback] = React.useState('');
  const [driverMobileFallback, setDriverMobileFallback] = React.useState('');
  const [loadingLoc, setLoadingLoc] = React.useState('');
  const [deliveryLoc, setDeliveryLoc] = React.useState('');
  const [expectedQty, setExpectedQty] = React.useState('');
  const [loadedQty, setLoadedQty] = React.useState('');
  const [estFreight, setEstFreight] = React.useState('0');
  const [notes, setNotes] = React.useState('');

  const [tripRows, setTripRows] = React.useState<CloudTrip[]>([]);
  const [pos, setPos] = React.useState<PurchaseOrder[]>([]);
  const [sos, setSos] = React.useState<SalesOrder[]>([]);
  const [vehicles, setVehicles] = React.useState<Vehicle[]>([]);
  const [transporters, setTransporters] = React.useState<Transporter[]>([]);
  const [drivers, setDrivers] = React.useState<Driver[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const refresh = React.useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    try {
      const [tripData, purchaseOrders, salesOrders, vehicleRows, transporterRows, driverRows] = await Promise.all([
        loadCloudTrips(),
        listAllCloudRecords<PurchaseOrder>('purchaseOrders'),
        listAllCloudRecords<SalesOrder>('salesOrders'),
        listAllCloudRecords<Vehicle>('vehicles'),
        listAllCloudRecords<Transporter>('transporters'),
        listAllCloudRecords<Driver>('drivers'),
      ]);
      setTripRows(tripData);
      setPos(purchaseOrders.map((row) => row.record));
      setSos(salesOrders.map((row) => row.record));
      setVehicles(vehicleRows.map((row) => row.record));
      setTransporters(transporterRows.map((row) => row.record));
      setDrivers(driverRows.map((row) => row.record));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load transport trips from the cloud.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);
  React.useEffect(() => { void refresh(); }, [refresh]);
  React.useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') void refresh(true); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [refresh]);
  const trips = React.useMemo(() => tripRows.map((row) => row.record), [tripRows]);

  const openCreate = () => {
    setLoadingDate(getTodayISO());
    setTxModel('purchase_resale');
    setPoUid('');
    setSoUid('');
    setVehicleUid('');
    setVehicleFallback('');
    setTransporterUid('');
    setDriverUid('');
    setDriverFallback('');
    setDriverMobileFallback('');
    setLoadingLoc('');
    setDeliveryLoc('');
    setExpectedQty('');
    setLoadedQty('');
    setEstFreight('0');
    setNotes('');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await createCloudTrip({
        loadingDate,
        transactionModel: txModel,
        purchaseOrderUid: poUid || undefined,
        salesOrderUid: soUid || undefined,
        vehicleUid: vehicleUid || undefined,
        vehicleNumberFallback: vehicleFallback,
        transporterUid: transporterUid || undefined,
        driverUid: driverUid || undefined,
        driverNameFallback: driverFallback,
        driverMobileFallback: driverMobileFallback,
        loadingLocation: loadingLoc,
        deliveryLocation: deliveryLoc,
        expectedQuantity: Number(expectedQty) || 0,
        loadedQuantity: Number(loadedQty) || 0,
        estimatedFreight: Number(estFreight) || 0,
        freightAmount: Number(estFreight) || 0,
        notes,
      });
      toast.success('Trip created in cloud.');
      setModalOpen(false);
      await refresh(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create trip.');
    }
  };

  const handleTransition = async () => {
    if (!statusTrip) return;
    try {
      const row = tripRows.find((item) => item.uid === statusTrip.uid);
      if (!row) throw new Error('Trip revision unavailable. Refresh and retry.');
      await transitionCloudTrip(row, nextStatus, statusNote);
      toast.success(`Trip moved to ${TRIP_STATUS_LABELS[nextStatus]} in cloud.`);
      await refresh(true);
      setStatusTrip(null);
      setStatusNote('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid transition.');
    }
  };

  const openDelivery = (trip: Trip) => {
    setFulfillTrip(trip);
    setDeliveryDate(getTodayISO());
    setDeliveryQty(String(Math.max(0, (trip.loadedQuantity ?? trip.loadingWeightMT ?? 0) - (trip.deliveredQuantity ?? 0))));
    setDeliveryShort('0'); setDeliveryExcess('0'); setDeliveryOverride(false);
    setDeliveryReason(''); setDeliveryNotes('');
    setDeliveryKey(trip.uid + '::delivery::' + crypto.randomUUID());
  };

  const handleDelivery = async () => {
    if (!fulfillTrip) return;
    try {
      const row = tripRows.find((item) => item.uid === fulfillTrip.uid);
      if (!row) throw new Error('Trip revision unavailable. Refresh and retry.');
      await recordCloudTripDelivery(row, {
        eventDate: deliveryDate, deliveredQuantity: Number(deliveryQty) || 0,
        shortQuantity: Number(deliveryShort) || 0, excessQuantity: Number(deliveryExcess) || 0,
        overrideAuthorized: deliveryOverride, overrideReason: deliveryReason,
        notes: deliveryNotes, idempotencyKey: deliveryKey,
      });
      toast.success('Trip delivery and linked order balances synchronized in one cloud transaction.');
      setFulfillTrip(null); await refresh(true);
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Unable to record trip delivery.'); }
  };
  const openPdf = async (t: Trip) => {
    try {
      const [profiles, weighments] = await Promise.all([
        listAllCloudRecords<BusinessProfile>('businessProfiles'),
        listAllCloudRecords<Weighment>('weighments'),
      ]);
      const biz = profiles.map((row) => row.record).find((profile) => profile.isActive);
      if (!biz) throw new Error('No active business profile is available in the cloud.');
      const wgs = weighments.map((row) => row.record).filter((item) => item.tripUid === t.uid);
      const bytes = await generateTripSheetPdf(t, wgs, biz);
      setPreviewTitle(`Trip Sheet — ${t.tripNumber}`);
      setPreviewFile(`${t.tripNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF generation failed.');
    }
  };

  const handleDelete = async (t: Trip) => {
    try {
      const row = tripRows.find((item) => item.uid === t.uid);
      if (!row) throw new Error('Trip revision unavailable. Refresh and retry.');
      await deleteCloudTrip(row);
      toast.success('Trip deleted from cloud.');
      await refresh(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Cannot delete trip.');
    }
  };

  const filtered = trips
    .filter((t) => {
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      const q = search.trim().toLowerCase();
      if (!q) return true;
      return (
        t.tripNumber.toLowerCase().includes(q) ||
        t.vehicleNumberSnapshot.toLowerCase().includes(q) ||
        (t.salesOrderNumber || '').toLowerCase().includes(q) ||
        (t.purchaseOrderNumber || '').toLowerCase().includes(q) ||
        (t.transporterNameSnapshot || '').toLowerCase().includes(q)
      );
    })
    .sort((a, b) => b.loadingDate.localeCompare(a.loadingDate));

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Trips ({filtered.length})</CardTitle>
          <CardDescription>
            Cloud-backed trips with atomic delivery reconciliation to linked purchase and sales orders.
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            className="sm:w-48"
            placeholder="Search trip / vehicle / SO..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <SelectNative value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="all">All Statuses</option>
            {Object.entries(TRIP_STATUS_LABELS).map(([k, lbl]) => (
              <option key={k} value={k}>
                {lbl}
              </option>
            ))}
          </SelectNative>
          <Button type="button" variant="outline" size="sm" onClick={() => void refresh(true)} disabled={refreshing} title="Refresh cloud data">
            <RefreshCw className="h-4 w-4" />
          </Button>
          <Button type="button" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            New Trip
          </Button>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        {loading ? (
          <div className="border-t border-border px-4 py-10 text-center text-sm text-muted-foreground">Loading cloud trips…</div>
        ) : filtered.length === 0 ? (
          <div className="border-t border-border px-4 py-10 text-center text-sm text-muted-foreground">
            No trips recorded yet. Create a trip to link a lorry to an order.
          </div>
        ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Trip No</TableHead>
              <TableHead>Vehicle / Driver</TableHead>
              <TableHead>Orders</TableHead>
              <TableHead className="text-right">Loaded / Delv</TableHead>
              <TableHead className="text-right">Expenses</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="pr-5 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {false ? (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-sm text-muted-foreground">
                  No trips recorded yet.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((t) => (
                <TableRow key={t.uid}>
                  <TableCell className="pl-5 font-mono text-xs font-semibold text-navy-900">
                    <div>{t.tripNumber}</div>
                    <div className="font-sans font-normal text-muted-foreground">
                      {formatDateIN(t.loadingDate)}
                    </div>
                  </TableCell>
                  <TableCell className="text-xs">
                    <div className="font-mono font-medium">{t.vehicleNumberSnapshot}</div>
                    <div className="text-muted-foreground">
                      {t.driverNameSnapshot || 'No driver'} {t.transporterNameSnapshot ? `· ${t.transporterNameSnapshot}` : ''}
                    </div>
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    {t.purchaseOrderNumber && <div>PO: {t.purchaseOrderNumber}</div>}
                    {t.salesOrderNumber && <div>SO: {t.salesOrderNumber}</div>}
                    {!t.purchaseOrderNumber && !t.salesOrderNumber && <span className="text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums">
                    <div>L: {t.loadedQuantity ?? t.loadingWeightMT ?? 0} {t.unit ?? 'MT'}</div>
                    <div className="text-muted-foreground">D: {t.deliveredQuantity ?? 0}</div>
                  </TableCell>
                  <TableCell className="text-right font-mono text-xs tabular-nums">
                    {formatINR(t.totalTripExpenses)}
                  </TableCell>
                  <TableCell className="text-xs font-medium whitespace-nowrap">
                    {TRIP_STATUS_LABELS[t.status] ?? t.status}
                  </TableCell>
                  <TableCell className="pr-5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1">
                      {ALLOWED_TRIP_TRANSITIONS[t.status]?.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          title="Update Status"
                          onClick={() => {
                            setStatusTrip(t);
                            setNextStatus(ALLOWED_TRIP_TRANSITIONS[t.status][0]);
                            setStatusNote('');
                          }}
                        >
                          <ArrowRightLeft className="h-3.5 w-3.5" />
                        </Button>
                      )}
                      <Button type="button" variant="ghost" size="sm"
                        disabled={t.status === 'cancelled' || t.status === 'delivered' || t.status === 'completed'}
                        title="Record delivery and synchronize linked orders" onClick={() => openDelivery(t)}>
                        <PackageCheck className="h-3.5 w-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => void openPdf(t)}>
                        <FileText className="h-3.5 w-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="sm" onClick={() => void handleDelete(t)}>
                        <Trash2 className="h-3.5 w-3.5 text-muted-foreground" />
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

      {/* Create Trip Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create Transport Trip</DialogTitle>
            <DialogDescription>
              Link a hired lorry to a Purchase Order and/or Sales Order. One-time drivers can be typed directly.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Loading Date *</Label>
                <Input type="date" required value={loadingDate} onChange={(e) => setLoadingDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Transaction Model</Label>
                <SelectNative value={txModel} onChange={(e) => setTxModel(e.target.value as TransactionModel)}>
                  <option value="purchase_resale">Purchase &amp; Resale</option>
                  <option value="commission_agency">Commission / Agency</option>
                  <option value="bill_to_ship_to">Bill-to / Ship-to</option>
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Purchase Order (Optional)</Label>
                <SelectNative value={poUid} onChange={(e) => setPoUid(e.target.value)}>
                  <option value="">None</option>
                  {pos.filter((p) => p.status !== 'cancelled').map((p) => (
                    <option key={p.uid} value={p.uid}>
                      {p.orderNumber} — {p.supplierNameSnapshot} (Rem: {p.remainingQuantity})
                    </option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Sales Order (Optional)</Label>
                <SelectNative value={soUid} onChange={(e) => {
                  setSoUid(e.target.value);
                  const found = sos.find((x) => x.uid === e.target.value);
                  if (found) setTxModel(found.transactionModel);
                }}>
                  <option value="">None</option>
                  {sos.filter((s) => s.status !== 'cancelled').map((s) => (
                    <option key={s.uid} value={s.uid}>
                      {s.orderNumber} — {s.customerNameSnapshot} (Rem: {s.remainingQuantity})
                    </option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Vehicle (Saved Master)</Label>
                <SelectNative value={vehicleUid} onChange={(e) => setVehicleUid(e.target.value)}>
                  <option value="">Enter vehicle no manually...</option>
                  {vehicles.map((v) => (
                    <option key={v.uid} value={v.uid}>
                      {v.registrationNumber} ({v.vehicleType})
                    </option>
                  ))}
                </SelectNative>
              </div>
              {!vehicleUid && (
                <div className="space-y-1">
                  <Label>Vehicle Number (Manual) *</Label>
                  <Input required value={vehicleFallback} onChange={(e) => setVehicleFallback(e.target.value)} placeholder="AP39AB1234" />
                </div>
              )}
              <div className="space-y-1">
                <Label>Transporter</Label>
                <SelectNative value={transporterUid} onChange={(e) => setTransporterUid(e.target.value)}>
                  <option value="">Direct / Market</option>
                  {transporters.map((tr) => (
                    <option key={tr.uid} value={tr.uid}>{tr.name}</option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Driver (Saved or One-Time)</Label>
                <SelectNative value={driverUid} onChange={(e) => setDriverUid(e.target.value)}>
                  <option value="">Enter one-time driver below...</option>
                  {drivers.map((d) => (
                    <option key={d.uid} value={d.uid}>{d.name}</option>
                  ))}
                </SelectNative>
              </div>
              {!driverUid && (
                <>
                  <Input placeholder="One-time Driver Name" value={driverFallback} onChange={(e) => setDriverFallback(e.target.value)} />
                  <Input placeholder="Driver Mobile" value={driverMobileFallback} onChange={(e) => setDriverMobileFallback(e.target.value)} />
                </>
              )}
              <div className="space-y-1">
                <Label>Loading Location</Label>
                <Input value={loadingLoc} onChange={(e) => setLoadingLoc(e.target.value)} placeholder="Factory / quarry" />
              </div>
              <div className="space-y-1">
                <Label>Delivery Location</Label>
                <Input value={deliveryLoc} onChange={(e) => setDeliveryLoc(e.target.value)} placeholder="Farm / site" />
              </div>
              <div className="space-y-1">
                <Label>Expected Qty (MT)</Label>
                <Input type="number" step="0.001" value={expectedQty} onChange={(e) => setExpectedQty(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Loaded Qty (MT)</Label>
                <Input type="number" step="0.001" value={loadedQty} onChange={(e) => setLoadedQty(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Estimated Freight (₹)</Label>
                <Input type="number" step="0.01" value={estFreight} onChange={(e) => setEstFreight(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Notes</Label>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit">Create Trip</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cloud Trip Delivery Dialog */}
      <Dialog open={Boolean(fulfillTrip)} onOpenChange={(open) => { if (!open) setFulfillTrip(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Record Trip Delivery — {fulfillTrip?.tripNumber}</DialogTitle>
            <DialogDescription>Delivery, linked PO/SO quantities, fulfilment events and audit entries are saved together in one cloud transaction.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label>Delivery Date *</Label><Input type="date" required value={deliveryDate} onChange={(e) => setDeliveryDate(e.target.value)} /></div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1"><Label>Delivered ({fulfillTrip?.unit ?? 'MT'})</Label><Input type="number" min="0" step="0.001" value={deliveryQty} onChange={(e) => setDeliveryQty(e.target.value)} /></div>
              <div className="space-y-1"><Label>Short</Label><Input type="number" min="0" step="0.001" value={deliveryShort} onChange={(e) => setDeliveryShort(e.target.value)} /></div>
              <div className="space-y-1"><Label>Excess</Label><Input type="number" min="0" step="0.001" value={deliveryExcess} onChange={(e) => setDeliveryExcess(e.target.value)} /></div>
            </div>
            <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={deliveryOverride} onChange={(e) => setDeliveryOverride(e.target.checked)} />Authorize over-delivery (requires reason)</label>
            {deliveryOverride && <Input placeholder="Override reason (minimum 5 characters) *" value={deliveryReason} onChange={(e) => setDeliveryReason(e.target.value)} />}
            <div className="space-y-1"><Label>Notes</Label><Textarea rows={2} value={deliveryNotes} onChange={(e) => setDeliveryNotes(e.target.value)} /></div>
          </div>
          <DialogFooter><Button type="button" variant="outline" onClick={() => setFulfillTrip(null)}>Cancel</Button><Button type="button" onClick={() => void handleDelivery()}>Confirm Delivery</Button></DialogFooter>
        </DialogContent>
      </Dialog>
      {/* Transition Status Dialog */}
      <Dialog open={Boolean(statusTrip)} onOpenChange={(o) => !o && setStatusTrip(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Update Trip Status — {statusTrip?.tripNumber}</DialogTitle>
            <DialogDescription>
              Current: {statusTrip ? TRIP_STATUS_LABELS[statusTrip.status] : ''}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <SelectNative value={nextStatus} onChange={(e) => setNextStatus(e.target.value as TripStatus)}>
              {statusTrip &&
                ALLOWED_TRIP_TRANSITIONS[statusTrip.status]?.map((st) => (
                  <option key={st} value={st}>
                    {TRIP_STATUS_LABELS[st]}
                  </option>
                ))}
            </SelectNative>
            <Textarea
              rows={2}
              placeholder={nextStatus === 'cancelled' ? 'Cancellation reason (min 5 chars) *' : 'Optional note...'}
              value={statusNote}
              onChange={(e) => setStatusNote(e.target.value)}
            />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setStatusTrip(null)}>Cancel</Button>
            <Button type="button" onClick={() => void handleTransition()}>Update Status</Button>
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
    </Card>
  );
}
