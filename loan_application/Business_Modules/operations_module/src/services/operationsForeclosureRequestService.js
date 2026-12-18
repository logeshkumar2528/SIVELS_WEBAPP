import axiosInstance from '../../../../Core/src/api/axiosInstance';
import { getForeclosureApiErrorMessage } from './operationsForeclosureService';

const BASE_ENDPOINT = '/OperationsForeclosureRequest';

export const FORECLOSURE_ELIGIBILITY_EXCLUSION_STATUSES = Object.freeze([
  'DRAFT',
  'SUBMITTED',
  'CHECKER_IN_PROGRESS',
  'RETURNED',
  'SETTLEMENT_PENDING',
  'SETTLEMENT_RECORDED',
  'SETTLEMENT_VERIFIED',
  'CLOSED',
]);

const FORECLOSURE_REQUEST_STATUS_LABELS = Object.freeze({
  DRAFT: 'Draft',
  SUBMITTED: 'Submitted',
  CHECKER_IN_PROGRESS: 'Checker In Progress',
  RETURNED: 'Returned',
  APPROVED: 'Approved',
  SETTLEMENT_PENDING: 'Settlement Pending',
  SETTLEMENT_RECORDED: 'Settlement Recorded',
  SETTLEMENT_VERIFIED: 'Settlement Verified',
  CLOSED: 'Closed',
  CANCELLED: 'Cancelled',
});

function unwrap(payload) {
  const value = payload?.data ?? payload;
  return value?.value ?? value?.data ?? value?.result ?? value;
}

function unwrapRecord(payload) {
  const value = unwrap(payload);
  if (Array.isArray(value)) return value[0] || null;
  return value && typeof value === 'object' ? value : null;
}

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') return record[key];
  }
  return null;
}

function normalizeActionPayload(requestIdOrPayload, payload = {}) {
  if (requestIdOrPayload && typeof requestIdOrPayload === 'object' && !Array.isArray(requestIdOrPayload)) {
    return requestIdOrPayload;
  }
  return {
    ...(payload || {}),
    operationsForeclosureRequestId: requestIdOrPayload ?? payload?.operationsForeclosureRequestId,
  };
}

export function normalizeForeclosureRequestStatus(value) {
  return String(value || '').trim().toUpperCase();
}

export function getForeclosureRequestStatusLabel(value) {
  const status = normalizeForeclosureRequestStatus(value);
  if (!status) return '—';
  return FORECLOSURE_REQUEST_STATUS_LABELS[status]
    || status.toLowerCase().replace(/(^|_)([a-z])/g, (_, separator, letter) => `${separator ? ' ' : ''}${letter.toUpperCase()}`);
}

export function getForeclosureRequestIdentityKey(record) {
  const nested = record?.request || record?.Request || record?.application || record?.Application || {};
  const calculation = record?.calculation || record?.Calculation || nested?.calculation || nested?.Calculation || {};
  const agentCustomerId = readValue(
    record,
    'agentCustomerId',
    'AgentCustomerId',
    'customerId',
    'CustomerId',
  ) ?? readValue(nested, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId')
    ?? readValue(calculation, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  const applicationProductDetailsId = readValue(
    record,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
    'productId',
    'ProductId',
  ) ?? readValue(nested, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'productId', 'ProductId')
    ?? readValue(calculation, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'productId', 'ProductId');

  if (agentCustomerId === null || applicationProductDetailsId === null) return '';
  return `${String(agentCustomerId).trim()}:${String(applicationProductDetailsId).trim()}`;
}

/**
 * Checker approve for a foreclosure request.
 * BE requires both FORECLOSURE_LETTER and SOA bound to the request's calculation id.
 * On 400, callers should surface getForeclosureApiErrorMessage (reads message.message).
 */
export const operationsForeclosureRequestService = {
  async getEligible() {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/eligible`);
    return unwrap(response);
  },

  async createDraft(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests`, payload);
    return unwrapRecord(response) || unwrap(response);
  },

  async submit(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/submit`, payload);
    return unwrapRecord(response) || unwrap(response);
  },

  async resubmit(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/resubmit`, payload);
    return unwrapRecord(response) || unwrap(response);
  },

  async getRequests(status) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests`, { params: { status } });
    return unwrap(response);
  },

  async getById(requestId) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}`);
    return unwrapRecord(response) || unwrap(response);
  },

  async startReview(requestIdOrPayload, payload = {}) {
    const response = await axiosInstance.post(
      `${BASE_ENDPOINT}/requests/start-review`,
      normalizeActionPayload(requestIdOrPayload, payload),
    );
    return unwrapRecord(response) || unwrap(response);
  },

  async approve(requestIdOrPayload, payload = {}) {
    try {
      const response = await axiosInstance.post(
        `${BASE_ENDPOINT}/requests/approve`,
        normalizeActionPayload(requestIdOrPayload, payload),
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

  async returnRequest(requestIdOrPayload, payload = {}) {
    const response = await axiosInstance.post(
      `${BASE_ENDPOINT}/requests/return`,
      normalizeActionPayload(requestIdOrPayload, payload),
    );
    return unwrapRecord(response) || unwrap(response);
  },

  async cancel(requestIdOrPayload, payload = {}) {
    const response = await axiosInstance.post(
      `${BASE_ENDPOINT}/requests/cancel`,
      normalizeActionPayload(requestIdOrPayload, payload),
    );
    return unwrapRecord(response) || unwrap(response);
  },

  async getStatuses() {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/statuses`);
    return unwrap(response);
  },

  getErrorMessage(error, fallback = 'Unable to complete the foreclosure request action.') {
    return error?.displayMessage || getForeclosureApiErrorMessage(error, fallback);
  },
};

export default operationsForeclosureRequestService;
