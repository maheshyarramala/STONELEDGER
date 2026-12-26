import { getStateByCode } from '@/src/db/indianStates';
import type { EwayBillRecord } from '@/src/db/types';
import { isValidGSTINFormat, roundCurrency } from '@/src/lib/format';
import { validateVehicleRegistration } from '@/src/lib/transport';
import { isValidHSNFormat, isValidPinCode } from '@/src/lib/validation';

export interface EwbValidationReport {
  isValidLocally: boolean;
  partAComplete: boolean;
  partBComplete: boolean;
  /** Tier 1: Blocking local structural errors */
  structuralErrors: string[];
  /** Tier 2: Non-blocking business-rule warnings */
  businessWarnings: string[];
  /** Tier 3: Validations that ONLY the government portal can perform */
  portalChecks: string[];
}

export const EWB_TRANS_MODES = [
  { value: '1', label: 'Road' },
  { value: '2', label: 'Rail' },
  { value: '3', label: 'Air' },
  { value: '4', label: 'Ship' },
] as const;

export const EWB_SUB_SUPPLY_TYPES = [
  { value: '1', label: 'Supply' },
  { value: '2', label: 'Import' },
  { value: '3', label: 'Export' },
  { value: '4', label: 'Job Work' },
  { value: '5', label: 'For Own Use' },
  { value: '6', label: 'Job Work Returns' },
  { value: '7', label: 'Sales Return' },
  { value: '8', label: 'Others' },
  { value: '9', label: 'SKD/CKD/Lots' },
  { value: '10', label: 'Line Sales' },
  { value: '11', label: 'Recipient Not Known' },
  { value: '12', label: 'Exhibition or Fairs' },
] as const;

export const EWB_DOC_TYPES = [
  { value: 'INV', label: 'Tax Invoice (INV)' },
  { value: 'BIL', label: 'Bill of Supply (BIL)' },
  { value: 'CHL', label: 'Delivery Challan (CHL)' },
  { value: 'BOE', label: 'Bill of Entry (BOE)' },
  { value: 'OTH', label: 'Others (OTH)' },
] as const;

export const EWB_TRANSACTION_TYPES = [
  { value: 1, label: '1 - Regular' },
  { value: 2, label: '2 - Bill To - Ship To' },
  { value: 3, label: '3 - Bill From - Dispatch From' },
  { value: 4, label: '4 - Combination of 2 and 3' },
] as const;

function validateGstinOrUrp(
  gstin: string,
  stateCode: string,
  partyLabel: string,
  structuralErrors: string[],
  businessWarnings: string[]
) {
  const clean = (gstin ?? '').trim().toUpperCase();
  if (!clean) {
    structuralErrors.push(`${partyLabel} GSTIN is required (enter valid GSTIN or "URP" if unregistered).`);
    return;
  }
  if (clean === 'URP') {
    businessWarnings.push(`${partyLabel} is marked as URP (Unregistered Person). Verify applicability on portal.`);
    return;
  }
  if (!isValidGSTINFormat(clean)) {
    structuralErrors.push(`${partyLabel} GSTIN "${clean}" is not a valid 15-character GSTIN format.`);
    return;
  }
  const gstinState = clean.slice(0, 2);
  if (stateCode && gstinState !== stateCode.padStart(2, '0')) {
    structuralErrors.push(
      `${partyLabel} GSTIN state code (${gstinState}) does not match address state code (${stateCode}).`
    );
  }
}

/**
 * Dedicated offline E-Way Bill validation engine.
 * Clearly separates:
 *  1) Local structural validation
 *  2) Business-rule warnings
 *  3) Portal-specific checks that ONLY ewaybillgst.gov.in can confirm.
 * NEVER claims that local validation guarantees government portal acceptance.
 */
export function validateEwayBillRecord(record: EwayBillRecord): EwbValidationReport {
  const structuralErrors: string[] = [];
  const businessWarnings: string[] = [];
  const partAErrorsBeforePartB: string[] = [];

  // Document details
  if (!record.docType?.trim()) structuralErrors.push('Document type is missing (e.g. INV, CHL).');
  if (!record.docNumber?.trim()) structuralErrors.push('Document number is missing.');
  if (!record.docDate?.trim()) structuralErrors.push('Document date is missing.');
  if (record.docNumber && record.docNumber.trim().length > 16) {
    structuralErrors.push('Document number exceeds the 16-character NIC limit. Shorten it in the source document or use a compliant document reference.');
  }
  if (record.subSupplyType === '8' && !record.subSupplyDesc?.trim()) {
    structuralErrors.push('Sub-supply description is required when Sub-Supply Type is "Others".');
  }

  // Consignor / From
  if (!record.fromTradeName?.trim()) structuralErrors.push('Supplier / From trade name is missing.');
  validateGstinOrUrp(
    record.fromGstin,
    record.fromAddress?.stateCode ?? '',
    'Supplier (From)',
    structuralErrors,
    businessWarnings
  );
  if (!record.fromAddress?.line1?.trim()) structuralErrors.push('Supplier (From) address line 1 is missing.');
  if (!record.fromAddress?.stateCode || !getStateByCode(record.fromAddress.stateCode)) {
    structuralErrors.push('Supplier (From) state code is missing or invalid.');
  }
  if (!record.fromAddress?.pinCode || !isValidPinCode(record.fromAddress.pinCode)) {
    structuralErrors.push('Supplier (From) 6-digit PIN code is missing or invalid.');
  }
  if (!record.fromAddress?.city?.trim()) {
    structuralErrors.push('Supplier (From) place / city is missing.');
  }

  // Consignee / To
  if (!record.toTradeName?.trim()) structuralErrors.push('Recipient / To trade name is missing.');
  validateGstinOrUrp(
    record.toGstin,
    record.toAddress?.stateCode ?? '',
    'Recipient (To)',
    structuralErrors,
    businessWarnings
  );
  if (!record.toAddress?.line1?.trim()) structuralErrors.push('Recipient (To) address line 1 is missing.');
  if (!record.toAddress?.stateCode || !getStateByCode(record.toAddress.stateCode)) {
    structuralErrors.push('Recipient (To) state code is missing or invalid.');
  }
  if (!record.toAddress?.pinCode || !isValidPinCode(record.toAddress.pinCode)) {
    structuralErrors.push('Recipient (To) 6-digit PIN code is missing or invalid.');
  }
  if (!record.toAddress?.city?.trim()) {
    structuralErrors.push('Recipient (To) place / city is missing.');
  }

  // Goods & HSN items
  const items = record.items && record.items.length > 0 ? record.items : null;
  if (items) {
    items.forEach((it, idx) => {
      const label = it.productName?.trim() || `Item ${idx + 1}`;
      if (!it.productName?.trim()) structuralErrors.push(`${label}: Product name is missing.`);
      if (!it.hsnCode?.trim()) {
        structuralErrors.push(`${label}: HSN code is missing (never auto-invented).`);
      } else if (!isValidHSNFormat(it.hsnCode)) {
        structuralErrors.push(`${label}: HSN "${it.hsnCode}" must be 4, 6, or 8 digits.`);
      }
      if (!Number.isFinite(it.quantity) || it.quantity <= 0) {
        structuralErrors.push(`${label}: Quantity must be greater than zero.`);
      }
      if (!it.qtyUnit?.trim()) structuralErrors.push(`${label}: Quantity unit is missing.`);
      if (!Number.isFinite(it.taxableAmount) || it.taxableAmount < 0) {
        structuralErrors.push(`${label}: Taxable value must be non-negative.`);
      }
    });
  } else {
    if (!record.hsnCode?.trim()) {
      structuralErrors.push('HSN code is missing (never auto-invented).');
    } else if (!isValidHSNFormat(record.hsnCode)) {
      structuralErrors.push(`HSN code "${record.hsnCode}" must be 4, 6, or 8 digits.`);
    }
    if (!record.productName?.trim()) structuralErrors.push('Product name is missing.');
    if (!Number.isFinite(record.quantity) || record.quantity <= 0) {
      structuralErrors.push('Quantity must be greater than zero.');
    }
    if (!record.unit?.trim()) structuralErrors.push('Quantity unit is missing.');
  }

  // Value & Tax consistency
  const taxable = roundCurrency(record.taxableValue ?? 0);
  if (items) {
    const itemTaxable = roundCurrency(items.reduce((sum, item) => sum + (Number(item.taxableAmount) || 0), 0));
    if (Math.abs(itemTaxable - taxable) > 0.02) {
      structuralErrors.push('Goods line taxable total does not match the document taxable value. Review each goods line.');
    }
  }
  const cgst = roundCurrency(record.cgstAmount ?? 0);
  const sgst = roundCurrency(record.sgstAmount ?? 0);
  const igst = roundCurrency(record.igstAmount ?? 0);
  const cess = roundCurrency(record.cessAmount ?? 0);
  const other = roundCurrency(record.otherValue ?? 0);
  const totalInv = roundCurrency(record.totalInvoiceValue ?? 0);

  if (taxable <= 0) {
    structuralErrors.push('Taxable value must be greater than zero.');
  }
  const hasIntraTax = cgst > 0 || sgst > 0;
  const hasInterTax = igst > 0;
  if (hasIntraTax && hasInterTax) {
    structuralErrors.push('Both CGST/SGST and IGST cannot be populated simultaneously on the same E-Way Bill.');
  }

  const fromState = (record.fromAddress?.stateCode ?? '').padStart(2, '0');
  const toState = (record.toAddress?.stateCode ?? '').padStart(2, '0');
  if (fromState && toState && fromState === toState && hasInterTax) {
    businessWarnings.push(
      'From and To state codes match (intra-state), yet IGST is non-zero. Verify Place of Supply rules (e.g. Bill-to/Ship-to).'
    );
  }
  if (fromState && toState && fromState !== toState && hasIntraTax) {
    businessWarnings.push(
      'From and To state codes differ (inter-state), yet CGST/SGST is non-zero. Verify Place of Supply rules.'
    );
  }

  const computedSum = roundCurrency(taxable + cgst + sgst + igst + cess + other);
  if (Math.abs(computedSum - totalInv) > 2) {
    structuralErrors.push(
      `Total invoice value (Rs.${totalInv.toFixed(2)}) does not match taxable + taxes + other (Rs.${computedSum.toFixed(2)}).`
    );
  }

  if (totalInv > 0 && totalInv <= 50000) {
    businessWarnings.push(
      'Total invoice value is Rs.50,000 or below. Check state-specific threshold rules before generating an E-Way Bill.'
    );
  }

  partAErrorsBeforePartB.push(...structuralErrors);
  const partAComplete = partAErrorsBeforePartB.length === 0;

  // Part B checks (mode-dependent)
  const partBErrors: string[] = [];
  if (!record.transDistanceKm || record.transDistanceKm <= 0) {
    businessWarnings.push(
      'Approximate distance (km) is not set. Portal can auto-calculate from PIN codes if left 0, or enter exact distance.'
    );
  }

  const mode = record.transMode;
  if (mode === '1') {
    // Road: Either valid vehicle number OR transporter ID (for Part A only generation)
    const hasVehicle = Boolean(record.vehicleNumber?.trim());
    const hasTransId = Boolean(record.transporterId?.trim());
    if (!hasVehicle && !hasTransId) {
      partBErrors.push(
        'Road transport requires either Vehicle Number (Part B complete) or Transporter ID/GSTIN (Part A only).'
      );
    } else if (hasVehicle) {
      const vehCheck = validateVehicleRegistration(record.vehicleNumber);
      if (!vehCheck.valid) {
        partBErrors.push(vehCheck.warning ?? 'Invalid vehicle registration number.');
      } else if (vehCheck.warning) {
        businessWarnings.push(vehCheck.warning);
      }
    } else {
      businessWarnings.push(
        'Vehicle number is blank (Part B pending). E-Way Bill can only be generated up to Part A until vehicle details are added.'
      );
    }
  } else if (mode === '2' || mode === '3' || mode === '4') {
    if (!record.transDocNumber?.trim()) {
      partBErrors.push('Transport document number (RR / AWB / BOL) is required for Rail, Air, or Ship mode.');
    }
    if (!record.transDocDate?.trim()) {
      partBErrors.push('Transport document date is required for Rail, Air, or Ship mode.');
    }
  } else {
    partBErrors.push('Transport mode is missing or invalid.');
  }

  if (record.transporterId?.trim() && !isValidGSTINFormat(record.transporterId)) {
    businessWarnings.push(
      `Transporter ID "${record.transporterId}" does not match 15-character GSTIN format (verify if it is a TRANSIN ID).`
    );
  }

  const partBComplete =
    partBErrors.length === 0 &&
    (mode === '1' ? Boolean(record.vehicleNumber?.trim()) : Boolean(record.transDocNumber?.trim()));

  structuralErrors.push(...partBErrors);

  // Tier 3: Portal-only checks (cannot be verified offline)
  const portalChecks: string[] = [
    'Live GSTIN / TRANSIN active registration status check on GSTN/NIC servers.',
    'Authoritative HSN code validation against current NIC master list.',
    'PIN-code-to-PIN-code distance verification and auto-distance rules.',
    'Duplicate E-Way Bill check against the same document number and financial year.',
    'Generation of official 12-digit E-Way Bill Number, acknowledgement timestamp, QR code, and valid-upto period.',
  ];

  return {
    isValidLocally: structuralErrors.length === 0,
    partAComplete,
    partBComplete,
    structuralErrors,
    businessWarnings,
    portalChecks,
  };
}
