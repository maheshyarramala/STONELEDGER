import { describe, expect, it } from "vitest";
import type { EwayBillRecord } from "../../db/types";
import { exportCloudEwayBills } from "../cloudEwayBills";
import { buildNicBulkExportPayload, mapRecordToNicPayload } from "../ewb/schemaAdapter";
import { validateEwayBillRecord } from "../ewb/validation";

const validRecord = (): EwayBillRecord => ({
  uid: "ewb_test_1",
  createdAt: "2026-12-27T00:00:00.000Z",
  updatedAt: "2026-12-27T00:00:00.000Z",
  localRefNumber: "EWB/2026-27/0001",
  financialYear: "2026-27",
  schemaVersion: "1.0.1121",
  sourceType: "sales_invoice",
  status: "local_draft",
  supplyType: "O",
  subSupplyType: "1",
  transactionType: 1,
  docType: "INV",
  docNumber: "INV-001",
  docDate: "2026-12-27",
  fromGstin: "37ABFCS1234A1Z5",
  fromTradeName: "StoneLedger Traders",
  fromAddress: {
    line1: "Plot 42, Industrial Estate",
    city: "Guntur",
    state: "Andhra Pradesh",
    stateCode: "37",
    pinCode: "522001",
  },
  toGstin: "URP",
  toTradeName: "Test Recipient",
  toAddress: {
    line1: "Market Road",
    city: "Hyderabad",
    state: "Telangana",
    stateCode: "36",
    pinCode: "500001",
  },
  hsnCode: "25210090",
  productName: "Limestone",
  productDescription: "Limestone",
  quantity: 20,
  unit: "MT",
  items: [{
    id: "line_1",
    productName: "Limestone",
    productDesc: "Limestone",
    hsnCode: "25210090",
    quantity: 20,
    qtyUnit: "MT",
    taxableAmount: 20000,
    cgstRate: 0,
    sgstRate: 0,
    igstRate: 5,
    cessRate: 0,
    cessNonadvol: 0,
  }],
  taxableValue: 20000,
  cgstAmount: 0,
  sgstAmount: 0,
  igstAmount: 1000,
  cessAmount: 0,
  otherValue: 0,
  totalInvoiceValue: 21000,
  transMode: "1",
  transDistanceKm: 100,
  transporterId: "",
  transporterName: "",
  vehicleNumber: "AP39AB1234",
  vehicleType: "R",
  transDocNumber: "",
  transDocDate: "",
  validationErrors: [],
  validationWarnings: [],
  portalCheckNotes: [],
  notes: "Test fixture",
});

describe("E-Way Bill generation regression coverage", () => {
  it("maps a complete record into a structurally valid NIC bulk payload without truncating values", () => {
    const record = validRecord();
    const built = buildNicBulkExportPayload([record], record.fromGstin);

    expect(built.errors).toEqual([]);
    expect(built.envelope.billLists[0].docNo).toBe("INV-001");
    expect(built.envelope.billLists[0].fromPincode).toBe(522001);
    expect(built.envelope.billLists[0].itemList[0].qtyUnit).toBe("MTS");
  });

  it("rejects malformed PIN values instead of stripping non-digits into another value", () => {
    const record = validRecord();
    record.toAddress.pinCode = "50A001";

    const payload = mapRecordToNicPayload(record, record.fromGstin);
    expect(Number.isNaN(payload.toPincode)).toBe(true);
    expect(buildNicBulkExportPayload([record], record.fromGstin).errors.join(" ")).toContain("toPincode must be 6 digits");
  });

  it("rejects overlength document numbers instead of silently truncating them", () => {
    const record = validRecord();
    record.docNumber = "DOCUMENT-NUMBER-TOO-LONG";

    const payload = mapRecordToNicPayload(record, record.fromGstin);
    expect(payload.docNo).toBe(record.docNumber);
    expect(buildNicBulkExportPayload([record], record.fromGstin).errors.join(" ")).toContain("16-character NIC limit");
  });

  it("requires complete party addresses and consistent goods taxable totals", () => {
    const record = validRecord();
    record.fromAddress.line1 = "";
    record.items![0].taxableAmount = 19000;

    const report = validateEwayBillRecord(record);
    expect(report.structuralErrors).toContain("Supplier (From) address line 1 is missing.");
    expect(report.structuralErrors).toContain("Goods line taxable total does not match the document taxable value. Review each goods line.");
  });

  it("blocks cloud JSON export while structural validation errors remain", async () => {
    const record = validRecord();
    record.toAddress.pinCode = "";
    await expect(exportCloudEwayBills([{
      uid: record.uid,
      record,
      revision: 1,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    }], record.fromGstin)).rejects.toThrow("E-Way Bill export blocked");
  });
});
