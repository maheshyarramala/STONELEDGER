import React from 'react';
import { toast } from 'sonner';
import { FileText, Plus, RefreshCw, Scale } from 'lucide-react';
import type { BusinessProfile, Trip, Weighment, WeighmentType } from '@/src/db/types';
import { listAllCloudRecords } from '@/src/lib/cloudData';
import { loadCloudTrips } from '@/src/lib/cloudTrips';
import { loadCloudWeighments, saveCloudWeighment, type CloudWeighment } from '@/src/lib/cloudWeighments';
import { formatDateIN, getTodayISO } from '@/src/lib/format';
import { calculateWeighbridgeNet } from '@/src/lib/transport';
import { generateWeighbridgeSlipPdf } from '@/src/lib/pdf/transportPdf';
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

export function WeighbridgePanel() {
  const [modalOpen, setModalOpen] = React.useState(false);
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');

  const [slipNumber, setSlipNumber] = React.useState('');
  const [weighmentDate, setWeighmentDate] = React.useState(getTodayISO());
  const [weighmentTime, setWeighmentTime] = React.useState('');
  const [weighmentType, setWeighmentType] = React.useState<WeighmentType>('loading');
  const [tripUid, setTripUid] = React.useState('');
  const [vehicleNumber, setVehicleNumber] = React.useState('');
  const [weighbridgeName, setWeighbridgeName] = React.useState('');
  const [weighbridgeLocation, setWeighbridgeLocation] = React.useState('');
  const [unit, setUnit] = React.useState('MT');
  const [gross, setGross] = React.useState('');
  const [tare, setTare] = React.useState('');
  const [operatorName, setOperatorName] = React.useState('');
  const [isManualNet, setIsManualNet] = React.useState(false);
  const [manualNet, setManualNet] = React.useState('');
  const [manualReason, setManualReason] = React.useState('');
  const [isEstimated, setIsEstimated] = React.useState(false);
  const [officialLoad, setOfficialLoad] = React.useState(false);
  const [officialDelv, setOfficialDelv] = React.useState(false);
  const [notes, setNotes] = React.useState('');

  const [weighmentRows, setWeighmentRows] = React.useState<CloudWeighment[]>([]);
  const [trips, setTrips] = React.useState<Trip[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [refreshing, setRefreshing] = React.useState(false);
  const refresh = React.useCallback(async (quiet = false) => {
    if (quiet) setRefreshing(true); else setLoading(true);
    try {
      const [weighmentData, tripData] = await Promise.all([loadCloudWeighments(), loadCloudTrips()]);
      setWeighmentRows(weighmentData); setTrips(tripData.map((row) => row.record));
    } catch (error) { toast.error(error instanceof Error ? error.message : 'Unable to load cloud weighbridge records.'); }
    finally { setLoading(false); setRefreshing(false); }
  }, []);
  React.useEffect(() => { void refresh(); }, [refresh]);
  React.useEffect(() => {
    const onFocus = () => { if (document.visibilityState === 'visible') void refresh(true); };
    window.addEventListener('focus', onFocus); document.addEventListener('visibilitychange', onFocus);
    return () => { window.removeEventListener('focus', onFocus); document.removeEventListener('visibilitychange', onFocus); };
  }, [refresh]);
  const weighments = React.useMemo(() => weighmentRows.map((row) => row.record), [weighmentRows]);

  const liveCalc = calculateWeighbridgeNet({
    grossWeight: Number(gross) || 0,
    tareWeight: Number(tare) || 0,
    isManualNetWeight: isManualNet,
    manualNetWeight: Number(manualNet) || 0,
    manualNetReason: manualReason,
  });

  const openCreate = () => {
    setSlipNumber('');
    setWeighmentDate(getTodayISO());
    setWeighmentTime('');
    setWeighmentType('loading');
    setTripUid('');
    setVehicleNumber('');
    setWeighbridgeName('');
    setWeighbridgeLocation('');
    setUnit('MT');
    setGross('');
    setTare('');
    setOperatorName('');
    setIsManualNet(false);
    setManualNet('');
    setManualReason('');
    setIsEstimated(false);
    setOfficialLoad(false);
    setOfficialDelv(false);
    setNotes('');
    setModalOpen(true);
  };

  const handleTripPick = (uid: string) => {
    setTripUid(uid);
    const t = trips.find((x) => x.uid === uid);
    if (t) {
      setVehicleNumber(t.vehicleNumberSnapshot);
      setUnit(t.unit || 'MT');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await saveCloudWeighment({
        slipNumber,
        weighmentDate,
        weighmentTime,
        weighmentType,
        tripUid: tripUid || undefined,
        vehicleNumber,
        weighbridgeName,
        weighbridgeLocation,
        unit,
        grossWeightMT: Number(gross) || 0,
        emptyWeightMT: Number(tare) || 0,
        operatorName,
        isManualNetWeight: isManualNet,
        manualNetWeight: isManualNet ? Number(manualNet) || 0 : undefined,
        manualNetReason: isManualNet ? manualReason : undefined,
        isEstimated,
        markAsOfficialLoading: officialLoad,
        markAsOfficialDelivery: officialDelv,
        notes,
      });
      toast.success('Weighbridge slip saved to cloud.');
      setModalOpen(false);
      await refresh(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save weighment.');
    }
  };

  const openPdf = async (w: Weighment) => {
    try {
      const profiles = await listAllCloudRecords<BusinessProfile>('businessProfiles');
      const biz = profiles.map((row) => row.record).find((profile) => profile.isActive);
      if (!biz) throw new Error('No active business profile is available in the cloud.');
      const bytes = await generateWeighbridgeSlipPdf(w, biz);
      setPreviewTitle(`Weighbridge Slip — ${w.slipNumber}`);
      setPreviewFile(`WB_${w.slipNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`);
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
          <CardTitle className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-primary" />
            Weighbridge Slips ({weighments.length})
          </CardTitle>
          <CardDescription>
            Cloud-backed weighbridge records. Decimal-safe Net = Gross − Tare, with official trip loading/delivery markers.
          </CardDescription>
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" size="sm" onClick={() => void refresh(true)} disabled={refreshing} title="Refresh cloud records"><RefreshCw className="h-4 w-4" /></Button>
          <Button type="button" onClick={openCreate}>
          <Plus className="h-4 w-4" />
          Record Weighment
          </Button>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        {loading ? <div className="border-t border-border px-4 py-10 text-center text-sm text-muted-foreground">Loading cloud weighbridge records…</div> : <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Slip No</TableHead>
              <TableHead>Date / Type</TableHead>
              <TableHead>Vehicle / Trip</TableHead>
              <TableHead>Weighbridge</TableHead>
              <TableHead className="text-right">Gross</TableHead>
              <TableHead className="text-right">Tare</TableHead>
              <TableHead className="text-right">Net</TableHead>
              <TableHead className="pr-5 text-right">PDF</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {weighments.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-sm text-muted-foreground">
                  No weighbridge records yet.
                </TableCell>
              </TableRow>
            ) : (
              weighments
                .slice()
                .sort((a, b) => b.weighmentDate.localeCompare(a.weighmentDate))
                .map((w) => (
                  <TableRow key={w.uid}>
                    <TableCell className="pl-5 font-mono text-xs font-semibold text-navy-900">
                      <div>{w.slipNumber}</div>
                      {w.isOfficialLoading && (
                        <span className="text-[10px] font-semibold text-emerald-700">Official Load</span>
                      )}
                      {w.isOfficialDelivery && (
                        <span className="text-[10px] font-semibold text-blue-700">Official Delivery</span>
                      )}
                      {w.isEstimated && (
                        <span className="text-[10px] font-semibold text-amber-700">Estimated</span>
                      )}
                    </TableCell>
                    <TableCell className="text-xs">
                      <div>{formatDateIN(w.weighmentDate)}</div>
                      <div className="uppercase text-muted-foreground">{w.weighmentType ?? 'loading'}</div>
                    </TableCell>
                    <TableCell className="text-xs font-mono">
                      <div>{w.vehicleNumber}</div>
                      <div className="text-muted-foreground">{w.tripNumber || 'No trip'}</div>
                    </TableCell>
                    <TableCell className="text-xs">
                      <div>{w.weighbridgeName}</div>
                      <div className="text-muted-foreground">{w.weighbridgeLocation || ''}</div>
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {w.grossWeightMT.toFixed(3)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {w.emptyWeightMT.toFixed(3)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs font-semibold text-navy-900 tabular-nums">
                      {w.netWeightMT.toFixed(3)} {w.unit ?? 'MT'}
                    </TableCell>
                    <TableCell className="pr-5 text-right">
                      <Button type="button" variant="ghost" size="sm" onClick={() => void openPdf(w)}>
                        <FileText className="h-3.5 w-3.5" />
                        Slip PDF
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
            )}
          </TableBody>
        </Table>}
      </CardContent>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record Weighbridge Slip</DialogTitle>
            <DialogDescription>
              Historical readings are preserved. Manual net weight requires an audit reason.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Slip / Receipt Number *</Label>
                <Input required value={slipNumber} onChange={(e) => setSlipNumber(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Weighment Type</Label>
                <SelectNative value={weighmentType} onChange={(e) => setWeighmentType(e.target.value as WeighmentType)}>
                  <option value="loading">Loading Weighment</option>
                  <option value="delivery">Delivery Weighment</option>
                  <option value="check">Check / Intermediate</option>
                  <option value="other">Other</option>
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Date *</Label>
                <Input type="date" required value={weighmentDate} onChange={(e) => setWeighmentDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Time</Label>
                <Input type="time" value={weighmentTime} onChange={(e) => setWeighmentTime(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Linked Trip</Label>
                <SelectNative value={tripUid} onChange={(e) => handleTripPick(e.target.value)}>
                  <option value="">Not linked...</option>
                  {trips.map((t) => (
                    <option key={t.uid} value={t.uid}>
                      {t.tripNumber} — {t.vehicleNumberSnapshot}
                    </option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Vehicle Number *</Label>
                <Input required value={vehicleNumber} onChange={(e) => setVehicleNumber(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Weighbridge Name *</Label>
                <Input required value={weighbridgeName} onChange={(e) => setWeighbridgeName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Location</Label>
                <Input value={weighbridgeLocation} onChange={(e) => setWeighbridgeLocation(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Gross Weight ({unit})</Label>
                <Input type="number" step="0.001" value={gross} onChange={(e) => setGross(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Tare / Empty Weight ({unit})</Label>
                <Input type="number" step="0.001" value={tare} onChange={(e) => setTare(e.target.value)} />
              </div>
            </div>

            <div className="rounded-md border border-border bg-muted/20 p-3 space-y-2 text-xs">
              <div className="flex justify-between font-mono text-sm font-semibold text-navy-900">
                <span>Calculated Net Weight:</span>
                <span>{liveCalc.netWeight.toFixed(3)} {unit}</span>
              </div>
              {liveCalc.errors.length > 0 && (
                <div className="text-red-700">{liveCalc.errors[0]}</div>
              )}
              <div className="flex flex-wrap gap-4 pt-1">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={isManualNet} onChange={(e) => setIsManualNet(e.target.checked)} />
                  Manual Net Override
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={isEstimated} onChange={(e) => setIsEstimated(e.target.checked)} />
                  Estimated (Not actual)
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={officialLoad} onChange={(e) => setOfficialLoad(e.target.checked)} />
                  Official Trip Loading Qty
                </label>
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={officialDelv} onChange={(e) => setOfficialDelv(e.target.checked)} />
                  Official Trip Delivery Qty
                </label>
              </div>
              {isManualNet && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 pt-1">
                  <Input
                    type="number"
                    step="0.001"
                    placeholder="Manual net weight"
                    value={manualNet}
                    onChange={(e) => setManualNet(e.target.value)}
                  />
                  <Input
                    placeholder="Audit reason (min 5 chars) *"
                    value={manualReason}
                    onChange={(e) => setManualReason(e.target.value)}
                  />
                </div>
              )}
            </div>

            <div className="space-y-1">
              <Label>Operator / Remarks</Label>
              <Input placeholder="Operator name" value={operatorName} onChange={(e) => setOperatorName(e.target.value)} />
              <Textarea rows={2} placeholder="Remarks..." value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit">Save Weighment</Button>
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
