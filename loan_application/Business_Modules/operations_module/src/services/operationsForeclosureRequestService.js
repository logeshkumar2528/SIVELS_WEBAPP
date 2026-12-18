import axiosInstance from '../../../../Core/src/api/axiosInstance';
import { getForeclosureApiErrorMessage } from './operationsForeclosureService';

const BASE_ENDPOINT = '/OperationsForeclosureRequest';

function unwrap(payload) {
  const value = payload?.data ?? payload;
  return value?.value ?? value?.data ?? value?.result ?? value;
}

function unwrapRecord(payload) {
  const value = unwrap(payload);
  if (Array.isArray(value)) return value[0] || null;
  return value && typeof value === 'object' ? value : null;
}

/**
 * Checker approve for a foreclosure request.
 * BE requires both FORECLOSURE_LETTER and SOA bound to the request's calculation id.
 * On 400, callers should surface getForeclosureApiErrorMessage (reads message.message).
 */
export const operationsForeclosureRequestService = {
  async approve(requestId, payload = {}) {
    try {
      const response = await axiosInstance.post(
        `${BASE_ENDPOINT}/requests/approve`,
        { ...(payload || {}), requestId: requestId ?? payload?.requestId },
      );
      return unwrapRecord(response) || unwrap(response);
    } catch (error) {
      // Preserve nested BE message for missing/unbound/mismatched/stale docs.
      error.displayMessage = getForeclosureApiErrorMessage(
        error,
        'Unable to approve the foreclosure request.',
      );
      throw error;
    }
  },

  getErrorMessage(error, fallback = 'Unable to complete the foreclosure request action.') {
    return error?.displayMessage || getForeclosureApiErrorMessage(error, fallback);
  },
};

export default operationsForeclosureRequestService;
