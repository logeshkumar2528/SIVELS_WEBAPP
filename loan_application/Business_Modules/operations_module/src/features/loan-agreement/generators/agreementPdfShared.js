import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';

export const AGREEMENT_PAGE = Object.freeze({
  width: 595.25,
  height: 842,
});

export const COLORS = Object.freeze({
  draft: rgb(0.62, 0.29, 0),
  dark: rgb(0.12, 0.14, 0.13),
});

const UNAPPROVED_TEMPLATE_IDENTITY = 'The supplied template contains Lighthouse Financial Services Private Limited legal identity and is not an approved Sivels legal template.';

export function displayValue(value, fallback = '[NOT AVAILABLE]') {
  return value === undefined || value === null || String(value).trim() === '' ? fallback : String(value);
}

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function normalizeLenderIdentity(lenderIdentity) {
  const name = lenderIdentity?.legalName || lenderIdentity?.name || lenderIdentity?.displayName;
  const address = lenderIdentity?.registeredAddress || lenderIdentity?.address;
  return {
    name: displayValue(name, '[VERIFIED LENDER IDENTITY REQUIRED]'),
    address: displayValue(address, '[VERIFIED REGISTERED ADDRESS REQUIRED]'),
    cin: displayValue(lenderIdentity?.cin, '[CIN NOT VERIFIED]'),
    gstin: displayValue(lenderIdentity?.gstin, '[GSTIN NOT VERIFIED]'),
  };
}

export function buildAgreementValidation(resolverResult, lenderIdentity, allowDraft = true, expectedKind = null) {
  const blockers = [
    ...(resolverResult?.missingFields || []),
    ...(resolverResult?.conflicts || []),
    ...(resolverResult?.errors || []).map((error) => error?.message || String(error)),
    UNAPPROVED_TEMPLATE_IDENTITY,
  ];
  const lender = normalizeLenderIdentity(lenderIdentity);
  if (!lenderIdentity?.legalName && !lenderIdentity?.name && !lenderIdentity?.displayName) {
    blockers.push('verified lender legal identity');
  }
  const classificationBlocked = !resolverResult
    || !['secured', 'unsecured'].includes(resolverResult.kind)
    || (expectedKind && resolverResult.kind !== expectedKind)
    || ['unauthorized', 'failed', 'conflict'].includes(resolverResult.state);

  // The supplied source PDFs are not approved Sivels legal documents. Any
  // generated result must remain a draft even when source data is complete.
  const productionReady = false;
  const draft = true;
  return {
    state: classificationBlocked ? 'blocked' : 'draft',
    kind: resolverResult?.kind || null,
    productionReady,
    draft,
    canGenerate: !classificationBlocked && allowDraft,
    blockers: [...new Set(blockers)],
    lender,
  };
}

export async function loadAgreementTemplate(templateUrl, expectedPageCount) {
  const response = await fetch(templateUrl);
  if (!response.ok) throw new Error(`Unable to load the Loan Agreement template (${response.status}).`);
  const pdf = await PDFDocument.load(await response.arrayBuffer());
  if (pdf.getPageCount() !== expectedPageCount) {
    throw new Error(`Loan Agreement template page count mismatch. Expected ${expectedPageCount}, received ${pdf.getPageCount()}.`);
  }
  for (const page of pdf.getPages()) {
    const { width, height } = page.getSize();
    if (Math.abs(width - AGREEMENT_PAGE.width) > 1 || Math.abs(height - AGREEMENT_PAGE.height) > 1) {
      throw new Error('Loan Agreement template contains a non-A4 page.');
    }
  }
  return pdf;
}

function normalizeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function wrapText(font, text, fontSize, width) {
  const words = normalizeText(text).split(' ').filter(Boolean);
  if (words.length === 0) return [];
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, fontSize) <= width) {
      line = candidate;
      continue;
    }
    if (!line) return null;
    lines.push(line);
    line = word;
  }
  if (line) lines.push(line);
  return lines;
}

function drawMappedText(page, font, entry, rawValue) {
  if (!hasValue(rawValue)) return null;
  const fontSize = entry.fontSize || 8;
  const lineHeight = entry.lineHeight || fontSize + 1.5;
  const lines = wrapText(font, rawValue, fontSize, entry.width);
  if (!lines || lines.length * lineHeight > entry.height) return `${entry.key} does not fit the approved template field.`;
  lines.forEach((line, index) => {
    const lineWidth = font.widthOfTextAtSize(line, fontSize);
    const x = entry.align === 'right'
      ? entry.x + entry.width - lineWidth
      : entry.align === 'center'
        ? entry.x + ((entry.width - lineWidth) / 2)
        : entry.x;
    page.drawText(line, {
      x,
      y: entry.y - (index * lineHeight),
      size: fontSize,
      font,
      color: COLORS.dark,
    });
  });
  return null;
}

async function applyFieldMappings(pdf, mappings, fields) {
  const overflow = [];
  const font = await pdf.embedFont(StandardFonts.TimesRoman);
  for (const entry of mappings) {
    if (entry.key === 'cheques') continue;
    const page = pdf.getPage(entry.pageIndex);
    const message = drawMappedText(page, font, entry, entry.value(fields));
    if (message) overflow.push(message);
  }
  return { overflow, font };
}

function drawDraftMark(pdf, font) {
  pdf.getPages().forEach((page) => {
    page.drawText('DRAFT - NOT FOR EXECUTION', {
      x: 36,
      y: 808,
      size: 7,
      font,
      color: COLORS.draft,
    });
  });
}

function drawChequeRegister(pdf, fields, font, pageIndex) {
  const rows = Array.isArray(fields?.cheques) ? fields.cheques : [];
  if (rows.length === 0) return [];
  if (rows.length > 6) return ['More than six cheque records cannot fit the supplied unsecured template.'];

  const page = pdf.getPage(pageIndex);
  const startsAt = 588;
  const rowHeight = 44;
  const columns = [
    { x: 56, width: 45, value: (_, index) => String(index + 1) },
    { x: 113, width: 132, value: (row) => row.bankBranch },
    { x: 250, width: 75, value: (row) => row.chequeNumber },
    { x: 331, width: 74, value: (row) => row.amount },
    { x: 411, width: 96, value: (row) => row.drawer },
  ];
  const overflow = [];
  rows.forEach((row, index) => {
    const y = startsAt - (index * rowHeight);
    columns.forEach((column) => {
      const message = drawMappedText(page, font, { ...column, key: `cheque-${index}`, y, height: 14, fontSize: 7 }, column.value(row, index));
      if (message) overflow.push(message);
    });
  });
  return overflow;
}

export async function renderAgreementTemplate({
  templateUrl,
  expectedPageCount,
  mappings,
  resolverResult,
  lenderIdentity,
  fileName,
  allowDraft = true,
  expectedKind = null,
}) {
  const validation = buildAgreementValidation(resolverResult, lenderIdentity, allowDraft, expectedKind);
  if (!validation.canGenerate) return { pdfBlob: null, fileName, validation };

  const pdf = await loadAgreementTemplate(templateUrl, expectedPageCount);
  const draftFont = await pdf.embedFont(StandardFonts.HelveticaBold);
  drawDraftMark(pdf, draftFont);
  const fields = resolverResult?.fields || {};
  const flattenedMappings = Object.values(mappings).flat().filter((entry) => entry?.key && entry.key !== 'cheques');
  const mapped = await applyFieldMappings(pdf, flattenedMappings, fields);
  const overflow = [...mapped.overflow];
  if (Array.isArray(fields.coBorrowers) && fields.coBorrowers.length > 2) {
    overflow.push('The supplied promissory-note template has space for only two co-borrowers.');
  }
  if (mappings.chequeRegister) overflow.push(...drawChequeRegister(pdf, fields, mapped.font, mappings.chequeRegister.pageIndex));

  if (overflow.length > 0) {
    const nextValidation = {
      ...validation,
      canGenerate: false,
      blockers: [...new Set([...validation.blockers, ...overflow])],
    };
    return { pdfBlob: null, fileName, validation: nextValidation };
  }

  const bytes = await pdf.save();
  return {
    pdfBlob: new Blob([bytes], { type: 'application/pdf' }),
    fileName,
    validation,
  };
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

