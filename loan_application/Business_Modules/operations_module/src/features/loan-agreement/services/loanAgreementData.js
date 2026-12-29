import axiosInstance from '../../../../../../Core/src/api/axiosInstance';
import { amountInWords } from '../../../../../../Core/src/features/approval-documents/utils/kfsCalc';
import approvalDocumentService from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import { formatIndianAmount } from '../../../../../../Core/src/utils/amountHelper';
import { getActiveApplicationGuarantor, getGuarantorDetails } from '../../../../../../Core/src/services/guarantorService';
import { resolveApplicationApplicability } from '../../../../../../Core/src/services/applicationApplicabilityService';
import { isFinalOperationsStatus } from '../../../../../../Core/src/utils/applicationWorkflowStatus';
import backOfficeService from '../../../../../back_office/src/back-office/api/backOfficeService';
import { mapFeesResponse } from '../../../pages/Maker/Fees/feesPayload';
import operationsChequeDetailsService from '../../../services/operationsChequeDetailsService';
import operationsFeesService from '../../../services/operationsFeesService';
import operationsLoanBasicDetailsService from '../../../services/operationsLoanBasicDetailsService';
import { getKfsScheduleBindingState } from '../../../services/operationsInitialSubmissionValidation';
import { mastersLookupService } from '../../../services/mastersLookupService';
import {
  buildCanonicalScheduleBasisRecord,
  getApprovedKfsScheduleFreshness,
  getPersistedScheduleRevisionState,
  getScheduleFreshness,
} from '../../../services/operationsScheduleFreshness';

export const LOAN_AGREEMENT_RESOLVER_STATES = Object.freeze([
  'ready',
  'incomplete',
  'conflict',
  'unauthorized',
  'failed',
]);

const SUPPORTED_LOAN_TYPE_CODES = new Set(['SEC', 'SECHOUS', 'UNSEC']);

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && String(record[key]).trim() !== '') {
      return record[key];
    }
  }
  return null;
}

function readDisplayValue(record, ...keys) {
  const value = readValue(record, ...keys);
  return hasValue(value) && !/^\d+(?:\.\d+)?$/.test(String(value).trim()) ? value : null;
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
  if (!hasValue(left) || !hasValue(right)) return false;
  return String(left).trim() === String(right).trim();
}

function positiveId(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function normalizeContext(application, agentCustomerId, applicationProductDetailsId) {
  const customerId = positiveId(agentCustomerId ?? readValue(application, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId'));
  const productId = positiveId(applicationProductDetailsId ?? readValue(application, 'applicationProductDetailsId', 'ApplicationProductDetailsId'));
  return { agentCustomerId: customerId, applicationProductDetailsId: productId };
}

function sourceError(message, status = null, code = 'LOAN_AGREEMENT_SOURCE_FAILED') {
  return { message, status, code };
}

function available(data) {
  return { state: 'available', data, error: null };
}

function absent() {
  return { state: 'absent', data: null, error: null };
}

function failed(error, fallback) {
  const status = error?.response?.status ?? error?.status ?? null;
  return {
    state: status === 401 || status === 403 ? 'unauthorized' : 'failed',
    data: null,
    error: sourceError(error?.message || fallback, status),
  };
}

async function getSource(path, label) {
  try {
    const response = await axiosInstance.get(path, { skipForbiddenToast: true });
    if (response.status === 404) return absent();
    if (response.status < 200 || response.status >= 300) {
      return failed({ status: response.status }, `${label} request failed.`);
    }
    return available(unwrap(response.data));
  } catch (error) {
    return failed(error, `Unable to load ${label}.`);
  }
}

async function callSource(loader, label) {
  try {
    return available(unwrap(await loader()));
  } catch (error) {
    return failed(error, `Unable to load ${label}.`);
  }
}

function identityIssue(record, context, label, { requireCustomer = true, requireProduct = false } = {}) {
  if (!record || typeof record !== 'object') return `${label} is unavailable.`;
  const customerId = readValue(record, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  const productId = readValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'ApplicationProductDetailsID');
  if (requireCustomer && !hasValue(customerId)) return `${label} has no customer ownership.`;
  if (hasValue(customerId) && !sameId(customerId, context.agentCustomerId)) {
    return `${label} belongs to another customer.`;
  }
  if (requireProduct && !hasValue(productId)) return `${label} has no application product ownership.`;
  if (hasValue(productId) && !sameId(productId, context.applicationProductDetailsId)) {
    return `${label} belongs to another application product.`;
  }
  return null;
}

function formatAddress(record) {
  if (!record) return '';
  if (typeof record === 'string') return record.trim();
  const directParts = [
    readValue(record, 'addressLine1', 'AddressLine1', 'line1', 'Line1'),
    readValue(record, 'addressLine2', 'AddressLine2', 'line2', 'Line2'),
    readValue(record, 'landmark', 'Landmark'),
    readValue(record, 'city', 'City', 'cityName', 'CityName'),
    readValue(record, 'state', 'State', 'stateName', 'StateName'),
    readValue(record, 'pincode', 'Pincode', 'pinCode', 'PinCode'),
  ].map((part) => (part && typeof part === 'object' ? '' : String(part || '').trim())).filter(Boolean);
  if (directParts.length) return directParts.join(', ');
  const nestedAddress = readValue(record, 'currentAddress', 'CurrentAddress', 'address', 'Address');
  return nestedAddress && typeof nestedAddress === 'object'
    ? formatAddress(nestedAddress)
    : String(nestedAddress || '').trim();
}

function activeRecord(record) {
  const active = readValue(record, 'isActive', 'IsActive', 'active', 'Active', 'status', 'Status');
  return active == null || !['false', '0', 'inactive', 'disabled'].includes(String(active).trim().toLowerCase());
}

function resolveLenderIdentity(companyPayload, application, product, conflicts) {
  const rows = unwrapList(companyPayload).filter(activeRecord);
  const configuredCompanyId = readValue(
    product,
    'companyMasterId', 'CompanyMasterId', 'companyId', 'CompanyId', 'lenderCompanyId', 'LenderCompanyId',
  ) || readValue(
    application,
    'companyMasterId', 'CompanyMasterId', 'companyId', 'CompanyId', 'lenderCompanyId', 'LenderCompanyId',
  );
  const idMatches = configuredCompanyId
    ? rows.filter((row) => sameId(readValue(row, 'companyMasterId', 'CompanyMasterId', 'companyId', 'CompanyId', 'id', 'Id'), configuredCompanyId))
    : rows;
  if (idMatches.length !== 1) {
    if (configuredCompanyId && idMatches.length === 0) {
      conflicts.push('The configured lender company does not match an active Company Master record.');
    }
    if (idMatches.length > 1) conflicts.push('Multiple active lender company records match the selected application.');
    return null;
  }
  const company = idMatches[0];
  const registeredAddress = readValue(
    company,
    'registeredAddress', 'RegisteredAddress', 'registeredOfficeAddress', 'RegisteredOfficeAddress',
    'address', 'Address',
  );
  return {
    legalName: readValue(company, 'legalName', 'LegalName', 'companyName', 'CompanyName', 'name', 'Name'),
    registeredAddress: formatAddress(registeredAddress || company),
    cin: readValue(company, 'cin', 'CIN', 'companyIdentificationNumber', 'CompanyIdentificationNumber'),
    gstin: readValue(company, 'gstin', 'GSTIN', 'gstNumber', 'GSTNumber'),
    companyId: readValue(company, 'companyMasterId', 'CompanyMasterId', 'companyId', 'CompanyId', 'id', 'Id'),
  };
}

function resolveBranchDetails(branchPayload, application, product, loanBasic) {
  const branchId = readValue(
    loanBasic,
    'loanBranchId', 'LoanBranchId', 'branchId', 'BranchId',
  ) || readValue(
    product,
    'loanBranchId', 'LoanBranchId', 'branchId', 'BranchId',
  ) || readValue(
    application,
    'loanBranchId', 'LoanBranchId', 'branchId', 'BranchId',
  );
  const branchName = readValue(loanBasic, 'loanBranchName', 'LoanBranchName', 'branchName', 'BranchName')
    || readValue(product, 'loanBranchName', 'LoanBranchName', 'branchName', 'BranchName')
    || readValue(application, 'loanBranchName', 'LoanBranchName', 'branchName', 'BranchName');
  const options = unwrapList(branchPayload);
  const matched = branchId
    ? options.find((row) => sameId(row?.value ?? row?.loanBranchId ?? row?.LoanBranchId ?? row?.id, branchId))
    : null;
  const resolvedName = matched?.label || branchName || null;
  const address = formatAddress(
    readValue(loanBasic, 'branchAddress', 'BranchAddress', 'loanBranchAddress', 'LoanBranchAddress')
      || readValue(application, 'branchAddress', 'BranchAddress')
      || readValue(product, 'branchAddress', 'BranchAddress'),
  );
  return {
    id: branchId || matched?.value || null,
    name: resolvedName,
    address,
    display: [resolvedName, address].filter(Boolean).join(', '),
  };
}

function formatAmount(value) {
  if (!hasValue(value)) return '';
  const number = Number(String(value).replace(/,/g, ''));
  if (!Number.isFinite(number) || number < 0) return '';
  return formatIndianAmount(number, number % 1 !== 0, 2);
}

function wordsForAmount(value) {
  if (!hasValue(value)) return '';
  return amountInWords(value).replace(/\s*Rupees Only$/i, '').trim();
}

function ageFromDob(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const today = new Date();
  let age = today.getFullYear() - date.getFullYear();
  const monthDelta = today.getMonth() - date.getMonth();
  if (monthDelta < 0 || (monthDelta === 0 && today.getDate() < date.getDate())) age -= 1;
  return age >= 0 ? String(age) : '';
}

function joinNameAddress(name, address) {
  return [name, address].map((part) => String(part || '').trim()).filter(Boolean).join(', ');
}

function personFrom(record, address) {
  const name = String(readValue(
    record,
    'fullName', 'FullName', 'customerFullName', 'CustomerFullName',
    'applicantName', 'ApplicantName', 'name', 'Name', 'guarantorName', 'GuarantorName',
  ) || '').trim();
  if (!name) return null;
  return {
    name,
    age: String(readValue(record, 'age', 'Age') || ageFromDob(readValue(record, 'dateOfBirth', 'DateOfBirth', 'dob', 'Dob')) || ''),
    relation: String(readValue(
      record,
      'fatherName', 'FatherName', 'fatherOrSpouseName', 'FatherOrSpouseName',
      'spouseName', 'SpouseName', 'guardianName', 'GuardianName',
    ) || '').trim(),
    address: address || formatAddress(record) || formatAddress(readValue(record, 'address', 'Address', 'currentAddress', 'CurrentAddress')),
  };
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

function sequenceOf(record) {
  const value = readValue(record, 'applicantSequence', 'ApplicantSequence');
  if (!hasValue(value)) return null;
  const sequence = Number(value);
  return Number.isInteger(sequence) && sequence >= 0 ? sequence : null;
}

function collectApplicantRows(fullDetails) {
  return [
    ...pickSection(fullDetails, 'coApplicants', 'CoApplicants', 'coApplicantDetails', 'CoApplicantDetails'),
    ...pickSection(fullDetails, 'applicants', 'Applicants', 'applicantDetails', 'ApplicantDetails'),
    ...pickSection(fullDetails, 'kycDetails', 'KycDetails', 'applicationKycDetails', 'ApplicationKycDetails'),
  ];
}

function collectApplicants(fullDetails, customer, application, context, issues) {
  const rows = collectApplicantRows(fullDetails);
  const applicants = [];
  for (const row of rows) {
    const ownerIssue = identityIssue(row, context, 'Applicant record', { requireCustomer: true });
    const sequence = sequenceOf(row);
    if (ownerIssue || sequence === null) {
      issues.push(ownerIssue || 'Applicant record has no persisted applicant sequence.');
      continue;
    }
    const person = personFrom(row, formatAddress(row));
    if (!person) {
      issues.push(`Applicant sequence ${sequence} has no persisted name.`);
      continue;
    }
    if (applicants.some((item) => item.sequence === sequence)) {
      issues.push(`Applicant sequence ${sequence} is ambiguous.`);
      continue;
    }
    applicants.push({ ...person, sequence, primary: sequence === 0, record: row });
  }

  if (!applicants.some((item) => item.primary)) {
    const primarySource = [customer, application].find((record) => (
      record
      && !identityIssue(record, context, 'Primary applicant record', { requireCustomer: false, requireProduct: false })
      && personFrom(record, '')
    ));
    const person = personFrom(primarySource, '');
    if (person) {
      applicants.push({ ...person, sequence: null, primary: true, record: primarySource });
    } else {
      issues.push('Primary applicant identity is unavailable.');
    }
  }
  return applicants.sort((left, right) => left.sequence - right.sequence);
}

function collectAddresses(fullDetails, context, issues) {
  return pickSection(
    fullDetails,
    'addressDetails', 'AddressDetails', 'applicationAddressDetails', 'ApplicationAddressDetails',
  ).filter((row) => {
    const ownerIssue = identityIssue(row, context, 'Applicant address', { requireCustomer: true });
    if (ownerIssue) issues.push(ownerIssue);
    return !ownerIssue && sequenceOf(row) !== null;
  });
}

function addressForSequence(addresses, sequence) {
  const match = addresses.find((row) => sequenceOf(row) === sequence);
  return formatAddress(match);
}

function propertyDescription(collaterals) {
  return collaterals.map((row) => [
    readValue(row, 'typeOfProperty', 'TypeOfProperty', 'propertyType', 'PropertyType'),
    readValue(row, 'locationAddress', 'LocationAddress', 'propertyAddress', 'PropertyAddress'),
    readValue(row, 'surveyNumber', 'SurveyNumber', 'surveyNo', 'SurveyNo'),
    readValue(row, 'plotNumber', 'PlotNumber', 'plotNo', 'PlotNo'),
  ].map((part) => String(part || '').trim()).filter(Boolean).join(', ')).filter(Boolean).join('; ');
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
  if (label.includes('fixed')) return 'fixed';
  return null;
}

function processingFeeAmount(fees) {
  const mapped = fees ? mapFeesResponse(fees) : null;
  const line = (mapped?.lines || []).find((row) => String(row.feeName || '').toLowerCase().includes('processing'));
  return formatAmount(line?.actualFee ?? line?.calculatedFee ?? line?.netFee);
}

function resolveConsistentField(label, candidates, conflicts) {
  const present = candidates.filter((candidate) => hasValue(candidate.value));
  if (present.length === 0) return null;
  const normalizeText = (value) => String(value).trim().replace(/\s+/g, ' ').toLowerCase();
  const first = normalizeText(present[0].value);
  if (present.some((candidate) => normalizeText(candidate.value) !== first)) {
    conflicts.push(`${label} has conflicting persisted values.`);
    return null;
  }
  return present[0].value;
}

function numericValue(value) {
  if (!hasValue(value)) return null;
  const number = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(number) ? number : null;
}

function formatDisplayNumber(value, decimals = 2) {
  const number = numericValue(value);
  if (number === null) return '';
  return number.toFixed(decimals).replace(/\.?0+$/, '');
}

function formatRatePercent(value) {
  const number = numericValue(value);
  return number === null ? '' : `${number.toFixed(2)}%`;
}

function resolveConsistentNumericField(label, candidates, conflicts) {
  const present = candidates
    .filter((candidate) => hasValue(candidate.value))
    .map((candidate) => ({ ...candidate, normalized: numericValue(candidate.value) }));
  if (present.length === 0) return null;
  if (present.some((candidate) => candidate.normalized === null)) {
    conflicts.push(`${label} contains an invalid persisted value.`);
    return null;
  }
  const first = present[0].normalized;
  if (present.some((candidate) => Math.abs(candidate.normalized - first) > 1e-9)) {
    conflicts.push(`${label} has conflicting persisted values.`);
    return null;
  }
  return present[0].value;
}

function classifySourceFailure(source, label, missingFields, errors) {
  if (source.state === 'absent') {
    missingFields.push(label);
    return;
  }
  if (source.state === 'unauthorized') errors.push(source.error || sourceError(`${label} is unauthorized.`, 403, 'UNAUTHORIZED'));
  if (source.state === 'failed') errors.push(source.error || sourceError(`Unable to load ${label}.`));
}

function validateProductScopedSourceOwnership(source, label, context, missingFields, conflicts) {
  if (source.state !== 'available') return;
  const rows = unwrapList(source.data);
  if (rows.length === 0) {
    missingFields.push(label);
    return;
  }
  rows.forEach((row) => {
    const issue = identityIssue(row, context, label, { requireCustomer: false, requireProduct: false });
    if (issue) conflicts.push(issue);
    const nestedHeader = row?.header || row?.Header;
    if (nestedHeader) {
      const headerIssue = identityIssue(nestedHeader, context, label, { requireCustomer: false, requireProduct: false });
      if (headerIssue) conflicts.push(headerIssue);
    }
  });
}

function resolveProductScopedLoanAccount(application, product, loanBasicSource, context) {
  const candidates = [application, product, ...unwrapList(loanBasicSource?.data)]
    .filter((record) => !identityIssue(record, context, 'Loan account source', { requireCustomer: false, requireProduct: false }))
    .map((record) => readValue(record, 'loanAccountNumber', 'LoanAccountNumber', 'accountNumber', 'AccountNumber'))
    .filter(hasValue);
  return candidates.length > 0 ? available({ loanAccountNumber: candidates[0] }) : absent();
}

function resolveApprovedRevisionRate(scheduleRevision, schedule, conflicts) {
  if (!scheduleRevision) return null;
  const revisionState = getPersistedScheduleRevisionState({
    schedule,
    rateChange: scheduleRevision,
    history: [],
    historyStatus: 'ready',
  });
  if (revisionState.status !== 'revised') {
    conflicts.push('The approved interest-rate revision cannot be tied to the active repayment schedule.');
    return null;
  }
  const rate = numericValue(readValue(scheduleRevision, 'newInterestRatePercent', 'NewInterestRatePercent'));
  if (rate === null) conflicts.push('The approved interest-rate revision has no valid effective rate.');
  return rate;
}

function applicabilityFailure(applicability, missingFields, conflicts, errors) {
  if (applicability?.state === 'missing' || applicability?.state === 'awaiting-product') {
    missingFields.push('application applicability');
  } else if (applicability?.state === 'conflict') {
    conflicts.push(...(applicability.errors || []).map((error) => error.message));
  } else if (applicability?.state !== 'resolved') {
    errors.push(...(applicability.errors || [{ message: 'Application applicability could not be resolved.' }]));
  }
}

function validateSchedule(schedule, context, missingFields, conflicts, scheduleFreshnessContext = null) {
  if (!schedule || typeof schedule !== 'object') {
    missingFields.push('active repayment schedule');
    return { state: 'missing', id: null, version: null };
  }
  const issue = identityIssue(schedule, context, 'Repayment schedule', { requireCustomer: true, requireProduct: true });
  if (issue) {
    conflicts.push(issue);
    return { state: 'conflict', id: null, version: null };
  }
  const id = positiveId(readValue(schedule, 'operationsRepaymentScheduleId', 'OperationsRepaymentScheduleId', 'repaymentScheduleId', 'RepaymentScheduleId', 'scheduleId', 'ScheduleId', 'id', 'Id'));
  const version = positiveId(readValue(schedule, 'scheduleVersion', 'ScheduleVersion', 'version', 'Version'));
  if (!id || !version) {
    missingFields.push('repayment schedule identity and version');
    return { state: 'unresolved', id, version };
  }
  const canonicalSchedule = scheduleFreshnessContext
    ? buildCanonicalScheduleBasisRecord(
      { ...(scheduleFreshnessContext.loanBasic || {}), ...schedule },
      scheduleFreshnessContext.scheduleMethods || [],
      scheduleFreshnessContext.feesSignature,
    )
    : schedule;
  const freshness = getScheduleFreshness(context.agentCustomerId, context.applicationProductDetailsId, canonicalSchedule);
  if (freshness.status === 'unverified') {
    missingFields.push('verified active repayment schedule; verify the saved schedule before generating the agreement');
  } else if (freshness.status === 'stale') {
    missingFields.push('fresh active repayment schedule; regenerate the schedule before generating the agreement');
  }
  return { state: freshness.status === 'fresh' ? 'resolved' : 'stale', id, version, freshness };
}

function resolveKfsPrerequisite({ schedule, kfsStatus, kfsDocument, context, activatedLoan }, missingFields, conflicts) {
  if (!activatedLoan) {
    const binding = getKfsScheduleBindingState(kfsDocument, schedule);
    if (binding.status === 'missing') missingFields.push('KFS schedule binding');
    if (binding.status === 'unverified') {
      missingFields.push('verifiable KFS schedule binding; regenerate KFS before generating the agreement');
    }
    if (binding.status === 'stale') {
      missingFields.push('current KFS linked to the active schedule; regenerate KFS before generating the agreement');
      conflicts.push(binding.message);
    }
    return { state: binding.status, freshness: binding };
  }
  if (!kfsStatus || !kfsDocument) {
    missingFields.push('KFS schedule binding');
    return { state: 'unresolved', freshness: null };
  }
  const freshness = getApprovedKfsScheduleFreshness({ status: kfsStatus, schedule, document: kfsDocument });
  if (freshness.status !== 'fresh') {
    missingFields.push('current KFS linked to the active schedule');
    if (freshness.status === 'stale') conflicts.push(freshness.message);
  }
  return { state: freshness.status, freshness };
}

function collectAvailablePropertyRows(records, context, conflicts) {
  const rows = [];
  const seen = new Set();
  records.forEach((record) => {
    if (identityIssue(record, context, 'Property source', { requireCustomer: true, requireProduct: true })) return;
    pickSection(
      record,
      'collateralDetails', 'CollateralDetails',
      'applicationCollateralDetails', 'ApplicationCollateralDetails',
      'propertyDetails', 'PropertyDetails',
      'collateral', 'Collateral',
    ).forEach((row) => {
      const issue = identityIssue(row, context, 'Property record', { requireCustomer: false, requireProduct: false });
      if (issue) {
        conflicts.push(issue);
        return;
      }
      const key = String(readValue(
        row,
        'applicationCollateralDetailsId', 'ApplicationCollateralDetailsId',
        'collateralId', 'CollateralId',
        'propertyId', 'PropertyId',
      ) || JSON.stringify(row));
      if (!seen.has(key)) {
        seen.add(key);
        rows.push(row);
      }
    });
  });
  return rows;
}

function resolveSecurity({ applicability, propertyRows }) {
  const required = applicability?.collateral?.isCollateralRequired === true;
  if (!required) return { state: 'not-applicable', isRequired: false, rows: [] };
  const rowsWithPropertyData = (propertyRows || []).filter((row) => Boolean(
    readValue(row, 'typeOfProperty', 'TypeOfProperty', 'propertyId', 'PropertyId', 'propertyType', 'PropertyType')
      || readValue(row, 'locationAddress', 'LocationAddress', 'propertyAddress', 'PropertyAddress')
      || readValue(row, 'surveyNumber', 'SurveyNumber', 'surveyNo', 'SurveyNo')
      || readValue(row, 'plotNumber', 'PlotNumber', 'plotNo', 'PlotNo'),
  ));
  return { state: 'resolved', isRequired: true, rows: rowsWithPropertyData };
}

function resultState({ missingFields, conflicts, errors }) {
  if (errors.some((error) => error.status === 401 || error.status === 403)) return 'unauthorized';
  if (errors.length > 0) return 'failed';
  if (conflicts.length > 0) return 'conflict';
  return missingFields.length === 0 ? 'ready' : 'incomplete';
}

function buildBlockedResult(context, details) {
  const state = resultState(details);
  return {
    state,
    context,
    kind: details.kind || null,
    classification: details.classification || null,
    fields: details.fields || null,
    missingFields: [...new Set(details.missingFields || [])],
    conflicts: [...new Set(details.conflicts || [])],
    errors: details.errors || [],
    prerequisites: details.prerequisites || {},
    sourceStates: details.sourceStates || {},
    lenderIdentity: details.lenderIdentity || null,
    branchDetails: details.branchDetails || null,
    guarantor: details.guarantor || { state: 'unresolved', record: null },
  };
}

function hasLoanPurpose(record) {
  return hasValue(readValue(
    record,
    'loanPurposeName', 'LoanPurposeName',
    'purposeName', 'PurposeName',
    'loanPurpose', 'LoanPurpose',
    'purposeOfLoan', 'PurposeOfLoan',
  ));
}

function productCandidateFromApplication(application, context) {
  if (!application || !sameId(readValue(application, 'applicationProductDetailsId', 'ApplicationProductDetailsId'), context.applicationProductDetailsId)) return null;
  if (identityIssue(application, context, 'Application product', { requireCustomer: true, requireProduct: true })) return null;
  const loanProductId = readValue(application, 'loanProductId', 'LoanProductId');
  return hasValue(loanProductId) && hasLoanPurpose(application) ? application : null;
}

async function resolveProduct({ application, context, missingFields, conflicts, errors, sourceStates }) {
  const inline = productCandidateFromApplication(application, context);
  if (inline) return inline;
  const source = await callSource(
    () => backOfficeService.getApplicationProductDetailsByCustomer(context.agentCustomerId),
    'application product details',
  );
  sourceStates.productDetails = source.state;
  if (source.state !== 'available') {
    classifySourceFailure(source, 'application product details', missingFields, errors);
    return null;
  }
  const rows = unwrapList(source.data);
  const matches = rows.filter((row) => sameId(readValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'ApplicationProductDetailsID'), context.applicationProductDetailsId));
  const ownerIssues = matches.map((row) => identityIssue(row, context, 'Application product', { requireCustomer: true, requireProduct: true })).filter(Boolean);
  if (ownerIssues.length > 0) {
    conflicts.push(...ownerIssues);
    return null;
  }
  if (matches.length !== 1) {
    (matches.length === 0 ? missingFields : conflicts).push(
      matches.length === 0 ? 'selected application product details' : 'multiple matching application product details',
    );
    return null;
  }
  return matches[0];
}

function agreementKindFromApplicability(applicability) {
  const loanTypeCode = applicability?.classification?.loanTypeCode;
  if (!applicability || applicability.state !== 'resolved' || !SUPPORTED_LOAN_TYPE_CODES.has(loanTypeCode)) return null;
  return ['SEC', 'SECHOUS'].includes(loanTypeCode) ? 'secured' : 'unsecured';
}

function classificationBlockers(missingFields, conflicts, errors) {
  return [...new Set([
    ...missingFields,
    ...conflicts,
    ...errors.map((error) => error?.message || String(error)).filter(Boolean),
  ])];
}

export async function resolveLoanAgreementClassification({
  application,
  agentCustomerId,
  applicationProductDetailsId,
}) {
  const context = normalizeContext(application, agentCustomerId, applicationProductDetailsId);
  const missingFields = [];
  const conflicts = [];
  const errors = [];
  const sourceStates = {};

  if (!context.agentCustomerId) missingFields.push('customer identity');
  if (!context.applicationProductDetailsId) missingFields.push('application product identity');
  if (missingFields.length > 0) {
    return {
      status: 'unavailable',
      context,
      product: null,
      applicability: null,
      classification: null,
      kind: null,
      blockers: classificationBlockers(missingFields, conflicts, errors),
      sourceStates,
    };
  }

  const product = await resolveProduct({ application, context, missingFields, conflicts, errors, sourceStates });
  const loanProductId = readValue(product, 'loanProductId', 'LoanProductId');
  if (!loanProductId) missingFields.push('loan product identity');

  const applicability = loanProductId
    ? await resolveApplicationApplicability({
      agentCustomerId: context.agentCustomerId,
      applicationProductDetailsId: context.applicationProductDetailsId,
      loanProductId,
    })
    : null;
  sourceStates.applicability = applicability?.state || 'unresolved';

  if (!applicability || applicability.state !== 'resolved') {
    if (applicability) applicabilityFailure(applicability, missingFields, conflicts, errors);
  }

  const kind = agreementKindFromApplicability(applicability);
  if (applicability?.state === 'resolved' && !kind) {
    conflicts.push('The resolved loan type is not supported for Loan Agreement generation.');
  }

  return {
    status: kind ? 'ready' : 'unavailable',
    context,
    product,
    applicability,
    classification: applicability?.classification || null,
    kind,
    blockers: classificationBlockers(missingFields, conflicts, errors),
    sourceStates,
  };
}

export async function buildLoanAgreementPayload({
  application,
  agentCustomerId,
  applicationProductDetailsId,
  schedule,
  scheduleRevision = null,
  kfsStatus = null,
  kfsDocument = null,
  classificationSnapshot = null,
  scheduleFreshnessContext = null,
}) {
  const context = normalizeContext(application, agentCustomerId, applicationProductDetailsId);
  const missingFields = [];
  const conflicts = [];
  const errors = [];
  const sourceStates = {};

  if (!context.agentCustomerId) missingFields.push('customer identity');
  if (!context.applicationProductDetailsId) missingFields.push('application product identity');
  if (missingFields.length > 0) return buildBlockedResult(context, { missingFields, conflicts, errors, sourceStates });

  const reusableClassification = classificationSnapshot?.kind
    && sameId(classificationSnapshot.context?.agentCustomerId, context.agentCustomerId)
    && sameId(classificationSnapshot.context?.applicationProductDetailsId, context.applicationProductDetailsId)
    && classificationSnapshot.applicability?.state === 'resolved'
    ? classificationSnapshot
    : null;
  const product = reusableClassification?.product
    || await resolveProduct({ application, context, missingFields, conflicts, errors, sourceStates });
  const loanProductId = readValue(product, 'loanProductId', 'LoanProductId');
  if (!loanProductId) missingFields.push('loan product identity');

  const applicability = reusableClassification?.applicability || (loanProductId
    ? await resolveApplicationApplicability({
      agentCustomerId: context.agentCustomerId,
      applicationProductDetailsId: context.applicationProductDetailsId,
      loanProductId,
    })
    : null);
  sourceStates.applicability = applicability?.state || 'unresolved';
  if (!applicability || applicability.state !== 'resolved') {
    if (applicability) applicabilityFailure(applicability, missingFields, conflicts, errors);
  }

  const [customerSource, fullDetailsSource, guarantorSource, chequesSource, loanBasicSource, penaltySource, decisionSource, feesSource, interestRatesSource, companySource, branchSource] = await Promise.all([
    getSource(`/AgentAddCustomer/${encodeURIComponent(context.agentCustomerId)}`, 'customer'),
    getSource(`/ApplicationFullDetails/${encodeURIComponent(context.agentCustomerId)}`, 'application details'),
    callSource(
      () => getActiveApplicationGuarantor({ agentCustomerId: context.agentCustomerId, applicationProductDetailsId: context.applicationProductDetailsId }),
      'active guarantor',
    ),
    callSource(() => operationsChequeDetailsService.listByCustomer(context.agentCustomerId, context.applicationProductDetailsId), 'cheque records'),
    callSource(() => operationsLoanBasicDetailsService.getByCustomer(context.agentCustomerId, context.applicationProductDetailsId), 'Loan Basic Details'),
    callSource(() => operationsLoanBasicDetailsService.getPenaltyByCustomer(context.agentCustomerId, context.applicationProductDetailsId), 'penalty details'),
    callSource(() => approvalDocumentService.getLatestCreditDecision(context.agentCustomerId), 'approved application decision'),
    callSource(() => operationsFeesService.getByCustomer(context.agentCustomerId, context.applicationProductDetailsId), 'saved fees'),
    callSource(() => mastersLookupService.getOperationsInterestRates(), 'interest-rate master'),
    callSource(() => approvalDocumentService.getMaster('/company/companymaster'), 'lender company master'),
    callSource(() => mastersLookupService.getLoanBranches(), 'loan branch master'),
  ]);
  const identifierSource = resolveProductScopedLoanAccount(application, product, loanBasicSource, context);
  const availablePropertyRows = collectAvailablePropertyRows(
    [application, product, ...unwrapList(fullDetailsSource.data)],
    context,
    conflicts,
  );
  Object.assign(sourceStates, {
    customer: customerSource.state,
    applicationDetails: fullDetailsSource.state,
    collateral: 'not-requested',
    guarantor: guarantorSource.state,
    cheques: chequesSource.state,
    loanBasic: loanBasicSource.state,
    penalty: penaltySource.state,
    decision: decisionSource.state,
    fees: feesSource.state,
    identifier: identifierSource.state,
    interestRates: interestRatesSource.state,
    company: companySource.state,
    branch: branchSource.state,
  });

  const requiredSources = [
    [customerSource, 'customer'],
    [fullDetailsSource, 'application details'],
    [loanBasicSource, 'Loan Basic Details'],
    [decisionSource, 'approved application decision'],
    [feesSource, 'saved fees'],
    [identifierSource, 'product-scoped loan account number'],
  ];
  requiredSources.forEach(([source, label]) => {
    if (source.state !== 'available') classifySourceFailure(source, label, missingFields, errors);
  });

  [
    [loanBasicSource, 'Loan Basic Details'],
    [penaltySource, 'penalty details'],
    [decisionSource, 'approved application decision'],
    [feesSource, 'saved fees'],
    [identifierSource, 'product-scoped loan account number'],
  ].forEach(([source, label]) => validateProductScopedSourceOwnership(source, label, context, missingFields, conflicts));

  const customer = customerSource.data;
  if (customer && identityIssue(customer, context, 'Customer', { requireCustomer: true })) conflicts.push(identityIssue(customer, context, 'Customer', { requireCustomer: true }));

  const schedulePrerequisite = validateSchedule(schedule, context, missingFields, conflicts, scheduleFreshnessContext);
  const kfsPrerequisite = resolveKfsPrerequisite({
    schedule,
    kfsStatus,
    kfsDocument,
    context,
    activatedLoan: isFinalOperationsStatus(readValue(application, 'operationsStatus', 'OperationsStatus')),
  }, missingFields, conflicts);

  const details = fullDetailsSource.data;
  const applicantIssues = [];
  const addressIssues = [];
  const applicants = collectApplicants(details, customer, application, context, applicantIssues);
  const addresses = collectAddresses(details, context, addressIssues);
  conflicts.push(...applicantIssues, ...addressIssues);
  const borrowerRecord = applicants.find((person) => person.primary || person.sequence === 0) || null;
  const borrower = borrowerRecord
    ? {
      ...borrowerRecord,
      address: addressForSequence(addresses, borrowerRecord.sequence ?? 0) || borrowerRecord.address,
    }
    : null;
  const coBorrowers = applicants.filter((person) => !person.primary && person.sequence !== 0).map((person) => ({
    ...person,
    address: addressForSequence(addresses, person.sequence) || person.address,
  }));
  if (!borrower) missingFields.push('primary applicant identity');

  let guarantor = null;
  let guarantorDetailsState = guarantorSource.state;
  if (guarantorSource.state === 'available' && guarantorSource.data?.state === 'available' && guarantorSource.data.guarantor) {
    const detailsSource = await callSource(
      () => getGuarantorDetails(guarantorSource.data.guarantor.guarantorId, {
        agentCustomerId: context.agentCustomerId,
        applicationProductDetailsId: context.applicationProductDetailsId,
      }),
      'guarantor details',
    );
    guarantorDetailsState = detailsSource.state;
    if (detailsSource.state === 'available') {
      guarantor = personFrom(detailsSource.data, formatAddress(detailsSource.data?.currentAddress || detailsSource.data?.address || detailsSource.data?.aadhaarAddress));
      if (!guarantor) missingFields.push('guarantor identity details');
    } else {
      classifySourceFailure(detailsSource, 'guarantor details', missingFields, errors);
    }
  } else if (guarantorSource.state === 'available' && guarantorSource.data?.state === 'absent') {
    guarantorDetailsState = 'absent';
  } else if (guarantorSource.state !== 'available') {
    classifySourceFailure(guarantorSource, 'active guarantor', missingFields, errors);
  }
  const guarantorResult = {
    state: guarantorSource.data?.state === 'absent' ? 'absent' : guarantorDetailsState,
    record: guarantorSource.data?.guarantor || null,
  };

  const security = applicability?.state === 'resolved'
    ? resolveSecurity({ applicability, propertyRows: availablePropertyRows })
    : { state: 'unresolved', isRequired: null, rows: [] };

  const lenderIdentity = companySource.state === 'available'
    ? resolveLenderIdentity(companySource.data, application, product, conflicts)
    : null;
  const branchDetails = resolveBranchDetails(
    branchSource.state === 'available' ? branchSource.data : [],
    application,
    product,
    loanBasicSource.data,
  );

  const decision = decisionSource.data;
  const loanBasic = loanBasicSource.data;
  const customerCode = String(
    readValue(customer, 'customerCode', 'CustomerCode')
      || readValue(application, 'customerCode', 'CustomerCode')
      || '',
  ).trim();
  const scheduleAmount = readValue(schedule, 'loanAmount', 'LoanAmount');
  const decisionAmount = readValue(decision, 'sanctionedLoanAmount', 'SanctionedLoanAmount');
  const basicAmount = readValue(loanBasic, 'loanAmount', 'LoanAmount');
  const loanAmountValue = resolveConsistentNumericField('loan amount', [
    { source: 'decision', value: decisionAmount },
    { source: 'schedule', value: scheduleAmount },
    { source: 'loanBasic', value: basicAmount },
  ], conflicts);
  const effectiveRevisionRate = resolveApprovedRevisionRate(scheduleRevision, schedule, conflicts);
  const scheduleRate = numericValue(readValue(schedule, 'interestRatePa', 'InterestRatePa'));
  const interestRate = resolveConsistentNumericField('interest rate', effectiveRevisionRate !== null
    ? [
      { source: 'schedule', value: scheduleRate === null ? null : scheduleRate * 100 },
      { source: 'approved revision', value: effectiveRevisionRate },
    ]
    : [
      { source: 'schedule', value: scheduleRate === null ? null : scheduleRate * 100 },
      { source: 'loanBasic', value: readValue(loanBasic, 'interestRatePercent', 'InterestRatePercent') },
    ], conflicts);
  const tenure = resolveConsistentNumericField('tenure', [
    { source: 'schedule', value: readValue(schedule, 'tenureMonths', 'TenureMonths') },
    { source: 'decision', value: readValue(decision, 'sanctionedTenureMonths', 'SanctionedTenureMonths') },
  ], conflicts);
  const emi = readValue(schedule, 'monthlyEmi', 'MonthlyEmi', 'emiAmount', 'EmiAmount');
  const emiDay = resolveConsistentNumericField('EMI day', [
    { source: 'schedule', value: readValue(schedule, 'emiDayOfMonth', 'EmiDayOfMonth') },
    { source: 'loanBasic', value: readValue(loanBasic, 'emiDayOfMonth', 'EmiDayOfMonth') },
  ], conflicts);
  const penaltyRate = resolveConsistentNumericField('penalty rate', [
    { source: 'penalty', value: readValue(penaltySource.data, 'penaltyRate', 'PenaltyRate', 'chargePercentage', 'ChargePercentage', 'chargeAmount', 'ChargeAmount') },
    { source: 'loanBasic', value: readValue(loanBasic, 'penaltyRate', 'PenaltyRate') },
  ], conflicts);
  const purpose = resolveConsistentField('loan purpose', [
    { source: 'selected product', value: readValue(product, 'loanPurposeName', 'LoanPurposeName', 'purposeName', 'PurposeName', 'loanPurpose', 'LoanPurpose') },
    { source: 'classified product master', value: readValue(applicability?.classification?.product, 'loanPurposeName', 'LoanPurposeName', 'purposeName', 'PurposeName', 'loanPurpose', 'LoanPurpose') },
    { source: 'loanBasic', value: readValue(loanBasic, 'loanPurpose', 'LoanPurpose', 'loanPurposeName', 'LoanPurposeName', 'purposeName', 'PurposeName') },
    { source: 'application', value: readValue(application, 'loanPurposeName', 'LoanPurposeName', 'purposeName', 'PurposeName', 'loanPurpose', 'LoanPurpose') },
  ], conflicts);
  const repaymentMode = readDisplayValue(
    schedule,
    'repaymentModeName', 'RepaymentModeName', 'paymentMethodName', 'PaymentMethodName',
    'paymentMethodLabel', 'PaymentMethodLabel', 'repaymentMode', 'RepaymentMode', 'paymentMode', 'PaymentMode',
  ) || readDisplayValue(
    loanBasic,
    'repaymentModeName', 'RepaymentModeName', 'paymentMethodName', 'PaymentMethodName',
    'paymentMethodLabel', 'PaymentMethodLabel', 'repaymentMode', 'RepaymentMode', 'paymentMode', 'PaymentMode',
  );
  const paymentFrequencyId = readValue(
    schedule,
    'paymentFrequencyId', 'PaymentFrequencyId',
  ) || readValue(
    loanBasic,
    'paymentFrequencyId', 'PaymentFrequencyId',
  );
  const paymentFrequencyOption = (scheduleFreshnessContext?.paymentFrequencyOptions || []).find((option) => (
    sameId(option?.value ?? option?.paymentFrequencyId ?? option?.PaymentFrequencyId, paymentFrequencyId)
  ));
  const paymentFrequency = readValue(
    schedule,
    'paymentFrequency', 'PaymentFrequency', 'paymentFrequencyName', 'PaymentFrequencyName',
    'frequency', 'Frequency', 'frequencyName', 'FrequencyName',
  ) || readValue(
    loanBasic,
    'paymentFrequency', 'PaymentFrequency', 'paymentFrequencyName', 'PaymentFrequencyName',
    'frequency', 'Frequency', 'frequencyName', 'FrequencyName',
  ) || readValue(
    paymentFrequencyOption,
    'label', 'name', 'frequencyName', 'paymentFrequencyName', 'description',
  );
  const loanProductName = String(
    applicability?.classification?.loanProductName
      || readValue(product, 'productName', 'ProductName')
      || '',
  ).trim();
  const loanTypeName = String(applicability?.classification?.loanTypeName || '').trim();
  const disbursementAmount = readValue(
    schedule,
    'firstDisbursementAmount', 'FirstDisbursementAmount', 'disbursementAmount', 'DisbursementAmount',
  ) || readValue(
    loanBasic,
    'firstDisbursementAmount', 'FirstDisbursementAmount', 'disbursementAmount', 'DisbursementAmount',
  );
  const disbursementCount = readValue(
    schedule,
    'disbursementCount', 'DisbursementCount', 'numberOfDisbursements', 'NumberOfDisbursements',
    'totalDisbursementCount', 'TotalDisbursementCount', 'proposedDisbursementCount', 'ProposedDisbursementCount',
  ) || readValue(
    loanBasic,
    'disbursementCount', 'DisbursementCount', 'numberOfDisbursements', 'NumberOfDisbursements',
    'totalDisbursementCount', 'TotalDisbursementCount', 'proposedDisbursementCount', 'ProposedDisbursementCount',
  );
  const loanAccountNumber = String(readValue(identifierSource.data, 'loanAccountNumber', 'LoanAccountNumber') || '').trim();
  const penaltyPercentage = readValue(penaltySource.data, 'chargePercentage', 'ChargePercentage');
  const penaltyAmount = readValue(penaltySource.data, 'chargeAmount', 'ChargeAmount');
  const penaltyDisplay = hasValue(penaltyPercentage)
    ? formatRatePercent(penaltyPercentage)
    : hasValue(penaltyAmount)
      ? `₹${formatAmount(penaltyAmount)}`
      : formatDisplayNumber(penaltyRate);
  if (!loanAccountNumber) missingFields.push('loan account number');
  if (!hasValue(loanAmountValue) || !formatAmount(loanAmountValue)) missingFields.push('sanctioned loan amount');
  if (!hasValue(interestRate)) missingFields.push('interest rate');
  if (!hasValue(tenure)) missingFields.push('tenure');
  if (!hasValue(emi)) missingFields.push('EMI amount');
  if (!hasValue(penaltyRate)) missingFields.push('penalty rate');
  if (!hasValue(purpose)) missingFields.push('loan purpose');
  if (!hasValue(emiDay)) missingFields.push('EMI day');

  const chequeRows = unwrapList(chequesSource.data).map((row) => {
    const issue = identityIssue(row, context, 'Cheque record', { requireCustomer: true, requireProduct: true });
    if (issue) conflicts.push(issue);
    return {
      bankBranch: [readValue(row, 'branch', 'Branch'), readValue(row, 'city', 'City'), readValue(row, 'ifsc', 'Ifsc', 'IFSC')].map((part) => String(part || '').trim()).filter(Boolean).join(', '),
      chequeNumber: String(readValue(row, 'serialNumber', 'SerialNumber', 'chequeNumber', 'ChequeNumber') || ''),
      amount: formatAmount(readValue(row, 'chequeAmount', 'ChequeAmount')),
      drawer: String(readValue(row, 'accountHolderName', 'AccountHolderName') || borrower?.name || ''),
    };
  });

  const kind = agreementKindFromApplicability(applicability);
  if (!kind && applicability?.state === 'resolved') conflicts.push('The resolved loan type is not supported for Loan Agreement generation.');

  const fields = {
    customerCode: customerCode || null,
    loanProductName: loanProductName || null,
    loanTypeName: loanTypeName || null,
    loanTypeCode: applicability?.classification?.loanTypeCode || null,
    loanAccountNumber,
    lenderName: lenderIdentity?.legalName || null,
    lenderAddress: lenderIdentity?.registeredAddress || null,
    lenderCin: lenderIdentity?.cin || null,
    lenderGstin: lenderIdentity?.gstin || null,
    branchDetails: branchDetails.display || null,
    executionDate: null,
    borrowerNameAddress: borrower ? joinNameAddress(borrower.name, borrower.address || addressForSequence(addresses, 0)) : '',
    coBorrowerNameAddress: coBorrowers.map((person) => joinNameAddress(person.name, person.address)).join('; '),
    guarantorNameAddress: guarantor ? joinNameAddress(guarantor.name, guarantor.address) : '',
    loanAmount: formatAmount(loanAmountValue),
    loanAmountWords: wordsForAmount(loanAmountValue),
    specifiedPurpose: String(purpose || '').trim(),
    disbursementCount: disbursementCount == null ? null : String(disbursementCount),
    disbursementAmount: disbursementAmount == null ? null : formatAmount(disbursementAmount),
    tenureMonths: tenure == null ? null : `${formatDisplayNumber(tenure)} Months`,
    interestRate: interestRate == null ? null : formatRatePercent(interestRate),
    interestKind: interestKindFrom(loanBasic, unwrapList(interestRatesSource.data)),
    processingFee: processingFeeAmount(feesSource.data),
    penalCharge: penaltyDisplay || null,
    emiAmount: formatAmount(emi),
    emiDay: emiDay == null ? null : String(emiDay),
    paymentFrequency: paymentFrequency == null ? null : String(paymentFrequency),
    repaymentMode: repaymentMode == null ? null : String(repaymentMode),
    repayableOnDemand: null,
    hasPromissoryNote: null,
    hasCheques: chequeRows.length > 0,
    hasGuarantor: guarantorResult.state === 'available',
    propertyDescription: security.state === 'resolved' ? propertyDescription(security.rows) : '',
    borrower,
    coBorrowers,
    guarantor,
    cheques: kind === 'secured' ? [] : chequeRows,
  };
  missingFields.push('execution date', 'witness information', 'signature information', 'mortgage completion details');

  return buildBlockedResult(context, {
    kind,
    classification: applicability?.classification || null,
    fields,
    missingFields,
    conflicts,
    errors,
    prerequisites: {
      applicability: applicability ? { state: applicability.state, collateral: applicability.collateral } : { state: 'unresolved' },
      schedule: schedulePrerequisite,
      kfs: kfsPrerequisite,
      security,
    },
    sourceStates,
    lenderIdentity,
    branchDetails,
    guarantor: guarantorResult,
  });
}

export default buildLoanAgreementPayload;
