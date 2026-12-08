import axiosInstance from '../../../../Core/src/api/axiosInstance';

const BASE_ENDPOINT = '/OperationsFurtherDisbursement';

export const FURTHER_DISBURSEMENT_REQUEST_STATUSES = Object.freeze({
  DRAFT: 'DRAFT',
  PREVIEWED: 'PREVIEWED',
  SUBMITTED: 'SUBMITTED',
  CHECKER_IN_PROGRESS: 'CHECKER_IN_PROGRESS',
  RETURNED: 'RETURNED',
  APPROVED: 'APPROVED',
  CANCELLED: 'CANCELLED',
});

function unwrapResponse(response) {
  const payload = response?.data ?? response;
  if (payload == null) return null;
  if (payload.value !== undefined) {
    return payload.value && typeof payload.value === 'object' && !Array.isArray(payload.value)
      ? { ...payload, ...payload.value }
      : payload.value;
  }
  if (payload.data !== undefined) {
    return payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? { ...payload, ...payload.data }
      : payload.data;
  }
  if (payload.result !== undefined) {
    return payload.result && typeof payload.result === 'object' && !Array.isArray(payload.result)
      ? { ...payload, ...payload.result }
      : payload.result;
  }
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
    : data?.blockReason || data?.BlockReason || data?.message || data?.Message || data?.title || data?.error;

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
    const result = Array.isArray(boundaries) ? boundaries.slice() : [];
    // Keep the endpoint envelope available to the schedule page without
    // changing the long-standing array contract used by other consumers.
    result.metadata = value && typeof value === 'object' ? value : null;
    return result;
  },

  async getRequestsByCustomer(agentCustomerId, applicationProductDetailsId) {
    const response = await axiosInstance.get(
      `${BASE_ENDPOINT}/requests/by-customer/${encodeURIComponent(agentCustomerId)}`,
      { params: { applicationProductDetailsId } }
    );
    return unwrapResponse(response);
  },

  async getRequestQueue(status, {
    page = 1,
    pageSize = 20,
    agentCustomerId,
    applicationProductDetailsId,
  } = {}) {
    const params = { status, page, pageSize };
    if (agentCustomerId !== undefined && agentCustomerId !== null && String(agentCustomerId).trim() !== '') {
      params.agentCustomerId = agentCustomerId;
    }
    if (applicationProductDetailsId !== undefined
      && applicationProductDetailsId !== null
      && String(applicationProductDetailsId).trim() !== '') {
      params.applicationProductDetailsId = applicationProductDetailsId;
    }

    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests`, { params });
    const value = unwrapResponse(response);
    const source = Array.isArray(value) ? {} : (value || {});
    const items = Array.isArray(value)
      ? value
      : (source.items ?? source.Items ?? []);
    const normalizedPage = Number(source.page ?? source.Page ?? page) || page;
    const normalizedPageSize = Number(source.pageSize ?? source.PageSize ?? pageSize) || pageSize;
    const totalCountValue = source.totalCount ?? source.TotalCount ?? source.total ?? source.Total;
    const totalCount = Number.isFinite(Number(totalCountValue)) ? Number(totalCountValue) : items.length;
    const totalPagesValue = source.totalPages ?? source.TotalPages;
    const totalPages = Number.isFinite(Number(totalPagesValue)) && Number(totalPagesValue) > 0
      ? Number(totalPagesValue)
      : Math.max(1, Math.ceil(totalCount / normalizedPageSize));

    return {
      ...source,
      items,
      page: normalizedPage,
      pageSize: normalizedPageSize,
      totalCount,
      total: totalCount,
      totalPages,
    };
  },

  async getRequestById(requestId) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}`);
    return unwrapResponse(response);
  },

  async getKfsRefreshStatus(agentCustomerId, applicationProductDetailsId) {
    try {
      const response = await axiosInstance.get(
        `${BASE_ENDPOINT}/kfs-refresh-status`,
        withLoanQuery(agentCustomerId, applicationProductDetailsId)
      );
      return unwrapResponse(response);
    } catch (error) {
      // An activated loan without a Further Disbursement history has no KFS
      // refresh record. Preserve the original initial-loan KFS flow in that case.
      if (error?.response?.status === 404) return null;
      throw error;
    }
  },

  async createDraft(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/draft`, payload);
    return unwrapResponse(response);
  },

  async getRequestLoanBasic(requestId) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/loan-basic`);
    return unwrapResponse(response);
  },

  async updateRequestLoanBasic(requestId, payload) {
    const response = await axiosInstance.put(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/loan-basic`, payload);
    return unwrapResponse(response);
  },

  async getRequestPreview(requestId) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/preview`);
    return unwrapResponse(response);
  },

  async previewRequest(requestId, payload = {}) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/preview`, payload);
    return unwrapResponse(response);
  },

  async startReview(requestId, payload = {}) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/start-review`, payload);
    return unwrapResponse(response);
  },

  async cancelRequest(requestId, payload = {}) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/cancel`, payload);
    return unwrapResponse(response);
  },

  async getRequestFees(requestId) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/fees`);
    return unwrapResponse(response);
  },

  async updateRequestFees(requestId, payload) {
    const response = await axiosInstance.put(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/fees`, payload);
    return unwrapResponse(response);
  },

  async getRequestCovenants(requestId) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/covenants`);
    return unwrapResponse(response);
  },

  async updateRequestCovenants(requestId, payload) {
    const response = await axiosInstance.put(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/covenants`, payload);
    return unwrapResponse(response);
  },

  async getRequestCheques(requestId) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/cheques`);
    return unwrapResponse(response);
  },

  async updateRequestCheques(requestId, payload) {
    const response = await axiosInstance.put(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/cheques`, payload);
    return unwrapResponse(response);
  },

  async getRequestMandate(requestId) {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/mandate`);
    return unwrapResponse(response);
  },

  async updateRequestMandate(requestId, payload) {
    const response = await axiosInstance.put(`${BASE_ENDPOINT}/requests/${encodeURIComponent(requestId)}/mandate`, payload);
    return unwrapResponse(response);
  },

  async reviewRequest(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/review`, payload);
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
