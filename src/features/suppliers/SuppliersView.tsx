import React from 'react';
import { toast } from 'sonner';
import { Plus, Pencil, Trash2, MapPin, Copy, Power, RefreshCw } from 'lucide-react';
import { createUid } from '@/src/db/database';
import { listAllCloudRecords, saveCloudRecord, applyCloudBatch } from '@/src/lib/cloudData';
import type { AddressBlock, Supplier, SupplierLocation } from '@/src/db/types';
import { formatINR } from '@/src/lib/format';
import { supplierSchema } from '@/src/lib/validation';
import { AddressFields } from '@/src/components/shared/AddressFields';
import { ConfirmDialog } from '@/src/components/shared/ConfirmDialog';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/src/components/ui/card';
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

const DEFAULT_ADDRESS: AddressBlock = {
  line1: '',
  line2: '',
  city: '',
  district: '',
  state: 'Andhra Pradesh',
  stateCode: '37',
  pinCode: '',
};

type FilterMode = 'all' | 'active' | 'inactive' | 'gst';

export function SuppliersView() {
  const [suppliers, setSuppliers] = React.useState<Supplier[]>();
  const [cloudRevisions, setCloudRevisions] = React.useState<Record<string, number>>({});
  const [loadingCloudRecords, setLoadingCloudRecords] = React.useState(true);

  const refreshSuppliers = React.useCallback(async () => {
    setLoadingCloudRecords(true);
    try {
      const records = await listAllCloudRecords<Supplier>('suppliers');
      setSuppliers(records.map((item) => item.record).sort((a, b) => a.factoryName.localeCompare(b.factoryName)));
      setCloudRevisions(Object.fromEntries(records.map((item) => [item.uid, item.revision])));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load suppliers from the cloud.');
    } finally {
      setLoadingCloudRecords(false);
    }
  }, []);

  React.useEffect(() => { void refreshSuppliers(); }, [refreshSuppliers]);

  const [search, setSearch] = React.useState('');
  const [filter, setFilter] = React.useState<FilterMode>('all');
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Supplier | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Supplier | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  // Form state
  const [factoryName, setFactoryName] = React.useState('');
  const [legalName, setLegalName] = React.useState('');
  const [gstin, setGstin] = React.useState('');
  const [contactPerson, setContactPerson] = React.useState('');
  const [phone, setPhone] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [address, setAddress] = React.useState<AddressBlock>(DEFAULT_ADDRESS);
  const [locations, setLocations] = React.useState<SupplierLocation[]>([]);
  const [bankName, setBankName] = React.useState('');
  const [accountHolderName, setAccountHolderName] = React.useState('');
  const [accountNumber, setAccountNumber] = React.useState('');
  const [ifsc, setIfsc] = React.useState('');
  const [branch, setBranch] = React.useState('');
  const [paymentTermsDays, setPaymentTermsDays] = React.useState(15);
  const [openingBalance, setOpeningBalance] = React.useState(0);
  const [openingBalanceType, setOpeningBalanceType] = React.useState<'dr' | 'cr'>('cr');
  const [notes, setNotes] = React.useState('');
  const [isActive, setIsActive] = React.useState(true);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  const openCreate = () => {
    setEditing(null);
    setFactoryName('');
    setLegalName('');
    setGstin('');
    setContactPerson('');
    setPhone('');
    setEmail('');
    setAddress({ ...DEFAULT_ADDRESS });
    setLocations([]);
    setBankName('');
    setAccountHolderName('');
    setAccountNumber('');
    setIfsc('');
    setBranch('');
    setPaymentTermsDays(15);
    setOpeningBalance(0);
    setOpeningBalanceType('cr');
    setNotes('');
    setIsActive(true);
    setErrors({});
    setModalOpen(true);
  };

  const openEdit = (supplier: Supplier) => {
    setEditing(supplier);
    setFactoryName(supplier.factoryName);
    setLegalName(supplier.legalName);
    setGstin(supplier.gstin);
    setContactPerson(supplier.contactPerson);
    setPhone(supplier.phone);
    setEmail(supplier.email);
    setAddress({ ...supplier.address });
    setLocations(supplier.locations.map((l) => ({ ...l })));
    setBankName(supplier.bankDetails?.bankName ?? '');
    setAccountHolderName(supplier.bankDetails?.accountHolderName ?? '');
    setAccountNumber(supplier.bankDetails?.accountNumber ?? '');
    setIfsc(supplier.bankDetails?.ifsc ?? '');
    setBranch(supplier.bankDetails?.branch ?? '');
    setPaymentTermsDays(supplier.paymentTermsDays);
    setOpeningBalance(supplier.openingBalance);
    setOpeningBalanceType(supplier.openingBalanceType);
    setNotes(supplier.notes);
    setIsActive(supplier.isActive);
    setErrors({});
    setModalOpen(true);
  };

  const addLocation = (copyPrimary: boolean) => {
    const newLoc: SupplierLocation = {
      id: createUid('sloc'),
      label: copyPrimary ? 'Main Loading Gate' : `Plant / Quarry ${locations.length + 1}`,
      line1: copyPrimary ? address.line1 : '',
      line2: copyPrimary ? address.line2 ?? '' : '',
      city: copyPrimary ? address.city : '',
      district: copyPrimary ? address.district ?? '' : '',
      state: address.state,
      stateCode: address.stateCode,
      pinCode: copyPrimary ? address.pinCode : '',
      contactPerson: copyPrimary ? contactPerson : '',
      phone: copyPrimary ? phone : '',
      isDefault: locations.length === 0,
    };
    setLocations((prev) => [...prev, newLoc]);
  };

  const updateLocation = (id: string, patch: Partial<SupplierLocation>) => {
    setLocations((prev) => prev.map((loc) => (loc.id === id ? { ...loc, ...patch } : loc)));
  };

  const setDefaultLocation = (id: string) => {
    setLocations((prev) => prev.map((loc) => ({ ...loc, isDefault: loc.id === id })));
  };

  const removeLocation = (id: string) => {
    setLocations((prev) => {
      const next = prev.filter((loc) => loc.id !== id);
      if (next.length > 0 && !next.some((l) => l.isDefault)) {
        next[0] = { ...next[0], isDefault: true };
      }
      return next;
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    const parsed = supplierSchema.safeParse({
      factoryName,
      legalName: legalName || factoryName,
      gstin,
      contactPerson,
      phone,
      email,
      address,
      locations,
      bankDetails: {
        bankName,
        accountHolderName,
        accountNumber,
        ifsc,
        branch,
      },
      paymentTermsDays,
      openingBalance,
      openingBalanceType,
      notes,
      isActive,
    });

    if (!parsed.success) {
      const map: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.');
        if (!map[key]) map[key] = issue.message;
      }
      setErrors(map);
      toast.error('Fix the highlighted fields to save this supplier.');
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const uid = editing?.uid ?? createUid('sup');
      const record: Supplier = {
        ...(editing ?? {}),
        uid,
        createdAt: editing?.createdAt ?? now,
        updatedAt: now,
        ...parsed.data,
      };
      const expectedRevision = editing ? cloudRevisions[uid] : 0;
      if (expectedRevision === undefined) throw new Error('Record revision is unavailable. Refresh and retry.');
      const result = await saveCloudRecord('suppliers', record, expectedRevision);
      setCloudRevisions((current) => ({ ...current, [uid]: result.revision }));
      setSuppliers((current) => [...(current ?? []).filter((item) => item.uid !== uid), record].sort((a, b) => a.factoryName.localeCompare(b.factoryName)));
      toast.success(editing ? 'Supplier updated in the cloud.' : 'Supplier added to the cloud.');
      setModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save supplier to the cloud.');
      void refreshSuppliers();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (supplier: Supplier) => {
    const revision = cloudRevisions[supplier.uid];
    if (!revision) { toast.error('Record revision is unavailable. Refresh and retry.'); return; }
    const updated = { ...supplier, isActive: !supplier.isActive, updatedAt: new Date().toISOString() };
    try {
      const result = await saveCloudRecord('suppliers', updated, revision);
      setCloudRevisions((current) => ({ ...current, [supplier.uid]: result.revision }));
      setSuppliers((current) => (current ?? []).map((item) => item.uid === supplier.uid ? updated : item));
      toast.success(updated.isActive ? `Activated ${supplier.factoryName}.` : `Deactivated ${supplier.factoryName}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update status in the cloud.');
      void refreshSuppliers();
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const revision = cloudRevisions[deleteTarget.uid];
    if (!revision) { toast.error('Record revision is unavailable. Refresh and retry.'); return; }
    setDeleting(true);
    try {
      const [purchaseOrders, purchaseInvoices] = await Promise.all([
        listAllCloudRecords<{ supplierUid?: string }>('purchaseOrders'),
        listAllCloudRecords<{ supplierUid?: string }>('purchaseInvoices')
      ]);
      const linked = purchaseOrders.some((entry) => entry.record.supplierUid === deleteTarget.uid) || purchaseInvoices.some((entry) => entry.record.supplierUid === deleteTarget.uid);
      if (linked) throw new Error(`Cannot delete "${deleteTarget.factoryName}" because it is linked to existing purchase orders or invoices. Mark it inactive instead.`);
      await applyCloudBatch([{ action: 'delete', table: 'suppliers', uid: deleteTarget.uid, expectedRevision: revision }]);
      setSuppliers((current) => (current ?? []).filter((item) => item.uid !== deleteTarget.uid));
      setCloudRevisions((current) => { const next = { ...current }; delete next[deleteTarget.uid]; return next; });
      toast.success(`Deleted ${deleteTarget.factoryName} from the cloud.`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete supplier from the cloud.');
      void refreshSuppliers();
    } finally {
      setDeleting(false);
    }
  };

  const stats = React.useMemo(() => {
    const list = suppliers ?? [];
    return {
      total: list.length,
      active: list.filter((s) => s.isActive).length,
      gstRegistered: list.filter((s) => Boolean(s.gstin)).length,
      locations: list.reduce((sum, s) => sum + s.locations.length, 0),
    };
  }, [suppliers]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (suppliers ?? []).filter((s) => {
      const matchesFilter =
        filter === 'all'
          ? true
          : filter === 'active'
            ? s.isActive
            : filter === 'inactive'
              ? !s.isActive
              : Boolean(s.gstin);
      const matchesQuery =
        !q ||
        s.factoryName.toLowerCase().includes(q) ||
        s.legalName.toLowerCase().includes(q) ||
        s.gstin.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.address.city.toLowerCase().includes(q);
      return matchesFilter && matchesQuery;
    });
  }, [suppliers, search, filter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Masters · Limestone Factories &amp; Plants
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
            Suppliers / Factories
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Manage limestone factories, multiple loading plants, GSTINs, optional bank accounts,
            payment terms, and opening balances.
          </p>
        </div>

        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => void refreshSuppliers()} disabled={loadingCloudRecords} className="shrink-0">
            <RefreshCw className={`h-4 w-4 ${loadingCloudRecords ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>
          <Button type="button" onClick={openCreate} className="shrink-0">
          <Plus className="h-4 w-4" />
          Add Supplier
        </Button>
      </div>

      {/* Summary metrics */}
      <Card>
        <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0">
          <div className="border-r border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Total suppliers</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{stats.total}</div>
          </div>
          <div className="sm:border-r sm:border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Active factories</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{stats.active}</div>
          </div>
          <div className="border-r border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">With GSTIN</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {stats.gstRegistered}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Loading locations</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {stats.locations}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Factory Directory</CardTitle>
            <CardDescription>
              {loadingCloudRecords ? 'Loading cloud records…' : `${filtered.length} of ${stats.total}`} supplier records shown
            </CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="inline-flex items-center gap-1 rounded-md bg-muted p-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Active' },
                  { id: 'inactive', label: 'Inactive' },
                  { id: 'gst', label: 'GST' },
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setFilter(item.id)}
                  className={`whitespace-nowrap shrink-0 rounded-sm px-2.5 py-1.5 sm:py-1 text-xs font-medium transition-colors ${
                    filter === item.id
                      ? 'bg-card text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <Input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search factory, GSTIN, city..."
              className="h-9 sm:w-56"
              aria-label="Search suppliers"
            />
          </div>
        </CardHeader>

        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Factory / Legal Name</TableHead>
                <TableHead>GSTIN</TableHead>
                <TableHead>Location</TableHead>
                <TableHead className="text-right">Plants</TableHead>
                <TableHead className="text-right">Terms</TableHead>
                <TableHead className="text-right">Opening Bal.</TableHead>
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
                        {stats.total === 0
                          ? 'No limestone factories added yet. Add your first supplier to begin.'
                          : 'No suppliers match the current search or filter.'}
                      </p>
                      {stats.total === 0 && (
                        <Button type="button" size="sm" onClick={openCreate}>
                          <Plus className="h-4 w-4" />
                          Add First Supplier
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((s) => (
                  <TableRow key={s.uid}>
                    <TableCell className="pl-5">
                      <div className="font-medium text-foreground">{s.factoryName}</div>
                      {s.legalName && s.legalName !== s.factoryName && (
                        <div className="text-xs text-muted-foreground">{s.legalName}</div>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {s.gstin || 'Unregistered'}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                      {s.address.city}, {s.address.stateCode}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {s.locations.length}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      {s.paymentTermsDays} d
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      {formatINR(s.openingBalance, { decimals: false })}{' '}
                      <span className="uppercase text-muted-foreground">{s.openingBalanceType}</span>
                    </TableCell>
                    <TableCell className="text-xs font-medium whitespace-nowrap">
                      {s.isActive ? (
                        <span className="text-emerald-700">Active</span>
                      ) : (
                        <span className="text-slate-500">Inactive</span>
                      )}
                    </TableCell>
                    <TableCell className="pr-5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => openEdit(s)}
                          title="Edit supplier"
                          aria-label={`Edit ${s.factoryName}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => void handleToggleActive(s)}
                          title={s.isActive ? 'Mark inactive' : 'Mark active'}
                          aria-label={s.isActive ? `Deactivate ${s.factoryName}` : `Activate ${s.factoryName}`}
                        >
                          <Power className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => setDeleteTarget(s)}
                          title="Delete supplier"
                          aria-label={`Delete ${s.factoryName}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Supplier / Factory' : 'Add Supplier / Factory'}</DialogTitle>
            <DialogDescription>
              Store factory details, loading plant locations, and optional bank account details.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="sup-factoryName">Factory name *</Label>
                <Input
                  id="sup-factoryName"
                  value={factoryName}
                  onChange={(e) => setFactoryName(e.target.value)}
                  placeholder="Plant or crusher name"
                />
                {errors.factoryName && (
                  <p className="text-xs text-destructive">{errors.factoryName}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sup-legalName">Legal name *</Label>
                <Input
                  id="sup-legalName"
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  placeholder="Defaults to factory name if blank"
                />
                {errors.legalName && <p className="text-xs text-destructive">{errors.legalName}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sup-gstin">GSTIN (leave blank if unregistered)</Label>
                <Input
                  id="sup-gstin"
                  value={gstin}
                  maxLength={15}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="e.g. 37AABCU9603R1ZM"
                  className="font-mono uppercase"
                />
                {errors.gstin && <p className="text-xs text-destructive">{errors.gstin}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sup-contact">Contact person</Label>
                <Input
                  id="sup-contact"
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  placeholder="Dispatch or accounts contact"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sup-phone">Phone / mobile</Label>
                <Input
                  id="sup-phone"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Phone number"
                  className="font-mono tabular-nums"
                />
                {errors.phone && <p className="text-xs text-destructive">{errors.phone}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sup-email">Email</Label>
                <Input
                  id="sup-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="dispatch@factory.in"
                />
                {errors.email && <p className="text-xs text-destructive">{errors.email}</p>}
              </div>
            </div>

            <div className="space-y-3 border-t border-border pt-4">
              <h4 className="font-display text-sm font-semibold text-navy-900">Primary Address</h4>
              <AddressFields
                idPrefix="sup-addr"
                value={address}
                onChange={setAddress}
                errors={{
                  line1: errors['address.line1'],
                  city: errors['address.city'],
                  state: errors['address.state'],
                  pinCode: errors['address.pinCode'],
                }}
              />
            </div>

            <div className="space-y-3 border-t border-border pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-display text-sm font-semibold text-navy-900">
                    Additional Loading Locations ({locations.length})
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    Track multiple quarries, crushers, or loading gates under this supplier.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => addLocation(true)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy Primary
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => addLocation(false)}
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    Add Plant
                  </Button>
                </div>
              </div>

              {locations.length > 0 && (
                <div className="space-y-4">
                  {locations.map((loc, idx) => (
                    <div
                      key={loc.id}
                      className="rounded-md border border-border bg-muted/20 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-navy-900">
                          <span>Location {idx + 1}</span>
                          {loc.isDefault ? (
                            <span className="text-emerald-700">· Default</span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setDefaultLocation(loc.id)}
                              className="text-primary hover:underline"
                            >
                              Set default
                            </button>
                          )}
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                          onClick={() => removeLocation(loc.id)}
                        >
                          Remove
                        </Button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="space-y-1">
                          <Label htmlFor={`sloc-label-${loc.id}`}>Plant / gate label *</Label>
                          <Input
                            id={`sloc-label-${loc.id}`}
                            value={loc.label ?? ''}
                            onChange={(e) => updateLocation(loc.id, { label: e.target.value })}
                            placeholder="e.g. Quarry Gate 2"
                          />
                          {errors[`locations.${idx}.label`] && (
                            <p className="text-xs text-destructive">
                              {errors[`locations.${idx}.label`]}
                            </p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`sloc-contact-${loc.id}`}>Contact</Label>
                          <Input
                            id={`sloc-contact-${loc.id}`}
                            value={loc.contactPerson ?? ''}
                            onChange={(e) =>
                              updateLocation(loc.id, { contactPerson: e.target.value })
                            }
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`sloc-phone-${loc.id}`}>Phone</Label>
                          <Input
                            id={`sloc-phone-${loc.id}`}
                            value={loc.phone ?? ''}
                            onChange={(e) => updateLocation(loc.id, { phone: e.target.value })}
                            className="font-mono tabular-nums"
                          />
                        </div>
                      </div>

                      <AddressFields
                        idPrefix={`sloc-${loc.id}`}
                        value={loc}
                        onChange={(next) => updateLocation(loc.id, next)}
                        errors={{
                          line1: errors[`locations.${idx}.line1`],
                          city: errors[`locations.${idx}.city`],
                          state: errors[`locations.${idx}.state`],
                          pinCode: errors[`locations.${idx}.pinCode`],
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="space-y-3 border-t border-border pt-4">
              <h4 className="font-display text-sm font-semibold text-navy-900">
                Bank Details (Optional)
              </h4>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="sup-bankName">Bank name</Label>
                  <Input
                    id="sup-bankName"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                  />
                  {errors['bankDetails.bankName'] && (
                    <p className="text-xs text-destructive">{errors['bankDetails.bankName']}</p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sup-accountHolder">Account holder</Label>
                  <Input
                    id="sup-accountHolder"
                    value={accountHolderName}
                    onChange={(e) => setAccountHolderName(e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sup-accountNo">Account number</Label>
                  <Input
                    id="sup-accountNo"
                    value={accountNumber}
                    onChange={(e) => setAccountNumber(e.target.value)}
                    className="font-mono tabular-nums"
                  />
                  {errors['bankDetails.accountNumber'] && (
                    <p className="text-xs text-destructive">
                      {errors['bankDetails.accountNumber']}
                    </p>
                  )}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="sup-ifsc">IFSC code</Label>
                  <Input
                    id="sup-ifsc"
                    value={ifsc}
                    maxLength={11}
                    onChange={(e) => setIfsc(e.target.value.toUpperCase())}
                    className="font-mono uppercase"
                  />
                  {errors['bankDetails.ifsc'] && (
                    <p className="text-xs text-destructive">{errors['bankDetails.ifsc']}</p>
                  )}
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="sup-branch">Branch</Label>
                  <Input
                    id="sup-branch"
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="sup-terms">Payment terms (days)</Label>
                <NumberInput
                  id="sup-terms"
                  integer
                  min={0}
                  max={365}
                  value={paymentTermsDays}
                  onValueChange={(val) => setPaymentTermsDays(val ?? 0)}
                  className="font-mono tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sup-opening">Opening balance (₹)</Label>
                <NumberInput
                  id="sup-opening"
                  min={0}
                  blankWhenZero
                  value={openingBalance}
                  onValueChange={(val) => setOpeningBalance(val ?? 0)}
                  className="font-mono tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="sup-openingType">Balance type</Label>
                <SelectNative
                  id="sup-openingType"
                  value={openingBalanceType}
                  onChange={(e) => setOpeningBalanceType(e.target.value as 'dr' | 'cr')}
                >
                  <option value="cr">Credit (Payable)</option>
                  <option value="dr">Debit (Advance Paid)</option>
                </SelectNative>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="sup-notes">Notes</Label>
              <Textarea
                id="sup-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Loading hours, weighbridge instructions, or contact notes"
              />
            </div>

            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-input accent-primary"
              />
              Supplier is active for new purchase orders
            </label>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving...' : editing ? 'Update Supplier' : 'Save Supplier'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Supplier"
        description={`Delete "${deleteTarget?.factoryName ?? ''}"? Suppliers linked to purchase orders or bills cannot be deleted.`}
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
