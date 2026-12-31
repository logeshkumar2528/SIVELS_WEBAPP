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

export const SECURED_LAYOUT_PROFILE = Object.freeze({
  bodyTop: 27,
  bodyBottom: AGREEMENT_PAGE.height - AGREEMENT_PAGE.margin - 13,
  headerBottom: 20,
  headingColor: '#0F7A4C',
  bodyTextColor: '#1A2320',
  labelFill: '#EAF5EE',
  valueFill: '#FFFFFF',
  tableBorder: '#333333',
  tableWidth: 166,
  paragraphFontSize: 10,
  paragraphLineHeight: 4.15,
  paragraphGap: 2.2,
  clauseLabelWidth: 14,
  tableFontSize: 8.7,
  tableLineHeight: 4.1,
  tablePaddingX: 2.4,
  tablePaddingY: 2.2,
  signatureHeight: 28,
  signatureLineGap: 3,
  headingContentGap: 2.5,
  centeredScheduleHeadings: true,
  referenceCover: true,
  referenceFooter: true,
});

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

function splitLongLine(doc, line, width, fontSize, fontStyle = 'normal') {
  const chunks = [];
  let remaining = String(line || ' ');
  while (remaining && textWidth(doc, remaining, fontSize, fontStyle) > width) {
    let breakAt = remaining.length;
    while (breakAt > 1 && textWidth(doc, remaining.slice(0, breakAt), fontSize, fontStyle) > width) breakAt -= 1;
    const preferredBreak = Math.max(
      remaining.lastIndexOf('/', breakAt),
      remaining.lastIndexOf('-', breakAt),
    );
    if (preferredBreak > 0) breakAt = preferredBreak + 1;
    if (breakAt <= 0 || breakAt >= remaining.length) breakAt = Math.max(1, breakAt);
    chunks.push(remaining.slice(0, breakAt));
    remaining = remaining.slice(breakAt).replace(/^\s+/, '');
  }
  if (remaining || !chunks.length) chunks.push(remaining || ' ');
  return chunks;
}

function safeSplit(doc, value, width, profile = null, fontSize, fontStyle) {
  const resolvedFontSize = Number.isFinite(fontSize) ? fontSize : doc.getFontSize();
  const resolvedFontStyle = fontStyle || doc.getFont()?.fontStyle || 'normal';
  doc.setFont(FONT_FAMILY, resolvedFontStyle);
  doc.setFontSize(resolvedFontSize);
  const lines = [];
  String(value ?? '').split(/\r?\n/).forEach((line) => {
    const wrapped = doc.splitTextToSize(line || ' ', width);
    const resolved = wrapped.length ? wrapped : [' '];
    resolved.forEach((wrappedLine) => {
      lines.push(...(profile?.referenceCover
        ? splitLongLine(doc, wrappedLine, width, resolvedFontSize, resolvedFontStyle)
        : [wrappedLine]));
    });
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

function drawFooter(doc, pageNumber, profile) {
  doc.setDrawColor(COLORS.border);
  doc.setLineWidth(0.25);
  doc.line(AGREEMENT_PAGE.margin, FOOTER_TOP - 3, AGREEMENT_PAGE.width - AGREEMENT_PAGE.margin, FOOTER_TOP - 3);
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(6.5);
  setColor(doc, COLORS.draft);
  doc.text('DRAFT - NOT FOR EXECUTION', AGREEMENT_PAGE.margin, FOOTER_TOP + 1);
  setColor(doc, COLORS.muted);
  if (profile?.referenceFooter) {
    doc.text(String(pageNumber), AGREEMENT_PAGE.width / 2, FOOTER_TOP + 1, { align: 'center' });
  } else {
    doc.text(`Page ${pageNumber}`, AGREEMENT_PAGE.width - AGREEMENT_PAGE.margin, FOOTER_TOP + 1, { align: 'right' });
  }
}

function drawPageChrome(doc, pageNumber, logoDataUrl, headerText, profile) {
  drawLogo(doc, logoDataUrl);
  if (profile) {
    doc.setTextColor(profile.bodyTextColor);
    doc.setFillColor(profile.valueFill);
    doc.setDrawColor(profile.tableBorder);
  }
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(profile?.referenceFooter ? 8 : 6.1);
  setColor(doc, COLORS.text);
  const headerWidth = profile?.referenceFooter ? CONTENT_WIDTH - 18 : 160;
  safeSplit(doc, headerText, headerWidth).slice(0, 2).forEach((line, index) => {
    doc.text(line, profile?.referenceFooter ? AGREEMENT_PAGE.width / 2 : AGREEMENT_PAGE.margin, 9 + (index * 3.2), profile?.referenceFooter ? { align: 'center' } : undefined);
  });
  doc.setDrawColor(COLORS.border);
  doc.setLineWidth(0.25);
  doc.line(AGREEMENT_PAGE.margin, profile?.headerBottom || HEADER_BOTTOM, AGREEMENT_PAGE.width - AGREEMENT_PAGE.margin, profile?.headerBottom || HEADER_BOTTOM);
  drawFooter(doc, pageNumber, profile);
}

function createWriter(doc, logoDataUrl, fields, headerText, profile) {
  let pageNumber = 0;
  let y = BODY_TOP;
  const newPage = () => {
    if (pageNumber > 0) doc.addPage('a4', 'portrait');
    pageNumber += 1;
    drawPageChrome(doc, pageNumber, logoDataUrl, headerText, profile);
    y = profile?.bodyTop || BODY_TOP;
  };
  return {
    get y() { return y; },
    set y(value) { y = value; },
    available: () => (profile?.bodyBottom || BODY_BOTTOM) - y,
    ensure: (height, keepTogether = false) => {
      if (height <= (profile?.bodyBottom || BODY_BOTTOM) - y) return;
      if (keepTogether || y > BODY_TOP) newPage();
    },
    newPage,
    get pageNumber() { return pageNumber; },
    fields,
  };
}

function drawCover(doc, writer, fields, lenderIdentity, title, subtitle = '', contents = [], profile) {
  writer.newPage();
  if (profile) {
    doc.setTextColor(profile.bodyTextColor);
    doc.setFillColor(profile.valueFill);
    doc.setDrawColor(profile.tableBorder);
  }
  doc.setFont(FONT_FAMILY, 'bold');
  setColor(doc, COLORS.brand);
  doc.setFontSize(profile?.referenceCover ? 15 : 16);
  setColor(doc, profile?.referenceCover ? COLORS.text : COLORS.brand);
  safeSplit(doc, title, 164).forEach((line, index) => {
    doc.text(line, AGREEMENT_PAGE.width / 2, 60 + (index * 5), { align: 'center' });
  });
  doc.setFont(FONT_FAMILY, 'italic');
  doc.setFontSize(7.5);
  setColor(doc, profile?.referenceCover ? COLORS.text : COLORS.muted);
  if (subtitle) {
    safeSplit(doc, `(${subtitle})`, 170).forEach((line, index) => {
      doc.text(line, AGREEMENT_PAGE.width / 2, 80 + (index * 4), { align: 'center' });
    });
  }
  doc.setFont(FONT_FAMILY, 'bold');
  doc.setFontSize(profile?.referenceCover ? 11 : 10);
  setColor(doc, COLORS.text);
  doc.text(COVER_COMPANY_NAME, AGREEMENT_PAGE.width / 2, 94, { align: 'center' });
  doc.setFont(FONT_FAMILY, 'italic');
  doc.setFontSize(profile?.referenceCover ? 8 : 7);
  setColor(doc, COLORS.muted);
  doc.text(COVER_COMPANY_DESCRIPTION, AGREEMENT_PAGE.width / 2, 99, { align: 'center' });
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(8);
  doc.text('DRAFT - NOT FOR EXECUTION', AGREEMENT_PAGE.width / 2, 106, { align: 'center' });

  const contentsX = AGREEMENT_PAGE.margin;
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
  note.forEach((line, index) => doc.text(line, AGREEMENT_PAGE.margin, contentsY + 10 + (index * 4)));
}

function headingLayout(doc, heading, profile) {
  const centered = Boolean(profile?.centeredScheduleHeadings && /^(SCHEDULE|APPENDIX)\b/i.test(heading));
  let lines = safeSplit(doc, heading, CONTENT_WIDTH, profile);
  if (centered) {
    const match = heading.match(/^(SCHEDULE\s+[^\s-]+\s+-\s+PART\s+[AB])\s+-\s+(.+)$/i)
      || heading.match(/^(SCHEDULE\s+[^\s-]+)\s+-\s+(.+)$/i)
      || heading.match(/^(APPENDIX\s+[^\s-]+)\s+-\s+(.+)$/i);
    lines = match ? [match[1], match[2]] : lines;
  }
  const headingLineHeight = centered ? 4.6 : 4.2;
  const height = centered ? 12 + (lines.length * headingLineHeight) : 8 + (lines.length * 4.2);
  return { centered, lines, headingLineHeight, height };
}

function sectionHeadingHeight(doc, heading, profile) {
  return headingLayout(doc, heading, profile).height;
}

function paragraphLayout(doc, block, profile) {
  const label = block?.type === 'clause' ? String(block.label || '') : '';
  const fontSize = profile?.paragraphFontSize || 8;
  const lineHeight = profile?.paragraphLineHeight || 3.8;
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(fontSize);
  const measuredLabelWidth = label ? textWidth(doc, label, fontSize, 'bold') : 0;
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(fontSize);
  const labelWidth = label
    ? (profile?.clauseLabelWidth || Math.min(measuredLabelWidth + 2.5, CONTENT_WIDTH / 3))
    : 0;
  const labelOnOwnLine = Boolean(profile?.clauseLabelWidth && label && measuredLabelWidth + 2.5 > labelWidth);
  const labelLines = labelOnOwnLine
    ? safeSplit(doc, label, CONTENT_WIDTH, profile, fontSize, 'bold')
    : [];
  const bodyLines = safeSplit(doc, block?.text, CONTENT_WIDTH - labelWidth, profile, fontSize, 'normal');
  doc.setFont(FONT_FAMILY, 'normal');
  doc.setFontSize(fontSize);
  const bodyLineCount = Math.min(bodyLines.length, 2);
  const reservedLines = (labelOnOwnLine ? labelLines.length : 0) + bodyLineCount;
  return {
    label,
    labelWidth,
    labelOnOwnLine,
    labelLines,
    bodyLines,
    lineHeight,
    fontSize,
    reservedHeight: (reservedLines * lineHeight) + 1,
    height: ((labelOnOwnLine ? labelLines.length : 0) + bodyLines.length) * lineHeight,
  };
}

function estimateBlockHeight(doc, block, profile) {
  if (!block) return 0;
  if (block.type === 'signatures') return (profile?.signatureHeight || 25) + 5;
  if (block.type === 'table') return 18;
  const layout = paragraphLayout(doc, block, profile);
  return layout.height + (profile?.paragraphGap || 2.5) + 4;
}

function drawSectionHeading(doc, heading, writer, profile) {
  const { centered, lines, headingLineHeight, height } = headingLayout(doc, heading, profile);
  writer.ensure(height + 4, true);
  if (profile) {
    doc.setTextColor(profile.headingColor);
    doc.setDrawColor(profile.tableBorder);
  }
  doc.setFont(FONT_FAMILY, 'bold');
  doc.setFontSize(centered ? (lines.length > 1 ? 11 : 10) : 9);
  setColor(doc, profile?.headingColor || COLORS.brand);
  lines.forEach((line, index) => doc.text(line, centered ? AGREEMENT_PAGE.width / 2 : AGREEMENT_PAGE.margin, writer.y + 4 + (index * headingLineHeight), centered ? { align: 'center' } : undefined));
  writer.y += height;
}

function drawParagraph(doc, block, writer, profile) {
  const layout = paragraphLayout(doc, block, profile);
  const {
    label,
    labelWidth,
    labelOnOwnLine,
    labelLines,
    bodyLines,
    lineHeight,
    fontSize,
  } = layout;
  if (profile) {
    doc.setTextColor(profile.bodyTextColor);
    doc.setDrawColor(profile.tableBorder);
    doc.setFillColor(profile.valueFill);
  }
  writer.ensure(layout.reservedHeight, true);
  doc.setFontSize(fontSize);
  setColor(doc, COLORS.text);
  if (label) {
    doc.setFont(FONT_FAMILY, 'bold');
    if (labelOnOwnLine) {
      labelLines.forEach((line, lineIndex) => {
        doc.text(line, AGREEMENT_PAGE.margin, writer.y + 3.5 + (lineIndex * lineHeight));
      });
      writer.y += labelLines.length * lineHeight;
    } else {
      doc.text(label, AGREEMENT_PAGE.margin, writer.y + 3.5);
    }
  }
  doc.setFont(FONT_FAMILY, 'normal');
  bodyLines.forEach((line) => {
    if (writer.available() < lineHeight + 1) writer.newPage();
    const x = AGREEMENT_PAGE.margin + labelWidth;
    // safeSplit() already produces the final line breaks. Passing maxWidth to
    // doc.text() here would wrap those lines a second time and can cause
    // jsPDF's justification logic to overlap words in long-label clauses.
    doc.text(line, x, writer.y + (lineHeight - 0.5));
    writer.y += lineHeight;
  });
  if (!bodyLines.length && label) writer.y += lineHeight;
  writer.y += profile?.paragraphGap || 2.5;
}

function drawTable(doc, block, writer, profile) {
  const columns = Array.isArray(block.columns) ? block.columns : [];
  const rows = Array.isArray(block.rows) ? block.rows : [];
  if (!columns.length) return;
  const options = block.options || {};
  const widths = Array.isArray(options.widths) && options.widths.length === columns.length
    ? options.widths
    : columns.map(() => CONTENT_WIDTH / columns.length);
  const totalWidth = widths.reduce((sum, width) => sum + Number(width || 0), 0) || CONTENT_WIDTH;
  const targetWidth = profile?.tableWidth || CONTENT_WIDTH;
  const scale = targetWidth / totalWidth;
  const normalizedWidths = widths.map((width) => Number(width || 0) * scale);
  const tableWidth = normalizedWidths.reduce((sum, width) => sum + width, 0);
  const tableStart = profile?.tableWidth ? AGREEMENT_PAGE.margin + ((CONTENT_WIDTH - tableWidth) / 2) : AGREEMENT_PAGE.margin;
  const align = Array.isArray(options.align) ? options.align : [];
  const paddingX = profile?.tablePaddingX || 2;
  const paddingY = profile?.tablePaddingY || 1.5;
  const lineHeight = profile?.tableLineHeight || 3.6;
  const fontSize = profile?.tableFontSize || 7.1;
  const hideHeader = Boolean(options.hideHeader);
  doc.setFont(FONT_FAMILY, 'bold');
  doc.setFontSize(fontSize);
  const headerLines = normalizedWidths.map((width, index) => safeSplit(doc, columns[index], width - paddingX * 2, profile));
  const headerHeight = Math.max(8, ...headerLines.map((lines) => (Math.min(lines.length, 3) * 3) + 4));
  const drawHeader = () => {
    if (hideHeader) return;
    writer.ensure(headerHeight + 5, true);
    let x = tableStart;
    doc.setFont(FONT_FAMILY, 'bold');
    doc.setFontSize(fontSize);
    setColor(doc, COLORS.text);
    normalizedWidths.forEach((width, index) => {
      doc.setFillColor(profile?.referenceCover
        ? (options.labelColumn && index === 0 ? profile.labelFill : profile.valueFill)
        : COLORS.brandLight);
      doc.setTextColor(profile?.bodyTextColor || COLORS.text);
      doc.setDrawColor(profile?.referenceCover ? profile.tableBorder : COLORS.border);
      doc.rect(x, writer.y, width, headerHeight, 'FD');
      headerLines[index].slice(0, 3).forEach((line, lineIndex) => doc.text(line, x + paddingX, writer.y + 4 + (lineIndex * 3)));
      x += width;
    });
    writer.y += headerHeight;
  };
  drawHeader();
  rows.forEach((row) => {
    const cellLines = normalizedWidths.map((width, index) => {
      if (profile?.referenceCover) {
        doc.setFont(FONT_FAMILY, options.labelColumn && index === 0 ? 'bold' : 'normal');
        doc.setFontSize(fontSize);
      }
      return safeSplit(doc, row?.[index], width - paddingX * 2, profile);
    });
    const rowHeight = Math.max(7, ...cellLines.map((lines) => Math.max(1, lines.length) * lineHeight + (paddingY * 2)));
    if (rowHeight > writer.available() || writer.available() < rowHeight + 3) {
      writer.newPage();
      drawHeader();
    }
    let x = tableStart;
    doc.setFont(FONT_FAMILY, 'normal');
    doc.setFontSize(fontSize);
    cellLines.forEach((lines, index) => {
      const width = normalizedWidths[index];
      if (profile?.referenceCover) {
        doc.setFillColor(options.labelColumn && index === 0 ? profile.labelFill : profile.valueFill);
        doc.setTextColor(profile.bodyTextColor);
      }
      doc.setDrawColor(profile?.referenceCover ? profile.tableBorder : COLORS.border);
      if (profile?.referenceCover) doc.rect(x, writer.y, width, rowHeight, 'FD');
      else doc.rect(x, writer.y, width, rowHeight);
      const cellAlign = align[index] || 'left';
      lines.forEach((line, lineIndex) => {
        const lineWidth = textWidth(doc, line, fontSize, index === 0 && options.labelColumn ? 'bold' : 'normal');
        doc.setFont(FONT_FAMILY, index === 0 && options.labelColumn ? 'bold' : 'normal');
        doc.setFontSize(fontSize);
        const textX = cellAlign === 'right'
          ? x + width - paddingX - lineWidth
          : cellAlign === 'center'
            ? x + ((width - lineWidth) / 2)
            : x + paddingX;
        const textY = profile
          ? writer.y + paddingY + 3.5 + (lineIndex * lineHeight)
          : writer.y + 4 + (lineIndex * lineHeight);
        doc.text(line, textX, textY);
      });
      x += width;
    });
    writer.y += rowHeight;
  });
  writer.y += 4;
}

function drawSignatures(doc, block, writer, profile) {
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
  const height = profile?.signatureHeight || 25;
  const lineGap = profile?.signatureLineGap || 3;
  writer.ensure(height + 5, true);
  labels.forEach((label, index) => {
    const x = AGREEMENT_PAGE.margin + ((width + gap) * index);
    if (profile) {
      doc.setTextColor(profile.bodyTextColor);
      doc.setFillColor(profile.valueFill);
      doc.setDrawColor(profile.tableBorder);
    }
    doc.setDrawColor(profile?.referenceCover ? '#202020' : COLORS.border);
    doc.rect(x, writer.y, width, height, profile?.referenceCover ? 'FD' : undefined);
    doc.setFont(FONT_FAMILY, 'bold');
    doc.setFontSize(7);
    setColor(doc, COLORS.text);
    const lines = safeSplit(doc, label, width - 4, profile);
    if (profile?.referenceCover) {
      doc.text('Sign here - X', x + 2.5, writer.y + 6, { align: 'left' });
      const signatureLineY = writer.y + height - 11;
      doc.line(x + 2.5, signatureLineY, x + width - 2.5, signatureLineY);
      const labelStartY = signatureLineY + lineGap + ((lines.length - 1) * 3.5);
      lines.slice(0, 2).forEach((line, lineIndex) => doc.text(
        line,
        x + (width / 2),
        labelStartY - (lineIndex * 3.5),
        { align: 'center' },
      ));
    } else {
      lines.slice(0, 2).forEach((line, lineIndex) => doc.text(
        line,
        x + (width / 2),
        writer.y + 5 + (lineIndex * 3.5),
        { align: 'center' },
      ));
    }
    doc.setFont(FONT_FAMILY, 'normal');
    doc.setFontSize(6.5);
    setColor(doc, COLORS.muted);
    doc.text('Signature / Date', x + (width / 2), writer.y + height - 4, { align: 'center' });
  });
  writer.y += height + 5;
}

function renderBlock(doc, block, writer, profile) {
  if (!block || typeof block !== 'object') return;
  if (block.type === 'heading') return drawSectionHeading(doc, block.text, writer, profile);
  if (block.type === 'table') return drawTable(doc, block, writer, profile);
  if (block.type === 'signatures') return drawSignatures(doc, block, writer, profile);
  drawParagraph(doc, block, writer, profile);
}

function renderEntries(doc, entries, writer, profile) {
  entries.forEach((entry) => {
    if (!entry || !Array.isArray(entry.blocks)) return;
    const heading = String(entry.heading || '').trim();
    const firstBlock = entry.blocks[0];
    const majorSection = /^(SCHEDULE|APPENDIX|DEMAND PROMISSORY|LETTER OF GUARANTEE|ACKNOWLEDGEMENT|DECLARATION)\b/i.test(heading);
    if (majorSection && writer.pageNumber > 1 && writer.y > BODY_TOP) writer.newPage();
    if (heading && heading !== 'LOAN AGREEMENT - CONTINUED') {
      const firstBlockMinimum = profile
        ? estimateBlockHeight(doc, firstBlock, profile)
        : firstBlock?.type === 'table' ? 18 : firstBlock?.type === 'signatures' ? 30 : 8;
      const headingReservation = profile
        ? sectionHeadingHeight(doc, heading, profile) + firstBlockMinimum + 4
        : 13 + firstBlockMinimum;
      writer.ensure(headingReservation, true);
      drawSectionHeading(doc, heading, writer, profile);
    }
    for (let index = 0; index < entry.blocks.length; index += 1) {
      const block = entry.blocks[index];
      const nextBlock = entry.blocks[index + 1];
      if (block?.type === 'signatures' && nextBlock?.type === 'paragraph' && /^\s*\*/.test(String(nextBlock.text || ''))) {
        const footnoteLines = safeSplit(doc, nextBlock.text, CONTENT_WIDTH, profile).length;
        const signatureHeight = profile?.signatureHeight || 25;
        const paragraphLineHeight = profile?.paragraphLineHeight || 3.8;
        writer.ensure(signatureHeight + 5 + (footnoteLines * paragraphLineHeight) + 3, true);
      }
      if (block?.type === 'signatures') {
        let signatureCount = 1;
        while (entry.blocks[index + signatureCount]?.type === 'signatures') signatureCount += 1;
        const signatureHeight = profile?.signatureHeight || 25;
        writer.ensure((signatureCount * (signatureHeight + 5)) + 3, true);
      }
      if (profile?.referenceCover && block?.type === 'heading' && nextBlock) {
        writer.ensure(
          sectionHeadingHeight(doc, block.text, profile) + estimateBlockHeight(doc, nextBlock, profile) + profile.headingContentGap,
          true,
        );
      }
      renderBlock(doc, block, writer, profile);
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
  layoutProfile = null,
}) {
  const validation = buildAgreementValidation(resolverResult, lenderIdentity, allowDraft, expectedKind);
  if (!validation.canGenerate) return { pdfBlob: null, fileName, validation };
  const fields = resolverResult?.fields || {};
  const entries = typeof buildPages === 'function' ? buildPages(fields) : [];
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', putOnlyUsedFonts: true, compress: true });
  doc.setProperties({ title: `${title} - Draft`, subject: 'Loan Agreement draft', author: 'Sivels Finance' });
  const logoDataUrl = await loadLogoDataUrl();
  const writer = createWriter(doc, logoDataUrl, fields, headerText, layoutProfile);
  drawCover(doc, writer, fields, validation.lender, title, subtitle, contents, layoutProfile);
  writer.newPage();
  renderEntries(doc, entries, writer, layoutProfile);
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
