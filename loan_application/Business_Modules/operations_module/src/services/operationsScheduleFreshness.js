const STORAGE_PREFIX = 'sivels.operations.schedule-basis.';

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
    loanAmount: numberOrNull(record?.loanAmount ?? record?.LoanAmount),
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
    loanStartDate: String(record?.loanStartDate ?? record?.LoanStartDate ?? '').slice(0, 10) || null,
    nextInterestFrequencyDate: String(
      record?.nextInterestFrequencyDate ?? record?.NextInterestFrequencyDate ?? ''
    ).slice(0, 10) || null,
    nextCapitalizationFrequencyDate: String(
      record?.nextCapitalizationFrequencyDate ?? record?.NextCapitalizationFrequencyDate ?? ''
    ).slice(0, 10) || null,
    nextPaymentFrequencyDate: String(
      record?.nextPaymentFrequencyDate ?? record?.NextPaymentFrequencyDate ?? ''
    ).slice(0, 10) || null,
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
  return [
    'scheduleMethodId',
    'scheduleMethodCode',
    'loanAmount',
    'firstDisbursementAmount',
    'totalDisbursements',
    'tenureMonths',
    'paymentFrequencyId',
    'emiDayMasterId',
    'emiDayOfMonth',
    'loanStartDate',
    'nextInterestFrequencyDate',
    'nextCapitalizationFrequencyDate',
    'nextPaymentFrequencyDate',
    'interestRatePercent',
    'feesSignature',
  ]
    .every((field) => left[field] === right[field]);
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
