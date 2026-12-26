import { z } from 'zod';
import { getStateByCode } from '@/src/db/indianStates';
import { isValidGSTINFormat } from '@/src/lib/format';

export const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
export const IFSC_REGEX = /^[A-Z]{4}0[A-Z0-9]{6}$/;
export const PIN_REGEX = /^[1-9][0-9]{5}$/;
export const MOBILE_REGEX = /^[6-9][0-9]{9}$/;
export const PHONE_REGEX = /^[0-9+\-\s()]{7,18}$/;
export const HSN_REGEX = /^([0-9]{4}|[0-9]{6}|[0-9]{8})$/;

export function isValidPANFormat(pan: string): boolean {
  return PAN_REGEX.test(pan.trim().toUpperCase());
}

export function isValidIFSCFormat(ifsc: string): boolean {
  return IFSC_REGEX.test(ifsc.trim().toUpperCase());
}

export function isValidPinCode(pin: string): boolean {
  return PIN_REGEX.test(pin.trim());
}

export function isValidHSNFormat(hsn: string): boolean {
  return HSN_REGEX.test(hsn.trim());
}

export function normalizeGSTIN(value: string): string {
  return value.trim().toUpperCase();
}

export function normalizePAN(value: string): string {
  return value.trim().toUpperCase();
}

export function normalizeIFSC(value: string): string {
  return value.trim().toUpperCase();
}

export function extractStateCodeFromGSTIN(gstin: string): string | null {
  const clean = normalizeGSTIN(gstin);
  if (clean.length < 2 || !/^\d{2}/.test(clean)) return null;
  const code = clean.slice(0, 2);
  return getStateByCode(code) ? code : null;
}

export function extractPANFromGSTIN(gstin: string): string | null {
  const clean = normalizeGSTIN(gstin);
  if (!isValidGSTINFormat(clean)) return null;
  return clean.slice(2, 12);
}

export const addressSchema = z
  .object({
    label: z.string().trim().max(80).optional(),
    line1: z.string().trim().min(2, 'Address line 1 is required').max(160),
    line2: z.string().trim().max(160).optional(),
    city: z.string().trim().min(2, 'City or town is required').max(80),
    district: z.string().trim().max(80).optional(),
    state: z.string().trim().min(2, 'State is required').max(80),
    stateCode: z.string().trim().regex(/^\d{2}$/, 'Valid 2-digit GST state code is required'),
    pinCode: z
      .string()
      .trim()
      .refine((v) => v === '' || isValidPinCode(v), 'Enter a valid 6-digit Indian PIN code'),
  });

export const bankDetailsOptionalSchema = z
  .object({
    bankName: z.string().trim().max(100),
    accountHolderName: z.string().trim().max(120).optional(),
    accountNumber: z.string().trim().max(30),
    ifsc: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => v === '' || isValidIFSCFormat(v), 'Enter a valid 11-character IFSC code (e.g. SBIN0001234)'),
    branch: z.string().trim().max(100),
  })
  .superRefine((bank, ctx) => {
    const anyFilled = Boolean(bank.bankName || bank.accountNumber || bank.ifsc || bank.branch);
    if (anyFilled) {
      if (!bank.bankName) {
        ctx.addIssue({ code: 'custom', path: ['bankName'], message: 'Bank name is required when bank details are entered' });
      }
      if (!bank.accountNumber) {
        ctx.addIssue({ code: 'custom', path: ['accountNumber'], message: 'Account number is required' });
      }
      if (!bank.ifsc) {
        ctx.addIssue({ code: 'custom', path: ['ifsc'], message: 'IFSC code is required' });
      }
    }
  });

export const MAX_IMAGE_BYTES = 1024 * 1024; // 1 MB
export const ALLOWED_IMAGE_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

export function validateImageUpload(file: File): string | null {
  if (!ALLOWED_IMAGE_MIME_TYPES.includes(file.type)) {
    return 'Upload a PNG, JPG, or WEBP image file.';
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return 'Image must be 1 MB or smaller for fast offline storage.';
  }
  return null;
}

export function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Could not read file contents.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export const businessProfileSchema = z
  .object({
    legalName: z.string().trim().min(2, 'Legal business name is required').max(160),
    tradeName: z.string().trim().max(160),
    gstRegistrationType: z.enum(['regular', 'composition', 'unregistered']),
    gstin: z.string().trim().transform((v) => v.toUpperCase()),
    pan: z
      .string()
      .trim()
      .transform((v) => v.toUpperCase())
      .refine((v) => v === '' || isValidPANFormat(v), 'Enter a valid 10-character PAN (e.g. ABCDE1234F)'),
    address: addressSchema.extend({
      pinCode: z.string().trim().refine(isValidPinCode, 'Enter a valid 6-digit Indian PIN code'),
    }),
    mobile: z
      .string()
      .trim()
      .refine((v) => MOBILE_REGEX.test(v.replace(/[\s-]/g, '')), 'Enter a valid 10-digit Indian mobile number'),
    email: z
      .string()
      .trim()
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email address'),
    bankDetails: bankDetailsOptionalSchema,
    authorizedSignatory: z.string().trim().min(2, 'Authorized signatory name is required').max(120),
    activeFinancialYear: z.string().regex(/^\d{4}-\d{2}$/, 'Use Indian FY format such as 2026-27'),
    defaultPlaceOfSupplyRule: z.enum(['customer_billing', 'delivery_location']),
    defaultGstNote: z.string().trim().max(300).optional(),
    defaultInvoiceTerms: z.string().trim().max(600).optional(),
    invoicePrefix: z.string().trim().min(1, 'Prefix is required').max(12).transform((v) => v.toUpperCase()),
    invoicePadding: z.number().int().min(2).max(6),
    invoiceSeparator: z.enum(['/', '-']),
    invoiceIncludeFY: z.boolean(),
  })
  .superRefine((data, ctx) => {
    if (data.gstRegistrationType !== 'unregistered') {
      if (!data.gstin) {
        ctx.addIssue({
          code: 'custom',
          path: ['gstin'],
          message: 'GSTIN is required for Regular or Composition registered businesses',
        });
      } else if (!isValidGSTINFormat(data.gstin)) {
        ctx.addIssue({
          code: 'custom',
          path: ['gstin'],
          message: 'Enter a valid 15-character GSTIN',
        });
      } else {
        const gstinState = data.gstin.slice(0, 2);
        if (gstinState !== data.address.stateCode) {
          ctx.addIssue({
            code: 'custom',
            path: ['gstin'],
            message: `GSTIN starts with state code ${gstinState}, which does not match selected state code ${data.address.stateCode}`,
          });
        }
        const embeddedPan = extractPANFromGSTIN(data.gstin);
        if (data.pan && embeddedPan && data.pan !== embeddedPan) {
          ctx.addIssue({
            code: 'custom',
            path: ['pan'],
            message: `PAN does not match characters 3–12 of GSTIN (${embeddedPan})`,
          });
        }
      }
    } else if (data.gstin && !isValidGSTINFormat(data.gstin)) {
      ctx.addIssue({
        code: 'custom',
        path: ['gstin'],
        message: 'Clear GSTIN or enter a valid 15-character GSTIN',
      });
    }
  });

export type BusinessProfileFormValues = z.infer<typeof businessProfileSchema>;

export const customerLocationSchema = addressSchema.extend({
  id: z.string().min(1),
  label: z.string().trim().min(1, 'Location label is required').max(80),
  contactPerson: z.string().trim().max(100).optional(),
  mobile: z
    .string()
    .trim()
    .refine(
      (v) => v === '' || PHONE_REGEX.test(v),
      'Enter a valid phone number'
    )
    .optional(),
  isDefault: z.boolean().optional(),
});

export const customerSchema = z
  .object({
    legalName: z.string().trim().min(2, 'Customer legal name is required').max(160),
    tradeName: z.string().trim().max(160),
    gstin: z.string().trim().transform((v) => v.toUpperCase()),
    contactPerson: z.string().trim().max(120),
    mobile: z
      .string()
      .trim()
      .refine((v) => v === '' || PHONE_REGEX.test(v), 'Enter a valid mobile or phone number'),
    email: z
      .string()
      .trim()
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email address'),
    billingAddress: addressSchema,
    deliveryAddresses: z.array(customerLocationSchema),
    paymentTermsDays: z.number().int().min(0).max(365),
    openingBalance: z.number().min(0, 'Opening balance cannot be negative'),
    openingBalanceType: z.enum(['dr', 'cr']),
    notes: z.string().trim().max(600),
    isActive: z.boolean(),
  })
  .superRefine((data, ctx) => {
    if (data.gstin) {
      if (!isValidGSTINFormat(data.gstin)) {
        ctx.addIssue({
          code: 'custom',
          path: ['gstin'],
          message: 'Enter a valid 15-character GSTIN or leave blank if unregistered',
        });
      } else if (data.gstin.slice(0, 2) !== data.billingAddress.stateCode) {
        ctx.addIssue({
          code: 'custom',
          path: ['gstin'],
          message: `GSTIN state code (${data.gstin.slice(0, 2)}) must match billing state code (${data.billingAddress.stateCode})`,
        });
      }
    }
  });

export type CustomerFormValues = z.infer<typeof customerSchema>;

export const supplierLocationSchema = addressSchema.extend({
  id: z.string().min(1),
  label: z.string().trim().min(1, 'Location label is required').max(80),
  contactPerson: z.string().trim().max(100).optional(),
  phone: z
    .string()
    .trim()
    .refine((v) => v === '' || PHONE_REGEX.test(v), 'Enter a valid phone number')
    .optional(),
  isDefault: z.boolean().optional(),
});

export const supplierSchema = z
  .object({
    factoryName: z.string().trim().min(2, 'Factory or supplier name is required').max(160),
    legalName: z.string().trim().min(2, 'Legal name is required').max(160),
    gstin: z.string().trim().transform((v) => v.toUpperCase()),
    contactPerson: z.string().trim().max(120),
    phone: z
      .string()
      .trim()
      .refine((v) => v === '' || PHONE_REGEX.test(v), 'Enter a valid phone or mobile number'),
    email: z
      .string()
      .trim()
      .refine((v) => v === '' || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v), 'Enter a valid email address'),
    address: addressSchema,
    locations: z.array(supplierLocationSchema),
    bankDetails: bankDetailsOptionalSchema,
    paymentTermsDays: z.number().int().min(0).max(365),
    openingBalance: z.number().min(0, 'Opening balance cannot be negative'),
    openingBalanceType: z.enum(['dr', 'cr']),
    notes: z.string().trim().max(600),
    isActive: z.boolean(),
  })
  .superRefine((data, ctx) => {
    if (data.gstin) {
      if (!isValidGSTINFormat(data.gstin)) {
        ctx.addIssue({
          code: 'custom',
          path: ['gstin'],
          message: 'Enter a valid 15-character GSTIN or leave blank if unregistered',
        });
      } else if (data.gstin.slice(0, 2) !== data.address.stateCode) {
        ctx.addIssue({
          code: 'custom',
          path: ['gstin'],
          message: `GSTIN state code (${data.gstin.slice(0, 2)}) must match factory state code (${data.address.stateCode})`,
        });
      }
    }
  });

export type SupplierFormValues = z.infer<typeof supplierSchema>;

export const UNIT_OPTIONS = [
  { value: 'MT', label: 'Metric Tonnes (MT)' },
  { value: 'KG', label: 'Kilograms (KG)' },
  { value: 'QTL', label: 'Quintals (QTL)' },
  { value: 'BAG', label: 'Bags' },
  { value: 'LOAD', label: 'Lorry Load' },
  { value: 'CUSTOM', label: 'Custom Unit' },
] as const;

export const productSchema = z
  .object({
    name: z.string().trim().min(2, 'Product name is required').max(140),
    limestoneVariety: z.string().trim().max(100),
    description: z.string().trim().max(400),
    hsnCode: z
      .string()
      .trim()
      .refine(
        (v) => v === '' || isValidHSNFormat(v),
        'HSN code must be 4, 6, or 8 digits (or leave blank until verified)'
      ),
    unit: z.enum(['MT', 'KG', 'QTL', 'BAG', 'LOAD', 'CUSTOM']),
    customUnitLabel: z.string().trim().max(24).optional(),
    gstRatePercent: z
      .number()
      .min(0, 'GST rate cannot be negative')
      .max(40, 'GST rate exceeds maximum expected slab')
      .nullable(),
    gstRateVerified: z.boolean(),
    gstReferenceNote: z.string().trim().max(200).optional(),
    purchaseRate: z.number().min(0, 'Purchase rate cannot be negative'),
    sellingRate: z.number().min(0, 'Selling rate cannot be negative'),
    isActive: z.boolean(),
  })
  .superRefine((data, ctx) => {
    if (data.unit === 'CUSTOM' && (!data.customUnitLabel || data.customUnitLabel.trim().length === 0)) {
      ctx.addIssue({
        code: 'custom',
        path: ['customUnitLabel'],
        message: 'Enter a label for the custom unit (e.g. CFT, Drum, Crate)',
      });
    }
  });

export type ProductFormValues = z.infer<typeof productSchema>;
