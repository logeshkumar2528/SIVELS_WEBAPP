import operationsFurtherDisbursementService from '../../services/operationsFurtherDisbursementService';

const MISSING_ELIGIBILITY_MESSAGE = 'Further Disbursement eligibility is unavailable. Refresh before continuing.';

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return undefined;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return undefined;
}

function booleanValue(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  const normalized = String(value ?? '').trim().toLowerCase();
  if (['true', '1', 'yes'].includes(normalized)) return true;
  if (['false', '0', 'no'].includes(normalized)) return false;
  return null;
}

function sameIdentifier(left, right) {
  return left != null && right != null && String(left).trim() === String(right).trim();
}

export function getFurtherDisbursementEligibilityReason(value) {
  return String(readValue(value, 'blockReason', 'BlockReason') || '').trim();
}

export function evaluateFurtherDisbursementEligibility(
  eligibility,
  { requireCanFurtherDisburse = false } = {},
) {
  if (!eligibility || typeof eligibility !== 'object') {
    return { allowed: false, unavailable: true, blocked: false, reason: MISSING_ELIGIBILITY_MESSAGE, eligibility: null };
  }

  const otcBlocked = booleanValue(readValue(eligibility, 'otcHoldBlocksDisbursement', 'OtcHoldBlocksDisbursement'));
  if (otcBlocked === null) {
    return {
      allowed: false,
      unavailable: true,
      blocked: false,
      reason: MISSING_ELIGIBILITY_MESSAGE,
      eligibility,
    };
  }
  if (otcBlocked === true) {
    return {
      allowed: false,
      unavailable: false,
      blocked: true,
      reason: getFurtherDisbursementEligibilityReason(eligibility)
        || 'Disbursement is blocked because OTC is on Hold. Release OTC before disbursement.',
      eligibility,
    };
  }

  if (requireCanFurtherDisburse && booleanValue(readValue(eligibility, 'canFurtherDisburse', 'CanFurtherDisburse')) !== true) {
    return {
      allowed: false,
      unavailable: false,
      blocked: false,
      reason: getFurtherDisbursementEligibilityReason(eligibility)
        || 'This loan is no longer eligible for further disbursement.',
      eligibility,
    };
  }

  return { allowed: true, unavailable: false, blocked: false, reason: '', eligibility };
}

export async function loadFurtherDisbursementEligibility(
  agentCustomerId,
  applicationProductDetailsId,
  options = {},
) {
  if (agentCustomerId == null || applicationProductDetailsId == null) {
    throw new Error('Further Disbursement customer and product identifiers are required.');
  }

  const eligibility = await operationsFurtherDisbursementService.getEligibility(
    agentCustomerId,
    applicationProductDetailsId,
  );
  const returnedCustomerId = readValue(eligibility, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  const returnedProductId = readValue(eligibility, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  if ((returnedCustomerId != null && !sameIdentifier(returnedCustomerId, agentCustomerId))
    || (returnedProductId != null && !sameIdentifier(returnedProductId, applicationProductDetailsId))) {
    throw new Error('Further Disbursement eligibility does not match the selected customer and product.');
  }

  const result = evaluateFurtherDisbursementEligibility(eligibility, options);
  if (!result.allowed) {
    const error = new Error(result.reason);
    error.code = result.unavailable ? 'FURTHER_DISBURSEMENT_ELIGIBILITY_UNAVAILABLE' : 'FURTHER_DISBURSEMENT_OTC_BLOCKED';
    error.eligibility = eligibility;
    error.blockReason = result.reason;
    throw error;
  }
  return eligibility;
}

export { MISSING_ELIGIBILITY_MESSAGE };
