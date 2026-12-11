import approvalDocumentService from '../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import { getIstCalendarDateString, getIstTodayDateString } from '../../../../Core/src/utils/dateHelper';
import mastersLookupService from './mastersLookupService';
import operationsFeesService from './operationsFeesService';
import operationsLoanBasicDetailsService from './operationsLoanBasicDetailsService';
import operationsRepaymentScheduleService from './operationsRepaymentScheduleService';
import {
  buildCanonicalScheduleBasisRecord,
  getScheduleFreshness,
} from './operationsScheduleFreshness';
import {
  matchesInitialKfsVerification,
  readInitialKfsVerification,
} from '../pages/Maker/RepaymentSchedule/operationsKfsVerification';
import { getManualRowsSignature, mapFeesResponse } from '../pages/Maker/Fees/feesPayload';

const GAP_PRIORITY = Object.freeze([
  'LOAN_START_DATE_REQUIRED',
  'LOAN_START_DATE_MUST_BE_TODAY_IST',
  'REPAYMENT_SCHEDULE',
  'SCHEDULE_FRESHNESS',
  'SCHEDULE_VERIFICATION',
  'KFS_REQUIRED',
  'KFS_OUTDATED_OR_SCHEDULE_MISMATCH',
  'VALIDATION_DATA_RETRIEVAL',
]);

const GAP_PRESENTATIONS = Object.freeze({
  LOAN_START_DATE_REQUIRED: {
    title: 'Loan Start Date Required',
    message: 'Please enter and save the Loan Start Date in Loan Basic Details before submitting to the Checker.',
  },
  LOAN_START_DATE_MUST_BE_TODAY_IST: {
    title: 'Loan Start Date Mismatch',
    message: 'The Loan Start Date must match the current date. Please update the Loan Start Date in Loan Basic Details before submitting to the Checker.',
  },
  REPAYMENT_SCHEDULE: {
    title: 'Repayment Schedule Required',
    message: 'Please build the latest Repayment Schedule before submitting to the Checker.',
  },
  SCHEDULE_FRESHNESS: {
    title: 'Repayment Schedule Outdated',
    message: 'Loan details have been modified. Please build the updated Repayment Schedule before submitting to the Checker.',
  },
  SCHEDULE_VERIFICATION: {
    title: 'Schedule Verification Required',
    message: 'Please verify the latest Repayment Schedule before submitting to the Checker.',
  },
  KFS_REQUIRED: {
    title: 'KFS Required',
    message: 'Please generate and save the KFS before submitting to the Checker.',
  },
  KFS_OUTDATED_OR_SCHEDULE_MISMATCH: {
    title: 'KFS Update Required',
    message: 'The saved KFS does not match the latest Repayment Schedule. Please generate and save the updated KFS.',
  },
  VALIDATION_DATA_RETRIEVAL: {
    title: 'Unable to Validate Application',
    message: 'The latest application details could not be verified. Please try again.',
  },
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

function sameIdentifier(left, right) {
  return left != null && right != null && String(left).trim() === String(right).trim();
}

function positiveNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function isValidCalendarDate(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return Boolean(getIstCalendarDateString(value));
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() + 1 === month
    && date.getUTCDate() === day;
}

function unwrap(value) {
  const payload = value?.value ?? value?.data ?? value?.result ?? value;
  return payload;
}

function getScheduleRecord(value) {
  const payload = unwrap(value);
  const direct = payload?.schedule ?? payload?.Schedule;
  if (direct && typeof direct === 'object') return direct;
  const candidates = Array.isArray(payload)
    ? payload
    : Array.isArray(payload?.items)
      ? payload.items
      : Array.isArray(payload?.Items)
        ? payload.Items
        : payload && typeof payload === 'object'
          ? [payload]
          : [];
  return candidates
    .filter((record) => String(readValue(record, 'isActive', 'IsActive')).toLowerCase() !== 'false')
    .sort((left, right) => Number(readValue(right, 'scheduleVersion', 'ScheduleVersion', 'version', 'Version') || 0)
      - Number(readValue(left, 'scheduleVersion', 'ScheduleVersion', 'version', 'Version') || 0))[0]
    || null;
}

function getScheduleIdentity(schedule) {
  return {
    id: positiveNumber(readValue(
      schedule,
      'operationsRepaymentScheduleId',
      'OperationsRepaymentScheduleId',
      'repaymentScheduleId',
      'RepaymentScheduleId',
      'scheduleId',
      'ScheduleId',
      'id',
      'Id',
    )),
    version: positiveNumber(readValue(schedule, 'scheduleVersion', 'ScheduleVersion', 'version', 'Version')),
  };
}

function getDocumentBinding(document) {
  const sources = [
    document,
    document?.metadata,
    document?.Metadata,
    document?.binding,
    document?.Binding,
  ];
  const find = (...keys) => sources.map((source) => readValue(source, ...keys)).find((value) => value != null) ?? null;
  return {
    id: positiveNumber(find(
      'operationsRepaymentScheduleId',
      'OperationsRepaymentScheduleId',
      'repaymentScheduleId',
      'RepaymentScheduleId',
      'scheduleId',
      'ScheduleId',
      'boundScheduleId',
      'BoundScheduleId',
    )),
    version: positiveNumber(find(
      'scheduleVersion',
      'ScheduleVersion',
      'boundScheduleVersion',
      'BoundScheduleVersion',
    )),
  };
}

export function getKfsScheduleBindingState(document, schedule) {
  if (!document) return { status: 'missing', message: 'No saved KFS document is available.' };
  const active = getScheduleIdentity(schedule);
  const bound = getDocumentBinding(document);
  if (active.id == null || active.version == null || bound.id == null || bound.version == null) {
    return {
      status: 'unverified',
      message: 'The saved KFS document does not expose a verifiable active schedule binding.',
      active,
      bound,
    };
  }
  if (active.id !== bound.id || active.version !== bound.version) {
    return {
      status: 'stale',
      message: 'The saved KFS document is bound to a different repayment schedule version.',
      active,
      bound,
    };
  }
  return { status: 'fresh', message: 'The saved KFS document matches the active repayment schedule.', active, bound };
}

function makeFailure(gap, extra = {}) {
  return { ok: false, gap, ...GAP_PRESENTATIONS[gap], ...extra };
}

export function getSubmissionGapPresentation(gap) {
  return GAP_PRESENTATIONS[String(gap || '').trim().toUpperCase()] || GAP_PRESENTATIONS.VALIDATION_DATA_RETRIEVAL;
}

function pickFirstGap(gaps) {
  return GAP_PRIORITY.find((candidate) => gaps.includes(candidate)) || gaps[0] || 'VALIDATION_DATA_RETRIEVAL';
}

export async function validateInitialSubmissionReadiness({ agentCustomerId, applicationProductDetailsId } = {}) {
  if (!agentCustomerId || !applicationProductDetailsId) return makeFailure('VALIDATION_DATA_RETRIEVAL');

  const results = await Promise.allSettled([
    operationsLoanBasicDetailsService.getByCustomer(agentCustomerId, applicationProductDetailsId),
    operationsFeesService.getByCustomer(agentCustomerId, applicationProductDetailsId),
    operationsRepaymentScheduleService.getByCustomer(agentCustomerId, applicationProductDetailsId),
    mastersLookupService.getScheduleMethods(),
    approvalDocumentService.getApplicationDocument(applicationProductDetailsId, 'KFS'),
  ]);
  const [basicResult, feesResult, scheduleResult, methodResult, kfsResult] = results;

  if (basicResult.status === 'rejected' || feesResult.status === 'rejected' || scheduleResult.status === 'rejected'
    || methodResult.status === 'rejected' || kfsResult.status === 'rejected') {
    return makeFailure('VALIDATION_DATA_RETRIEVAL');
  }

  const basic = basicResult.value;
  if (!basic || typeof basic !== 'object') return makeFailure('VALIDATION_DATA_RETRIEVAL');
  if (!feesResult.value || !Array.isArray(methodResult.value)) return makeFailure('VALIDATION_DATA_RETRIEVAL');
  const rawLoanStartDate = readValue(basic, 'loanStartDate', 'LoanStartDate');
  const loanStartDate = getIstCalendarDateString(rawLoanStartDate);
  if (!loanStartDate || !isValidCalendarDate(rawLoanStartDate)) return makeFailure('LOAN_START_DATE_REQUIRED');
  if (loanStartDate !== getIstTodayDateString()) return makeFailure('LOAN_START_DATE_MUST_BE_TODAY_IST');

  const schedule = getScheduleRecord(scheduleResult.value);
  if (!schedule || String(readValue(schedule, 'isActive', 'IsActive')).toLowerCase() === 'false') {
    return makeFailure('REPAYMENT_SCHEDULE');
  }

  const scheduleCustomerId = readValue(schedule, 'agentCustomerId', 'AgentCustomerId');
  const scheduleProductId = readValue(schedule, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  const identity = getScheduleIdentity(schedule);
  if (!sameIdentifier(scheduleCustomerId, agentCustomerId)
    || !sameIdentifier(scheduleProductId, applicationProductDetailsId)
    || identity.id == null
    || identity.version == null) {
    return makeFailure('REPAYMENT_SCHEDULE');
  }

  const fees = feesResult.value;
  const normalizedFees = fees ? mapFeesResponse(fees) : null;
  const feesSignature = normalizedFees ? getManualRowsSignature(normalizedFees.lines) : null;
  const scheduleMethods = methodResult.value || [];
  const canonicalBasis = buildCanonicalScheduleBasisRecord(
    { ...basic, ...schedule },
    scheduleMethods,
    feesSignature,
  );
  const freshness = getScheduleFreshness(agentCustomerId, applicationProductDetailsId, canonicalBasis);
  if (freshness.status !== 'fresh') return makeFailure('SCHEDULE_FRESHNESS', { freshness });

  const verificationContext = {
    agentCustomerId,
    applicationProductDetailsId,
    schedule,
    loanBasic: basic,
    scheduleMethods,
    feesSignature,
  };
  if (!matchesInitialKfsVerification(readInitialKfsVerification(agentCustomerId, applicationProductDetailsId), verificationContext)) {
    return makeFailure('SCHEDULE_VERIFICATION', { freshness });
  }

  const document = kfsResult.value;
  if (!document || String(readValue(document, 'isActive', 'IsActive')).toLowerCase() === 'false') {
    return makeFailure('KFS_REQUIRED', { freshness });
  }
  const binding = getKfsScheduleBindingState(document, schedule);
  if (binding.status !== 'fresh') return makeFailure('KFS_OUTDATED_OR_SCHEDULE_MISMATCH', { freshness, binding });

  return {
    ok: true,
    basic,
    schedule,
    document,
    freshness,
    binding,
    scheduleIdentity: identity,
  };
}

export function getSubmissionValidationError(error) {
  const data = error?.response?.data ?? error?.data ?? error;
  const values = [
    data?.gaps,
    data?.Gaps,
    data?.readinessGaps,
    data?.ReadinessGaps,
    data?.error?.gaps,
    data?.error?.Gaps,
    data?.error?.readinessGaps,
    data?.error?.ReadinessGaps,
  ];
  const gaps = values.flatMap((value) => {
    if (Array.isArray(value)) return value;
    if (value && typeof value === 'object') return Object.values(value).flat();
    return value == null ? [] : [value];
  }).map((gap) => String(gap).trim().toUpperCase()).filter(Boolean);
  const knownGaps = gaps.filter((candidate) => GAP_PRESENTATIONS[candidate]);
  const gap = pickFirstGap(knownGaps);
  return knownGaps.length ? getSubmissionGapPresentation(gap) : null;
}
