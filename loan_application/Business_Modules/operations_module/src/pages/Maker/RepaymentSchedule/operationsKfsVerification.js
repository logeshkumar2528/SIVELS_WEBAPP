import {
  buildCanonicalScheduleBasisRecord,
  buildScheduleBasisSnapshot,
} from '../../../services/operationsScheduleFreshness';

const VERIFICATION_STORAGE_PREFIX = 'sivels.operations.kfs-verification.';

function getStorage() {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

function storageKey(agentCustomerId, applicationProductDetailsId) {
  return `${VERIFICATION_STORAGE_PREFIX}${String(agentCustomerId)}:${String(applicationProductDetailsId)}`;
}

export function readInitialKfsVerification(agentCustomerId, applicationProductDetailsId) {
  const storage = getStorage();
  if (!storage || agentCustomerId == null || applicationProductDetailsId == null) return null;
  try {
    const value = storage.getItem(storageKey(agentCustomerId, applicationProductDetailsId));
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

export function persistInitialKfsVerification(agentCustomerId, applicationProductDetailsId, fingerprint) {
  const storage = getStorage();
  if (!storage || agentCustomerId == null || applicationProductDetailsId == null || !fingerprint) return;
  try {
    storage.setItem(storageKey(agentCustomerId, applicationProductDetailsId), JSON.stringify({
      fingerprint,
      verifiedAt: new Date().toISOString(),
    }));
  } catch {
    // Session storage is only verification evidence; backend validation remains authoritative.
  }
}

export function clearInitialKfsVerification(agentCustomerId, applicationProductDetailsId) {
  const storage = getStorage();
  if (!storage || agentCustomerId == null || applicationProductDetailsId == null) return;
  try {
    storage.removeItem(storageKey(agentCustomerId, applicationProductDetailsId));
  } catch {
    // Ignore storage cleanup failures; the in-memory verification state is still cleared.
  }
}

export function buildInitialKfsVerificationFingerprint({
  agentCustomerId,
  applicationProductDetailsId,
  schedule,
  loanBasic,
  scheduleMethods = [],
  feesSignature,
} = {}) {
  const canonical = buildCanonicalScheduleBasisRecord(
    { ...(loanBasic || {}), ...(schedule || {}) },
    scheduleMethods,
    feesSignature,
  );
  const basis = buildScheduleBasisSnapshot(canonical);

  return JSON.stringify({
    agentCustomerId: agentCustomerId == null ? null : String(agentCustomerId),
    applicationProductDetailsId: applicationProductDetailsId == null
      ? null
      : String(applicationProductDetailsId),
    scheduleIdentity: {
      id: basis.activeScheduleId,
      version: basis.activeScheduleVersion,
    },
    basis,
  });
}

export function matchesInitialKfsVerification(snapshot, context) {
  const candidate = snapshot?.fingerprint
    ? snapshot
    : readInitialKfsVerification(context?.agentCustomerId, context?.applicationProductDetailsId);
  if (!candidate?.fingerprint) return false;
  return candidate.fingerprint === buildInitialKfsVerificationFingerprint(context);
}
