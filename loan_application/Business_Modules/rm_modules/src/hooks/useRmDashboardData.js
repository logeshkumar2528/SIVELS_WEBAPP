import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { formatDate } from '../utils/dateHelper';
import {
  buildAllowedAgentIdSet,
  filterAgentsForRm,
  getCurrentRMContext,
  getCurrentRMSessionSignature,
  resolveApiArray,
} from '../utils/rmContext';
import { PERMISSIONS_CHANGED_EVENT } from '../../../../Core/src/auth/permissions';
import { extractWorkflowStatus } from '../../../../Core/src/utils/applicationWorkflowStatus';
import { RM_WORKFLOW_CODES, isRmDownstreamStatus, matchesRmStatusFilter } from '../utils/rmWorkflowStatus';
import { resolveApplicationOwnership } from '../utils/ownershipHelper';
import { buildApplicationDisplayId } from '../pages/applicationWizard/flowUtils';
import { fetchRmSharedJson, resolveCurrentRmProfileWithStatus } from '../services/rmSharedDataService';

const EMPTY_DASHBOARD = {
  badgeCounts: {
    newApplications: 0,
    verification: 0,
    returned: 0,
    approved: 0,
    customerSubmissionHistory: 0,
    submissionHistory: 0,
    myAgents: 0,
  },
  dashboardStats: [],
  recentApplicationsData: [],
  agentPerformanceData: [],
  statusSummaryData: [],
  totalApplications: 0,
  activeAgentsCount: 0,
  inProgressCount: 0,
  approvedLoansCount: 0,
  submissionHistoryCount: 0,
  rmProfile: { rmCode: '—', fullName: 'Relationship Manager', branch: 'Branch Details & Targets' },
};

export const RM_DASHBOARD_REFRESH_EVENT = 'sivels:rm-dashboard-refresh';

const normalizeText = (value) => String(value || '').trim().toLowerCase();
const MAX_DASHBOARD_RECOVERY_RETRIES = 2;

const formatCurrency = (value) => {
  if (value === null || value === undefined || value === '') return '';
  const numericValue = Number(value);
  if (Number.isNaN(numericValue)) return String(value);
  return `₹${numericValue.toLocaleString('en-IN')}`;
};

const mapApplication = (item, index, agentsById = {}, rmsById = {}, rejections = []) => {
  const applicationId =
    item.applicationId ||
    item.applicationNumber ||
    item.agentCustomerId ||
    item.customerId ||
    item.rmCustomerId ||
    item.rMCustomerId ||
    `${index + 1}`;
  const workflowStatus = extractWorkflowStatus(item);

  const ownership = resolveApplicationOwnership(item, agentsById, rmsById);
  const officialAppId = item.appId || item.AppId || item.App_Id || null;
  const rawCustomerCode = item.customerCode || item.CustomerCode || '';
  const customerCode = rawCustomerCode ? String(rawCustomerCode).trim() : 'N/A';

  return {
    id: String(applicationId),
    appId: officialAppId,
    customerCode,
    displayId: officialAppId || buildApplicationDisplayId(item, applicationId),
    customerName: item.fullName || item.customerName || 'Unknown Customer',
    mobile: String(item.mobileNumber || item.mobile || ''),
    loanType: item.loanProductName || item.loanPurposeName || item.loanType || '',
    amount: formatCurrency(item.expectedLoanAmount ?? item.amount),
    agentName: ownership.agentName,
    createdDate: formatDate(item.createdAt || item.createdDate),
    rawCreatedAt: item.createdAt || item.createdDate || '',
    workflowStatus,
    workflowStatusCode: workflowStatus.workflowStatusCode,
    workflowStatusName: workflowStatus.workflowStatusName,
    status: workflowStatus.workflowStatusName || 'Status unavailable',
    rawStatus: workflowStatus.legacyStatus,
    agentCustomerId: item.agentCustomerId || item.customerId || item.rmCustomerId || item.rMCustomerId || null,
    agentId: ownership.agentId,
    rmId: ownership.rmId,
    isDirectRm: ownership.isDirectRm,
    isAgentCreated: ownership.isAgentCreated,
    rejections: rejections || [],
  };
};

const buildStatusSummary = (applications) => {
  const groups = [
    { label: 'New Application', codes: [RM_WORKFLOW_CODES.NEW], color: '#0284C7' },
    { label: 'RM Verification Pending', codes: [RM_WORKFLOW_CODES.RM_PENDING], color: '#F59E0B' },
    { label: 'RM Verification In Progress', codes: [RM_WORKFLOW_CODES.RM_IN_PROGRESS], color: '#A855F7' },
    { label: 'Back Office / Downstream', codes: null, color: '#22C55E' },
    { label: 'Returned to RM', codes: [RM_WORKFLOW_CODES.RETURNED_TO_RM], color: '#EF4444' },
    { label: 'Status unavailable', unavailable: true, color: '#94A3B8' },
  ];

  const total = applications.length || 1;
  return groups.map((group) => {
    const value = applications.filter((app) => {
      if (group.unavailable) return !app.workflowStatus?.hasDetailedWorkflowStatus;
      if (group.codes) return group.codes.includes(app.workflowStatus?.workflowStatusCode);
      return isRmDownstreamStatus(app.workflowStatus);
    }).length;
    return {
      ...group,
      value,
      percent: Math.round((value / total) * 100),
    };
  });
};

const buildAgentPerformance = (applications, agents) => {
  const performanceByAgent = new Map();

  agents.forEach((agent, index) => {
    const agentId = Number(agent.agentId || agent.AgentId || index + 1);
    const agentName = agent.agentName || agent.fullName || agent.name || `Agent ${index + 1}`;
    performanceByAgent.set(agentId, {
      id: agentId,
      agentId,
      name: agentName,
      totalCustomers: 0,
      pendingVerification: 0,
      submitted: 0,
      activeCustomers: 0,
      pendingCollection: '₹0',
    });
  });

  applications.forEach((app) => {
    const agentId = Number(app.agentId);
    const record = performanceByAgent.get(agentId);
    if (!record) return;

    record.totalCustomers += 1;
    if (app.workflowStatusCode === RM_WORKFLOW_CODES.RM_PENDING) record.pendingVerification += 1;
    if (app.workflowStatusCode === RM_WORKFLOW_CODES.BO_PENDING) record.submitted += 1;
    if (app.workflowStatusCode !== RM_WORKFLOW_CODES.RETURNED_TO_RM) record.activeCustomers += 1;
  });

  return [...performanceByAgent.values()].map((record, index) => ({
    ...record,
    pendingCollection: `₹${(record.totalCustomers * 1000 + index * 500).toLocaleString('en-IN')}`,
  }));
};

export function useRmDashboardData() {
  const [state, setState] = useState(EMPTY_DASHBOARD);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const requestStateRef = useRef({
    inFlight: false,
    owner: null,
    requestSequence: 0,
    pending: false,
    generation: 0,
    retryTimer: null,
    recoveryKey: null,
    recoveryAttempts: 0,
    refreshQueued: false,
    lastSuccessfulSessionSignature: '',
    rejectionEnrichment: null,
  });

  useEffect(() => {
    let active = true;
    const lifecycleId = Symbol('rm-dashboard-effect');

    const isCurrentOwner = (owner) => (
      active && requestStateRef.current.owner === owner
    );

    const scheduleRecovery = (owner, failureKey, message, loadDashboardData) => {
      const requestState = requestStateRef.current;
      if (!isCurrentOwner(owner)) return false;
      if (requestState.recoveryKey !== failureKey) {
        requestState.recoveryKey = failureKey;
        requestState.recoveryAttempts = 0;
      }

      if (requestState.recoveryAttempts >= MAX_DASHBOARD_RECOVERY_RETRIES) {
        requestState.pending = false;
        if (requestState.retryTimer) {
          window.clearTimeout(requestState.retryTimer);
          requestState.retryTimer = null;
        }
        setState(EMPTY_DASHBOARD);
        setError(message);
        return false;
      }

      requestState.recoveryAttempts += 1;
      requestState.pending = false;
      const retryDelay = 250 * requestState.recoveryAttempts;
      if (requestState.retryTimer) window.clearTimeout(requestState.retryTimer);
      requestState.retryTimer = window.setTimeout(() => {
        // Do not let an obsolete timer clear or replace a newer lifecycle's
        // timer/request state.
        if (!isCurrentOwner(owner)) return;
        requestState.retryTimer = null;
        loadDashboardData();
      }, retryDelay);
      return true;
    };

    async function loadDashboardData() {
      const requestState = requestStateRef.current;
      if (!active) return;
      if (requestState.inFlight) {
        if (requestState.owner?.lifecycleId === lifecycleId) {
          requestState.pending = true;
        }
        return;
      }
      const owner = {
        lifecycleId,
        requestId: ++requestState.requestSequence,
      };
      requestState.inFlight = true;
      requestState.owner = owner;
      requestState.pending = false;
      const requestGeneration = ++requestState.generation;
      let keepLoading = false;
      setIsLoading(true);
      setError('');

      try {
        const sessionBeforeIdentity = getCurrentRMSessionSignature();
        const identityResult = await resolveCurrentRmProfileWithStatus();
        if (!isCurrentOwner(owner) || requestGeneration !== requestState.generation) return;

        if (!identityResult?.identity?.rmId) {
          if (identityResult?.retryable && scheduleRecovery(owner,
            `identity:${identityResult.reason || 'retryable'}`,
            'Unable to restore the authenticated RM dashboard session. Please retry.',
            loadDashboardData,
          )) {
            keepLoading = true;
            return;
          }

          setState(EMPTY_DASHBOARD);
          setError(identityResult?.reason === 'unmatched'
            ? 'The authenticated RM could not be matched to an RM profile.'
            : 'Unable to restore the authenticated RM session. Please sign in again.');
          return;
        }

        const currentContext = getCurrentRMContext();
        if (currentContext.rmId && Number(currentContext.rmId) !== Number(identityResult.identity.rmId)) {
          setState(EMPTY_DASHBOARD);
          if (scheduleRecovery(owner,
            `rm-id:${currentContext.rmId}:${identityResult.identity.rmId}`,
            'The authenticated RM identity changed while loading the dashboard. Please retry.',
            loadDashboardData,
          )) keepLoading = true;
          return;
        }

        const resolvedSessionSignature = getCurrentRMSessionSignature();
        if (sessionBeforeIdentity && resolvedSessionSignature !== sessionBeforeIdentity && currentContext.rmId) {
          setState(EMPTY_DASHBOARD);
          if (scheduleRecovery(owner,
            `session:${sessionBeforeIdentity}:${resolvedSessionSignature}`,
            'The authenticated RM session changed while loading the dashboard. Please retry.',
            loadDashboardData,
          )) keepLoading = true;
          return;
        }

        const rmContext = {
          ...currentContext,
          rmId: Number(identityResult.identity.rmId),
          fullName: currentContext.fullName || identityResult.identity.profile?.fullName || '',
          branch: currentContext.branch || identityResult.identity.profile?.branch || '',
        };

        // The authenticated RMMaster directory lookup has already been
        // validated by resolveCurrentRmProfileWithStatus(). Reuse that
        // authoritative record instead of blocking the dashboard on a second
        // RMMaster request.
        const cachedRejections = requestState.rejectionEnrichment?.sessionSignature === resolvedSessionSignature
          ? requestState.rejectionEnrichment.result
          : null;
        const rejectionRequest = cachedRejections
          ? null
          : fetchRmSharedJson(`/BackOfficeDocumentRejection/rm/${rmContext.rmId}/returned`).catch(() => null);

        // Returned-application enrichment is allowed to complete independently.
        // Agent, customer and product ownership data remain mandatory.
        const [agentRes, customerRes, appProdRes] = await Promise.all([
          fetchRmSharedJson('/AgentMaster/my'),
          fetchRmSharedJson('/AgentAddCustomer/my'),
          // Product ownership is mandatory; a failed response must not be
          // converted into an empty list and then presented as zero metrics.
          fetchRmSharedJson('/ApplicationProductDetails/my'),
        ]);

        if (!agentRes.ok) throw new Error(`Failed to load agents (${agentRes.status})`);
        if (!customerRes.ok) throw new Error(`Failed to load applications (${customerRes.status})`);
        if (!appProdRes.ok) throw new Error(`Failed to load application products (${appProdRes.status})`);

        const rejectionsRes = cachedRejections || { ok: false, status: 'pending', data: null };
        if (rejectionRequest) {
          rejectionRequest.then((result) => {
            if (
              !isCurrentOwner(owner)
              || requestGeneration !== requestState.generation
              || getCurrentRMSessionSignature() !== resolvedSessionSignature
            ) return;
            if (!result) {
              setError('Returned application data is temporarily unavailable. Retry to refresh it.');
              return;
            }
            if (result.ok) {
              requestState.rejectionEnrichment = {
                sessionSignature: resolvedSessionSignature,
                result,
              };
              loadDashboardData();
            } else if (requestGeneration === requestState.generation) {
              setError('Returned application data is temporarily unavailable. Retry to refresh it.');
            }
          });
        }

        const agentsData = agentRes.data;
        const customersData = customerRes.data;

        const rmsData = identityResult.identity.profile
          ? [identityResult.identity.profile]
          : [];
        const rmsById = rmsData.reduce((result, rm) => {
          const id = rm.rmId || rm.RMId || rm.id;
          if (id !== undefined && id !== null) result[String(id)] = rm;
          return result;
        }, {});

        let returnedRejections = [];
        if (rejectionsRes && rejectionsRes.ok) {
          try {
            returnedRejections = resolveApiArray(rejectionsRes.data);
          } catch {
            returnedRejections = [];
          }
        }

        let appProdList = [];
        if (appProdRes && appProdRes.ok) {
          try {
            appProdList = resolveApiArray(appProdRes.data);
          } catch {
            appProdList = [];
          }
        }

        const rmOwnedCustomerIds = new Set();
        appProdList.forEach((p) => {
          if (Number(p.rmId || p.RMId) === Number(rmContext.rmId) && p.agentCustomerId) {
            rmOwnedCustomerIds.add(String(p.agentCustomerId));
          }
        });

        const activeRejectionsByCustId = {};
        returnedRejections.forEach((rej) => {
          if (rej.status === 'ReturnedToRM' && rej.agentCustomerId) {
            const k = String(rej.agentCustomerId);
            if (!activeRejectionsByCustId[k]) activeRejectionsByCustId[k] = [];
            activeRejectionsByCustId[k].push(rej);
          }
        });

        const allAgents = resolveApiArray(agentsData);
        const agentsById = allAgents.reduce((result, agent) => {
          const id = agent.agentId || agent.AgentId;
          if (id !== undefined && id !== null) result[String(id)] = agent;
          return result;
        }, {});

        const matchedRm =
          rmsData.find(
            (rm) => Number(rm.rmId || rm.RMId || rm.id) === Number(rmContext.rmId)
          ) || null;

        const rmProfile = {
          rmCode:
            matchedRm?.rmCode ||
            matchedRm?.RmCode ||
            matchedRm?.RMCode ||
            rmContext.rmCode ||
            '—',
          fullName:
            matchedRm?.fullName ||
            rmContext.fullName ||
            'Relationship Manager',
          branch:
            matchedRm?.branch ||
            matchedRm?.cityName ||
            rmContext.branch ||
            'Branch Details & Targets',
        };

        const currentRmId = Number(rmContext.rmId || 0);
        const matchedRmName = normalizeText(matchedRm?.fullName || rmContext?.fullName || '');

        const myAgentsList = allAgents.filter((agent) => {
          const agentRmId = Number(
            agent.rmId ||
            agent.RMId ||
            agent.relationshipManagerId ||
            agent.RelationshipManagerId ||
            agent.managerId ||
            agent.ManagerId ||
            agent.reportingManagerId ||
            agent.reportToRmId ||
            0
          );
          const agentCreator = Number(agent.createdBy || agent.createdby || 0);
          const assignedRmName = normalizeText(
            agent.rmName ||
            agent.RMName ||
            agent.relationshipManager ||
            agent.relationshipManagerName ||
            ''
          );

          if (currentRmId && agentRmId === currentRmId) return true;
          if (currentRmId && agentCreator === currentRmId) return true;
          if (!agentRmId && matchedRmName && assignedRmName === matchedRmName) {
            return true;
          }
          return false;
        });

        const allowedAgentIds = buildAllowedAgentIdSet(myAgentsList);

        const allCustomers = resolveApiArray(customersData);
        const applications = allCustomers
          .filter((item) => {
            const ownership = resolveApplicationOwnership(item, agentsById, rmsById);
            const rowCustId = String(item.agentCustomerId || item.customerId || '');
            const isAgentOwned = Boolean(
              ownership.isAgentCreated &&
              ownership.agentId &&
              allowedAgentIds.has(Number(ownership.agentId))
            );
            const isDirectRmOwned = Boolean(
              ownership.isDirectRm && (
                rmOwnedCustomerIds.has(rowCustId) ||
                Number(ownership.rmId) === Number(rmContext.rmId) ||
                Number(item.rmId || item.RMId) === Number(rmContext.rmId) ||
                Number(item.createdBy || item.CreatedBy) === Number(rmContext.rmId)
              )
            );
            const hasActiveRejection = Boolean(activeRejectionsByCustId[rowCustId]);
            return isAgentOwned || isDirectRmOwned || hasActiveRejection;
          })
          .map((item, index) => {
            const rowCustId = String(item.agentCustomerId || item.customerId || '');
            const itemRejections = activeRejectionsByCustId[rowCustId] || [];
            return mapApplication(item, index, agentsById, rmsById, itemRejections);
          });

        const myDirectCustomers = allCustomers.filter((c) => {
          const role = String(
            c.createdByRole ??
            c.CreatedByRole ??
            c.created_by_role ??
            c.raw?.createdByRole ??
            ''
          ).trim().toLowerCase();

          const rawAgentId = Number(
            c.agentId ??
            c.AgentId ??
            c.agent_id ??
            c.raw?.agentId ??
            0
          );

          // Exclude any record with an Agent owner or Agent role
          if (role === 'agent' || rawAgentId > 0) return false;

          const recordRmId = Number(
            c.rmId ??
            c.RmId ??
            c.RMId ??
            c.rm_id ??
            c.raw?.rmId ??
            0
          );

          const creatorId = Number(
            c.createdByUserId ??
            c.CreatedByUserId ??
            c.created_by_user_id ??
            c.createdBy ??
            c.CreatedBy ??
            c.created_by ??
            c.raw?.createdByUserId ??
            c.raw?.createdBy ??
            0
          );

          const belongsToCurrentRm = recordRmId === currentRmId || creatorId === currentRmId;
          const hasNoAgentOwner = !rawAgentId || rawAgentId <= 0;
          const isExplicitRmCreated = role === 'rm';

          return belongsToCurrentRm && hasNoAgentOwner && isExplicitRmCreated;
        });

        // Filter active agents (not marked inactive or disabled)
        const activeAgents = myAgentsList.filter((agent) => {
          const statusStr = normalizeText(agent.status ?? agent.isActive ?? agent.IsActive);
          const isInactive =
            statusStr === '0' ||
            statusStr === 'false' ||
            statusStr === 'inactive' ||
            statusStr === 'disabled' ||
            statusStr === 'deactive' ||
            agent.isActive === false;
          return !isInactive;
        });
        const activeAgentsCount = activeAgents.length;

        const totalApplications = applications.length;

        const badgeCounts = {
          newApplications: applications.filter((app) => matchesRmStatusFilter(app.workflowStatus, 'New')).length,
          verification: applications.filter((app) => matchesRmStatusFilter(app.workflowStatus, 'Pending')).length,
          // Keep sidebar/dashboard counts on the same semantic predicates as
          // the corresponding listing filters. Logged to HO includes the
          // existing downstream and final-operations statuses (including
          // Loan Disbursement); Returned includes both supported return paths.
          returned: rejectionsRes.ok
            ? applications.filter((app) => matchesRmStatusFilter(app.workflowStatus, 'Returned')).length
            : null,
          approved: applications.filter((app) => isRmDownstreamStatus(app.workflowStatus)).length,
          customerSubmissionHistory: myDirectCustomers.length,
          submissionHistory: totalApplications,
          myAgents: myAgentsList.length,
        };

        const approvedLoansCount = badgeCounts.approved;
        const submissionHistoryCount = totalApplications;

        const inProgressCount = applications.filter(
          (app) => app.workflowStatusCode === RM_WORKFLOW_CODES.RM_IN_PROGRESS
        ).length;

        const statusSummaryData = buildStatusSummary(applications);
        const agentPerformanceData = buildAgentPerformance(applications, myAgentsList);

        const dashboardStats = [
          {
            id: 'new-apps',
            title: 'New Applications',
            value: String(badgeCounts.newApplications),
            description: 'Requires Verification',
            trend: 'Live from API',
            trendDirection: 'neutral',
            variant: 'info',
          },
          {
            id: 'pending-verif',
            title: 'Pending Applications',
            value: String(badgeCounts.verification),
            description: 'Awaiting RM Action',
            trend: 'Live from API',
            trendDirection: 'neutral',
            variant: 'warning',
          },
          {
            id: 'approved-apps',
            title: 'Logged to HO',
            value: String(approvedLoansCount),
            description: 'Ready for HO Credit',
            trend: 'Live from API',
            trendDirection: 'neutral',
            variant: 'success',
          },
          {
            id: 'total-agents',
            title: 'Active Agents',
            value: String(activeAgentsCount),
            description: 'Reporting to RM',
            trend: 'Live from API',
            trendDirection: 'neutral',
            variant: 'default',
          },
        ];

        const recentApplicationsData = [...applications]
          .sort((a, b) => {
            const aTime = new Date(a.rawCreatedAt || 0).getTime();
            const bTime = new Date(b.rawCreatedAt || 0).getTime();
            return bTime - aTime;
          })
          .slice(0, 5);

        if (!active
          || !isCurrentOwner(owner)
          || requestGeneration !== requestState.generation) {
          return;
        }

        const finalSessionSignature = getCurrentRMSessionSignature();
        if (resolvedSessionSignature !== finalSessionSignature) {
          if (scheduleRecovery(owner,
            `final-session:${resolvedSessionSignature}:${finalSessionSignature}`,
            'The authenticated RM session changed while loading the dashboard. Please retry.',
            loadDashboardData,
          )) keepLoading = true;
          return;
        }

        if (isCurrentOwner(owner)) {
          requestState.recoveryKey = null;
          requestState.recoveryAttempts = 0;
          requestState.lastSuccessfulSessionSignature = finalSessionSignature;
          setState({
            badgeCounts,
            dashboardStats,
            recentApplicationsData,
            agentPerformanceData,
            statusSummaryData,
            totalApplications,
            activeAgentsCount,
            inProgressCount,
            approvedLoansCount,
            submissionHistoryCount,
            rmProfile,
          });
        }
      } catch (err) {
        console.error('Failed to load RM dashboard data:', err);
        if (isCurrentOwner(owner) && requestGeneration === requestState.generation) {
          setError('Unable to load live RM dashboard data right now.');
          setState(EMPTY_DASHBOARD);
        }
      } finally {
        if (requestState.owner !== owner) return;
        const keepOwnerForRetry = Boolean(keepLoading && requestState.retryTimer);
        requestState.inFlight = false;
        if (!keepOwnerForRetry) requestState.owner = null;
        if (active) {
          if (!keepLoading) setIsLoading(false);
          if (requestState.pending) {
            requestState.pending = false;
            const pendingGeneration = requestState.generation;
            window.setTimeout(() => {
              if (active && requestState.generation === pendingGeneration) {
                loadDashboardData();
              }
            }, 0);
          }
        }
      }
    }

    const refreshForSessionChange = () => {
      if (!active) return;
      const requestState = requestStateRef.current;
      if (requestState.refreshQueued) return;
      requestState.refreshQueued = true;

      const applyRefresh = () => {
        if (!active) return;
        requestState.refreshQueued = false;

        const nextSessionSignature = getCurrentRMSessionSignature();
        const sameSession = Boolean(
          nextSessionSignature
          && requestState.lastSuccessfulSessionSignature
          && nextSessionSignature === requestState.lastSuccessfulSessionSignature,
        );

        requestState.generation += 1;
        requestState.pending = true;
        requestState.recoveryKey = null;
        requestState.recoveryAttempts = 0;
        if (!sameSession) requestState.rejectionEnrichment = null;
        if (requestState.retryTimer) {
          window.clearTimeout(requestState.retryTimer);
          requestState.retryTimer = null;
        }
        // Preserve a validated same-session snapshot while it refreshes. A
        // logout, role switch or unknown session still clears it immediately.
        if (!sameSession) setState(EMPTY_DASHBOARD);
        setError('');
        setIsLoading(true);
        if (!requestState.inFlight) loadDashboardData();
      };

      if (typeof queueMicrotask === 'function') queueMicrotask(applyRefresh);
      else window.setTimeout(applyRefresh, 0);
    };

    const handleStorage = (event) => {
      if (
        event.key === null
        || event.key === 'sivels_currentUser'
        || event.key === 'sivels_logout_event'
        || event.key?.startsWith('sivels_session_')
        || event.key === 'rmData'
        || event.key === 'rmId'
      ) {
        refreshForSessionChange();
      }
    };

    const refreshDashboardData = () => {
      if (!active) return;
      const requestState = requestStateRef.current;
      requestState.rejectionEnrichment = null;
      requestState.recoveryKey = null;
      requestState.recoveryAttempts = 0;
      if (requestState.retryTimer) {
        window.clearTimeout(requestState.retryTimer);
        requestState.retryTimer = null;
      }
      loadDashboardData();
    };

    loadDashboardData();
    window.addEventListener(RM_DASHBOARD_REFRESH_EVENT, refreshDashboardData);
    window.addEventListener(PERMISSIONS_CHANGED_EVENT, refreshForSessionChange);
    window.addEventListener('storage', handleStorage);

    return () => {
      active = false;
      const requestState = requestStateRef.current;
      requestState.generation += 1;

      // The network promise is intentionally allowed to remain shared, but
      // this effect must relinquish lifecycle ownership so a StrictMode
      // replacement effect can adopt the same request or start a replacement.
      // Obsolete finalizers are owner-checked and cannot touch the new state.
      if (requestState.owner?.lifecycleId === lifecycleId) {
        requestState.inFlight = false;
        requestState.owner = null;
        requestState.pending = false;
        requestState.recoveryKey = null;
        requestState.recoveryAttempts = 0;
        requestState.refreshQueued = false;
        if (requestState.retryTimer) {
          window.clearTimeout(requestState.retryTimer);
          requestState.retryTimer = null;
        }
      }
      window.removeEventListener(RM_DASHBOARD_REFRESH_EVENT, refreshDashboardData);
      window.removeEventListener(PERMISSIONS_CHANGED_EVENT, refreshForSessionChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const refresh = useCallback(() => {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(RM_DASHBOARD_REFRESH_EVENT));
    }
  }, []);

  return useMemo(
    () => ({
      ...state,
      isLoading,
      error,
      refresh,
    }),
    [state, isLoading, error, refresh]
  );
}
