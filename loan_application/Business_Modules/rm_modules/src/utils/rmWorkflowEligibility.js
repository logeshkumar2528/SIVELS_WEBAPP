import {
  extractWorkflowStatus,
  isFinalOperationsStatus,
} from '../../../../Core/src/utils/applicationWorkflowStatus';
import { resolveApplicationOwnership } from '../../../../Core/src/utils/ownershipHelper';
import { RM_WORKFLOW_CODES } from './rmWorkflowStatus';
import {
  getAccessToken,
  getTabRole,
  LOGOUT_EVENT_KEY,
  TAB_USER_KEY,
} from '../../../../Core/src/auth/tokenStore';
import { PERMISSIONS_CHANGED_EVENT } from '../../../../Core/src/auth/permissions';

const workflowCache = new Map();
const workflowRequests = new Map();
const WORKFLOW_CACHE_TTL_MS = 15_000;
let activeSessionKey = null;
let workflowSessionRevision = 0;

function readSessionUser() {
  try {
    const tabUser = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TAB_USER_KEY) : null;
    const raw = tabUser
      || (typeof localStorage !== 'undefined' ? localStorage.getItem('sivels_currentUser') : null)
      || (typeof localStorage !== 'undefined' ? localStorage.getItem('rmData') : null);
    const user = raw ? JSON.parse(raw) : null;
    return user && typeof user === 'object' ? user : {};
  } catch {
    return {};
  }
}

function getSessionKey() {
  const token = getAccessToken() || '';
  const user = readSessionUser();
  const role = String(user.roleCode || user.role || getTabRole() || '').trim().toUpperCase();
  const identity = user.rmId ?? user.RmId ?? user.userId ?? user.id ?? user.legacyId ?? '';
  // Access-token rotation is part of the same authenticated session. Keep the
  // cache identity tied to the authenticated user and role, not the token value.
  const nextKey = token ? `${role}:${identity}` : 'anonymous';

  if (activeSessionKey !== nextKey) {
    workflowCache.clear();
    workflowRequests.clear();
    activeSessionKey = nextKey;
    workflowSessionRevision += 1;
  }

  return nextKey;
}

function clearSessionScopedWorkflowCache(invalidateInFlight = true) {
  workflowCache.clear();
  if (invalidateInFlight) {
    workflowRequests.clear();
    activeSessionKey = null;
    workflowSessionRevision += 1;
  }
}

if (typeof window !== 'undefined') {
  // Permission hydration during same-user session restoration must not cancel
  // an in-flight workflow lookup. A changed authenticated identity is still
  // detected by getSessionKey() and invalidated below.
  window.addEventListener(PERMISSIONS_CHANGED_EVENT, () => {
    clearSessionScopedWorkflowCache(!getAccessToken());
  });
  window.addEventListener('storage', (event) => {
    const tokenWasRemoved = (
      (event.key === 'authToken' || event.key === 'refreshToken')
      && event.newValue === null
    );
    if (
      event.key === null ||
      event.key === LOGOUT_EVENT_KEY ||
      event.key === TAB_USER_KEY ||
      event.key === 'sivels_currentUser' ||
      tokenWasRemoved
    ) {
      clearSessionScopedWorkflowCache();
    }
  });
}

function unwrapCustomerResponse(response) {
  if (Array.isArray(response)) return response[0] || null;
  return response?.value?.[0] || response?.data?.[0] || response?.data || response?.value || response;
}

function numericId(value) {
  const id = Number(value);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export function isApplicationOwnedByRm(record, rmId) {
  const currentRmId = numericId(rmId);
  if (!record || !currentRmId) return false;

  const ownership = resolveApplicationOwnership(record);
  return (
    (ownership.isAgentCreated || ownership.isDirectRm) &&
    numericId(ownership.rmId) === currentRmId
  );
}

export function isReturnedToRm(recordOrStatus) {
  const status = extractWorkflowStatus(recordOrStatus);
  return (
    status.workflowStatusCode === RM_WORKFLOW_CODES.RETURNED_TO_RM ||
    (!status.workflowStatusCode && Number(status.legacyStatus) === 6)
  );
}

export function getRmVerificationAction(recordOrStatus) {
  const status = extractWorkflowStatus(recordOrStatus);
  const code = status.workflowStatusCode;

  if (isFinalOperationsStatus(status.operationsStatus) || isFinalOperationsStatus(code)) {
    return {
      action: 'view',
      label: 'View',
      message: 'This application is already in a final Operations status and is read-only for RM users.',
    };
  }

  if (code === RM_WORKFLOW_CODES.RM_PENDING && Number(status.legacyStatus) === 1) {
    return { action: 'start', label: 'Verify Now', message: '' };
  }

  if (code === RM_WORKFLOW_CODES.RM_IN_PROGRESS && Number(status.legacyStatus) === 1) {
    return { action: 'resume', label: 'Resume Verification', message: '' };
  }

  if (
    code === RM_WORKFLOW_CODES.RETURNED_TO_RM ||
    (!code && Number(status.legacyStatus) === 6)
  ) {
    return { action: 'resume', label: 'Resume Verification', message: '' };
  }

  if (code === RM_WORKFLOW_CODES.NEW || Number(status.legacyStatus) === 0) {
    return {
      action: 'blocked',
      label: 'Awaiting Agent Submission',
      message: 'This application must be submitted to RM before verification can begin.',
    };
  }

  return {
    action: 'blocked',
    label: 'Verification Unavailable',
    message: 'This application is not currently eligible for RM verification.',
  };
}

export function getRmWizardEligibility(record, rmId) {
  const status = extractWorkflowStatus(record);

  if (!isApplicationOwnedByRm(record, rmId)) {
    return {
      allowed: false,
      status,
      reason: 'This application is not assigned to the authenticated RM.',
    };
  }

  if (
    (status.workflowStatusCode === RM_WORKFLOW_CODES.RM_IN_PROGRESS && Number(status.legacyStatus) === 1) ||
    isReturnedToRm(status)
  ) {
    return { allowed: true, status, reason: '' };
  }

  if (status.workflowStatusCode === RM_WORKFLOW_CODES.NEW || Number(status.legacyStatus) === 0) {
    return {
      allowed: false,
      status,
      reason: 'This application must be submitted to RM before the verification wizard can be opened.',
    };
  }

  if (status.workflowStatusCode === RM_WORKFLOW_CODES.RM_PENDING) {
    return {
      allowed: false,
      status,
      reason: 'RM verification must be started from the Pending Applications queue before editing this application.',
    };
  }

  return {
    allowed: false,
    status,
    reason: 'This application is not currently eligible for RM editing.',
  };
}

export function getDeclarationSubmissionState(recordOrStatus) {
  const status = extractWorkflowStatus(recordOrStatus);
  const code = status.workflowStatusCode;
  const legacyStatus = Number(status.legacyStatus);

  if (legacyStatus === 2 && (!code || code === RM_WORKFLOW_CODES.BO_PENDING)) {
    return { eligible: false, alreadySubmitted: true, status, reason: '' };
  }

  const eligible =
    legacyStatus === 1 &&
    (!code || code === RM_WORKFLOW_CODES.RM_PENDING || code === RM_WORKFLOW_CODES.RM_IN_PROGRESS);

  if (eligible) {
    return { eligible: true, alreadySubmitted: false, status, reason: '' };
  }

  return {
    eligible: false,
    alreadySubmitted: false,
    status,
    reason:
      legacyStatus === 0 || code === RM_WORKFLOW_CODES.NEW
        ? 'This application is still with the agent and cannot be logged to HO yet.'
        : 'This application is not currently eligible for RM final submission.',
  };
}

export async function fetchCachedWorkflowRecord({ applicationId, applicationProductDetailsId = '', fetcher, apiBase }) {
  const key = String(applicationId || '').trim();
  const productKey = String(applicationProductDetailsId || '').trim();
  const hasValidApplicationId = /^\d+$/.test(key) && Number(key) > 0;
  if (!hasValidApplicationId || typeof fetcher !== 'function') {
    throw new Error('A valid application ID and workflow fetcher are required.');
  }

  const sessionKey = getSessionKey();
  const sessionRevision = workflowSessionRevision;
  const cacheKey = `${sessionKey}:${key}:${productKey}`;
  const cached = workflowCache.get(cacheKey);
  if (cached && Date.now() - cached.createdAt < WORKFLOW_CACHE_TTL_MS) {
    return cached.record;
  }

  let requestEntry = workflowRequests.get(cacheKey);
  if (!requestEntry) {
    const requestPromise = (async () => {
      const response = await fetcher(`${apiBase}/AgentAddCustomer/${encodeURIComponent(key)}`);
      if (!response?.ok) {
        throw new Error(`Unable to verify application workflow (${response?.status || 'unknown'}).`);
      }

      const payload = await response.json();
      const record = unwrapCustomerResponse(payload);
      if (!record || typeof record !== 'object') {
        throw new Error('The application workflow response was empty.');
      }

      if (workflowSessionRevision !== sessionRevision || getSessionKey() !== sessionKey) {
        throw new Error('The authenticated session changed while verifying application workflow.');
      }

      workflowCache.set(cacheKey, { record, createdAt: Date.now() });
      return record;
    })();
    requestEntry = { promise: requestPromise };
    workflowRequests.set(cacheKey, requestEntry);
  }

  try {
    return await requestEntry.promise;
  } finally {
    if (workflowRequests.get(cacheKey) === requestEntry) {
      workflowRequests.delete(cacheKey);
    }
  }
}

export function cacheWorkflowRecord(applicationId, record, applicationProductDetailsId = '') {
  if (!applicationId || !record) return;
  const sessionKey = getSessionKey();
  const cacheKey = `${sessionKey}:${String(applicationId)}:${String(applicationProductDetailsId || '').trim()}`;
  workflowCache.set(cacheKey, { record, createdAt: Date.now() });
}

export function clearWorkflowRecord(applicationId, applicationProductDetailsId = '') {
  if (!applicationId) return;
  const sessionKey = getSessionKey();
  const applicationPrefix = `${sessionKey}:${String(applicationId)}:`;
  if (applicationProductDetailsId !== '') {
    workflowCache.delete(`${applicationPrefix}${String(applicationProductDetailsId).trim()}`);
    return;
  }
  [...workflowCache.keys()].forEach((key) => {
    if (key.startsWith(applicationPrefix)) workflowCache.delete(key);
  });
}

export function clearWorkflowRecordCache() {
  clearSessionScopedWorkflowCache();
}
