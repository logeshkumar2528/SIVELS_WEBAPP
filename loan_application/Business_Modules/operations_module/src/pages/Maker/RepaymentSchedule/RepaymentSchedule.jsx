import { ArrowLeft, ArrowRight, CheckCircle2, Eye, FileCheck, RefreshCw, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import backOfficeService from '../../../../../back_office/src/back-office/api/backOfficeService';
import { getStoredUser } from '../../../../../../Core/src/auth/session';
import { formatIndianAmount } from '../../../../../../Core/src/utils/amountHelper';
import approvalDocumentService from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import { buildApplicationRoute, ROUTES } from '../../../config/routeConfig';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import OperationsWorkflowSteps from '../../../components/OperationsWorkflowSteps';
import OperationsLayout from '../../../layouts/OperationsLayout';
import OperationsDocumentViewer from '../../../components/OperationsDocumentViewer';
import operationsFeesService from '../../../services/operationsFeesService';
import operationsLoanBasicDetailsService from '../../../services/operationsLoanBasicDetailsService';
import operationsRepaymentScheduleService, {
  getRepaymentScheduleApiErrorMessage,
} from '../../../services/operationsRepaymentScheduleService';
import {
  buildOperationsKfsData,
  resolveMakerStaffId,
} from './operationsKfsAdapter';
import KfsReport from '../../../../../../Core/src/features/approval-documents/components/KfsReport/KfsReport';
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
  ['Schedule Version', 'scheduleVersion', 'number'],
];

const BPI_FIELDS = [
  ['Allow BPI', 'allowBPI', 'boolean'],
  ['BPI Period End Date', 'bpiPeriodEndDate', 'date'],
  ['BPI Days', 'bpiDays', 'number'],
  ['Broken Period Interest', 'brokenPeriodInterest', 'amount'],
  ['Total Interest Including BPI', 'totalInterestInclBpi', 'amount'],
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

function decimalToScaled(value, scale = 6) {
  if (value === null || value === undefined || String(value).trim() === '') return 0n;
  const text = String(value).trim();
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  const fractionText = fraction.replace(/\D/g, '').slice(0, scale).padEnd(scale, '0');
  const scaled = (BigInt(whole.replace(/\D/g, '') || '0') * (10n ** BigInt(scale))) + BigInt(fractionText || '0');
  return negative ? -scaled : scaled;
}

function sumBackendAmounts(rows, field) {
  const scale = 6;
  const total = rows.reduce((sum, row) => sum + decimalToScaled(readValue(row, field, field[0].toUpperCase() + field.slice(1)), scale), 0n);
  const negative = total < 0n;
  const absolute = negative ? -total : total;
  const factor = 10n ** BigInt(scale);
  const whole = absolute / factor;
  const fraction = String(absolute % factor).padStart(scale, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole.toString()}${fraction ? `.${fraction}` : ''}`;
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
      : type === 'date'
        ? formatScheduleDate(value)
        : type === 'boolean'
          ? formatBoolean(value)
          : formatNumber(value);
  return (
    <div className="operations-repayment-summary-field">
      <span>{label}</span>
      <strong>{display}</strong>
    </div>
  );
}

export default function RepaymentSchedule() {
  const navigate = useNavigate();
  const { applicationId, application, profile, profileLoading, profileError } = useOperationsApplication();
  const [ids, setIds] = useState({ agentCustomerId: null, applicationProductDetailsId: null, operationsUserId: null });
  const [savedState, setSavedState] = useState({ status: 'idle', schedule: null, details: [], error: '' });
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
    error: '',
    verificationInvalidated: false,
  });
  const [kfsModalOpen, setKfsModalOpen] = useState(false);
  const [kfsViewerOpen, setKfsViewerOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const requestSequenceRef = useRef(0);
  const kfsRequestSequenceRef = useRef(0);
  const revisionSubmittingRef = useRef(false);

  const agentCustomerId = application?.agentCustomerId || applicationId;
  const contextProductId = application?.applicationProductDetailsId || application?.ApplicationProductDetailsId || null;
  const operationsUserId = resolveOperationsUserId(profile);
  const storedUser = getStoredUser(['MAKER', 'CHECKER']) || {};
  const makerStaffId = resolveMakerStaffId(profile, storedUser);

  const loadHistory = useCallback(async (customerId, productId) => {
    if (!customerId || !productId) {
      setHistoryState({ status: 'idle', items: [], error: '' });
      return;
    }

    setHistoryState({ status: 'loading', items: [], error: '' });
    try {
      const items = await operationsRepaymentScheduleService.getInterestRateChangesByCustomer(customerId, productId);
      setHistoryState({ status: items.length ? 'ready' : 'empty', items, error: '' });
    } catch (error) {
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
      setSavedState({ status: 'loading', schedule: null, details: [], error: '' });
      setVerifyState({ status: 'idle', message: '' });
      setBuildState({ status: 'idle', message: '' });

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

        const response = await operationsRepaymentScheduleService.getByCustomer(agentCustomerId, productId);
        if (!active || requestId !== requestSequenceRef.current) return;

        if (response == null) {
          setSavedState({ status: 'empty', schedule: null, details: [], error: '' });
          return;
        }

        const validated = validateScheduleResponse(response, agentCustomerId, productId);
        if (!validated.valid) throw new Error(validated.error);
        setSavedState({ status: 'ready', schedule: validated.value.schedule, details: validated.value.details, error: '' });
      } catch (error) {
        if (!active || requestId !== requestSequenceRef.current) return;
        setSavedState((current) => ({
          status: 'error',
          schedule: current.schedule,
          details: current.details,
          error: getRepaymentScheduleApiErrorMessage(error, 'Unable to load the repayment schedule.'),
        }));
      }
    };

    loadSavedSchedule();
    return () => { active = false; };
  }, [agentCustomerId, application, contextProductId, operationsUserId, profileError, profileLoading, reloadKey]);

  useEffect(() => {
    const productId = ids.applicationProductDetailsId || contextProductId;
    loadHistory(agentCustomerId, productId);
  }, [agentCustomerId, contextProductId, historyReloadKey, ids.applicationProductDetailsId, loadHistory]);

  useEffect(() => {
    const productId = ids.applicationProductDetailsId || contextProductId;
    if (savedState.status !== 'ready' || !agentCustomerId || !productId) {
      setKfsState((current) => ({ ...current, status: 'idle', error: '' }));
      return undefined;
    }

    const requestId = ++kfsRequestSequenceRef.current;
    let active = true;
    setKfsState((current) => ({ ...current, status: 'loading', error: '' }));

    const loadKfsDependencies = async () => {
      const [decisionResult, feesResult, documentResult] = await Promise.allSettled([
        approvalDocumentService.getLatestCreditDecision(agentCustomerId),
        operationsFeesService.getByCustomer(agentCustomerId, productId),
        approvalDocumentService.getApplicationDocument(productId, 'KFS'),
      ]);

      if (!active || requestId !== kfsRequestSequenceRef.current) return;

      const errors = [];
      if (decisionResult.status === 'rejected') errors.push('Unable to load the latest approved credit decision.');
      if (feesResult.status === 'rejected') errors.push('Unable to load saved Operations Fees.');
      if (documentResult.status === 'rejected') errors.push('Unable to verify whether a saved KFS exists.');

      setKfsState((current) => ({
        ...current,
        status: errors.length ? 'error' : 'ready',
        decision: decisionResult.status === 'fulfilled' ? decisionResult.value : null,
        fees: feesResult.status === 'fulfilled' ? feesResult.value : null,
        existingDocument: documentResult.status === 'fulfilled' ? documentResult.value : null,
        error: errors.join(' '),
      }));
    };

    loadKfsDependencies();
    return () => {
      active = false;
    };
  }, [agentCustomerId, contextProductId, ids.applicationProductDetailsId, makerStaffId, savedState.status]);

  const requestPayload = useMemo(() => ({
    agentCustomerId: ids.agentCustomerId == null ? null : Number(ids.agentCustomerId),
    applicationProductDetailsId: ids.applicationProductDetailsId == null ? null : Number(ids.applicationProductDetailsId),
    createdBy: ids.operationsUserId == null ? null : Number(ids.operationsUserId),
    remarks: '',
  }), [ids]);

  const totals = useMemo(() => ({
    principal: sumBackendAmounts(savedState.details, 'principalAmount'),
    emi: sumBackendAmounts(savedState.details, 'emiAmount'),
  }), [savedState.details]);
  const busy = savedState.status === 'loading' || verifyState.status === 'loading' || buildState.status === 'loading';
  const actionsDisabled = busy || revisionState.status === 'loading' || savedState.status === 'error' || !requestPayload.agentCustomerId || !requestPayload.applicationProductDetailsId || !requestPayload.createdBy;
  const canRevise = savedState.status === 'ready' && savedState.schedule?.isActive === true;
  const kfsData = useMemo(() => buildOperationsKfsData({
    application,
    decision: kfsState.decision,
    schedule: savedState.schedule,
    details: savedState.details,
    fees: kfsState.fees,
    agentCustomerId: requestPayload.agentCustomerId,
    applicationProductDetailsId: requestPayload.applicationProductDetailsId,
    makerStaffId,
    invalidated: kfsState.verificationInvalidated,
  }), [
    application,
    kfsState.decision,
    kfsState.fees,
    kfsState.verificationInvalidated,
    makerStaffId,
    requestPayload.agentCustomerId,
    requestPayload.applicationProductDetailsId,
    savedState.details,
    savedState.schedule,
  ]);
  const canGenerateKfs = kfsState.status === 'ready' && kfsData.isEligible;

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
    if (!canGenerateKfs || kfsModalOpen) return;
    setKfsModalOpen(true);
  };

  const handleKfsPersisted = (document) => {
    setKfsState((current) => ({
      ...current,
      existingDocument: document || current.existingDocument || { documentType: 'KFS' },
      verificationInvalidated: false,
    }));
    setKfsModalOpen(false);
    toast.success('KFS generated and stored successfully.');
  };

  const handleRevise = async (event) => {
    event.preventDefault();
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
      const revised = validateScheduleResponse(
        response,
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId
      );
      if (!revised.valid) throw new Error(revised.error);

      const normalizedRevision = unwrapScheduleResponse(response);
      setSavedState({
        status: 'ready',
        schedule: revised.value.schedule,
        details: revised.value.details,
        error: '',
      });
      setRevisionState({
        status: 'success',
        message: 'Interest rate revision completed successfully.',
        rateChange: normalizedRevision.rateChange,
      });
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

      if (scheduleResult.status === 'fulfilled' && scheduleResult.value != null) {
        const refreshed = validateScheduleResponse(
          scheduleResult.value,
          requestPayload.agentCustomerId,
          requestPayload.applicationProductDetailsId
        );
        if (refreshed.valid) {
          setSavedState({ status: 'ready', schedule: refreshed.value.schedule, details: refreshed.value.details, error: '' });
        } else {
          setRefreshState((current) => ({ ...current, scheduleError: refreshed.error }));
        }
      } else {
        setRefreshState((current) => ({
          ...current,
          scheduleError: 'Revision succeeded, but the latest active repayment schedule could not be refreshed.',
        }));
      }

      if (loanBasicResult.status === 'rejected' || loanBasicResult.value == null) {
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

  const handleVerify = async () => {
    if (actionsDisabled || verifyState.status === 'loading') return;
    const requestId = requestSequenceRef.current;
    setVerifyState({ status: 'loading', message: '' });
    try {
      const savedResponse = await operationsRepaymentScheduleService.getByCustomer(
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId
      );
      if (requestId !== requestSequenceRef.current) return;
      if (savedResponse == null) {
        setSavedState({ status: 'empty', schedule: null, details: [], error: '' });
        setVerifyState({ status: 'ready', message: 'No saved repayment schedule. Click Build to generate.' });
        return;
      }

      const saved = validateScheduleResponse(savedResponse, requestPayload.agentCustomerId, requestPayload.applicationProductDetailsId);
      if (!saved.valid) throw new Error(saved.error);
      setSavedState({ status: 'ready', schedule: saved.value.schedule, details: saved.value.details, error: '' });

      const previewResponse = await operationsRepaymentScheduleService.preview(requestPayload);
      if (requestId !== requestSequenceRef.current) return;
      const preview = validateScheduleResponse(previewResponse, requestPayload.agentCustomerId, requestPayload.applicationProductDetailsId);
      if (!preview.valid) throw new Error(preview.error);

      const changed = JSON.stringify(comparableSchedule(saved.value)) !== JSON.stringify(comparableSchedule(preview.value));
      if (changed) {
        setKfsState((current) => ({ ...current, verificationInvalidated: true }));
      }
      setVerifyState({
        status: 'ready',
        message: changed ? 'Changes detected. Click Build to regenerate.' : 'Repayment schedule is up to date.',
      });
    } catch (error) {
      if (requestId !== requestSequenceRef.current) return;
      setVerifyState({ status: 'error', message: getRepaymentScheduleApiErrorMessage(error, 'Verification failed. Please retry.') });
    }
  };

  const handleBuild = async () => {
    if (actionsDisabled || buildState.status === 'loading') return;
    const requestId = requestSequenceRef.current;
    let generated = false;
    setKfsState((current) => ({ ...current, verificationInvalidated: true }));
    setBuildState({ status: 'loading', message: '' });
    try {
      if (!requestPayload.agentCustomerId || !requestPayload.applicationProductDetailsId || !requestPayload.createdBy) {
        throw new Error('Required application and staff identifiers are unavailable.');
      }
      const generatedResponse = await operationsRepaymentScheduleService.generate(requestPayload);
      generated = true;
      const generatedSchedule = validateScheduleResponse(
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
      const refreshed = validateScheduleResponse(
        refreshedResponse,
        requestPayload.agentCustomerId,
        requestPayload.applicationProductDetailsId
      );
      if (!refreshed.valid) throw new Error(`Repayment schedule was generated successfully, but refresh failed: ${refreshed.error}`);

      setSavedState({ status: 'ready', schedule: refreshed.value.schedule, details: refreshed.value.details, error: '' });
      setVerifyState({ status: 'idle', message: '' });
      setKfsState((current) => ({ ...current, verificationInvalidated: false }));
      setBuildState({ status: 'ready', message: 'Repayment schedule generated and refreshed successfully.' });
      toast.success('Repayment schedule generated successfully.');
    } catch (error) {
      if (requestId !== requestSequenceRef.current) return;
      const message = generated
        ? `Repayment schedule generated successfully, but saved-schedule refresh failed. ${getRepaymentScheduleApiErrorMessage(error, 'Retry the saved schedule refresh.')}`
        : getRepaymentScheduleApiErrorMessage(error, 'Unable to generate the repayment schedule.');
      setBuildState({ status: 'error', message });
      toast.error(message);
    }
  };

  const schedule = savedState.schedule;
  const details = savedState.details;

  return (
    <OperationsLayout title="Repayment Schedule" subtitle="Operations Maker workflow">
      <div className="operations-repayment-page">
        <OperationsWorkflowSteps
          activeStepId="repayment-schedule"
          applicationId={applicationId}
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
            <div>
              <h2 id="operations-repayment-summary-title">Repayment Summary</h2>
            </div>
            <div className="operations-repayment-actions">
              <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={handleVerify} disabled={actionsDisabled || verifyState.status === 'loading'}>
                {verifyState.status === 'loading' ? 'Verifying…' : 'Verify'}
              </button>
              <button type="button" className="operations-repayment-button operations-repayment-button--primary" onClick={handleBuild} disabled={actionsDisabled || buildState.status === 'loading'}>
                {buildState.status === 'loading' ? 'Building…' : 'Build'}
              </button>
              <button
                type="button"
                className="operations-repayment-button operations-repayment-button--secondary"
                onClick={handleOpenRevision}
                disabled={!canRevise || actionsDisabled}
                title={!canRevise ? 'A persisted active repayment schedule is required.' : 'Revise the active schedule interest rate'}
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
            </div>
          </div>
          {kfsState.error && <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">{kfsState.error}</p>}
          {savedState.status === 'ready' && kfsData.validationError && (
            <p className="operations-repayment-kfs-status operations-repayment-kfs-status--error" role="alert">{kfsData.validationError}</p>
          )}
          {kfsState.existingDocument && !kfsState.verificationInvalidated && (
            <p className="operations-repayment-kfs-status" role="status">Saved KFS available. Freshness against backend schedule and fees is not versioned.</p>
          )}
          {kfsState.verificationInvalidated && (
            <p className="operations-repayment-kfs-status operations-repayment-kfs-status--warning" role="status">The repayment schedule changed or has an unconfirmed preview. Verify and regenerate the KFS before using it.</p>
          )}
          <div className="operations-repayment-summary-grid">
            {SUMMARY_FIELDS.map(([label, field, type]) => <SummaryField key={field} label={label} value={readValue(schedule, field, field[0].toUpperCase() + field.slice(1))} type={type} />)}
          </div>
        </section>

        <section className="operations-repayment-panel" aria-labelledby="operations-repayment-bpi-title">
          <div className="operations-repayment-panel-heading">
            <div>
              <h2 id="operations-repayment-bpi-title">BPI Details</h2>
            </div>
          </div>
          <div className="operations-repayment-summary-grid operations-repayment-summary-grid--bpi">
            {BPI_FIELDS.map(([label, field, type]) => <SummaryField key={field} label={label} value={readValue(schedule, field, field[0].toUpperCase() + field.slice(1))} type={type} />)}
          </div>
        </section>

        <section className="operations-repayment-panel" aria-labelledby="operations-repayment-table-title">
          <div className="operations-repayment-panel-heading">
            <div>
              <h2 id="operations-repayment-table-title">Amortization Schedule</h2>
            </div>
          </div>
          <div className="operations-repayment-table-wrap">
            <table className="operations-repayment-table">
              <thead>
                <tr><th>Installment</th><th>Date</th><th>Interest</th><th>Principal</th><th>EMI</th><th>Closing</th></tr>
              </thead>
              <tbody>
                {details.length === 0 ? (
                  <tr><td colSpan={6} className="operations-repayment-empty-cell">No repayment schedule rows available.</td></tr>
                ) : details.map((detail, index) => (
                  <tr key={`${readValue(detail, 'emiNo', 'EmiNo') ?? 'row'}-${index}`}>
                    <td>{formatNumber(readValue(detail, 'emiNo', 'EmiNo'))}</td>
                    <td>{formatScheduleDate(readValue(detail, 'emiDate', 'EmiDate'))}</td>
                    <td>{formatAmount(readValue(detail, 'interestAmount', 'InterestAmount'))}</td>
                    <td>{formatAmount(readValue(detail, 'principalAmount', 'PrincipalAmount'))}</td>
                    <td>{formatAmount(readValue(detail, 'emiAmount', 'EmiAmount'))}</td>
                    <td>{formatAmount(readValue(detail, 'closingBalance', 'ClosingBalance'))}</td>
                  </tr>
                ))}
              </tbody>
              {details.length > 0 && (
                <tfoot>
                  <tr>
                    <th colSpan={2}>Total</th>
                    <th>{formatAmount(readValue(schedule, 'totalInterestInclBpi', 'TotalInterestInclBpi'))}</th>
                    <th>{formatAmount(totals.principal)}</th>
                    <th>{formatAmount(totals.emi)}</th>
                    <th>—</th>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </section>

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
                    <th>Schedule Version</th>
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
                      <td>{formatNumber(readValue(item, 'resultTenureMonths', 'ResultTenureMonths'))}</td>
                      <td>{formatNumber(readValue(item, 'resultScheduleVersion', 'ResultScheduleVersion'))}</td>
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

        {revisionModalOpen && (
          <div className="operations-repayment-kfs-modal" role="dialog" aria-modal="true" aria-labelledby="operations-repayment-revision-title">
            <form className="operations-repayment-kfs-modal__window operations-repayment-revision-modal" onSubmit={handleRevise}>
              <header className="operations-repayment-kfs-modal__header">
                <div>
                  <h2 id="operations-repayment-revision-title">Revise Interest Rate</h2>
                  <p>Backend recalculates the remaining repayment schedule and creates a new schedule version.</p>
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
          <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={() => navigate(buildApplicationRoute(ROUTES.MAKER_FEES, applicationId))}>
            <ArrowLeft size={16} aria-hidden="true" /> Back
          </button>
          <button type="button" className="operations-repayment-button operations-repayment-button--primary" onClick={() => navigate(buildApplicationRoute(ROUTES.MAKER_COVENANTS, applicationId))}>
            Continue <ArrowRight size={16} aria-hidden="true" />
          </button>
        </footer>
      </div>
    </OperationsLayout>
  );
}
