import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { ArrowRightLeft, FileText, PackageCheck, Plus, Trash2 } from 'lucide-react';
import { db } from '@/src/db/database';
import { getActiveBusinessProfile } from '@/src/db/masters';
import {
  deleteTrip,
  recordTripDeliveryFulfillment,
  saveTrip,
  transitionTripStatus,
} from '@/src/db/transport';
import type { TransactionModel, Trip, TripStatus } from '@/src/db/types';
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
  const [dlvDate, setDlvDate] = React.useState(getTodayISO());
  const [dlvQty, setDlvQty] = React.useState('');
  const [shortQty, setShortQty] = React.useState('0');
  const [excessQty, setExcessQty] = React.useState('0');
  const [overrideAuth, setOverrideAuth] = React.useState(false);
  const [overrideReason, setOverrideReason] = React.useState('');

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

  const trips = useLiveQuery(() => db.trips.toArray(), []) ?? [];
  const pos = useLiveQuery(() => db.purchaseOrders.toArray(), []) ?? [];
  const sos = useLiveQuery(() => db.salesOrders.toArray(), []) ?? [];
  const vehicles = useLiveQuery(() => db.vehicles.toArray(), []) ?? [];
  const transporters = useLiveQuery(() => db.transporters.toArray(), []) ?? [];
  const drivers = useLiveQuery(() => db.drivers.toArray(), []) ?? [];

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
      await saveTrip({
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
      toast.success('Trip created.');
      setModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to create trip.');
    }
  };

  const handleTransition = async () => {
    if (!statusTrip) return;
    try {
      await transitionTripStatus(statusTrip.id!, nextStatus, statusNote);
      toast.success(`Trip moved to ${TRIP_STATUS_LABELS[nextStatus]}.`);
      setStatusTrip(null);
      setStatusNote('');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Invalid transition.');
    }
  };

  const handleFulfill = async () => {
    if (!fulfillTrip) return;
    try {
      await recordTripDeliveryFulfillment({
        tripId: fulfillTrip.id!,
        eventDate: dlvDate,
        deliveredQuantity: Number(dlvQty) || 0,
        shortQuantity: Number(shortQty) || 0,
        excessQuantity: Number(excessQty) || 0,
        overrideAuthorized: overrideAuth,
        overrideReason,
      });
      toast.success('Delivery recorded & linked order quantities updated atomically.');
      setFulfillTrip(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Delivery recording failed.');
    }
  };

  const openPdf = async (t: Trip) => {
    try {
      const [biz, wgs] = await Promise.all([
        getActiveBusinessProfile(db),
        db.weighments.where('tripUid').equals(t.uid).toArray(),
      ]);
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
      await deleteTrip(t.id!);
      toast.success('Trip deleted.');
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
            Multiple trips per order with partial loading, delivery reconciliation, and lifecycle audit.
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
          <Button type="button" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            New Trip
          </Button>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        {filtered.length === 0 ? (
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
                      {t.status !== 'cancelled' && t.status !== 'completed' && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          title="Record Delivery & Sync Order"
                          onClick={() => {
                            setFulfillTrip(t);
                            setDlvDate(getTodayISO());
                            setDlvQty(String(t.loadedQuantity || t.expectedQuantity || ''));
                            setShortQty('0');
                            setExcessQty('0');
                            setOverrideAuth(false);
                            setOverrideReason('');
                          }}
                        >
                          <PackageCheck className="h-3.5 w-3.5" />
                        </Button>
                      )}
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

      {/* Delivery Fulfillment Sync Dialog */}
      <Dialog open={Boolean(fulfillTrip)} onOpenChange={(o) => !o && setFulfillTrip(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Record Trip Delivery — {fulfillTrip?.tripNumber}</DialogTitle>
            <DialogDescription>
              Atomically updates linked PO/SO remaining quantities with duplicate &amp; over-delivery protection.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label>Delivery Date</Label>
              <Input type="date" value={dlvDate} onChange={(e) => setDlvDate(e.target.value)} />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <Label>Delivered</Label>
                <Input type="number" step="0.001" value={dlvQty} onChange={(e) => setDlvQty(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Short</Label>
                <Input type="number" step="0.001" value={shortQty} onChange={(e) => setShortQty(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Excess</Label>
                <Input type="number" step="0.001" value={excessQty} onChange={(e) => setExcessQty(e.target.value)} />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={overrideAuth} onChange={(e) => setOverrideAuth(e.target.checked)} />
              Authorize over-delivery override (requires reason)
            </label>
            {overrideAuth && (
              <Input
                placeholder="Override reason (min 5 chars) *"
                value={overrideReason}
                onChange={(e) => setOverrideReason(e.target.value)}
              />
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setFulfillTrip(null)}>Cancel</Button>
            <Button type="button" onClick={() => void handleFulfill()}>Confirm Delivery</Button>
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
