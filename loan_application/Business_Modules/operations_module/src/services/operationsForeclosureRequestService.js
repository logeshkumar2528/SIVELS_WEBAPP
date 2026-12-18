import axiosInstance from '../../../../Core/src/api/axiosInstance';
import { getForeclosureApiErrorMessage } from './operationsForeclosureService';

const BASE_ENDPOINT = '/OperationsForeclosureRequest';

export const FORECLOSURE_REQUEST_STATUSES = Object.freeze({
  DRAFT: 'DRAFT',
  SUBMITTED: 'SUBMITTED',
  CHECKER_IN_PROGRESS: 'CHECKER_IN_PROGRESS',
  RETURNED: 'RETURNED',
  APPROVED: 'APPROVED',
  SETTLEMENT_PENDING: 'SETTLEMENT_PENDING',
  SETTLEMENT_RECORDED: 'SETTLEMENT_RECORDED',
  SETTLEMENT_VERIFIED: 'SETTLEMENT_VERIFIED',
  CLOSED: 'CLOSED',
  CANCELLED: 'CANCELLED',
});

export const FORECLOSURE_ELIGIBILITY_EXCLUSION_STATUSES = Object.freeze([
  FORECLOSURE_REQUEST_STATUSES.DRAFT,
  FORECLOSURE_REQUEST_STATUSES.SUBMITTED,
  FORECLOSURE_REQUEST_STATUSES.CHECKER_IN_PROGRESS,
  FORECLOSURE_REQUEST_STATUSES.RETURNED,
  FORECLOSURE_REQUEST_STATUSES.SETTLEMENT_PENDING,
  FORECLOSURE_REQUEST_STATUSES.SETTLEMENT_RECORDED,
  FORECLOSURE_REQUEST_STATUSES.SETTLEMENT_VERIFIED,
  FORECLOSURE_REQUEST_STATUSES.CLOSED,
]);

export const FORECLOSURE_STATUS_LABELS = Object.freeze({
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

export function normalizeForeclosureRequestStatus(value) {
  return String(value || '').trim().toUpperCase();
}

export function getForeclosureRequestStatusLabel(value) {
  const status = normalizeForeclosureRequestStatus(value);
  return FORECLOSURE_STATUS_LABELS[status] || (status ? status.replace(/_/g, ' ') : 'Unknown');
}

export function getForeclosureRequestIdentityKey(record) {
  const source = record?.request || record?.Request || record || {};
  const calculation = source.calculation || source.Calculation || source.foreclosureCalculation || source.ForeclosureCalculation || {};
  const agentCustomerId = source.agentCustomerId
    ?? source.AgentCustomerId
    ?? source.customerId
    ?? source.CustomerId
    ?? calculation.agentCustomerId
    ?? calculation.AgentCustomerId;
  const applicationProductDetailsId = source.applicationProductDetailsId
    ?? source.ApplicationProductDetailsId
    ?? calculation.applicationProductDetailsId
    ?? calculation.ApplicationProductDetailsId;
  if (agentCustomerId === null || agentCustomerId === undefined || applicationProductDetailsId === null || applicationProductDetailsId === undefined) return '';
  const customerKey = String(agentCustomerId).trim();
  const productKey = String(applicationProductDetailsId).trim();
  return customerKey && productKey ? `${customerKey}:${productKey}` : '';
}

function unwrapResponse(response) {
  const payload = response?.data ?? response;
  if (payload == null) return null;
  if (payload.value !== undefined) return payload.value;
  if (payload.data !== undefined) return payload.data;
  if (payload.result !== undefined) return payload.result;
  return payload;
}

const operationsForeclosureRequestService = {
  async getEligible() {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/eligible`);
    return unwrapResponse(response);
  },

  async createDraft(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests`, payload);
    return unwrapResponse(response);
  },

  async getRequests(status) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests`, { params: { status } });
    return unwrapResponse(response);
  },

  async getById(operationsForeclosureRequestId) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests/${encodeURIComponent(operationsForeclosureRequestId)}`);
    return unwrapResponse(response);
  },

  async submit(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/submit`, payload);
    return unwrapResponse(response);
  },

  async resubmit(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/resubmit`, payload);
    return unwrapResponse(response);
  },

  async startReview(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/start-review`, payload);
    return unwrapResponse(response);
  },

  async approve(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/approve`, payload);
    return unwrapResponse(response);
  },

  async returnRequest(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/return`, payload);
    return unwrapResponse(response);
  },

  async cancel(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/cancel`, payload);
    return unwrapResponse(response);
  },

  async getStatuses() {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/statuses`);
    return unwrapResponse(response);
  },
};

export { getForeclosureApiErrorMessage };
export default operationsForeclosureRequestService;
