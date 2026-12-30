import { apiFetch } from '../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../Core/src/api/apiConfig';
import { extractApiValidationMessage } from '../../../../Core/src/utils/apiErrorHandler';
import { extractWorkflowStatus } from '../../../../Core/src/utils/applicationWorkflowStatus';
import { getCurrentRMContext } from '../utils/rmContext';
import { RM_WORKFLOW_CODES } from '../utils/rmWorkflowStatus';
import { getDeclarationSubmissionState } from '../utils/rmWorkflowEligibility';
import {
  getApplicationEditDeniedMessage,
  invalidateApplicationEditState,
  isApplicationEditAllowed,
  revalidateApplicationEditState,
} from '../state/ApplicationDraftContext';

const API_BASE = API_BASE_URL;
const COMPLETION_PREFIX = 'sivels:rm-declaration-otp-complete:v1';

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function getCompletionKey(agentCustomerId, applicationProductDetailsId) {
  const rmId = positiveId(getCurrentRMContext()?.rmId);
  const customerId = positiveId(agentCustomerId);
  const productId = positiveId(applicationProductDetailsId);
  if (!rmId || !customerId || !productId) return null;
  return `${COMPLETION_PREFIX}:${rmId}:${customerId}:${productId}`;
}

export function markDeclarationOtpComplete(agentCustomerId, applicationProductDetailsId) {
  const key = getCompletionKey(agentCustomerId, applicationProductDetailsId);
  if (!key || typeof sessionStorage === 'undefined') return false;
  try {
    sessionStorage.setItem(key, JSON.stringify({ completedAt: new Date().toISOString() }));
    return true;
  } catch {
    return false;
  }
}

export function hasDeclarationOtpCompletion(agentCustomerId, applicationProductDetailsId) {
  const key = getCompletionKey(agentCustomerId, applicationProductDetailsId);
  if (!key || typeof sessionStorage === 'undefined') return false;
  try {
    return Boolean(sessionStorage.getItem(key));
  } catch {
    return false;
  }
}

export function clearDeclarationOtpCompletion(agentCustomerId, applicationProductDetailsId) {
  const key = getCompletionKey(agentCustomerId, applicationProductDetailsId);
  if (!key || typeof sessionStorage === 'undefined') return;
  try {
    sessionStorage.removeItem(key);
  } catch {
    // Session storage is only a temporary UI readiness marker.
  }
}

export async function submitRmApplicationToBackOffice({ agentCustomerId, applicationProductDetailsId }) {
  const customerId = positiveId(agentCustomerId);
  const productId = positiveId(applicationProductDetailsId);
  if (!customerId) throw new Error('Invalid customer ID for final submission.');
  if (!productId) throw new Error('The selected application product could not be identified.');

  const rmContext = getCurrentRMContext();
  const modifiedBy = positiveId(rmContext?.rmId);
  if (!modifiedBy) throw new Error('Unable to identify the authenticated RM. Please log in again.');

  const statusRes = await apiFetch(`${API_BASE}/AgentAddCustomer/${customerId}`);
  if (!statusRes.ok) {
    const statusData = await statusRes.json().catch(() => null);
    throw new Error(extractApiValidationMessage(
      { response: { status: statusRes.status, data: statusData } },
      `Unable to verify application workflow (${statusRes.status}). Please refresh and try again.`,
    ));
  }

  const statusData = await statusRes.json().catch(() => null);
  const customer = Array.isArray(statusData)
    ? statusData[0]
    : (Array.isArray(statusData?.value)
      ? statusData.value[0]
      : (Array.isArray(statusData?.data) ? statusData.data[0] : (statusData?.value ?? statusData?.data ?? statusData)));
  const submissionState = getDeclarationSubmissionState(customer);
  if (submissionState.alreadySubmitted) {
    return { alreadySubmitted: true, confirmedStatus: submissionState.status };
  }
  if (!submissionState.eligible) throw new Error(submissionState.reason);

  const latestEditState = await revalidateApplicationEditState(customerId, productId);
  if (!isApplicationEditAllowed(latestEditState)) {
    invalidateApplicationEditState(customerId, productId);
    throw new Error(getApplicationEditDeniedMessage(latestEditState));
  }

  const putRes = await apiFetch(`${API_BASE}/AgentAddCustomer/${customerId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentCustomerId: customerId, status: 2, modifiedBy }),
  });
  if (!putRes.ok) {
    let errorData = null;
    try { errorData = await putRes.json(); } catch { /* use status fallback */ }
    throw new Error(extractApiValidationMessage(
      { response: { status: putRes.status, data: errorData } },
      `Failed to update application status to Logged to HO (${putRes.status})`,
    ));
  }

  const confirmRes = await apiFetch(`${API_BASE}/AgentAddCustomer/${customerId}`);
  if (!confirmRes.ok) {
    const confirmData = await confirmRes.json().catch(() => null);
    throw new Error(extractApiValidationMessage(
      { response: { status: confirmRes.status, data: confirmData } },
      `Unable to confirm application submission (${confirmRes.status})`,
    ));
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
  clearDeclarationOtpCompletion(customerId, productId);
  return { alreadySubmitted: false, confirmedStatus };
}
