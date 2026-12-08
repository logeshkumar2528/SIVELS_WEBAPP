import { getIstCalendarDateString } from '../../../../Core/src/utils/dateHelper';

const STORAGE_PREFIX = 'sivels.operations.schedule-basis.';

const FURTHER_DISBURSEMENT_PREVIEW_STATUSES = new Set([
  'DRAFT',
  'PREVIEWED',
  'SUBMITTED',
  'CHECKER_IN_PROGRESS',
  'RETURNED',
  'APPROVED',
]);

function getStorage() {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function storageKey(agentCustomerId, applicationProductDetailsId) {
  return `${STORAGE_PREFIX}${String(agentCustomerId)}:${String(applicationProductDetailsId)}`;
}

function numberOrNull(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function booleanOrNull(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  if (value === true || value === 1 || ['true', '1', 'yes'].includes(String(value).trim().toLowerCase())) return true;
  if (value === false || value === 0 || ['false', '0', 'no'].includes(String(value).trim().toLowerCase())) return false;
  return null;
}

function textOrNull(value) {
  const text = value == null ? '' : String(value).trim();
  return text || null;
}

export function resolveScheduleMethodCode(record, scheduleMethods = []) {
  const directCode = record?.scheduleMethodCode ?? record?.ScheduleMethodCode;
  if (directCode != null && String(directCode).trim() !== '') return String(directCode).trim().toUpperCase();

  const methodId = record?.scheduleMethodId ?? record?.ScheduleMethodId;
  const option = (scheduleMethods || []).find((method) => (
    String(method?.value ?? method?.scheduleMethodId ?? method?.ScheduleMethodId ?? '').trim()
      === String(methodId ?? '').trim()
  ));
  const resolvedCode = option?.scheduleMethodCode ?? option?.ScheduleMethodCode ?? option?.code ?? option?.Code;
  return resolvedCode != null && String(resolvedCode).trim() !== ''
    ? String(resolvedCode).trim().toUpperCase()
    : null;
}

export function buildCanonicalScheduleBasisRecord(record, scheduleMethods = [], feesSignature) {
  return {
    ...(record || {}),
    scheduleMethodCode: resolveScheduleMethodCode(record, scheduleMethods),
    ...(feesSignature !== undefined ? { feesSignature } : {}),
  };
}

export function buildScheduleBasisSnapshot(record) {
  const interestRatePercent = record?.interestRatePercent
    ?? record?.InterestRatePercent
    ?? record?.interestRate
    ?? record?.InterestRate
    ?? (record?.interestRatePa == null && record?.InterestRatePa == null
      ? null
      : Number(record?.interestRatePa ?? record?.InterestRatePa) * 100);
  return {
    scheduleMethodId: numberOrNull(record?.scheduleMethodId ?? record?.ScheduleMethodId),
    scheduleMethodCode: String(record?.scheduleMethodCode ?? record?.ScheduleMethodCode ?? '').trim().toUpperCase() || null,
    activeScheduleId: numberOrNull(
      record?.activeScheduleId
      ?? record?.ActiveScheduleId
      ?? record?.operationsRepaymentScheduleId
      ?? record?.OperationsRepaymentScheduleId
      ?? record?.repaymentScheduleId
      ?? record?.RepaymentScheduleId
      ?? record?.scheduleId
      ?? record?.ScheduleId
      ?? record?.id
      ?? record?.Id
    ),
    activeScheduleVersion: numberOrNull(
      record?.activeScheduleVersion
      ?? record?.ActiveScheduleVersion
      ?? record?.scheduleVersion
      ?? record?.ScheduleVersion
      ?? record?.version
      ?? record?.Version
    ),
    loanAmount: numberOrNull(record?.loanAmount ?? record?.LoanAmount),
    netLoanAmount: numberOrNull(record?.netLoanAmount ?? record?.NetLoanAmount),
    firstDisbursementAmount: numberOrNull(record?.firstDisbursementAmount ?? record?.FirstDisbursementAmount),
    totalDisbursements: numberOrNull(record?.totalDisbursements ?? record?.TotalDisbursements),
    tenureMonths: numberOrNull(
      record?.tenureMonths
      ?? record?.TenureMonths
      ?? record?.approvedTenureMonths
      ?? record?.ApprovedTenureMonths
    ),
    paymentFrequencyId: numberOrNull(record?.paymentFrequencyId ?? record?.PaymentFrequencyId),
    emiDayMasterId: numberOrNull(record?.emiDayMasterId ?? record?.EmiDayMasterId),
    emiDayOfMonth: numberOrNull(record?.emiDayOfMonth ?? record?.EmiDayOfMonth),
    dayCountBasis: textOrNull(record?.dayCountBasis ?? record?.DayCountBasis),
    allowBPI: booleanOrNull(record?.allowBPI ?? record?.AllowBPI),
    bpiPeriodEndDate: getIstCalendarDateString(record?.bpiPeriodEndDate ?? record?.BpiPeriodEndDate),
    bpiDays: numberOrNull(record?.bpiDays ?? record?.BpiDays),
    brokenPeriodInterest: numberOrNull(record?.brokenPeriodInterest ?? record?.BrokenPeriodInterest),
    monthlyEmi: numberOrNull(record?.monthlyEmi ?? record?.MonthlyEmi),
    disbursementDate: getIstCalendarDateString(record?.disbursementDate ?? record?.DisbursementDate),
    firstEmiDate: getIstCalendarDateString(record?.firstEmiDate ?? record?.FirstEmiDate),
    maturityDate: getIstCalendarDateString(record?.maturityDate ?? record?.MaturityDate),
    loanStartDate: getIstCalendarDateString(record?.loanStartDate ?? record?.LoanStartDate),
    nextInterestFrequencyDate: getIstCalendarDateString(
      record?.nextInterestFrequencyDate ?? record?.NextInterestFrequencyDate
    ),
    nextCapitalizationFrequencyDate: getIstCalendarDateString(
      record?.nextCapitalizationFrequencyDate ?? record?.NextCapitalizationFrequencyDate
    ),
    nextPaymentFrequencyDate: getIstCalendarDateString(
      record?.nextPaymentFrequencyDate ?? record?.NextPaymentFrequencyDate
    ),
    interestRatePercent: numberOrNull(interestRatePercent),
    feesSignature: String(record?.feesSignature ?? record?.FeesSignature ?? '').trim() || null,
  };
}

export function readScheduleFreshness(agentCustomerId, applicationProductDetailsId) {
  const storage = getStorage();
  if (!storage || agentCustomerId == null || applicationProductDetailsId == null) return null;
  try {
    const value = storage.getItem(storageKey(agentCustomerId, applicationProductDetailsId));
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

function writeState(agentCustomerId, applicationProductDetailsId, nextState) {
  const storage = getStorage();
  if (!storage || agentCustomerId == null || applicationProductDetailsId == null) return;
  try {
    storage.setItem(storageKey(agentCustomerId, applicationProductDetailsId), JSON.stringify(nextState));
  } catch {
    // Session storage is only a freshness aid; backend data remains authoritative.
  }
}

export function markScheduleBasisChanged(agentCustomerId, applicationProductDetailsId, record, reason = 'loan-basic') {
  const previous = readScheduleFreshness(agentCustomerId, applicationProductDetailsId) || {};
  writeState(agentCustomerId, applicationProductDetailsId, {
    ...previous,
    currentBasis: buildScheduleBasisSnapshot(record),
    basisChangedAt: new Date().toISOString(),
    basisChangeReason: reason,
  });
}

export function markScheduleGenerated(agentCustomerId, applicationProductDetailsId, record) {
  const previous = readScheduleFreshness(agentCustomerId, applicationProductDetailsId) || {};
  writeState(agentCustomerId, applicationProductDetailsId, {
    ...previous,
    currentBasis: buildScheduleBasisSnapshot(record),
    lastGeneratedBasis: buildScheduleBasisSnapshot(record),
    generatedAt: new Date().toISOString(),
    basisChangedAt: null,
    basisChangeReason: null,
  });
}

export function scheduleBasisMatches(left, right) {
  if (!left || !right) return false;
  const requiredFieldsMatch = [
    'scheduleMethodId',
    'scheduleMethodCode',
    'loanAmount',
    'netLoanAmount',
    'firstDisbursementAmount',
    'totalDisbursements',
    'tenureMonths',
    'paymentFrequencyId',
    'emiDayMasterId',
    'emiDayOfMonth',
    'dayCountBasis',
    'allowBPI',
    'bpiPeriodEndDate',
    'bpiDays',
    'brokenPeriodInterest',
    'monthlyEmi',
    'disbursementDate',
    'firstEmiDate',
    'maturityDate',
    'loanStartDate',
    'nextInterestFrequencyDate',
    'nextCapitalizationFrequencyDate',
    'nextPaymentFrequencyDate',
    'interestRatePercent',
    'feesSignature',
  ]
    .every((field) => left[field] === right[field]);
  if (!requiredFieldsMatch) return false;

  return ['activeScheduleId', 'activeScheduleVersion'].every((field) => (
    left[field] != null && right[field] != null && left[field] === right[field]
  ));
}

export function getScheduleFreshness(agentCustomerId, applicationProductDetailsId, record) {
  const stored = readScheduleFreshness(agentCustomerId, applicationProductDetailsId);
  const current = buildScheduleBasisSnapshot(record);
  if (!stored?.lastGeneratedBasis) return { status: 'unverified', current, stored };
  return {
    status: scheduleBasisMatches(stored.lastGeneratedBasis, current) ? 'fresh' : 'stale',
    current,
    stored,
  };
}

function readIdentity(record, ...keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && String(record[key]).trim() !== '') {
      return record[key];
    }
  }
  return null;
}

function scheduleIdentity(schedule) {
  return {
    id: numberOrNull(readIdentity(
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
    version: numberOrNull(readIdentity(
      schedule,
      'scheduleVersion',
      'ScheduleVersion',
      'version',
      'Version',
    )),
  };
}

function hasRevisionFields(record) {
  if (!record || typeof record !== 'object') return false;
  return [
    'oldInterestRatePercent', 'OldInterestRatePercent',
    'newInterestRatePercent', 'NewInterestRatePercent',
    'adjustmentType', 'AdjustmentType',
    'effectiveFromDate', 'EffectiveFromDate',
    'resultScheduleVersion', 'ResultScheduleVersion',
  ].some((field) => record[field] !== undefined && record[field] !== null && String(record[field]).trim() !== '');
}

function identityFromRevision(record) {
  return {
    id: numberOrNull(readIdentity(
      record,
      'resultScheduleId', 'ResultScheduleId',
      'activeScheduleId', 'ActiveScheduleId',
      'scheduleId', 'ScheduleId',
      'operationsRepaymentScheduleId', 'OperationsRepaymentScheduleId',
    )),
    version: numberOrNull(readIdentity(
      record,
      'resultScheduleVersion', 'ResultScheduleVersion',
      'activeScheduleVersion', 'ActiveScheduleVersion',
      'scheduleVersion', 'ScheduleVersion',
    )),
  };
}

function revisionBelongsToSchedule(revision, active) {
  const identity = identityFromRevision(revision);
  if (identity.id != null && identity.version != null) {
    return identity.id === active.id && identity.version === active.version;
  }
  // A backend rateChange attached to the active schedule is authoritative
  // when it carries the active version, even if older APIs omit the ID.
  return identity.id == null && identity.version != null && identity.version === active.version;
}

/**
 * Determines revision protection from backend schedule metadata and the
 * scoped history response. Temporary React state and browser storage are not
 * used as the source of truth.
 */
export function getPersistedScheduleRevisionState({ schedule, rateChange, history = [], historyStatus = 'ready' } = {}) {
  if (!schedule || typeof schedule !== 'object') return { status: 'normal', reason: 'No persisted schedule is available.' };
  const active = scheduleIdentity(schedule);
  if (active.id == null || active.version == null) {
    return { status: 'unknown', reason: 'The active schedule identity is unavailable for revision protection.' };
  }

  const directRevision = rateChange
    || readValue(schedule, 'rateChange', 'RateChange', 'interestRateRevision', 'InterestRateRevision');
  if (directRevision && typeof directRevision === 'object' && hasRevisionFields(directRevision)) {
    return revisionBelongsToSchedule(directRevision, active)
      ? { status: 'revised', source: 'active-schedule-rate-change', revision: directRevision }
      : { status: 'unknown', reason: 'The schedule contains revision metadata that cannot be tied to the active schedule.' };
  }

  if (historyStatus === 'loading' || historyStatus === 'idle') {
    return { status: 'unknown', reason: 'Interest rate revision history is still being verified.' };
  }
  if (historyStatus === 'error') {
    return { status: 'unknown', reason: 'Interest rate revision history could not be verified.' };
  }

  const entries = Array.isArray(history) ? history.filter(hasRevisionFields) : [];
  const matching = entries.find((entry) => revisionBelongsToSchedule(entry, active));
  if (matching) return { status: 'revised', source: 'interest-rate-history', revision: matching };
  if (entries.some((entry) => {
    const identity = identityFromRevision(entry);
    return identity.id == null || identity.version == null;
  })) {
    return { status: 'unknown', reason: 'Interest rate history contains an entry without verifiable schedule lineage.' };
  }
  return { status: 'normal' };
}

/**
 * Verifies an already-approved schedule without using the initial-loan
 * preview/generate endpoints. KFS document freshness is deliberately kept
 * separate from schedule freshness: an active schedule can be verified while
 * its existing KFS remains stale.
 */
export function getApprovedKfsScheduleFreshness({ status, schedule, document } = {}) {
  if (!status || typeof status !== 'object') {
    return { status: 'unverified', scheduleMatches: false, documentMatches: false, message: 'KFS refresh status is unavailable.' };
  }

  const current = scheduleIdentity(schedule);
  const active = {
    id: numberOrNull(readIdentity(status, 'activeScheduleId', 'ActiveScheduleId')),
    version: numberOrNull(readIdentity(status, 'activeScheduleVersion', 'ActiveScheduleVersion')),
  };
  const result = {
    id: numberOrNull(readIdentity(status, 'resultScheduleId', 'ResultScheduleId')),
    version: numberOrNull(readIdentity(status, 'resultScheduleVersion', 'ResultScheduleVersion')),
  };

  if (current.id == null || current.version == null || active.id == null || active.version == null) {
    return {
      status: 'unverified',
      scheduleMatches: false,
      documentMatches: false,
      current,
      active,
      result,
      message: 'The active approved schedule identity is unavailable.',
    };
  }
  if (current.id !== active.id || current.version !== active.version) {
    return {
      status: 'stale',
      scheduleMatches: false,
      documentMatches: false,
      current,
      active,
      result,
      message: 'The active repayment schedule does not match the KFS refresh status.',
    };
  }
  if (result.id == null || result.version == null || result.id !== active.id || result.version !== active.version) {
    return {
      status: 'stale',
      scheduleMatches: false,
      documentMatches: false,
      current,
      active,
      result,
      message: 'The approved request result schedule does not match the active schedule.',
    };
  }

  const bound = {
    id: numberOrNull(readIdentity(status, 'kfsBoundScheduleId', 'KfsBoundScheduleId')),
    version: numberOrNull(readIdentity(status, 'kfsBoundScheduleVersion', 'KfsBoundScheduleVersion')),
  };
  const documentId = readIdentity(document, 'documentId', 'DocumentId', 'id', 'Id');
  const statusDocumentId = readIdentity(status, 'kfsDocumentId', 'KfsDocumentId');
  const documentMatches = statusDocumentId == null || documentId == null
    ? statusDocumentId == null && documentId == null
    : String(statusDocumentId) === String(documentId);

  if (status.kfsRequiresRefresh === true || status.KfsRequiresRefresh === true) {
    return {
      status: 'stale',
      scheduleMatches: true,
      documentMatches,
      current,
      active,
      result,
      bound,
      message: String(readIdentity(status, 'reason', 'Reason') || 'The saved KFS is bound to a different schedule than the active schedule.'),
    };
  }
  if (status.kfsRequiresRefresh !== false && status.KfsRequiresRefresh !== false) {
    return {
      status: 'unverified',
      scheduleMatches: true,
      documentMatches,
      current,
      active,
      result,
      bound,
      message: 'The KFS refresh status did not provide a reliable freshness result.',
    };
  }
  if (bound.id == null || bound.version == null || bound.id !== active.id || bound.version !== active.version) {
    return {
      status: 'stale',
      scheduleMatches: true,
      documentMatches,
      current,
      active,
      result,
      bound,
      message: 'The KFS is not bound to the current active schedule.',
    };
  }
  if (!documentMatches) {
    return {
      status: 'stale',
      scheduleMatches: true,
      documentMatches: false,
      current,
      active,
      result,
      bound,
      message: 'The saved KFS document does not match the refresh-status document.',
    };
  }

  return {
    status: 'fresh',
    scheduleMatches: true,
    documentMatches: true,
    current,
    active,
    result,
    bound,
    message: 'The approved active schedule and KFS document are current.',
  };
}

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return undefined;
  for (const key of keys) {
    if (record[key] !== undefined) return record[key];
  }
  return undefined;
}

function sameIdentifier(left, right) {
  if (left === undefined || left === null || right === undefined || right === null) return false;
  return String(left).trim() === String(right).trim();
}

export function getFurtherDisbursementPreviewFreshness({
  request,
  preview,
  requestId,
  agentCustomerId,
  applicationProductDetailsId,
  approvedBasis,
} = {}) {
  if (!request || typeof request !== 'object' || !preview || typeof preview !== 'object') {
    return { status: 'unverified', message: 'A complete further disbursement preview is required.' };
  }

  const requestStatus = String(readValue(request, 'requestStatus', 'RequestStatus', 'status', 'Status') || '')
    .trim()
    .toUpperCase();
  if (!FURTHER_DISBURSEMENT_PREVIEW_STATUSES.has(requestStatus)) {
    return { status: 'stale', message: 'The further disbursement request is not in an allowed preview state.' };
  }

  const returnedRequestId = readValue(
    request,
    'operationsFurtherDisbursementRequestId',
    'OperationsFurtherDisbursementRequestId',
    'requestId',
    'RequestId',
    'id',
    'Id',
  );
  if (returnedRequestId != null && requestId != null && !sameIdentifier(returnedRequestId, requestId)) {
    return { status: 'stale', message: 'The preview belongs to a different further disbursement request.' };
  }

  const returnedCustomerId = readValue(request, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  if (returnedCustomerId != null && agentCustomerId != null && !sameIdentifier(returnedCustomerId, agentCustomerId)) {
    return { status: 'stale', message: 'The preview belongs to a different customer.' };
  }

  const returnedProductId = readValue(request, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  if (returnedProductId != null && applicationProductDetailsId != null && !sameIdentifier(returnedProductId, applicationProductDetailsId)) {
    return { status: 'stale', message: 'The preview belongs to a different application product.' };
  }

  if (readValue(request, 'hasPreview', 'HasPreview') !== true) {
    return { status: 'stale', message: 'The request does not contain a current preview.' };
  }
  if (readValue(request, 'previewInvalid', 'PreviewInvalid') === true
    || readValue(preview, 'previewInvalid', 'PreviewInvalid') === true) {
    return { status: 'stale', message: 'The request preview is marked invalid.' };
  }

  const sourceScheduleId = numberOrNull(readValue(request, 'sourceScheduleId', 'SourceScheduleId'));
  const sourceScheduleVersion = numberOrNull(readValue(request, 'sourceScheduleVersion', 'SourceScheduleVersion'));
  const approvedScheduleId = numberOrNull(
    approvedBasis?.activeScheduleId
      ?? approvedBasis?.ActiveScheduleId
      ?? approvedBasis?.operationsRepaymentScheduleId
      ?? approvedBasis?.OperationsRepaymentScheduleId
      ?? approvedBasis?.repaymentScheduleId
      ?? approvedBasis?.RepaymentScheduleId
      ?? approvedBasis?.scheduleId
      ?? approvedBasis?.ScheduleId,
  );
  const approvedScheduleVersion = numberOrNull(
    approvedBasis?.activeScheduleVersion
      ?? approvedBasis?.ActiveScheduleVersion
      ?? approvedBasis?.scheduleVersion
      ?? approvedBasis?.ScheduleVersion
      ?? approvedBasis?.version
      ?? approvedBasis?.Version,
  );

  if (sourceScheduleId == null || sourceScheduleVersion == null) {
    return { status: 'unverified', message: 'The preview source schedule identity is unavailable.' };
  }
  if (approvedScheduleId == null || approvedScheduleVersion == null) {
    return { status: 'unverified', message: 'The approved schedule identity is unavailable.' };
  }
  if (sourceScheduleId !== approvedScheduleId || sourceScheduleVersion !== approvedScheduleVersion) {
    return { status: 'stale', message: 'The preview was generated from a different approved schedule version.' };
  }

  return {
    status: 'fresh',
    message: 'The request preview matches the current approved schedule identity and version.',
    sourceScheduleId,
    sourceScheduleVersion,
    approvedScheduleId,
    approvedScheduleVersion,
  };
}
