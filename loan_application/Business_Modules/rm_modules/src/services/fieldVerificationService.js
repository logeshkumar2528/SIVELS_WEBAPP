import { apiFetch } from '../../../../Core/src/api/apiFetch';
import { API_BASE_URL, resolveApiUrl } from '../../../../Core/src/api/apiConfig';

const API_BASE = API_BASE_URL;

function extractErrorMessage(payload, fallback) {
  if (!payload) return fallback;
  if (typeof payload === 'string') return payload;
  return payload.message || payload.Message || payload.error || payload.title || fallback;
}

async function readResponse(response) {
  if (response.status === 204) return null;

  const contentType = response.headers.get('content-type') || '';
  const payload = contentType.includes('application/json')
    ? await response.json().catch(() => null)
    : await response.text().catch(() => '');

  if (!response.ok) {
    const error = new Error(extractErrorMessage(payload, `Field Verification request failed (${response.status})`));
    error.status = response.status;
    error.data = payload;
    throw error;
  }

  return payload;
}

function encoded(value) {
  return encodeURIComponent(String(value ?? '').trim());
}

const fieldVerificationService = {
  async getVerificationTypes() {
    const response = await apiFetch(`${API_BASE}/FieldVerificationTypeMaster`);
    return readResponse(response);
  },

  async extractImage(file) {
    const formData = new FormData();
    formData.append('file', file);

    const response = await apiFetch(`${API_BASE}/field-verification/images/extract`, {
      method: 'POST',
      body: formData,
    });
    return readResponse(response);
  },

  async createVerification(payload) {
    const response = await apiFetch(`${API_BASE}/field-verification`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return readResponse(response);
  },

  async addImage(fieldVerificationId, payload) {
    const response = await apiFetch(`${API_BASE}/field-verification/${encoded(fieldVerificationId)}/images`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return readResponse(response);
  },

  async replaceImage(fieldVerificationImageId, payload) {
    const response = await apiFetch(`${API_BASE}/field-verification/images/${encoded(fieldVerificationImageId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return readResponse(response);
  },

  async getVerification(applicationProductDetailsId) {
    const response = await apiFetch(`${API_BASE}/field-verification/${encoded(applicationProductDetailsId)}`);
    return readResponse(response);
  },

  getImageFileUrl(fieldVerificationImageId) {
    return resolveApiUrl(`/field-verification/images/${encoded(fieldVerificationImageId)}/file`);
  },

  async deleteImage(fieldVerificationImageId) {
    const response = await apiFetch(`${API_BASE}/field-verification/images/${encoded(fieldVerificationImageId)}`, {
      method: 'DELETE',
    });
    return readResponse(response);
  },

  async deleteTemporaryImage(tempId) {
    const response = await apiFetch(`${API_BASE}/field-verification/images/temp/${encoded(tempId)}`, {
      method: 'DELETE',
    });
    return readResponse(response);
  },
};

export function isFieldVerificationNotFound(error) {
  return Number(error?.status || error?.response?.status) === 404;
}

export default fieldVerificationService;
