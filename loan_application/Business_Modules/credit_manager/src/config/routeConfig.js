/**
 * routeConfig.js
 * --------------------
 * Route path constants for the Credit Manager module.
 * Paths are relative to the router basename `/credit`.
 */

export const ROUTES = {
  DASHBOARD: '/dashboard',
  RECEIVED: '/received',
  PENDING: '/pending',
  ESCALATED: '/escalated',
  WAITING: '/waiting',
  APPROVED: '/approved',
  REJECTED: '/rejected',
  REPORTS: '/reports',
  APPLICATION_REVIEW: '/applications/:customerId',
  PROFILE: '/profile',
  LOGOUT: '/logout',
};

export function buildApplicationReviewRoute(customerId, applicationProductDetailsId = '') {
  const route = ROUTES.APPLICATION_REVIEW.replace(':customerId', encodeURIComponent(customerId));
  const normalizedProductId = String(applicationProductDetailsId ?? '').trim();
  return normalizedProductId
    ? `${route}?applicationProductDetailsId=${encodeURIComponent(normalizedProductId)}`
    : route;
}
