import { useEffect, useMemo, useRef, useState } from 'react';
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
const MAX_RM_IDENTITY_RECOVERY_RETRIES = 2;

const normalizeText = (value) => String(value || '').trim().toLowerCase();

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
    pending: false,
    generation: 0,
    retryTimer: null,
    identityRetries: 0,
  });

  useEffect(() => {
    let active = true;

    async function loadDashboardData() {
      const requestState = requestStateRef.current;
      if (requestState.inFlight) {
        requestState.pending = true;
        return;
      }
      requestState.inFlight = true;
      requestState.pending = false;
      const requestGeneration = ++requestState.generation;
      let keepLoading = false;
      setIsLoading(true);
      setError('');

      try {
        const sessionBeforeIdentity = getCurrentRMSessionSignature();
        const identityResult = await resolveCurrentRmProfileWithStatus();
        if (!active || requestGeneration !== requestState.generation) return;

        if (!identityResult?.identity?.rmId) {
          if (identityResult?.retryable && requestState.identityRetries < MAX_RM_IDENTITY_RECOVERY_RETRIES) {
            requestState.identityRetries += 1;
            keepLoading = true;
            const retryDelay = 250 * requestState.identityRetries;
            if (requestState.retryTimer) window.clearTimeout(requestState.retryTimer);
            requestState.retryTimer = window.setTimeout(() => {
              requestState.retryTimer = null;
              if (active) loadDashboardData();
            }, retryDelay);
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
          requestState.pending = true;
          setState(EMPTY_DASHBOARD);
          return;
        }

        const resolvedSessionSignature = getCurrentRMSessionSignature();
        if (sessionBeforeIdentity && resolvedSessionSignature !== sessionBeforeIdentity && currentContext.rmId) {
          requestState.pending = true;
          setState(EMPTY_DASHBOARD);
          return;
        }

        requestState.identityRetries = 0;
        const rmContext = {
          ...currentContext,
          rmId: Number(identityResult.identity.rmId),
          fullName: currentContext.fullName || identityResult.identity.profile?.fullName || '',
          branch: currentContext.branch || identityResult.identity.profile?.branch || '',
        };

        const [agentRes, customerRes, rmRes, rejectionsRes, appProdRes] = await Promise.all([
          fetchRmSharedJson('/AgentMaster/my'),
          fetchRmSharedJson('/AgentAddCustomer/my'),
          fetchRmSharedJson('/RMMaster/my').catch(() => null),
          fetchRmSharedJson(`/BackOfficeDocumentRejection/rm/${rmContext.rmId}/returned`).catch(() => null),
          fetchRmSharedJson('/ApplicationProductDetails/my').catch(() => null),
        ]);

        if (!agentRes.ok) throw new Error(`Failed to load agents (${agentRes.status})`);
        if (!customerRes.ok) throw new Error(`Failed to load applications (${customerRes.status})`);

        const agentsData = agentRes.data;
        const customersData = customerRes.data;

        let rmsData = [];
        if (rmRes && rmRes.ok) {
          try {
            rmsData = resolveApiArray(rmRes.data);
          } catch {
            rmsData = [];
          }
        }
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
          returned: applications.filter((app) => app.workflowStatusCode === RM_WORKFLOW_CODES.RETURNED_TO_RM).length,
          approved: applications.filter((app) => app.workflowStatusCode === RM_WORKFLOW_CODES.BO_PENDING).length,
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
          || requestGeneration !== requestState.generation
          || resolvedSessionSignature !== getCurrentRMSessionSignature()) {
          requestState.pending = true;
          return;
        }

        if (active) {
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
        if (active && requestGeneration === requestState.generation) {
          setError('Unable to load live RM dashboard data right now.');
          setState(EMPTY_DASHBOARD);
        }
      } finally {
        requestState.inFlight = false;
        if (active) {
          if (!keepLoading) setIsLoading(false);
          if (requestState.pending) {
            requestState.pending = false;
            window.setTimeout(() => {
              if (active) loadDashboardData();
            }, 0);
          }
        }
      }
    }

    const refreshForSessionChange = () => {
      const requestState = requestStateRef.current;
      requestState.generation += 1;
      requestState.pending = true;
      requestState.identityRetries = 0;
      if (requestState.retryTimer) {
        window.clearTimeout(requestState.retryTimer);
        requestState.retryTimer = null;
      }
      setState(EMPTY_DASHBOARD);
      setError('');
      setIsLoading(true);
      if (!requestState.inFlight) loadDashboardData();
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

    loadDashboardData();
    window.addEventListener(RM_DASHBOARD_REFRESH_EVENT, loadDashboardData);
    window.addEventListener(PERMISSIONS_CHANGED_EVENT, refreshForSessionChange);
    window.addEventListener('storage', handleStorage);

    return () => {
      active = false;
      requestStateRef.current.generation += 1;
      if (requestStateRef.current.retryTimer) {
        window.clearTimeout(requestStateRef.current.retryTimer);
        requestStateRef.current.retryTimer = null;
      }
      window.removeEventListener(RM_DASHBOARD_REFRESH_EVENT, loadDashboardData);
      window.removeEventListener(PERMISSIONS_CHANGED_EVENT, refreshForSessionChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  return useMemo(
    () => ({
      ...state,
      isLoading,
      error,
    }),
    [state, isLoading, error]
  );
}
