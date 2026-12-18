import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { getStoredRoleCode, getStoredUser } from '../../../../Core/src/auth/session';
import { PERMISSIONS_CHANGED_EVENT } from '../../../../Core/src/auth/permissions';
import operationsService from '../services/operationsService';
import operationsApplicationService from '../services/operationsApplicationService';
import operationsForeclosureService, { resolveForeclosureLoanIdentity } from '../services/operationsForeclosureService';
import operationsWorkflowService, { getWorkflowApiErrorMessage } from '../services/operationsWorkflowService';
import operationsFurtherDisbursementService, { FURTHER_DISBURSEMENT_REQUEST_STATUSES } from '../services/operationsFurtherDisbursementService';
import operationsForeclosureRequestService, { FORECLOSURE_ELIGIBILITY_EXCLUSION_STATUSES, getForeclosureRequestIdentityKey, normalizeForeclosureRequestStatus } from '../services/operationsForeclosureRequestService';
import { evaluateFurtherDisbursementEligibility } from '../components/FurtherDisbursement/furtherDisbursementEligibility';
import {
  extractWorkflowStatus,
  getOperationsStatusLabel,
} from '../../../../Core/src/utils/applicationWorkflowStatus';
import { ROUTES } from '../config/routeConfig';

const OperationsApplicationContext = createContext(null);

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null) return record[key];
  }
  return null;
}

function unwrapRecord(value) {
  if (!value || typeof value !== 'object') return {};
  if (value.value && typeof value.value === 'object' && !Array.isArray(value.value)) return value.value;
  if (value.result && typeof value.result === 'object' && !Array.isArray(value.result)) return value.result;
  if (value.data && typeof value.data === 'object' && !Array.isArray(value.data)) return value.data;
  return value;
}

function foreclosureRows(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  const nested = value.items
    ?? value.Items
    ?? value.eligibleLoans
    ?? value.EligibleLoans
    ?? value.loans
    ?? value.Loans
    ?? value.requests
    ?? value.Requests
    ?? value.value
    ?? value.data
    ?? value.result;
  return Array.isArray(nested) ? nested : nested && typeof nested === 'object' ? [nested] : [value];
}

function foreclosureRecord(value) {
  const source = unwrapRecord(value);
  const nested = source.application || source.Application || source.request || source.Request;
  return nested && typeof nested === 'object'
    ? { ...source, ...unwrapRecord(nested) }
    : source;
}

function readBoolean(value) {
  if (value === true || value === 1) return true;
  if (typeof value === 'string') return ['true', '1', 'yes'].includes(value.trim().toLowerCase());
  return false;
}

function normalizeOperationsProfile(value, storedUser) {
  const source = unwrapRecord(value);
  const fallbackOperationsUserId = readValue(
    storedUser,
    'operationsUserId',
    'OperationsUserId',
    'legacyId',
    'LegacyId',
  );

  return {
    ...source,
    operationsUserId: readValue(source, 'operationsUserId', 'OperationsUserId', 'id', 'Id') ?? fallbackOperationsUserId,
    fullName: readValue(source, 'fullName', 'FullName', 'name', 'Name', 'displayName') || '',
    employeeCode: readValue(source, 'employeeCode', 'EmployeeCode', 'staffCode', 'StaffCode') || '',
    roleCode: readValue(source, 'roleCode', 'RoleCode') || readValue(storedUser, 'roleCode', 'RoleCode') || '',
    roleName: readValue(source, 'roleName', 'RoleName', 'role', 'Role') || '',
  };
}

function normalizeQueueApplication(record) {
  if (!record || typeof record !== 'object') return null;
  const nestedApplication = record.application || record.Application;
  const nestedRequest = record.request || record.Request;
  const source = nestedApplication
    ? { ...unwrapRecord(nestedRequest), ...unwrapRecord(nestedApplication), ...unwrapRecord(record) }
    : { ...unwrapRecord(nestedRequest), ...unwrapRecord(record) };
  const agentCustomerId = readValue(source, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  if (agentCustomerId === null) return null;
  const sourceWorkflowStatus = extractWorkflowStatus(source);
  const recordWorkflowStatus = extractWorkflowStatus(record);
  const workflowStatus = sourceWorkflowStatus.hasDetailedWorkflowStatus
    ? sourceWorkflowStatus
    : recordWorkflowStatus;
  const furtherDisbursementRequestId = readValue(source, 'operationsFurtherDisbursementRequestId', 'OperationsFurtherDisbursementRequestId', 'requestId', 'RequestId', 'id', 'Id');
  const requestStatus = String(readValue(source, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
  const requestTypeValue = String(readValue(source, 'requestType', 'RequestType') || '').trim().toUpperCase();
  const isFurtherDisbursement = requestTypeValue === 'FURTHER_DISBURSEMENT'
    || (furtherDisbursementRequestId !== null
    && furtherDisbursementRequestId !== undefined
    && String(furtherDisbursementRequestId).trim() !== '');
  const requestType = isFurtherDisbursement
    ? 'FURTHER_DISBURSEMENT'
    : (readValue(source, 'requestType', 'RequestType') || 'INITIAL_LOAN');
  const operationsStatus = String(readValue(source, 'operationsStatus', 'OperationsStatus') || '');

  return {
    ...source,
    agentCustomerId: String(agentCustomerId),
    applicationProductDetailsId: readValue(source, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'productId', 'ProductId'),
    furtherDisbursementRequestId,
    requestStatus: isFurtherDisbursement ? requestStatus : '',
    requestType,
    disbursementSequence: readValue(source, 'disbursementSequence', 'DisbursementSequence', 'sequence', 'Sequence'),
    disbursementAmount: readValue(source, 'disbursementAmount', 'DisbursementAmount', 'currentDisbursementAmount', 'CurrentDisbursementAmount', 'amount', 'Amount'),
    currentDisbursementAmount: readValue(source, 'currentDisbursementAmount', 'CurrentDisbursementAmount', 'disbursementAmount', 'DisbursementAmount', 'amount', 'Amount'),
    makerCanEditRequest: readBoolean(readValue(source, 'makerCanEditRequest', 'MakerCanEditRequest')),
    checkerCanEditRequest: readBoolean(readValue(source, 'checkerCanEditRequest', 'CheckerCanEditRequest')),
    assignedMakerStaffId: readValue(source, 'assignedMakerStaffId', 'AssignedMakerStaffId'),
    assignedCheckerStaffId: readValue(source, 'assignedCheckerStaffId', 'AssignedCheckerStaffId'),
    fullName: String(readValue(source, 'fullName', 'FullName', 'customerFullName', 'CustomerFullName', 'customerName', 'CustomerName') || '').trim(),
    customerCode: String(readValue(source, 'customerCode', 'CustomerCode') || '').trim(),
    loanAccountNumber: String(readValue(source, 'loanAccountNumber', 'LoanAccountNumber') || ''),
    loanProductName: String(readValue(source, 'loanProductName', 'LoanProductName') || ''),
    operationsStatus,
    statusChangedAt: readValue(source, 'statusChangedAt', 'StatusChangedAt'),
    profileImagePath: String(readValue(source, 'profileImagePath', 'ProfileImagePath') || ''),
    workflowStatus,
    // The original loan workflow and the FD request workflow are separate state machines.
    workflowStatusCode: workflowStatus.workflowStatusCode,
    workflowStatusName: workflowStatus.workflowStatusName
      || getOperationsStatusLabel(operationsStatus)
      || operationsStatus,
  };
}

function normalizeApplication(record, requestedId) {
  const source = record?.application || record?.Application || record;
  if (!source || typeof source !== 'object') return null;

  const agentCustomerId = readValue(source, 'agentCustomerId', 'AgentCustomerId') ?? requestedId;
  const sourceWorkflowStatus = extractWorkflowStatus(source);
  const recordWorkflowStatus = extractWorkflowStatus(record);
  const workflowStatus = sourceWorkflowStatus.hasDetailedWorkflowStatus
    ? sourceWorkflowStatus
    : recordWorkflowStatus;
  return {
    ...source,
    agentCustomerId: String(agentCustomerId),
    applicationProductDetailsId: readValue(source, 'applicationProductDetailsId', 'ApplicationProductDetailsId'),
    appId: readValue(source, 'appId', 'AppId'),
    customerCode: readValue(source, 'customerCode', 'CustomerCode'),
    fullName: readValue(source, 'fullName', 'FullName') || '',
    loanStartDate: readValue(source, 'loanStartDate', 'LoanStartDate'),
    agentId: readValue(source, 'agentId', 'AgentId'),
    agentName: readValue(source, 'agentName', 'AgentName') || '',
    agentCode: readValue(source, 'agentCode', 'AgentCode') || '',
    rmId: readValue(source, 'rmId', 'RmId', 'RMId'),
    rmName: readValue(source, 'rmName', 'RmName', 'RMName') || '',
    rmCode: readValue(source, 'rmCode', 'RmCode', 'RMCode') || '',
    createdByRole: readValue(source, 'createdByRole', 'CreatedByRole'),
    createdByUserId: readValue(source, 'createdByUserId', 'CreatedByUserId'),
    status: readValue(source, 'status', 'Status'),
    operationsStatus: readValue(source, 'operationsStatus', 'OperationsStatus'),
    loanAccountNumber: readValue(source, 'loanAccountNumber', 'LoanAccountNumber'),
    profileImagePath: readValue(source, 'profileImagePath', 'ProfileImagePath') || '',
    assignedMakerStaffId: readValue(source, 'assignedMakerStaffId', 'AssignedMakerStaffId'),
    workflowStatus,
    workflowStatusCode: workflowStatus.workflowStatusCode,
    workflowStatusName: workflowStatus.workflowStatusName,
  };
}

function normalizeWorkflow(record, requestedCustomerId, requestedProductId) {
  const source = unwrapRecord(record);
  const agentCustomerId = readValue(source, 'agentCustomerId', 'AgentCustomerId');
  const applicationProductDetailsId = readValue(
    source,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
  );
  if (agentCustomerId == null || String(agentCustomerId) !== String(requestedCustomerId)) return null;
  if (
    requestedProductId != null
    && (applicationProductDetailsId == null
      || String(applicationProductDetailsId) !== String(requestedProductId))
  ) return null;

  return {
    ...source,
    agentCustomerId: agentCustomerId ?? requestedCustomerId,
    applicationProductDetailsId: applicationProductDetailsId ?? requestedProductId,
    operationsApplicationWorkflowId: readValue(source, 'operationsApplicationWorkflowId', 'OperationsApplicationWorkflowId'),
    operationsStatus: readValue(source, 'operationsStatus', 'OperationsStatus'),
    workflowStatusCode: readValue(source, 'workflowStatusCode', 'WorkflowStatusCode'),
    assignedMakerStaffId: readValue(source, 'assignedMakerStaffId', 'AssignedMakerStaffId'),
    assignedCheckerStaffId: readValue(source, 'assignedCheckerStaffId', 'AssignedCheckerStaffId'),
    submittedByStaffId: readValue(source, 'submittedByStaffId', 'SubmittedByStaffId'),
    submittedAt: readValue(source, 'submittedAt', 'SubmittedAt'),
    reviewedByStaffId: readValue(source, 'reviewedByStaffId', 'ReviewedByStaffId'),
    reviewedAt: readValue(source, 'reviewedAt', 'ReviewedAt'),
    reviewRemarks: readValue(source, 'reviewRemarks', 'ReviewRemarks'),
    returnRemarks: readValue(source, 'returnRemarks', 'ReturnRemarks'),
    returnedSteps: readValue(source, 'returnedSteps', 'ReturnedSteps'),
    mandateRequired: readValue(source, 'mandateRequired', 'MandateRequired'),
    mandateSkipped: readValue(source, 'mandateSkipped', 'MandateSkipped'),
    readinessGaps: readValue(source, 'readinessGaps', 'ReadinessGaps'),
  };
}

function normalizeFurtherDisbursementRequest(record, requestedCustomerId, requestedProductId, requestedRequestId) {
  const source = unwrapRecord(record);
  const customerId = readValue(source, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  const productId = readValue(source, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  const requestId = readValue(source, 'operationsFurtherDisbursementRequestId', 'OperationsFurtherDisbursementRequestId', 'requestId', 'RequestId', 'id', 'Id');
  if (customerId == null || String(customerId) !== String(requestedCustomerId)) return null;
  if (productId == null || String(productId) !== String(requestedProductId)) return null;
  if (requestedRequestId != null && requestId != null && String(requestId) !== String(requestedRequestId)) return null;
  const requestStatus = String(readValue(source, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
  return {
    ...source,
    operationsFurtherDisbursementRequestId: requestId ?? requestedRequestId,
    requestStatus,
    status: requestStatus,
    workflowStatusCode: requestStatus,
    workflowStatusName: requestStatus,
    operationsStatus: requestStatus,
    agentCustomerId: customerId,
    applicationProductDetailsId: productId,
    disbursementSequence: readValue(source, 'disbursementSequence', 'DisbursementSequence', 'sequence', 'Sequence'),
    makerCanEditRequest: readBoolean(readValue(source, 'makerCanEditRequest', 'MakerCanEditRequest')),
    checkerCanEditRequest: readBoolean(readValue(source, 'checkerCanEditRequest', 'CheckerCanEditRequest')),
    assignedCheckerStaffId: readValue(source, 'assignedCheckerStaffId', 'AssignedCheckerStaffId'),
    assignedMakerStaffId: readValue(source, 'assignedMakerStaffId', 'AssignedMakerStaffId'),
  };
}

function errorMessage(error) {
  const status = error?.response?.status;
  if (status === 401 || status === 403) return 'You are not authorized to access this application.';
  if (status === 404) return 'This application was not found or is no longer available to you.';
  return error?.response?.data?.message || error?.response?.data?.title || error?.message || 'Unable to load this application.';
}

const EMPTY_QUEUE_STATE = {
  status: 'idle',
  isRefreshing: false,
  newApplications: [],
  pendingApplications: [],
  returnedApplications: [],
  submittedToCheckerApplications: [],
  newTotal: null,
  pendingTotal: null,
  returnedTotal: null,
  submittedToCheckerTotal: null,
  newPage: 1,
  newPageSize: null,
  newTotalPages: 0,
  pendingPage: 1,
  pendingPageSize: null,
  pendingTotalPages: 0,
  returnedPage: 1,
  returnedPageSize: 20,
  returnedTotalPages: 0,
  error: '',
};

const EMPTY_FORECLOSURE_QUEUE_STATE = {
  status: 'idle',
  isRefreshing: false,
  applications: [],
  requestsByStatus: {},
  error: '',
};

const EMPTY_CHECKER_FORECLOSURE_STATE = {
  status: 'idle',
  isRefreshing: false,
  pendingCount: null,
  requestsByStatus: {},
  error: '',
};

const EMPTY_CHECKER_QUEUE_STATE = {
  status: 'idle',
  isRefreshing: false,
  newApplications: [],
  pendingApplications: [],
  returnedApplications: [],
  approvedApplications: [],
  newTotal: null,
  pendingTotal: null,
  returnedTotal: null,
  approvedTotal: null,
  error: '',
};

const EMPTY_DASHBOARD_STATE = { status: 'idle', counts: null, error: null };
const EMPTY_MAKER_COUNT_STATE = {
  status: 'idle',
  newApplications: null,
  pendingApplications: null,
  submittedToCheckerApplications: null,
  returnedApplications: null,
};
const MAKER_EDITABLE_STATUSES = new Set(['NEW', 'PENDING', 'RETURNED_TO_MAKER']);
const CUSTOMER_ENRICHMENT_CONCURRENCY = 4;
const QUEUE_REQUEST_CONCURRENCY = 2;

function isMakerOwned(application, profile, storedUser) {
  const assignedMakerId = readValue(application, 'assignedMakerStaffId', 'AssignedMakerStaffId');
  const submittedById = readValue(application, 'submittedByStaffId', 'SubmittedByStaffId');
  const ownerId = assignedMakerId ?? submittedById;
  if (ownerId == null || String(ownerId).trim() === '') return true;

  const identityValues = [
    readValue(profile, 'operationsUserId', 'OperationsUserId', 'id', 'Id'),
    readValue(profile, 'staffId', 'StaffId'),
    readValue(profile, 'employeeCode', 'EmployeeCode', 'staffCode', 'StaffCode'),
    readValue(storedUser, 'operationsUserId', 'OperationsUserId', 'legacyId', 'LegacyId'),
    readValue(storedUser, 'staffId', 'StaffId'),
    readValue(storedUser, 'employeeCode', 'EmployeeCode', 'staffCode', 'StaffCode'),
  ].filter((value) => value !== null && value !== undefined && String(value).trim() !== '');

  // The queue endpoint is already authenticated and scoped by the backend.
  // Do not hide a backend-authorized row when the local profile has not loaded yet.
  if (identityValues.length === 0) return true;
  return identityValues.some((value) => sameIdentifier(value, ownerId));
}

function isAssignedToChecker(workflow, profile, storedUser) {
  const assignedCheckerId = readValue(
    workflow,
    'assignedCheckerStaffId',
    'AssignedCheckerStaffId',
    'assignedStaffId',
    'AssignedStaffId',
  );
  if (assignedCheckerId == null || String(assignedCheckerId).trim() === '') return false;

  const identityValues = [
    readValue(profile, 'staffId', 'StaffId', 'operationsUserId', 'OperationsUserId', 'id', 'Id'),
    readValue(storedUser, 'staffId', 'StaffId', 'operationsUserId', 'OperationsUserId', 'id', 'Id'),
  ].filter((value) => value !== null && value !== undefined && String(value).trim() !== '');

  return identityValues.some((value) => sameIdentifier(value, assignedCheckerId));
}

function sameIdentifier(left, right) {
  return left !== null
    && left !== undefined
    && right !== null
    && right !== undefined
    && String(left).trim() === String(right).trim();
}

function readVerifiedQueueTotal(queue) {
  const value = queue?.total ?? queue?.totalCount;
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}

function customerRecord(response) {
  if (!response || typeof response !== 'object') return null;
  return response.application || response.Application || response;
}

function enrichQueueApplication(application, response) {
  const customer = customerRecord(response);
  if (!customer) return application;

  const returnedCustomerId = readValue(customer, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  const customerMatches = sameIdentifier(returnedCustomerId, application.agentCustomerId);
  const returnedProductId = readValue(customer, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  const productMatches = customerMatches
    && sameIdentifier(returnedProductId, application.applicationProductDetailsId);

  return {
    ...application,
    fullName: customerMatches ? (readValue(customer, 'fullName', 'FullName', 'name', 'Name') || application.fullName) : application.fullName,
    customerCode: customerMatches ? (readValue(customer, 'customerCode', 'CustomerCode') || application.customerCode) : application.customerCode,
    profileImagePath: customerMatches
      ? (readValue(customer, 'profileImagePath', 'ProfileImagePath') || application.profileImagePath)
      : application.profileImagePath,
    appId: productMatches
      ? (readValue(customer, 'appId', 'AppId') || application.appId)
      : application.appId,
    loanAccountNumber: productMatches
      ? (readValue(customer, 'loanAccountNumber', 'LoanAccountNumber') || application.loanAccountNumber)
      : application.loanAccountNumber,
    loanProductName: productMatches
      ? (readValue(customer, 'loanProductName', 'LoanProductName') || application.loanProductName)
      : application.loanProductName,
    customerDetailsStatus: customerMatches ? (productMatches ? 'ready' : 'product-mismatch') : 'customer-mismatch',
  };
}

function getIdentityKey(roleCode, storedUser) {
  return [
    roleCode || '',
    readValue(storedUser, 'operationsUserId', 'OperationsUserId', 'legacyId', 'LegacyId') || '',
    readValue(storedUser, 'staffId', 'StaffId') || '',
    readValue(storedUser, 'employeeCode', 'EmployeeCode', 'staffCode', 'StaffCode') || '',
  ].join(':');
}

async function getAllQueuePages(status, pageSize = 20) {
  const firstPage = await operationsWorkflowService.getQueue(status, { page: 1, pageSize });
  const reportedTotalPages = Number(firstPage.totalPages);
  const reportedTotal = Number(firstPage.totalCount ?? firstPage.total);
  const reportedPageSize = Number(firstPage.pageSize) || pageSize;
  const totalPages = Math.max(
    1,
    Number.isFinite(reportedTotalPages) && reportedTotalPages > 0
      ? reportedTotalPages
      : Number.isFinite(reportedTotal) && reportedTotal > 0
        ? Math.ceil(reportedTotal / reportedPageSize)
        : 1,
  );
  if (totalPages === 1) return firstPage;

  const remainingPages = await runWithConcurrency(
    Array.from({ length: totalPages - 1 }, (_, index) => index + 2),
    (page) => operationsWorkflowService.getQueue(status, { page, pageSize }),
    QUEUE_REQUEST_CONCURRENCY,
  );
  return {
    ...firstPage,
    items: [firstPage, ...remainingPages].flatMap((page) => page.items || []),
  };
}

async function getAllFinalOperationsQueuePages(pageSize = 20) {
  const results = await Promise.allSettled([
    getAllQueuePages('LOAN_ACTIVATED', pageSize),
    getAllQueuePages('LOAN_DISBURSEMENT', pageSize),
  ]);
  const failedResult = results.find((result) => result.status === 'rejected');
  if (failedResult) {
    const error = new Error('Unable to load all Loan Disbursement applications. Refresh and retry.');
    error.cause = failedResult.reason;
    throw error;
  }

  return {
    ...results[0].value,
    items: results.flatMap((result) => result.value?.items || []),
  };
}

async function getAllFurtherDisbursementRequestPages(status, pageSize = 20) {
  const firstPage = await operationsFurtherDisbursementService.getRequestQueue(status, { page: 1, pageSize });
  const reportedTotalPages = Number(firstPage.totalPages);
  const reportedTotal = Number(firstPage.totalCount ?? firstPage.total);
  const reportedPageSize = Number(firstPage.pageSize) || pageSize;
  const totalPages = Math.max(
    1,
    Number.isFinite(reportedTotalPages) && reportedTotalPages > 0
      ? reportedTotalPages
      : Number.isFinite(reportedTotal) && reportedTotal > 0
        ? Math.ceil(reportedTotal / reportedPageSize)
        : 1,
  );
  if (totalPages === 1) return firstPage;

  const remainingPages = await runWithConcurrency(
    Array.from({ length: totalPages - 1 }, (_, index) => index + 2),
    (page) => operationsFurtherDisbursementService.getRequestQueue(status, { page, pageSize }),
    QUEUE_REQUEST_CONCURRENCY,
  );
  return {
    ...firstPage,
    items: [firstPage, ...remainingPages].flatMap((page) => page.items || []),
  };
}

async function runWithConcurrency(items, worker, limit) {
  if (!items.length) return [];
  const results = new Array(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(Math.max(1, limit), items.length);

  const runWorker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await worker(items[index], index);
    }
  };

  await Promise.all(Array.from({ length: workerCount }, runWorker));
  return results;
}

function getMakerQueueScope(pathname) {
  switch (pathname) {
    case ROUTES.MAKER_DASHBOARD:
    case ROUTES.ROOT:
      return 'dashboard';
    case ROUTES.MAKER_NEW_APPLICATIONS:
      return 'new';
    case ROUTES.MAKER_PENDING_APPLICATIONS:
      return 'pending';
    case ROUTES.MAKER_RETURNED_APPLICATIONS:
      return 'returned';
    case ROUTES.MAKER_SUBMITTED_TO_CHECKER:
      return 'submitted';
    default:
      return 'none';
  }
}

function queueApplicationKey(application) {
  if (application?.furtherDisbursementRequestId !== null
    && application?.furtherDisbursementRequestId !== undefined
    && String(application.furtherDisbursementRequestId).trim() !== '') {
    return `FURTHER_DISBURSEMENT:${String(application.furtherDisbursementRequestId).trim()}`;
  }
  return [
    'INITIAL_LOAN',
    application?.agentCustomerId,
    application?.applicationProductDetailsId,
  ].map((value) => String(value ?? '').trim()).join(':');
}

function mergeQueueApplications(...queues) {
  const merged = new Map();
  queues.flat().forEach((application) => {
    const key = queueApplicationKey(application);
    if (!key || key === ':') return;
    const current = merged.get(key);
    const currentTime = Date.parse(String(current?.statusChangedAt || '')) || 0;
    const nextTime = Date.parse(String(application?.statusChangedAt || '')) || 0;
    if (!current || nextTime >= currentTime) merged.set(key, application);
  });
  return Array.from(merged.values());
}

export function OperationsApplicationProvider({ children }) {
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const applicationId = searchParams.get('applicationId')?.trim() || '';
  const applicationProductDetailsId = searchParams.get('applicationProductDetailsId')?.trim() || '';
  const mode = searchParams.get('mode')?.trim().toUpperCase() || '';
  const requestId = searchParams.get('requestId')?.trim() || '';
  const isFurtherDisbursement = mode === 'FURTHER_DISBURSEMENT';
  const requestIdRef = useRef(0);
  const [state, setState] = useState({ status: 'idle', application: null, error: '' });
  const [furtherDisbursementState, setFurtherDisbursementState] = useState({ status: 'idle', data: null, error: '' });
  const furtherDisbursementRequestRef = useRef(0);
  const [furtherDisbursementEligibilityState, setFurtherDisbursementEligibilityState] = useState({ status: 'idle', data: null, error: '' });
  const furtherDisbursementEligibilityRef = useRef(0);
  const [identityRevision, setIdentityRevision] = useState(0);
  const roleCode = useMemo(() => getStoredRoleCode(['MAKER', 'CHECKER']), [identityRevision]);
  const storedUser = useMemo(() => getStoredUser(['MAKER', 'CHECKER']), [identityRevision]);
  const identityKey = getIdentityKey(roleCode, storedUser);
  const profileRequestIdRef = useRef(0);
  const profileRefreshPromiseRef = useRef(null);
  const profileRefreshKeyRef = useRef(null);
  const [profileState, setProfileState] = useState({ status: 'idle', profile: null, error: null });
  const profileRef = useRef(null);
  const queueRequestIdRef = useRef(0);
  const queueRefreshPromiseRef = useRef(null);
  const queueRefreshKeyRef = useRef(null);
  const checkerQueueRequestIdRef = useRef(0);
  const checkerQueueRefreshPromiseRef = useRef(null);
  const checkerQueueRefreshKeyRef = useRef(null);
  const customerDetailsCacheRef = useRef(new Map());
  const customerDetailsRequestsRef = useRef(new Map());
  const [queueState, setQueueState] = useState(EMPTY_QUEUE_STATE);
  const queueStateRef = useRef(EMPTY_QUEUE_STATE);
  const makerInitialQueueRefreshPromiseRef = useRef(null);
  const makerInitialQueueRefreshKeyRef = useRef(null);
  const makerInitialQueueLoadedKeyRef = useRef(null);
  const makerInitialQueueIdentityRef = useRef(identityKey);
  const foreclosureQueueRequestIdRef = useRef(0);
  const foreclosureQueueRefreshPromiseRef = useRef(null);
  const foreclosureQueueRefreshKeyRef = useRef(null);
  const foreclosureQueueLoadedKeyRef = useRef(null);
  const [foreclosureQueueState, setForeclosureQueueState] = useState(EMPTY_FORECLOSURE_QUEUE_STATE);
  const foreclosureApplicationsRef = useRef([]);
  const foreclosureRequestCacheRef = useRef(new Map());
  const foreclosureRequestPromisesRef = useRef(new Map());
  const foreclosureRequestCacheRevisionRef = useRef(0);
  const foreclosureRequestIdentityRef = useRef(identityKey);
  const foreclosureIdentityCacheRef = useRef(new Map());
  const foreclosureIdentityRequestsRef = useRef(new Map());
  const foreclosureDisbursementCacheRef = useRef(new Map());
  const foreclosureDisbursementRequestsRef = useRef(new Map());
  const checkerForeclosureRequestIdRef = useRef(0);
  const checkerForeclosureRefreshPromiseRef = useRef(null);
  const checkerForeclosureRefreshKeyRef = useRef(null);
  const checkerForeclosureLoadedKeyRef = useRef(null);
  const [checkerForeclosureState, setCheckerForeclosureState] = useState(EMPTY_CHECKER_FORECLOSURE_STATE);
  const queueLoadedKeyRef = useRef(null);
  const identityLifecycleKeyRef = useRef(null);
  const [checkerQueueState, setCheckerQueueState] = useState(EMPTY_CHECKER_QUEUE_STATE);
  const workflowRequestIdRef = useRef(0);
  const [workflowState, setWorkflowState] = useState({ status: 'idle', data: null, error: '' });
  const [dashboardState, setDashboardState] = useState(EMPTY_DASHBOARD_STATE);
  const [makerCountState, setMakerCountState] = useState(EMPTY_MAKER_COUNT_STATE);
  const makerQueueScope = roleCode === 'MAKER' ? getMakerQueueScope(pathname) : 'none';

  profileRef.current = profileState.profile;
  queueStateRef.current = queueState;
  makerInitialQueueIdentityRef.current = identityKey;
  foreclosureApplicationsRef.current = foreclosureQueueState.applications;
  foreclosureRequestIdentityRef.current = identityKey;
  const furtherDisbursementOtcMutationAllowed = isFurtherDisbursement
    && furtherDisbursementEligibilityState.status === 'ready'
    && evaluateFurtherDisbursementEligibility(furtherDisbursementEligibilityState.data).allowed;

  const refreshFurtherDisbursementEligibility = useCallback(() => {
    if (!isFurtherDisbursement || !applicationId || !applicationProductDetailsId) {
      furtherDisbursementEligibilityRef.current += 1;
      setFurtherDisbursementEligibilityState({ status: 'idle', data: null, error: '' });
      return Promise.resolve(null);
    }

    const eligibilityRequestId = ++furtherDisbursementEligibilityRef.current;
    setFurtherDisbursementEligibilityState((current) => ({ ...current, status: 'loading', error: '' }));
    return operationsFurtherDisbursementService.getEligibility(applicationId, applicationProductDetailsId)
      .then((eligibility) => {
        if (eligibilityRequestId !== furtherDisbursementEligibilityRef.current) return null;
        setFurtherDisbursementEligibilityState({ status: 'ready', data: eligibility, error: '' });
        return eligibility;
      })
      .catch((error) => {
        if (eligibilityRequestId !== furtherDisbursementEligibilityRef.current) return null;
        const message = error?.response?.data?.blockReason
          || error?.response?.data?.BlockReason
          || error?.response?.data?.message
          || error?.message
          || 'Further Disbursement eligibility is unavailable. Refresh before continuing.';
        setFurtherDisbursementEligibilityState({ status: 'error', data: null, error: message });
        return null;
      });
  }, [applicationId, applicationProductDetailsId, isFurtherDisbursement]);

  useEffect(() => {
    const refreshIdentity = () => setIdentityRevision((revision) => revision + 1);
    const handleStorage = (event) => {
      if (
        event.key === null
        || event.key === 'sivels_currentUser'
        || event.key === 'sivels_logout_event'
        || event.key?.startsWith('sivels_session_')
      ) {
        refreshIdentity();
      }
    };

    window.addEventListener(PERMISSIONS_CHANGED_EVENT, refreshIdentity);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(PERMISSIONS_CHANGED_EVENT, refreshIdentity);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const refreshProfile = useCallback(() => {
    if (!roleCode) {
      profileRequestIdRef.current += 1;
      profileRefreshPromiseRef.current = null;
      profileRefreshKeyRef.current = null;
      setProfileState({ status: 'idle', profile: null, error: null });
      return Promise.resolve(null);
    }

    if (profileRefreshPromiseRef.current && profileRefreshKeyRef.current === identityKey) {
      return profileRefreshPromiseRef.current;
    }

    const requestId = ++profileRequestIdRef.current;
    profileRefreshKeyRef.current = identityKey;
    setProfileState((current) => ({ ...current, status: 'loading', error: null }));

    let requestPromise;
    requestPromise = operationsService.getCurrentUser()
      .then((response) => {
        if (requestId !== profileRequestIdRef.current) return null;
        const profile = normalizeOperationsProfile(response, storedUser);
        setProfileState({ status: 'ready', profile, error: null });
        return profile;
      })
      .catch((error) => {
        if (requestId === profileRequestIdRef.current) {
          setProfileState({ status: 'error', profile: null, error });
        }
        return null;
      })
      .finally(() => {
        if (profileRefreshPromiseRef.current === requestPromise) {
          profileRefreshPromiseRef.current = null;
          profileRefreshKeyRef.current = null;
        }
      });

    profileRefreshPromiseRef.current = requestPromise;
    return requestPromise;
  }, [identityKey, roleCode, storedUser]);

  const getCustomerDetails = useCallback((agentCustomerId) => {
    const cacheKey = String(agentCustomerId ?? '').trim();
    if (!cacheKey) return Promise.resolve(null);
    if (customerDetailsCacheRef.current.has(cacheKey)) {
      return Promise.resolve(customerDetailsCacheRef.current.get(cacheKey));
    }

    const existingRequest = customerDetailsRequestsRef.current.get(cacheKey);
    if (existingRequest) return existingRequest;

    const request = operationsApplicationService.getApplicationById(agentCustomerId)
      .then((response) => {
        const record = customerRecord(response);
        customerDetailsCacheRef.current.set(cacheKey, record);
        return record;
      });
    customerDetailsRequestsRef.current.set(cacheKey, request);
    request.then(() => {
      if (customerDetailsRequestsRef.current.get(cacheKey) === request) {
        customerDetailsRequestsRef.current.delete(cacheKey);
      }
    }, () => {
      if (customerDetailsRequestsRef.current.get(cacheKey) === request) {
        customerDetailsRequestsRef.current.delete(cacheKey);
      }
    });
    return request;
  }, []);

  const enrichQueueApplications = useCallback(async (applications, requestId, requestIdRef = queueRequestIdRef) => {
    const customerIds = [...new Set(applications
      .map((application) => String(application.agentCustomerId ?? '').trim())
      .filter(Boolean))];
    const pendingCustomerIds = customerIds.filter((id) => !customerDetailsCacheRef.current.has(id));
    let nextIndex = 0;

    const worker = async () => {
      while (nextIndex < pendingCustomerIds.length) {
        const customerId = pendingCustomerIds[nextIndex];
        nextIndex += 1;
        try {
          await getCustomerDetails(customerId);
        } catch {
          // Keep the workflow row; the UI will use its ID fallback.
        }
      }
    };

    await Promise.all(
      Array.from(
        { length: Math.min(CUSTOMER_ENRICHMENT_CONCURRENCY, pendingCustomerIds.length) },
        worker,
      ),
    );
    if (requestId !== requestIdRef.current) return null;

    return applications.map((application) => enrichQueueApplication(
      application,
      customerDetailsCacheRef.current.get(String(application.agentCustomerId ?? '').trim()),
    ));
  }, [getCustomerDetails]);

  const getForeclosureRequestRows = useCallback(async (statuses, options = {}) => {
    if (!roleCode) return {};

    const requestedStatuses = [...new Set((Array.isArray(statuses) ? statuses : [statuses])
      .map((status) => normalizeForeclosureRequestStatus(status))
      .filter(Boolean))];
    if (requestedStatuses.length === 0) return {};

    const force = options?.force === true;
    const requestIdentityKey = identityKey;
    const requestRevision = foreclosureRequestCacheRevisionRef.current;
    const requests = requestedStatuses.map((status) => {
      const cached = foreclosureRequestCacheRef.current.get(status);
      if (!force && cached?.identityKey === requestIdentityKey) return Promise.resolve(cached.rows);

      const pending = foreclosureRequestPromisesRef.current.get(status);
      if (pending?.identityKey === requestIdentityKey) return pending.promise;

      let requestPromise;
      requestPromise = operationsForeclosureRequestService.getRequests(status)
        .then((response) => {
          const rows = foreclosureRows(response).map(foreclosureRecord);
          if (foreclosureRequestIdentityRef.current === requestIdentityKey
            && foreclosureRequestCacheRevisionRef.current === requestRevision) {
            foreclosureRequestCacheRef.current.set(status, { identityKey: requestIdentityKey, rows });
          }
          return rows;
        })
        .finally(() => {
          const current = foreclosureRequestPromisesRef.current.get(status);
          if (current?.promise === requestPromise) foreclosureRequestPromisesRef.current.delete(status);
        });

      foreclosureRequestPromisesRef.current.set(status, { identityKey: requestIdentityKey, promise: requestPromise });
      return requestPromise;
    });

    const rows = await Promise.all(requests);
    return requestedStatuses.reduce((result, status, index) => ({
      ...result,
      [status]: rows[index],
    }), {});
  }, [identityKey, roleCode]);

  const resolveForeclosureIdentity = useCallback((agentCustomerId, applicationProductDetailsId) => {
    const customerKey = String(agentCustomerId ?? '').trim();
    const productKey = String(applicationProductDetailsId ?? '').trim();
    const cacheKey = `${customerKey}:${productKey}`;
    if (!customerKey || !productKey) return Promise.resolve(null);

    if (foreclosureIdentityCacheRef.current.has(cacheKey)) {
      return Promise.resolve(foreclosureIdentityCacheRef.current.get(cacheKey));
    }
    const pending = foreclosureIdentityRequestsRef.current.get(cacheKey);
    if (pending?.identityKey === identityKey) return pending.promise;

    const requestIdentityKey = identityKey;
    let requestPromise;
    requestPromise = resolveForeclosureLoanIdentity(agentCustomerId, applicationProductDetailsId)
      .then((identity) => {
        if (foreclosureRequestIdentityRef.current === requestIdentityKey) {
          foreclosureIdentityCacheRef.current.set(cacheKey, identity);
        }
        return identity;
      })
      .finally(() => {
        const current = foreclosureIdentityRequestsRef.current.get(cacheKey);
        if (current?.promise === requestPromise) foreclosureIdentityRequestsRef.current.delete(cacheKey);
      });

    foreclosureIdentityRequestsRef.current.set(cacheKey, { identityKey: requestIdentityKey, promise: requestPromise });
    return requestPromise;
  }, [identityKey]);

  const getForeclosureDisbursementDate = useCallback((agentCustomerId, applicationProductDetailsId) => {
    const customerKey = String(agentCustomerId ?? '').trim();
    const productKey = String(applicationProductDetailsId ?? '').trim();
    const cacheKey = `${customerKey}:${productKey}`;
    if (!customerKey || !productKey) return Promise.resolve(null);

    if (foreclosureDisbursementCacheRef.current.has(cacheKey)) {
      return Promise.resolve(foreclosureDisbursementCacheRef.current.get(cacheKey));
    }
    const pending = foreclosureDisbursementRequestsRef.current.get(cacheKey);
    if (pending?.identityKey === identityKey) return pending.promise;

    const requestIdentityKey = identityKey;
    let requestPromise;
    requestPromise = operationsForeclosureService.getDisbursementDate(agentCustomerId, applicationProductDetailsId)
      .catch(() => null)
      .then((date) => {
        if (foreclosureRequestIdentityRef.current === requestIdentityKey) {
          foreclosureDisbursementCacheRef.current.set(cacheKey, date);
        }
        return date;
      })
      .finally(() => {
        const current = foreclosureDisbursementRequestsRef.current.get(cacheKey);
        if (current?.promise === requestPromise) foreclosureDisbursementRequestsRef.current.delete(cacheKey);
      });

    foreclosureDisbursementRequestsRef.current.set(cacheKey, { identityKey: requestIdentityKey, promise: requestPromise });
    return requestPromise;
  }, [identityKey]);

  const invalidateForeclosureRequestCache = useCallback(() => {
    const hasInFlightRequest = foreclosureRequestPromisesRef.current.size > 0
      || Boolean(foreclosureQueueRefreshPromiseRef.current)
      || Boolean(checkerForeclosureRefreshPromiseRef.current);
    if (!hasInFlightRequest) foreclosureRequestCacheRevisionRef.current += 1;
    foreclosureRequestCacheRef.current.clear();
  }, []);

  const refreshForeclosureQueue = useCallback((options = {}) => {
    if (roleCode !== 'MAKER') {
      foreclosureQueueRequestIdRef.current += 1;
      foreclosureQueueRefreshPromiseRef.current = null;
      foreclosureQueueRefreshKeyRef.current = null;
      foreclosureQueueLoadedKeyRef.current = null;
      setForeclosureQueueState(EMPTY_FORECLOSURE_QUEUE_STATE);
      return Promise.resolve(null);
    }

    const force = options?.force === true;
    if (foreclosureQueueRefreshPromiseRef.current && foreclosureQueueRefreshKeyRef.current === identityKey) {
      return foreclosureQueueRefreshPromiseRef.current;
    }
    if (!force && foreclosureQueueLoadedKeyRef.current === identityKey) {
      return Promise.resolve(foreclosureApplicationsRef.current);
    }

    const requestId = ++foreclosureQueueRequestIdRef.current;
    foreclosureQueueRefreshKeyRef.current = identityKey;
    setForeclosureQueueState((current) => ({
      ...current,
      status: current.status === 'ready' ? 'ready' : 'loading',
      isRefreshing: current.status === 'ready',
      error: '',
    }));

    let requestPromise;
    requestPromise = Promise.all([
      operationsForeclosureRequestService.getEligible(),
      getForeclosureRequestRows(FORECLOSURE_ELIGIBILITY_EXCLUSION_STATUSES, { force }),
    ])
      .then(([eligibleResponse, requestsByStatus]) => {
        if (requestId !== foreclosureQueueRequestIdRef.current) return null;
        const activeResponses = FORECLOSURE_ELIGIBILITY_EXCLUSION_STATUSES
          .flatMap((status) => requestsByStatus[status] || []);
        const activeKeys = new Set(
          activeResponses
            .map(getForeclosureRequestIdentityKey)
            .filter(Boolean),
        );
        const eligibleKeys = new Set();
        const applications = foreclosureRows(eligibleResponse)
          .map(foreclosureRecord)
          .filter((application) => {
            const identityKey = getForeclosureRequestIdentityKey(application);
            if (!identityKey || activeKeys.has(identityKey) || eligibleKeys.has(identityKey)) return false;
            eligibleKeys.add(identityKey);
            return true;
          });
        setForeclosureQueueState({ status: 'ready', isRefreshing: false, applications, requestsByStatus, error: '' });
        foreclosureQueueLoadedKeyRef.current = identityKey;
        return applications;
      })
      .catch((error) => {
        if (requestId === foreclosureQueueRequestIdRef.current) {
          setForeclosureQueueState((current) => ({
            ...current,
            status: 'error',
            isRefreshing: false,
            applications: current.status === 'ready' ? current.applications : [],
            error,
          }));
        }
        return null;
      })
      .finally(() => {
        if (foreclosureQueueRefreshPromiseRef.current === requestPromise) {
          foreclosureQueueRefreshPromiseRef.current = null;
          foreclosureQueueRefreshKeyRef.current = null;
        }
      });

    foreclosureQueueRefreshPromiseRef.current = requestPromise;
    return requestPromise;
  }, [getForeclosureRequestRows, identityKey, roleCode]);

  const refreshCheckerForeclosureQueue = useCallback((options = {}) => {
    if (roleCode !== 'CHECKER') {
      checkerForeclosureRequestIdRef.current += 1;
      checkerForeclosureRefreshPromiseRef.current = null;
      checkerForeclosureRefreshKeyRef.current = null;
      checkerForeclosureLoadedKeyRef.current = null;
      setCheckerForeclosureState(EMPTY_CHECKER_FORECLOSURE_STATE);
      return Promise.resolve(null);
    }

    const force = options?.force === true;
    if (checkerForeclosureRefreshPromiseRef.current && checkerForeclosureRefreshKeyRef.current === identityKey) {
      return checkerForeclosureRefreshPromiseRef.current;
    }
    if (!force && checkerForeclosureLoadedKeyRef.current === identityKey) {
      return Promise.resolve(null);
    }

    const requestId = ++checkerForeclosureRequestIdRef.current;
    checkerForeclosureRefreshKeyRef.current = identityKey;
    setCheckerForeclosureState((current) => ({
      ...current,
      status: current.status === 'ready' ? 'ready' : 'loading',
      isRefreshing: current.status === 'ready',
      error: '',
    }));

    let requestPromise;
    requestPromise = getForeclosureRequestRows(['SUBMITTED'], { force })
      .then((requestsByStatus) => {
        if (requestId !== checkerForeclosureRequestIdRef.current) return null;
        const seen = new Set();
        const pendingCount = (requestsByStatus.SUBMITTED || [])
          .filter((request) => {
            const workflow = request.workflow || request.Workflow || {};
            return normalizeForeclosureRequestStatus(
              request.requestStatus
                ?? request.RequestStatus
                ?? request.status
                ?? request.Status
                ?? workflow.requestStatus
                ?? workflow.RequestStatus
                ?? workflow.status
                ?? workflow.Status,
            ) === 'SUBMITTED';
          })
          .filter((request) => {
            const key = String(
              request.operationsForeclosureRequestId
                ?? request.OperationsForeclosureRequestId
                ?? request.requestId
                ?? request.RequestId
                ?? getForeclosureRequestIdentityKey(request),
            ).trim();
            if (!key || seen.has(key)) return false;
            seen.add(key);
            return true;
          }).length;
        setCheckerForeclosureState({ status: 'ready', isRefreshing: false, pendingCount, requestsByStatus, error: '' });
        checkerForeclosureLoadedKeyRef.current = identityKey;
        return pendingCount;
      })
      .catch((error) => {
        if (requestId === checkerForeclosureRequestIdRef.current) {
          setCheckerForeclosureState((current) => ({
            ...current,
            status: 'error',
            isRefreshing: false,
            pendingCount: current.status === 'ready' ? current.pendingCount : null,
            error,
          }));
        }
        return null;
      })
      .finally(() => {
        if (checkerForeclosureRefreshPromiseRef.current === requestPromise) {
          checkerForeclosureRefreshPromiseRef.current = null;
          checkerForeclosureRefreshKeyRef.current = null;
        }
      });

    checkerForeclosureRefreshPromiseRef.current = requestPromise;
    return requestPromise;
  }, [getForeclosureRequestRows, identityKey, roleCode]);

  const refreshQueue = useCallback((options = {}) => {
    if (roleCode !== 'MAKER') {
      queueRequestIdRef.current += 1;
      queueRefreshPromiseRef.current = null;
      queueRefreshKeyRef.current = null;
      queueLoadedKeyRef.current = null;
      setQueueState(EMPTY_QUEUE_STATE);
      return Promise.resolve(null);
    }

    const scope = options?.queueScope || makerQueueScope;
    if (scope === 'none') return Promise.resolve(null);

    const returnedPage = Number(options?.returnedPage) > 0 ? Number(options.returnedPage) : 1;
    const returnedPageSize = Number(options?.returnedPageSize) > 0 ? Number(options.returnedPageSize) : 20;
    const requestKey = [identityKey, scope, returnedPage, returnedPageSize].join('|');
    const force = options?.force === true;

    if (queueRefreshPromiseRef.current && queueRefreshKeyRef.current === requestKey) {
      return queueRefreshPromiseRef.current;
    }
    if (!force && queueLoadedKeyRef.current === requestKey) return Promise.resolve(null);

    const requestId = ++queueRequestIdRef.current;
    queueRefreshKeyRef.current = requestKey;
    setQueueState((current) => ({
      ...current,
      status: current.status === 'ready' ? 'ready' : 'loading',
      isRefreshing: current.status === 'ready',
      error: '',
    }));

    const queueRequests = [];
    const addQueueRequest = (key, loader) => queueRequests.push({ key, loader });
    if (scope === 'dashboard') {
      addQueueRequest('new', () => operationsWorkflowService.getQueue('NEW'));
    } else if (scope === 'new') {
      addQueueRequest('new', () => getAllQueuePages('NEW'));
    }
    if (scope === 'pending') {
      addQueueRequest('pending', () => getAllQueuePages('PENDING'));
    } else if (scope === 'dashboard') {
      addQueueRequest('pending', () => operationsWorkflowService.getQueue('PENDING'));
      addQueueRequest('fdDraft', () => getAllFurtherDisbursementRequestPages(FURTHER_DISBURSEMENT_REQUEST_STATUSES.DRAFT));
      addQueueRequest('fdPreviewed', () => getAllFurtherDisbursementRequestPages(FURTHER_DISBURSEMENT_REQUEST_STATUSES.PREVIEWED));
    }
    if (scope === 'returned' || scope === 'dashboard') {
      addQueueRequest('returned', () => getAllQueuePages('RETURNED_TO_MAKER', returnedPageSize));
      addQueueRequest('fdReturned', () => getAllFurtherDisbursementRequestPages(FURTHER_DISBURSEMENT_REQUEST_STATUSES.RETURNED));
    }
    if (scope === 'submitted' || scope === 'dashboard') {
      addQueueRequest('submitted', () => getAllQueuePages('SUBMITTED_TO_CHECKER'));
      addQueueRequest('inProgress', () => getAllQueuePages('CHECKER_IN_PROGRESS'));
      addQueueRequest('resubmitted', () => getAllQueuePages('RESUBMITTED_TO_CHECKER'));
      // Activated loans remain in the existing Maker Submitted Applications
      // navigation so the Maker can open Loan Basic Details and start an
      // eligibility-gated further disbursement request there.
      addQueueRequest('activated', () => getAllFinalOperationsQueuePages());
      addQueueRequest('fdSubmitted', () => getAllFurtherDisbursementRequestPages(FURTHER_DISBURSEMENT_REQUEST_STATUSES.SUBMITTED));
      addQueueRequest('fdInProgress', () => getAllFurtherDisbursementRequestPages(FURTHER_DISBURSEMENT_REQUEST_STATUSES.CHECKER_IN_PROGRESS));
    }

    let requestPromise;
    requestPromise = runWithConcurrency(
      queueRequests,
      async ({ loader }) => {
        try {
          return { status: 'fulfilled', value: await loader() };
        } catch (error) {
          return { status: 'rejected', reason: error };
        }
      },
      QUEUE_REQUEST_CONCURRENCY,
    )
      .then(async (results) => {
        if (requestId !== queueRequestIdRef.current) return null;
        const resultByKey = Object.fromEntries(queueRequests.map(({ key }, index) => [key, results[index]]));
        const queueValue = (key) => resultByKey[key]?.status === 'fulfilled' ? resultByKey[key].value : null;
        const queueError = Object.values(resultByKey).find((result) => result?.status === 'rejected')?.reason || null;
        const newQueue = queueValue('new');
        const pendingQueue = queueValue('pending');
        const returnedQueue = queueValue('returned');
        const fdPendingQueues = [queueValue('fdDraft'), queueValue('fdPreviewed')].filter(Boolean);
        const fdReturnedQueue = queueValue('fdReturned');
        const submittedQueue = scope === 'submitted' || scope === 'dashboard'
          ? mergeQueueApplications(
            ...(queueValue('submitted')?.items || []).map(normalizeQueueApplication),
            ...(queueValue('inProgress')?.items || []).map(normalizeQueueApplication),
            ...(queueValue('resubmitted')?.items || []).map(normalizeQueueApplication),
            ...(queueValue('activated')?.items || []).map(normalizeQueueApplication),
            ...(queueValue('fdSubmitted')?.items || []).map(normalizeQueueApplication),
            ...(queueValue('fdInProgress')?.items || []).map(normalizeQueueApplication),
          ).filter((application) => isMakerOwned(application, profileRef.current, storedUser))
          : [];
        const pendingApplicationsFromQueues = mergeQueueApplications(
          ...(pendingQueue?.items || []).map(normalizeQueueApplication),
          ...fdPendingQueues.flatMap((queue) => (queue.items || []).map(normalizeQueueApplication)),
        ).filter(Boolean);
        const returnedApplicationsFromQueues = mergeQueueApplications(
          ...(returnedQueue?.items || []).map(normalizeQueueApplication),
          ...(fdReturnedQueue?.items || []).map(normalizeQueueApplication),
        ).filter(Boolean);
        if (requestId === queueRequestIdRef.current) {
          setMakerCountState((current) => ({
            ...current,
            status: 'ready',
            newApplications: scope === 'new' || scope === 'dashboard'
              ? readVerifiedQueueTotal(newQueue) ?? current.newApplications
              : current.newApplications,
            pendingApplications: scope === 'pending' || scope === 'dashboard'
              ? (readVerifiedQueueTotal(pendingQueue) ?? 0)
                + fdPendingQueues.reduce((total, queue) => total + (readVerifiedQueueTotal(queue) ?? 0), 0)
              : current.pendingApplications,
            returnedApplications: scope === 'returned' || scope === 'dashboard'
              ? (readVerifiedQueueTotal(returnedQueue) ?? 0)
                + (readVerifiedQueueTotal(fdReturnedQueue) ?? 0)
              : current.returnedApplications,
            submittedToCheckerApplications: scope === 'submitted' || scope === 'dashboard'
              ? submittedQueue.length
              : current.submittedToCheckerApplications,
          }));
        }
        const normalizedNewApplications = (newQueue?.items || []).map(normalizeQueueApplication).filter(Boolean);
        const normalizedPendingApplications = pendingApplicationsFromQueues;
        const normalizedReturnedApplications = returnedApplicationsFromQueues;
        const applicationsToEnrich = scope === 'new'
          ? normalizedNewApplications
          : scope === 'pending'
            ? normalizedPendingApplications
            : scope === 'returned'
              ? normalizedReturnedApplications
              : scope === 'submitted'
                ? submittedQueue
                : [
                  ...normalizedNewApplications,
                  ...normalizedPendingApplications,
                  ...normalizedReturnedApplications,
                  ...submittedQueue,
                ];
        const enrichedApplications = await enrichQueueApplications(applicationsToEnrich, requestId);
        if (!enrichedApplications || requestId !== queueRequestIdRef.current) return null;
        const newApplications = scope === 'new' || scope === 'dashboard' ? normalizedNewApplications : [];
        const pendingApplications = scope === 'pending' || scope === 'dashboard' ? normalizedPendingApplications : [];
        const returnedApplications = scope === 'returned' || scope === 'dashboard' ? normalizedReturnedApplications : [];
        const submittedToCheckerApplications = scope === 'submitted' || scope === 'dashboard' ? submittedQueue : [];
        const enrichedByKey = new Map(enrichedApplications.map((application) => [queueApplicationKey(application), application]));
        const applyEnriched = (applications) => applications.map((application) => enrichedByKey.get(queueApplicationKey(application)) || application);
        const nextQueueState = {
          ...EMPTY_QUEUE_STATE,
          status: queueError ? 'error' : 'ready',
          isRefreshing: false,
          newApplications: applyEnriched(newApplications),
          pendingApplications: applyEnriched(pendingApplications),
          returnedApplications: applyEnriched(returnedApplications),
          submittedToCheckerApplications: applyEnriched(submittedToCheckerApplications),
          newTotal: newQueue?.total ?? newApplications.length,
          pendingTotal: (readVerifiedQueueTotal(pendingQueue) ?? 0)
            + fdPendingQueues.reduce((total, queue) => total + (readVerifiedQueueTotal(queue) ?? 0), 0),
          returnedTotal: (readVerifiedQueueTotal(returnedQueue) ?? 0)
            + (readVerifiedQueueTotal(fdReturnedQueue) ?? 0),
          submittedToCheckerTotal: submittedToCheckerApplications.length,
          newPage: newQueue?.page ?? 1,
          newPageSize: newQueue?.pageSize ?? null,
          newTotalPages: newQueue?.totalPages ?? 0,
          pendingPage: pendingQueue?.page ?? 1,
          pendingPageSize: pendingQueue?.pageSize ?? null,
          pendingTotalPages: pendingQueue?.totalPages ?? 0,
          returnedPage: returnedQueue?.page ?? returnedPage,
          returnedPageSize: returnedQueue?.pageSize ?? returnedPageSize,
          returnedTotalPages: Math.max(1, Math.ceil(
            ((readVerifiedQueueTotal(returnedQueue) ?? 0) + (readVerifiedQueueTotal(fdReturnedQueue) ?? 0))
            / returnedPageSize,
          )),
          error: queueError || '',
        };
        setQueueState(nextQueueState);
        queueLoadedKeyRef.current = requestKey;
        return nextQueueState;
      })
      .catch((error) => {
        if (requestId === queueRequestIdRef.current) {
          setQueueState((current) => ({
            ...current,
            status: 'error',
            isRefreshing: false,
            error,
          }));
        }
        return null;
      })
      .finally(() => {
        if (queueRefreshPromiseRef.current === requestPromise) {
          queueRefreshPromiseRef.current = null;
          queueRefreshKeyRef.current = null;
        }
      });

    queueRefreshPromiseRef.current = requestPromise;
    return requestPromise;
  }, [enrichQueueApplications, identityKey, makerQueueScope, roleCode, storedUser]);

  const refreshMakerInitialQueue = useCallback(() => {
    if (roleCode !== 'MAKER') return Promise.resolve(null);
    if (makerInitialQueueLoadedKeyRef.current === identityKey) {
      return Promise.resolve(queueStateRef.current);
    }
    if (makerInitialQueueRefreshPromiseRef.current
      && makerInitialQueueRefreshKeyRef.current === identityKey) {
      return makerInitialQueueRefreshPromiseRef.current;
    }

    const requestIdentityKey = identityKey;
    let requestPromise;
    requestPromise = refreshQueue({ queueScope: 'dashboard' })
      .then((result) => {
        if (makerInitialQueueIdentityRef.current !== requestIdentityKey) return null;
        if (result) makerInitialQueueLoadedKeyRef.current = requestIdentityKey;
        return result;
      })
      .finally(() => {
        if (makerInitialQueueRefreshPromiseRef.current === requestPromise) {
          makerInitialQueueRefreshPromiseRef.current = null;
          makerInitialQueueRefreshKeyRef.current = null;
        }
      });

    makerInitialQueueRefreshKeyRef.current = requestIdentityKey;
    makerInitialQueueRefreshPromiseRef.current = requestPromise;
    return requestPromise;
  }, [identityKey, refreshQueue, roleCode]);

  const refreshCheckerQueue = useCallback((options = {}) => {
    if (roleCode !== 'CHECKER') {
      checkerQueueRequestIdRef.current += 1;
      checkerQueueRefreshPromiseRef.current = null;
      checkerQueueRefreshKeyRef.current = null;
      setCheckerQueueState(EMPTY_CHECKER_QUEUE_STATE);
      return Promise.resolve(null);
    }

    if (checkerQueueRefreshPromiseRef.current && checkerQueueRefreshKeyRef.current === identityKey) {
      return checkerQueueRefreshPromiseRef.current;
    }

    const requestId = ++checkerQueueRequestIdRef.current;
    checkerQueueRefreshKeyRef.current = identityKey;
    const pageSize = Number(options?.pageSize) > 0 ? Number(options.pageSize) : 20;
    setCheckerQueueState((current) => ({
      ...current,
      status: current.status === 'ready' ? 'ready' : 'loading',
      isRefreshing: current.status === 'ready',
      error: '',
    }));

    let requestPromise;
    requestPromise = Promise.allSettled([
      getAllQueuePages('SUBMITTED_TO_CHECKER', pageSize),
      getAllQueuePages('RESUBMITTED_TO_CHECKER', pageSize),
      getAllQueuePages('CHECKER_IN_PROGRESS', pageSize),
      getAllQueuePages('RETURNED_TO_MAKER', pageSize),
      getAllQueuePages('CHECKER_APPROVED', pageSize),
      getAllFinalOperationsQueuePages(pageSize),
      getAllFurtherDisbursementRequestPages(FURTHER_DISBURSEMENT_REQUEST_STATUSES.SUBMITTED, pageSize),
      getAllFurtherDisbursementRequestPages(FURTHER_DISBURSEMENT_REQUEST_STATUSES.CHECKER_IN_PROGRESS, pageSize),
      getAllFurtherDisbursementRequestPages(FURTHER_DISBURSEMENT_REQUEST_STATUSES.RETURNED, pageSize),
      getAllFurtherDisbursementRequestPages(FURTHER_DISBURSEMENT_REQUEST_STATUSES.APPROVED, pageSize),
      operationsWorkflowService.getDashboardCounts(),
    ])
      .then(async ([submittedResult, resubmittedResult, pendingResult, returnedResult, approvedResult, activatedResult, fdSubmittedResult, fdPendingResult, fdReturnedResult, fdApprovedResult, dashboardResult]) => {
        if (requestId !== checkerQueueRequestIdRef.current) return null;
        const queueResults = [submittedResult, resubmittedResult, pendingResult, returnedResult, approvedResult, activatedResult];
        const fdQueueResults = [fdSubmittedResult, fdPendingResult, fdReturnedResult, fdApprovedResult];
        const queueFailure = [...queueResults, ...fdQueueResults].find((result) => result.status === 'rejected');

        const normalizeItems = (result) => result?.status === 'fulfilled'
          ? (result.value.items || []).map(normalizeQueueApplication).filter(Boolean)
          : [];
        const submitted = mergeQueueApplications(
          normalizeItems(submittedResult),
          normalizeItems(resubmittedResult),
          normalizeItems(fdSubmittedResult),
        );
        const pending = mergeQueueApplications(normalizeItems(pendingResult), normalizeItems(fdPendingResult));
        const returned = mergeQueueApplications(normalizeItems(returnedResult), normalizeItems(fdReturnedResult));
        const approved = mergeQueueApplications(
          normalizeItems(approvedResult),
          normalizeItems(activatedResult),
          normalizeItems(fdApprovedResult),
        );
        const enrichedApplications = await enrichQueueApplications(
          [...submitted, ...pending, ...returned, ...approved],
          requestId,
          checkerQueueRequestIdRef,
        );
        if (!enrichedApplications || requestId !== checkerQueueRequestIdRef.current) return null;

        const submittedCount = submitted.length;
        const pendingCount = pending.length;
        const returnedCount = returned.length;
        const submittedApplications = enrichedApplications.slice(0, submittedCount);
        const pendingApplications = enrichedApplications.slice(submittedCount, submittedCount + pendingCount);
        const returnedApplications = enrichedApplications.slice(submittedCount + pendingCount, submittedCount + pendingCount + returnedCount);
        const approvedApplications = enrichedApplications.slice(submittedCount + pendingCount + returnedCount);

        setCheckerQueueState({
          status: queueFailure ? 'error' : 'ready',
          isRefreshing: false,
          newApplications: submittedApplications,
          pendingApplications,
          returnedApplications,
          approvedApplications,
          newTotal: submitted.length,
          pendingTotal: pending.length,
          returnedTotal: returned.length,
          approvedTotal: approved.length,
          error: queueFailure?.reason || '',
        });
        if (dashboardResult.status === 'fulfilled') {
          setDashboardState({ status: 'ready', counts: dashboardResult.value || {}, error: null });
        } else {
          setDashboardState({ status: 'error', counts: null, error: dashboardResult.reason });
        }
        return {
          newApplications: submittedApplications,
          pendingApplications,
          returnedApplications,
          approvedApplications,
        };
      })
      .catch((error) => {
        if (requestId === checkerQueueRequestIdRef.current) {
          setCheckerQueueState((current) => ({
            ...current,
            status: 'error',
            isRefreshing: false,
            error,
          }));
        }
        return null;
      })
      .finally(() => {
        if (checkerQueueRefreshPromiseRef.current === requestPromise) {
          checkerQueueRefreshPromiseRef.current = null;
          checkerQueueRefreshKeyRef.current = null;
        }
      });

    checkerQueueRefreshPromiseRef.current = requestPromise;
    return requestPromise;
  }, [enrichQueueApplications, identityKey, roleCode]);

  const refreshWorkflow = useCallback(() => {
    const customerId = state.application?.agentCustomerId || applicationId;
    if (!customerId) {
      workflowRequestIdRef.current += 1;
      setWorkflowState({ status: 'missing', data: null, error: 'A valid application is required before loading workflow state.' });
      return Promise.resolve(null);
    }

    if (isFurtherDisbursement) {
      if (!requestId || !applicationProductDetailsId) {
        const error = 'A valid further disbursement request context is required.';
        setFurtherDisbursementState({ status: 'error', data: null, error });
        setWorkflowState({ status: 'error', data: null, error });
        return Promise.resolve(null);
      }
      const applicationProductId = state.application?.applicationProductDetailsId;
      if (applicationProductId != null && String(applicationProductId) !== String(applicationProductDetailsId)) {
        const error = 'The request product does not belong to the selected application.';
        setFurtherDisbursementState({ status: 'error', data: null, error });
        setWorkflowState({ status: 'error', data: null, error });
        return Promise.resolve(null);
      }
      const requestLoadId = ++furtherDisbursementRequestRef.current;
      setFurtherDisbursementState({ status: 'loading', data: null, error: '' });
      refreshFurtherDisbursementEligibility();
      return operationsFurtherDisbursementService.getRequestById(requestId)
        .then((response) => {
          if (requestLoadId !== furtherDisbursementRequestRef.current) return null;
          const request = normalizeFurtherDisbursementRequest(response, customerId, applicationProductDetailsId, requestId);
          if (!request) throw new Error('The further disbursement request does not match the selected customer and product.');
          setFurtherDisbursementState({ status: 'ready', data: request, error: '' });
          setWorkflowState({ status: 'ready', data: request, error: '' });
          return request;
        })
        .catch((error) => {
          if (requestLoadId !== furtherDisbursementRequestRef.current) return null;
          const message = errorMessage(error);
          setFurtherDisbursementState({ status: 'error', data: null, error: message });
          setWorkflowState({ status: 'error', data: null, error: message });
          return null;
        });
    }

    const workflowRequestId = ++workflowRequestIdRef.current;
    setWorkflowState({ status: 'loading', data: null, error: '' });
    return operationsWorkflowService.getByCustomer(customerId)
      .then((response) => {
        if (workflowRequestId !== workflowRequestIdRef.current) return null;
        const workflow = normalizeWorkflow(
          response,
          customerId,
          state.application?.applicationProductDetailsId,
        );
        if (!workflow) {
          const error = 'Workflow state does not match the selected customer and product.';
          setWorkflowState({ status: 'error', data: null, error });
          return null;
        }
        setWorkflowState({ status: 'ready', data: workflow, error: '' });
        return workflow;
      })
      .catch((error) => {
        if (workflowRequestId !== workflowRequestIdRef.current) return null;
        setWorkflowState({
          status: 'error',
          data: null,
          error: getWorkflowApiErrorMessage(error, 'Unable to load workflow state.'),
        });
        return null;
      });
  }, [applicationId, applicationProductDetailsId, isFurtherDisbursement, refreshFurtherDisbursementEligibility, requestId, state.application]);

  const loadApplication = useCallback(async () => {
    if (!applicationId) {
      setState({ status: 'missing', application: null, error: 'A valid application must be selected before opening the Maker workflow.' });
      return;
    }

    const requestId = ++requestIdRef.current;
    setState({ status: 'loading', application: null, error: '' });

    try {
      const response = await operationsApplicationService.getApplicationById(applicationId);
      if (requestId !== requestIdRef.current) return;

      const application = normalizeApplication(response, applicationId);
      if (!application || String(application.agentCustomerId) !== String(applicationId)) {
        setState({ status: 'error', application: null, error: 'This application could not be validated for the Maker workflow.' });
        return;
      }

      setState({ status: 'ready', application, error: '' });
    } catch (error) {
      if (requestId !== requestIdRef.current) return;
      setState({ status: 'error', application: null, error: errorMessage(error) });
    }
  }, [applicationId]);

  useEffect(() => {
    loadApplication();
    return () => {
      requestIdRef.current += 1;
    };
  }, [loadApplication]);

  useEffect(() => {
    if (state.status !== 'ready') {
      workflowRequestIdRef.current += 1;
      setFurtherDisbursementState(isFurtherDisbursement
        ? { status: 'idle', data: null, error: '' }
        : { status: 'idle', data: null, error: '' });
      setWorkflowState({ status: state.status === 'missing' ? 'missing' : 'idle', data: null, error: '' });
      return undefined;
    }

    refreshWorkflow();
    return () => {
      workflowRequestIdRef.current += 1;
    };
  }, [isFurtherDisbursement, refreshWorkflow, state.status]);

  useEffect(() => {
    const identityChanged = identityLifecycleKeyRef.current !== identityKey;
    identityLifecycleKeyRef.current = identityKey;
    if (!identityChanged) {
      if (!roleCode) return undefined;
      refreshProfile();
      if (roleCode === 'CHECKER') refreshCheckerQueue();
      return undefined;
    }

    profileRequestIdRef.current += 1;
    queueRequestIdRef.current += 1;
    foreclosureQueueRequestIdRef.current += 1;
    checkerQueueRequestIdRef.current += 1;
    profileRefreshPromiseRef.current = null;
    profileRefreshKeyRef.current = null;
    setProfileState({ status: 'idle', profile: null, error: null });
    customerDetailsCacheRef.current.clear();
    customerDetailsRequestsRef.current.clear();
    queueStateRef.current = EMPTY_QUEUE_STATE;
    makerInitialQueueRefreshPromiseRef.current = null;
    makerInitialQueueRefreshKeyRef.current = null;
    makerInitialQueueLoadedKeyRef.current = null;
    foreclosureApplicationsRef.current = [];
    foreclosureRequestCacheRevisionRef.current += 1;
    foreclosureRequestCacheRef.current.clear();
    foreclosureRequestPromisesRef.current.clear();
    foreclosureIdentityCacheRef.current.clear();
    foreclosureIdentityRequestsRef.current.clear();
    foreclosureDisbursementCacheRef.current.clear();
    foreclosureDisbursementRequestsRef.current.clear();
    profileRef.current = null;
    queueLoadedKeyRef.current = null;
    queueRefreshPromiseRef.current = null;
    queueRefreshKeyRef.current = null;
    foreclosureQueueLoadedKeyRef.current = null;
    foreclosureQueueRefreshPromiseRef.current = null;
    foreclosureQueueRefreshKeyRef.current = null;
    checkerForeclosureLoadedKeyRef.current = null;
    checkerForeclosureRefreshPromiseRef.current = null;
    checkerForeclosureRefreshKeyRef.current = null;
    setMakerCountState(EMPTY_MAKER_COUNT_STATE);
    setForeclosureQueueState(roleCode === 'MAKER' ? { ...EMPTY_FORECLOSURE_QUEUE_STATE, status: 'loading' } : EMPTY_FORECLOSURE_QUEUE_STATE);
    setQueueState(roleCode === 'MAKER' ? { ...EMPTY_QUEUE_STATE, status: 'loading' } : EMPTY_QUEUE_STATE);
    setCheckerQueueState(roleCode === 'CHECKER' ? { ...EMPTY_CHECKER_QUEUE_STATE, status: 'loading' } : EMPTY_CHECKER_QUEUE_STATE);
    setCheckerForeclosureState(roleCode === 'CHECKER' ? { ...EMPTY_CHECKER_FORECLOSURE_STATE, status: 'loading' } : EMPTY_CHECKER_FORECLOSURE_STATE);
    setDashboardState(roleCode === 'MAKER' || roleCode === 'CHECKER'
      ? { ...EMPTY_DASHBOARD_STATE, status: 'loading' }
      : EMPTY_DASHBOARD_STATE);

    if (!roleCode) {
      profileRequestIdRef.current += 1;
      queueRequestIdRef.current += 1;
      foreclosureQueueRequestIdRef.current += 1;
      checkerQueueRequestIdRef.current += 1;
      return undefined;
    }
    refreshProfile();
    if (roleCode === 'CHECKER') refreshCheckerQueue();
  }, [identityRevision, identityKey, roleCode, refreshCheckerQueue, refreshProfile]);

  useEffect(() => {
    refreshForeclosureQueue();
  }, [refreshForeclosureQueue]);

  // Checker foreclosure counts load once with the authenticated session. The
  // navigation listener below is reserved for focus/visibility and workflow
  // events, so ordinary sidebar navigation does not force queue reloads.
  useEffect(() => {
    if (roleCode === 'CHECKER') refreshCheckerForeclosureQueue();
  }, [refreshCheckerForeclosureQueue, roleCode]);

  useEffect(() => {
    const refreshAuthoritativeQueues = () => {
      if (document.visibilityState !== 'visible') return;
      if (roleCode === 'MAKER') {
        invalidateForeclosureRequestCache();
        refreshForeclosureQueue({ force: true });
      }
      if (roleCode === 'CHECKER') {
        invalidateForeclosureRequestCache();
        refreshCheckerQueue({ force: true });
        refreshCheckerForeclosureQueue({ force: true });
      }
    };
    window.addEventListener('focus', refreshAuthoritativeQueues);
    document.addEventListener('visibilitychange', refreshAuthoritativeQueues);
    window.addEventListener('foreclosure-workflow-changed', refreshAuthoritativeQueues);
    return () => {
      window.removeEventListener('focus', refreshAuthoritativeQueues);
      document.removeEventListener('visibilitychange', refreshAuthoritativeQueues);
      window.removeEventListener('foreclosure-workflow-changed', refreshAuthoritativeQueues);
    };
  }, [invalidateForeclosureRequestCache, refreshCheckerForeclosureQueue, refreshCheckerQueue, refreshForeclosureQueue, roleCode]);

  useEffect(() => {
    if (roleCode !== 'MAKER') return;
    if (makerInitialQueueLoadedKeyRef.current === identityKey) {
      if (makerQueueScope !== 'none') refreshQueue();
      return;
    }
    refreshMakerInitialQueue();
  }, [identityKey, makerQueueScope, refreshMakerInitialQueue, refreshQueue, roleCode]);

  useEffect(() => () => {
    profileRequestIdRef.current += 1;
    queueRequestIdRef.current += 1;
    foreclosureQueueRequestIdRef.current += 1;
    checkerQueueRequestIdRef.current += 1;
    workflowRequestIdRef.current += 1;
    furtherDisbursementEligibilityRef.current += 1;
    profileRefreshPromiseRef.current = null;
    queueRefreshPromiseRef.current = null;
    profileRefreshKeyRef.current = null;
    queueRefreshKeyRef.current = null;
    queueLoadedKeyRef.current = null;
    makerInitialQueueRefreshPromiseRef.current = null;
    makerInitialQueueRefreshKeyRef.current = null;
    makerInitialQueueLoadedKeyRef.current = null;
    foreclosureQueueRefreshPromiseRef.current = null;
    foreclosureQueueRefreshKeyRef.current = null;
    foreclosureQueueLoadedKeyRef.current = null;
    foreclosureApplicationsRef.current = [];
    foreclosureRequestCacheRevisionRef.current += 1;
    foreclosureRequestCacheRef.current.clear();
    foreclosureRequestPromisesRef.current.clear();
    foreclosureIdentityCacheRef.current.clear();
    foreclosureIdentityRequestsRef.current.clear();
    foreclosureDisbursementCacheRef.current.clear();
    foreclosureDisbursementRequestsRef.current.clear();
    checkerForeclosureRefreshPromiseRef.current = null;
    checkerForeclosureRefreshKeyRef.current = null;
    checkerForeclosureLoadedKeyRef.current = null;
    checkerQueueRefreshPromiseRef.current = null;
    checkerQueueRefreshKeyRef.current = null;
  }, []);

  const value = useMemo(() => ({
    roleCode,
    applicationId,
    applicationProductDetailsId,
    mode,
    requestId,
    isFurtherDisbursement,
    application: state.application,
    status: state.status,
    error: state.error,
    retry: loadApplication,
    profile: profileState.profile,
    profileLoading: profileState.status === 'loading' || profileState.status === 'idle',
    profileError: profileState.error,
    reloadProfile: refreshProfile,
    queueStatus: queueState.status,
    queueRefreshing: Boolean(queueState.isRefreshing),
    queueError: queueState.error,
    newApplications: queueState.newApplications,
    pendingApplications: queueState.pendingApplications,
    returnedApplications: queueState.returnedApplications,
    submittedToCheckerApplications: queueState.submittedToCheckerApplications,
    foreclosureApplications: foreclosureQueueState.applications,
    foreclosureQueueStatus: foreclosureQueueState.status,
    foreclosureQueueRefreshing: Boolean(foreclosureQueueState.isRefreshing),
    foreclosureQueueError: foreclosureQueueState.error,
    foreclosureApplicationCount: foreclosureQueueState.status === 'ready' ? foreclosureQueueState.applications.length : null,
    refreshForeclosureQueue,
    getForeclosureRequestRows,
    resolveForeclosureIdentity,
    getForeclosureDisbursementDate,
    makerCountStatus: makerCountState.status,
    makerCounts: {
      newApplications: makerCountState.newApplications,
      pendingApplications: makerCountState.pendingApplications,
      submittedToCheckerApplications: makerCountState.submittedToCheckerApplications,
      returnedApplications: makerCountState.returnedApplications,
    },
    newApplicationCount: makerCountState.newApplications,
    pendingApplicationCount: makerCountState.pendingApplications,
    returnedApplicationCount: makerCountState.returnedApplications,
    submittedToCheckerApplicationCount: makerCountState.submittedToCheckerApplications,
    newQueueMetadata: {
      page: queueState.newPage,
      pageSize: queueState.newPageSize,
      total: queueState.newTotal,
      totalPages: queueState.newTotalPages,
    },
    pendingQueueMetadata: {
      page: queueState.pendingPage,
      pageSize: queueState.pendingPageSize,
      total: queueState.pendingTotal,
      totalPages: queueState.pendingTotalPages,
    },
    returnedQueueMetadata: {
      page: queueState.returnedPage,
      pageSize: queueState.returnedPageSize,
      total: queueState.returnedTotal,
      totalPages: queueState.returnedTotalPages,
    },
    returnedPage: queueState.returnedPage,
    returnedPageSize: queueState.returnedPageSize,
    returnedTotalPages: queueState.returnedTotalPages,
    checkerQueueStatus: checkerQueueState.status,
    checkerQueueRefreshing: Boolean(checkerQueueState.isRefreshing),
    checkerQueueError: checkerQueueState.error,
    checkerNewApplications: checkerQueueState.newApplications,
    checkerPendingApplications: checkerQueueState.pendingApplications,
    checkerReturnedApplications: checkerQueueState.returnedApplications,
    checkerApprovedApplications: checkerQueueState.approvedApplications,
    checkerNewApplicationCount: checkerQueueState.status === 'ready' ? checkerQueueState.newTotal : null,
    checkerPendingApplicationCount: checkerQueueState.status === 'ready' ? checkerQueueState.pendingTotal : null,
    checkerReturnedApplicationCount: checkerQueueState.status === 'ready' ? checkerQueueState.returnedTotal : null,
    checkerApprovedApplicationCount: checkerQueueState.status === 'ready' ? checkerQueueState.approvedTotal : null,
    refreshCheckerQueue,
    checkerForeclosureQueueStatus: checkerForeclosureState.status,
    checkerForeclosureQueueRefreshing: Boolean(checkerForeclosureState.isRefreshing),
    checkerForeclosureApplicationCount: checkerForeclosureState.status === 'ready' ? checkerForeclosureState.pendingCount : null,
    refreshCheckerForeclosureQueue,
    dashboardCounts: dashboardState.counts,
    dashboardStatus: dashboardState.status,
    dashboardError: dashboardState.error,
    workflow: workflowState.data,
    workflowStatus: workflowState.status,
    workflowError: workflowState.error,
    workflowLoading: workflowState.status === 'idle' || workflowState.status === 'loading',
    furtherDisbursementRequest: furtherDisbursementState.data,
    furtherDisbursementStatus: furtherDisbursementState.status,
    furtherDisbursementError: furtherDisbursementState.error,
    furtherDisbursementEligibility: furtherDisbursementEligibilityState.data,
    furtherDisbursementEligibilityStatus: furtherDisbursementEligibilityState.status,
    furtherDisbursementEligibilityError: furtherDisbursementEligibilityState.error,
    requestPermissions: {
      makerCanEditRequest: Boolean(furtherDisbursementState.data?.makerCanEditRequest),
      checkerCanEditRequest: Boolean(furtherDisbursementState.data?.checkerCanEditRequest),
    },
    workflowStatusCode: workflowState.data?.workflowStatusCode || null,
    operationsStatus: workflowState.data?.operationsStatus || null,
    makerCanEdit: isFurtherDisbursement
      ? roleCode === 'MAKER'
        && furtherDisbursementState.status === 'ready'
        && furtherDisbursementOtcMutationAllowed
        && Boolean(furtherDisbursementState.data?.makerCanEditRequest)
        && [FURTHER_DISBURSEMENT_REQUEST_STATUSES.DRAFT, FURTHER_DISBURSEMENT_REQUEST_STATUSES.PREVIEWED, FURTHER_DISBURSEMENT_REQUEST_STATUSES.RETURNED].includes(String(furtherDisbursementState.data?.requestStatus || '').toUpperCase())
      : roleCode === 'MAKER'
        && workflowState.status === 'ready'
        && MAKER_EDITABLE_STATUSES.has(String(workflowState.data?.operationsStatus || '').trim().toUpperCase()),
    checkerCanEdit: isFurtherDisbursement
      ? roleCode === 'CHECKER'
        && furtherDisbursementState.status === 'ready'
        && Boolean(furtherDisbursementState.data?.checkerCanEditRequest)
        && String(furtherDisbursementState.data?.requestStatus || '').toUpperCase() === FURTHER_DISBURSEMENT_REQUEST_STATUSES.CHECKER_IN_PROGRESS
      : roleCode === 'CHECKER'
        && workflowState.status === 'ready'
        && String(workflowState.data?.workflowStatusCode || '').trim().toUpperCase() === 'CHECKER_IN_PROGRESS'
        && isAssignedToChecker(workflowState.data, profileState.profile, storedUser),
    refreshWorkflow,
    refreshFurtherDisbursementEligibility,
    furtherDisbursementOtcMutationAllowed,
    refreshQueue,
  }), [applicationId, applicationProductDetailsId, checkerForeclosureState, checkerQueueState, dashboardState, foreclosureQueueState, furtherDisbursementEligibilityState, furtherDisbursementOtcMutationAllowed, furtherDisbursementState, getForeclosureDisbursementDate, getForeclosureRequestRows, isFurtherDisbursement, loadApplication, makerCountState, mode, profileState, queueState, refreshCheckerForeclosureQueue, refreshCheckerQueue, refreshForeclosureQueue, refreshFurtherDisbursementEligibility, refreshProfile, refreshQueue, refreshWorkflow, requestId, resolveForeclosureIdentity, roleCode, state, workflowState]);

  return (
    <OperationsApplicationContext.Provider value={value}>
      {children}
    </OperationsApplicationContext.Provider>
  );
}

export function useOperationsApplication() {
  const context = useContext(OperationsApplicationContext);
  if (!context) throw new Error('useOperationsApplication must be used within OperationsApplicationProvider');
  return context;
}
