import type { EwayBillRecord } from '@/src/db/types';
import { roundCurrency } from '@/src/lib/format';

/**
 * Isolated, versioned NIC E-Way Bill Bulk Generation JSON Schema Adapter.
 *
 * Schema Reference: NIC e-Way Bill Bulk JSON format version `1.0.1121`
 * (envelope: `{ version, billLists: [...] }` as published on ewaybillgst.gov.in).
 *
 * IMPORTANT: Always verify against the latest NIC Bulk JSON tool schema downloaded
 * from https://ewaybillgst.gov.in before uploading, as minor portal schema updates
 * occasionally alter field constraints or enum codes.
 */
export const EWB_SCHEMA_VERSION = '1.0.1121';
export const EWB_VALIDITY_RULE_VERSION = 'rule138-standard-v1';

export interface NicEwbItemPayload {
  productName: string;
  productDesc: string;
  hsnCode: number;
  quantity: number;
  qtyUnit: string;
  taxableAmount: number;
  cgstRate: number;
  sgstRate: number;
  igstRate: number;
  cessRate: number;
  cessNonadvol: number;
}

export interface NicEwbBillPayload {
  userGstin: string;
  supplyType: 'O' | 'I';
  subSupplyType: number;
  subSupplyDesc: string;
  docType: string;
  docNo: string;
  docDate: string; // DD/MM/YYYY
  fromGstin: string;
  fromTrdName: string;
  fromAddr1: string;
  fromAddr2: string;
  fromPlace: string;
  fromPincode: number;
  fromStateCode: number;
  actFromStateCode: number;
  toGstin: string;
  toTrdName: string;
  toAddr1: string;
  toAddr2: string;
  toPlace: string;
  toPincode: number;
  toStateCode: number;
  actToStateCode: number;
  transactionType: number;
  totalValue: number;
  cgstValue: number;
  sgstValue: number;
  igstValue: number;
  cessValue: number;
  otherValue: number;
  totInvValue: number;
  transDistance: number;
  transMode: string;
  transporterId: string;
  transporterName: string;
  transDocNo: string;
  transDocDate: string;
  vehicleNo: string;
  vehicleType: 'R' | 'O';
  itemList: NicEwbItemPayload[];
}

export interface NicEwbBulkEnvelope {
  version: string;
  billLists: NicEwbBillPayload[];
}

const UNIT_CODE_MAP: Record<string, string> = {
  MT: 'MTS',
  MTS: 'MTS',
  TON: 'TON',
  KG: 'KGS',
  KGS: 'KGS',
  QTL: 'QTL',
  BAG: 'BAG',
  BAGS: 'BAG',
  NOS: 'NOS',
  LOAD: 'OTH',
};

function toNicDate(isoDate?: string): string {
  if (!isoDate) return '';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  return isoDate.trim();
}

function toSafeInt(val: string | number | undefined): number {
  const n = Number(String(val ?? '').replace(/\D/g, ''));
  return Number.isFinite(n) ? n : 0;
}

export function mapRecordToNicPayload(
  record: EwayBillRecord,
  userGstinFallback?: string
): NicEwbBillPayload {
  const fromState = toSafeInt(record.fromAddress?.stateCode);
  const toState = toSafeInt(record.toAddress?.stateCode);
  const userGstin = (userGstinFallback || record.fromGstin || '').trim().toUpperCase();

  const sourceItems =
    record.items && record.items.length > 0
      ? record.items
      : [
          {
            id: 'line_1',
            productName: record.productName,
            productDesc: record.productDescription,
            hsnCode: record.hsnCode,
            quantity: record.quantity,
            qtyUnit: record.unit,
            taxableAmount: record.taxableValue,
            cgstRate:
              record.taxableValue > 0 && record.cgstAmount > 0
                ? roundCurrency((record.cgstAmount / record.taxableValue) * 100)
                : 0,
            sgstRate:
              record.taxableValue > 0 && record.sgstAmount > 0
                ? roundCurrency((record.sgstAmount / record.taxableValue) * 100)
                : 0,
            igstRate:
              record.taxableValue > 0 && record.igstAmount > 0
                ? roundCurrency((record.igstAmount / record.taxableValue) * 100)
                : 0,
            cessRate: 0,
            cessNonadvol: 0,
          },
        ];

  const itemList: NicEwbItemPayload[] = sourceItems.map((it) => {
    const rawUnit = (it.qtyUnit || 'MT').trim().toUpperCase();
    return {
      productName: (it.productName || '').trim().slice(0, 100),
      productDesc: (it.productDesc || it.productName || '').trim().slice(0, 100),
      hsnCode: toSafeInt(it.hsnCode),
      quantity: Number(it.quantity) || 0,
      qtyUnit: UNIT_CODE_MAP[rawUnit] ?? rawUnit.slice(0, 3),
      taxableAmount: roundCurrency(it.taxableAmount || 0),
      cgstRate: Number(it.cgstRate) || 0,
      sgstRate: Number(it.sgstRate) || 0,
      igstRate: Number(it.igstRate) || 0,
      cessRate: Number(it.cessRate) || 0,
      cessNonadvol: Number(it.cessNonadvol) || 0,
    };
  });

  return {
    userGstin,
    supplyType: record.supplyType || 'O',
    subSupplyType: Number(record.subSupplyType) || 1,
    subSupplyDesc: (record.subSupplyDesc || '').trim().slice(0, 100),
    docType: (record.docType || 'INV').trim().toUpperCase().slice(0, 3),
    docNo: (record.docNumber || '').trim().slice(0, 16),
    docDate: toNicDate(record.docDate),
    fromGstin: (record.fromGstin || 'URP').trim().toUpperCase(),
    fromTrdName: (record.fromTradeName || '').trim().slice(0, 100),
    fromAddr1: (record.fromAddress?.line1 || '').trim().slice(0, 100),
    fromAddr2: (record.fromAddress?.line2 || '').trim().slice(0, 100),
    fromPlace: (record.fromAddress?.city || '').trim().slice(0, 50),
    fromPincode: toSafeInt(record.fromAddress?.pinCode),
    fromStateCode: fromState,
    actFromStateCode: fromState,
    toGstin: (record.toGstin || 'URP').trim().toUpperCase(),
    toTrdName: (record.toTradeName || '').trim().slice(0, 100),
    toAddr1: (record.toAddress?.line1 || '').trim().slice(0, 100),
    toAddr2: (record.toAddress?.line2 || '').trim().slice(0, 100),
    toPlace: (record.toAddress?.city || '').trim().slice(0, 50),
    toPincode: toSafeInt(record.toAddress?.pinCode),
    toStateCode: toState,
    actToStateCode: toState,
    transactionType: record.transactionType || 1,
    totalValue: roundCurrency(record.taxableValue || 0),
    cgstValue: roundCurrency(record.cgstAmount || 0),
    sgstValue: roundCurrency(record.sgstAmount || 0),
    igstValue: roundCurrency(record.igstAmount || 0),
    cessValue: roundCurrency(record.cessAmount || 0),
    otherValue: roundCurrency(record.otherValue || 0),
    totInvValue: roundCurrency(record.totalInvoiceValue || 0),
    transDistance: Math.max(0, Math.round(record.transDistanceKm || 0)),
    transMode: record.transMode || '1',
    transporterId: (record.transporterId || '').trim().toUpperCase(),
    transporterName: (record.transporterName || '').trim().slice(0, 50),
    transDocNo: (record.transDocNumber || '').trim().slice(0, 16),
    transDocDate: toNicDate(record.transDocDate),
    vehicleNo: (record.vehicleNumber || '').replace(/[\s-]+/g, '').toUpperCase(),
    vehicleType: record.vehicleType || 'R',
    itemList,
  };
}

export function buildNicBulkExportPayload(
  records: EwayBillRecord[],
  userGstinFallback?: string
): { envelope: NicEwbBulkEnvelope; json: string; errors: string[] } {
  const billLists = records.map((rec) => mapRecordToNicPayload(rec, userGstinFallback));
  const envelope: NicEwbBulkEnvelope = {
    version: EWB_SCHEMA_VERSION,
    billLists,
  };
  const errors = validateNicPayloadEnvelope(envelope);
  return {
    envelope,
    json: JSON.stringify(envelope, null, 2),
    errors,
  };
}

export function validateNicPayloadEnvelope(envelope: NicEwbBulkEnvelope): string[] {
  const errors: string[] = [];
  if (!envelope.version) errors.push('Missing envelope schema version.');
  if (!Array.isArray(envelope.billLists) || envelope.billLists.length === 0) {
    errors.push('billLists must contain at least one record.');
    return errors;
  }
  envelope.billLists.forEach((b, idx) => {
    const tag = `Bill #${idx + 1} (${b.docNo || 'no docNo'})`;
    if (!b.docNo) errors.push(`${tag}: docNo is required.`);
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(b.docDate)) errors.push(`${tag}: docDate must be DD/MM/YYYY.`);
    if (!b.fromPincode || String(b.fromPincode).length !== 6) {
      errors.push(`${tag}: fromPincode must be 6 digits.`);
    }
    if (!b.toPincode || String(b.toPincode).length !== 6) {
      errors.push(`${tag}: toPincode must be 6 digits.`);
    }
    if (!b.fromStateCode) errors.push(`${tag}: fromStateCode is required.`);
    if (!b.toStateCode) errors.push(`${tag}: toStateCode is required.`);
    if (!Array.isArray(b.itemList) || b.itemList.length === 0) {
      errors.push(`${tag}: itemList must have at least one item.`);
    } else {
      b.itemList.forEach((it, i) => {
        if (!it.hsnCode) errors.push(`${tag} item ${i + 1}: hsnCode is required.`);
      });
    }
  });
  return errors;
}

export interface ParsedPortalResponseItem {
  ewbNumber?: string;
  ewbDate?: string;
  ackNumber?: string;
  ackDate?: string;
  validFrom?: string;
  validUpto?: string;
  portalStatus?: string;
  irn?: string;
  signedQrCode?: string;
  cewbNumber?: string;
  docNumber?: string;
  localRefNumber?: string;
  rawEntry: unknown;
}

/**
 * Parses a government portal JSON response file strictly without fabricating
 * any EWB number, acknowledgement number, IRN, or validity date.
 */
export function parsePortalResponseJson(rawJson: string): {
  ok: boolean;
  items: ParsedPortalResponseItem[];
  error?: string;
} {
  if (!rawJson || !rawJson.trim()) {
    return { ok: false, items: [], error: 'Response JSON is empty.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return {
      ok: false,
      items: [],
      error: `Invalid JSON syntax: ${err instanceof Error ? err.message : 'parse failed'}`,
    };
  }

  const rawArray: unknown[] = Array.isArray(parsed)
    ? parsed
    : typeof parsed === 'object' && parsed !== null
      ? (() => {
          const obj = parsed as Record<string, unknown>;
          if (Array.isArray(obj.results)) return obj.results;
          if (Array.isArray(obj.billLists)) return obj.billLists;
          if (Array.isArray(obj.responses)) return obj.responses;
          if (Array.isArray(obj.data)) return obj.data;
          return [obj];
        })()
      : [];

  if (rawArray.length === 0) {
    return { ok: false, items: [], error: 'No E-Way Bill response objects found in JSON.' };
  }

  const pickStr = (obj: Record<string, unknown>, keys: string[]): string | undefined => {
    for (const k of keys) {
      const v = obj[k];
      if (typeof v === 'string' && v.trim()) return v.trim();
      if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    }
    return undefined;
  };

  const items: ParsedPortalResponseItem[] = rawArray
    .filter((entry): entry is Record<string, unknown> => typeof entry === 'object' && entry !== null)
    .map((obj) => ({
      ewbNumber: pickStr(obj, ['ewayBillNo', 'ewbNo', 'ewbNumber', 'EwbNo', 'portalEwbNumber']),
      ewbDate: pickStr(obj, ['ewayBillDate', 'ewbDt', 'ewbDate', 'EwbDt']),
      ackNumber: pickStr(obj, ['ackNo', 'ackNumber', 'acknowledgementNo', 'AckNo']),
      ackDate: pickStr(obj, ['ackDt', 'ackDate', 'AckDt']),
      validFrom: pickStr(obj, ['validFrom', 'ewayBillDate', 'ewbDt']),
      validUpto: pickStr(obj, ['validUpto', 'validUntil', 'EwbValidTill']),
      portalStatus: pickStr(obj, ['status', 'portalStatus', 'ewbStatus']),
      irn: pickStr(obj, ['irn', 'Irn', 'IRN']),
      signedQrCode: pickStr(obj, ['signedQRCode', 'SignedQRCode', 'signedQrCode', 'qrCode']),
      cewbNumber: pickStr(obj, ['cewbNo', 'CEWBNo', 'cewbNumber', 'cEwbNo']),
      docNumber: pickStr(obj, ['docNo', 'docNumber', 'documentNo']),
      localRefNumber: pickStr(obj, ['localRefNumber', 'localRef', 'reference']),
      rawEntry: obj,
    }));

  if (items.length === 0) {
    return { ok: false, items: [], error: 'JSON did not contain valid response objects.' };
  }

  return { ok: true, items };
}

/**
 * Isolated, explainable E-Way Bill validity estimator (Rule 138 baseline).
 * Returns null unless BOTH distanceKm > 0 AND vehicleType are supplied.
 * NEVER fabricates an authoritative portal validity date!
 */
export function estimateRule138ValidityDays(params: {
  distanceKm: number;
  vehicleType: 'R' | 'O';
}): { days: number | null; ruleVersion: string; explanation: string } {
  if (!Number.isFinite(params.distanceKm) || params.distanceKm <= 0) {
    return {
      days: null,
      ruleVersion: EWB_VALIDITY_RULE_VERSION,
      explanation: 'Distance is missing. Authoritative validity can only be confirmed by the portal.',
    };
  }
  const perDayKm = params.vehicleType === 'O' ? 20 : 200;
  const days = Math.max(1, Math.ceil(params.distanceKm / perDayKm));
  return {
    days,
    ruleVersion: EWB_VALIDITY_RULE_VERSION,
    explanation: `Indicative estimate: ${params.distanceKm} km ÷ ${perDayKm} km/day (${
      params.vehicleType === 'O' ? 'Over-Dimensional Cargo' : 'Regular Cargo'
    }) = ${days} day(s). Always confirm exact expiry on the official government E-Way Bill.`,
  };
}
