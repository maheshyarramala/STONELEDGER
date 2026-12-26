/**
 * Cloud weighbridge repository. Official loading/delivery markers, trip snapshots,
 * relation records and audit entries are committed atomically.
 */
import type { AuditLogEntry, DocumentRelation, Trip, Weighment, WeighmentType } from "../db/types";
import { calculateWeighbridgeNet } from "./transport";
import { applyCloudBatch, listAllCloudRecords, type CloudBatchOperation, type CloudRecord } from "./cloudData";

export type CloudWeighment = CloudRecord<Weighment>;

export interface SaveCloudWeighmentInput {
  slipNumber: string;
  weighmentDate: string;
  weighmentTime?: string;
  weighmentType: WeighmentType;
  tripUid?: string;
  dispatchUid?: string;
  vehicleNumber: string;
  weighbridgeName: string;
  weighbridgeLocation?: string;
  unit?: string;
  grossWeightMT: number;
  emptyWeightMT: number;
  firstReading?: number;
  secondReading?: number;
  operatorName?: string;
  isManualNetWeight?: boolean;
  manualNetWeight?: number;
  manualNetReason?: string;
  isEstimated?: boolean;
  markAsOfficialLoading?: boolean;
  markAsOfficialDelivery?: boolean;
  notes?: string;
}

const makeUid = (prefix: string) => prefix + "_" + crypto.randomUUID().replace(/-/g, "");
const makeAudit = (entityUid: string, action: AuditLogEntry["action"], summary: string): AuditLogEntry => ({
  uid: makeUid("audit"), timestamp: new Date().toISOString(),
  entityType: "weighment", entityUid, action, summary,
});

export async function loadCloudWeighments(): Promise<CloudWeighment[]> {
  const rows = await listAllCloudRecords<Weighment>("weighments");
  return rows.sort((a, b) => b.record.weighmentDate.localeCompare(a.record.weighmentDate));
}

export async function saveCloudWeighment(input: SaveCloudWeighmentInput): Promise<Weighment> {
  if (!input.weighmentDate) throw new Error("Enter the weighment date.");
  if (!input.vehicleNumber.trim()) throw new Error("Enter the vehicle number.");
  if (!input.weighbridgeName.trim()) throw new Error("Enter the weighbridge name.");
  if (input.markAsOfficialLoading && input.markAsOfficialDelivery) {
    throw new Error("A weighment cannot be marked as both official loading and official delivery.");
  }
  const calc = calculateWeighbridgeNet({
    grossWeight: input.grossWeightMT, tareWeight: input.emptyWeightMT,
    firstReading: input.firstReading, secondReading: input.secondReading,
    isManualNetWeight: input.isManualNetWeight,
    manualNetWeight: input.manualNetWeight, manualNetReason: input.manualNetReason,
  });
  if (!calc.ok) throw new Error(calc.errors[0]);

  const [tripRows, existing, relationRows] = await Promise.all([
    input.tripUid ? listAllCloudRecords<Trip>("trips") : Promise.resolve([]),
    listAllCloudRecords<Weighment>("weighments"),
    listAllCloudRecords<DocumentRelation>("documentRelations"),
  ]);
  const tripRow = input.tripUid ? tripRows.find((row) => row.uid === input.tripUid) : undefined;
  if (input.tripUid && !tripRow) throw new Error("Selected trip was not found in the cloud.");
  const slipNumber = input.slipNumber.trim() || "WB-" + Date.now().toString(36).toUpperCase();
  if (existing.some((row) => row.record.slipNumber.toLowerCase() === slipNumber.toLowerCase())) {
    throw new Error("A weighbridge slip with this number already exists.");
  }
  const now = new Date().toISOString();
  const trip = tripRow?.record;
  const record: Weighment = {
    uid: makeUid("wgh"), createdAt: now, updatedAt: now,
    slipNumber, weighmentDate: input.weighmentDate,
    weighmentTime: input.weighmentTime?.trim() || "",
    weighmentType: input.weighmentType,
    tripUid: trip?.uid, tripNumber: trip?.tripNumber,
    dispatchUid: input.dispatchUid,
    vehicleNumber: input.vehicleNumber.trim().toUpperCase(),
    weighbridgeName: input.weighbridgeName.trim(),
    weighbridgeLocation: (input.weighbridgeLocation ?? "").trim(),
    unit: input.unit ?? "MT", emptyWeightMT: calc.tareWeight,
    grossWeightMT: calc.grossWeight, netWeightMT: calc.netWeight,
    firstReading: input.firstReading, secondReading: input.secondReading,
    operatorName: (input.operatorName ?? "").trim(),
    isManualNetWeight: calc.isManualNetWeight,
    manualNetReason: calc.isManualNetWeight ? input.manualNetReason?.trim() : undefined,
    isEstimated: Boolean(input.isEstimated),
    isOfficialLoading: Boolean(input.markAsOfficialLoading),
    isOfficialDelivery: Boolean(input.markAsOfficialDelivery),
    notes: (input.notes ?? "").trim(),
  };
  const operations: CloudBatchOperation[] = [
    { action: "create", table: "weighments", uid: record.uid, record: { ...record }, expectedRevision: 0 },
  ];
  if (tripRow && trip) {
    const tripUpdate: Trip = { ...trip, updatedAt: now };
    if (input.markAsOfficialLoading) {
      tripUpdate.officialLoadingWeighmentUid = record.uid;
      tripUpdate.emptyWeightMT = record.emptyWeightMT;
      tripUpdate.grossWeightMT = record.grossWeightMT;
      tripUpdate.netWeightMT = record.netWeightMT;
      tripUpdate.loadedQuantity = record.netWeightMT;
      tripUpdate.loadingWeightMT = record.netWeightMT;
    } else if (input.markAsOfficialDelivery) {
      tripUpdate.officialDeliveryWeighmentUid = record.uid;
      tripUpdate.deliveredQuantity = record.netWeightMT;
    }
    if (input.markAsOfficialLoading || input.markAsOfficialDelivery) {
      const siblings = existing.filter((row) => row.record.tripUid === trip.uid &&
        (input.markAsOfficialLoading ? row.record.isOfficialLoading : row.record.isOfficialDelivery));
      for (const sibling of siblings) {
        const siblingRecord = { ...sibling.record,
          ...(input.markAsOfficialLoading ? { isOfficialLoading: false } : { isOfficialDelivery: false }),
          updatedAt: now,
        };
        operations.push({
          action: "update", table: "weighments", uid: sibling.uid,
          record: { ...siblingRecord }, expectedRevision: sibling.revision,
        });
      }
      operations.push({
        action: "update", table: "trips", uid: trip.uid,
        record: { ...tripUpdate }, expectedRevision: tripRow.revision,
      });
    }
    const alreadyLinked = relationRows.some((row) =>
      row.record.sourceUid === trip.uid && row.record.targetUid === record.uid);
    if (!alreadyLinked) {
      const relation: DocumentRelation = {
        uid: makeUid("rel"), sourceType: "trip", sourceUid: trip.uid,
        sourceNumber: trip.tripNumber, targetType: "weighment",
        targetUid: record.uid, targetNumber: record.slipNumber,
        relationType: "trip_to_weighment", createdAt: now,
      };
      operations.push({
        action: "create", table: "documentRelations", uid: relation.uid,
        record: { ...relation }, expectedRevision: 0,
      });
    }
  }
  const log = makeAudit(record.uid, "create",
    "Weighment slip " + record.slipNumber + " (" + (record.weighmentType ?? "loading") +
    "): Net " + record.netWeightMT + " " + (record.unit ?? "MT") +
    (record.isManualNetWeight ? " [MANUAL NET OVERRIDE: " + (record.manualNetReason ?? "") + "]" : ""));
  operations.push({ action: "create", table: "auditLogs", uid: log.uid, record: { ...log }, expectedRevision: 0 });
  await applyCloudBatch(operations);
  return record;
}
