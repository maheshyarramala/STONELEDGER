import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { formatDateIN } from '@/src/lib/format';
import { getDisplayUnitLabel } from '@/src/lib/quantity';
import type {
  AddressBlock,
  BusinessProfile,
  BusinessSnapshot,
  PurchaseOrder,
  SalesOrder,
} from '@/src/db/types';

const NAVY = rgb(0.059, 0.141, 0.259); // #0F2442
const BLUE = rgb(0.114, 0.306, 0.847); // #1D4ED8
const SLATE_TEXT = rgb(0.1, 0.14, 0.2);
const MUTED = rgb(0.38, 0.44, 0.52);
const BORDER = rgb(0.84, 0.87, 0.92);
const LIGHT_BG = rgb(0.955, 0.968, 0.985);
const WHITE = rgb(1, 1, 1);

const PAGE_W = 595.28; // A4 width pt
const PAGE_H = 841.89; // A4 height pt
const MARGIN = 36;
const CONTENT_W = PAGE_W - MARGIN * 2;

function sanitizeAscii(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7E]/g, ' ')
    .trim();
}

function pdfINR(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `Rs. ${safe.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatAddressLines(addr?: AddressBlock): string[] {
  if (!addr) return [];
  const line1 = [addr.line1, addr.line2].filter(Boolean).join(', ');
  const line2 = [addr.city, addr.district].filter(Boolean).join(', ');
  const line3 = `${addr.state} (${addr.stateCode})${addr.pinCode ? ` - ${addr.pinCode}` : ''}`;
  return [line1, line2, line3].filter(Boolean).map(sanitizeAscii);
}

function truncateText(text: string, maxChars: number): string {
  const clean = sanitizeAscii(text);
  return clean.length > maxChars ? `${clean.slice(0, maxChars - 3)}...` : clean;
}

function drawTextRight(
  page: PDFPage,
  text: string,
  rightX: number,
  y: number,
  size: number,
  font: PDFFont,
  color = SLATE_TEXT
) {
  const clean = sanitizeAscii(text);
  const w = font.widthOfTextAtSize(clean, size);
  page.drawText(clean, { x: rightX - w, y, size, font, color });
}

function drawHeader(params: {
  page: PDFPage;
  title: string;
  business?: BusinessSnapshot | BusinessProfile;
  docNumber: string;
  docDate: string;
  secondaryDateLabel?: string;
  secondaryDate?: string;
  statusLabel: string;
  fontRegular: PDFFont;
  fontBold: PDFFont;
}): number {
  const { page, fontRegular, fontBold } = params;

  // Top navy bar
  page.drawRectangle({
    x: 0,
    y: PAGE_H - 72,
    width: PAGE_W,
    height: 72,
    color: NAVY,
  });

  const bizName = sanitizeAscii(
    params.business?.legalName || params.business?.tradeName || 'STONELEDGER ERP'
  );
  page.drawText(bizName, {
    x: MARGIN,
    y: PAGE_H - 34,
    size: 15,
    font: fontBold,
    color: WHITE,
  });

  const bizSub = params.business?.gstin
    ? `GSTIN: ${sanitizeAscii(params.business.gstin)}`
    : 'Offline Limestone Supply & GST ERP';
  page.drawText(bizSub, {
    x: MARGIN,
    y: PAGE_H - 52,
    size: 9,
    font: fontRegular,
    color: rgb(0.82, 0.88, 0.96),
  });

  drawTextRight(page, params.title.toUpperCase(), PAGE_W - MARGIN, PAGE_H - 34, 13, fontBold, WHITE);
  drawTextRight(page, `No: ${params.docNumber}`, PAGE_W - MARGIN, PAGE_H - 50, 9.5, fontRegular, rgb(0.85, 0.9, 0.98));

  let y = PAGE_H - 92;

  // Business address left + document metadata right
  const bizLines = formatAddressLines(params.business?.address);
  let leftY = y;
  for (const line of bizLines.slice(0, 3)) {
    page.drawText(line, { x: MARGIN, y: leftY, size: 8.5, font: fontRegular, color: MUTED });
    leftY -= 12;
  }
  if (params.business?.mobile) {
    page.drawText(
      sanitizeAscii(`Ph: ${params.business.mobile}${params.business.email ? ` | ${params.business.email}` : ''}`),
      { x: MARGIN, y: leftY, size: 8.5, font: fontRegular, color: MUTED }
    );
    leftY -= 12;
  }

  let rightY = y;
  drawTextRight(page, `Date: ${formatDateIN(params.docDate, 'DD MMM YYYY')}`, PAGE_W - MARGIN, rightY, 8.5, fontRegular, SLATE_TEXT);
  rightY -= 12;
  if (params.secondaryDateLabel && params.secondaryDate) {
    drawTextRight(
      page,
      `${params.secondaryDateLabel}: ${formatDateIN(params.secondaryDate, 'DD MMM YYYY')}`,
      PAGE_W - MARGIN,
      rightY,
      8.5,
      fontRegular,
      SLATE_TEXT
    );
    rightY -= 12;
  }
  drawTextRight(page, `Status: ${params.statusLabel}`, PAGE_W - MARGIN, rightY, 8.5, fontBold, BLUE);

  y = Math.min(leftY, rightY) - 10;
  page.drawLine({
    start: { x: MARGIN, y },
    end: { x: PAGE_W - MARGIN, y },
    thickness: 0.75,
    color: BORDER,
  });

  return y - 14;
}

function drawOrderPartyBoxes(params: {
  page: PDFPage;
  y: number;
  leftTitle: string;
  leftLines: string[];
  rightTitle: string;
  rightLines: string[];
  fontRegular: PDFFont;
  fontBold: PDFFont;
}): number {
  const { page, y, fontRegular, fontBold } = params;
  const colW = (CONTENT_W - 14) / 2;
  const maxLines = Math.max(params.leftLines.length, params.rightLines.length, 2);
  const boxH = 26 + maxLines * 11.5;

  page.drawRectangle({ x: MARGIN, y: y - boxH, width: colW, height: boxH, borderColor: BORDER, borderWidth: 0.75, color: LIGHT_BG });
  page.drawRectangle({ x: MARGIN + colW + 14, y: y - boxH, width: colW, height: boxH, borderColor: BORDER, borderWidth: 0.75, color: LIGHT_BG });

  page.drawText(sanitizeAscii(params.leftTitle), { x: MARGIN + 8, y: y - 14, size: 8, font: fontBold, color: NAVY });
  page.drawText(sanitizeAscii(params.rightTitle), { x: MARGIN + colW + 22, y: y - 14, size: 8, font: fontBold, color: NAVY });

  let ly = y - 27;
  for (const line of params.leftLines) {
    page.drawText(truncateText(line, 44), { x: MARGIN + 8, y: ly, size: 8.2, font: fontRegular, color: SLATE_TEXT });
    ly -= 11.5;
  }

  let ry = y - 27;
  for (const line of params.rightLines) {
    page.drawText(truncateText(line, 44), { x: MARGIN + colW + 22, y: ry, size: 8.2, font: fontRegular, color: SLATE_TEXT });
    ry -= 11.5;
  }

  return y - boxH - 16;
}

function drawItemsTable(params: {
  pdfDoc: PDFDocument;
  page: PDFPage;
  y: number;
  items: PurchaseOrder['items'];
  isInterState: boolean;
  fontRegular: PDFFont;
  fontBold: PDFFont;
}): { page: PDFPage; y: number } {
  let { page, y } = params;
  const { fontRegular, fontBold } = params;

  const cols = [
    { label: '#', x: MARGIN + 4, w: 18, align: 'left' as const },
    { label: 'Product / HSN', x: MARGIN + 22, w: 158, align: 'left' as const },
    { label: 'Qty', x: MARGIN + 184, w: 58, align: 'right' as const },
    { label: 'Rate', x: MARGIN + 246, w: 66, align: 'right' as const },
    { label: 'Disc.', x: MARGIN + 316, w: 54, align: 'right' as const },
    { label: 'Taxable', x: MARGIN + 374, w: 72, align: 'right' as const },
    { label: 'GST', x: MARGIN + 450, w: 32, align: 'right' as const },
    { label: 'Total', x: MARGIN + 484, w: 36, align: 'right' as const },
  ];

  const drawTableHeader = (targetPage: PDFPage, topY: number) => {
    targetPage.drawRectangle({ x: MARGIN, y: topY - 20, width: CONTENT_W, height: 20, color: NAVY });
    for (const c of cols) {
      if (c.align === 'right') {
        const rightEdge = c.label === 'Total' ? PAGE_W - MARGIN - 4 : c.x + c.w;
        drawTextRight(targetPage, c.label, rightEdge, topY - 13, 8, fontBold, WHITE);
      } else {
        targetPage.drawText(c.label, { x: c.x, y: topY - 13, size: 8, font: fontBold, color: WHITE });
      }
    }
    return topY - 20;
  };

  y = drawTableHeader(page, y);

  params.items.forEach((item, index) => {
    if (y < 140) {
      page = params.pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = drawTableHeader(page, PAGE_H - MARGIN);
    }

    const rowH = item.hsnCode ? 28 : 20;
    if (index % 2 === 1) {
      page.drawRectangle({ x: MARGIN, y: y - rowH, width: CONTENT_W, height: rowH, color: rgb(0.975, 0.982, 0.992) });
    }

    const textY = y - 13;
    page.drawText(String(index + 1), { x: MARGIN + 4, y: textY, size: 8, font: fontRegular, color: MUTED });
    page.drawText(truncateText(item.productName, 31), { x: MARGIN + 22, y: textY, size: 8.2, font: fontBold, color: SLATE_TEXT });
    if (item.hsnCode) {
      page.drawText(`HSN: ${sanitizeAscii(item.hsnCode)}`, { x: MARGIN + 22, y: textY - 10, size: 7.2, font: fontRegular, color: MUTED });
    }

    const unitLbl = getDisplayUnitLabel(item.unit, item.customUnitLabel);
    drawTextRight(page, `${item.quantity} ${unitLbl}`, cols[2].x + cols[2].w, textY, 8, fontRegular);
    drawTextRight(page, item.rate.toFixed(2), cols[3].x + cols[3].w, textY, 8, fontRegular);
    drawTextRight(page, (item.discountAmount + (item.orderDiscountShare ?? 0)).toFixed(2), cols[4].x + cols[4].w, textY, 8, fontRegular, MUTED);
    drawTextRight(page, item.taxableValue.toFixed(2), cols[5].x + cols[5].w, textY, 8, fontRegular);
    drawTextRight(page, `${item.gstRatePercent}%`, cols[6].x + cols[6].w, textY, 7.6, fontRegular, MUTED);
    drawTextRight(page, item.totalAmount.toFixed(2), PAGE_W - MARGIN - 4, textY, 8, fontBold);

    y -= rowH;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.4, color: BORDER });
  });

  return { page, y: y - 14 };
}

function drawTotalsAndFooter(params: {
  pdfDoc: PDFDocument;
  page: PDFPage;
  y: number;
  subtotal: number;
  discountTotal: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  isInterState: boolean;
  roundOff: number;
  totalAmount: number;
  notes?: string;
  signatory?: string;
  extraNoteLines?: string[];
  fontRegular: PDFFont;
  fontBold: PDFFont;
}) {
  const { fontRegular, fontBold } = params;
  let page = params.page;
  let startY = params.y;
  if (startY < 190) {
    page = params.pdfDoc.addPage([PAGE_W, PAGE_H]);
    startY = PAGE_H - MARGIN - 16;
  }

  // Left notes
  let ly = startY;
  page.drawText('Notes / Terms', { x: MARGIN, y: ly, size: 8.5, font: fontBold, color: NAVY });
  ly -= 12;
  const allNotes = [...(params.extraNoteLines ?? []), ...(params.notes ? [params.notes] : [])];
  if (allNotes.length === 0) {
    page.drawText('All amounts in INR. GST kept separate from business margin.', {
      x: MARGIN,
      y: ly,
      size: 8,
      font: fontRegular,
      color: MUTED,
    });
  } else {
    for (const line of allNotes.slice(0, 5)) {
      page.drawText(truncateText(line, 56), { x: MARGIN, y: ly, size: 8, font: fontRegular, color: MUTED });
      ly -= 11;
    }
  }

  // Right totals box
  const boxX = PAGE_W - MARGIN - 210;
  let ry = startY;
  const addRow = (label: string, val: string, bold = false) => {
    page.drawText(label, { x: boxX, y: ry, size: bold ? 9.5 : 8.3, font: bold ? fontBold : fontRegular, color: bold ? NAVY : MUTED });
    drawTextRight(page, val, PAGE_W - MARGIN, ry, bold ? 9.5 : 8.3, bold ? fontBold : fontRegular, bold ? NAVY : SLATE_TEXT);
    ry -= bold ? 16 : 12.5;
  };

  addRow('Subtotal (Gross)', pdfINR(params.subtotal));
  if (params.discountTotal > 0) {
    addRow('Total Discount', `- ${pdfINR(params.discountTotal)}`);
  }
  addRow('Taxable Value', pdfINR(params.taxableValue));
  if (params.isInterState) {
    addRow('IGST', pdfINR(params.igstTotal));
  } else {
    addRow('CGST', pdfINR(params.cgstTotal));
    addRow('SGST', pdfINR(params.sgstTotal));
  }
  if (params.roundOff !== 0) {
    addRow('Round Off', pdfINR(params.roundOff));
  }
  page.drawLine({ start: { x: boxX, y: ry + 4 }, end: { x: PAGE_W - MARGIN, y: ry + 4 }, thickness: 0.75, color: NAVY });
  ry -= 4;
  addRow('Grand Total', pdfINR(params.totalAmount), true);

  // Signatory line near bottom
  const sigY = 58;
  page.drawLine({ start: { x: PAGE_W - MARGIN - 170, y: sigY + 14 }, end: { x: PAGE_W - MARGIN, y: sigY + 14 }, thickness: 0.6, color: MUTED });
  drawTextRight(
    page,
    params.signatory ? `Authorized Signatory (${sanitizeAscii(params.signatory)})` : 'Authorized Signatory',
    PAGE_W - MARGIN,
    sigY,
    8,
    fontRegular,
    MUTED
  );
  page.drawText('Generated offline by STONELEDGER ERP', {
    x: MARGIN,
    y: 26,
    size: 7.5,
    font: fontRegular,
    color: MUTED,
  });
}

function modelLabel(model: string): string {
  if (model === 'commission_agency') return 'Commission / Agency';
  if (model === 'bill_to_ship_to') return 'Bill-to / Ship-to';
  return 'Purchase & Resale';
}

function statusDisplay(status: string, kind: 'po' | 'so'): string {
  if (status === 'partially_fulfilled') return kind === 'po' ? 'Partially Received' : 'Partially Delivered';
  if (status === 'fulfilled') return 'Completed';
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export async function generatePurchaseOrderPdf(
  order: PurchaseOrder,
  businessFallback?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title: 'Purchase Order',
    business: order.businessSnapshot ?? businessFallback,
    docNumber: order.orderNumber,
    docDate: order.orderDate,
    secondaryDateLabel: order.expectedLoadingDate ? 'Expected Loading' : undefined,
    secondaryDate: order.expectedLoadingDate,
    statusLabel: statusDisplay(order.status, 'po'),
    fontRegular,
    fontBold,
  });

  const supplierLines = [
    order.supplierNameSnapshot,
    order.supplierGstinSnapshot ? `GSTIN: ${order.supplierGstinSnapshot}` : 'Unregistered Supplier',
    ...formatAddressLines(order.supplierAddressSnapshot),
  ];
  const loadingLines = [
    `Model: ${modelLabel(order.transactionModel)}`,
    order.loadingLocationSnapshot?.label ? `Site: ${order.loadingLocationSnapshot.label}` : '',
    ...formatAddressLines(order.loadingLocationSnapshot),
    `Terms: ${order.paymentTermsDays ?? 0} days | Received: ${order.receivedQuantity} / ${order.totalQuantity}`,
  ].filter(Boolean);

  y = drawOrderPartyBoxes({
    page,
    y,
    leftTitle: 'SUPPLIER / LIMESTONE FACTORY',
    leftLines: supplierLines,
    rightTitle: 'LOADING LOCATION & ORDER DETAILS',
    rightLines: loadingLines,
    fontRegular,
    fontBold,
  });

  const tableResult = drawItemsTable({
    pdfDoc,
    page,
    y,
    items: order.items,
    isInterState: Boolean(order.isInterState),
    fontRegular,
    fontBold,
  });

  drawTotalsAndFooter({
    pdfDoc,
    page: tableResult.page,
    y: tableResult.y,
    subtotal: order.subtotal,
    discountTotal: order.discountTotal,
    taxableValue: order.taxableValue,
    cgstTotal: order.cgstTotal,
    sgstTotal: order.sgstTotal,
    igstTotal: order.igstTotal,
    isInterState: Boolean(order.isInterState),
    roundOff: order.roundOff,
    totalAmount: order.totalAmount,
    notes: order.notes,
    signatory: order.businessSnapshot?.authorizedSignatory ?? businessFallback?.authorizedSignatory,
    fontRegular,
    fontBold,
  });

  return pdfDoc.save();
}

export async function generateSalesOrderPdf(
  order: SalesOrder,
  options?: { title?: 'Sales Order' | 'Order Confirmation'; businessFallback?: BusinessProfile }
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title: options?.title ?? 'Sales Order',
    business: order.businessSnapshot ?? options?.businessFallback,
    docNumber: order.orderNumber,
    docDate: order.orderDate,
    secondaryDateLabel: order.expectedDeliveryDate ? 'Expected Delivery' : undefined,
    secondaryDate: order.expectedDeliveryDate,
    statusLabel: statusDisplay(order.status, 'so'),
    fontRegular,
    fontBold,
  });

  const billToLines = [
    order.billingPartyNameSnapshot || order.customerNameSnapshot,
    order.customerGstinSnapshot ? `GSTIN: ${order.customerGstinSnapshot}` : 'Unregistered Buyer',
    ...formatAddressLines(order.billingAddressSnapshot),
    `Terms: ${order.paymentTermsDays} days`,
  ];
  const shipToLines = [
    order.shipToNameSnapshot || order.customerNameSnapshot,
    order.deliveryAddressSnapshot?.label ? `Site: ${order.deliveryAddressSnapshot.label}` : '',
    ...formatAddressLines(order.deliveryAddressSnapshot),
    `Model: ${modelLabel(order.transactionModel)} | Delivered: ${order.dispatchedQuantity} / ${order.totalQuantity}`,
  ].filter(Boolean);

  y = drawOrderPartyBoxes({
    page,
    y,
    leftTitle: 'BILL TO PARTY',
    leftLines: billToLines,
    rightTitle: 'SHIP TO / DELIVERY DESTINATION',
    rightLines: shipToLines,
    fontRegular,
    fontBold,
  });

  const tableResult = drawItemsTable({
    pdfDoc,
    page,
    y,
    items: order.items,
    isInterState: Boolean(order.isInterState),
    fontRegular,
    fontBold,
  });

  const extraNoteLines: string[] = [];
  if (order.transactionModel === 'commission_agency' && order.commissionConfig) {
    extraNoteLines.push(
      `Agency Commission (${order.commissionConfig.mode}): ${pdfINR(order.commissionConfig.calculatedCommission)} (goods value excluded from agent revenue)`
    );
  }
  if (order.specialInstructions) {
    extraNoteLines.push(`Instructions: ${order.specialInstructions}`);
  }

  drawTotalsAndFooter({
    pdfDoc,
    page: tableResult.page,
    y: tableResult.y,
    subtotal: order.subtotal,
    discountTotal: order.discountTotal,
    taxableValue: order.taxableValue,
    cgstTotal: order.cgstTotal,
    sgstTotal: order.sgstTotal,
    igstTotal: order.igstTotal,
    isInterState: Boolean(order.isInterState),
    roundOff: order.roundOff,
    totalAmount: order.totalAmount,
    notes: order.notes,
    extraNoteLines,
    signatory: order.businessSnapshot?.authorizedSignatory ?? options?.businessFallback?.authorizedSignatory,
    fontRegular,
    fontBold,
  });

  return pdfDoc.save();
}

export async function generatePurchaseSummaryPdf(
  orders: PurchaseOrder[],
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  let page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title: 'Purchase Summary',
    business,
    docNumber: `${orders.length} Orders`,
    docDate: new Date().toISOString().slice(0, 10),
    statusLabel: 'Report',
    fontRegular,
    fontBold,
  });

  const drawCols = (target: PDFPage, topY: number) => {
    target.drawRectangle({ x: MARGIN, y: topY - 18, width: CONTENT_W, height: 18, color: NAVY });
    target.drawText('PO Number', { x: MARGIN + 4, y: topY - 12, size: 7.5, font: fontBold, color: WHITE });
    target.drawText('Date', { x: MARGIN + 96, y: topY - 12, size: 7.5, font: fontBold, color: WHITE });
    target.drawText('Supplier / Factory', { x: MARGIN + 150, y: topY - 12, size: 7.5, font: fontBold, color: WHITE });
    drawTextRight(target, 'Qty', MARGIN + 332, topY - 12, 7.5, fontBold, WHITE);
    drawTextRight(target, 'Rem.', MARGIN + 372, topY - 12, 7.5, fontBold, WHITE);
    drawTextRight(target, 'Taxable', MARGIN + 448, topY - 12, 7.5, fontBold, WHITE);
    drawTextRight(target, 'Total', PAGE_W - MARGIN - 4, topY - 12, 7.5, fontBold, WHITE);
    return topY - 18;
  };

  y = drawCols(page, y);

  let totalTaxable = 0;
  let grandTotal = 0;

  orders.forEach((po, idx) => {
    if (y < 70) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = drawCols(page, PAGE_H - MARGIN);
    }
    if (po.status !== 'cancelled') {
      totalTaxable += po.taxableValue;
      grandTotal += po.totalAmount;
    }
    if (idx % 2 === 1) {
      page.drawRectangle({ x: MARGIN, y: y - 16, width: CONTENT_W, height: 16, color: LIGHT_BG });
    }
    page.drawText(truncateText(po.orderNumber, 18), { x: MARGIN + 4, y: y - 11, size: 7.4, font: fontRegular });
    page.drawText(formatDateIN(po.orderDate, 'DD/MM/YYYY'), { x: MARGIN + 96, y: y - 11, size: 7.4, font: fontRegular });
    page.drawText(truncateText(po.supplierNameSnapshot, 27), { x: MARGIN + 150, y: y - 11, size: 7.4, font: fontRegular });
    drawTextRight(page, String(po.totalQuantity), MARGIN + 332, y - 11, 7.4, fontRegular);
    drawTextRight(page, String(po.remainingQuantity), MARGIN + 372, y - 11, 7.4, fontRegular);
    drawTextRight(page, po.taxableValue.toFixed(2), MARGIN + 448, y - 11, 7.4, fontRegular);
    drawTextRight(page, po.totalAmount.toFixed(2), PAGE_W - MARGIN - 4, y - 11, 7.4, fontBold);
    y -= 16;
  });

  y -= 10;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.75, color: NAVY });
  y -= 16;
  page.drawText('Active Orders Totals (excl. cancelled):', { x: MARGIN + 4, y, size: 8.5, font: fontBold, color: NAVY });
  drawTextRight(page, pdfINR(totalTaxable), MARGIN + 448, y, 8.5, fontBold, NAVY);
  drawTextRight(page, pdfINR(grandTotal), PAGE_W - MARGIN - 4, y, 8.5, fontBold, NAVY);

  return pdfDoc.save();
}

export async function generateSalesSummaryPdf(
  orders: SalesOrder[],
  business?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  let page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  let y = drawHeader({
    page,
    title: 'Sales Summary',
    business,
    docNumber: `${orders.length} Orders`,
    docDate: new Date().toISOString().slice(0, 10),
    statusLabel: 'Report',
    fontRegular,
    fontBold,
  });

  const drawCols = (target: PDFPage, topY: number) => {
    target.drawRectangle({ x: MARGIN, y: topY - 18, width: CONTENT_W, height: 18, color: NAVY });
    target.drawText('SO Number', { x: MARGIN + 4, y: topY - 12, size: 7.5, font: fontBold, color: WHITE });
    target.drawText('Date', { x: MARGIN + 96, y: topY - 12, size: 7.5, font: fontBold, color: WHITE });
    target.drawText('Customer', { x: MARGIN + 150, y: topY - 12, size: 7.5, font: fontBold, color: WHITE });
    drawTextRight(target, 'Qty', MARGIN + 332, topY - 12, 7.5, fontBold, WHITE);
    drawTextRight(target, 'Rem.', MARGIN + 372, topY - 12, 7.5, fontBold, WHITE);
    drawTextRight(target, 'Taxable', MARGIN + 448, topY - 12, 7.5, fontBold, WHITE);
    drawTextRight(target, 'Total', PAGE_W - MARGIN - 4, topY - 12, 7.5, fontBold, WHITE);
    return topY - 18;
  };

  y = drawCols(page, y);

  let totalTaxable = 0;
  let grandTotal = 0;

  orders.forEach((so, idx) => {
    if (y < 70) {
      page = pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = drawCols(page, PAGE_H - MARGIN);
    }
    if (so.status !== 'cancelled') {
      totalTaxable += so.taxableValue;
      grandTotal += so.totalAmount;
    }
    if (idx % 2 === 1) {
      page.drawRectangle({ x: MARGIN, y: y - 16, width: CONTENT_W, height: 16, color: LIGHT_BG });
    }
    page.drawText(truncateText(so.orderNumber, 18), { x: MARGIN + 4, y: y - 11, size: 7.4, font: fontRegular });
    page.drawText(formatDateIN(so.orderDate, 'DD/MM/YYYY'), { x: MARGIN + 96, y: y - 11, size: 7.4, font: fontRegular });
    page.drawText(truncateText(so.customerNameSnapshot, 27), { x: MARGIN + 150, y: y - 11, size: 7.4, font: fontRegular });
    drawTextRight(page, String(so.totalQuantity), MARGIN + 332, y - 11, 7.4, fontRegular);
    drawTextRight(page, String(so.remainingQuantity), MARGIN + 372, y - 11, 7.4, fontRegular);
    drawTextRight(page, so.taxableValue.toFixed(2), MARGIN + 448, y - 11, 7.4, fontRegular);
    drawTextRight(page, so.totalAmount.toFixed(2), PAGE_W - MARGIN - 4, y - 11, 7.4, fontBold);
    y -= 16;
  });

  y -= 10;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.75, color: NAVY });
  y -= 16;
  page.drawText('Active Orders Totals (excl. cancelled):', { x: MARGIN + 4, y, size: 8.5, font: fontBold, color: NAVY });
  drawTextRight(page, pdfINR(totalTaxable), MARGIN + 448, y, 8.5, fontBold, NAVY);
  drawTextRight(page, pdfINR(grandTotal), PAGE_W - MARGIN - 4, y, 8.5, fontBold, NAVY);

  return pdfDoc.save();
}
