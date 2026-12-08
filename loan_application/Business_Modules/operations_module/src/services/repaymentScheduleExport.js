import jsPDF from 'jspdf';
import LogoImage from '../../../../Core/src/assets/branding/SivelsFinanceLogo.jpg';
import { aggregateScheduleTotals, buildContinuousScheduleRows, formatDisbursementOrdinal, formatScheduleAmount, formatScheduleDate, formatScheduleNumber, getSchedulePaymentStatus } from '../components/RepaymentSchedule/ContinuousRepaymentSchedule';

const PAGE = Object.freeze({
  width: 297,
  margin: 12,
});

const MAX_PAGE_HEIGHT_MM = 5000;

const METRICS = Object.freeze({
  logoHeight: 15,
  headerGap: 6,
  cardHeight: 17,
  cardGap: 3,
  cardPadding: 3,
  labelValueGap: 2,
  summaryTableGap: 7,
  sectionHeight: 7,
  amountNoteHeight: 6,
  tableHeaderHeight: 10,
  installmentHeight: 8,
  markerHeight: 10,
  totalsHeight: 10,
  footerGap: 5,
  footerAreaHeight: 8,
});

const COLORS = Object.freeze({
  darkGreen: [23, 74, 47],
  greenText: [22, 101, 52],
  mutedGreen: [82, 121, 100],
  cardFill: [244, 248, 244],
  headerFill: [234, 242, 235],
  markerFill: [228, 241, 232],
  totalsFill: [240, 246, 241],
  border: [213, 227, 216],
  separator: [219, 231, 222],
  darkText: [38, 60, 46],
  footer: [107, 125, 113],
});

// These percentages are shared by the header, body and totals coordinates.
const COLUMN_WIDTHS = Object.freeze([0.07, 0.13, 0.14, 0.14, 0.13, 0.13, 0.14, 0.12]);

function readText(value) {
  return value === null || value === undefined || String(value).trim() === '' ? '-' : String(value);
}

function decimalToScaled(value, scale = 6) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const raw = String(value).replace(/,/g, '').trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) return null;
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  const fractionText = fraction.slice(0, scale).padEnd(scale, '0');
  const scaled = (BigInt(whole) * (10n ** BigInt(scale))) + BigInt(fractionText || '0');
  return negative ? -scaled : scaled;
}

function resolveDisbursementStatus(sanctionedLoanAmount, totalDisbursedAmount) {
  const sanctioned = Number(String(sanctionedLoanAmount ?? '').replace(/,/g, ''));
  const disbursed = Number(String(totalDisbursedAmount ?? '').replace(/,/g, ''));
  if (!Number.isFinite(sanctioned) || !Number.isFinite(disbursed) || sanctioned < 0 || disbursed < 0) return '-';
  return disbursed >= sanctioned ? 'Fully Disbursed' : 'Partially Disbursed';
}

function validateFinancialTotals(data) {
  const totalEmi = decimalToScaled(data.totalEmi);
  const totalInterest = decimalToScaled(data.totalInterest);
  const totalPrincipal = decimalToScaled(data.totalPrincipal);
  if (totalEmi === null || totalInterest === null || totalPrincipal === null) {
    return 'PDF export is unavailable because authoritative EMI, interest and principal totals are incomplete.';
  }
  if (totalEmi !== totalInterest + totalPrincipal) {
    return `PDF export is unavailable because authoritative totals do not reconcile: Total EMI ${formatScheduleAmount(data.totalEmi)} must equal Total Interest ${formatScheduleAmount(data.totalInterest)} plus Total Principal ${formatScheduleAmount(data.totalPrincipal)}.`;
  }
  return '';
}

function formatFrequencyLabel(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '-';
  return raw
    .replace(/[_-]+/g, ' ')
    .toLowerCase()
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function formatFinancialNumber(value) {
  const formatted = formatScheduleAmount(value);
  return formatted.startsWith('₹') ? formatted.slice(1) : formatted;
}

function formatSummaryAmount(value) {
  const formatted = formatFinancialNumber(value);
  return formatted === '-' ? '-' : `INR ${formatted}`;
}

function setTextColor(pdf, color) {
  pdf.setTextColor(color[0], color[1], color[2]);
}

function setDrawColor(pdf, color) {
  pdf.setDrawColor(color[0], color[1], color[2]);
}

function setFillColor(pdf, color) {
  pdf.setFillColor(color[0], color[1], color[2]);
}

function fontSizeMm(fontSize) {
  return fontSize * 0.352778;
}

function sanitizedNativeText(value) {
  return readText(value).replace(/—/g, '-').replace(/→/g, 'to');
}

function measureNativeText(pdf, value, fontSize, fontStyle = 'normal') {
  pdf.setFont('helvetica', fontStyle);
  pdf.setFontSize(fontSize);
  return pdf.getTextWidth(sanitizedNativeText(value));
}

function drawNativeText(pdf, value, x, baseline, {
  fontSize = 10,
  fontStyle = 'normal',
  color = COLORS.darkText,
  align = 'left',
} = {}) {
  const source = sanitizedNativeText(value);
  const totalWidth = measureNativeText(pdf, source, fontSize, fontStyle);
  const cursor = align === 'right' ? x - totalWidth : align === 'center' ? x - totalWidth / 2 : x;
  pdf.setFont('helvetica', fontStyle);
  pdf.setFontSize(fontSize);
  setTextColor(pdf, color);
  pdf.text(source, cursor, baseline);
  return totalWidth;
}

function drawFittedText(pdf, value, x, baseline, maxWidth, options = {}) {
  let fontSize = options.fontSize || 10;
  const minimumFontSize = options.minimumFontSize || 8;
  while (fontSize > minimumFontSize && measureNativeText(pdf, value, fontSize, options.fontStyle || 'normal') > maxWidth) {
    fontSize -= 0.25;
  }
  return drawNativeText(pdf, value, x, baseline, { ...options, fontSize });
}

function centeredBaseline(top, height, fontSize) {
  const heightMm = fontSizeMm(fontSize);
  return top + ((height - heightMm) / 2) + heightMm * 0.78;
}

function columns(geometry) {
  const result = [];
  let x = geometry.margin;
  COLUMN_WIDTHS.forEach((fraction) => {
    const width = geometry.contentWidth * fraction;
    result.push({ x, width, right: x + width });
    x += width;
  });
  return result;
}

function pageGeometry(pdf, expectedHeight) {
  const pageWidth = Number(pdf.internal.pageSize.getWidth());
  const pageHeight = Number(pdf.internal.pageSize.getHeight());
  const contentWidth = pageWidth - (PAGE.margin * 2);
  const rightBoundary = pageWidth - PAGE.margin;
  const tolerance = 0.01;
  if (!Number.isFinite(pageWidth) || !Number.isFinite(pageHeight)
    || Math.abs(pageWidth - PAGE.width) > tolerance
    || (expectedHeight != null && Math.abs(pageHeight - expectedHeight) > tolerance)
    || contentWidth <= 0) {
    throw new Error('PDF page dimensions are invalid for the repayment schedule layout.');
  }
  return {
    width: pageWidth,
    height: pageHeight,
    margin: PAGE.margin,
    contentWidth,
    rightBoundary,
  };
}

async function loadLogoImage() {
  if (typeof document === 'undefined') return null;
  const image = document.createElement('img');
  image.crossOrigin = 'anonymous';
  image.src = LogoImage;
  await new Promise((resolve) => {
    if (image.complete) {
      resolve();
      return;
    }
    image.addEventListener('load', resolve, { once: true });
    image.addEventListener('error', resolve, { once: true });
  });
  if (typeof image.decode === 'function') await image.decode().catch(() => undefined);
  return image.naturalWidth && image.naturalHeight ? image : null;
}

function drawHeader(pdf, data, logo, geometry) {
  const logoY = geometry.margin;
  const logoWidth = logo ? METRICS.logoHeight * (logo.naturalWidth / logo.naturalHeight) : 0;
  if (logo) pdf.addImage(logo, 'JPEG', geometry.margin, logoY, logoWidth, METRICS.logoHeight);
  const headingX = geometry.margin + (logo ? logoWidth + 5 : 0);
  setTextColor(pdf, COLORS.darkGreen);
  drawNativeText(pdf, 'SIVELS Finance', headingX, logoY + 7.2, { fontSize: 20, fontStyle: 'bold', color: COLORS.darkGreen });
  drawNativeText(pdf, `Loan Repayment Schedule${data.isPreview ? ' - DRAFT' : ''}`, headingX, logoY + 13.3, { fontSize: 15, fontStyle: 'normal', color: COLORS.mutedGreen });
  setDrawColor(pdf, COLORS.darkGreen);
  pdf.setLineWidth(0.55);
  pdf.line(geometry.margin, logoY + METRICS.logoHeight + 2, geometry.rightBoundary, logoY + METRICS.logoHeight + 2);
  return logoY + METRICS.logoHeight + 2 + METRICS.headerGap;
}

function drawCard(pdf, x, y, width, label, value) {
  const labelFontSize = 8.5;
  const valueFontSize = 10;
  const labelBaseline = y + METRICS.cardPadding + (fontSizeMm(labelFontSize) * 0.78);
  const valueBaseline = labelBaseline + fontSizeMm(labelFontSize) + METRICS.labelValueGap + (fontSizeMm(valueFontSize) * 0.78);
  setFillColor(pdf, COLORS.cardFill);
  setDrawColor(pdf, COLORS.border);
  pdf.setLineWidth(0.25);
  pdf.roundedRect(x, y, width, METRICS.cardHeight, 1.2, 1.2, 'FD');
  drawNativeText(pdf, label, x + METRICS.cardPadding, labelBaseline, { fontSize: labelFontSize, fontStyle: 'bold', color: COLORS.mutedGreen });
  drawFittedText(pdf, value, x + METRICS.cardPadding, valueBaseline, width - (METRICS.cardPadding * 2), { fontSize: valueFontSize, fontStyle: 'normal', color: COLORS.darkText, minimumFontSize: 8 });
}

function drawSummary(pdf, data, top, geometry) {
  const cardWidth = (geometry.contentWidth - (METRICS.cardGap * 2)) / 3;
  const fields = [
    ['Customer Name', readText(data.customerName)],
    ['Loan Account Number', readText(data.loanAccountNumber)],
    ['Loan Product', readText(data.loanProduct)],
    ['Sanctioned Loan Amount', formatSummaryAmount(data.sanctionedLoanAmount)],
    ['Total Disbursed Amount', formatSummaryAmount(data.totalDisbursedAmount)],
    ['Remaining Disbursement Amount', formatSummaryAmount(data.remainingDisbursementAmount)],
    ['Repayment Frequency', formatFrequencyLabel(data.paymentFrequency)],
    ['Total Installments', formatScheduleNumber(data.totalInstallments)],
    ['First EMI Date', formatScheduleDate(data.firstEmiDate)],
  ];
  fields.forEach(([label, value], index) => {
    const row = Math.floor(index / 3);
    const column = index % 3;
    drawCard(pdf, geometry.margin + column * (cardWidth + METRICS.cardGap), top + row * (METRICS.cardHeight + METRICS.cardGap), cardWidth, label, value);
  });
  return top + (METRICS.cardHeight * 3) + (METRICS.cardGap * 2);
}

function drawSectionHeading(pdf, data, top, geometry) {
  drawNativeText(pdf, 'Repayment Schedule', geometry.margin, top + 4.8, { fontSize: 11, fontStyle: 'bold', color: COLORS.darkGreen });
  const status = readText(data.disbursementStatus);
  const statusWidth = measureNativeText(pdf, status, 8.5, 'bold') + 6;
  setFillColor(pdf, COLORS.markerFill);
  setDrawColor(pdf, COLORS.border);
  const statusX = Math.max(geometry.margin, geometry.rightBoundary - statusWidth);
  pdf.roundedRect(statusX, top, statusWidth, 6, 1, 1, 'FD');
  drawNativeText(pdf, status, geometry.rightBoundary - 3, top + 4.1, { fontSize: 8.5, fontStyle: 'bold', color: COLORS.greenText, align: 'right' });
  setDrawColor(pdf, COLORS.border);
  pdf.setLineWidth(0.25);
  pdf.line(geometry.margin, top + METRICS.sectionHeight, geometry.rightBoundary, top + METRICS.sectionHeight);
  return top + METRICS.sectionHeight;
}

function drawAmountNote(pdf, top, geometry) {
  drawNativeText(pdf, 'All amounts in INR', geometry.margin, top + 4.1, { fontSize: 8.5, color: COLORS.mutedGreen });
  return top + METRICS.amountNoteHeight;
}

function drawTableHeader(pdf, top, coordinateMap, geometry) {
  const headers = ['EMI No', 'EMI Date', 'Opening Balance', 'EMI Amount', 'Interest', 'Principal', 'Closing Balance', 'Payment Status'];
  setFillColor(pdf, COLORS.headerFill);
  pdf.rect(geometry.margin, top, geometry.contentWidth, METRICS.tableHeaderHeight, 'F');
  headers.forEach((header, index) => {
    const column = coordinateMap[index];
    const centered = index === 0 || index === 1 || index === 7;
    drawFittedText(pdf, header, centered ? column.x + column.width / 2 : column.right - 2.5, centeredBaseline(top, METRICS.tableHeaderHeight, 9), column.width - 5, { fontSize: 9, fontStyle: 'bold', color: COLORS.darkGreen, align: centered ? 'center' : 'right', minimumFontSize: 7.5 });
  });
  setDrawColor(pdf, COLORS.border);
  pdf.setLineWidth(0.3);
  pdf.line(geometry.margin, top + METRICS.tableHeaderHeight, geometry.rightBoundary, top + METRICS.tableHeaderHeight);
}

function installmentValues(detail) {
  return [
    formatScheduleNumber(detail.emiNo ?? detail.EmiNo),
    formatScheduleDate(detail.emiDate ?? detail.EmiDate),
    formatFinancialNumber(detail.openingBalance ?? detail.OpeningBalance),
    formatFinancialNumber(detail.emiAmount ?? detail.EmiAmount),
    formatFinancialNumber(detail.interestAmount ?? detail.InterestAmount),
    formatFinancialNumber(detail.principalAmount ?? detail.PrincipalAmount),
    formatFinancialNumber(detail.closingBalance ?? detail.ClosingBalance),
    getSchedulePaymentStatus(detail),
  ];
}

function drawInstallmentRow(pdf, row, top, coordinateMap, geometry) {
  const values = installmentValues(row.detail);
  values.forEach((value, index) => {
    const column = coordinateMap[index];
    const centered = index === 0 || index === 1 || index === 7;
    drawFittedText(pdf, value, centered ? column.x + column.width / 2 : column.right - 2.5, centeredBaseline(top, METRICS.installmentHeight, 10), column.width - 5, { fontSize: 10, color: COLORS.darkText, align: centered ? 'center' : 'right', minimumFontSize: 8 });
  });
  setDrawColor(pdf, COLORS.separator);
  pdf.setLineWidth(0.18);
  pdf.line(geometry.margin, top + METRICS.installmentHeight, geometry.rightBoundary, top + METRICS.installmentHeight);
}

function markerText(row) {
  const ordinal = formatDisbursementOrdinal(row.sequence);
  const title = `${ordinal ? `${ordinal} ` : ''}Disbursement - +${formatFinancialNumber(row.amount)}${row.proposed ? ' (Proposed)' : ''}`;
  return `${title} | ${formatScheduleDate(row.date)} | Outstanding: ${formatFinancialNumber(row.outstandingPrincipalBefore)} to ${formatFinancialNumber(row.outstandingPrincipalAfter)}`;
}

function markerLines(pdf, row, geometry) {
  const source = sanitizedNativeText(markerText(row));
  const maxWidth = Math.max(20, geometry.contentWidth - 6);
  if (typeof pdf.splitTextToSize !== 'function') return [source];
  return pdf.splitTextToSize(source, maxWidth);
}

function markerHeight(pdf, row, geometry) {
  const lines = markerLines(pdf, row, geometry);
  const lineHeight = 4.2;
  return Math.max(METRICS.markerHeight, (lines.length * lineHeight) + 5);
}

function drawMarkerRow(pdf, row, top, geometry, height) {
  const lines = markerLines(pdf, row, geometry);
  setFillColor(pdf, COLORS.markerFill);
  pdf.rect(geometry.margin, top, geometry.contentWidth, height, 'F');
  const lineHeight = 4.2;
  const totalTextHeight = lines.length * lineHeight;
  const firstBaseline = top + ((height - totalTextHeight) / 2) + (fontSizeMm(9.5) * 0.78);
  lines.forEach((line, index) => {
    drawNativeText(pdf, line, geometry.margin + 3, firstBaseline + (index * lineHeight), { fontSize: 9.5, fontStyle: 'normal', color: COLORS.greenText });
  });
  setDrawColor(pdf, COLORS.border);
  pdf.setLineWidth(0.2);
  pdf.line(geometry.margin, top + height, geometry.rightBoundary, top + height);
}

function drawTotalsRow(pdf, top, data, coordinateMap, geometry) {
  setFillColor(pdf, COLORS.totalsFill);
  pdf.rect(geometry.margin, top, geometry.contentWidth, METRICS.totalsHeight, 'F');
  const baseline = centeredBaseline(top, METRICS.totalsHeight, 10);
  drawNativeText(pdf, 'Totals', geometry.margin + 2.5, baseline, { fontSize: 10, fontStyle: 'bold', color: COLORS.darkGreen });
  [data.totalEmi, data.totalInterest, data.totalPrincipal].forEach((value, offset) => {
    const column = coordinateMap[offset + 3];
    drawNativeText(pdf, formatFinancialNumber(value), column.right - 2.5, baseline, { fontSize: 10, fontStyle: 'bold', color: COLORS.darkGreen, align: 'right' });
  });
  setDrawColor(pdf, COLORS.border);
  pdf.setLineWidth(0.35);
  pdf.line(geometry.margin, top, geometry.rightBoundary, top);
}

function drawTableOuterBorder(pdf, top, bottom, geometry) {
  setDrawColor(pdf, COLORS.border);
  pdf.setLineWidth(0.3);
  pdf.line(geometry.margin, top, geometry.rightBoundary, top);
  pdf.line(geometry.margin, bottom, geometry.rightBoundary, bottom);
  pdf.line(geometry.margin, top, geometry.margin, bottom);
  pdf.line(geometry.rightBoundary, top, geometry.rightBoundary, bottom);
}

function rowHeight(row, markerHeights = new Map()) {
  return row.kind === 'marker'
    ? (markerHeights.get(row.key) || METRICS.markerHeight)
    : METRICS.installmentHeight;
}

function buildContinuousLayout(rows, markerHeights = new Map()) {
  const headerBottom = PAGE.margin + METRICS.logoHeight + 2;
  const summaryTop = headerBottom + METRICS.headerGap;
  const summaryHeight = (METRICS.cardHeight * 3) + (METRICS.cardGap * 2);
  const sectionTop = summaryTop + summaryHeight + METRICS.summaryTableGap;
  const sectionBottom = sectionTop + METRICS.sectionHeight;
  const amountNoteBottom = sectionBottom + METRICS.amountNoteHeight;
  const tableTop = amountNoteBottom;
  const rowTop = tableTop + METRICS.tableHeaderHeight;
  const rowsHeight = rows.reduce((total, row) => total + rowHeight(row, markerHeights), 0);
  const totalsTop = rowTop + rowsHeight;
  const totalsBottom = totalsTop + METRICS.totalsHeight;
  const footerTop = totalsBottom + METRICS.footerGap;
  const footerBaseline = footerTop + 4.5;
  const pageHeight = footerTop + METRICS.footerAreaHeight + PAGE.margin;
  return {
    summaryTop,
    sectionTop,
    tableTop,
    rowTop,
    totalsTop,
    footerBaseline,
    pageHeight,
  };
}

function drawContinuousPage(pdf, data, rows, layout, logo, geometry, markerHeights) {
  drawHeader(pdf, data, logo, geometry);
  drawSummary(pdf, data, layout.summaryTop, geometry);
  const sectionBottom = drawSectionHeading(pdf, data, layout.sectionTop, geometry);
  drawAmountNote(pdf, sectionBottom, geometry);
  const coordinateMap = columns(geometry);
  drawTableHeader(pdf, layout.tableTop, coordinateMap, geometry);
  let rowTop = layout.rowTop;
  rows.forEach((row) => {
    const height = rowHeight(row, markerHeights);
    if (row.kind === 'marker') drawMarkerRow(pdf, row, rowTop, geometry, height);
    else drawInstallmentRow(pdf, row, rowTop, coordinateMap, geometry);
    rowTop += height;
  });
  drawTotalsRow(pdf, rowTop, data, coordinateMap, geometry);
  drawTableOuterBorder(pdf, layout.tableTop, rowTop + METRICS.totalsHeight, geometry);
  drawNativeText(pdf, 'This is a system-generated loan repayment schedule.', geometry.rightBoundary, layout.footerBaseline, { fontSize: 8, color: COLORS.footer, align: 'right' });
}

export function buildRepaymentScheduleExportModel({
  details,
  boundaries,
  previewMarkers,
  totals,
  ...data
} = {}) {
  const rows = buildContinuousScheduleRows(details, boundaries, previewMarkers);
  const hasInstallments = Array.isArray(details) && details.length > 0;
  const hasAllInstallments = hasInstallments
    && rows.filter((row) => row.kind === 'installment').length === details.length;
  const normalizedTotals = totals || aggregateScheduleTotals(details);
  const totalData = {
    ...data,
    totalEmi: normalizedTotals.emi,
    totalInterest: normalizedTotals.interest,
    totalPrincipal: normalizedTotals.principal,
  };
  const complete = hasAllInstallments;
  const validationError = !complete
    ? 'A complete repayment schedule is required before export.'
    : !normalizedTotals.valid
      ? `PDF export is unavailable because installment financial values are missing or invalid: ${normalizedTotals.invalidFields.join(', ')}.`
      : validateFinancialTotals(totalData);
  return {
    data: {
      ...totalData,
      disbursementStatus: totalData.disbursementStatus || resolveDisbursementStatus(totalData.sanctionedLoanAmount, totalData.totalDisbursedAmount),
    },
    rows,
    complete: complete && !validationError,
    validationError,
  };
}

export async function generateRepaymentSchedulePdf(model) {
  if (!model?.complete) throw new Error(model?.validationError || 'The selected repayment schedule is incomplete and cannot be exported.');
  const baseLayout = buildContinuousLayout(model.rows);
  if (baseLayout.pageHeight > MAX_PAGE_HEIGHT_MM) {
    throw new Error('This repayment schedule is too large for a supported continuous PDF page.');
  }

  const createPdf = (pageHeight) => {
    const orientation = pageHeight < PAGE.width ? 'landscape' : 'portrait';
    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: [PAGE.width, pageHeight],
      compress: true,
    });
    return { pdf, geometry: pageGeometry(pdf, pageHeight) };
  };

  const measurement = createPdf(baseLayout.pageHeight);
  const markerHeights = new Map(
    model.rows
      .filter((row) => row.kind === 'marker')
      .map((row) => [row.key, markerHeight(measurement.pdf, row, measurement.geometry)])
  );
  const layout = buildContinuousLayout(model.rows, markerHeights);
  if (layout.pageHeight > MAX_PAGE_HEIGHT_MM) {
    throw new Error('This repayment schedule is too large for a supported continuous PDF page.');
  }

  const rendered = createPdf(layout.pageHeight);
  const renderedMarkerHeights = new Map(
    model.rows
      .filter((row) => row.kind === 'marker')
      .map((row) => [row.key, markerHeight(rendered.pdf, row, rendered.geometry)])
  );
  const renderedLayout = buildContinuousLayout(model.rows, renderedMarkerHeights);
  if (renderedLayout.pageHeight !== layout.pageHeight) {
    throw new Error('PDF page dimensions changed while measuring disbursement markers.');
  }

  const logo = await loadLogoImage();
  const pdf = rendered.pdf;
  pdf.setProperties({ title: 'Loan Repayment Schedule', subject: 'SIVELS Finance repayment schedule', author: 'SIVELS Finance' });
  drawContinuousPage(pdf, model.data, model.rows, renderedLayout, logo, rendered.geometry, renderedMarkerHeights);
  return pdf;
}

export function repaymentScheduleFileName(customerCode, scheduleVersion) {
  const safeCode = String(customerCode || 'CUSTOMER').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeVersion = String(scheduleVersion || 'DRAFT').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `Repayment_Schedule_${safeCode}_V${safeVersion}.pdf`;
}
