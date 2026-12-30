import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { resolveApiUrl } from '../../../../../../Core/src/api/apiConfig';
import useAuthedObjectUrl from '../../../../../../Core/src/auth/useAuthedObjectUrl';
import { getStoredUser } from '../../../../../../Core/src/auth/session';
import OperationsLayout from '../../../layouts/OperationsLayout';
import OperationsDocumentViewer from '../../../components/OperationsDocumentViewer';
import OperationsReadOnlyDocumentViewer from '../../../components/OperationsReadOnlyDocumentViewer';
import OperationsDateFilters from '../../../components/OperationsDateFilters';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import { extractApiErrorMessage } from '../../../../../../Core/src/utils/apiErrorHandler';
import {
  extractWorkflowStatus,
  getOperationsStatusLabel,
  isFinalOperationsStatus,
} from '../../../../../../Core/src/utils/applicationWorkflowStatus';
import { getWorkflowStatusName } from '../../../components/operationsDashboardUtils';
import { getSivelsStatusClassName } from '../../../../../../Core/src/utils/statusPresentation';
import {
  getLatestOperationsListingDateInfo,
  matchesOperationsDateInfoRange,
  matchesOperationsDateRange,
} from '../../../components/operationsDateUtils';
import { buildApplicationRoute, buildOperationsRoute, ROUTES } from '../../../config/routeConfig';
import operationsWorkflowService, { getWorkflowApiErrorMessage } from '../../../services/operationsWorkflowService';
import operationsFurtherDisbursementService from '../../../services/operationsFurtherDisbursementService';
import '../../Maker/NewApplications/NewApplications.css';

const PAGE_SIZE = 10;

const WORKFLOW_STATUS_LABELS = {
  SUBMITTED_TO_CHECKER: 'Submitted to Checker',
  RESUBMITTED_TO_CHECKER: 'Resubmitted to Checker',
  CHECKER_IN_PROGRESS: 'Checker Verification In Progress',
  RETURNED_TO_MAKER: 'Returned to Maker',
  CHECKER_APPROVED: 'Checker Approved',
};

function getStatusLabel(application) {
  const statusCode = application?.furtherDisbursementRequestId
    ? String(application?.requestStatus || '').trim().toUpperCase()
    : String(application?.workflowStatusCode || '').trim().toUpperCase();
  if (application?.furtherDisbursementRequestId) {
    return {
      SUBMITTED: 'Submitted to Checker',
      CHECKER_IN_PROGRESS: 'Checker Verification In Progress',
      RETURNED: 'Returned to Maker',
      APPROVED: 'Checker Approved',
    }[statusCode] || statusCode || 'Status unavailable';
  }
  const operationsStatus = String(application?.operationsStatus || '').trim().toUpperCase();
  if (isFinalOperationsStatus(operationsStatus || statusCode)) {
    return getOperationsStatusLabel(operationsStatus || statusCode);
  }
  return WORKFLOW_STATUS_LABELS[statusCode]
    || getWorkflowStatusName(application)
    || application?.operationsStatus
    || 'Status unavailable';
}

function getStatusChangedTime(application) {
  const rawValue = application?.statusChangedAt;
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) {
    return rawValue < 1e12 ? rawValue * 1000 : rawValue;
  }
  const timestamp = Date.parse(String(rawValue || ''));
  return Number.isFinite(timestamp) ? timestamp : null;
}

function sortByLatestStatusChange(applications) {
  return applications
    .map((application, index) => ({ application, index, timestamp: getStatusChangedTime(application) }))
    .sort((left, right) => {
      if (left.timestamp === null && right.timestamp === null) return left.index - right.index;
      if (left.timestamp === null) return 1;
      if (right.timestamp === null) return -1;
      return right.timestamp - left.timestamp || left.index - right.index;
    })
    .map(({ application }) => application);
}

function getSearchValue(value) {
  return value === undefined || value === null ? '' : String(value).trim().toLowerCase();
}

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null) return record[key];
  }
  return null;
}

function workflowValue(record, ...keys) {
  const sources = [
    record,
    record?.workflow,
    record?.Workflow,
    record?.applicationStatus,
    record?.ApplicationStatus,
  ];
  for (const source of sources) {
    const value = readValue(source, ...keys);
    if (value !== null) return value;
  }
  return null;
}

function sameIdentifier(left, right) {
  return left !== null
    && left !== undefined
    && right !== null
    && right !== undefined
    && String(left).trim() === String(right).trim();
}

function getCheckerIdentityIds(profile, storedUser) {
  return [
    profile?.staffId,
    profile?.StaffId,
    profile?.operationsUserId,
    profile?.OperationsUserId,
    profile?.userId,
    profile?.UserId,
    profile?.id,
    profile?.Id,
    storedUser?.staffId,
    storedUser?.StaffId,
    storedUser?.operationsUserId,
    storedUser?.OperationsUserId,
    storedUser?.userId,
    storedUser?.UserId,
    storedUser?.id,
    storedUser?.Id,
  ].filter((value) => value !== null && value !== undefined && String(value).trim() !== '')
    .map((value) => String(value).trim());
}

function isAssignedToCurrentChecker(record, profile, storedUser) {
  const assignedCheckerId = workflowValue(
    record,
    'assignedCheckerStaffId',
    'AssignedCheckerStaffId',
    'assignedStaffId',
    'AssignedStaffId',
  );
  return getCheckerIdentityIds(profile, storedUser).some((id) => sameIdentifier(id, assignedCheckerId));
}

function applicationKey(application) {
  return application?.furtherDisbursementRequestId
    ? `FURTHER_DISBURSEMENT:${application.furtherDisbursementRequestId}`
    : `INITIAL_LOAN:${application?.agentCustomerId || ''}:${application?.applicationProductDetailsId || ''}`;
}

function isFurtherDisbursement(application) {
  return application?.furtherDisbursementRequestId !== null
    && application?.furtherDisbursementRequestId !== undefined
    && String(application.furtherDisbursementRequestId).trim() !== '';
}

function isApprovedRecordViewable(application) {
  if (!application?.agentCustomerId || !application?.applicationProductDetailsId) return false;
  if (isFurtherDisbursement(application)) {
    return String(application.requestStatus || '').trim().toUpperCase() === 'APPROVED';
  }
  const statusCode = String(application.workflowStatusCode || '').trim().toUpperCase();
  const operationsStatus = String(application.operationsStatus || '').trim().toUpperCase();
  return statusCode === 'CHECKER_APPROVED'
    || isFinalOperationsStatus(operationsStatus || statusCode);
}

function approvedRecordIdentity(application) {
  return {
    customerId: String(readValue(application, 'agentCustomerId', 'AgentCustomerId') ?? '').trim(),
    productId: String(readValue(application, 'applicationProductDetailsId', 'ApplicationProductDetailsId') ?? '').trim(),
    loanAccountNumber: String(readValue(application, 'loanAccountNumber', 'LoanAccountNumber') ?? '').trim(),
  };
}

function createApprovedGroup(key, identity = {}) {
  return {
    key,
    customerId: identity.customerId || '',
    productId: identity.productId || '',
    loanAccountNumber: identity.loanAccountNumber || '',
    parent: null,
    children: [],
  };
}

function buildApprovedGroups(applications) {
  const groups = [];
  const groupsByIdentity = new Map();

  (applications || []).forEach((application, index) => {
    const identity = approvedRecordIdentity(application);
    const hasIdentity = Boolean(identity.customerId && identity.productId);
    let group = null;

    if (hasIdentity) {
      const baseKey = `LOAN:${identity.customerId}:${identity.productId}`;
      group = groupsByIdentity.get(baseKey) || null;

      if (
        group
        && group.loanAccountNumber
        && identity.loanAccountNumber
        && group.loanAccountNumber !== identity.loanAccountNumber
      ) {
        const conflictKey = `${baseKey}:ACCOUNT:${identity.loanAccountNumber}`;
        group = groupsByIdentity.get(conflictKey) || null;
        if (!group) {
          group = createApprovedGroup(conflictKey, identity);
          groupsByIdentity.set(conflictKey, group);
          groups.push(group);
        }
      } else if (!group) {
        group = createApprovedGroup(baseKey, identity);
        groupsByIdentity.set(baseKey, group);
        groups.push(group);
      }

      if (!group.loanAccountNumber && identity.loanAccountNumber) {
        group.loanAccountNumber = identity.loanAccountNumber;
      }
    } else {
      group = createApprovedGroup(`STANDALONE:${applicationKey(application)}:${index}`, identity);
      groups.push(group);
    }

    if (isFurtherDisbursement(application)) {
      group.children.push(application);
    } else if (!group.parent) {
      group.parent = application;
      if (!group.loanAccountNumber) group.loanAccountNumber = identity.loanAccountNumber;
    } else {
      const duplicateParentGroup = createApprovedGroup(
        `STANDALONE:${applicationKey(application)}:${index}:duplicate`,
        identity,
      );
      duplicateParentGroup.parent = application;
      duplicateParentGroup.loanAccountNumber = identity.loanAccountNumber;
      groups.push(duplicateParentGroup);
    }
  });

  return groups;
}

function getDisbursementSequenceNumber(application) {
  const value = readValue(application, 'disbursementSequence', 'DisbursementSequence', 'sequence', 'Sequence');
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function sortDisbursementChildren(children) {
  return (children || [])
    .map((application, index) => ({ application, index, sequence: getDisbursementSequenceNumber(application) }))
    .sort((left, right) => (
      (left.sequence === null ? Number.MAX_SAFE_INTEGER : left.sequence)
      - (right.sequence === null ? Number.MAX_SAFE_INTEGER : right.sequence)
      || left.index - right.index
    ))
    .map(({ application }) => application);
}

function displayValue(value) {
  return value === null || value === undefined || String(value).trim() === '' ? '—' : String(value);
}

function getGroupLatestStatusTime(group) {
  const timestamps = [group.parent, ...group.children]
    .filter(Boolean)
    .map(getStatusChangedTime)
    .filter((timestamp) => timestamp !== null);
  return timestamps.length ? Math.max(...timestamps) : null;
}

function sortApprovedGroups(groups) {
  return groups
    .map((group, index) => ({ group, index, timestamp: getGroupLatestStatusTime(group) }))
    .sort((left, right) => {
      if (left.timestamp === null && right.timestamp === null) return left.index - right.index;
      if (left.timestamp === null) return 1;
      if (right.timestamp === null) return -1;
      return right.timestamp - left.timestamp || left.index - right.index;
    })
    .map(({ group }) => group);
}

function approvedGroupMatchesSearch(group, searchTerm) {
  if (!searchTerm) return true;
  const records = [group.parent, ...group.children].filter(Boolean);
  return records.some((application) => [
    application.fullName,
    application.customerCode,
    application.agentCustomerId,
    application.loanAccountNumber,
    application.applicationProductDetailsId,
    application.loanProductName,
    application.appId,
    application.furtherDisbursementRequestId,
    application.disbursementSequence,
    application.currentDisbursementAmount,
    application.disbursementAmount,
    application.requestStatus,
    application.disbursementDate,
    application.currentDisbursementDate,
  ].some((value) => getSearchValue(value).includes(searchTerm)));
}

function getHistoryRows(group) {
  const originalRows = group.parent
    ? [{ key: `INITIAL:${applicationKey(group.parent)}`, application: group.parent, original: true }]
    : [];
  const childRows = sortDisbursementChildren(group.children).map((application) => ({
    key: `REQUEST:${String(application.furtherDisbursementRequestId)}`,
    application,
    original: false,
  }));
  return [...originalRows, ...childRows];
}

function ProfileImage({ application }) {
  const [hasError, setHasError] = useState(false);
  const imagePath = String(application?.profileImagePath || '').trim();
  const imageUrl = imagePath
    ? resolveApiUrl(`/ApplicationKYCDocuments/download?path=${encodeURIComponent(imagePath)}`)
    : '';
  const authenticatedImageUrl = useAuthedObjectUrl(imageUrl);
  const initials = String(application?.fullName || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');

  useEffect(() => setHasError(false), [imageUrl]);

  if (!authenticatedImageUrl || hasError) {
    return (
      <span className="operations-new-applications-avatar-fallback" aria-hidden="true">
        {initials || application?.agentCustomerId || '—'}
      </span>
    );
  }

  return (
    <img
      className="operations-new-applications-avatar"
      src={authenticatedImageUrl}
      alt=""
      onError={() => setHasError(true)}
    />
  );
}

function DocumentAction({ label, onClick }) {
  return (
    <button
      type="button"
      className="operations-new-applications-document-button"
      onClick={onClick}
      aria-label={`${label} document`}
      title={`${label} document`}
    >
      <Eye size={13} aria-hidden="true" />
      {label}
    </button>
  );
}

function queueApplicationsForKey(queueKey, context) {
  if (queueKey === 'pending') return context.checkerPendingApplications;
  if (queueKey === 'returned') return context.checkerReturnedApplications;
  if (queueKey === 'approved') return context.checkerApprovedApplications;
  return context.checkerNewApplications;
}

function actionLabelFor(queueKey) {
  if (queueKey === 'new') return 'Start Review';
  if (queueKey === 'pending') return 'Continue Review';
  return 'View Details';
}

export default function CheckerApplications({ queueKey = 'new', title = 'New Applications' }) {
  const navigate = useNavigate();
  const mountedRef = useRef(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [document, setDocument] = useState(null);
  const [actionKey, setActionKey] = useState(null);
  const [actionError, setActionError] = useState('');
  const context = useOperationsApplication();
  const {
    profile,
    checkerQueueStatus,
    checkerQueueError,
    refreshCheckerQueue,
  } = context;
  const storedUser = getStoredUser(['CHECKER']);
  const applications = queueApplicationsForKey(queueKey, context);
  const loading = checkerQueueStatus === 'idle' || checkerQueueStatus === 'loading';
  const error = checkerQueueStatus === 'error'
    ? extractApiErrorMessage(checkerQueueError, `Unable to load Checker ${title}.`)
    : '';

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isApprovedQueue = queueKey === 'approved';
  const approvedGroups = useMemo(() => (
    isApprovedQueue ? sortApprovedGroups(buildApprovedGroups(applications)) : []
  ), [applications, isApprovedQueue]);
  const filteredApprovedGroups = useMemo(() => {
    if (!isApprovedQueue) return [];
    const term = getSearchValue(searchTerm);
    return approvedGroups.filter((group) => {
      const dateInfo = getLatestOperationsListingDateInfo([group.parent, ...group.children].filter(Boolean), 'approved');
      return matchesOperationsDateInfoRange(dateInfo, { fromDate, toDate })
        && approvedGroupMatchesSearch(group, term);
    });
  }, [approvedGroups, isApprovedQueue, searchTerm, fromDate, toDate]);
  const filteredApplications = useMemo(() => {
    if (isApprovedQueue) return [];
    const orderedApplications = sortByLatestStatusChange(applications);
    const term = getSearchValue(searchTerm);
    return orderedApplications.filter((application) => (
      matchesOperationsDateRange(application, {
        fromDate,
        toDate,
        queueType: queueKey === 'new' ? 'checker-new' : queueKey,
      })
      && (!term || [
        application.fullName,
        application.customerCode,
        application.agentCustomerId,
        application.loanAccountNumber,
        application.applicationProductDetailsId,
        application.loanProductName,
        application.appId,
      ].some((value) => getSearchValue(value).includes(term)))
    ));
  }, [applications, isApprovedQueue, searchTerm, fromDate, toDate, queueKey]);

  const filteredItemCount = isApprovedQueue ? filteredApprovedGroups.length : filteredApplications.length;
  const totalPages = Math.max(1, Math.ceil(filteredItemCount / PAGE_SIZE));
  const pageRows = (isApprovedQueue ? filteredApprovedGroups : filteredApplications)
    .slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, queueKey, fromDate, toDate]);
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  const confirmWorkflowState = async (application) => {
    const response = await operationsWorkflowService.getByCustomer(application.agentCustomerId);
    const status = extractWorkflowStatus(response);
    const responseCustomerId = workflowValue(response, 'agentCustomerId', 'AgentCustomerId');
    const responseProductId = workflowValue(response, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    if (!sameIdentifier(responseCustomerId, application.agentCustomerId)
      || !sameIdentifier(responseProductId, application.applicationProductDetailsId)) {
      throw new Error('Workflow scope does not match the selected customer and product. Refresh before continuing.');
    }
    if (status.workflowStatusCode !== 'CHECKER_IN_PROGRESS') {
      throw new Error('The server did not confirm Checker Verification In Progress. Refresh and retry.');
    }
    if (!isAssignedToCurrentChecker(response, profile, storedUser)) {
      throw new Error('The application is not assigned to the current Checker. Refresh the queue before continuing.');
    }
    return { response, status };
  };

  const handleStartReview = async (application) => {
    const key = applicationKey(application);
    const isFurtherDisbursement = Boolean(application?.furtherDisbursementRequestId);
    const statusCode = isFurtherDisbursement
      ? String(application?.requestStatus || '').trim().toUpperCase()
      : String(application?.workflowStatusCode || '').trim().toUpperCase();
    if (
      actionKey
      || !application?.agentCustomerId
      || !application?.applicationProductDetailsId
      || !(isFurtherDisbursement
        ? ['SUBMITTED'].includes(statusCode)
        : ['SUBMITTED_TO_CHECKER', 'RESUBMITTED_TO_CHECKER'].includes(statusCode))
    ) return;

    setActionKey(key);
    setActionError('');
    try {
      if (isFurtherDisbursement) {
        await operationsFurtherDisbursementService.startReview(application.furtherDisbursementRequestId, {});
        const [requestResponse, workflowResponse] = await Promise.all([
          operationsFurtherDisbursementService.getRequestById(application.furtherDisbursementRequestId),
          operationsWorkflowService.getByCustomer(application.agentCustomerId),
        ]);
        const request = requestResponse?.request || requestResponse?.Request || requestResponse;
        const requestCustomerId = readValue(request, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
        const requestProductId = readValue(request, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
        const requestId = readValue(request, 'operationsFurtherDisbursementRequestId', 'OperationsFurtherDisbursementRequestId', 'requestId', 'RequestId', 'id', 'Id');
        const requestStatus = String(readValue(request, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
        if (!sameIdentifier(requestId, application.furtherDisbursementRequestId)
          || !sameIdentifier(requestCustomerId, application.agentCustomerId)
          || !sameIdentifier(requestProductId, application.applicationProductDetailsId)
          || requestStatus !== 'CHECKER_IN_PROGRESS'
          || !readValue(request, 'checkerCanEditRequest', 'CheckerCanEditRequest')
          || !isAssignedToCurrentChecker(request, profile, storedUser)) {
          throw new Error('The server did not confirm this Further Disbursement request is assigned to the current Checker. Refresh and retry.');
        }
        const originalWorkflowStatus = extractWorkflowStatus(workflowResponse);
        const originalOperationsStatus = originalWorkflowStatus.operationsStatus
          || originalWorkflowStatus.workflowStatusCode;
        if (!isFinalOperationsStatus(originalOperationsStatus)) {
          throw new Error('The original loan is no longer in the final Operations stage. Refresh before continuing.');
        }
        await refreshCheckerQueue({ force: true });
        if (mountedRef.current) navigate(buildOperationsRoute(ROUTES.CHECKER_LOAN_BASIC_DETAILS, {
          applicationId: application.agentCustomerId,
          applicationProductDetailsId: application.applicationProductDetailsId,
          mode: 'FURTHER_DISBURSEMENT',
          requestId: application.furtherDisbursementRequestId,
        }));
        return;
      }
      try {
        await operationsWorkflowService.startReview({
          agentCustomerId: application.agentCustomerId,
          applicationProductDetailsId: application.applicationProductDetailsId,
          remarks: 'Starting review',
        });
      } catch (error) {
        if (error?.response?.status !== 409) throw error;
        // The confirmed endpoint is idempotent. Re-read the workflow so an already-started
        // review is treated as success only when it is assigned to this Checker.
      }

      await confirmWorkflowState(application);
      await refreshCheckerQueue();
      if (mountedRef.current) {
        navigate(buildApplicationRoute(ROUTES.CHECKER_LOAN_BASIC_DETAILS, application.agentCustomerId));
      }
    } catch (error) {
      if (mountedRef.current) {
        setActionError(getWorkflowApiErrorMessage(error, 'Unable to start Checker review.'));
      }
    } finally {
      if (mountedRef.current) setActionKey(null);
    }
  };

  const handleContinueReview = (application) => {
    const isFurtherDisbursement = Boolean(application?.furtherDisbursementRequestId);
    const statusCode = isFurtherDisbursement
      ? String(application?.requestStatus || '').trim().toUpperCase()
      : String(application?.workflowStatusCode || '').trim().toUpperCase();
    if (
      actionKey
      || statusCode !== 'CHECKER_IN_PROGRESS'
      || !readValue(application, 'checkerCanEditRequest', 'CheckerCanEditRequest') && isFurtherDisbursement
      || !isAssignedToCurrentChecker(application, profile, storedUser)
    ) return;
    if (application?.furtherDisbursementRequestId) {
      navigate(buildOperationsRoute(ROUTES.CHECKER_LOAN_BASIC_DETAILS, {
        applicationId: application.agentCustomerId,
        applicationProductDetailsId: application.applicationProductDetailsId,
        mode: 'FURTHER_DISBURSEMENT',
        requestId: application.furtherDisbursementRequestId,
      }));
      return;
    }
    navigate(buildApplicationRoute(ROUTES.CHECKER_LOAN_BASIC_DETAILS, application.agentCustomerId));
  };

  const handleViewApprovedApplication = (application) => {
    const isFurtherDisbursement = Boolean(application?.furtherDisbursementRequestId);
    const statusCode = isFurtherDisbursement
      ? String(application?.requestStatus || '').trim().toUpperCase()
      : String(application?.workflowStatusCode || '').trim().toUpperCase();
    if (
      actionKey
      || !(isFurtherDisbursement
        ? ['APPROVED'].includes(statusCode)
        : statusCode === 'CHECKER_APPROVED'
          || isFinalOperationsStatus(application?.operationsStatus || statusCode))
      || !application?.agentCustomerId
      || !application?.applicationProductDetailsId
    ) return;

    if (application?.furtherDisbursementRequestId) {
      navigate(buildOperationsRoute(ROUTES.CHECKER_LOAN_BASIC_DETAILS, {
        applicationId: application.agentCustomerId,
        applicationProductDetailsId: application.applicationProductDetailsId,
        mode: 'FURTHER_DISBURSEMENT',
        requestId: application.furtherDisbursementRequestId,
      }));
      return;
    }
    navigate(buildApplicationRoute(ROUTES.CHECKER_LOAN_BASIC_DETAILS, application.agentCustomerId));
  };

  const openDocument = (application, type) => setDocument({ application, type });
  const openReadOnlyDocuments = (application, mode) => setDocument({ application, type: mode });
  const actionLabel = actionLabelFor(queueKey);

  return (
    <OperationsLayout title={title} subtitle="Operations Checker workflow">
      <div className="operations-new-applications-page sivels-page sivels-listing-page">
        <section className="operations-new-applications-card" aria-label={`${title} list`}>
          <div className="operations-new-applications-toolbar">
            <label className="operations-new-applications-search-field">
              <span className="operations-new-applications-filter-label">Search</span>
              <span className="operations-new-applications-search">
                <Search size={16} aria-hidden="true" />
                <span className="operations-new-applications-sr-only">Search applications</span>
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Search customer, ID or loan account number"
                  aria-label="Search Checker applications"
                />
              </span>
            </label>
            <OperationsDateFilters
              fromDate={fromDate}
              toDate={toDate}
              onFromDateChange={setFromDate}
              onToDateChange={setToDate}
              onClear={() => {
                setFromDate('');
                setToDate('');
              }}
            />
            <span className="operations-new-applications-count">
              {isApprovedQueue
                ? `Showing ${filteredApprovedGroups.length} of ${approvedGroups.length} loan accounts · ${applications.length} approved records`
                : `Showing ${filteredApplications.length} of ${applications.length}`}
            </span>
          </div>

          {actionError && <div className="operations-new-applications-alert" role="alert">{actionError}</div>}

          {error ? (
            <div className="operations-new-applications-state operations-new-applications-state--error" role="alert">
              <p>{error}</p>
              <button type="button" onClick={refreshCheckerQueue} disabled={loading}>Retry</button>
            </div>
          ) : loading ? (
            <div className="operations-new-applications-state" role="status">Loading {title}…</div>
          ) : (
            <>
              <div className="operations-new-applications-table-wrap">
                <table className={`operations-new-applications-table operations-new-applications-table--document-queue${isApprovedQueue ? ' operations-new-applications-table--approved' : ''}`}>
                  <thead>
                    <tr>
                      <th scope="col">S.NO</th>
                      <th scope="col">Loan Account Number</th>
                      <th scope="col">Customer</th>
                      <th scope="col">Status</th>
                      <th scope="col">Application Form</th>
                      <th scope="col">Recommendation Sheet</th>
                      <th scope="col">Sanction Letter</th>
                      <th scope="col">All Documents</th>
                      <th scope="col">Verification Documents</th>
                      {isApprovedQueue && <th scope="col">Disbursements</th>}
                      <th scope="col">{actionLabel}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((application, rowIndex) => {
                      if (isApprovedQueue) {
                        const group = application;
                        const parent = group.parent;
                        const rowApplication = parent || group.children[0];
                        const historyRows = getHistoryRows(group);
                        const parentActionRecord = parent;
                        const canViewParent = isApprovedRecordViewable(parentActionRecord);
                        const parentActionTitle = canViewParent
                          ? 'View approved application details'
                          : parent
                            ? 'Approved application identifiers or status are unavailable.'
                            : 'Original loan record is unavailable.';

                        return (
                          <tr key={group.key}>
                            <td className="operations-new-applications-index">
                              {(currentPage - 1) * PAGE_SIZE + rowIndex + 1}
                            </td>
                            <td>{rowApplication?.loanAccountNumber || group.loanAccountNumber || '—'}</td>
                            <td>
                              <div className="operations-new-applications-customer">
                                <ProfileImage application={rowApplication} />
                                <span className="operations-new-applications-customer-copy">
                                  <strong>{rowApplication?.fullName || rowApplication?.agentCustomerId || '—'}</strong>
                                  <small>{rowApplication?.customerCode || '—'}</small>
                                </span>
                              </div>
                            </td>
                            <td>
                              <div className="operations-new-applications-status">
                                <span className={`operations-new-applications-status-chip ${getSivelsStatusClassName(parent?.workflowStatusCode || parent?.operationsStatus || parent?.status)}`}>
                                  {parent ? getStatusLabel(parent) : '—'}
                                </span>
                              </div>
                            </td>
                            <td><DocumentAction label="View" onClick={() => openDocument(rowApplication, 'form')} /></td>
                            <td><DocumentAction label="View" onClick={() => openDocument(rowApplication, 'recommendation')} /></td>
                            <td><DocumentAction label="View" onClick={() => openDocument(rowApplication, 'sanction')} /></td>
                            <td><DocumentAction label="View" onClick={() => openReadOnlyDocuments(rowApplication, 'all')} /></td>
                            <td><DocumentAction label="View" onClick={() => openReadOnlyDocuments(rowApplication, 'verification')} /></td>
                            <td className="operations-new-applications-disbursements-cell">
                              <span className="operations-new-applications-disbursement-count">{historyRows.length}</span>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="operations-new-applications-verify-button"
                                onClick={() => parentActionRecord && handleViewApprovedApplication(parentActionRecord)}
                                disabled={Boolean(actionKey) || !canViewParent}
                                title={parentActionTitle}
                              >
                                {actionLabel}
                              </button>
                            </td>
                          </tr>
                        );
                      }

                      const returnRemarks = application.returnRemarks || application.workflow?.returnRemarks;
                      const isFurtherDisbursement = Boolean(application?.furtherDisbursementRequestId);
                      const statusCode = isFurtherDisbursement
                        ? String(application?.requestStatus || '').trim().toUpperCase()
                        : String(application?.workflowStatusCode || '').trim().toUpperCase();
                      const currentApplicationKey = applicationKey(application);
                      const canStartReview = queueKey === 'new'
                        && (isFurtherDisbursement ? ['SUBMITTED'].includes(statusCode) : ['SUBMITTED_TO_CHECKER', 'RESUBMITTED_TO_CHECKER'].includes(statusCode))
                        && Boolean(application.agentCustomerId)
                        && Boolean(application.applicationProductDetailsId);
                      const canContinueReview = queueKey === 'pending'
                        && statusCode === 'CHECKER_IN_PROGRESS'
                        && (!isFurtherDisbursement || (readValue(application, 'checkerCanEditRequest', 'CheckerCanEditRequest') && isAssignedToCurrentChecker(application, profile, storedUser)));
                      const canViewApprovedApplication = queueKey === 'approved'
                        && (isFurtherDisbursement
                          ? ['APPROVED'].includes(statusCode)
                          : statusCode === 'CHECKER_APPROVED'
                            || isFinalOperationsStatus(application?.operationsStatus || statusCode))
                        && Boolean(application.agentCustomerId)
                        && Boolean(application.applicationProductDetailsId);
                      const actionEnabled = canStartReview || canContinueReview || canViewApprovedApplication;
                      const actionTitle = queueKey === 'new'
                        ? (canStartReview ? 'Start Checker review' : 'This application is not eligible to start review.')
                        : queueKey === 'pending'
                          ? (canContinueReview ? 'Continue assigned Checker review' : 'This application is assigned to another Checker or is not in progress.')
                          : (canViewApprovedApplication ? 'View approved application details' : 'Approved application identifiers or status are unavailable.');
                      return (
                        <tr key={currentApplicationKey}>
                          <td className="operations-new-applications-index">
                            {(currentPage - 1) * PAGE_SIZE + rowIndex + 1}
                          </td>
                          <td>{application.loanAccountNumber || '—'}</td>
                          <td>
                            <div className="operations-new-applications-customer">
                              <ProfileImage application={application} />
                              <span className="operations-new-applications-customer-copy">
                                <strong>{application.fullName || application.agentCustomerId || '—'}</strong>
                                <small>{application.customerCode || '—'}{isFurtherDisbursement && ` · Further Disbursement${application.disbursementSequence ? ` ${application.disbursementSequence}` : ''} · Amount ${application.currentDisbursementAmount ?? application.disbursementAmount ?? '—'}`}</small>
                              </span>
                            </div>
                          </td>
                          <td>
                            <div className="operations-new-applications-status">
                              <span className={`operations-new-applications-status-chip ${getSivelsStatusClassName(application.workflowStatusCode || application.operationsStatus || application.status)}`}>
                                {getStatusLabel(application)}
                              </span>
                              {returnRemarks && queueKey === 'returned' && (
                                <small>{returnRemarks}</small>
                              )}
                            </div>
                          </td>
                          <td><DocumentAction label="View" onClick={() => openDocument(application, 'form')} /></td>
                          <td><DocumentAction label="View" onClick={() => openDocument(application, 'recommendation')} /></td>
                          <td><DocumentAction label="View" onClick={() => openDocument(application, 'sanction')} /></td>
                          <td><DocumentAction label="View" onClick={() => openReadOnlyDocuments(application, 'all')} /></td>
                          <td><DocumentAction label="View" onClick={() => openReadOnlyDocuments(application, 'verification')} /></td>
                          <td>
                            <button
                              type="button"
                              className="operations-new-applications-verify-button"
                              onClick={() => {
                                if (queueKey === 'new') handleStartReview(application);
                                else if (queueKey === 'pending') handleContinueReview(application);
                                else handleViewApprovedApplication(application);
                              }}
                              disabled={Boolean(actionKey) || !actionEnabled}
                              title={actionTitle}
                            >
                              {actionKey === currentApplicationKey && queueKey === 'new' ? 'Starting…' : actionLabel}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {pageRows.length === 0 && (
                      <tr>
                        <td colSpan={isApprovedQueue ? 11 : 10} className="operations-new-applications-empty">
                          {applications.length === 0 ? `No ${title.toLowerCase()} are available.` : 'No applications match your search.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {filteredItemCount > 0 && (
                <div className="operations-new-applications-pagination" aria-label="Applications pagination">
                  <button type="button" onClick={() => setCurrentPage((page) => page - 1)} disabled={currentPage === 1}>Previous</button>
                  <span>Page {currentPage} of {totalPages}</span>
                  <button type="button" onClick={() => setCurrentPage((page) => page + 1)} disabled={currentPage === totalPages}>Next</button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
      {document && (document.type === 'all' || document.type === 'verification' || document.type === 'guarantor' ? (
        <OperationsReadOnlyDocumentViewer application={document.application} mode={document.type} onClose={() => setDocument(null)} />
      ) : (
        <OperationsDocumentViewer application={document.application} type={document.type} onClose={() => setDocument(null)} />
      ))}
    </OperationsLayout>
  );
}
