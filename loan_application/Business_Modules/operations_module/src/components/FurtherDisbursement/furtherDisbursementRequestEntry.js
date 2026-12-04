import { getStoredUser } from '../../../../../Core/src/auth/session';
import operationsFurtherDisbursementService from '../../services/operationsFurtherDisbursementService';
import {
  evaluateFurtherDisbursementEligibility,
  loadFurtherDisbursementEligibility,
} from './furtherDisbursementEligibility';

const OPEN_REQUEST_STATUSES = new Set([
  'DRAFT',
  'PREVIEWED',
  'RETURNED',
  'SUBMITTED',
  'CHECKER_IN_PROGRESS',
]);
const CLOSED_REQUEST_STATUSES = new Set(['APPROVED', 'CANCELLED']);
const RESUMABLE_REQUEST_STATUSES = new Set(['DRAFT', 'PREVIEWED', 'RETURNED']);

function requestRows(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  return value.requests || value.Requests || value.items || value.Items || value.data || value.Data || [];
}

function requestIdFrom(value) {
  return value?.operationsFurtherDisbursementRequestId
    ?? value?.OperationsFurtherDisbursementRequestId
    ?? value?.requestId
    ?? value?.RequestId
    ?? value?.id
    ?? value?.Id;
}

function requestStatusFrom(value) {
  return String(
    value?.requestStatus
      ?? value?.RequestStatus
      ?? value?.workflowStatusCode
      ?? value?.WorkflowStatusCode
      ?? value?.status
      ?? value?.Status
      ?? '',
  ).trim().toUpperCase();
}

function requestProductIdFrom(value) {
  return value?.applicationProductDetailsId ?? value?.ApplicationProductDetailsId;
}

function readBooleanFlag(value, ...keys) {
  const flag = keys.reduce((resolved, key) => resolved ?? value?.[key], null);
  return flag === true
    || flag === 1
    || ['true', '1', 'yes'].includes(String(flag || '').trim().toLowerCase());
}

function sameProduct(left, right) {
  return left != null && right != null && String(left).trim() === String(right).trim();
}

export async function resolveFurtherDisbursementEntry({ agentCustomerId, applicationProductDetailsId } = {}) {
  const history = await operationsFurtherDisbursementService.getRequestsByCustomer(
    agentCustomerId,
    applicationProductDetailsId,
  );
  const candidates = requestRows(history).filter((request) => (
    sameProduct(requestProductIdFrom(request), applicationProductDetailsId)
  ));

  const detailedCandidates = await Promise.all(candidates.map(async (request) => {
    const id = requestIdFrom(request);
    if (id == null) return { request, details: null };
    const details = await operationsFurtherDisbursementService.getRequestById(id);
    return { request, details };
  }));
  const matchingRequest = detailedCandidates
    .map(({ request, details }) => ({ request: { ...request, ...(details || {}) }, details }))
    .find(({ request }) => !CLOSED_REQUEST_STATUSES.has(requestStatusFrom(request)));

  if (matchingRequest) {
    const request = matchingRequest.request;
    const requestId = requestIdFrom(request);
    const requestStatus = requestStatusFrom(request);
    const makerCanEditRequest = readBooleanFlag(request, 'makerCanEditRequest', 'MakerCanEditRequest');
    const makerCanViewRequest = readBooleanFlag(
      request,
      'makerCanViewRequest',
      'MakerCanViewRequest',
      'canViewRequest',
      'CanViewRequest',
    );
    let eligibility = null;
    let eligibilityError = '';
    try {
      eligibility = await operationsFurtherDisbursementService.getEligibility(
        agentCustomerId,
        applicationProductDetailsId,
      );
    } catch (error) {
      eligibilityError = error?.message || 'Further Disbursement eligibility is unavailable. Refresh before editing.';
    }
    const otcDecision = evaluateFurtherDisbursementEligibility(eligibility);
    const action = RESUMABLE_REQUEST_STATUSES.has(requestStatus)
      && makerCanEditRequest
      && otcDecision.allowed
      ? 'resume'
      : (makerCanViewRequest || matchingRequest.details ? 'view' : null);
    return {
      action,
      requestId,
      requestStatus,
      request,
      makerCanEditRequest,
      makerCanViewRequest: makerCanViewRequest || Boolean(matchingRequest.details),
      eligibility,
      eligibilityError: eligibilityError || (otcDecision.allowed ? '' : otcDecision.reason),
      otcMutationAllowed: otcDecision.allowed,
    };
  }

  const eligibility = await operationsFurtherDisbursementService.getEligibility(
    agentCustomerId,
    applicationProductDetailsId,
  );
  return {
    action: evaluateFurtherDisbursementEligibility(eligibility, { requireCanFurtherDisburse: true }).allowed ? 'create' : null,
    requestId: null,
    requestStatus: '',
    request: null,
    makerCanEditRequest: false,
    makerCanViewRequest: false,
    eligibility,
    eligibilityError: evaluateFurtherDisbursementEligibility(eligibility, { requireCanFurtherDisburse: true }).reason,
    otcMutationAllowed: evaluateFurtherDisbursementEligibility(eligibility, { requireCanFurtherDisburse: true }).allowed,
  };
}

function resolveCreatedBy(createdBy) {
  const numericCreatedBy = Number(createdBy);
  if (Number.isFinite(numericCreatedBy) && numericCreatedBy > 0) return numericCreatedBy;
  const storedUser = getStoredUser(['MAKER']) || getStoredUser() || {};
  const storedId = Number(
    storedUser?.operationsUserId
      ?? storedUser?.OperationsUserId
      ?? storedUser?.staffId
      ?? storedUser?.StaffId
      ?? storedUser?.userId
      ?? storedUser?.UserId,
  );
  return Number.isFinite(storedId) && storedId > 0 ? storedId : null;
}

export async function startFurtherDisbursementRequest({ agentCustomerId, applicationProductDetailsId, createdBy } = {}) {
  const entry = await resolveFurtherDisbursementEntry({ agentCustomerId, applicationProductDetailsId });
  if (entry.requestId != null) {
    let eligibility = null;
    let eligibilityError = '';
    try {
      eligibility = await operationsFurtherDisbursementService.getEligibility(
        agentCustomerId,
        applicationProductDetailsId,
      );
    } catch (error) {
      eligibilityError = error?.message || 'Further Disbursement eligibility is unavailable. Refresh before editing.';
    }
    const decision = evaluateFurtherDisbursementEligibility(eligibility);
    return {
      requestId: entry.requestId,
      eligibility,
      action: entry.action === 'resume' && decision.allowed ? 'resume' : 'view',
      eligibilityError: eligibilityError || (decision.allowed ? '' : decision.reason),
      resumed: true,
    };
  }
  const eligibility = await loadFurtherDisbursementEligibility(
    agentCustomerId,
    applicationProductDetailsId,
    { requireCanFurtherDisburse: true },
  );

  const history = await operationsFurtherDisbursementService.getRequestsByCustomer(
    agentCustomerId,
    applicationProductDetailsId,
  );
  const existingRequest = requestRows(history).find((request) => (
    sameProduct(requestProductIdFrom(request), applicationProductDetailsId)
    && OPEN_REQUEST_STATUSES.has(requestStatusFrom(request))
  ));
  let resolvedRequestId = requestIdFrom(existingRequest);

  if (resolvedRequestId == null) {
    const payload = {
      agentCustomerId: Number(agentCustomerId),
      applicationProductDetailsId: Number(applicationProductDetailsId),
    };
    const resolvedCreatedBy = resolveCreatedBy(createdBy);
    if (resolvedCreatedBy != null) payload.createdBy = resolvedCreatedBy;
    const response = await operationsFurtherDisbursementService.createDraft(payload);
    resolvedRequestId = requestIdFrom(response);
  }

  if (resolvedRequestId == null) throw new Error('The backend did not return a request ID for the draft.');
  return { requestId: resolvedRequestId, eligibility, action: existingRequest ? 'resume' : 'create', resumed: Boolean(existingRequest) };
}
