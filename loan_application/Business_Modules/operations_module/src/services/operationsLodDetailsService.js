import axiosInstance from '../../../../Core/src/api/axiosInstance';
import { getStoredUser } from '../../../../Core/src/auth/session';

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
    data.message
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

export function getLodApiErrorMessage(error, fallback = 'Request failed') {
  const status = error?.response?.status;
  const data = error?.response?.data;
  const backendMessage = data instanceof Blob ? null : messageFromData(data);

  if (status === 401) return backendMessage || 'Session expired. Please sign in again.';
  if (status === 403) return backendMessage || 'You do not have access to perform this action.';
  if (status === 404) return backendMessage || 'Record not found.';
  if (status === 400) return backendMessage || 'Validation failed. Please check your input.';
  if (status === 500) return backendMessage || 'Server error. Please try again later.';
  return backendMessage || error?.message || fallback;
}

export function getCreatedByUserId() {
  const user = getStoredUser(['MAKER', 'CHECKER']) || getStoredUser();
  const userId = Number(user?.userId ?? user?.staffId ?? user?.id ?? user?.operationsUserId);
  return Number.isFinite(userId) && userId > 0 ? userId : null;
}

export const operationsLodDetailsService = {
  async getByCustomer(agentCustomerId) {
    try {
      const response = await axiosInstance.get(
        `/OperationsLodDetails/by-customer/${encodeURIComponent(agentCustomerId)}`
      );
      const value = unwrap(response.data);
      return Array.isArray(value) ? value : value ? [value] : [];
    } catch (error) {
      if (error?.response?.status === 404) return [];
      throw error;
    }
  },

  async getById(id) {
    const response = await axiosInstance.get(`/OperationsLodDetails/${encodeURIComponent(id)}`);
    return firstRecord(response.data);
  },

  async create(payload) {
    const response = await axiosInstance.post('/OperationsLodDetails', payload);
    return firstRecord(response.data) || unwrap(response.data);
  },

  async update(id, payload) {
    const response = await axiosInstance.put(
      `/OperationsLodDetails/${encodeURIComponent(id)}`,
      payload
    );
    return firstRecord(response.data) || unwrap(response.data);
  },

  async delete(id) {
    await axiosInstance.delete(`/OperationsLodDetails/${encodeURIComponent(id)}`);
  },
};

export default operationsLodDetailsService;
