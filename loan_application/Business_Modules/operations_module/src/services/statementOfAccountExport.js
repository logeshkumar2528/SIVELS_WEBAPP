import jsPDF from 'jspdf';
import LogoImage from '../../../../Core/src/assets/branding/SivelsFinanceLogo.jpg';
import axiosInstance from '../../../../Core/src/api/axiosInstance';
import { getSchedulePaymentStatus } from '../components/RepaymentSchedule/ContinuousRepaymentSchedule';
import { mastersLookupService } from './mastersLookupService';
import approvalDocumentService from '../../../../Core/src/features/approval-documents/services/approvalDocumentService';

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

export async function fetchSoaCustomerContact(agentCustomerId, application = null) {
  const fallback = {
    mobileNumber: display(readValue(application, 'mobileNumber', 'MobileNumber', 'mobile', 'Mobile', 'phone', 'Phone')),
    email: display(readValue(application, 'emailAddress', 'EmailAddress', 'email', 'Email')),
    address: display(readValue(application, 'address', 'Address', 'residentialAddress', 'ResidentialAddress')),
    applicationCount: null,
  };

  if (!agentCustomerId) return fallback;

  const paths = [
    `/CustomerProfile/by-customer/${encodeURIComponent(agentCustomerId)}`,
    `/CustomerProfile/${encodeURIComponent(agentCustomerId)}`,
  ];

  for (const path of paths) {
    try {
      const response = await axiosInstance.get(path);
      const raw = unwrap(response.data);
      if (!raw) continue;
      const addresses = Array.isArray(raw.addresses ?? raw.Addresses) ? (raw.addresses ?? raw.Addresses) : [];
      const normalized = {
        mobileNumber: display(readValue(raw, 'mobileNumber', 'MobileNumber', 'mobile', 'Mobile')),
        email: display(readValue(raw, 'email', 'Email', 'emailAddress', 'EmailAddress')),
        address: formatAddressFromProfile({
          addresses: addresses.map((addr) => ({
            addressLine1: readValue(addr, 'addressLine1', 'AddressLine1') || '',
            addressLine2: readValue(addr, 'addressLine2', 'AddressLine2') || '',
            landmark: readValue(addr, 'landmark', 'Landmark') || '',
            city: readValue(addr, 'city', 'City') || '',
            district: readValue(addr, 'district', 'District') || '',
            state: readValue(addr, 'state', 'State') || '',
            pincode: readValue(addr, 'pincode', 'Pincode', 'pinCode', 'PinCode') || '',
            mailingAsCurrent: Boolean(readValue(addr, 'mailingAsCurrent', 'MailingAsCurrent')),
            fullAddress: '',
          })),
          address: readValue(raw, 'address', 'Address'),
        }),
        applicationCount: toNumber(readValue(raw, 'applicationCount', 'ApplicationCount')),
      };
      if (normalized.mobileNumber !== '-' || normalized.email !== '-' || normalized.address !== '-') {
        return { ...fallback, ...normalized };
      }
    } catch (error) {
      if (error?.response?.status && error.response.status !== 404) {
        console.warn(`[SOA] ${path} failed:`, error?.message || error);
      }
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
  const pageBottom = PAGE.height - margin;
  let y = margin;

  // ── Header (sample) ───────────────────────────────────────────────────
  const logoH = 14;
  const logoW = logo ? logoH * (logo.naturalWidth / logo.naturalHeight) : 0;
  if (logo) pdf.addImage(logo, 'JPEG', margin, y, logoW, logoH);

  const right = PAGE.width - margin;
  drawText(pdf, 'Statement Of Account', right, y + 5, {
    fontSize: 16,
    fontStyle: 'bold',
    color: COLORS.primary,
    align: 'right',
  });
  drawText(pdf, `Loan Reference No. : ${model.loanReferenceNo}`, right, y + 10, {
    fontSize: 8,
    fontStyle: 'normal',
    align: 'right',
  });
  drawText(pdf, `Customer CIF Id : ${model.customerCifId}`, right, y + 13.8, {
    fontSize: 8,
    fontStyle: 'normal',
    align: 'right',
  });
  drawText(pdf, `Customer Name : ${model.customerName}`, right, y + 17.6, {
    fontSize: 8,
    fontStyle: 'normal',
    align: 'right',
  });
  y = Math.max(y + logoH, y + 19) + 2;

  // Exact sample field lists
  const leftFields = [
    ['Branch', model.customer.branch],
    ['Product', model.customer.product],
    ['Linked Agreement Number', model.customer.linkedAgreementNumber],
    ['Total Loans', model.customer.totalLoans],
    ['No. Of Active Loans', model.customer.activeLoans],
    ['No. Of Closed Loans', model.customer.closedLoans],
    ['Mobile Number', model.customer.mobileNumber],
    ['Email Address', model.customer.email],
    ['Closed Linked Agreement Number', model.customer.closedLinkedAgreementNumber],
    ['Customer Address', model.customer.address],
  ];

  // Exact sample right-column rows (combined labels match Avanse SOA)
  const rightFields = [
    ['Loan Amount', model.loan.loanAmount],
    ['PLR Rate', model.loan.plrRate],
    ['ROI', model.loan.roi],
    ['Tenure', model.loan.tenure],
    ['EMI Received', model.loan.emiReceived],
    ['Previous Instalment Amount', model.loan.previousInstalmentAmount],
    ['Interest Rate Type', model.loan.interestRateType],
    ['Floating Till Date / Fixed Till Date', model.loan.floatingTillDate],
    ['Last Disbursal Date', model.loan.lastDisbursalDate],
    ['First Due Date', model.loan.firstDueDate],
    ['End Installment Date', model.loan.endInstallmentDate],
    ['Advance Instl. Amount/Number', `${model.loan.advanceInstlAmount} / ${model.loan.advanceInstlNumber}`],
    ['Advance Interest Amount/Number', `${model.loan.advanceInterestAmount} / ${model.loan.advanceInterestNumber}`],
    ['DSRA Available Balance', model.loan.dsraAvailableBalance],
    ['Subvention Amount', model.loan.subventionAmount],
    ['Status', model.loan.status],
    ['Future Instalment Amount', model.loan.futureInstalmentAmount],
    ['Future Instalment Number', model.loan.futureInstalmentNumber],
    ['Future Principal Component', model.loan.futurePrincipalComponent],
    ['Future Interest Component', model.loan.futureInterestComponent],
    ['Charge collected from', model.loan.chargeCollectedFrom],
    ['Upfront interest from', model.loan.upfrontInterestFrom],
    ['Pre EMI Interest Paid', model.loan.preEmiInterestPaid],
    ['Closure Date', model.loan.closureDate],
  ];

  const bannerH = 6.5;
  const lineH = 4.35;
  const colGap = 3;
  const colW = (contentWidth - colGap) / 2;
  const leftX = margin;
  const rightX = margin + colW + colGap;
  const valueMaxW = colW - 2;

  // Measure wrapped address / long values for left column height
  const measureFieldBlock = (fields, x) => {
    let height = 0;
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.6);
    fields.forEach(([label, value]) => {
      const line = `${label} : ${display(value)}`;
      const lines = pdf.splitTextToSize(line, valueMaxW);
      height += Math.max(lineH, lines.length * 3.5);
    });
    return height;
  };

  const leftBodyH = measureFieldBlock(leftFields, leftX);
  const rightBodyH = measureFieldBlock(rightFields, rightX);
  const bodyH = Math.max(leftBodyH, rightBodyH) + 2;
  const blockTop = y;
  const blockH = bannerH + bodyH;

  // Continuous full-width banner (sample)
  setFillColor(pdf, COLORS.banner);
  setDrawColor(pdf, COLORS.border);
  pdf.setLineWidth(0.3);
  pdf.rect(margin, blockTop, contentWidth, bannerH, 'FD');
  pdf.line(margin + contentWidth / 2, blockTop, margin + contentWidth / 2, blockTop + bannerH);
  drawText(pdf, 'Customer Level Details', leftX + 2, blockTop + 4.4, {
    fontSize: 8.5,
    fontStyle: 'bold',
    color: COLORS.text,
  });
  drawText(pdf, 'Loan Details', rightX + 2, blockTop + 4.4, {
    fontSize: 8.5,
    fontStyle: 'bold',
    color: COLORS.text,
  });

  // Body background + border
  setDrawColor(pdf, COLORS.border);
  pdf.setLineWidth(0.3);
  pdf.rect(margin, blockTop, contentWidth, blockH, 'S');
  pdf.line(margin + contentWidth / 2, blockTop, margin + contentWidth / 2, blockTop + blockH);

  const drawColumn = (fields, x, startY) => {
    let cursor = startY;
    fields.forEach(([label, value]) => {
      const line = `${label} : ${display(value)}`;
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.6);
      setTextColor(pdf, COLORS.text);
      const lines = pdf.splitTextToSize(line, valueMaxW);
      pdf.text(lines, x + 2, cursor + 3.1);
      cursor += Math.max(lineH, lines.length * 3.5);
    });
  };

  drawColumn(leftFields, leftX, blockTop + bannerH + 1);
  drawColumn(rightFields, rightX, blockTop + bannerH + 1);

  y = blockTop + blockH + 4;

  // ── Loan Financial Summary (sample table) ─────────────────────────────
  const components = model.financialSummary?.components || [];
  const summaryBannerH = 6.5;
  const summaryRowH = 5.8;
  const summaryRows = 1 + components.length + 1;
  const needed = summaryBannerH + summaryRows * summaryRowH + 6;
  if (y + needed > pageBottom) {
    // Keep summary compact if page is tight
  }

  setFillColor(pdf, COLORS.banner);
  setDrawColor(pdf, COLORS.border);
  pdf.setLineWidth(0.3);
  pdf.rect(margin, y, contentWidth, summaryBannerH, 'FD');
  drawText(
    pdf,
    `Loan Financial Summary As On ${model.financialSummary.asOnDate}`,
    margin + 2,
    y + 4.4,
    { fontSize: 8.5, fontStyle: 'bold', color: COLORS.text }
  );
  y += summaryBannerH;

  const cols = [
    { w: contentWidth * 0.40, align: 'left' },
    { w: contentWidth * 0.20, align: 'right' },
    { w: contentWidth * 0.20, align: 'right' },
    { w: contentWidth * 0.20, align: 'right' },
  ];

  const drawRow = (cells, { fill = null, bold = false, color = COLORS.text } = {}) => {
    if (fill) {
      setFillColor(pdf, fill);
      pdf.rect(margin, y, contentWidth, summaryRowH, 'F');
    }
    setDrawColor(pdf, COLORS.border);
    pdf.setLineWidth(0.25);
    let x = margin;
    cells.forEach((cell, i) => {
      pdf.rect(x, y, cols[i].w, summaryRowH, 'S');
      const text = cell == null ? '-' : String(cell);
      pdf.setFont('helvetica', bold ? 'bold' : 'normal');
      pdf.setFontSize(7.5);
      setTextColor(pdf, color);
      const tx = cols[i].align === 'right' ? x + cols[i].w - 1.5 : x + 1.5;
      pdf.text(text, tx, y + 3.9, { align: cols[i].align });
      x += cols[i].w;
    });
    y += summaryRowH;
  };

  drawRow(['Component', 'Due', 'Receipt', 'OverDue'], { fill: COLORS.primaryLight, bold: true, color: COLORS.primary });

  components.forEach((row, index) => {
    drawRow(
      [
        row.label,
        formatAmount(row.due),
        row.receipt == null ? '-' : formatAmount(row.receipt),
        row.overdue == null ? '-' : formatAmount(row.overdue),
      ],
      { fill: index % 2 === 1 ? COLORS.rowAlt : null }
    );
  });

  // Net Receivable bar (sample)
  setFillColor(pdf, COLORS.banner);
  pdf.rect(margin, y, contentWidth, summaryRowH, 'F');
  setDrawColor(pdf, COLORS.border);
  pdf.rect(margin, y, contentWidth, summaryRowH, 'S');
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  setTextColor(pdf, COLORS.text);
  pdf.text('Net Receivable', margin + 2, y + 3.9);
  pdf.text(formatAmount(model.financialSummary.netReceivable), PAGE.width - margin - 2, y + 3.9, { align: 'right' });

  return pdf;
}

export function statementOfAccountFileName(customerCode) {
  const safeCode = String(customerCode || 'CUSTOMER').replace(/[^a-zA-Z0-9_-]/g, '_');
  return `Statement_Of_Account_${safeCode}.pdf`;
}
