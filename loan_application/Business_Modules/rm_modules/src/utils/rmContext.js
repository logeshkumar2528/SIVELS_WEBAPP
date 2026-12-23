/**
 * Shared RM session + agent ownership helpers.
 * Keeps approved / submission-history / dashboard filtering consistent.
 */

import { getStoredUser } from '../../../../Core/src/auth/session';
import { getTabRole } from '../../../../Core/src/auth/tokenStore';

export function resolveApiArray(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.value)) return data.value;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.data)) return data.data;
  return [];
}

function positiveId(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
}

function isRmUser(user) {
  const roleCode = String(user?.roleCode || '').trim().toUpperCase();
  const roleName = String(user?.role || user?.roleName || '').trim().toLowerCase();
  return roleCode === 'RM' || roleName.includes('rm') || roleName.includes('relationship');
}

function isRmRoleValue(value) {
  const normalized = String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return normalized === 'RM' || normalized === 'RELATIONSHIP_MANAGER' || normalized === 'RELATIONSHIPMANAGER';
}

function emptyRmContext() {
  return { rmId: null, branch: '', fullName: '' };
}

export function getCurrentRMContext() {
  try {
    const activeTabRole = getTabRole();
    if (activeTabRole && !isRmRoleValue(activeTabRole)) return emptyRmContext();

    // getStoredUser(['RM']) prioritizes the authenticated tab session and only
    // falls back to an RM-scoped session. It deliberately rejects another role's
    // global current-user value.
    const currentUser = getStoredUser(['RM']);
    if (!currentUser || !isRmUser(currentUser)) return emptyRmContext();

    const resolvedRmId = positiveId(
      currentUser.rmId
      ?? currentUser.RMId
      ?? currentUser.RmId
      ?? currentUser.rmid
      ?? currentUser.rmID
      // These legacy fields are accepted only from the already role-validated
      // authenticated RM record returned by getStoredUser(['RM']).
      ?? currentUser.id
      ?? currentUser.Id,
    );

    return {
      rmId: resolvedRmId,
      branch:
        currentUser?.branch ||
        currentUser?.Branch ||
        '',
      fullName:
        currentUser?.fullName ||
        currentUser?.FullName ||
        '',
    };
  } catch {
    return emptyRmContext();
  }
}

/**
 * Stable identity signature for guarding asynchronous RM list loads. Tokens are
 * intentionally excluded so ordinary token rotation does not discard valid data.
 */
export function getCurrentRMSessionSignature() {
  try {
    const activeTabRole = getTabRole();
    if (activeTabRole && !isRmRoleValue(activeTabRole)) return '';

    const user = getStoredUser(['RM']);
    if (!user || !isRmUser(user)) return '';

    const context = getCurrentRMContext();
    const role = String(user.roleCode || user.role || user.roleName || '').trim().toUpperCase();
    const userId = user.userId ?? user.UserId ?? user.id ?? user.Id ?? '';
    const mobile = user.mobileNumber ?? user.MobileNumber ?? user.phone ?? user.Phone ?? '';
    return [role, context.rmId || '', userId, mobile]
      .map((value) => String(value ?? '').trim())
      .join(':');
  } catch {
    return '';
  }
}

export function getAgentRmId(agent = {}) {
  return Number(
    agent.rmId ||
    agent.RMId ||
    agent.relationshipManagerId ||
    agent.RelationshipManagerId ||
    agent.managerId ||
    agent.ManagerId ||
    agent.reportingManagerId ||
    agent.reportToRmId ||
    agent.reportManagerId ||
    agent.createdBy ||
    agent.CreatedBy ||
    0
  );
}

export function getAgentId(agent = {}) {
  return Number(agent.agentId || agent.AgentId || 0);
}

/** Agents that belong to the logged-in RM only. */
export function filterAgentsForRm(agents, rmId) {
  const targetRmId = Number(rmId || 0);
  if (!targetRmId) return [];

  return (agents || []).filter((agent) => getAgentRmId(agent) === targetRmId);
}

export function buildAllowedAgentIdSet(agents) {
  return new Set(
    (agents || [])
      .map((agent) => getAgentId(agent))
      .filter((id) => Number.isFinite(id) && id > 0)
  );
}

export function normalizeApplicationStatus(status, statusName = '') {
  const namedStatus = String(statusName || '').trim().toLowerCase();
  if (namedStatus.includes('approved') || namedStatus.includes('logged to ho')) return 'Logged to HO';
  if (namedStatus.includes('returned') || namedStatus.includes('reject')) return 'Returned';
  if (namedStatus.includes('review')) return 'Under Review';
  if (namedStatus.includes('pending') || namedStatus.includes('progress')) return 'Pending';
  if (namedStatus.includes('new') || namedStatus.includes('draft')) return 'New';

  if (status !== null && status !== undefined && status !== '') {
    const numericStatus = Number(status);
    if (!Number.isNaN(numericStatus)) {
      if (numericStatus === 6) return 'Returned';
      if (numericStatus === 5) return 'Rejected';
      if (numericStatus === 4) return 'Approved';
      if (numericStatus === 3) return 'Under Review';
      if (numericStatus === 2) return 'Logged to HO';
      if (numericStatus === 1) return 'Pending';
      if (numericStatus === 0) return 'New';
    }
  }

  const raw = String(status || '').trim();
  if (!raw || raw.toLowerCase() === 'draft') return 'New';
  return raw.replace(/^./, (letter) => letter.toUpperCase());
}
