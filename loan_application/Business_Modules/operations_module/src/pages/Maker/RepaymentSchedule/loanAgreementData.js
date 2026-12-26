import axiosInstance from '../../../../../../Core/src/api/axiosInstance';
import { amountInWords } from '../../../../../../Core/src/features/approval-documents/utils/kfsCalc';
import approvalDocumentService from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import { formatIndianAmount } from '../../../../../../Core/src/utils/amountHelper';
import { getActiveApplicationGuarantor, getGuarantorDetails } from '../../../../../../Core/src/services/guarantorService';
import backOfficeService from '../../../../../back_office/src/back-office/api/backOfficeService';
import { mapFeesResponse } from '../Fees/feesPayload';
import operationsChequeDetailsService from '../../../services/operationsChequeDetailsService';
import operationsFeesService from '../../../services/operationsFeesService';
import operationsLoanBasicDetailsService from '../../../services/operationsLoanBasicDetailsService';
import { mastersLookupService } from '../../../services/mastersLookupService';

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && String(record[key]).trim() !== '') {
      return record[key];
    }
  }
  return null;
}

function unwrap(payload) {
  if (payload == null) return null;
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.value)) return payload.value;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.result)) return payload.result;
  if (payload?.data && typeof payload.data === 'object') return payload.data;
  if (payload?.value && typeof payload.value === 'object') return payload.value;
  if (payload?.result && typeof payload.result === 'object') return payload.result;
  return payload;
}

function unwrapList(payload) {
  const value = unwrap(payload);
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.items)) return value.items;
  if (Array.isArray(value?.records)) return value.records;
  return value && typeof value === 'object' ? [value] : [];
}

function sameId(left, right) {
  if (left == null || right == null) return false;
  return String(left).trim() === String(right).trim();
}

function sameMasterId(left, right) {
  if (left == null || right == null || left === '' || right === '') return false;
  const leftNumber = Number(left);
  const rightNumber = Number(right);
  if (Number.isFinite(leftNumber) && Number.isFinite(rightNumber)) {
    return leftNumber === rightNumber;
  }
  return String(left).trim() === String(right).trim();
}

function agreementKindFromLoanType(loanType) {
  const typeCode = String(readValue(loanType, 'typeCode', 'TypeCode', 'loanTypeCode', 'LoanTypeCode') || '')
    .trim()
    .toUpperCase();
  if (typeCode === 'SEC' || typeCode === 'SECHOUS') return 'secured';
  if (typeCode === 'UNSEC') return 'unsecured';
  return null;
}

function pickSection(source, ...keys) {
  if (!source || typeof source !== 'object') return [];
  for (const key of keys) {
    const value = source[key];
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') return [value];
  }
  return [];
}

function formatAddress(record) {
  if (!record) return '';
  if (typeof record === 'string') return record.trim();
  return [
    readValue(record, 'addressLine1', 'AddressLine1', 'line1', 'Line1', 'currentAddress', 'CurrentAddress'),
    readValue(record, 'addressLine2', 'AddressLine2', 'line2', 'Line2'),
    readValue(record, 'landmark', 'Landmark'),
    readValue(record, 'city', 'City', 'cityName', 'CityName'),
    readValue(record, 'state', 'State', 'stateName', 'StateName'),
    readValue(record, 'pincode', 'Pincode', 'pinCode', 'PinCode'),
  ].map((part) => String(part || '').trim()).filter(Boolean).join(', ');
}

function formatAmount(value) {
  const number = Number(String(value ?? '').replace(/,/g, ''));
  if (!Number.isFinite(number) || number <= 0) return '';
  return formatIndianAmount(number, number % 1 !== 0, 2);
}

function wordsForAmount(value) {
  const text = amountInWords(value);
  return text.replace(/\s*Rupees Only$/i, '').trim();
}

function ageFromDob(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  let age = today.getFullYear() - date.getFullYear();
  const monthDelta = today.getMonth() - date.getMonth();
  if (monthDelta < 0 || (monthDelta === 0 && today.getDate() < date.getDate())) age -= 1;
  return age > 0 ? String(age) : '';
}

function todayStamp() {
  const now = new Date();
  const day = String(now.getDate()).padStart(2, '0');
  const month = String(now.getMonth() + 1).padStart(2, '0');
  return `${day}-${month}-${now.getFullYear()}`;
}

function joinNameAddress(name, address) {
  return [name, address].map((part) => String(part || '').trim()).filter(Boolean).join(', ');
}

function personFrom(record, address) {
  const name = String(readValue(
    record,
    'fullName',
    'FullName',
    'customerFullName',
    'CustomerFullName',
    'applicantName',
    'ApplicantName',
    'name',
    'Name',
    'guarantorName',
    'GuarantorName',
  ) || '').trim();
  if (!name) return null;
  return {
    name,
    age: String(readValue(record, 'age', 'Age') || ageFromDob(readValue(record, 'dateOfBirth', 'DateOfBirth', 'dob', 'Dob')) || ''),
    relation: String(readValue(
      record,
      'fatherName',
      'FatherName',
      'fatherOrSpouseName',
      'FatherOrSpouseName',
      'spouseName',
      'SpouseName',
      'guardianName',
      'GuardianName',
    ) || '').trim(),
    address: address || formatAddress(record) || formatAddress(readValue(record, 'address', 'Address', 'currentAddress', 'CurrentAddress')),
  };
}

function interestKindFrom(loanBasic, interestRates) {
  const rateId = readValue(loanBasic, 'operationsInterestRateId', 'OperationsInterestRateId');
  const selected = (interestRates || []).find((row) => sameId(row.value ?? row.operationsInterestRateId, rateId));
  const label = String(
    selected?.label
    || readValue(loanBasic, 'interestRateName', 'InterestRateName', 'interestTypeName', 'InterestTypeName', 'interestType', 'InterestType')
    || '',
  ).toLowerCase();
  if (label.includes('float')) return 'floating';
  return 'fixed';
}

async function safeGet(url, config) {
  try {
    const response = await axiosInstance.get(url, { skipForbiddenToast: true, ...config });
    return unwrap(response.data);
  } catch (error) {
    if ([403, 404].includes(error?.response?.status)) return null;
    throw error;
  }
}

function collectApplicants(fullDetails, customer) {
  const applicants = [];
  const primary = personFrom(customer, '');
  if (primary) applicants.push({ ...primary, sequence: 0, record: customer });

  const lists = [
    ...pickSection(fullDetails, 'coApplicants', 'CoApplicants', 'coApplicantDetails', 'CoApplicantDetails'),
    ...pickSection(fullDetails, 'applicants', 'Applicants', 'applicantDetails', 'ApplicantDetails'),
    ...pickSection(fullDetails, 'kycDetails', 'KycDetails', 'applicationKycDetails', 'ApplicationKycDetails'),
  ];

  lists.forEach((row) => {
    const sequence = Number(readValue(row, 'applicantSequence', 'ApplicantSequence') ?? applicants.length);
    if (!Number.isFinite(sequence) || sequence <= 0) return;
    const person = personFrom(row, formatAddress(row));
    if (!person) return;
    if (applicants.some((item) => item.sequence === sequence || item.name === person.name)) return;
    applicants.push({ ...person, sequence, record: row });
  });

  return applicants.sort((left, right) => left.sequence - right.sequence);
}

function collectAddresses(fullDetails, agentCustomerId) {
  return pickSection(
    fullDetails,
    'addressDetails',
    'AddressDetails',
    'applicationAddressDetails',
    'ApplicationAddressDetails',
  ).filter((row) => {
    const customerId = readValue(row, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
    return customerId == null || sameId(customerId, agentCustomerId);
  });
}

function addressForSequence(addresses, sequence) {
  const match = addresses.find((row) => Number(readValue(row, 'applicantSequence', 'ApplicantSequence') ?? 0) === sequence)
    || (sequence === 0 ? addresses[0] : null);
  return formatAddress(match);
}

function propertyDescription(collaterals) {
  return collaterals.map((row) => {
    const parts = [
      readValue(row, 'typeOfProperty', 'TypeOfProperty', 'propertyType', 'PropertyType'),
      readValue(row, 'locationAddress', 'LocationAddress', 'propertyAddress', 'PropertyAddress'),
      readValue(row, 'surveyNumber', 'SurveyNumber', 'surveyNo', 'SurveyNo'),
      readValue(row, 'plotNumber', 'PlotNumber', 'plotNo', 'PlotNo'),
    ].map((part) => String(part || '').trim()).filter(Boolean);
    return parts.join(', ');
  }).filter(Boolean).join('; ');
}

function processingFeeAmount(fees) {
  const mapped = fees ? mapFeesResponse(fees) : null;
  const line = (mapped?.lines || []).find((row) => String(row.feeName || '').toLowerCase().includes('processing'));
  return formatAmount(line?.actualFee || line?.calculatedFee || line?.netFee);
}

export async function buildLoanAgreementPayload({
  application,
  agentCustomerId,
  applicationProductDetailsId,
  schedule,
}) {
  const productId = applicationProductDetailsId;
  const [
    customer,
    fullDetails,
    productDetails,
    loanProducts,
    loanTypes,
    collaterals,
    guarantorState,
    cheques,
    loanBasic,
    penalty,
    decision,
    fees,
    identifier,
    interestRates,
  ] = await Promise.all([
    safeGet(`/AgentAddCustomer/${encodeURIComponent(agentCustomerId)}`),
    safeGet(`/ApplicationFullDetails/${encodeURIComponent(agentCustomerId)}`),
    backOfficeService.getApplicationProductDetailsByCustomer(agentCustomerId),
    safeGet('/LoanProductMaster'),
    safeGet('/LoanTypeMaster'),
    safeGet(`/ApplicationCollateralDetails/by-application-product-details/${encodeURIComponent(productId)}`),
    getActiveApplicationGuarantor({ agentCustomerId, applicationProductDetailsId: productId }).catch(() => ({ state: 'absent', guarantor: null })),
    operationsChequeDetailsService.listByCustomer(agentCustomerId, productId).catch(() => []),
    operationsLoanBasicDetailsService.getByCustomer(agentCustomerId, productId).catch(() => null),
    operationsLoanBasicDetailsService.getPenaltyByCustomer(agentCustomerId, productId).catch(() => null),
    approvalDocumentService.getLatestCreditDecision(agentCustomerId).catch(() => null),
    operationsFeesService.getByCustomer(agentCustomerId, productId).catch(() => null),
    approvalDocumentService.getLoanIdentifierByCustomer(agentCustomerId).catch(() => null),
    mastersLookupService.getOperationsInterestRates().catch(() => []),
  ]);

  const products = unwrapList(productDetails);
  const product = products.find((row) => sameMasterId(readValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId'), productId));
  if (!product) {
    throw new Error('Application product details were not found for this application.');
  }

  const loanProductId = readValue(product, 'loanProductId', 'LoanProductId');
  if (loanProductId == null) {
    throw new Error('Loan product is missing on the application product details.');
  }

  const loanProduct = unwrapList(loanProducts).find((row) => sameMasterId(
    readValue(row, 'loanProductId', 'LoanProductId', 'id', 'Id'),
    loanProductId,
  ));
  if (!loanProduct) {
    throw new Error('Loan product master record was not found for this application.');
  }

  const loanTypeId = readValue(loanProduct, 'loanTypeId', 'LoanTypeId');
  if (loanTypeId == null) {
    throw new Error('Loan type is missing on the loan product.');
  }

  const loanType = unwrapList(loanTypes).find((row) => sameMasterId(
    readValue(row, 'loanTypeId', 'LoanTypeId', 'id', 'Id'),
    loanTypeId,
  ));
  if (!loanType) {
    throw new Error('Loan type master record was not found for this application.');
  }

  const agreementKind = agreementKindFromLoanType(loanType);
  if (!agreementKind) {
    throw new Error('Unable to determine whether this loan is secured or unsecured from the loan type.');
  }
  const secured = agreementKind === 'secured';

  const collateralRows = unwrapList(collaterals).filter((row) => {
    const rowProductId = readValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    return rowProductId == null || sameId(rowProductId, productId);
  });
  const propertyText = propertyDescription(collateralRows);

  const addresses = collectAddresses(fullDetails, agentCustomerId);
  const applicants = collectApplicants(fullDetails, customer || application);
  const borrower = applicants[0] || personFrom(customer || application, addressForSequence(addresses, 0));
  if (borrower && !borrower.address) borrower.address = addressForSequence(addresses, 0);
  const coBorrowers = applicants.slice(1).map((person) => ({
    ...person,
    address: person.address || addressForSequence(addresses, person.sequence),
  }));

  let guarantor = null;
  if (guarantorState?.state === 'available' && guarantorState.guarantor) {
    const details = await getGuarantorDetails(guarantorState.guarantor.guarantorId, {
      agentCustomerId,
      applicationProductDetailsId: productId,
    }).catch(() => guarantorState.guarantor);
    guarantor = personFrom(details, formatAddress(details?.currentAddress || details?.address || details?.aadhaarAddress));
  }

  const loanAmountValue = readValue(decision, 'sanctionedLoanAmount', 'SanctionedLoanAmount')
    || readValue(schedule, 'loanAmount', 'LoanAmount')
    || readValue(loanBasic, 'loanAmount', 'LoanAmount');
  const interestRate = readValue(schedule, 'interestRatePa', 'InterestRatePa')
    || readValue(loanBasic, 'interestRatePercent', 'InterestRatePercent')
    || readValue(decision, 'sanctionedROI', 'SanctionedROI', 'sanctionedRoi');
  const tenure = readValue(schedule, 'tenureMonths', 'TenureMonths')
    || readValue(decision, 'sanctionedTenureMonths', 'SanctionedTenureMonths');
  const emi = readValue(schedule, 'monthlyEmi', 'MonthlyEmi', 'emiAmount', 'EmiAmount');
  const emiDay = readValue(schedule, 'emiDayOfMonth', 'EmiDayOfMonth')
    || readValue(loanBasic, 'emiDayOfMonth', 'EmiDayOfMonth');
  const purpose = readValue(product, 'loanPurposeName', 'LoanPurposeName')
    || readValue(loanBasic, 'loanPurpose', 'LoanPurpose');
  const disbursementCount = readValue(loanBasic, 'totalDisbursements', 'TotalDisbursements', 'proposedTotalDisbursements', 'ProposedTotalDisbursements') || '1';
  const penaltyRate = readValue(penalty, 'penaltyRate', 'PenaltyRate', 'chargeAmount', 'ChargeAmount')
    || readValue(loanBasic, 'penaltyRate', 'PenaltyRate');
  const loanAccountNumber = String(
    readValue(identifier, 'loanAccountNumber', 'LoanAccountNumber')
    || readValue(application, 'loanAccountNumber', 'LoanAccountNumber')
    || '',
  ).trim();

  const chequeRows = (Array.isArray(cheques) ? cheques : []).slice(0, 6).map((row) => ({
    bankBranch: [readValue(row, 'branch', 'Branch'), readValue(row, 'city', 'City'), readValue(row, 'ifsc', 'Ifsc', 'IFSC')]
      .map((part) => String(part || '').trim())
      .filter(Boolean)
      .join(', '),
    chequeNumber: String(readValue(row, 'serialNumber', 'SerialNumber', 'chequeNumber', 'ChequeNumber') || ''),
    amount: formatAmount(readValue(row, 'chequeAmount', 'ChequeAmount')),
    drawer: String(readValue(row, 'accountHolderName', 'AccountHolderName') || borrower?.name || ''),
  }));

  if (!loanAccountNumber) throw new Error('Loan account number is required before generating the loan agreement.');
  if (!borrower?.name) throw new Error('Borrower name is required before generating the loan agreement.');
  if (!formatAmount(loanAmountValue)) throw new Error('Sanctioned loan amount is required before generating the loan agreement.');

  const fields = {
    loanAccountNumber,
    executionDate: todayStamp(),
    borrowerNameAddress: joinNameAddress(borrower.name, borrower.address),
    coBorrowerNameAddress: coBorrowers.map((person) => joinNameAddress(person.name, person.address)).join('; '),
    guarantorNameAddress: guarantor ? joinNameAddress(guarantor.name, guarantor.address) : '',
    loanAmount: formatAmount(loanAmountValue),
    loanAmountWords: wordsForAmount(loanAmountValue),
    specifiedPurpose: String(purpose || '').trim(),
    disbursementCount: String(disbursementCount),
    tenureMonths: String(tenure || ''),
    interestRate: interestRate == null ? '' : String(interestRate),
    interestKind: interestKindFrom(loanBasic, interestRates),
    processingFee: processingFeeAmount(fees),
    penalCharge: penaltyRate == null ? '' : String(penaltyRate),
    emiAmount: formatAmount(emi),
    emiDay: emiDay == null ? '' : String(emiDay),
    repayableOnDemand: 'N',
    hasPromissoryNote: true,
    hasCheques: chequeRows.length > 0,
    hasGuarantor: Boolean(guarantor?.name),
    propertyDescription: secured ? propertyText : '',
    borrower,
    coBorrower1: coBorrowers[0] || null,
    coBorrower2: coBorrowers[1] || null,
    guarantor,
    cheques: secured ? [] : chequeRows,
  };

  return {
    kind: secured ? 'secured' : 'unsecured',
    fields,
    fileName: `${secured ? 'Secured' : 'Unsecured'}_Loan_Agreement_${loanAccountNumber}.pdf`,
  };
}

export async function generateLoanAgreementPdf(payload) {
  const response = await fetch('/operations/api/loan-agreement', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: payload.kind, fields: payload.fields }),
  });
  if (!response.ok) {
    let message = 'Unable to generate the loan agreement PDF.';
    try {
      const body = await response.json();
      if (body?.message) message = body.message;
    } catch {
      // keep fallback
    }
    throw new Error(message);
  }
  return response.blob();
}
