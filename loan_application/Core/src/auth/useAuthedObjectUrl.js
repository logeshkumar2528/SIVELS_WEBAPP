import { useEffect, useState } from 'react';
import { apiFetch } from '../api/apiFetch';
import { API_BASE_URL, isApiUrl, resolveApiUrl } from '../api/apiConfig';
import { getStoredRoleCode, getStoredUser } from './session';
import { PERMISSIONS_CHANGED_EVENT } from './permissions';

const MAX_CONCURRENT_IMAGE_REQUESTS = 3;
const ERROR_RETRY_COOLDOWN_MS = 5_000;
const RATE_LIMIT_COOLDOWN_MS = 30_000;
const MAX_TRANSIENT_RETRIES = 1;
const CACHE_IDLE_RELEASE_MS = 5 * 60 * 1_000;
const OBJECT_URL_CACHE_CLEARED_EVENT = 'sivels:authed-object-url-cache-cleared';

const objectUrlCache = new Map();
const requestQueue = [];
let activeRequestCount = 0;
let currentSessionScope = null;
let listenersAttached = false;

// Bundled assets are relative paths, so only absolute URLs under the API base are fetched with the token.
export function needsAuthedFetch(url) {
  if (!url || typeof url !== 'string' || !API_BASE_URL || !isApiUrl(url)) return false;
  if (!/^https?:\/\//i.test(url) && !url.startsWith(API_BASE_URL)) return false;
  return resolveApiUrl(url).startsWith(`${API_BASE_URL}/`);
}

function sessionScope() {
  const user = getStoredUser();
  return [
    getStoredRoleCode(),
    user?.operationsUserId ?? user?.OperationsUserId ?? user?.legacyId ?? user?.LegacyId ?? '',
    user?.staffId ?? user?.StaffId ?? user?.employeeCode ?? user?.EmployeeCode ?? '',
    user?.rmId ?? user?.RMId ?? user?.RmId ?? user?.rmid ?? '',
    user?.agentId ?? user?.AgentId ?? user?.AgentID ?? user?.agentID ?? '',
  ].map((value) => String(value ?? '').trim()).join(':');
}

function revokeEntry(entry) {
  if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
  if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
  entry.releaseTimer = null;
  entry.objectUrl = null;
}

export function clearAuthedObjectUrlCache({ notify = true } = {}) {
  objectUrlCache.forEach((entry) => {
    entry.cancelled = true;
    entry.controller?.abort();
    completeEntry(entry);
    entry.evictWhenUnused = true;
    if (entry.consumers === 0) revokeEntry(entry);
  });
  objectUrlCache.clear();
  requestQueue.length = 0;
  if (notify && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OBJECT_URL_CACHE_CLEARED_EVENT));
  }
}

function attachCacheListeners() {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;
  window.addEventListener(PERMISSIONS_CHANGED_EVENT, clearAuthedObjectUrlCache);
  window.addEventListener('storage', (event) => {
    if (
      event.key === null
      || event.key === 'sivels_currentUser'
      || event.key === 'sivels_logout_event'
      || event.key?.startsWith('sivels_session_')
    ) clearAuthedObjectUrlCache();
  });
}

function syncSessionScope(scope) {
  if (currentSessionScope !== null && currentSessionScope !== scope) clearAuthedObjectUrlCache({ notify: false });
  currentSessionScope = scope;
}

function scheduleRelease(cacheKey, entry) {
  if (entry.releaseTimer) clearTimeout(entry.releaseTimer);
  if (entry.consumers > 0) return;
  if (entry.evictWhenUnused || objectUrlCache.get(cacheKey) !== entry) {
    revokeEntry(entry);
    return;
  }
  entry.releaseTimer = setTimeout(() => {
    if (entry.consumers > 0) return;
    if (objectUrlCache.get(cacheKey) !== entry) return;
    revokeEntry(entry);
    objectUrlCache.delete(cacheKey);
  }, CACHE_IDLE_RELEASE_MS);
}

function completeEntry(entry) {
  const resolve = entry.resolve;
  entry.resolve = null;
  entry.reject = null;
  resolve?.(entry);
}

function pumpRequests() {
  while (activeRequestCount < MAX_CONCURRENT_IMAGE_REQUESTS && requestQueue.length) {
    const entry = requestQueue.shift();
    if (!entry || entry.cancelled) continue;
    activeRequestCount += 1;
    entry.status = 'loading';
    entry.controller = new AbortController();
    fetchImage(entry)
      .then((objectUrl) => {
        if (entry.cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }
        entry.objectUrl = objectUrl;
        entry.status = 'ready';
        entry.retryAt = 0;
        entry.retryCount = 0;
        entry.errorStatus = null;
      })
      .catch((error) => {
        if (entry.cancelled) return;
        entry.status = 'error';
        entry.errorStatus = error?.status ?? null;
        const transient = error?.status == null || error.status === 429 || error.status >= 500;
        if (transient && entry.retryCount < MAX_TRANSIENT_RETRIES) {
          entry.retryCount += 1;
          entry.retryAt = Date.now() + (
            error?.status === 429 ? RATE_LIMIT_COOLDOWN_MS : ERROR_RETRY_COOLDOWN_MS
          );
        } else {
          entry.retryAt = 0;
        }
      })
      .finally(() => {
        activeRequestCount -= 1;
        completeEntry(entry);
        scheduleRelease(entry.cacheKey, entry);
        pumpRequests();
      });
  }
}

async function fetchImage(entry) {
  const response = await apiFetch(entry.url, { signal: entry.controller.signal });
  if (!response.ok) {
    const error = new Error(`Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return URL.createObjectURL(await response.blob());
}

function loadEntry(entry) {
  if (entry.status === 'ready') return Promise.resolve(entry);
  if (entry.status === 'queued' || entry.status === 'loading') return entry.promise;
  if (entry.status === 'error' && entry.retryAt > Date.now()) return Promise.resolve(entry);

  entry.status = 'queued';
  entry.cancelled = false;
  entry.promise = new Promise((resolve) => {
    entry.resolve = resolve;
    requestQueue.push(entry);
    pumpRequests();
  });
  return entry.promise;
}

function getCacheEntry(cacheKey, url) {
  let entry = objectUrlCache.get(cacheKey);
  if (!entry) {
    entry = {
      cacheKey,
      url,
      status: 'idle',
      objectUrl: null,
      consumers: 0,
      retryAt: 0,
      retryCount: 0,
      errorStatus: null,
      evictWhenUnused: false,
      releaseTimer: null,
      controller: null,
      promise: null,
      resolve: null,
      reject: null,
      cancelled: false,
    };
    objectUrlCache.set(cacheKey, entry);
  }
  return entry;
}

/**
 * Resolves an authenticated API resource to a cached object URL. Protected-resource
 * failures return null so callers retain their initials/error fallback; the protected
 * URL is never handed to an unauthenticated element.
 */
export function useAuthedObjectUrl(url) {
  return useAuthedObjectUrlState(url).value;
}

/**
 * Resolves a protected API image while exposing its lifecycle state to wrappers
 * that need to distinguish loading from an authenticated fetch failure.
 */
export function useAuthedObjectUrlState(url) {
  const needsFetch = needsAuthedFetch(url);
  const scope = needsFetch ? sessionScope() : '';
  const cacheKey = needsFetch ? `${scope}:${url}` : '';
  const [resolved, setResolved] = useState({ key: null, value: null, status: 'idle' });
  const [cacheGeneration, setCacheGeneration] = useState(0);

  attachCacheListeners();
  if (needsFetch) syncSessionScope(scope);

  useEffect(() => {
    const clearResolved = () => {
      setResolved({ key: null, value: null, status: 'idle' });
      if (needsFetch) setCacheGeneration((generation) => generation + 1);
    };
    window.addEventListener(OBJECT_URL_CACHE_CLEARED_EVENT, clearResolved);
    return () => window.removeEventListener(OBJECT_URL_CACHE_CLEARED_EVENT, clearResolved);
  }, [needsFetch]);

  useEffect(() => {
    if (!needsFetch) return undefined;

    const entry = getCacheEntry(cacheKey, url);
    entry.consumers += 1;
    let active = true;
    setResolved((previous) => (
      previous.key === cacheKey && previous.status === 'ready'
        ? previous
        : { key: cacheKey, value: null, status: 'loading' }
    ));
    loadEntry(entry).then((loadedEntry) => {
      if (!active) return;
      setResolved({
        key: cacheKey,
        value: loadedEntry.status === 'ready' ? loadedEntry.objectUrl : null,
        status: loadedEntry.status === 'ready' ? 'ready' : 'error',
      });
    });

    return () => {
      active = false;
      entry.consumers = Math.max(0, entry.consumers - 1);
      scheduleRelease(cacheKey, entry);
    };
  }, [cacheGeneration, cacheKey, needsFetch, url]);

  useEffect(() => {
    if (!needsFetch || resolved.key !== cacheKey || resolved.status !== 'error') return undefined;
    const entry = objectUrlCache.get(cacheKey);
    if (!entry || !entry.retryAt || entry.retryCount > MAX_TRANSIENT_RETRIES) return undefined;

    const delay = Math.max(0, entry.retryAt - Date.now());
    const timer = setTimeout(() => {
      const current = objectUrlCache.get(cacheKey);
      if (
        current === entry
        && current.status === 'error'
        && current.retryAt > 0
        && current.retryAt <= Date.now()
      ) {
        setCacheGeneration((generation) => generation + 1);
      }
    }, delay);
    return () => clearTimeout(timer);
  }, [cacheKey, needsFetch, resolved.key, resolved.status]);

  if (!needsFetch) {
    return {
      key: '',
      value: url,
      status: url ? 'ready' : 'idle',
    };
  }

  if (resolved.key !== cacheKey) {
    return { key: cacheKey, value: null, status: 'loading' };
  }

  return resolved;
}

export default useAuthedObjectUrl;
