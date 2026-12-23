import { apiFetch } from '../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../Core/src/api/apiConfig';
import { getAccessToken, getTabRole } from '../../../../Core/src/auth/tokenStore';
import { getStoredUser } from '../../../../Core/src/auth/session';
import { PERMISSIONS_CHANGED_EVENT } from '../../../../Core/src/auth/permissions';
import { resolveApiArray } from '../utils/rmContext';

// Share only requests that are currently in flight. Completed responses are not
// retained, so list data remains authoritative on the next explicit load.
const inFlightRequests = new Map();
const rmIdentityRequests = new Map();
const rmIdentityCache = new Map();
let rmIdentityRevision = 0;
let rmIdentityListenersAttached = false;

function validId(value) {
  const normalized = String(value ?? '').trim();
  if (!normalized || ['0', 'null', 'undefined', 'nan'].includes(normalized.toLowerCase())) return null;
  const numeric = Number(normalized);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

// The directory response is the authoritative source for the resolved RM ID.
// Authentication-side legacy fields are only used as identity evidence after
// the active tab has been role-validated; they are never returned as the final
// RM ID without a matching RMMaster record.
function getRmMasterId(record) {
  if (!record || typeof record !== 'object') return null;
  return [
    record.rmId,
    record.RMId,
    record.RmId,
    record.rmid,
    record.id,
  ].map(validId).find(Boolean) || null;
}

function getExplicitRmId(user) {
  return validId(
    user?.rmId
    ?? user?.RMId
    ?? user?.RmId
    ?? user?.rmid
    ?? user?.rmID
    ?? user?.id
    ?? user?.Id,
  );
}

function isRmTabRole(value) {
  const normalized = String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return normalized === 'RM'
    || normalized === 'RELATIONSHIP_MANAGER'
    || normalized === 'RELATIONSHIPMANAGER';
}

function getActiveRmUser() {
  const tabRole = getTabRole();
  if (tabRole && !isRmTabRole(tabRole)) return null;
  return getStoredUser(['RM']) || null;
}

function getRmIdentitySessionKey() {
  const user = getActiveRmUser() || {};
  return [
    getAccessToken() || '',
    getExplicitRmId(user) || '',
    user?.userId || user?.UserId || '',
    user?.mobileNumber || user?.MobileNumber || user?.phone || '',
  ].map((value) => String(value ?? '').trim()).join(':');
}

function clearRmIdentityState() {
  rmIdentityRevision += 1;
  rmIdentityCache.clear();
  // Keep an invalidated request shareable until it settles. Its revision
  // guard prevents the result from being cached, and this avoids overlapping
  // replacement requests during the same-session refresh window.
  inFlightRequests.clear();
}

function attachRmIdentityListeners() {
  if (rmIdentityListenersAttached || typeof window === 'undefined') return;
  rmIdentityListenersAttached = true;
  window.addEventListener(PERMISSIONS_CHANGED_EVENT, clearRmIdentityState);
  window.addEventListener('storage', (event) => {
    if (
      event.key === null
      || event.key === 'sivels_currentUser'
      || event.key === 'sivels_logout_event'
      || event.key?.startsWith('sivels_session_')
      || event.key === 'rmData'
      || event.key === 'rmId'
    ) {
      clearRmIdentityState();
    }
  });
}

function getSessionKey() {
  return getRmIdentitySessionKey();
}

export function fetchRmSharedJson(path) {
  const requestKey = `${getSessionKey()}:${path}`;
  const existingRequest = inFlightRequests.get(requestKey);
  if (existingRequest) return existingRequest;

  const token = getAccessToken();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const request = apiFetch(`${API_BASE_URL}${path}`, { headers })
    .then(async (response) => {
      let data = null;
      if (response.ok) {
        try {
          data = await response.json();
        } catch {
          data = null;
        }
      }
      return { ok: response.ok, status: response.status, data };
    })
    .finally(() => {
      if (inFlightRequests.get(requestKey) === request) {
        inFlightRequests.delete(requestKey);
      }
    });

  inFlightRequests.set(requestKey, request);
  return request;
}

/**
 * Resolves the logged-in RM against the existing authenticated RMMaster directory
 * lookup used by the RM Profile page. The request and resolved identity are scoped
 * to the current authenticated session and shared by all RM consumers.
 */
export function resolveCurrentRmProfile() {
  return resolveCurrentRmProfileWithStatus().then((result) => result.identity);
}

/**
 * Resolves the current RM while preserving enough outcome information for
 * mounted consumers to distinguish a transient request invalidation/failure
 * from an authoritative unmatched identity.
 */
export function resolveCurrentRmProfileWithStatus() {
  attachRmIdentityListeners();
  const sessionKey = getRmIdentitySessionKey();
  if (rmIdentityCache.has(sessionKey)) {
    return Promise.resolve({
      identity: rmIdentityCache.get(sessionKey),
      reason: 'resolved',
      retryable: false,
    });
  }

  const existingRequest = rmIdentityRequests.get(sessionKey);
  if (existingRequest) return existingRequest;

  const requestRevision = rmIdentityRevision;
  const request = fetchRmSharedJson('/RMMaster').then((result) => {
    if (requestRevision !== rmIdentityRevision) {
      return { identity: null, reason: 'invalidated', retryable: true };
    }

    if (!result.ok) {
      const retryable =
        result.status == null ||
        result.status === 408 ||
        result.status === 429 ||
        result.status >= 500;
      return {
        identity: null,
        reason: retryable ? 'transient_failure' : 'request_failed',
        retryable,
      };
    }

    const user = getActiveRmUser() || {};
    const rows = resolveApiArray(result.data);
    const currentRmId = getExplicitRmId(user);
    const currentMobile = String(
      user?.mobileNumber || user?.MobileNumber || user?.phone || user?.Phone || '',
    ).replace(/\D/g, '');

    const idMatch = currentRmId
      ? rows.find((row) => getRmMasterId(row) === currentRmId)
      : null;
    const idMatchMobile = String(
      idMatch?.mobileNumber || idMatch?.MobileNumber || idMatch?.phone || idMatch?.Phone || '',
    ).replace(/\D/g, '');
    const idConflictsWithMobile = Boolean(currentMobile && idMatchMobile && idMatchMobile !== currentMobile);
    const mobileMatch = currentMobile
      ? rows.find((row) => (
        String(row?.mobileNumber || row?.MobileNumber || row?.phone || row?.Phone || '').replace(/\D/g, '') === currentMobile
      ))
      : null;
    const match = (!idConflictsWithMobile && idMatch) || mobileMatch || null;

    const rmId = getRmMasterId(match);
    if (!match || !rmId) {
      return { identity: null, reason: 'unmatched', retryable: false };
    }

    const identity = {
      rmId,
      profile: match,
    };
    rmIdentityCache.set(sessionKey, identity);
    return { identity, reason: 'resolved', retryable: false };
  }).catch(() => (
    requestRevision !== rmIdentityRevision
      ? { identity: null, reason: 'invalidated', retryable: true }
      : { identity: null, reason: 'transient_failure', retryable: true }
  ));

  rmIdentityRequests.set(sessionKey, request);
  request.then(
    () => {
      if (rmIdentityRequests.get(sessionKey) === request) rmIdentityRequests.delete(sessionKey);
    },
    () => {
      if (rmIdentityRequests.get(sessionKey) === request) rmIdentityRequests.delete(sessionKey);
    },
  );
  return request;
}

export default fetchRmSharedJson;
