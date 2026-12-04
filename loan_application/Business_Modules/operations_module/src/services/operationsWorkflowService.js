import axiosInstance from '../../../../Core/src/api/axiosInstance';

const BASE_ENDPOINT = '/OperationsWorkflow';

function unwrapResponse(response) {
  const payload = response?.data ?? response;
  return payload?.value ?? payload?.data ?? payload?.result ?? payload;
}

function readPageMetadata(payload) {
  const source = payload?.value ?? payload?.data ?? payload?.result ?? payload ?? {};
  return {
    page: source?.page ?? source?.Page ?? 1,
    pageSize: source?.pageSize ?? source?.PageSize ?? null,
    totalCount: source?.totalCount ?? source?.TotalCount ?? null,
    total: source?.totalCount ?? source?.TotalCount ?? source?.total ?? source?.Total ?? null,
    totalPages: source?.totalPages ?? source?.TotalPages ?? null,
  };
}

function unwrapQueueResponse(response) {
  const value = unwrapResponse(response);
  if (Array.isArray(value)) {
    return { items: value, ...readPageMetadata(response?.data ?? response) };
  }

  const items = value?.items ?? value?.Items ?? [];
  return {
    items: Array.isArray(items) ? items : [],
    ...readPageMetadata(value),
  };
}

export function getWorkflowApiErrorMessage(error, fallback = 'Unable to complete the workflow request.') {
  const data = error?.response?.data;
  const backendMessage = typeof data === 'string'
    ? data.trim()
    : data?.message || data?.Message || data?.title || data?.Title || data?.error || data?.Error;
  const readinessGaps = typeof data === 'object' && data
    ? (data.readinessGaps ?? data.ReadinessGaps ?? data.gaps ?? data.Gaps)
    : null;
  const gapText = Array.isArray(readinessGaps)
    ? readinessGaps.filter(Boolean).join(', ')
    : readinessGaps && typeof readinessGaps === 'object'
      ? Object.values(readinessGaps).flat().filter(Boolean).join(', ')
      : String(readinessGaps || '').trim();
  if (backendMessage && gapText) return `${String(backendMessage).trim()} Readiness gaps: ${gapText}`;
  if (backendMessage) return String(backendMessage).trim();
  if (gapText) return `Submission is not ready. Readiness gaps: ${gapText}`;
  if (error?.request && !error?.response) return 'Network error. Please check your connection.';
  return error?.message || fallback;
}

const operationsWorkflowService = {
  async getByCustomer(agentCustomerId) {
    const response = await axiosInstance.get(
      `${BASE_ENDPOINT}/${encodeURIComponent(agentCustomerId)}`,
    );
    return unwrapResponse(response);
  },

  async getQueue(status, { page, pageSize } = {}) {
    const params = { status };
    if (page != null) params.page = page;
    if (pageSize != null) params.pageSize = pageSize;
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/queue`, { params });
    return unwrapQueueResponse(response);
  },

  async getDashboardCounts() {
    const response = await axiosInstance.get(`${BASE_ENDPOINT}/dashboard-counts`);
    return unwrapResponse(response);
  },

  async startReview(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/start-review`, payload);
    return unwrapResponse(response);
  },

  async returnToMaker(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/return`, payload);
    return unwrapResponse(response);
  },

  async getHistory(agentCustomerId) {
    const response = await axiosInstance.get(
      `${BASE_ENDPOINT}/${encodeURIComponent(agentCustomerId)}/history`,
    );
    const value = unwrapResponse(response);
    if (Array.isArray(value)) return value;
    if (Array.isArray(value?.items)) return value.items;
    return value ? [value] : [];
  },

  async submit(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/submit`, payload);
    return unwrapResponse(response);
  },

  async resubmit(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/resubmit`, payload);
    return unwrapResponse(response);
  },

  async approve(payload) {
    const response = await axiosInstance.post(`${BASE_ENDPOINT}/approve`, payload);
    return unwrapResponse(response);
  },
};

export default operationsWorkflowService;
