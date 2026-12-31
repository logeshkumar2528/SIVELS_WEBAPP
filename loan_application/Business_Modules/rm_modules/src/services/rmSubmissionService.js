import { apiFetch } from '../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../Core/src/api/apiConfig';
import { extractApiValidationMessage } from '../../../../Core/src/utils/apiErrorHandler';
import { extractWorkflowStatus } from '../../../../Core/src/utils/applicationWorkflowStatus';
import { RM_WORKFLOW_CODES } from '../utils/rmWorkflowStatus';
import {
  getApplicationEditDeniedMessage,
  invalidateApplicationEditState,
  isApplicationEditAllowed,
  revalidateApplicationEditState,
} from '../state/ApplicationDraftContext';

const API_BASE = API_BASE_URL;

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function buildApiError(response, data, fallback) {
  const error = new Error(extractApiValidationMessage(
    { response: { status: response?.status, data } },
    fallback,
  ));
  error.response = { status: response?.status, data };
  return error;
}

function unwrapApiRecord(data) {
  if (Array.isArray(data)) return data[0] || null;
  return data?.value?.[0]
    || data?.data?.[0]
    || data?.items?.[0]
    || data?.value
    || data?.data
    || data?.items
    || data;
}

function readBoolean(value) {
  if (value === true || value === false) return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return undefined;
}

function assertReadinessIdentity(readiness, customerId, productId) {
  const readinessCustomerId = positiveId(readiness?.agentCustomerId ?? readiness?.AgentCustomerId);
  const readinessProductId = positiveId(
    readiness?.applicationProductDetailsId ?? readiness?.ApplicationProductDetailsId,
  );
  if (readinessCustomerId !== customerId || readinessProductId !== productId) {
    throw new Error('The RM readiness response did not match the selected application product. Please refresh and try again.');
  }
}

export async function completeRmDeclaration({ agentCustomerId, applicationProductDetailsId }) {
  const customerId = positiveId(agentCustomerId);
  const productId = positiveId(applicationProductDetailsId);
  if (!customerId) throw new Error('Invalid customer ID for Declaration completion.');
  if (!productId) throw new Error('The selected application product could not be identified.');

  const response = await apiFetch(`${API_BASE}/ApplicationWorkflow/${customerId}/declaration-complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ applicationProductDetailsId: productId }),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw buildApiError(
      response,
      data,
      `Unable to save Declaration completion (${response.status}). Please try again.`,
    );
  }
  return data;
}

export async function getRmApplicationReadiness({ agentCustomerId, applicationProductDetailsId }) {
  const customerId = positiveId(agentCustomerId);
  const productId = positiveId(applicationProductDetailsId);
  if (!customerId) throw new Error('Invalid customer ID for RM readiness.');
  if (!productId) throw new Error('The selected application product could not be identified for RM readiness.');

  const response = await apiFetch(
    `${API_BASE}/ApplicationWorkflow/${customerId}/rm-readiness?applicationProductDetailsId=${productId}`,
  );
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw buildApiError(
      response,
      data,
      `Unable to verify RM submission readiness (${response.status}). Please refresh and try again.`,
    );
  }

  const readiness = unwrapApiRecord(data);
  assertReadinessIdentity(readiness, customerId, productId);
  return readiness;
}

export async function submitRmApplicationToBackOffice({ agentCustomerId, applicationProductDetailsId }) {
  const customerId = positiveId(agentCustomerId);
  const productId = positiveId(applicationProductDetailsId);
  if (!customerId) throw new Error('Invalid customer ID for final submission.');
  if (!productId) throw new Error('The selected application product could not be identified.');

  const statusRes = await apiFetch(`${API_BASE}/AgentAddCustomer/${customerId}`);
  if (!statusRes.ok) {
    const statusData = await statusRes.json().catch(() => null);
    throw buildApiError(
      statusRes,
      statusData,
      `Unable to verify application workflow (${statusRes.status}). Please refresh and try again.`,
    );
  }

  const statusData = await statusRes.json().catch(() => null);
  const customer = unwrapApiRecord(statusData);
  const currentStatus = extractWorkflowStatus(customer);
  if (
    currentStatus.workflowStatusCode === RM_WORKFLOW_CODES.BO_PENDING
    || Number(currentStatus.legacyStatus) === 2
  ) {
    return { alreadySubmitted: true, confirmedStatus: currentStatus };
  }
  const statusIsRmSubmissionEligible =
    Number(currentStatus.legacyStatus) === 1
    && (
      !currentStatus.workflowStatusCode
      || currentStatus.workflowStatusCode === RM_WORKFLOW_CODES.RM_PENDING
      || currentStatus.workflowStatusCode === RM_WORKFLOW_CODES.RM_IN_PROGRESS
    );
  if (!statusIsRmSubmissionEligible) {
    throw new Error('This application is not currently eligible for RM final submission.');
  }

  const readiness = await getRmApplicationReadiness({
    agentCustomerId: customerId,
    applicationProductDetailsId: productId,
  });
  const declarationCompleted = readBoolean(
    readiness?.declarationCompleted ?? readiness?.DeclarationCompleted,
  );
  const rmSubmissionReady = readBoolean(
    readiness?.rmSubmissionReady ?? readiness?.RmSubmissionReady,
  );
  if (declarationCompleted !== true || rmSubmissionReady !== true) {
    const failedChecks = Array.isArray(readiness?.failedChecks)
      ? readiness.failedChecks.filter((check) => check && check.passed !== true)
      : [];
    const message = failedChecks
      .map((check) => check.detail || check.label || check.code)
      .filter(Boolean)
      .join(' ')
      || 'The application is not ready for RM submission. Complete the Declaration and all mandatory FI requirements.';
    const error = new Error(message);
    error.response = { status: 200, data: readiness };
    throw error;
  }

  const latestEditState = await revalidateApplicationEditState(customerId, productId);
  if (!isApplicationEditAllowed(latestEditState)) {
    invalidateApplicationEditState(customerId, productId);
    throw new Error(getApplicationEditDeniedMessage(latestEditState));
  }

  const putRes = await apiFetch(`${API_BASE}/AgentAddCustomer/${customerId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 2 }),
  });
  if (!putRes.ok) {
    let errorData = null;
    try { errorData = await putRes.json(); } catch { /* use status fallback */ }
    throw buildApiError(
      putRes,
      errorData,
      `Failed to update application status to Logged to HO (${putRes.status})`,
    );
  }

  const confirmRes = await apiFetch(`${API_BASE}/AgentAddCustomer/${customerId}`);
  if (!confirmRes.ok) {
    const confirmData = await confirmRes.json().catch(() => null);
    throw buildApiError(
      confirmRes,
      confirmData,
      `Unable to confirm application submission (${confirmRes.status})`,
    );
  }
  const confirmedData = await confirmRes.json().catch(() => null);
  const confirmedStatus = extractWorkflowStatus(
    Array.isArray(confirmedData) ? confirmedData[0] : (confirmedData?.value?.[0] || confirmedData?.data?.[0] || confirmedData),
  );
  const hasWorkflowStatusCode = Boolean(String(confirmedStatus.workflowStatusCode || '').trim());
  const hasLegacyStatus = confirmedStatus.legacyStatus !== null
    && confirmedStatus.legacyStatus !== undefined
    && String(confirmedStatus.legacyStatus).trim() !== '';
  const submissionConfirmed = hasWorkflowStatusCode
    ? confirmedStatus.workflowStatusCode === RM_WORKFLOW_CODES.BO_PENDING
    : (hasLegacyStatus && Number(confirmedStatus.legacyStatus) === 2);
  if (!submissionConfirmed) {
    throw new Error('Application submission could not be confirmed by the server. Please refresh and try again.');
  }

  invalidateApplicationEditState(customerId, productId);
  return { alreadySubmitted: false, confirmedStatus };
}
