const BASE = '/operations';

export const ROUTES = {
  ROOT: BASE,
  MAKER_DASHBOARD: `${BASE}/maker-dashboard`,
  MAKER_NEW_APPLICATIONS: `${BASE}/maker/new-applications`,
  MAKER_PENDING_APPLICATIONS: `${BASE}/maker/pending-applications`,
  MAKER_SUBMITTED_TO_CHECKER: `${BASE}/maker/submitted-to-checker`,
  MAKER_RETURNED_APPLICATIONS: `${BASE}/maker/returned-applications`,
  MAKER_FORECLOSURE: `${BASE}/maker/foreclosure`,
  MAKER_FORECLOSURE_CALCULATION: `${BASE}/maker/foreclosure/calculation`,
  MAKER_LOAN_BASIC_DETAILS: `${BASE}/maker/loan-basic-details`,
  MAKER_LOD_DETAILS: `${BASE}/maker/lod-details`,
  MAKER_FEES: `${BASE}/maker/fees`,
  MAKER_REPAYMENT_SCHEDULE: `${BASE}/maker/repayment-schedule`,
  MAKER_COVENANTS: `${BASE}/maker/covenants`,
  MAKER_MANDATE_DETAILS: `${BASE}/maker/mandate-details`,
  MAKER_CHEQUE_DETAILS: `${BASE}/maker/cheque-details`,
  CHECKER_DASHBOARD: `${BASE}/checker-dashboard`,
  CHECKER_NEW_APPLICATIONS: `${BASE}/checker/new-applications`,
  CHECKER_PENDING_APPLICATIONS: `${BASE}/checker/pending-applications`,
  CHECKER_RETURNED_APPLICATIONS: `${BASE}/checker/returned-applications`,
  CHECKER_APPROVED_APPLICATIONS: `${BASE}/checker/approved-applications`,
  CHECKER_FORECLOSURE: `${BASE}/checker/foreclosure`,
  CHECKER_LOAN_BASIC_DETAILS: `${BASE}/checker/loan-basic-details`,
  CHECKER_LOD_DETAILS: `${BASE}/checker/lod-details`,
  CHECKER_FEES: `${BASE}/checker/fees`,
  CHECKER_REPAYMENT_SCHEDULE: `${BASE}/checker/repayment-schedule`,
  CHECKER_COVENANTS: `${BASE}/checker/covenants`,
  CHECKER_MANDATE_DETAILS: `${BASE}/checker/mandate-details`,
  CHECKER_CHEQUE_DETAILS: `${BASE}/checker/cheque-details`,
  PROFILE: `${BASE}/profile`,
};

const CHECKER_WORKFLOW_ROUTE_BY_MAKER_ROUTE = Object.freeze({
  [ROUTES.MAKER_DASHBOARD]: ROUTES.CHECKER_DASHBOARD,
  [ROUTES.MAKER_LOAN_BASIC_DETAILS]: ROUTES.CHECKER_LOAN_BASIC_DETAILS,
  [ROUTES.MAKER_LOD_DETAILS]: ROUTES.CHECKER_LOD_DETAILS,
  [ROUTES.MAKER_FEES]: ROUTES.CHECKER_FEES,
  [ROUTES.MAKER_REPAYMENT_SCHEDULE]: ROUTES.CHECKER_REPAYMENT_SCHEDULE,
  [ROUTES.MAKER_COVENANTS]: ROUTES.CHECKER_COVENANTS,
  [ROUTES.MAKER_MANDATE_DETAILS]: ROUTES.CHECKER_MANDATE_DETAILS,
  [ROUTES.MAKER_CHEQUE_DETAILS]: ROUTES.CHECKER_CHEQUE_DETAILS,
});

export function getOperationsWorkflowRoute(route, roleCode) {
  return String(roleCode || '').trim().toUpperCase() === 'CHECKER'
    ? CHECKER_WORKFLOW_ROUTE_BY_MAKER_ROUTE[route] || route
    : route;
}

export const buildRoute = {
  dashboard: () => ROUTES.ROOT,
  makerDashboard: () => ROUTES.MAKER_DASHBOARD,
  makerNewApplications: () => ROUTES.MAKER_NEW_APPLICATIONS,
  makerPendingApplications: () => ROUTES.MAKER_PENDING_APPLICATIONS,
  makerReturnedApplications: () => ROUTES.MAKER_RETURNED_APPLICATIONS,
  makerForeclosure: () => ROUTES.MAKER_FORECLOSURE,
  makerForeclosureCalculation: () => ROUTES.MAKER_FORECLOSURE_CALCULATION,
  makerLoanBasicDetails: () => ROUTES.MAKER_LOAN_BASIC_DETAILS,
  makerLodDetails: () => ROUTES.MAKER_LOD_DETAILS,
  makerFees: () => ROUTES.MAKER_FEES,
  makerRepaymentSchedule: () => ROUTES.MAKER_REPAYMENT_SCHEDULE,
  makerCovenants: () => ROUTES.MAKER_COVENANTS,
  makerMandateDetails: () => ROUTES.MAKER_MANDATE_DETAILS,
  makerChequeDetails: () => ROUTES.MAKER_CHEQUE_DETAILS,
  checkerDashboard: () => ROUTES.CHECKER_DASHBOARD,
  checkerNewApplications: () => ROUTES.CHECKER_NEW_APPLICATIONS,
  checkerPendingApplications: () => ROUTES.CHECKER_PENDING_APPLICATIONS,
  checkerReturnedApplications: () => ROUTES.CHECKER_RETURNED_APPLICATIONS,
  checkerApprovedApplications: () => ROUTES.CHECKER_APPROVED_APPLICATIONS,
  checkerForeclosure: () => ROUTES.CHECKER_FORECLOSURE,
  checkerLoanBasicDetails: () => ROUTES.CHECKER_LOAN_BASIC_DETAILS,
  checkerLodDetails: () => ROUTES.CHECKER_LOD_DETAILS,
  checkerFees: () => ROUTES.CHECKER_FEES,
  checkerRepaymentSchedule: () => ROUTES.CHECKER_REPAYMENT_SCHEDULE,
  checkerCovenants: () => ROUTES.CHECKER_COVENANTS,
  checkerMandateDetails: () => ROUTES.CHECKER_MANDATE_DETAILS,
  checkerChequeDetails: () => ROUTES.CHECKER_CHEQUE_DETAILS,
  profile: () => ROUTES.PROFILE,
};

export function buildApplicationRoute(route, applicationId) {
  return buildOperationsRoute(route, { applicationId });
}

export function buildOperationsRoute(route, context = {}) {
  const entries = [
    ['applicationId', context.applicationId],
    ['applicationProductDetailsId', context.applicationProductDetailsId],
    ['mode', context.mode],
    ['requestId', context.requestId],
  ].filter(([, value]) => value !== undefined && value !== null && String(value).trim() !== '');

  if (!entries.length) return route;
  const query = entries
    .map(([key, value]) => `${key}=${encodeURIComponent(String(value))}`)
    .join('&');
  return `${route}?${query}`;
}
