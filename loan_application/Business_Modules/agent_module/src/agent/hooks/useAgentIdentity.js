import { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../../../../../Core/src/context/AuthContext';
import axiosInstance from '../../../../../Core/src/api/axiosInstance';
import { getStoredRoleCode, getStoredUser } from '../../../../../Core/src/auth/session';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import { PERMISSIONS_CHANGED_EVENT } from '../../../../../Core/src/auth/permissions';
import { masterService } from '../../../../../Core/src/services/masterService';

const EMPTY_LOCATIONS = {
  countries: [],
  states: [],
  districts: [],
  cities: [],
};

function unwrapLookup(response) {
  const value = response?.value ?? response?.data ?? response?.result ?? response;
  if (Array.isArray(value)) return value;
  if (Array.isArray(value?.value)) return value.value;
  if (Array.isArray(value?.data)) return value.data;
  if (Array.isArray(value?.result)) return value.result;
  return [];
}

/**
 * Safely unwrap agent object from potential API response variations (array, wrapped value/data, or single object).
 */
function normalizeAgentRecord(response) {
  if (!response) return null;
  const raw = response.value ?? response.data ?? response;
  if (Array.isArray(raw)) {
    return raw.length > 0 ? (raw[0]?.value ?? raw[0]?.data ?? raw[0]) : null;
  }
  if (typeof raw === 'object') {
    if (Array.isArray(raw.value)) {
      return raw.value.length > 0 ? raw.value[0] : null;
    }
    if (Array.isArray(raw.data)) {
      return raw.data.length > 0 ? raw.data[0] : null;
    }
    return raw;
  }
  return null;
}

function isObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function firstUsableId(...values) {
  return values.find((value) => {
    const normalized = String(value ?? '').trim().toLowerCase();
    return normalized && !['0', 'null', 'undefined', 'nan'].includes(normalized);
  }) || null;
}

function resolveAgentId(record, includeRecordId = false) {
  if (!record || typeof record !== 'object') return null;
  return firstUsableId(
    record.agentId,
    record.AgentId,
    record.AgentID,
    record.agentID,
    includeRecordId ? record.id : null,
  );
}

const agentIdentityCache = new Map();
const agentIdentityRequests = new Map();
let agentIdentityRevision = 0;
let agentIdentityListenersAttached = false;

function clearAgentIdentityState() {
  agentIdentityRevision += 1;
  agentIdentityCache.clear();
  agentIdentityRequests.clear();
}

function attachAgentIdentityListeners() {
  if (agentIdentityListenersAttached || typeof window === 'undefined') return;
  agentIdentityListenersAttached = true;
  window.addEventListener(PERMISSIONS_CHANGED_EVENT, clearAgentIdentityState);
  window.addEventListener('storage', (event) => {
    if (
      event.key === null
      || event.key === 'sivels_currentUser'
      || event.key === 'sivels_logout_event'
      || event.key?.startsWith('sivels_session_')
      || event.key === 'agentData'
      || event.key === 'agentId'
    ) {
      clearAgentIdentityState();
    }
  });
}

function getAgentIdentitySessionKey(user) {
  return [
    getAccessToken() || '',
    resolveAgentId(user) || '',
    user?.legacyId || user?.LegacyId || '',
    user?.userId || user?.UserId || '',
    user?.mobileNumber || user?.MobileNumber || user?.phone || '',
  ].map((value) => String(value ?? '').trim()).join(':');
}

/** Agent id for this login, from GET /auth/me (the token's legacy id). */
async function fetchAgentIdFromToken() {
  try {
    const res = await axiosInstance.get('/auth/me');
    const me = res.data || {};
    const isAgent = String(me.legacyType || '').toLowerCase() === 'agent';
    return isAgent && me.legacyId ? me.legacyId : null;
  } catch (err) {
    console.warn('[useAgentIdentity] /auth/me lookup failed:', err?.message);
    return null;
  }
}

async function resolveAgentIdentity(identityUser) {
  attachAgentIdentityListeners();
  const sessionKey = getAgentIdentitySessionKey(identityUser);
  if (agentIdentityCache.has(sessionKey)) return agentIdentityCache.get(sessionKey);

  const existingRequest = agentIdentityRequests.get(sessionKey);
  if (existingRequest) return existingRequest;

  const requestRevision = agentIdentityRevision;
  const request = (async () => {
    const resolvedId = resolveAgentId(identityUser) || (await fetchAgentIdFromToken());
    let details = null;

    if (resolvedId) {
      try {
        const detailsRes = await axiosInstance.get(`/AgentMaster/${resolvedId}`);
        details = normalizeAgentRecord(detailsRes.data);
      } catch (detailErr) {
        console.error('Failed to fetch Agent details by ID, falling back to /AgentMaster/my', detailErr);
      }
    }

    if (!isObject(details)) {
      try {
        const myRes = await axiosInstance.get('/AgentMaster/my');
        details = normalizeAgentRecord(myRes.data);
      } catch (myErr) {
        console.error('Failed to fetch /AgentMaster/my', myErr);
      }
    }

    const agentMasterId = isObject(details)
      ? (resolveAgentId(details, true) || resolvedId || null)
      : (resolvedId || null);
    const identity = {
      agentId: agentMasterId,
      agentData: isObject(details) ? details : (agentMasterId ? identityUser : null),
    };

    if (requestRevision !== agentIdentityRevision) return null;
    agentIdentityCache.set(sessionKey, identity);
    return identity;
  })();

  agentIdentityRequests.set(sessionKey, request);
  request.then(
    () => {
      if (agentIdentityRequests.get(sessionKey) === request) agentIdentityRequests.delete(sessionKey);
    },
    () => {
      if (agentIdentityRequests.get(sessionKey) === request) agentIdentityRequests.delete(sessionKey);
    },
  );
  return request;
}

export function useAgentIdentity() {
  const { currentUser } = useAuth();
  const storedAgentUser = useMemo(
    () => (currentUser ? null : getStoredUser(['AGENT'])),
    [currentUser],
  );
  const identityUser = currentUser || storedAgentUser;
  const isAgent = Boolean(identityUser) && (
    String(identityUser?.roleCode || '').toUpperCase() === 'AGENT'
    || String(identityUser?.role || '').trim().toLowerCase() === 'agent'
    || getStoredRoleCode(['AGENT']) === 'AGENT'
  );

  // Seed initial identity synchronously from authenticated currentUser
  const initialAgentId = resolveAgentId(identityUser);
  const initialAgentData = initialAgentId ? identityUser : null;

  const [agentId, setAgentId] = useState(initialAgentId);
  const [agentData, setAgentData] = useState(initialAgentData);
  const [loading, setLoading] = useState(!initialAgentId);
  const [locations, setLocations] = useState(EMPTY_LOCATIONS);

  useEffect(() => {
    if (!currentUser || !isAgent) {
      setLocations(EMPTY_LOCATIONS);
      return undefined;
    }

    let isMounted = true;
    Promise.allSettled([
      masterService.getCountries(),
      masterService.getStates(),
      masterService.getDistricts(),
      masterService.getCities(),
    ]).then(([countries, states, districts, cities]) => {
      if (!isMounted) return;
      setLocations({
        countries: countries.status === 'fulfilled' ? unwrapLookup(countries.value) : [],
        states: states.status === 'fulfilled' ? unwrapLookup(states.value) : [],
        districts: districts.status === 'fulfilled' ? unwrapLookup(districts.value) : [],
        cities: cities.status === 'fulfilled' ? unwrapLookup(cities.value) : [],
      });
    });

    return () => {
      isMounted = false;
    };
  }, [currentUser, isAgent]);

  useEffect(() => {
    const seededAgentId = resolveAgentId(identityUser);

    setAgentId(seededAgentId);
    setAgentData(seededAgentId ? identityUser : null);
    setLoading(Boolean(identityUser) && !seededAgentId);

    let isMounted = true;

    async function fetchIdentity() {
      if (!identityUser || !isAgent) {
        if (isMounted) {
          setAgentId(null);
          setAgentData(null);
          setLoading(false);
        }
        return;
      }

      try {
        const identity = await resolveAgentIdentity(identityUser);

        if (!isMounted) return;
        setAgentId(identity?.agentId || null);
        setAgentData(identity?.agentData || null);
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    fetchIdentity();

    return () => {
      isMounted = false;
    };
  }, [identityUser, isAgent]);

  // Wrong-role sessions are rejected by RequireAuth before this hook runs.
  return { agentId, agentData, loadingAgent: loading, isAgent, isUnauthorized: false, locations };
}
