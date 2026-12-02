export const DASHBOARD_PAGE_SIZE = 10;

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null) return record[key];
  }
  return null;
}

function readWorkflow(record) {
  return record?.workflow || record?.Workflow || {};
}

function toSearchText(value) {
  return value === undefined || value === null ? '' : String(value).trim().toLowerCase();
}

export function getCustomerCode(application) {
  return readValue(application, 'customerCode', 'CustomerCode');
}

export function getOfficialApplicationNumber(application) {
  return readValue(application, 'appId', 'AppId');
}

export function getLoanAccountNumber(application) {
  return readValue(application, 'loanAccountNumber', 'LoanAccountNumber');
}

export function getLoanProductName(application) {
  return readValue(application, 'loanProductName', 'LoanProductName');
}

export function getSanctionedLoanAmount(application) {
  return readValue(application, 'sanctionedLoanAmount', 'SanctionedLoanAmount');
}

export function getWorkflowStatusName(application) {
  const workflow = readWorkflow(application);
  return readValue(application, 'workflowStatusName', 'WorkflowStatusName')
    || readValue(workflow, 'workflowStatusName', 'WorkflowStatusName');
}

export function getReceivedDate(application) {
  const workflow = readWorkflow(application);
  return readValue(workflow, 'operationsReceivedAt', 'OperationsReceivedAt');
}

export function getStatusChangedDate(application) {
  return readValue(application, 'statusChangedAt', 'StatusChangedAt');
}

export function getQueueApplicationId(application) {
  return readValue(application, 'agentCustomerId', 'AgentCustomerId');
}

export function getDashboardMetrics(newApplications = [], pendingApplications = [], makerCounts = null) {
  const readCount = (keys, fallback) => {
    const keyList = Array.isArray(keys) ? keys : [keys];
    const value = keyList
      .map((key) => makerCounts?.[key] ?? makerCounts?.[key[0].toUpperCase() + key.slice(1)])
      .find((candidate) => candidate !== undefined && candidate !== null);
    if (value === undefined || value === null) return fallback;
    const numeric = Number(value);
    return Number.isFinite(numeric) && numeric >= 0 ? numeric : fallback;
  };
  const hasMakerCounts = makerCounts !== null && makerCounts !== undefined;
  const newCount = readCount('newApplications', hasMakerCounts ? null : newApplications.length);
  const pendingCount = readCount(['pendingApplications', 'pendingMaker'], hasMakerCounts ? null : pendingApplications.length);
  const submittedCount = readCount(['submittedToCheckerApplications', 'submittedToChecker'], null);
  const returnedCount = readCount(['returnedApplications', 'returnedToMaker'], null);
  const activeCount = [newCount, pendingCount, returnedCount]
    .filter((value) => value !== null)
    .reduce((total, value) => total + value, 0);

  const metrics = {
    newCount,
    pendingCount,
    activeCount,
    newPercentage: activeCount > 0 && newCount !== null ? (newCount / activeCount) * 100 : 0,
    pendingPercentage: activeCount > 0 && pendingCount !== null ? (pendingCount / activeCount) * 100 : 0,
  };
  if (makerCounts) {
    metrics.submittedCount = submittedCount;
    metrics.returnedCount = returnedCount;
  }
  return metrics;
}

export function combineDashboardApplications(newApplications = [], pendingApplications = []) {
  return [
    ...newApplications.map((application) => ({ ...application, queueType: 'New' })),
    ...pendingApplications.map((application) => ({ ...application, queueType: 'Pending' })),
  ];
}

function dateTimestamp(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function sortRecentApplications(applications = []) {
  return [...applications].sort((left, right) => {
    const rightDate = dateTimestamp(getStatusChangedDate(right));
    const leftDate = dateTimestamp(getStatusChangedDate(left));
    if (rightDate === null && leftDate === null) return 0;
    if (rightDate === null) return -1;
    if (leftDate === null) return 1;
    return rightDate - leftDate;
  });
}

export function matchesDashboardApplication(application, searchTerm, statusFilter) {
  const matchesStatus = statusFilter === 'all' || application.queueType === statusFilter;
  if (!matchesStatus) return false;

  const term = toSearchText(searchTerm);
  if (!term) return true;

  return [
    application.fullName,
    getCustomerCode(application),
    getOfficialApplicationNumber(application),
    getLoanAccountNumber(application),
    getLoanProductName(application),
  ].some((value) => toSearchText(value).includes(term));
}

export function formatDashboardDate(value) {
  const timestamp = dateTimestamp(value);
  if (timestamp === null) return '—';

  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(timestamp));
}

export function formatDashboardAmount(value) {
  if (value === undefined || value === null || String(value).trim() === '') return '—';
  const numericValue = typeof value === 'string' ? Number(value.replace(/,/g, '').trim()) : Number(value);
  if (!Number.isFinite(numericValue)) return '—';

  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(numericValue);
}

export function getDashboardErrorMessage(error) {
  return error?.response?.data?.message
    || error?.response?.data?.title
    || error?.message
    || 'Unable to load the Maker application queues.';
}
