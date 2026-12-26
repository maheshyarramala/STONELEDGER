import {
  createUid,
  db,
  type StoneledgerDatabase,
} from './database';
import { recordAuditEvent } from './audit';
import { createBusinessSnapshot, getActiveBusinessProfile } from './masters';
import { getNextDocumentNumber } from './sequences';
import { getFinancialYear, roundCurrency, roundWeight } from '@/src/lib/format';
import {
  calculateCommissionIncome,
  calculateEstimatedMargin,
  calculateOrderTotals,
  determineInterState,
  type PricingLineInput,
} from '@/src/lib/pricing';
import {
  normalizeToMT,
  validateAllocationAgainstRemaining,
} from '@/src/lib/quantity';
import type {
  AddressBlock,
  OrderCommissionConfig,
  OrderFulfillment,
  OrderFulfillmentLineAllocation,
  OrderStatus,
  PurchaseOrder,
  SalesOrder,
  TransactionModel,
} from './types';

function summarizeLineChanges(
  oldItems: PurchaseOrder['items'],
  newItems: PurchaseOrder['items']
): string[] {
  const notes: string[] = [];
  const oldMap = new Map(oldItems.map((item) => [item.id, item]));
  for (const item of newItems) {
    const prev = oldMap.get(item.id);
    if (!prev) {
      notes.push(`Added ${item.productName} (${item.quantity} ${item.unit})`);
      continue;
    }
    if (prev.quantity !== item.quantity) {
      notes.push(`Qty ${item.productName}: ${prev.quantity} -> ${item.quantity} ${item.unit}`);
    }
    if (prev.rate !== item.rate) {
      notes.push(`Rate ${item.productName}: ${prev.rate} -> ${item.rate}`);
    }
  }
  return notes;
}

export interface SavePurchaseOrderInput {
  id?: number;
  orderDate: string;
  expectedLoadingDate?: string;
  transactionModel: TransactionModel;
  supplierUid: string;
  supplierLocationId?: string;
  billToPartyUid?: string;
  shipToPartyUid?: string;
  linkedSalesOrderUid?: string;
  lines: PricingLineInput[];
  orderDiscountPercent?: number;
  orderDiscountAmount?: number;
  estimatedAllocatedExpenses?: number;
  paymentTermsDays?: number;
  notes?: string;
  status?: 'draft' | 'confirmed';
}

export async function savePurchaseOrder(
  input: SavePurchaseOrderInput,
  targetDb: StoneledgerDatabase = db
): Promise<PurchaseOrder> {
  if (input.lines.length === 0) {
    throw new Error('Add at least one limestone product line.');
  }

  const financialYear = getFinancialYear(input.orderDate);
  const businessProfile = await getActiveBusinessProfile(targetDb);
  const supplier = await targetDb.suppliers.where('uid').equals(input.supplierUid).first();
  if (!supplier) {
    throw new Error('Selected supplier / factory was not found.');
  }

  const selectedLocation = input.supplierLocationId
    ? supplier.locations.find((l) => l.id === input.supplierLocationId)
    : supplier.locations.find((l) => l.isDefault);
  const loadingLocationSnapshot: AddressBlock = selectedLocation
    ? {
        label: selectedLocation.label,
        line1: selectedLocation.line1,
        line2: selectedLocation.line2,
        city: selectedLocation.city,
        district: selectedLocation.district,
        state: selectedLocation.state,
        stateCode: selectedLocation.stateCode,
        pinCode: selectedLocation.pinCode,
      }
    : { ...supplier.address };

  const placeOfSupplyStateCode =
    businessProfile?.address.stateCode || loadingLocationSnapshot.stateCode;
  const isInterState = determineInterState(
    loadingLocationSnapshot.stateCode,
    placeOfSupplyStateCode
  );

  const calculated = calculateOrderTotals({
    lines: input.lines,
    isInterState,
    orderDiscountPercent: input.orderDiscountPercent,
    orderDiscountAmount: input.orderDiscountAmount,
  });

  if (input.id === undefined) {
    const seq = await getNextDocumentNumber('purchase_order', financialYear, targetDb);
    return targetDb.transaction('rw', [targetDb.purchaseOrders, targetDb.auditLogs], async () => {
      const now = new Date().toISOString();
      const record: PurchaseOrder = {
        uid: createUid('po'),
        createdAt: now,
        updatedAt: now,
        orderNumber: seq.number,
        financialYear,
        orderDate: input.orderDate,
        expectedLoadingDate: input.expectedLoadingDate || '',
        transactionModel: input.transactionModel,
        supplierUid: supplier.uid,
        supplierLocationId: selectedLocation?.id,
        supplierNameSnapshot: supplier.factoryName,
        supplierGstinSnapshot: supplier.gstin,
        supplierAddressSnapshot: { ...supplier.address },
        loadingLocationSnapshot,
        billToPartyUid: input.billToPartyUid || '',
        shipToPartyUid: input.shipToPartyUid || '',
        linkedSalesOrderUid: input.linkedSalesOrderUid || '',
        businessSnapshot: businessProfile ? createBusinessSnapshot(businessProfile) : undefined,
        placeOfSupplyStateCode,
        isInterState,
        items: calculated.items,
        totalQuantity: calculated.totalQuantity,
        receivedQuantity: 0,
        shortQuantity: 0,
        cancelledQuantity: 0,
        remainingQuantity: calculated.totalQuantity,
        subtotal: calculated.subtotal,
        discountTotal: calculated.discountTotal,
        orderDiscountPercent: input.orderDiscountPercent ?? 0,
        orderDiscountAmount: calculated.orderDiscountAmount,
        taxableValue: calculated.taxableValue,
        cgstTotal: calculated.cgstTotal,
        sgstTotal: calculated.sgstTotal,
        igstTotal: calculated.igstTotal,
        roundOff: calculated.roundOff,
        totalAmount: calculated.totalAmount,
        estimatedAllocatedExpenses: roundCurrency(input.estimatedAllocatedExpenses ?? 0),
        paymentTermsDays: input.paymentTermsDays ?? supplier.paymentTermsDays,
        status: input.status ?? 'draft',
        paymentStatus: 'unpaid',
        notes: (input.notes ?? '').trim(),
      };

      const id = await targetDb.purchaseOrders.add(record);
      record.id = id;

      await recordAuditEvent(
        {
          entityType: 'purchaseOrder',
          entityUid: record.uid,
          action: 'create',
          summary: `Created PO ${record.orderNumber} for ${supplier.factoryName} (${record.totalQuantity} units, Rs.${record.totalAmount})`,
        },
        targetDb
      );

      return record;
    });
  }

  return targetDb.transaction('rw', [targetDb.purchaseOrders, targetDb.auditLogs], async () => {
    const existing = await targetDb.purchaseOrders.get(input.id!);
    if (!existing) throw new Error('Purchase order not found.');
    if (existing.status === 'cancelled') {
      throw new Error('Cancelled purchase orders cannot be modified.');
    }

    const oldMap = new Map(existing.items.map((it) => [it.id, it]));
    const mergedItems = calculated.items.map((item) => {
      const prev = oldMap.get(item.id);
      return {
        ...item,
        dispatchedQuantity: prev?.dispatchedQuantity ?? 0,
        shortQuantity: prev?.shortQuantity ?? 0,
        cancelledQuantity: prev?.cancelledQuantity ?? 0,
      };
    });

    const received = existing.receivedQuantity ?? 0;
    const shortQty = existing.shortQuantity ?? 0;
    const cancelledQty = existing.cancelledQuantity ?? 0;
    const remaining = Math.max(
      0,
      roundWeight(calculated.totalQuantity - (received + shortQty + cancelledQty))
    );

    const diffNotes = summarizeLineChanges(existing.items, mergedItems);

    const updated: PurchaseOrder = {
      ...existing,
      updatedAt: new Date().toISOString(),
      orderDate: input.orderDate,
      expectedLoadingDate: input.expectedLoadingDate || '',
      transactionModel: input.transactionModel,
      supplierUid: supplier.uid,
      supplierLocationId: selectedLocation?.id,
      supplierNameSnapshot: supplier.factoryName,
      supplierGstinSnapshot: supplier.gstin,
      supplierAddressSnapshot: { ...supplier.address },
      loadingLocationSnapshot,
      billToPartyUid: input.billToPartyUid || '',
      shipToPartyUid: input.shipToPartyUid || '',
      linkedSalesOrderUid: input.linkedSalesOrderUid || '',
      placeOfSupplyStateCode,
      isInterState,
      items: mergedItems,
      totalQuantity: calculated.totalQuantity,
      remainingQuantity: remaining,
      subtotal: calculated.subtotal,
      discountTotal: calculated.discountTotal,
      orderDiscountPercent: input.orderDiscountPercent ?? 0,
      orderDiscountAmount: calculated.orderDiscountAmount,
      taxableValue: calculated.taxableValue,
      cgstTotal: calculated.cgstTotal,
      sgstTotal: calculated.sgstTotal,
      igstTotal: calculated.igstTotal,
      roundOff: calculated.roundOff,
      totalAmount: calculated.totalAmount,
      estimatedAllocatedExpenses: roundCurrency(input.estimatedAllocatedExpenses ?? 0),
      paymentTermsDays: input.paymentTermsDays ?? supplier.paymentTermsDays,
      notes: (input.notes ?? '').trim(),
    };

    await targetDb.purchaseOrders.put(updated);
    await recordAuditEvent(
      {
        entityType: 'purchaseOrder',
        entityUid: updated.uid,
        action: 'update',
        summary: `Updated PO ${updated.orderNumber}${diffNotes.length ? ` (${diffNotes.join('; ')})` : ''}`,
      },
      targetDb
    );

    return updated;
  });
}

export async function changePurchaseOrderStatus(
  id: number,
  status: Extract<OrderStatus, 'confirmed' | 'cancelled'>,
  reason?: string,
  targetDb: StoneledgerDatabase = db
): Promise<PurchaseOrder> {
  return targetDb.transaction('rw', [targetDb.purchaseOrders, targetDb.auditLogs], async () => {
    const existing = await targetDb.purchaseOrders.get(id);
    if (!existing) throw new Error('Purchase order not found.');
    if (existing.status === 'cancelled') {
      throw new Error('Order is already cancelled.');
    }
    if (status === 'cancelled' && existing.receivedQuantity > 0 && (!reason || reason.trim().length < 5)) {
      throw new Error('Provide a cancellation reason (at least 5 characters) when cancelling a partially received order.');
    }

    const now = new Date().toISOString();
    const updated: PurchaseOrder = {
      ...existing,
      status,
      updatedAt: now,
      cancelledAt: status === 'cancelled' ? now : existing.cancelledAt,
      cancellationReason: status === 'cancelled' ? reason?.trim() || 'Cancelled by user' : existing.cancellationReason,
    };

    await targetDb.purchaseOrders.put(updated);
    await recordAuditEvent(
      {
        entityType: 'purchaseOrder',
        entityUid: updated.uid,
        action: status === 'cancelled' ? 'cancel' : 'finalize',
        summary:
          status === 'cancelled'
            ? `Cancelled PO ${updated.orderNumber}: ${updated.cancellationReason}`
            : `Confirmed PO ${updated.orderNumber}`,
      },
      targetDb
    );
    return updated;
  });
}

export async function deletePurchaseOrder(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  await targetDb.transaction(
    'rw',
    [targetDb.purchaseOrders, targetDb.orderFulfillments, targetDb.purchaseInvoices, targetDb.auditLogs],
    async () => {
      const existing = await targetDb.purchaseOrders.get(id);
      if (!existing) throw new Error('Purchase order not found.');

      const fulfillmentCount = await targetDb.orderFulfillments
        .where('orderUid')
        .equals(existing.uid)
        .count();
      const piCount = await targetDb.purchaseInvoices
        .where('purchaseOrderUid')
        .equals(existing.uid)
        .count();

      if (existing.status !== 'draft' || fulfillmentCount > 0 || piCount > 0) {
        throw new Error(
          `Cannot delete PO ${existing.orderNumber}. Only draft orders with no receipts or purchase bills can be deleted; cancel it instead.`
        );
      }

      await targetDb.purchaseOrders.delete(id);
      await recordAuditEvent(
        {
          entityType: 'purchaseOrder',
          entityUid: existing.uid,
          action: 'delete',
          summary: `Deleted draft PO ${existing.orderNumber}`,
        },
        targetDb
      );
    }
  );
}

export interface RecordFulfillmentInput {
  orderUid: string;
  idempotencyKey: string;
  eventDate: string;
  referenceNumber: string;
  vehicleNumber: string;
  transporterName?: string;
  driverName?: string;
  lineAllocations: Array<{
    lineItemId: string;
    quantity: number;
    shortQuantity?: number;
    cancelledQuantity?: number;
  }>;
  overrideAuthorized?: boolean;
  overrideReason?: string;
  notes?: string;
}

/**
 * Transaction-safe partial receipt recorder for Purchase Orders.
 * Prevents duplicate submissions (idempotencyKey) and concurrent over-allocation.
 */
export async function recordPurchaseReceipt(
  input: RecordFulfillmentInput,
  targetDb: StoneledgerDatabase = db
): Promise<{ order: PurchaseOrder; fulfillment: OrderFulfillment }> {
  return targetDb.transaction(
    'rw',
    [targetDb.purchaseOrders, targetDb.orderFulfillments, targetDb.auditLogs],
    async () => {
      // Duplicate prevention
      const duplicate = await targetDb.orderFulfillments
        .where('idempotencyKey')
        .equals(input.idempotencyKey)
        .first();
      if (duplicate) {
        throw new Error(`Duplicate receipt blocked (reference "${duplicate.referenceNumber}" already recorded).`);
      }

      const order = await targetDb.purchaseOrders.where('uid').equals(input.orderUid).first();
      if (!order) throw new Error('Purchase order not found.');
      if (order.status === 'cancelled') {
        throw new Error('Cannot record receipts against a cancelled purchase order.');
      }

      const activeAllocs = input.lineAllocations.filter(
        (a) => (a.quantity || 0) > 0 || (a.shortQuantity || 0) > 0 || (a.cancelledQuantity || 0) > 0
      );
      if (activeAllocs.length === 0) {
        throw new Error('Enter a receipt quantity greater than zero for at least one line.');
      }

      let anyOverrideUsed = false;
      const recordedAllocations: OrderFulfillmentLineAllocation[] = [];
      const updatedItems = order.items.map((item) => ({ ...item }));

      for (const alloc of activeAllocs) {
        const line = updatedItems.find((i) => i.id === alloc.lineItemId);
        if (!line) throw new Error(`Order line "${alloc.lineItemId}" not found.`);

        const lineRemaining = Math.max(
          0,
          roundWeight(
            line.quantity -
              ((line.dispatchedQuantity ?? 0) + (line.shortQuantity ?? 0) + (line.cancelledQuantity ?? 0))
          )
        );
        const check = validateAllocationAgainstRemaining({
          remaining: lineRemaining,
          requestedFulfilled: alloc.quantity,
          requestedShort: alloc.shortQuantity,
          requestedCancelled: alloc.cancelledQuantity,
          overrideAuthorized: input.overrideAuthorized,
          overrideReason: input.overrideReason,
        });
        if (!check.ok) {
          throw new Error(`${line.productName}: ${check.error}`);
        }
        if (check.wouldOverAllocate) {
          anyOverrideUsed = true;
        }

        line.dispatchedQuantity = roundWeight((line.dispatchedQuantity ?? 0) + alloc.quantity);
        line.shortQuantity = roundWeight((line.shortQuantity ?? 0) + (alloc.shortQuantity ?? 0));
        line.cancelledQuantity = roundWeight(
          (line.cancelledQuantity ?? 0) + (alloc.cancelledQuantity ?? 0)
        );

        recordedAllocations.push({
          lineItemId: line.id,
          productUid: line.productUid,
          productName: line.productName,
          unit: line.unit,
          quantity: roundWeight(alloc.quantity),
          shortQuantity: roundWeight(alloc.shortQuantity ?? 0),
          cancelledQuantity: roundWeight(alloc.cancelledQuantity ?? 0),
        });
      }

      const receivedQuantity = roundWeight(
        updatedItems.reduce((sum, i) => sum + (i.dispatchedQuantity ?? 0), 0)
      );
      const shortQuantity = roundWeight(
        updatedItems.reduce((sum, i) => sum + (i.shortQuantity ?? 0), 0)
      );
      const cancelledQuantity = roundWeight(
        updatedItems.reduce((sum, i) => sum + (i.cancelledQuantity ?? 0), 0)
      );
      const remainingQuantity = Math.max(
        0,
        roundWeight(order.totalQuantity - (receivedQuantity + shortQuantity + cancelledQuantity))
      );

      const nextStatus: OrderStatus =
        remainingQuantity <= 0.0005 ? 'fulfilled' : 'partially_fulfilled';

      const eventTotalQty = roundWeight(recordedAllocations.reduce((s, a) => s + a.quantity, 0));
      const eventShortQty = roundWeight(recordedAllocations.reduce((s, a) => s + a.shortQuantity, 0));
      const eventCancelledQty = roundWeight(
        recordedAllocations.reduce((s, a) => s + a.cancelledQuantity, 0)
      );

      const primaryUnit = recordedAllocations[0]?.unit ?? 'MT';
      const allSameUnit = recordedAllocations.every((a) => a.unit === primaryUnit);
      const mtValues = recordedAllocations.map((a) => {
        const line = updatedItems.find((i) => i.id === a.lineItemId);
        return normalizeToMT(a.quantity, a.unit, line?.unitConversionFactorToMT);
      });
      const normalizedMT = mtValues.every((v) => v !== null)
        ? roundWeight(mtValues.reduce((s, v) => s + (v ?? 0), 0))
        : null;

      const now = new Date().toISOString();
      const fulfillment: OrderFulfillment = {
        uid: createUid('rcpt'),
        createdAt: now,
        updatedAt: now,
        orderType: 'purchase',
        orderUid: order.uid,
        orderNumber: order.orderNumber,
        idempotencyKey: input.idempotencyKey,
        eventType: 'receipt',
        eventDate: input.eventDate,
        referenceNumber: input.referenceNumber.trim() || `RCPT-${Date.now().toString(36).toUpperCase()}`,
        vehicleNumber: input.vehicleNumber.trim().toUpperCase(),
        transporterName: input.transporterName?.trim() ?? '',
        driverName: input.driverName?.trim() ?? '',
        totalQuantity: eventTotalQty,
        shortQuantity: eventShortQty,
        cancelledQuantity: eventCancelledQty,
        unit: allSameUnit ? primaryUnit : 'MIXED',
        normalizedMT,
        overrideAuthorized: anyOverrideUsed,
        overrideReason: anyOverrideUsed ? input.overrideReason?.trim() : undefined,
        lineAllocations: recordedAllocations,
        notes: (input.notes ?? '').trim(),
      };

      await targetDb.orderFulfillments.add(fulfillment);
      const updatedOrder: PurchaseOrder = {
        ...order,
        updatedAt: now,
        items: updatedItems,
        receivedQuantity,
        shortQuantity,
        cancelledQuantity,
        remainingQuantity,
        status: nextStatus,
      };
      await targetDb.purchaseOrders.put(updatedOrder);

      await recordAuditEvent(
        {
          entityType: 'purchaseOrder',
          entityUid: order.uid,
          action: 'update',
          summary: `Recorded receipt ${fulfillment.referenceNumber} for PO ${order.orderNumber}: ${eventTotalQty} ${fulfillment.unit} (remaining: ${remainingQuantity})${
            anyOverrideUsed ? ` [OVERRIDE: ${fulfillment.overrideReason}]` : ''
          }`,
        },
        targetDb
      );

      return { order: updatedOrder, fulfillment };
    }
  );
}

export interface SaveSalesOrderInput {
  id?: number;
  orderDate: string;
  expectedDeliveryDate?: string;
  transactionModel: TransactionModel;
  customerUid: string;
  billingPartyUid?: string;
  shipToPartyUid?: string;
  deliveryLocationId?: string;
  supplierUid?: string;
  linkedPurchaseOrderUid?: string;
  commissionConfig?: {
    mode: OrderCommissionConfig['mode'];
    rate: number;
    principalName?: string;
    agentNotes?: string;
  };
  lines: PricingLineInput[];
  orderDiscountPercent?: number;
  orderDiscountAmount?: number;
  estimatedPurchaseCost?: number;
  estimatedAllocatedExpenses?: number;
  paymentTermsDays?: number;
  notes?: string;
  specialInstructions?: string;
  status?: 'draft' | 'confirmed';
}

export async function saveSalesOrder(
  input: SaveSalesOrderInput,
  targetDb: StoneledgerDatabase = db
): Promise<SalesOrder> {
  if (input.lines.length === 0) {
    throw new Error('Add at least one limestone product line.');
  }

  const financialYear = getFinancialYear(input.orderDate);
  const businessProfile = await getActiveBusinessProfile(targetDb);
  const customer = await targetDb.customers.where('uid').equals(input.customerUid).first();
  if (!customer) throw new Error('Selected customer was not found.');

  const billingParty =
    input.billingPartyUid && input.billingPartyUid !== customer.uid
      ? (await targetDb.customers.where('uid').equals(input.billingPartyUid).first()) ?? customer
      : customer;

  const shipToParty =
    input.shipToPartyUid && input.shipToPartyUid !== customer.uid
      ? (await targetDb.customers.where('uid').equals(input.shipToPartyUid).first()) ?? customer
      : customer;

  const selectedDelivery = input.deliveryLocationId
    ? shipToParty.deliveryAddresses.find((l) => l.id === input.deliveryLocationId)
    : shipToParty.deliveryAddresses.find((l) => l.isDefault);

  const deliveryAddressSnapshot: AddressBlock = selectedDelivery
    ? {
        label: selectedDelivery.label,
        line1: selectedDelivery.line1,
        line2: selectedDelivery.line2,
        city: selectedDelivery.city,
        district: selectedDelivery.district,
        state: selectedDelivery.state,
        stateCode: selectedDelivery.stateCode,
        pinCode: selectedDelivery.pinCode,
      }
    : { ...shipToParty.billingAddress };

  const supplier = input.supplierUid
    ? await targetDb.suppliers.where('uid').equals(input.supplierUid).first()
    : undefined;

  const posRule = businessProfile?.defaultPlaceOfSupplyRule ?? 'delivery_location';
  const placeOfSupplyStateCode =
    posRule === 'customer_billing'
      ? billingParty.billingAddress.stateCode
      : deliveryAddressSnapshot.stateCode;
  const businessStateCode = businessProfile?.address.stateCode || billingParty.billingAddress.stateCode;
  const isInterState = determineInterState(businessStateCode, placeOfSupplyStateCode);

  const calculated = calculateOrderTotals({
    lines: input.lines,
    isInterState,
    orderDiscountPercent: input.orderDiscountPercent,
    orderDiscountAmount: input.orderDiscountAmount,
  });

  // Commission / agency income strictly separated from underlying goods value
  let commissionConfig: OrderCommissionConfig | undefined = undefined;
  let commissionAmount = 0;
  if (input.transactionModel === 'commission_agency' && input.commissionConfig) {
    commissionAmount = calculateCommissionIncome({
      mode: input.commissionConfig.mode,
      rate: input.commissionConfig.rate,
      quantity: calculated.normalizedTotalMT ?? calculated.totalQuantity,
      taxableValue: calculated.taxableValue,
    });
    commissionConfig = {
      ...input.commissionConfig,
      calculatedCommission: commissionAmount,
    };
  }

  let linkedPoCost = roundCurrency(input.estimatedPurchaseCost ?? 0);
  if (input.linkedPurchaseOrderUid && !linkedPoCost) {
    const linkedPo = await targetDb.purchaseOrders
      .where('uid')
      .equals(input.linkedPurchaseOrderUid)
      .first();
    if (linkedPo) linkedPoCost = linkedPo.taxableValue;
  }

  const marginSummary = calculateEstimatedMargin({
    transactionModel: input.transactionModel,
    salesTaxableValue: calculated.taxableValue,
    purchaseTaxableCost: linkedPoCost,
    commissionIncome: commissionAmount,
    allocatedExpenses: input.estimatedAllocatedExpenses ?? 0,
  });

  if (input.id === undefined) {
    const seq = await getNextDocumentNumber('sales_order', financialYear, targetDb);
    return targetDb.transaction('rw', [targetDb.salesOrders, targetDb.auditLogs], async () => {
      const now = new Date().toISOString();
      const record: SalesOrder = {
        uid: createUid('so'),
        createdAt: now,
        updatedAt: now,
        orderNumber: seq.number,
        financialYear,
        orderDate: input.orderDate,
        expectedDeliveryDate: input.expectedDeliveryDate || '',
        transactionModel: input.transactionModel,
        customerUid: customer.uid,
        customerNameSnapshot: customer.legalName,
        customerGstinSnapshot: customer.gstin,
        billingPartyUid: billingParty.uid,
        billingPartyNameSnapshot: billingParty.legalName,
        billingAddressSnapshot: { ...billingParty.billingAddress },
        shipToPartyUid: shipToParty.uid,
        shipToNameSnapshot: shipToParty.legalName,
        deliveryLocationId: selectedDelivery?.id,
        deliveryAddressSnapshot,
        supplierUid: supplier?.uid,
        supplierNameSnapshot: supplier?.factoryName,
        linkedPurchaseOrderUid: input.linkedPurchaseOrderUid || '',
        businessSnapshot: businessProfile ? createBusinessSnapshot(businessProfile) : undefined,
        placeOfSupplyStateCode,
        isInterState,
        items: calculated.items,
        totalQuantity: calculated.totalQuantity,
        dispatchedQuantity: 0,
        shortQuantity: 0,
        cancelledQuantity: 0,
        remainingQuantity: calculated.totalQuantity,
        subtotal: calculated.subtotal,
        discountTotal: calculated.discountTotal,
        orderDiscountPercent: input.orderDiscountPercent ?? 0,
        orderDiscountAmount: calculated.orderDiscountAmount,
        taxableValue: calculated.taxableValue,
        cgstTotal: calculated.cgstTotal,
        sgstTotal: calculated.sgstTotal,
        igstTotal: calculated.igstTotal,
        roundOff: calculated.roundOff,
        totalAmount: calculated.totalAmount,
        commissionAmount,
        commissionConfig,
        estimatedPurchaseCost: linkedPoCost,
        estimatedAllocatedExpenses: roundCurrency(input.estimatedAllocatedExpenses ?? 0),
        estimatedMargin: marginSummary.estimatedMargin,
        paymentTermsDays: input.paymentTermsDays ?? customer.paymentTermsDays,
        status: input.status ?? 'draft',
        paymentStatus: 'unpaid',
        notes: (input.notes ?? '').trim(),
        specialInstructions: (input.specialInstructions ?? '').trim(),
      };

      const id = await targetDb.salesOrders.add(record);
      record.id = id;

      await recordAuditEvent(
        {
          entityType: 'salesOrder',
          entityUid: record.uid,
          action: 'create',
          summary: `Created SO ${record.orderNumber} (${record.transactionModel}) for ${customer.legalName} (${record.totalQuantity} units, Rs.${record.totalAmount})`,
        },
        targetDb
      );

      return record;
    });
  }

  return targetDb.transaction('rw', [targetDb.salesOrders, targetDb.auditLogs], async () => {
    const existing = await targetDb.salesOrders.get(input.id!);
    if (!existing) throw new Error('Sales order not found.');
    if (existing.status === 'cancelled') {
      throw new Error('Cancelled sales orders cannot be modified.');
    }

    const oldMap = new Map(existing.items.map((it) => [it.id, it]));
    const mergedItems = calculated.items.map((item) => {
      const prev = oldMap.get(item.id);
      return {
        ...item,
        dispatchedQuantity: prev?.dispatchedQuantity ?? 0,
        shortQuantity: prev?.shortQuantity ?? 0,
        cancelledQuantity: prev?.cancelledQuantity ?? 0,
      };
    });

    const dispatched = existing.dispatchedQuantity ?? 0;
    const shortQty = existing.shortQuantity ?? 0;
    const cancelledQty = existing.cancelledQuantity ?? 0;
    const remaining = Math.max(
      0,
      roundWeight(calculated.totalQuantity - (dispatched + shortQty + cancelledQty))
    );

    const diffNotes = summarizeLineChanges(existing.items, mergedItems);

    const updated: SalesOrder = {
      ...existing,
      updatedAt: new Date().toISOString(),
      orderDate: input.orderDate,
      expectedDeliveryDate: input.expectedDeliveryDate || '',
      transactionModel: input.transactionModel,
      customerUid: customer.uid,
      customerNameSnapshot: customer.legalName,
      customerGstinSnapshot: customer.gstin,
      billingPartyUid: billingParty.uid,
      billingPartyNameSnapshot: billingParty.legalName,
      billingAddressSnapshot: { ...billingParty.billingAddress },
      shipToPartyUid: shipToParty.uid,
      shipToNameSnapshot: shipToParty.legalName,
      deliveryLocationId: selectedDelivery?.id,
      deliveryAddressSnapshot,
      supplierUid: supplier?.uid,
      supplierNameSnapshot: supplier?.factoryName,
      linkedPurchaseOrderUid: input.linkedPurchaseOrderUid || '',
      placeOfSupplyStateCode,
      isInterState,
      items: mergedItems,
      totalQuantity: calculated.totalQuantity,
      remainingQuantity: remaining,
      subtotal: calculated.subtotal,
      discountTotal: calculated.discountTotal,
      orderDiscountPercent: input.orderDiscountPercent ?? 0,
      orderDiscountAmount: calculated.orderDiscountAmount,
      taxableValue: calculated.taxableValue,
      cgstTotal: calculated.cgstTotal,
      sgstTotal: calculated.sgstTotal,
      igstTotal: calculated.igstTotal,
      roundOff: calculated.roundOff,
      totalAmount: calculated.totalAmount,
      commissionAmount,
      commissionConfig,
      estimatedPurchaseCost: linkedPoCost,
      estimatedAllocatedExpenses: roundCurrency(input.estimatedAllocatedExpenses ?? 0),
      estimatedMargin: marginSummary.estimatedMargin,
      paymentTermsDays: input.paymentTermsDays ?? customer.paymentTermsDays,
      notes: (input.notes ?? '').trim(),
      specialInstructions: (input.specialInstructions ?? '').trim(),
    };

    await targetDb.salesOrders.put(updated);
    await recordAuditEvent(
      {
        entityType: 'salesOrder',
        entityUid: updated.uid,
        action: 'update',
        summary: `Updated SO ${updated.orderNumber}${diffNotes.length ? ` (${diffNotes.join('; ')})` : ''}`,
      },
      targetDb
    );

    return updated;
  });
}

export async function changeSalesOrderStatus(
  id: number,
  status: Extract<OrderStatus, 'confirmed' | 'cancelled'>,
  reason?: string,
  targetDb: StoneledgerDatabase = db
): Promise<SalesOrder> {
  return targetDb.transaction('rw', [targetDb.salesOrders, targetDb.auditLogs], async () => {
    const existing = await targetDb.salesOrders.get(id);
    if (!existing) throw new Error('Sales order not found.');
    if (existing.status === 'cancelled') {
      throw new Error('Order is already cancelled.');
    }
    if (status === 'cancelled' && existing.dispatchedQuantity > 0 && (!reason || reason.trim().length < 5)) {
      throw new Error('Provide a cancellation reason (at least 5 characters) when cancelling a partially delivered order.');
    }

    const now = new Date().toISOString();
    const updated: SalesOrder = {
      ...existing,
      status,
      updatedAt: now,
      cancelledAt: status === 'cancelled' ? now : existing.cancelledAt,
      cancellationReason: status === 'cancelled' ? reason?.trim() || 'Cancelled by user' : existing.cancellationReason,
    };

    await targetDb.salesOrders.put(updated);
    await recordAuditEvent(
      {
        entityType: 'salesOrder',
        entityUid: updated.uid,
        action: status === 'cancelled' ? 'cancel' : 'finalize',
        summary:
          status === 'cancelled'
            ? `Cancelled SO ${updated.orderNumber}: ${updated.cancellationReason}`
            : `Confirmed SO ${updated.orderNumber}`,
      },
      targetDb
    );
    return updated;
  });
}

export async function deleteSalesOrder(
  id: number,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  await targetDb.transaction(
    'rw',
    [targetDb.salesOrders, targetDb.orderFulfillments, targetDb.salesInvoices, targetDb.auditLogs],
    async () => {
      const existing = await targetDb.salesOrders.get(id);
      if (!existing) throw new Error('Sales order not found.');

      const fulfillmentCount = await targetDb.orderFulfillments
        .where('orderUid')
        .equals(existing.uid)
        .count();
      const siCount = await targetDb.salesInvoices
        .where('salesOrderUid')
        .equals(existing.uid)
        .count();

      if (existing.status !== 'draft' || fulfillmentCount > 0 || siCount > 0) {
        throw new Error(
          `Cannot delete SO ${existing.orderNumber}. Only draft orders with no deliveries or invoices can be deleted; cancel it instead.`
        );
      }

      await targetDb.salesOrders.delete(id);
      await recordAuditEvent(
        {
          entityType: 'salesOrder',
          entityUid: existing.uid,
          action: 'delete',
          summary: `Deleted draft SO ${existing.orderNumber}`,
        },
        targetDb
      );
    }
  );
}

/**
 * Transaction-safe partial delivery recorder for Sales Orders.
 * Prevents duplicate submissions (idempotencyKey) and concurrent over-allocation.
 */
export async function recordSalesDelivery(
  input: RecordFulfillmentInput,
  targetDb: StoneledgerDatabase = db
): Promise<{ order: SalesOrder; fulfillment: OrderFulfillment }> {
  return targetDb.transaction(
    'rw',
    [targetDb.salesOrders, targetDb.orderFulfillments, targetDb.auditLogs],
    async () => {
      const duplicate = await targetDb.orderFulfillments
        .where('idempotencyKey')
        .equals(input.idempotencyKey)
        .first();
      if (duplicate) {
        throw new Error(`Duplicate delivery blocked (reference "${duplicate.referenceNumber}" already recorded).`);
      }

      const order = await targetDb.salesOrders.where('uid').equals(input.orderUid).first();
      if (!order) throw new Error('Sales order not found.');
      if (order.status === 'cancelled') {
        throw new Error('Cannot record deliveries against a cancelled sales order.');
      }

      const activeAllocs = input.lineAllocations.filter(
        (a) => (a.quantity || 0) > 0 || (a.shortQuantity || 0) > 0 || (a.cancelledQuantity || 0) > 0
      );
      if (activeAllocs.length === 0) {
        throw new Error('Enter a delivery quantity greater than zero for at least one line.');
      }

      let anyOverrideUsed = false;
      const recordedAllocations: OrderFulfillmentLineAllocation[] = [];
      const updatedItems = order.items.map((item) => ({ ...item }));

      for (const alloc of activeAllocs) {
        const line = updatedItems.find((i) => i.id === alloc.lineItemId);
        if (!line) throw new Error(`Order line "${alloc.lineItemId}" not found.`);

        const lineRemaining = Math.max(
          0,
          roundWeight(
            line.quantity -
              ((line.dispatchedQuantity ?? 0) + (line.shortQuantity ?? 0) + (line.cancelledQuantity ?? 0))
          )
        );
        const check = validateAllocationAgainstRemaining({
          remaining: lineRemaining,
          requestedFulfilled: alloc.quantity,
          requestedShort: alloc.shortQuantity,
          requestedCancelled: alloc.cancelledQuantity,
          overrideAuthorized: input.overrideAuthorized,
          overrideReason: input.overrideReason,
        });
        if (!check.ok) {
          throw new Error(`${line.productName}: ${check.error}`);
        }
        if (check.wouldOverAllocate) {
          anyOverrideUsed = true;
        }

        line.dispatchedQuantity = roundWeight((line.dispatchedQuantity ?? 0) + alloc.quantity);
        line.shortQuantity = roundWeight((line.shortQuantity ?? 0) + (alloc.shortQuantity ?? 0));
        line.cancelledQuantity = roundWeight(
          (line.cancelledQuantity ?? 0) + (alloc.cancelledQuantity ?? 0)
        );

        recordedAllocations.push({
          lineItemId: line.id,
          productUid: line.productUid,
          productName: line.productName,
          unit: line.unit,
          quantity: roundWeight(alloc.quantity),
          shortQuantity: roundWeight(alloc.shortQuantity ?? 0),
          cancelledQuantity: roundWeight(alloc.cancelledQuantity ?? 0),
        });
      }

      const dispatchedQuantity = roundWeight(
        updatedItems.reduce((sum, i) => sum + (i.dispatchedQuantity ?? 0), 0)
      );
      const shortQuantity = roundWeight(
        updatedItems.reduce((sum, i) => sum + (i.shortQuantity ?? 0), 0)
      );
      const cancelledQuantity = roundWeight(
        updatedItems.reduce((sum, i) => sum + (i.cancelledQuantity ?? 0), 0)
      );
      const remainingQuantity = Math.max(
        0,
        roundWeight(order.totalQuantity - (dispatchedQuantity + shortQuantity + cancelledQuantity))
      );

      const nextStatus: OrderStatus =
        remainingQuantity <= 0.0005 ? 'fulfilled' : 'partially_fulfilled';

      const eventTotalQty = roundWeight(recordedAllocations.reduce((s, a) => s + a.quantity, 0));
      const eventShortQty = roundWeight(recordedAllocations.reduce((s, a) => s + a.shortQuantity, 0));
      const eventCancelledQty = roundWeight(
        recordedAllocations.reduce((s, a) => s + a.cancelledQuantity, 0)
      );

      const primaryUnit = recordedAllocations[0]?.unit ?? 'MT';
      const allSameUnit = recordedAllocations.every((a) => a.unit === primaryUnit);
      const mtValues = recordedAllocations.map((a) => {
        const line = updatedItems.find((i) => i.id === a.lineItemId);
        return normalizeToMT(a.quantity, a.unit, line?.unitConversionFactorToMT);
      });
      const normalizedMT = mtValues.every((v) => v !== null)
        ? roundWeight(mtValues.reduce((s, v) => s + (v ?? 0), 0))
        : null;

      const now = new Date().toISOString();
      const fulfillment: OrderFulfillment = {
        uid: createUid('dlv'),
        createdAt: now,
        updatedAt: now,
        orderType: 'sales',
        orderUid: order.uid,
        orderNumber: order.orderNumber,
        idempotencyKey: input.idempotencyKey,
        eventType: 'delivery',
        eventDate: input.eventDate,
        referenceNumber: input.referenceNumber.trim() || `DLV-${Date.now().toString(36).toUpperCase()}`,
        vehicleNumber: input.vehicleNumber.trim().toUpperCase(),
        transporterName: input.transporterName?.trim() ?? '',
        driverName: input.driverName?.trim() ?? '',
        totalQuantity: eventTotalQty,
        shortQuantity: eventShortQty,
        cancelledQuantity: eventCancelledQty,
        unit: allSameUnit ? primaryUnit : 'MIXED',
        normalizedMT,
        overrideAuthorized: anyOverrideUsed,
        overrideReason: anyOverrideUsed ? input.overrideReason?.trim() : undefined,
        lineAllocations: recordedAllocations,
        notes: (input.notes ?? '').trim(),
      };

      await targetDb.orderFulfillments.add(fulfillment);
      const updatedOrder: SalesOrder = {
        ...order,
        updatedAt: now,
        items: updatedItems,
        dispatchedQuantity,
        shortQuantity,
        cancelledQuantity,
        remainingQuantity,
        status: nextStatus,
      };
      await targetDb.salesOrders.put(updatedOrder);

      await recordAuditEvent(
        {
          entityType: 'salesOrder',
          entityUid: order.uid,
          action: 'update',
          summary: `Recorded delivery ${fulfillment.referenceNumber} for SO ${order.orderNumber}: ${eventTotalQty} ${fulfillment.unit} (remaining: ${remainingQuantity})${
            anyOverrideUsed ? ` [OVERRIDE: ${fulfillment.overrideReason}]` : ''
          }`,
        },
        targetDb
      );

      return { order: updatedOrder, fulfillment };
    }
  );
}
