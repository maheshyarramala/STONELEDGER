import React from 'react';
import { toast } from 'sonner';
import { FileText, Plus } from 'lucide-react';
import type { FreightCalculationMethod, LorryHireRecord, Trip, Transporter, Vehicle, Driver } from '@/src/db/types';
import { formatDateIN, formatINR, getTodayISO } from '@/src/lib/format';
import { calculateFreightBreakdown } from '@/src/lib/transport';
import { loadCloudLorryHires, saveCloudLorryHire, updateCloudLorryHire, cancelCloudLorryHire, type CloudLorryHire } from '@/src/lib/cloudLorryHire';
import { listAllCloudRecords } from '@/src/lib/cloudData';
import { loadCloudBusinessProfile } from '@/src/lib/cloudBusinessProfile';
import { generateLorryHireVoucherPdf } from '@/src/lib/pdf/transportPdf';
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

export function LorryHirePanel() {
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<CloudLorryHire | null>(null);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');

  const [hireDate, setHireDate] = React.useState(getTodayISO());
  const [tripUid, setTripUid] = React.useState('');
  const [transporterUid, setTransporterUid] = React.useState('');
  const [vehicleUid, setVehicleUid] = React.useState('');
  const [vehicleFallback, setVehicleFallback] = React.useState('');
  const [driverUid, setDriverUid] = React.useState('');
  const [driverFallback, setDriverFallback] = React.useState('');
  const [origin, setOrigin] = React.useState('');
  const [destination, setDestination] = React.useState('');
  const [quantity, setQuantity] = React.useState('0');
  const [unit, setUnit] = React.useState('MT');
  const [distanceKm, setDistanceKm] = React.useState('0');
  const [method, setMethod] = React.useState<FreightCalculationMethod>('per_trip');
  const [rate, setRate] = React.useState('0');
  const [loadingCharges, setLoadingCharges] = React.useState('0');
  const [unloadingCharges, setUnloadingCharges] = React.useState('0');
  const [waitingCharges, setWaitingCharges] = React.useState('0');
  const [otherExpenses, setOtherExpenses] = React.useState('0');
  const [advancePaid, setAdvancePaid] = React.useState('0');
  const [gstApplicable, setGstApplicable] = React.useState(false);
  const [gstTreatment, setGstTreatment] = React.useState<'none' | 'rcm' | 'forward_charge'>('none');
  const [gstRate, setGstRate] = React.useState('');
  const [notes, setNotes] = React.useState('');

  const [vouchers, setVouchers] = React.useState<CloudLorryHire[]>([]);
  const [trips, setTrips] = React.useState<Trip[]>([]);
  const [transporters, setTransporters] = React.useState<Transporter[]>([]);
  const [vehicles, setVehicles] = React.useState<Vehicle[]>([]);
  const [drivers, setDrivers] = React.useState<Driver[]>([]);
  const [loading, setLoading] = React.useState(true);
  const refresh = React.useCallback(async () => {
    setLoading(true);
    try {
      const [hireRows, tripRows, transporterRows, vehicleRows, driverRows] = await Promise.all([
        loadCloudLorryHires(), listAllCloudRecords<Trip>('trips'), listAllCloudRecords<Transporter>('transporters'),
        listAllCloudRecords<Vehicle>('vehicles'), listAllCloudRecords<Driver>('drivers'),
      ]);
      setVouchers(hireRows);
      setTrips(tripRows.map((row) => row.record));
      setTransporters(transporterRows.map((row) => row.record));
      setVehicles(vehicleRows.map((row) => row.record));
      setDrivers(driverRows.map((row) => row.record));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load cloud Lorry Hire records.');
    } finally { setLoading(false); }
  }, []);
  React.useEffect(() => { void refresh(); }, [refresh]);
  React.useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') void refresh(); };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [refresh]);

  const liveCalc = calculateFreightBreakdown({
    method,
    rate: Number(rate) || 0,
    quantity: Number(quantity) || 0,
    unit,
    distanceKm: Number(distanceKm) || 0,
    loadingCharges: Number(loadingCharges) || 0,
    unloadingCharges: Number(unloadingCharges) || 0,
    waitingCharges: Number(waitingCharges) || 0,
    otherExpenses: Number(otherExpenses) || 0,
    advancePaid: Number(advancePaid) || 0,
    freightGstApplicable: gstApplicable,
    freightGstTreatment: gstApplicable ? gstTreatment : 'none',
    freightGstRatePercent: gstApplicable && gstRate.trim() !== '' ? Number(gstRate) : null,
  });

  const openCreate = () => {
    setEditing(null);
    setHireDate(getTodayISO());
    setTripUid('');
    setTransporterUid('');
    setVehicleUid('');
    setVehicleFallback('');
    setDriverUid('');
    setDriverFallback('');
    setOrigin('');
    setDestination('');
    setQuantity('0');
    setUnit('MT');
    setDistanceKm('0');
    setMethod('per_trip');
    setRate('0');
    setLoadingCharges('0');
    setUnloadingCharges('0');
    setWaitingCharges('0');
    setOtherExpenses('0');
    setAdvancePaid('0');
    setGstApplicable(false);
    setGstTreatment('none');
    setGstRate('');
    setNotes('');
    setModalOpen(true);
  };

  const handleTripSelect = (uid: string) => {
    setTripUid(uid);
    const t = trips.find((x) => x.uid === uid);
    if (!t) return;
    if (t.transporterUid) setTransporterUid(t.transporterUid);
    if (t.vehicleUid) setVehicleUid(t.vehicleUid);
    else setVehicleFallback(t.vehicleNumberSnapshot);
    if (t.driverUid) setDriverUid(t.driverUid);
    else setDriverFallback(t.driverNameSnapshot || '');
    setOrigin(t.loadingLocation || '');
    setDestination(t.deliveryLocation || '');
    setQuantity(String(t.loadedQuantity || t.expectedQuantity || 0));
    setUnit(t.unit || 'MT');
  };

  const openEdit = (row: CloudLorryHire) => {
    const lh = row.record;
    if (lh.status !== 'confirmed') return;
    setEditing(row);
    setHireDate(lh.hireDate);
    setTripUid(lh.tripUid || '');
    setTransporterUid(lh.transporterUid || '');
    setVehicleUid(lh.vehicleUid || '');
    setVehicleFallback(lh.vehicleUid ? '' : lh.vehicleNumberSnapshot);
    setDriverUid(lh.driverUid || '');
    setDriverFallback(lh.driverUid ? '' : lh.driverNameSnapshot || '');
    setOrigin(lh.originLocation);
    setDestination(lh.destinationLocation);
    setQuantity(String(lh.quantity));
    setUnit(lh.unit || 'MT');
    setDistanceKm(String(lh.distanceKm || 0));
    setMethod(lh.freightMethod);
    setRate(String(lh.freightRate));
    setLoadingCharges(String(lh.loadingCharges));
    setUnloadingCharges(String(lh.unloadingCharges));
    setWaitingCharges(String(lh.waitingCharges));
    setOtherExpenses(String(lh.otherExpenses));
    setAdvancePaid(String(lh.advancePaid));
    setGstApplicable(Boolean(lh.freightGstApplicable));
    setGstTreatment(lh.freightGstTreatment === 'rcm' || lh.freightGstTreatment === 'forward_charge' ? lh.freightGstTreatment : 'none');
    setGstRate(lh.freightGstRatePercent == null ? '' : String(lh.freightGstRatePercent));
    setNotes(lh.notes || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const payload = {
        hireDate,
        tripUid: tripUid || undefined,
        transporterUid: transporterUid || undefined,
        vehicleUid: vehicleUid || undefined,
        vehicleNumberFallback: vehicleFallback,
        driverUid: driverUid || undefined,
        driverNameFallback: driverFallback,
        originLocation: origin,
        destinationLocation: destination,
        quantity: Number(quantity) || 0,
        unit,
        distanceKm: Number(distanceKm) || 0,
        freightMethod: method,
        freightRate: Number(rate) || 0,
        loadingCharges: Number(loadingCharges) || 0,
        unloadingCharges: Number(unloadingCharges) || 0,
        waitingCharges: Number(waitingCharges) || 0,
        otherExpenses: Number(otherExpenses) || 0,
        advancePaid: Number(advancePaid) || 0,
        freightGstApplicable: gstApplicable,
        freightGstTreatment: gstApplicable ? gstTreatment : 'none',
        freightGstRatePercent: gstApplicable && gstRate.trim() !== '' ? Number(gstRate) : null,
        notes,
      });
      if (editing) {
        await updateCloudLorryHire(editing, payload);
        toast.success('Lorry Hire voucher updated in the cloud.');
      } else {
        await saveCloudLorryHire(payload);
        toast.success('Lorry hire voucher created in the cloud.');
      }
      setModalOpen(false);
      await refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save lorry hire.');
    }
  };

  const handleCancel = async (row: CloudLorryHire) => {
    const reason = window.prompt('Enter cancellation reason (minimum 5 characters):');
    if (reason === null) return;
    try { await cancelCloudLorryHire(row, reason); toast.success('Lorry Hire voucher cancelled.'); await refresh(); }
    catch (err) { toast.error(err instanceof Error ? err.message : 'Unable to cancel voucher.'); }
  };

  const openPdf = async (lh: LorryHireRecord) => {
    try {
      const fy = lh.financialYear;
      const profile = await loadCloudBusinessProfile(fy);
      const biz = profile.profiles.find((row) => row.record.isActive)?.record;
      const bytes = await generateLorryHireVoucherPdf(lh, biz);
      setPreviewTitle(`Lorry Hire Voucher — ${lh.voucherNumber}`);
      setPreviewFile(`${lh.voucherNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
      setPreviewBytes(bytes);
      setPreviewOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'PDF generation failed.');
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Lorry Hire / Freight ({vouchers.length})</CardTitle>
          <CardDescription>
            Negotiated freight, advances, and trip charges kept separate from goods GST.
          </CardDescription>
        </div>
        <Button type="button" onClick={openCreate}>
          <Plus className="h-4 w-4" />
          New Lorry Hire Voucher
        </Button>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Voucher No</TableHead>
              <TableHead>Date / Trip</TableHead>
              <TableHead>Vehicle / Transporter</TableHead>
              <TableHead className="text-right">Agreed Freight</TableHead>
              <TableHead className="text-right">Total Payable</TableHead>
              <TableHead className="text-right">Balance</TableHead>
              <TableHead className="pr-5 text-right">PDF</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {vouchers.length === 0 ? (
              <TableRow>
                <TableCell colSpan={7} className="py-10 text-center text-sm text-muted-foreground">
                  {loading ? 'Loading cloud vouchers…' : 'No lorry hire vouchers recorded yet.'}
                </TableCell>
              </TableRow>
            ) : (
              vouchers
                .slice()
                .sort((a, b) => b.record.hireDate.localeCompare(a.record.hireDate))
                .map((row) => { const lh = row.record; return (
                  <TableRow key={lh.uid}>
                    <TableCell className="pl-5 font-mono text-xs font-semibold text-navy-900">
                      {lh.voucherNumber}
                    </TableCell>
                    <TableCell className="text-xs">
                      <div>{formatDateIN(lh.hireDate)}</div>
                      <div className="font-mono text-muted-foreground">{lh.tripNumber || 'No trip'}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div className="font-mono font-medium">{lh.vehicleNumberSnapshot}</div>
                      <div className="text-muted-foreground">{lh.transporterNameSnapshot}</div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatINR(lh.agreedFreight)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                      {formatINR(lh.grandTotalPayable)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {formatINR(lh.balancePayable)}
                    </TableCell>
                    <TableCell className="pr-5 text-right">
                      <div className="flex justify-end gap-1">
                        <Button type="button" variant="ghost" size="sm" onClick={() => void openPdf(lh)}>
                          <FileText className="h-3.5 w-3.5" /> Voucher PDF
                        </Button>
                        {lh.status === 'confirmed' && <Button type="button" variant="ghost" size="sm" onClick={() => openEdit(row)}>Edit</Button>}\n                        {lh.status !== 'cancelled' && <Button type="button" variant="ghost" size="sm" onClick={() => void handleCancel(row)}>Cancel</Button>}
                      </div>
                    </TableCell>
                  </TableRow>
                ); })
            )}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Lorry Hire Voucher' : 'New Lorry Hire Voucher'}</DialogTitle>
            <DialogDescription>
              Freight GST is never auto-calculated unless you explicitly enable it and enter a rate.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Hire Date *</Label>
                <Input type="date" required value={hireDate} onChange={(e) => setHireDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Link to Trip (Optional)</Label>
                <SelectNative value={tripUid} onChange={(e) => handleTripSelect(e.target.value)}>
                  <option value="">Standalone voucher...</option>
                  {trips.map((t) => (
                    <option key={t.uid} value={t.uid}>
                      {t.tripNumber} — {t.vehicleNumberSnapshot}
                    </option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Transporter</Label>
                <SelectNative value={transporterUid} onChange={(e) => setTransporterUid(e.target.value)}>
                  <option value="">Direct / Market Lorry</option>
                  {transporters.map((t) => (
                    <option key={t.uid} value={t.uid}>
                      {t.name}
                    </option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Vehicle</Label>
                <SelectNative value={vehicleUid} onChange={(e) => setVehicleUid(e.target.value)}>
                  <option value="">Enter manually below...</option>
                  {vehicles.map((v) => (
                    <option key={v.uid} value={v.uid}>
                      {v.registrationNumber}
                    </option>
                  ))}
                </SelectNative>
              </div>
              {!vehicleUid && (
                <div className="space-y-1">
                  <Label>Vehicle No (Manual) *</Label>
                  <Input value={vehicleFallback} onChange={(e) => setVehicleFallback(e.target.value)} placeholder="AP39AB1234" />
                </div>
              )}
              <div className="space-y-1">
                <Label>Driver</Label>
                <SelectNative value={driverUid} onChange={(e) => setDriverUid(e.target.value)}>
                  <option value="">One-time / manual...</option>
                  {drivers.map((d) => (
                    <option key={d.uid} value={d.uid}>
                      {d.name}
                    </option>
                  ))}
                </SelectNative>
              </div>
              {!driverUid && (
                <div className="space-y-1">
                  <Label>Driver Name (One-time)</Label>
                  <Input value={driverFallback} onChange={(e) => setDriverFallback(e.target.value)} />
                </div>
              )}
              <div className="space-y-1">
                <Label>Origin / Loading Location</Label>
                <Input value={origin} onChange={(e) => setOrigin(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Destination / Delivery Location</Label>
                <Input value={destination} onChange={(e) => setDestination(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Quantity</Label>
                <Input type="number" step="0.001" value={quantity} onChange={(e) => setQuantity(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Distance (km)</Label>
                <Input type="number" step="1" value={distanceKm} onChange={(e) => setDistanceKm(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Freight Calculation Method</Label>
                <SelectNative value={method} onChange={(e) => setMethod(e.target.value as FreightCalculationMethod)}>
                  <option value="per_trip">Per Trip</option>
                  <option value="per_tonne">Per Tonne (MT)</option>
                  <option value="per_km">Per Kilometre</option>
                  <option value="fixed">Fixed Negotiated Amount</option>
                  <option value="custom">Custom</option>
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Rate / Agreed Amount (₹)</Label>
                <Input type="number" step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Loading Charges (₹)</Label>
                <Input type="number" step="0.01" value={loadingCharges} onChange={(e) => setLoadingCharges(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Unloading Charges (₹)</Label>
                <Input type="number" step="0.01" value={unloadingCharges} onChange={(e) => setUnloadingCharges(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Waiting Charges (₹)</Label>
                <Input type="number" step="0.01" value={waitingCharges} onChange={(e) => setWaitingCharges(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Other Expenses (₹)</Label>
                <Input type="number" step="0.01" value={otherExpenses} onChange={(e) => setOtherExpenses(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Advance Paid (₹)</Label>
                <Input type="number" step="0.01" value={advancePaid} onChange={(e) => setAdvancePaid(e.target.value)} />
              </div>
            </div>

            <div className="rounded-md border border-border p-3 space-y-2 text-xs">
              <label className="flex items-center gap-2 font-medium text-navy-900">
                <input
                  type="checkbox"
                  checked={gstApplicable}
                  onChange={(e) => setGstApplicable(e.target.checked)}
                />
                Explicitly configure GST on freight (optional — never auto-applied)
              </label>
              {gstApplicable && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <SelectNative
                    value={gstTreatment}
                    onChange={(e) => setGstTreatment(e.target.value as 'none' | 'rcm' | 'forward_charge')}
                  >
                    <option value="rcm">RCM (Paid by Recipient)</option>
                    <option value="forward_charge">Forward Charge (Added to Bill)</option>
                  </SelectNative>
                  <Input
                    type="number"
                    step="0.1"
                    placeholder="GST Rate % (explicit)"
                    value={gstRate}
                    onChange={(e) => setGstRate(e.target.value)}
                  />
                </div>
              )}
              <div className="flex flex-wrap justify-between gap-2 border-t border-border pt-2 font-mono">
                <span>Agreed: {formatINR(liveCalc.agreedFreight)}</span>
                <span>Before Tax: {formatINR(liveCalc.totalPayableBeforeTax)}</span>
                <span className="font-semibold text-navy-900">
                  Balance: {formatINR(liveCalc.balancePayable)}
                </span>
              </div>
            </div>

            <div className="space-y-1">
              <Label>Notes</Label>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit">Save Voucher</Button>
            </DialogFooter>
          </form>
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
