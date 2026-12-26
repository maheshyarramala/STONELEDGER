import { describe, expect, it } from "vitest";
import type { LorryHireRecord, Trip } from "../../db/types";
import { removeLorryHireTripCosts } from "../cloudLorryHire";

const trip = (overrides: Partial<Trip> = {}): Trip => ({
 uid: "trip-1", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
 tripNumber: "TRP-1", financialYear: "2025-26", loadingDate: "2026-01-01", transactionModel: "purchase_resale",
 vehicleUid: "vehicle-1", vehicleNumberSnapshot: "AP00AA0000", loadingWeightMT: 0, emptyWeightMT: 0,
 grossWeightMT: 0, netWeightMT: 0, freightAmount: 1000, loadingExpenses: 100, unloadingExpenses: 50,
 waitingCharges: 25, otherExpenses: 25, totalTripExpenses: 1200, status: "draft", notes: "", lorryHireUid: "hire-1", ...overrides,
});
const hire = (): LorryHireRecord => ({
 uid: "hire-1", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
 voucherNumber: "SL-LHV/25-26/0001", financialYear: "2025-26", hireDate: "2026-01-01",
 transporterNameSnapshot: "Transporter", driverNameSnapshot: "", vehicleNumberSnapshot: "AP00AA0000", originLocation: "A", destinationLocation: "B",
 quantity: 1, unit: "MT", freightMethod: "per_trip", freightRate: 1000, agreedFreight: 1000,
 loadingCharges: 100, unloadingCharges: 50, waitingCharges: 25, otherExpenses: 25, totalPayableBeforeTax: 1200,
 freightGstApplicable: false, freightGstTreatment: "none", freightGstAmount: 0, grandTotalPayable: 1200,
 advancePaid: 0, balancePayable: 1200, paymentStatus: "unpaid", status: "confirmed", notes: "",
});

describe("removeLorryHireTripCosts", () => {
 it("removes the voucher's recorded cost components and clears its link", () => {
  const result = removeLorryHireTripCosts(trip(), hire());
  expect(result).toMatchObject({ freightAmount: 0, loadingExpenses: 0, unloadingExpenses: 0, waitingCharges: 0, otherExpenses: 0, totalTripExpenses: 0 });
  expect(result.lorryHireUid).toBeUndefined();
 });
 it("preserves additional trip expenses instead of wiping the entire expense snapshot", () => {
  const result = removeLorryHireTripCosts(trip({ freightAmount: 1500, loadingExpenses: 175, totalTripExpenses: 1875 }), hire());
  expect(result.freightAmount).toBe(500);
  expect(result.loadingExpenses).toBe(75);
  expect(result.totalTripExpenses).toBe(675);
 });
 it("never creates negative trip costs when snapshots are already lower", () => {
  const result = removeLorryHireTripCosts(trip({ freightAmount: 200, totalTripExpenses: 200 }), hire());
  expect(result.freightAmount).toBe(0);
  expect(result.totalTripExpenses).toBe(0);
 });
});
