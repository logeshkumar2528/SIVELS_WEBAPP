import { getStoredUser } from '../../../../../../Core/src/auth/session';
import { resolveFrequencyPeriodMonths } from '../../../services/mastersLookupService';

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'string' && !value.trim()) continue;
    return value;
  }
  return null;
}

function toNumberOrNull(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function toIdOrNull(value) {
  const number = toNumberOrNull(value);
  return number !== null && number > 0 ? number : null;
}

function mapResponseAmount(record, ...keys) {
  if (!record || typeof record !== 'object') return { present: false, value: undefined };
  const key = keys.find((candidate) => Object.prototype.hasOwnProperty.call(record, candidate));
  if (!key) return { present: false, value: undefined };
  const value = record[key];
  if (value === undefined || value === null || String(value).trim() === '') {
    return { present: true, value: null };
  }
  return { present: true, value: String(value) };
}

export function toApiDateTime(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return `${text}T00:00:00`;
  const match = text.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? `${match[1]}T00:00:00` : text;
}

export function deriveNextFrequencyDate({ firstDisbursementDate, periodMonths, dayOfMonth }) {
  if (!isValidCalendarDate(firstDisbursementDate)) return '';
  if (![1, 3, 6, 12].includes(Number(periodMonths))) return '';
  if (!Number.isInteger(Number(dayOfMonth)) || Number(dayOfMonth) < 1 || Number(dayOfMonth) > 31) return '';

  const [year, month] = String(firstDisbursementDate).split('-').map(Number);
  const targetMonth = new Date(Date.UTC(year, month - 1 + Number(periodMonths), 1));
  const targetYear = targetMonth.getUTCFullYear();
  const targetMonthIndex = targetMonth.getUTCMonth();
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const selectedDay = Number(dayOfMonth);
  if (selectedDay > daysInTargetMonth) return '';

  return [
    targetYear,
    String(targetMonthIndex + 1).padStart(2, '0'),
    String(selectedDay).padStart(2, '0'),
  ].join('-');
}

export function fromApiDate(value) {
  if (value === undefined || value === null || String(value).trim() === '') return '';
  const text = String(value).trim();
  const match = text.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
  if (match) return `${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  return [
    parsed.getFullYear(),
    String(parsed.getMonth() + 1).padStart(2, '0'),
    String(parsed.getDate()).padStart(2, '0'),
  ].join('-');
}

export function getCreatedByUserId() {
  const user = getStoredUser(['MAKER', 'CHECKER']) || getStoredUser();
  const userId = Number(user?.userId ?? user?.staffId ?? user?.id);
  return Number.isFinite(userId) && userId > 0 ? userId : null;
}

export function getRecordId(record, ...keys) {
  return toIdOrNull(readValue(record, ...keys));
}

export function mapLoanBasicDetailsToForm(record) {
  if (!record) return {};
  const interestRatePercent = readValue(record, 'interestRatePercent', 'InterestRatePercent');
  const rtrProposedRoi = readValue(
    record,
    'rtrProposedRoi',
    'RtrProposedRoi',
    'RTRProposedRoi',
    'proposedROI',
    'proposedRoi',
    'ProposedROI'
  );
  const form = {
    division: String(readValue(record, 'divisionId', 'DivisionId') ?? ''),
    interestCapsBasis: String(readValue(record, 'dayBasisId', 'DayBasisId') ?? ''),
    repaymentMode: String(readValue(record, 'paymentMethodId', 'PaymentMethodId') ?? ''),
    currency: String(readValue(record, 'currencyId', 'CurrencyId') ?? ''),
    interestFrequency: String(readValue(record, 'interestFrequencyId', 'InterestFrequencyId') ?? ''),
    capitalizationFrequency: String(
      readValue(record, 'capitalizationFrequencyId', 'CapitalizationFrequencyId') ?? ''
    ),
    repaymentFrequency: String(readValue(record, 'paymentFrequencyId', 'PaymentFrequencyId') ?? ''),
    emiDayMasterId: String(readValue(record, 'emiDayMasterId', 'EmiDayMasterId') ?? ''),
    emiDayOfMonth: String(readValue(record, 'emiDayOfMonth', 'EmiDayOfMonth') ?? ''),
    scheduleMethodId: String(readValue(record, 'scheduleMethodId', 'ScheduleMethodId') ?? ''),
    bpiTreatmentId: String(readValue(record, 'bpiTreatmentId', 'BPITreatmentId') ?? ''),
    loanBranchId: String(readValue(record, 'loanBranchId', 'LoanBranchId') ?? ''),
    loanFlagId: String(readValue(record, 'loanFlagId', 'LoanFlagId') ?? ''),
    operationsInterestRateId: String(
      readValue(record, 'operationsInterestRateId', 'OperationsInterestRateId') ?? ''
    ),
    loanStartDate: fromApiDate(readValue(record, 'loanStartDate', 'LoanStartDate')),
    disbursementAmount:
      readValue(record, 'firstDisbursementAmount', 'FirstDisbursementAmount') != null
        ? String(readValue(record, 'firstDisbursementAmount', 'FirstDisbursementAmount'))
        : '',
    totalDisbursements:
      readValue(record, 'totalDisbursements', 'TotalDisbursements') != null
        ? String(readValue(record, 'totalDisbursements', 'TotalDisbursements'))
        : '',
    nextInterestFrequencyDate: fromApiDate(
      readValue(record, 'nextInterestFrequencyDate', 'NextInterestFrequencyDate')
    ),
    nextCapitalizationFrequencyDate: fromApiDate(
      readValue(record, 'nextCapitalizationFrequencyDate', 'NextCapitalizationFrequencyDate')
    ),
    nextPaymentFrequencyDate: fromApiDate(
      readValue(record, 'nextPaymentFrequencyDate', 'NextPaymentFrequencyDate')
    ),
    allowBpi: Boolean(readValue(record, 'allowBPI', 'AllowBPI', 'allowBpi')),
    baseRate:
      readValue(record, 'baseRate', 'BaseRate') != null
        ? String(readValue(record, 'baseRate', 'BaseRate'))
        : '',
    margin:
      readValue(record, 'margin', 'Margin') != null
        ? String(readValue(record, 'margin', 'Margin'))
        : '',
    maturityDate: fromApiDate(readValue(record, 'maturityDate', 'MaturityDate')),
    interestRate:
      interestRatePercent != null
        ? String(interestRatePercent)
        : rtrProposedRoi != null
          ? String(rtrProposedRoi)
          : '',
  };

  const financialFields = [
    ['loanAmount', 'loanAmount', 'LoanAmount'],
    ['disbursementAmount', 'firstDisbursementAmount', 'FirstDisbursementAmount'],
    ['totalDisbursements', 'totalDisbursements', 'TotalDisbursements'],
    ['netLoanAmount', 'netLoanAmount', 'NetLoanAmount'],
    ['remainingDisbursementAmount', 'remainingDisbursementAmount', 'RemainingDisbursementAmount'],
  ];

  financialFields.forEach(([field, ...keys]) => {
    const mapped = mapResponseAmount(record, ...keys);
    if (mapped.present) form[field] = mapped.value;
  });

  return form;
}

export function mapFurtherDisbursementDraftToForm(record) {
  if (!record || typeof record !== 'object') return {};
  const result = {};
  const amount = readValue(record, 'disbursementAmount', 'DisbursementAmount');
  const date = readValue(record, 'disbursementDate', 'DisbursementDate');
  const rate = readValue(record, 'proposedInterestRatePercent', 'ProposedInterestRatePercent');
  const baseRate = readValue(record, 'proposedBaseRate', 'ProposedBaseRate');
  const margin = readValue(record, 'proposedMargin', 'ProposedMargin');
  const remarks = record.remarks ?? record.Remarks;
  if (amount != null) result.furtherDisbursementAmount = String(amount);
  if (date != null) result.furtherDisbursementDate = fromApiDate(date);
  if (rate != null) result.proposedInterestRate = String(rate);
  if (baseRate != null) result.proposedBaseRate = String(baseRate);
  if (margin != null) result.proposedMargin = String(margin);
  if (remarks != null) result.remarks = String(remarks);
  return result;
}

export function mapPenaltyToForm(record) {
  if (!record) return {};
  const apply = Boolean(readValue(record, 'applyOverduePenalty', 'ApplyOverduePenalty'));
  const chargeAmount = readValue(record, 'chargeAmount', 'ChargeAmount');
  const chargePercentage = readValue(record, 'chargePercentage', 'ChargePercentage');
  return {
    penaltyApplicable: apply,
    includeGraceDaysInPenaltyCalculation: Boolean(
      readValue(record, 'includeGraceDaysInPenaltyCalculation', 'IncludeGraceDaysInPenaltyCalculation')
    ),
    penaltyType: String(readValue(record, 'chargeTypeId', 'ChargeTypeId') ?? ''),
    gracePeriodDays:
      readValue(record, 'graceDays', 'GraceDays') != null
        ? String(readValue(record, 'graceDays', 'GraceDays'))
        : '',
    chargeCalculatedOn: String(
      readValue(record, 'chargeCalculatedOnId', 'ChargeCalculatedOnId') ?? ''
    ),
    penaltyRate:
      chargePercentage != null
        ? String(chargePercentage)
        : chargeAmount != null
          ? String(chargeAmount)
          : '',
    allowWaivers: Boolean(readValue(record, 'allowWaivers', 'AllowWaivers')),
    maximumWaiverPercentage:
      readValue(record, 'maxWaiverPercentage', 'MaxWaiverPercentage') != null
        ? String(readValue(record, 'maxWaiverPercentage', 'MaxWaiverPercentage'))
        : '',
  };
}

export function buildLoanBasicDetailsPayload({
  form,
  agentCustomerId,
  applicationProductDetailsId,
  createdBy,
  existingId = null,
  interestRateExplicit = true,
}) {
  const payload = {
    agentCustomerId: toIdOrNull(agentCustomerId),
    applicationProductDetailsId: toIdOrNull(applicationProductDetailsId),
    divisionId: toIdOrNull(form.division),
    dayBasisId: toIdOrNull(form.interestCapsBasis),
    paymentMethodId: toIdOrNull(form.repaymentMode),
    currencyId: toIdOrNull(form.currency),
    interestFrequencyId: toIdOrNull(form.interestFrequency),
    capitalizationFrequencyId: toIdOrNull(form.capitalizationFrequency),
    paymentFrequencyId: toIdOrNull(form.repaymentFrequency),
    emiDayMasterId: toIdOrNull(form.emiDayMasterId),
    scheduleMethodId: toIdOrNull(form.scheduleMethodId),
    bpiTreatmentId: toIdOrNull(form.bpiTreatmentId),
    loanBranchId: toIdOrNull(form.loanBranchId),
    loanFlagId: toIdOrNull(form.loanFlagId),
    operationsInterestRateId: toIdOrNull(form.operationsInterestRateId),
    loanStartDate: toApiDateTime(form.loanStartDate),
    firstDisbursementAmount: toNumberOrNull(form.disbursementAmount),
    totalDisbursements: toNumberOrNull(form.totalDisbursements),
    nextInterestFrequencyDate: toApiDateTime(form.nextInterestFrequencyDate),
    nextCapitalizationFrequencyDate: toApiDateTime(form.nextCapitalizationFrequencyDate),
    nextPaymentFrequencyDate: toApiDateTime(form.nextPaymentFrequencyDate),
    allowBPI: Boolean(form.allowBpi),
    baseRate: toNumberOrNull(form.baseRate),
    interestRatePercent: interestRateExplicit ? toNumberOrNull(form.interestRate) : null,
  };

  if (existingId) {
    payload.operationsLoanBasicDetailsId = existingId;
    payload.modifiedBy = createdBy;
  } else {
    payload.createdBy = createdBy;
  }

  return payload;
}

function resolveChargeTypeCode(chargeTypeId, chargeTypes = []) {
  const selected = chargeTypes.find((option) => String(option?.value) === String(chargeTypeId));
  return String(selected?.code ?? selected?.chargeTypeCode ?? '').trim().toUpperCase();
}

export function isPercentageChargeTypeCode(code) {
  const normalized = String(code || '').trim().toUpperCase();
  return normalized.startsWith('PERCENTAGE_');
}

export function isFixedChargeTypeCode(code) {
  const normalized = String(code || '').trim().toUpperCase();
  return normalized.startsWith('FIXED_');
}

export function buildPenaltyPayload({
  form,
  agentCustomerId,
  applicationProductDetailsId,
  createdBy,
  existingId = null,
  chargeTypes = [],
}) {
  const apply = Boolean(form.penaltyApplicable);
  const allowWaivers = Boolean(form.allowWaivers);
  const rate = apply ? toNumberOrNull(form.penaltyRate) : null;
  const chargeTypeCode = apply ? resolveChargeTypeCode(form.penaltyType, chargeTypes) : '';
  const percentageType = apply && isPercentageChargeTypeCode(chargeTypeCode);
  const fixedType = apply && isFixedChargeTypeCode(chargeTypeCode);

  const payload = {
    agentCustomerId: toIdOrNull(agentCustomerId),
    applicationProductDetailsId: toIdOrNull(applicationProductDetailsId),
    applyOverduePenalty: apply,
    includeGraceDaysInPenaltyCalculation: apply
      ? Boolean(form.includeGraceDaysInPenaltyCalculation)
      : false,
    allowWaivers: apply ? allowWaivers : false,
  };

  if (apply) {
    payload.chargeTypeId = toIdOrNull(form.penaltyType);
    payload.chargeCalculatedOnId = toIdOrNull(form.chargeCalculatedOn);
    payload.graceDays = toNumberOrNull(form.gracePeriodDays);
    payload.chargeAmount = fixedType ? rate : null;
    payload.chargePercentage = percentageType ? rate : null;
    payload.maxWaiverPercentage = allowWaivers
      ? toNumberOrNull(form.maximumWaiverPercentage)
      : null;
  }

  if (existingId) {
    payload.operationsOverduePenaltyDetailsId = existingId;
    payload.modifiedBy = createdBy;
  } else {
    payload.createdBy = createdBy;
  }

  return payload;
}

export function validateLoanBasicDetailsForm(form, {
  approvedTenureMonths = null,
  frequencies = [],
  emiDays = [],
  chargeTypes = [],
} = {}) {
  const required = [
    ['division', 'Division'],
    ['interestCapsBasis', 'Interest Days Basis'],
    ['currency', 'Currency'],
    ['loanBranchId', 'Loan Branch'],
    ['loanStartDate', 'Loan Start Date'],
    ['disbursementAmount', 'First Disbursement Amount'],
    ['repaymentMode', 'Payment Method'],
    ['loanFlagId', 'Loan Flag'],
    ['operationsInterestRateId', 'Interest Rate Type'],
    ['bpiTreatmentId', 'BPI Treatment'],
    ['scheduleMethodId', 'Schedule Method'],
    ['interestFrequency', 'Interest Frequency'],
    ['capitalizationFrequency', 'Capitalization Frequency'],
    ['repaymentFrequency', 'Payment Frequency'],
    ['emiDayMasterId', 'EMI Day'],
  ];

  for (const [field, label] of required) {
    if (form[field] === undefined || form[field] === null || String(form[field]).trim() === '') {
      return `${label} is required.`;
    }
  }

  const selectedFrequency = frequencies.find((option) => String(option?.value) === String(form.repaymentFrequency));
  const periodMonths = resolveFrequencyPeriodMonths(selectedFrequency);
  const tenureMonths = toNumberOrNull(approvedTenureMonths);
  if (tenureMonths === null || !Number.isInteger(tenureMonths) || tenureMonths <= 0) {
    return 'Approved sanctioned tenure is unavailable.';
  }
  if (periodMonths === null) {
    return 'The selected Payment Frequency does not have a verified frequency period.';
  }
  if (tenureMonths % periodMonths !== 0) {
    return `Approved tenure of ${tenureMonths} months must be divisible by the selected Payment Frequency period of ${periodMonths} months.`;
  }

  const selectedEmiDay = emiDays.find((option) => String(option?.value) === String(form.emiDayMasterId));
  const dayOfMonth = toNumberOrNull(selectedEmiDay?.dayOfMonth ?? form.emiDayOfMonth);
  if (dayOfMonth === null || !Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
    return 'A valid EMI Day master selection is required.';
  }

  const nextDates = [
    form.nextInterestFrequencyDate,
    form.nextCapitalizationFrequencyDate,
    form.nextPaymentFrequencyDate,
  ].map((value) => String(value || '').trim());
  if (nextDates.some(Boolean)) {
    if (nextDates.some((value) => !value) || new Set(nextDates).size !== 1) {
      return 'All provided next-frequency dates must match the Next Payment Frequency Date.';
    }
    const nextDate = nextDates[0];
    if (!isValidCalendarDate(nextDate)) {
      return 'Next-frequency dates must be valid calendar dates.';
    }
    const selectedDay = Number(nextDate.slice(-2));
    if (selectedDay !== dayOfMonth) {
      return `Next-frequency dates must fall on the selected EMI Day (${dayOfMonth}).`;
    }
  }

  const interestRate = toNumberOrNull(form.interestRate);
  if (interestRate === null || interestRate <= 0) {
    return 'Actual Interest Rate must be greater than zero.';
  }

  const firstDisbursementAmount = toNumberOrNull(form.disbursementAmount);
  if (firstDisbursementAmount === null) {
    return 'First Disbursement Amount must be a valid number.';
  }
  if (firstDisbursementAmount < 0) {
    return 'First Disbursement Amount cannot be negative.';
  }

  const loanAmount = toNumberOrNull(form.loanAmount);
  if (loanAmount !== null && firstDisbursementAmount > loanAmount) {
    return 'First Disbursement Amount cannot exceed the Loan Amount.';
  }

  if (form.penaltyApplicable) {
    if (!toIdOrNull(form.penaltyType)) {
      return 'Charge Type is required when overdue penalty is applied.';
    }
    if (!toIdOrNull(form.chargeCalculatedOn)) {
      return 'Charge Calculated On is required when overdue penalty is applied.';
    }
    const graceDays = toNumberOrNull(form.gracePeriodDays);
    if (form.gracePeriodDays === '' || form.gracePeriodDays == null || graceDays === null) {
      return 'Grace Days is required when overdue penalty is applied.';
    }
    if (graceDays < 0) {
      return 'Grace Days must be 0 or greater.';
    }

    const chargeTypeCode = resolveChargeTypeCode(form.penaltyType, chargeTypes);
    const percentageType = isPercentageChargeTypeCode(chargeTypeCode);
    const fixedType = isFixedChargeTypeCode(chargeTypeCode);
    if (!percentageType && !fixedType) {
      return 'Selected Charge Type is not recognized as a percentage or fixed amount type.';
    }

    const rate = toNumberOrNull(form.penaltyRate);
    if (form.penaltyRate === '' || form.penaltyRate == null || rate === null) {
      return 'Charge Amount / % is required when overdue penalty is applied.';
    }
    if (rate <= 0) {
      return percentageType
        ? 'Charge Percentage must be greater than 0.'
        : 'Charge Amount must be greater than 0.';
    }

    if (form.allowWaivers) {
      const maxWaiver = toNumberOrNull(form.maximumWaiverPercentage);
      if (form.maximumWaiverPercentage === '' || form.maximumWaiverPercentage == null || maxWaiver === null) {
        return 'Max Waiver % is required when waivers are allowed.';
      }
      if (maxWaiver < 0 || maxWaiver > 100) {
        return 'Max Waiver % must be between 0 and 100.';
      }
    }
  }

  return '';
}

function isValidCalendarDate(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day;
}
