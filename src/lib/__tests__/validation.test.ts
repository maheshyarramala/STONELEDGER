import { describe, expect, it } from 'vitest';
import {
  businessProfileSchema,
  customerSchema,
  extractPANFromGSTIN,
  extractStateCodeFromGSTIN,
  isValidHSNFormat,
  isValidIFSCFormat,
  isValidPANFormat,
  isValidPinCode,
  productSchema,
  supplierSchema,
} from '../validation';

describe('Bundle 2 validation schemas', () => {
  it('validates PAN, IFSC, PIN, HSN, and GSTIN extraction helpers', () => {
    expect(isValidPANFormat('AABCU9603R')).toBe(true);
    expect(isValidPANFormat('INVALID')).toBe(false);
    expect(isValidIFSCFormat('SBIN0001234')).toBe(true);
    expect(isValidIFSCFormat('SBIN1001234')).toBe(false);
    expect(isValidPinCode('522001')).toBe(true);
    expect(isValidPinCode('022001')).toBe(false);
    expect(isValidHSNFormat('2521')).toBe(true);
    expect(isValidHSNFormat('25210010')).toBe(true);
    expect(isValidHSNFormat('25')).toBe(false);
    expect(extractStateCodeFromGSTIN('37AABCU9603R1ZM')).toBe('37');
    expect(extractPANFromGSTIN('37AABCU9603R1ZM')).toBe('AABCU9603R');
  });

  it('rejects mismatched GSTIN state code and PAN in Business Profile schema', () => {
    const base = {
      legalName: 'Sri Lakshmi Minerals',
      tradeName: 'Sri Lakshmi Minerals',
      gstRegistrationType: 'regular' as const,
      gstin: '37AABCU9603R1ZM',
      pan: 'AABCU9603R',
      address: {
        line1: 'Plot 12, Industrial Estate',
        city: 'Guntur',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '522001',
      },
      mobile: '9876543210',
      email: 'accounts@example.in',
      bankDetails: {
        bankName: 'State Bank of India',
        accountHolderName: 'Sri Lakshmi Minerals',
        accountNumber: '12345678901',
        ifsc: 'SBIN0001234',
        branch: 'Guntur Main',
      },
      authorizedSignatory: 'Ramesh Kumar',
      activeFinancialYear: '2026-27',
      defaultPlaceOfSupplyRule: 'delivery_location' as const,
      invoicePrefix: 'SL-INV',
      invoicePadding: 4,
      invoiceSeparator: '/' as const,
      invoiceIncludeFY: true,
    };

    expect(businessProfileSchema.safeParse(base).success).toBe(true);

    // Wrong state code
    const wrongState = businessProfileSchema.safeParse({
      ...base,
      address: { ...base.address, state: 'Telangana', stateCode: '36' },
    });
    expect(wrongState.success).toBe(false);

    // Wrong PAN vs GSTIN embedded PAN
    const wrongPan = businessProfileSchema.safeParse({
      ...base,
      pan: 'ZZZCU9603R',
    });
    expect(wrongPan.success).toBe(false);

    // Unregistered allows blank GSTIN
    const unreg = businessProfileSchema.safeParse({
      ...base,
      gstRegistrationType: 'unregistered',
      gstin: '',
    });
    expect(unreg.success).toBe(true);
  });

  it('validates Customer and Supplier schemas with optional GSTIN matching state code', () => {
    const validCustomer = customerSchema.safeParse({
      legalName: 'Test Poultry Farms',
      tradeName: 'Test Poultry Farms',
      gstin: '',
      contactPerson: 'Suresh',
      mobile: '9876501234',
      email: '',
      billingAddress: {
        line1: 'NH-16 Road',
        city: 'Eluru',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '534001',
      },
      deliveryAddresses: [
        {
          id: 'loc_1',
          label: 'Farm Unit 1',
          line1: 'Village Road 4',
          city: 'Eluru',
          state: 'Andhra Pradesh',
          stateCode: '37',
          pinCode: '534002',
          isDefault: true,
        },
      ],
      paymentTermsDays: 15,
      openingBalance: 0,
      openingBalanceType: 'dr',
      notes: '',
      isActive: true,
    });
    expect(validCustomer.success).toBe(true);

    const badSupplier = supplierSchema.safeParse({
      factoryName: 'Test Limestone Plant',
      legalName: 'Test Limestone Pvt Ltd',
      gstin: '36AABCU9603R1ZM', // Telangana GSTIN with Andhra Pradesh address
      contactPerson: 'Mahesh',
      phone: '9876543210',
      email: '',
      address: {
        line1: 'Quarry Road',
        city: 'Piduguralla',
        state: 'Andhra Pradesh',
        stateCode: '37',
        pinCode: '522413',
      },
      locations: [],
      bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
      paymentTermsDays: 15,
      openingBalance: 0,
      openingBalanceType: 'cr',
      notes: '',
      isActive: true,
    });
    expect(badSupplier.success).toBe(false);
  });

  it('requires customUnitLabel only when unit is CUSTOM and allows nullable HSN/GST', () => {
    const validBlankTax = productSchema.safeParse({
      name: 'Limestone Powder',
      limestoneVariety: 'Fine',
      description: '',
      hsnCode: '',
      unit: 'MT',
      gstRatePercent: null,
      gstRateVerified: false,
      purchaseRate: 1200,
      sellingRate: 1450,
      isActive: true,
    });
    expect(validBlankTax.success).toBe(true);

    const missingCustom = productSchema.safeParse({
      name: 'Limestone Bags',
      limestoneVariety: 'Coarse',
      description: '',
      hsnCode: '2521',
      unit: 'CUSTOM',
      customUnitLabel: '',
      gstRatePercent: 5,
      gstRateVerified: true,
      purchaseRate: 100,
      sellingRate: 120,
      isActive: true,
    });
    expect(missingCustom.success).toBe(false);
  });
});
