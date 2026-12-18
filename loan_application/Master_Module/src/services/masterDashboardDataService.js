import { getAccessToken } from '../../../Core/src/auth/tokenStore';

export const MASTER_DASHBOARD_DATA_CHANGED_EVENT = 'master-dashboard-data-changed';

let cachedSnapshot = null;
let inFlightRequest = null;
let invalidationVersion = 0;

const getSessionKey = () => getAccessToken() || null;

/**
 * Shares one dashboard request within the authenticated session and keeps the
 * last complete result in memory while the user navigates through the app.
 * Partial results are deliberately not cached so failed endpoints are retried.
 */
export const loadMasterDashboardSnapshot = async (loader, { force = false } = {}) => {
  const sessionKey = getSessionKey();
  if (!sessionKey) return loader();

  if (!force && cachedSnapshot?.sessionKey === sessionKey) {
    return cachedSnapshot.results;
  }

  if (
    inFlightRequest?.sessionKey === sessionKey &&
    (!force || inFlightRequest.invalidationVersion === invalidationVersion)
  ) {
    return inFlightRequest.promise;
  }

  const requestVersion = invalidationVersion;
  const promise = Promise.resolve()
    .then(loader)
    .then((results) => {
      const isComplete = Array.isArray(results)
        && results.every((result) => result?.status === 'fulfilled');
      if (isComplete && requestVersion === invalidationVersion) {
        cachedSnapshot = { sessionKey, results };
      }
      return results;
    })
    .finally(() => {
      if (inFlightRequest?.promise === promise) {
        inFlightRequest = null;
      }
    });

  inFlightRequest = { sessionKey, invalidationVersion: requestVersion, promise };
  return promise;
};

export const invalidateMasterDashboardData = () => {
  invalidationVersion += 1;
  cachedSnapshot = null;

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MASTER_DASHBOARD_DATA_CHANGED_EVENT));
  }
};
