import { createUid, db, type StoneledgerDatabase } from './database';
import { recordAuditEvent } from './audit';
import { createBusinessSnapshot, getActiveBusinessProfile } from './masters';
import { recordPurchaseReceipt, recordSalesDelivery } from './orders';
import { allocateDocumentNumberUnsafe } from './sequences';
import { getFinancialYear, roundCurrency, roundWeight } from '@/src/lib/format';
import { calculateEstimatedMargin } from '@/src/lib/pricing';
import {
  calculateFreightBreakdown,
  calculateWeighbridgeNet,
  canTransitionDispatchStatus,
  canTransitionTripStatus,
  validateVehicleRegistration,
} from '@/src/lib/transport';
import type {
  AddressBlock,
  BankDetails,
  DeliveryChallan,
  DeliveryChallanLineItem,
  Dispatch,
  DispatchStatus,
  Driver,
  FreightCalculationMethod,
  LorryHireRecord,
  TransactionModel,
  Transporter,
  Trip,
  TripStatus,
  Vehicle,
  Weighment,
  WeighmentType,
} from './types';

// ============================================================
// 1. TRANSPORTERS
// ============================================================
export interface SaveTransporterInput {
  id?: number;
  name: string;
  gstin?: string;
  transporterId?: string;
  contactPerson?: string;
  phone?: string;
  email?: string;
  address?: string;
  city?: string;
  state?: string;
  stateCode?: string;
  pinCode?: string;
  bankDetails?: BankDetails;
  notes?: string;
  isActive?: boolean;
}

export async function saveTransporter(
  input: SaveTransporterInput,
  targetDb: StoneledgerDatabase = db
): Promise<Transporter> {
  const name = input.name.trim();
  if (name.length < 2) throw new Error('Transporter name is required.');
  const now = new Date().toISOString();

  return targetDb.transaction('rw', [targetDb.transporters, targetDb.auditLogs], async () => {
    if (input.id === undefined) {
      const record: Transporter = {
        uid: createUid('trns'),
        createdAt: now,
        updatedAt: now,
        name,
        gstin: (input.gstin ?? '').trim().toUpperCase(),
        transporterId: (input.transporterId ?? '').trim().toUpperCase(),
        contactPerson: (input.contactPerson ?? '').trim(),
        phone: (input.phone ?? '').trim(),
        email: (input.email ?? '').trim(),
        address: (input.address ?? '').trim(),
        city: (input.city ?? '').trim(),
        state: (input.state ?? '').trim(),
        stateCode: (input.stateCode ?? '').trim(),
        pinCode: (input.pinCode ?? '').trim(),
        bankDetails: input.bankDetails,
        notes: (input.notes ?? '').trim(),
        isActive: input.isActive ?? true,
      };
      record.id = await targetDb.transporters.add(record);
      await recordAuditEvent(
        {
          entityType: 'transporter',
          entityUid: record.uid,
          action: 'create',
          summary: `Added transporter ${record.name}`,
        },
        targetDb
      );
      return record;
    }

    const existing = await targetDb.transporters.get(input.id);
    if (!existing) throw new Error('Transporter not found.');
    const updated: Transporter = {
      ...existing,
      updatedAt: now,
      name,
      gstin: (input.gstin ?? '').trim().toUpperCase(),
      transporterId: (input.transporterId ?? '').trim().toUpperCase(),
      contactPerson: (input.contactPerson ?? '').trim(),
      phone: (input.phone ?? '').trim(),
      email: (input.email ?? '').trim(),
      address: (input.address ?? '').trim(),
      city: (input.city ?? '').trim(),
      state: (input.state ?? '').trim(),
      stateCode: (input.stateCode ?? '').trim(),
      pinCode: (input.pinCode ?? '').trim(),
      bankDetails: input.bankDetails,
      notes: (input.notes ?? '').trim(),
      isActive: input.isActive ?? existing.isActive,
    };
    await targetDb.transporters.put(updated);
    await recordAuditEvent(
      {
        entityType: 'transporter',
        entityUid: updated.uid,
        action: 'update',
        summary: `Updated transporter ${updated.name}`,
      },
      targetDb
    );
    return updated;
  });
}

export async function toggleTransporterActive(
  id: number,
  isActive: boolean,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  await targetDb.transaction('rw', [targetDb.transporters, targetDb.auditLogs], async () => {
    const existing = await targetDb.transporters.get(id);
    if (!existing) throw new Error('Transporter not found.');
    await targetDb.transporters.update(id, { isActive, updatedAt: new Date().toISOString() });
    await recordAuditEvent(
      {
        entityType: 'transporter',
        entityUid: existing.uid,
        action: 'update',
        summary: `${isActive ? 'Activated' : 'Deactivated'} transporter ${existing.name}`,
      },
      targetDb
    );
  });
}

// ============================================================
// 2. VEHICLES
// ============================================================
export interface SaveVehicleInput {
  id?: number;
  registrationNumber: string;
  vehicleType?: string;
  vehicleCategory?: string;
  capacityMT?: number;
  ownerName?: string;
  ownerPhone?: string;
  transporterUid?: string;
  insuranceExpiry?: string;
  fitnessExpiry?: string;
  permitExpiry?: string;
  pucExpiry?: string;
  notes?: string;
  isActive?: boolean;
}

export async function saveVehicle(
  input: SaveVehicleInput,
  targetDb: StoneledgerDatabase = db
): Promise<{ vehicle: Vehicle; warning?: string }> {
  const regCheck = validateVehicleRegistration(input.registrationNumber);
  if (!regCheck.valid) {
    throw new Error(regCheck.warning ?? 'Invalid vehicle registration number.');
  }

  const transporter = input.transporterUid
    ? await targetDb.transporters.where('uid').equals(input.transporterUid).first()
    : undefined;
  const now = new Date().toISOString();

  const vehicle = await targetDb.transaction(
    'rw',
    [targetDb.vehicles, targetDb.auditLogs],
    async () => {
      const duplicate = await targetDb.vehicles
        .where('registrationNumber')
        .equals(regCheck.normalized)
        .first();
      if (duplicate && duplicate.id !== input.id) {
        throw new Error(`Vehicle ${regCheck.normalized} already exists.`);
      }

      if (input.id === undefined) {
        const record: Vehicle = {
          uid: createUid('veh'),
          createdAt: now,
          updatedAt: now,
          registrationNumber: regCheck.normalized,
          vehicleType: (input.vehicleType ?? 'Lorry / Truck').trim(),
          vehicleCategory: (input.vehicleCategory ?? '').trim(),
          capacityMT: Math.max(0, roundWeight(input.capacityMT ?? 0)),
          ownerName: (input.ownerName ?? '').trim(),
          ownerPhone: (input.ownerPhone ?? '').trim(),
          transporterUid: transporter?.uid ?? '',
          transporterNameSnapshot: transporter?.name ?? '',
          insuranceExpiry: input.insuranceExpiry?.trim() || undefined,
          fitnessExpiry: input.fitnessExpiry?.trim() || undefined,
          permitExpiry: input.permitExpiry?.trim() || undefined,
          pucExpiry: input.pucExpiry?.trim() || undefined,
          notes: (input.notes ?? '').trim(),
          isActive: input.isActive ?? true,
        };
        record.id = await targetDb.vehicles.add(record);
        await recordAuditEvent(
          {
            entityType: 'vehicle',
            entityUid: record.uid,
            action: 'create',
            summary: `Added vehicle ${record.registrationNumber}`,
          },
          targetDb
        );
        return record;
      }

      const existing = await targetDb.vehicles.get(input.id);
      if (!existing) throw new Error('Vehicle not found.');
      const updated: Vehicle = {
        ...existing,
        updatedAt: now,
        registrationNumber: regCheck.normalized,
        vehicleType: (input.vehicleType ?? existing.vehicleType).trim(),
        vehicleCategory: (input.vehicleCategory ?? '').trim(),
        capacityMT: Math.max(0, roundWeight(input.capacityMT ?? 0)),
        ownerName: (input.ownerName ?? '').trim(),
        ownerPhone: (input.ownerPhone ?? '').trim(),
        transporterUid: transporter?.uid ?? '',
        transporterNameSnapshot: transporter?.name ?? '',
        insuranceExpiry: input.insuranceExpiry?.trim() || undefined,
        fitnessExpiry: input.fitnessExpiry?.trim() || undefined,
        permitExpiry: input.permitExpiry?.trim() || undefined,
        pucExpiry: input.pucExpiry?.trim() || undefined,
        notes: (input.notes ?? '').trim(),
        isActive: input.isActive ?? existing.isActive,
      };
      await targetDb.vehicles.put(updated);
      await recordAuditEvent(
        {
          entityType: 'vehicle',
          entityUid: updated.uid,
          action: 'update',
          summary: `Updated vehicle ${updated.registrationNumber}`,
        },
        targetDb
      );
      return updated;
    }
  );

  return { vehicle, warning: regCheck.warning };
}

// ============================================================
// 3. DRIVERS
// ============================================================
export interface SaveDriverInput {
  id?: number;
  name: string;
  mobile?: string;
  drivingLicenceRef?: string;
  licenceExpiry?: string;
  transporterUid?: string;
  notes?: string;
  isActive?: boolean;
}

export async function saveDriver(
  input: SaveDriverInput,
  targetDb: StoneledgerDatabase = db
): Promise<Driver> {
  const name = input.name.trim();
  if (name.length < 2) throw new Error('Driver name is required.');
  const transporter = input.transporterUid
    ? await targetDb.transporters.where('uid').equals(input.transporterUid).first()
    : undefined;
  const now = new Date().toISOString();

  return targetDb.transaction('rw', [targetDb.drivers, targetDb.auditLogs], async () => {
    if (input.id === undefined) {
      const record: Driver = {
        uid: createUid('drv'),
        createdAt: now,
        updatedAt: now,
        name,
        mobile: (input.mobile ?? '').trim(),
        drivingLicenceRef: (input.drivingLicenceRef ?? '').trim().toUpperCase(),
        licenceExpiry: input.licenceExpiry?.trim() || undefined,
        transporterUid: transporter?.uid ?? '',
        transporterNameSnapshot: transporter?.name ?? '',
        notes: (input.notes ?? '').trim(),
        isActive: input.isActive ?? true,
      };
      record.id = await targetDb.drivers.add(record);
      await recordAuditEvent(
        {
          entityType: 'driver',
          entityUid: record.uid,
          action: 'create',
          summary: `Added driver ${record.name}`,
        },
        targetDb
      );
      return record;
    }

    const existing = await targetDb.drivers.get(input.id);
    if (!existing) throw new Error('Driver not found.');
    const updated: Driver = {
      ...existing,
      updatedAt: now,
      name,
      mobile: (input.mobile ?? '').trim(),
      drivingLicenceRef: (input.drivingLicenceRef ?? '').trim().toUpperCase(),
      licenceExpiry: input.licenceExpiry?.trim() || undefined,
      transporterUid: transporter?.uid ?? '',
      transporterNameSnapshot: transporter?.name ?? '',
      notes: (input.notes ?? '').trim(),
      isActive: input.isActive ?? existing.isActive,
    };
    await targetDb.drivers.put(updated);
    await recordAuditEvent(
      {
        entityType: 'driver',
        entityUid: updated.uid,
        action: 'update',
        summary: `Updated driver ${updated.name}`,
      },
      targetDb
    );
    return updated;
  });
}

// ============================================================
// 4. LORRY HIRE / FREIGHT
// ============================================================
export interface SaveLorryHireInput {
  id?: number;
  hireDate: string;
  tripUid?: string;
  transporterUid?: string;
  transporterNameFallback?: string;
  vehicleUid?: string;
  vehicleNumberFallback?: string;
  driverUid?: string;
  driverNameFallback?: string;
  driverMobileFallback?: string;
  originLocation: string;
  destinationLocation: string;
  quantity: number;
  unit?: string;
  distanceKm?: number;
  freightMethod: FreightCalculationMethod;
  freightRate: number;
  customAmount?: number;
  loadingCharges?: number;
  unloadingCharges?: number;
  waitingCharges?: number;
  otherExpenses?: number;
  advancePaid?: number;
  freightGstApplicable?: boolean;
  freightGstTreatment?: 'none' | 'rcm' | 'forward_charge';
  freightGstRatePercent?: number | null;
  linkedPurchaseOrderUid?: string;
  linkedSalesOrderUid?: string;
  attachmentName?: string;
  attachmentDataUrl?: string;
  notes?: string;
  status?: 'draft' | 'confirmed' | 'cancelled';
}

/**
 * Recomputes a Sales Order's estimated margin using actual linked trip freight
 * without double-counting expenses or including GST.
 */
async function syncSalesOrderTransportExpensesUnsafe(
  salesOrderUid: string | undefined,
  targetDb: StoneledgerDatabase
): Promise<void> {
  if (!salesOrderUid) return;
  const so = await targetDb.salesOrders.where('uid').equals(salesOrderUid).first();
  if (!so) return;

  const linkedTrips = await targetDb.trips.where('salesOrderUid').equals(salesOrderUid).toArray();
  const actualTripExpenses = roundCurrency(
    linkedTrips
      .filter((t) => t.status !== 'cancelled')
      .reduce((sum, t) => sum + (t.totalTripExpenses ?? 0), 0)
  );

  const margin = calculateEstimatedMargin({
    transactionModel: so.transactionModel,
    salesTaxableValue: so.taxableValue,
    purchaseTaxableCost: so.estimatedPurchaseCost ?? 0,
    commissionIncome: so.commissionAmount ?? 0,
    allocatedExpenses: actualTripExpenses,
  });

  await targetDb.salesOrders.put({
    ...so,
    estimatedAllocatedExpenses: actualTripExpenses,
    estimatedMargin: margin.estimatedMargin,
    updatedAt: new Date().toISOString(),
  });
}

export async function saveLorryHire(
  input: SaveLorryHireInput,
  targetDb: StoneledgerDatabase = db
): Promise<LorryHireRecord> {
  const calc = calculateFreightBreakdown({
    method: input.freightMethod,
    rate: input.freightRate,
    quantity: input.quantity,
    unit: input.unit ?? 'MT',
    distanceKm: input.distanceKm,
    customAmount: input.customAmount,
    loadingCharges: input.loadingCharges,
    unloadingCharges: input.unloadingCharges,
    waitingCharges: input.waitingCharges,
    otherExpenses: input.otherExpenses,
    advancePaid: input.advancePaid,
    freightGstApplicable: input.freightGstApplicable,
    freightGstTreatment: input.freightGstTreatment,
    freightGstRatePercent: input.freightGstRatePercent,
  });

  const fy = getFinancialYear(input.hireDate);
  const now = new Date().toISOString();

  return targetDb.transaction(
    'rw',
    [
      targetDb.lorryHires,
      targetDb.transporters,
      targetDb.vehicles,
      targetDb.drivers,
      targetDb.trips,
      targetDb.salesOrders,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.documentRelations,
      targetDb.auditLogs,
    ],
    async () => {
      const transporter = input.transporterUid
        ? await targetDb.transporters.where('uid').equals(input.transporterUid).first()
        : undefined;
      const vehicle = input.vehicleUid
        ? await targetDb.vehicles.where('uid').equals(input.vehicleUid).first()
        : undefined;
      const driver = input.driverUid
        ? await targetDb.drivers.where('uid').equals(input.driverUid).first()
        : undefined;
      const trip = input.tripUid
        ? await targetDb.trips.where('uid').equals(input.tripUid).first()
        : undefined;

      const vehicleNumberSnapshot =
        vehicle?.registrationNumber || (input.vehicleNumberFallback ?? '').trim().toUpperCase();
      if (!vehicleNumberSnapshot) {
        throw new Error('Select a vehicle or enter a vehicle registration number.');
      }

      const transporterNameSnapshot =
        transporter?.name || (input.transporterNameFallback ?? '').trim() || 'Direct / Market Lorry';
      const driverNameSnapshot =
        driver?.name || (input.driverNameFallback ?? '').trim();

      let record: LorryHireRecord;
      if (input.id === undefined) {
        const seq = await allocateDocumentNumberUnsafe('lorry_hire_voucher', fy, targetDb);
        record = {
          uid: createUid('lhv'),
          createdAt: now,
          updatedAt: now,
          voucherNumber: seq.number,
          financialYear: fy,
          hireDate: input.hireDate,
          tripUid: trip?.uid,
          tripNumber: trip?.tripNumber,
          transporterUid: transporter?.uid,
          transporterNameSnapshot,
          vehicleUid: vehicle?.uid,
          vehicleNumberSnapshot,
          driverUid: driver?.uid,
          driverNameSnapshot,
          driverMobileSnapshot: driver?.mobile || input.driverMobileFallback?.trim() || '',
          originLocation: input.originLocation.trim(),
          destinationLocation: input.destinationLocation.trim(),
          quantity: roundWeight(input.quantity),
          unit: input.unit ?? 'MT',
          distanceKm: input.distanceKm,
          freightMethod: input.freightMethod,
          freightRate: roundCurrency(input.freightRate),
          agreedFreight: calc.agreedFreight,
          loadingCharges: roundCurrency(Math.max(0, input.loadingCharges ?? 0)),
          unloadingCharges: roundCurrency(Math.max(0, input.unloadingCharges ?? 0)),
          waitingCharges: roundCurrency(Math.max(0, input.waitingCharges ?? 0)),
          otherExpenses: roundCurrency(Math.max(0, input.otherExpenses ?? 0)),
          totalPayableBeforeTax: calc.totalPayableBeforeTax,
          freightGstApplicable: Boolean(input.freightGstApplicable),
          freightGstTreatment: input.freightGstTreatment ?? 'none',
          freightGstRatePercent: input.freightGstApplicable ? input.freightGstRatePercent ?? null : null,
          freightGstAmount: calc.freightGstAmount,
          grandTotalPayable: calc.grandTotalPayable,
          advancePaid: calc.advancePaid,
          balancePayable: calc.balancePayable,
          paymentStatus: calc.paymentStatus,
          linkedPurchaseOrderUid: input.linkedPurchaseOrderUid || trip?.purchaseOrderUid,
          linkedSalesOrderUid: input.linkedSalesOrderUid || trip?.salesOrderUid,
          attachmentName: input.attachmentName,
          attachmentDataUrl: input.attachmentDataUrl,
          notes: (input.notes ?? '').trim(),
          status: input.status ?? 'confirmed',
        };
        record.id = await targetDb.lorryHires.add(record);
        await recordAuditEvent(
          {
            entityType: 'lorryHire',
            entityUid: record.uid,
            action: 'create',
            summary: `Created Lorry Hire Voucher ${record.voucherNumber} (${vehicleNumberSnapshot}, Rs.${record.totalPayableBeforeTax})`,
          },
          targetDb
        );
      } else {
        const existing = await targetDb.lorryHires.get(input.id);
        if (!existing) throw new Error('Lorry hire voucher not found.');
        record = {
          ...existing,
          updatedAt: now,
          hireDate: input.hireDate,
          tripUid: trip?.uid,
          tripNumber: trip?.tripNumber,
          transporterUid: transporter?.uid,
          transporterNameSnapshot,
          vehicleUid: vehicle?.uid,
          vehicleNumberSnapshot,
          driverUid: driver?.uid,
          driverNameSnapshot,
          driverMobileSnapshot: driver?.mobile || input.driverMobileFallback?.trim() || '',
          originLocation: input.originLocation.trim(),
          destinationLocation: input.destinationLocation.trim(),
          quantity: roundWeight(input.quantity),
          unit: input.unit ?? 'MT',
          distanceKm: input.distanceKm,
          freightMethod: input.freightMethod,
          freightRate: roundCurrency(input.freightRate),
          agreedFreight: calc.agreedFreight,
          loadingCharges: roundCurrency(Math.max(0, input.loadingCharges ?? 0)),
          unloadingCharges: roundCurrency(Math.max(0, input.unloadingCharges ?? 0)),
          waitingCharges: roundCurrency(Math.max(0, input.waitingCharges ?? 0)),
          otherExpenses: roundCurrency(Math.max(0, input.otherExpenses ?? 0)),
          totalPayableBeforeTax: calc.totalPayableBeforeTax,
          freightGstApplicable: Boolean(input.freightGstApplicable),
          freightGstTreatment: input.freightGstTreatment ?? 'none',
          freightGstRatePercent: input.freightGstApplicable ? input.freightGstRatePercent ?? null : null,
          freightGstAmount: calc.freightGstAmount,
          grandTotalPayable: calc.grandTotalPayable,
          advancePaid: calc.advancePaid,
          balancePayable: calc.balancePayable,
          paymentStatus: calc.paymentStatus,
          linkedPurchaseOrderUid: input.linkedPurchaseOrderUid || trip?.purchaseOrderUid,
          linkedSalesOrderUid: input.linkedSalesOrderUid || trip?.salesOrderUid,
          attachmentName: input.attachmentName ?? existing.attachmentName,
          attachmentDataUrl: input.attachmentDataUrl ?? existing.attachmentDataUrl,
          notes: (input.notes ?? '').trim(),
          status: input.status ?? existing.status,
        };
        await targetDb.lorryHires.put(record);
        await recordAuditEvent(
          {
            entityType: 'lorryHire',
            entityUid: record.uid,
            action: 'update',
            summary: `Updated Lorry Hire Voucher ${record.voucherNumber} (Rs.${record.totalPayableBeforeTax})`,
          },
          targetDb
        );
      }

      // Sync negotiated freight to linked trip (single source of truth; no double-counting)
      if (trip && record.status !== 'cancelled') {
        const totalTripExpenses = roundCurrency(
          record.agreedFreight +
            record.loadingCharges +
            record.unloadingCharges +
            record.waitingCharges +
            record.otherExpenses
        );
        await targetDb.trips.put({
          ...trip,
          freightAmount: record.agreedFreight,
          loadingExpenses: record.loadingCharges,
          unloadingExpenses: record.unloadingCharges,
          waitingCharges: record.waitingCharges,
          otherExpenses: record.otherExpenses,
          totalTripExpenses,
          lorryHireUid: record.uid,
          updatedAt: now,
        });

        const existingRel = await targetDb.documentRelations
          .where('sourceUid')
          .equals(trip.uid)
          .and((r) => r.targetUid === record.uid)
          .first();
        if (!existingRel) {
          await targetDb.documentRelations.add({
            uid: createUid('rel'),
            sourceType: 'trip',
            sourceUid: trip.uid,
            sourceNumber: trip.tripNumber,
            targetType: 'lorry_hire',
            targetUid: record.uid,
            targetNumber: record.voucherNumber,
            relationType: 'trip_to_lorry_hire',
            createdAt: now,
          });
        }

        await syncSalesOrderTransportExpensesUnsafe(trip.salesOrderUid, targetDb);
      }

      return record;
    }
  );
}

// ============================================================
// 5. TRIPS
// ============================================================
export interface SaveTripInput {
  id?: number;
  loadingDate: string;
  plannedLoadingDate?: string;
  plannedDeliveryDate?: string;
  transactionModel: TransactionModel;
  purchaseOrderUid?: string;
  salesOrderUid?: string;
  supplierUid?: string;
  customerUid?: string;
  billToPartyUid?: string;
  shipToPartyUid?: string;
  loadingLocation?: string;
  deliveryLocation?: string;
  vehicleUid?: string;
  vehicleNumberFallback?: string;
  driverUid?: string;
  driverNameFallback?: string;
  driverMobileFallback?: string;
  transporterUid?: string;
  transporterNameFallback?: string;
  unit?: string;
  expectedQuantity?: number;
  loadedQuantity?: number;
  estimatedFreight?: number;
  freightAmount?: number;
  loadingExpenses?: number;
  unloadingExpenses?: number;
  waitingCharges?: number;
  otherExpenses?: number;
  status?: TripStatus;
  notes?: string;
}

export async function saveTrip(
  input: SaveTripInput,
  targetDb: StoneledgerDatabase = db
): Promise<Trip> {
  const fy = getFinancialYear(input.loadingDate);
  const now = new Date().toISOString();

  return targetDb.transaction(
    'rw',
    [
      targetDb.trips,
      targetDb.purchaseOrders,
      targetDb.salesOrders,
      targetDb.vehicles,
      targetDb.drivers,
      targetDb.transporters,
      targetDb.suppliers,
      targetDb.customers,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.documentRelations,
      targetDb.auditLogs,
    ],
    async () => {
      const po = input.purchaseOrderUid
        ? await targetDb.purchaseOrders.where('uid').equals(input.purchaseOrderUid).first()
        : undefined;
      const so = input.salesOrderUid
        ? await targetDb.salesOrders.where('uid').equals(input.salesOrderUid).first()
        : undefined;
      const vehicle = input.vehicleUid
        ? await targetDb.vehicles.where('uid').equals(input.vehicleUid).first()
        : undefined;
      const driver = input.driverUid
        ? await targetDb.drivers.where('uid').equals(input.driverUid).first()
        : undefined;
      const transporter = input.transporterUid
        ? await targetDb.transporters.where('uid').equals(input.transporterUid).first()
        : undefined;

      const vehicleNumber =
        vehicle?.registrationNumber || (input.vehicleNumberFallback ?? '').trim().toUpperCase();
      if (!vehicleNumber) {
        throw new Error('Select a vehicle or enter a vehicle registration number.');
      }

      const freight = roundCurrency(Math.max(0, input.freightAmount ?? input.estimatedFreight ?? 0));
      const loadingExp = roundCurrency(Math.max(0, input.loadingExpenses ?? 0));
      const unloadingExp = roundCurrency(Math.max(0, input.unloadingExpenses ?? 0));
      const waiting = roundCurrency(Math.max(0, input.waitingCharges ?? 0));
      const otherExp = roundCurrency(Math.max(0, input.otherExpenses ?? 0));
      const totalTripExpenses = roundCurrency(freight + loadingExp + unloadingExp + waiting + otherExp);

      const loadedQty = roundWeight(Math.max(0, input.loadedQuantity ?? 0));
      const expectedQty = roundWeight(Math.max(0, input.expectedQuantity ?? loadedQty));

      if (input.id === undefined) {
        const seq = await allocateDocumentNumberUnsafe('trip_sheet', fy, targetDb);
        const initialStatus: TripStatus = input.status ?? (vehicle ? 'assigned' : 'planned');

        const record: Trip = {
          uid: createUid('trp'),
          createdAt: now,
          updatedAt: now,
          tripNumber: seq.number,
          financialYear: fy,
          loadingDate: input.loadingDate,
          plannedLoadingDate: input.plannedLoadingDate || input.loadingDate,
          plannedDeliveryDate: input.plannedDeliveryDate || '',
          transactionModel: input.transactionModel,
          purchaseOrderUid: po?.uid ?? '',
          purchaseOrderNumber: po?.orderNumber ?? '',
          salesOrderUid: so?.uid ?? '',
          salesOrderNumber: so?.orderNumber ?? '',
          supplierUid: input.supplierUid || po?.supplierUid || so?.supplierUid || '',
          supplierNameSnapshot: po?.supplierNameSnapshot || so?.supplierNameSnapshot || '',
          customerUid: input.customerUid || so?.customerUid || '',
          customerNameSnapshot: so?.customerNameSnapshot || '',
          billToPartyUid: input.billToPartyUid || so?.billingPartyUid || '',
          billToNameSnapshot: so?.billingPartyNameSnapshot || so?.customerNameSnapshot || '',
          shipToPartyUid: input.shipToPartyUid || so?.shipToPartyUid || '',
          shipToNameSnapshot: so?.shipToNameSnapshot || so?.customerNameSnapshot || '',
          loadingLocation:
            (input.loadingLocation ?? '').trim() ||
            (po?.loadingLocationSnapshot
              ? `${po.loadingLocationSnapshot.city}, ${po.loadingLocationSnapshot.state}`
              : ''),
          deliveryLocation:
            (input.deliveryLocation ?? '').trim() ||
            (so?.deliveryAddressSnapshot
              ? `${so.deliveryAddressSnapshot.city}, ${so.deliveryAddressSnapshot.state}`
              : ''),
          vehicleUid: vehicle?.uid ?? '',
          vehicleNumberSnapshot: vehicleNumber,
          driverUid: driver?.uid ?? '',
          driverNameSnapshot: driver?.name || (input.driverNameFallback ?? '').trim(),
          driverMobileSnapshot: driver?.mobile || (input.driverMobileFallback ?? '').trim(),
          transporterUid: transporter?.uid ?? '',
          transporterNameSnapshot:
            transporter?.name || (input.transporterNameFallback ?? '').trim(),
          unit: input.unit ?? 'MT',
          expectedQuantity: expectedQty,
          loadedQuantity: loadedQty,
          deliveredQuantity: 0,
          shortQuantity: 0,
          excessQuantity: 0,
          loadingWeightMT: loadedQty,
          emptyWeightMT: 0,
          grossWeightMT: 0,
          netWeightMT: loadedQty,
          estimatedFreight: roundCurrency(Math.max(0, input.estimatedFreight ?? freight)),
          freightAmount: freight,
          loadingExpenses: loadingExp,
          unloadingExpenses: unloadingExp,
          waitingCharges: waiting,
          otherExpenses: otherExp,
          totalTripExpenses,
          idempotencyKey: createUid('trp_idem'),
          status: initialStatus,
          statusHistory: [
            {
              fromStatus: 'created',
              toStatus: initialStatus,
              timestamp: now,
              note: 'Trip created',
            },
          ],
          notes: (input.notes ?? '').trim(),
        };

        record.id = await targetDb.trips.add(record);

        if (po) {
          await targetDb.documentRelations.add({
            uid: createUid('rel'),
            sourceType: 'purchase_order',
            sourceUid: po.uid,
            sourceNumber: po.orderNumber,
            targetType: 'trip',
            targetUid: record.uid,
            targetNumber: record.tripNumber,
            relationType: 'order_to_trip',
            createdAt: now,
          });
        }
        if (so) {
          await targetDb.documentRelations.add({
            uid: createUid('rel'),
            sourceType: 'sales_order',
            sourceUid: so.uid,
            sourceNumber: so.orderNumber,
            targetType: 'trip',
            targetUid: record.uid,
            targetNumber: record.tripNumber,
            relationType: 'order_to_trip',
            createdAt: now,
          });
          await syncSalesOrderTransportExpensesUnsafe(so.uid, targetDb);
        }

        await recordAuditEvent(
          {
            entityType: 'trip',
            entityUid: record.uid,
            action: 'create',
            summary: `Created Trip ${record.tripNumber} (${record.vehicleNumberSnapshot})`,
          },
          targetDb
        );
        return record;
      }

      const existing = await targetDb.trips.get(input.id);
      if (!existing) throw new Error('Trip not found.');
      if (existing.status === 'cancelled') {
        throw new Error('Cancelled trips cannot be modified.');
      }

      const updated: Trip = {
        ...existing,
        updatedAt: now,
        loadingDate: input.loadingDate,
        plannedLoadingDate: input.plannedLoadingDate ?? existing.plannedLoadingDate,
        plannedDeliveryDate: input.plannedDeliveryDate ?? existing.plannedDeliveryDate,
        transactionModel: input.transactionModel,
        purchaseOrderUid: po?.uid ?? '',
        purchaseOrderNumber: po?.orderNumber ?? '',
        salesOrderUid: so?.uid ?? '',
        salesOrderNumber: so?.orderNumber ?? '',
        loadingLocation: (input.loadingLocation ?? existing.loadingLocation ?? '').trim(),
        deliveryLocation: (input.deliveryLocation ?? existing.deliveryLocation ?? '').trim(),
        vehicleUid: vehicle?.uid ?? '',
        vehicleNumberSnapshot: vehicleNumber,
        driverUid: driver?.uid ?? '',
        driverNameSnapshot: driver?.name || (input.driverNameFallback ?? '').trim(),
        driverMobileSnapshot: driver?.mobile || (input.driverMobileFallback ?? '').trim(),
        transporterUid: transporter?.uid ?? '',
        transporterNameSnapshot:
          transporter?.name || (input.transporterNameFallback ?? '').trim(),
        unit: input.unit ?? existing.unit ?? 'MT',
        expectedQuantity: expectedQty,
        loadedQuantity: loadedQty,
        loadingWeightMT: loadedQty,
        estimatedFreight: roundCurrency(Math.max(0, input.estimatedFreight ?? existing.estimatedFreight ?? freight)),
        freightAmount: freight,
        loadingExpenses: loadingExp,
        unloadingExpenses: unloadingExp,
        waitingCharges: waiting,
        otherExpenses: otherExp,
        totalTripExpenses,
        notes: (input.notes ?? '').trim(),
      };
      await targetDb.trips.put(updated);
      await syncSalesOrderTransportExpensesUnsafe(updated.salesOrderUid, targetDb);

      await recordAuditEvent(
        {
          entityType: 'trip',
          entityUid: updated.uid,
          action: 'update',
          summary: `Updated Trip ${updated.tripNumber} (Expenses: Rs.${updated.totalTripExpenses})`,
        },
        targetDb
      );
      return updated;
    }
  );
}

export async function transitionTripStatus(
  id: number,
  nextStatus: TripStatus,
  note?: string,
  targetDb: StoneledgerDatabase = db
): Promise<Trip> {
  return targetDb.transaction('rw', [targetDb.trips, targetDb.salesOrders, targetDb.auditLogs], async () => {
    const trip = await targetDb.trips.get(id);
    if (!trip) throw new Error('Trip not found.');
    if (!canTransitionTripStatus(trip.status, nextStatus)) {
      throw new Error(
        `Invalid trip status transition: "${trip.status}" → "${nextStatus}".`
      );
    }
    if (nextStatus === 'cancelled' && (!note || note.trim().length < 5)) {
      throw new Error('Provide a cancellation reason (minimum 5 characters).');
    }

    const now = new Date().toISOString();
    const history = [...(trip.statusHistory ?? [])];
    history.push({
      fromStatus: trip.status,
      toStatus: nextStatus,
      timestamp: now,
      note: note?.trim(),
    });

    const updated: Trip = {
      ...trip,
      status: nextStatus,
      updatedAt: now,
      actualLoadingDate:
        nextStatus === 'loaded' || nextStatus === 'in_transit'
          ? trip.actualLoadingDate || now.slice(0, 10)
          : trip.actualLoadingDate,
      actualDeliveryDate:
        nextStatus === 'delivered' || nextStatus === 'completed'
          ? trip.actualDeliveryDate || now.slice(0, 10)
          : trip.actualDeliveryDate,
      cancellationReason: nextStatus === 'cancelled' ? note?.trim() : trip.cancellationReason,
      statusHistory: history,
    };

    await targetDb.trips.put(updated);
    if (nextStatus === 'cancelled') {
      await syncSalesOrderTransportExpensesUnsafe(updated.salesOrderUid, targetDb);
    }

    await recordAuditEvent(
      {
        entityType: 'trip',
        entityUid: updated.uid,
        action: nextStatus === 'cancelled' ? 'cancel' : 'update',
        summary: `Trip ${updated.tripNumber}: ${trip.status} → ${nextStatus}${note ? ` (${note.trim()})` : ''}`,
      },
      targetDb
    );
    return updated;
  });
}

/**
 * Records delivery quantities for a trip and atomically updates linked Sales Order
 * and/or Purchase Order fulfillment using the centralized quantity engine & idempotency keys.
 */
export async function recordTripDeliveryFulfillment(
  params: {
    tripId: number;
    eventDate: string;
    deliveredQuantity: number;
    shortQuantity?: number;
    excessQuantity?: number;
    overrideAuthorized?: boolean;
    overrideReason?: string;
    idempotencyKey?: string;
    notes?: string;
  },
  targetDb: StoneledgerDatabase = db
): Promise<Trip> {
  const trip = await targetDb.trips.get(params.tripId);
  if (!trip) throw new Error('Trip not found.');
  if (trip.status === 'cancelled') {
    throw new Error('Cannot record delivery for a cancelled trip.');
  }
  const delivered = roundWeight(Math.max(0, params.deliveredQuantity));
  const shortQty = roundWeight(Math.max(0, params.shortQuantity ?? 0));
  const excessQty = roundWeight(Math.max(0, params.excessQuantity ?? 0));
  if (delivered <= 0 && shortQty <= 0) {
    throw new Error('Enter delivered quantity or short quantity greater than zero.');
  }

  const idemBase = params.idempotencyKey || trip.idempotencyKey || createUid('trip_dlv');

  // Record against linked Sales Order if present
  if (trip.salesOrderUid) {
    const so = await targetDb.salesOrders.where('uid').equals(trip.salesOrderUid).first();
    if (so && so.items.length > 0 && so.status !== 'cancelled') {
      const targetLine = so.items.find(
        (i) => i.quantity - ((i.dispatchedQuantity ?? 0) + (i.shortQuantity ?? 0) + (i.cancelledQuantity ?? 0)) > 0
      ) ?? so.items[0];
      await recordSalesDelivery(
        {
          orderUid: so.uid,
          idempotencyKey: `${idemBase}::so`,
          eventDate: params.eventDate,
          referenceNumber: trip.tripNumber,
          vehicleNumber: trip.vehicleNumberSnapshot,
          transporterName: trip.transporterNameSnapshot,
          driverName: trip.driverNameSnapshot,
          lineAllocations: [
            {
              lineItemId: targetLine.id,
              quantity: delivered,
              shortQuantity: shortQty,
              cancelledQuantity: 0,
            },
          ],
          overrideAuthorized: params.overrideAuthorized,
          overrideReason: params.overrideReason,
          notes: params.notes || `Delivered via Trip ${trip.tripNumber}`,
        },
        targetDb
      );
    }
  }

  // Record against linked Purchase Order if present
  if (trip.purchaseOrderUid) {
    const po = await targetDb.purchaseOrders.where('uid').equals(trip.purchaseOrderUid).first();
    if (po && po.items.length > 0 && po.status !== 'cancelled') {
      const targetLine = po.items.find(
        (i) => i.quantity - ((i.dispatchedQuantity ?? 0) + (i.shortQuantity ?? 0) + (i.cancelledQuantity ?? 0)) > 0
      ) ?? po.items[0];
      await recordPurchaseReceipt(
        {
          orderUid: po.uid,
          idempotencyKey: `${idemBase}::po`,
          eventDate: params.eventDate,
          referenceNumber: trip.tripNumber,
          vehicleNumber: trip.vehicleNumberSnapshot,
          transporterName: trip.transporterNameSnapshot,
          driverName: trip.driverNameSnapshot,
          lineAllocations: [
            {
              lineItemId: targetLine.id,
              quantity: delivered,
              shortQuantity: shortQty,
              cancelledQuantity: 0,
            },
          ],
          overrideAuthorized: params.overrideAuthorized,
          overrideReason: params.overrideReason,
          notes: params.notes || `Received via Trip ${trip.tripNumber}`,
        },
        targetDb
      );
    }
  }

  const now = new Date().toISOString();
  const nextStatus: TripStatus =
    trip.loadedQuantity && delivered + 0.0005 < trip.loadedQuantity && shortQty <= 0
      ? 'partially_delivered'
      : 'delivered';

  return targetDb.transaction('rw', [targetDb.trips, targetDb.auditLogs], async () => {
    const latest = await targetDb.trips.get(params.tripId);
    if (!latest) throw new Error('Trip not found.');
    const updated: Trip = {
      ...latest,
      updatedAt: now,
      actualDeliveryDate: params.eventDate,
      deliveredQuantity: roundWeight((latest.deliveredQuantity ?? 0) + delivered),
      shortQuantity: roundWeight((latest.shortQuantity ?? 0) + shortQty),
      excessQuantity: roundWeight((latest.excessQuantity ?? 0) + excessQty),
      overrideAuthorized: latest.overrideAuthorized || Boolean(params.overrideAuthorized),
      overrideReason: params.overrideReason || latest.overrideReason,
      orderFulfillmentSynced: true,
      status: nextStatus,
      statusHistory: [
        ...(latest.statusHistory ?? []),
        {
          fromStatus: latest.status,
          toStatus: nextStatus,
          timestamp: now,
          note: `Recorded delivery: ${delivered} ${latest.unit ?? 'MT'}${shortQty > 0 ? `, Short: ${shortQty}` : ''}${
            params.overrideAuthorized ? ` [OVERRIDE: ${params.overrideReason}]` : ''
          }`,
        },
      ],
    };
    await targetDb.trips.put(updated);
    await recordAuditEvent(
      {
        entityType: 'trip',
        entityUid: updated.uid,
        action: 'update',
        summary: `Trip ${updated.tripNumber} delivery recorded: ${delivered} ${updated.unit ?? 'MT'}`,
      },
      targetDb
    );
    return updated;
  });
}

export async function deleteTrip(id: number, targetDb: StoneledgerDatabase = db): Promise<void> {
  await targetDb.transaction(
    'rw',
    [
      targetDb.trips,
      targetDb.dispatches,
      targetDb.weighments,
      targetDb.lorryHires,
      targetDb.ewayBills,
      targetDb.auditLogs,
    ],
    async () => {
      const trip = await targetDb.trips.get(id);
      if (!trip) throw new Error('Trip not found.');
      const [dc, wc, lhc, ewbc] = await Promise.all([
        targetDb.dispatches.where('tripUid').equals(trip.uid).count(),
        targetDb.weighments.where('tripUid').equals(trip.uid).count(),
        targetDb.lorryHires.where('tripUid').equals(trip.uid).count(),
        targetDb.ewayBills.where('tripUid').equals(trip.uid).count(),
      ]);
      if (dc > 0 || wc > 0 || lhc > 0 || ewbc > 0 || trip.orderFulfillmentSynced) {
        throw new Error(
          `Cannot delete Trip ${trip.tripNumber} because it has linked dispatches, weighments, lorry hire vouchers, E-Way Bills, or order fulfillments. Cancel it instead.`
        );
      }
      await targetDb.trips.delete(id);
      await recordAuditEvent(
        {
          entityType: 'trip',
          entityUid: trip.uid,
          action: 'delete',
          summary: `Deleted unlinked Trip ${trip.tripNumber}`,
        },
        targetDb
      );
    }
  );
}

// ============================================================
// 6. WEIGHBRIDGE
// ============================================================
export interface SaveWeighmentInput {
  id?: number;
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
  slipAttachmentName?: string;
  slipAttachmentDataUrl?: string;
  notes?: string;
}

export async function saveWeighment(
  input: SaveWeighmentInput,
  targetDb: StoneledgerDatabase = db
): Promise<Weighment> {
  const calc = calculateWeighbridgeNet({
    grossWeight: input.grossWeightMT,
    tareWeight: input.emptyWeightMT,
    firstReading: input.firstReading,
    secondReading: input.secondReading,
    isManualNetWeight: input.isManualNetWeight,
    manualNetWeight: input.manualNetWeight,
    manualNetReason: input.manualNetReason,
  });
  if (!calc.ok) {
    throw new Error(calc.errors[0]);
  }

  const now = new Date().toISOString();
  return targetDb.transaction(
    'rw',
    [targetDb.weighments, targetDb.trips, targetDb.documentRelations, targetDb.auditLogs],
    async () => {
      const trip = input.tripUid
        ? await targetDb.trips.where('uid').equals(input.tripUid).first()
        : undefined;

      const record: Weighment = {
        uid: input.id !== undefined ? ((await targetDb.weighments.get(input.id))?.uid ?? createUid('wgh')) : createUid('wgh'),
        id: input.id,
        createdAt: input.id !== undefined ? ((await targetDb.weighments.get(input.id))?.createdAt ?? now) : now,
        updatedAt: now,
        slipNumber: input.slipNumber.trim() || `WB-${Date.now().toString(36).toUpperCase()}`,
        weighmentDate: input.weighmentDate,
        weighmentTime: input.weighmentTime?.trim() || '',
        weighmentType: input.weighmentType,
        tripUid: trip?.uid,
        tripNumber: trip?.tripNumber,
        dispatchUid: input.dispatchUid,
        vehicleNumber: input.vehicleNumber.trim().toUpperCase(),
        weighbridgeName: input.weighbridgeName.trim(),
        weighbridgeLocation: (input.weighbridgeLocation ?? '').trim(),
        unit: input.unit ?? 'MT',
        emptyWeightMT: calc.tareWeight,
        grossWeightMT: calc.grossWeight,
        netWeightMT: calc.netWeight,
        firstReading: input.firstReading,
        secondReading: input.secondReading,
        operatorName: (input.operatorName ?? '').trim(),
        isManualNetWeight: calc.isManualNetWeight,
        manualNetReason: calc.isManualNetWeight ? input.manualNetReason?.trim() : undefined,
        isEstimated: Boolean(input.isEstimated),
        isOfficialLoading: Boolean(input.markAsOfficialLoading),
        isOfficialDelivery: Boolean(input.markAsOfficialDelivery),
        slipAttachmentName: input.slipAttachmentName,
        slipAttachmentDataUrl: input.slipAttachmentDataUrl,
        notes: (input.notes ?? '').trim(),
      };

      if (input.id === undefined) {
        delete record.id;
        record.id = await targetDb.weighments.add(record);
      } else {
        await targetDb.weighments.put(record);
      }

      if (trip) {
        if (input.markAsOfficialLoading) {
          // Clear previous official flag on sibling weighments while preserving full history
          const siblings = await targetDb.weighments.where('tripUid').equals(trip.uid).toArray();
          for (const sib of siblings) {
            if (sib.uid !== record.uid && sib.isOfficialLoading) {
              await targetDb.weighments.update(sib.id!, { isOfficialLoading: false, updatedAt: now });
            }
          }
          await targetDb.trips.put({
            ...trip,
            officialLoadingWeighmentUid: record.uid,
            emptyWeightMT: record.emptyWeightMT,
            grossWeightMT: record.grossWeightMT,
            netWeightMT: record.netWeightMT,
            loadedQuantity: record.netWeightMT,
            loadingWeightMT: record.netWeightMT,
            updatedAt: now,
          });
        } else if (input.markAsOfficialDelivery) {
          const siblings = await targetDb.weighments.where('tripUid').equals(trip.uid).toArray();
          for (const sib of siblings) {
            if (sib.uid !== record.uid && sib.isOfficialDelivery) {
              await targetDb.weighments.update(sib.id!, { isOfficialDelivery: false, updatedAt: now });
            }
          }
          await targetDb.trips.put({
            ...trip,
            officialDeliveryWeighmentUid: record.uid,
            deliveredQuantity: record.netWeightMT,
            updatedAt: now,
          });
        }

        const existingRel = await targetDb.documentRelations
          .where('sourceUid')
          .equals(trip.uid)
          .and((r) => r.targetUid === record.uid)
          .first();
        if (!existingRel) {
          await targetDb.documentRelations.add({
            uid: createUid('rel'),
            sourceType: 'trip',
            sourceUid: trip.uid,
            sourceNumber: trip.tripNumber,
            targetType: 'weighment',
            targetUid: record.uid,
            targetNumber: record.slipNumber,
            relationType: 'trip_to_weighment',
            createdAt: now,
          });
        }
      }

      await recordAuditEvent(
        {
          entityType: 'weighment',
          entityUid: record.uid,
          action: input.id === undefined ? 'create' : 'update',
          summary: `Weighment slip ${record.slipNumber} (${record.weighmentType}): Net ${record.netWeightMT} ${record.unit}${
            record.isManualNetWeight ? ` [MANUAL NET OVERRIDE: ${record.manualNetReason}]` : ''
          }`,
        },
        targetDb
      );
      return record;
    }
  );
}

// ============================================================
// 7. DISPATCHES & DELIVERY CHALLANS
// ============================================================
export interface SaveDeliveryChallanInput {
  id?: number;
  challanDate: string;
  reasonForMovement: string;
  salesOrderUid?: string;
  dispatchUid?: string;
  tripUid?: string;
  salesInvoiceUid?: string;
  ewayBillUid?: string;
  customerUid?: string;
  consigneeName: string;
  consigneeGstin?: string;
  deliveryAddress: AddressBlock;
  transporterUid?: string;
  transporterName: string;
  vehicleNumber: string;
  driverName?: string;
  driverMobile?: string;
  items: DeliveryChallanLineItem[];
  customerAcknowledgedBy?: string;
  acknowledgedDate?: string;
  deliveryDate?: string;
  remarks?: string;
  status?: 'draft' | 'issued' | 'delivered' | 'cancelled';
}

export async function saveDeliveryChallan(
  input: SaveDeliveryChallanInput,
  targetDb: StoneledgerDatabase = db
): Promise<DeliveryChallan> {
  if (input.items.length === 0) {
    throw new Error('Add at least one item line to the Delivery Challan.');
  }
  const fy = getFinancialYear(input.challanDate);
  const businessProfile = await getActiveBusinessProfile(targetDb);
  const now = new Date().toISOString();

  return targetDb.transaction(
    'rw',
    [
      targetDb.deliveryChallans,
      targetDb.salesOrders,
      targetDb.salesInvoices,
      targetDb.trips,
      targetDb.dispatches,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.documentRelations,
      targetDb.auditLogs,
    ],
    async () => {
      const so = input.salesOrderUid
        ? await targetDb.salesOrders.where('uid').equals(input.salesOrderUid).first()
        : undefined;
      const inv = input.salesInvoiceUid
        ? await targetDb.salesInvoices.where('uid').equals(input.salesInvoiceUid).first()
        : undefined;
      const trip = input.tripUid
        ? await targetDb.trips.where('uid').equals(input.tripUid).first()
        : undefined;

      const totalQty = roundWeight(input.items.reduce((s, it) => s + Math.max(0, it.quantity), 0));
      const primaryUnit = input.items[0]?.unit || 'MT';

      if (input.id === undefined) {
        const seq = await allocateDocumentNumberUnsafe('delivery_challan', fy, targetDb);
        const record: DeliveryChallan = {
          uid: createUid('dc'),
          createdAt: now,
          updatedAt: now,
          challanNumber: seq.number,
          financialYear: fy,
          challanDate: input.challanDate,
          reasonForMovement: input.reasonForMovement.trim() || 'Supply of Limestone',
          salesOrderUid: so?.uid,
          salesOrderNumber: so?.orderNumber,
          dispatchUid: input.dispatchUid,
          tripUid: trip?.uid,
          tripNumber: trip?.tripNumber,
          salesInvoiceUid: inv?.uid,
          salesInvoiceNumber: inv?.invoiceNumber,
          ewayBillUid: input.ewayBillUid,
          businessSnapshot: businessProfile ? createBusinessSnapshot(businessProfile) : undefined,
          customerUid: input.customerUid || so?.customerUid,
          consignorName: businessProfile?.legalName || 'Business Profile Not Set',
          consignorGstin: businessProfile?.gstin || '',
          consignorAddress: businessProfile?.address ?? {
            line1: '',
            city: '',
            state: '',
            stateCode: '',
            pinCode: '',
          },
          consigneeName: input.consigneeName.trim(),
          consigneeGstin: (input.consigneeGstin ?? '').trim().toUpperCase(),
          deliveryAddress: { ...input.deliveryAddress },
          transporterUid: input.transporterUid,
          transporterName: input.transporterName.trim(),
          vehicleNumber: input.vehicleNumber.trim().toUpperCase(),
          driverName: (input.driverName ?? '').trim(),
          driverMobile: (input.driverMobile ?? '').trim(),
          items: input.items,
          totalQuantity: totalQty,
          unit: primaryUnit,
          customerAcknowledgedBy: input.customerAcknowledgedBy?.trim() || '',
          acknowledgedDate: input.acknowledgedDate || '',
          deliveryDate: input.deliveryDate || '',
          remarks: (input.remarks ?? '').trim(),
          status: input.status ?? 'issued',
          isImmutable: (input.status ?? 'issued') !== 'draft',
        };
        record.id = await targetDb.deliveryChallans.add(record);

        if (so) {
          await targetDb.documentRelations.add({
            uid: createUid('rel'),
            sourceType: 'sales_order',
            sourceUid: so.uid,
            sourceNumber: so.orderNumber,
            targetType: 'delivery_challan',
            targetUid: record.uid,
            targetNumber: record.challanNumber,
            relationType: 'order_to_challan',
            createdAt: now,
          });
        }
        if (input.dispatchUid) {
          const disp = await targetDb.dispatches.where('uid').equals(input.dispatchUid).first();
          if (disp) {
            await targetDb.dispatches.update(disp.id!, {
              deliveryChallanUid: record.uid,
              deliveryChallanNumber: record.challanNumber,
              updatedAt: now,
            });
            await targetDb.documentRelations.add({
              uid: createUid('rel'),
              sourceType: 'dispatch',
              sourceUid: disp.uid,
              sourceNumber: disp.challanNumber,
              targetType: 'delivery_challan',
              targetUid: record.uid,
              targetNumber: record.challanNumber,
              relationType: 'dispatch_to_challan',
              createdAt: now,
            });
          }
        }

        await recordAuditEvent(
          {
            entityType: 'deliveryChallan',
            entityUid: record.uid,
            action: 'create',
            summary: `Issued Delivery Challan ${record.challanNumber} (${record.vehicleNumber}, ${record.totalQuantity} ${record.unit})`,
          },
          targetDb
        );
        return record;
      }

      const existing = await targetDb.deliveryChallans.get(input.id);
      if (!existing) throw new Error('Delivery Challan not found.');
      const updated: DeliveryChallan = {
        ...existing,
        updatedAt: now,
        customerAcknowledgedBy: input.customerAcknowledgedBy?.trim() ?? existing.customerAcknowledgedBy,
        acknowledgedDate: input.acknowledgedDate ?? existing.acknowledgedDate,
        deliveryDate: input.deliveryDate ?? existing.deliveryDate,
        remarks: (input.remarks ?? existing.remarks).trim(),
        status: input.status ?? existing.status,
      };
      await targetDb.deliveryChallans.put(updated);
      await recordAuditEvent(
        {
          entityType: 'deliveryChallan',
          entityUid: updated.uid,
          action: 'update',
          summary: `Updated Delivery Challan ${updated.challanNumber} (status: ${updated.status})`,
        },
        targetDb
      );
      return updated;
    }
  );
}

export interface SaveDispatchInput {
  id?: number;
  dispatchDate: string;
  dispatchTime?: string;
  salesOrderUid?: string;
  purchaseOrderUid?: string;
  salesInvoiceUid?: string;
  tripUid?: string;
  transporterUid?: string;
  transporterName?: string;
  vehicleNumber: string;
  driverUid?: string;
  driverName?: string;
  driverMobile?: string;
  loadingLocation?: string;
  deliveryLocation?: string;
  unit?: string;
  dispatchedQuantityMT: number;
  receivedQuantityMT?: number;
  shortQuantityMT?: number;
  rejectedQuantityMT?: number;
  returnedQuantityMT?: number;
  deliveryDate?: string;
  deliveryConfirmedBy?: string;
  deliveryRemarks?: string;
  status?: DispatchStatus;
  attachmentName?: string;
  attachmentDataUrl?: string;
  notes?: string;
}

export async function saveDispatch(
  input: SaveDispatchInput,
  targetDb: StoneledgerDatabase = db
): Promise<Dispatch> {
  const fy = getFinancialYear(input.dispatchDate);
  const now = new Date().toISOString();

  return targetDb.transaction(
    'rw',
    [
      targetDb.dispatches,
      targetDb.salesOrders,
      targetDb.purchaseOrders,
      targetDb.salesInvoices,
      targetDb.trips,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.documentRelations,
      targetDb.auditLogs,
    ],
    async () => {
      const so = input.salesOrderUid
        ? await targetDb.salesOrders.where('uid').equals(input.salesOrderUid).first()
        : undefined;
      const po = input.purchaseOrderUid
        ? await targetDb.purchaseOrders.where('uid').equals(input.purchaseOrderUid).first()
        : undefined;
      const inv = input.salesInvoiceUid
        ? await targetDb.salesInvoices.where('uid').equals(input.salesInvoiceUid).first()
        : undefined;
      const trip = input.tripUid
        ? await targetDb.trips.where('uid').equals(input.tripUid).first()
        : undefined;

      const warning =
        !inv
          ? 'No finalized Sales Invoice linked yet. Allowed under configurable workflow — link or issue invoice before statutory filing if required.'
          : '';

      if (input.id === undefined) {
        const seq = await allocateDocumentNumberUnsafe('delivery_challan', fy, targetDb, {
          note: 'Dispatch reference allocated',
        });
        const record: Dispatch = {
          uid: createUid('dsp'),
          createdAt: now,
          updatedAt: now,
          challanNumber: `DSP-${seq.number.replace(/^SL-DC\/?/, '')}`,
          financialYear: fy,
          dispatchDate: input.dispatchDate,
          dispatchTime: input.dispatchTime?.trim() || '',
          salesOrderUid: so?.uid,
          salesOrderNumber: so?.orderNumber,
          purchaseOrderUid: po?.uid,
          purchaseOrderNumber: po?.orderNumber,
          salesInvoiceUid: inv?.uid,
          salesInvoiceNumber: inv?.invoiceNumber,
          tripUid: trip?.uid,
          tripNumber: trip?.tripNumber,
          transporterUid: input.transporterUid || trip?.transporterUid,
          transporterName: input.transporterName?.trim() || trip?.transporterNameSnapshot || '',
          vehicleNumber: input.vehicleNumber.trim().toUpperCase(),
          driverUid: input.driverUid || trip?.driverUid,
          driverName: input.driverName?.trim() || trip?.driverNameSnapshot || '',
          driverMobile: input.driverMobile?.trim() || trip?.driverMobileSnapshot || '',
          loadingLocation: input.loadingLocation?.trim() || trip?.loadingLocation || '',
          deliveryLocation: input.deliveryLocation?.trim() || trip?.deliveryLocation || '',
          unit: input.unit ?? 'MT',
          dispatchedQuantityMT: roundWeight(Math.max(0, input.dispatchedQuantityMT)),
          receivedQuantityMT: roundWeight(Math.max(0, input.receivedQuantityMT ?? 0)),
          shortQuantityMT: roundWeight(Math.max(0, input.shortQuantityMT ?? 0)),
          rejectedQuantityMT: roundWeight(Math.max(0, input.rejectedQuantityMT ?? 0)),
          returnedQuantityMT: roundWeight(Math.max(0, input.returnedQuantityMT ?? 0)),
          deliveryDate: input.deliveryDate || '',
          deliveryConfirmedBy: (input.deliveryConfirmedBy ?? '').trim(),
          deliveryRemarks: (input.deliveryRemarks ?? '').trim(),
          invoiceRequirementWarning: warning || undefined,
          status: input.status ?? 'prepared',
          idempotencyKey: createUid('dsp_idem'),
          attachmentName: input.attachmentName,
          attachmentDataUrl: input.attachmentDataUrl,
          notes: (input.notes ?? '').trim(),
        };
        record.id = await targetDb.dispatches.add(record);

        if (so) {
          await targetDb.documentRelations.add({
            uid: createUid('rel'),
            sourceType: 'sales_order',
            sourceUid: so.uid,
            sourceNumber: so.orderNumber,
            targetType: 'dispatch',
            targetUid: record.uid,
            targetNumber: record.challanNumber,
            relationType: 'order_to_dispatch',
            createdAt: now,
          });
        }
        if (trip) {
          await targetDb.documentRelations.add({
            uid: createUid('rel'),
            sourceType: 'trip',
            sourceUid: trip.uid,
            sourceNumber: trip.tripNumber,
            targetType: 'dispatch',
            targetUid: record.uid,
            targetNumber: record.challanNumber,
            relationType: 'trip_to_dispatch',
            createdAt: now,
          });
        }

        await recordAuditEvent(
          {
            entityType: 'dispatch',
            entityUid: record.uid,
            action: 'create',
            summary: `Created Dispatch ${record.challanNumber} (${record.vehicleNumber}, ${record.dispatchedQuantityMT} ${record.unit})`,
          },
          targetDb
        );
        return record;
      }

      const existing = await targetDb.dispatches.get(input.id);
      if (!existing) throw new Error('Dispatch not found.');
      const nextStatus = input.status ?? existing.status;
      if (!canTransitionDispatchStatus(existing.status, nextStatus)) {
        throw new Error(
          `Invalid dispatch status transition: "${existing.status}" → "${nextStatus}".`
        );
      }

      const updated: Dispatch = {
        ...existing,
        updatedAt: now,
        salesInvoiceUid: inv?.uid ?? existing.salesInvoiceUid,
        salesInvoiceNumber: inv?.invoiceNumber ?? existing.salesInvoiceNumber,
        invoiceRequirementWarning: warning || undefined,
        vehicleNumber: input.vehicleNumber.trim().toUpperCase(),
        dispatchedQuantityMT: roundWeight(Math.max(0, input.dispatchedQuantityMT)),
        receivedQuantityMT: roundWeight(Math.max(0, input.receivedQuantityMT ?? existing.receivedQuantityMT)),
        shortQuantityMT: roundWeight(Math.max(0, input.shortQuantityMT ?? existing.shortQuantityMT)),
        rejectedQuantityMT: roundWeight(Math.max(0, input.rejectedQuantityMT ?? existing.rejectedQuantityMT)),
        returnedQuantityMT: roundWeight(Math.max(0, input.returnedQuantityMT ?? existing.returnedQuantityMT ?? 0)),
        deliveryDate: input.deliveryDate ?? existing.deliveryDate,
        deliveryConfirmedBy: input.deliveryConfirmedBy?.trim() ?? existing.deliveryConfirmedBy,
        deliveryRemarks: input.deliveryRemarks?.trim() ?? existing.deliveryRemarks,
        attachmentName: input.attachmentName ?? existing.attachmentName,
        attachmentDataUrl: input.attachmentDataUrl ?? existing.attachmentDataUrl,
        status: nextStatus,
        notes: (input.notes ?? existing.notes).trim(),
      };
      await targetDb.dispatches.put(updated);
      await recordAuditEvent(
        {
          entityType: 'dispatch',
          entityUid: updated.uid,
          action: 'update',
          summary: `Updated Dispatch ${updated.challanNumber} (status: ${updated.status})`,
        },
        targetDb
      );
      return updated;
    }
  );
}
