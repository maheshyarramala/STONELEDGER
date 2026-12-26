import React from 'react';
import { toast } from 'sonner';
import { Plus, Pencil, Trash2, MapPin, Copy, Power, RefreshCw } from 'lucide-react';
import { createUid } from '@/src/db/database';
import { listAllCloudRecords, saveCloudRecord, applyCloudBatch } from '@/src/lib/cloudData';
import type { AddressBlock, Customer, CustomerLocation } from '@/src/db/types';
import { formatINR } from '@/src/lib/format';
import { customerSchema } from '@/src/lib/validation';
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

type FilterMode = 'all' | 'active' | 'inactive' | 'gst' | 'unregistered';

export function CustomersView() {
  const [customers, setCustomers] = React.useState<Customer[]>();
  const [cloudRevisions, setCloudRevisions] = React.useState<Record<string, number>>({});
  const [loadingCloudRecords, setLoadingCloudRecords] = React.useState(true);

  const refreshCustomers = React.useCallback(async () => {
    setLoadingCloudRecords(true);
    try {
      const records = await listAllCloudRecords<Customer>('customers');
      setCustomers(records.map((item) => item.record).sort((a, b) => a.legalName.localeCompare(b.legalName)));
      setCloudRevisions(Object.fromEntries(records.map((item) => [item.uid, item.revision])));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load customers from the cloud.');
    } finally {
      setLoadingCloudRecords(false);
    }
  }, []);

  React.useEffect(() => { void refreshCustomers(); }, [refreshCustomers]);

  const [search, setSearch] = React.useState('');
  const [filter, setFilter] = React.useState<FilterMode>('all');
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Customer | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Customer | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  // Form state
  const [legalName, setLegalName] = React.useState('');
  const [tradeName, setTradeName] = React.useState('');
  const [gstin, setGstin] = React.useState('');
  const [contactPerson, setContactPerson] = React.useState('');
  const [mobile, setMobile] = React.useState('');
  const [email, setEmail] = React.useState('');
  const [billingAddress, setBillingAddress] = React.useState<AddressBlock>(DEFAULT_ADDRESS);
  const [deliveryAddresses, setDeliveryAddresses] = React.useState<CustomerLocation[]>([]);
  const [paymentTermsDays, setPaymentTermsDays] = React.useState(15);
  const [openingBalance, setOpeningBalance] = React.useState(0);
  const [openingBalanceType, setOpeningBalanceType] = React.useState<'dr' | 'cr'>('dr');
  const [notes, setNotes] = React.useState('');
  const [isActive, setIsActive] = React.useState(true);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  const openCreate = () => {
    setEditing(null);
    setLegalName('');
    setTradeName('');
    setGstin('');
    setContactPerson('');
    setMobile('');
    setEmail('');
    setBillingAddress({ ...DEFAULT_ADDRESS });
    setDeliveryAddresses([]);
    setPaymentTermsDays(15);
    setOpeningBalance(0);
    setOpeningBalanceType('dr');
    setNotes('');
    setIsActive(true);
    setErrors({});
    setModalOpen(true);
  };

  const openEdit = (customer: Customer) => {
    setEditing(customer);
    setLegalName(customer.legalName);
    setTradeName(customer.tradeName);
    setGstin(customer.gstin);
    setContactPerson(customer.contactPerson);
    setMobile(customer.mobile);
    setEmail(customer.email);
    setBillingAddress({ ...customer.billingAddress });
    setDeliveryAddresses(customer.deliveryAddresses.map((loc) => ({ ...loc })));
    setPaymentTermsDays(customer.paymentTermsDays);
    setOpeningBalance(customer.openingBalance);
    setOpeningBalanceType(customer.openingBalanceType);
    setNotes(customer.notes);
    setIsActive(customer.isActive);
    setErrors({});
    setModalOpen(true);
  };

  const addDeliveryLocation = (copyBilling: boolean) => {
    const newLoc: CustomerLocation = {
      id: createUid('cloc'),
      label: copyBilling
        ? 'Primary Farm / Billing Site'
        : `Delivery Site ${deliveryAddresses.length + 1}`,
      line1: copyBilling ? billingAddress.line1 : '',
      line2: copyBilling ? billingAddress.line2 ?? '' : '',
      city: copyBilling ? billingAddress.city : '',
      district: copyBilling ? billingAddress.district ?? '' : '',
      state: billingAddress.state,
      stateCode: billingAddress.stateCode,
      pinCode: copyBilling ? billingAddress.pinCode : '',
      contactPerson: copyBilling ? contactPerson : '',
      mobile: copyBilling ? mobile : '',
      isDefault: deliveryAddresses.length === 0,
    };
    setDeliveryAddresses((prev) => [...prev, newLoc]);
  };

  const updateDeliveryLocation = (id: string, patch: Partial<CustomerLocation>) => {
    setDeliveryAddresses((prev) =>
      prev.map((loc) => (loc.id === id ? { ...loc, ...patch } : loc))
    );
  };

  const setDefaultLocation = (id: string) => {
    setDeliveryAddresses((prev) =>
      prev.map((loc) => ({ ...loc, isDefault: loc.id === id }))
    );
  };

  const removeDeliveryLocation = (id: string) => {
    setDeliveryAddresses((prev) => {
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

    const parsed = customerSchema.safeParse({
      legalName,
      tradeName,
      gstin,
      contactPerson,
      mobile,
      email,
      billingAddress,
      deliveryAddresses,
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
      toast.error('Fix the highlighted fields to save this customer.');
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const uid = editing?.uid ?? createUid('cust');
      const record: Customer = {
        ...(editing ?? {}),
        uid,
        createdAt: editing?.createdAt ?? now,
        updatedAt: now,
        ...parsed.data,
      };
      const expectedRevision = editing ? cloudRevisions[uid] : 0;
      if (expectedRevision === undefined) throw new Error('Record revision is unavailable. Refresh and retry.');
      const result = await saveCloudRecord('customers', record, expectedRevision);
      setCloudRevisions((current) => ({ ...current, [uid]: result.revision }));
      setCustomers((current) => [...(current ?? []).filter((item) => item.uid !== uid), record].sort((a, b) => a.legalName.localeCompare(b.legalName)));
      toast.success(editing ? 'Customer updated in the cloud.' : 'Customer added to the cloud.');
      setModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save customer to the cloud.');
      void refreshCustomers();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (customer: Customer) => {
    const revision = cloudRevisions[customer.uid];
    if (!revision) { toast.error('Record revision is unavailable. Refresh and retry.'); return; }
    const updated = { ...customer, isActive: !customer.isActive, updatedAt: new Date().toISOString() };
    try {
      const result = await saveCloudRecord('customers', updated, revision);
      setCloudRevisions((current) => ({ ...current, [customer.uid]: result.revision }));
      setCustomers((current) => (current ?? []).map((item) => item.uid === customer.uid ? updated : item));
      toast.success(updated.isActive ? `Activated ${customer.legalName}.` : `Deactivated ${customer.legalName}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update status in the cloud.');
      void refreshCustomers();
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const revision = cloudRevisions[deleteTarget.uid];
    if (!revision) { toast.error('Record revision is unavailable. Refresh and retry.'); return; }
    setDeleting(true);
    try {
      const [salesOrders, salesInvoices] = await Promise.all([
        listAllCloudRecords<{ customerUid?: string }>('salesOrders'),
        listAllCloudRecords<{ customerUid?: string }>('salesInvoices')
      ]);
      const linked = salesOrders.some((entry) => entry.record.customerUid === deleteTarget.uid) || salesInvoices.some((entry) => entry.record.customerUid === deleteTarget.uid);
      if (linked) throw new Error(`Cannot delete "${deleteTarget.legalName}" because it is linked to existing sales orders or invoices. Mark it inactive instead.`);
      await applyCloudBatch([{ action: 'delete', table: 'customers', uid: deleteTarget.uid, expectedRevision: revision }]);
      setCustomers((current) => (current ?? []).filter((item) => item.uid !== deleteTarget.uid));
      setCloudRevisions((current) => { const next = { ...current }; delete next[deleteTarget.uid]; return next; });
      toast.success(`Deleted ${deleteTarget.legalName} from the cloud.`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete customer from the cloud.');
      void refreshCustomers();
    } finally {
      setDeleting(false);
    }
  };

  const stats = React.useMemo(() => {
    const list = customers ?? [];
    return {
      total: list.length,
      active: list.filter((c) => c.isActive).length,
      gstRegistered: list.filter((c) => Boolean(c.gstin)).length,
      sites: list.reduce((sum, c) => sum + c.deliveryAddresses.length, 0),
    };
  }, [customers]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (customers ?? []).filter((c) => {
      const matchesFilter =
        filter === 'all'
          ? true
          : filter === 'active'
            ? c.isActive
            : filter === 'inactive'
              ? !c.isActive
              : filter === 'gst'
                ? Boolean(c.gstin)
                : !c.gstin;
      const matchesQuery =
        !q ||
        c.legalName.toLowerCase().includes(q) ||
        c.tradeName.toLowerCase().includes(q) ||
        c.gstin.toLowerCase().includes(q) ||
        c.mobile.toLowerCase().includes(q) ||
        c.billingAddress.city.toLowerCase().includes(q) ||
        c.deliveryAddresses.some(
          (loc) =>
            (loc.label ?? '').toLowerCase().includes(q) ||
            loc.city.toLowerCase().includes(q)
        );
      return matchesFilter && matchesQuery;
    });
  }, [customers, search, filter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Masters · Poultry Farms &amp; Buyers
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
            Customers
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Maintain customer billing profiles, GSTINs, payment terms, opening balances, and
            multiple farm delivery locations for reuse across orders, invoices, and E-Way Bills.
          </p>
        </div>

        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={() => void refreshCustomers()} disabled={loadingCloudRecords} className="shrink-0">
            <RefreshCw className={`h-4 w-4 ${loadingCloudRecords ? 'animate-spin' : ''}`} /> Refresh
          </Button>
        </div>
          <Button type="button" onClick={openCreate} className="shrink-0">
          <Plus className="h-4 w-4" />
          Add Customer
        </Button>
      </div>

      {/* Summary metrics */}
      <Card>
        <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0">
          <div className="border-r border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Total customers</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{stats.total}</div>
          </div>
          <div className="sm:border-r sm:border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Active buyers</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{stats.active}</div>
          </div>
          <div className="border-r border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">With GSTIN</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {stats.gstRegistered}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Delivery locations</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{stats.sites}</div>
          </div>
        </div>
      </Card>

      {/* Directory table */}
      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Customer Directory</CardTitle>
            <CardDescription>
              {loadingCloudRecords ? 'Loading cloud records…' : `${filtered.length} of ${stats.total}`} customer records shown
            </CardDescription>
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="inline-flex items-center gap-1 rounded-md bg-muted p-1 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Active' },
                  { id: 'inactive', label: 'Inactive' },
                  { id: 'gst', label: 'GST' },
                  { id: 'unregistered', label: 'Unreg.' },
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
              placeholder="Search name, GSTIN, city..."
              className="h-9 sm:w-56"
              aria-label="Search customers"
            />
          </div>
        </CardHeader>

        <CardContent className="px-0 pb-0">
          {filtered.length === 0 ? (
            <div className="border-t border-border px-4 py-10 text-center space-y-3">
              <p className="text-sm text-muted-foreground">
                {stats.total === 0
                  ? 'No customers added yet. Add your first poultry farm or buyer to begin.'
                  : 'No customers match the current search or filter.'}
              </p>
              {stats.total === 0 && (
                <Button type="button" size="sm" className="h-9" onClick={openCreate}>
                  <Plus className="h-4 w-4" />
                  Add First Customer
                </Button>
              )}
            </div>
          ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Customer</TableHead>
                <TableHead>GSTIN</TableHead>
                <TableHead>Location</TableHead>
                <TableHead className="text-right">Farm Sites</TableHead>
                <TableHead className="text-right">Terms</TableHead>
                <TableHead className="text-right">Opening Bal.</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="pr-5 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.map((c) => (
                  <TableRow key={c.uid}>
                    <TableCell className="pl-5">
                      <div className="font-medium text-foreground">{c.legalName}</div>
                      {(c.tradeName && c.tradeName !== c.legalName) || c.contactPerson ? (
                        <div className="text-xs text-muted-foreground">
                          {[c.tradeName && c.tradeName !== c.legalName ? c.tradeName : '', c.contactPerson]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {c.gstin || 'Unregistered'}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground whitespace-nowrap">
                      {c.billingAddress.city}, {c.billingAddress.stateCode}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums">
                      {c.deliveryAddresses.length}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      {c.paymentTermsDays} d
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      {formatINR(c.openingBalance, { decimals: false })}{' '}
                      <span className="uppercase text-muted-foreground">{c.openingBalanceType}</span>
                    </TableCell>
                    <TableCell className="text-xs font-medium whitespace-nowrap">
                      {c.isActive ? (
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
                          onClick={() => openEdit(c)}
                          title="Edit customer"
                          aria-label={`Edit ${c.legalName}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => void handleToggleActive(c)}
                          title={c.isActive ? 'Mark inactive' : 'Mark active'}
                          aria-label={c.isActive ? `Deactivate ${c.legalName}` : `Activate ${c.legalName}`}
                        >
                          <Power className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => setDeleteTarget(c)}
                          title="Delete customer"
                          aria-label={`Delete ${c.legalName}`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
          )}
        </CardContent>
      </Card>

      {/* Add / Edit Dialog */}
      <Dialog open={modalOpen} onOpenChange={setModalOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Customer' : 'Add Customer'}</DialogTitle>
            <DialogDescription>
              Save billing details and multiple farm/delivery locations for fast order and E-Way
              Bill entry.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-6">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="cust-legalName">Customer legal name *</Label>
                <Input
                  id="cust-legalName"
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  placeholder="Registered buyer or farm name"
                />
                {errors.legalName && <p className="text-xs text-destructive">{errors.legalName}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cust-tradeName">Trade / farm name</Label>
                <Input
                  id="cust-tradeName"
                  value={tradeName}
                  onChange={(e) => setTradeName(e.target.value)}
                  placeholder="Optional trade name"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cust-gstin">GSTIN (leave blank if unregistered)</Label>
                <Input
                  id="cust-gstin"
                  value={gstin}
                  maxLength={15}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="e.g. 37AABCU9603R1ZM"
                  className="font-mono uppercase"
                />
                {errors.gstin && <p className="text-xs text-destructive">{errors.gstin}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cust-contact">Contact person</Label>
                <Input
                  id="cust-contact"
                  value={contactPerson}
                  onChange={(e) => setContactPerson(e.target.value)}
                  placeholder="Owner or farm manager"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cust-mobile">Mobile / phone</Label>
                <Input
                  id="cust-mobile"
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="10-digit mobile"
                  className="font-mono tabular-nums"
                />
                {errors.mobile && <p className="text-xs text-destructive">{errors.mobile}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cust-email">Email</Label>
                <Input
                  id="cust-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="accounts@example.com"
                />
                {errors.email && <p className="text-xs text-destructive">{errors.email}</p>}
              </div>
            </div>

            <div className="space-y-3 border-t border-border pt-4">
              <h4 className="font-display text-sm font-semibold text-navy-900">Billing Address</h4>
              <AddressFields
                idPrefix="cust-bill"
                value={billingAddress}
                onChange={setBillingAddress}
                errors={{
                  line1: errors['billingAddress.line1'],
                  city: errors['billingAddress.city'],
                  state: errors['billingAddress.state'],
                  pinCode: errors['billingAddress.pinCode'],
                }}
              />
            </div>

            <div className="space-y-3 border-t border-border pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-display text-sm font-semibold text-navy-900">
                    Delivery Locations ({deliveryAddresses.length})
                  </h4>
                  <p className="text-xs text-muted-foreground">
                    Add multiple poultry farm or unloading sites for this customer.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => addDeliveryLocation(true)}
                  >
                    <Copy className="h-3.5 w-3.5" />
                    Copy Billing
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => addDeliveryLocation(false)}
                  >
                    <MapPin className="h-3.5 w-3.5" />
                    Add Site
                  </Button>
                </div>
              </div>

              {deliveryAddresses.length === 0 ? (
                <p className="rounded-md border border-dashed border-input bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
                  No separate delivery sites saved. Billing address will be used until you add a
                  farm site.
                </p>
              ) : (
                <div className="space-y-4">
                  {deliveryAddresses.map((loc, idx) => (
                    <div
                      key={loc.id}
                      className="rounded-md border border-border bg-muted/20 p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-medium text-navy-900">
                          <span>Site {idx + 1}</span>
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
                          onClick={() => removeDeliveryLocation(loc.id)}
                        >
                          Remove
                        </Button>
                      </div>

                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <div className="space-y-1">
                          <Label htmlFor={`cloc-label-${loc.id}`}>Site label *</Label>
                          <Input
                            id={`cloc-label-${loc.id}`}
                            value={loc.label ?? ''}
                            onChange={(e) =>
                              updateDeliveryLocation(loc.id, { label: e.target.value })
                            }
                            placeholder="e.g. Unit 2 Hatchery"
                          />
                          {errors[`deliveryAddresses.${idx}.label`] && (
                            <p className="text-xs text-destructive">
                              {errors[`deliveryAddresses.${idx}.label`]}
                            </p>
                          )}
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`cloc-contact-${loc.id}`}>Site contact</Label>
                          <Input
                            id={`cloc-contact-${loc.id}`}
                            value={loc.contactPerson ?? ''}
                            onChange={(e) =>
                              updateDeliveryLocation(loc.id, { contactPerson: e.target.value })
                            }
                            placeholder="Supervisor name"
                          />
                        </div>
                        <div className="space-y-1">
                          <Label htmlFor={`cloc-mobile-${loc.id}`}>Site phone</Label>
                          <Input
                            id={`cloc-mobile-${loc.id}`}
                            value={loc.mobile ?? ''}
                            onChange={(e) =>
                              updateDeliveryLocation(loc.id, { mobile: e.target.value })
                            }
                            className="font-mono tabular-nums"
                          />
                        </div>
                      </div>

                      <AddressFields
                        idPrefix={`cloc-${loc.id}`}
                        value={loc}
                        onChange={(next) => updateDeliveryLocation(loc.id, next)}
                        errors={{
                          line1: errors[`deliveryAddresses.${idx}.line1`],
                          city: errors[`deliveryAddresses.${idx}.city`],
                          state: errors[`deliveryAddresses.${idx}.state`],
                          pinCode: errors[`deliveryAddresses.${idx}.pinCode`],
                        }}
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 border-t border-border pt-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="cust-terms">Payment terms (days)</Label>
                <NumberInput
                  id="cust-terms"
                  integer
                  min={0}
                  max={365}
                  value={paymentTermsDays}
                  onValueChange={(val) => setPaymentTermsDays(val ?? 0)}
                  className="font-mono tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cust-opening">Opening balance (₹)</Label>
                <NumberInput
                  id="cust-opening"
                  min={0}
                  blankWhenZero
                  value={openingBalance}
                  onValueChange={(val) => setOpeningBalance(val ?? 0)}
                  className="font-mono tabular-nums"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="cust-openingType">Balance type</Label>
                <SelectNative
                  id="cust-openingType"
                  value={openingBalanceType}
                  onChange={(e) => setOpeningBalanceType(e.target.value as 'dr' | 'cr')}
                >
                  <option value="dr">Debit (Receivable)</option>
                  <option value="cr">Credit (Advance)</option>
                </SelectNative>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="cust-notes">Notes</Label>
              <Textarea
                id="cust-notes"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Unloading hours, route directions, or credit reminders"
              />
            </div>

            <label className="flex items-center gap-2 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 rounded border-input accent-primary"
              />
              Customer is active for new orders and invoices
            </label>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving...' : editing ? 'Update Customer' : 'Save Customer'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Customer"
        description={`Delete "${deleteTarget?.legalName ?? ''}"? Customers linked to existing sales orders or invoices cannot be deleted.`}
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
