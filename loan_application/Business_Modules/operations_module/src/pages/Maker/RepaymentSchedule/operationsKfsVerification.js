import {
  buildCanonicalScheduleBasisRecord,
  buildScheduleBasisSnapshot,
} from '../../../services/operationsScheduleFreshness';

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
  if (!snapshot?.fingerprint) return false;
  return snapshot.fingerprint === buildInitialKfsVerificationFingerprint(context);
}
