import { PDFDocument } from "pdf-lib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AdvanceAllocationRecord,
  BusinessProfile,
  Customer,
  DeliveryChallan,
  Dispatch,
  DocumentRelation,
  EwayBillEvent,
  EwayBillRecord,
  ExpenseRecord,
  PaymentRecord,
  PurchaseInvoice,
  PurchaseOrder,
  SalesInvoice,
  SalesOrder,
  Supplier,
} from "../../db/types";
import {
  cancelCloudSalesDocument,
  finalizeCloudSalesInvoice,
  saveCloudSalesInvoiceDraft,
} from "../cloudSalesInvoices";
import {
  cancelCloudPurchaseInvoice,
  finalizeCloudPurchaseInvoice,
  saveCloudPurchaseInvoiceDraft,
} from "../cloudPurchaseInvoices";
import { saveCloudExpense } from "../cloudExpenses";
import { saveCloudDispatch } from "../cloudDispatches";
import { deleteCloudEwb } from "../cloudEwayBills";
import { reallocateCloudPayment, recordCloudPayment } from "../cloudFinance";
import {
  computeFinancialReport,
  computeUnifiedExpenses,
  getSalesInvoiceAdjustedOutstanding,
} from "../finance";
import { getFinancialYear } from "../format";
import { calculateGstDocument, detectPurchaseOrderMismatches } from "../gst";
import { generateSalesDocumentPdf } from "../pdf/invoicePdf";
import { generatePurchaseOrderPdf, generateSalesOrderPdf } from "../pdf/orderPdf";
import {
  generateDeliveryChallanPdf,
  generateEwayBillSummaryPdf,
} from "../pdf/transportPdf";
import {
  generateOutstandingReportPdf,
  generatePartyLedgerPdf,
} from "../pdf/financePdf";

interface StoredRow {
  uid: string;
  record: Record<string, unknown>;
  revision: number;
  createdAt: string;
  updatedAt: string;
}

function createInMemoryCloudFetch() {
  const tables = new Map<string, Map<string, StoredRow>>();

  const ensureTable = (name: string) => {
    let map = tables.get(name);
    if (!map) {
      map = new Map();
      tables.set(name, map);
    }
    return map;
  };

  const seed = <T extends { uid: string }>(table: string, record: T, revision = 1) => {
    const now = "2026-12-26T00:00:00.000Z";
    ensureTable(table).set(record.uid, {
      uid: record.uid,
      record: structuredClone(record) as unknown as Record<string, unknown>,
      revision,
      createdAt: now,
      updatedAt: now,
    });
  };

  const getRow = (table: string, uid: string): StoredRow | undefined =>
    tables.get(table)?.get(uid);

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const urlStr = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const url = new URL(urlStr, "https://stoneledger.test");
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.pathname === "/api/data/batch" && method === "POST") {
      const body = JSON.parse(String(init?.body ?? "{}")) as {
        operations: Array<{
          action: "create" | "update" | "delete";
          table: string;
          uid: string;
          expectedRevision: number;
          record?: Record<string, unknown>;
        }>;
      };
      const ts = new Date().toISOString();
      const results: Array<{ table: string; uid: string; action: string; revision: number | null }> = [];
      for (const op of body.operations) {
        const map = ensureTable(op.table);
        const existing = map.get(op.uid);
        if (op.action === "create") {
          if (existing) return json({ error: "Already exists", code: "REVISION_CONFLICT" }, 409);
          map.set(op.uid, {
            uid: op.uid,
            record: structuredClone(op.record ?? { uid: op.uid }),
            revision: 1,
            createdAt: ts,
            updatedAt: ts,
          });
          results.push({ table: op.table, uid: op.uid, action: "create", revision: 1 });
        } else if (op.action === "update") {
          if (!existing || existing.revision !== op.expectedRevision) {
            return json({ error: "Revision conflict", code: "REVISION_CONFLICT" }, 409);
          }
          map.set(op.uid, {
            uid: op.uid,
            record: structuredClone(op.record ?? existing.record),
            revision: existing.revision + 1,
            createdAt: existing.createdAt,
            updatedAt: ts,
          });
          results.push({ table: op.table, uid: op.uid, action: "update", revision: existing.revision + 1 });
        } else {
          if (!existing || existing.revision !== op.expectedRevision) {
            return json({ error: "Revision conflict", code: "REVISION_CONFLICT" }, 409);
          }
          map.delete(op.uid);
          results.push({ table: op.table, uid: op.uid, action: "delete", revision: null });
        }
      }
      return json({ success: true, committedAt: ts, results });
    }

    const match = url.pathname.match(/^\/api\/data\/([^/]+)(?:\/([^/]+))?$/);
    if (match) {
      const table = decodeURIComponent(match[1]);
      const uid = match[2] ? decodeURIComponent(match[2]) : null;
      const map = ensureTable(table);
      if (!uid && method === "GET") {
        const rows = Array.from(map.values());
        return json({
          table,
          records: rows,
          limit: 500,
          offset: 0,
          total: rows.length,
          hasMore: false,
        });
      }
      if (uid && method === "GET") {
        const row = map.get(uid);
        if (!row) return json({ error: "Not found" }, 404);
        return json({ table, ...row });
      }
    }

    return json({ error: `Unhandled ${method} ${url.pathname}` }, 404);
  });

  return { fetchMock, seed, getRow };
}

const BUSINESS_PROFILE: BusinessProfile = {
  uid: "biz_1",
  legalName: "Sri Sai Baba Mineral Traders & Logistics Private Limited",
  tradeName: "Sri Sai Baba Traders",
  gstin: "37ABFCS1234A1Z5",
  pan: "ABFCS1234A",
  gstRegistrationType: "regular",
  address: {
    line1: "Plot 42, Industrial Estate, Bethamcherla Road",
    city: "Nandyal",
    state: "Andhra Pradesh",
    stateCode: "37",
    pinCode: "518599",
  },
  mobile: "9876543210",
  email: "accounts@srisaitraders.example",
  bankDetails: {
    bankName: "State Bank of India",
    accountNumber: "123456789012",
    ifsc: "SBIN0001234",
    branch: "Bethamcherla",
  },
  authorizedSignatory: "Proprietor",
  activeFinancialYear: "2026-27",
  invoiceNumberingFormat: {
    prefix: "SL-INV",
    separator: "/",
    includeFY: true,
    padding: 4,
  },
  documentFormats: {},
  isActive: true,
  version: 1,
  createdAt: "2026-04-01T00:00:00.000Z",
  updatedAt: "2026-04-01T00:00:00.000Z",
};

const CUSTOMER: Customer = {
  uid: "cust_1",
  legalName: "Katwa Cements & Heavy Mineral Industries Private Limited",
  tradeName: "Katwa Cements",
  gstin: "29AABCK1234F1Z2",
  contactPerson: "Accounts Manager",
  billingAddress: {
    line1: "Plot No. 782, Crystal Industrial Park",
    city: "Belagavi",
    state: "Karnataka",
    stateCode: "29",
    pinCode: "590006",
  },
  deliveryAddresses: [],
  mobile: "9123456789",
  email: "ap@katwacements.example",
  paymentTermsDays: 15,
  openingBalance: 0,
  openingBalanceType: "dr",
  notes: "",
  isActive: true,
  createdAt: "2026-04-01T00:00:00.000Z",
  updatedAt: "2026-04-01T00:00:00.000Z",
};

const SUPPLIER: Supplier = {
  uid: "sup_1",
  factoryName: "Deccan Limestone Quarry & Crushing Factory",
  legalName: "Deccan Limestone Pvt Ltd",
  gstin: "37AABCD1234M1Z8",
  contactPerson: "Plant Head",
  address: {
    line1: "Survey 101, Rangapuram Quarry",
    city: "Bethamcherla",
    state: "Andhra Pradesh",
    stateCode: "37",
    pinCode: "518598",
  },
  locations: [],
  phone: "9988776655",
  email: "billing@deccanquarry.example",
  paymentTermsDays: 10,
  openingBalance: 0,
  openingBalanceType: "cr",
  notes: "",
  isActive: true,
  createdAt: "2026-04-01T00:00:00.000Z",
  updatedAt: "2026-04-01T00:00:00.000Z",
};

function makeSalesInvoiceFixture(overrides: Partial<SalesInvoice>): SalesInvoice {
  return {
    uid: "sinv_fixture",
    invoiceNumber: "SL-INV/2026-27/0099",
    financialYear: "2026-27",
    invoiceDate: "2026-05-01",
    documentKind: "tax_invoice",
    transactionModel: "purchase_resale",
    dispatchUids: [],
    customerUid: CUSTOMER.uid,
    businessSnapshot: {
      legalName: BUSINESS_PROFILE.legalName,
      tradeName: BUSINESS_PROFILE.tradeName,
      gstin: BUSINESS_PROFILE.gstin,
      pan: BUSINESS_PROFILE.pan,
      address: BUSINESS_PROFILE.address,
      mobile: BUSINESS_PROFILE.mobile,
      email: BUSINESS_PROFILE.email,
      bankDetails: BUSINESS_PROFILE.bankDetails,
      authorizedSignatory: BUSINESS_PROFILE.authorizedSignatory,
    },
    billToSnapshot: {
      uid: CUSTOMER.uid,
      legalName: CUSTOMER.legalName,
      tradeName: CUSTOMER.tradeName,
      gstin: CUSTOMER.gstin,
      address: CUSTOMER.billingAddress,
    },
    shipToSnapshot: {
      uid: CUSTOMER.uid,
      legalName: CUSTOMER.legalName,
      tradeName: CUSTOMER.tradeName,
      gstin: CUSTOMER.gstin,
      address: CUSTOMER.billingAddress,
    },
    placeOfSupplyStateCode: "29",
    placeOfSupplyStateName: "Karnataka",
    supplyType: "inter_state",
    isInterState: true,
    reverseCharge: false,
    items: [],
    subtotal: 10000,
    lineDiscountTotal: 0,
    invoiceDiscountPercent: 0,
    invoiceDiscountAmount: 0,
    discountTotal: 0,
    taxableValue: 10000,
    cgstTotal: 0,
    sgstTotal: 0,
    igstTotal: 500,
    taxTotal: 500,
    roundOffEnabled: true,
    roundOff: 0,
    totalAmount: 10500,
    amountInWords: "",
    receivedAmount: 0,
    balanceDue: 10500,
    dueDate: "2026-05-16",
    termsAndConditions: "",
    declaration: "",
    isImmutable: true,
    status: "finalized",
    notes: "",
    createdAt: "2026-05-01T00:00:00.000Z",
    updatedAt: "2026-05-01T00:00:00.000Z",
    ...overrides,
  };
}

function makeOrderLineItems(count: number, interState: boolean) {
  return Array.from({ length: count }, (_, i) => {
    const qty = 12.5;
    const rate = 1200 + i * 10;
    const taxable = qty * rate;
    const gst = taxable * 0.05;
    return {
      id: `li_${i + 1}`,
      productUid: `prod_${i + 1}`,
      productName: `Calcined Dolomite & High-Purity Limestone Aggregate Grade ${i + 1}`,
      description: `Crushed industrial grade batch specification #${i + 100} for cement kiln feed`,
      hsnCode: "25210090",
      unit: "MT",
      quantity: qty,
      dispatchedQuantity: 0,
      rate,
      discountPercent: 0,
      discountAmount: 0,
      taxableValue: taxable,
      gstRatePercent: 5,
      cgstAmount: interState ? 0 : gst / 2,
      sgstAmount: interState ? 0 : gst / 2,
      igstAmount: interState ? gst : 0,
      totalAmount: taxable + gst,
    };
  });
}

function makeInvoiceLineItems(count: number) {
  return Array.from({ length: count }, (_, i) => {
    const qty = 12.5;
    const rate = 1200 + i * 10;
    const taxable = qty * rate;
    const igst = taxable * 0.05;
    return {
      id: `li_${i + 1}`,
      productUid: `prod_${i + 1}`,
      productName: `Calcined Dolomite & High-Purity Limestone Aggregate Grade ${i + 1}`,
      description: `Crushed industrial grade batch specification #${i + 100} for cement kiln feed`,
      hsnCode: "25210090",
      unit: "MT",
      quantity: qty,
      rate,
      discountPercent: 0,
      discountAmount: 0,
      taxableValue: taxable,
      gstRatePercent: 5,
      gstRateConfigured: true,
      cgstRate: 0,
      cgstAmount: 0,
      sgstRate: 0,
      sgstAmount: 0,
      igstRate: 5,
      igstAmount: igst,
      lineTotal: taxable + igst,
    };
  });
}

describe("ERP QA regression suite — cloud workflow invariants", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("keeps draft Tax Invoice balanceDue at 0 on edit, finalizes, tracks partial/full payment, and blocks invalid cancellation", async () => {
    const cloud = createInMemoryCloudFetch();
    cloud.seed("businessProfiles", BUSINESS_PROFILE);
    cloud.seed("customers", CUSTOMER);
    globalThis.fetch = cloud.fetchMock;

    const draft = await saveCloudSalesInvoiceDraft({
      documentKind: "tax_invoice",
      invoiceDate: "2026-06-15",
      transactionModel: "purchase_resale",
      customerUid: CUSTOMER.uid,
      placeOfSupplyStateCode: "29",
      vehicleNumber: "ap 39 zz 3344",
      lines: [
        {
          id: "l1",
          productUid: "p1",
          productName: "Limestone",
          hsnCode: "25210090",
          unit: "MT",
          quantity: 10,
          rate: 1000,
          gstRatePercent: 5,
        },
      ],
    });
    expect(draft.balanceDue).toBe(0);
    expect(draft.vehicleNumber).toBe("AP39ZZ3344");

    // Edit draft: balanceDue MUST remain 0 until finalized
    const draftRow = cloud.getRow("salesInvoices", draft.uid)!;
    const edited = await saveCloudSalesInvoiceDraft(
      {
        documentKind: "tax_invoice",
        invoiceDate: "2026-06-16",
        transactionModel: "purchase_resale",
        customerUid: CUSTOMER.uid,
        placeOfSupplyStateCode: "29",
        lines: [
          {
            id: "l1",
            productUid: "p1",
            productName: "Limestone",
            hsnCode: "25210090",
            unit: "MT",
            quantity: 20,
            rate: 1000,
            gstRatePercent: 5,
          },
        ],
      },
      {
        uid: draft.uid,
        record: draftRow.record as unknown as SalesInvoice,
        revision: draftRow.revision,
        createdAt: draftRow.createdAt,
        updatedAt: draftRow.updatedAt,
      },
    );
    expect(edited.totalAmount).toBe(21000);
    expect(edited.balanceDue).toBe(0);

    // Finalize -> receivable becomes active (21,000)
    const editedRow = cloud.getRow("salesInvoices", draft.uid)!;
    const finalized = await finalizeCloudSalesInvoice({
      uid: draft.uid,
      record: editedRow.record as unknown as SalesInvoice,
      revision: editedRow.revision,
      createdAt: editedRow.createdAt,
      updatedAt: editedRow.updatedAt,
    });
    expect(finalized.status).toBe("finalized");
    expect(finalized.balanceDue).toBe(21000);

    // Record partial payment (10,000)
    await recordCloudPayment({
      paymentDate: "2026-06-20",
      paymentType: "customer_receipt",
      partyType: "customer",
      partyUid: CUSTOMER.uid,
      mode: "bank_transfer",
      amount: 10000,
      allocations: [{ targetType: "sales_invoice", targetUid: finalized.uid, allocatedAmount: 10000 }],
    });

    const afterPartial = cloud.getRow("salesInvoices", finalized.uid)!;
    expect((afterPartial.record as unknown as SalesInvoice).receivedAmount).toBe(10000);
    expect((afterPartial.record as unknown as SalesInvoice).balanceDue).toBe(11000);
    expect((afterPartial.record as unknown as SalesInvoice).status).toBe("partially_paid");

    // Cancelling paid tax invoice MUST be blocked
    await expect(
      cancelCloudSalesDocument(
        {
          uid: finalized.uid,
          record: afterPartial.record as unknown as SalesInvoice,
          revision: afterPartial.revision,
          createdAt: afterPartial.createdAt,
          updatedAt: afterPartial.updatedAt,
        },
        "Testing cancellation block",
      ),
    ).rejects.toThrow(/recorded receipts/i);

    // Record remaining payment (11,000)
    await recordCloudPayment({
      paymentDate: "2026-06-25",
      paymentType: "customer_receipt",
      partyType: "customer",
      partyUid: CUSTOMER.uid,
      mode: "upi",
      amount: 11000,
      allocations: [{ targetType: "sales_invoice", targetUid: finalized.uid, allocatedAmount: 11000 }],
    });
    const afterFull = cloud.getRow("salesInvoices", finalized.uid)!.record as unknown as SalesInvoice;
    expect(afterFull.receivedAmount).toBe(21000);
    expect(afterFull.balanceDue).toBe(0);
    expect(afterFull.status).toBe("paid");
  });

  it("blocks cancelling a finalized Tax Invoice with active advance allocation or linked Credit/Debit Note even if receivedAmount is 0", async () => {
    const cloud = createInMemoryCloudFetch();
    const inv = makeSalesInvoiceFixture({ uid: "sinv_adv" });
    const advAlloc: AdvanceAllocationRecord = {
      uid: "aa_1",
      advanceUid: "adv_1",
      advanceNumber: "SL-ADV/2026-27/0001",
      partyType: "customer",
      partyUid: CUSTOMER.uid,
      targetType: "sales_invoice",
      targetUid: inv.uid,
      targetNumber: inv.invoiceNumber,
      allocatedAmount: 2000,
      allocationDate: "2026-05-02",
      status: "active",
      createdAt: "2026-05-02T00:00:00.000Z",
      updatedAt: "2026-05-02T00:00:00.000Z",
    };
    cloud.seed("salesInvoices", inv);
    cloud.seed("advanceAllocations", advAlloc);
    globalThis.fetch = cloud.fetchMock;

    await expect(
      cancelCloudSalesDocument(
        { uid: inv.uid, record: inv, revision: 1, createdAt: inv.createdAt, updatedAt: inv.updatedAt },
        "Attempt cancel with advance",
      ),
    ).rejects.toThrow(/advance allocations/i);

    // Clear advance allocation and add active Credit Note instead
    const cloud2 = createInMemoryCloudFetch();
    cloud2.seed("salesInvoices", inv);
    cloud2.seed(
      "salesInvoices",
      makeSalesInvoiceFixture({
        uid: "cn_1",
        invoiceNumber: "SL-CN/2026-27/0001",
        documentKind: "credit_note",
        originalInvoiceUid: inv.uid,
        totalAmount: 1000,
      }),
    );
    globalThis.fetch = cloud2.fetchMock;

    await expect(
      cancelCloudSalesDocument(
        { uid: inv.uid, record: inv, revision: 1, createdAt: inv.createdAt, updatedAt: inv.updatedAt },
        "Attempt cancel with credit note",
      ),
    ).rejects.toThrow(/Credit\/Debit Notes/i);
  });

  it("blocks moving Purchase Invoice draft across FY, blocks cancelling paid Purchase Invoice, and detects PO mismatches", async () => {
    const cloud = createInMemoryCloudFetch();
    cloud.seed("businessProfiles", BUSINESS_PROFILE);
    cloud.seed("suppliers", SUPPLIER);
    const po: PurchaseOrder = {
      uid: "po_1",
      orderNumber: "SL-PO/2026-27/0001",
      financialYear: "2026-27",
      orderDate: "2026-04-05",
      supplierUid: SUPPLIER.uid,
      supplierNameSnapshot: SUPPLIER.factoryName,
      supplierGstinSnapshot: SUPPLIER.gstin,
      supplierAddressSnapshot: SUPPLIER.address,
      businessSnapshot: {
        legalName: BUSINESS_PROFILE.legalName,
        tradeName: BUSINESS_PROFILE.tradeName,
        gstin: BUSINESS_PROFILE.gstin,
        pan: BUSINESS_PROFILE.pan,
        address: BUSINESS_PROFILE.address,
        mobile: BUSINESS_PROFILE.mobile,
        email: BUSINESS_PROFILE.email,
        bankDetails: BUSINESS_PROFILE.bankDetails,
        authorizedSignatory: BUSINESS_PROFILE.authorizedSignatory,
      },
      transactionModel: "purchase_resale",
      placeOfSupplyStateCode: "37",
      isInterState: false,
      items: [
        {
          id: "pol_1",
          productUid: "p1",
          productName: "Limestone",
          description: "Limestone",
          hsnCode: "25210090",
          unit: "MT",
          quantity: 10,
          dispatchedQuantity: 0,
          rate: 500,
          discountPercent: 0,
          discountAmount: 0,
          taxableValue: 5000,
          gstRatePercent: 5,
          cgstAmount: 125,
          sgstAmount: 125,
          igstAmount: 0,
          totalAmount: 5250,
        },
      ],
      totalQuantity: 10,
      receivedQuantity: 0,
      remainingQuantity: 10,
      subtotal: 5000,
      discountTotal: 0,
      taxableValue: 5000,
      cgstTotal: 125,
      sgstTotal: 125,
      igstTotal: 0,
      roundOff: 0,
      totalAmount: 5250,
      paymentTermsDays: 10,
      status: "confirmed",
      paymentStatus: "unpaid",
      notes: "",
      createdAt: "2026-04-05T00:00:00.000Z",
      updatedAt: "2026-04-05T00:00:00.000Z",
    };
    cloud.seed("purchaseOrders", po);
    globalThis.fetch = cloud.fetchMock;

    const piDraft = await saveCloudPurchaseInvoiceDraft({
      supplierInvoiceNumber: "DQ/1001",
      supplierInvoiceDate: "2026-04-10",
      invoiceDate: "2026-04-10",
      transactionModel: "purchase_resale",
      purchaseOrderUid: po.uid,
      supplierUid: SUPPLIER.uid,
      placeOfSupplyStateCode: "37",
      lines: [
        {
          id: "l1",
          sourceOrderLineId: "pol_1",
          productUid: "p1",
          productName: "Limestone",
          hsnCode: "25210090",
          unit: "MT",
          quantity: 12, // excess vs PO 10
          rate: 550, // higher rate vs PO 500
          gstRatePercent: 5,
        },
      ],
    });
    expect(piDraft.financialYear).toBe("2026-27");
    expect(piDraft.hasMismatch).toBe(true);

    // Moving date to 2026-03-31 (FY 2025-26) MUST fail
    const row = cloud.getRow("purchaseInvoices", piDraft.uid)!;
    await expect(
      saveCloudPurchaseInvoiceDraft(
        {
          supplierInvoiceNumber: "DQ/1001",
          supplierInvoiceDate: "2026-03-31",
          invoiceDate: "2026-03-31",
          transactionModel: "purchase_resale",
          purchaseOrderUid: po.uid,
          supplierUid: SUPPLIER.uid,
          placeOfSupplyStateCode: "37",
          lines: [
            {
              id: "l1",
              sourceOrderLineId: "pol_1",
              productUid: "p1",
              productName: "Limestone",
              hsnCode: "25210090",
              unit: "MT",
              quantity: 10,
              rate: 500,
              gstRatePercent: 5,
            },
          ],
        },
        {
          uid: piDraft.uid,
          record: row.record as unknown as PurchaseInvoice,
          revision: row.revision,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        },
      ),
    ).rejects.toThrow(/outside financial year 2026-27/i);

    // Finalize with mismatch acknowledgement -> pay -> cancel MUST be blocked
    const finalizedPi = await finalizeCloudPurchaseInvoice(
      {
        uid: piDraft.uid,
        record: row.record as unknown as PurchaseInvoice,
        revision: row.revision,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      },
      { acknowledgeMismatch: true, mismatchNote: "Weighbridge verified excess 2 MT" },
    );
    await recordCloudPayment({
      paymentDate: "2026-04-12",
      paymentType: "supplier_payment",
      partyType: "supplier",
      partyUid: SUPPLIER.uid,
      mode: "bank_transfer",
      amount: 1000,
      allocations: [{ targetType: "purchase_invoice", targetUid: finalizedPi.uid, allocatedAmount: 1000 }],
    });
    const paidPiRow = cloud.getRow("purchaseInvoices", finalizedPi.uid)!;
    await expect(
      cancelCloudPurchaseInvoice(
        {
          uid: finalizedPi.uid,
          record: paidPiRow.record as unknown as PurchaseInvoice,
          revision: paidPiRow.revision,
          createdAt: paidPiRow.createdAt,
          updatedAt: paidPiRow.updatedAt,
        },
        "Testing paid purchase cancellation",
      ),
    ).rejects.toThrow(/recorded payments/i);

    // Direct mismatch detector check
    const mismatches = detectPurchaseOrderMismatches({
      purchaseOrder: po,
      invoiceItems: finalizedPi.items,
      invoiceTaxableValue: finalizedPi.taxableValue,
      invoiceTaxTotal: finalizedPi.taxTotal ?? 0,
      invoiceTotalAmount: finalizedPi.totalAmount,
    });
    expect(mismatches.length).toBeGreaterThanOrEqual(2);
  });

  it("blocks moving an expense outside its assigned financial year", async () => {
    const cloud = createInMemoryCloudFetch();
    globalThis.fetch = cloud.fetchMock;

    const exp = await saveCloudExpense({
      expenseDate: "2026-04-10",
      category: "office_expenses",
      description: "Printer toner",
      amountBeforeGst: 1500,
      gstTreatment: "none",
      paymentMode: "cash",
      paidTo: "Local Stationery",
    });
    expect(exp.financialYear).toBe("2026-27");

    const row = cloud.getRow("expenses", exp.uid)!;
    await expect(
      saveCloudExpense(
        {
          expenseDate: "2026-03-31",
          category: "office_expenses",
          description: "Printer toner",
          amountBeforeGst: 1500,
          gstTreatment: "none",
          paymentMode: "cash",
          paidTo: "Local Stationery",
        },
        {
          uid: exp.uid,
          record: row.record as unknown as ExpenseRecord,
          revision: row.revision,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        },
      ),
    ).rejects.toThrow(/outside financial year 2026-27/i);
  });

  it("clears invoiceRequirementWarning on Dispatch edit when salesInvoiceUid is already linked", async () => {
    const cloud = createInMemoryCloudFetch();
    const inv = makeSalesInvoiceFixture({ uid: "sinv_d1", invoiceNumber: "SL-INV/2026-27/0005" });
    const dsp: Dispatch = {
      uid: "dsp_1",
      challanNumber: "DSP-2026-27/0001",
      financialYear: "2026-27",
      dispatchDate: "2026-06-01",
      salesInvoiceUid: inv.uid,
      salesInvoiceNumber: inv.invoiceNumber,
      vehicleNumber: "AP39ZZ3344",
      dispatchedQuantityMT: 25,
      receivedQuantityMT: 0,
      shortQuantityMT: 0,
      rejectedQuantityMT: 0,
      invoiceRequirementWarning: "Stale warning",
      status: "prepared",
      notes: "",
      createdAt: "2026-06-01T00:00:00.000Z",
      updatedAt: "2026-06-01T00:00:00.000Z",
    };
    cloud.seed("salesInvoices", inv);
    cloud.seed("dispatches", dsp);
    globalThis.fetch = cloud.fetchMock;

    const updated = await saveCloudDispatch(
      {
        dispatchDate: "2026-06-01",
        vehicleNumber: "AP39ZZ3344",
        dispatchedQuantityMT: 25,
        status: "dispatched",
      },
      { uid: dsp.uid, record: dsp, revision: 1, createdAt: dsp.createdAt, updatedAt: dsp.updatedAt },
    );
    expect(updated.salesInvoiceUid).toBe(inv.uid);
    expect(updated.invoiceRequirementWarning).toBe("");
  });

  it("atomically unlinks deliveryChallans and deletes documentRelations when deleting a draft E-Way Bill", async () => {
    const cloud = createInMemoryCloudFetch();
    const ewb: EwayBillRecord = {
      uid: "ewb_1",
      localRefNumber: "SL-EWB/2026-27/0001",
      financialYear: "2026-27",
      schemaVersion: "1.0.0421",
      sourceType: "delivery_challan",
      sourceUid: "dc_1",
      sourceNumber: "SL-DC/2026-27/0001",
      status: "local_draft",
      supplyType: "O",
      subSupplyType: "1",
      docType: "CHL",
      docNumber: "SL-DC/2026-27/0001",
      docDate: "2026-06-10",
      fromGstin: BUSINESS_PROFILE.gstin,
      fromTradeName: BUSINESS_PROFILE.tradeName,
      fromAddress: BUSINESS_PROFILE.address,
      toGstin: CUSTOMER.gstin,
      toTradeName: CUSTOMER.tradeName,
      toAddress: CUSTOMER.billingAddress,
      hsnCode: "25210090",
      productName: "Limestone",
      productDescription: "Limestone",
      quantity: 20,
      unit: "MT",
      taxableValue: 20000,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: 1000,
      totalInvoiceValue: 21000,
      transMode: "1",
      transDistanceKm: 180,
      transporterId: "",
      transporterName: "Deccan Carriers",
      vehicleNumber: "AP39ZZ3344",
      vehicleType: "R",
      transDocNumber: "LR-1",
      transDocDate: "2026-06-10",
      validationErrors: [],
      notes: "",
      createdAt: "2026-06-10T00:00:00.000Z",
      updatedAt: "2026-06-10T00:00:00.000Z",
    };
    const ev: EwayBillEvent = {
      uid: "ewbe_1",
      ewayBillUid: ewb.uid,
      eventType: "draft_created",
      summary: "Created draft",
      actor: "user",
      createdAt: "2026-06-10T00:00:00.000Z",
      updatedAt: "2026-06-10T00:00:00.000Z",
    };
    const dc: DeliveryChallan = {
      uid: "dc_1",
      challanNumber: "SL-DC/2026-27/0001",
      financialYear: "2026-27",
      challanDate: "2026-06-10",
      reasonForMovement: "Supply",
      ewayBillUid: ewb.uid,
      ewayBillRef: ewb.localRefNumber,
      consignorName: BUSINESS_PROFILE.legalName,
      consignorAddress: BUSINESS_PROFILE.address,
      consigneeName: CUSTOMER.legalName,
      deliveryAddress: CUSTOMER.billingAddress,
      transporterName: "Deccan Carriers",
      vehicleNumber: "AP39ZZ3344",
      items: [],
      totalQuantity: 20,
      unit: "MT",
      remarks: "",
      status: "issued",
      createdAt: "2026-06-10T00:00:00.000Z",
      updatedAt: "2026-06-10T00:00:00.000Z",
    };
    const rel: DocumentRelation = {
      uid: "rel_ewb_1",
      sourceType: "delivery_challan",
      sourceUid: dc.uid,
      sourceNumber: dc.challanNumber,
      targetType: "eway_bill",
      targetUid: ewb.uid,
      targetNumber: ewb.localRefNumber,
      relationType: "challan_to_ewb",
      createdAt: "2026-06-10T00:00:00.000Z",
    };
    cloud.seed("ewayBills", ewb);
    cloud.seed("ewayBillEvents", ev);
    cloud.seed("deliveryChallans", dc);
    cloud.seed("documentRelations", rel);
    globalThis.fetch = cloud.fetchMock;

    await deleteCloudEwb({ uid: ewb.uid, record: ewb, revision: 1, createdAt: ewb.createdAt, updatedAt: ewb.updatedAt });

    expect(cloud.getRow("ewayBills", ewb.uid)).toBeUndefined();
    expect(cloud.getRow("ewayBillEvents", ev.uid)).toBeUndefined();
    expect(cloud.getRow("documentRelations", rel.uid)).toBeUndefined();
    const updatedDc = cloud.getRow("deliveryChallans", dc.uid)!.record as unknown as DeliveryChallan;
    expect(updatedDc.ewayBillUid).toBeUndefined();
    expect(updatedDc.ewayBillRef).toBeUndefined();
  });

  it("enforces the 40-operation atomic batch guard inside reallocateCloudPayment", async () => {
    const cloud = createInMemoryCloudFetch();
    const payment: PaymentRecord = {
      uid: "pay_big",
      referenceNumber: "SL-REC/2026-27/0050",
      financialYear: "2026-27",
      paymentType: "customer_receipt",
      direction: "received_from_customer",
      partyType: "customer",
      partyUid: CUSTOMER.uid,
      partyNameSnapshot: CUSTOMER.legalName,
      paymentDate: "2026-07-01",
      currency: "INR",
      mode: "bank_transfer",
      amount: 25000,
      allocatedAmount: 0,
      unallocatedAmount: 25000,
      allocations: [],
      status: "posted",
      notes: "",
      createdAt: "2026-07-01T00:00:00.000Z",
      updatedAt: "2026-07-01T00:00:00.000Z",
    };
    cloud.seed("payments", payment);

    const newAllocs = Array.from({ length: 22 }, (_, i) => {
      const inv = makeSalesInvoiceFixture({
        uid: `sinv_b_${i}`,
        invoiceNumber: `SL-INV/2026-27/${String(i + 1).padStart(4, "0")}`,
        subtotal: 1000,
        taxableValue: 1000,
        igstTotal: 50,
        taxTotal: 50,
        totalAmount: 1050,
        balanceDue: 1050,
      });
      cloud.seed("salesInvoices", inv);
      return { targetType: "sales_invoice" as const, targetUid: inv.uid, allocatedAmount: 1000 };
    });
    globalThis.fetch = cloud.fetchMock;

    await expect(
      reallocateCloudPayment(payment.uid, newAllocs, "Exceeds batch cap"),
    ).rejects.toThrow(/too many rows/i);
  });
});

describe("ERP QA — financial reporting, FY boundaries, and GST edge cases", () => {
  it("attributes bill_to_ship_to credit/debit notes to billToShipToRevenueExGst without touching resaleRevenueExGst", () => {
    const baseInv = makeSalesInvoiceFixture({
      uid: "inv_btst",
      invoiceNumber: "SL-INV/2026-27/0010",
      invoiceDate: "2026-05-10",
      transactionModel: "bill_to_ship_to",
      subtotal: 100000,
      taxableValue: 100000,
      igstTotal: 5000,
      taxTotal: 5000,
      totalAmount: 105000,
      balanceDue: 105000,
    });
    const cn = makeSalesInvoiceFixture({
      ...baseInv,
      uid: "cn_btst",
      invoiceNumber: "SL-CN/2026-27/0001",
      documentKind: "credit_note",
      originalInvoiceUid: baseInv.uid,
      taxableValue: 10000,
      igstTotal: 500,
      taxTotal: 500,
      totalAmount: 10500,
    });
    const dn = makeSalesInvoiceFixture({
      ...baseInv,
      uid: "dn_btst",
      invoiceNumber: "SL-DN/2026-27/0001",
      documentKind: "debit_note",
      originalInvoiceUid: baseInv.uid,
      taxableValue: 2000,
      igstTotal: 100,
      taxTotal: 100,
      totalAmount: 2100,
    });

    const report = computeFinancialReport({
      financialYear: "2026-27",
      dateFrom: "2026-04-01",
      dateTo: "2027-03-31",
      asOfDate: "2026-12-26",
      salesInvoices: [baseInv, cn, dn],
      purchaseInvoices: [],
      purchaseOrders: [],
      salesOrders: [],
      trips: [],
      lorryHires: [],
      payments: [],
      advances: [],
      manualExpenses: [],
      openingBalances: [],
      adjustments: [],
      customers: [CUSTOMER],
      suppliers: [SUPPLIER],
      transporters: [],
    });

    expect(report.profitAndLoss.resaleRevenueExGst).toBe(0);
    expect(report.profitAndLoss.billToShipToRevenueExGst).toBe(92000); // 100000 - 10000 + 2000
    expect(getSalesInvoiceAdjustedOutstanding(baseInv, [baseInv, cn, dn])).toBe(96600); // 105000 - 10500 + 2100
  });

  it("handles Mar 31 / Apr 1 financial year boundaries in local time and avoids double-counting Lorry Hire expenses", () => {
    expect(getFinancialYear("2026-03-31")).toBe("2025-26");
    expect(getFinancialYear("2026-04-01")).toBe("2026-27");

    const unified = computeUnifiedExpenses({
      manualExpenses: [
        {
          uid: "exp_lh_dup",
          expenseNumber: "SL-EXP/2026-27/0001",
          financialYear: "2026-27",
          expenseDate: "2026-05-01",
          category: "lorry_freight",
          description: "Linked lorry freight",
          amountBeforeGst: 15000,
          gstAmount: 0,
          gstTreatment: "none",
          amount: 15000,
          paidAmount: 0,
          balanceDue: 15000,
          paymentStatus: "unpaid",
          paymentMode: "bank_transfer",
          paidTo: "Transporter",
          sourceType: "lorry_hire",
          sourceUid: "lh_1",
          status: "posted",
          notes: "",
          createdAt: "2026-05-01T00:00:00.000Z",
          updatedAt: "2026-05-01T00:00:00.000Z",
        },
      ],
      lorryHires: [
        {
          uid: "lh_1",
          voucherNumber: "SL-LH/2026-27/0001",
          financialYear: "2026-27",
          hireDate: "2026-05-01",
          transporterUid: "t1",
          transporterName: "Transporter",
          vehicleNumber: "AP39ZZ3344",
          totalFreight: 15000,
          advancePaid: 0,
          balancePayable: 15000,
          status: "confirmed",
          notes: "",
          createdAt: "2026-05-01T00:00:00.000Z",
          updatedAt: "2026-05-01T00:00:00.000Z",
        } as never,
      ],
      trips: [],
    });
    expect(unified).toHaveLength(1);
    expect(unified[0].totalAmount).toBe(15000);
  });

  it("validates GST calculations for intra/inter-state, missing rates, decimal quantities, zero/negative lines, and rounding", () => {
    const intra = calculateGstDocument({
      supplierStateCode: "37",
      placeOfSupplyStateCode: "37",
      lines: [
        {
          id: "l1",
          productUid: "p1",
          productName: "Limestone",
          hsnCode: "25210090",
          unit: "MT",
          quantity: 1.333,
          rate: 999.99,
          gstRatePercent: 5,
        },
      ],
      roundOffEnabled: true,
      requireGstRateForAllLines: true,
    });
    expect(intra.isInterState).toBe(false);
    expect(intra.cgstTotal).toBe(intra.sgstTotal);
    expect(intra.igstTotal).toBe(0);
    expect(Math.abs(intra.totalAmount - Math.round(intra.totalAmount))).toBe(0);

    const missingRate = calculateGstDocument({
      supplierStateCode: "37",
      placeOfSupplyStateCode: "29",
      lines: [
        {
          id: "l1",
          productUid: "p1",
          productName: "Unconfigured Item",
          hsnCode: "25210090",
          unit: "MT",
          quantity: 5,
          rate: 100,
          gstRatePercent: null,
        },
      ],
      requireGstRateForAllLines: true,
    });
    expect(missingRate.validForFinalization).toBe(false);
    expect(missingRate.validationErrors.length).toBeGreaterThan(0);

    const zeroOrNeg = calculateGstDocument({
      supplierStateCode: "37",
      placeOfSupplyStateCode: "29",
      lines: [
        {
          id: "l1",
          productUid: "p1",
          productName: "Bad Qty",
          hsnCode: "25210090",
          unit: "MT",
          quantity: -2,
          rate: 100,
          gstRatePercent: 5,
        },
      ],
      requireGstRateForAllLines: true,
    });
    expect(zeroOrNeg.validForFinalization).toBe(false);
  });
});

describe("ERP QA — PDF generation smoke tests (long names, multi-page, Crore+ INR)", () => {
  it("generates valid multi-page A4 PDFs without overflow or crashes", async () => {
    const croreTotal = 12345678.9;
    const invItems = makeInvoiceLineItems(26);
    const poItems = makeOrderLineItems(26, false);
    const soItems = makeOrderLineItems(26, true);

    const invDoc = makeSalesInvoiceFixture({
      uid: "sinv_pdf",
      invoiceNumber: "SL-INV/2026-27/0999",
      invoiceDate: "2026-12-26",
      vehicleNumber: "AP39ZZ3344",
      items: invItems,
      subtotal: croreTotal,
      taxableValue: croreTotal,
      igstTotal: croreTotal * 0.05,
      taxTotal: croreTotal * 0.05,
      roundOff: 0.15,
      totalAmount: Math.round(croreTotal * 1.05),
      amountInWords: "One Crore Twenty Nine Lakh Sixty Two Thousand Nine Hundred Sixty Three Only",
      balanceDue: Math.round(croreTotal * 1.05),
      dueDate: "2027-01-10",
      termsAndConditions: "Subject to Nandyal jurisdiction.",
      declaration: "We declare that this invoice shows the actual price of the goods described.",
    });

    const poDoc: PurchaseOrder = {
      uid: "po_pdf",
      orderNumber: "SL-PO/2026-27/0999",
      financialYear: "2026-27",
      orderDate: "2026-12-26",
      supplierUid: SUPPLIER.uid,
      supplierNameSnapshot: SUPPLIER.factoryName,
      supplierGstinSnapshot: SUPPLIER.gstin,
      supplierAddressSnapshot: SUPPLIER.address,
      businessSnapshot: invDoc.businessSnapshot,
      transactionModel: "purchase_resale",
      placeOfSupplyStateCode: "37",
      isInterState: false,
      items: poItems,
      totalQuantity: poItems.reduce((s, x) => s + x.quantity, 0),
      receivedQuantity: 0,
      remainingQuantity: poItems.reduce((s, x) => s + x.quantity, 0),
      subtotal: croreTotal,
      discountTotal: 0,
      taxableValue: croreTotal,
      cgstTotal: croreTotal * 0.025,
      sgstTotal: croreTotal * 0.025,
      igstTotal: 0,
      roundOff: 0,
      totalAmount: Math.round(croreTotal * 1.05),
      paymentTermsDays: 10,
      status: "confirmed",
      paymentStatus: "unpaid",
      notes: "Deliver across scheduled trucks.",
      createdAt: "2026-12-26T00:00:00.000Z",
      updatedAt: "2026-12-26T00:00:00.000Z",
    };

    const soDoc: SalesOrder = {
      uid: "so_pdf",
      orderNumber: "SL-SO/2026-27/0999",
      financialYear: "2026-27",
      orderDate: "2026-12-26",
      customerUid: CUSTOMER.uid,
      billingPartyUid: CUSTOMER.uid,
      customerNameSnapshot: CUSTOMER.legalName,
      customerGstinSnapshot: CUSTOMER.gstin,
      billingAddressSnapshot: CUSTOMER.billingAddress,
      deliveryAddressSnapshot: CUSTOMER.billingAddress,
      businessSnapshot: invDoc.businessSnapshot,
      transactionModel: "purchase_resale",
      placeOfSupplyStateCode: "29",
      isInterState: true,
      items: soItems,
      totalQuantity: soItems.reduce((s, x) => s + x.quantity, 0),
      dispatchedQuantity: 0,
      remainingQuantity: soItems.reduce((s, x) => s + x.quantity, 0),
      subtotal: croreTotal,
      discountTotal: 0,
      taxableValue: croreTotal,
      cgstTotal: 0,
      sgstTotal: 0,
      igstTotal: croreTotal * 0.05,
      roundOff: 0,
      totalAmount: Math.round(croreTotal * 1.05),
      paymentTermsDays: 15,
      status: "confirmed",
      paymentStatus: "unpaid",
      notes: "Long multi-page order verification.",
      createdAt: "2026-12-26T00:00:00.000Z",
      updatedAt: "2026-12-26T00:00:00.000Z",
    };

    const dcDoc: DeliveryChallan = {
      uid: "dc_pdf",
      challanNumber: "SL-DC/2026-27/0999",
      financialYear: "2026-27",
      challanDate: "2026-12-26",
      reasonForMovement: "Supply of Limestone Aggregates",
      businessSnapshot: invDoc.businessSnapshot,
      consignorName: BUSINESS_PROFILE.legalName,
      consignorGstin: BUSINESS_PROFILE.gstin,
      consignorAddress: BUSINESS_PROFILE.address,
      consigneeName: CUSTOMER.legalName,
      consigneeGstin: CUSTOMER.gstin,
      deliveryAddress: CUSTOMER.billingAddress,
      transporterName: "Sri Venkateswara Roadlines Pvt Ltd",
      vehicleNumber: "AP39ZZ3344",
      items: invItems.map((l) => ({
        id: l.id,
        productUid: l.productUid,
        productName: l.productName,
        description: l.description,
        hsnCode: l.hsnCode,
        unit: l.unit,
        quantity: l.quantity,
      })),
      totalQuantity: invItems.reduce((s, x) => s + x.quantity, 0),
      unit: "MT",
      remarks: "Multi-page DC pagination check.",
      status: "issued",
      createdAt: "2026-12-26T00:00:00.000Z",
      updatedAt: "2026-12-26T00:00:00.000Z",
    };

    const ewbDoc: EwayBillRecord = {
      uid: "ewb_pdf",
      localRefNumber: "SL-EWB/2026-27/0999",
      financialYear: "2026-27",
      schemaVersion: "1.0.0421",
      sourceType: "sales_invoice",
      sourceUid: invDoc.uid,
      sourceNumber: invDoc.invoiceNumber,
      status: "local_draft",
      supplyType: "O",
      subSupplyType: "1",
      docType: "INV",
      docNumber: invDoc.invoiceNumber,
      docDate: "2026-12-26",
      fromGstin: BUSINESS_PROFILE.gstin,
      fromTradeName: BUSINESS_PROFILE.legalName,
      fromAddress: BUSINESS_PROFILE.address,
      toGstin: CUSTOMER.gstin,
      toTradeName: CUSTOMER.legalName,
      toAddress: CUSTOMER.billingAddress,
      hsnCode: "25210090",
      productName: "Limestone",
      productDescription: "Crushed Industrial Limestone",
      quantity: 35,
      unit: "MT",
      taxableValue: croreTotal,
      cgstAmount: 0,
      sgstAmount: 0,
      igstAmount: croreTotal * 0.05,
      totalInvoiceValue: Math.round(croreTotal * 1.05),
      transMode: "1",
      transDistanceKm: 320,
      transporterId: "",
      transporterName: "Sri Venkateswara Roadlines",
      vehicleNumber: "AP39ZZ3344",
      vehicleType: "R",
      transDocNumber: "LR-2026-99",
      transDocDate: "2026-12-26",
      validationErrors: [],
      notes: "",
      createdAt: "2026-12-26T00:00:00.000Z",
      updatedAt: "2026-12-26T00:00:00.000Z",
    };

    const [invBytes, poBytes, soBytes, dcBytes, ewbBytes, ledgerBytes, ageingBytes] =
      await Promise.all([
        generateSalesDocumentPdf(invDoc, BUSINESS_PROFILE),
        generatePurchaseOrderPdf(poDoc, BUSINESS_PROFILE),
        generateSalesOrderPdf(soDoc, { businessFallback: BUSINESS_PROFILE }),
        generateDeliveryChallanPdf(dcDoc, BUSINESS_PROFILE),
        generateEwayBillSummaryPdf(ewbDoc, BUSINESS_PROFILE),
        generatePartyLedgerPdf(
          {
            partyType: "customer",
            partyUid: CUSTOMER.uid,
            partyName: CUSTOMER.legalName,
            partyGstin: CUSTOMER.gstin,
            openingBalanceAmount: 12345678.9,
            openingBalanceSide: "Dr",
            totalDebits: 24500000.5,
            totalCredits: 12154321.6,
            closingBalance: 24691357.8,
            closingSide: "Dr",
            netOutstanding: 24691357.8,
            unallocatedAdvance: 0,
            outstandingInvoices: [],
            ageing: {
              not_due: 24691357.8,
              "1_30": 0,
              "31_60": 0,
              "61_90": 0,
              "90_plus": 0,
              total: 24691357.8,
            },
            entries: [
              {
                id: "e1",
                date: "2026-12-26",
                documentType: "tax_invoice",
                documentLabel: "Tax Invoice",
                reference: "SL-INV/2026-27/0999",
                description: "Large Crore+ limestone consignment bill",
                debit: 12345678.9,
                credit: 0,
                runningBalance: 24691357.8,
                balanceSide: "Dr",
              },
            ],
          },
          "FY 2026-27",
          BUSINESS_PROFILE,
        ),
        generateOutstandingReportPdf(
          "Customer Ageing & Outstanding",
          [
            {
              name: CUSTOMER.legalName,
              docCount: 14,
              totalValue: 185432100.75,
              settled: 120000000.25,
              balanceDue: 65432100.5,
            },
          ],
          {
            not_due: 20000000,
            "1_30": 15000000,
            "31_60": 10000000,
            "61_90": 10000000,
            "90_plus": 10432100.5,
            total: 65432100.5,
          },
          "2026-12-26",
          BUSINESS_PROFILE,
        ),
      ]);

    for (const bytes of [invBytes, poBytes, soBytes, dcBytes, ewbBytes, ledgerBytes, ageingBytes]) {
      expect(bytes.length).toBeGreaterThan(1000);
      expect(String.fromCharCode(...bytes.slice(0, 5))).toBe("%PDF-");
    }

    const invPdf = await PDFDocument.load(invBytes);
    const poPdf = await PDFDocument.load(poBytes);
    const soPdf = await PDFDocument.load(soBytes);
    const dcPdf = await PDFDocument.load(dcBytes);

    expect(invPdf.getPageCount()).toBeGreaterThanOrEqual(2);
    expect(poPdf.getPageCount()).toBeGreaterThanOrEqual(2);
    expect(soPdf.getPageCount()).toBeGreaterThanOrEqual(2);
    expect(dcPdf.getPageCount()).toBeGreaterThanOrEqual(2);
  });
});
