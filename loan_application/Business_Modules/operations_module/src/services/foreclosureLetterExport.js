import jsPDF from 'jspdf';
import LogoImage from '../../../../Core/src/assets/branding/SivelsFinanceLogo.jpg';
import { formatDate, getIstCalendarDateString, getIstTodayDateString } from '../../../../Core/src/utils/dateHelper';

const PAGE = Object.freeze({ width: 210, height: 297, margin: 16 });

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') return record[key];
  }
  return null;
}

function isPresent(value) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

function textValue(value) {
  return isPresent(value) ? String(value) : 'Not available';
}

function loadLogoImage() {
  if (typeof document === 'undefined') return Promise.resolve(null);
  const image = document.createElement('img');
  image.crossOrigin = 'anonymous';
  image.src = LogoImage;
  return new Promise((resolve) => {
    if (image.complete) {
      resolve(image.naturalWidth ? image : null);
      return;
    }
    image.addEventListener('load', () => resolve(image), { once: true });
    image.addEventListener('error', () => resolve(null), { once: true });
  });
}

function addLogo(pdf, image, x, y, width = 42) {
  if (!image) return;
  const sourceWidth = image.naturalWidth || image.width;
  const sourceHeight = image.naturalHeight || image.height;
  if (!sourceWidth || !sourceHeight) return;
  const height = width * (sourceHeight / sourceWidth);
  pdf.addImage(image, 'JPEG', x, y, width, height);
}

function drawLetterText(pdf, value, x, y, { size = 10, style = 'normal', align = 'left', underline = false } = {}) {
  pdf.setFont('times', style);
  pdf.setFontSize(size);
  pdf.setTextColor(0, 0, 0);
  pdf.text(String(value), x, y, { align });
  if (underline) {
    const textWidth = pdf.getTextWidth(String(value));
    const startX = align === 'center' ? x - (textWidth / 2) : align === 'right' ? x - textWidth : x;
    pdf.setLineWidth(0.25);
    pdf.line(startX, y + 1, startX + textWidth, y + 1);
  }
}

function drawLetterWrappedText(pdf, value, x, y, width, { size = 10, lineHeight = 4.8 } = {}) {
  pdf.setFont('times', 'normal');
  pdf.setFontSize(size);
  pdf.setTextColor(0, 0, 0);
  const lines = pdf.splitTextToSize(String(value), width);
  lines.forEach((line, index) => pdf.text(line, x, y + (index * lineHeight)));
  return y + (lines.length * lineHeight);
}

function letterDateValue(value) {
  const calendarDate = getIstCalendarDateString(value);
  const formatted = calendarDate ? formatDate(`${calendarDate}T12:00:00Z`) : 'Not available';
  return formatted === 'Not available' ? formatted : formatted.replace(/\s+/g, '-');
}

function letterDotDateValue(value) {
  const formatted = letterDateValue(value);
  if (formatted === 'Not available') return formatted;
  const [day, month, year] = formatted.split('-');
  const monthNumber = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(month) + 1;
  return monthNumber > 0 ? `${day}.${String(monthNumber).padStart(2, '0')}.${year}` : formatted;
}

function letterAmountValue(value) {
  if (!isPresent(value)) return 'Not available';
  const numericValue = Number(value);
  return Number.isFinite(numericValue)
    ? numericValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : textValue(value);
}

function renderLetterFieldValue(field) {
  if (field.type === 'amount') return letterAmountValue(field.value);
  if (field.type === 'percent') {
    if (!isPresent(field.value)) return 'Not available';
    const numericValue = Number(field.value);
    return Number.isFinite(numericValue) ? `${numericValue.toFixed(2)}%` : textValue(field.value);
  }
  if (field.type === 'date') return letterDateValue(field.value);
  return textValue(field.value);
}

function drawLetterTable(pdf, rows, startY) {
  const x = PAGE.margin;
  const width = PAGE.width - (PAGE.margin * 2);
  const labelWidth = 94;
  const valueWidth = width - labelWidth;
  let y = startY;

  rows.forEach(({ label, value, bold = false }) => {
    pdf.setFont('times', bold ? 'bold' : 'normal');
    pdf.setFontSize(8.5);
    const labelLines = pdf.splitTextToSize(String(label), labelWidth - 8);
    const valueLines = pdf.splitTextToSize(String(value), valueWidth - 8);
    const rowHeight = Math.max(9, (Math.max(labelLines.length, valueLines.length) * 4) + 5);
    pdf.setFillColor(255, 255, 255);
    pdf.setDrawColor(70, 70, 70);
    pdf.setLineWidth(0.25);
    pdf.rect(x, y, width, rowHeight, 'FD');
    pdf.line(x + labelWidth, y, x + labelWidth, y + rowHeight);
    labelLines.forEach((line, index) => drawLetterText(pdf, line, x + 4, y + 5.6 + (index * 4), { size: 8.2, style: bold ? 'bold' : 'normal' }));
    valueLines.forEach((line, index) => drawLetterText(pdf, line, x + labelWidth + 4, y + 5.6 + (index * 4), { size: 8.5, style: bold ? 'bold' : 'normal' }));
    y += rowHeight;
  });

  return y;
}

function drawLetterFooter(pdf, pageNumber) {
  const y = PAGE.height - 13;
  pdf.setDrawColor(70, 70, 70);
  pdf.setLineWidth(0.25);
  pdf.line(PAGE.margin, y - 4, PAGE.width - PAGE.margin, y - 4);
  drawLetterText(pdf, 'Sivels Finance', PAGE.margin, y, { size: 8, style: 'bold' });
  drawLetterText(pdf, `Page ${pageNumber} of 2`, PAGE.width - PAGE.margin, y, { size: 8, align: 'right' });
}

function drawLetterNumberedParagraph(pdf, number, value, y) {
  const numberWidth = 9;
  const textWidth = PAGE.width - (PAGE.margin * 2) - numberWidth;
  const lines = pdf.splitTextToSize(String(value), textWidth);
  drawLetterText(pdf, `${number}.`, PAGE.margin, y, { size: 9, style: 'bold' });
  lines.forEach((line, index) => drawLetterText(pdf, line, PAGE.margin + numberWidth, y + (index * 4.1), { size: 9 }));
  return y + (lines.length * 4.1) + 4.5;
}

function drawPendingTermsPage(pdf, image, model) {
  pdf.addPage('a4', 'portrait');
  addLogo(pdf, image, PAGE.width - PAGE.margin - 42, PAGE.margin, 42);
  drawLetterText(pdf, 'Note:', PAGE.margin, 46, { size: 11, style: 'bold' });

  const validityDate = letterDateValue(model.validityDate);
  const legalBeneficiaryName = isPresent(model.legalBeneficiaryName)
    ? model.legalBeneficiaryName
    : '[Verified Sivels Legal Beneficiary Name]';
  const customerServiceEmail = isPresent(model.customerServiceEmail)
    ? model.customerServiceEmail
    : '[Verified Sivels Customer Service Email]';
  const notes = [
    'Foreclosure amount has been calculated on the assumption that your last instalment has been cleared.',
    `Interest amount is the interest run only till ${validityDate}. Kindly ensure funds are realised in your loan account on or before ${validityDate}. The instalment repayment instrument (PDC/NACH) for the current month will be presented irrespective of the date of repayment of the loan. Please note that cheque clearance may take up to four working days. The above figures are subject to modification in the event of any cheque return information obtained subsequently or delay in receipt of closure proceeds.`,
    `The cheques/pay orders should be in favour of ${legalBeneficiaryName}.`,
    'For foreclosure of a loan, the applicants must provide ID proof and proof of permanent address.',
    'The above figures are subject to modification in the event of any cheque return information obtained subsequently or delay in receipt of closure proceeds.',
    'The instalment repayment instrument (PDC/NACH) for the current month will be presented irrespective of the date of repayment of the loan.',
    `Upon payment of total Foreclosure amount, the property owners (borrower/co-borrower) shall place a request with our customer service team at ${customerServiceEmail} for collection of the original property documents (if applicable). These documents can be collected from either the Loan Servicing Branch or the nearest Sivels branch, as per the convenience of the property owners. Property owners are requested to visit our office to collect the documents. If a visit is not feasible, please reach out to a Sivels representative to understand the specific Power of Attorney format required for this purpose. Original documents (if any), along with unused PDCs, will be released to the property owners/power of attorney holder/authorised person within 30 days from loan closure, provided they present their photo ID proof and a bank statement reflecting clearance of the loan closure cheque.`,
    "Any outstanding balance resulting from a returned cheque or cancelled NACH, or any surplus payment from an instalment, will be reconciled in your loan account within fifteen working days of the loan's closure.",
  ];

  let y = 56;
  notes.forEach((note, index) => {
    y = drawLetterNumberedParagraph(pdf, index + 1, note, y);
  });

  const closingY = Math.min(y + 3, PAGE.height - 42);
  drawLetterText(pdf, 'Thank you', PAGE.margin, closingY, { size: 10 });
  drawLetterText(pdf, 'SIVELS FINANCE', PAGE.margin, closingY + 7, { size: 10, style: 'bold' });
  drawLetterText(pdf, '*This is a computer-generated letter; hence, it does not require any signature.', PAGE.margin, closingY + 15, { size: 8.5, style: 'italic' });
  drawLetterFooter(pdf, 2);
}

export function buildForeclosureLetterModel({ application, saved, outdated = false }) {
  const customerName = readValue(application, 'customerName', 'fullName', 'FullName');
  const customerCode = readValue(application, 'customerCode', 'CustomerCode');
  const customerAddress = readValue(application, 'customerAddress', 'address', 'currentAddress', 'permanentAddress');
  const contactNumber = readValue(application, 'contactNumber', 'mobileNumber', 'phoneNumber', 'mobile', 'contactNo');
  const loanAccountNumber = readValue(application, 'loanAccountNumber', 'LoanAccountNumber');
  const loanProductName = readValue(application, 'loanProductName', 'LoanProductName');
  const foreclosureDate = readValue(saved, 'foreclosureDate');
  const interestFromDate = readValue(saved, 'interestFromDate');
  const validityDate = readValue(saved, 'validityDate', 'validUntil', 'validThrough');
  const legalBeneficiaryName = readValue(saved, 'legalBeneficiaryName', 'legalBeneficiary', 'foreclosureLegalBeneficiaryName');
  const customerServiceEmail = readValue(saved, 'customerServiceEmail', 'serviceEmail', 'foreclosureCustomerServiceEmail');
  const interestPeriodLabel = isPresent(interestFromDate) && isPresent(foreclosureDate)
    ? `From ${letterDotDateValue(interestFromDate)} to ${letterDotDateValue(foreclosureDate)}`
    : 'From DD.MM.YYYY to DD.MM.YYYY';
  const interestPeriodValue = isPresent(interestFromDate) && isPresent(foreclosureDate)
    ? `${letterDotDateValue(interestFromDate).replace(/\./g, '-')} to ${letterDotDateValue(foreclosureDate).replace(/\./g, '-')}`
    : null;

  const fields = [
    { key: 'loanAccountNumber', label: 'Loan Account Number', value: loanAccountNumber, type: 'text' },
    { key: 'interestRatePercent', label: 'Rate of Interest (%)', value: readValue(saved, 'interestRatePercent', 'rateOfInterest'), type: 'percent' },
    { key: 'validityDate', label: 'Validity Date of Foreclosure/Early Settlement', value: validityDate, type: 'date' },
    { key: 'principalOutstanding', label: 'Principal Outstanding Amount', value: readValue(saved, 'principalOutstanding'), type: 'amount' },
    { key: 'instalmentPendingAmount', label: 'Instalment Pending Amount (c + d)', value: readValue(saved, 'instalmentPendingAmount'), type: 'amount' },
    { key: 'instalmentPrincipalPending', label: 'Instalment Principal Amount (c)', value: readValue(saved, 'instalmentPrincipalPending'), type: 'amount' },
    { key: 'instalmentInterestPending', label: 'Instalment Interest Amount (d)', value: readValue(saved, 'instalmentInterestPending'), type: 'amount' },
    { key: 'interestForTheMonth', label: 'Interest for the Month', value: readValue(saved, 'interestForTheMonth'), type: 'amount' },
    { key: 'interestPeriod', label: interestPeriodLabel, value: interestPeriodValue, type: 'text' },
    { key: 'totalForeclosureAmount', label: 'Total Foreclosure Amount (A)', value: readValue(saved, 'totalForeclosureAmount'), type: 'amount' },
    { key: 'excessRefundable', label: 'Excess Refundable (B)', value: readValue(saved, 'excessRefundable'), type: 'amount' },
    { key: 'finalForeclosureAmount', label: 'Final Foreclosure amount(A-B)', value: readValue(saved, 'finalForeclosureAmount'), type: 'amount', bold: true },
    { key: 'perDayBrokenPeriodInterest', label: 'Per Day Broken Period Interest', value: readValue(saved, 'perDayBrokenPeriodInterest'), type: 'amount' },
    { key: 'totalInterestCapitalised', label: 'Total Interest Capitalised', value: readValue(saved, 'totalInterestCapitalised'), type: 'amount' },
  ];

  const mandatoryKeys = new Set([
    'customerName',
    'loanAccountNumber',
    'interestRatePercent',
    'validityDate',
    'principalOutstanding',
    'finalForeclosureAmount',
  ]);
  const identityFields = [
    { key: 'customerName', label: 'Customer name', value: customerName },
    { key: 'loanAccountNumber', label: 'Loan account number', value: loanAccountNumber },
  ];
  const missingFields = [
    ...identityFields,
    ...fields,
  ].filter(({ key, value }) => mandatoryKeys.has(key) && !isPresent(value)).map(({ label }) => label);
  const approvedTermsAvailable = false;

  return {
    customerName,
    customerCode,
    customerAddress,
    contactNumber,
    loanAccountNumber,
    loanProductName,
    foreclosureDate,
    validityDate,
    legalBeneficiaryName,
    customerServiceEmail,
    generatedDate: getIstTodayDateString(),
    fields,
    missingFields: [...new Set(missingFields)],
    approvedTermsAvailable,
    outdated,
    customerReady: !outdated && missingFields.length === 0 && approvedTermsAvailable,
  };
}

export async function generateForeclosureLetterPdf(model) {
  if (!model) throw new Error('A saved foreclosure calculation is required to generate the letter.');
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const logo = await loadLogoImage();
  pdf.setProperties({
    title: 'Foreclosure Letter',
    subject: 'Sivels Finance foreclosure calculation letter',
    author: 'Sivels Finance',
  });

  addLogo(pdf, logo, PAGE.width - PAGE.margin - 42, PAGE.margin, 42);
  drawLetterText(pdf, 'Foreclosure Letter', PAGE.width / 2, 48, { size: 16, style: 'bold', align: 'center', underline: true });
  drawLetterText(pdf, `Date: ${letterDateValue(model.generatedDate)}`, PAGE.width - PAGE.margin, 58, { size: 10, align: 'right' });

  let customerY = 56;
  if (isPresent(model.customerName)) {
    drawLetterText(pdf, model.customerName, PAGE.margin, customerY, { size: 10, style: 'bold' });
    customerY += 5;
  }
  if (isPresent(model.customerAddress)) {
    customerY = drawLetterWrappedText(pdf, model.customerAddress, PAGE.margin, customerY, 78, { size: 9, lineHeight: 4.2 }) + 1;
  }
  if (isPresent(model.contactNumber)) drawLetterText(pdf, `Contact No.: ${model.contactNumber}`, PAGE.margin, customerY, { size: 9 });
  drawLetterText(pdf, 'Dear Sir/Ma’am,', PAGE.margin, 72, { size: 10 });
  drawLetterText(pdf, `Subject: Foreclosure details– ${textValue(model.loanAccountNumber)}`, PAGE.margin, 84, { size: 10, underline: true });
  drawLetterWrappedText(pdf, 'We take this opportunity to thank you for availing financial facility through us. We hope it has been a pleasant experience for you and look forward to continue this relationship for any future financial needs.', PAGE.margin, 96, PAGE.width - (PAGE.margin * 2), { size: 10, lineHeight: 4.8 });
  drawLetterWrappedText(pdf, 'As requested please find enclosed the Foreclosure Statement of subject Loan Account. Kindly note the following details for your reference.', PAGE.margin, 116, PAGE.width - (PAGE.margin * 2), { size: 10, lineHeight: 4.8 });

  const tableRows = model.fields.map((field) => ({ ...field, value: renderLetterFieldValue(field) }));
  drawLetterTable(pdf, tableRows, 129);

  drawLetterFooter(pdf, 1);
  drawPendingTermsPage(pdf, logo, model);
  return pdf;
}

export function foreclosureLetterFileName(loanAccountNumber, isDraft = false) {
  const safeAccountNumber = String(loanAccountNumber || 'LOAN_ACCOUNT').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${isDraft ? 'Draft_' : ''}Foreclosure_Letter_${safeAccountNumber}.pdf`;
}
