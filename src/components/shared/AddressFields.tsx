import { INDIAN_STATES } from '@/src/db/indianStates';
import type { AddressBlock } from '@/src/db/types';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { SelectNative } from '@/src/components/ui/select-native';

interface AddressFieldsProps {
  idPrefix: string;
  value: AddressBlock;
  onChange: (next: AddressBlock) => void;
  errors?: Partial<Record<keyof AddressBlock, string>>;
  pinRequired?: boolean;
}

export function AddressFields({
  idPrefix,
  value,
  onChange,
  errors,
  pinRequired = false,
}: AddressFieldsProps) {
  const handleStateChange = (stateCode: string) => {
    const matched = INDIAN_STATES.find((s) => s.code === stateCode);
    onChange({
      ...value,
      stateCode,
      state: matched?.name ?? value.state,
    });
  };

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <div className="space-y-1.5 sm:col-span-2 lg:col-span-3">
        <Label htmlFor={`${idPrefix}-line1`}>Address line 1 *</Label>
        <Input
          id={`${idPrefix}-line1`}
          value={value.line1}
          onChange={(e) => onChange({ ...value, line1: e.target.value })}
          placeholder="Door no., street, industrial area / village"
        />
        {errors?.line1 && <p className="text-xs text-destructive">{errors.line1}</p>}
      </div>

      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor={`${idPrefix}-line2`}>Address line 2 / Landmark</Label>
        <Input
          id={`${idPrefix}-line2`}
          value={value.line2 ?? ''}
          onChange={(e) => onChange({ ...value, line2: e.target.value })}
          placeholder="Optional area or highway landmark"
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-city`}>City / Town *</Label>
        <Input
          id={`${idPrefix}-city`}
          value={value.city}
          onChange={(e) => onChange({ ...value, city: e.target.value })}
          placeholder="e.g. Guntur, Kurnool, Hyderabad"
        />
        {errors?.city && <p className="text-xs text-destructive">{errors.city}</p>}
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-district`}>District</Label>
        <Input
          id={`${idPrefix}-district`}
          value={value.district ?? ''}
          onChange={(e) => onChange({ ...value, district: e.target.value })}
          placeholder="Optional district"
        />
      </div>

      <div className="space-y-1.5">
        <Label htmlFor={`${idPrefix}-state`}>State / UT *</Label>
        <SelectNative
          id={`${idPrefix}-state`}
          value={value.stateCode}
          onChange={(e) => handleStateChange(e.target.value)}
        >
          {INDIAN_STATES.map((st) => (
            <option key={st.code} value={st.code}>
              {st.name} ({st.code})
            </option>
          ))}
        </SelectNative>
        {errors?.state && <p className="text-xs text-destructive">{errors.state}</p>}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-stateCode`}>State code</Label>
          <Input
            id={`${idPrefix}-stateCode`}
            value={value.stateCode}
            readOnly
            className="bg-muted font-mono tabular-nums"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${idPrefix}-pinCode`}>PIN code{pinRequired ? ' *' : ''}</Label>
          <Input
            id={`${idPrefix}-pinCode`}
            value={value.pinCode}
            maxLength={6}
            inputMode="numeric"
            onChange={(e) => onChange({ ...value, pinCode: e.target.value.replace(/\D/g, '') })}
            placeholder="500001"
            className="font-mono tabular-nums"
          />
        </div>
        {errors?.pinCode && (
          <p className="col-span-2 text-xs text-destructive">{errors.pinCode}</p>
        )}
      </div>
    </div>
  );
}
