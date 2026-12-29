import jsPDF from 'jspdf';
import logoUrl from '../../../../../../Core/src/assets/branding/SivelsFinanceLogo.jpg';

export const AGREEMENT_PAGE = Object.freeze({
  width: 210,
  height: 297,
  margin: 15,
});

export const COLORS = Object.freeze({
  brand: '#0F7A4C',
  brandLight: '#EAF5EE',
  border: '#CFE1D4',
  text: '#1A2320',
  muted: '#5F7566',
  draft: '#8A4D00',
});

const CONTENT_WIDTH = AGREEMENT_PAGE.width - (AGREEMENT_PAGE.margin * 2);
const HEADER_BOTTOM = 22;
const FOOTER_TOP = AGREEMENT_PAGE.height - AGREEMENT_PAGE.margin - 5;
const BODY_TOP = 29;
const BODY_BOTTOM = AGREEMENT_PAGE.height - AGREEMENT_PAGE.margin - 10;
const FONT_FAMILY = 'times';
const COVER_COMPANY_NAME = 'Lighthouse Financial Services Private Limited';
const COVER_COMPANY_DESCRIPTION = '(A unit of Lighthouse Financial Services Private Limited)';

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

export function displayValue(value, fallback = '[NOT AVAILABLE]') {
  return hasValue(value) ? String(value) : fallback;
}

function normalizeLenderIdentity(lenderIdentity) {
  return {
    name: displayValue(lenderIdentity?.legalName || lenderIdentity?.name || lenderIdentity?.displayName, '[VERIFIED LENDER IDENTITY REQUIRED]'),
    address: displayValue(lenderIdentity?.registeredAddress || lenderIdentity?.address, '[VERIFIED REGISTERED ADDRESS REQUIRED]'),
    cin: displayValue(lenderIdentity?.cin, '[CIN NOT VERIFIED]'),
    gstin: displayValue(lenderIdentity?.gstin, '[GSTIN NOT VERIFIED]'),
  };
}

export function buildAgreementValidation(resolverResult, lenderIdentity, allowDraft = true, expectedKind = null) {
  const blockers = [
    ...(resolverResult?.missingFields || []),
    ...(resolverResult?.conflicts || []),
    ...(resolverResult?.errors || []).map((error) => error?.message || String(error)),
  ];
  const lender = normalizeLenderIdentity(lenderIdentity);
  if (!lenderIdentity?.legalName && !lenderIdentity?.name && !lenderIdentity?.displayName) {
    blockers.push('verified lender legal identity');
  }
  const classificationBlocked = !resolverResult
    || !['secured', 'unsecured'].includes(resolverResult.kind)
    || (expectedKind && resolverResult.kind !== expectedKind)
    || ['unauthorized', 'failed', 'conflict'].includes(resolverResult.state);
  const scheduleState = resolverResult?.prerequisites?.schedule?.state;
  const kfsState = resolverResult?.prerequisites?.kfs?.state;
  const prerequisitesBlocked = scheduleState !== 'resolved' || kfsState !== 'fresh';
  if (scheduleState !== 'resolved' && !blockers.some((blocker) => /repayment schedule/i.test(blocker))) {
    blockers.push('a fresh active repayment schedule');
  }
  if (kfsState !== 'fresh' && !blockers.some((blocker) => /KFS schedule binding|current KFS/i.test(blocker))) {
    blockers.push('a current KFS linked to the active repayment schedule');
  }
  const draftOnlyFields = new Set([
    'execution date',
    'witness information',
    'signature information',
    'mortgage completion details',
  ]);
  const productionOnlyFields = new Set(['verified lender legal identity']);
  const isExactField = (value, fields) => fields.has(String(value || '').trim().toLowerCase());
  const draftInformation = blockers.filter((blocker) => isExactField(blocker, draftOnlyFields));
  const productionInformation = blockers.filter((blocker) => isExactField(blocker, productionOnlyFields));
  const authorizationBlockers = (resolverResult?.errors || [])
    .filter((error) => error?.status === 401 || error?.status === 403)
    .map((error) => error?.message || String(error))
    .filter(Boolean);
  const blockingBlockers = blockers.filter((blocker) => (
    !isExactField(blocker, draftOnlyFields)
      && !isExactField(blocker, productionOnlyFields)
      && !authorizationBlockers.includes(blocker)
  ));
  return {
    state: classificationBlocked || prerequisitesBlocked || blockingBlockers.length > 0 ? 'blocked' : 'draft',
    kind: resolverResult?.kind || null,
    productionReady: false,
    draft: true,
    canGenerate: !classificationBlocked && !prerequisitesBlocked && blockingBlockers.length === 0 && allowDraft,
    blockers: [...new Set(blockers)],
    blockingBlockers: [...new Set(blockingBlockers)],
    authorizationBlockers: [...new Set(authorizationBlockers)],
    draftInformation: [...new Set(draftInformation)],
    productionInformation: [...new Set(productionInformation)],
    lender,
  };
}

function safeSplit(doc, value, width) {
  const lines = [];
  String(value ?? '').split(/\r?\n/).forEach((line) => {
    const wrapped = doc.splitTextToSize(line || ' ', width);
    lines.push(...(wrapped.length ? wrapped : [' ']));
  });
  return lines;
}

function textWidth(doc, value, size = 8, style = 'normal') {
  doc.setFont(FONT_FAMILY, style);
  doc.setFontSize(size);
  return doc.getTextWidth(String(value ?? ''));
}

function asDataUrl(blob) {
  return new Promise((resolve) => {
    try {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    } catch {
      resolve(null);
    }
  });
}

async function loadLogoDataUrl() {
  try {
    const response = await fetch(logoUrl);
    if (!response.ok) return null;
    return asDataUrl(await response.blob());
  } catch {
    return null;
  }
}

function setColor(doc, color) {
  doc.setTextColor(color);
}

function drawLogo(doc, logoDataUrl) {
  if (logoDataUrl) {
    try {
      doc.addImage(logoDataUrl, 'JPEG', AGREEMENT_PAGE.width - AGREEMENT_PAGE.margin - 18, 5, 18, 12, undefined, 'FAST');
      return;
    } catch {
      // Use the text mark when the bundled image cannot be embedded.
    }
  }
  doc.setFont(FONT_FAMILY, 'bold');
  doc.setFontSize(9);
  setColor(doc, COLORS.brand);
  doc.text('SIVELS', AGREEMENT_PAGE.width - AGREEMENT_PAGE.margin, 12, { align: 'right' });
}

function drawFooter(doc, pageNumber) {
  doc.setDrawColor(COLORS.border);
  doc.setLineWidth(0.25);
  doc.line(AGREEMENT_PAGE.margin, FOOTER_TOP - 3, AGREEMENT_PAGE.width - AGREEMENT_PAGE.margin, FOOTER_TOP - 3);
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(6.5);
  setColor(doc, COLORS.draft);
  doc.text('DRAFT - NOT FOR EXECUTION', AGREEMENT_PAGE.margin, FOOTER_TOP + 1);
  setColor(doc, COLORS.muted);
  doc.text(`Page ${pageNumber}`, AGREEMENT_PAGE.width - AGREEMENT_PAGE.margin, FOOTER_TOP + 1, { align: 'right' });
}

function drawPageChrome(doc, pageNumber, logoDataUrl, headerText) {
  drawLogo(doc, logoDataUrl);
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(6.1);
  setColor(doc, COLORS.text);
  safeSplit(doc, headerText, 160).slice(0, 2).forEach((line, index) => {
    doc.text(line, AGREEMENT_PAGE.margin, 8 + (index * 3.2));
  });
  doc.setDrawColor(COLORS.border);
  doc.setLineWidth(0.25);
  doc.line(AGREEMENT_PAGE.margin, HEADER_BOTTOM, AGREEMENT_PAGE.width - AGREEMENT_PAGE.margin, HEADER_BOTTOM);
  drawFooter(doc, pageNumber);
}

function createWriter(doc, logoDataUrl, fields, headerText) {
  let pageNumber = 0;
  let y = BODY_TOP;
  const newPage = () => {
    if (pageNumber > 0) doc.addPage('a4', 'portrait');
    pageNumber += 1;
    drawPageChrome(doc, pageNumber, logoDataUrl, headerText);
    y = BODY_TOP;
  };
  return {
    get y() { return y; },
    set y(value) { y = value; },
    available: () => BODY_BOTTOM - y,
    ensure: (height, keepTogether = false) => {
      if (height <= BODY_BOTTOM - y) return;
      if (keepTogether || y > BODY_TOP) newPage();
    },
    newPage,
    get pageNumber() { return pageNumber; },
    fields,
  };
}

function drawCover(doc, writer, fields, lenderIdentity, title, subtitle = '', contents = []) {
  writer.newPage();
  doc.setFont(FONT_FAMILY, 'bold');
  setColor(doc, COLORS.brand);
  doc.setFontSize(16);
  safeSplit(doc, title, 164).forEach((line, index) => {
    doc.text(line, AGREEMENT_PAGE.width / 2, 60 + (index * 5), { align: 'center' });
  });
  doc.setFont(FONT_FAMILY, 'italic');
  doc.setFontSize(7.5);
  setColor(doc, COLORS.muted);
  if (subtitle) {
    safeSplit(doc, `(${subtitle})`, 170).forEach((line, index) => {
      doc.text(line, AGREEMENT_PAGE.width / 2, 80 + (index * 4), { align: 'center' });
    });
  }
  doc.setFont(FONT_FAMILY, 'bold');
  doc.setFontSize(10);
  setColor(doc, COLORS.text);
  doc.text(COVER_COMPANY_NAME, AGREEMENT_PAGE.width / 2, 94, { align: 'center' });
  doc.setFont(FONT_FAMILY, 'italic');
  doc.setFontSize(7);
  setColor(doc, COLORS.muted);
  doc.text(COVER_COMPANY_DESCRIPTION, AGREEMENT_PAGE.width / 2, 99, { align: 'center' });
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(8);
  doc.text('DRAFT - NOT FOR EXECUTION', AGREEMENT_PAGE.width / 2, 106, { align: 'center' });

  const rows = [
    ['Lender', lenderIdentity.name],
    ['Registered address', lenderIdentity.address],
    ['Loan account number', displayValue(fields?.loanAccountNumber)],
    ['Borrower', displayValue(fields?.borrowerNameAddress)],
    ['Co-Borrower(s)', displayValue(fields?.coBorrowerNameAddress, 'Not applicable')],
    ['Guarantor(s)', displayValue(fields?.guarantorNameAddress, 'Not applicable')],
    ['Loan amount', displayValue(fields?.loanAmount)],
    ['Specified purpose', displayValue(fields?.specifiedPurpose)],
  ];
  const x = AGREEMENT_PAGE.margin;
  const width = 92;
  const labelWidth = 36;
  let rowY = 120;
  doc.setDrawColor(COLORS.border);
  doc.setFontSize(8);
  rows.forEach(([label, value]) => {
    const valueLines = safeSplit(doc, value, width - labelWidth - 8);
    const labelLines = safeSplit(doc, label, labelWidth - 6);
    const rowHeight = Math.max(9, Math.max(labelLines.length, valueLines.length) * 4.1 + 4);
    doc.setFillColor(COLORS.brandLight);
    doc.setDrawColor(COLORS.border);
    doc.rect(x, rowY, labelWidth, rowHeight, 'F');
    doc.rect(x, rowY, width, rowHeight);
    doc.line(x + labelWidth, rowY, x + labelWidth, rowY + rowHeight);
    doc.setFont(FONT_FAMILY, 'bold');
    setColor(doc, COLORS.text);
    labelLines.forEach((line, index) => doc.text(line, x + 3, rowY + 5.5 + (index * 4.1)));
    doc.setFont(FONT_FAMILY, 'normal');
    valueLines.forEach((line, index) => doc.text(line, x + labelWidth + 4, rowY + 5.5 + (index * 4.1)));
    rowY += rowHeight;
  });
  const contentsX = 115;
  let contentsY = 120;
  doc.setFont(FONT_FAMILY, 'bold');
  doc.setFontSize(8);
  setColor(doc, COLORS.brand);
  doc.text('Contents', contentsX, contentsY);
  contentsY += 7;
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(6.7);
  setColor(doc, COLORS.text);
  (contents.length ? contents : ['Loan Agreement']).forEach((item, index) => {
    const lines = safeSplit(doc, String(index + 1) + '. ' + item, AGREEMENT_PAGE.width - contentsX - AGREEMENT_PAGE.margin);
    lines.forEach((line) => {
      doc.text(line, contentsX, contentsY);
      contentsY += 3.7;
    });
    contentsY += 1;
  });
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(7);
  setColor(doc, COLORS.muted);
  const note = safeSplit(doc, 'This generated document is a draft assembled from currently validated application data. It is not an executed agreement and must not be treated as evidence of sanction, disbursement, acceptance or legal execution.', CONTENT_WIDTH);
  note.forEach((line, index) => doc.text(line, AGREEMENT_PAGE.margin, Math.max(rowY, contentsY) + 10 + (index * 4)));
}

function drawSectionHeading(doc, heading, writer) {
  const lines = safeSplit(doc, heading, CONTENT_WIDTH);
  const height = 8 + (lines.length * 4.2);
  writer.ensure(height + 4, true);
  doc.setFont(FONT_FAMILY, 'bold');
  doc.setFontSize(9);
  setColor(doc, COLORS.brand);
  lines.forEach((line, index) => doc.text(line, AGREEMENT_PAGE.margin, writer.y + 4 + (index * 4.2)));
  writer.y += height;
}

function drawParagraph(doc, block, writer) {
  const label = block.type === 'clause' ? String(block.label || '') : '';
  const lineHeight = 3.8;
  doc.setFont(FONT_FAMILY, label ? 'bold' : 'normal');
  doc.setFontSize(8);
  const labelWidth = label ? Math.min(textWidth(doc, label, 8, 'bold') + 2, CONTENT_WIDTH / 3) : 0;
  doc.setFont(FONT_FAMILY, 'normal');
  const bodyLines = safeSplit(doc, block.text, CONTENT_WIDTH - labelWidth);
  writer.ensure(Math.min((bodyLines.length + 2) * lineHeight, BODY_BOTTOM - BODY_TOP), false);
  doc.setFontSize(8);
  setColor(doc, COLORS.text);
  if (label) {
    doc.setFont(FONT_FAMILY, 'bold');
    doc.text(label, AGREEMENT_PAGE.margin, writer.y + 3.5);
  }
  doc.setFont(FONT_FAMILY, 'normal');
  bodyLines.forEach((line) => {
    if (writer.available() < lineHeight + 1) writer.newPage();
    doc.text(line, AGREEMENT_PAGE.margin + labelWidth, writer.y + 3.5);
    writer.y += lineHeight;
  });
  if (!bodyLines.length && label) writer.y += lineHeight;
  writer.y += 2.5;
}

function drawTable(doc, block, writer) {
  const columns = Array.isArray(block.columns) ? block.columns : [];
  const rows = Array.isArray(block.rows) ? block.rows : [];
  if (!columns.length) return;
  const options = block.options || {};
  const widths = Array.isArray(options.widths) && options.widths.length === columns.length
    ? options.widths
    : columns.map(() => CONTENT_WIDTH / columns.length);
  const totalWidth = widths.reduce((sum, width) => sum + Number(width || 0), 0) || CONTENT_WIDTH;
  const scale = CONTENT_WIDTH / totalWidth;
  const normalizedWidths = widths.map((width) => Number(width || 0) * scale);
  const align = Array.isArray(options.align) ? options.align : [];
  const paddingX = 2;
  const lineHeight = 3.6;
  doc.setFont(FONT_FAMILY, 'bold');
  doc.setFontSize(7.1);
  const headerLines = normalizedWidths.map((width, index) => safeSplit(doc, columns[index], width - paddingX * 2));
  const headerHeight = Math.max(8, ...headerLines.map((lines) => (Math.min(lines.length, 3) * 3) + 4));
  const drawHeader = () => {
    writer.ensure(headerHeight + 5, true);
    let x = AGREEMENT_PAGE.margin;
    doc.setFont(FONT_FAMILY, 'bold');
    doc.setFontSize(7.1);
    setColor(doc, COLORS.text);
    normalizedWidths.forEach((width, index) => {
      doc.setFillColor(COLORS.brandLight);
      doc.setDrawColor(COLORS.border);
      doc.rect(x, writer.y, width, headerHeight, 'FD');
      headerLines[index].slice(0, 3).forEach((line, lineIndex) => doc.text(line, x + paddingX, writer.y + 4 + (lineIndex * 3)));
      x += width;
    });
    writer.y += headerHeight;
  };
  drawHeader();
  rows.forEach((row) => {
    const cellLines = normalizedWidths.map((width, index) => safeSplit(doc, row?.[index], width - paddingX * 2));
    const rowHeight = Math.max(7, ...cellLines.map((lines) => Math.max(1, lines.length) * lineHeight + 3));
    if (rowHeight > writer.available() || writer.available() < rowHeight + 3) {
      writer.newPage();
      drawHeader();
    }
    let x = AGREEMENT_PAGE.margin;
    doc.setFont(FONT_FAMILY, 'normal');
    doc.setFontSize(7.1);
    cellLines.forEach((lines, index) => {
      const width = normalizedWidths[index];
      doc.setDrawColor(COLORS.border);
      doc.rect(x, writer.y, width, rowHeight);
      const cellAlign = align[index] || 'left';
      lines.forEach((line, lineIndex) => {
        const lineWidth = textWidth(doc, line, 7.1, 'normal');
        const textX = cellAlign === 'right'
          ? x + width - paddingX - lineWidth
          : cellAlign === 'center'
            ? x + ((width - lineWidth) / 2)
            : x + paddingX;
        doc.text(line, textX, writer.y + 4 + (lineIndex * lineHeight));
      });
      x += width;
    });
    writer.y += rowHeight;
  });
  writer.y += 4;
}

function drawSignatures(doc, block, writer) {
  const configuredLabels = Array.isArray(block.labels) ? block.labels : [];
  const coBorrowerCount = Array.isArray(writer.fields?.coBorrowers) ? writer.fields.coBorrowers.length : 0;
  let coBorrowerExpanded = false;
  const labels = configuredLabels.flatMap((label) => {
    const match = String(label || '').match(/^(Co-Borrower\s+)(\d+)(.*)$/i);
    if (!match) return [label];
    if (coBorrowerExpanded) return [];
    coBorrowerExpanded = true;
    if (coBorrowerCount < 1) return [];
    return Array.from({ length: coBorrowerCount }, (_, index) => `${match[1]}${index + 1}${match[3] || ''}`);
  });
  if (!labels.length) return;
  const gap = 3;
  const width = (CONTENT_WIDTH - (gap * (labels.length - 1))) / labels.length;
  const height = 25;
  writer.ensure(height + 5, true);
  labels.forEach((label, index) => {
    const x = AGREEMENT_PAGE.margin + ((width + gap) * index);
    doc.setDrawColor(COLORS.border);
    doc.rect(x, writer.y, width, height);
    doc.setFont(FONT_FAMILY, 'bold');
    doc.setFontSize(7);
    setColor(doc, COLORS.text);
    const lines = safeSplit(doc, label, width - 4);
    lines.slice(0, 2).forEach((line, lineIndex) => doc.text(line, x + (width / 2), writer.y + 5 + (lineIndex * 3.5), { align: 'center' }));
    doc.setFont(FONT_FAMILY, 'normal');
    doc.setFontSize(6.5);
    setColor(doc, COLORS.muted);
    doc.text('Signature / Date', x + (width / 2), writer.y + height - 4, { align: 'center' });
  });
  writer.y += height + 5;
}

function renderBlock(doc, block, writer) {
  if (!block || typeof block !== 'object') return;
  if (block.type === 'heading') return drawSectionHeading(doc, block.text, writer);
  if (block.type === 'table') return drawTable(doc, block, writer);
  if (block.type === 'signatures') return drawSignatures(doc, block, writer);
  drawParagraph(doc, block, writer);
}

function renderEntries(doc, entries, writer) {
  entries.forEach((entry) => {
    if (!entry || !Array.isArray(entry.blocks)) return;
    const heading = String(entry.heading || '').trim();
    const firstBlock = entry.blocks[0];
    const majorSection = /^(SCHEDULE|APPENDIX|DEMAND PROMISSORY|LETTER OF GUARANTEE|ACKNOWLEDGEMENT|DECLARATION)\b/i.test(heading);
    if (majorSection && writer.pageNumber > 1 && writer.y > BODY_TOP) writer.newPage();
    if (heading && heading !== 'LOAN AGREEMENT - CONTINUED') {
      const firstBlockMinimum = firstBlock?.type === 'table' ? 18 : firstBlock?.type === 'signatures' ? 30 : 8;
      writer.ensure(13 + firstBlockMinimum, true);
      drawSectionHeading(doc, heading, writer);
    }
    for (let index = 0; index < entry.blocks.length; index += 1) {
      const block = entry.blocks[index];
      const nextBlock = entry.blocks[index + 1];
      if (block?.type === 'signatures' && nextBlock?.type === 'paragraph' && /^\s*\*/.test(String(nextBlock.text || ''))) {
        const footnoteLines = safeSplit(doc, nextBlock.text, CONTENT_WIDTH).length;
        writer.ensure(30 + (footnoteLines * 3.8) + 3, true);
      }
      if (block?.type === 'signatures') {
        let signatureCount = 1;
        while (entry.blocks[index + signatureCount]?.type === 'signatures') signatureCount += 1;
        writer.ensure((signatureCount * 30) + 3, true);
      }
      renderBlock(doc, block, writer);
    }
  });
}

export async function renderAgreementDocument({
  resolverResult,
  lenderIdentity,
  fileName,
  allowDraft = true,
  expectedKind = null,
  buildPages,
  title,
  subtitle = '',
  contents = [],
  headerText = '',
}) {
  const validation = buildAgreementValidation(resolverResult, lenderIdentity, allowDraft, expectedKind);
  if (!validation.canGenerate) return { pdfBlob: null, fileName, validation };
  const fields = resolverResult?.fields || {};
  const entries = typeof buildPages === 'function' ? buildPages(fields) : [];
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', putOnlyUsedFonts: true, compress: true });
  doc.setProperties({ title: `${title} - Draft`, subject: 'Loan Agreement draft', author: 'Sivels Finance' });
  const logoDataUrl = await loadLogoDataUrl();
  const writer = createWriter(doc, logoDataUrl, fields, headerText);
  drawCover(doc, writer, fields, validation.lender, title, subtitle, contents);
  writer.newPage();
  renderEntries(doc, entries, writer);
  return { pdfBlob: doc.output('blob'), fileName, validation };
}

export function agreementField(fields, key, fallback = '[NOT AVAILABLE]') {
  return displayValue(fields?.[key], fallback);
}

export function borrowerRows(fields) {
  const rows = [];
  if (fields?.borrower) rows.push(['Borrower', fields.borrower.name, fields.borrower.age, fields.borrower.relation, fields.borrower.address]);
  (fields?.coBorrowers || []).forEach((person, index) => rows.push([`Co-Borrower ${index + 1}`, person.name, person.age, person.relation, person.address]));
  return rows.length ? rows : [['Borrower', '[NOT AVAILABLE]', '', '', '[NOT AVAILABLE]']];
}
