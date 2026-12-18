import jsPDF from 'jspdf';
import LogoImage from '../../../../Core/src/assets/branding/SivelsFinanceLogo.jpg';
import { getSchedulePaymentStatus } from '../components/RepaymentSchedule/ContinuousRepaymentSchedule';
import { mastersLookupService } from './mastersLookupService';
import approvalDocumentService from '../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import operationsApplicationService from './operationsApplicationService';

const PAGE = Object.freeze({ width: 210, height: 297, margin: 10 });

/* KFS palette */
const COLORS = Object.freeze({
  primary: [15, 122, 76],
  primaryLight: [234, 245, 238],
  banner: [226, 232, 228],
  border: [148, 163, 184],
  text: [15, 23, 42],
  label: [51, 65, 85],
  rowAlt: [248, 250, 249],
  white: [255, 255, 255],
});

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && String(record[key]).trim() !== '') {
      return record[key];
    }
  }
  return null;
}

function toNumber(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const n = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
}

function display(value) {
  if (value === null || value === undefined || String(value).trim() === '') return '-';
  return String(value);
}

function formatAmount(value) {
  const n = toNumber(value);
  if (n === null) return '-';
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function formatPercent(value) {
  const n = toNumber(value);
  if (n === null) return '-';
  return `${Number(n.toFixed(2))}%`;
}

function formatDateDdMmYyyy(value) {
  if (!value) return '-';
  const match = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const date = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date(value);
  if (Number.isNaN(date.getTime())) return display(value);
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${date.getFullYear()}`;
}

function unwrap(payload) {
  const raw = payload?.data ?? payload?.value ?? payload?.result ?? payload;
  if (Array.isArray(raw)) return raw[0] || null;
  if (raw?.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) return raw.data;
  return raw && typeof raw === 'object' ? raw : null;
}

function getCustomerRecord(value) {
  const source = unwrap(value);
  if (!source || typeof source !== 'object') return null;
  return source.application
    || source.Application
    || source.customer
    || source.Customer
    || source;
}

function formatAddressFromProfile(profile) {
  if (!profile) return '-';
  const addresses = Array.isArray(profile.addresses) ? profile.addresses : [];
  const preferred = addresses.find((a) => a?.mailingAsCurrent) || addresses[0];
  if (preferred) {
    const parts = [
      preferred.fullAddress || [preferred.addressLine1, preferred.addressLine2, preferred.landmark].filter(Boolean).join(', '),
      preferred.city || preferred.district,
      preferred.state,
      preferred.pincode,
      'INDIA',
    ].filter((part) => part && String(part).trim());
    return parts.length ? parts.join(', ') : '-';
  }
  return display(readValue(profile, 'address', 'Address', 'fullAddress', 'FullAddress'));
}

function contactFromApplication(value) {
  const customer = getCustomerRecord(value);
  if (!customer) return null;
  const rawAddresses = customer.addresses ?? customer.Addresses;
  const addresses = Array.isArray(rawAddresses) ? rawAddresses : [];
  return {
    customerName: display(readValue(customer, 'fullName', 'FullName', 'customerName', 'CustomerName', 'name', 'Name')),
    customerCode: display(readValue(customer, 'customerCode', 'CustomerCode')),
    mobileNumber: display(readValue(customer, 'mobileNumber', 'MobileNumber', 'mobile', 'Mobile', 'phone', 'Phone', 'contactNumber', 'ContactNumber')),
    email: display(readValue(customer, 'emailAddress', 'EmailAddress', 'email', 'Email')),
    address: formatAddressFromProfile({
      addresses: addresses.map((address) => ({
        addressLine1: readValue(address, 'addressLine1', 'AddressLine1', 'doorNo', 'DoorNo') || '',
        addressLine2: readValue(address, 'addressLine2', 'AddressLine2', 'streetName', 'StreetName') || '',
        landmark: readValue(address, 'landmark', 'Landmark') || '',
        city: readValue(address, 'city', 'City') || '',
        district: readValue(address, 'district', 'District') || '',
        state: readValue(address, 'state', 'State') || '',
        pincode: readValue(address, 'pincode', 'Pincode', 'pinCode', 'PinCode') || '',
        mailingAsCurrent: Boolean(readValue(address, 'mailingAsCurrent', 'MailingAsCurrent')),
        fullAddress: readValue(address, 'fullAddress', 'FullAddress') || '',
      })),
      address: readValue(customer, 'address', 'Address', 'residentialAddress', 'ResidentialAddress'),
    }),
    applicationCount: toNumber(readValue(customer, 'applicationCount', 'ApplicationCount')),
  };
}

export async function fetchSoaCustomerContact(agentCustomerId, application = null) {
  const fallback = {
    mobileNumber: display(readValue(application, 'mobileNumber', 'MobileNumber', 'mobile', 'Mobile', 'phone', 'Phone')),
    email: display(readValue(application, 'emailAddress', 'EmailAddress', 'email', 'Email')),
    address: display(readValue(application, 'address', 'Address', 'residentialAddress', 'ResidentialAddress')),
    applicationCount: null,
  };

  const applicationContact = contactFromApplication(application);
  const hasApplicationContact = applicationContact
    && (applicationContact.mobileNumber !== '-'
      || applicationContact.email !== '-'
      || applicationContact.address !== '-');
  if (hasApplicationContact) return { ...fallback, ...applicationContact };

  if (!agentCustomerId) return fallback;

  try {
    const response = await operationsApplicationService.getApplicationById(agentCustomerId);
    const normalized = contactFromApplication(response);
    if (normalized && (normalized.mobileNumber !== '-' || normalized.email !== '-' || normalized.address !== '-')) {
      return { ...fallback, ...normalized };
    }
  } catch (error) {
    if (error?.response?.status && error.response.status !== 404) {
      console.warn(`[SOA] /AgentAddCustomer/${agentCustomerId} failed:`, error?.message || error);
    }
  }

  return fallback;
}

function isPaidStatus(status) {
  return ['Paid', 'Paid / Frozen'].includes(status);
}

function isOverdueStatus(status) {
  return status === 'Overdue';
}

function receiptForRow(row, dueAmount) {
  const paidAmount = toNumber(readValue(row, 'paidAmount', 'PaidAmount', 'amountPaid', 'AmountPaid'));
  const status = getSchedulePaymentStatus(row);
  if (paidAmount !== null) return paidAmount;
  if (isPaidStatus(status)) return dueAmount ?? 0;
  return 0;
}

function buildFinancialSummary(details = []) {
  const rows = Array.isArray(details) ? details : [];
  let installmentDue = 0;
  let installmentReceipt = 0;
  let installmentOverdue = 0;
  let principalDue = 0;
  let principalReceipt = 0;
  let principalOverdue = 0;
  let interestDue = 0;
  let interestReceipt = 0;
  let interestOverdue = 0;

  rows.forEach((row) => {
    const emi = toNumber(readValue(row, 'emiAmount', 'EmiAmount')) || 0;
    const principal = toNumber(readValue(row, 'principalAmount', 'PrincipalAmount')) || 0;
    const interest = toNumber(readValue(row, 'interestAmount', 'InterestAmount')) || 0;
    const status = getSchedulePaymentStatus(row);
    const receiptEmi = receiptForRow(row, emi);
    const ratio = emi > 0 ? Math.min(1, receiptEmi / emi) : 0;
    const receiptPrincipal = principal * ratio;
    const receiptInterest = interest * ratio;
    const overdue = isOverdueStatus(status);

    installmentDue += emi;
    installmentReceipt += receiptEmi;
    installmentOverdue += overdue ? Math.max(0, emi - receiptEmi) : 0;

    principalDue += principal;
    principalReceipt += receiptPrincipal;
    principalOverdue += overdue ? Math.max(0, principal - receiptPrincipal) : 0;

    interestDue += interest;
    interestReceipt += receiptInterest;
    interestOverdue += overdue ? Math.max(0, interest - receiptInterest) : 0;
  });

  return {
    asOnDate: formatDateDdMmYyyy(new Date()),
    components: [
      { label: 'Installment Amount', due: installmentDue, receipt: installmentReceipt, overdue: installmentOverdue },
      { label: 'Principal Component', due: principalDue, receipt: principalReceipt, overdue: principalOverdue },
      { label: 'Interest Component', due: interestDue, receipt: interestReceipt, overdue: interestOverdue },
      { label: 'Late Payment Penalty', due: 0, receipt: 0, overdue: 0 },
      { label: 'Late Payment Interest', due: 0, receipt: 0, overdue: 0 },
      { label: 'Bounce Charges', due: 0, receipt: 0, overdue: 0 },
      { label: 'Other Receivables', due: 0, receipt: 0, overdue: 0 },
      { label: 'Other Payables', due: 0, receipt: null, overdue: 0 },
      { label: 'Unadjusted Amount', due: 0, receipt: null, overdue: null },
    ],
    netReceivable: installmentOverdue + principalOverdue + interestOverdue,
  };
}

async function resolveBranchName(loanBasic) {
  const name = readValue(loanBasic, 'loanBranchName', 'LoanBranchName', 'branchName', 'BranchName');
  if (name) return String(name);
  const branchId = readValue(loanBasic, 'loanBranchId', 'LoanBranchId');
  if (branchId == null) return '-';
  try {
    const branches = await mastersLookupService.getLoanBranches();
    const match = (branches || []).find((row) => String(row.value) === String(branchId));
    return match?.label || '-';
  } catch {
    return '-';
  }
}

async function resolveInterestRateTypeName(loanBasic) {
  const name = readValue(
    loanBasic,
    'operationsInterestRateName',
    'OperationsInterestRateName',
    'interestRateTypeName',
    'InterestRateTypeName',
  );
  if (name) return String(name);
  const rateTypeId = readValue(loanBasic, 'operationsInterestRateId', 'OperationsInterestRateId');
  if (rateTypeId == null) return 'Floating';
  try {
    const rates = await mastersLookupService.getOperationsInterestRates();
    const match = (rates || []).find((row) => String(row.value) === String(rateTypeId));
    return match?.label || 'Floating';
  } catch {
    return 'Floating';
  }
}

function lastDisbursalDate(disbursements = [], loanBasic, schedule) {
  const dates = (Array.isArray(disbursements) ? disbursements : [])
    .map((row) => readValue(row, 'disbursementDate', 'DisbursementDate'))
    .filter(Boolean)
    .map((value) => new Date(value))
    .filter((date) => !Number.isNaN(date.getTime()))
    .sort((a, b) => b - a);
  if (dates[0]) return formatDateDdMmYyyy(dates[0]);
  return formatDateDdMmYyyy(
    readValue(loanBasic, 'disbursementDate', 'DisbursementDate')
    || readValue(schedule, 'disbursementDate', 'DisbursementDate')
  );
}

function resolveRoiPercent(loanBasic, schedule) {
  const fromBasic = toNumber(readValue(loanBasic, 'interestRatePercent', 'InterestRatePercent'));
  if (fromBasic !== null) return fromBasic;
  const raw = toNumber(readValue(schedule, 'interestRatePa', 'InterestRatePa'));
  if (raw === null) return null;
  return raw <= 1 ? raw * 100 : raw;
}

function resolveLoanStatus(application, loanBasic, schedule) {
  return display(
    readValue(application, 'operationsStatus', 'OperationsStatus')
    || readValue(loanBasic, 'loanFlagName', 'LoanFlagName', 'status', 'Status')
    || readValue(schedule, 'status', 'Status')
    || 'Active'
  );
}

function deriveFutureInstallments(details = []) {
  const unpaid = (Array.isArray(details) ? details : []).filter((row) => {
    const status = getSchedulePaymentStatus(row);
    return !isPaidStatus(status);
  });
  const amount = unpaid.reduce((sum, row) => sum + (toNumber(readValue(row, 'emiAmount', 'EmiAmount')) || 0), 0);
  const principal = unpaid.reduce((sum, row) => sum + (toNumber(readValue(row, 'principalAmount', 'PrincipalAmount')) || 0), 0);
  const interest = unpaid.reduce((sum, row) => sum + (toNumber(readValue(row, 'interestAmount', 'InterestAmount')) || 0), 0);
  return {
    amount,
    count: unpaid.length,
    principal,
    interest,
  };
}

function previousInstallmentAmount(details = []) {
  const paid = (Array.isArray(details) ? details : []).filter((row) => isPaidStatus(getSchedulePaymentStatus(row)));
  if (!paid.length) return null;
  const last = paid[paid.length - 1];
  return toNumber(readValue(last, 'emiAmount', 'EmiAmount'));
}

/**
 * Builds Statement of Account model — field set matches the sample SOA exactly.
 */
export async function buildStatementOfAccountModel({
  agentCustomerId,
  application,
  loanBasic,
  schedule,
  details,
  disbursements = [],
} = {}) {
  const [contact, branchName, interestRateType, loanIdentifier] = await Promise.all([
    fetchSoaCustomerContact(agentCustomerId, application),
    resolveBranchName(loanBasic),
    resolveInterestRateTypeName(loanBasic),
    agentCustomerId
      ? approvalDocumentService.getLoanIdentifierByCustomer(agentCustomerId).catch(() => null)
      : Promise.resolve(null),
  ]);

  const loanReferenceNo = display(
    readValue(loanIdentifier, 'sanctionLetterId', 'SanctionLetterId', 'loanReferenceNumber', 'LoanReferenceNumber')
    || readValue(application, 'loanReferenceNumber', 'LoanReferenceNumber', 'sanctionLetterId', 'SanctionLetterId')
  );
  const loanAccountNumber = display(
    readValue(loanIdentifier, 'loanAccountNumber', 'LoanAccountNumber')
    || readValue(application, 'loanAccountNumber', 'LoanAccountNumber')
    || readValue(loanBasic, 'loanAccountNumber', 'LoanAccountNumber')
  );
  const loanAmount = toNumber(readValue(loanBasic, 'loanAmount', 'LoanAmount'))
    ?? toNumber(readValue(application, 'sanctionedLoanAmount', 'SanctionedLoanAmount'));
  const tenure = toNumber(readValue(schedule, 'tenureMonths', 'TenureMonths'))
    ?? toNumber(readValue(loanBasic, 'approvedTenureMonths', 'ApprovedTenureMonths', 'tenureMonths', 'TenureMonths'));
  const maturityDate = readValue(schedule, 'maturityDate', 'MaturityDate')
    || readValue(loanBasic, 'maturityDate', 'MaturityDate');
  const firstDueDate = readValue(schedule, 'firstEmiDate', 'FirstEmiDate');
  const monthlyEmi = toNumber(readValue(schedule, 'monthlyEmi', 'MonthlyEmi'));
  const future = deriveFutureInstallments(details);
  const emiReceivedAmount = (Array.isArray(details) ? details : []).reduce((sum, row) => {
    const emi = toNumber(readValue(row, 'emiAmount', 'EmiAmount')) || 0;
    return sum + receiptForRow(row, emi);
  }, 0);

  return {
    loanReferenceNo: loanReferenceNo !== '-' ? loanReferenceNo : loanAccountNumber,
    customerCifId: display(readValue(application, 'customerCode', 'CustomerCode')),
    customerName: display(readValue(application, 'fullName', 'FullName', 'customerName', 'CustomerName', 'name', 'Name')),
    customer: {
      branch: branchName,
      product: display(readValue(application, 'loanProductName', 'LoanProductName', 'productName', 'ProductName')),
      linkedAgreementNumber: loanAccountNumber,
      totalLoans: contact.applicationCount != null ? String(contact.applicationCount) : '-',
      activeLoans: '-',
      closedLoans: '-',
      mobileNumber: contact.mobileNumber,
      email: contact.email,
      closedLinkedAgreementNumber: '-',
      address: contact.address,
    },
    loan: {
      loanAmount: formatAmount(loanAmount),
      plrRate: '-',
      roi: formatPercent(resolveRoiPercent(loanBasic, schedule)),
      tenure: tenure != null ? String(tenure) : '-',
      emiReceived: formatAmount(emiReceivedAmount),
      previousInstalmentAmount: formatAmount(previousInstallmentAmount(details) ?? monthlyEmi),
      interestRateType,
      floatingTillDate: 'NA',
      fixedTillDate: 'NA',
      lastDisbursalDate: lastDisbursalDate(disbursements, loanBasic, schedule),
      firstDueDate: formatDateDdMmYyyy(firstDueDate),
      endInstallmentDate: formatDateDdMmYyyy(maturityDate),
      advanceInstlAmount: '0.00',
      advanceInstlNumber: '0',
      advanceInterestAmount: '0.00',
      advanceInterestNumber: '0.00',
      dsraAvailableBalance: '0.00',
      subventionAmount: '0.00',
      status: resolveLoanStatus(application, loanBasic, schedule),
      futureInstalmentAmount: formatAmount(future.amount),
      futureInstalmentNumber: String(future.count),
      futurePrincipalComponent: formatAmount(future.principal),
      futureInterestComponent: formatAmount(future.interest),
      chargeCollectedFrom: '0.00',
      upfrontInterestFrom: '0.00',
      preEmiInterestPaid: '0.00',
      closureDate: '-',
    },
    financialSummary: buildFinancialSummary(details),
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

function setTextColor(pdf, color) {
  pdf.setTextColor(color[0], color[1], color[2]);
}

function setDrawColor(pdf, color) {
  pdf.setDrawColor(color[0], color[1], color[2]);
}

function setFillColor(pdf, color) {
  pdf.setFillColor(color[0], color[1], color[2]);
}

function drawText(pdf, value, x, y, {
  fontSize = 9,
  fontStyle = 'normal',
  color = COLORS.text,
  align = 'left',
  maxWidth = null,
} = {}) {
  const text = display(value).replace(/—/g, '-');
  pdf.setFont('helvetica', fontStyle);
  pdf.setFontSize(fontSize);
  setTextColor(pdf, color);
  if (maxWidth) {
    const lines = pdf.splitTextToSize(text, maxWidth);
    pdf.text(lines, x, y, { align });
    return lines.length;
  }
  pdf.text(text, x, y, { align });
  return 1;
}

/**
 * Exact sample SOA layout:
 * Logo | Statement Of Account + refs
 * Full-width banner: Customer Level Details | Loan Details
 * Two independent "Label : Value" columns
 * Full-width Loan Financial Summary table + Net Receivable
 */
export async function generateStatementOfAccountPdf(model) {
  if (!model) throw new Error('Statement of Account data is unavailable.');

  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  pdf.setProperties({
    title: 'Statement Of Account',
    subject: 'Sivels Finance Statement of Account',
    author: 'Sivels Finance',
  });

  const logo = await loadLogoImage();
  const margin = PAGE.margin;
  const contentWidth = PAGE.width - margin * 2;
  const footerReserve = 12;
  const contentBottom = PAGE.height - margin - footerReserve;
  let y = margin;

  const logoH = 15;
  const logoW = logo ? logoH * (logo.naturalWidth / logo.naturalHeight) : 0;
  if (logo) pdf.addImage(logo, 'JPEG', margin, y, logoW, logoH);

  const right = PAGE.width - margin;
  drawText(pdf, 'Statement Of Account', right, y + 5, {
    fontSize: 15,
    fontStyle: 'bold',
    color: COLORS.primary,
    align: 'right',
  });
  drawText(pdf, `Loan Reference No. : ${model.loanReferenceNo}`, right, y + 10, {
    fontSize: 7.8,
    align: 'right',
  });
  drawText(pdf, `Customer CIF Id : ${model.customerCifId}`, right, y + 13.7, {
    fontSize: 7.8,
    align: 'right',
  });
  drawText(pdf, `Customer Name : ${model.customerName}`, right, y + 17.4, {
    fontSize: 7.8,
    align: 'right',
  });
  y = Math.max(y + logoH, y + 19) + 4;

  const halfWidth = contentWidth / 2;
  const labelWidth = 42;
  const valueWidth = halfWidth - labelWidth - 4;
  const sectionHeadingH = 8;
  const rowMinH = 6.2;
  const labelFontSize = 7.1;
  const valueFontSize = 7.8;

  const customerRows = [
    [
      ['Customer Name', model.customerName],
      ['Customer CIF ID', model.customerCifId],
    ],
    [
      ['Loan Reference No.', model.loanReferenceNo],
      ['Branch', model.customer.branch],
    ],
    [
      ['Product', model.customer.product],
      ['Linked Agreement Number', model.customer.linkedAgreementNumber],
    ],
    [
      ['Total Loans', model.customer.totalLoans],
      ['No. Of Active Loans', model.customer.activeLoans],
    ],
    [
      ['No. Of Closed Loans', model.customer.closedLoans],
      ['Mobile Number', model.customer.mobileNumber],
    ],
    [
      ['Email Address', model.customer.email],
      ['Closed Linked Agreement Number', model.customer.closedLinkedAgreementNumber],
    ],
  ];

  const loanRows = [
    [['Loan Amount', model.loan.loanAmount], ['PLR Rate', model.loan.plrRate]],
    [['ROI', model.loan.roi], ['Tenure', model.loan.tenure]],
    [['EMI Received', model.loan.emiReceived], ['Previous Instalment Amount', model.loan.previousInstalmentAmount]],
    [['Interest Rate Type', model.loan.interestRateType], ['Floating Till Date / Fixed Till Date', `${model.loan.floatingTillDate} / ${model.loan.fixedTillDate}`]],
    [['Last Disbursal Date', model.loan.lastDisbursalDate], ['First Due Date', model.loan.firstDueDate]],
    [['End Installment Date', model.loan.endInstallmentDate], ['Advance Instl. Amount/Number', `${model.loan.advanceInstlAmount} / ${model.loan.advanceInstlNumber}`]],
    [['Advance Interest Amount/Number', `${model.loan.advanceInterestAmount} / ${model.loan.advanceInterestNumber}`], ['DSRA Available Balance', model.loan.dsraAvailableBalance]],
    [['Subvention Amount', model.loan.subventionAmount], ['Status', model.loan.status]],
    [['Future Instalment Amount', model.loan.futureInstalmentAmount], ['Future Instalment Number', model.loan.futureInstalmentNumber]],
    [['Future Principal Component', model.loan.futurePrincipalComponent], ['Future Interest Component', model.loan.futureInterestComponent]],
    [['Charge collected from', model.loan.chargeCollectedFrom], ['Upfront interest from', model.loan.upfrontInterestFrom]],
    [['Pre EMI Interest Paid', model.loan.preEmiInterestPaid], ['Closure Date', model.loan.closureDate]],
  ];

  const measureCell = ([label, value]) => {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(valueFontSize);
    const valueLines = pdf.splitTextToSize(display(value), Math.max(14, valueWidth));
    pdf.setFontSize(labelFontSize);
    const labelLines = pdf.splitTextToSize(`${label} :`, Math.max(14, labelWidth - 4));
    return {
      label,
      value,
      valueLines,
      labelLines,
      height: Math.max(rowMinH, Math.max(valueLines.length, labelLines.length) * 3.45 + 2.2),
    };
  };

  const drawSectionHeading = (title) => {
    setDrawColor(pdf, COLORS.primary);
    pdf.setLineWidth(0.35);
    pdf.line(margin, y, PAGE.width - margin, y);
    drawText(pdf, title, margin + 2, y + 5.7, {
      fontSize: 8.8,
      fontStyle: 'bold',
      color: COLORS.primary,
    });
    y += sectionHeadingH;
  };

  const drawPairCell = (cell, x, top) => {
    drawText(pdf, `${cell.label} :`, x + 2, top + 4.05, {
      fontSize: labelFontSize,
      color: COLORS.label,
      maxWidth: labelWidth - 4,
    });
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(valueFontSize);
    setTextColor(pdf, COLORS.text);
    pdf.text(cell.valueLines, x + labelWidth + 2, top + 4.05);
  };

  const drawPairRows = (rows, sectionTitle) => {
    rows.forEach((pair, index) => {
      const cells = pair.map(measureCell);
      const rowHeight = Math.max(cells[0].height, cells[1].height);
      if (y + rowHeight > contentBottom) {
        pdf.addPage();
        y = margin;
        drawSectionHeading(`${sectionTitle} (continued)`);
      }
      if (index % 2 === 0) {
        setFillColor(pdf, COLORS.rowAlt);
        pdf.rect(margin, y, contentWidth, rowHeight, 'F');
      }
      setDrawColor(pdf, COLORS.border);
      pdf.setLineWidth(0.2);
      pdf.line(margin, y + rowHeight, PAGE.width - margin, y + rowHeight);
      pdf.line(PAGE.width / 2, y, PAGE.width / 2, y + rowHeight);
      drawPairCell(cells[0], margin, y);
      drawPairCell(cells[1], PAGE.width / 2, y);
      y += rowHeight;
    });
  };

  const drawSingleRow = (label, value) => {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(valueFontSize);
    const valueLines = pdf.splitTextToSize(display(value), Math.max(18, contentWidth - labelWidth - 4));
    pdf.setFontSize(labelFontSize);
    const labelLines = pdf.splitTextToSize(`${label} :`, Math.max(14, labelWidth - 4));
    const cell = {
      labelLines,
      valueLines,
      height: Math.max(rowMinH, Math.max(valueLines.length, labelLines.length) * 3.45 + 2.2),
    };
    if (y + cell.height > contentBottom) {
      pdf.addPage();
      y = margin;
      drawSectionHeading('Customer Level Details (continued)');
    }
    setFillColor(pdf, COLORS.rowAlt);
    pdf.rect(margin, y, contentWidth, cell.height, 'F');
    setDrawColor(pdf, COLORS.border);
    pdf.setLineWidth(0.2);
    pdf.line(margin, y + cell.height, PAGE.width - margin, y + cell.height);
    drawText(pdf, `${label} :`, margin + 2, y + 4.05, {
      fontSize: labelFontSize,
      color: COLORS.label,
      maxWidth: labelWidth - 4,
    });
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(valueFontSize);
    setTextColor(pdf, COLORS.text);
    pdf.text(cell.valueLines, margin + labelWidth + 2, y + 4.05);
    y += cell.height;
  };

  drawSectionHeading('Customer Level Details');
  drawPairRows(customerRows, 'Customer Level Details');
  drawSingleRow('Customer Address', model.customer.address);
  y += 4;

  drawSectionHeading('Loan Details');
  drawPairRows(loanRows, 'Loan Details');
  y += 5;

  const components = model.financialSummary?.components || [];
  const summaryBannerH = 8;
  const summaryRowH = 6.5;
  const cols = [
    { w: contentWidth * 0.42, align: 'left' },
    { w: contentWidth * 0.19, align: 'right' },
    { w: contentWidth * 0.19, align: 'right' },
    { w: contentWidth * 0.20, align: 'right' },
  ];

  const drawSummaryHeading = () => {
    if (y + summaryBannerH + summaryRowH > contentBottom) {
      pdf.addPage();
      y = margin;
    }
    setFillColor(pdf, COLORS.primary);
    pdf.rect(margin, y, contentWidth, summaryBannerH, 'F');
    drawText(pdf, `Loan Financial Summary As On ${model.financialSummary.asOnDate}`, margin + 2, y + 5.2, {
      fontSize: 8.8,
      fontStyle: 'bold',
      color: COLORS.white,
    });
    y += summaryBannerH;
  };

  const drawSummaryRow = (cells, { fill = null, bold = false, color = COLORS.text } = {}) => {
    if (y + summaryRowH > contentBottom) {
      pdf.addPage();
      y = margin;
      drawSummaryHeading();
      drawSummaryRow(['Component', 'Due', 'Receipt', 'OverDue'], {
        fill: COLORS.primary,
        bold: true,
        color: COLORS.white,
      });
    }
    if (fill) {
      setFillColor(pdf, fill);
      pdf.rect(margin, y, contentWidth, summaryRowH, 'F');
    }
    setDrawColor(pdf, COLORS.border);
    pdf.setLineWidth(0.2);
    let x = margin;
    cells.forEach((cell, index) => {
      const column = cols[index];
      pdf.line(x, y, x, y + summaryRowH);
      pdf.setFont('helvetica', bold ? 'bold' : 'normal');
      pdf.setFontSize(7.6);
      setTextColor(pdf, color);
      const text = cell == null ? '-' : String(cell);
      const tx = column.align === 'right' ? x + column.w - 2 : x + 2;
      pdf.text(text, tx, y + 4.25, { align: column.align });
      x += column.w;
    });
    pdf.line(margin, y + summaryRowH, PAGE.width - margin, y + summaryRowH);
    pdf.line(PAGE.width - margin, y, PAGE.width - margin, y + summaryRowH);
    y += summaryRowH;
  };

  drawSummaryHeading();
  drawSummaryRow(['Component', 'Due', 'Receipt', 'OverDue'], {
    fill: COLORS.primary,
    bold: true,
    color: COLORS.white,
  });
  components.forEach((row, index) => {
    drawSummaryRow([
      row.label,
      formatAmount(row.due),
      row.receipt == null ? '-' : formatAmount(row.receipt),
      row.overdue == null ? '-' : formatAmount(row.overdue),
    ], { fill: index % 2 === 0 ? COLORS.white : COLORS.primaryLight });
  });

  drawSummaryRow(['Net Receivable', '', '', formatAmount(model.financialSummary.netReceivable)], {
    fill: [216, 235, 223],
    bold: true,
    color: COLORS.text,
  });

  const totalPages = pdf.getNumberOfPages();
  for (let page = 1; page <= totalPages; page += 1) {
    pdf.setPage(page);
    setDrawColor(pdf, COLORS.border);
    pdf.setLineWidth(0.25);
    pdf.line(margin, PAGE.height - margin - 5, PAGE.width - margin, PAGE.height - margin - 5);
    drawText(pdf, 'Sivels Finance  |  Statement of Account', margin, PAGE.height - margin, {
      fontSize: 7,
      color: COLORS.label,
    });
    drawText(pdf, `Page ${page} of ${totalPages}`, PAGE.width - margin, PAGE.height - margin, {
      fontSize: 7,
      color: COLORS.label,
      align: 'right',
    });
  }

  return pdf;
}

export function statementOfAccountFileName(customerCode) {
  const safeCode = String(customerCode || 'CUSTOMER').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `Statement_Of_Account_${safeCode}.pdf`;
}
