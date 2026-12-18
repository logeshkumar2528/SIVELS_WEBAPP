import { apiFetch } from '../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../Core/src/api/apiConfig';
import { getAccessToken } from '../../../../Core/src/auth/tokenStore';
import { getCurrentRMContext } from '../utils/rmContext';

// Share only requests that are currently in flight. Completed responses are not
// retained, so list data remains authoritative on the next explicit load.
const inFlightRequests = new Map();

function getSessionKey() {
  const rmId = getCurrentRMContext().rmId || '';
  const token = getAccessToken() || '';
  return `${rmId}:${token}`;
}

export function fetchRmSharedJson(path) {
  const requestKey = `${getSessionKey()}:${path}`;
  const existingRequest = inFlightRequests.get(requestKey);
  if (existingRequest) return existingRequest;

  const token = getAccessToken();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const request = apiFetch(`${API_BASE_URL}${path}`, { headers })
    .then(async (response) => {
      let data = null;
      if (response.ok) {
        try {
          data = await response.json();
        } catch {
          data = null;
        }
      }
      return { ok: response.ok, status: response.status, data };
    })
    .finally(() => {
      if (inFlightRequests.get(requestKey) === request) {
        inFlightRequests.delete(requestKey);
      }
    });

  inFlightRequests.set(requestKey, request);
  return request;
}

export default fetchRmSharedJson;
