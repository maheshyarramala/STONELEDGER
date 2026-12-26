import React from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { toast } from 'sonner';
import { AlertTriangle, Edit3, Plus, Power, Search, RefreshCw } from 'lucide-react';
import { db, createUid } from '@/src/db/database';
import { INDIAN_STATES } from '@/src/db/indianStates';
import {
} from '@/src/db/transport';
import { listAllCloudRecords, saveCloudRecord } from '@/src/lib/cloudData';
import type { Driver, LorryHireRecord, Transporter, Trip, Vehicle } from '@/src/db/types';
import { formatDateIN, formatINR } from '@/src/lib/format';
import { getExpiryStatus, validateVehicleRegistration } from '@/src/lib/transport';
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

type FleetCollection = 'transporters' | 'vehicles' | 'drivers';

function useCloudFleetRecords<T extends { uid: string }>(table: FleetCollection) {
  const [records, setRecords] = React.useState<T[]>([]);
  const [revisions, setRevisions] = React.useState<Record<string, number>>({});
  const [loading, setLoading] = React.useState(true);
  const refresh = React.useCallback(async () => {
    setLoading(true);
    try {
      const rows = await listAllCloudRecords<T>(table);
      setRecords(rows.map((row) => row.record));
      setRevisions(Object.fromEntries(rows.map((row) => [row.uid, row.revision])));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : `Unable to load ${table} from the cloud.`);
    } finally {
      setLoading(false);
    }
  }, [table]);
  React.useEffect(() => { void refresh(); }, [refresh]);
  return { records, setRecords, revisions, setRevisions, loading, refresh };
}

function ExpiryTag({ date, label }: { date?: string; label: string }) {
  const info = getExpiryStatus(date);
  if (info.status === 'not_recorded') return null;
  const cls =
    info.status === 'expired'
      ? 'text-red-700 font-semibold'
      : info.status === 'expiring_soon'
        ? 'text-amber-700 font-semibold'
        : 'text-slate-600';
  return (
    <div className={`text-[11px] flex items-center gap-1 ${cls}`}>
      {info.status !== 'valid' && <AlertTriangle className="h-3 w-3 shrink-0" />}
      <span>
        {label}: {formatDateIN(date)} ({info.label})
      </span>
    </div>
  );
}

// ============================================================
// TRANSPORTERS PANEL
// ============================================================
export function TransportersPanel() {
  const [search, setSearch] = React.useState('');
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Transporter | null>(null);
  const [historyTarget, setHistoryTarget] = React.useState<Transporter | null>(null);

  const [name, setName] = React.useState('');
  const [transporterId, setTransporterId] = React.useState('');
  const [gstin, setGstin] = React.useState('');
  const [contactPerson, setContactPerson] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [address, setAddress] = React.useState('');
  const [city, setCity] = React.useState('');
  const [stateCode, setStateCode] = React.useState('');
  const [bankName, setBankName] = React.useState('');
  const [accountNumber, setAccountNumber] = React.useState('');
  const [ifsc, setIfsc] = React.useState('');
  const [branch, setBranch] = React.useState('');
  const [notes, setNotes] = React.useState('');

  const fleet = useCloudFleetRecords<Transporter>('transporters');
  const transporters = fleet.records;
  const historyTrips = useLiveQuery(
    async (): Promise<Trip[]> =>
      historyTarget
        ? db.trips.where('transporterUid').equals(historyTarget.uid).toArray()
        : [],
    [historyTarget?.uid]
  ) ?? [];
  const historyLorryHires = useLiveQuery(
    async (): Promise<LorryHireRecord[]> =>
      historyTarget
        ? db.lorryHires.where('transporterUid').equals(historyTarget.uid).toArray()
        : [],
    [historyTarget?.uid]
  ) ?? [];

  const openCreate = () => {
    setEditing(null);
    setName('');
    setTransporterId('');
    setGstin('');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress('');
    setCity('');
    setStateCode('');
    setBankName('');
    setAccountNumber('');
    setIfsc('');
    setBranch('');
    setNotes('');
    setModalOpen(true);
  };

  const openEdit = (t: Transporter) => {
    setEditing(t);
    setName(t.name);
    setTransporterId(t.transporterId || '');
    setGstin(t.gstin || '');
    setContactPerson(t.contactPerson || '');
    setPhone(t.phone || '');
    setEmail(t.email || '');
    setAddress(t.address || '');
    setCity(t.city || '');
    setStateCode(t.stateCode || '');
    setBankName(t.bankDetails?.bankName || '');
    setAccountNumber(t.bankDetails?.accountNumber || '');
    setIfsc(t.bankDetails?.ifsc || '');
    setBranch(t.bankDetails?.branch || '');
    setNotes(t.notes || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const selectedState = INDIAN_STATES.find((s) => s.code === stateCode);
      const hasBank = bankName || accountNumber || ifsc || branch;
      const now = new Date().toISOString();
      const uid = editing?.uid ?? createUid('trns');
      const record: Transporter = {
        ...(editing ?? {}),
        uid, createdAt: editing?.createdAt ?? now, updatedAt: now,
        isActive: editing?.isActive ?? true,
        name,
        transporterId,
        gstin,
        contactPerson,
        phone,
        email,
        address,
        city,
        state: selectedState?.name || '',
        stateCode,
        bankDetails: hasBank
          ? { bankName, accountNumber, ifsc: ifsc.toUpperCase(), branch }
          : undefined,
        notes,
      };
      const revision = editing ? fleet.revisions[uid] : 0;
      if (revision === undefined) throw new Error('Transporter revision unavailable. Refresh and retry.');
      const result = await saveCloudRecord('transporters', record, revision);
      fleet.setRevisions((current) => ({ ...current, [uid]: result.revision }));
      fleet.setRecords((current) => [...current.filter((item) => item.uid !== uid), record]);
      toast.success(editing ? 'Transporter updated in cloud.' : 'Transporter added to cloud.');
      setModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save transporter.');
    }
  };

  const filtered = transporters.filter((t) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      t.name.toLowerCase().includes(q) ||
      (t.gstin || '').toLowerCase().includes(q) ||
      (t.transporterId || '').toLowerCase().includes(q) ||
      (t.phone || '').toLowerCase().includes(q)
    );
  });

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Transporters ({filtered.length})</CardTitle>
          <CardDescription>
            Transport contractors and lorry brokers. GSTIN is optional for unregistered operators.
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
            <Input
              className="pl-8 sm:w-56"
              placeholder="Search transporters..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <Button type="button" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Transporter
          </Button>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Transporter Name</TableHead>
              <TableHead>Transporter ID / GSTIN</TableHead>
              <TableHead>Contact</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="pr-5 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">
                  No transporters recorded yet. Add your first transporter to link vehicles and trips.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((t) => (
                <TableRow key={t.uid}>
                  <TableCell className="pl-5 font-medium text-navy-900">
                    <div>{t.name}</div>
                    {t.city && <div className="text-xs text-muted-foreground">{t.city}</div>}
                  </TableCell>
                  <TableCell className="font-mono text-xs">
                    <div>{t.transporterId || '—'}</div>
                    {t.gstin && <div className="text-muted-foreground">GSTIN: {t.gstin}</div>}
                  </TableCell>
                  <TableCell className="text-xs">
                    <div>{t.contactPerson || '—'}</div>
                    <div className="font-mono text-muted-foreground">{t.phone || ''}</div>
                  </TableCell>
                  <TableCell className="text-xs font-medium">
                    {t.isActive ? (
                      <span className="text-emerald-700">Active</span>
                    ) : (
                      <span className="text-slate-500">Inactive</span>
                    )}
                  </TableCell>
                  <TableCell className="pr-5 text-right whitespace-nowrap">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setHistoryTarget(t)}>
                      History
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => openEdit(t)}>
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        const revision = fleet.revisions[t.uid];
                        if (!revision) { toast.error('Transporter revision unavailable. Refresh and retry.'); return; }
                        const updated = { ...t, isActive: !t.isActive, updatedAt: new Date().toISOString() };
                        void saveCloudRecord('transporters', updated, revision).then((result) => {
                          fleet.setRecords((current) => current.map((item) => item.uid === t.uid ? updated : item));
                          fleet.setRevisions((current) => ({ ...current, [t.uid]: result.revision }));
                        }).catch((error) => {
                          toast.error(error instanceof Error ? error.message : 'Unable to update transporter.');
                          void fleet.refresh();
                        });
                      }}
                    >
                      <Power className="h-3.5 w-3.5" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Transporter' : 'Add Transporter'}</DialogTitle>
            <DialogDescription>
              GSTIN and Transporter ID are optional. Leave blank if not applicable.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2 space-y-1">
                <Label>Legal / Business Name *</Label>
                <Input required value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Transporter ID (TRANSIN)</Label>
                <Input value={transporterId} onChange={(e) => setTransporterId(e.target.value)} placeholder="Optional" />
              </div>
              <div className="space-y-1">
                <Label>GSTIN</Label>
                <Input value={gstin} onChange={(e) => setGstin(e.target.value)} placeholder="Optional 15-char GSTIN" />
              </div>
              <div className="space-y-1">
                <Label>Contact Person</Label>
                <Input value={contactPerson} onChange={(e) => setContactPerson(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Mobile / Phone</Label>
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Email</Label>
                <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>State</Label>
                <SelectNative value={stateCode} onChange={(e) => setStateCode(e.target.value)}>
                  <option value="">Select state...</option>
                  {INDIAN_STATES.map((s) => (
                    <option key={s.code} value={s.code}>
                      {s.name} ({s.code})
                    </option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>City</Label>
                <Input value={city} onChange={(e) => setCity(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Address</Label>
                <Input value={address} onChange={(e) => setAddress(e.target.value)} />
              </div>
            </div>

            <div className="rounded-md border border-border p-3 space-y-2">
              <div className="text-xs font-semibold text-navy-900">Bank Details (Optional)</div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <Input placeholder="Bank Name" value={bankName} onChange={(e) => setBankName(e.target.value)} />
                <Input placeholder="Branch" value={branch} onChange={(e) => setBranch(e.target.value)} />
                <Input placeholder="Account Number" value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} />
                <Input placeholder="IFSC Code" value={ifsc} onChange={(e) => setIfsc(e.target.value)} />
              </div>
            </div>

            <div className="space-y-1">
              <Label>Notes</Label>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit">Save Transporter</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(historyTarget)} onOpenChange={(o) => !o && setHistoryTarget(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{historyTarget?.name} — Trip &amp; Freight History</DialogTitle>
            <DialogDescription>
              Linked trips ({historyTrips.length}) and lorry hire vouchers ({historyLorryHires.length})
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 text-xs">
            <div className="space-y-1.5">
              <div className="font-semibold text-navy-900">Trips</div>
              {historyTrips.length === 0 ? (
                <div className="text-muted-foreground">No trips linked yet.</div>
              ) : (
                historyTrips.map((tr) => (
                  <div key={tr.uid} className="flex justify-between rounded border border-border p-2">
                    <span className="font-mono">{tr.tripNumber} · {tr.vehicleNumberSnapshot}</span>
                    <span className="font-mono">{formatINR(tr.totalTripExpenses)} ({tr.status})</span>
                  </div>
                ))
              )}
            </div>
            <div className="space-y-1.5">
              <div className="font-semibold text-navy-900">Lorry Hire / Freight Vouchers</div>
              {historyLorryHires.length === 0 ? (
                <div className="text-muted-foreground">No vouchers linked yet.</div>
              ) : (
                historyLorryHires.map((lh) => (
                  <div key={lh.uid} className="flex justify-between rounded border border-border p-2">
                    <span className="font-mono">{lh.voucherNumber} · {formatDateIN(lh.hireDate)}</span>
                    <span className="font-mono">Total: {formatINR(lh.grandTotalPayable)} | Bal: {formatINR(lh.balancePayable)}</span>
                  </div>
                ))
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

// ============================================================
// VEHICLES PANEL
// ============================================================
export function VehiclesPanel() {
  const [search, setSearch] = React.useState('');
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Vehicle | null>(null);

  const [regNo, setRegNo] = React.useState('');
  const [vehicleType, setVehicleType] = React.useState('10-Wheeler Tipper');
  const [vehicleCategory, setVehicleCategory] = React.useState('Heavy Goods Vehicle');
  const [capacityMT, setCapacityMT] = React.useState('');
  const [ownerName, setOwnerName] = React.useState('');
  const [ownerPhone, setOwnerPhone] = React.useState('');
  const [transporterUid, setTransporterUid] = React.useState('');
  const [insuranceExpiry, setInsuranceExpiry] = React.useState('');
  const [fitnessExpiry, setFitnessExpiry] = React.useState('');
  const [permitExpiry, setPermitExpiry] = React.useState('');
  const [pucExpiry, setPucExpiry] = React.useState('');
  const [notes, setNotes] = React.useState('');

  const vehicleFleet = useCloudFleetRecords<Vehicle>('vehicles');
  const transporterFleet = useCloudFleetRecords<Transporter>('transporters');
  const vehicles = vehicleFleet.records;
  const transporters = transporterFleet.records;

  const openCreate = () => {
    setEditing(null);
    setRegNo('');
    setVehicleType('10-Wheeler Lorry');
    setVehicleCategory('Heavy Goods Vehicle');
    setCapacityMT('');
    setOwnerName('');
    setOwnerPhone('');
    setTransporterUid('');
    setInsuranceExpiry('');
    setFitnessExpiry('');
    setPermitExpiry('');
    setPucExpiry('');
    setNotes('');
    setModalOpen(true);
  };

  const openEdit = (v: Vehicle) => {
    setEditing(v);
    setRegNo(v.registrationNumber);
    setVehicleType(v.vehicleType);
    setVehicleCategory(v.vehicleCategory || '');
    setCapacityMT(v.capacityMT ? String(v.capacityMT) : '');
    setOwnerName(v.ownerName || '');
    setOwnerPhone(v.ownerPhone || '');
    setTransporterUid(v.transporterUid || '');
    setInsuranceExpiry(v.insuranceExpiry || '');
    setFitnessExpiry(v.fitnessExpiry || '');
    setPermitExpiry(v.permitExpiry || '');
    setPucExpiry(v.pucExpiry || '');
    setNotes(v.notes || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const regCheck = validateVehicleRegistration(regNo);
      if (!regCheck.valid) throw new Error(regCheck.warning ?? 'Invalid vehicle registration number.');
      const duplicate = vehicles.find((item) => item.registrationNumber === regCheck.normalized && item.uid !== editing?.uid);
      if (duplicate) throw new Error(`Vehicle ${regCheck.normalized} already exists.`);
      const now = new Date().toISOString();
      const uid = editing?.uid ?? createUid('veh');
      const selectedTransporter = transporters.find((item) => item.uid === transporterUid);
      const record: Vehicle = {
        ...(editing ?? {}),
        uid, createdAt: editing?.createdAt ?? now, updatedAt: now,
        isActive: editing?.isActive ?? true,
        registrationNumber: regCheck.normalized,
        vehicleType,
        vehicleCategory,
        capacityMT: capacityMT ? Number(capacityMT) : 0,
        ownerName,
        ownerPhone,
        transporterUid: transporterUid || undefined,
        transporterNameSnapshot: selectedTransporter?.name,
        insuranceExpiry,
        fitnessExpiry,
        permitExpiry,
        pucExpiry,
        notes,
      };
      const revision = editing ? vehicleFleet.revisions[uid] : 0;
      if (revision === undefined) throw new Error('Vehicle revision unavailable. Refresh and retry.');
      const result = await saveCloudRecord('vehicles', record, revision);
      vehicleFleet.setRevisions((current) => ({ ...current, [uid]: result.revision }));
      vehicleFleet.setRecords((current) => [...current.filter((item) => item.uid !== uid), record]);
      toast.success(editing ? 'Vehicle updated in cloud.' : 'Vehicle added to cloud.');
      setModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save vehicle.');
    }
  };

  const filtered = vehicles.filter((v) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      v.registrationNumber.toLowerCase().includes(q) ||
      (v.transporterNameSnapshot || '').toLowerCase().includes(q) ||
      (v.ownerName || '').toLowerCase().includes(q)
    );
  });

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Vehicles ({filtered.length})</CardTitle>
          <CardDescription>
            Lorries &amp; tippers. Expiry warnings appear only for dates you explicitly record.
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            className="sm:w-56"
            placeholder="Search registration no..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button type="button" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Vehicle
          </Button>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Vehicle No</TableHead>
              <TableHead>Type &amp; Capacity</TableHead>
              <TableHead>Transporter / Owner</TableHead>
              <TableHead>Recorded Expiry Alerts</TableHead>
              <TableHead className="pr-5 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">
                  No vehicles saved yet.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((v) => (
                <TableRow key={v.uid}>
                  <TableCell className="pl-5 font-mono text-xs font-semibold text-navy-900">
                    {v.registrationNumber}
                  </TableCell>
                  <TableCell className="text-xs">
                    <div>{v.vehicleType}</div>
                    {v.capacityMT > 0 && (
                      <div className="font-mono text-muted-foreground">{v.capacityMT} MT cap.</div>
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    <div>{v.transporterNameSnapshot || 'Independent'}</div>
                    {v.ownerName && <div className="text-muted-foreground">{v.ownerName} {v.ownerPhone}</div>}
                  </TableCell>
                  <TableCell className="space-y-0.5">
                    <ExpiryTag date={v.insuranceExpiry} label="Ins" />
                    <ExpiryTag date={v.fitnessExpiry} label="FC" />
                    <ExpiryTag date={v.permitExpiry} label="Permit" />
                    <ExpiryTag date={v.pucExpiry} label="PUC" />
                    {!v.insuranceExpiry && !v.fitnessExpiry && !v.permitExpiry && !v.pucExpiry && (
                      <span className="text-[11px] text-muted-foreground">No dates recorded</span>
                    )}
                  </TableCell>
                  <TableCell className="pr-5 text-right">
                    <Button type="button" variant="ghost" size="sm" onClick={() => openEdit(v)}>
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Vehicle' : 'Add Vehicle'}</DialogTitle>
            <DialogDescription>
              Document expiry dates are optional — missing dates are never invented.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Registration Number *</Label>
                <Input required value={regNo} onChange={(e) => setRegNo(e.target.value)} placeholder="e.g. AP39AB1234" />
              </div>
              <div className="space-y-1">
                <Label>Vehicle Type</Label>
                <Input value={vehicleType} onChange={(e) => setVehicleType(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Category</Label>
                <Input value={vehicleCategory} onChange={(e) => setVehicleCategory(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Capacity (MT)</Label>
                <Input type="number" step="0.01" value={capacityMT} onChange={(e) => setCapacityMT(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Associated Transporter</Label>
                <SelectNative value={transporterUid} onChange={(e) => setTransporterUid(e.target.value)}>
                  <option value="">Independent / None</option>
                  {transporters.map((t) => (
                    <option key={t.uid} value={t.uid}>
                      {t.name}
                    </option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Registered Owner</Label>
                <Input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Owner Phone</Label>
                <Input value={ownerPhone} onChange={(e) => setOwnerPhone(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Insurance Expiry (Optional)</Label>
                <Input type="date" value={insuranceExpiry} onChange={(e) => setInsuranceExpiry(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Fitness Certificate Expiry</Label>
                <Input type="date" value={fitnessExpiry} onChange={(e) => setFitnessExpiry(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Permit Expiry</Label>
                <Input type="date" value={permitExpiry} onChange={(e) => setPermitExpiry(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>PUC Expiry</Label>
                <Input type="date" value={pucExpiry} onChange={(e) => setPucExpiry(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Notes</Label>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit">Save Vehicle</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

// ============================================================
// DRIVERS PANEL
// ============================================================
export function DriversPanel() {
  const [search, setSearch] = React.useState('');
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Driver | null>(null);

  const [name, setName] = React.useState('');
  const [mobile, setMobile] = React.useState('');
  const [dl, setDl] = React.useState('');
  const [licenceExpiry, setLicenceExpiry] = React.useState('');
  const [transporterUid, setTransporterUid] = React.useState('');
  const [notes, setNotes] = React.useState('');

  const driverFleet = useCloudFleetRecords<Driver>('drivers');
  const transporterFleet = useCloudFleetRecords<Transporter>('transporters');
  const drivers = driverFleet.records;
  const transporters = transporterFleet.records;

  const openCreate = () => {
    setEditing(null);
    setName('');
    setMobile('');
    setDl('');
    setLicenceExpiry('');
    setTransporterUid('');
    setNotes('');
    setModalOpen(true);
  };

  const openEdit = (d: Driver) => {
    setEditing(d);
    setName(d.name);
    setMobile(d.mobile || '');
    setDl(d.drivingLicenceRef || '');
    setLicenceExpiry(d.licenceExpiry || '');
    setTransporterUid(d.transporterUid || '');
    setNotes(d.notes || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const now = new Date().toISOString();
      const uid = editing?.uid ?? createUid('drv');
      const selectedTransporter = transporters.find((item) => item.uid === transporterUid);
      const record: Driver = {
        ...(editing ?? {}),
        uid, createdAt: editing?.createdAt ?? now, updatedAt: now,
        isActive: editing?.isActive ?? true,
        name,
        mobile,
        drivingLicenceRef: dl,
        licenceExpiry,
        transporterUid: transporterUid || undefined,
        transporterNameSnapshot: selectedTransporter?.name,
        notes,
      };
      const revision = editing ? driverFleet.revisions[uid] : 0;
      if (revision === undefined) throw new Error('Driver revision unavailable. Refresh and retry.');
      const result = await saveCloudRecord('drivers', record, revision);
      driverFleet.setRevisions((current) => ({ ...current, [uid]: result.revision }));
      driverFleet.setRecords((current) => [...current.filter((item) => item.uid !== uid), record]);
      toast.success(editing ? 'Driver updated in cloud.' : 'Driver added to cloud.');
      setModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save driver.');
    }
  };

  const filtered = drivers.filter((d) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      d.name.toLowerCase().includes(q) ||
      (d.mobile || '').toLowerCase().includes(q) ||
      (d.drivingLicenceRef || '').toLowerCase().includes(q)
    );
  });

  return (
    <Card>
      <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle>Drivers ({filtered.length})</CardTitle>
          <CardDescription>
            Regular drivers. One-time drivers can also be typed directly when creating a Trip.
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-2">
          <Input
            className="sm:w-56"
            placeholder="Search driver name or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button type="button" onClick={openCreate}>
            <Plus className="h-4 w-4" />
            Add Driver
          </Button>
        </div>
      </CardHeader>
      <CardContent className="px-0 pb-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-5">Driver Name</TableHead>
              <TableHead>Mobile</TableHead>
              <TableHead>Licence Ref</TableHead>
              <TableHead>Transporter</TableHead>
              <TableHead className="pr-5 text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filtered.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">
                  No drivers saved yet.
                </TableCell>
              </TableRow>
            ) : (
              filtered.map((d) => (
                <TableRow key={d.uid}>
                  <TableCell className="pl-5 font-medium text-navy-900">{d.name}</TableCell>
                  <TableCell className="font-mono text-xs">{d.mobile || '—'}</TableCell>
                  <TableCell className="text-xs">
                    <div className="font-mono">{d.drivingLicenceRef || '—'}</div>
                    <ExpiryTag date={d.licenceExpiry} label="DL" />
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {d.transporterNameSnapshot || 'Independent'}
                  </TableCell>
                  <TableCell className="pr-5 text-right">
                    <Button type="button" variant="ghost" size="sm" onClick={() => openEdit(d)}>
                      <Edit3 className="h-3.5 w-3.5" />
                      Edit
                    </Button>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Driver' : 'Add Driver'}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-3">
            <div className="space-y-1">
              <Label>Driver Name *</Label>
              <Input required value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label>Mobile</Label>
                <Input value={mobile} onChange={(e) => setMobile(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Transporter</Label>
                <SelectNative value={transporterUid} onChange={(e) => setTransporterUid(e.target.value)}>
                  <option value="">Independent</option>
                  {transporters.map((t) => (
                    <option key={t.uid} value={t.uid}>
                      {t.name}
                    </option>
                  ))}
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Licence Number</Label>
                <Input value={dl} onChange={(e) => setDl(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Licence Expiry (Optional)</Label>
                <Input type="date" value={licenceExpiry} onChange={(e) => setLicenceExpiry(e.target.value)} />
              </div>
            </div>
            <div className="space-y-1">
              <Label>Notes</Label>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>Cancel</Button>
              <Button type="submit">Save Driver</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
