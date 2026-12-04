import axiosInstance from '../../../../Core/src/api/axiosInstance';
import { getStoredUser } from '../../../../Core/src/auth/session';

const BASE = '/OperationsChequeDetails';

const unwrap = (payload) => {
  if (payload == null) return null;
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.value)) return payload.value;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.result)) return payload.result;
  if (payload?.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) return payload.data;
  if (payload?.value && typeof payload.value === 'object' && !Array.isArray(payload.value)) return payload.value;
  if (payload?.result && typeof payload.result === 'object' && !Array.isArray(payload.result)) return payload.result;
  return payload;
};

const firstRecord = (payload) => {
  const value = unwrap(payload);
  if (Array.isArray(value)) return value[0] || null;
  return value && typeof value === 'object' ? value : null;
};

function messageFromData(data) {
  if (data == null) return null;
  if (typeof data === 'string' && data.trim()) return data.trim();
  if (typeof data !== 'object') return null;
  return (
    data.blockReason
    || data.BlockReason
    || data.message
    || data.Message
    || data.title
    || data.error
    || (Array.isArray(data.errors) ? data.errors.join(' ') : null)
    || (data.errors && typeof data.errors === 'object'
      ? Object.values(data.errors).flat().filter(Boolean).join(' ')
      : null)
    || null
  );
}

export function getChequeApiErrorMessage(error, fallback = 'Request failed') {
  const status = error?.response?.status;
  const data = error?.response?.data;
  const backendMessage = data instanceof Blob ? null : messageFromData(data);

  if (status === 401) return backendMessage || 'Session expired. Please sign in again.';
  if (status === 403) return backendMessage || 'You do not have access to perform this action.';
  if (status === 404) return backendMessage || 'Record not found.';
  if (status === 409) return backendMessage || 'Cheque serial number already exists for this application.';
  if (status === 400) return backendMessage || 'Validation failed. Please check your input.';
  if (status === 500) return backendMessage || 'Server error. Please try again later.';
  if (error?.request && !error?.response) return 'Network error. Please check your connection.';
  return backendMessage || error?.message || fallback;
}

export async function getChequeApiErrorMessageAsync(error, fallback = 'Request failed') {
  const data = error?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      try {
        const parsed = JSON.parse(text);
        const message = messageFromData(parsed);
        if (message) return message;
      } catch {
        if (text.trim() && !text.trim().startsWith('<')) return text.trim();
      }
    } catch {
      // fall through
    }
  }
  return getChequeApiErrorMessage(error, fallback);
}

export function getCreatedByUserId() {
  const user = getStoredUser(['MAKER', 'CHECKER']) || getStoredUser();
  const userId = Number(user?.userId ?? user?.staffId ?? user?.id ?? user?.operationsUserId);
  return Number.isFinite(userId) && userId > 0 ? userId : null;
}

function withProductQuery(applicationProductDetailsId) {
  if (applicationProductDetailsId == null || String(applicationProductDetailsId).trim() === '') return {};
  return { applicationProductDetailsId };
}

export const operationsChequeDetailsService = {
  async listByCustomer(agentCustomerId, applicationProductDetailsId) {
    try {
      const response = await axiosInstance.get(
        `${BASE}/by-customer/${encodeURIComponent(agentCustomerId)}`,
        { params: withProductQuery(applicationProductDetailsId) },
      );
      const value = unwrap(response.data);
      return Array.isArray(value) ? value : value ? [value] : [];
    } catch (error) {
      if (error?.response?.status === 404) return [];
      throw error;
    }
  },

  async getById(id) {
    const response = await axiosInstance.get(`${BASE}/${encodeURIComponent(id)}`);
    return firstRecord(response.data);
  },

  async create(payload) {
    const response = await axiosInstance.post(BASE, payload);
    return firstRecord(response.data) || unwrap(response.data);
  },

  async createBatch(payload) {
    const response = await axiosInstance.post(`${BASE}/batch`, payload);
    const value = unwrap(response.data);
    if (Array.isArray(value)) return value;
    if (Array.isArray(value?.cheques)) return value.cheques;
    if (Array.isArray(value?.items)) return value.items;
    if (value && typeof value === 'object') return [value];
    return [];
  },

  async update(id, payload) {
    const response = await axiosInstance.put(`${BASE}/${encodeURIComponent(id)}`, payload);
    return firstRecord(response.data) || unwrap(response.data);
  },

  async remove(id, modifiedBy) {
    await axiosInstance.delete(`${BASE}/${encodeURIComponent(id)}`, {
      params: modifiedBy != null ? { modifiedBy } : undefined,
    });
  },

  async uploadDocument(id, file, modifiedBy) {
    const formData = new FormData();
    formData.append('file', file);
    if (modifiedBy != null) formData.append('modifiedBy', String(modifiedBy));
    const response = await axiosInstance.post(
      `${BASE}/${encodeURIComponent(id)}/document`,
      formData,
      { headers: { Accept: 'application/json' } },
    );
    return firstRecord(response.data) || unwrap(response.data);
  },

  async downloadDocument(id) {
    const response = await axiosInstance.get(
      `${BASE}/${encodeURIComponent(id)}/document`,
      { responseType: 'blob' },
    );

    const blob = response.data;
    const contentType = String(response.headers?.['content-type'] || blob?.type || '');
    if (contentType.includes('application/json') || contentType.includes('text/plain') || contentType.includes('text/html')) {
      const message = await getChequeApiErrorMessageAsync(
        { response: { data: blob, status: response.status } },
        'Document could not be retrieved.',
      );
      throw new Error(message);
    }
    if (!blob || blob.size === 0) {
      throw new Error('Document file is empty.');
    }

    const disposition = String(response.headers?.['content-disposition'] || '');
    const fileNameMatch = disposition.match(/filename\*?=(?:UTF-8''|")?([^\";]+)/i);
    const fileName = fileNameMatch ? decodeURIComponent(fileNameMatch[1].replace(/"/g, '')) : 'cheque-document';

    return { blob, contentType: contentType || 'application/octet-stream', fileName };
  },
};

export default operationsChequeDetailsService;
