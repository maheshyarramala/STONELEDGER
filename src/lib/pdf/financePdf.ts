import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { formatDateIN } from '@/src/lib/format';
import {
  AGEING_BUCKET_LABELS,
  PAYMENT_MODE_LABELS,
  PAYMENT_TYPE_LABELS,
  type AgeingBuckets,
  type FinancialReportResult,
  type PartyLedgerResult,
} from '@/src/lib/finance';
import { amountToWordsINR } from '@/src/lib/gst/amountInWords';
import type {
  AdvanceRecord,
  BusinessProfile,
  BusinessSnapshot,
  ExpenseRecord,
  PaymentRecord,
  ReceiptRecord,
} from '@/src/db/types';

// Palette matching StoneLedger invoicePdf / transportPdf
const NAVY = rgb(0.059, 0.141, 0.259); // #0F2442
const SLATE_HDR = rgb(0.20, 0.26, 0.35);
const AMBER_BG = rgb(0.996, 0.96, 0.87);
const AMBER_BORDER = rgb(0.85, 0.62, 0.16);
const AMBER_TEXT = rgb(0.55, 0.32, 0.04);
const GREEN_BG = rgb(0.925, 0.992, 0.961);
const GREEN_BORDER = rgb(0.063, 0.725, 0.506);
const GREEN_TEXT = rgb(0.024, 0.373, 0.275);
const SLATE_TEXT = rgb(0.1, 0.14, 0.2);
const MUTED = rgb(0.38, 0.44, 0.52);
const BORDER = rgb(0.84, 0.87, 0.92);
const LIGHT_BG = rgb(0.955, 0.968, 0.985);
const WHITE = rgb(1, 1, 1);

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN = 36;
const CONTENT_W = PAGE_W - MARGIN * 2;
const BOTTOM_SAFE_Y = 58;

function clean(text: string | undefined | null): string {
  if (!text) return '';
  return String(text)
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/→/g, '->')
    .replace(/·/g, '|')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pdfINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  const sign = safe < 0 ? '-' : '';
  return `${sign}Rs. ${Math.abs(safe).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function drawRight(
  page: PDFPage,
  text: string,
  rightX: number,
  y: number,
  size: number,
  font: PDFFont,
  color = SLATE_TEXT
) {
  const c = clean(text);
  page.drawText(c, { x: rightX - font.widthOfTextAtSize(c, size), y, size, font, color });
}

function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const c = clean(text);
  if (!c) return [];
  const words = c.split(' ');
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (font.widthOfTextAtSize(test, fontSize) <= maxWidth) {
      cur = test;
    } else {
      if (cur) lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

class PdfCursor {
  doc: PDFDocument;
  page: PDFPage;
  y: number;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  continuationTitle: string;
  business?: BusinessSnapshot | BusinessProfile;

  constructor(
    doc: PDFDocument,
    page: PDFPage,
    y: number,
    fontRegular: PDFFont,
    fontBold: PDFFont,
    continuationTitle: string,
    business?: BusinessSnapshot | BusinessProfile
  ) {
    this.doc = doc;
    this.page = page;
    this.y = y;
    this.fontRegular = fontRegular;
    this.fontBold = fontBold;
    this.continuationTitle = continuationTitle;
    this.business = business;
  }

  ensureSpace(needed: number): PDFPage {
    if (this.y - needed >= BOTTOM_SAFE_Y) return this.page;
    this.page = this.doc.addPage([PAGE_W, PAGE_H]);
    this.y = drawHeader({
      page: this.page,
      title: this.continuationTitle,
      docNumber: 'CONTINUED',
      business: this.business,
      headerColor: SLATE_HDR,
      fontRegular: this.fontRegular,
      fontBold: this.fontBold,
    });
    return this.page;
  }
}

function drawHeader(params: {
  page: PDFPage;
  title: string;
  docNumber: string;
  subtitle?: string;
  business?: BusinessSnapshot | BusinessProfile;
  headerColor?: ReturnType<typeof rgb>;
  fontRegular: PDFFont;
  fontBold: PDFFont;
}): number {
  const { page, fontRegular, fontBold } = params;
  page.drawRectangle({
    x: 0,
    y: PAGE_H - 72,
    width: PAGE_W,
    height: 72,
    color: params.headerColor ?? NAVY,
  });
  const bizName = clean(params.business?.legalName || params.business?.tradeName || 'STONELEDGER ERP');
  page.drawText(bizName.slice(0, 42), {
    x: MARGIN,
    y: PAGE_H - 30,
    size: 13.5,
    font: fontBold,
    color: WHITE,
  });
  const subBiz = [
    params.business?.gstin ? `GSTIN: ${params.business.gstin}` : '',
    params.business?.mobile ? `Ph: ${params.business.mobile}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');
  if (subBiz) {
    page.drawText(clean(subBiz), {
      x: MARGIN,
      y: PAGE_H - 48,
      size: 8,
      font: fontRegular,
      color: rgb(0.86, 0.91, 0.98),
    });
  }
  drawRight(page, params.title.toUpperCase(), PAGE_W - MARGIN, PAGE_H - 30, 11.5, fontBold, WHITE);
  drawRight(page, params.docNumber, PAGE_W - MARGIN, PAGE_H - 46, 8.8, fontBold, rgb(0.92, 0.95, 1));
  if (params.subtitle) {
    drawRight(page, params.subtitle, PAGE_W - MARGIN, PAGE_H - 59, 7.4, fontRegular, rgb(0.84, 0.89, 0.96));
  }
  return PAGE_H - 90;
}

function drawBanner(
  page: PDFPage,
  y: number,
  text: string,
  tone: 'amber' | 'green',
  fontBold: PDFFont
): number {
  const bg = tone === 'green' ? GREEN_BG : AMBER_BG;
  const bd = tone === 'green' ? GREEN_BORDER : AMBER_BORDER;
  const tx = tone === 'green' ? GREEN_TEXT : AMBER_TEXT;
  page.drawRectangle({
    x: MARGIN,
    y: y - 20,
    width: CONTENT_W,
    height: 22,
    color: bg,
    borderColor: bd,
    borderWidth: 0.75,
  });
  page.drawText(clean(text).slice(0, 108), {
    x: MARGIN + 8,
    y: y - 12.5,
    size: 7.4,
    font: fontBold,
    color: tx,
  });
  return y - 32;
}

function drawKVSection(params: {
  page: PDFPage;
  y: number;
  title: string;
  pairs: Array<[string, string]>;
  columns?: 2 | 3;
  fontRegular: PDFFont;
  fontBold: PDFFont;
}): number {
  const { page, fontRegular, fontBold } = params;
  const cols = params.columns ?? 2;
  const filtered = params.pairs.filter(([, v]) => clean(v).length > 0);
  if (filtered.length === 0) return params.y;
  const rows = Math.ceil(filtered.length / cols);
  const boxH = 22 + rows * 20;
  page.drawRectangle({
    x: MARGIN,
    y: params.y - boxH,
    width: CONTENT_W,
    height: boxH,
    color: LIGHT_BG,
    borderColor: BORDER,
    borderWidth: 0.6,
  });
  page.drawText(clean(params.title).toUpperCase(), {
    x: MARGIN + 8,
    y: params.y - 13,
    size: 7.4,
    font: fontBold,
    color: NAVY,
  });
  const colW = (CONTENT_W - 16) / cols;
  filtered.forEach(([k, v], idx) => {
    const r = Math.floor(idx / cols);
    const c = idx % cols;
    const x = MARGIN + 8 + c * colW;
    const cellY = params.y - 26 - r * 20;
    page.drawText(clean(k), { x, y: cellY, size: 6.6, font: fontRegular, color: MUTED });
    page.drawText(clean(v).slice(0, cols === 3 ? 28 : 42), {
      x,
      y: cellY - 9,
      size: 7.9,
      font: fontBold,
      color: SLATE_TEXT,
    });
  });
  return params.y - boxH - 12;
}

interface TableCol {
  label: string;
  width: number;
  align?: 'left' | 'right';
}

function drawTable(
  cursor: PdfCursor,
  title: string,
  cols: TableCol[],
  rows: string[][],
  options?: { highlightLast?: boolean; fontSize?: number }
) {
  const fSize = options?.fontSize ?? 7.1;
  const rowH = 16;

  const drawHdr = () => {
    const p = cursor.page;
    p.drawRectangle({ x: MARGIN, y: cursor.y - 18, width: CONTENT_W, height: 18, color: NAVY });
    let cx = MARGIN;
    for (const c of cols) {
      if (c.align === 'right') {
        drawRight(p, c.label, cx + c.width - 5, cursor.y - 12, 7.0, cursor.fontBold, WHITE);
      } else {
        p.drawText(clean(c.label), { x: cx + 5, y: cursor.y - 12, size: 7.0, font: cursor.fontBold, color: WHITE });
      }
      cx += c.width;
    }
    cursor.y -= 18;
  };

  cursor.ensureSpace(44);
  if (title) {
    cursor.page.drawText(clean(title).toUpperCase(), {
      x: MARGIN,
      y: cursor.y,
      size: 7.6,
      font: cursor.fontBold,
      color: NAVY,
    });
    cursor.y -= 10;
  }
  drawHdr();

  if (rows.length === 0) {
    cursor.page.drawRectangle({
      x: MARGIN,
      y: cursor.y - 18,
      width: CONTENT_W,
      height: 18,
      color: WHITE,
      borderColor: BORDER,
      borderWidth: 0.4,
    });
    cursor.page.drawText('No records for the selected period.', {
      x: MARGIN + 8,
      y: cursor.y - 12,
      size: 7.2,
      font: cursor.fontRegular,
      color: MUTED,
    });
    cursor.y -= 28;
    return;
  }

  rows.forEach((r, idx) => {
    if (cursor.y - rowH < BOTTOM_SAFE_Y) {
      cursor.ensureSpace(rowH + 30);
      drawHdr();
    }
    const isLastBold = Boolean(options?.highlightLast && idx === rows.length - 1);
    const p = cursor.page;
    p.drawRectangle({
      x: MARGIN,
      y: cursor.y - rowH,
      width: CONTENT_W,
      height: rowH,
      color: isLastBold ? LIGHT_BG : idx % 2 === 1 ? rgb(0.984, 0.988, 0.994) : WHITE,
      borderColor: BORDER,
      borderWidth: 0.35,
    });
    let cx = MARGIN;
    cols.forEach((c, ci) => {
      const val = clean(r[ci] ?? '');
      const cellFont = isLastBold ? cursor.fontBold : cursor.fontRegular;
      const cellColor = isLastBold ? NAVY : SLATE_TEXT;
      if (c.align === 'right') {
        const usableW = Math.max(20, c.width - 8);
        let drawSize = fSize;
        while (drawSize > 5.0 && cellFont.widthOfTextAtSize(val, drawSize) > usableW) {
          drawSize -= 0.2;
        }
        drawRight(p, val, cx + c.width - 5, cursor.y - 11, drawSize, cellFont, cellColor);
      } else {
        const maxChars = Math.max(8, Math.floor(c.width / (fSize * 0.56)));
        const clipped = val.length > maxChars ? `${val.slice(0, maxChars - 1)}~` : val;
        p.drawText(clipped, { x: cx + 5, y: cursor.y - 11, size: fSize, font: cellFont, color: cellColor });
      }
      cx += c.width;
    });
    cursor.y -= rowH;
  });

  cursor.y -= 12;
}

function drawSignatures(page: PDFPage, y: number, labels: string[], fontBold: PDFFont) {
  const sigY = Math.max(76, Math.min(y - 36, 120));
  const w = (CONTENT_W - 24 * (labels.length - 1)) / labels.length;
  labels.forEach((lbl, i) => {
    const x = MARGIN + i * (w + 24);
    page.drawLine({ start: { x, y: sigY }, end: { x: x + w, y: sigY }, thickness: 0.55, color: MUTED });
    page.drawText(clean(lbl), { x, y: sigY - 11, size: 7.2, font: fontBold, color: SLATE_TEXT });
  });
}

function drawFooter(pdfDoc: PDFDocument, fontRegular: PDFFont, label: string) {
  const pages = pdfDoc.getPages();
  pages.forEach((p, idx) => {
    p.drawLine({ start: { x: MARGIN, y: 34 }, end: { x: PAGE_W - MARGIN, y: 34 }, thickness: 0.4, color: BORDER });
    p.drawText(clean(label), { x: MARGIN, y: 22, size: 6.9, font: fontRegular, color: MUTED });
    drawRight(p, `Page ${idx + 1} of ${pages.length}`, PAGE_W - MARGIN, 22, 6.9, fontRegular, MUTED);
  });
}

function drawAgeingStrip(cursor: PdfCursor, title: string, ageing: AgeingBuckets) {
  cursor.ensureSpace(64);
  cursor.page.drawText(clean(title).toUpperCase(), {
    x: MARGIN,
    y: cursor.y,
    size: 7.5,
    font: cursor.fontBold,
    color: NAVY,
  });
  cursor.y -= 8;
  const cols: Array<[string, number]> = [
    [AGEING_BUCKET_LABELS.not_due, ageing.not_due],
    [AGEING_BUCKET_LABELS['1_30'], ageing['1_30']],
    [AGEING_BUCKET_LABELS['31_60'], ageing['31_60']],
    [AGEING_BUCKET_LABELS['61_90'], ageing['61_90']],
    [AGEING_BUCKET_LABELS['90_plus'], ageing['90_plus']],
    ['Total Due', ageing.total],
  ];
  const boxW = CONTENT_W / cols.length;
  cols.forEach(([lbl, val], i) => {
    const x = MARGIN + i * boxW;
    const isTotal = i === cols.length - 1;
    cursor.page.drawRectangle({
      x,
      y: cursor.y - 34,
      width: boxW,
      height: 34,
      color: isTotal ? NAVY : LIGHT_BG,
      borderColor: BORDER,
      borderWidth: 0.5,
    });
    cursor.page.drawText(clean(lbl), {
      x: x + 5,
      y: cursor.y - 12,
      size: 6.2,
      font: cursor.fontRegular,
      color: isTotal ? rgb(0.84, 0.89, 0.96) : MUTED,
    });
    cursor.page.drawText(pdfINR(val), {
      x: x + 5,
      y: cursor.y - 25,
      size: 6.9,
      font: cursor.fontBold,
      color: isTotal ? WHITE : SLATE_TEXT,
    });
  });
  cursor.y -= 48;
}

function drawKpiRow(cursor: PdfCursor, items: Array<[string, string]>) {
  cursor.ensureSpace(50);
  const gap = 8;
  const w = (CONTENT_W - gap * (items.length - 1)) / items.length;
  items.forEach(([lbl, val], i) => {
    const x = MARGIN + i * (w + gap);
    cursor.page.drawRectangle({
      x,
      y: cursor.y - 40,
      width: w,
      height: 40,
      color: LIGHT_BG,
      borderColor: BORDER,
      borderWidth: 0.55,
    });
    cursor.page.drawText(clean(lbl), { x: x + 7, y: cursor.y - 13, size: 6.4, font: cursor.fontRegular, color: MUTED });
    cursor.page.drawText(clean(val), { x: x + 7, y: cursor.y - 28, size: 9.2, font: cursor.fontBold, color: NAVY });
  });
  cursor.y -= 52;
}

// ============================================================
// 1. CUSTOMER PAYMENT RECEIPT PDF (Distinct — NOT a Tax Invoice)
// ============================================================
export async function generateCustomerReceiptPdf(
  receipt: ReceiptRecord,
  businessFallback?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);
  const biz = receipt.businessSnapshot?.legalName ? receipt.businessSnapshot : businessFallback;

  let y = drawHeader({
    page,
    title: 'PAYMENT RECEIPT',
    docNumber: receipt.receiptNumber,
    subtitle: `Date: ${formatDateIN(receipt.receiptDate, 'DD MMM YYYY')}`,
    business: biz,
    headerColor: receipt.status === 'reversed' ? SLATE_HDR : NAVY,
    fontRegular,
    fontBold,
  });

  y = drawBanner(
    page,
    y,
    receipt.status === 'reversed'
      ? `REVERSED RECEIPT - REASON: ${receipt.reversalReason || 'Reversed with audit trail'} (NOT A TAX INVOICE)`
      : 'CUSTOMER PAYMENT RECEIPT - ACKNOWLEDGEMENT OF PAYMENT ONLY (NOT A TAX INVOICE)',
    receipt.status === 'reversed' ? 'amber' : 'green',
    fontBold
  );

  y = drawKVSection({
    page,
    y,
    title: 'Receipt & Customer Details',
    pairs: [
      ['Received From', receipt.customerNameSnapshot],
      ['Customer GSTIN', receipt.customerGstinSnapshot || 'Unregistered / Not Entered'],
      ['Receipt Number', receipt.receiptNumber],
      ['Receipt Date', formatDateIN(receipt.receiptDate, 'DD MMM YYYY')],
      ['Payment Mode', PAYMENT_MODE_LABELS[receipt.mode] ?? receipt.mode],
      ['Bank / UPI / Cheque Ref', receipt.referenceNumber || '-'],
      ['Payment Voucher Ref', receipt.paymentRefNumber || '-'],
      ['Status', (receipt.status ?? 'issued').toUpperCase()],
    ],
    columns: 2,
    fontRegular,
    fontBold,
  });

  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, 'PAYMENT RECEIPT', biz);
  drawKpiRow(cursor, [
    ['Total Received', pdfINR(receipt.amount)],
    ['Allocated to Invoices', pdfINR(receipt.allocatedAmount ?? 0)],
    ['Unallocated Advance', pdfINR(receipt.unallocatedAdvanceAmount ?? 0)],
  ]);

  cursor.ensureSpace(34);
  cursor.page.drawRectangle({
    x: MARGIN,
    y: cursor.y - 26,
    width: CONTENT_W,
    height: 26,
    color: LIGHT_BG,
    borderColor: BORDER,
    borderWidth: 0.5,
  });
  cursor.page.drawText('Amount in Words:', { x: MARGIN + 8, y: cursor.y - 10, size: 6.5, font: fontRegular, color: MUTED });
  cursor.page.drawText(clean(receipt.amountInWords || amountToWordsINR(receipt.amount)).slice(0, 96), {
    x: MARGIN + 8,
    y: cursor.y - 20,
    size: 7.8,
    font: fontBold,
    color: NAVY,
  });
  cursor.y -= 38;

  const allocRows = (receipt.allocations ?? []).map((a, idx) => [
    String(idx + 1),
    a.invoiceNumber,
    (a.targetType || 'sales_invoice').replace(/_/g, ' ').toUpperCase(),
    pdfINR(a.allocatedAmount),
  ]);
  drawTable(
    cursor,
    'Invoice-Wise Allocation Breakdown',
    [
      { label: '#', width: 32 },
      { label: 'Document Number', width: 220 },
      { label: 'Target Type', width: 145 },
      { label: 'Allocated Amount', width: CONTENT_W - 397, align: 'right' },
    ],
    allocRows
  );

  if (receipt.notes) {
    cursor.ensureSpace(28);
    cursor.page.drawText('Notes:', { x: MARGIN, y: cursor.y, size: 7.4, font: fontBold, color: NAVY });
    cursor.y -= 10;
    for (const ln of wrapText(receipt.notes, fontRegular, 7.4, CONTENT_W)) {
      cursor.page.drawText(ln, { x: MARGIN, y: cursor.y, size: 7.4, font: fontRegular, color: MUTED });
      cursor.y -= 9.5;
    }
  }

  drawSignatures(cursor.page, cursor.y, ['Customer Acknowledgement', 'For ' + (biz?.legalName || 'STONELEDGER')], fontBold);
  drawFooter(pdfDoc, fontRegular, 'PAYMENT RECEIPT (NOT A TAX INVOICE) | Generated offline by STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 2. SUPPLIER / TRANSPORTER PAYMENT VOUCHER PDF
// ============================================================
export async function generatePaymentVoucherPdf(
  payment: PaymentRecord,
  title: string,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title,
    docNumber: payment.referenceNumber,
    subtitle: `Date: ${formatDateIN(payment.paymentDate, 'DD MMM YYYY')}`,
    business,
    headerColor: payment.status === 'reversed' ? SLATE_HDR : NAVY,
    fontRegular,
    fontBold,
  });

  if (payment.status === 'reversed' || payment.status === 'cancelled') {
    y = drawBanner(
      page,
      y,
      `REVERSED VOUCHER - REASON: ${payment.reversalReason || 'Reversed with audit trail'}`,
      'amber',
      fontBold
    );
  } else {
    y = drawBanner(page, y, 'INTERNAL PAYMENT VOUCHER - NOT A TAX INVOICE', 'amber', fontBold);
  }

  y = drawKVSection({
    page,
    y,
    title: 'Payment Details',
    pairs: [
      ['Voucher Number', payment.referenceNumber],
      ['Payment Date', formatDateIN(payment.paymentDate, 'DD MMM YYYY')],
      ['Payment Type', PAYMENT_TYPE_LABELS[payment.paymentType ?? ''] ?? payment.direction.replace(/_/g, ' ')],
      ['Paid To / Party', payment.partyNameSnapshot],
      ['Mode', PAYMENT_MODE_LABELS[payment.mode] ?? payment.mode],
      ['Bank / UPI / Cheque Ref', payment.bankOrUpiRef || payment.chequeNumber || '-'],
      ['Bank Account Note', payment.bankAccountDescription || '-'],
      ['Status', (payment.status ?? 'posted').toUpperCase()],
    ],
    columns: 2,
    fontRegular,
    fontBold,
  });

  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, title, business);
  drawKpiRow(cursor, [
    ['Total Paid', pdfINR(payment.amount)],
    ['Allocated', pdfINR(payment.allocatedAmount ?? 0)],
    ['Unallocated Advance', pdfINR(payment.unallocatedAmount ?? 0)],
  ]);

  cursor.ensureSpace(32);
  cursor.page.drawText(clean(`Amount in Words: ${amountToWordsINR(payment.amount)}`), {
    x: MARGIN,
    y: cursor.y,
    size: 7.7,
    font: fontBold,
    color: NAVY,
  });
  cursor.y -= 18;

  const allocRows = (payment.allocations ?? []).map((a, idx) => [
    String(idx + 1),
    a.invoiceNumber,
    (a.targetType || '').replace(/_/g, ' ').toUpperCase(),
    pdfINR(a.allocatedAmount),
  ]);
  drawTable(
    cursor,
    'Settlement Allocation Breakdown',
    [
      { label: '#', width: 32 },
      { label: 'Document / Voucher', width: 220 },
      { label: 'Type', width: 145 },
      { label: 'Allocated Amount', width: CONTENT_W - 397, align: 'right' },
    ],
    allocRows
  );

  drawSignatures(cursor.page, cursor.y, ['Prepared By', 'Receiver Signature', 'Authorized Signatory'], fontBold);
  drawFooter(pdfDoc, fontRegular, `${title} | NOT A TAX INVOICE | STONELEDGER ERP`);
  return pdfDoc.save();
}

// ============================================================
// 3. EXPENSE VOUCHER PDF
// ============================================================
export async function generateExpenseVoucherPdf(
  expense: ExpenseRecord,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title: 'EXPENSE VOUCHER',
    docNumber: expense.expenseNumber,
    subtitle: `Date: ${formatDateIN(expense.expenseDate, 'DD MMM YYYY')}`,
    business,
    headerColor: expense.status === 'cancelled' ? SLATE_HDR : NAVY,
    fontRegular,
    fontBold,
  });

  if (expense.status === 'cancelled') {
    y = drawBanner(page, y, `CANCELLED EXPENSE - ${expense.cancellationReason || ''}`, 'amber', fontBold);
  } else {
    y = drawBanner(page, y, 'MANAGEMENT EXPENSE VOUCHER - NOT A TAX INVOICE', 'amber', fontBold);
  }

  y = drawKVSection({
    page,
    y,
    title: 'Expense Metadata',
    pairs: [
      ['Voucher Number', expense.expenseNumber],
      ['Expense Date', formatDateIN(expense.expenseDate, 'DD MMM YYYY')],
      ['Category', expense.categoryLabel || expense.category],
      ['Paid To / Vendor', expense.paidTo],
      ['Payment Mode', PAYMENT_MODE_LABELS[expense.paymentMode] ?? expense.paymentMode],
      ['Payment Status', (expense.paymentStatus ?? 'paid').toUpperCase()],
      ['Vendor Bill Ref', expense.referenceNumber || '-'],
      ['Linked Trip / Order', [expense.linkedTripNumber, expense.linkedSalesOrderNumber, expense.linkedPurchaseOrderNumber].filter(Boolean).join(' | ') || '-'],
    ],
    columns: 2,
    fontRegular,
    fontBold,
  });

  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, 'EXPENSE VOUCHER', business);
  drawTable(
    cursor,
    'Amount & GST Breakdown',
    [
      { label: 'Description', width: 340 },
      { label: 'Amount', width: CONTENT_W - 340, align: 'right' },
    ],
    [
      [expense.description || 'Operating expense', pdfINR(expense.amountBeforeGst ?? expense.amount)],
      [`GST Recorded (${(expense.gstTreatment ?? 'none').replace(/_/g, ' ')}${expense.gstRatePercent ? ` @ ${expense.gstRatePercent}%` : ''})`, pdfINR(expense.gstAmount ?? 0)],
      ['Total Expense Amount', pdfINR(expense.amount)],
      ['Amount Paid', pdfINR(expense.paidAmount ?? expense.amount)],
      ['Balance Payable', pdfINR(expense.balanceDue ?? 0)],
    ],
    { highlightLast: true }
  );

  drawSignatures(cursor.page, cursor.y, ['Claimed / Paid By', 'Approved By', 'Receiver Signature'], fontBold);
  drawFooter(pdfDoc, fontRegular, 'EXPENSE VOUCHER | Generated offline by STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 4. PARTY LEDGER STATEMENT PDF (Customer & Supplier)
// ============================================================
export async function generatePartyLedgerPdf(
  ledger: PartyLedgerResult,
  periodLabel: string,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);
  const title = ledger.partyType === 'customer' ? 'CUSTOMER ACCOUNT STATEMENT' : 'SUPPLIER ACCOUNT STATEMENT';

  let y = drawHeader({
    page,
    title,
    docNumber: periodLabel,
    subtitle: 'MANAGEMENT STATEMENT',
    business,
    fontRegular,
    fontBold,
  });

  y = drawBanner(page, y, 'ACCOUNT STATEMENT - FOR RECONCILIATION ONLY (NOT A TAX INVOICE)', 'amber', fontBold);

  y = drawKVSection({
    page,
    y,
    title: ledger.partyType === 'customer' ? 'Customer Details' : 'Supplier / Factory Details',
    pairs: [
      ['Party Name', ledger.partyName],
      ['GSTIN', ledger.partyGstin || 'Unregistered / Not Entered'],
      ['Opening Balance', `${pdfINR(ledger.openingBalanceAmount)} ${ledger.openingBalanceSide}`],
      ['Closing Balance', `${pdfINR(ledger.closingBalance)} ${ledger.closingSide}`],
      ['Net Outstanding', pdfINR(ledger.netOutstanding)],
      ['Unallocated Advance', pdfINR(ledger.unallocatedAdvance)],
    ],
    columns: 2,
    fontRegular,
    fontBold,
  });

  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, title, business);
  drawAgeingStrip(cursor, 'Invoice Ageing Summary', ledger.ageing);

  const ledgerRows = ledger.entries.map((e) => [
    formatDateIN(e.date, 'DD MMM YYYY'),
    e.documentLabel,
    e.reference,
    e.description,
    e.debit > 0 ? pdfINR(e.debit) : '-',
    e.credit > 0 ? pdfINR(e.credit) : '-',
    `${pdfINR(e.runningBalance)} ${e.balanceSide}`,
  ]);

  drawTable(
    cursor,
    'Chronological Account Ledger',
    [
      { label: 'Date', width: 54 },
      { label: 'Type', width: 68 },
      { label: 'Reference', width: 88 },
      { label: 'Description', width: 118 },
      { label: 'Debit', width: 62, align: 'right' },
      { label: 'Credit', width: 62, align: 'right' },
      { label: 'Balance', width: CONTENT_W - 452, align: 'right' },
    ],
    ledgerRows,
    { fontSize: 6.4 }
  );

  drawFooter(pdfDoc, fontRegular, `${title} | MANAGEMENT REPORT | Generated offline by STONELEDGER ERP`);
  return pdfDoc.save();
}

// ============================================================
// 5. ADVANCE STATEMENT PDF
// ============================================================
export async function generateAdvanceStatementPdf(
  advances: AdvanceRecord[],
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title: 'ADVANCE STATEMENT',
    docNumber: `As of ${formatDateIN(new Date().toISOString().slice(0, 10), 'DD MMM YYYY')}`,
    business,
    fontRegular,
    fontBold,
  });
  y = drawBanner(page, y, 'MANAGEMENT REPORT - PARTY ADVANCES & UNADJUSTED BALANCES', 'amber', fontBold);
  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, 'ADVANCE STATEMENT', business);

  const rows = advances.map((a) => [
    a.advanceNumber,
    formatDateIN(a.advanceDate, 'DD MMM YYYY'),
    a.partyType.toUpperCase(),
    a.partyNameSnapshot,
    pdfINR(a.originalAmount),
    pdfINR(a.adjustedAmount),
    pdfINR(a.availableBalance),
    a.status.replace(/_/g, ' '),
  ]);
  drawTable(
    cursor,
    'Advance Register',
    [
      { label: 'Advance No', width: 78 },
      { label: 'Date', width: 52 },
      { label: 'Type', width: 56 },
      { label: 'Party', width: 102 },
      { label: 'Original', width: 62, align: 'right' },
      { label: 'Adjusted', width: 62, align: 'right' },
      { label: 'Balance', width: 62, align: 'right' },
      { label: 'Status', width: CONTENT_W - 474 },
    ],
    rows,
    { fontSize: 6.4 }
  );

  drawFooter(pdfDoc, fontRegular, 'ADVANCE STATEMENT | MANAGEMENT REPORT | STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 6. OUTSTANDING REPORT PDF (Customer / Supplier / Transporter)
// ============================================================
export async function generateOutstandingReportPdf(
  title: string,
  rows: Array<{ name: string; docCount: number; totalValue: number; settled: number; balanceDue: number }>,
  ageing: AgeingBuckets | null,
  asOfDate: string,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title,
    docNumber: `As of ${formatDateIN(asOfDate, 'DD MMM YYYY')}`,
    subtitle: 'MANAGEMENT REPORT',
    business,
    fontRegular,
    fontBold,
  });
  y = drawBanner(page, y, 'MANAGEMENT REPORT - OUTSTANDING BALANCES & AGEING', 'amber', fontBold);
  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, title, business);

  if (ageing) {
    drawAgeingStrip(cursor, 'Ageing Breakdown', ageing);
  }

  const totalBal = rows.reduce((s, r) => s + r.balanceDue, 0);
  const tableRows = rows.map((r) => [
    r.name,
    String(r.docCount),
    pdfINR(r.totalValue),
    pdfINR(r.settled),
    pdfINR(r.balanceDue),
  ]);
  if (rows.length > 0) {
    tableRows.push([
      'TOTAL',
      String(rows.reduce((s, r) => s + r.docCount, 0)),
      pdfINR(rows.reduce((s, r) => s + r.totalValue, 0)),
      pdfINR(rows.reduce((s, r) => s + r.settled, 0)),
      pdfINR(totalBal),
    ]);
  }
  drawTable(
    cursor,
    'Party-Wise Outstanding Balances',
    [
      { label: 'Party / Transporter', width: 205 },
      { label: 'Docs', width: 42, align: 'right' },
      { label: 'Total Value', width: 92, align: 'right' },
      { label: 'Settled', width: 92, align: 'right' },
      { label: 'Balance Due', width: CONTENT_W - 431, align: 'right' },
    ],
    tableRows,
    { highlightLast: rows.length > 0 }
  );

  drawFooter(pdfDoc, fontRegular, `${title} | MANAGEMENT REPORT | STONELEDGER ERP`);
  return pdfDoc.save();
}

// ============================================================
// 7. SALES REPORT PDF
// ============================================================
export async function generateSalesReportPdf(
  report: FinancialReportResult,
  periodLabel: string,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({ page, title: 'SALES REPORT', docNumber: periodLabel, subtitle: 'MANAGEMENT REPORT', business, fontRegular, fontBold });
  y = drawBanner(page, y, 'FINALIZED TAX INVOICES & POSTED NOTES ONLY (EXCL. DRAFTS, PROFORMAS & CANCELLED)', 'amber', fontBold);
  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, 'SALES REPORT', business);

  drawKpiRow(cursor, [
    ['Invoices', String(report.sales.invoiceCount)],
    ['Sales Taxable (Ex-GST)', pdfINR(report.sales.taxableValue)],
    ['GST Collected', pdfINR(report.sales.gstCollected)],
    ['Net Sales (Ex-GST)', pdfINR(report.sales.netSalesTaxable)],
  ]);

  drawTable(
    cursor,
    'Sales by Customer',
    [
      { label: 'Customer', width: 240 },
      { label: 'Invoices', width: 55, align: 'right' },
      { label: 'Taxable Value', width: 112, align: 'right' },
      { label: 'Gross Value', width: CONTENT_W - 407, align: 'right' },
    ],
    report.sales.byCustomer.map((c) => [c.name, String(c.count), pdfINR(c.taxableValue), pdfINR(c.grossValue)])
  );

  drawTable(
    cursor,
    'Sales by Product',
    [
      { label: 'Product', width: 225 },
      { label: 'HSN', width: 70 },
      { label: 'Quantity', width: 100, align: 'right' },
      { label: 'Taxable Value', width: CONTENT_W - 395, align: 'right' },
    ],
    report.sales.byProduct.map((p) => [p.productName, p.hsnCode || '-', `${p.quantity} ${p.unit}`, pdfINR(p.taxableValue)])
  );

  drawFooter(pdfDoc, fontRegular, 'SALES REPORT | MANAGEMENT REPORT | STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 8. PURCHASE REPORT PDF
// ============================================================
export async function generatePurchaseReportPdf(
  report: FinancialReportResult,
  periodLabel: string,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({ page, title: 'PURCHASE REPORT', docNumber: periodLabel, subtitle: 'MANAGEMENT REPORT', business, fontRegular, fontBold });
  y = drawBanner(page, y, 'FINALIZED SUPPLIER PURCHASE INVOICES VS PURCHASE ORDERS (EXCL. CANCELLED)', 'amber', fontBold);
  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, 'PURCHASE REPORT', business);

  drawKpiRow(cursor, [
    ['Supplier Bills', String(report.purchases.invoiceCount)],
    ['Purchases (Ex-GST)', pdfINR(report.purchases.taxableValue)],
    ['GST Recorded', pdfINR(report.purchases.gstRecorded)],
    ['PO vs Inv Diff', pdfINR(report.purchases.poVsInvoiceDiff)],
  ]);

  drawTable(
    cursor,
    'Purchases by Supplier / Factory',
    [
      { label: 'Supplier', width: 240 },
      { label: 'Bills', width: 55, align: 'right' },
      { label: 'Taxable Value', width: 112, align: 'right' },
      { label: 'Gross Value', width: CONTENT_W - 407, align: 'right' },
    ],
    report.purchases.bySupplier.map((s) => [s.name, String(s.count), pdfINR(s.taxableValue), pdfINR(s.grossValue)])
  );

  drawFooter(pdfDoc, fontRegular, 'PURCHASE REPORT | MANAGEMENT REPORT | STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 9. EXPENSE REPORT PDF
// ============================================================
export async function generateExpenseReportPdf(
  report: FinancialReportResult,
  periodLabel: string,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({ page, title: 'EXPENSE REPORT', docNumber: periodLabel, subtitle: 'MANAGEMENT REPORT', business, fontRegular, fontBold });
  y = drawBanner(page, y, 'UNIFIED EXPENSES (INCLUDES BUNDLE 5 LORRY HIRES ONCE - NO DOUBLE-COUNTING)', 'amber', fontBold);
  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, 'EXPENSE REPORT', business);

  drawKpiRow(cursor, [
    ['Before GST', pdfINR(report.expenses.totalBeforeGst)],
    ['GST Recorded', pdfINR(report.expenses.totalGst)],
    ['Paid', pdfINR(report.expenses.paidTotal)],
    ['Unpaid', pdfINR(report.expenses.unpaidTotal)],
  ]);

  drawTable(
    cursor,
    'Expenses by Category',
    [
      { label: 'Category', width: 280 },
      { label: 'Entries', width: 65, align: 'right' },
      { label: 'Total Amount', width: CONTENT_W - 345, align: 'right' },
    ],
    report.expenses.byCategory.map((c) => [c.label, String(c.count), pdfINR(c.amount)])
  );

  drawTable(
    cursor,
    'Expense Entries Detail',
    [
      { label: 'Date', width: 56 },
      { label: 'Voucher', width: 84 },
      { label: 'Category', width: 82 },
      { label: 'Source', width: 68 },
      { label: 'Paid To', width: 95 },
      { label: 'Before GST', width: 68, align: 'right' },
      { label: 'Total', width: CONTENT_W - 453, align: 'right' },
    ],
    report.expenses.unifiedRows.map((r) => [
      formatDateIN(r.date, 'DD MMM YYYY'),
      r.expenseNumber,
      r.categoryLabel,
      r.sourceLabel,
      r.paidTo,
      pdfINR(r.amountBeforeGst),
      pdfINR(r.totalAmount),
    ]),
    { fontSize: 6.2 }
  );

  drawFooter(pdfDoc, fontRegular, 'EXPENSE REPORT | MANAGEMENT REPORT | STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 10. MANAGEMENT PROFIT & LOSS PDF
// ============================================================
export async function generateProfitAndLossPdf(
  report: FinancialReportResult,
  periodLabel: string,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({ page, title: 'MANAGEMENT P&L SUMMARY', docNumber: periodLabel, subtitle: 'NOT AN AUDITED STATEMENT', business, fontRegular, fontBold });
  y = drawBanner(page, y, 'MANAGEMENT REPORT - NOT AN AUDITED FINANCIAL STATEMENT. GST EXCLUDED FROM MARGIN.', 'amber', fontBold);
  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, 'MANAGEMENT P&L', business);

  const pl = report.profitAndLoss;
  drawTable(
    cursor,
    'Operating Margin Breakdown by Transaction Model (Excl. GST)',
    [
      { label: 'Component', width: 350 },
      { label: 'Amount (Excl. GST)', width: CONTENT_W - 350, align: 'right' },
    ],
    [
      ['A. Purchase & Resale Revenue', pdfINR(pl.resaleRevenueExGst)],
      ['A. Purchase & Resale Purchase Cost', `- ${pdfINR(pl.resalePurchaseCostExGst)}`],
      ['B. Commission / Agency Income (Goods Value Excluded)', pdfINR(pl.commissionIncomeExGst)],
      ['C. Bill-to / Ship-to Revenue', pdfINR(pl.billToShipToRevenueExGst)],
      ['C. Bill-to / Ship-to Purchase Cost', `- ${pdfINR(pl.billToShipToCostExGst)}`],
      ['Freight & Transport Expenses (Ex-GST)', `- ${pdfINR(pl.freightExpensesExGst)}`],
      ['Other Operating Expenses (Ex-GST)', `- ${pdfINR(pl.otherExpensesExGst)}`],
      ['ESTIMATED OPERATING MARGIN (Accrual Basis, Ex-GST)', pdfINR(pl.estimatedOperatingMargin)],
      ['REALIZED OPERATING MARGIN (Collection-Weighted)', pdfINR(pl.realizedOperatingMargin)],
    ],
    { highlightLast: true }
  );

  drawTable(
    cursor,
    'Separate Statutory GST Tracking (Excluded From Margin Above)',
    [
      { label: 'GST Component', width: 350 },
      { label: 'Amount', width: CONTENT_W - 350, align: 'right' },
    ],
    [
      ['Output GST Collected on Finalized Sales', pdfINR(pl.gstCollected)],
      ['Recorded GST on Purchases & Expenses (ITC Unverified)', pdfINR(pl.gstRecordedOnPurchasesAndExpenses)],
      ['Collection Realization Ratio', `${(pl.collectionRealizationRatio * 100).toFixed(1)}%`],
    ]
  );

  drawFooter(pdfDoc, fontRegular, 'MANAGEMENT REPORT - NOT AN AUDITED FINANCIAL STATEMENT | STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 11. GST SUMMARY PDF
// ============================================================
export async function generateGstSummaryPdf(
  report: FinancialReportResult,
  periodLabel: string,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({ page, title: 'GST SUMMARY REPORT', docNumber: periodLabel, subtitle: 'NOT AN OFFICIAL GSTR RETURN', business, fontRegular, fontBold });
  y = drawBanner(page, y, 'MANAGEMENT SUMMARY ONLY - NOT AN OFFICIAL GSTR RETURN. VERIFY ITC ON GST PORTAL.', 'amber', fontBold);
  const cursor = new PdfCursor(pdfDoc, page, y, fontRegular, fontBold, 'GST SUMMARY', business);

  const g = report.gstSummary;
  drawTable(
    cursor,
    'Output GST Summary (Finalized Sales Invoices)',
    [
      { label: 'Rate', width: 58 },
      { label: 'Taxable Value', width: 118, align: 'right' },
      { label: 'CGST', width: 85, align: 'right' },
      { label: 'SGST', width: 85, align: 'right' },
      { label: 'IGST', width: 85, align: 'right' },
      { label: 'Total GST', width: CONTENT_W - 431, align: 'right' },
    ],
    g.salesByRate.map((r) => [
      `${r.ratePercent}%`,
      pdfINR(r.taxableValue),
      pdfINR(r.cgst),
      pdfINR(r.sgst),
      pdfINR(r.igst),
      pdfINR(r.totalGst),
    ])
  );

  drawTable(
    cursor,
    'Input GST Recorded (Purchases & Expenses — Verify ITC Eligibility Externally)',
    [
      { label: 'Description', width: 340 },
      { label: 'Amount', width: CONTENT_W - 340, align: 'right' },
    ],
    [
      ['Output GST (Before Credit/Debit Notes)', pdfINR(g.outputTotal)],
      ['Net Credit/Debit Note GST Adjustment', pdfINR(g.noteAdjustmentCgst + g.noteAdjustmentSgst + g.noteAdjustmentIgst)],
      ['Net Output GST', pdfINR(g.netOutputGst)],
      ['Recorded Input GST on Supplier Invoices (CGST + SGST + IGST)', pdfINR(g.inputCgst + g.inputSgst + g.inputIgst)],
      ['Expense GST Marked ITC Eligible (User Tagged)', pdfINR(g.expenseGstEligible)],
      ['Expense GST Pending Verification (Unverified)', pdfINR(g.expenseGstUnverified)],
      ['Indicative Net GST Comparison (Output - Recorded Input)', pdfINR(g.netGstComparison)],
    ],
    { highlightLast: true }
  );

  drawFooter(pdfDoc, fontRegular, 'NOT AN OFFICIAL GSTR RETURN - VERIFY WITH CA / GST PORTAL | STONELEDGER ERP');
  return pdfDoc.save();
}
