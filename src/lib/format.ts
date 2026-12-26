export type QuantityUnit = 'MT' | 'KG' | 'QTL' | 'BAG' | 'LOAD' | 'CUSTOM';
export type DateDisplayFormat = 'DD/MM/YYYY' | 'DD MMM YYYY';

const inrFormatterWithDecimals = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const inrFormatterWhole = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

const qtyFormatter = new Intl.NumberFormat('en-IN', {
  minimumFractionDigits: 0,
  maximumFractionDigits: 3,
});

export function formatINR(amount: number, options?: { decimals?: boolean }): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return options?.decimals === false
    ? inrFormatterWhole.format(Math.round(safe))
    : inrFormatterWithDecimals.format(safe);
}

export function formatQuantity(value: number, unit: string = 'MT'): string {
  const safe = Number.isFinite(value) ? value : 0;
  return `${qtyFormatter.format(safe)} ${unit}`;
}

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function roundWeight(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

/**
 * Computes Indian Financial Year string (1 April to 31 March).
 * Example: 2026-04-01 -> "2026-27", 2026-03-31 -> "2025-26".
 */
export function getFinancialYear(input: Date | string = new Date()): string {
  const date = typeof input === 'string' ? parseISODateLocal(input) : input;
  const year = date.getFullYear();
  const month = date.getMonth(); // 0 = Jan, 3 = Apr
  const startYear = month >= 3 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endYearShort}`;
}

export function getTodayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseISODateLocal(isoDate: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (match) {
    return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  }
  const fallback = new Date(isoDate);
  return Number.isNaN(fallback.getTime()) ? new Date() : fallback;
}

const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export function formatDateIN(isoDate: string | undefined | null, format: DateDisplayFormat = 'DD/MM/YYYY'): string {
  if (!isoDate) return '—';
  const date = parseISODateLocal(isoDate);
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  if (format === 'DD MMM YYYY') {
    return `${dd} ${MONTHS_SHORT[date.getMonth()]} ${yyyy}`;
  }
  return `${dd}/${mm}/${yyyy}`;
}

export function formatDateTimeIN(isoDateTime: string | undefined | null): string {
  if (!isoDateTime) return '—';
  const date = new Date(isoDateTime);
  if (Number.isNaN(date.getTime())) return '—';
  const dd = String(date.getDate()).padStart(2, '0');
  const mon = MONTHS_SHORT[date.getMonth()];
  const yyyy = date.getFullYear();
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  return `${dd} ${mon} ${yyyy}, ${hh}:${min}`;
}

export function formatDocumentNumber(params: {
  prefix: string;
  financialYear: string;
  sequence: number;
  padding?: number;
  includeFY?: boolean;
  separator?: string;
}): string {
  const sep = params.separator ?? '/';
  const pad = Math.max(1, params.padding ?? 4);
  const seqStr = String(params.sequence).padStart(pad, '0');
  const cleanPrefix = params.prefix.trim().toUpperCase();
  if (params.includeFY === false) {
    return `${cleanPrefix}${sep}${seqStr}`;
  }
  return `${cleanPrefix}${sep}${params.financialYear}${sep}${seqStr}`;
}

/**
 * Validates Indian GSTIN structural format (15 alphanumeric characters).
 * Note: Does not verify live registration with the GST portal.
 */
export function isValidGSTINFormat(gstin: string): boolean {
  const cleaned = gstin.trim().toUpperCase();
  if (!cleaned) return false;
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(cleaned);
}

/**
 * Validates basic Indian motor vehicle registration number format.
 */
export function isValidVehicleNumberFormat(regNo: string): boolean {
  const cleaned = regNo.replace(/[\s-]/g, '').toUpperCase();
  if (!cleaned) return false;
  return /^[A-Z]{2}[0-9]{1,2}[A-Z]{0,3}[0-9]{4}$/.test(cleaned);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}
