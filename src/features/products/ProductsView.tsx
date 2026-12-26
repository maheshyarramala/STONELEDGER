import React from 'react';
import { toast } from 'sonner';
import { Plus, Pencil, Trash2, Power, Info, RefreshCw } from 'lucide-react';
import { createUid } from '@/src/db/database';
import { listAllCloudRecords, saveCloudRecord, applyCloudBatch } from '@/src/lib/cloudData';
import type { Product } from '@/src/db/types';
import { formatINR } from '@/src/lib/format';
import { productSchema, UNIT_OPTIONS } from '@/src/lib/validation';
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

type FilterMode = 'all' | 'active' | 'inactive' | 'incomplete_tax';

function getDisplayUnit(product: Product): string {
  return product.unit === 'CUSTOM' && product.customUnitLabel
    ? product.customUnitLabel
    : product.unit;
}

export function ProductsView() {
  const [products, setProducts] = React.useState<Product[]>();
  const [cloudRevisions, setCloudRevisions] = React.useState<Record<string, number>>({});
  const [loadingProducts, setLoadingProducts] = React.useState(true);

  const refreshProducts = React.useCallback(async () => {
    setLoadingProducts(true);
    try {
      const records = await listAllCloudRecords<Product>('products');
      setProducts(records.map((item) => item.record).sort((a, b) => a.name.localeCompare(b.name)));
      setCloudRevisions(Object.fromEntries(records.map((item) => [item.uid, item.revision])));
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to load products from the cloud.');
    } finally {
      setLoadingProducts(false);
    }
  }, []);

  React.useEffect(() => { void refreshProducts(); }, [refreshProducts]);

  const [search, setSearch] = React.useState('');
  const [filter, setFilter] = React.useState<FilterMode>('all');
  const [modalOpen, setModalOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Product | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<Product | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  // Form state — never pre-fills invented HSN codes or GST rates
  const [name, setName] = React.useState('');
  const [limestoneVariety, setLimestoneVariety] = React.useState('');
  const [description, setDescription] = React.useState('');
  const [hsnCode, setHsnCode] = React.useState('');
  const [unit, setUnit] = React.useState<'MT' | 'KG' | 'QTL' | 'BAG' | 'LOAD' | 'CUSTOM'>('MT');
  const [customUnitLabel, setCustomUnitLabel] = React.useState('');
  const [gstRateInput, setGstRateInput] = React.useState('');
  const [gstRateVerified, setGstRateVerified] = React.useState(false);
  const [gstReferenceNote, setGstReferenceNote] = React.useState('');
  const [purchaseRate, setPurchaseRate] = React.useState(0);
  const [sellingRate, setSellingRate] = React.useState(0);
  const [isActive, setIsActive] = React.useState(true);
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [saving, setSaving] = React.useState(false);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setLimestoneVariety('');
    setDescription('');
    setHsnCode('');
    setUnit('MT');
    setCustomUnitLabel('');
    setGstRateInput('');
    setGstRateVerified(false);
    setGstReferenceNote('');
    setPurchaseRate(0);
    setSellingRate(0);
    setIsActive(true);
    setErrors({});
    setModalOpen(true);
  };

  const openEdit = (product: Product) => {
    setEditing(product);
    setName(product.name);
    setLimestoneVariety(product.limestoneVariety);
    setDescription(product.description);
    setHsnCode(product.hsnCode);
    const knownUnits = new Set(['MT', 'KG', 'QTL', 'BAG', 'LOAD', 'CUSTOM']);
    setUnit(
      (knownUnits.has(product.unit) ? product.unit : 'CUSTOM') as
        | 'MT'
        | 'KG'
        | 'QTL'
        | 'BAG'
        | 'LOAD'
        | 'CUSTOM'
    );
    setCustomUnitLabel(product.customUnitLabel ?? (knownUnits.has(product.unit) ? '' : product.unit));
    setGstRateInput(product.gstRatePercent === null ? '' : String(product.gstRatePercent));
    setGstRateVerified(Boolean(product.gstRateVerified));
    setGstReferenceNote(product.gstReferenceNote ?? '');
    setPurchaseRate(product.purchaseRate);
    setSellingRate(product.sellingRate);
    setIsActive(product.isActive);
    setErrors({});
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});

    const parsedGst =
      gstRateInput.trim() === '' ? null : Number(gstRateInput.trim());

    if (parsedGst !== null && Number.isNaN(parsedGst)) {
      setErrors({ gstRatePercent: 'Enter a valid numeric GST rate % or leave blank.' });
      return;
    }

    const parsed = productSchema.safeParse({
      name,
      limestoneVariety,
      description,
      hsnCode,
      unit,
      customUnitLabel,
      gstRatePercent: parsedGst,
      gstRateVerified,
      gstReferenceNote,
      purchaseRate,
      sellingRate,
      isActive,
    });

    if (!parsed.success) {
      const map: Record<string, string> = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path.join('.');
        if (!map[key]) map[key] = issue.message;
      }
      setErrors(map);
      toast.error('Please review the highlighted product fields.');
      return;
    }

    setSaving(true);
    try {
      const now = new Date().toISOString();
      const uid = editing?.uid ?? createUid('prd');
      const record: Product = {
        ...(editing ?? {}),
        uid,
        createdAt: editing?.createdAt ?? now,
        updatedAt: now,
        ...parsed.data,
      };
      const expectedRevision = editing ? cloudRevisions[uid] : 0;
      if (expectedRevision === undefined) throw new Error('Product revision is unavailable. Refresh and retry.');
      const result = await saveCloudRecord('products', record, expectedRevision);
      setCloudRevisions((current) => ({ ...current, [uid]: result.revision }));
      setProducts((current) => [...(current ?? []).filter((item) => item.uid !== uid), record].sort((a, b) => a.name.localeCompare(b.name)));
      toast.success(editing ? 'Product updated in the cloud.' : 'Product added to the cloud.');
      setModalOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to save product to the cloud.');
      if (err instanceof Error && 'status' in err) void refreshProducts();
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (product: Product) => {
    const revision = cloudRevisions[product.uid];
    if (!revision) { toast.error('Product revision is unavailable. Refresh and retry.'); return; }
    const updated = { ...product, isActive: !product.isActive, updatedAt: new Date().toISOString() };
    try {
      const result = await saveCloudRecord('products', updated, revision);
      setCloudRevisions((current) => ({ ...current, [product.uid]: result.revision }));
      setProducts((current) => (current ?? []).map((item) => item.uid === product.uid ? updated : item));
      toast.success(updated.isActive ? `Activated ${product.name}.` : `Deactivated ${product.name}.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to update product status in the cloud.');
      void refreshProducts();
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const revision = cloudRevisions[deleteTarget.uid];
    if (!revision) { toast.error('Product revision is unavailable. Refresh and retry.'); return; }
    setDeleting(true);
    try {
      const [purchaseOrders, salesOrders, purchaseInvoices, salesInvoices] = await Promise.all([
        listAllCloudRecords<{ items?: Array<{ productUid: string }> }>('purchaseOrders'),
        listAllCloudRecords<{ items?: Array<{ productUid: string }> }>('salesOrders'),
        listAllCloudRecords<{ items?: Array<{ productUid: string }> }>('purchaseInvoices'),
        listAllCloudRecords<{ items?: Array<{ productUid: string }> }>('salesInvoices'),
      ]);
      const linked = [...purchaseOrders, ...salesOrders, ...purchaseInvoices, ...salesInvoices]
        .some((entry) => entry.record.items?.some((item) => item.productUid === deleteTarget.uid));
      if (linked) throw new Error(`Cannot delete "${deleteTarget.name}" because it is referenced in existing orders or invoices. Mark it inactive instead.`);
      await applyCloudBatch([{ action: 'delete', table: 'products', uid: deleteTarget.uid, expectedRevision: revision }]);
      setProducts((current) => (current ?? []).filter((item) => item.uid !== deleteTarget.uid));
      setCloudRevisions((current) => { const next = { ...current }; delete next[deleteTarget.uid]; return next; });
      toast.success(`Deleted ${deleteTarget.name} from the cloud.`);
      setDeleteTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Unable to delete product from the cloud.');
      void refreshProducts();
    } finally {
      setDeleting(false);
    }
  };

  const stats = React.useMemo(() => {
    const list = products ?? [];
    return {
      total: list.length,
      active: list.filter((p) => p.isActive).length,
      configuredTax: list.filter((p) => Boolean(p.hsnCode) && p.gstRatePercent !== null).length,
      missingTax: list.filter((p) => !p.hsnCode || p.gstRatePercent === null).length,
    };
  }, [products]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (products ?? []).filter((p) => {
      const isTaxIncomplete = !p.hsnCode || p.gstRatePercent === null;
      const matchesFilter =
        filter === 'all'
          ? true
          : filter === 'active'
            ? p.isActive
            : filter === 'inactive'
              ? !p.isActive
              : isTaxIncomplete;
      const matchesQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.limestoneVariety.toLowerCase().includes(q) ||
        p.hsnCode.toLowerCase().includes(q);
      return matchesFilter && matchesQuery;
    });
  }, [products, search, filter]);

  const unitSpread = sellingRate - purchaseRate;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">
            Masters · Configurable Limestone Products
          </p>
          <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
            Products &amp; HSN
          </h1>
          <p className="max-w-2xl text-sm text-muted-foreground">
            Configure limestone varieties, units (MT default, KG, or custom), purchase/selling rates,
            and authorized HSN codes &amp; GST rates.
          </p>
        </div>

        <div className="flex gap-2"><Button type="button" variant="outline" onClick={() => void refreshProducts()} disabled={loadingProducts} className="shrink-0"><RefreshCw className={`h-4 w-4 ${loadingProducts ? 'animate-spin' : ''}`} />Refresh</Button><Button type="button" onClick={openCreate} className="shrink-0">
          <Plus className="h-4 w-4" />
          Add Product
        </Button></div>
      </div>

      {/* Explicit tax configuration guidance */}
      <div className="flex items-start gap-2.5 rounded-md border border-border bg-card px-4 py-3 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
        <span>
          STONELEDGER never invents or hardcodes HSN codes or GST rates. Enter each product&apos;s
          exact HSN code and applicable GST percentage after confirming against authoritative CBIC /
          GST tariff references or your chartered accountant.
        </span>
      </div>

      {/* Summary metrics */}
      <Card>
        <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0">
          <div className="border-r border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Total products</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{stats.total}</div>
          </div>
          <div className="sm:border-r sm:border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Active items</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">{stats.active}</div>
          </div>
          <div className="border-r border-border px-5 py-3.5">
            <div className="text-xs text-muted-foreground">HSN &amp; GST set</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {stats.configuredTax}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Pending tax config</div>
            <div className="mt-1 font-mono text-xl font-semibold tabular-nums">
              {stats.missingTax}
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Product Catalog</CardTitle>
            <CardDescription>
              {loadingProducts ? 'Loading cloud catalog…' : `${filtered.length} of ${stats.total} cloud products shown`}
            </CardDescription>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <div className="inline-flex items-center gap-1 rounded-md bg-muted p-1 overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'active', label: 'Active' },
                  { id: 'inactive', label: 'Inactive' },
                  { id: 'incomplete_tax', label: 'Needs Tax Setup' },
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
              placeholder="Search product or HSN..."
              className="h-9 sm:w-52"
              aria-label="Search products"
            />
          </div>
        </CardHeader>

        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-5">Product / Variety</TableHead>
                <TableHead>HSN Code</TableHead>
                <TableHead>Unit</TableHead>
                <TableHead className="text-right">GST Rate</TableHead>
                <TableHead className="text-right">Purchase Rate</TableHead>
                <TableHead className="text-right">Selling Rate</TableHead>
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
                          ? 'No limestone products configured yet. Add your first product with your verified HSN code and GST rate.'
                          : 'No products match the current search or filter.'}
                      </p>
                      {stats.total === 0 && (
                        <Button type="button" size="sm" onClick={openCreate}>
                          <Plus className="h-4 w-4" />
                          Add First Product
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ) : (
                filtered.map((p) => (
                  <TableRow key={p.uid}>
                    <TableCell className="pl-5">
                      <div className="font-medium text-foreground">{p.name}</div>
                      {p.limestoneVariety && (
                        <div className="text-xs text-muted-foreground">{p.limestoneVariety}</div>
                      )}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-muted-foreground whitespace-nowrap">
                      {p.hsnCode || 'Not set'}
                    </TableCell>
                    <TableCell className="font-mono text-xs text-foreground whitespace-nowrap">
                      {getDisplayUnit(p)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      {p.gstRatePercent === null ? (
                        <span className="text-amber-700">Not set</span>
                      ) : (
                        <span>
                          {p.gstRatePercent}%{p.gstRateVerified ? '' : ' (unverified)'}
                        </span>
                      )}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      {formatINR(p.purchaseRate)}
                    </TableCell>
                    <TableCell className="text-right font-mono text-xs tabular-nums whitespace-nowrap">
                      {formatINR(p.sellingRate)}
                    </TableCell>
                    <TableCell className="text-xs font-medium whitespace-nowrap">
                      {p.isActive ? (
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
                          onClick={() => openEdit(p)}
                          title="Edit product"
                          aria-label={`Edit ${p.name}`}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8"
                          onClick={() => void handleToggleActive(p)}
                          title={p.isActive ? 'Mark inactive' : 'Mark active'}
                          aria-label={p.isActive ? `Deactivate ${p.name}` : `Activate ${p.name}`}
                        >
                          <Power className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-destructive hover:text-destructive"
                          onClick={() => setDeleteTarget(p)}
                          title="Delete product"
                          aria-label={`Delete ${p.name}`}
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
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? 'Edit Product' : 'Add Product'}</DialogTitle>
            <DialogDescription>
              Leave HSN or GST rate blank until verified from authoritative GST references.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={handleSave} className="space-y-5">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="prd-name">Product name *</Label>
                <Input
                  id="prd-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Poultry Feed Grade Limestone Grit"
                />
                {errors.name && <p className="text-xs text-destructive">{errors.name}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prd-variety">Limestone variety / grade</Label>
                <Input
                  id="prd-variety"
                  value={limestoneVariety}
                  onChange={(e) => setLimestoneVariety(e.target.value)}
                  placeholder="e.g. Coarse Grit, Fine Powder"
                />
              </div>

              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="prd-desc">Description (shown on invoices)</Label>
                <Textarea
                  id="prd-desc"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional specification or mesh size"
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prd-unit">Quantity unit *</Label>
                <SelectNative
                  id="prd-unit"
                  value={unit}
                  onChange={(e) =>
                    setUnit(
                      e.target.value as 'MT' | 'KG' | 'QTL' | 'BAG' | 'LOAD' | 'CUSTOM'
                    )
                  }
                >
                  {UNIT_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </SelectNative>
              </div>

              {unit === 'CUSTOM' && (
                <div className="space-y-1.5">
                  <Label htmlFor="prd-customUnit">Custom unit label *</Label>
                  <Input
                    id="prd-customUnit"
                    value={customUnitLabel}
                    onChange={(e) => setCustomUnitLabel(e.target.value)}
                    placeholder="e.g. CFT, Drum"
                  />
                  {errors.customUnitLabel && (
                    <p className="text-xs text-destructive">{errors.customUnitLabel}</p>
                  )}
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="prd-hsn">HSN code (4, 6, or 8 digits)</Label>
                <Input
                  id="prd-hsn"
                  value={hsnCode}
                  maxLength={8}
                  inputMode="numeric"
                  onChange={(e) => setHsnCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="Enter verified HSN code"
                  className="font-mono tabular-nums"
                />
                {errors.hsnCode && <p className="text-xs text-destructive">{errors.hsnCode}</p>}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prd-gst">Applicable GST rate (%)</Label>
                <Input
                  id="prd-gst"
                  type="number"
                  min={0}
                  max={40}
                  step="0.01"
                  value={gstRateInput}
                  onChange={(e) => setGstRateInput(e.target.value)}
                  placeholder="Leave blank if unverified"
                  className="font-mono tabular-nums"
                />
                {errors.gstRatePercent && (
                  <p className="text-xs text-destructive">{errors.gstRatePercent}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prd-purchaseRate">Default purchase rate (₹ ex-GST)</Label>
                <NumberInput
                  id="prd-purchaseRate"
                  min={0}
                  blankWhenZero
                  value={purchaseRate}
                  onValueChange={(val) => setPurchaseRate(val ?? 0)}
                  className="font-mono tabular-nums"
                />
                {errors.purchaseRate && (
                  <p className="text-xs text-destructive">{errors.purchaseRate}</p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="prd-sellingRate">Default selling rate (₹ ex-GST)</Label>
                <NumberInput
                  id="prd-sellingRate"
                  min={0}
                  blankWhenZero
                  value={sellingRate}
                  onValueChange={(val) => setSellingRate(val ?? 0)}
                  className="font-mono tabular-nums"
                />
                {errors.sellingRate && (
                  <p className="text-xs text-destructive">{errors.sellingRate}</p>
                )}
              </div>
            </div>

            <div className="flex items-center justify-between border-y border-border py-2.5 text-xs">
              <span className="text-muted-foreground">
                Gross rate spread per {unit === 'CUSTOM' ? customUnitLabel || 'unit' : unit}{' '}
                (before freight &amp; expenses, ex-GST)
              </span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  unitSpread < 0 ? 'text-destructive' : 'text-navy-900'
                }`}
              >
                {formatINR(unitSpread)}
              </span>
            </div>

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="prd-gstRef">HSN / GST reference note (optional)</Label>
                <Input
                  id="prd-gstRef"
                  value={gstReferenceNote}
                  onChange={(e) => setGstReferenceNote(e.target.value)}
                  placeholder="e.g. Verified against CBIC notification / CA memo date"
                />
              </div>

              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={gstRateVerified}
                  onChange={(e) => setGstRateVerified(e.target.checked)}
                  className="h-4 w-4 rounded border-input accent-primary"
                />
                I have verified this HSN code and GST rate against authoritative GST references
              </label>

              <label className="flex items-center gap-2 text-sm cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4 rounded border-input accent-primary"
                />
                Product is active for new purchase and sales orders
              </label>
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving...' : editing ? 'Update Product' : 'Save Product'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete Product"
        description={`Delete "${deleteTarget?.name ?? ''}"? Products referenced in orders or invoices cannot be deleted.`}
        confirmLabel="Delete"
        destructive
        busy={deleting}
        onConfirm={handleConfirmDelete}
      />
    </div>
  );
}
