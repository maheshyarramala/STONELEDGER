import { createUid, db, type StoneledgerDatabase } from './database';
import { recordAuditEvent } from './audit';
import { createBusinessSnapshot, getActiveBusinessProfile } from './masters';
import { allocateDocumentNumberUnsafe } from './sequences';
import { getFinancialYear, roundCurrency } from '@/src/lib/format';
import { amountToWordsINR } from '@/src/lib/gst/amountInWords';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  isFinalizedPurchaseInvoice,
  isFinalizedSalesInvoice,
  validateAdvanceAllocation,
  validatePaymentAllocation,
} from '@/src/lib/finance';
import type {
  AdvanceAllocationRecord,
  AdvanceRecord,
  ExpenseCategoryRecord,
  ExpenseGstTreatment,
  ExpenseRecord,
  FinancialAdjustmentRecord,
  FinancialReportSettings,
  OpeningBalanceRecord,
  PaymentAllocationEntry,
  PaymentAllocationRecord,
  PaymentDirection,
  PaymentMode,
  PaymentPartyType,
  PaymentRecord,
  PaymentRecordType,
  ReceiptRecord,
} from './types';

// ============================================================
// HELPERS: TARGET BALANCE MUTATION (INSIDE OPEN RW TRANSACTION)
// ============================================================

async function getTargetOutstandingUnsafe(
  targetType: 'sales_invoice' | 'purchase_invoice' | 'lorry_hire' | 'expense',
  targetUid: string,
  targetDb: StoneledgerDatabase
): Promise<{ number: string; outstanding: number; total: number }> {
  if (targetType === 'sales_invoice') {
    const inv = await targetDb.salesInvoices.where('uid').equals(targetUid).first();
    if (!inv) throw new Error('Target sales invoice not found.');
    if (!isFinalizedSalesInvoice(inv)) {
      throw new Error(`Sales invoice ${inv.invoiceNumber} is not finalized (draft/proforma/cancelled cannot be settled).`);
    }
    return { number: inv.invoiceNumber, outstanding: roundCurrency(inv.balanceDue), total: roundCurrency(inv.totalAmount) };
  }
  if (targetType === 'purchase_invoice') {
    const inv = await targetDb.purchaseInvoices.where('uid').equals(targetUid).first();
    if (!inv) throw new Error('Target purchase invoice not found.');
    if (!isFinalizedPurchaseInvoice(inv)) {
      throw new Error(`Purchase invoice ${inv.invoiceNumber} is not eligible for settlement.`);
    }
    return { number: inv.invoiceNumber, outstanding: roundCurrency(inv.balanceDue), total: roundCurrency(inv.totalAmount) };
  }
  if (targetType === 'lorry_hire') {
    const lh = await targetDb.lorryHires.where('uid').equals(targetUid).first();
    if (!lh) throw new Error('Target lorry hire voucher not found.');
    if (lh.status === 'cancelled') throw new Error(`Lorry hire voucher ${lh.voucherNumber} is cancelled.`);
    return {
      number: lh.voucherNumber,
      outstanding: roundCurrency(lh.balancePayable),
      total: roundCurrency(lh.grandTotalPayable ?? lh.totalPayableBeforeTax),
    };
  }
  const exp = await targetDb.expenses.where('uid').equals(targetUid).first();
  if (!exp) throw new Error('Target expense record not found.');
  if (exp.status === 'cancelled') throw new Error(`Expense ${exp.expenseNumber} is cancelled.`);
  return {
    number: exp.expenseNumber,
    outstanding: roundCurrency(exp.balanceDue ?? 0),
    total: roundCurrency(exp.amount),
  };
}

async function applyDeltaToTargetUnsafe(
  targetType: 'sales_invoice' | 'purchase_invoice' | 'lorry_hire' | 'expense',
  targetUid: string,
  settledDelta: number,
  targetDb: StoneledgerDatabase
): Promise<void> {
  const now = new Date().toISOString();
  if (targetType === 'sales_invoice') {
    const inv = await targetDb.salesInvoices.where('uid').equals(targetUid).first();
    if (!inv) return;
    const nextReceived = roundCurrency(Math.max(0, (inv.receivedAmount ?? 0) + settledDelta));
    const nextBalance = roundCurrency(Math.max(0, inv.totalAmount - nextReceived));
    const nextStatus =
      inv.status === 'cancelled'
        ? 'cancelled'
        : nextBalance <= 0.01 && inv.totalAmount > 0
          ? 'paid'
          : nextReceived > 0.01
            ? 'partially_paid'
            : 'finalized';
    await targetDb.salesInvoices.update(inv.id!, {
      receivedAmount: nextReceived,
      balanceDue: nextBalance,
      status: nextStatus,
      updatedAt: now,
    });
    return;
  }
  if (targetType === 'purchase_invoice') {
    const inv = await targetDb.purchaseInvoices.where('uid').equals(targetUid).first();
    if (!inv) return;
    const nextPaid = roundCurrency(Math.max(0, (inv.paidAmount ?? 0) + settledDelta));
    const nextBalance = roundCurrency(Math.max(0, inv.totalAmount - nextPaid));
    const nextStatus =
      inv.status === 'cancelled'
        ? 'cancelled'
        : nextBalance <= 0.01 && inv.totalAmount > 0
          ? 'paid'
          : nextPaid > 0.01
            ? 'partially_paid'
            : 'finalized';
    await targetDb.purchaseInvoices.update(inv.id!, {
      paidAmount: nextPaid,
      balanceDue: nextBalance,
      status: nextStatus,
      updatedAt: now,
    });
    return;
  }
  if (targetType === 'lorry_hire') {
    const lh = await targetDb.lorryHires.where('uid').equals(targetUid).first();
    if (!lh) return;
    const total = roundCurrency(lh.grandTotalPayable ?? lh.totalPayableBeforeTax);
    const nextBalance = roundCurrency(Math.max(0, (lh.balancePayable ?? total) - settledDelta));
    const nextStatus =
      nextBalance <= 0.01 && total > 0
        ? 'paid'
        : nextBalance < total - 0.01
          ? 'partial'
          : 'unpaid';
    await targetDb.lorryHires.update(lh.id!, {
      balancePayable: nextBalance,
      paymentStatus: nextStatus,
      updatedAt: now,
    });
    return;
  }
  const exp = await targetDb.expenses.where('uid').equals(targetUid).first();
  if (!exp) return;
  const nextPaid = roundCurrency(Math.max(0, (exp.paidAmount ?? 0) + settledDelta));
  const nextBalance = roundCurrency(Math.max(0, exp.amount - nextPaid));
  const nextStatus =
    nextBalance <= 0.01 && exp.amount > 0 ? 'paid' : nextPaid > 0.01 ? 'partial' : 'unpaid';
  await targetDb.expenses.update(exp.id!, {
    paidAmount: nextPaid,
    balanceDue: nextBalance,
    paymentStatus: nextStatus,
    updatedAt: now,
  });
}

async function logPaymentEventUnsafe(
  targetDb: StoneledgerDatabase,
  params: {
    paymentUid: string;
    paymentRefNumber: string;
    eventType:
      | 'created'
      | 'allocated'
      | 'reallocated'
      | 'allocation_reversed'
      | 'reversed'
      | 'cancelled'
      | 'receipt_issued';
    summary: string;
    amount?: number;
    details?: string;
  }
) {
  const now = new Date().toISOString();
  await targetDb.paymentEvents.add({
    uid: createUid('pevt'),
    createdAt: now,
    updatedAt: now,
    paymentUid: params.paymentUid,
    paymentRefNumber: params.paymentRefNumber,
    eventType: params.eventType,
    summary: params.summary,
    amount: params.amount,
    details: params.details,
    actor: 'Local User',
  });
}

// ============================================================
// 1. PAYMENTS, RECEIPTS & MULTI-INVOICE ALLOCATIONS
// ============================================================

export interface RecordPaymentAllocationInput {
  targetType: 'sales_invoice' | 'purchase_invoice' | 'lorry_hire' | 'expense';
  targetUid: string;
  allocatedAmount: number;
}

export interface RecordPaymentInput {
  paymentDate: string;
  paymentType: PaymentRecordType;
  partyType: PaymentPartyType;
  partyUid: string;
  partyNameFallback?: string;
  mode: PaymentMode;
  amount: number;
  bankAccountDescription?: string;
  bankOrUpiRef?: string;
  upiRef?: string;
  chequeNumber?: string;
  chequeDate?: string;
  attachmentName?: string;
  attachmentDataUrl?: string;
  notes?: string;
  allocations?: RecordPaymentAllocationInput[];
  keepUnallocatedAsAdvance?: boolean;
}

function resolveDirection(paymentType: PaymentRecordType): PaymentDirection {
  switch (paymentType) {
    case 'customer_receipt':
    case 'customer_advance':
      return 'received_from_customer';
    case 'supplier_payment':
    case 'supplier_advance':
      return 'paid_to_supplier';
    case 'transporter_payment':
    case 'transport_advance':
      return 'paid_to_transporter';
    case 'refund_to_customer':
      return 'refund_paid';
    case 'refund_from_supplier':
      return 'refund_received';
    default:
      return 'paid_other';
  }
}

export async function recordPayment(
  input: RecordPaymentInput,
  targetDb: StoneledgerDatabase = db
): Promise<{ payment: PaymentRecord; receipt?: ReceiptRecord; advance?: AdvanceRecord }> {
  const fy = getFinancialYear(input.paymentDate);
  const amount = roundCurrency(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Payment amount must be greater than zero.');
  }
  const direction = resolveDirection(input.paymentType);
  const activeBusiness = await getActiveBusinessProfile(targetDb);

  return targetDb.transaction(
    'rw',
    [
      targetDb.payments,
      targetDb.paymentAllocations,
      targetDb.paymentEvents,
      targetDb.receipts,
      targetDb.advances,
      targetDb.salesInvoices,
      targetDb.purchaseInvoices,
      targetDb.lorryHires,
      targetDb.expenses,
      targetDb.customers,
      targetDb.suppliers,
      targetDb.transporters,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.auditLogs,
    ],
    async () => {
      let partyName = (input.partyNameFallback ?? '').trim();
      let custGstin = '';
      let custAddress;

      if (input.partyType === 'customer') {
        const c = await targetDb.customers.where('uid').equals(input.partyUid).first();
        if (!c) throw new Error('Selected customer not found.');
        partyName = c.legalName;
        custGstin = c.gstin || '';
        custAddress = c.billingAddress;
      } else if (input.partyType === 'supplier') {
        const s = await targetDb.suppliers.where('uid').equals(input.partyUid).first();
        if (!s) throw new Error('Selected supplier not found.');
        partyName = s.factoryName || s.legalName;
      } else if (input.partyType === 'transporter') {
        const t = await targetDb.transporters.where('uid').equals(input.partyUid).first();
        if (!t) throw new Error('Selected transporter not found.');
        partyName = t.name;
      } else if (!partyName) {
        partyName = 'Other Party';
      }

      // Resolve & validate allocations atomically
      const rawAllocs = (input.allocations ?? []).filter((a) => roundCurrency(a.allocatedAmount) > 0);
      const resolvedTargets: Array<{
        targetType: RecordPaymentAllocationInput['targetType'];
        targetUid: string;
        targetNumber: string;
        allocatedAmount: number;
        eligibleOutstanding: number;
      }> = [];

      for (const a of rawAllocs) {
        const info = await getTargetOutstandingUnsafe(a.targetType, a.targetUid, targetDb);
        resolvedTargets.push({
          targetType: a.targetType,
          targetUid: a.targetUid,
          targetNumber: info.number,
          allocatedAmount: roundCurrency(a.allocatedAmount),
          eligibleOutstanding: info.outstanding,
        });
      }

      const validation = validatePaymentAllocation({
        paymentAmount: amount,
        allocations: resolvedTargets,
        allowUnallocatedAsAdvance: input.keepUnallocatedAsAdvance ?? true,
      });
      if (!validation.ok) {
        throw new Error(validation.errors[0]);
      }

      const seqType =
        input.partyType === 'customer' && direction === 'received_from_customer'
          ? 'payment_receipt'
          : input.partyType === 'supplier'
            ? 'supplier_payment_voucher'
            : input.partyType === 'transporter'
              ? 'transporter_payment_voucher'
              : 'expense_voucher';

      const seq = await allocateDocumentNumberUnsafe(seqType, fy, targetDb);
      const now = new Date().toISOString();

      const allocEntries: PaymentAllocationEntry[] = resolvedTargets.map((t) => ({
        invoiceUid: t.targetUid,
        invoiceNumber: t.targetNumber,
        allocatedAmount: t.allocatedAmount,
        targetType: t.targetType,
      }));

      const payment: PaymentRecord = {
        uid: createUid('pay'),
        createdAt: now,
        updatedAt: now,
        referenceNumber: seq.number,
        financialYear: fy,
        paymentType: input.paymentType,
        direction,
        partyType: input.partyType,
        partyUid: input.partyUid,
        partyNameSnapshot: partyName,
        paymentDate: input.paymentDate,
        currency: 'INR',
        mode: input.mode,
        amount,
        allocatedAmount: validation.totalAllocated,
        unallocatedAmount: validation.unallocatedAmount,
        allocations: allocEntries,
        bankAccountDescription: input.bankAccountDescription?.trim(),
        bankOrUpiRef: input.bankOrUpiRef?.trim() || input.upiRef?.trim(),
        upiRef: input.upiRef?.trim(),
        chequeNumber: input.chequeNumber?.trim(),
        chequeDate: input.chequeDate?.trim(),
        attachmentName: input.attachmentName,
        attachmentDataUrl: input.attachmentDataUrl,
        status: 'posted',
        notes: (input.notes ?? '').trim(),
      };

      payment.id = await targetDb.payments.add(payment);

      await logPaymentEventUnsafe(targetDb, {
        paymentUid: payment.uid,
        paymentRefNumber: payment.referenceNumber,
        eventType: 'created',
        summary: `Recorded ${input.paymentType.replace(/_/g, ' ')} ${payment.referenceNumber} for ₹${amount.toFixed(2)}`,
        amount,
      });

      // Apply allocations & store normalized allocation rows
      for (const t of resolvedTargets) {
        await targetDb.paymentAllocations.add({
          uid: createUid('palloc'),
          createdAt: now,
          updatedAt: now,
          paymentUid: payment.uid,
          paymentRefNumber: payment.referenceNumber,
          partyType: input.partyType,
          partyUid: input.partyUid,
          targetType: t.targetType,
          targetUid: t.targetUid,
          targetNumber: t.targetNumber,
          allocatedAmount: t.allocatedAmount,
          allocationDate: input.paymentDate,
          status: 'active',
        });
        await applyDeltaToTargetUnsafe(t.targetType, t.targetUid, t.allocatedAmount, targetDb);
        await logPaymentEventUnsafe(targetDb, {
          paymentUid: payment.uid,
          paymentRefNumber: payment.referenceNumber,
          eventType: 'allocated',
          summary: `Allocated ₹${t.allocatedAmount.toFixed(2)} to ${t.targetNumber}`,
          amount: t.allocatedAmount,
        });
      }

      // Create Customer Receipt for customer receipts / advances
      let receipt: ReceiptRecord | undefined;
      if (input.partyType === 'customer' && direction === 'received_from_customer') {
        const snapshot = activeBusiness
          ? createBusinessSnapshot(activeBusiness)
          : {
              legalName: 'Business Profile Not Set',
              tradeName: 'STONELEDGER ERP',
              gstin: '',
              pan: '',
              address: { line1: '', city: '', state: '', stateCode: '', pinCode: '' },
              mobile: '',
              email: '',
              bankDetails: { bankName: '', accountNumber: '', ifsc: '', branch: '' },
              authorizedSignatory: '',
            };
        receipt = {
          uid: createUid('rcpt'),
          createdAt: now,
          updatedAt: now,
          receiptNumber: seq.number,
          financialYear: fy,
          paymentUid: payment.uid,
          paymentRefNumber: payment.referenceNumber,
          customerUid: input.partyUid,
          customerNameSnapshot: partyName,
          customerGstinSnapshot: custGstin,
          customerAddressSnapshot: custAddress,
          receiptDate: input.paymentDate,
          amount,
          allocatedAmount: validation.totalAllocated,
          unallocatedAdvanceAmount: validation.unallocatedAmount,
          allocations: allocEntries,
          mode: input.mode,
          referenceNumber: payment.bankOrUpiRef || payment.chequeNumber || '',
          amountInWords: amountToWordsINR(amount),
          businessSnapshot: snapshot,
          status: 'issued',
          notes: payment.notes,
        };
        receipt.id = await targetDb.receipts.add(receipt);
        payment.linkedReceiptUid = receipt.uid;
        payment.linkedReceiptNumber = receipt.receiptNumber;
        await targetDb.payments.update(payment.id!, {
          linkedReceiptUid: receipt.uid,
          linkedReceiptNumber: receipt.receiptNumber,
        });
        await logPaymentEventUnsafe(targetDb, {
          paymentUid: payment.uid,
          paymentRefNumber: payment.referenceNumber,
          eventType: 'receipt_issued',
          summary: `Issued Customer Receipt ${receipt.receiptNumber}`,
          amount,
        });
      }

      // Create Advance record if explicit advance OR unallocated amount retained as advance
      let advance: AdvanceRecord | undefined;
      const isExplicitAdvance =
        input.paymentType === 'customer_advance' ||
        input.paymentType === 'supplier_advance' ||
        input.paymentType === 'transport_advance';
      const shouldCreateAdvance =
        (isExplicitAdvance || input.keepUnallocatedAsAdvance !== false) &&
        validation.unallocatedAmount > 0.01 &&
        (direction === 'received_from_customer' ||
          direction === 'paid_to_supplier' ||
          direction === 'paid_to_transporter');

      if (shouldCreateAdvance) {
        const advSeq = await allocateDocumentNumberUnsafe('advance_voucher', fy, targetDb);
        advance = {
          uid: createUid('adv'),
          createdAt: now,
          updatedAt: now,
          advanceNumber: advSeq.number,
          financialYear: fy,
          partyType: input.partyType,
          partyUid: input.partyUid,
          partyNameSnapshot: partyName,
          advanceDate: input.paymentDate,
          direction: direction === 'received_from_customer' ? 'received' : 'paid',
          mode: input.mode,
          originalAmount: validation.unallocatedAmount,
          adjustedAmount: 0,
          availableBalance: validation.unallocatedAmount,
          paymentUid: payment.uid,
          referenceNumber: payment.referenceNumber,
          bankOrUpiRef: payment.bankOrUpiRef,
          chequeNumber: payment.chequeNumber,
          chequeDate: payment.chequeDate,
          status: 'open',
          notes: `Unallocated balance retained as advance from ${payment.referenceNumber}.`,
        };
        advance.id = await targetDb.advances.add(advance);
        payment.linkedAdvanceUid = advance.uid;
        await targetDb.payments.update(payment.id!, { linkedAdvanceUid: advance.uid });
      }

      await recordAuditEvent(
        {
          entityType: 'payment',
          entityUid: payment.uid,
          action: 'create',
          summary: `Recorded ${payment.referenceNumber} (${partyName}, ₹${amount.toFixed(2)}, allocated ₹${validation.totalAllocated.toFixed(2)})`,
        },
        targetDb
      );

      return { payment, receipt, advance };
    }
  );
}

/**
 * Reallocates an existing posted payment with full reversal of prior allocations
 * and append-only audit trail (never silently deletes historical allocation events).
 */
export async function reallocatePayment(
  paymentId: number,
  newAllocations: RecordPaymentAllocationInput[],
  reason: string,
  targetDb: StoneledgerDatabase = db
): Promise<PaymentRecord> {
  if (!reason || reason.trim().length < 5) {
    throw new Error('Provide a reallocation reason (minimum 5 characters).');
  }

  return targetDb.transaction(
    'rw',
    [
      targetDb.payments,
      targetDb.paymentAllocations,
      targetDb.paymentEvents,
      targetDb.receipts,
      targetDb.advances,
      targetDb.salesInvoices,
      targetDb.purchaseInvoices,
      targetDb.lorryHires,
      targetDb.expenses,
      targetDb.auditLogs,
    ],
    async () => {
      const payment = await targetDb.payments.get(paymentId);
      if (!payment) throw new Error('Payment not found.');
      if (payment.status === 'reversed' || payment.status === 'cancelled') {
        throw new Error('Cannot reallocate a reversed or cancelled payment.');
      }

      const now = new Date().toISOString();
      const existingAllocs = await targetDb.paymentAllocations
        .where('paymentUid')
        .equals(payment.uid)
        .and((a) => a.status === 'active')
        .toArray();

      // Reverse existing active allocations cleanly
      for (const a of existingAllocs) {
        await applyDeltaToTargetUnsafe(a.targetType, a.targetUid, -a.allocatedAmount, targetDb);
        await targetDb.paymentAllocations.update(a.id!, {
          status: 'reversed',
          reversedAt: now,
          reversalReason: `Reallocated: ${reason.trim()}`,
          updatedAt: now,
        });
        await logPaymentEventUnsafe(targetDb, {
          paymentUid: payment.uid,
          paymentRefNumber: payment.referenceNumber,
          eventType: 'allocation_reversed',
          summary: `Reversed allocation of ₹${a.allocatedAmount.toFixed(2)} from ${a.targetNumber}`,
          amount: a.allocatedAmount,
          details: reason.trim(),
        });
      }

      // Validate new allocations against freshly restored balances
      const resolved: Array<{
        targetType: RecordPaymentAllocationInput['targetType'];
        targetUid: string;
        targetNumber: string;
        allocatedAmount: number;
        eligibleOutstanding: number;
      }> = [];
      for (const a of newAllocations.filter((x) => roundCurrency(x.allocatedAmount) > 0)) {
        const info = await getTargetOutstandingUnsafe(a.targetType, a.targetUid, targetDb);
        resolved.push({
          targetType: a.targetType,
          targetUid: a.targetUid,
          targetNumber: info.number,
          allocatedAmount: roundCurrency(a.allocatedAmount),
          eligibleOutstanding: info.outstanding,
        });
      }

      const val = validatePaymentAllocation({
        paymentAmount: payment.amount,
        allocations: resolved,
        allowUnallocatedAsAdvance: true,
      });
      if (!val.ok) {
        throw new Error(val.errors[0]);
      }

      for (const t of resolved) {
        await targetDb.paymentAllocations.add({
          uid: createUid('palloc'),
          createdAt: now,
          updatedAt: now,
          paymentUid: payment.uid,
          paymentRefNumber: payment.referenceNumber,
          partyType: payment.partyType,
          partyUid: payment.partyUid,
          targetType: t.targetType,
          targetUid: t.targetUid,
          targetNumber: t.targetNumber,
          allocatedAmount: t.allocatedAmount,
          allocationDate: now.slice(0, 10),
          status: 'active',
        });
        await applyDeltaToTargetUnsafe(t.targetType, t.targetUid, t.allocatedAmount, targetDb);
      }

      const allocEntries: PaymentAllocationEntry[] = resolved.map((t) => ({
        invoiceUid: t.targetUid,
        invoiceNumber: t.targetNumber,
        allocatedAmount: t.allocatedAmount,
        targetType: t.targetType,
      }));

      const updated: PaymentRecord = {
        ...payment,
        allocations: allocEntries,
        allocatedAmount: val.totalAllocated,
        unallocatedAmount: val.unallocatedAmount,
        updatedAt: now,
      };
      await targetDb.payments.put(updated);

      if (payment.linkedReceiptUid) {
        const rcpt = await targetDb.receipts.where('uid').equals(payment.linkedReceiptUid).first();
        if (rcpt) {
          await targetDb.receipts.update(rcpt.id!, {
            allocations: allocEntries,
            allocatedAmount: val.totalAllocated,
            unallocatedAdvanceAmount: val.unallocatedAmount,
            updatedAt: now,
          });
        }
      }

      await logPaymentEventUnsafe(targetDb, {
        paymentUid: payment.uid,
        paymentRefNumber: payment.referenceNumber,
        eventType: 'reallocated',
        summary: `Reallocated ${payment.referenceNumber}: ₹${val.totalAllocated.toFixed(2)} allocated, ₹${val.unallocatedAmount.toFixed(2)} unallocated`,
        details: reason.trim(),
      });

      await recordAuditEvent(
        {
          entityType: 'payment',
          entityUid: payment.uid,
          action: 'update',
          summary: `Reallocated payment ${payment.referenceNumber} (${reason.trim()})`,
        },
        targetDb
      );

      return updated;
    }
  );
}

/**
 * Reverses a payment / receipt atomically, restoring all target invoice balances,
 * reversing any linked advance (if unadjusted), and preserving full audit history.
 */
export async function reversePayment(
  paymentId: number,
  reason: string,
  targetDb: StoneledgerDatabase = db
): Promise<PaymentRecord> {
  if (!reason || reason.trim().length < 5) {
    throw new Error('Provide a reversal reason (minimum 5 characters).');
  }

  return targetDb.transaction(
    'rw',
    [
      targetDb.payments,
      targetDb.paymentAllocations,
      targetDb.paymentEvents,
      targetDb.receipts,
      targetDb.advances,
      targetDb.advanceAllocations,
      targetDb.salesInvoices,
      targetDb.purchaseInvoices,
      targetDb.lorryHires,
      targetDb.expenses,
      targetDb.auditLogs,
    ],
    async () => {
      const payment = await targetDb.payments.get(paymentId);
      if (!payment) throw new Error('Payment not found.');
      if (payment.status === 'reversed' || payment.status === 'cancelled') {
        throw new Error(`Payment ${payment.referenceNumber} is already reversed/cancelled.`);
      }

      const now = new Date().toISOString();

      // Check linked advance hasn't been partially adjusted yet
      if (payment.linkedAdvanceUid) {
        const adv = await targetDb.advances.where('uid').equals(payment.linkedAdvanceUid).first();
        if (adv && adv.adjustedAmount > 0.01) {
          throw new Error(
            `Cannot reverse ${payment.referenceNumber} because linked advance ${adv.advanceNumber} already has ₹${adv.adjustedAmount.toFixed(2)} adjusted. Reverse those advance allocations first.`
          );
        }
        if (adv) {
          await targetDb.advances.update(adv.id!, {
            status: 'reversed',
            availableBalance: 0,
            reversalReason: reason.trim(),
            reversedAt: now,
            updatedAt: now,
          });
        }
      }

      const activeAllocs = await targetDb.paymentAllocations
        .where('paymentUid')
        .equals(payment.uid)
        .and((a) => a.status === 'active')
        .toArray();

      for (const a of activeAllocs) {
        await applyDeltaToTargetUnsafe(a.targetType, a.targetUid, -a.allocatedAmount, targetDb);
        await targetDb.paymentAllocations.update(a.id!, {
          status: 'reversed',
          reversedAt: now,
          reversalReason: reason.trim(),
          updatedAt: now,
        });
      }

      if (payment.linkedReceiptUid) {
        const rcpt = await targetDb.receipts.where('uid').equals(payment.linkedReceiptUid).first();
        if (rcpt) {
          await targetDb.receipts.update(rcpt.id!, {
            status: 'reversed',
            reversalReason: reason.trim(),
            reversedAt: now,
            updatedAt: now,
          });
        }
      }

      const updated: PaymentRecord = {
        ...payment,
        status: 'reversed',
        reversalReason: reason.trim(),
        reversedAt: now,
        updatedAt: now,
      };
      await targetDb.payments.put(updated);

      await logPaymentEventUnsafe(targetDb, {
        paymentUid: payment.uid,
        paymentRefNumber: payment.referenceNumber,
        eventType: 'reversed',
        summary: `Reversed ${payment.referenceNumber} (₹${payment.amount.toFixed(2)})`,
        amount: payment.amount,
        details: reason.trim(),
      });

      await recordAuditEvent(
        {
          entityType: 'payment',
          entityUid: payment.uid,
          action: 'cancel',
          summary: `Reversed payment ${payment.referenceNumber}: ${reason.trim()}`,
        },
        targetDb
      );

      return updated;
    }
  );
}

// ============================================================
// 2. ADVANCE ALLOCATIONS & REVERSALS
// ============================================================

export async function applyAdvanceToTarget(
  params: {
    advanceUid: string;
    targetType: 'sales_invoice' | 'purchase_invoice' | 'lorry_hire' | 'expense';
    targetUid: string;
    allocatedAmount: number;
    allocationDate: string;
    notes?: string;
  },
  targetDb: StoneledgerDatabase = db
): Promise<AdvanceAllocationRecord> {
  return targetDb.transaction(
    'rw',
    [
      targetDb.advances,
      targetDb.advanceAllocations,
      targetDb.salesInvoices,
      targetDb.purchaseInvoices,
      targetDb.lorryHires,
      targetDb.expenses,
      targetDb.auditLogs,
    ],
    async () => {
      const adv = await targetDb.advances.where('uid').equals(params.advanceUid).first();
      if (!adv) throw new Error('Advance record not found.');
      if (adv.status === 'reversed' || adv.status === 'cancelled') {
        throw new Error(`Advance ${adv.advanceNumber} is reversed/cancelled.`);
      }

      const targetInfo = await getTargetOutstandingUnsafe(params.targetType, params.targetUid, targetDb);
      const val = validateAdvanceAllocation({
        availableAdvance: adv.availableBalance,
        allocatedAmount: params.allocatedAmount,
        targetOutstanding: targetInfo.outstanding,
        targetNumber: targetInfo.number,
      });
      if (!val.ok) {
        throw new Error(val.errors[0]);
      }

      const amt = roundCurrency(params.allocatedAmount);
      const now = new Date().toISOString();

      const alloc: AdvanceAllocationRecord = {
        uid: createUid('aalloc'),
        createdAt: now,
        updatedAt: now,
        advanceUid: adv.uid,
        advanceNumber: adv.advanceNumber,
        partyType: adv.partyType,
        partyUid: adv.partyUid,
        targetType: params.targetType,
        targetUid: params.targetUid,
        targetNumber: targetInfo.number,
        allocatedAmount: amt,
        allocationDate: params.allocationDate,
        status: 'active',
        notes: params.notes?.trim(),
      };
      alloc.id = await targetDb.advanceAllocations.add(alloc);

      const nextAdjusted = roundCurrency(adv.adjustedAmount + amt);
      const nextAvail = roundCurrency(Math.max(0, adv.originalAmount - nextAdjusted));
      await targetDb.advances.update(adv.id!, {
        adjustedAmount: nextAdjusted,
        availableBalance: nextAvail,
        status: nextAvail <= 0.01 ? 'fully_adjusted' : 'partially_adjusted',
        updatedAt: now,
      });

      await applyDeltaToTargetUnsafe(params.targetType, params.targetUid, amt, targetDb);

      await recordAuditEvent(
        {
          entityType: 'advance',
          entityUid: adv.uid,
          action: 'update',
          summary: `Adjusted ₹${amt.toFixed(2)} from ${adv.advanceNumber} against ${targetInfo.number}`,
        },
        targetDb
      );

      return alloc;
    }
  );
}

export async function reverseAdvanceAllocation(
  allocationId: number,
  reason: string,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  if (!reason || reason.trim().length < 5) {
    throw new Error('Provide a reversal reason (minimum 5 characters).');
  }
  await targetDb.transaction(
    'rw',
    [
      targetDb.advances,
      targetDb.advanceAllocations,
      targetDb.salesInvoices,
      targetDb.purchaseInvoices,
      targetDb.lorryHires,
      targetDb.expenses,
      targetDb.auditLogs,
    ],
    async () => {
      const alloc = await targetDb.advanceAllocations.get(allocationId);
      if (!alloc) throw new Error('Advance allocation not found.');
      if (alloc.status === 'reversed') throw new Error('Allocation already reversed.');
      const adv = await targetDb.advances.where('uid').equals(alloc.advanceUid).first();
      if (!adv) throw new Error('Parent advance not found.');

      const now = new Date().toISOString();
      await targetDb.advanceAllocations.update(alloc.id!, {
        status: 'reversed',
        reversedAt: now,
        reversalReason: reason.trim(),
        updatedAt: now,
      });

      await applyDeltaToTargetUnsafe(alloc.targetType, alloc.targetUid, -alloc.allocatedAmount, targetDb);

      const nextAdjusted = roundCurrency(Math.max(0, adv.adjustedAmount - alloc.allocatedAmount));
      const nextAvail = roundCurrency(Math.max(0, adv.originalAmount - nextAdjusted));
      await targetDb.advances.update(adv.id!, {
        adjustedAmount: nextAdjusted,
        availableBalance: nextAvail,
        status: nextAdjusted <= 0.01 ? 'open' : 'partially_adjusted',
        updatedAt: now,
      });

      await recordAuditEvent(
        {
          entityType: 'advance',
          entityUid: adv.uid,
          action: 'cancel',
          summary: `Reversed advance adjustment ₹${alloc.allocatedAmount.toFixed(2)} on ${alloc.targetNumber}`,
        },
        targetDb
      );
    }
  );
}

// ============================================================
// 3. EXPENSE CATEGORIES & EXPENSES (ZERO DUPLICATE FREIGHT)
// ============================================================

export async function ensureDefaultExpenseCategories(targetDb: StoneledgerDatabase = db): Promise<void> {
  const count = await targetDb.expenseCategories.count();
  if (count > 0) return;
  const now = new Date().toISOString();
  await targetDb.transaction('rw', targetDb.expenseCategories, async () => {
    for (const c of DEFAULT_EXPENSE_CATEGORIES) {
      const existing = await targetDb.expenseCategories.where('slug').equals(c.slug).first();
      if (!existing) {
        await targetDb.expenseCategories.add({
          uid: createUid('ecat'),
          createdAt: now,
          updatedAt: now,
          slug: c.slug,
          label: c.label,
          isSystem: true,
          isTransportCategory: c.isTransportCategory,
          isActive: true,
        });
      }
    }
  });
}

export async function saveCustomExpenseCategory(
  label: string,
  isTransportCategory: boolean = false,
  targetDb: StoneledgerDatabase = db
): Promise<ExpenseCategoryRecord> {
  const cleanLabel = label.trim();
  if (cleanLabel.length < 2) throw new Error('Category label is required.');
  const slug = cleanLabel.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  const existing = await targetDb.expenseCategories.where('slug').equals(slug).first();
  if (existing) throw new Error(`Expense category "${cleanLabel}" already exists.`);
  const now = new Date().toISOString();
  const rec: ExpenseCategoryRecord = {
    uid: createUid('ecat'),
    createdAt: now,
    updatedAt: now,
    slug,
    label: cleanLabel,
    isSystem: false,
    isTransportCategory,
    isActive: true,
  };
  rec.id = await targetDb.expenseCategories.add(rec);
  return rec;
}

export interface SaveExpenseInput {
  id?: number;
  expenseDate: string;
  category: string;
  categoryLabel?: string;
  description: string;
  amountBeforeGst: number;
  gstRatePercent?: number | null;
  gstAmount?: number;
  gstTreatment?: ExpenseGstTreatment;
  paidAmount?: number;
  paymentMode: PaymentMode;
  paidTo: string;
  vendorUid?: string;
  vendorType?: PaymentPartyType;
  linkedTripUid?: string;
  linkedPurchaseOrderUid?: string;
  linkedSalesOrderUid?: string;
  linkedInvoiceUid?: string;
  linkedTransporterUid?: string;
  referenceNumber?: string;
  attachmentName?: string;
  attachmentDataUrl?: string;
  notes?: string;
}

export async function saveExpense(
  input: SaveExpenseInput,
  targetDb: StoneledgerDatabase = db
): Promise<ExpenseRecord> {
  const beforeGst = roundCurrency(input.amountBeforeGst);
  if (!Number.isFinite(beforeGst) || beforeGst <= 0) {
    throw new Error('Expense amount (before GST) must be greater than zero.');
  }
  const gstTreatment = input.gstTreatment ?? 'none';
  const gstAmt =
    gstTreatment === 'none'
      ? 0
      : roundCurrency(
          typeof input.gstAmount === 'number' && input.gstAmount >= 0
            ? input.gstAmount
            : typeof input.gstRatePercent === 'number' && input.gstRatePercent > 0
              ? (beforeGst * input.gstRatePercent) / 100
              : 0
        );
  const total = roundCurrency(beforeGst + gstAmt);
  const paidAmt = roundCurrency(Math.min(total, Math.max(0, input.paidAmount ?? total)));
  const balanceDue = roundCurrency(Math.max(0, total - paidAmt));
  const fy = getFinancialYear(input.expenseDate);
  const now = new Date().toISOString();

  return targetDb.transaction(
    'rw',
    [
      targetDb.expenses,
      targetDb.lorryHires,
      targetDb.trips,
      targetDb.purchaseOrders,
      targetDb.salesOrders,
      targetDb.transporters,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.auditLogs,
    ],
    async () => {
      // Prevent duplicate manual lorry_freight expense if an active Lorry Hire voucher already exists for that trip
      if (input.id === undefined && input.linkedTripUid && input.category === 'lorry_freight') {
        const existingLH = await targetDb.lorryHires
          .where('tripUid')
          .equals(input.linkedTripUid)
          .and((lh) => lh.status !== 'cancelled')
          .first();
        if (existingLH) {
          throw new Error(
            `Trip already has Lorry Hire Voucher ${existingLH.voucherNumber}. Settle freight via Transporter Payments instead of duplicating the expense.`
          );
        }
      }

      if (input.referenceNumber?.trim()) {
        const dupRef = await targetDb.expenses
          .where('financialYear')
          .equals(fy)
          .and(
            (e) =>
              e.status !== 'cancelled' &&
              e.id !== input.id &&
              (e.referenceNumber ?? '').toLowerCase() === input.referenceNumber!.trim().toLowerCase()
          )
          .first();
        if (dupRef) {
          throw new Error(
            `Duplicate expense reference "${input.referenceNumber.trim()}" already recorded on ${dupRef.expenseNumber}.`
          );
        }
      }

      const trip = input.linkedTripUid
        ? await targetDb.trips.where('uid').equals(input.linkedTripUid).first()
        : undefined;
      const po = input.linkedPurchaseOrderUid
        ? await targetDb.purchaseOrders.where('uid').equals(input.linkedPurchaseOrderUid).first()
        : undefined;
      const so = input.linkedSalesOrderUid
        ? await targetDb.salesOrders.where('uid').equals(input.linkedSalesOrderUid).first()
        : undefined;
      const trans = input.linkedTransporterUid
        ? await targetDb.transporters.where('uid').equals(input.linkedTransporterUid).first()
        : undefined;

      if (input.id === undefined) {
        const seq = await allocateDocumentNumberUnsafe('expense_voucher', fy, targetDb);
        const rec: ExpenseRecord = {
          uid: createUid('exp'),
          createdAt: now,
          updatedAt: now,
          expenseNumber: seq.number,
          financialYear: fy,
          expenseDate: input.expenseDate,
          category: input.category,
          categoryLabel: input.categoryLabel,
          description: input.description.trim(),
          amountBeforeGst: beforeGst,
          gstRatePercent: input.gstRatePercent ?? null,
          gstAmount: gstAmt,
          gstTreatment,
          amount: total,
          paidAmount: paidAmt,
          balanceDue,
          paymentStatus: balanceDue <= 0.01 ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid',
          paymentMode: input.paymentMode,
          paidTo: input.paidTo.trim() || trans?.name || 'Vendor',
          vendorUid: input.vendorUid,
          vendorType: input.vendorType,
          sourceType: 'manual',
          linkedTripUid: trip?.uid,
          linkedTripNumber: trip?.tripNumber,
          linkedPurchaseOrderUid: po?.uid,
          linkedPurchaseOrderNumber: po?.orderNumber,
          linkedSalesOrderUid: so?.uid,
          linkedSalesOrderNumber: so?.orderNumber,
          linkedInvoiceUid: input.linkedInvoiceUid,
          linkedTransporterUid: trans?.uid,
          linkedTransporterName: trans?.name,
          referenceNumber: input.referenceNumber?.trim(),
          attachmentName: input.attachmentName,
          attachmentDataUrl: input.attachmentDataUrl,
          status: 'posted',
          notes: (input.notes ?? '').trim(),
        };
        rec.id = await targetDb.expenses.add(rec);
        await recordAuditEvent(
          {
            entityType: 'expense',
            entityUid: rec.uid,
            action: 'create',
            summary: `Recorded expense ${rec.expenseNumber} (${rec.category}, ₹${rec.amount.toFixed(2)})`,
          },
          targetDb
        );
        return rec;
      }

      const existing = await targetDb.expenses.get(input.id);
      if (!existing) throw new Error('Expense not found.');
      if (existing.status === 'cancelled') throw new Error('Cancelled expenses cannot be edited.');
      const updated: ExpenseRecord = {
        ...existing,
        updatedAt: now,
        expenseDate: input.expenseDate,
        category: input.category,
        categoryLabel: input.categoryLabel ?? existing.categoryLabel,
        description: input.description.trim(),
        amountBeforeGst: beforeGst,
        gstRatePercent: input.gstRatePercent ?? null,
        gstAmount: gstAmt,
        gstTreatment,
        amount: total,
        paidAmount: paidAmt,
        balanceDue,
        paymentStatus: balanceDue <= 0.01 ? 'paid' : paidAmt > 0 ? 'partial' : 'unpaid',
        paymentMode: input.paymentMode,
        paidTo: input.paidTo.trim(),
        linkedTripUid: trip?.uid,
        linkedTripNumber: trip?.tripNumber,
        linkedPurchaseOrderUid: po?.uid,
        linkedPurchaseOrderNumber: po?.orderNumber,
        linkedSalesOrderUid: so?.uid,
        linkedSalesOrderNumber: so?.orderNumber,
        linkedTransporterUid: trans?.uid,
        linkedTransporterName: trans?.name,
        referenceNumber: input.referenceNumber?.trim(),
        notes: (input.notes ?? '').trim(),
      };
      await targetDb.expenses.put(updated);
      await recordAuditEvent(
        {
          entityType: 'expense',
          entityUid: updated.uid,
          action: 'update',
          summary: `Updated expense ${updated.expenseNumber} (₹${updated.amount.toFixed(2)})`,
        },
        targetDb
      );
      return updated;
    }
  );
}

export async function cancelExpense(
  id: number,
  reason: string,
  targetDb: StoneledgerDatabase = db
): Promise<ExpenseRecord> {
  if (!reason || reason.trim().length < 5) {
    throw new Error('Provide a cancellation reason (minimum 5 characters).');
  }
  return targetDb.transaction('rw', [targetDb.expenses, targetDb.auditLogs], async () => {
    const existing = await targetDb.expenses.get(id);
    if (!existing) throw new Error('Expense not found.');
    if (existing.status === 'cancelled') throw new Error('Expense is already cancelled.');
    const now = new Date().toISOString();
    const updated: ExpenseRecord = {
      ...existing,
      status: 'cancelled',
      cancellationReason: reason.trim(),
      cancelledAt: now,
      updatedAt: now,
    };
    await targetDb.expenses.put(updated);
    await recordAuditEvent(
      {
        entityType: 'expense',
        entityUid: updated.uid,
        action: 'cancel',
        summary: `Cancelled expense ${updated.expenseNumber}: ${reason.trim()}`,
      },
      targetDb
    );
    return updated;
  });
}

// ============================================================
// 4. OPENING BALANCES & FINANCIAL ADJUSTMENTS
// ============================================================

export async function saveOpeningBalance(
  input: {
    financialYear: string;
    accountType: OpeningBalanceRecord['accountType'];
    partyUid?: string;
    accountLabel: string;
    effectiveDate: string;
    amount: number;
    balanceType: 'dr' | 'cr';
    sourceDescription: string;
    confirmedByUser: boolean;
    notes?: string;
  },
  targetDb: StoneledgerDatabase = db
): Promise<OpeningBalanceRecord> {
  if (!input.confirmedByUser) {
    throw new Error('Please explicitly confirm this opening balance entry before saving.');
  }
  const amount = roundCurrency(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Opening balance amount must be greater than zero.');
  }
  if (!input.sourceDescription.trim()) {
    throw new Error('Source description is required for every opening balance.');
  }

  const uniqueKey = `${input.financialYear}::${input.accountType}::${input.partyUid || input.accountLabel.trim().toLowerCase()}`;
  const now = new Date().toISOString();

  return targetDb.transaction('rw', [targetDb.openingBalances, targetDb.auditLogs], async () => {
    const existing = await targetDb.openingBalances.where('uniqueKey').equals(uniqueKey).first();
    if (existing && existing.status === 'active') {
      throw new Error(
        `An active opening balance already exists for ${existing.accountLabel} in FY ${input.financialYear}. Reverse it first before entering a replacement.`
      );
    }
    const rec: OpeningBalanceRecord = {
      uid: createUid('ob'),
      createdAt: now,
      updatedAt: now,
      uniqueKey: existing ? `${uniqueKey}::${Date.now()}` : uniqueKey,
      financialYear: input.financialYear,
      accountType: input.accountType,
      partyUid: input.partyUid,
      accountLabel: input.accountLabel.trim(),
      effectiveDate: input.effectiveDate,
      amount,
      balanceType: input.balanceType,
      sourceDescription: input.sourceDescription.trim(),
      confirmedByUser: true,
      status: 'active',
      notes: (input.notes ?? '').trim(),
    };
    rec.id = await targetDb.openingBalances.add(rec);
    await recordAuditEvent(
      {
        entityType: 'openingBalance',
        entityUid: rec.uid,
        action: 'create',
        summary: `Recorded opening balance for ${rec.accountLabel} (${rec.financialYear}): ₹${amount.toFixed(2)} ${rec.balanceType.toUpperCase()}`,
      },
      targetDb
    );
    return rec;
  });
}

export async function reverseOpeningBalance(
  id: number,
  reason: string,
  targetDb: StoneledgerDatabase = db
): Promise<void> {
  if (!reason || reason.trim().length < 5) {
    throw new Error('Provide a reversal reason (minimum 5 characters).');
  }
  await targetDb.transaction('rw', [targetDb.openingBalances, targetDb.auditLogs], async () => {
    const existing = await targetDb.openingBalances.get(id);
    if (!existing) throw new Error('Opening balance not found.');
    const now = new Date().toISOString();
    await targetDb.openingBalances.update(id, {
      status: 'reversed',
      reversalReason: reason.trim(),
      reversedAt: now,
      updatedAt: now,
    });
    await recordAuditEvent(
      {
        entityType: 'openingBalance',
        entityUid: existing.uid,
        action: 'cancel',
        summary: `Reversed opening balance for ${existing.accountLabel}: ${reason.trim()}`,
      },
      targetDb
    );
  });
}

export async function saveFinancialAdjustment(
  input: {
    adjustmentDate: string;
    partyType: 'customer' | 'supplier' | 'transporter';
    partyUid: string;
    partyNameSnapshot: string;
    adjustmentType: 'debit' | 'credit';
    amount: number;
    reason: string;
    linkedDocumentNumber?: string;
    notes?: string;
  },
  targetDb: StoneledgerDatabase = db
): Promise<FinancialAdjustmentRecord> {
  const amount = roundCurrency(input.amount);
  if (amount <= 0) throw new Error('Adjustment amount must be greater than zero.');
  if (!input.reason.trim()) throw new Error('Reason is required.');
  const fy = getFinancialYear(input.adjustmentDate);
  const now = new Date().toISOString();

  return targetDb.transaction(
    'rw',
    [
      targetDb.financialAdjustments,
      targetDb.documentSequences,
      targetDb.documentSequenceHistory,
      targetDb.auditLogs,
    ],
    async () => {
      const seq = await allocateDocumentNumberUnsafe('financial_adjustment', fy, targetDb);
      const rec: FinancialAdjustmentRecord = {
        uid: createUid('fadj'),
        createdAt: now,
        updatedAt: now,
        adjustmentNumber: seq.number,
        financialYear: fy,
        adjustmentDate: input.adjustmentDate,
        partyType: input.partyType,
        partyUid: input.partyUid,
        partyNameSnapshot: input.partyNameSnapshot,
        adjustmentType: input.adjustmentType,
        amount,
        reason: input.reason.trim(),
        linkedDocumentNumber: input.linkedDocumentNumber?.trim(),
        status: 'posted',
        notes: (input.notes ?? '').trim(),
      };
      rec.id = await targetDb.financialAdjustments.add(rec);
      await recordAuditEvent(
        {
          entityType: 'financialAdjustment',
          entityUid: rec.uid,
          action: 'create',
          summary: `Recorded ${rec.adjustmentType} adjustment ${rec.adjustmentNumber} (${rec.partyNameSnapshot}, ₹${amount.toFixed(2)})`,
        },
        targetDb
      );
      return rec;
    }
  );
}

export async function getFinancialReportSettings(
  targetDb: StoneledgerDatabase = db
): Promise<FinancialReportSettings> {
  const existing = await targetDb.financialSettings.get('financial_settings');
  if (existing) return existing;
  return {
    key: 'financial_settings',
    defaultAgeingAsOfMode: 'today',
    includeUnverifiedItcInSummary: true,
    defaultExpenseGstNote:
      'GST recorded on expenses/purchases is for management tracking only. Verify ITC eligibility on the GST portal before claiming.',
    updatedAt: new Date().toISOString(),
  };
}

export async function saveFinancialReportSettings(
  patch: Partial<FinancialReportSettings>,
  targetDb: StoneledgerDatabase = db
): Promise<FinancialReportSettings> {
  const current = await getFinancialReportSettings(targetDb);
  const next: FinancialReportSettings = {
    ...current,
    ...patch,
    key: 'financial_settings',
    updatedAt: new Date().toISOString(),
  };
  await targetDb.financialSettings.put(next);
  return next;
}
