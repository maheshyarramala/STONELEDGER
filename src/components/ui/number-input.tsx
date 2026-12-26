import * as React from 'react';
import { Input } from '@/src/components/ui/input';

export interface NumberInputProps
  extends Omit<React.ComponentProps<typeof Input>, 'type' | 'value' | 'onChange' | 'min' | 'max' | 'step'> {
  /** Controlled numeric value (null/undefined displays as empty with placeholder). */
  value: number | null | undefined;
  /** Called with the parsed number, or `null` when the field is cleared. */
  onValueChange: (value: number | null) => void;
  /** Optional minimum enforced only on blur clamping (never blocks typing). */
  min?: number;
  /** Optional maximum enforced only on blur clamping (never blocks typing). */
  max?: number;
  /** If true, only integer digits are accepted (uses numeric mobile keypad). */
  integer?: boolean;
  /** If true, allows a leading minus sign. */
  allowNegative?: boolean;
  /** Show empty input instead of "0" when the external value is 0 (great for optional discounts/terms). */
  blankWhenZero?: boolean;
  /** Retained for drop-in ergonomics; ignored for inputMode="decimal". */
  step?: string | number;
}

function formatExternal(
  val: number | null | undefined,
  blankWhenZero: boolean
): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return '';
  if (blankWhenZero && val === 0) return '';
  return String(val);
}

/**
 * Controlled numeric input that solves the React "stuck zero" / "050" bug:
 * - Users can freely clear the field to empty (`""`) without snapping back to `0`.
 * - Typing digits after a leading `0` (e.g. `050`) automatically normalizes to `50`,
 *   while preserving valid decimals like `0.5` and `0.00`.
 * - Uses `type="text"` + `inputMode="decimal" | "numeric"` so mobile numeric keypads
 *   open properly and mouse-wheel scrolling never mutates invoice/order amounts.
 */
export const NumberInput = React.forwardRef<HTMLInputElement, NumberInputProps>(
  (
    {
      value,
      onValueChange,
      min,
      max,
      integer = false,
      allowNegative = false,
      blankWhenZero = false,
      placeholder = '0',
      className,
      onFocus,
      onBlur,
      step: _step,
      ...rest
    },
    ref
  ) => {
    const [focused, setFocused] = React.useState(false);
    const [draft, setDraft] = React.useState<string>(() =>
      formatExternal(value, blankWhenZero)
    );

    // Sync from parent when unfocused OR when parent changed value programmatically
    // (e.g. selecting a product auto-fills rate/GST, or loading a Sales Order).
    React.useEffect(() => {
      if (!focused) {
        setDraft(formatExternal(value, blankWhenZero));
        return;
      }
      const parsedDraft =
        draft === '' || draft === '-' || draft === '.' || draft === '-.'
          ? null
          : Number(draft);
      const externalNorm =
        value === null || value === undefined || !Number.isFinite(value)
          ? null
          : value;
      // Don't overwrite the user's live typing if draft already represents the same value
      // (including e.g. draft="" with parent storing 0 via `next ?? 0`).
      if (parsedDraft === externalNorm) return;
      if (parsedDraft === null && externalNorm === 0) return;
      setDraft(formatExternal(value, blankWhenZero));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [value, focused, blankWhenZero]);

    const sanitize = (raw: string): string | null => {
      const cleaned = raw.trim();
      if (cleaned === '') return '';

      const pattern = integer
        ? allowNegative
          ? /^-?\d*$/
          : /^\d*$/
        : allowNegative
          ? /^-?\d*\.?\d*$/
          : /^\d*\.?\d*$/;

      if (!pattern.test(cleaned)) return null;

      // Strip redundant leading zeros before digits (e.g., "050" -> "50", "-05" -> "-5")
      // while keeping "0", "0.", "0.5", "-0", "-0." untouched.
      if (cleaned.startsWith('-0') && cleaned.length > 2 && cleaned[2] !== '.') {
        return '-' + cleaned.slice(2).replace(/^0+(?=\d)/, '');
      }
      if (cleaned.startsWith('0') && cleaned.length > 1 && cleaned[1] !== '.') {
        return cleaned.replace(/^0+(?=\d)/, '');
      }
      return cleaned;
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const next = sanitize(e.target.value);
      if (next === null) return;
      setDraft(next);

      if (next === '' || next === '-' || next === '.' || next === '-.') {
        onValueChange(null);
        return;
      }
      const num = Number(next);
      if (Number.isFinite(num)) {
        onValueChange(num);
      }
    };

    const handleFocus = (e: React.FocusEvent<HTMLInputElement>) => {
      setFocused(true);
      onFocus?.(e);
    };

    const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
      setFocused(false);
      if (draft === '' || draft === '-' || draft === '.' || draft === '-.') {
        setDraft(blankWhenZero ? '' : formatExternal(value, blankWhenZero));
        onValueChange(null);
      } else {
        let num = Number(draft);
        if (Number.isFinite(num)) {
          if (typeof min === 'number' && num < min) num = min;
          if (typeof max === 'number' && num > max) num = max;
          setDraft(blankWhenZero && num === 0 ? '' : String(num));
          if (num !== value) onValueChange(num);
        }
      }
      onBlur?.(e);
    };

    return (
      <Input
        ref={ref}
        type="text"
        inputMode={integer ? 'numeric' : 'decimal'}
        autoComplete="off"
        placeholder={placeholder}
        value={draft}
        onChange={handleChange}
        onFocus={handleFocus}
        onBlur={handleBlur}
        className={className}
        {...rest}
      />
    );
  }
);
NumberInput.displayName = 'NumberInput';
