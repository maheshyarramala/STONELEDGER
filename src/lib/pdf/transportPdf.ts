import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import QRCode from 'qrcode';
import { formatDateIN } from '@/src/lib/format';
import { TRIP_STATUS_LABELS } from '@/src/lib/transport';
import type {
  AddressBlock,
  BusinessProfile,
  BusinessSnapshot,
  DeliveryChallan,
  EwayBillRecord,
  LorryHireRecord,
  Trip,
  Weighment,
} from '@/src/db/types';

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

function clean(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/→/g, '->')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function fmtNum(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return safe.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function pdfINR(amount: number): string {
  return `Rs. ${fmtNum(amount)}`;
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

function formatAddr(addr?: AddressBlock): string[] {
  if (!addr) return [];
  return [
    [addr.line1, addr.line2].filter(Boolean).join(', '),
    [addr.city, addr.district].filter(Boolean).join(', '),
    [addr.state ? `${addr.state}${addr.stateCode ? ` (${addr.stateCode})` : ''}` : '', addr.pinCode ? `PIN ${addr.pinCode}` : '']
      .filter(Boolean)
      .join(' - '),
  ]
    .filter(Boolean)
    .map(clean);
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
  const titleText = clean(params.title).toUpperCase();
  const docNumText = clean(params.docNumber);
  const subText = clean(params.subtitle);

  // Measure right block width so left business name never overlaps title
  let titleSize = 11.5;
  while (titleSize > 9.0 && fontBold.widthOfTextAtSize(titleText, titleSize) > 235) {
    titleSize -= 0.5;
  }
  const rightW = Math.max(
    fontBold.widthOfTextAtSize(titleText, titleSize),
    fontBold.widthOfTextAtSize(docNumText, 8.8),
    subText ? fontRegular.widthOfTextAtSize(subText, 7.5) : 0
  );
  const maxLeftW = Math.max(180, CONTENT_W - rightW - 22);

  const bizName = clean(params.business?.legalName || params.business?.tradeName || 'STONELEDGER ERP');
  const bizLines = wrapText(bizName, fontBold, 12.2, maxLeftW).slice(0, 2);
  const headerH = bizLines.length > 1 ? 80 : 72;

  page.drawRectangle({
    x: 0,
    y: PAGE_H - headerH,
    width: PAGE_W,
    height: headerH,
    color: params.headerColor ?? NAVY,
  });

  let leftY = PAGE_H - (bizLines.length > 1 ? 26 : 30);
  for (const line of bizLines) {
    page.drawText(line, {
      x: MARGIN,
      y: leftY,
      size: 12.2,
      font: fontBold,
      color: WHITE,
    });
    leftY -= 14;
  }

  const subBiz = [
    params.business?.gstin ? `GSTIN: ${params.business.gstin}` : '',
    params.business?.mobile ? `Ph: ${params.business.mobile}` : '',
  ]
    .filter(Boolean)
    .join('  |  ');
  if (subBiz) {
    const subBizLines = wrapText(subBiz, fontRegular, 7.8, maxLeftW).slice(0, 1);
    page.drawText(subBizLines[0] || '', {
      x: MARGIN,
      y: PAGE_H - headerH + 16,
      size: 7.8,
      font: fontRegular,
      color: rgb(0.86, 0.91, 0.98),
    });
  }

  drawRight(page, titleText, PAGE_W - MARGIN, PAGE_H - 28, titleSize, fontBold, WHITE);
  drawRight(page, docNumText, PAGE_W - MARGIN, PAGE_H - 44, 8.8, fontBold, rgb(0.92, 0.95, 1));
  if (subText) {
    drawRight(page, subText, PAGE_W - MARGIN, PAGE_H - 57, 7.5, fontRegular, rgb(0.84, 0.89, 0.96));
  }
  return PAGE_H - headerH - 16;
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
  const lines = wrapText(text, fontBold, 7.6, CONTENT_W - 18);
  const h = Math.max(22, 10 + lines.length * 10.5);
  page.drawRectangle({
    x: MARGIN,
    y: y - h + 2,
    width: CONTENT_W,
    height: h,
    color: bg,
    borderColor: bd,
    borderWidth: 0.85,
  });
  let ty = y - 10;
  for (const ln of lines) {
    page.drawText(ln, {
      x: MARGIN + 9,
      y: ty,
      size: 7.6,
      font: fontBold,
      color: tx,
    });
    ty -= 10.5;
  }
  return y - h - 10;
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

  const colW = (CONTENT_W - 16) / cols;
  const maxValW = colW - 12;

  // Group into rows and compute dynamic height per row so values never truncate
  const rowCount = Math.ceil(filtered.length / cols);
  const rowData: Array<{ cells: Array<{ k: string; lines: string[] }>; height: number }> = [];
  let totalRowsH = 0;
  for (let r = 0; r < rowCount; r++) {
    const cells: Array<{ k: string; lines: string[] }> = [];
    let maxLines = 1;
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      if (idx >= filtered.length) continue;
      const [k, v] = filtered[idx];
      const lines = wrapText(v, fontBold, 7.9, maxValW);
      maxLines = Math.max(maxLines, Math.max(1, lines.length));
      cells.push({ k, lines: lines.length ? lines : ['-'] });
    }
    const height = 11 + maxLines * 9.8 + 4;
    rowData.push({ cells, height });
    totalRowsH += height;
  }

  const boxH = 22 + totalRowsH;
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
    size: 7.5,
    font: fontBold,
    color: NAVY,
  });
  page.drawLine({
    start: { x: MARGIN + 8, y: params.y - 17 },
    end: { x: PAGE_W - MARGIN - 8, y: params.y - 17 },
    thickness: 0.35,
    color: BORDER,
  });

  let curY = params.y - 26;
  for (const row of rowData) {
    row.cells.forEach((cell, c) => {
      const x = MARGIN + 8 + c * colW;
      page.drawText(clean(cell.k), { x, y: curY, size: 6.7, font: fontRegular, color: MUTED });
      let vy = curY - 9.5;
      for (const ln of cell.lines) {
        page.drawText(ln, { x, y: vy, size: 7.9, font: fontBold, color: SLATE_TEXT });
        vy -= 9.8;
      }
    });
    curY -= row.height;
  }
  return params.y - boxH - 12;
}

function drawSignatures(page: PDFPage, y: number, labels: string[], fontBold: PDFFont) {
  const sigY = Math.max(58, Math.min(y - 44, 110));
  const w = (CONTENT_W - 24 * (labels.length - 1)) / labels.length;
  labels.forEach((lbl, i) => {
    const x = MARGIN + i * (w + 24);
    page.drawLine({ start: { x, y: sigY }, end: { x: x + w, y: sigY }, thickness: 0.55, color: MUTED });
    page.drawText(clean(lbl), { x, y: sigY - 12, size: 7.4, font: fontBold, color: SLATE_TEXT });
  });
}

function drawFooter(pdfDoc: PDFDocument, fontRegular: PDFFont, label: string) {
  const pages = pdfDoc.getPages();
  const safeLabel = clean(label);
  pages.forEach((p, idx) => {
    p.drawLine({ start: { x: MARGIN, y: 34 }, end: { x: PAGE_W - MARGIN, y: 34 }, thickness: 0.4, color: BORDER });
    if (safeLabel) {
      p.drawText(safeLabel, { x: MARGIN, y: 22, size: 7.2, font: fontRegular, color: MUTED });
    }
    drawRight(p, `Page ${idx + 1} of ${pages.length}`, PAGE_W - MARGIN, 22, 7.2, fontRegular, MUTED);
  });
}

// ============================================================
// 1. LORRY HIRE VOUCHER PDF
// ============================================================
export async function generateLorryHireVoucherPdf(
  lh: LorryHireRecord,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title: 'LORRY HIRE VOUCHER',
    docNumber: lh.voucherNumber,
    subtitle: `Date: ${formatDateIN(lh.hireDate, 'DD MMM YYYY')}`,
    business,
    fontRegular,
    fontBold,
  });

  y = drawKVSection({
    page,
    y,
    title: 'Trip, Vehicle & Transporter Details',
    pairs: [
      ['Transporter', lh.transporterNameSnapshot],
      ['Vehicle No', lh.vehicleNumberSnapshot],
      ['Driver Name', lh.driverNameSnapshot || '-'],
      ['Driver Mobile', lh.driverMobileSnapshot || '-'],
      ['Trip Reference', lh.tripNumber || 'Not linked'],
      ['Status', lh.status.toUpperCase()],
      ['Loading Location', lh.originLocation || '-'],
      ['Delivery Location', lh.destinationLocation || '-'],
      ['Quantity', `${lh.quantity} ${lh.unit}`],
      ['Distance', lh.distanceKm ? `${lh.distanceKm} km` : '-'],
    ],
    columns: 2,
    fontRegular,
    fontBold,
  });

  // Freight Breakdown Table
  const rows: Array<[string, string, boolean]> = [
    [`Agreed Freight (${lh.freightMethod.replace(/_/g, ' ')})`, pdfINR(lh.agreedFreight), false],
    ['Loading Charges', pdfINR(lh.loadingCharges), false],
    ['Unloading Charges', pdfINR(lh.unloadingCharges), false],
    ['Waiting Charges', pdfINR(lh.waitingCharges), false],
    ['Other Expenses', pdfINR(lh.otherExpenses), false],
    ['Total Payable (Before GST)', pdfINR(lh.totalPayableBeforeTax), true],
  ];
  if (lh.freightGstApplicable && lh.freightGstTreatment !== 'none') {
    rows.push([
      `Freight GST (${lh.freightGstTreatment?.toUpperCase()} @ ${lh.freightGstRatePercent ?? 0}%)`,
      pdfINR(lh.freightGstAmount),
      false,
    ]);
  }
  rows.push(['Grand Total Payable to Transporter', pdfINR(lh.grandTotalPayable), true]);
  rows.push(['Advance Paid', `- ${pdfINR(lh.advancePaid)}`, false]);
  rows.push(['Balance Payable', pdfINR(lh.balancePayable), true]);

  page.drawText('FREIGHT & CHARGES BREAKDOWN', { x: MARGIN, y, size: 7.8, font: fontBold, color: NAVY });
  y -= 10;
  for (const [label, val, bold] of rows) {
    page.drawRectangle({
      x: MARGIN,
      y: y - 18,
      width: CONTENT_W,
      height: 18,
      color: bold ? LIGHT_BG : WHITE,
      borderColor: BORDER,
      borderWidth: 0.45,
    });
    page.drawText(clean(label), {
      x: MARGIN + 8,
      y: y - 12.5,
      size: 8.2,
      font: bold ? fontBold : fontRegular,
      color: bold ? NAVY : SLATE_TEXT,
    });
    drawRight(page, val, PAGE_W - MARGIN - 8, y - 12.5, 8.2, bold ? fontBold : fontRegular, bold ? NAVY : SLATE_TEXT);
    y -= 18;
  }

  if (lh.notes) {
    y -= 16;
    page.drawText('Notes:', { x: MARGIN, y, size: 7.6, font: fontBold, color: NAVY });
    y -= 11;
    for (const ln of wrapText(lh.notes, fontRegular, 7.6, CONTENT_W)) {
      page.drawText(ln, { x: MARGIN, y, size: 7.6, font: fontRegular, color: MUTED });
      y -= 10;
    }
  }

  drawSignatures(page, y - 30, ['Driver / Transporter Signature', 'Prepared By', 'Authorized Signatory'], fontBold);
  drawFooter(pdfDoc, fontRegular, 'LORRY HIRE VOUCHER | Generated offline by STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 2. TRIP SHEET PDF
// ============================================================
export async function generateTripSheetPdf(
  trip: Trip,
  weighments: Weighment[],
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title: 'TRANSPORT TRIP SHEET',
    docNumber: trip.tripNumber,
    subtitle: `Status: ${TRIP_STATUS_LABELS[trip.status] ?? trip.status}`,
    business,
    fontRegular,
    fontBold,
  });

  y = drawKVSection({
    page,
    y,
    title: 'Order, Parties & Route',
    pairs: [
      ['Transaction Model', trip.transactionModel.replace(/_/g, ' ').toUpperCase()],
      ['Loading Date', formatDateIN(trip.loadingDate, 'DD MMM YYYY')],
      ['Purchase Order', trip.purchaseOrderNumber || '-'],
      ['Sales Order', trip.salesOrderNumber || '-'],
      ['Supplier / Factory', trip.supplierNameSnapshot || '-'],
      ['Customer', trip.customerNameSnapshot || '-'],
      ['Loading Location', trip.loadingLocation || '-'],
      ['Delivery Location', trip.deliveryLocation || '-'],
    ],
    columns: 2,
    fontRegular,
    fontBold,
  });

  y = drawKVSection({
    page,
    y,
    title: 'Vehicle, Driver & Quantity Reconciliation',
    pairs: [
      ['Vehicle No', trip.vehicleNumberSnapshot],
      ['Transporter', trip.transporterNameSnapshot || 'Direct'],
      ['Driver', `${trip.driverNameSnapshot || '-'} ${trip.driverMobileSnapshot ? `(${trip.driverMobileSnapshot})` : ''}`],
      ['Unit', trip.unit ?? 'MT'],
      ['Expected Qty', String(trip.expectedQuantity ?? 0)],
      ['Loaded Qty', String(trip.loadedQuantity ?? trip.loadingWeightMT ?? 0)],
      ['Delivered Qty', String(trip.deliveredQuantity ?? 0)],
      ['Short / Excess', `Short: ${trip.shortQuantity ?? 0} | Excess: ${trip.excessQuantity ?? 0}`],
      ['Estimated Freight', pdfINR(trip.estimatedFreight ?? trip.freightAmount)],
      ['Actual Total Trip Exp', pdfINR(trip.totalTripExpenses)],
    ],
    columns: 2,
    fontRegular,
    fontBold,
  });

  if (weighments.length > 0) {
    page.drawText('LINKED WEIGHBRIDGE SLIPS', { x: MARGIN, y, size: 7.8, font: fontBold, color: NAVY });
    y -= 10;
    for (const w of weighments) {
      page.drawRectangle({ x: MARGIN, y: y - 20, width: CONTENT_W, height: 20, color: WHITE, borderColor: BORDER, borderWidth: 0.45 });
      const tag = w.isOfficialLoading ? ' [OFFICIAL LOAD]' : w.isOfficialDelivery ? ' [OFFICIAL DELV]' : '';
      page.drawText(
        clean(`${w.slipNumber} (${w.weighmentType ?? 'loading'})${tag} - ${w.weighbridgeName}`),
        { x: MARGIN + 6, y: y - 13, size: 7.4, font: fontBold, color: SLATE_TEXT }
      );
      drawRight(
        page,
        `G: ${w.grossWeightMT} | T: ${w.emptyWeightMT} | Net: ${w.netWeightMT} ${w.unit ?? 'MT'}`,
        PAGE_W - MARGIN - 6,
        y - 13,
        7.3,
        fontRegular,
        SLATE_TEXT
      );
      y -= 20;
    }
    y -= 10;
  }

  drawSignatures(page, y - 30, ['Loading Supervisor', 'Driver Signature', 'Delivery Acknowledgement'], fontBold);
  drawFooter(pdfDoc, fontRegular, 'TRANSPORT TRIP SHEET | Generated offline by STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 3. WEIGHBRIDGE SLIP / WEIGHT STATEMENT PDF
// ============================================================
export async function generateWeighbridgeSlipPdf(
  w: Weighment,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title: 'WEIGHBRIDGE WEIGHT STATEMENT',
    docNumber: w.slipNumber,
    subtitle: `${formatDateIN(w.weighmentDate, 'DD MMM YYYY')}${w.weighmentTime ? ` ${w.weighmentTime}` : ''}`,
    business,
    headerColor: SLATE_HDR,
    fontRegular,
    fontBold,
  });

  if (w.isEstimated) {
    y = drawBanner(page, y, 'ESTIMATED QUANTITY - NOT AN ACTUAL WEIGHBRIDGE MEASUREMENT', 'amber', fontBold);
  } else if (w.isManualNetWeight) {
    y = drawBanner(
      page,
      y,
      `MANUAL NET WEIGHT OVERRIDE - REASON: ${w.manualNetReason || 'Recorded with audit note'}`,
      'amber',
      fontBold
    );
  }

  y = drawKVSection({
    page,
    y,
    title: 'Weighment Metadata',
    pairs: [
      ['Weighbridge Name', w.weighbridgeName],
      ['Location', w.weighbridgeLocation || '-'],
      ['Vehicle Number', w.vehicleNumber],
      ['Linked Trip', w.tripNumber || '-'],
      ['Weighment Type', (w.weighmentType || 'loading').toUpperCase()],
      ['Operator', w.operatorName || '-'],
      ['First Reading', w.firstReading ? `${w.firstReading} ${w.unit ?? 'MT'}` : '-'],
      ['Second Reading', w.secondReading ? `${w.secondReading} ${w.unit ?? 'MT'}` : '-'],
    ],
    columns: 2,
    fontRegular,
    fontBold,
  });

  // Big weight cards
  const boxW = (CONTENT_W - 20) / 3;
  const metrics = [
    ['GROSS WEIGHT', `${w.grossWeightMT.toFixed(3)} ${w.unit ?? 'MT'}`],
    ['TARE (EMPTY) WEIGHT', `${w.emptyWeightMT.toFixed(3)} ${w.unit ?? 'MT'}`],
    ['NET WEIGHT (GROSS - TARE)', `${w.netWeightMT.toFixed(3)} ${w.unit ?? 'MT'}`],
  ];
  metrics.forEach(([lbl, val], idx) => {
    const x = MARGIN + idx * (boxW + 10);
    page.drawRectangle({
      x,
      y: y - 58,
      width: boxW,
      height: 58,
      color: idx === 2 ? NAVY : LIGHT_BG,
      borderColor: idx === 2 ? NAVY : BORDER,
      borderWidth: 0.75,
    });
    page.drawText(lbl, {
      x: x + 10,
      y: y - 18,
      size: 7.2,
      font: fontBold,
      color: idx === 2 ? rgb(0.84, 0.89, 0.96) : MUTED,
    });
    page.drawText(val, {
      x: x + 10,
      y: y - 40,
      size: 14,
      font: fontBold,
      color: idx === 2 ? WHITE : NAVY,
    });
  });
  y -= 78;

  if (w.notes) {
    page.drawText('Remarks:', { x: MARGIN, y, size: 7.6, font: fontBold, color: NAVY });
    y -= 11;
    for (const ln of wrapText(w.notes, fontRegular, 7.6, CONTENT_W)) {
      page.drawText(ln, { x: MARGIN, y, size: 7.6, font: fontRegular, color: MUTED });
      y -= 10;
    }
  }

  drawSignatures(page, y - 36, ['Weighbridge Operator', 'Driver Signature', 'Verified By'], fontBold);
  drawFooter(pdfDoc, fontRegular, 'WEIGHBRIDGE WEIGHT STATEMENT | Generated offline by STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 4. DELIVERY CHALLAN PDF (Distinct — NOT a Tax Invoice)
// ============================================================
export async function generateDeliveryChallanPdf(
  dc: DeliveryChallan,
  businessFallback?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  const biz = dc.businessSnapshot?.legalName ? dc.businessSnapshot : businessFallback;
  let y = drawHeader({
    page,
    title: 'DELIVERY CHALLAN',
    docNumber: dc.challanNumber,
    subtitle: 'NOT A TAX INVOICE',
    business: biz,
    headerColor: SLATE_HDR,
    fontRegular,
    fontBold,
  });

  y = drawBanner(
    page,
    y,
    'DELIVERY CHALLAN - FOR GOODS MOVEMENT ONLY. THIS DOCUMENT IS NOT A GST TAX INVOICE.',
    'amber',
    fontBold
  );

  y = drawKVSection({
    page,
    y,
    title: 'Movement & References',
    pairs: [
      ['Challan Date', formatDateIN(dc.challanDate, 'DD MMM YYYY')],
      ['Reason for Movement', dc.reasonForMovement],
      ['Sales Order', dc.salesOrderNumber || '-'],
      ['Linked Invoice', dc.salesInvoiceNumber || 'Not linked yet'],
      ['Linked Trip', dc.tripNumber || '-'],
      ['E-Way Bill Ref', dc.ewayBillRef || '-'],
      ['Vehicle No', dc.vehicleNumber],
      ['Transporter / Driver', `${dc.transporterName || '-'} / ${dc.driverName || '-'}`],
    ],
    columns: 2,
    fontRegular,
    fontBold,
  });

  // Two-column Consignor / Consignee
  const colW = (CONTENT_W - 12) / 2;
  const leftLines = [dc.consignorName, dc.consignorGstin ? `GSTIN: ${dc.consignorGstin}` : '', ...formatAddr(dc.consignorAddress)].filter(Boolean);
  const rightLines = [dc.consigneeName, dc.consigneeGstin ? `GSTIN: ${dc.consigneeGstin}` : 'Unregistered', ...formatAddr(dc.deliveryAddress)].filter(Boolean);
  const boxH = 24 + Math.max(leftLines.length, rightLines.length, 2) * 11;

  page.drawRectangle({ x: MARGIN, y: y - boxH, width: colW, height: boxH, color: LIGHT_BG, borderColor: BORDER, borderWidth: 0.6 });
  page.drawRectangle({ x: MARGIN + colW + 12, y: y - boxH, width: colW, height: boxH, color: LIGHT_BG, borderColor: BORDER, borderWidth: 0.6 });
  page.drawText('CONSIGNOR (DISPATCH FROM)', { x: MARGIN + 8, y: y - 13, size: 7.4, font: fontBold, color: NAVY });
  page.drawText('CONSIGNEE (DELIVER TO)', { x: MARGIN + colW + 20, y: y - 13, size: 7.4, font: fontBold, color: NAVY });
  leftLines.forEach((ln, i) => page.drawText(ln.slice(0, 48), { x: MARGIN + 8, y: y - 25 - i * 10.5, size: 7.8, font: i === 0 ? fontBold : fontRegular, color: SLATE_TEXT }));
  rightLines.forEach((ln, i) => page.drawText(ln.slice(0, 48), { x: MARGIN + colW + 20, y: y - 25 - i * 10.5, size: 7.8, font: i === 0 ? fontBold : fontRegular, color: SLATE_TEXT }));
  y -= boxH + 14;

  // Goods Table
  page.drawRectangle({ x: MARGIN, y: y - 20, width: CONTENT_W, height: 20, color: NAVY });
  page.drawText('#', { x: MARGIN + 6, y: y - 13, size: 7.4, font: fontBold, color: WHITE });
  page.drawText('Product Description', { x: MARGIN + 26, y: y - 13, size: 7.4, font: fontBold, color: WHITE });
  page.drawText('HSN', { x: MARGIN + 280, y: y - 13, size: 7.4, font: fontBold, color: WHITE });
  drawRight(page, 'Quantity', PAGE_W - MARGIN - 10, y - 13, 7.4, fontBold, WHITE);
  y -= 20;

  let dcPage = page;
  dc.items.forEach((it, idx) => {
    if (y - 22 < 105) {
      dcPage = pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
      dcPage.drawRectangle({ x: MARGIN, y: y - 20, width: CONTENT_W, height: 20, color: NAVY });
      dcPage.drawText('#', { x: MARGIN + 6, y: y - 13, size: 7.4, font: fontBold, color: WHITE });
      dcPage.drawText('Product Description', { x: MARGIN + 26, y: y - 13, size: 7.4, font: fontBold, color: WHITE });
      dcPage.drawText('HSN', { x: MARGIN + 280, y: y - 13, size: 7.4, font: fontBold, color: WHITE });
      drawRight(dcPage, 'Quantity', PAGE_W - MARGIN - 10, y - 13, 7.4, fontBold, WHITE);
      y -= 20;
    }
    dcPage.drawRectangle({ x: MARGIN, y: y - 22, width: CONTENT_W, height: 22, color: WHITE, borderColor: BORDER, borderWidth: 0.4 });
    dcPage.drawText(String(idx + 1), { x: MARGIN + 6, y: y - 14, size: 7.6, font: fontRegular, color: MUTED });
    dcPage.drawText(clean(it.productName).slice(0, 48), { x: MARGIN + 26, y: y - 14, size: 7.8, font: fontBold, color: SLATE_TEXT });
    dcPage.drawText(clean(it.hsnCode || '-'), { x: MARGIN + 280, y: y - 14, size: 7.6, font: fontRegular, color: SLATE_TEXT });
    drawRight(dcPage, `${it.quantity} ${it.unit}`, PAGE_W - MARGIN - 10, y - 14, 7.8, fontBold, SLATE_TEXT);
    y -= 22;
  });

  if (dc.customerAcknowledgedBy || dc.deliveryDate) {
    y -= 14;
    dcPage.drawText(
      clean(`Received By: ${dc.customerAcknowledgedBy || '-'}  |  Date: ${formatDateIN(dc.deliveryDate || dc.acknowledgedDate, 'DD MMM YYYY')}`),
      { x: MARGIN, y, size: 8, font: fontBold, color: NAVY }
    );
  }
  if (dc.remarks) {
    y -= 14;
    dcPage.drawText(clean(`Remarks: ${dc.remarks}`), { x: MARGIN, y, size: 7.5, font: fontRegular, color: MUTED });
  }

  drawSignatures(dcPage, y - 40, ['Consignor / Dispatch', 'Transporter / Driver', 'Receiver Acknowledgement'], fontBold);
  drawFooter(pdfDoc, fontRegular, 'DELIVERY CHALLAN (Not a Tax Invoice) | Generated by STONELEDGER ERP');
  return pdfDoc.save();
}

// ============================================================
// 5. E-WAY BILL SUMMARY PDF (5-Section Clean Layout + QR Slot)
// ============================================================
const EWB_DARK = rgb(0.08, 0.09, 0.11);
const EWB_LABEL = rgb(0.30, 0.33, 0.38);
const EWB_RULE = rgb(0.76, 0.79, 0.83);
const EWB_SOFT_BG = rgb(0.965, 0.97, 0.978);

const EWB_DOC_TYPE_LABELS: Record<string, string> = {
  INV: 'Tax Invoice',
  CHL: 'Delivery Challan',
  BIL: 'Bill of Supply',
  BOE: 'Bill of Entry',
  OTH: 'Other',
};

const EWB_SUB_SUPPLY_LABELS: Record<string, string> = {
  '1': 'Supply',
  '2': 'Import',
  '3': 'Export',
  '4': 'Job Work',
  '5': 'For Own Use',
  '6': 'Job Work Returns',
  '7': 'Sales Return',
  '8': 'Others',
  '9': 'SKD/CKD/Lots',
  '10': 'Line Sales',
  '11': 'Recipient Not Known',
  '12': 'Exhibition or Fairs',
};

const EWB_TXN_TYPE_LABELS: Record<number, string> = {
  1: 'Regular',
  2: 'Bill To - Ship To',
  3: 'Bill From - Dispatch From',
  4: 'Combination of 2 and 3',
};

const EWB_MODE_LABELS: Record<string, string> = {
  '1': '1 - Road',
  '2': '2 - Rail',
  '3': '3 - Air',
  '4': '4 - Ship',
};

function drawEwbRule(page: PDFPage, y: number, thickness = 0.65, color = EWB_RULE) {
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: PAGE_W - MARGIN, y },
    thickness,
    color,
  });
}

function drawColonRow(params: {
  page: PDFPage;
  x: number;
  y: number;
  label: string;
  value: string;
  labelW: number;
  maxValueW: number;
  size?: number;
  fontRegular: PDFFont;
  fontBold: PDFFont;
  boldValue?: boolean;
  maxLines?: number;
}): number {
  const size = params.size ?? 8.2;
  const lineH = size + 2.8;
  params.page.drawText(clean(params.label), {
    x: params.x,
    y: params.y,
    size,
    font: params.fontBold,
    color: EWB_DARK,
  });
  params.page.drawText(':', {
    x: params.x + params.labelW,
    y: params.y,
    size,
    font: params.fontRegular,
    color: EWB_DARK,
  });
  const valFont = params.boldValue ? params.fontBold : params.fontRegular;
  const lines = wrapText(params.value, valFont, size, params.maxValueW);
  const shown = params.maxLines ? lines.slice(0, params.maxLines) : lines;
  if (shown.length === 0) return lineH;
  shown.forEach((ln, i) => {
    params.page.drawText(ln, {
      x: params.x + params.labelW + 8,
      y: params.y - i * lineH,
      size,
      font: valFont,
      color: EWB_DARK,
    });
  });
  return shown.length * lineH;
}

function joinAddressLine(addr?: AddressBlock): string {
  if (!addr) return '';
  const parts = [
    addr.line1,
    addr.line2,
    addr.city,
    addr.district && addr.district !== addr.city ? addr.district : '',
    addr.state,
    addr.pinCode,
  ]
    .map((p) => (p ?? '').trim())
    .filter(Boolean);
  return clean(parts.join(', '));
}

function dataUrlToBytes(dataUrl: string): Uint8Array {
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  if (typeof atob === 'function') {
    const bin = atob(base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

function addDaysToISO(isoDate: string, days: number): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((isoDate || '').trim());
  if (!m) return '';
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function calcValidityDays(distanceKm: number, vehicleType: 'R' | 'O' | undefined): number | null {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0) return null;
  const perDayKm = vehicleType === 'O' ? 20 : 200;
  return Math.max(1, Math.ceil(distanceKm / perDayKm));
}

export async function generateEwayBillSummaryPdf(
  ewb: EwayBillRecord,
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  let page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  const hasPortalRef = Boolean((ewb.portalEwbNumber ?? '').trim());
  const hasImportedQr = Boolean((ewb.portalQrData ?? '').trim());
  const generatedIso = (ewb.portalEwbDate || ewb.createdAt || ewb.docDate || '').slice(0, 10);
  const validityDays = calcValidityDays(ewb.transDistanceKm || 0, ewb.vehicleType);
  const validUptoIso = ewb.portalValidUpto
    ? ewb.portalValidUpto
    : validityDays !== null && generatedIso
      ? addDaysToISO(generatedIso, validityDays)
      : '';
  const ewbNoDisplay = hasPortalRef ? ewb.portalEwbNumber! : ewb.localRefNumber;

  // Always encode real stored record data into a genuine scannable QR code
  // (never fabricates fake government numbers or signatures)
  const qrPayload = hasImportedQr
    ? ewb.portalQrData!.trim()
    : [
        `EWB:${ewbNoDisplay}`,
        `DOC:${ewb.docNumber || ewb.localRefNumber}`,
        `DT:${generatedIso}`,
        `FROM:${ewb.fromGstin || business?.gstin || 'URP'}`,
        `TO:${ewb.toGstin || 'URP'}`,
        ewb.vehicleNumber ? `VEH:${ewb.vehicleNumber}` : '',
        ewb.transDistanceKm > 0 ? `KM:${ewb.transDistanceKm}` : '',
        validUptoIso ? `VALID:${validUptoIso}` : '',
        `VAL:${Number(ewb.totalInvoiceValue || 0).toFixed(2)}`,
      ]
        .filter(Boolean)
        .join('|');

  // Subtle outer frame for clean printed presentation
  page.drawRectangle({
    x: MARGIN - 12,
    y: 16,
    width: CONTENT_W + 24,
    height: PAGE_H - 36,
    borderColor: rgb(0.86, 0.88, 0.91),
    borderWidth: 0.6,
  });

  // Top centered Title
  const title = 'e-Way Bill';
  const titleSize = 19;
  const titleW = fontBold.widthOfTextAtSize(title, titleSize);
  page.drawText(title, {
    x: (PAGE_W - titleW) / 2,
    y: PAGE_H - 54,
    size: titleSize,
    font: fontBold,
    color: EWB_DARK,
  });

  // Top-right "e-Way Bill" + real scannable QR code
  const qrSize = 86;
  const qrX = PAGE_W - MARGIN - qrSize;
  const qrTopY = PAGE_H - 80;
  const qrHeading = 'e-Way Bill';
  const qrHeadingW = fontBold.widthOfTextAtSize(qrHeading, 9.6);
  page.drawText(qrHeading, {
    x: qrX + (qrSize - qrHeadingW) / 2,
    y: qrTopY + 7,
    size: 9.6,
    font: fontBold,
    color: EWB_DARK,
  });

  try {
    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 320,
      color: { dark: '#111827', light: '#FFFFFF' },
    });
    const pngBytes = dataUrlToBytes(qrDataUrl);
    const qrImage = await pdfDoc.embedPng(pngBytes);
    page.drawRectangle({
      x: qrX - 1,
      y: qrTopY - qrSize - 1,
      width: qrSize + 2,
      height: qrSize + 2,
      color: WHITE,
      borderColor: EWB_RULE,
      borderWidth: 0.6,
    });
    page.drawImage(qrImage, {
      x: qrX,
      y: qrTopY - qrSize,
      width: qrSize,
      height: qrSize,
    });
  } catch {
    page.drawRectangle({
      x: qrX,
      y: qrTopY - qrSize,
      width: qrSize,
      height: qrSize,
      color: EWB_SOFT_BG,
      borderColor: EWB_RULE,
      borderWidth: 0.8,
    });
    const msg = 'QR Unavailable';
    const mw = fontBold.widthOfTextAtSize(msg, 7);
    page.drawText(msg, { x: qrX + (qrSize - mw) / 2, y: qrTopY - qrSize / 2, size: 7, font: fontBold, color: EWB_LABEL });
  }

  // Top-left Document Metadata block (only show IRN / Ack No. / Ack Date when actually present)
  let leftY = PAGE_H - 98;
  const docTypeLabel = EWB_DOC_TYPE_LABELS[ewb.docType] ?? (ewb.docType || 'Tax Invoice');
  const metaMaxW = qrX - MARGIN - 90;

  leftY -=
    drawColonRow({
      page,
      x: MARGIN,
      y: leftY,
      label: 'Doc No.',
      value: `${docTypeLabel} - ${ewb.docNumber || ewb.localRefNumber}`,
      labelW: 54,
      maxValueW: metaMaxW,
      size: 8.8,
      fontRegular,
      fontBold,
      boldValue: true,
    }) + 6;
  leftY -=
    drawColonRow({
      page,
      x: MARGIN,
      y: leftY,
      label: 'Date',
      value: ewb.docDate ? formatDateIN(ewb.docDate, 'DD MMM YYYY') : '-',
      labelW: 54,
      maxValueW: metaMaxW,
      size: 8.8,
      fontRegular,
      fontBold,
    }) + 6;
  leftY -=
    drawColonRow({
      page,
      x: MARGIN,
      y: leftY,
      label: 'IRN',
      value: ewb.portalIrn || '-',
      labelW: 54,
      maxValueW: metaMaxW,
      size: 8.2,
      fontRegular,
      fontBold,
      maxLines: 2,
    }) + 6;
  leftY -=
    drawColonRow({
      page,
      x: MARGIN,
      y: leftY,
      label: 'Ack No.',
      value: ewb.portalAckNumber || '-',
      labelW: 54,
      maxValueW: metaMaxW,
      size: 8.6,
      fontRegular,
      fontBold,
    }) + 6;
  leftY -=
    drawColonRow({
      page,
      x: MARGIN,
      y: leftY,
      label: 'Ack Date',
      value: ewb.portalAckDate ? formatDateIN(ewb.portalAckDate, 'DD MMM YYYY') : '-',
      labelW: 54,
      maxValueW: metaMaxW,
      size: 8.6,
      fontRegular,
      fontBold,
    }) + 6;

  let y = Math.min(leftY - 8, qrTopY - qrSize - 16);
  drawEwbRule(page, y, 0.8, EWB_RULE);
  y -= 18;

  // ============================================================
  // 1. e-Way Bill Details
  // ============================================================
  page.drawText('1. e-Way Bill Details', {
    x: MARGIN,
    y,
    size: 10.2,
    font: fontBold,
    color: EWB_DARK,
  });
  y -= 16;

  const supplyDir = ewb.supplyType === 'I' ? 'Inward' : 'Outward';
  const subSupplyLabel = EWB_SUB_SUPPLY_LABELS[String(ewb.subSupplyType)] ?? 'Supply';
  const txnTypeLabel = EWB_TXN_TYPE_LABELS[ewb.transactionType ?? 1] ?? 'Regular';
  const generatedDateText = generatedIso ? formatDateIN(generatedIso, 'DD MMM YYYY') : '-';
  const validUptoText = validUptoIso ? formatDateIN(validUptoIso, 'DD MMM YYYY') : '-';

  const c1X = MARGIN;
  const c2X = MARGIN + 186;
  const c3X = MARGIN + 362;

  const r1h = Math.max(
    drawColonRow({ page, x: c1X, y, label: 'e-Way Bill No.', value: ewbNoDisplay, labelW: 68, maxValueW: 106, size: 8.0, fontRegular, fontBold, boldValue: true }),
    drawColonRow({ page, x: c2X, y, label: 'Mode', value: EWB_MODE_LABELS[ewb.transMode] ?? '1 - Road', labelW: 74, maxValueW: 90, size: 8.0, fontRegular, fontBold }),
    drawColonRow({ page, x: c3X, y, label: 'Generated Date', value: generatedDateText, labelW: 68, maxValueW: 86, size: 8.0, fontRegular, fontBold })
  );
  y -= r1h + 4;

  const r2h = Math.max(
    drawColonRow({ page, x: c1X, y, label: 'Supplied By', value: ewb.fromGstin || business?.gstin || 'URP', labelW: 68, maxValueW: 106, size: 8.0, fontRegular, fontBold }),
    drawColonRow({ page, x: c2X, y, label: 'Approx Distance', value: ewb.transDistanceKm > 0 ? `${ewb.transDistanceKm} KM` : '-', labelW: 74, maxValueW: 90, size: 8.0, fontRegular, fontBold }),
    drawColonRow({ page, x: c3X, y, label: 'Valid Upto', value: validUptoText, labelW: 68, maxValueW: 86, size: 8.0, fontRegular, fontBold })
  );
  y -= r2h + 4;

  const r3h = Math.max(
    drawColonRow({ page, x: c1X, y, label: 'Supply Type', value: `${supplyDir}-${subSupplyLabel}`, labelW: 68, maxValueW: 106, size: 8.0, fontRegular, fontBold }),
    drawColonRow({ page, x: c2X, y, label: 'Transaction Type', value: txnTypeLabel, labelW: 74, maxValueW: 244, size: 8.0, fontRegular, fontBold })
  );
  y -= r3h + 6;

  drawEwbRule(page, y);
  y -= 18;

  // ============================================================
  // 2. Address Details
  // ============================================================
  page.drawText('2. Address Details', {
    x: MARGIN,
    y,
    size: 10.2,
    font: fontBold,
    color: EWB_DARK,
  });
  y -= 15;

  const halfW = (CONTENT_W - 22) / 2;
  const rightColX = MARGIN + halfW + 22;

  page.drawText('From', { x: MARGIN, y, size: 8.6, font: fontBold, color: EWB_DARK });
  page.drawText('To', { x: rightColX, y, size: 8.6, font: fontBold, color: EWB_DARK });
  y -= 12;

  const fromNameLines = wrapText(ewb.fromTradeName || business?.legalName || '-', fontBold, 8.2, halfW);
  const toNameLines = wrapText(ewb.toTradeName || '-', fontBold, 8.2, halfW);
  const fromMeta = [
    `GSTIN : ${ewb.fromGstin || business?.gstin || 'URP'}`,
    ewb.fromAddress?.state || '',
  ].filter(Boolean);
  const toMeta = [
    `GSTIN : ${ewb.toGstin || 'URP'}`,
    ewb.toAddress?.state || '',
  ].filter(Boolean);

  let fY = y;
  for (const ln of fromNameLines) {
    page.drawText(ln, { x: MARGIN, y: fY, size: 8.2, font: fontBold, color: EWB_DARK });
    fY -= 10.8;
  }
  for (const ln of fromMeta) {
    page.drawText(clean(ln), { x: MARGIN, y: fY, size: 8.0, font: fontRegular, color: EWB_DARK });
    fY -= 10.5;
  }

  let tY = y;
  for (const ln of toNameLines) {
    page.drawText(ln, { x: rightColX, y: tY, size: 8.2, font: fontBold, color: EWB_DARK });
    tY -= 10.8;
  }
  for (const ln of toMeta) {
    page.drawText(clean(ln), { x: rightColX, y: tY, size: 8.0, font: fontRegular, color: EWB_DARK });
    tY -= 10.5;
  }

  y = Math.min(fY, tY) - 6;

  page.drawText('Dispatch From', { x: MARGIN, y, size: 8.6, font: fontBold, color: EWB_DARK });
  page.drawText('Ship To', { x: rightColX, y, size: 8.6, font: fontBold, color: EWB_DARK });
  y -= 11.5;

  const dispatchAddrLines = wrapText(joinAddressLine(ewb.fromAddress) || '-', fontRegular, 7.9, halfW);
  const shipAddrLines = wrapText(joinAddressLine(ewb.toAddress) || '-', fontRegular, 7.9, halfW);

  dispatchAddrLines.forEach((ln, i) => {
    page.drawText(ln, { x: MARGIN, y: y - i * 10.4, size: 7.9, font: fontRegular, color: EWB_DARK });
  });
  shipAddrLines.forEach((ln, i) => {
    page.drawText(ln, { x: rightColX, y: y - i * 10.4, size: 7.9, font: fontRegular, color: EWB_DARK });
  });

  y -= Math.max(dispatchAddrLines.length, shipAddrLines.length, 1) * 10.4 + 10;
  drawEwbRule(page, y);
  y -= 18;

  // ============================================================
  // 3. Goods Details
  // ============================================================
  page.drawText('3. Goods Details', {
    x: MARGIN,
    y,
    size: 10.2,
    font: fontBold,
    color: EWB_DARK,
  });
  y -= 10;

  const goodsItems =
    ewb.items && ewb.items.length > 0
      ? ewb.items
      : [
          {
            id: 'primary',
            productName: ewb.productName || '-',
            productDesc: ewb.productDescription || ewb.productName || '',
            hsnCode: ewb.hsnCode || '-',
            quantity: ewb.quantity || 0,
            qtyUnit: ewb.unit || 'MT',
            taxableAmount: ewb.taxableValue || 0,
            cgstRate:
              ewb.taxableValue > 0 && ewb.cgstAmount > 0
                ? Number(((ewb.cgstAmount / ewb.taxableValue) * 100).toFixed(2))
                : 0,
            sgstRate:
              ewb.taxableValue > 0 && ewb.sgstAmount > 0
                ? Number(((ewb.sgstAmount / ewb.taxableValue) * 100).toFixed(2))
                : 0,
            igstRate:
              ewb.taxableValue > 0 && ewb.igstAmount > 0
                ? Number(((ewb.igstAmount / ewb.taxableValue) * 100).toFixed(2))
                : 0,
            cessRate: 0,
          },
        ];

  const colHsnX = MARGIN;
  const colProdX = MARGIN + 68;
  const colQtyRight = MARGIN + 382;
  const colAmtRight = MARGIN + 466;
  const colRateRight = PAGE_W - MARGIN - 6;

  // Header strip
  const tblHdrH = 26;
  page.drawRectangle({
    x: MARGIN,
    y: y - tblHdrH,
    width: CONTENT_W,
    height: tblHdrH,
    color: EWB_SOFT_BG,
    borderColor: EWB_RULE,
    borderWidth: 0.65,
  });
  page.drawText('HSN', { x: colHsnX + 6, y: y - 11, size: 7.9, font: fontBold, color: EWB_DARK });
  page.drawText('Code', { x: colHsnX + 6, y: y - 20.5, size: 7.9, font: fontBold, color: EWB_DARK });
  page.drawText('Product Name & Desc', { x: colProdX + 4, y: y - 16, size: 7.9, font: fontBold, color: EWB_DARK });
  drawRight(page, 'Quantity', colQtyRight, y - 16, 7.9, fontBold, EWB_DARK);
  drawRight(page, 'Taxable Amt', colAmtRight, y - 16, 7.9, fontBold, EWB_DARK);
  drawRight(page, 'Tax Rate', colRateRight, y - 16, 7.9, fontBold, EWB_DARK);
  y -= tblHdrH;

  for (const it of goodsItems) {
    const descCombined =
      it.productDesc && it.productDesc.trim().toLowerCase() !== it.productName.trim().toLowerCase()
        ? `${it.productName} - ${it.productDesc}`
        : it.productName;
    const descLines = wrapText(descCombined || '-', fontRegular, 7.9, colQtyRight - colProdX - 68);
    const rowH = Math.max(22, 10 + descLines.length * 10.2);

    if (y - rowH < 170) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      page.drawRectangle({
        x: MARGIN - 12,
        y: 16,
        width: CONTENT_W + 24,
        height: PAGE_H - 36,
        borderColor: rgb(0.86, 0.88, 0.91),
        borderWidth: 0.6,
      });
      y = PAGE_H - 52;
    }

    page.drawRectangle({
      x: MARGIN,
      y: y - rowH,
      width: CONTENT_W,
      height: rowH,
      color: WHITE,
      borderColor: EWB_RULE,
      borderWidth: 0.5,
    });
    page.drawText(clean(it.hsnCode || '-'), {
      x: colHsnX + 6,
      y: y - 14,
      size: 8.0,
      font: fontRegular,
      color: EWB_DARK,
    });
    descLines.forEach((ln, idx) => {
      page.drawText(ln, {
        x: colProdX + 4,
        y: y - 14 - idx * 10.2,
        size: 7.9,
        font: fontRegular,
        color: EWB_DARK,
      });
    });
    const qtyStr = `${Number(it.quantity || 0).toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${it.qtyUnit || 'MT'}`;
    const rateTotal = Number(((it.igstRate || 0) || ((it.cgstRate || 0) + (it.sgstRate || 0))).toFixed(2));
    drawRight(page, qtyStr, colQtyRight, y - 14, 7.9, fontRegular, EWB_DARK);
    drawRight(page, `Rs. ${fmtNum(it.taxableAmount || 0)}`, colAmtRight, y - 14, 7.9, fontRegular, EWB_DARK);
    drawRight(page, `${rateTotal}%`, colRateRight, y - 14, 7.9, fontRegular, EWB_DARK);
    y -= rowH;
  }

  y -= 14;

  // Totals Strip matching reference layout
  const tCol1 = MARGIN;
  const tCol2 = MARGIN + 186;
  const tCol3 = MARGIN + 354;

  drawColonRow({
    page,
    x: tCol1,
    y,
    label: 'Tot.Taxable Amt.',
    value: `Rs. ${fmtNum(ewb.taxableValue || 0)}`,
    labelW: 78,
    maxValueW: 96,
    size: 8.1,
    fontRegular,
    fontBold,
    boldValue: true,
  });
  drawColonRow({
    page,
    x: tCol2,
    y,
    label: 'Other Amt.',
    value: fmtNum(ewb.otherValue || 0),
    labelW: 54,
    maxValueW: 96,
    size: 8.1,
    fontRegular,
    fontBold,
  });
  drawColonRow({
    page,
    x: tCol3,
    y,
    label: 'Total Inv.Amt.',
    value: `Rs. ${fmtNum(ewb.totalInvoiceValue || 0)}`,
    labelW: 64,
    maxValueW: 96,
    size: 8.3,
    fontRegular,
    fontBold,
    boldValue: true,
  });
  y -= 14;

  if ((ewb.igstAmount || 0) > 0 && (ewb.cgstAmount || 0) === 0 && (ewb.sgstAmount || 0) === 0) {
    drawColonRow({
      page,
      x: tCol1,
      y,
      label: 'IGST Amt.',
      value: `Rs. ${fmtNum(ewb.igstAmount || 0)}`,
      labelW: 78,
      maxValueW: 96,
      size: 8.1,
      fontRegular,
      fontBold,
    });
  } else {
    drawColonRow({
      page,
      x: tCol1,
      y,
      label: 'CGST Amt.',
      value: `Rs. ${fmtNum(ewb.cgstAmount || 0)}`,
      labelW: 78,
      maxValueW: 96,
      size: 8.1,
      fontRegular,
      fontBold,
    });
    drawColonRow({
      page,
      x: tCol2,
      y,
      label: 'SGST Amt.',
      value: `Rs. ${fmtNum(ewb.sgstAmount || 0)}`,
      labelW: 54,
      maxValueW: 96,
      size: 8.1,
      fontRegular,
      fontBold,
    });
    if ((ewb.igstAmount || 0) > 0) {
      drawColonRow({
        page,
        x: tCol3,
        y,
        label: 'IGST Amt.',
        value: `Rs. ${fmtNum(ewb.igstAmount || 0)}`,
        labelW: 62,
        maxValueW: 98,
        size: 8.1,
        fontRegular,
        fontBold,
      });
    }
  }
  y -= 14;

  drawEwbRule(page, y);
  y -= 18;

  // ============================================================
  // 4. Transportation Details
  // ============================================================
  page.drawText('4. Transportation Details', {
    x: MARGIN,
    y,
    size: 10.2,
    font: fontBold,
    color: EWB_DARK,
  });
  y -= 15;

  const trRightX = MARGIN + 354;
  const tr1h = Math.max(
    drawColonRow({
      page,
      x: MARGIN,
      y,
      label: 'Transporter ID',
      value: ewb.transporterId || '-',
      labelW: 68,
      maxValueW: 266,
      size: 8.1,
      fontRegular,
      fontBold,
    }),
    drawColonRow({
      page,
      x: trRightX,
      y,
      label: 'Doc No.',
      value: ewb.transDocNumber || '-',
      labelW: 44,
      maxValueW: 112,
      size: 8.1,
      fontRegular,
      fontBold,
    })
  );
  y -= tr1h + 4;

  const tr2h = Math.max(
    drawColonRow({
      page,
      x: MARGIN,
      y,
      label: 'Name',
      value: ewb.transporterName || '-',
      labelW: 68,
      maxValueW: 266,
      size: 8.1,
      fontRegular,
      fontBold,
    }),
    drawColonRow({
      page,
      x: trRightX,
      y,
      label: 'Date',
      value: ewb.transDocDate ? formatDateIN(ewb.transDocDate, 'DD MMM YYYY') : '-',
      labelW: 44,
      maxValueW: 112,
      size: 8.1,
      fontRegular,
      fontBold,
    })
  );
  y -= tr2h + 6;

  drawEwbRule(page, y);
  y -= 18;

  // ============================================================
  // 5. Vehicle Details
  // ============================================================
  page.drawText('5. Vehicle Details', {
    x: MARGIN,
    y,
    size: 10.2,
    font: fontBold,
    color: EWB_DARK,
  });
  y -= 15;

  const vCol1 = MARGIN;
  const vCol2 = MARGIN + 188;
  const vCol3 = MARGIN + 354;
  const fromPlace = ewb.fromAddress?.city || ewb.fromAddress?.district || ewb.fromAddress?.state || '-';

  const vh = Math.max(
    drawColonRow({
      page,
      x: vCol1,
      y,
      label: 'Vehicle No.',
      value: ewb.vehicleNumber || 'Pending Part B',
      labelW: 62,
      maxValueW: 114,
      size: 8.4,
      fontRegular,
      fontBold,
      boldValue: true,
    }),
    drawColonRow({
      page,
      x: vCol2,
      y,
      label: 'From',
      value: fromPlace,
      labelW: 32,
      maxValueW: 122,
      size: 8.1,
      fontRegular,
      fontBold,
    }),
    drawColonRow({
      page,
      x: vCol3,
      y,
      label: 'CEWB No.',
      value: ewb.cewbNumber || '-',
      labelW: 46,
      maxValueW: 110,
      size: 8.1,
      fontRegular,
      fontBold,
    })
  );
  y -= vh + 8;

  drawEwbRule(page, y);

  drawFooter(pdfDoc, fontRegular, '');
  return pdfDoc.save();
}
