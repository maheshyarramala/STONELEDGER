import { describe, expect, it } from 'vitest';
import {
  formatDateIN,
  formatDocumentNumber,
  formatINR,
  formatQuantity,
  getFinancialYear,
  isValidGSTINFormat,
  isValidVehicleNumberFormat,
} from '../format';

describe('format utilities', () => {
  it('formats INR currency using Indian numbering system', () => {
    expect(formatINR(124500)).toBe('₹1,24,500.00');
    expect(formatINR(12500000, { decimals: false })).toBe('₹1,25,00,000');
    expect(formatINR(0)).toBe('₹0.00');
  });

  it('formats limestone quantities with units', () => {
    expect(formatQuantity(24.5, 'MT')).toBe('24.5 MT');
    expect(formatQuantity(1250, 'KG')).toBe('1,250 KG');
  });

  it('computes Indian financial year accurately around March/April boundary', () => {
    expect(getFinancialYear('2026-03-31')).toBe('2025-26');
    expect(getFinancialYear('2026-04-01')).toBe('2026-27');
    expect(getFinancialYear('2027-01-15')).toBe('2026-27');
  });

  it('formats ISO dates in Indian formats', () => {
    expect(formatDateIN('2026-12-25', 'DD/MM/YYYY')).toBe('25/12/2026');
    expect(formatDateIN('2026-12-25', 'DD MMM YYYY')).toBe('25 Dec 2026');
    expect(formatDateIN('')).toBe('—');
  });

  it('formats FY-scoped consecutive document numbers', () => {
    expect(
      formatDocumentNumber({
        prefix: 'sl-inv',
        financialYear: '2026-27',
        sequence: 7,
        padding: 4,
      })
    ).toBe('SL-INV/2026-27/0007');

    expect(
      formatDocumentNumber({
        prefix: 'INV',
        financialYear: '2026-27',
        sequence: 12,
        padding: 3,
        includeFY: false,
        separator: '-',
      })
    ).toBe('INV-012');
  });

  it('validates GSTIN and Indian vehicle registration formats structurally', () => {
    expect(isValidGSTINFormat('37AABCU9603R1ZM')).toBe(true);
    expect(isValidGSTINFormat('INVALID123')).toBe(false);
    expect(isValidVehicleNumberFormat('AP 39 AB 1234')).toBe(true);
    expect(isValidVehicleNumberFormat('TS07UC4567')).toBe(true);
    expect(isValidVehicleNumberFormat('BAD')).toBe(false);
  });
});
