import axiosInstance from '../../../../Core/src/api/axiosInstance';

const BASE_ENDPOINT = '/OperationsFurtherDisbursement';

function unwrapResponse(response) {
  const payload = response?.data ?? response;
  if (payload == null) return null;
  if (payload.value !== undefined) return payload.value;
  if (payload.data !== undefined) return payload.data;
  if (payload.result !== undefined) return payload.result;
  return payload;
}

function withLoanQuery(agentCustomerId, applicationProductDetailsId) {
  return {
    params: {
      agentCustomerId,
      applicationProductDetailsId,
    },
  };
}

export function getFurtherDisbursementApiErrorMessage(
  error,
  fallback = 'Unable to load further disbursement data.'
) {
  const status = error?.response?.status;
  const data = error?.response?.data;
  const backendMessage = typeof data === 'string'
    ? data.trim()
    : data?.message || data?.Message || data?.title || data?.error;

  if (status === 401) return backendMessage || 'Session expired. Please sign in again.';
  if (status === 403) return backendMessage || 'You do not have permission to view this loan.';
  if (status === 404) return backendMessage || 'The requested further disbursement record was not found.';
  if (status === 400) return backendMessage || 'The further disbursement request was invalid.';
  if (status === 409) return backendMessage || 'A submitted further disbursement request already exists for this loan.';
  return backendMessage || error?.message || fallback;
}

const operationsFurtherDisbursementService = {
  async getActivePartialLoans() {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/active-partial-loans`);
    const value = unwrapResponse(response);
    return Array.isArray(value) ? value : [];
  },

  async getEligibility(agentCustomerId, applicationProductDetailsId) {
    const response = await axiosInstance.get(
      `${BASE_ENDPOINT}/eligibility`,
      withLoanQuery(agentCustomerId, applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  async getPaymentHistory(agentCustomerId, applicationProductDetailsId) {
    const response = await axiosInstance.get(
      `${BASE_ENDPOINT}/payment-history`,
      withLoanQuery(agentCustomerId, applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  async getBoundaries(agentCustomerId, applicationProductDetailsId) {
    const response = await axiosInstance.get(
      `${BASE_ENDPOINT}/boundaries`,
      withLoanQuery(agentCustomerId, applicationProductDetailsId)
    );
    const value = unwrapResponse(response);
    if (Array.isArray(value)) return value;
    const boundaries = value?.boundaries ?? value?.Boundaries;
    return Array.isArray(boundaries) ? boundaries : [];
  },

  async getRequestsByCustomer(agentCustomerId, applicationProductDetailsId) {
    const response = await axiosInstance.get(
      `${BASE_ENDPOINT}/requests/by-customer/${encodeURIComponent(agentCustomerId)}`,
      { params: { applicationProductDetailsId } }
    );
    return unwrapResponse(response);
  },

  async getRequestById(requestId) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}`);
    return unwrapResponse(response);
  },

  async previewFurtherDisbursement(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/preview`, payload);
    return unwrapResponse(response);
  },

  async submitFurtherDisbursement(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/submit`, payload);
    return unwrapResponse(response);
  },
};

export default operationsFurtherDisbursementService;
