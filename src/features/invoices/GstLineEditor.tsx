import { Plus, Trash2 } from 'lucide-react';
import { createUid } from '@/src/db/database';
import type { Product } from '@/src/db/types';
import type { GstLineInput } from '@/src/lib/gst';
import { UNIT_OPTIONS } from '@/src/lib/validation';
import { SearchableSelect } from '@/src/components/shared/SearchableSelect';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { NumberInput } from '@/src/components/ui/number-input';
import { SelectNative } from '@/src/components/ui/select-native';

interface GstLineEditorProps {
  lines: GstLineInput[];
  onChange: (next: GstLineInput[]) => void;
  products: Product[];
  rateMode: 'selling' | 'purchase';
  disabled?: boolean;
  allowAdd?: boolean;
  maxQtyByLineId?: Record<string, number>;
}

export function GstLineEditor({
  lines,
  onChange,
  products,
  rateMode,
  disabled = false,
  allowAdd = true,
  maxQtyByLineId,
}: GstLineEditorProps) {
  const productOptions = products.map((p) => ({
    value: p.uid,
    label: p.name,
    sublabel: `HSN: ${p.hsnCode || 'Unset'} | GST: ${
      p.gstRatePercent !== null ? `${p.gstRatePercent}%` : 'Unset'
    } | Rate: Rs.${rateMode === 'selling' ? p.sellingRate : p.purchaseRate}`,
  }));

  const addLine = () => {
    onChange([
      ...lines,
      {
        id: createUid('li'),
        productUid: '',
        productName: '',
        description: '',
        hsnCode: '',
        unit: 'MT',
        quantity: 0,
        rate: 0,
        discountPercent: 0,
        discountAmount: 0,
        gstRatePercent: null, // NEVER invent a GST rate
      },
    ]);
  };

  const updateLine = (index: number, patch: Partial<GstLineInput>) => {
    const next = lines.map((line, i) => (i === index ? { ...line, ...patch } : line));
    onChange(next);
  };

  const handleSelectProduct = (index: number, productUid: string) => {
    const prod = products.find((p) => p.uid === productUid);
    if (!prod) return;
    updateLine(index, {
      productUid: prod.uid,
      productName: prod.name,
      description: prod.description || '',
      hsnCode: prod.hsnCode || '',
      unit: prod.unit || 'MT',
      customUnitLabel: prod.customUnitLabel,
      rate: rateMode === 'selling' ? prod.sellingRate : prod.purchaseRate,
      gstRatePercent: prod.gstRatePercent, // Keeps null if unconfigured!
    });
  };

  const removeLine = (index: number) => {
    onChange(lines.filter((_, i) => i !== index));
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Line Items ({lines.length})
        </span>
        {allowAdd && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={addLine}
            disabled={disabled}
          >
            <Plus className="h-3.5 w-3.5" />
            Add Line Item
          </Button>
        )}
      </div>

      {lines.length === 0 ? (
        <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
          No line items added yet. Click &ldquo;Add Line Item&rdquo; or load lines from an order.
        </div>
      ) : (
        <div className="space-y-3">
          {lines.map((line, idx) => {
            const maxQty =
              line.sourceOrderLineId && maxQtyByLineId
                ? maxQtyByLineId[line.sourceOrderLineId]
                : undefined;
            const gstMissing =
              line.gstRatePercent === null ||
              line.gstRatePercent === undefined ||
              !Number.isFinite(line.gstRatePercent);

            return (
              <div
                key={line.id}
                className="rounded-md border border-border bg-muted/20 p-3 space-y-2.5"
              >
                <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
                  <div className="md:col-span-4 space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Product (Master)
                    </label>
                    <SearchableSelect
                      value={line.productUid}
                      onChange={(val) => handleSelectProduct(idx, val)}
                      options={productOptions}
                      placeholder="Select product..."
                      disabled={disabled || Boolean(line.sourceOrderLineId)}
                    />
                  </div>
                  <div className="md:col-span-4 space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Item Name / Description
                    </label>
                    <Input
                      value={line.productName}
                      onChange={(e) => updateLine(idx, { productName: e.target.value })}
                      placeholder="Product description"
                      disabled={disabled}
                    />
                  </div>
                  <div className="md:col-span-2 space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      HSN / SAC
                    </label>
                    <Input
                      value={line.hsnCode ?? ''}
                      onChange={(e) => updateLine(idx, { hsnCode: e.target.value.replace(/\D/g, '') })}
                      placeholder="Unset"
                      maxLength={8}
                      className="font-mono"
                      disabled={disabled}
                    />
                  </div>
                  <div className="md:col-span-2 space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">Unit</label>
                    <div className="flex items-center gap-1.5">
                      <SelectNative
                        value={line.unit}
                        onChange={(e) => updateLine(idx, { unit: e.target.value })}
                        disabled={disabled}
                      >
                        {UNIT_OPTIONS.map((u) => (
                          <option key={u.value} value={u.value}>
                            {u.value}
                          </option>
                        ))}
                      </SelectNative>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="shrink-0 text-muted-foreground hover:text-destructive"
                        onClick={() => removeLine(idx)}
                        disabled={disabled || lines.length <= 1}
                        aria-label="Remove line"
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Quantity{maxQty !== undefined ? ` (Max ${maxQty})` : ''}
                    </label>
                    <NumberInput
                      min={0}
                      blankWhenZero
                      value={Number.isFinite(line.quantity) ? line.quantity : null}
                      onValueChange={(val) => updateLine(idx, { quantity: val ?? 0 })}
                      className="font-mono tabular-nums"
                      disabled={disabled}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Rate (Rs.)
                    </label>
                    <NumberInput
                      min={0}
                      blankWhenZero
                      value={Number.isFinite(line.rate) ? line.rate : null}
                      onValueChange={(val) => updateLine(idx, { rate: val ?? 0 })}
                      className="font-mono tabular-nums"
                      disabled={disabled}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Line Disc %
                    </label>
                    <NumberInput
                      min={0}
                      max={100}
                      blankWhenZero
                      value={line.discountPercent ?? 0}
                      onValueChange={(val) =>
                        updateLine(idx, {
                          discountPercent: val ?? 0,
                          discountAmount: 0,
                        })
                      }
                      className="font-mono tabular-nums"
                      disabled={disabled}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      Fixed Disc (Rs.)
                    </label>
                    <NumberInput
                      min={0}
                      blankWhenZero
                      value={line.discountAmount ?? 0}
                      onValueChange={(val) =>
                        updateLine(idx, {
                          discountAmount: val ?? 0,
                          discountPercent: 0,
                        })
                      }
                      className="font-mono tabular-nums"
                      disabled={disabled}
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] font-medium text-muted-foreground">
                      GST Rate % {gstMissing ? '(Required)' : ''}
                    </label>
                    <NumberInput
                      min={0}
                      max={40}
                      placeholder="Unset"
                      value={
                        line.gstRatePercent === null || line.gstRatePercent === undefined
                          ? null
                          : line.gstRatePercent
                      }
                      onValueChange={(val) => updateLine(idx, { gstRatePercent: val })}
                      className={`font-mono tabular-nums ${
                        gstMissing ? 'border-amber-500 bg-amber-50/50' : ''
                      }`}
                      disabled={disabled}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
