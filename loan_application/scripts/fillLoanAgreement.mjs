import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const UNDERLINE_RUN = /<w:r(?:\s[^>]*)?>\s*<w:rPr>(?:(?!<\/w:r>)[\s\S])*?<w:u w:val="single"\/>(?:(?!<\/w:r>)[\s\S])*?<\/w:rPr>\s*(?:<w:tab\/>)+\s*<\/w:r>/g;

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function xmlDecode(value) {
  return String(value ?? '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function cellText(cellXml) {
  return [...cellXml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)]
    .map((match) => xmlDecode(match[1]))
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeLabel(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function neighboringChars(xml, start, end) {
  const before = xml.slice(Math.max(0, start - 400), start);
  const after = xml.slice(end, end + 400);
  const beforeText = [...before.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((match) => xmlDecode(match[1])).join('');
  const afterText = [...after.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((match) => xmlDecode(match[1])).join('');
  return {
    prev: beforeText.slice(-1),
    next: afterText.slice(0, 1),
  };
}

function spacedInsert(xml, start, end, value) {
  const text = String(value ?? '').trim();
  if (!text) return '';
  const { prev, next } = neighboringChars(xml, start, end);
  let nextValue = text;
  if (prev && !/\s/.test(prev) && !/^[\s,.;:)%]/.test(nextValue)) nextValue = ` ${nextValue}`;
  if (next && /[A-Za-z0-9]/.test(next) && !/\s$/.test(nextValue)) nextValue = `${nextValue} `;
  return nextValue;
}

function withoutUnderline(rPr) {
  return String(rPr || '')
    .replace(/<w:u\b[^>]*\/>/g, '')
    .replace(/<w:u\b[^>]*>[\s\S]*?<\/w:u>/g, '')
    .replace(/<w:rPr>\s*<\/w:rPr>/g, '');
}

function underlineReplacement(runXml, value) {
  const rPr = withoutUnderline(runXml.match(/<w:rPr>[\s\S]*?<\/w:rPr>/)?.[0] || '');
  return `<w:r>${rPr}<w:t xml:space="preserve">${xmlEscape(value)}</w:t></w:r>`;
}

function removeUnderlineMarks(xml) {
  let next = xml.replace(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g, (paragraph) => (
    paragraph.includes('<v:line ') ? '' : paragraph
  ));
  next = next.replace(/<w:u\b[^>]*\/>/g, '');
  next = next.replace(/<w:u\b[^>]*>[\s\S]*?<\/w:u>/g, '');
  return next;
}

function fillUnderlinedTabs(cellXml, values) {
  const queue = values.map((value) => String(value ?? '').trim()).filter(Boolean);
  if (!queue.length) return cellXml;
  UNDERLINE_RUN.lastIndex = 0;
  return cellXml.replace(UNDERLINE_RUN, (match, offset) => {
    const next = queue.shift();
    if (!next) return match;
    return underlineReplacement(match, spacedInsert(cellXml, offset, offset + match.length, next));
  });
}

function fillEmptyCell(cellXml, value) {
  const text = String(value ?? '').trim();
  if (!text) return cellXml;
  if (cellText(cellXml)) return cellXml;
  return cellXml.replace(/<\/w:p>/, `<w:r><w:rPr><w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`);
}

function fillValueCell(cellXml, value) {
  const text = String(value ?? '').trim();
  if (!text) return cellXml;
  UNDERLINE_RUN.lastIndex = 0;
  const hasUnderline = UNDERLINE_RUN.test(cellXml);
  UNDERLINE_RUN.lastIndex = 0;
  if (hasUnderline) return fillUnderlinedTabs(cellXml, [text]);
  return fillEmptyCell(cellXml, text);
}

function splitCells(rowXml) {
  const cells = [];
  const pattern = /<w:tc[\s>][\s\S]*?<\/w:tc>/g;
  let match = pattern.exec(rowXml);
  while (match) {
    cells.push(match[0]);
    match = pattern.exec(rowXml);
  }
  return cells;
}

function replaceCells(rowXml, cells) {
  let index = 0;
  return rowXml.replace(/<w:tc[\s>][\s\S]*?<\/w:tc>/g, () => cells[index++] || '');
}

function tickSecurityDocuments(cellXml, fields) {
  const ticks = [fields.hasPromissoryNote, fields.hasCheques, fields.hasGuarantor];
  let index = 0;
  return cellXml.replace(/<w:t>□<\/w:t>/g, (match) => {
    const shouldTick = ticks[index];
    index += 1;
    return shouldTick ? '<w:t>☑</w:t>' : match;
  });
}

const LABEL_FIELDS = {
  'loan account number': 'loanAccountNumber',
  'date of execution': 'executionDate',
  'name & address of borrower': 'borrowerNameAddress',
  'name & address of borrower/mortgagor': 'borrowerNameAddress',
  'name & address of co-borrower(s)': 'coBorrowerNameAddress',
  'name & address of guarantor(s), if any': 'guarantorNameAddress',
  'principal loan amount (rs.)': 'loanAmount',
  'specified purpose': 'specifiedPurpose',
  disbursement: 'disbursementCount',
  tenor: 'tenureMonths',
  'processing fee': 'processingFee',
  'default/penal charges': 'penalCharge',
  'emi amount': 'emiAmount',
  'due date / frequency': 'emiDay',
  'repayable on demand (y/n)': 'repayableOnDemand',
};

function fillScheduleTables(xml, fields) {
  return xml.replace(/<w:tr[\s>][\s\S]*?<\/w:tr>/g, (rowXml) => {
    const cells = splitCells(rowXml);
    if (cells.length < 2) return rowXml;
    const label = normalizeLabel(cellText(cells[0]));
    if (label === 'security documents taken (tick)') {
      cells[1] = tickSecurityDocuments(cells[1], fields);
      return replaceCells(rowXml, cells);
    }
    if (label === 'rate of interest (roi)') {
      cells[1] = fillInterestCell(cells[1], fields);
      return replaceCells(rowXml, cells);
    }
    const fieldName = LABEL_FIELDS[label];
    if (!fieldName) return rowXml;
    cells[1] = fillValueCell(cells[1], fields[fieldName]);
    return replaceCells(rowXml, cells);
  });
}

function fillInterestCell(cellXml, fields) {
  if (!fields.interestRate) return cellXml;
  if (fields.interestKind === 'floating') return fillUnderlinedTabs(cellXml, [fields.interestRate]);
  UNDERLINE_RUN.lastIndex = 0;
  const tabs = cellXml.match(UNDERLINE_RUN) || [];
  UNDERLINE_RUN.lastIndex = 0;
  if (tabs.length >= 2) {
    let seen = 0;
    return cellXml.replace(UNDERLINE_RUN, (match, offset) => {
      seen += 1;
      if (seen !== 2) return match;
      return underlineReplacement(match, spacedInsert(cellXml, offset, offset + match.length, fields.interestRate));
    });
  }
  return fillUnderlinedTabs(cellXml, [fields.interestRate]);
}

function buildTextIndex(xml) {
  const pattern = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>/g;
  let text = '';
  const positions = [];
  let match = pattern.exec(xml);
  while (match) {
    const chunk = match[1] != null ? xmlDecode(match[1]) : ' ';
    for (let index = 0; index < chunk.length; index += 1) {
      positions.push(match.index);
    }
    text += chunk;
    match = pattern.exec(xml);
  }
  return { text, positions };
}

function xmlEndAfterNeedle(xml, needleEnd) {
  const pattern = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\s*\/>/g;
  let consumed = 0;
  let match = pattern.exec(xml);
  while (match) {
    const chunk = match[1] != null ? xmlDecode(match[1]) : ' ';
    consumed += chunk.length;
    if (consumed >= needleEnd) return match.index + match[0].length;
    match = pattern.exec(xml);
  }
  return xml.length;
}

function fillNextUnderlineAfter(xml, needle, value, occurrence = 0) {
  const textValue = String(value ?? '').trim();
  if (!textValue) return xml;
  const { text } = buildTextIndex(xml);
  let from = 0;
  let found = -1;
  for (let seen = 0; seen <= occurrence; seen += 1) {
    found = text.indexOf(needle, from);
    if (found < 0) return xml;
    from = found + needle.length;
  }
  const xmlFrom = xmlEndAfterNeedle(xml, found + needle.length);
  const slice = xml.slice(xmlFrom);
  UNDERLINE_RUN.lastIndex = 0;
  const runMatch = UNDERLINE_RUN.exec(slice);
  UNDERLINE_RUN.lastIndex = 0;
  if (!runMatch) return xml;
  const absolute = xmlFrom + runMatch.index;
  const replacement = underlineReplacement(
    runMatch[0],
    spacedInsert(xml, absolute, absolute + runMatch[0].length, textValue),
  );
  return xml.slice(0, absolute) + replacement + xml.slice(absolute + runMatch[0].length);
}

function fillParagraphBlanks(xml, fields) {
  let next = xml;
  next = fillNextUnderlineAfter(next, 'Date:', fields.executionDate);
  next = fillNextUnderlineAfter(next, 'Place:', fields.loanAmount);
  next = fillNextUnderlineAfter(next, 'Loan Agreement dated', fields.executionDate);
  next = fillNextUnderlineAfter(next, 'unsecured loan of Rs.', fields.loanAmount);
  next = fillNextUnderlineAfter(next, 'sanctioned and disbursed a loan of Rs.', fields.loanAmount);
  next = fillNextUnderlineAfter(next, 'the sum of Rs.', fields.loanAmount);
  next = fillNextUnderlineAfter(next, '(Rupees', fields.loanAmountWords);

  next = fillNamedParty(next, 'Name of Borrower:', fields.borrower);
  next = fillNamedParty(next, 'Name of Co-Borrower 1:', fields.coBorrower1);
  next = fillNamedParty(next, 'Name of Co-Borrower 2:', fields.coBorrower2);
  next = fillNamedParty(next, 'Name of Guarantor:', fields.guarantor);
  next = fillChequeRows(next, fields.cheques || []);
  next = fillPropertyDescription(next, fields.propertyDescription);
  return next;
}

function fillNamedParty(xml, label, party) {
  if (!party?.name) return xml;
  const { text, positions } = buildTextIndex(xml);
  const start = text.indexOf(label);
  if (start < 0) return xml;
  const xmlStart = positions[start];
  if (xmlStart == null) return xml;
  const end = xml.indexOf('</w:p>', xmlStart);
  if (end < 0) return xml;
  const paragraph = xml.slice(xmlStart, end);
  const values = [party.name, party.age, party.relation, party.address].map((item) => String(item || '').trim());
  let index = 0;
  UNDERLINE_RUN.lastIndex = 0;
  const filled = paragraph.replace(UNDERLINE_RUN, (match, offset) => {
    const value = values[index];
    index += 1;
    if (!value) return match;
    return underlineReplacement(match, spacedInsert(paragraph, offset, offset + match.length, value));
  });
  return xml.slice(0, xmlStart) + filled + xml.slice(end);
}

function fillChequeRows(xml, cheques) {
  if (!cheques.length) return xml;
  let chequeIndex = 0;
  return xml.replace(/<w:tr[\s>][\s\S]*?<\/w:tr>/g, (rowXml) => {
    const cells = splitCells(rowXml);
    if (cells.length < 5) return rowXml;
    const serial = cellText(cells[0]);
    if (!/^[1-6]$/.test(serial) || chequeIndex >= cheques.length) return rowXml;
    const cheque = cheques[chequeIndex];
    chequeIndex += 1;
    cells[1] = fillEmptyCell(cells[1], cheque.bankBranch);
    cells[2] = fillEmptyCell(cells[2], cheque.chequeNumber);
    cells[3] = fillEmptyCell(cells[3], cheque.amount);
    cells[4] = fillEmptyCell(cells[4], cheque.drawer);
    return replaceCells(rowXml, cells);
  });
}

function fillPropertyDescription(xml, description) {
  const text = String(description || '').trim();
  if (!text) return xml;
  const marker = xml.indexOf('being:</w:t>');
  if (marker < 0) return xml;
  const paragraphEnd = xml.indexOf('</w:p>', marker);
  if (paragraphEnd < 0) return xml;
  const insertAt = paragraphEnd + '</w:p>'.length;
  const paragraph = `<w:p><w:pPr><w:pStyle w:val="BodyText"/><w:spacing w:before="80"/><w:rPr><w:sz w:val="21"/></w:rPr></w:pPr><w:r><w:rPr><w:sz w:val="21"/></w:rPr><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r></w:p>`;
  return xml.slice(0, insertAt) + paragraph + xml.slice(insertAt);
}

function zipDirectory(sourceDir, targetFile) {
  const zipPath = targetFile.replace(/\.docx$/i, '.zip');
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  if (fs.existsSync(targetFile)) fs.unlinkSync(targetFile);
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Compress-Archive -Path '${sourceDir}\\*' -DestinationPath '${zipPath}' -Force`,
  ], { stdio: 'pipe' });
  fs.renameSync(zipPath, targetFile);
}

function unzipDocx(docxPath, targetDir) {
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.mkdirSync(targetDir, { recursive: true });
  const zipPath = `${targetDir}.zip`;
  fs.copyFileSync(docxPath, zipPath);
  execFileSync('powershell.exe', [
    '-NoProfile',
    '-Command',
    `Expand-Archive -LiteralPath '${zipPath}' -DestinationPath '${targetDir}' -Force`,
  ], { stdio: 'pipe' });
  fs.unlinkSync(zipPath);
}

export function fillLoanAgreementDocx({ templatePath, fields, outputDocxPath }) {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loan-agreement-'));
  try {
    unzipDocx(templatePath, workDir);
    const documentPath = path.join(workDir, 'word', 'document.xml');
    let xml = fs.readFileSync(documentPath, 'utf8');
    xml = fillScheduleTables(xml, fields);
    xml = fillParagraphBlanks(xml, fields);
    xml = removeUnderlineMarks(xml);
    fs.writeFileSync(documentPath, xml);
    zipDirectory(workDir, outputDocxPath);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

export function convertDocxToPdf(docxPath, pdfPath) {
  const script = `
$word = $null
$doc = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $doc = $word.Documents.Open('${docxPath.replace(/'/g, "''")}')
  $doc.SaveAs([ref]'${pdfPath.replace(/'/g, "''")}', [ref]17)
} finally {
  if ($doc -ne $null) { $doc.Close($false) }
  if ($word -ne $null) { $word.Quit() }
}
`;
  execFileSync('powershell.exe', ['-NoProfile', '-Command', script], { stdio: 'pipe', timeout: 120000 });
  if (!fs.existsSync(pdfPath)) throw new Error('Word did not create the loan agreement PDF.');
}

export function generateLoanAgreementPdf({ kind, fields, outputPdfPath }) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const templateName = kind === 'secured' ? 'secured-agreement.docx' : 'unsecured-agreement.docx';
  const templatePath = path.join(root, 'Business_Modules', 'operations_module', 'src', 'assets', 'loan-agreements', templateName);
  if (!fs.existsSync(templatePath)) throw new Error(`Loan agreement template is missing: ${templateName}`);
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'loan-agreement-pdf-'));
  const docxPath = path.join(workDir, 'agreement.docx');
  try {
    fillLoanAgreementDocx({ templatePath, fields, outputDocxPath: docxPath });
    convertDocxToPdf(docxPath, outputPdfPath);
  } finally {
    fs.rmSync(workDir, { recursive: true, force: true });
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  const kind = process.argv.includes('--secured') ? 'secured' : 'unsecured';
  const fieldsPath = process.argv[process.argv.indexOf('--fields') + 1];
  const outPath = process.argv[process.argv.indexOf('--out') + 1];
  if (!fieldsPath || !outPath) {
    console.error('Usage: node scripts/fillLoanAgreement.mjs --fields fields.json --out agreement.pdf [--secured]');
    process.exit(1);
  }
  const fields = JSON.parse(fs.readFileSync(fieldsPath, 'utf8'));
  generateLoanAgreementPdf({ kind, fields, outputPdfPath: outPath });
  console.log(outPath);
}
