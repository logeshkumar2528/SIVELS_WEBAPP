import { ArrowLeft, ArrowRight, CheckCircle2, Download, Eye, FileCheck, FileText, RefreshCw, Share2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import backOfficeService from '../../../../../back_office/src/back-office/api/backOfficeService';
import { getStoredUser } from '../../../../../../Core/src/auth/session';
import { isFinalOperationsStatus } from '../../../../../../Core/src/utils/applicationWorkflowStatus';
import { usePermissions } from '../../../../../../Core/src/auth/permissions';
import { formatIndianAmount } from '../../../../../../Core/src/utils/amountHelper';
import approvalDocumentService, { resolveUploadedBy } from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import { buildApplicationRoute, buildOperationsRoute, getOperationsWorkflowRoute, ROUTES } from '../../../config/routeConfig';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import OperationsWorkflowSteps from '../../../components/OperationsWorkflowSteps';
import OperationsLayout from '../../../layouts/OperationsLayout';
import OperationsDocumentViewer from '../../../components/OperationsDocumentViewer';
import { formatTenureMonths } from '../../../components/operationsDisplayUtils';
import { mastersLookupService, resolveFrequencyPeriodMonths } from '../../../services/mastersLookupService';
import operationsFeesService from '../../../services/operationsFeesService';
import operationsAPRCalculationService from '../../../services/operationsAPRCalculationService';
import operationsLoanBasicDetailsService from '../../../services/operationsLoanBasicDetailsService';
import operationsRepaymentScheduleService, {
  getRepaymentScheduleApiErrorMessage,
} from '../../../services/operationsRepaymentScheduleService';
import operationsFurtherDisbursementService from '../../../services/operationsFurtherDisbursementService';
import {
  validateDisbursementBoundaryHistory,
} from '../../../components/FurtherDisbursement/DisbursementScheduleAccordion';
import ContinuousRepaymentSchedule, { aggregateScheduleTotals } from '../../../components/RepaymentSchedule/ContinuousRepaymentSchedule';
import { loadFurtherDisbursementEligibility } from '../../../components/FurtherDisbursement/furtherDisbursementEligibility';
import {
  mapFurtherDisbursementPreview,
  validateFurtherDisbursementPreview,
} from '../../../components/FurtherDisbursement/furtherDisbursementData';
import {
  buildCanonicalScheduleBasisRecord,
  getApprovedKfsScheduleFreshness,
  getFurtherDisbursementPreviewFreshness,
  getScheduleFreshness,
  markScheduleGenerated,
  getPersistedScheduleRevisionState,
} from '../../../services/operationsScheduleFreshness';
import {
  getKfsScheduleBindingState,
  validateInitialSubmissionReadiness,
} from '../../../services/operationsInitialSubmissionValidation';
import {
  buildRepaymentScheduleExportModel,
  generateRepaymentSchedulePdf,
  repaymentScheduleFileName,
} from '../../../services/repaymentScheduleExport';
import { getForeclosureApiErrorMessage } from '../../../services/operationsForeclosureService';
import {
  downloadForeclosureBoundPdf,
  generateAndSaveSoaPdf,
  getForeclosureBoundDocument,
  readBoundScheduleId,
  readBoundScheduleVersion,
  readDocumentId,
} from '../../../services/operationsForeclosureDocumentsService';
import { OPERATIONS_DOCUMENT_TYPES } from '../../../services/operationsApplicationService';
import {
  buildOperationsKfsData,
  resolveMakerStaffId,
} from './operationsKfsAdapter';
import {
  buildInitialKfsVerificationFingerprint,
  clearInitialKfsVerification,
  matchesInitialKfsVerification,
  persistInitialKfsVerification,
} from './operationsKfsVerification';
import KfsReport from '../../../../../../Core/src/features/approval-documents/components/KfsReport/KfsReport';
import OperationsSubmissionValidationModal from '../../../components/OperationsSubmissionValidationModal';
import { getManualRowsSignature, mapFeesResponse } from '../Fees/feesPayload';
import { buildLoanAgreementPayload, generateLoanAgreementPdf } from './loanAgreementData';
import './RepaymentSchedule.css';

const SUMMARY_FIELDS = [
  ['Schedule Principal', 'loanAmount', 'amount'],
  ['Interest Rate', 'interestRatePa', 'rate'],
  ['Tenure', 'tenureMonths', 'months'],
  ['Disbursement Date', 'disbursementDate', 'date'],
  ['EMI Due Day', 'emiDayOfMonth', 'number'],
  ['Day Count Basis', 'dayCountBasis', 'number'],
  ['Monthly EMI', 'monthlyEmi', 'amount'],
  ['First EMI Date', 'firstEmiDate', 'date'],
  ['Maturity Date', 'maturityDate', 'date'],
];

const BPI_FIELDS = [
  ['Allow BPI', 'allowBPI', 'boolean'],
  ['BPI Period End Date', 'bpiPeriodEndDate', 'date'],
  ['BPI Days', 'bpiDays', 'number'],
  ['Broken Period Interest', 'brokenPeriodInterest', 'amount'],
];

const COMPARISON_SCHEDULE_FIELDS = [
  ['loanAmount', 'amount'],
  ['interestRatePa', 'amount'],
  ['tenureMonths', 'amount'],
  ['disbursementDate', 'date'],
  ['emiDayOfMonth', 'amount'],
  ['dayCountBasis', 'amount'],
  ['allowBPI', 'boolean'],
  ['bpiPeriodEndDate', 'date'],
  ['bpiDays', 'amount'],
  ['brokenPeriodInterest', 'amount'],
  ['firstEmiDate', 'date'],
  ['monthlyEmi', 'amount'],
  ['maturityDate', 'date'],
  ['totalInterestOverTenure', 'amount'],
  ['totalInterestInclBpi', 'amount'],
];

const COMPARISON_DETAIL_FIELDS = [
  ['emiNo', 'amount'],
  ['emiDate', 'date'],
  ['daysInPeriod', 'amount'],
  ['openingBalance', 'amount'],
  ['emiAmount', 'amount'],
  ['interestAmount', 'amount'],
  ['principalAmount', 'amount'],
  ['closingBalance', 'amount'],
  ['isLastEmi', 'boolean'],
];

const ADJUSTMENT_TYPES = Object.freeze({
  INCREASE_EMI: 'INCREASE_EMI',
  INCREASE_TENURE: 'INCREASE_TENURE',
});

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    if (record[key] !== undefined) return record[key];
  }
  return null;
}

function firstRecord(value) {
  if (Array.isArray(value)) return value[0] || null;
  return value && typeof value === 'object' ? value : null;
}

function sameIdentifier(left, right) {
  if (left === undefined || left === null || right === undefined || right === null) return false;
  return String(left).trim() === String(right).trim();
}

function resolveOperationsUserId(profile) {
  const storedUser = getStoredUser(['MAKER', 'CHECKER']) || getStoredUser() || {};
  const value =
    profile?.operationsUserId
    || profile?.OperationsUserId
    || profile?.id
    || profile?.Id
    || storedUser.operationsUserId
    || storedUser.OperationsUserId
    || storedUser.legacyId
    || storedUser.LegacyId
    || storedUser.userId
    || storedUser.staffId;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function resolveApplicantSequence(application) {
  const raw = application?.applicantSequence
    ?? application?.ApplicantSequence
    ?? application?.selectedApplicantSequence
    ?? application?.SelectedApplicantSequence;
  if (raw === null || raw === undefined || String(raw).trim() === '') return 0;
  const value = Number(raw);
  return Number.isInteger(value) && value >= 0 ? value : null;
}

function readAprValue(record) {
  const value = readValue(record, 'apr', 'Apr', 'APR');
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function activePersistedEmiDetails(details) {
  if (!Array.isArray(details)) return [];
  return details.filter((detail) => readValue(detail, 'isActive', 'IsActive') === true);
}

function unwrapScheduleResponse(response) {
  const payload = response?.value ?? response?.data ?? response?.result ?? response;
  const schedule = payload?.schedule ?? payload?.Schedule ?? null;
  const details = payload?.details ?? payload?.Details ?? [];
  return {
    payload,
    schedule: schedule && typeof schedule === 'object' ? schedule : null,
    details: Array.isArray(details) ? details : null,
    rateChange: payload?.rateChange ?? payload?.RateChange ?? null,
  };
}

function extractDetailsResponse(response) {
  const payload = response?.value ?? response?.data ?? response?.result ?? response;
  if (Array.isArray(payload)) return payload;
  const details = payload?.details ?? payload?.Details;
  return Array.isArray(details) ? details : [];
}

function validateScheduleResponse(response, agentCustomerId, applicationProductDetailsId) {
  const normalized = unwrapScheduleResponse(response);
  if (!normalized.schedule || !Array.isArray(normalized.details)) {
    return { valid: false, error: 'The repayment schedule response is incomplete.' };
  }

  const returnedCustomerId = readValue(normalized.schedule, 'agentCustomerId', 'AgentCustomerId');
  const returnedProductId = readValue(
    normalized.schedule,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId'
  );
  if (!sameIdentifier(returnedCustomerId, agentCustomerId) || !sameIdentifier(returnedProductId, applicationProductDetailsId)) {
    return { valid: false, error: 'The repayment schedule does not match the selected application product.' };
  }

  const requiredDetailFields = [
    ['emiNo', 'EmiNo'],
    ['emiDate', 'EmiDate'],
    ['interestAmount', 'InterestAmount'],
    ['principalAmount', 'PrincipalAmount'],
    ['emiAmount', 'EmiAmount'],
    ['closingBalance', 'ClosingBalance'],
  ];
  if (normalized.details.some((detail) => (
    !detail
    || typeof detail !== 'object'
    || requiredDetailFields.some(([key, alternateKey]) => readValue(detail, key, alternateKey) === null)
  ))) {
    return { valid: false, error: 'The repayment schedule contains invalid installment details.' };
  }

  return { valid: true, value: normalized };
}

async function validateScheduleResponseWithDetails(response, agentCustomerId, applicationProductDetailsId) {
  const validated = validateScheduleResponse(response, agentCustomerId, applicationProductDetailsId);
  if (!validated.valid || validated.value.details.length > 0) return validated;

  const scheduleId = readValue(
    validated.value.schedule,
    'operationsRepaymentScheduleId',
    'OperationsRepaymentScheduleId',
    'repaymentScheduleId',
    'RepaymentScheduleId',
    'id'
  );
  if (scheduleId == null) return validated;

  try {
    const detailResponse = await operationsRepaymentScheduleService.getDetails(scheduleId);
    const details = extractDetailsResponse(detailResponse);
    if (!details.length) return validated;
    return { valid: true, value: { ...validated.value, details } };
  } catch {
    return validated;
  }
}

function scheduleRatePercent(schedule) {
  const rawRate = readValue(schedule, 'interestRatePa', 'InterestRatePa');
  if (rawRate === null || rawRate === undefined || String(rawRate).trim() === '') return null;
  const rate = Number(rawRate);
  return Number.isFinite(rate) ? rate * 100 : null;
}

function formatPercentValue(value) {
  if (value === null || value === undefined || String(value).trim() === '') return '—';
  const number = Number(value);
  return Number.isFinite(number) ? `${Number(number.toFixed(6))}%` : String(value);
}

function validDateInput(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
  const parsed = new Date(`${value}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return false;
  const [year, month, day] = String(value).split('-').map(Number);
  return parsed.getFullYear() === year && parsed.getMonth() + 1 === month && parsed.getDate() === day;
}

function validNumber(value, minimum = 0) {
  if (value === null || value === undefined || String(value).trim() === '') return false;
  const number = Number(value);
  return Number.isFinite(number) && number >= minimum;
}

function filterHistoricalPreviewBoundaries(boundaries, request) {
  if (!Array.isArray(boundaries)) return [];
  const proposedSequence = Number(readValue(
    request,
    'sequence',
    'Sequence',
    'disbursementSequence',
    'DisbursementSequence',
    'disbursementNumber',
    'DisbursementNumber',
  ));
  if (!Number.isInteger(proposedSequence) || proposedSequence <= 0) return boundaries;
  return boundaries.filter((boundary) => {
    const sequence = Number(readValue(boundary, 'sequence', 'Sequence', 'disbursementSequence', 'DisbursementSequence'));
    return !Number.isInteger(sequence) || sequence < proposedSequence;
  });
}

function getLoanBasicPrerequisiteError(record) {
  if (!record) return 'Saved Loan Basic Details are required before verifying or building a repayment schedule.';
  const scheduleMethodId = readValue(record, 'scheduleMethodId', 'ScheduleMethodId');
  const loanStartDate = readValue(record, 'loanStartDate', 'LoanStartDate');
  const firstDisbursement = readValue(record, 'firstDisbursementAmount', 'FirstDisbursementAmount');
  const totalDisbursements = readValue(record, 'totalDisbursements', 'TotalDisbursements');
  if (!validNumber(scheduleMethodId, 1)) return 'A saved Schedule Method is required before verifying or building the repayment schedule.';
  if (!loanStartDate || !validDateInput(String(loanStartDate).slice(0, 10))) return 'A saved Loan Start Date is required before verifying or building the repayment schedule.';
  if (!validNumber(firstDisbursement, 0)) return 'Saved first-disbursement information is required before verifying or building the repayment schedule.';
  if (!validNumber(totalDisbursements, 0)) return 'Saved total-disbursement information is required before verifying or building the repayment schedule.';
  return '';
}

function normalizeMethodCode(value) {
  return String(value || '').trim().toUpperCase().replace(/\s+/g, '');
}

function getRegenerationSafety(details, allowInitialMakerRegeneration = false) {
  const paymentFields = [
    'isPaid',
    'IsPaid',
    'paidAmount',
    'PaidAmount',
    'paymentStatus',
    'PaymentStatus',
    'paidDate',
    'PaidDate',
  ];
  if (!Array.isArray(details) || !details.length) {
    return allowInitialMakerRegeneration
      ? { status: 'clear', message: '' }
      : { status: 'unverified', message: 'Payment history could not be established from the saved schedule.' };
  }
  const exposesPaymentStatus = details.some((detail) => paymentFields.some((field) => (
    Object.prototype.hasOwnProperty.call(detail || {}, field)
  )));
  if (!exposesPaymentStatus) {
    return allowInitialMakerRegeneration
      ? { status: 'clear', message: '' }
      : { status: 'unverified', message: 'The repayment API does not expose payment history needed to safely rebuild an existing schedule.' };
  }
  const hasPaidInstallment = details.some((detail) => {
    const paid = readValue(detail, 'isPaid', 'IsPaid');
    const paidAmount = Number(readValue(detail, 'paidAmount', 'PaidAmount'));
    const status = String(readValue(detail, 'paymentStatus', 'PaymentStatus') || '').trim().toLowerCase();
    return paid === true || ['true', '1', 'yes', 'paid', 'partially paid'].includes(status)
      || (Number.isFinite(paidAmount) && paidAmount > 0);
  });
  return hasPaidInstallment
    ? { status: 'blocked', message: 'Regeneration is blocked because saved repayment payment history exists. Product/backend confirmation is required because Generate rebuilds the full schedule.' }
    : { status: 'clear', message: '' };
}

function isInitialMakerProcessingScope(application, profile, storedUser, makerStaffId) {
  const roleCode = String(
    readValue(profile, 'roleCode', 'RoleCode')
      || readValue(storedUser, 'roleCode', 'RoleCode')
      || ''
  ).trim().toUpperCase();
  const operationsStatus = String(readValue(application, 'operationsStatus', 'OperationsStatus') || '').trim().toUpperCase();
  if (roleCode && roleCode !== 'MAKER') return false;
  if (!['NEW', 'PENDING'].includes(operationsStatus) || !Number.isFinite(Number(makerStaffId)) || Number(makerStaffId) <= 0) {
    return false;
  }
  if (operationsStatus === 'NEW') return true;

  const assignedMakerStaffId = readValue(application, 'assignedMakerStaffId', 'AssignedMakerStaffId');
  return assignedMakerStaffId != null && sameIdentifier(assignedMakerStaffId, makerStaffId);
}

function isActivatedLoan(application) {
  return isFinalOperationsStatus(readValue(application, 'operationsStatus', 'OperationsStatus'));
}

function formatAmount(value) {
  if (value === null || value === undefined || String(value).trim() === '') return '—';
  const formatted = formatIndianAmount(value, true, 6);
  return formatted ? `₹${formatted}` : '—';
}

function formatNumber(value) {
  if (value === null || value === undefined || String(value).trim() === '') return '—';
  const number = Number(value);
  return Number.isFinite(number) ? number.toLocaleString('en-IN', { maximumFractionDigits: 6 }) : String(value);
}

function formatRate(value) {
  if (value === null || value === undefined || String(value).trim() === '') return '—';
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  const percentage = number * 100;
  return `${Number(percentage.toFixed(6))}%`;
}

function formatBoolean(value) {
  if (value === null || value === undefined) return '—';
  if (typeof value === 'string') return ['true', '1', 'yes'].includes(value.trim().toLowerCase()) ? 'Yes' : 'No';
  return value ? 'Yes' : 'No';
}

function isTrueFlag(value) {
  return value === true || ['true', '1', 'yes'].includes(String(value || '').trim().toLowerCase());
}

function previewInstallmentLabel(periodMonths) {
  if (periodMonths === 1) return 'Monthly EMI';
  if (periodMonths === 3) return 'Quarterly Installment';
  if (periodMonths === 6) return 'Half-Yearly Installment';
  if (periodMonths === 12) return 'Yearly Installment';
  return 'Installment Amount';
}

function previewRowStatus(row) {
  const paid = isTrueFlag(readValue(row, 'isPaid', 'IsPaid'))
    || Number(readValue(row, 'paidAmount', 'PaidAmount')) > 0
    || ['paid', 'partial', 'partially paid'].includes(String(readValue(row, 'paymentStatus', 'PaymentStatus') || '').trim().toLowerCase());
  const frozen = isTrueFlag(readValue(row, 'isFrozen', 'IsFrozen', 'frozen', 'Frozen'));
  if (paid && frozen) return 'Paid / Frozen';
  if (paid) return 'Paid';
  if (frozen) return 'Frozen';
  return '—';
}

function formatScheduleDate(value) {
  if (value === null || value === undefined || String(value).trim() === '') return '—';
  const text = String(value).trim();
  const datePart = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const date = datePart
    ? new Date(Number(datePart[1]), Number(datePart[2]) - 1, Number(datePart[3]))
    : new Date(text);
  if (Number.isNaN(date.getTime())) return '—';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${String(date.getDate()).padStart(2, '0')}-${months[date.getMonth()]}-${String(date.getFullYear()).slice(-2)}`;
}

function normalizeComparableValue(value, type) {
  if (type === 'date') {
    if (value === null || value === undefined || String(value).trim() === '') return null;
    const match = String(value).trim().match(/^(\d{4}-\d{2}-\d{2})/);
    return match ? match[1] : String(value).trim();
  }
  if (type === 'boolean') {
    if (value === null || value === undefined) return null;
    if (typeof value === 'string') return ['true', '1', 'yes'].includes(value.trim().toLowerCase());
    return Boolean(value);
  }
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : String(value).trim();
}

function comparableSchedule(value) {
  const schedule = value?.schedule || {};
  const details = value?.details || [];
  const normalizedSchedule = {};
  COMPARISON_SCHEDULE_FIELDS.forEach(([field, type]) => {
    normalizedSchedule[field] = normalizeComparableValue(readValue(schedule, field, field[0].toUpperCase() + field.slice(1)), type);
  });
  return {
    schedule: normalizedSchedule,
    details: details.map((detail) => {
      const normalizedDetail = {};
      COMPARISON_DETAIL_FIELDS.forEach(([field, type]) => {
        normalizedDetail[field] = normalizeComparableValue(readValue(detail, field, field[0].toUpperCase() + field.slice(1)), type);
      });
      return normalizedDetail;
    }),
  };
}

function SummaryField({ label, value, type }) {
  const display = type === 'amount'
    ? formatAmount(value)
    : type === 'rate'
      ? formatRate(value)
      : type === 'percent'
        ? formatPercentValue(value)
      : type === 'date'
        ? formatScheduleDate(value)
        : type === 'boolean'
          ? formatBoolean(value)
          : type === 'months'
            ? formatTenureMonths(value)
          : formatNumber(value);
  return (
    <div className="operations-repayment-summary-field">
      <span>{label}</span>
      <strong>{display}</strong>
    </div>
  );
}

export function InitialRepaymentSchedule({ requestMode = false } = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    applicationId,
    application,
    profile,
    profileLoading,
    profileError,
    makerCanEdit,
    checkerCanEdit,
    roleCode,
    workflowStatus,
    operationsStatus,
    requestId: furtherDisbursementRequestId,
  } = useOperationsApplication();
  const { can: hasPermission } = usePermissions();
  const workflowRoute = (route) => getOperationsWorkflowRoute(route, roleCode);
  const buildContextRoute = (route) => location.search
    ? `${workflowRoute(route)}${location.search}`
    : buildApplicationRoute(workflowRoute(route), applicationId);
  const isCheckerMode = roleCode === 'CHECKER';
  const [checkerEditMode, setCheckerEditMode] = useState(false);
  const checkerEditAllowed = isCheckerMode && checkerCanEdit;
  const [ids, setIds] = useState({ agentCustomerId: null, applicationProductDetailsId: null, operationsUserId: null });
  const [savedState, setSavedState] = useState({ status: 'idle', schedule: null, details: [], rateChange: null, error: '' });
  const [boundaryState, setBoundaryState] = useState({ status: 'idle', items: [], error: '' });
  const [requestPreviewState, setRequestPreviewState] = useState({ status: 'idle', value: null, error: '' });
  const [loanBasicState, setLoanBasicState] = useState({ status: 'idle', record: null, error: '' });
  const [scheduleMethodState, setScheduleMethodState] = useState({ status: 'idle', options: [], error: '' });
  const [frequencyState, setFrequencyState] = useState({ status: 'idle', options: [], error: '' });
  const [freshnessState, setFreshnessState] = useState({ status: 'unverified', message: '' });
  const [verifyState, setVerifyState] = useState({ status: 'idle', message: '' });
  const [buildState, setBuildState] = useState({ status: 'idle', message: '' });
  const [revisionState, setRevisionState] = useState({ status: 'idle', message: '', rateChange: null });
  const [revisionModalOpen, setRevisionModalOpen] = useState(false);
  const [revisionForm, setRevisionForm] = useState({
    newInterestRatePercent: '',
    effectiveFromDate: '',
    adjustmentType: ADJUSTMENT_TYPES.INCREASE_EMI,
    remarks: '',
  });
  const [historyState, setHistoryState] = useState({ status: 'idle', items: [], error: '' });
  const [historyReloadKey, setHistoryReloadKey] = useState(0);
  const [refreshState, setRefreshState] = useState({ scheduleError: '', loanBasicError: '' });
  const [kfsState, setKfsState] = useState({
    status: 'idle',
    decision: null,
    fees: null,
    existingDocument: null,
    feesSignature: null,
    error: '',
    kfsFreshnessInvalidated: false,
  });
  const [kfsRefreshState, setKfsRefreshState] = useState({
    status: 'idle',
    value: null,
    request: null,
    scheduleVerified: false,
    message: '',
    error: '',
  });
  const [aprState, setAprState] = useState({ status: 'idle', value: null, error: '' });
  const [scheduleVerifiedForKfs, setScheduleVerifiedForKfs] = useState(false);
  const scheduleVerificationRef = useRef({ fingerprint: null });
  const [kfsModalOpen, setKfsModalOpen] = useState(false);
  const [kfsViewerOpen, setKfsViewerOpen] = useState(false);
  const [exportState, setExportState] = useState({ status: 'idle', error: '', action: '' });
  const [soaState, setSoaState] = useState({ status: 'idle', error: '', action: '' });
  const [soaViewerOpen, setSoaViewerOpen] = useState(false);
  const [soaPreviewUrl, setSoaPreviewUrl] = useState('');
  const [soaPreviewFileName, setSoaPreviewFileName] = useState('Statement_Of_Account.pdf');
  const [agreementState, setAgreementState] = useState({ status: 'idle', error: '', kind: '' });
  const [agreementViewerOpen, setAgreementViewerOpen] = useState(false);
  const [agreementPreviewUrl, setAgreementPreviewUrl] = useState('');
  const [agreementPreviewFileName, setAgreementPreviewFileName] = useState('Loan_Agreement.pdf');
  const agreementInFlightRef = useRef(false);
  const [soaSavedDocumentId, setSoaSavedDocumentId] = useState(null);
  const [soaDocumentBinding, setSoaDocumentBinding] = useState({ status: 'unknown', scheduleId: null, scheduleVersion: null });
  const [submissionValidationError, setSubmissionValidationError] = useState(null);
  const [submissionValidationState, setSubmissionValidationState] = useState('idle');
  const exportInFlightRef = useRef(false);
  const soaInFlightRef = useRef(false);
  const submissionValidationInFlightRef = useRef(false);
  const [reloadKey, setReloadKey] = useState(0);
  const requestSequenceRef = useRef(0);
  const historySequenceRef = useRef(0);
  const kfsRequestSequenceRef = useRef(0);
  const aprRequestRef = useRef(false);
  const revisionSubmittingRef = useRef(false);
  const scheduleActionRef = useRef(null);

  const agentCustomerId = application?.agentCustomerId || applicationId;
  const contextProductId = application?.applicationProductDetailsId || application?.ApplicationProductDetailsId || null;
  const operationsUserId = resolveOperationsUserId(profile);
  const storedUser = getStoredUser(['MAKER', 'CHECKER']) || {};
  const makerStaffId = resolveMakerStaffId(profile, storedUser);
  const boundaryHistoryEnabled = requestMode || isActivatedLoan(application);

  const clearScheduleVerification = ({ clearPersisted = true } = {}) => {
    scheduleVerificationRef.current = { fingerprint: null };
    if (clearPersisted) {
      clearInitialKfsVerification(
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId,
      );
    }
    setScheduleVerifiedForKfs(false);
  };

  const rememberScheduleVerification = ({
    schedule,
    loanBasic,
    feesSignature,
    verificationAgentCustomerId,
    verificationProductId,
  }) => {
    const fingerprint = buildInitialKfsVerificationFingerprint({
        agentCustomerId: verificationAgentCustomerId,
        applicationProductDetailsId: verificationProductId,
        schedule,
        loanBasic,
        scheduleMethods: scheduleMethodState.options,
        feesSignature,
      });
    scheduleVerificationRef.current = { fingerprint };
    persistInitialKfsVerification(verificationAgentCustomerId, verificationProductId, fingerprint);
    setScheduleVerifiedForKfs(true);
  };

  const loadApprovedKfsVerification = useCallback(async ({ requireRefresh = false, document = null } = {}) => {
    const productId = ids.applicationProductDetailsId || contextProductId;
    if (!agentCustomerId || !productId) throw new Error('Application identity is unavailable for KFS verification.');

    const refreshStatus = await operationsFurtherDisbursementService.getKfsRefreshStatus(agentCustomerId, productId);
    if (!refreshStatus) throw new Error('No approved Further Disbursement KFS refresh status is available.');

    const requestId = readValue(
      refreshStatus,
      'operationsFurtherDisbursementRequestId',
      'OperationsFurtherDisbursementRequestId',
      'requestId',
      'RequestId',
    );
    if (requestId == null) throw new Error('The KFS refresh status does not identify the approved Further Disbursement request.');

    const [scheduleResponse, requestResponse] = await Promise.all([
      operationsRepaymentScheduleService.getByCustomer(agentCustomerId, productId),
      operationsFurtherDisbursementService.getRequestById(requestId),
    ]);
    const validatedSchedule = await validateScheduleResponseWithDetails(
      scheduleResponse,
      agentCustomerId,
      productId,
    );
    if (!validatedSchedule.valid) throw new Error(validatedSchedule.error);

    const freshness = getApprovedKfsScheduleFreshness({
      status: refreshStatus,
      schedule: validatedSchedule.value.schedule,
      document,
    });
    if (!freshness.scheduleMatches) throw new Error(freshness.message);

    const requestStatus = String(readValue(requestResponse, 'requestStatus', 'RequestStatus', 'status', 'Status') || '')
      .trim()
      .toUpperCase();
    if (requestStatus !== 'APPROVED') {
      throw new Error('KFS regeneration is allowed only after the Further Disbursement request is approved.');
    }

    const originalLoanStatus = String(readValue(application, 'operationsStatus', 'OperationsStatus') || '')
      .trim()
      .toUpperCase();
    if (!isFinalOperationsStatus(originalLoanStatus)) {
      throw new Error('The original loan is not in the final Operations stage.');
    }

    if (requireRefresh && readValue(refreshStatus, 'kfsRequiresRefresh', 'KfsRequiresRefresh') !== true) {
      throw new Error('The saved KFS is no longer marked for refresh. Reload the current KFS status before continuing.');
    }

    return {
      refreshStatus,
      request: requestResponse,
      schedule: validatedSchedule.value,
      freshness,
    };
  }, [agentCustomerId, application, contextProductId, ids.applicationProductDetailsId]);

  const loadHistory = useCallback(async (customerId, productId) => {
    const historyRequestId = ++historySequenceRef.current;
    if (!customerId || !productId) {
      setHistoryState({ status: 'idle', items: [], error: '' });
      return;
    }

    setHistoryState({ status: 'loading', items: [], error: '' });
    try {
      const items = await operationsRepaymentScheduleService.getInterestRateChangesByCustomer(customerId, productId);
      if (historyRequestId !== historySequenceRef.current) return;
      setHistoryState({ status: items.length ? 'ready' : 'empty', items, error: '' });
    } catch (error) {
      if (historyRequestId !== historySequenceRef.current) return;
      setHistoryState({
        status: 'error',
        items: [],
        error: getRepaymentScheduleApiErrorMessage(error, 'Unable to load interest rate revision history.'),
      });
    }
  }, []);

  useEffect(() => {
    const requestId = ++requestSequenceRef.current;
    let active = true;

    if (profileLoading) {
      setSavedState((current) => ({ ...current, status: 'loading', error: '' }));
      return () => { active = false; };
    }

    const loadSavedSchedule = async () => {
      setSavedState({ status: 'loading', schedule: null, details: [], rateChange: null, error: '' });
      setBoundaryState({ status: boundaryHistoryEnabled ? 'loading' : 'idle', items: [], error: '' });
      setRequestPreviewState({ status: requestMode ? 'loading' : 'idle', value: null, error: '' });
      setLoanBasicState({ status: 'loading', record: null, error: '' });
      setScheduleMethodState({ status: 'loading', options: [], error: '' });
      setFrequencyState({ status: 'loading', options: [], error: '' });
      setCheckerEditMode(false);
      setVerifyState({ status: 'idle', message: '' });
      setBuildState({ status: 'idle', message: '' });
      setFreshnessState({ status: 'unverified', message: '' });
      clearScheduleVerification({ clearPersisted: false });
      setKfsState({
        status: 'idle',
        decision: null,
        fees: null,
        existingDocument: null,
        feesSignature: null,
        error: '',
        kfsFreshnessInvalidated: false,
      });
      setKfsRefreshState({
        status: 'idle',
        value: null,
        request: null,
        scheduleVerified: false,
        message: '',
        error: '',
      });
      setAprState({ status: 'idle', value: null, error: '' });

      try {
        if (profileError) throw new Error(profileError);
        if (!agentCustomerId) throw new Error('The selected application does not have a valid customer identifier.');
        if (!operationsUserId) throw new Error('Unable to resolve the authenticated Operations Staff ID.');

        let productId = contextProductId;
        if (!productId) {
          const productResponse = await backOfficeService.getApplicationProductDetailsByCustomer(agentCustomerId);
          const product = firstRecord(productResponse);
          const returnedCustomerId = readValue(product, 'agentCustomerId', 'AgentCustomerId');
          productId = readValue(product, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
          if (!sameIdentifier(returnedCustomerId, agentCustomerId) || !productId) {
            throw new Error('The application product could not be validated for the selected customer.');
          }
        }

        if (!active || requestId !== requestSequenceRef.current) return;
        setIds({ agentCustomerId, applicationProductDetailsId: productId, operationsUserId });

        if (requestMode && furtherDisbursementRequestId) {
          const [previewResult, approvedScheduleResult, approvedLoanBasicResult, methodResult, frequencyResult, boundaryResult] = await Promise.allSettled([
            operationsFurtherDisbursementService.getRequestPreview(furtherDisbursementRequestId),
            operationsRepaymentScheduleService.getByCustomer(agentCustomerId, productId),
            operationsLoanBasicDetailsService.getByCustomer(agentCustomerId, productId),
            mastersLookupService.getScheduleMethods(),
            mastersLookupService.getFrequencies(),
            boundaryHistoryEnabled
              ? operationsFurtherDisbursementService.getBoundaries(agentCustomerId, productId)
              : Promise.resolve([]),
          ]);
          if (!active || requestId !== requestSequenceRef.current) return;
          const methodOptions = methodResult.status === 'fulfilled' ? methodResult.value || [] : [];
          const frequencyOptions = frequencyResult.status === 'fulfilled' ? frequencyResult.value || [] : [];
          setScheduleMethodState({ status: methodResult.status === 'fulfilled' ? 'ready' : 'error', options: methodOptions, error: methodResult.status === 'fulfilled' ? '' : 'Schedule Method master data could not be loaded.' });
          setFrequencyState({ status: frequencyResult.status === 'fulfilled' ? 'ready' : 'error', options: frequencyOptions, error: frequencyResult.status === 'fulfilled' ? '' : 'Payment Frequency master data could not be loaded.' });

          const approvedLoanBasic = approvedLoanBasicResult.status === 'fulfilled' ? approvedLoanBasicResult.value : null;
          setLoanBasicState({
            status: approvedLoanBasicResult.status === 'fulfilled' && approvedLoanBasic ? 'ready' : approvedLoanBasicResult.status === 'rejected' ? 'error' : 'empty',
            record: approvedLoanBasic || null,
            error: approvedLoanBasicResult.status === 'rejected'
              ? getRepaymentScheduleApiErrorMessage(approvedLoanBasicResult.reason, 'Unable to load saved Loan Basic Details.')
              : '',
          });

          let approvedValue = null;
          let validatedApproved = { valid: false, error: 'No approved baseline schedule is available.' };
          if (approvedScheduleResult.status === 'fulfilled' && approvedScheduleResult.value != null) {
            validatedApproved = await validateScheduleResponseWithDetails(
              approvedScheduleResult.value,
              agentCustomerId,
              productId,
            );
            if (validatedApproved.valid) approvedValue = validatedApproved.value;
          }
          if (approvedValue) {
            setSavedState({ status: 'ready', schedule: approvedValue.schedule, details: approvedValue.details, rateChange: approvedValue.rateChange, error: '' });
          } else {
            setSavedState({
              status: 'error',
              schedule: null,
              details: [],
              error: validatedApproved.error,
            });
          }

          const previewResponse = previewResult.status === 'fulfilled' ? previewResult.value : null;
          const validatedPreview = previewResult.status === 'fulfilled'
            ? validateFurtherDisbursementPreview(previewResponse, {
              agentCustomerId,
              applicationProductDetailsId: productId,
              requestId: furtherDisbursementRequestId,
            })
            : { valid: false, error: getRepaymentScheduleApiErrorMessage(previewResult.reason, 'Unable to load the stored request preview.') };
          if (validatedPreview.valid) {
            const mappedPreview = mapFurtherDisbursementPreview(validatedPreview.value);
            setRequestPreviewState({ status: 'ready', value: mappedPreview, error: '' });
            if (!boundaryHistoryEnabled) {
              setBoundaryState({ status: 'idle', items: [], error: '' });
            } else if (boundaryResult.status === 'rejected') {
              setBoundaryState({
                status: 'error',
                items: [],
                error: getRepaymentScheduleApiErrorMessage(boundaryResult.reason, 'Approved disbursement history is unavailable for this preview.'),
              });
            } else if (!approvedValue) {
              setBoundaryState({
                status: 'error',
                items: [],
                error: 'Approved disbursement history could not be validated because the baseline schedule is unavailable.',
              });
            } else {
              const boundaryValidation = validateDisbursementBoundaryHistory(
                boundaryResult.value,
                { schedule: approvedValue.schedule, details: approvedValue.details },
                { agentCustomerId, applicationProductDetailsId: productId },
              );
              if (boundaryValidation.valid) {
                setBoundaryState({
                  status: 'ready',
                  items: filterHistoricalPreviewBoundaries(boundaryResult.value, mappedPreview.request),
                  error: '',
                });
              } else if (Array.isArray(boundaryResult.value) && boundaryResult.value.length) {
                setBoundaryState({ status: 'error', items: [], error: boundaryValidation.error });
              } else {
                setBoundaryState({ status: 'empty', items: [], error: '' });
              }
            }
            const approvedBasis = approvedValue
              ? buildCanonicalScheduleBasisRecord({ ...approvedLoanBasic, ...approvedValue.schedule }, methodOptions)
              : null;
            const previewFreshness = getFurtherDisbursementPreviewFreshness({
              request: mappedPreview.request,
              preview: mappedPreview.preview,
              requestId: furtherDisbursementRequestId,
              agentCustomerId,
              applicationProductDetailsId: productId,
              approvedBasis,
            });
            setFreshnessState({ status: previewFreshness.status, message: previewFreshness.message });
          } else {
            if (boundaryHistoryEnabled && boundaryResult.status === 'rejected') {
              setBoundaryState({ status: 'error', items: [], error: getRepaymentScheduleApiErrorMessage(boundaryResult.reason, 'Approved disbursement history is unavailable for this preview.') });
            } else if (boundaryHistoryEnabled && !approvedValue) {
              setBoundaryState({ status: 'error', items: [], error: 'Approved disbursement history could not be validated because the baseline schedule is unavailable.' });
            } else if (boundaryHistoryEnabled && approvedValue) {
              const boundaryValidation = validateDisbursementBoundaryHistory(
                boundaryResult.value,
                { schedule: approvedValue.schedule, details: approvedValue.details },
                { agentCustomerId, applicationProductDetailsId: productId },
              );
              if (boundaryValidation.valid) {
                setBoundaryState({ status: 'ready', items: boundaryResult.value, error: '' });
              } else if (Array.isArray(boundaryResult.value) && boundaryResult.value.length) {
                setBoundaryState({ status: 'error', items: [], error: boundaryValidation.error });
              } else {
                setBoundaryState({ status: 'empty', items: [], error: '' });
              }
            }
            setRequestPreviewState({ status: 'error', value: null, error: validatedPreview.error });
            setFreshnessState({ status: 'unverified', message: 'No valid request preview is available. Build the request preview before continuing.' });
          }
          return;
        }

        const [responseResult, basicResult, methodResult, frequencyResult, boundaryResult] = await Promise.allSettled([
          operationsRepaymentScheduleService.getByCustomer(agentCustomerId, productId),
          operationsLoanBasicDetailsService.getByCustomer(agentCustomerId, productId),
          mastersLookupService.getScheduleMethods(),
          mastersLookupService.getFrequencies(),
          boundaryHistoryEnabled
            ? operationsFurtherDisbursementService.getBoundaries(agentCustomerId, productId)
            : Promise.resolve([]),
        ]);
        if (!active || requestId !== requestSequenceRef.current) return;

        if (basicResult.status === 'fulfilled' && basicResult.value) {
          setLoanBasicState({ status: 'ready', record: basicResult.value, error: '' });
        } else if (basicResult.status === 'rejected') {
          setLoanBasicState({ status: 'error', record: null, error: getRepaymentScheduleApiErrorMessage(basicResult.reason, 'Unable to load saved Loan Basic Details.') });
        } else {
          setLoanBasicState({ status: 'empty', record: null, error: '' });
        }

        if (methodResult.status === 'fulfilled') {
          setScheduleMethodState({ status: 'ready', options: methodResult.value || [], error: '' });
        } else {
          setScheduleMethodState({ status: 'error', options: [], error: 'Schedule Method master data could not be loaded.' });
        }
        if (frequencyResult.status === 'fulfilled') {
          setFrequencyState({ status: 'ready', options: frequencyResult.value || [], error: '' });
        } else {
          setFrequencyState({ status: 'error', options: [], error: 'Payment Frequency master data could not be loaded.' });
        }

        if (responseResult.status === 'rejected') throw responseResult.reason;
        const response = responseResult.value;

        if (response == null) {
          setSavedState({ status: 'empty', schedule: null, details: [], rateChange: null, error: '' });
          setBoundaryState({ status: boundaryHistoryEnabled ? 'empty' : 'idle', items: [], error: '' });
          return;
        }

        const validated = await validateScheduleResponseWithDetails(response, agentCustomerId, productId);
        if (!validated.valid) throw new Error(validated.error);
        if (!active || requestId !== requestSequenceRef.current) return;
        setSavedState({ status: 'ready', schedule: validated.value.schedule, details: validated.value.details, rateChange: validated.value.rateChange, error: '' });

        if (!boundaryHistoryEnabled) {
          setBoundaryState({ status: 'idle', items: [], error: '' });
        } else if (boundaryResult.status === 'rejected') {
          setBoundaryState({
            status: 'error',
            items: [],
            error: getRepaymentScheduleApiErrorMessage(boundaryResult.reason, 'Further-disbursement history is temporarily unavailable.'),
          });
        } else {
          const boundaryValidation = validateDisbursementBoundaryHistory(
            boundaryResult.value,
            { schedule: validated.value.schedule, details: validated.value.details },
            { agentCustomerId, applicationProductDetailsId: productId },
          );
          if (boundaryValidation.valid) {
            setBoundaryState({ status: 'ready', items: boundaryResult.value, error: '' });
          } else if (Array.isArray(boundaryResult.value) && boundaryResult.value.length) {
            setBoundaryState({ status: 'error', items: [], error: boundaryValidation.error });
          } else {
            setBoundaryState({ status: 'empty', items: [], error: '' });
          }
        }
         clearScheduleVerification();
        setKfsState((current) => ({ ...current, kfsFreshnessInvalidated: true }));
        const basicRecord = basicResult.status === 'fulfilled' ? basicResult.value : null;
        const freshness = getScheduleFreshness(
          agentCustomerId,
          productId,
          buildCanonicalScheduleBasisRecord(
            { ...basicRecord, ...validated.value.schedule },
            methodResult.status === 'fulfilled' ? methodResult.value : [],
          ),
        );
        setFreshnessState({ status: freshness.status, message: '' });
      } catch (error) {
        if (!active || requestId !== requestSequenceRef.current) return;
        setLoanBasicState((current) => current.status === 'ready' || current.status === 'empty'
          ? current
          : { status: 'error', record: null, error: getRepaymentScheduleApiErrorMessage(error, 'Unable to load saved Loan Basic Details.') });
        setSavedState((current) => ({
          status: 'error',
          schedule: current.schedule,
          details: current.details,
          error: getRepaymentScheduleApiErrorMessage(error, 'Unable to load the repayment schedule.'),
        }));
        setBoundaryState((current) => current.status === 'loading'
          ? { status: 'error', items: [], error: 'Further-disbursement history is temporarily unavailable.' }
          : current);
      }
    };

    loadSavedSchedule();
    return () => { active = false; };
  }, [agentCustomerId, application, boundaryHistoryEnabled, contextProductId, furtherDisbursementRequestId, operationsUserId, profileError, profileLoading, reloadKey, requestMode]);

  useEffect(() => {
    if (requestMode) {
      return undefined;
    }
    const productId = ids.applicationProductDetailsId || contextProductId;
    loadHistory(agentCustomerId, productId);
  }, [agentCustomerId, contextProductId, historyReloadKey, ids.applicationProductDetailsId, loadHistory, requestMode]);

  useEffect(() => {
    if (requestMode) {
      setKfsState((current) => ({ ...current, status: 'idle', error: '' }));
      return undefined;
    }
    const productId = ids.applicationProductDetailsId || contextProductId;
    if (savedState.status !== 'ready' || !agentCustomerId || !productId) {
      setKfsState((current) => ({ ...current, status: 'idle', error: '' }));
      return undefined;
    }

    const requestId = ++kfsRequestSequenceRef.current;
    let active = true;
    setKfsState((current) => ({ ...current, status: 'loading', error: '' }));

    const loadKfsDependencies = async () => {
      const activatedLoan = isActivatedLoan(application);
      const [decisionResult, feesResult, documentResult, refreshStatusResult] = await Promise.allSettled([
        approvalDocumentService.getLatestCreditDecision(agentCustomerId),
        operationsFeesService.getByCustomer(agentCustomerId, productId),
        approvalDocumentService.getApplicationDocument(productId, 'KFS'),
        activatedLoan
          ? operationsFurtherDisbursementService.getKfsRefreshStatus(agentCustomerId, productId)
          : Promise.resolve(null),
      ]);

      if (!active || requestId !== kfsRequestSequenceRef.current) return;

      const errors = [];
      if (decisionResult.status === 'rejected') errors.push('Unable to load the latest approved credit decision.');
      if (feesResult.status === 'rejected') errors.push('Unable to load saved Operations Fees.');
      if (documentResult.status === 'rejected') errors.push('Unable to verify whether a saved KFS exists.');
      if (refreshStatusResult.status === 'rejected') errors.push('Unable to verify the approved schedule and KFS refresh status.');

      const normalizedFees = feesResult.status === 'fulfilled' && feesResult.value
        ? mapFeesResponse(feesResult.value)
        : null;
      const feesSignature = normalizedFees
        ? getManualRowsSignature(normalizedFees.lines)
        : null;
      const refreshStatus = refreshStatusResult.status === 'fulfilled' ? refreshStatusResult.value : null;
      const document = documentResult.status === 'fulfilled' ? documentResult.value : null;
      const refreshRequestId = readValue(
        refreshStatus,
        'operationsFurtherDisbursementRequestId',
        'OperationsFurtherDisbursementRequestId',
        'requestId',
        'RequestId',
      );
      let approvedRequest = null;
      let approvedKfsFreshness = null;
      if (activatedLoan && refreshStatus && refreshRequestId != null) {
        try {
          approvedRequest = await operationsFurtherDisbursementService.getRequestById(refreshRequestId);
          approvedKfsFreshness = getApprovedKfsScheduleFreshness({
            status: refreshStatus,
            schedule: savedState.schedule,
            document,
          });
        } catch (error) {
          errors.push(getRepaymentScheduleApiErrorMessage(error, 'Unable to verify the approved Further Disbursement request.'));
        }
      }
      if (!active || requestId !== kfsRequestSequenceRef.current) return;
      const approvedRequestStatus = String(readValue(approvedRequest, 'requestStatus', 'RequestStatus', 'status', 'Status') || '')
        .trim()
        .toUpperCase();
      const approvedRequestVerified = approvedRequestStatus === 'APPROVED';
      const approvedScheduleVerified = Boolean(approvedRequestVerified && approvedKfsFreshness?.scheduleMatches);
      const postApprovalKfs = Boolean(activatedLoan && refreshStatus && refreshRequestId != null);
      const initialKfsBinding = !postApprovalKfs && document
        ? getKfsScheduleBindingState(document, savedState.schedule)
        : null;

      setKfsState((current) => ({
        ...current,
        status: errors.length ? 'error' : 'ready',
        decision: decisionResult.status === 'fulfilled' ? decisionResult.value : null,
        fees: feesResult.status === 'fulfilled' ? feesResult.value : null,
        feesSignature,
        existingDocument: document,
        kfsFreshnessInvalidated: postApprovalKfs
          ? readValue(refreshStatus, 'kfsRequiresRefresh', 'KfsRequiresRefresh') === true
            || !approvedKfsFreshness?.scheduleMatches
          : Boolean(document && initialKfsBinding?.status !== 'fresh'),
        error: errors.join(' '),
      }));

      setKfsRefreshState({
        status: postApprovalKfs ? (errors.length ? 'error' : 'ready') : 'idle',
        value: postApprovalKfs ? refreshStatus : null,
        request: postApprovalKfs ? approvedRequest : null,
        scheduleVerified: approvedScheduleVerified,
        message: approvedKfsFreshness?.message || '',
        error: errors.join(' '),
      });
      const initialVerificationStillValid = !postApprovalKfs && matchesInitialKfsVerification(
        scheduleVerificationRef.current,
        {
          agentCustomerId,
          applicationProductDetailsId: productId,
          schedule: savedState.schedule,
          loanBasic: loanBasicState.record,
          scheduleMethods: scheduleMethodState.options,
          feesSignature,
        },
      );
      setScheduleVerifiedForKfs(postApprovalKfs ? approvedScheduleVerified : initialVerificationStillValid);

      if (postApprovalKfs && approvedScheduleVerified) {
        setFreshnessState({
          status: 'fresh',
          message: approvedKfsFreshness?.status === 'fresh'
            ? 'The approved active repayment schedule and KFS document are current.'
            : 'The approved active repayment schedule is verified. KFS refresh is required.',
        });
      } else if (postApprovalKfs) {
        setFreshnessState({
          status: approvedKfsFreshness?.status === 'stale' ? 'stale' : 'unverified',
          message: approvedKfsFreshness?.message || 'The approved active schedule could not be verified.',
        });
      } else {
        const persistedRevision = getPersistedScheduleRevisionState({
          schedule: savedState.schedule,
          rateChange: savedState.rateChange,
          history: historyState.items,
          historyStatus: historyState.status,
        });
        if (persistedRevision.status === 'revised') {
          setFreshnessState({ status: 'fresh', message: 'The persisted revised schedule is authoritative and will not be rebuilt from the original loan basis.' });
        } else {
          const freshness = getScheduleFreshness(
            agentCustomerId,
            productId,
            buildCanonicalScheduleBasisRecord(
              { ...loanBasicState.record, ...savedState.schedule },
              scheduleMethodState.options,
              feesSignature,
            ),
          );
          setFreshnessState({ status: freshness.status, message: '' });
        }
      }
    };

    loadKfsDependencies();
    return () => {
      active = false;
    };
  }, [agentCustomerId, application, contextProductId, historyState.items, historyState.status, ids.applicationProductDetailsId, loanBasicState.record, makerStaffId, requestMode, savedState.rateChange, savedState.schedule, savedState.status, scheduleMethodState.options]);

  useEffect(() => {
    if (savedState.status !== 'ready') return;
    if (freshnessState.status !== 'fresh') {
      clearScheduleVerification();
      setKfsState((current) => ({ ...current, kfsFreshnessInvalidated: true }));
    }
  }, [freshnessState.status, savedState.status]);

  const savedLoanBasic = loanBasicState.record;
  const loanBasicPrerequisiteError = loanBasicState.status === 'ready'
    ? getLoanBasicPrerequisiteError(savedLoanBasic)
    : loanBasicState.status === 'error'
      ? loanBasicState.error
      : loanBasicState.status === 'empty'
        ? 'Saved Loan Basic Details are required before verifying or building a repayment schedule.'
        : 'Loading saved Loan Basic Details…';
  const savedScheduleMethodId = readValue(savedLoanBasic, 'scheduleMethodId', 'ScheduleMethodId');
  const savedScheduleMethod = scheduleMethodState.options.find((option) => sameIdentifier(option?.value, savedScheduleMethodId));
  const savedScheduleMethodCode = normalizeMethodCode(
    readValue(savedLoanBasic, 'scheduleMethodCode', 'ScheduleMethodCode') || savedScheduleMethod?.scheduleMethodCode
  );
  const savedLoanAmount = Number(readValue(savedLoanBasic, 'loanAmount', 'LoanAmount'));
  const savedTotalDisbursements = Number(readValue(savedLoanBasic, 'totalDisbursements', 'TotalDisbursements'));
  const isSimSchedule = savedScheduleMethodCode === 'SIM';
  const isPartialSim = isSimSchedule
    && Number.isFinite(savedLoanAmount)
    && Number.isFinite(savedTotalDisbursements)
    && savedTotalDisbursements < savedLoanAmount;
  const isFullyDisbursedSim = isSimSchedule
    && Number.isFinite(savedLoanAmount)
    && Number.isFinite(savedTotalDisbursements)
    && savedTotalDisbursements >= savedLoanAmount;
  const initialMakerProcessingScope = isInitialMakerProcessingScope(
    application,
    profile,
    storedUser,
    makerStaffId
  );
  const regenerationSafety = savedState.status === 'ready'
    ? getRegenerationSafety(savedState.details, initialMakerProcessingScope)
    : { status: 'clear', message: '' };
  const revisionDetection = useMemo(() => getPersistedScheduleRevisionState({
    schedule: savedState.schedule,
    rateChange: savedState.rateChange,
    history: historyState.items,
    historyStatus: requestMode ? 'ready' : historyState.status,
  }), [historyState.items, historyState.status, requestMode, savedState.rateChange, savedState.schedule]);

  const requestPayload = useMemo(() => ({
    agentCustomerId: ids.agentCustomerId == null ? null : Number(ids.agentCustomerId),
    applicationProductDetailsId: ids.applicationProductDetailsId == null ? null : Number(ids.applicationProductDetailsId),
    createdBy: ids.operationsUserId == null ? null : Number(ids.operationsUserId),
    remarks: '',
  }), [ids]);

  const totals = useMemo(() => aggregateScheduleTotals(savedState.details), [savedState.details]);
  const applicantSequence = resolveApplicantSequence(application);
  const loadLatestApr = useCallback(async () => {
    if (!requestPayload.agentCustomerId || !requestPayload.applicationProductDetailsId || requestMode) return;
    setAprState({ status: 'loading', value: null, error: '' });
    try {
      const response = await operationsAPRCalculationService.getLatest(
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId,
      );
      const records = Array.isArray(response) ? response : response ? [response] : [];
      const activeRecord = records
        .filter((record) => readValue(record, 'isActive', 'IsActive') === true)
        .sort((left, right) => String(readValue(right, 'calculatedAt', 'CalculatedAt') || '')
          .localeCompare(String(readValue(left, 'calculatedAt', 'CalculatedAt') || '')))[0] || null;
      setAprState({ status: activeRecord ? 'ready' : 'empty', value: activeRecord, error: '' });
    } catch (error) {
      setAprState({
        status: 'error',
        value: null,
        error: getRepaymentScheduleApiErrorMessage(error, 'Unable to load the latest APR.'),
      });
    }
  }, [requestMode, requestPayload.agentCustomerId, requestPayload.applicationProductDetailsId]);

  const calculateApr = useCallback(async ({ scheduleValue = savedState.schedule, detailsValue = savedState.details } = {}) => {
    if (requestMode || aprRequestRef.current) return;
    if (!requestPayload.agentCustomerId || !requestPayload.applicationProductDetailsId) {
      setAprState({ status: 'error', value: null, error: 'Application identity is unavailable for APR calculation.' });
      return;
    }
    if (!makerStaffId) {
      setAprState({ status: 'error', value: null, error: 'Unable to resolve the authenticated staff ID for APR calculation.' });
      return;
    }
    if (!scheduleValue || readValue(scheduleValue, 'isActive', 'IsActive') !== true) {
      setAprState({ status: 'error', value: null, error: 'An active persisted repayment schedule is required before APR calculation.' });
      return;
    }
    const returnedCustomerId = readValue(scheduleValue, 'agentCustomerId', 'AgentCustomerId');
    const returnedProductId = readValue(scheduleValue, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    if (!sameIdentifier(returnedCustomerId, requestPayload.agentCustomerId)
      || !sameIdentifier(returnedProductId, requestPayload.applicationProductDetailsId)) {
      setAprState({ status: 'error', value: null, error: 'The persisted repayment schedule does not match the selected application product.' });
      return;
    }
    if (applicantSequence === null) {
      setAprState({ status: 'error', value: null, error: 'The applicant sequence could not be resolved for the proposed tenure.' });
      return;
    }
    const activeDetails = activePersistedEmiDetails(detailsValue);
    if (!activeDetails.length) {
      setAprState({ status: 'error', value: null, error: 'No active persisted EMI records are available for APR calculation.' });
      return;
    }
    const normalizedFees = kfsState.fees ? mapFeesResponse(kfsState.fees) : null;
    const feeHeaderId = readValue(normalizedFees?.header, 'operationsFeeHeaderId', 'OperationsFeeHeaderId');
    if (!feeHeaderId) {
      setAprState({ status: 'error', value: null, error: 'Persisted fee details are required before APR calculation.' });
      return;
    }

    aprRequestRef.current = true;
    setAprState({ status: 'loading', value: null, error: '' });
    try {
      const proposedResponse = await backOfficeService.getProposedLoan(
        requestPayload.applicationProductDetailsId,
        applicantSequence,
      );
      const proposedRecords = Array.isArray(proposedResponse)
        ? proposedResponse
        : proposedResponse?.records || proposedResponse?.items || [proposedResponse];
      const proposed = proposedRecords.find((record) => readValue(record, 'isActive', 'IsActive') === true)
        || proposedRecords[0];
      const proposedTenure = Number(readValue(proposed, 'proposedTenureMonths', 'ProposedTenureMonths'));
      if (!Number.isInteger(proposedTenure) || proposedTenure <= 0) {
        throw new Error('The authoritative proposed tenure is unavailable or invalid.');
      }
      if (activeDetails.length !== proposedTenure) {
        throw new Error(`APR calculation is blocked because ${activeDetails.length} active EMI records do not match the proposed tenure of ${proposedTenure} months.`);
      }

      await operationsAPRCalculationService.calculate({
        agentCustomerId: Number(requestPayload.agentCustomerId),
        applicationProductDetailsId: Number(requestPayload.applicationProductDetailsId),
        calculatedBy: Number(makerStaffId),
      });
      const latest = await operationsAPRCalculationService.getLatest(
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId,
      );
      const latestRecords = Array.isArray(latest) ? latest : latest ? [latest] : [];
      const activeRecord = latestRecords.find((record) => readValue(record, 'isActive', 'IsActive') === true) || null;
      if (!activeRecord || readAprValue(activeRecord) === null) {
        throw new Error('APR calculation completed, but no active APR record was returned.');
      }
      setAprState({ status: 'ready', value: activeRecord, error: '' });
      toast.success('APR calculated successfully.');
    } catch (error) {
      setAprState({
        status: 'error',
        value: null,
        error: error?.message || getRepaymentScheduleApiErrorMessage(error, 'Unable to calculate APR.'),
      });
    } finally {
      aprRequestRef.current = false;
    }
  }, [applicantSequence, kfsState.fees, makerStaffId, requestMode, requestPayload.agentCustomerId, requestPayload.applicationProductDetailsId, savedState.details, savedState.schedule]);

  useEffect(() => {
    if (requestMode || savedState.status !== 'ready' || kfsState.status !== 'ready') return;
    loadLatestApr();
  }, [kfsState.status, loadLatestApr, requestMode, savedState.status, savedState.schedule?.operationsRepaymentScheduleId, savedState.schedule?.scheduleVersion]);

  const busy = savedState.status === 'loading' || verifyState.status === 'loading' || buildState.status === 'loading';
  const canModifySchedule = makerCanEdit || (checkerEditAllowed && checkerEditMode);
  const soaGenerationAllowed = workflowStatus === 'ready'
    && canModifySchedule
    && !isFinalOperationsStatus(operationsStatus);
  const workflowLocked = workflowStatus !== 'ready' || !canModifySchedule;
  const actionsDisabled = busy
    || revisionState.status === 'loading'
    || savedState.status === 'error'
    || loanBasicState.status !== 'ready'
    || Boolean(loanBasicPrerequisiteError)
    || !requestPayload.agentCustomerId
    || !requestPayload.applicationProductDetailsId
    || !requestPayload.createdBy
    || workflowLocked;
  const approvedFurtherDisbursement = !requestMode
    && boundaryHistoryEnabled
    && (boundaryState.items.length > 0 || boundaryState.status === 'loading' || boundaryState.status === 'error');
  const buildProtectionReason = requestMode
    ? ''
    : revisionDetection.status === 'revised'
      ? 'This revised schedule is already generated and saved. Verify the existing authoritative schedule; Build is disabled to protect its frozen installments.'
      : revisionDetection.status === 'unknown'
        ? revisionDetection.reason || 'Schedule revision state is not verified. Refresh the schedule and revision history before building.'
        : approvedFurtherDisbursement
          ? 'An approved Further Disbursement schedule is authoritative. Normal Generate is disabled so it cannot overwrite the combined schedule.'
          : '';
  const combinedProtectionMessage = !requestMode
    && regenerationSafety.status === 'blocked'
    && approvedFurtherDisbursement
    ? 'Approved repayment schedule. Paid installments and disbursement history are protected. Schedule regeneration is disabled.'
    : '';
  const buildDisabled = Boolean(buildProtectionReason) || actionsDisabled || buildState.status === 'loading';
  const canVerifySchedule = workflowStatus === 'ready'
    && (canModifySchedule || (isCheckerMode && checkerCanEdit));
  const verifyDisabled = requestMode || busy
    || revisionState.status === 'loading'
    || scheduleMethodState.status !== 'ready'
    || kfsState.status !== 'ready'
    || savedState.status === 'error'
    || loanBasicState.status !== 'ready'
    || Boolean(loanBasicPrerequisiteError)
    || !requestPayload.agentCustomerId
    || !requestPayload.applicationProductDetailsId
    || !requestPayload.createdBy
    || !canVerifySchedule;
  const savedPaymentFrequencyId = readValue(savedLoanBasic, 'paymentFrequencyId', 'PaymentFrequencyId');
  const savedPaymentFrequency = frequencyState.options.find((option) => sameIdentifier(
    option?.value,
    savedPaymentFrequencyId
  ));
  const paymentFrequencyPeriodMonths = resolveFrequencyPeriodMonths(savedPaymentFrequency);
  const paymentFrequencyLabel = readValue(
    savedPaymentFrequency,
    'label',
    'name',
    'frequencyName',
    'paymentFrequencyName',
    'description',
  );
  const requestPreview = requestPreviewState.value;
  const requestPreviewRows = requestPreview?.combinedDetails || [];
  const requestPreviewSummary = requestPreview?.summary || {};
  const requestPreviewTotals = useMemo(() => aggregateScheduleTotals(requestPreviewRows), [requestPreviewRows]);
  const requestInstallmentLabel = previewInstallmentLabel(paymentFrequencyPeriodMonths);
  const savedInstallmentLabel = requestInstallmentLabel;
  const requestPreviewReady = requestMode && requestPreviewState.status === 'ready' && Boolean(requestPreview);
  const showRequestPreview = requestPreviewReady;
  const canRevise = savedState.status === 'ready'
    && savedState.schedule?.isActive === true
    && !isPartialSim
    && !Boolean(loanBasicPrerequisiteError)
    && !requestMode;
  const postApprovalKfs = useMemo(() => {
    const refreshStatus = kfsRefreshState.value;
    const request = kfsRefreshState.request;
    const requestIdentifier = readValue(
      refreshStatus,
      'operationsFurtherDisbursementRequestId',
      'OperationsFurtherDisbursementRequestId',
      'requestId',
      'RequestId',
    );
    const enabled = Boolean(refreshStatus && requestIdentifier != null);
    const assignedMakerStaffId = readValue(application, 'assignedMakerStaffId', 'AssignedMakerStaffId');
    const makerAssignmentMatches = assignedMakerStaffId == null
      || sameIdentifier(assignedMakerStaffId, makerStaffId);
    const aprPercent = readValue(refreshStatus, 'aprPercent', 'AprPercent', 'apr', 'APR');
    const aprVerified = readValue(refreshStatus, 'aprVerified', 'AprVerified') === true
      && Number.isFinite(Number(aprPercent));
    return {
      enabled,
      requestApproved: String(readValue(request, 'requestStatus', 'RequestStatus', 'status', 'Status') || '')
        .trim()
        .toUpperCase() === 'APPROVED',
      activeScheduleVerified: kfsRefreshState.scheduleVerified,
      uploadPermission: enabled
        && roleCode === 'MAKER'
        && hasPermission('DOCUMENTS.EDIT')
        && makerAssignmentMatches,
      aprVerified,
      aprPercent: aprVerified ? Number(aprPercent) : null,
      operationsFurtherDisbursementRequestId: requestIdentifier,
    };
  }, [application, hasPermission, kfsRefreshState, makerStaffId, roleCode]);
  const kfsData = useMemo(() => buildOperationsKfsData({
    application,
    decision: kfsState.decision,
    schedule: savedState.schedule,
    details: savedState.details,
    fees: kfsState.fees,
    agentCustomerId: requestPayload.agentCustomerId,
    applicationProductDetailsId: requestPayload.applicationProductDetailsId,
    makerStaffId,
    scheduleVerifiedForKfs,
    paymentFrequencyPeriodMonths,
    paymentFrequencyLabel,
    postApprovalKfs,
    apr: readAprValue(aprState.value),
  }), [
    aprState.value,
    application,
    kfsState.decision,
    kfsState.fees,
    makerStaffId,
    requestPayload.agentCustomerId,
    requestPayload.applicationProductDetailsId,
    paymentFrequencyLabel,
    paymentFrequencyPeriodMonths,
    postApprovalKfs,
    scheduleVerifiedForKfs,
    savedState.details,
    savedState.schedule,
  ]);
  const canGenerateKfs = kfsState.status === 'ready'
    && (postApprovalKfs.enabled ? kfsData.isEligible : kfsData.isEligible && !workflowLocked);
  const canOpenKfs = kfsState.status === 'ready'
    && (postApprovalKfs.enabled
      ? kfsData.dataReady && postApprovalKfs.uploadPermission
      : canGenerateKfs);
  const canContinue = !requestMode || (requestPreviewReady && freshnessState.status === 'fresh');
  const initialMakerValidationEnabled = !requestMode
    && String(roleCode || '').trim().toUpperCase() === 'MAKER'
    && Boolean(makerCanEdit)
    && workflowStatus === 'ready';

  const validateInitialMakerForwardNavigation = async () => {
    if (!initialMakerValidationEnabled) return true;
    if (submissionValidationInFlightRef.current) return false;

    submissionValidationInFlightRef.current = true;
    setSubmissionValidationState('loading');
    setSubmissionValidationError(null);
    try {
      const validation = await validateInitialSubmissionReadiness({
        agentCustomerId: requestPayload.agentCustomerId,
        applicationProductDetailsId: requestPayload.applicationProductDetailsId,
      });
      if (!validation.ok) {
        setSubmissionValidationError({ title: validation.title, message: validation.message });
        return false;
      }
      return true;
    } catch {
      setSubmissionValidationError({
        title: 'Unable to Validate Application',
        message: 'The latest application details could not be verified. Please try again.',
      });
      return false;
    } finally {
      submissionValidationInFlightRef.current = false;
      setSubmissionValidationState('idle');
    }
  };

  const handleWorkflowStepNavigation = async (route) => {
    const guardedRoutes = [
      workflowRoute(ROUTES.MAKER_COVENANTS),
      workflowRoute(ROUTES.MAKER_LOD_DETAILS),
      workflowRoute(ROUTES.MAKER_MANDATE_DETAILS),
      workflowRoute(ROUTES.MAKER_CHEQUE_DETAILS),
    ];
    if (guardedRoutes.includes(route) && !(await validateInitialMakerForwardNavigation())) return;
    navigate(buildOperationsRoute(route, {
      applicationId,
      applicationProductDetailsId: requestPayload.applicationProductDetailsId,
    }));
  };

  const handleContinue = async () => {
    if (!canContinue || submissionValidationState === 'loading') return;
    if (!(await validateInitialMakerForwardNavigation())) return;
    navigate(buildContextRoute(ROUTES.MAKER_COVENANTS));
  };

  const handleCheckerEdit = () => {
    if (!checkerEditAllowed || workflowStatus !== 'ready') return;
    setCheckerEditMode(true);
    setVerifyState({ status: 'idle', message: '' });
    setBuildState({ status: 'idle', message: '' });
  };

  const handleCheckerCancel = () => {
    if (!checkerEditAllowed) return;
    setCheckerEditMode(false);
    setRevisionModalOpen(false);
    setRevisionState({ status: 'idle', message: '', rateChange: null });
    setVerifyState({ status: 'idle', message: '' });
    setBuildState({ status: 'idle', message: '' });
  };

  const handleOpenRevision = () => {
    if (!canRevise || revisionState.status === 'loading') return;
    const currentRate = scheduleRatePercent(savedState.schedule);
    setRevisionForm({
      newInterestRatePercent: currentRate == null ? '' : String(currentRate),
      effectiveFromDate: '',
      adjustmentType: ADJUSTMENT_TYPES.INCREASE_EMI,
      remarks: '',
    });
    setRevisionState({ status: 'idle', message: '', rateChange: null });
    setRefreshState({ scheduleError: '', loanBasicError: '' });
    setRevisionModalOpen(true);
  };

  const handleOpenKfs = () => {
    if (!canOpenKfs || kfsModalOpen) return;
    setKfsModalOpen(true);
  };

  const handleBeforeKfsPersist = async () => {
    if (!postApprovalKfs.enabled) return;
    if (!postApprovalKfs.uploadPermission) {
      throw new Error('You do not have permission to regenerate the post-approval KFS.');
    }
    if (!postApprovalKfs.aprVerified) {
      throw new Error('Post-approval KFS issuance is blocked because the backend APR methodology/result is not available.');
    }
    await loadApprovedKfsVerification({
      requireRefresh: true,
      document: kfsState.existingDocument,
    });
  };

  const handleKfsPersisted = async (document) => {
    if (!postApprovalKfs.enabled) {
      const productId = ids.applicationProductDetailsId || contextProductId;
      const refreshedDocument = await approvalDocumentService.getApplicationDocument(productId, 'KFS');
      const binding = getKfsScheduleBindingState(refreshedDocument || document, savedState.schedule);
      if (binding.status !== 'fresh') {
        throw new Error('KFS upload completed, but confirmation that the document is bound to the active schedule is unavailable. Refresh KFS status before retrying.');
      }
      setKfsState((current) => ({
        ...current,
        existingDocument: refreshedDocument || document || current.existingDocument || { documentType: 'KFS' },
        kfsFreshnessInvalidated: false,
      }));
      setKfsModalOpen(false);
      toast.success('KFS generated and stored successfully.');
      return;
    }

    try {
      const productId = ids.applicationProductDetailsId || contextProductId;
      const confirmed = await loadApprovedKfsVerification({ requireRefresh: false });
      const refreshedDocument = await approvalDocumentService.getApplicationDocument(productId, 'KFS');
      const documentFreshness = getApprovedKfsScheduleFreshness({
        status: confirmed.refreshStatus,
        schedule: confirmed.schedule.schedule,
        document: refreshedDocument,
      });
      if (readValue(confirmed.refreshStatus, 'kfsRequiresRefresh', 'KfsRequiresRefresh') !== false
        || documentFreshness.status !== 'fresh') {
        throw new Error('KFS upload completed, but confirmation that the document is bound to the active schedule is unavailable. Refresh KFS status before retrying.');
      }
      setKfsRefreshState({
        status: 'ready',
        value: confirmed.refreshStatus,
        request: confirmed.request,
        scheduleVerified: true,
        message: documentFreshness.message,
        error: '',
      });
      setKfsState((current) => ({
        ...current,
        existingDocument: refreshedDocument || document || current.existingDocument,
        kfsFreshnessInvalidated: false,
      }));
      setFreshnessState({ status: 'fresh', message: 'The approved active repayment schedule and KFS document are current.' });
      setKfsModalOpen(false);
      toast.success('KFS generated, bound to the active schedule, and verified successfully.');
    } catch (error) {
      setKfsRefreshState((current) => ({
        ...current,
        status: 'error',
        error: error?.message || 'KFS upload confirmation is unavailable. Refresh the current KFS status before retrying.',
      }));
      throw error;
    }
  };

  const handleRevise = async (event) => {
    event.preventDefault();
    if (workflowLocked || requestMode) return;
    if (!canRevise || revisionSubmittingRef.current || !requestPayload.agentCustomerId || !requestPayload.applicationProductDetailsId) return;

    const newInterestRatePercent = Number(revisionForm.newInterestRatePercent);
    if (!Number.isFinite(newInterestRatePercent) || newInterestRatePercent <= 0) {
      setRevisionState({ status: 'error', message: 'New interest rate must be greater than zero.', rateChange: null });
      return;
    }
    if (!validDateInput(revisionForm.effectiveFromDate)) {
      setRevisionState({ status: 'error', message: 'Effective from date is required and must be valid.', rateChange: null });
      return;
    }
    if (!Object.values(ADJUSTMENT_TYPES).includes(revisionForm.adjustmentType)) {
      setRevisionState({ status: 'error', message: 'Adjustment type is invalid.', rateChange: null });
      return;
    }
    if (!makerStaffId) {
      setRevisionState({ status: 'error', message: 'Unable to resolve the authenticated staff ID.', rateChange: null });
      return;
    }

    revisionSubmittingRef.current = true;
    const revisionRequestId = requestSequenceRef.current;
    setRevisionState({ status: 'loading', message: '', rateChange: null });
    setRefreshState({ scheduleError: '', loanBasicError: '' });
    try {
      const response = await operationsRepaymentScheduleService.reviseInterestRate({
        agentCustomerId: requestPayload.agentCustomerId,
        applicationProductDetailsId: requestPayload.applicationProductDetailsId,
        newInterestRatePercent,
        effectiveFromDate: revisionForm.effectiveFromDate,
        adjustmentType: revisionForm.adjustmentType,
        createdBy: Number(makerStaffId),
        remarks: String(revisionForm.remarks || '').trim() || null,
      });
      const revised = await validateScheduleResponseWithDetails(
        response,
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId
      );
      if (!revised.valid) throw new Error(revised.error);
      if (revisionRequestId !== requestSequenceRef.current) return;

      const normalizedRevision = unwrapScheduleResponse(response);
      setSavedState({
        status: 'ready',
        schedule: revised.value.schedule,
        details: revised.value.details,
        rateChange: revised.value.rateChange,
        error: '',
      });
      setRevisionState({
        status: 'success',
        message: 'Interest rate revision completed successfully.',
        rateChange: normalizedRevision.rateChange,
      });
      clearScheduleVerification();
      setKfsState((current) => ({ ...current, kfsFreshnessInvalidated: true }));
      setRevisionModalOpen(false);
      toast.success('Interest rate revision completed successfully.');

      const [scheduleResult, loanBasicResult] = await Promise.allSettled([
        operationsRepaymentScheduleService.getByCustomer(
          requestPayload.agentCustomerId,
          requestPayload.applicationProductDetailsId
        ),
        operationsLoanBasicDetailsService.getByCustomer(
          requestPayload.agentCustomerId,
          requestPayload.applicationProductDetailsId
        ),
      ]);

      if (revisionRequestId !== requestSequenceRef.current) return;

      if (scheduleResult.status === 'fulfilled' && scheduleResult.value != null) {
        const refreshed = await validateScheduleResponseWithDetails(
          scheduleResult.value,
          requestPayload.agentCustomerId,
          requestPayload.applicationProductDetailsId
        );
        if (refreshed.valid) {
          setSavedState({ status: 'ready', schedule: refreshed.value.schedule, details: refreshed.value.details, rateChange: refreshed.value.rateChange, error: '' });
          await calculateApr({
            scheduleValue: refreshed.value.schedule,
            detailsValue: refreshed.value.details,
          });
        } else {
          setRefreshState((current) => ({ ...current, scheduleError: refreshed.error }));
        }
      } else {
        setRefreshState((current) => ({
          ...current,
          scheduleError: 'Revision succeeded, but the latest active repayment schedule could not be refreshed.',
        }));
      }

      if (loanBasicResult.status === 'fulfilled' && loanBasicResult.value != null) {
        setLoanBasicState({ status: 'ready', record: loanBasicResult.value, error: '' });
      } else {
        setRefreshState((current) => ({
          ...current,
          loanBasicError: 'Revision succeeded, but Loan Basic data could not be refreshed.',
        }));
      }
      setHistoryReloadKey((value) => value + 1);
    } catch (error) {
      setRevisionState({
        status: 'error',
        message: getRepaymentScheduleApiErrorMessage(error, 'Unable to revise the interest rate.'),
        rateChange: null,
      });
    } finally {
      revisionSubmittingRef.current = false;
    }
  };

  const refreshSavedLoanBasicForAction = async () => {
    const record = await operationsLoanBasicDetailsService.getByCustomer(
      requestPayload.agentCustomerId,
      requestPayload.applicationProductDetailsId
    );
    if (!record) throw new Error('Saved Loan Basic Details are required before this repayment schedule action.');
    setLoanBasicState({ status: 'ready', record, error: '' });
    return record;
  };

  const compareScheduleWithPreview = async (savedValue, requestId) => {
    const previewResponse = await operationsRepaymentScheduleService.preview(requestPayload);
    if (requestId !== requestSequenceRef.current) return null;
    const preview = await validateScheduleResponseWithDetails(
      previewResponse,
      requestPayload.agentCustomerId,
      requestPayload.applicationProductDetailsId
    );
    if (!preview.valid) throw new Error(preview.error);
    return {
      matches: JSON.stringify(comparableSchedule(savedValue)) === JSON.stringify(comparableSchedule(preview.value)),
    };
  };

  const handleVerify = async () => {
    if (requestMode || verifyDisabled || verifyState.status === 'loading' || scheduleActionRef.current) return;
    const requestId = requestSequenceRef.current;
    scheduleActionRef.current = 'verify';
    setVerifyState({ status: 'loading', message: '' });
    clearScheduleVerification();
    try {
      const currentLoanBasic = await refreshSavedLoanBasicForAction();
      const basicError = getLoanBasicPrerequisiteError(currentLoanBasic);
      if (basicError) throw new Error(basicError);
      const savedResponse = await operationsRepaymentScheduleService.getByCustomer(
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId
      );
      if (requestId !== requestSequenceRef.current) return;
      if (savedResponse == null) {
        setSavedState({ status: 'empty', schedule: null, details: [], rateChange: null, error: '' });
        clearScheduleVerification();
        setVerifyState({ status: 'ready', message: 'No saved repayment schedule. Click Build to generate.' });
        return;
      }

      const saved = await validateScheduleResponseWithDetails(savedResponse, requestPayload.agentCustomerId, requestPayload.applicationProductDetailsId);
      if (!saved.valid) throw new Error(saved.error);
      setSavedState({ status: 'ready', schedule: saved.value.schedule, details: saved.value.details, rateChange: saved.value.rateChange, error: '' });

      if (revisionDetection.status === 'revised') {
        const refreshedRevision = getPersistedScheduleRevisionState({
          schedule: saved.value.schedule,
          rateChange: saved.value.rateChange,
          history: historyState.items,
          historyStatus: historyState.status,
        });
        if (refreshedRevision.status !== 'revised') {
          throw new Error('The refreshed schedule is not verifiably linked to the persisted interest-rate revision. Verification remains blocked.');
        }
        const scheduleId = readValue(saved.value.schedule, 'operationsRepaymentScheduleId', 'OperationsRepaymentScheduleId', 'repaymentScheduleId', 'RepaymentScheduleId', 'id', 'Id');
        const scheduleVersion = readValue(saved.value.schedule, 'scheduleVersion', 'ScheduleVersion', 'version', 'Version');
        if (scheduleId == null || scheduleVersion == null) {
          throw new Error('The revised schedule identity or version is unavailable. Build is blocked until the saved schedule can be verified.');
        }
        markScheduleGenerated(
          requestPayload.agentCustomerId,
          requestPayload.applicationProductDetailsId,
          buildCanonicalScheduleBasisRecord(
            { ...currentLoanBasic, ...saved.value.schedule },
            scheduleMethodState.options,
            kfsState.feesSignature,
          ),
        );
        setFreshnessState({ status: 'fresh', message: `Persisted revised schedule V${scheduleVersion} is authoritative; no original-tenure preview was used.` });
        rememberScheduleVerification({
          schedule: saved.value.schedule,
          loanBasic: currentLoanBasic,
          feesSignature: kfsState.feesSignature,
          verificationAgentCustomerId: requestPayload.agentCustomerId,
          verificationProductId: requestPayload.applicationProductDetailsId,
        });
        setVerifyState({ status: 'ready', message: 'Persisted revised repayment schedule is verified from the active backend schedule.' });
        return;
      }

      const verification = await compareScheduleWithPreview(saved.value, requestId);
      if (!verification) return;
      if (!verification.matches) {
        clearScheduleVerification();
        setKfsState((current) => ({ ...current, kfsFreshnessInvalidated: true }));
        setFreshnessState({ status: 'stale', message: 'Backend Preview differs from the saved schedule.' });
      } else {
        const currentBasis = buildCanonicalScheduleBasisRecord(
          { ...currentLoanBasic, ...saved.value.schedule },
          scheduleMethodState.options,
          kfsState.feesSignature,
        );
        markScheduleGenerated(requestPayload.agentCustomerId, requestPayload.applicationProductDetailsId, currentBasis);
        setFreshnessState({ status: 'fresh', message: 'Backend Preview matches the saved schedule.' });
        rememberScheduleVerification({
          schedule: saved.value.schedule,
          loanBasic: currentLoanBasic,
          feesSignature: kfsState.feesSignature,
          verificationAgentCustomerId: requestPayload.agentCustomerId,
          verificationProductId: requestPayload.applicationProductDetailsId,
        });
      }
      setVerifyState({
        status: 'ready',
        message: verification.matches ? 'Repayment schedule is up to date.' : 'Schedule changes detected. Click Build to regenerate.',
      });
    } catch (error) {
      if (requestId !== requestSequenceRef.current) return;
      setVerifyState({ status: 'error', message: getRepaymentScheduleApiErrorMessage(error, 'Verification failed. Please retry.') });
    } finally {
      if (scheduleActionRef.current === 'verify') scheduleActionRef.current = null;
    }
  };

  const handleBuild = async () => {
    if (workflowLocked) return;
    if (requestMode) {
      if (!furtherDisbursementRequestId) return;
      setBuildState({ status: 'loading', message: '' });
      try {
        await loadFurtherDisbursementEligibility(requestPayload.agentCustomerId, requestPayload.applicationProductDetailsId);
        await operationsFurtherDisbursementService.previewRequest(furtherDisbursementRequestId, {});
        const response = await operationsFurtherDisbursementService.getRequestPreview(furtherDisbursementRequestId);
        const validated = validateFurtherDisbursementPreview(response, {
          agentCustomerId: requestPayload.agentCustomerId,
          applicationProductDetailsId: requestPayload.applicationProductDetailsId,
          requestId: furtherDisbursementRequestId,
        });
        if (!validated.valid) throw new Error(validated.error);
        const mappedPreview = mapFurtherDisbursementPreview(validated.value);
        setRequestPreviewState({ status: 'ready', value: mappedPreview, error: '' });
        const approvedBasis = savedState.schedule
          ? buildCanonicalScheduleBasisRecord(
            { ...loanBasicState.record, ...savedState.schedule },
            scheduleMethodState.options,
          )
          : null;
        const previewFreshness = getFurtherDisbursementPreviewFreshness({
          request: mappedPreview.request,
          preview: mappedPreview.preview,
          requestId: furtherDisbursementRequestId,
          agentCustomerId: requestPayload.agentCustomerId,
          applicationProductDetailsId: requestPayload.applicationProductDetailsId,
          approvedBasis,
        });
        setFreshnessState({ status: previewFreshness.status, message: previewFreshness.message });
        setBuildState({
          status: 'ready',
          message: previewFreshness.status === 'fresh'
            ? 'Further disbursement schedule preview refreshed successfully.'
            : `Further disbursement preview loaded but cannot continue. ${previewFreshness.message}`,
        });
      } catch (error) {
        setBuildState({ status: 'error', message: getRepaymentScheduleApiErrorMessage(error, 'Unable to preview the further disbursement schedule.') });
      }
      return;
    }
    if (buildProtectionReason) {
      setBuildState({ status: 'error', message: buildProtectionReason });
      return;
    }
    if (actionsDisabled || buildState.status === 'loading' || scheduleActionRef.current) return;
    const requestId = requestSequenceRef.current;
    let generated = false;
    let verificationStarted = false;
    scheduleActionRef.current = 'build';
    clearScheduleVerification();
    setKfsState((current) => ({ ...current, kfsFreshnessInvalidated: true }));
    setBuildState({ status: 'loading', message: '' });
    setVerifyState({ status: 'idle', message: '' });
    try {
      if (!requestPayload.agentCustomerId || !requestPayload.applicationProductDetailsId || !requestPayload.createdBy) {
        throw new Error('Required application and staff identifiers are unavailable.');
      }
      const currentLoanBasic = await refreshSavedLoanBasicForAction();
      const basicError = getLoanBasicPrerequisiteError(currentLoanBasic);
      if (basicError) throw new Error(basicError);
      if (savedState.status === 'ready' && regenerationSafety.status !== 'clear') {
        throw new Error(regenerationSafety.message);
      }
      const generatedResponse = await operationsRepaymentScheduleService.generate(requestPayload);
      generated = true;
      const generatedSchedule = await validateScheduleResponseWithDetails(
        generatedResponse,
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId
      );
      if (!generatedSchedule.valid) throw new Error(generatedSchedule.error);

      const refreshedResponse = await operationsRepaymentScheduleService.getByCustomer(
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId
      );
      if (requestId !== requestSequenceRef.current) return;
      if (refreshedResponse == null) {
        throw new Error('Repayment schedule was generated successfully, but refreshing the saved schedule returned no record.');
      }
      const refreshed = await validateScheduleResponseWithDetails(
        refreshedResponse,
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId
      );
      if (!refreshed.valid) throw new Error(`Repayment schedule was generated successfully, but refresh failed: ${refreshed.error}`);

      setSavedState({ status: 'ready', schedule: refreshed.value.schedule, details: refreshed.value.details, rateChange: refreshed.value.rateChange, error: '' });
      markScheduleGenerated(
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId,
        buildCanonicalScheduleBasisRecord(
          { ...currentLoanBasic, ...refreshed.value.schedule },
          scheduleMethodState.options,
          kfsState.feesSignature,
        )
      );
      setFreshnessState({ status: 'fresh', message: 'The generated schedule matches the saved Loan Basic basis.' });
      verificationStarted = true;
      const verification = await compareScheduleWithPreview(refreshed.value, requestId);
      if (!verification) return;
      if (!verification.matches) {
        clearScheduleVerification();
        setKfsState((current) => ({ ...current, kfsFreshnessInvalidated: true }));
        setFreshnessState({ status: 'stale', message: 'Backend Preview differs from the generated schedule.' });
        setBuildState({
          status: 'error',
          message: 'Repayment schedule generated, but automatic verification found differences. Verify the schedule before generating KFS.',
        });
        return;
      }
      rememberScheduleVerification({
        schedule: refreshed.value.schedule,
        loanBasic: currentLoanBasic,
        feesSignature: kfsState.feesSignature,
        verificationAgentCustomerId: requestPayload.agentCustomerId,
        verificationProductId: requestPayload.applicationProductDetailsId,
      });
      setKfsState((current) => ({ ...current, kfsFreshnessInvalidated: true }));
      setBuildState({ status: 'ready', message: 'Repayment schedule generated and verified successfully.' });
      if (kfsState.fees) {
        await calculateApr({
          scheduleValue: refreshed.value.schedule,
          detailsValue: refreshed.value.details,
        });
      }
    } catch (error) {
      if (requestId !== requestSequenceRef.current) return;
      const message = generated
        ? verificationStarted
          ? `Repayment schedule generated, but automatic verification failed. ${getRepaymentScheduleApiErrorMessage(error, 'Verify the schedule before generating KFS.')}`
          : `Repayment schedule generated successfully, but saved-schedule refresh failed. ${getRepaymentScheduleApiErrorMessage(error, 'Retry the saved schedule refresh.')}`
        : getRepaymentScheduleApiErrorMessage(error, 'Unable to generate the repayment schedule.');
      setBuildState({ status: 'error', message });
    } finally {
      if (scheduleActionRef.current === 'build') scheduleActionRef.current = null;
    }
  };

  const schedule = savedState.schedule;
  const details = savedState.details;
  const previewMarkers = useMemo(() => {
    if (!showRequestPreview) return [];
    const request = requestPreview?.request || {};
    const preview = requestPreview?.preview || {};
    const appliedFromEmiNo = readValue(preview, 'appliedFromEmiNo', 'AppliedFromEmiNo')
      ?? readValue(request, 'appliedFromEmiNo', 'AppliedFromEmiNo');
    const amount = readValue(request, 'disbursementAmount', 'DisbursementAmount', 'requestedAmount', 'RequestedAmount');
    const date = readValue(request, 'disbursementDate', 'DisbursementDate')
      ?? readValue(preview, 'disbursementDate', 'DisbursementDate');
    if (appliedFromEmiNo == null || amount == null || date == null) return [];
    const requestStatus = String(readValue(request, 'requestStatus', 'RequestStatus', 'status', 'Status') || '')
      .trim()
      .toUpperCase();
    return [{
      proposed: requestStatus !== 'APPROVED',
      sequence: readValue(request, 'sequence', 'Sequence', 'disbursementSequence', 'DisbursementSequence') || 'Proposed',
      disbursementType: readValue(request, 'disbursementType', 'DisbursementType') || 'FURTHER',
      appliedFromEmiNo,
      disbursementAmount: amount,
      disbursementDate: date,
      outstandingPrincipalBefore: readValue(preview, 'outstandingPrincipalBefore', 'OutstandingPrincipalBefore'),
      outstandingPrincipalAfter: readValue(preview, 'outstandingPrincipalAfter', 'OutstandingPrincipalAfter'),
      maturityDate: readValue(preview, 'maturityDate', 'MaturityDate'),
      furtherDisbursementRequestId,
    }];
  }, [furtherDisbursementRequestId, requestPreview, showRequestPreview]);
  const displayedDetails = showRequestPreview ? requestPreviewRows : details;
  const displayedBoundaries = boundaryState.items;
  const soaScheduleId = readValue(
    schedule,
    'operationsRepaymentScheduleId',
    'OperationsRepaymentScheduleId',
    'repaymentScheduleId',
    'RepaymentScheduleId',
    'id',
    'Id',
  );
  const soaScheduleVersion = readValue(schedule, 'scheduleVersion', 'ScheduleVersion', 'version', 'Version');
  const updateSoaDocumentBinding = useCallback((document) => {
    const storedScheduleId = readBoundScheduleId(document);
    const storedScheduleVersion = readBoundScheduleVersion(document);
    const status = !document
      ? 'missing'
      : storedScheduleId != null
        && storedScheduleVersion != null
        && sameIdentifier(storedScheduleId, soaScheduleId)
        && sameIdentifier(storedScheduleVersion, soaScheduleVersion)
        ? 'current'
        : 'mismatch';
    setSoaDocumentBinding({ status, scheduleId: storedScheduleId, scheduleVersion: storedScheduleVersion });
  }, [soaScheduleId, soaScheduleVersion]);
  const exportModel = useMemo(() => buildRepaymentScheduleExportModel({
    details: displayedDetails,
    boundaries: displayedBoundaries,
    previewMarkers,
    customerName: readValue(application, 'fullName', 'FullName', 'customerName', 'CustomerName', 'name', 'Name'),
    customerCode: readValue(application, 'customerCode', 'CustomerCode', 'agentCustomerCode', 'AgentCustomerCode') || agentCustomerId,
    loanAccountNumber: readValue(application, 'loanAccountNumber', 'LoanAccountNumber', 'accountNumber', 'AccountNumber'),
    loanProduct: readValue(application, 'loanProductName', 'LoanProductName', 'productName', 'ProductName'),
    totals: showRequestPreview ? requestPreviewTotals : totals,
    scheduleVersion: readValue(schedule, 'activeScheduleVersion', 'ActiveScheduleVersion', 'scheduleVersion', 'ScheduleVersion', 'version', 'Version')
      ?? requestPreviewSummary.sourceScheduleVersion,
    sanctionedLoanAmount: readValue(savedLoanBasic, 'loanAmount', 'LoanAmount')
      ?? readValue(application, 'sanctionedLoanAmount', 'SanctionedLoanAmount', 'sanctionedAmount', 'SanctionedAmount'),
    totalDisbursedAmount: readValue(savedLoanBasic, 'totalDisbursements', 'TotalDisbursements')
      ?? readValue(schedule, 'totalDisbursed', 'TotalDisbursed', 'totalDisbursedAmount', 'TotalDisbursedAmount'),
    remainingDisbursementAmount: readValue(savedLoanBasic, 'remainingDisbursementAmount', 'RemainingDisbursementAmount')
      ?? readValue(schedule, 'remainingDisbursementAmount', 'RemainingDisbursementAmount'),
    interestRate: showRequestPreview ? requestPreviewSummary.interestRatePercent : formatPercentValue(scheduleRatePercent(schedule)),
    paymentFrequency: paymentFrequencyLabel,
    totalInstallments: displayedDetails.length,
    firstEmiDate: showRequestPreview
      ? readValue(requestPreviewSummary, 'firstEmiDate', 'FirstEmiDate') ?? readValue(schedule, 'firstEmiDate', 'FirstEmiDate')
      : readValue(schedule, 'firstEmiDate', 'FirstEmiDate'),
    maturityDate: showRequestPreview ? requestPreviewSummary.maturityDate : readValue(schedule, 'maturityDate', 'MaturityDate'),
    isPreview: showRequestPreview,
    generatedAt: new Date().toLocaleString('en-IN'),
  }), [agentCustomerId, application, displayedBoundaries, displayedDetails, paymentFrequencyLabel, previewMarkers, requestPreviewSummary, requestPreviewTotals, savedLoanBasic, schedule, showRequestPreview, totals]);
  const exportDisabled = !exportModel.complete || busy || exportState.status === 'loading';
  const exportValidationMessage = exportModel.validationError || '';
  const soaGenerateDisabled = busy
    || !soaGenerationAllowed
    || soaState.status === 'loading'
    || !agentCustomerId
    || !Array.isArray(displayedDetails)
    || displayedDetails.length === 0
    || loanBasicState.status !== 'ready'
    || soaScheduleId == null
    || soaScheduleVersion == null;
  const soaViewDisabled = busy
    || soaState.status === 'loading'
    || !soaSavedDocumentId;

  const closeSoaViewer = useCallback(() => {
    setSoaViewerOpen(false);
    setSoaPreviewUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return '';
    });
  }, []);

  const openSoaBlob = useCallback((blob, fileName) => {
    const nextUrl = URL.createObjectURL(blob);
    setSoaPreviewUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return nextUrl;
    });
    if (fileName) setSoaPreviewFileName(fileName);
    setSoaViewerOpen(true);
  }, []);

  const closeAgreementViewer = useCallback(() => {
    setAgreementViewerOpen(false);
  }, []);

  const openAgreementBlob = useCallback((blob, fileName) => {
    const nextUrl = URL.createObjectURL(blob);
    setAgreementPreviewUrl((current) => {
      if (current) URL.revokeObjectURL(current);
      return nextUrl;
    });
    if (fileName) setAgreementPreviewFileName(fileName);
    setAgreementViewerOpen(true);
  }, []);

  const handleGenerateLoanAgreement = useCallback(async () => {
    if (agreementInFlightRef.current) return;
    if (!kfsState.existingDocument) {
      setAgreementState({ status: 'error', error: 'Generate and save the KFS before generating the loan agreement.', kind: '' });
      return;
    }
    agreementInFlightRef.current = true;
    setAgreementState({ status: 'loading', error: '', kind: '' });
    try {
      const payload = await buildLoanAgreementPayload({
        application,
        agentCustomerId: requestPayload.agentCustomerId,
        applicationProductDetailsId: requestPayload.applicationProductDetailsId,
        schedule: savedState.schedule,
      });
      const blob = await generateLoanAgreementPdf(payload);
      openAgreementBlob(blob, payload.fileName);
      setAgreementState({ status: 'ready', error: '', kind: payload.kind });
      toast.success(`${payload.kind === 'secured' ? 'Secured' : 'Unsecured'} loan agreement generated.`);
    } catch (error) {
      const message = error?.message || 'Unable to generate the loan agreement.';
      setAgreementState({ status: 'error', error: message, kind: '' });
      toast.error(message);
    } finally {
      agreementInFlightRef.current = false;
    }
  }, [application, kfsState.existingDocument, openAgreementBlob, requestPayload.agentCustomerId, requestPayload.applicationProductDetailsId, savedState.schedule]);

  // Enable View SOA when a saved SOA document already exists for this application.
  useEffect(() => {
    const productId = ids.applicationProductDetailsId || contextProductId;
    if (!productId) {
      setSoaSavedDocumentId(null);
      updateSoaDocumentBinding(null);
      return undefined;
    }
    let cancelled = false;
    getForeclosureBoundDocument(productId, OPERATIONS_DOCUMENT_TYPES.SOA)
      .then((document) => {
        if (cancelled) return;
        setSoaSavedDocumentId(readDocumentId(document));
        updateSoaDocumentBinding(document);
      })
      .catch(() => {
        if (!cancelled) {
          setSoaSavedDocumentId(null);
          updateSoaDocumentBinding(null);
        }
      });
    return () => { cancelled = true; };
  }, [contextProductId, ids.applicationProductDetailsId, updateSoaDocumentBinding]);

  const handleSoaAction = useCallback(async (action) => {
    if (soaInFlightRef.current) return;
    if (action === 'generate' && (!soaGenerationAllowed || soaGenerateDisabled)) return;
    if (action === 'view' && soaViewDisabled) return;

    soaInFlightRef.current = true;
    setSoaState({ status: 'loading', error: '', action });
    try {
      if (action === 'generate') {
        const productId = ids.applicationProductDetailsId || contextProductId;
        const customerCode = readValue(application, 'customerCode', 'CustomerCode');
        if (!productId || !customerCode) {
          throw new Error('Application product and customer code are required to generate the SOA.');
        }
        const { fileName, result } = await generateAndSaveSoaPdf({
          agentCustomerId,
          applicationProductDetailsId: productId,
          customerCode,
          operationsRepaymentScheduleId: soaScheduleId,
          scheduleVersion: soaScheduleVersion,
          uploadedBy: resolveUploadedBy(application) || ids.operationsUserId,
        });
        const confirmedDocument = await getForeclosureBoundDocument(productId, OPERATIONS_DOCUMENT_TYPES.SOA);
        const savedId = readDocumentId(confirmedDocument) || readDocumentId(result);
        setSoaSavedDocumentId(savedId);
        updateSoaDocumentBinding(confirmedDocument || result);
        setSoaPreviewFileName(fileName);
        setSoaState({ status: 'ready', error: '', action: '' });
        toast.success('SOA generated and saved.');
        return;
      }

      if (action === 'view') {
        if (!soaSavedDocumentId) {
          throw new Error('Generate the SOA before viewing it.');
        }
        const blob = await downloadForeclosureBoundPdf(soaSavedDocumentId);
        openSoaBlob(blob, soaPreviewFileName);
        setSoaState({ status: 'ready', error: '', action: '' });
      }
    } catch (error) {
      const message = getForeclosureApiErrorMessage(error, error?.message || 'Unable to complete the SOA action.');
      setSoaState({ status: 'error', error: message, action: '' });
      toast.error(message);
    } finally {
      soaInFlightRef.current = false;
    }
  }, [
    agentCustomerId,
    application,
    contextProductId,
    ids.applicationProductDetailsId,
    ids.operationsUserId,
    openSoaBlob,
    soaGenerateDisabled,
    soaGenerationAllowed,
    soaPreviewFileName,
    soaSavedDocumentId,
    updateSoaDocumentBinding,
    soaScheduleId,
    soaScheduleVersion,
    soaViewDisabled,
  ]);

  const handleExport = useCallback(async (action) => {
    if (exportDisabled || exportInFlightRef.current) return;
    exportInFlightRef.current = true;
    setExportState({ status: 'loading', error: '', action });
    try {
      const pdf = await generateRepaymentSchedulePdf(exportModel);
      const fileName = repaymentScheduleFileName(exportModel.data.customerCode, exportModel.data.scheduleVersion);
      if (action === 'share') {
        const blob = pdf.output('blob');
        const file = new File([blob], fileName, { type: 'application/pdf' });
        const canShareFile = typeof navigator !== 'undefined'
          && typeof navigator.share === 'function'
          && typeof navigator.canShare === 'function'
          && navigator.canShare({ files: [file] });
        if (canShareFile) {
          try {
            await navigator.share({ title: 'Repayment Schedule', text: 'SIVELS Finance repayment schedule', files: [file] });
            setExportState({ status: 'ready', error: '', action: '' });
            return;
          } catch (error) {
            if (error?.name === 'AbortError') {
              setExportState({ status: 'idle', error: '', action: '' });
              return;
            }
            throw error;
          }
        }
        pdf.save(fileName);
        toast('Native PDF sharing is unavailable; the PDF was downloaded instead.');
      } else {
        pdf.save(fileName);
      }
      setExportState({ status: 'ready', error: '', action: '' });
    } catch (error) {
      const message = error?.message || 'Unable to generate the repayment schedule PDF.';
      setExportState({ status: 'error', error: message, action: '' });
      toast.error(message);
    } finally {
      exportInFlightRef.current = false;
    }
  }, [exportDisabled, exportModel]);

  return (
    <OperationsLayout title="Repayment Schedule" subtitle="Operations Maker workflow">
      <div className="operations-repayment-page">
        <OperationsWorkflowSteps
          activeStepId="repayment-schedule"
          applicationId={applicationId}
          roleCode={roleCode}
          onNavigate={initialMakerValidationEnabled ? handleWorkflowStepNavigation : undefined}
          completedStepIds={savedState.status === 'ready' && savedState.schedule && canContinue ? ['repayment-schedule'] : []}
        />

        {savedState.status === 'loading' && <div className="operations-repayment-state" role="status">Loading repayment schedule…</div>}
        {savedState.error && (
          <div className="operations-repayment-state operations-repayment-state--error" role="alert">
            <TriangleAlert size={17} aria-hidden="true" />
            <span>{savedState.error}</span>
            <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={() => setReloadKey((value) => value + 1)}>
              <RefreshCw size={15} aria-hidden="true" /> Retry
            </button>
          </div>
        )}
        {savedState.status === 'empty' && !savedState.error && (
          <div className="operations-repayment-empty" role="status">
            <strong>No saved repayment schedule.</strong>
            <span>Use Build to generate the schedule from the backend.</span>
          </div>
        )}
        {requestMode && requestPreviewState.status === 'error' && savedState.status === 'ready' && (
          <div className="operations-repayment-status operations-repayment-status--warning" role="status">
            <TriangleAlert size={17} aria-hidden="true" />
            <span>Showing the approved baseline schedule because no valid request preview is available. Build a fresh request preview before continuing. {requestPreviewState.error}</span>
          </div>
        )}
        {verifyState.message && (
          <div className={['operations-repayment-status', verifyState.status === 'error' ? 'operations-repayment-status--error' : ''].join(' ').trim()} role={verifyState.status === 'error' ? 'alert' : 'status'}>
            {verifyState.status === 'error' ? <TriangleAlert size={17} aria-hidden="true" /> : <CheckCircle2 size={17} aria-hidden="true" />}
            <span>{verifyState.message}</span>
          </div>
        )}
        {buildState.message && (
          <div className={['operations-repayment-status', buildState.status === 'error' ? 'operations-repayment-status--error' : ''].join(' ').trim()} role={buildState.status === 'error' ? 'alert' : 'status'}>
            {buildState.status === 'error' ? <TriangleAlert size={17} aria-hidden="true" /> : <CheckCircle2 size={17} aria-hidden="true" />}
            <span>{buildState.message}</span>
            {buildState.status === 'error' && buildState.message.includes('refresh failed') && (
              <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={() => setReloadKey((value) => value + 1)}>
                <RefreshCw size={15} aria-hidden="true" /> Retry Refresh
              </button>
            )}
          </div>
        )}
        {loanBasicState.status !== 'loading' && loanBasicPrerequisiteError && (
          <div className="operations-repayment-status operations-repayment-status--error" role="alert">
            <TriangleAlert size={17} aria-hidden="true" />
            <span>{loanBasicPrerequisiteError}</span>
          </div>
        )}
        {scheduleMethodState.error && (
          <div className="operations-repayment-status operations-repayment-status--error" role="alert">
            <TriangleAlert size={17} aria-hidden="true" />
            <span>{scheduleMethodState.error} SIM-specific controls remain unavailable until the master is available.</span>
          </div>
        )}
        {isFullyDisbursedSim && freshnessState.status !== 'fresh' && (
          <div className="operations-repayment-status operations-repayment-status--warning" role="status">
            <span>SIM has reached full disbursement. Verify and regenerate the schedule to switch from interest-only to Principal + Interest on the full Loan Amount.</span>
          </div>
        )}
        {!requestMode && savedState.status === 'ready' && regenerationSafety.status !== 'clear' && !combinedProtectionMessage && (
          <div className={['operations-repayment-status', regenerationSafety.status === 'blocked' ? 'operations-repayment-status--error' : 'operations-repayment-status--warning'].join(' ').trim()} role="alert">
            <TriangleAlert size={17} aria-hidden="true" />
            <span>{regenerationSafety.message} Build is guarded until safe regeneration eligibility is established.</span>
          </div>
        )}
        {!requestMode && buildProtectionReason && !combinedProtectionMessage && (
          <div className="operations-repayment-status operations-repayment-status--warning" role="status">
            <TriangleAlert size={17} aria-hidden="true" />
            <span>{buildProtectionReason}</span>
          </div>
        )}
        {combinedProtectionMessage && (
          <div className="operations-repayment-status" role="status">
            <CheckCircle2 size={17} aria-hidden="true" />
            <span>{combinedProtectionMessage}</span>
          </div>
        )}
        {requestMode && requestPreviewReady && freshnessState.status !== 'fresh' && (
          <div className="operations-repayment-status operations-repayment-status--warning" role="status">
            <TriangleAlert size={17} aria-hidden="true" />
            <span>{freshnessState.message || 'The request preview is not fresh against the current approved schedule.'} Build a fresh preview before continuing.</span>
          </div>
        )}
        {!requestMode && savedState.status === 'ready' && freshnessState.status !== 'fresh' && (
          <div className="operations-repayment-status operations-repayment-status--warning" role="status">
            <TriangleAlert size={17} aria-hidden="true" />
            <span>
              {freshnessState.status === 'stale'
                ? 'The active schedule is outdated against the current saved Loan Basic or disbursement basis. Verify, then use the explicit Build action to regenerate.'
                : 'Schedule freshness is unverified because no reliable generated-basis comparison is available. Verify before relying on the active schedule.'}
            </span>
          </div>
        )}
        {revisionState.message && (
          <div className={['operations-repayment-status', revisionState.status === 'error' ? 'operations-repayment-status--error' : ''].join(' ').trim()} role={revisionState.status === 'error' ? 'alert' : 'status'}>
            <span>{revisionState.message}</span>
          </div>
        )}
        {refreshState.scheduleError && (
          <div className="operations-repayment-status operations-repayment-status--error" role="alert">
            <span>{refreshState.scheduleError}</span>
            <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={() => setReloadKey((value) => value + 1)}>
              <RefreshCw size={15} aria-hidden="true" /> Retry Schedule Refresh
            </button>
          </div>
        )}
        {refreshState.loanBasicError && (
          <div className="operations-repayment-status operations-repayment-status--error" role="alert">
            <span>{refreshState.loanBasicError}</span>
          </div>
        )}

        <section className="operations-repayment-panel" aria-labelledby="operations-repayment-summary-title">
          <div className="operations-repayment-panel-heading">
            <div className="operations-repayment-summary-heading">
              <h2 id="operations-repayment-summary-title">Repayment Summary</h2>
              {isPartialSim && <span className="operations-repayment-summary-mode">SIM — Interest Only</span>}
              {requestMode && !showRequestPreview && savedState.status === 'ready' && (
                <span className="operations-repayment-summary-mode">Approved Baseline — Build Required</span>
              )}
              {showRequestPreview && <span className="operations-repayment-summary-mode">Further Disbursement Preview</span>}
            </div>
            <div className="operations-repayment-actions">
              {checkerEditAllowed && !checkerEditMode && (
                <button
                  type="button"
                  className="operations-repayment-button operations-repayment-button--secondary"
                  onClick={handleCheckerEdit}
                >
                  Edit
                </button>
              )}
              {checkerEditAllowed && checkerEditMode && (
                <button
                  type="button"
                  className="operations-repayment-button operations-repayment-button--secondary"
                  onClick={handleCheckerCancel}
                  disabled={busy}
                >
                  Cancel Edit
                </button>
              )}
              <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={handleVerify} disabled={verifyDisabled || verifyState.status === 'loading'}>
                {verifyState.status === 'loading' ? 'Verifying…' : 'Verify'}
              </button>
              <button type="button" className="operations-repayment-button operations-repayment-button--primary" onClick={handleBuild} disabled={requestMode ? (actionsDisabled || buildState.status === 'loading') : buildDisabled || regenerationSafety.status !== 'clear'} title={buildProtectionReason || undefined}>
                {buildState.status === 'loading' ? 'Building…' : 'Build'}
              </button>
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary"
                onClick={handleOpenRevision}
                disabled={!canRevise || actionsDisabled}
                title={!canRevise
                  ? (isPartialSim
                    ? 'Interest Rate Revision is unavailable for partial SIM. Update saved Loan Basic and use the permitted regeneration flow.'
                    : freshnessState.status !== 'fresh'
                      ? 'Verify the active schedule before revising the interest rate.'
                      : 'A persisted active repayment schedule is required.')
                  : 'Revise the active schedule interest rate'}
              >
                Revise Interest Rate
              </button>
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary operations-repayment-button--kfs"
                onClick={handleOpenKfs}
                disabled={!canGenerateKfs}
                title={!canGenerateKfs ? 'A final approved decision, assigned Maker, saved schedule and saved fees are required.' : 'Verify and generate the KFS from saved backend data'}
              >
                <FileCheck size={15} aria-hidden="true" /> Verify &amp; Generate KFS
              </button>
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary operations-repayment-button--kfs"
                onClick={() => setKfsViewerOpen(true)}
                disabled={!kfsState.existingDocument}
                title={!kfsState.existingDocument ? 'No saved KFS is available.' : 'View the saved KFS PDF'}
              >
                <Eye size={15} aria-hidden="true" /> View KFS
              </button>
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary operations-repayment-button--kfs"
                onClick={handleGenerateLoanAgreement}
                disabled={!kfsState.existingDocument || agreementState.status === 'loading' || busy}
                title={!kfsState.existingDocument ? 'Generate and save the KFS before generating the loan agreement.' : 'Generate the loan agreement from the saved Word master'}
              >
                <FileText size={15} aria-hidden="true" />
                {agreementState.status === 'loading' ? 'Generating Agreement…' : 'Generate Loan Agreement'}
              </button>
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary operations-repayment-button--kfs"
                onClick={() => setAgreementViewerOpen(true)}
                disabled={!agreementPreviewUrl}
                title={!agreementPreviewUrl ? 'Generate the loan agreement first.' : 'View the generated loan agreement PDF'}
              >
                <Eye size={15} aria-hidden="true" /> View Loan Agreement
              </button>
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary"
                onClick={() => handleExport('share')}
                disabled={exportDisabled}
                title={!exportModel.complete ? (exportValidationMessage || 'A complete schedule is required before sharing.') : 'Share the repayment schedule PDF'}
              >
                <Share2 size={15} aria-hidden="true" /> {exportState.status === 'loading' && exportState.action === 'share' ? 'Preparing PDF…' : 'Share'}
              </button>
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary"
                onClick={() => handleExport('download')}
                disabled={exportDisabled}
                title={!exportModel.complete ? (exportValidationMessage || 'A complete schedule is required before downloading.') : 'Download the repayment schedule PDF'}
              >
                <Download size={15} aria-hidden="true" /> {exportState.status === 'loading' && exportState.action === 'download' ? 'Downloading…' : 'Download'}
              </button>
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary"
                onClick={() => handleSoaAction('generate')}
                disabled={soaGenerateDisabled}
                title={soaGenerateDisabled
                  ? 'A saved Loan Basic record and repayment schedule details are required for SOA.'
                  : 'Generate and save the Statement of Account PDF'}
              >
                <FileText size={15} aria-hidden="true" />
                {soaState.status === 'loading' && soaState.action === 'generate' ? 'Generating SOA…' : 'Generate SOA'}
              </button>
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary"
                onClick={() => handleSoaAction('view')}
                disabled={soaViewDisabled}
                title={soaViewDisabled
                  ? (soaDocumentBinding.status === 'mismatch'
                    ? 'The saved SOA references a different repayment schedule. Regenerate the SOA.'
                    : 'Generate SOA first to enable viewing the saved Statement of Account.')
                  : 'View the saved Statement of Account PDF'}
              >
                <Eye size={15} aria-hidden="true" />
                {soaState.status === 'loading' && soaState.action === 'view' ? 'Opening SOA…' : 'View SOA'}
              </button>
            </div>
          </div>
          {exportValidationMessage && <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">{exportValidationMessage}</p>}
          {exportState.error && <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">{exportState.error}</p>}
          {soaState.error && <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">{soaState.error}</p>}
          {soaDocumentBinding.status === 'mismatch' && (
            <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">
              The saved SOA references a different repayment schedule. Regenerate it after confirming the current schedule.
            </p>
          )}
          {isPartialSim && (
            <p className="operations-repayment-revision-helper" role="note">
              Interest Rate Revision is unavailable for partial SIM.
            </p>
          )}
          {kfsState.error && <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">{kfsState.error}</p>}
          {agreementState.error && <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">{agreementState.error}</p>}
          {agreementState.status === 'ready' && (
            <p className="operations-repayment-kfs-status" role="status">
              {agreementState.kind === 'secured' ? 'Secured' : 'Unsecured'} loan agreement is ready to view.
            </p>
          )}
          {savedState.status === 'ready' && kfsData.validationError && (
            <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">{kfsData.validationError}</p>
          )}
          {kfsState.existingDocument && !kfsState.kfsFreshnessInvalidated && (
            <p className="operations-repayment-kfs-status" role="status">Saved KFS available. Freshness against backend schedule and fees is not versioned.</p>
          )}
          {kfsState.kfsFreshnessInvalidated && (
            <p className="operations-repayment-kfs-status operations-repayment-kfs-status--warning" role="status">
              {scheduleVerifiedForKfs
                ? (kfsState.existingDocument
                  ? 'Existing KFS is outdated. Generate an updated KFS.'
                  : 'Schedule verified. Generate KFS.')
                : 'Verify the repayment schedule before generating KFS.'}
            </p>
          )}
          {!requestMode && (
            <div className="operations-repayment-apr" role="region" aria-label="Operations APR">
              <div>
                <span className="operations-repayment-apr__label">Annual Percentage Rate (APR)</span>
                <strong className="operations-repayment-apr__value">
                  {aprState.value && readAprValue(aprState.value) !== null
                    ? `${(readAprValue(aprState.value) * 100).toFixed(2)}%`
                    : aprState.status === 'loading' ? 'Loading…' : 'Not calculated'}
                </strong>
              </div>
              {aprState.error && <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">{aprState.error}</p>}
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary"
                onClick={() => calculateApr()}
                disabled={aprState.status === 'loading' || workflowLocked || savedState.status !== 'ready' || kfsState.status !== 'ready' || !kfsState.fees}
              >
                {aprState.status === 'loading' ? 'Calculating APR…' : aprState.value ? 'Recalculate APR' : 'Calculate APR'}
              </button>
            </div>
          )}
          <div className="operations-repayment-summary-grid">
            {showRequestPreview ? (
              <>
                <SummaryField label="Revised Principal" value={requestPreviewSummary.principal} type="amount" />
                <SummaryField label="Interest Rate" value={requestPreviewSummary.interestRatePercent} type="percent" />
                <SummaryField label="Remaining Installments" value={requestPreviewSummary.remainingInstallments} type="number" />
                <SummaryField label={requestInstallmentLabel} value={requestPreviewSummary.installmentAmount} type="amount" />
                <SummaryField label="Total Interest" value={requestPreviewTotals.interest} type="amount" />
                <SummaryField label="Total Repayment" value={requestPreviewTotals.emi} type="amount" />
                <SummaryField label="Final Closing Balance" value={requestPreviewTotals.finalClosingBalance} type="amount" />
                <SummaryField label="Effective EMI Date" value={requestPreviewSummary.effectiveEmiDate} type="date" />
                <SummaryField label="Maturity Date" value={requestPreviewSummary.maturityDate} type="date" />
                <SummaryField label="Current Disbursement Date" value={requestPreviewSummary.disbursementDate} type="date" />
                <SummaryField label="Source Schedule ID" value={requestPreviewSummary.sourceScheduleId} type="number" />
                <SummaryField label="Loan Start Date" value={readValue(savedLoanBasic, 'loanStartDate', 'LoanStartDate')} type="date" />
              </>
            ) : SUMMARY_FIELDS.map(([label, field, type]) => (
              <SummaryField
                key={field}
                label={label === 'Monthly EMI' ? savedInstallmentLabel : label}
                value={readValue(schedule, field, field[0].toUpperCase() + field.slice(1))}
                type={type}
              />
            ))}
          </div>
        </section>

        {!requestMode && <section className="operations-repayment-panel" aria-labelledby="operations-repayment-bpi-title">
          <div className="operations-repayment-panel-heading">
            <div>
              <h2 id="operations-repayment-bpi-title">BPI Details</h2>
            </div>
          </div>
          <div className="operations-repayment-summary-grid operations-repayment-summary-grid--bpi">
            {BPI_FIELDS.map(([label, field, type]) => <SummaryField key={field} label={label} value={readValue(schedule, field, field[0].toUpperCase() + field.slice(1))} type={type} />)}
          </div>
        </section>}

        {boundaryHistoryEnabled && boundaryState.status === 'error' && boundaryState.error && (
          <div className="operations-repayment-status operations-repayment-status--warning" role="status">
            <TriangleAlert size={17} aria-hidden="true" />
            <span>{boundaryState.error} Showing the active continuous schedule.</span>
          </div>
        )}
        {boundaryHistoryEnabled && boundaryState.status === 'empty' && (
          <div className="operations-repayment-status operations-repayment-status--warning" role="status">
            <TriangleAlert size={17} aria-hidden="true" />
            <span>Disbursement boundary history is unavailable for this schedule. Showing the authoritative continuous schedule without fabricated markers.</span>
          </div>
        )}

        <ContinuousRepaymentSchedule
          details={displayedDetails}
          boundaries={displayedBoundaries}
          previewMarkers={previewMarkers}
          loading={boundaryState.status === 'loading' || savedState.status === 'loading'}
          isPreview={showRequestPreview}
          totals={showRequestPreview ? requestPreviewTotals : totals}
        />

        <section className="operations-repayment-panel" aria-labelledby="operations-repayment-history-title">
          <div className="operations-repayment-panel-heading">
            <div>
              <h2 id="operations-repayment-history-title">Interest Rate Revision History</h2>
              <p>Backend-confirmed rate changes for this application product.</p>
            </div>
          </div>
          {historyState.status === 'loading' && <div className="operations-repayment-history-state" role="status">Loading revision history…</div>}
          {historyState.status === 'error' && (
            <div className="operations-repayment-history-state operations-repayment-history-state--error" role="alert">
              <span>{historyState.error}</span>
              <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={() => setHistoryReloadKey((value) => value + 1)}>
                <RefreshCw size={15} aria-hidden="true" /> Retry
              </button>
            </div>
          )}
          {historyState.status === 'empty' && <div className="operations-repayment-history-state" role="status">No interest rate revisions found.</div>}
          {historyState.status === 'ready' && (
            <div className="operations-repayment-table-wrap">
              <table className="operations-repayment-table operations-repayment-history-table">
                <thead>
                  <tr>
                    <th>Previous ROI</th>
                    <th>Revised ROI</th>
                    <th>Requested Effective Date</th>
                    <th>Applied EMI Date</th>
                    <th>Adjustment</th>
                    <th>Frozen EMIs</th>
                    <th>Revised EMI</th>
                    <th>Revised Tenure</th>
                    <th>Created Date</th>
                  </tr>
                </thead>
                <tbody>
                  {historyState.items.map((item, index) => (
                    <tr key={readValue(item, 'operationsInterestRateChangeId', 'OperationsInterestRateChangeId') ?? `history-${index}`}>
                      <td>{formatPercentValue(readValue(item, 'oldInterestRatePercent', 'OldInterestRatePercent'))}</td>
                      <td>{formatPercentValue(readValue(item, 'newInterestRatePercent', 'NewInterestRatePercent'))}</td>
                      <td>{formatScheduleDate(readValue(item, 'effectiveFromDate', 'EffectiveFromDate'))}</td>
                      <td>{formatScheduleDate(readValue(item, 'appliedFromEmiDate', 'AppliedFromEmiDate'))}</td>
                      <td>{readValue(item, 'adjustmentType', 'AdjustmentType') || '—'}</td>
                      <td>{formatNumber(readValue(item, 'frozenEmiCount', 'FrozenEmiCount'))}</td>
                      <td>{formatAmount(readValue(item, 'resultMonthlyEmi', 'ResultMonthlyEmi'))}</td>
                      <td>{formatTenureMonths(readValue(item, 'resultTenureMonths', 'ResultTenureMonths'))}</td>
                      <td>{formatScheduleDate(readValue(item, 'createdAt', 'CreatedAt'))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {revisionState.status === 'success' && revisionState.rateChange && (
          <div className="operations-repayment-status" role="status">
            <span>
              Applied from EMI {formatNumber(readValue(revisionState.rateChange, 'appliedFromEmiNo', 'AppliedFromEmiNo'))} on {formatScheduleDate(readValue(revisionState.rateChange, 'appliedFromEmiDate', 'AppliedFromEmiDate'))}. Frozen EMIs: {formatNumber(readValue(revisionState.rateChange, 'frozenEmiCount', 'FrozenEmiCount'))}.
            </span>
          </div>
        )}

        {kfsModalOpen && (
          <div className="operations-repayment-kfs-modal" role="dialog" aria-modal="true" aria-labelledby="operations-repayment-kfs-title">
            <div className="operations-repayment-kfs-modal__window">
              <header className="operations-repayment-kfs-modal__header">
                <div>
                  <h2 id="operations-repayment-kfs-title">Verify &amp; Generate KFS</h2>
                  <p>Financial values are read-only and sourced from the saved repayment schedule and Operations Fees.</p>
                </div>
                <button type="button" onClick={() => setKfsModalOpen(false)} aria-label="Close KFS verification modal">Close</button>
              </header>
              <div className="operations-repayment-kfs-modal__body">
                <KfsReport
                  verificationData={application}
                  applicationProductDetailsId={requestPayload.applicationProductDetailsId}
                  agentCustomerId={requestPayload.agentCustomerId}
                  creditDecision={kfsState.decision}
                  operationsData={kfsData}
                  onPdfPersisted={handleKfsPersisted}
                />
              </div>
            </div>
          </div>
        )}

        {kfsViewerOpen && (
          <OperationsDocumentViewer
            application={{ ...application, applicationProductDetailsId: requestPayload.applicationProductDetailsId }}
            type="kfs"
            onClose={() => setKfsViewerOpen(false)}
          />
        )}

        {agreementViewerOpen && (
          <div className="operations-repayment-kfs-modal" role="dialog" aria-modal="true" aria-labelledby="operations-repayment-agreement-title">
            <div className="operations-repayment-kfs-modal__window operations-repayment-soa-viewer">
              <header className="operations-repayment-kfs-modal__header">
                <div>
                  <h2 id="operations-repayment-agreement-title">Loan Agreement</h2>
                  <p>{agreementPreviewFileName}</p>
                </div>
                <div className="operations-repayment-soa-viewer__actions">
                  <button
                    type="button"
                    onClick={() => {
                      if (!agreementPreviewUrl) return;
                      const link = document.createElement('a');
                      link.href = agreementPreviewUrl;
                      link.download = agreementPreviewFileName;
                      link.click();
                    }}
                  >
                    Download
                  </button>
                  <button type="button" onClick={closeAgreementViewer} aria-label="Close loan agreement viewer">Close</button>
                </div>
              </header>
              <div className="operations-repayment-kfs-modal__body operations-repayment-soa-viewer__body">
                {agreementPreviewUrl ? (
                  <iframe title="Loan Agreement PDF" src={agreementPreviewUrl} className="operations-repayment-soa-viewer__frame" />
                ) : (
                  <p className="operations-repayment-kfs-status" role="status">Preparing Loan Agreement…</p>
                )}
              </div>
            </div>
          </div>
        )}

        {soaViewerOpen && (
          <div className="operations-repayment-kfs-modal" role="dialog" aria-modal="true" aria-labelledby="operations-repayment-soa-title">
            <div className="operations-repayment-kfs-modal__window operations-repayment-soa-viewer">
              <header className="operations-repayment-kfs-modal__header">
                <div>
                  <h2 id="operations-repayment-soa-title">Statement Of Account</h2>
                  <p>{soaPreviewFileName}</p>
                </div>
                <div className="operations-repayment-soa-viewer__actions">
                  <button type="button" onClick={closeSoaViewer} aria-label="Close SOA viewer">Close</button>
                </div>
              </header>
              <div className="operations-repayment-kfs-modal__body operations-repayment-soa-viewer__body">
                {soaPreviewUrl ? (
                  <iframe title="Statement of Account PDF" src={soaPreviewUrl} className="operations-repayment-soa-viewer__frame" />
                ) : (
                  <p className="operations-repayment-kfs-status" role="status">Preparing Statement of Account…</p>
                )}
              </div>
            </div>
          </div>
        )}

        {revisionModalOpen && (
          <div className="operations-repayment-kfs-modal" role="dialog" aria-modal="true" aria-labelledby="operations-repayment-revision-title">
            <form className="operations-repayment-kfs-modal__window operations-repayment-revision-modal" onSubmit={handleRevise}>
              <header className="operations-repayment-kfs-modal__header">
                <div>
                  <h2 id="operations-repayment-revision-title">Revise Interest Rate</h2>
                  <p>Backend recalculates the remaining repayment schedule.</p>
                </div>
                <button type="button" onClick={() => setRevisionModalOpen(false)} disabled={revisionState.status === 'loading'}>Close</button>
              </header>
              <div className="operations-repayment-revision-modal__body">
                {revisionState.status === 'error' && <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">{revisionState.message}</p>}
                <label>
                  <span>Current Interest Rate</span>
                  <input type="text" value={formatPercentValue(scheduleRatePercent(schedule))} readOnly aria-readonly="true" />
                </label>
                <label>
                  <span>New Interest Rate (%)</span>
                  <input
                    type="number"
                    min="0.000001"
                    step="any"
                    value={revisionForm.newInterestRatePercent}
                    onChange={(event) => setRevisionForm((current) => ({ ...current, newInterestRatePercent: event.target.value }))}
                    required
                  />
                </label>
                <label>
                  <span>Effective From Date</span>
                  <input
                    type="date"
                    value={revisionForm.effectiveFromDate}
                    onChange={(event) => setRevisionForm((current) => ({ ...current, effectiveFromDate: event.target.value }))}
                    required
                  />
                </label>
                <label>
                  <span>Adjustment Type</span>
                  <select value={revisionForm.adjustmentType} onChange={(event) => setRevisionForm((current) => ({ ...current, adjustmentType: event.target.value }))} required>
                    <option value={ADJUSTMENT_TYPES.INCREASE_EMI}>Increase EMI</option>
                    <option value={ADJUSTMENT_TYPES.INCREASE_TENURE}>Increase Tenure</option>
                  </select>
                </label>
                {revisionForm.adjustmentType === ADJUSTMENT_TYPES.INCREASE_TENURE && (
                  <p className="operations-repayment-revision-warning" role="note">The backend may create a higher payoff installment if the existing EMI cannot cover the revised interest.</p>
                )}
                <label>
                  <span>Remarks (optional)</span>
                  <textarea value={revisionForm.remarks} onChange={(event) => setRevisionForm((current) => ({ ...current, remarks: event.target.value }))} rows={3} />
                </label>
              </div>
              <footer className="operations-repayment-revision-modal__footer">
                <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={() => setRevisionModalOpen(false)} disabled={revisionState.status === 'loading'}>Cancel</button>
                <button type="submit" className="operations-repayment-button operations-repayment-button--primary" disabled={revisionState.status === 'loading'}>
                  {revisionState.status === 'loading' ? 'Confirming…' : 'Confirm Revision'}
                </button>
              </footer>
            </form>
          </div>
        )}

        <footer className="operations-repayment-footer">
      <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={() => navigate(buildContextRoute(ROUTES.MAKER_FEES))}>
            <ArrowLeft size={16} aria-hidden="true" /> Back
          </button>
      <button
        type="button"
        className="operations-repayment-button operations-repayment-button--primary"
        onClick={handleContinue}
        disabled={!canContinue || submissionValidationState === 'loading'}
        title={!canContinue ? 'Build a valid, fresh request preview before continuing.' : undefined}
      >
            {submissionValidationState === 'loading' ? 'Validating…' : 'Continue'} <ArrowRight size={16} aria-hidden="true" />
          </button>
        </footer>
        <OperationsSubmissionValidationModal
          validation={submissionValidationError}
          onClose={() => setSubmissionValidationError(null)}
        />
      </div>
    </OperationsLayout>
  );
}

export default function RepaymentSchedule() {
  const { isFurtherDisbursement } = useOperationsApplication();
  return <InitialRepaymentSchedule requestMode={isFurtherDisbursement} />;
}
