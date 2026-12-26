import React from 'react';
import { toast } from 'sonner';
import {
  ArrowRightLeft,
  FileText,
  IndianRupee,
  Plus,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { loadCloudPaymentWorkspace, recordCloudPayment, reallocateCloudPayment, reverseCloudPayment, applyCloudAdvanceToTarget, reverseCloudAdvanceAllocation, saveCloudOpeningBalance, reverseCloudOpeningBalance, type CloudPaymentAllocationInput } from '@/src/lib/cloudFinance';
import {
  buildTransporterPayableSummaries,
  isFinalizedPurchaseInvoice,
  isFinalizedSalesInvoice,
  PAYMENT_MODE_LABELS,
  PAYMENT_TYPE_LABELS,
  isSupplierExpenseEligibleForPayment,
  getExpenseOutstanding,
  isLorryHireEligibleForTransporterPayment,
  getLorryHireOutstanding,
  getSalesInvoiceAdjustedTotal,
  getSalesInvoiceAdjustedOutstanding,
} from '@/src/lib/finance';
import {
  generateAdvanceStatementPdf,
  generateCustomerReceiptPdf,
  generateOutstandingReportPdf,
  generatePaymentVoucherPdf,
} from '@/src/lib/pdf/financePdf';
import { formatDateIN, formatINR, getTodayISO, roundCurrency } from '@/src/lib/format';
import type {
  AdvanceRecord,
  AppSettings,
  BusinessProfile,
  OpeningBalanceRecord,
  PaymentMode,
  PaymentPartyType,
  PaymentRecord,
  PaymentRecordType,
  ReceiptRecord,
} from '@/src/db/types';
import { OrderDocumentPreviewModal } from '@/src/components/shared/OrderDocumentPreviewModal';
import { Button } from '@/src/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/src/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/src/components/ui/dialog';
import { Input } from '@/src/components/ui/input';
import { Label } from '@/src/components/ui/label';
import { SelectNative } from '@/src/components/ui/select-native';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/src/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/src/components/ui/tabs';
import { Textarea } from '@/src/components/ui/textarea';

interface PaymentsViewProps {
  settings: AppSettings;
}

interface TargetDocOption {
  targetType: 'sales_invoice' | 'purchase_invoice' | 'lorry_hire' | 'expense';
  uid: string;
  number: string;
  date: string;
  total: number;
  outstanding: number;
}

export function PaymentsView({ settings }: PaymentsViewProps) {
  const [activeTab, setActiveTab] = React.useState('payments');
  const [search, setSearch] = React.useState('');
  const [statementTransporterUid, setStatementTransporterUid] = React.useState<string | null>(null);
  const [statementFrom, setStatementFrom] = React.useState('');
  const [statementTo, setStatementTo] = React.useState('');
  const [statementFY, setStatementFY] = React.useState(settings.activeFinancialYear);

  // Record Payment Dialog
  const [payOpen, setPayOpen] = React.useState(false);
  const [paymentType, setPaymentType] = React.useState<PaymentRecordType>('customer_receipt');
  const [partyUid, setPartyUid] = React.useState('');
  const [partyNameFallback, setPartyNameFallback] = React.useState('');
  const [paymentDate, setPaymentDate] = React.useState(getTodayISO());
  const [mode, setMode] = React.useState<PaymentMode>('bank_transfer');
  const [amountStr, setAmountStr] = React.useState('');
  const [bankOrUpiRef, setBankOrUpiRef] = React.useState('');
  const [chequeNumber, setChequeNumber] = React.useState('');
  const [chequeDate, setChequeDate] = React.useState('');
  const [bankDesc, setBankDesc] = React.useState('');
  const [notes, setNotes] = React.useState('');
  const [allocInputs, setAllocInputs] = React.useState<Record<string, string>>({});
  const [submitting, setSubmitting] = React.useState(false);

  // Reallocate Dialog
  const [reallocTarget, setReallocTarget] = React.useState<PaymentRecord | null>(null);
  const [reallocInputs, setReallocInputs] = React.useState<Record<string, string>>({});
  const [reallocReason, setReallocReason] = React.useState('');

  // Reverse Dialog
  const [reverseState, setReverseState] = React.useState<{
    kind: 'payment' | 'advance_alloc' | 'opening_balance';
    id: string;
    label: string;
  } | null>(null);
  const [reverseReason, setReverseReason] = React.useState('');

  // Advance Adjust Dialog
  const [advAdjustTarget, setAdvAdjustTarget] = React.useState<AdvanceRecord | null>(null);
  const [advDocUid, setAdvDocUid] = React.useState('');
  const [advAmtStr, setAdvAmtStr] = React.useState('');
  const [advDate, setAdvDate] = React.useState(getTodayISO());

  // Opening Balance Dialog
  const [obOpen, setObOpen] = React.useState(false);
  const [obFY, setObFY] = React.useState(settings.activeFinancialYear);
  const [obAccountType, setObAccountType] = React.useState<OpeningBalanceRecord['accountType']>('customer');
  const [obPartyUid, setObPartyUid] = React.useState('');
  const [obLabel, setObLabel] = React.useState('');
  const [obDate, setObDate] = React.useState(`${settings.activeFinancialYear.slice(0, 4)}-04-01`);
  const [obAmount, setObAmount] = React.useState('');
  const [obSide, setObSide] = React.useState<'dr' | 'cr'>('dr');
  const [obSource, setObSource] = React.useState('');
  const [obConfirmed, setObConfirmed] = React.useState(false);

  // PDF Preview
  const [previewOpen, setPreviewOpen] = React.useState(false);
  const [previewTitle, setPreviewTitle] = React.useState('');
  const [previewFile, setPreviewFile] = React.useState('');
  const [previewBytes, setPreviewBytes] = React.useState<Uint8Array | null>(null);

  const [data, setData] = React.useState<Awaited<ReturnType<typeof loadCloudPaymentWorkspace>> | null>(null);
  const [cloudLoading, setCloudLoading] = React.useState(true);
  const [cloudError, setCloudError] = React.useState<string | null>(null);
  const refreshCloudData = React.useCallback(async () => {
    setCloudError(null);
    try { setData(await loadCloudPaymentWorkspace()); }
    catch (error) { setCloudError(error instanceof Error ? error.message : 'Unable to load payment records from the central database.'); throw error; }
    finally { setCloudLoading(false); }
  }, []);
  React.useEffect(() => { void refreshCloudData().catch(() => undefined); }, [refreshCloudData]);

  // Refresh cloud-backed payment balances when this tab regains focus so another
  // signed-in device's receipts, reversals and advance adjustments become visible.
  const focusRefreshAt = React.useRef(0);
  React.useEffect(() => {
    const refreshWhenVisible = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - focusRefreshAt.current < 3000) return;
      focusRefreshAt.current = now;
      void refreshCloudData().catch(() => undefined);
    };
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [refreshCloudData]);

  const derivedPartyType: PaymentPartyType = React.useMemo(() => {
    if (
      paymentType === 'customer_receipt' ||
      paymentType === 'customer_advance' ||
      paymentType === 'refund_to_customer'
    ) {
      return 'customer';
    }
    if (
      paymentType === 'supplier_payment' ||
      paymentType === 'supplier_advance' ||
      paymentType === 'refund_from_supplier'
    ) {
      return 'supplier';
    }
    if (paymentType === 'transporter_payment' || paymentType === 'transport_advance') {
      return 'transporter';
    }
    return 'other';
  }, [paymentType]);

  const getEligibleTargets = React.useCallback(
    (pType: PaymentPartyType, pUid: string): TargetDocOption[] => {
      if (!data || !pUid) return [];
      if (pType === 'customer') {
        return data.salesInvoices
          .filter((i) => i.customerUid === pUid && isFinalizedSalesInvoice(i) && getSalesInvoiceAdjustedOutstanding(i, data.salesInvoices) > 0.01)
          .map((i) => ({
            targetType: 'sales_invoice',
            uid: i.uid,
            number: i.invoiceNumber,
            date: i.invoiceDate,
            total: getSalesInvoiceAdjustedTotal(i, data.salesInvoices),
            outstanding: getSalesInvoiceAdjustedOutstanding(i, data.salesInvoices),
          }));
      }
      if (pType === 'supplier') {
        const purchaseTargets = data.purchaseInvoices
          .filter((i) => i.supplierUid === pUid && isFinalizedPurchaseInvoice(i) && i.balanceDue > 0.01)
          .map((i) => ({
            targetType: 'purchase_invoice' as const,
            uid: i.uid,
            number: `${i.invoiceNumber} (Bill ${i.supplierInvoiceNumber})`,
            date: i.invoiceDate,
            total: i.totalAmount,
            outstanding: i.balanceDue,
          }));
        const expenseTargets = data.expenses
          .filter((e) => isSupplierExpenseEligibleForPayment(e, 'supplier_payment', pUid) && getExpenseOutstanding(e) > 0.01)
          .map((e) => ({
            targetType: 'expense' as const,
            uid: e.uid,
            number: `${e.expenseNumber} (Expense)`,
            date: e.expenseDate,
            total: e.amount,
            outstanding: getExpenseOutstanding(e),
          }));
        return [...purchaseTargets, ...expenseTargets];
      }
      if (pType === 'transporter') {
        return data.lorryHires
          .filter((lh) => isLorryHireEligibleForTransporterPayment(lh, 'transporter_payment', pUid) && getLorryHireOutstanding(lh) > 0.01)
          .map((lh) => ({
            targetType: 'lorry_hire',
            uid: lh.uid,
            number: `${lh.voucherNumber} (${lh.vehicleNumberSnapshot})`,
            date: lh.hireDate,
            total: lh.grandTotalPayable ?? lh.totalPayableBeforeTax,
            outstanding: getLorryHireOutstanding(lh),
          }));
      }
      return [];
    },
    [data]
  );

  const eligibleDocs = React.useMemo(
    () => getEligibleTargets(derivedPartyType, partyUid),
    [getEligibleTargets, derivedPartyType, partyUid]
  );

  const totalAllocatedInput = React.useMemo(() => {
    return roundCurrency(
      Object.values(allocInputs).reduce((s, v) => s + (parseFloat(v) > 0 ? parseFloat(v) : 0), 0)
    );
  }, [allocInputs]);

  const enteredAmount = parseFloat(amountStr) || 0;
  const unallocatedPreview = roundCurrency(Math.max(0, enteredAmount - totalAllocatedInput));

  const transporterSummaries = React.useMemo(() => {
    if (!data) return [];
    return buildTransporterPayableSummaries({
      transporters: data.transporters,
      lorryHires: data.lorryHires,
      payments: data.payments,
      advances: data.advances,
    });
  }, [data]);

  const openRecordModal = (presetType: PaymentRecordType, presetPartyUid = '') => {
    setPaymentType(presetType);
    setPartyUid(presetPartyUid);
    setPartyNameFallback('');
    setPaymentDate(getTodayISO());
    setMode('bank_transfer');
    setAmountStr('');
    setBankOrUpiRef('');
    setChequeNumber('');
    setChequeDate('');
    setBankDesc('');
    setNotes('');
    setAllocInputs({});
    setPayOpen(true);
  };

  const handleAutoAllocate = () => {
    let remaining = parseFloat(amountStr) || 0;
    if (remaining <= 0) {
      toast.error('Enter the payment amount first.');
      return;
    }
    const next: Record<string, string> = {};
    const sorted = [...eligibleDocs].sort((a, b) => a.date.localeCompare(b.date));
    for (const d of sorted) {
      if (remaining <= 0) break;
      const take = roundCurrency(Math.min(remaining, d.outstanding));
      if (take > 0) {
        next[d.uid] = take.toFixed(2);
        remaining = roundCurrency(remaining - take);
      }
    }
    setAllocInputs(next);
  };

  const handleSavePayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    if (derivedPartyType !== 'other' && !partyUid) {
      toast.error('Select a party before saving.');
      return;
    }
    if (enteredAmount <= 0) {
      toast.error('Enter a valid amount greater than zero.');
      return;
    }
    if (totalAllocatedInput > enteredAmount + 0.01) {
      toast.error('Allocated total exceeds the payment amount.');
      return;
    }

    const allocations: CloudPaymentAllocationInput[] = [];
    for (const doc of eligibleDocs) {
      const val = parseFloat(allocInputs[doc.uid] ?? '');
      if (Number.isFinite(val) && val > 0) {
        if (val > doc.outstanding + 0.01) {
          toast.error(`Allocation for ${doc.number} exceeds outstanding balance.`);
          return;
        }
        allocations.push({
          targetType: doc.targetType,
          targetUid: doc.uid,
          allocatedAmount: val,
        });
      }
    }

    setSubmitting(true);
    try {
      const res = await recordCloudPayment({
        paymentDate,
        paymentType,
        partyType: derivedPartyType,
        partyUid: derivedPartyType === 'other' ? partyUid || 'other_vendor' : partyUid,
        partyNameFallback: partyNameFallback.trim(),
        mode,
        amount: enteredAmount,
        bankAccountDescription: bankDesc,
        bankOrUpiRef,
        chequeNumber,
        chequeDate,
        notes,
        allocations,
        keepUnallocatedAsAdvance: true,
      });
      await refreshCloudData();
      toast.success(
        res.receipt
          ? `Receipt ${res.receipt.receiptNumber} issued${res.advance ? ` (+ Advance ${res.advance.advanceNumber})` : ''}.`
          : `Payment voucher ${res.payment.referenceNumber} recorded.`
      );
      setPayOpen(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to record payment.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReallocate = async () => {
    if (!reallocTarget?.id) return;
    if (reallocReason.trim().length < 5) {
      toast.error('Enter a reallocation reason (min 5 characters).');
      return;
    }
    const targets = getEligibleTargets(reallocTarget.partyType, reallocTarget.partyUid);
    // Include currently allocated docs so user can modify or clear them
    const allocList: CloudPaymentAllocationInput[] = Object.entries(reallocInputs)
      .map(([uid, val]) => {
        const parsed = parseFloat(val);
        if (!Number.isFinite(parsed) || parsed <= 0) return null;
        const t = targets.find((x) => x.uid === uid);
        const old = reallocTarget.allocations?.find((a) => a.invoiceUid === uid);
        return {
          targetType: t?.targetType ?? old?.targetType ?? (reallocTarget.partyType === 'customer' ? 'sales_invoice' : reallocTarget.partyType === 'supplier' ? 'purchase_invoice' : 'lorry_hire'),
          targetUid: uid,
          allocatedAmount: parsed,
        };
      })
      .filter((x): x is CloudPaymentAllocationInput => x !== null);

    try {
      await reallocateCloudPayment(reallocTarget.uid, allocList, reallocReason);
      await refreshCloudData();
      toast.success('Payment allocations updated in the central database.');
      setReallocTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reallocate payment.');
    }
  };

  const handleConfirmReverse = async () => {
    if (!reverseState) return;
    if (reverseReason.trim().length < 5) {
      toast.error('Enter a reason (minimum 5 characters).');
      return;
    }
    try {
      if (reverseState.kind === 'payment') {
        await reverseCloudPayment(reverseState.id, reverseReason);
      } else if (reverseState.kind === 'advance_alloc') {
        await reverseCloudAdvanceAllocation(reverseState.id, reverseReason);
      } else {
        await reverseCloudOpeningBalance(reverseState.id, reverseReason);
      }
      await refreshCloudData();
      toast.success('Record reversed in the central database.');
      setReverseState(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to reverse record.');
    }
  };

  const handleAdjustAdvance = async () => {
    if (!advAdjustTarget) return;
    const docs = getEligibleTargets(advAdjustTarget.partyType, advAdjustTarget.partyUid);
    const chosen = docs.find((d) => d.uid === advDocUid);
    if (!chosen) {
      toast.error('Select a target invoice or voucher.');
      return;
    }
    const amt = parseFloat(advAmtStr);
    if (!Number.isFinite(amt) || amt <= 0) {
      toast.error('Enter a valid adjustment amount.');
      return;
    }
    try {
      await applyCloudAdvanceToTarget({
        advanceUid: advAdjustTarget.uid,
        targetType: chosen.targetType,
        targetUid: chosen.uid,
        allocatedAmount: amt,
        allocationDate: advDate,
      });
      await refreshCloudData();
      toast.success(chosen.targetType === 'lorry_hire' ? 'Transport advance adjusted against the Lorry Hire voucher.' : 'Advance adjusted against the selected invoice.');
      setAdvAdjustTarget(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to adjust advance.');
    }
  };

  const handleSaveOB = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const label =
        obAccountType === 'customer'
          ? data?.customers.find((c) => c.uid === obPartyUid)?.legalName || obLabel
          : obAccountType === 'supplier'
            ? data?.suppliers.find((s) => s.uid === obPartyUid)?.factoryName || obLabel
            : obAccountType === 'transporter'
              ? data?.transporters.find((t) => t.uid === obPartyUid)?.name || obLabel
              : obLabel;
      if ((obAccountType === 'customer' || obAccountType === 'supplier' || obAccountType === 'transporter') && !obPartyUid) {
        toast.error('Select the party for this opening balance.');
        return;
      }
      await saveCloudOpeningBalance({
        financialYear: obFY.trim(),
        accountType: obAccountType,
        partyUid: obPartyUid || undefined,
        accountLabel: label || obLabel,
        effectiveDate: obDate,
        amount: parseFloat(obAmount),
        balanceType: obSide,
        sourceDescription: obSource,
        confirmedByUser: obConfirmed,
      });
      await refreshCloudData();
      toast.success('Confirmed opening balance saved in the central database.');
      setObOpen(false);
      setObAmount('');
      setObSource('');
      setObConfirmed(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save opening balance.');
    }
  };

  const showPdf = (title: string, fileName: string, bytes: Uint8Array) => {
    setPreviewTitle(title);
    setPreviewFile(fileName);
    setPreviewBytes(bytes);
    setPreviewOpen(true);
  };

  const openReceiptPdf = async (rcpt: ReceiptRecord) => {
    try {
      const bytes = await generateCustomerReceiptPdf(rcpt, data?.biz);
      showPdf(`Receipt — ${rcpt.receiptNumber}`, `${rcpt.receiptNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`, bytes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate receipt PDF.');
    }
  };

  const openVoucherPdf = async (p: PaymentRecord) => {
    try {
      const title =
        p.partyType === 'supplier'
          ? 'SUPPLIER PAYMENT VOUCHER'
          : p.partyType === 'transporter'
            ? 'TRANSPORTER PAYMENT VOUCHER'
            : 'PAYMENT VOUCHER';
      const bytes = await generatePaymentVoucherPdf(p, title, data?.biz);
      showPdf(`${title} — ${p.referenceNumber}`, `${p.referenceNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`, bytes);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to generate voucher PDF.');
    }
  };

  const kpis = React.useMemo(() => {
    if (!data) return { collected: 0, paidOut: 0, openAdvances: 0, transpDue: 0 };
    const active = data.payments.filter((p) => p.status !== 'reversed' && p.status !== 'cancelled');
    return {
      collected: roundCurrency(
        active
          .filter((p) => p.direction === 'received_from_customer' || p.direction === 'refund_received')
          .reduce((s, p) => s + p.amount, 0)
      ),
      paidOut: roundCurrency(
        active
          .filter(
            (p) =>
              p.direction === 'paid_to_supplier' ||
              p.direction === 'paid_to_transporter' ||
              p.direction === 'paid_other' ||
              p.direction === 'refund_paid'
          )
          .reduce((s, p) => s + p.amount, 0)
      ),
      openAdvances: roundCurrency(
        data.advances
          .filter((a) => a.status !== 'reversed' && a.status !== 'cancelled')
          .reduce((s, a) => s + a.availableBalance, 0)
      ),
      transpDue: roundCurrency(transporterSummaries.reduce((s, t) => s + t.balancePayable, 0)),
    };
  }, [data, transporterSummaries]);

  const filteredPayments = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.payments ?? []).filter(
      (p) =>
        !q ||
        p.referenceNumber.toLowerCase().includes(q) ||
        p.partyNameSnapshot.toLowerCase().includes(q) ||
        (p.bankOrUpiRef ?? '').toLowerCase().includes(q)
    );
  }, [data?.payments, search]);

  const supplierPayments = filteredPayments.filter((p) => p.partyType === 'supplier');
  const transporterPayments = filteredPayments.filter((p) => p.partyType === 'transporter');
  const statementTransporter = transporterSummaries.find((t) => t.transporterUid === statementTransporterUid);
  const transporterStatement = React.useMemo(() => {
    if (!data || !statementTransporterUid) return null;
    const uid = statementTransporterUid;
    const inRange = (date: string) => (!statementFrom || date >= statementFrom) && (!statementTo || date <= statementTo);
    const inFY = (fy: string) => statementFY === 'all' || fy === statementFY;
    const hires = data.lorryHires.filter((h) => h.transporterUid === uid && h.status === 'confirmed' && inFY(h.financialYear)).sort((a,b) => a.hireDate.localeCompare(b.hireDate));
    const allTransporterPayments = data.payments.filter((p) => p.partyType === 'transporter' && p.partyUid === uid && (p.paymentType === 'transporter_payment' || (!p.paymentType && p.direction === 'paid_to_transporter')) && inFY(p.financialYear));
    const payments = allTransporterPayments.filter((p) => p.status !== 'reversed' && p.status !== 'cancelled').sort((a,b) => a.paymentDate.localeCompare(b.paymentDate));
    const advances = data.advances.filter((a) => a.partyType === 'transporter' && a.partyUid === uid && a.status !== 'reversed' && a.status !== 'cancelled' && inFY(a.financialYear)).sort((a,b) => a.advanceDate.localeCompare(b.advanceDate));
    const adjustments = data.advanceAllocations.filter((a) => a.partyType === 'transporter' && a.partyUid === uid && a.targetType === 'lorry_hire').sort((a,b) => a.allocationDate.localeCompare(b.allocationDate));
    const activePaymentUids = new Set(data.payments.filter((p) => p.status !== 'reversed' && p.status !== 'cancelled' && p.partyType === 'transporter' && p.partyUid === uid && inFY(p.financialYear)).map((p) => p.uid));
    const activeAdvanceUids = new Set(advances.map((a) => a.uid));
    const voucherSettlements = hires.map((hire) => {
      const payoutAllocated = roundCurrency((data.paymentAllocations ?? []).filter((a) => a.targetType === 'lorry_hire' && a.targetUid === hire.uid && a.status === 'active' && activePaymentUids.has(a.paymentUid)).reduce((sum, a) => sum + Number(a.allocatedAmount || 0), 0));
      const advanceApplied = roundCurrency(adjustments.filter((a) => a.targetUid === hire.uid && a.status !== 'reversed' && activeAdvanceUids.has(a.advanceUid)).reduce((sum, a) => sum + Number(a.allocatedAmount || 0), 0));
      const total = roundCurrency(hire.grandTotalPayable ?? hire.totalPayableBeforeTax);
      return { hire, payoutAllocated, advanceApplied, calculatedOutstanding: roundCurrency(Math.max(0, total - payoutAllocated - advanceApplied)) };
    });
    const allTransporterAdvances = data.advances.filter((a) => a.partyType === 'transporter' && a.partyUid === uid && inFY(a.financialYear));
    const paymentByUid = new Map(allTransporterPayments.map((p) => [p.uid, p]));
    const advanceByUid = new Map(allTransporterAdvances.map((a) => [a.uid, a]));
    const selectedHireUids = new Set(hires.filter((h) => inRange(h.hireDate)).map((h) => h.uid));
    const allocationTrace = [
      ...(data.paymentAllocations ?? [])
        .filter((a) => a.targetType === 'lorry_hire' && selectedHireUids.has(a.targetUid) && paymentByUid.has(a.paymentUid))
        .map((a) => {
          const payment = paymentByUid.get(a.paymentUid)!;
          return { date: a.allocationDate || payment.paymentDate, voucher: a.targetNumber, kind: 'Payout', reference: payment.referenceNumber || a.paymentRefNumber, amount: Number(a.allocatedAmount || 0), allocationStatus: a.status, sourceStatus: payment.status, reason: a.reversalReason || '' };
        }),
      ...adjustments
        .filter((a) => selectedHireUids.has(a.targetUid) && advanceByUid.has(a.advanceUid))
        .map((a) => {
          const advance = advanceByUid.get(a.advanceUid)!;
          return { date: a.allocationDate, voucher: a.targetNumber, kind: 'Advance', reference: advance.advanceNumber || a.advanceNumber, amount: Number(a.allocatedAmount || 0), allocationStatus: a.status, sourceStatus: advance.status, reason: a.reversalReason || '' };
        }),
    ].sort((a,b) => a.date.localeCompare(b.date) || a.voucher.localeCompare(b.voucher) || a.kind.localeCompare(b.kind));
    const openingBalances = data.openingBalances.filter((o) => o.accountType === 'transporter' && o.partyUid === uid && o.status === 'active' && inFY(o.financialYear)).sort((a,b) => a.effectiveDate.localeCompare(b.effectiveDate));
    const paymentUids = new Set(allTransporterPayments.map((p) => p.uid));
    const paymentEvents = (data.paymentEvents ?? []).filter((event) => paymentUids.has(event.paymentUid) && inRange(event.createdAt.slice(0,10))).sort((a,b) => a.createdAt.localeCompare(b.createdAt));
    const allEntries: Array<{date:string;type:string;reference:string;description:string;debit:number;credit:number;status:string}> = [];
    for (const o of openingBalances) allEntries.push({date:o.effectiveDate,type:'Opening Balance',reference:o.financialYear,description:o.sourceDescription,debit:o.balanceType==='dr'?o.amount:0,credit:o.balanceType==='cr'?o.amount:0,status:'active'});
    for (const h of hires) allEntries.push({date:h.hireDate,type:'Lorry Hire',reference:h.voucherNumber,description:h.vehicleNumberSnapshot+' · '+h.originLocation+' to '+h.destinationLocation,debit:h.grandTotalPayable??h.totalPayableBeforeTax,credit:0,status:h.paymentStatus});
    for (const p of payments) {
      const hireUids = new Set(hires.map((h) => h.uid));
      const allocated=(p.allocations??[]).filter((a: NonNullable<PaymentRecord['allocations']>[number])=>a.targetType==='lorry_hire' || (!a.targetType && hireUids.has(a.invoiceUid))).reduce((sum: number,a: NonNullable<PaymentRecord['allocations']>[number])=>sum+a.allocatedAmount,0);
      if(allocated>0) allEntries.push({date:p.paymentDate,type:'Transporter Payout',reference:p.referenceNumber,description:p.mode+' · '+(p.bankOrUpiRef??''),debit:0,credit:allocated,status:'posted'});
    }
    for (const a of advances) if(a.originalAmount>0) allEntries.push({date:a.advanceDate,type:'Transport Advance',reference:a.advanceNumber,description:'Advance issued; available '+a.availableBalance.toFixed(2),debit:0,credit:a.originalAmount,status:a.status});
    allEntries.sort((a,b)=>a.date.localeCompare(b.date)||a.type.localeCompare(b.type)||a.reference.localeCompare(b.reference));
    let running=0;
    const entries=allEntries.map(e=>{running=roundCurrency(running+e.debit-e.credit);return {...e,runningBalance:running};});
    const filteredEntries=entries.filter(e=>inRange(e.date));
    const openingBalance=entries.filter(e=>statementFrom&&e.date<statementFrom).reduce((v,e)=>v+e.debit-e.credit,0);
    const closingBalance=filteredEntries.length?filteredEntries[filteredEntries.length-1].runningBalance:openingBalance;
    return {hires:hires.filter(h=>inRange(h.hireDate)),voucherSettlements:voucherSettlements.filter(x=>inRange(x.hire.hireDate)),allocationTrace,payments:payments.filter(p=>inRange(p.paymentDate)),paymentEvents,advances:advances.filter(a=>inRange(a.advanceDate)),adjustments:adjustments.filter(a=>inRange(a.allocationDate)),openingBalances:openingBalances.filter(o=>inRange(o.effectiveDate)),entries:filteredEntries,openingBalance:roundCurrency(openingBalance),closingBalance:roundCurrency(closingBalance),allEntries};
  }, [data, statementTransporterUid, statementFrom, statementTo, statementFY]);
  const exportTransporterStatement = () => {
    if (!statementTransporter || !transporterStatement) return;
    const rows: string[][] = [['Date','Entry Type','Reference','Description','Debit (INR)','Credit (INR)','Running Balance (INR)','Status']];
    for (const e of transporterStatement.entries) rows.push([e.date,e.type,e.reference,e.description,String(e.debit),String(e.credit),String(e.runningBalance),e.status]);
    const csv = rows.map((row) => row.map((v) => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
    const link = document.createElement('a'); link.href=url; link.download=`transporter_statement_${statementTransporterUid}_${statementFrom||'start'}_${statementTo||'today'}.csv`; link.click(); URL.revokeObjectURL(url);
  };

  const exportTransporterVoucherSettlement = () => {
    if (!statementTransporter || !transporterStatement || !data) return;
    const activePayments = new Map(data.payments
      .filter((p) => p.partyType === 'transporter' && p.partyUid === statementTransporterUid && p.status !== 'reversed' && p.status !== 'cancelled')
      .map((p) => [p.uid, p]));
    const activeAdvances = new Map(data.advances
      .filter((a) => a.partyType === 'transporter' && a.partyUid === statementTransporterUid && a.status !== 'reversed' && a.status !== 'cancelled')
      .map((a) => [a.uid, a]));
    const rows: string[][] = [[
      'Voucher Date','Voucher Number','Vehicle','Route','Payable (INR)',
      'Payout References','Payout Dates','Payout Allocated (INR)',
      'Advance References','Advance Dates','Advance Applied (INR)',
      'Calculated Due (INR)','Stored Due (INR)','Difference (INR)','Reconciliation'
    ]];
    for (const item of transporterStatement.voucherSettlements) {
      const { hire, payoutAllocated, advanceApplied, calculatedOutstanding } = item;
      const payoutRows = (data.paymentAllocations ?? [])
        .filter((a) => a.targetType === 'lorry_hire' && a.targetUid === hire.uid && a.status === 'active' && activePayments.has(a.paymentUid))
        .map((a) => ({ allocation: a, payment: activePayments.get(a.paymentUid)! }));
      const advanceRows = data.advanceAllocations
        .filter((a) => a.targetType === 'lorry_hire' && a.targetUid === hire.uid && a.status === 'active' && activeAdvances.has(a.advanceUid));
      const storedDue = roundCurrency(hire.balancePayable ?? 0);
      const difference = roundCurrency(calculatedOutstanding - storedDue);
      const payable = roundCurrency(hire.grandTotalPayable ?? hire.totalPayableBeforeTax);
      rows.push([
        hire.hireDate, hire.voucherNumber, hire.vehicleNumberSnapshot,
        hire.originLocation + ' to ' + hire.destinationLocation, String(payable),
        payoutRows.map((x) => x.payment.referenceNumber + ' (' + roundCurrency(x.allocation.allocatedAmount).toFixed(2) + ')').join(' | '),
        payoutRows.map((x) => x.payment.paymentDate).join(' | '), String(payoutAllocated),
        advanceRows.map((x) => x.advanceNumber + ' (' + roundCurrency(x.allocatedAmount).toFixed(2) + ')').join(' | '),
        advanceRows.map((x) => x.allocationDate).join(' | '), String(advanceApplied),
        String(calculatedOutstanding), String(storedDue), String(difference),
        Math.abs(difference) <= 0.01 ? 'Matched' : 'Review required',
      ]);
    }
    const csv = '\\uFEFF' + rows.map((row) => row.map((v) => `"${String(v).replace(/"/g,'""')}"`).join(',')).join('\\r\\n');
    const url = URL.createObjectURL(new Blob([csv], {type:'text/csv;charset=utf-8'}));
    const link = document.createElement('a');
    link.href = url;
    link.download = `transporter_voucher_settlement_${statementTransporterUid}_${statementFrom||'start'}_${statementTo||'today'}.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-5">
      {cloudError && <div className="rounded-md border border-destructive/40 p-4 text-sm text-destructive"><p>{cloudError}</p><Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => void refreshCloudData().catch(() => undefined)}>Retry cloud connection</Button></div>}
      {cloudLoading && <p className="text-sm text-muted-foreground">Loading payments and receipts from the central database…</p>}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs font-medium text-muted-foreground">Finance &amp; Books · FY {settings.activeFinancialYear}</p>
          <div className="flex items-center gap-2">
            <IndianRupee className="h-6 w-6 text-primary" aria-hidden="true" />
            <h1 className="font-display text-2xl font-bold tracking-tight text-navy-900">
              Payments &amp; Receipts
            </h1>
          </div>
          <p className="text-sm text-muted-foreground">
            Record customer receipts, supplier &amp; transporter payouts, multi-invoice allocations,
            advances, confirmed opening balances, and audited reversals offline.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={() => openRecordModal('supplier_payment')}>
            <Plus className="h-4 w-4" />
            Supplier Payment
          </Button>
          <Button type="button" variant="outline" onClick={() => openRecordModal('transporter_payment')}>
            <Plus className="h-4 w-4" />
            Transporter Payout
          </Button>
          <Button type="button" onClick={() => openRecordModal('customer_receipt')}>
            <Plus className="h-4 w-4" />
            Customer Receipt
          </Button>
        </div>
      </div>

      {/* KPI Strip */}
      <Card>
        <div className="grid grid-cols-2 divide-y divide-border sm:grid-cols-4 sm:divide-y-0 sm:divide-x">
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Customer Collections</div>
            <div className="mt-1 font-mono text-lg font-semibold text-emerald-700 tabular-nums">{formatINR(kpis.collected)}</div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Payments Paid Out</div>
            <div className="mt-1 font-mono text-lg font-semibold text-navy-900 tabular-nums">{formatINR(kpis.paidOut)}</div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Open Advances Balance</div>
            <div className="mt-1 font-mono text-lg font-semibold text-navy-900 tabular-nums">{formatINR(kpis.openAdvances)}</div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-xs text-muted-foreground">Transporter Balance Due</div>
            <div className="mt-1 font-mono text-lg font-semibold text-amber-700 tabular-nums">{formatINR(kpis.transpDue)}</div>
          </div>
        </div>
      </Card>

      <Tabs value={activeTab} onValueChange={setActiveTab}>
        <TabsList>
          <TabsTrigger value="payments">All Payments ({data?.payments.length ?? 0})</TabsTrigger>
          <TabsTrigger value="receipts">Customer Receipts ({data?.receipts.length ?? 0})</TabsTrigger>
          <TabsTrigger value="suppliers">Supplier Payments ({supplierPayments.length})</TabsTrigger>
          <TabsTrigger value="transporters">Transporter Payments</TabsTrigger>
          <TabsTrigger value="advances">Advances ({data?.advances.length ?? 0})</TabsTrigger>
          <TabsTrigger value="opening">Opening Balances ({data?.openingBalances.length ?? 0})</TabsTrigger>
        </TabsList>

        <div className="mt-4 mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <Input
            type="search"
            placeholder="Search reference, party, UTR/cheque..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="max-w-sm"
          />
          {activeTab === 'advances' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                const bytes = await generateAdvanceStatementPdf(data?.advances ?? [], data?.biz);
                showPdf('Advance Statement', `advances_${getTodayISO()}.pdf`, bytes);
              }}
            >
              <FileText className="h-4 w-4" />
              Advance Statement PDF
            </Button>
          )}
          {activeTab === 'transporters' && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={async () => {
                const bytes = await generateOutstandingReportPdf(
                  'TRANSPORTER PAYABLES',
                  transporterSummaries.map((t) => ({
                    name: t.transporterName,
                    docCount: t.voucherCount,
                    totalValue: t.totalPayable,
                    settled: roundCurrency(t.totalAdvancesPaid + t.totalPaymentsSettled),
                    balanceDue: t.balancePayable,
                  })),
                  null,
                  getTodayISO(),
                  data?.biz
                );
                showPdf('Transporter Payables', `transporter_payables_${getTodayISO()}.pdf`, bytes);
              }}
            >
              <FileText className="h-4 w-4" />
              Payables PDF
            </Button>
          )}
          {activeTab === 'opening' && (
            <Button type="button" size="sm" onClick={() => setObOpen(true)}>
              <Plus className="h-4 w-4" />
              Record Confirmed Opening Balance
            </Button>
          )}
        </div>

        {/* All Payments */}
        <TabsContent value="payments">
          <Card>
            <CardContent className="p-0">
              <PaymentTable
                rows={filteredPayments}
                onPdf={openVoucherPdf}
                onReallocate={(p) => {
                  const init: Record<string, string> = {};
                  for (const a of p.allocations ?? []) init[a.invoiceUid] = a.allocatedAmount.toFixed(2);
                  setReallocInputs(init);
                  setReallocReason('');
                  setReallocTarget(p);
                }}
                onReverse={(p) => {
                  setReverseReason('');
                  setReverseState({ kind: 'payment', id: p.uid, label: p.referenceNumber });
                }}
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* Customer Receipts */}
        <TabsContent value="receipts">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Customer Payment Receipts</CardTitle>
              <CardDescription>Receipts are legally distinct from GST Tax Invoices and carry immutable business snapshots.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Receipt No</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Customer</TableHead>
                    <TableHead>Mode / Ref</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead className="text-right">Allocated</TableHead>
                    <TableHead className="text-right">Unallocated</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-5 text-right">PDF</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data?.receipts ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="py-8 text-center text-sm text-muted-foreground">
                        No customer receipts issued yet.
                      </TableCell>
                    </TableRow>
                  ) : (
                    (data?.receipts ?? []).map((r) => (
                      <TableRow key={r.uid}>
                        <TableCell className="pl-5 font-mono text-xs font-medium text-navy-900">{r.receiptNumber}</TableCell>
                        <TableCell className="text-xs">{formatDateIN(r.receiptDate)}</TableCell>
                        <TableCell className="text-sm font-medium">{r.customerNameSnapshot}</TableCell>
                        <TableCell className="text-xs text-muted-foreground">
                          {PAYMENT_MODE_LABELS[r.mode] ?? r.mode}{r.referenceNumber ? ` · ${r.referenceNumber}` : ''}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">{formatINR(r.amount)}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(r.allocatedAmount ?? 0)}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums text-amber-700">{formatINR(r.unallocatedAdvanceAmount ?? 0)}</TableCell>
                        <TableCell className={`text-xs font-medium ${r.status === 'reversed' ? 'text-rose-700' : 'text-emerald-700'}`}>{r.status}</TableCell>
                        <TableCell className="pr-5 text-right">
                          <Button type="button" variant="ghost" size="sm" onClick={() => void openReceiptPdf(r)}>
                            <FileText className="h-3.5 w-3.5" />
                            PDF
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>

        {/* Supplier Payments */}
        <TabsContent value="suppliers">
          <Card>
            <CardContent className="p-0">
              <PaymentTable
                rows={supplierPayments}
                onPdf={openVoucherPdf}
                onReallocate={(p) => {
                  const init: Record<string, string> = {};
                  for (const a of p.allocations ?? []) init[a.invoiceUid] = a.allocatedAmount.toFixed(2);
                  setReallocInputs(init);
                  setReallocReason('');
                  setReallocTarget(p);
                }}
                onReverse={(p) => {
                  setReverseReason('');
                  setReverseState({ kind: 'payment', id: p.uid, label: p.referenceNumber });
                }}
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* Transporter Payments */}
        <TabsContent value="transporters" className="space-y-4">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Transporter Payable Summary (Linked to Bundle 5 Lorry Hires)</CardTitle>
              <CardDescription>Freight payables reuse existing Lorry Hire Vouchers without duplicating freight expenses.</CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Transporter</TableHead>
                    <TableHead className="text-right">Vouchers</TableHead>
                    <TableHead className="text-right">Total Freight</TableHead>
                    <TableHead className="text-right">Advances</TableHead>
                    <TableHead className="text-right">Balance Due</TableHead>
                    <TableHead className="pr-5 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {transporterSummaries.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                        No transporter payables found.
                      </TableCell>
                    </TableRow>
                  ) : (
                    transporterSummaries.map((t) => (
                      <TableRow key={t.transporterUid}>
                        <TableCell className="pl-5 font-medium">{t.transporterName}</TableCell>
                        <TableCell className="text-right font-mono text-xs">{t.voucherCount}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(t.totalPayable)}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(t.totalAdvancesPaid)}</TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold tabular-nums text-amber-700">{formatINR(t.balancePayable)}</TableCell>
                        <TableCell className="pr-5 text-right">
                          <Button type="button" size="sm" variant="ghost" onClick={() => setStatementTransporterUid(t.transporterUid)}>Statement</Button>
                          {t.balancePayable > 0.01 && !t.transporterUid.startsWith('direct::') && (
                            <Button type="button" size="sm" variant="outline" onClick={() => openRecordModal('transporter_payment', t.transporterUid)}>
                              Pay Balance
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle>Transporter Payment History</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <PaymentTable
                rows={transporterPayments}
                onPdf={openVoucherPdf}
                onReallocate={(p) => {
                  const init: Record<string, string> = {};
                  for (const a of p.allocations ?? []) init[a.invoiceUid] = a.allocatedAmount.toFixed(2);
                  setReallocInputs(init);
                  setReallocReason('');
                  setReallocTarget(p);
                }}
                onReverse={(p) => {
                  setReverseReason('');
                  setReverseState({ kind: 'payment', id: p.uid, label: p.referenceNumber });
                }}
              />
            </CardContent>
          </Card>
        </TabsContent>

        {/* Advances */}
        <TabsContent value="advances" className="space-y-4">
          <Card>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">Advance No</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead>Party</TableHead>
                    <TableHead className="text-right">Original</TableHead>
                    <TableHead className="text-right">Adjusted</TableHead>
                    <TableHead className="text-right">Available</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-5 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data?.advances ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                        No advances recorded. Unallocated receipts or payments automatically create tracked advances.
                      </TableCell>
                    </TableRow>
                  ) : (
                    (data?.advances ?? []).map((a) => (
                      <TableRow key={a.uid}>
                        <TableCell className="pl-5 font-mono text-xs font-medium text-navy-900">{a.advanceNumber}</TableCell>
                        <TableCell className="text-xs">{formatDateIN(a.advanceDate)}</TableCell>
                        <TableCell className="text-sm font-medium">
                          {a.partyNameSnapshot}
                          <div className="text-[11px] text-muted-foreground capitalize">{a.partyType} · {a.direction}</div>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(a.originalAmount)}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(a.adjustedAmount)}</TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold tabular-nums text-emerald-700">{formatINR(a.availableBalance)}</TableCell>
                        <TableCell className="text-xs capitalize">{a.status.replace(/_/g, ' ')}</TableCell>
                        <TableCell className="pr-5 text-right">
                          {a.availableBalance > 0.01 && a.status !== 'reversed' && (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => {
                                setAdvAdjustTarget(a);
                                setAdvDocUid('');
                                setAdvAmtStr(a.availableBalance.toFixed(2));
                                setAdvDate(getTodayISO());
                              }}
                            >
                              Adjust
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          {(data?.advanceAllocations ?? []).length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Advance Adjustment History</CardTitle>
              </CardHeader>
              <CardContent className="p-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="pl-5">Advance</TableHead>
                      <TableHead>Target Doc</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Status</TableHead>
                      <TableHead className="pr-5 text-right">Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {(data?.advanceAllocations ?? []).map((aa) => (
                      <TableRow key={aa.uid}>
                        <TableCell className="pl-5 font-mono text-xs">{aa.advanceNumber}</TableCell>
                        <TableCell className="font-mono text-xs">{aa.targetNumber}</TableCell>
                        <TableCell className="text-xs">{formatDateIN(aa.allocationDate)}</TableCell>
                        <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(aa.allocatedAmount)}</TableCell>
                        <TableCell className={`text-xs ${aa.status === 'reversed' ? 'text-rose-700' : 'text-emerald-700'}`}>{aa.status}</TableCell>
                        <TableCell className="pr-5 text-right">
                          {aa.status === 'active' && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setReverseReason('');
                                setReverseState({ kind: 'advance_alloc', id: aa.uid, label: `${aa.advanceNumber} -> ${aa.targetNumber}` });
                              }}
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Reverse
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </CardContent>
            </Card>
          )}
        </TabsContent>

        {/* Opening Balances */}
        <TabsContent value="opening">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle>Confirmed Opening Balances</CardTitle>
              <CardDescription>
                Opening balances are never fabricated. Every entry requires explicit confirmation and a source description.
              </CardDescription>
            </CardHeader>
            <CardContent className="p-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-5">FY</TableHead>
                    <TableHead>Account Type</TableHead>
                    <TableHead>Party / Account</TableHead>
                    <TableHead>Effective Date</TableHead>
                    <TableHead className="text-right">Amount</TableHead>
                    <TableHead>Source Description</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="pr-5 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(data?.openingBalances ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="py-8 text-center text-sm text-muted-foreground">
                        No manual opening balances recorded.
                      </TableCell>
                    </TableRow>
                  ) : (
                    (data?.openingBalances ?? []).map((ob) => (
                      <TableRow key={ob.uid}>
                        <TableCell className="pl-5 font-mono text-xs">{ob.financialYear}</TableCell>
                        <TableCell className="text-xs capitalize">{ob.accountType.replace(/_/g, ' ')}</TableCell>
                        <TableCell className="font-medium text-sm">{ob.accountLabel}</TableCell>
                        <TableCell className="text-xs">{formatDateIN(ob.effectiveDate)}</TableCell>
                        <TableCell className="text-right font-mono text-xs font-semibold tabular-nums">
                          {formatINR(ob.amount)} {ob.balanceType.toUpperCase()}
                        </TableCell>
                        <TableCell className="max-w-[200px] truncate text-xs text-muted-foreground">{ob.sourceDescription}</TableCell>
                        <TableCell className={`text-xs font-medium ${ob.status === 'reversed' ? 'text-rose-700' : 'text-emerald-700'}`}>{ob.status}</TableCell>
                        <TableCell className="pr-5 text-right">
                          {ob.status === 'active' && (
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() => {
                                setReverseReason('');
                                setReverseState({ kind: 'opening_balance', id: ob.uid, label: `${ob.accountLabel} (FY ${ob.financialYear})` });
                              }}
                            >
                              Reverse
                            </Button>
                          )}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>

      {/* Record Payment Modal */}
      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Record {PAYMENT_TYPE_LABELS[paymentType] ?? 'Payment'}</DialogTitle>
            <DialogDescription>
              Multi-invoice allocation validates outstanding balances atomically. Any unallocated excess is retained as a tracked advance.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSavePayment(e)} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label>Payment Type</Label>
                <SelectNative
                  value={paymentType}
                  onChange={(e) => {
                    setPaymentType(e.target.value as PaymentRecordType);
                    setPartyUid('');
                    setAllocInputs({});
                  }}
                >
                  <option value="customer_receipt">Customer Receipt</option>
                  <option value="customer_advance">Customer Advance</option>
                  <option value="refund_to_customer">Refund to Customer</option>
                  <option value="supplier_payment">Supplier Payment</option>
                  <option value="supplier_advance">Supplier Advance</option>
                  <option value="refund_from_supplier">Refund from Supplier</option>
                  <option value="transporter_payment">Transporter Payment</option>
                  <option value="transport_advance">Transport Advance</option>
                  <option value="other_payment">Other Payment</option>
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Date</Label>
                <Input type="date" required value={paymentDate} onChange={(e) => setPaymentDate(e.target.value)} />
              </div>
              <div className="space-y-1">
                <Label>Mode</Label>
                <SelectNative value={mode} onChange={(e) => setMode(e.target.value as PaymentMode)}>
                  <option value="bank_transfer">Bank Transfer (NEFT/RTGS/IMPS)</option>
                  <option value="upi">UPI</option>
                  <option value="cash">Cash</option>
                  <option value="cheque">Cheque</option>
                  <option value="other">Other</option>
                </SelectNative>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {derivedPartyType === 'other' ? (
                <div className="space-y-1">
                  <Label>Payee Name</Label>
                  <Input required value={partyNameFallback} onChange={(e) => setPartyNameFallback(e.target.value)} placeholder="Enter payee / vendor name" />
                </div>
              ) : (
                <div className="space-y-1">
                  <Label className="capitalize">Select {derivedPartyType}</Label>
                  <SelectNative
                    required
                    value={partyUid}
                    onChange={(e) => {
                      setPartyUid(e.target.value);
                      setAllocInputs({});
                    }}
                  >
                    <option value="">Choose {derivedPartyType}...</option>
                    {derivedPartyType === 'customer' &&
                      (data?.customers ?? []).map((c) => (
                        <option key={c.uid} value={c.uid}>{c.legalName}</option>
                      ))}
                    {derivedPartyType === 'supplier' &&
                      (data?.suppliers ?? []).map((s) => (
                        <option key={s.uid} value={s.uid}>{s.factoryName || s.legalName}</option>
                      ))}
                    {derivedPartyType === 'transporter' &&
                      (data?.transporters ?? []).map((t) => (
                        <option key={t.uid} value={t.uid}>{t.name}</option>
                      ))}
                  </SelectNative>
                </div>
              )}
              <div className="space-y-1">
                <Label>Amount (INR)</Label>
                <Input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                  placeholder="0.00"
                  className="font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="space-y-1">
                <Label>Bank / UPI Ref (UTR)</Label>
                <Input value={bankOrUpiRef} onChange={(e) => setBankOrUpiRef(e.target.value)} placeholder="Optional reference" />
              </div>
              <div className="space-y-1">
                <Label>Cheque No / Date</Label>
                <div className="flex gap-1.5">
                  <Input value={chequeNumber} onChange={(e) => setChequeNumber(e.target.value)} placeholder="No." />
                  <Input type="date" value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} />
                </div>
              </div>
              <div className="space-y-1">
                <Label>Bank Account Note</Label>
                <Input value={bankDesc} onChange={(e) => setBankDesc(e.target.value)} placeholder="e.g. SBI Current A/c" />
              </div>
            </div>

            {/* Eligible Allocation Table */}
            {partyUid && eligibleDocs.length > 0 && !paymentType.endsWith('_advance') && (
              <div className="rounded-md border border-border overflow-hidden">
                <div className="flex items-center justify-between bg-muted/40 px-3 py-2 border-b border-border">
                  <span className="text-xs font-semibold text-navy-900">
                    Allocate Against Open Documents ({eligibleDocs.length})
                  </span>
                  <Button type="button" size="sm" variant="outline" onClick={handleAutoAllocate}>
                    Auto-Allocate FIFO
                  </Button>
                </div>
                <div className="max-h-52 overflow-y-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Document</TableHead>
                        <TableHead>Date</TableHead>
                        <TableHead className="text-right">Outstanding</TableHead>
                        <TableHead className="text-right w-36">Allocate</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {eligibleDocs.map((doc) => (
                        <TableRow key={doc.uid}>
                          <TableCell className="font-mono text-xs">{doc.number}</TableCell>
                          <TableCell className="text-xs">{formatDateIN(doc.date)}</TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">{formatINR(doc.outstanding)}</TableCell>
                          <TableCell className="text-right">
                            <Input
                              type="number"
                              step="0.01"
                              min="0"
                              max={doc.outstanding}
                              value={allocInputs[doc.uid] ?? ''}
                              onChange={(e) => setAllocInputs((prev) => ({ ...prev, [doc.uid]: e.target.value }))}
                              placeholder="0.00"
                              className="h-8 text-right font-mono text-xs"
                            />
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
                <div className="flex flex-wrap justify-between gap-2 bg-muted/30 px-3 py-2 text-xs border-t border-border">
                  <span>Allocated: <strong className="font-mono">{formatINR(totalAllocatedInput)}</strong></span>
                  <span className={unallocatedPreview > 0 ? 'text-amber-700' : 'text-emerald-700'}>
                    Unallocated (Retained as Advance): <strong className="font-mono">{formatINR(unallocatedPreview)}</strong>
                  </span>
                </div>
              </div>
            )}

            <div className="space-y-1">
              <Label>Notes / Remarks</Label>
              <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional payment remarks" />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setPayOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={submitting}>
                {submitting ? 'Saving...' : 'Save Payment'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Reallocate Dialog */}
      <Dialog open={Boolean(reallocTarget)} onOpenChange={(o) => !o && setReallocTarget(null)}>
        <DialogContent className="max-w-xl max-h-[85vh] overflow-y-auto">
          {reallocTarget && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono">Reallocate {reallocTarget.referenceNumber}</DialogTitle>
                <DialogDescription>
                  Amount: {formatINR(reallocTarget.amount)} · Prior allocations are reversed and preserved in the append-only audit trail.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                {(() => {
                  const openDocs = getEligibleTargets(reallocTarget.partyType, reallocTarget.partyUid);
                  const mergedMap = new Map<string, { uid: string; number: string; maxAllowed: number }>();
                  for (const d of openDocs) mergedMap.set(d.uid, { uid: d.uid, number: d.number, maxAllowed: d.outstanding });
                  for (const old of reallocTarget.allocations ?? []) {
                    const prev = mergedMap.get(old.invoiceUid);
                    mergedMap.set(old.invoiceUid, {
                      uid: old.invoiceUid,
                      number: old.invoiceNumber,
                      maxAllowed: roundCurrency((prev?.maxAllowed ?? 0) + old.allocatedAmount),
                    });
                  }
                  const rows = Array.from(mergedMap.values());
                  return (
                    <div className="space-y-2">
                      {rows.map((r) => (
                        <div key={r.uid} className="flex items-center justify-between gap-3 border border-border rounded-md px-3 py-2">
                          <div>
                            <div className="font-mono text-xs font-medium">{r.number}</div>
                            <div className="text-[11px] text-muted-foreground">Eligible up to {formatINR(r.maxAllowed)}</div>
                          </div>
                          <Input
                            type="number"
                            step="0.01"
                            min="0"
                            value={reallocInputs[r.uid] ?? ''}
                            onChange={(e) => setReallocInputs((prev) => ({ ...prev, [r.uid]: e.target.value }))}
                            className="w-32 h-8 text-right font-mono text-xs"
                          />
                        </div>
                      ))}
                    </div>
                  );
                })()}
                <div className="space-y-1">
                  <Label>Reallocation Reason (Required)</Label>
                  <Textarea rows={2} value={reallocReason} onChange={(e) => setReallocReason(e.target.value)} placeholder="Explain why allocations are changing..." />
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setReallocTarget(null)}>Cancel</Button>
                <Button type="button" onClick={() => void handleConfirmReallocate()}>Confirm Reallocation</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Reverse Confirmation Dialog */}
      <Dialog open={Boolean(reverseState)} onOpenChange={(o) => !o && setReverseState(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Reverse {reverseState?.label}</DialogTitle>
            <DialogDescription>
              Reversal restores linked balances without deleting historical records. Provide a clear audit reason.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label>Reason (min 5 characters)</Label>
            <Textarea rows={3} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder="e.g. Cheque bounced, duplicate entry, wrong party..." />
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setReverseState(null)}>Cancel</Button>
            <Button type="button" variant="destructive" onClick={() => void handleConfirmReverse()}>Confirm Reversal</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Adjust Advance Dialog */}
      <Dialog open={Boolean(advAdjustTarget)} onOpenChange={(o) => !o && setAdvAdjustTarget(null)}>
        <DialogContent className="max-w-md">
          {advAdjustTarget && (
            <>
              <DialogHeader>
                <DialogTitle className="font-mono">Adjust {advAdjustTarget.advanceNumber}</DialogTitle>
                <DialogDescription>
                  Available balance: {formatINR(advAdjustTarget.availableBalance)} ({advAdjustTarget.partyNameSnapshot})
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                <div className="space-y-1">
                  <Label>Target Document</Label>
                  <SelectNative value={advDocUid} onChange={(e) => setAdvDocUid(e.target.value)}>
                    <option value="">Select open invoice / voucher...</option>
                    {getEligibleTargets(advAdjustTarget.partyType, advAdjustTarget.partyUid).map((d) => (
                      <option key={d.uid} value={d.uid}>
                        {d.number} — Due {formatINR(d.outstanding)}
                      </option>
                    ))}
                  </SelectNative>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label>Adjustment Date</Label>
                    <Input type="date" value={advDate} onChange={(e) => setAdvDate(e.target.value)} />
                  </div>
                  <div className="space-y-1">
                    <Label>Amount</Label>
                    <Input type="number" step="0.01" min="0.01" value={advAmtStr} onChange={(e) => setAdvAmtStr(e.target.value)} className="font-mono" />
                  </div>
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAdvAdjustTarget(null)}>Cancel</Button>
                <Button type="button" onClick={() => void handleAdjustAdvance()}>Apply Advance</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Opening Balance Dialog */}
      <Dialog open={obOpen} onOpenChange={setObOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Record Confirmed Opening Balance</DialogTitle>
            <DialogDescription>
              StoneLedger never invents opening balances. Only enter verified figures from your previous books.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSaveOB(e)} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Financial Year</Label>
                <Input required value={obFY} onChange={(e) => setObFY(e.target.value)} placeholder="2026-27" />
              </div>
              <div className="space-y-1">
                <Label>Effective Date</Label>
                <Input type="date" required value={obDate} onChange={(e) => setObDate(e.target.value)} />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label>Account Type</Label>
                <SelectNative value={obAccountType} onChange={(e) => { setObAccountType(e.target.value as OpeningBalanceRecord['accountType']); setObPartyUid(''); }}>
                  <option value="customer">Customer</option>
                  <option value="supplier">Supplier / Factory</option>
                  <option value="transporter">Transporter</option>
                  <option value="cash">Cash in Hand</option>
                  <option value="bank">Bank Account</option>
                </SelectNative>
              </div>
              <div className="space-y-1">
                <Label>Side</Label>
                <SelectNative value={obSide} onChange={(e) => setObSide(e.target.value as 'dr' | 'cr')}>
                  <option value="dr">Debit (Dr — Receivable / Asset)</option>
                  <option value="cr">Credit (Cr — Payable / Advance)</option>
                </SelectNative>
              </div>
            </div>
            {['customer', 'supplier', 'transporter'].includes(obAccountType) ? (
              <div className="space-y-1">
                <Label>Party</Label>
                <SelectNative required value={obPartyUid} onChange={(e) => setObPartyUid(e.target.value)}>
                  <option value="">Select {obAccountType}...</option>
                  {obAccountType === 'customer' && (data?.customers ?? []).map((c) => <option key={c.uid} value={c.uid}>{c.legalName}</option>)}
                  {obAccountType === 'supplier' && (data?.suppliers ?? []).map((s) => <option key={s.uid} value={s.uid}>{s.factoryName || s.legalName}</option>)}
                  {obAccountType === 'transporter' && (data?.transporters ?? []).map((t) => <option key={t.uid} value={t.uid}>{t.name}</option>)}
                </SelectNative>
              </div>
            ) : (
              <div className="space-y-1">
                <Label>Account Label</Label>
                <Input required value={obLabel} onChange={(e) => setObLabel(e.target.value)} placeholder="e.g. SBI Current Account / Cash Box" />
              </div>
            )}
            <div className="space-y-1">
              <Label>Amount (INR)</Label>
              <Input type="number" step="0.01" min="0.01" required value={obAmount} onChange={(e) => setObAmount(e.target.value)} className="font-mono" />
            </div>
            <div className="space-y-1">
              <Label>Source Description (Required)</Label>
              <Input required value={obSource} onChange={(e) => setObSource(e.target.value)} placeholder="e.g. Closing balance from FY 2025-26 tally export" />
            </div>
            <label className="flex items-start gap-2 rounded-md border border-border bg-muted/30 p-3 text-xs cursor-pointer">
              <input type="checkbox" checked={obConfirmed} onChange={(e) => setObConfirmed(e.target.checked)} className="mt-0.5" />
              <span>
                <ShieldCheck className="inline h-3.5 w-3.5 mr-1 text-emerald-700" />
                I confirm this opening balance is verified from my business records.
              </span>
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setObOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={!obConfirmed}>Save Opening Balance</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={Boolean(statementTransporterUid)} onOpenChange={(open) => !open && setStatementTransporterUid(null)}>
        <DialogContent className="max-w-5xl max-h-[90vh] overflow-y-auto">
          <DialogHeader><DialogTitle>{statementTransporter?.transporterName ?? 'Transporter'} — Account Statement</DialogTitle><DialogDescription>Central cloud records. Voucher balances, payouts, advances and opening balances are listed separately to prevent double-counting.</DialogDescription></DialogHeader>
          {transporterStatement && statementTransporter && <div className="space-y-4">
            <div className="grid gap-3 rounded-md border p-3 sm:grid-cols-4">
              <div className="space-y-1"><Label htmlFor="transporter-statement-fy">Financial year</Label><SelectNative id="transporter-statement-fy" value={statementFY} onChange={(e)=>setStatementFY(e.target.value)}><option value="all">All financial years</option>{Array.from(new Set([settings.activeFinancialYear,...(data?.lorryHires.map(x=>x.financialYear)??[]),...(data?.payments.map(x=>x.financialYear)??[]),...(data?.advances.map(x=>x.financialYear)??[]),...(data?.openingBalances.map(x=>x.financialYear)??[])])).sort().map(fy=><option key={fy} value={fy}>{fy}</option>)}</SelectNative></div>
              <div className="space-y-1"><Label htmlFor="transporter-statement-from">From date</Label><Input id="transporter-statement-from" type="date" value={statementFrom} max={statementTo || undefined} onChange={(e)=>setStatementFrom(e.target.value)}/></div>
              <div className="space-y-1"><Label htmlFor="transporter-statement-to">To date</Label><Input id="transporter-statement-to" type="date" value={statementTo} min={statementFrom || undefined} onChange={(e)=>setStatementTo(e.target.value)}/></div>
              <div className="flex items-end"><Button type="button" variant="ghost" size="sm" onClick={()=>{setStatementFrom('');setStatementTo('');setStatementFY(settings.activeFinancialYear);}}>Reset filters</Button></div>
            </div>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Opening Balance</p><p className="font-mono font-semibold">{formatINR(transporterStatement.openingBalance)}</p></div>
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Period Debits</p><p className="font-mono font-semibold">{formatINR(transporterStatement.entries.reduce((v,e)=>v+e.debit,0))}</p></div>
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Period Credits</p><p className="font-mono font-semibold">{formatINR(transporterStatement.entries.reduce((v,e)=>v+e.credit,0))}</p></div>
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Closing Payable Balance</p><p className="font-mono font-semibold text-amber-700">{formatINR(transporterStatement.closingBalance)}</p></div>
            </div>
            <p className="text-xs text-muted-foreground">Positive balance means payable to the transporter; negative balance means recoverable from the transporter. Date filters include the opening carry-forward before the selected start date.</p>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Hire Vouchers</p><p className="font-mono font-semibold">{transporterStatement.hires.length}</p></div>
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Total Freight</p><p className="font-mono font-semibold">{formatINR(statementTransporter.totalPayable)}</p></div>
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Outstanding Payable</p><p className="font-mono font-semibold text-amber-700">{formatINR(statementTransporter.balancePayable)}</p></div>
              <div className="rounded-md border p-3"><p className="text-xs text-muted-foreground">Available Advance</p><p className="font-mono font-semibold text-emerald-700">{formatINR(statementTransporter.availableAdvance)}</p></div>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold text-sm">Account Ledger ({transporterStatement.entries.length} entries)</h3><div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" onClick={exportTransporterStatement}><FileText className="h-4 w-4"/>Export filtered ledger CSV</Button><Button type="button" size="sm" variant="outline" onClick={exportTransporterVoucherSettlement}><FileText className="h-4 w-4"/>Export voucher settlement CSV</Button></div></div>
            <div className="max-h-64 overflow-auto rounded-md border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Type / Reference</TableHead><TableHead>Description</TableHead><TableHead className="text-right">Debit</TableHead><TableHead className="text-right">Credit</TableHead><TableHead className="text-right">Balance</TableHead></TableRow></TableHeader><TableBody>
              {transporterStatement.entries.map((e,i)=><TableRow key={e.type+'-'+e.reference+'-'+e.date+'-'+i}><TableCell className="whitespace-nowrap text-xs">{formatDateIN(e.date)}</TableCell><TableCell className="text-xs"><div>{e.type}</div><div className="font-mono text-muted-foreground">{e.reference}</div></TableCell><TableCell className="text-xs">{e.description}</TableCell><TableCell className="text-right font-mono text-xs">{e.debit?formatINR(e.debit):'—'}</TableCell><TableCell className="text-right font-mono text-xs">{e.credit?formatINR(e.credit):'—'}</TableCell><TableCell className="text-right font-mono text-xs font-semibold">{formatINR(e.runningBalance)}</TableCell></TableRow>)}
              {transporterStatement.entries.length===0 && <TableRow><TableCell colSpan={6} className="text-center text-sm text-muted-foreground">No ledger entries in this date range.</TableCell></TableRow>}
            </TableBody></Table></div>
            <div className="flex flex-wrap justify-between gap-2 rounded-md bg-muted/40 p-3 text-sm"><span>Opening {formatINR(transporterStatement.openingBalance)} + Debits {formatINR(transporterStatement.entries.reduce((v,e)=>v+e.debit,0))} − Credits {formatINR(transporterStatement.entries.reduce((v,e)=>v+e.credit,0))}</span><strong>Closing {formatINR(transporterStatement.closingBalance)}</strong></div>
            <div className="max-h-56 overflow-auto rounded-md border"><Table><TableHeader><TableRow><TableHead>Voucher</TableHead><TableHead>Date</TableHead><TableHead>Vehicle / Route</TableHead><TableHead className="text-right">Payable</TableHead><TableHead className="text-right">Payouts</TableHead><TableHead className="text-right">Advances Applied</TableHead><TableHead className="text-right">Calculated Due</TableHead><TableHead className="text-right">Stored Due</TableHead></TableRow></TableHeader><TableBody>
              {transporterStatement.voucherSettlements.map(({hire,payoutAllocated,advanceApplied,calculatedOutstanding})=><TableRow key={hire.uid}><TableCell className="font-mono text-xs">{hire.voucherNumber}</TableCell><TableCell className="text-xs">{formatDateIN(hire.hireDate)}</TableCell><TableCell className="text-xs">{hire.vehicleNumberSnapshot}<div className="text-muted-foreground">{hire.originLocation} → {hire.destinationLocation}</div></TableCell><TableCell className="text-right font-mono text-xs">{formatINR(hire.grandTotalPayable ?? hire.totalPayableBeforeTax)}</TableCell><TableCell className="text-right font-mono text-xs">{formatINR(payoutAllocated)}</TableCell><TableCell className="text-right font-mono text-xs">{formatINR(advanceApplied)}</TableCell><TableCell className="text-right font-mono text-xs font-semibold">{formatINR(calculatedOutstanding)}</TableCell><TableCell className="text-right font-mono text-xs">{formatINR(hire.balancePayable ?? 0)}</TableCell></TableRow>)}
              {transporterStatement.voucherSettlements.length===0 && <TableRow><TableCell colSpan={8} className="text-center text-sm text-muted-foreground">No Lorry Hire vouchers.</TableCell></TableRow>}
            </TableBody></Table></div>
            <p className="text-xs text-muted-foreground">Payouts and advance adjustments are calculated from active cloud allocation records for the selected financial year. Calculated Due is compared with the voucher's stored balance; use the reconciliation report to investigate differences.</p>
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">Allocation Trace ({transporterStatement.allocationTrace.length} records)</h3>
              <p className="text-xs text-muted-foreground">Every payout and advance allocation linked to the vouchers above is listed, including reversed allocations. Source status and reversal reason help trace differences. Date filters select vouchers by hire date; linked allocation dates are shown without excluding later settlements.</p>
              <div className="max-h-64 overflow-auto rounded-md border"><Table><TableHeader><TableRow><TableHead>Allocation Date</TableHead><TableHead>Voucher</TableHead><TableHead>Type / Reference</TableHead><TableHead>Allocation Status</TableHead><TableHead>Source Status</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Reversal Reason</TableHead></TableRow></TableHeader><TableBody>
                {transporterStatement.allocationTrace.map((item,index)=><TableRow key={item.kind+'-'+item.voucher+'-'+item.reference+'-'+item.date+'-'+index}><TableCell className="whitespace-nowrap text-xs">{formatDateIN(item.date)}</TableCell><TableCell className="font-mono text-xs">{item.voucher}</TableCell><TableCell className="text-xs">{item.kind}<div className="font-mono text-muted-foreground">{item.reference}</div></TableCell><TableCell className="text-xs">{item.allocationStatus}</TableCell><TableCell className="text-xs">{item.sourceStatus}</TableCell><TableCell className="text-right font-mono text-xs">{formatINR(item.amount)}</TableCell><TableCell className="max-w-48 text-xs">{item.reason || '—'}</TableCell></TableRow>)}
                {transporterStatement.allocationTrace.length===0 && <TableRow><TableCell colSpan={7} className="text-center text-xs text-muted-foreground">No payout or advance allocation records for these vouchers.</TableCell></TableRow>}
              </TableBody></Table></div>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2"><h3 className="font-semibold text-sm">Payout History ({transporterStatement.payments.length})</h3><div className="max-h-44 overflow-auto rounded-md border"><Table><TableHeader><TableRow><TableHead>Date / Voucher</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader><TableBody>{transporterStatement.payments.map(p=><TableRow key={p.uid}><TableCell className="text-xs">{formatDateIN(p.paymentDate)}<div className="font-mono">{p.referenceNumber}</div></TableCell><TableCell className="text-right font-mono text-xs">{formatINR(p.amount)}</TableCell></TableRow>)}{transporterStatement.payments.length===0 && <TableRow><TableCell colSpan={2} className="text-center text-xs text-muted-foreground">No payouts.</TableCell></TableRow>}</TableBody></Table></div></div>
              <div className="space-y-2"><h3 className="font-semibold text-sm">Transport Advances ({transporterStatement.advances.length})</h3><div className="max-h-44 overflow-auto rounded-md border"><Table><TableHeader><TableRow><TableHead>Date / Advance</TableHead><TableHead className="text-right">Available</TableHead></TableRow></TableHeader><TableBody>{transporterStatement.advances.map(a=><TableRow key={a.uid}><TableCell className="text-xs">{formatDateIN(a.advanceDate)}<div className="font-mono">{a.advanceNumber}</div></TableCell><TableCell className="text-right font-mono text-xs">{formatINR(a.availableBalance)}</TableCell></TableRow>)}{transporterStatement.advances.length===0 && <TableRow><TableCell colSpan={2} className="text-center text-xs text-muted-foreground">No advances.</TableCell></TableRow>}</TableBody></Table></div></div>
            </div>
            <div className="space-y-2"><h3 className="font-semibold text-sm">Payout Audit History ({transporterStatement.paymentEvents.length})</h3><p className="text-xs text-muted-foreground">Created, reallocated and reversed payment events are shown here; reversed payouts remain in the audit trail but are excluded from the payable ledger.</p><div className="max-h-48 overflow-auto rounded-md border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Voucher</TableHead><TableHead>Event</TableHead><TableHead>Details</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader><TableBody>{transporterStatement.paymentEvents.map(event=><TableRow key={event.uid}><TableCell className="whitespace-nowrap text-xs">{formatDateIN(event.createdAt.slice(0,10))}</TableCell><TableCell className="font-mono text-xs">{event.paymentRefNumber}</TableCell><TableCell className="text-xs">{event.eventType.replace(/_/g,' ')}</TableCell><TableCell className="text-xs">{event.details || event.summary}</TableCell><TableCell className="text-right font-mono text-xs">{event.amount ? formatINR(event.amount) : '—'}</TableCell></TableRow>)}{transporterStatement.paymentEvents.length===0 && <TableRow><TableCell colSpan={5} className="text-center text-xs text-muted-foreground">No payout audit events in this date range.</TableCell></TableRow>}</TableBody></Table></div></div>
            <div className="space-y-2"><h3 className="font-semibold text-sm">Advance Adjustments ({transporterStatement.adjustments.length})</h3><div className="max-h-40 overflow-auto rounded-md border"><Table><TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Advance → Lorry Hire</TableHead><TableHead className="text-right">Amount</TableHead><TableHead>Status</TableHead></TableRow></TableHeader><TableBody>{transporterStatement.adjustments.map(a=><TableRow key={a.uid}><TableCell className="text-xs">{formatDateIN(a.allocationDate)}</TableCell><TableCell className="font-mono text-xs">{a.advanceNumber} → {a.targetNumber}</TableCell><TableCell className="text-right font-mono text-xs">{formatINR(a.allocatedAmount)}</TableCell><TableCell className="text-xs">{a.status}</TableCell></TableRow>)}{transporterStatement.adjustments.length===0 && <TableRow><TableCell colSpan={4} className="text-center text-xs text-muted-foreground">No advance adjustments.</TableCell></TableRow>}</TableBody></Table></div></div>
            <div className="space-y-2"><h3 className="font-semibold text-sm">Opening Balances ({transporterStatement.openingBalances.length})</h3>{transporterStatement.openingBalances.length===0 ? <p className="text-xs text-muted-foreground">No confirmed opening balance recorded.</p> : transporterStatement.openingBalances.map(o=><div key={o.uid} className="flex flex-wrap justify-between gap-2 rounded-md border p-3 text-sm"><span>{formatDateIN(o.effectiveDate)} · FY {o.financialYear} · {o.balanceType.toUpperCase()} · {o.sourceDescription}</span><strong className="font-mono">{formatINR(o.amount)}</strong></div>)}</div>
          </div>}
          <DialogFooter><Button type="button" variant="outline" onClick={()=>setStatementTransporterUid(null)}>Close</Button></DialogFooter>
        </DialogContent>
      </Dialog>

      <OrderDocumentPreviewModal
        open={previewOpen}
        onOpenChange={setPreviewOpen}
        title={previewTitle}
        fileName={previewFile}
        pdfBytes={previewBytes}
      />
    </div>
  );
}

function PaymentTable({
  rows,
  onPdf,
  onReallocate,
  onReverse,
}: {
  rows: PaymentRecord[];
  onPdf: (p: PaymentRecord) => Promise<void>;
  onReallocate: (p: PaymentRecord) => void;
  onReverse: (p: PaymentRecord) => void;
}) {
  if (rows.length === 0) {
    return (
      <div className="px-4 py-10 text-center text-sm text-muted-foreground">
        No payment records match your filter.
      </div>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="pl-5">Voucher / Ref</TableHead>
          <TableHead>Date</TableHead>
          <TableHead>Type</TableHead>
          <TableHead>Party</TableHead>
          <TableHead>Mode</TableHead>
          <TableHead className="text-right">Amount</TableHead>
          <TableHead className="text-right">Allocated</TableHead>
          <TableHead>Status</TableHead>
          <TableHead className="pr-5 text-right">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((p) => (
            <TableRow key={p.uid}>
              <TableCell className="pl-5 font-mono text-xs font-medium text-navy-900 whitespace-nowrap">{p.referenceNumber}</TableCell>
              <TableCell className="text-xs whitespace-nowrap">{formatDateIN(p.paymentDate)}</TableCell>
              <TableCell className="text-xs whitespace-nowrap">{PAYMENT_TYPE_LABELS[p.paymentType ?? ''] ?? p.direction.replace(/_/g, ' ')}</TableCell>
              <TableCell className="max-w-[160px] truncate text-sm font-medium">{p.partyNameSnapshot}</TableCell>
              <TableCell className="text-xs text-muted-foreground whitespace-nowrap">{PAYMENT_MODE_LABELS[p.mode] ?? p.mode}</TableCell>
              <TableCell className="text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap">{formatINR(p.amount)}</TableCell>
              <TableCell className="text-right font-mono text-xs tabular-nums whitespace-nowrap">{formatINR(p.allocatedAmount ?? 0)}</TableCell>
              <TableCell className={`text-xs font-medium whitespace-nowrap ${p.status === 'reversed' ? 'text-rose-700' : 'text-emerald-700'}`}>
                {p.status ?? 'posted'}
              </TableCell>
              <TableCell className="pr-5 text-right whitespace-nowrap">
                <div className="inline-flex items-center gap-1">
                  <Button type="button" variant="ghost" size="sm" onClick={() => void onPdf(p)}>
                    <FileText className="h-3.5 w-3.5" />
                  </Button>
                  {p.status !== 'reversed' && p.status !== 'cancelled' && (
                    <>
                      <Button type="button" variant="ghost" size="sm" title="Reallocate" onClick={() => onReallocate(p)}>
                        <ArrowRightLeft className="h-3.5 w-3.5" />
                      </Button>
                      <Button type="button" variant="ghost" size="sm" title="Reverse" onClick={() => onReverse(p)}>
                        <RotateCcw className="h-3.5 w-3.5" />
                      </Button>
                    </>
                  )}
                </div>
              </TableCell>
            </TableRow>
          ))}
      </TableBody>
    </Table>
  );
}
