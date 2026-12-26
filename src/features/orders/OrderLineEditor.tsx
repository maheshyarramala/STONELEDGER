import { Plus, Trash2 } from 'lucide-react';
import { createUid } from '@/src/db/database';
import type { Product } from '@/src/db/types';
import { formatINR } from '@/src/lib/format';
import { isWeightUnit } from '@/src/lib/quantity';
import type { PricingLineInput } from '@/src/lib/pricing';
import { UNIT_OPTIONS } from '@/src/lib/validation';
import { SearchableSelect } from '@/src/components/shared/SearchableSelect';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/input';
import { NumberInput } from '@/src/components/ui/number-input';
import { Label } from '@/src/components/ui/label';
import { SelectNative } from '@/src/components/ui/select-native';

interface OrderLineEditorProps {
  lines: PricingLineInput[];
  products: Product[];
  mode: 'purchase' | 'sales';
  onChange: (lines: PricingLineInput[]) => void;
}

export function createEmptyLine(): PricingLineInput {
  return {
    id: createUid('ln'),
    productUid: '',
    productName: '',
    description: '',
    hsnCode: '',
    unit: 'MT',
    unitConversionFactorToMT: null,
    quantity: 0,
    rate: 0,
    discountPercent: 0,
    discountAmount: 0,
    gstRatePercent: 0,
  };
}

export function OrderLineEditor({ lines, products, mode, onChange }: OrderLineEditorProps) {
  const productOptions = products
    .filter((p) => p.isActive)
    .map((p) => ({
      value: p.uid,
      label: p.name,
      sublabel: [
        p.limestoneVariety,
        p.hsnCode ? `HSN ${p.hsnCode}` : 'HSN unset',
        p.gstRatePercent !== null ? `GST ${p.gstRatePercent}%` : 'GST unset',
      ]
        .filter(Boolean)
        .join(' · '),
    }));

  const updateLine = (id: string, patch: Partial<PricingLineInput>) => {
    onChange(lines.map((ln) => (ln.id === id ? { ...ln, ...patch } : ln)));
  };

  const handleSelectProduct = (lineId: string, productUid: string) => {
    const product = products.find((p) => p.uid === productUid);
    if (!product) return;
    const defaultRate = mode === 'purchase' ? product.purchaseRate : product.sellingRate;
    updateLine(lineId, {
      productUid: product.uid,
      productName: product.name,
      description: product.description,
      hsnCode: product.hsnCode,
      unit: product.unit,
      customUnitLabel: product.customUnitLabel,
      rate: defaultRate,
      masterRateSnapshot: defaultRate,
      gstRatePercent: product.gstRatePercent ?? 0,
    });
  };

  const removeLine = (id: string) => {
    if (lines.length <= 1) return;
    onChange(lines.filter((ln) => ln.id !== id));
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h4 className="font-display text-sm font-semibold text-navy-900">
            Product Lines ({lines.length})
          </h4>
          <p className="text-xs text-muted-foreground">
            Rate overrides apply only to this order and never alter saved product master rates.
          </p>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => onChange([...lines, createEmptyLine()])}
        >
          <Plus className="h-3.5 w-3.5" />
          Add Product Line
        </Button>
      </div>

      <div className="space-y-3">
        {lines.map((line, idx) => {
          const isWeight = isWeightUnit(line.unit);
          const rateOverridden =
            typeof line.masterRateSnapshot === 'number' &&
            line.masterRateSnapshot !== line.rate;
          const gross = Math.max(0, line.quantity * line.rate);
          const disc =
            (line.discountPercent ?? 0) > 0
              ? (gross * (line.discountPercent ?? 0)) / 100
              : Math.max(0, line.discountAmount ?? 0);
          const taxable = Math.max(0, gross - Math.min(gross, disc));

          return (
            <div
              key={line.id}
              className="rounded-md border border-border bg-muted/20 p-4 space-y-3"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs font-medium text-navy-900">
                  Line {idx + 1}
                  {line.hsnCode ? ` · HSN ${line.hsnCode}` : ''}
                  {rateOverridden ? ' · Custom rate override' : ''}
                </div>
                {lines.length > 1 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-xs text-destructive hover:text-destructive"
                    onClick={() => removeLine(line.id)}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </Button>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
                <div className="space-y-1 sm:col-span-2 lg:col-span-2">
                  <Label htmlFor={`ln-prod-${line.id}`}>Limestone product *</Label>
                  <SearchableSelect
                    id={`ln-prod-${line.id}`}
                    value={line.productUid}
                    onChange={(val) => handleSelectProduct(line.id, val)}
                    options={productOptions}
                    placeholder="Select product..."
                    emptyText="No active products. Add one in Products & HSN."
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor={`ln-qty-${line.id}`}>Quantity *</Label>
                  <NumberInput
                    id={`ln-qty-${line.id}`}
                    min={0}
                    blankWhenZero
                    value={line.quantity}
                    onValueChange={(val) => updateLine(line.id, { quantity: val ?? 0 })}
                    placeholder="0.000"
                    className="font-mono tabular-nums"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor={`ln-unit-${line.id}`}>Unit</Label>
                  <SelectNative
                    id={`ln-unit-${line.id}`}
                    value={line.unit}
                    onChange={(e) =>
                      updateLine(line.id, {
                        unit: e.target.value,
                        unitConversionFactorToMT: isWeightUnit(e.target.value)
                          ? null
                          : line.unitConversionFactorToMT ?? null,
                      })
                    }
                  >
                    {UNIT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.value}
                      </option>
                    ))}
                  </SelectNative>
                </div>

                <div className="space-y-1">
                  <Label htmlFor={`ln-rate-${line.id}`}>
                    {mode === 'purchase' ? 'Purchase rate (₹)' : 'Selling rate (₹)'}
                  </Label>
                  <NumberInput
                    id={`ln-rate-${line.id}`}
                    min={0}
                    blankWhenZero
                    value={line.rate}
                    onValueChange={(val) => updateLine(line.id, { rate: val ?? 0 })}
                    placeholder="0.00"
                    className="font-mono tabular-nums"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor={`ln-gst-${line.id}`}>GST %</Label>
                  <NumberInput
                    id={`ln-gst-${line.id}`}
                    min={0}
                    max={40}
                    value={line.gstRatePercent}
                    onValueChange={(val) => updateLine(line.id, { gstRatePercent: val ?? 0 })}
                    className="font-mono tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 items-end">
                <div className="space-y-1">
                  <Label htmlFor={`ln-discPct-${line.id}`}>Line discount (%)</Label>
                  <NumberInput
                    id={`ln-discPct-${line.id}`}
                    min={0}
                    max={100}
                    blankWhenZero
                    value={line.discountPercent ?? 0}
                    onValueChange={(val) =>
                      updateLine(line.id, {
                        discountPercent: val ?? 0,
                        discountAmount: 0,
                      })
                    }
                    placeholder="0"
                    className="font-mono tabular-nums"
                  />
                </div>

                <div className="space-y-1">
                  <Label htmlFor={`ln-discAmt-${line.id}`}>Or fixed discount (₹)</Label>
                  <NumberInput
                    id={`ln-discAmt-${line.id}`}
                    min={0}
                    blankWhenZero
                    disabled={(line.discountPercent ?? 0) > 0}
                    value={(line.discountPercent ?? 0) > 0 ? 0 : line.discountAmount ?? 0}
                    onValueChange={(val) => updateLine(line.id, { discountAmount: val ?? 0 })}
                    placeholder="0.00"
                    className="font-mono tabular-nums"
                  />
                </div>

                {!isWeight && (
                  <div className="space-y-1">
                    <Label htmlFor={`ln-factor-${line.id}`}>MT per {line.unit} (optional)</Label>
                    <NumberInput
                      id={`ln-factor-${line.id}`}
                      min={0}
                      value={line.unitConversionFactorToMT ?? null}
                      onValueChange={(val) =>
                        updateLine(line.id, { unitConversionFactorToMT: val })
                      }
                      placeholder="Leave blank if N/A"
                      className="font-mono tabular-nums"
                    />
                  </div>
                )}

                <div className="text-right text-xs text-muted-foreground sm:ml-auto">
                  <div>Line taxable (pre order disc.)</div>
                  <div className="font-mono text-sm font-semibold text-navy-900 tabular-nums">
                    {formatINR(taxable)}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
