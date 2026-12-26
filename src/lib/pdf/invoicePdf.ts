import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { formatDateIN, roundCurrency } from '@/src/lib/format';
import { amountToWordsINR } from '@/src/lib/gst/amountInWords';
import { getDisplayUnitLabel } from '@/src/lib/quantity';
import type {
  AddressBlock,
  BusinessProfile,
  BusinessSnapshot,
  InvoiceLineItem,
  PurchaseInvoice,
  SalesInvoice,
} from '@/src/db/types';

const NAVY = rgb(0.059, 0.141, 0.259); // #0F2442
const SLATE_HDR = rgb(0.20, 0.26, 0.35);
const AMBER_BG = rgb(0.996, 0.96, 0.87);
const AMBER_BORDER = rgb(0.85, 0.62, 0.16);
const AMBER_TEXT = rgb(0.55, 0.32, 0.04);
const BLUE = rgb(0.114, 0.306, 0.847); // #1D4ED8
const SLATE_TEXT = rgb(0.1, 0.14, 0.2);
const MUTED = rgb(0.38, 0.44, 0.52);
const BORDER = rgb(0.84, 0.87, 0.92);
const LIGHT_BG = rgb(0.955, 0.968, 0.985);
const ZEBRA_BG = rgb(0.978, 0.984, 0.994);
const WHITE = rgb(1, 1, 1);

const PAGE_W = 595.28; // A4 width pt
const PAGE_H = 841.89; // A4 height pt
const MARGIN = 34;
const CONTENT_W = PAGE_W - MARGIN * 2;
const FOOTER_SAFE_Y = 46;

function sanitizeAscii(text: string | undefined | null): string {
  if (!text) return '';
  return text
    .replace(/₹/g, 'Rs. ')
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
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

function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const clean = sanitizeAscii(text);
  if (!clean) return [];
  const words = clean.split(' ');
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      // Break extremely long unbroken tokens
      if (font.widthOfTextAtSize(word, fontSize) > maxWidth) {
        let chunk = '';
        for (const ch of word) {
          const tryChunk = chunk + ch;
          if (font.widthOfTextAtSize(tryChunk, fontSize) <= maxWidth) {
            chunk = tryChunk;
          } else {
            if (chunk) lines.push(chunk);
            chunk = ch;
          }
        }
        current = chunk;
      } else {
        current = word;
      }
    }
  }
  if (current) lines.push(current);
  return lines;
}

function formatAddressLines(addr?: AddressBlock): string[] {
  if (!addr) return [];
  const l1 = [addr.line1, addr.line2].filter(Boolean).join(', ');
  const l2 = [addr.city, addr.district].filter(Boolean).join(', ');
  const statePart = addr.state
    ? `${addr.state}${addr.stateCode ? ` (${addr.stateCode})` : ''}`
    : addr.stateCode
    ? `State Code ${addr.stateCode}`
    : '';
  const l3 = [statePart, addr.pinCode ? `PIN ${addr.pinCode}` : ''].filter(Boolean).join(' - ');
  return [l1, l2, l3].filter(Boolean).map(sanitizeAscii);
}

function dataUrlToBytes(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  try {
    const match = /^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/i.exec(dataUrl.trim());
    if (!match) return null;
    const mime = match[1].toLowerCase();
    const base64 = match[2];
    let binary = '';
    if (typeof atob === 'function') {
      binary = atob(base64);
    } else if (typeof Buffer !== 'undefined') {
      binary = Buffer.from(base64, 'base64').toString('binary');
    } else {
      return null;
    }
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return { mime, bytes };
  } catch {
    return null;
  }
}

async function tryEmbedImage(pdfDoc: PDFDocument, dataUrl?: string): Promise<PDFImage | null> {
  if (!dataUrl) return null;
  const parsed = dataUrlToBytes(dataUrl);
  if (!parsed) return null;
  try {
    if (parsed.mime === 'image/png') {
      return await pdfDoc.embedPng(parsed.bytes);
    }
    return await pdfDoc.embedJpg(parsed.bytes);
  } catch {
    return null;
  }
}

function stampPageNumbers(
  pdfDoc: PDFDocument,
  fontRegular: PDFFont,
  footerLabel: string
) {
  const pages = pdfDoc.getPages();
  const total = pages.length;
  pages.forEach((p, idx) => {
    p.drawLine({
      start: { x: MARGIN, y: 34 },
      end: { x: PAGE_W - MARGIN, y: 34 },
      thickness: 0.4,
      color: BORDER,
    });
    p.drawText(sanitizeAscii(footerLabel), {
      x: MARGIN,
      y: 22,
      size: 7.2,
      font: fontRegular,
      color: MUTED,
    });
    drawTextRight(
      p,
      `Page ${idx + 1} of ${total}`,
      PAGE_W - MARGIN,
      22,
      7.4,
      fontRegular,
      MUTED
    );
  });
}

function buildHsnSummaryFromLines(items: InvoiceLineItem[]) {
  const map = new Map<
    string,
    { hsn: string; rate: number; taxable: number; cgst: number; sgst: number; igst: number; total: number }
  >();
  for (const it of items) {
    const hsn = (it.hsnCode || '').trim() || '-';
    const key = `${hsn}::${it.gstRatePercent}`;
    const cur = map.get(key) ?? { hsn, rate: it.gstRatePercent, taxable: 0, cgst: 0, sgst: 0, igst: 0, total: 0 };
    cur.taxable = roundCurrency(cur.taxable + it.taxableValue);
    cur.cgst = roundCurrency(cur.cgst + it.cgstAmount);
    cur.sgst = roundCurrency(cur.sgst + it.sgstAmount);
    cur.igst = roundCurrency(cur.igst + it.igstAmount);
    cur.total = roundCurrency(cur.cgst + cur.sgst + cur.igst);
    map.set(key, cur);
  }
  return Array.from(map.values());
}

function drawDocumentHeader(params: {
  page: PDFPage;
  business?: BusinessSnapshot | BusinessProfile;
  logoImage: PDFImage | null;
  title: string;
  subtitle?: string;
  headerColor?: ReturnType<typeof rgb>;
  docNumber: string;
  docDate: string;
  secondaryMeta: Array<{ label: string; value: string }>;
  bannerNotice?: string;
  statusLabel: string;
  fontRegular: PDFFont;
  fontBold: PDFFont;
}): number {
  const { page, fontRegular, fontBold } = params;
  const barColor = params.headerColor ?? NAVY;

  const titleText = sanitizeAscii(params.title).toUpperCase();
  const docNumText = sanitizeAscii(params.docNumber);
  const subText = sanitizeAscii(params.subtitle);
  const rightW = Math.max(
    fontBold.widthOfTextAtSize(titleText, 13),
    fontBold.widthOfTextAtSize(docNumText, 9.2),
    subText ? fontRegular.widthOfTextAtSize(subText, 7.6) : 0
  );

  let titleX = MARGIN;
  if (params.logoImage) {
    titleX = MARGIN + 58;
  }
  const maxLeftW = Math.max(190, PAGE_W - MARGIN - rightW - 22 - titleX);
  const bizName = sanitizeAscii(
    params.business?.legalName || params.business?.tradeName || 'STONELEDGER ERP'
  );
  const bizLines = wrapText(bizName, fontBold, 12.6, maxLeftW).slice(0, 2);
  const hasTradeName = Boolean(
    params.business?.tradeName && params.business.tradeName !== params.business.legalName
  );
  const barH = bizLines.length > 1 ? (hasTradeName ? 90 : 84) : 76;

  page.drawRectangle({ x: 0, y: PAGE_H - barH, width: PAGE_W, height: barH, color: barColor });

  if (params.logoImage) {
    const scaled = params.logoImage.scaleToFit(46, 46);
    const boxY = PAGE_H - Math.round((barH + 48) / 2);
    page.drawRectangle({
      x: MARGIN,
      y: boxY,
      width: 48,
      height: 48,
      color: WHITE,
    });
    page.drawImage(params.logoImage, {
      x: MARGIN + (48 - scaled.width) / 2,
      y: boxY + (48 - scaled.height) / 2,
      width: scaled.width,
      height: scaled.height,
    });
  }

  let leftHeaderY = PAGE_H - (bizLines.length > 1 ? 24 : 29);
  for (const line of bizLines) {
    page.drawText(line, {
      x: titleX,
      y: leftHeaderY,
      size: 12.6,
      font: fontBold,
      color: WHITE,
    });
    leftHeaderY -= 14;
  }

  if (hasTradeName && params.business?.tradeName) {
    const tnLines = wrapText(params.business.tradeName, fontRegular, 8.2, maxLeftW).slice(0, 1);
    page.drawText(tnLines[0] || '', {
      x: titleX,
      y: leftHeaderY + 1,
      size: 8.2,
      font: fontRegular,
      color: rgb(0.84, 0.89, 0.96),
    });
    leftHeaderY -= 11.5;
  }

  const taxIdParts = [
    params.business?.gstin ? `GSTIN: ${params.business.gstin}` : '',
    params.business?.pan ? `PAN: ${params.business.pan}` : '',
  ].filter(Boolean);
  if (taxIdParts.length > 0) {
    page.drawText(sanitizeAscii(taxIdParts.join('  |  ')), {
      x: titleX,
      y: Math.min(leftHeaderY + 1, PAGE_H - barH + 14),
      size: 8.0,
      font: fontRegular,
      color: rgb(0.86, 0.91, 0.98),
    });
  }

  drawTextRight(page, titleText, PAGE_W - MARGIN, PAGE_H - 28, 13, fontBold, WHITE);
  drawTextRight(page, docNumText, PAGE_W - MARGIN, PAGE_H - 44, 9.2, fontBold, rgb(0.92, 0.95, 1));
  if (subText) {
    drawTextRight(page, subText, PAGE_W - MARGIN, PAGE_H - 58, 7.6, fontRegular, rgb(0.84, 0.89, 0.96));
  }

  let y = PAGE_H - barH - 16;

  if (params.bannerNotice) {
    const bLines = wrapText(params.bannerNotice, fontBold, 7.6, CONTENT_W - 18);
    const bH = Math.max(20, 9 + bLines.length * 10);
    page.drawRectangle({
      x: MARGIN,
      y: y - bH + 4,
      width: CONTENT_W,
      height: bH,
      color: AMBER_BG,
      borderColor: AMBER_BORDER,
      borderWidth: 0.75,
    });
    let by = y - 6.5;
    for (const bl of bLines) {
      page.drawText(bl, {
        x: MARGIN + 9,
        y: by,
        size: 7.6,
        font: fontBold,
        color: AMBER_TEXT,
      });
      by -= 10;
    }
    y -= bH + 8;
  }

  // Left: Business address & contact; Right: Document dates/meta
  let leftY = y;
  const bizAddr = formatAddressLines(params.business?.address);
  for (const line of bizAddr.slice(0, 3)) {
    page.drawText(line, { x: MARGIN, y: leftY, size: 8, font: fontRegular, color: MUTED });
    leftY -= 11;
  }
  const contactParts = [
    params.business?.mobile ? `Ph: ${params.business.mobile}` : '',
    params.business?.email || '',
  ].filter(Boolean);
  if (contactParts.length > 0) {
    page.drawText(sanitizeAscii(contactParts.join('  |  ')), {
      x: MARGIN,
      y: leftY,
      size: 8,
      font: fontRegular,
      color: MUTED,
    });
    leftY -= 11;
  }

  let rightY = y;
  drawTextRight(
    page,
    `Date: ${formatDateIN(params.docDate, 'DD MMM YYYY')}`,
    PAGE_W - MARGIN,
    rightY,
    8.2,
    fontBold,
    SLATE_TEXT
  );
  rightY -= 11;
  for (const m of params.secondaryMeta) {
    if (!m.value) continue;
    drawTextRight(
      page,
      `${m.label}: ${m.value}`,
      PAGE_W - MARGIN,
      rightY,
      7.9,
      fontRegular,
      SLATE_TEXT
    );
    rightY -= 10.5;
  }
  drawTextRight(page, `Status: ${params.statusLabel}`, PAGE_W - MARGIN, rightY, 7.9, fontBold, BLUE);
  rightY -= 10.5;

  y = Math.min(leftY, rightY) - 4;
  page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.7, color: BORDER });
  return y - 10;
}

function drawTwoColumnBoxes(params: {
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
  const colW = (CONTENT_W - 12) / 2;
  const maxTextW = colW - 16;

  const wrappedLeft: string[] = [];
  for (const line of params.leftLines.filter(Boolean)) {
    wrappedLeft.push(...wrapText(line, fontRegular, 7.8, maxTextW));
  }
  const wrappedRight: string[] = [];
  for (const line of params.rightLines.filter(Boolean)) {
    wrappedRight.push(...wrapText(line, fontRegular, 7.8, maxTextW));
  }

  const maxLines = Math.max(wrappedLeft.length, wrappedRight.length, 2);
  const boxH = 21 + maxLines * 9.8;

  page.drawRectangle({
    x: MARGIN,
    y: y - boxH,
    width: colW,
    height: boxH,
    color: LIGHT_BG,
    borderColor: BORDER,
    borderWidth: 0.65,
  });
  page.drawRectangle({
    x: MARGIN + colW + 12,
    y: y - boxH,
    width: colW,
    height: boxH,
    color: LIGHT_BG,
    borderColor: BORDER,
    borderWidth: 0.65,
  });

  page.drawText(sanitizeAscii(params.leftTitle), {
    x: MARGIN + 8,
    y: y - 12,
    size: 7.4,
    font: fontBold,
    color: NAVY,
  });
  page.drawText(sanitizeAscii(params.rightTitle), {
    x: MARGIN + colW + 20,
    y: y - 12,
    size: 7.4,
    font: fontBold,
    color: NAVY,
  });

  let ly = y - 22.5;
  wrappedLeft.forEach((line, idx) => {
    page.drawText(line, {
      x: MARGIN + 8,
      y: ly,
      size: 7.7,
      font: idx === 0 ? fontBold : fontRegular,
      color: SLATE_TEXT,
    });
    ly -= 9.8;
  });

  let ry = y - 22.5;
  wrappedRight.forEach((line, idx) => {
    page.drawText(line, {
      x: MARGIN + colW + 20,
      y: ry,
      size: 7.7,
      font: idx === 0 ? fontBold : fontRegular,
      color: SLATE_TEXT,
    });
    ry -= 9.8;
  });

  return y - boxH - 9;
}

function drawDispatchStrip(
  page: PDFPage,
  y: number,
  fields: Array<{ label: string; value: string }>,
  fontRegular: PDFFont,
  fontBold: PDFFont
): number {
  const present = fields.filter((f) => sanitizeAscii(f.value).length > 0);
  if (present.length === 0) return y;
  const h = 24;
  page.drawRectangle({
    x: MARGIN,
    y: y - h,
    width: CONTENT_W,
    height: h,
    color: LIGHT_BG,
    borderColor: BORDER,
    borderWidth: 0.6,
  });
  const colW = (CONTENT_W - 16) / present.length;
  present.forEach((f, idx) => {
    const x = MARGIN + 8 + idx * colW;
    page.drawText(sanitizeAscii(f.label).toUpperCase(), {
      x,
      y: y - 9.5,
      size: 6.4,
      font: fontRegular,
      color: MUTED,
    });
    const maxW = colW - 8;
    const line = wrapText(f.value, fontBold, 7.6, maxW)[0] || '';
    page.drawText(line, {
      x,
      y: y - 19,
      size: 7.6,
      font: fontBold,
      color: SLATE_TEXT,
    });
  });
  return y - h - 10;
}

function drawGstItemsTable(params: {
  pdfDoc: PDFDocument;
  page: PDFPage;
  y: number;
  items: InvoiceLineItem[];
  isInterState: boolean;
  fontRegular: PDFFont;
  fontBold: PDFFont;
}): { page: PDFPage; y: number } {
  let { page, y } = params;
  const { fontRegular, fontBold } = params;

  // Carefully balanced column widths summing to CONTENT_W (527.28pt)
  const colSpecs = [
    { label: '#', x: MARGIN + 4, w: 14, right: false },
    { label: 'Description of Goods / Service', x: MARGIN + 20, w: 146, right: false },
    { label: 'HSN/SAC', x: MARGIN + 168, w: 46, right: false },
    { label: 'Qty', x: MARGIN + 216, w: 48, right: true },
    { label: 'Rate', x: MARGIN + 267, w: 51, right: true },
    { label: 'Disc.', x: MARGIN + 321, w: 41, right: true },
    { label: 'Taxable', x: MARGIN + 365, w: 62, right: true },
    { label: 'GST', x: MARGIN + 430, w: 28, right: true },
    { label: 'Total (INR)', x: MARGIN + 461, w: CONTENT_W - 465, right: true },
  ];

  const drawHeaderRow = (target: PDFPage, topY: number) => {
    target.drawRectangle({ x: MARGIN, y: topY - 21, width: CONTENT_W, height: 21, color: NAVY });
    for (const c of colSpecs) {
      if (c.right) {
        drawTextRight(target, c.label, c.x + c.w, topY - 13.5, 7.2, fontBold, WHITE);
      } else {
        target.drawText(c.label, { x: c.x, y: topY - 13.5, size: 7.2, font: fontBold, color: WHITE });
      }
    }
    return topY - 21;
  };

  y = drawHeaderRow(page, y);

  let sumTaxable = 0;
  let sumDisc = 0;
  let sumTotal = 0;

  params.items.forEach((item, idx) => {
    const descLines = wrapText(item.productName, fontBold, 7.8, colSpecs[1].w - 4);
    const subLines = item.description
      ? wrapText(item.description, fontRegular, 7.0, colSpecs[1].w - 4)
      : [];
    const taxNote = params.isInterState
      ? `IGST ${item.igstRate || item.gstRatePercent}%: ${fmtNum(item.igstAmount)}`
      : `CGST ${fmtNum(item.cgstAmount)} | SGST ${fmtNum(item.sgstAmount)}`;
    const contentLineCount = Math.max(2, descLines.length + subLines.length + 1);
    const rowH = Math.max(26, contentLineCount * 9.6 + 8);

    if (y - rowH < FOOTER_SAFE_Y + 34) {
      page = params.pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = drawHeaderRow(page, PAGE_H - MARGIN);
    }

    if (idx % 2 === 1) {
      page.drawRectangle({ x: MARGIN, y: y - rowH, width: CONTENT_W, height: rowH, color: ZEBRA_BG });
    }

    const textY = y - 11.5;
    page.drawText(String(idx + 1), { x: colSpecs[0].x, y: textY, size: 7.4, font: fontRegular, color: MUTED });

    let dy = textY;
    for (const dl of descLines) {
      page.drawText(dl, { x: colSpecs[1].x, y: dy, size: 7.8, font: fontBold, color: SLATE_TEXT });
      dy -= 9.5;
    }
    for (const sl of subLines) {
      page.drawText(sl, { x: colSpecs[1].x, y: dy, size: 7.0, font: fontRegular, color: MUTED });
      dy -= 8.8;
    }
    page.drawText(sanitizeAscii(taxNote), { x: colSpecs[1].x, y: dy, size: 6.9, font: fontRegular, color: MUTED });

    page.drawText(sanitizeAscii(item.hsnCode || '-'), {
      x: colSpecs[2].x,
      y: textY,
      size: 7.3,
      font: fontRegular,
      color: SLATE_TEXT,
    });

    const unitLbl = getDisplayUnitLabel(item.unit, item.customUnitLabel);
    const totalDisc = roundCurrency((item.discountAmount ?? 0) + (item.orderDiscountShare ?? 0));
    sumTaxable = roundCurrency(sumTaxable + item.taxableValue);
    sumDisc = roundCurrency(sumDisc + totalDisc);
    sumTotal = roundCurrency(sumTotal + item.lineTotal);

    drawTextRight(page, `${item.quantity} ${unitLbl}`, colSpecs[3].x + colSpecs[3].w, textY, 7.2, fontRegular);
    drawTextRight(page, fmtNum(item.rate), colSpecs[4].x + colSpecs[4].w, textY, 7.2, fontRegular);
    drawTextRight(page, totalDisc > 0 ? fmtNum(totalDisc) : '-', colSpecs[5].x + colSpecs[5].w, textY, 7.1, fontRegular, MUTED);
    drawTextRight(page, fmtNum(item.taxableValue), colSpecs[6].x + colSpecs[6].w, textY, 7.2, fontRegular);
    drawTextRight(page, `${item.gstRatePercent}%`, colSpecs[7].x + colSpecs[7].w, textY, 7.1, fontRegular, MUTED);
    drawTextRight(page, fmtNum(item.lineTotal), colSpecs[8].x + colSpecs[8].w, textY, 7.4, fontBold);

    y -= rowH;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.4, color: BORDER });
  });

  // Compact table totals footer row
  if (params.items.length > 0) {
    if (y - 19 < FOOTER_SAFE_Y + 12) {
      page = params.pdfDoc.addPage([PAGE_W, PAGE_H]);
      y = PAGE_H - MARGIN;
    }
    page.drawRectangle({ x: MARGIN, y: y - 18, width: CONTENT_W, height: 18, color: LIGHT_BG, borderColor: BORDER, borderWidth: 0.5 });
    page.drawText('Items Total', { x: colSpecs[1].x, y: y - 12, size: 7.4, font: fontBold, color: NAVY });
    drawTextRight(page, sumDisc > 0 ? fmtNum(sumDisc) : '-', colSpecs[5].x + colSpecs[5].w, y - 12, 7.2, fontBold, MUTED);
    drawTextRight(page, fmtNum(sumTaxable), colSpecs[6].x + colSpecs[6].w, y - 12, 7.2, fontBold, NAVY);
    drawTextRight(page, fmtNum(sumTotal), colSpecs[8].x + colSpecs[8].w, y - 12, 7.4, fontBold, NAVY);
    y -= 18;
  }

  return { page, y: y - 12 };
}

function ensureSpace(pdfDoc: PDFDocument, page: PDFPage, y: number, needed: number): { page: PDFPage; y: number } {
  if (y - needed < FOOTER_SAFE_Y) {
    const next = pdfDoc.addPage([PAGE_W, PAGE_H]);
    return { page: next, y: PAGE_H - MARGIN };
  }
  return { page, y };
}

function drawTotalsHsnAndFooter(params: {
  pdfDoc: PDFDocument;
  page: PDFPage;
  y: number;
  items: InvoiceLineItem[];
  subtotal: number;
  discountTotal: number;
  taxableValue: number;
  cgstTotal: number;
  sgstTotal: number;
  igstTotal: number;
  isInterState: boolean;
  roundOff: number;
  totalAmount: number;
  paidAmount?: number;
  balanceDue?: number;
  amountInWords: string;
  business?: BusinessSnapshot | BusinessProfile;
  signatureImage: PDFImage | null;
  terms?: string;
  declaration?: string;
  extraNotes?: string[];
  signatoryLabel?: string;
  fontRegular: PDFFont;
  fontBold: PDFFont;
}) {
  let { page, y } = params;
  const { fontRegular, fontBold } = params;

  // Totals block (always keep intact on one page)
  ({ page, y } = ensureSpace(params.pdfDoc, page, y, 150));
  const totalsTop = y;

  // Left: Amount in Words + Supply note
  const leftW = CONTENT_W - 228;
  page.drawText('Amount in Words (INR)', { x: MARGIN, y: totalsTop, size: 7.6, font: fontBold, color: NAVY });
  let ly = totalsTop - 12;
  for (const wl of wrapText(params.amountInWords, fontBold, 8.1, leftW)) {
    page.drawText(wl, { x: MARGIN, y: ly, size: 8.1, font: fontBold, color: SLATE_TEXT });
    ly -= 11;
  }

  ly -= 5;
  page.drawText(
    params.isInterState
      ? 'Supply Type: Inter-State (IGST applicable)'
      : 'Supply Type: Intra-State (CGST + SGST applicable)',
    { x: MARGIN, y: ly, size: 7.4, font: fontRegular, color: MUTED }
  );
  ly -= 12;

  for (const note of params.extraNotes ?? []) {
    for (const nl of wrapText(note, fontRegular, 7.3, leftW)) {
      page.drawText(nl, { x: MARGIN, y: ly, size: 7.3, font: fontRegular, color: MUTED });
      ly -= 9.8;
    }
  }

  // Right: Totals summary table
  const boxW = 212;
  const boxX = PAGE_W - MARGIN - boxW;
  let ry = totalsTop;
  const addRow = (label: string, val: string, opts?: { bold?: boolean; color?: ReturnType<typeof rgb> }) => {
    const bold = opts?.bold ?? false;
    const valColor = opts?.color ?? (bold ? NAVY : SLATE_TEXT);
    page.drawText(label, {
      x: boxX + 6,
      y: ry,
      size: 7.9,
      font: bold ? fontBold : fontRegular,
      color: bold ? NAVY : MUTED,
    });
    drawTextRight(
      page,
      val,
      PAGE_W - MARGIN - 6,
      ry,
      7.9,
      bold ? fontBold : fontRegular,
      valColor
    );
    ry -= 12.5;
  };

  addRow('Subtotal (Gross)', pdfINR(params.subtotal));
  if (params.discountTotal > 0) {
    addRow('Total Discount', `- ${pdfINR(params.discountTotal)}`);
  }
  addRow('Taxable Value', pdfINR(params.taxableValue), { bold: true });
  if (params.isInterState) {
    addRow('IGST Total', pdfINR(params.igstTotal));
  } else {
    addRow('CGST Total', pdfINR(params.cgstTotal));
    addRow('SGST Total', pdfINR(params.sgstTotal));
  }
  if (params.roundOff !== 0) {
    addRow('Round Off', pdfINR(params.roundOff));
  }

  // Highlighted Grand Total bar — zero overlap between rule and text
  const gtH = 22;
  const gtTop = ry - 2;
  page.drawRectangle({
    x: boxX,
    y: gtTop - gtH + 9,
    width: boxW,
    height: gtH,
    color: NAVY,
  });
  page.drawText('GRAND TOTAL', {
    x: boxX + 8,
    y: gtTop - 5.5,
    size: 8.6,
    font: fontBold,
    color: WHITE,
  });
  drawTextRight(
    page,
    pdfINR(params.totalAmount),
    PAGE_W - MARGIN - 8,
    gtTop - 5.5,
    9.4,
    fontBold,
    WHITE
  );
  ry = gtTop - gtH - 2;

  if ((params.paidAmount ?? 0) > 0) {
    addRow('Amount Received', pdfINR(params.paidAmount ?? 0), { color: rgb(0.024, 0.373, 0.275) });
    addRow('Balance Due', pdfINR(params.balanceDue ?? Math.max(0, params.totalAmount - (params.paidAmount ?? 0))), {
      bold: true,
      color: (params.balanceDue ?? 0) > 0.01 ? AMBER_TEXT : rgb(0.024, 0.373, 0.275),
    });
  }

  y = Math.min(ly, ry) - 10;

  // HSN / SAC Summary Table
  const hsnRows = buildHsnSummaryFromLines(params.items);
  if (hsnRows.length > 0) {
    const needed = 50 + hsnRows.length * 14.5;
    ({ page, y } = ensureSpace(params.pdfDoc, page, y, needed));

    page.drawText('HSN / SAC Tax Summary', { x: MARGIN, y, size: 7.6, font: fontBold, color: NAVY });
    y -= 10;
    page.drawRectangle({ x: MARGIN, y: y - 16, width: CONTENT_W, height: 16, color: LIGHT_BG, borderColor: BORDER, borderWidth: 0.5 });
    page.drawText('HSN/SAC', { x: MARGIN + 6, y: y - 11, size: 7.1, font: fontBold, color: NAVY });
    drawTextRight(page, 'Taxable Value', MARGIN + 190, y - 11, 7.1, fontBold, NAVY);
    drawTextRight(page, 'GST Rate', MARGIN + 245, y - 11, 7.1, fontBold, NAVY);
    if (params.isInterState) {
      drawTextRight(page, 'IGST Amount', MARGIN + 395, y - 11, 7.1, fontBold, NAVY);
    } else {
      drawTextRight(page, 'CGST Amount', MARGIN + 325, y - 11, 7.1, fontBold, NAVY);
      drawTextRight(page, 'SGST Amount', MARGIN + 410, y - 11, 7.1, fontBold, NAVY);
    }
    drawTextRight(page, 'Total Tax (INR)', PAGE_W - MARGIN - 6, y - 11, 7.1, fontBold, NAVY);
    y -= 16;

    let hsnTaxableSum = 0;
    let hsnCgstSum = 0;
    let hsnSgstSum = 0;
    let hsnIgstSum = 0;
    let hsnTotalSum = 0;

    for (const row of hsnRows) {
      hsnTaxableSum = roundCurrency(hsnTaxableSum + row.taxable);
      hsnCgstSum = roundCurrency(hsnCgstSum + row.cgst);
      hsnSgstSum = roundCurrency(hsnSgstSum + row.sgst);
      hsnIgstSum = roundCurrency(hsnIgstSum + row.igst);
      hsnTotalSum = roundCurrency(hsnTotalSum + row.total);

      page.drawText(row.hsn, { x: MARGIN + 6, y: y - 10, size: 7.2, font: fontRegular, color: SLATE_TEXT });
      drawTextRight(page, fmtNum(row.taxable), MARGIN + 190, y - 10, 7.2, fontRegular);
      drawTextRight(page, `${row.rate}%`, MARGIN + 245, y - 10, 7.2, fontRegular, MUTED);
      if (params.isInterState) {
        drawTextRight(page, fmtNum(row.igst), MARGIN + 395, y - 10, 7.2, fontRegular);
      } else {
        drawTextRight(page, fmtNum(row.cgst), MARGIN + 325, y - 10, 7.2, fontRegular);
        drawTextRight(page, fmtNum(row.sgst), MARGIN + 410, y - 10, 7.2, fontRegular);
      }
      drawTextRight(page, fmtNum(row.total), PAGE_W - MARGIN - 6, y - 10, 7.2, fontBold);
      y -= 14;
      page.drawLine({ start: { x: MARGIN, y }, end: { x: PAGE_W - MARGIN, y }, thickness: 0.35, color: BORDER });
    }

    // HSN Total row
    page.drawRectangle({ x: MARGIN, y: y - 15, width: CONTENT_W, height: 15, color: ZEBRA_BG, borderColor: BORDER, borderWidth: 0.45 });
    page.drawText('Total', { x: MARGIN + 6, y: y - 10.5, size: 7.2, font: fontBold, color: NAVY });
    drawTextRight(page, fmtNum(hsnTaxableSum), MARGIN + 190, y - 10.5, 7.2, fontBold, NAVY);
    if (params.isInterState) {
      drawTextRight(page, fmtNum(hsnIgstSum), MARGIN + 395, y - 10.5, 7.2, fontBold, NAVY);
    } else {
      drawTextRight(page, fmtNum(hsnCgstSum), MARGIN + 325, y - 10.5, 7.2, fontBold, NAVY);
      drawTextRight(page, fmtNum(hsnSgstSum), MARGIN + 410, y - 10.5, 7.2, fontBold, NAVY);
    }
    drawTextRight(page, fmtNum(hsnTotalSum), PAGE_W - MARGIN - 6, y - 10.5, 7.2, fontBold, NAVY);
    y -= 23;
  }

  // Bank Details, Terms, Declarations & Authorized Signatory
  ({ page, y } = ensureSpace(params.pdfDoc, page, y, 92));
  const bottomTop = y;
  const sigBoxW = 178;
  const sigBoxX = PAGE_W - MARGIN - sigBoxW;
  const infoW = CONTENT_W - sigBoxW - 18;
  let iy = bottomTop;

  const bank = params.business?.bankDetails;
  if (bank && (bank.bankName || bank.accountNumber || bank.ifsc)) {
    page.drawText('Bank Details', { x: MARGIN, y: iy, size: 7.5, font: fontBold, color: NAVY });
    iy -= 10;
    const bankLine = [
      bank.bankName,
      bank.branch ? `(${bank.branch})` : '',
      bank.accountNumber ? `A/c: ${bank.accountNumber}` : '',
      bank.ifsc ? `IFSC: ${bank.ifsc}` : '',
    ]
      .filter(Boolean)
      .join(' | ');
    for (const bl of wrapText(bankLine, fontRegular, 7.1, infoW)) {
      page.drawText(bl, { x: MARGIN, y: iy, size: 7.1, font: fontRegular, color: SLATE_TEXT });
      iy -= 9.2;
    }
    iy -= 4;
  }

  if (params.terms) {
    page.drawText('Terms & Conditions', { x: MARGIN, y: iy, size: 7.5, font: fontBold, color: NAVY });
    iy -= 10;
    for (const tl of wrapText(params.terms, fontRegular, 6.9, infoW)) {
      page.drawText(tl, { x: MARGIN, y: iy, size: 6.9, font: fontRegular, color: MUTED });
      iy -= 8.8;
    }
    iy -= 4;
  }

  if (params.declaration) {
    page.drawText('Declaration', { x: MARGIN, y: iy, size: 7.5, font: fontBold, color: NAVY });
    iy -= 10;
    for (const dl of wrapText(params.declaration, fontRegular, 6.9, infoW)) {
      page.drawText(dl, { x: MARGIN, y: iy, size: 6.9, font: fontRegular, color: MUTED });
      iy -= 8.8;
    }
  }

  // Right signatory box — wrapped strictly within sigBoxW so it never overlaps left text
  const sigLabelTop = params.signatoryLabel
    ? params.signatoryLabel
    : params.business?.legalName
    ? `For ${params.business.legalName}`
    : 'For Authorized Signatory';
  const sigLabelSub = params.signatoryLabel
    ? ''
    : params.business?.authorizedSignatory || 'Authorized Signatory';

  const sigTitleLines = wrapText(sigLabelTop, fontBold, 7.2, sigBoxW - 4).slice(0, 2);
  let sy = bottomTop;
  for (const sl of sigTitleLines) {
    drawTextRight(page, sl, PAGE_W - MARGIN, sy, 7.2, fontBold, NAVY);
    sy -= 9.5;
  }

  const sigLineY = Math.min(sy - 36, bottomTop - 52);
  if (params.signatureImage) {
    const scaled = params.signatureImage.scaleToFit(120, 30);
    page.drawImage(params.signatureImage, {
      x: PAGE_W - MARGIN - scaled.width - 8,
      y: sigLineY + 4,
      width: scaled.width,
      height: scaled.height,
    });
  }
  page.drawLine({
    start: { x: sigBoxX, y: sigLineY },
    end: { x: PAGE_W - MARGIN, y: sigLineY },
    thickness: 0.55,
    color: MUTED,
  });
  if (sigLabelSub) {
    drawTextRight(
      page,
      sigLabelSub,
      PAGE_W - MARGIN,
      sigLineY - 10.5,
      7.1,
      fontRegular,
      SLATE_TEXT
    );
  }
}

function modelDisplay(model: string): string {
  if (model === 'commission_agency') return 'Commission / Agency';
  if (model === 'bill_to_ship_to') return 'Bill-to / Ship-to';
  return 'Purchase & Resale';
}

export async function generateSalesDocumentPdf(
  doc: SalesInvoice,
  businessFallback?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  const biz = doc.businessSnapshot?.legalName ? doc.businessSnapshot : businessFallback;
  const logoImage = await tryEmbedImage(pdfDoc, biz?.logoDataUrl);
  const signatureImage = await tryEmbedImage(pdfDoc, businessFallback?.signatureDataUrl);

  const isProforma = doc.documentKind === 'proforma_invoice';
  const isCreditNote = doc.documentKind === 'credit_note';
  const isDebitNote = doc.documentKind === 'debit_note';

  const title = isProforma
    ? 'PROFORMA INVOICE'
    : isCreditNote
    ? 'CREDIT NOTE'
    : isDebitNote
    ? 'DEBIT NOTE'
    : 'TAX INVOICE';

  const subtitle = isProforma
    ? 'NOT A TAX INVOICE'
    : isCreditNote || isDebitNote
    ? `Ref: ${doc.originalInvoiceNumber || 'N/A'}`
    : doc.reverseCharge
    ? 'Reverse Charge: Yes'
    : 'Original for Recipient';

  const bannerNotice = isProforma
    ? 'PROFORMA INVOICE - NOT A FINALIZED TAX INVOICE. NO STATUTORY TAX OR RECEIVABLE CLAIM IS CREATED.'
    : doc.status === 'draft'
    ? 'DRAFT DOCUMENT - FINAL INVOICE NUMBER NOT YET ASSIGNED.'
    : doc.status === 'cancelled'
    ? `CANCELLED DOCUMENT - REASON: ${doc.cancellationReason || 'Cancelled'}`
    : undefined;

  const secondaryMeta: Array<{ label: string; value: string }> = [
    ...(doc.dueDate && !isCreditNote && !isDebitNote
      ? [{ label: 'Due Date', value: formatDateIN(doc.dueDate, 'DD MMM YYYY') }]
      : []),
    ...(doc.salesOrderNumber ? [{ label: 'Sales Order', value: doc.salesOrderNumber }] : []),
    ...(doc.sourceProformaNumber ? [{ label: 'Proforma Ref', value: doc.sourceProformaNumber }] : []),
    ...(doc.originalInvoiceNumber ? [{ label: 'Original Inv', value: doc.originalInvoiceNumber }] : []),
    ...(doc.placeOfSupplyStateCode
      ? [
          {
            label: 'Place of Supply',
            value: doc.placeOfSupplyStateName
              ? `${doc.placeOfSupplyStateName} (${doc.placeOfSupplyStateCode})`
              : `State Code ${doc.placeOfSupplyStateCode}`,
          },
        ]
      : []),
  ];

  let y = drawDocumentHeader({
    page,
    business: biz,
    logoImage,
    title,
    subtitle,
    headerColor: isProforma ? SLATE_HDR : NAVY,
    docNumber: doc.invoiceNumber,
    docDate: doc.invoiceDate,
    secondaryMeta,
    bannerNotice,
    statusLabel: doc.status.replace('_', ' ').toUpperCase(),
    fontRegular,
    fontBold,
  });

  const billToLines = [
    doc.billToSnapshot.legalName,
    doc.billToSnapshot.gstin ? `GSTIN: ${doc.billToSnapshot.gstin}` : 'Unregistered Buyer',
    ...formatAddressLines(doc.billToSnapshot.address),
    doc.billToSnapshot.mobile ? `Ph: ${doc.billToSnapshot.mobile}` : '',
  ].filter(Boolean);

  const shipToLines = [
    doc.shipToSnapshot.legalName,
    doc.shipToSnapshot.address?.label ? `Site: ${doc.shipToSnapshot.address.label}` : '',
    ...formatAddressLines(doc.shipToSnapshot.address),
    `Transaction: ${modelDisplay(doc.transactionModel)}`,
    doc.supplierNameSnapshot ? `Principal / Mill: ${doc.supplierNameSnapshot}` : '',
  ].filter(Boolean);

  y = drawTwoColumnBoxes({
    page,
    y,
    leftTitle: isCreditNote || isDebitNote ? 'PARTY DETAILS (BILL TO)' : 'BILL TO PARTY',
    leftLines: billToLines,
    rightTitle: 'SHIP TO / DELIVERY ADDRESS',
    rightLines: shipToLines,
    fontRegular,
    fontBold,
  });

  if (doc.vehicleNumber || doc.transporterName || doc.dispatchUids?.length) {
    y = drawDispatchStrip(
      page,
      y,
      [
        { label: 'Vehicle No.', value: doc.vehicleNumber || '-' },
        { label: 'Transporter', value: doc.transporterName || '-' },
        { label: 'Payment Terms', value: doc.paymentTermsDays ? `${doc.paymentTermsDays} Days` : 'As Agreed' },
        { label: 'Dispatches Linked', value: doc.dispatchUids?.length ? String(doc.dispatchUids.length) : '-' },
      ],
      fontRegular,
      fontBold
    );
  }

  const tableResult = drawGstItemsTable({
    pdfDoc,
    page,
    y,
    items: doc.items,
    isInterState: doc.isInterState,
    fontRegular,
    fontBold,
  });

  const extraNotes: string[] = [];
  if (doc.adjustmentReason) {
    extraNotes.push(
      `Adjustment (${doc.adjustmentType || 'partial'}): ${doc.adjustmentReason}`
    );
  }
  if (doc.notes) extraNotes.push(`Notes: ${doc.notes}`);
  if (doc.reverseCharge) extraNotes.push('Tax payable under Reverse Charge Mechanism: Yes.');

  drawTotalsHsnAndFooter({
    pdfDoc,
    page: tableResult.page,
    y: tableResult.y,
    items: doc.items,
    subtotal: doc.subtotal ?? doc.taxableValue + (doc.discountTotal ?? 0),
    discountTotal: doc.discountTotal ?? 0,
    taxableValue: doc.taxableValue,
    cgstTotal: doc.cgstTotal,
    sgstTotal: doc.sgstTotal,
    igstTotal: doc.igstTotal,
    isInterState: doc.isInterState,
    roundOff: doc.roundOff,
    totalAmount: doc.totalAmount,
    paidAmount: !isProforma && !isCreditNote && !isDebitNote ? doc.receivedAmount : undefined,
    balanceDue: !isProforma && !isCreditNote && !isDebitNote ? doc.balanceDue : undefined,
    amountInWords: doc.amountInWords || amountToWordsINR(doc.totalAmount),
    business: biz,
    signatureImage,
    terms: doc.termsAndConditions,
    declaration: doc.declaration,
    extraNotes,
    signatoryLabel: isProforma ? 'Prepared By (Proforma Only)' : undefined,
    fontRegular,
    fontBold,
  });

  stampPageNumbers(
    pdfDoc,
    fontRegular,
    isProforma
      ? 'PROFORMA INVOICE (Not a Tax Invoice) | Generated offline by STONELEDGER ERP'
      : 'Generated offline by STONELEDGER ERP | Computer-generated document'
  );

  return pdfDoc.save();
}

export async function generatePurchaseInvoiceRecordPdf(
  record: PurchaseInvoice,
  businessFallback?: BusinessProfile
): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.addPage([PAGE_W, PAGE_H]);

  const biz = record.businessSnapshot?.legalName ? record.businessSnapshot : businessFallback;
  const logoImage = await tryEmbedImage(pdfDoc, biz?.logoDataUrl);

  const secondaryMeta: Array<{ label: string; value: string }> = [
    { label: 'Supplier Inv No', value: record.supplierInvoiceNumber },
    ...(record.supplierInvoiceDate
      ? [{ label: 'Supplier Inv Date', value: formatDateIN(record.supplierInvoiceDate, 'DD MMM YYYY') }]
      : []),
    ...(record.purchaseOrderNumber ? [{ label: 'Linked PO', value: record.purchaseOrderNumber }] : []),
    ...(record.dueDate ? [{ label: 'Due Date', value: formatDateIN(record.dueDate, 'DD MMM YYYY') }] : []),
    ...(record.placeOfSupplyStateCode
      ? [
          {
            label: 'Place of Supply',
            value: record.placeOfSupplyStateName
              ? `${record.placeOfSupplyStateName} (${record.placeOfSupplyStateCode})`
              : `State Code ${record.placeOfSupplyStateCode}`,
          },
        ]
      : []),
  ];

  const bannerNotice = record.hasMismatch
    ? `SUPPLIER BILL RECORD - ${record.mismatches?.length ?? 0} MISMATCH(ES) DETECTED AGAINST LINKED PO. NOT A SALES TAX INVOICE.`
    : 'SUPPLIER BILL RECORD (INWARD PURCHASE) - NOT A SALES TAX INVOICE ISSUED BY THIS BUSINESS.';

  let y = drawDocumentHeader({
    page,
    business: biz,
    logoImage,
    title: 'PURCHASE INVOICE RECORD',
    subtitle: `Supplier Bill: ${record.supplierInvoiceNumber}`,
    headerColor: SLATE_HDR,
    docNumber: record.invoiceNumber,
    docDate: record.invoiceDate,
    secondaryMeta,
    bannerNotice,
    statusLabel: record.status.replace('_', ' ').toUpperCase(),
    fontRegular,
    fontBold,
  });

  const supplierLines = [
    record.supplierSnapshot.legalName,
    record.supplierSnapshot.gstin ? `GSTIN: ${record.supplierSnapshot.gstin}` : 'Unregistered Supplier',
    ...formatAddressLines(record.supplierSnapshot.address),
    record.supplierSnapshot.mobile ? `Ph: ${record.supplierSnapshot.mobile}` : '',
  ].filter(Boolean);

  const buyerLines = [
    biz?.legalName || 'Our Business',
    biz?.gstin ? `GSTIN: ${biz.gstin}` : '',
    ...formatAddressLines(biz?.address),
    `Entry Source: ${record.entrySource === 'manual' ? 'Manual Supplier Bill Entry' : `From PO ${record.purchaseOrderNumber || ''}`}`,
  ].filter(Boolean);

  y = drawTwoColumnBoxes({
    page,
    y,
    leftTitle: 'SUPPLIER / FACTORY (BILL ISSUER)',
    leftLines: supplierLines,
    rightTitle: 'RECORDED BY (BUYER)',
    rightLines: buyerLines,
    fontRegular,
    fontBold,
  });

  const tableResult = drawGstItemsTable({
    pdfDoc,
    page,
    y,
    items: record.items,
    isInterState: record.isInterState,
    fontRegular,
    fontBold,
  });

  const extraNotes: string[] = [];
  if (record.hasMismatch && record.mismatches?.length) {
    extraNotes.push('PO vs Supplier Bill Mismatches:');
    for (const m of record.mismatches.slice(0, 5)) {
      extraNotes.push(`- ${m.message}`);
    }
    if (record.mismatchNote) {
      extraNotes.push(`Acknowledgement Note: ${record.mismatchNote}`);
    }
  }
  if (record.notes) extraNotes.push(`Notes: ${record.notes}`);

  drawTotalsHsnAndFooter({
    pdfDoc,
    page: tableResult.page,
    y: tableResult.y,
    items: record.items,
    subtotal: record.subtotal ?? record.taxableValue + (record.discountTotal ?? 0),
    discountTotal: record.discountTotal ?? 0,
    taxableValue: record.taxableValue,
    cgstTotal: record.cgstTotal,
    sgstTotal: record.sgstTotal,
    igstTotal: record.igstTotal,
    isInterState: record.isInterState,
    roundOff: record.roundOff,
    totalAmount: record.totalAmount,
    amountInWords: amountToWordsINR(record.totalAmount),
    business: biz,
    signatureImage: null,
    extraNotes,
    signatoryLabel: 'Recorded By (Internal Accounts Copy)',
    fontRegular,
    fontBold,
  });

  stampPageNumbers(
    pdfDoc,
    fontRegular,
    'INWARD PURCHASE RECORD (Supplier Bill) | Generated offline by STONELEDGER ERP'
  );

  return pdfDoc.save();
}
