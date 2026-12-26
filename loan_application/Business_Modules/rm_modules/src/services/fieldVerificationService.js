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
    const retryAfter = response.headers.get('retry-after') || '';
    const error = new Error(
      response.status === 429
        ? (extractErrorMessage(payload, 'Too many Field Verification requests. Please wait before retrying.')
          || 'Too many Field Verification requests. Please wait before retrying.')
        : extractErrorMessage(payload, `Field Verification request failed (${response.status})`),
    );
    error.status = response.status;
    error.data = payload;
    error.retryAfter = retryAfter;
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

  async getPhotoTypes(fieldVerificationTypeId) {
    const query = fieldVerificationTypeId ? `?fieldVerificationTypeId=${encoded(fieldVerificationTypeId)}` : '';
    const response = await apiFetch(`${API_BASE}/FieldVerificationPhotoTypeMaster${query}`);
    return readResponse(response);
  },

  async getFields(fieldVerificationTypeId) {
    const query = fieldVerificationTypeId ? `?fieldVerificationTypeId=${encoded(fieldVerificationTypeId)}` : '';
    const response = await apiFetch(`${API_BASE}/FieldVerificationFieldMaster${query}`);
    return readResponse(response);
  },

  async updateFields(fieldVerificationId, payload) {
    const response = await apiFetch(`${API_BASE}/field-verification/${encoded(fieldVerificationId)}/fields`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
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

  async getFiReportDocument(applicationProductDetailsId, fieldVerificationId) {
    const response = await apiFetch(
      `${API_BASE}/ApplicationDocuments/application/${encoded(applicationProductDetailsId)}/application-pdf?documentType=FI_REPORT&fieldVerificationId=${encoded(fieldVerificationId)}`,
    );
    if (response.status === 404) return null;
    return readResponse(response);
  },

  async uploadFiReportPdf(formData) {
    const response = await apiFetch(`${API_BASE}/ApplicationDocuments/application-pdf`, {
      method: 'POST',
      body: formData,
    });
    return readResponse(response);
  },

  async replaceFiReportPdf(documentId, formData) {
    const response = await apiFetch(`${API_BASE}/ApplicationDocuments/${encoded(documentId)}/application-pdf`, {
      method: 'PUT',
      body: formData,
    });
    return readResponse(response);
  },

  async downloadFiReportPdf(documentId, fallbackFileName = 'FI_Report.pdf') {
    const response = await apiFetch(`${API_BASE}/ApplicationDocuments/${encoded(documentId)}/download`);
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(text || `Unable to download FI Report PDF (${response.status})`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fallbackFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  async getFiReportPdfBlob(documentId, { signal } = {}) {
    const response = await apiFetch(`${API_BASE}/ApplicationDocuments/${encoded(documentId)}/download`, { signal });
    if (!response.ok) {
      const text = await response.text().catch(() => '');
      throw new Error(text || `Unable to load FI Report PDF (${response.status})`);
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error('The stored FI Report PDF is empty.');
    return { blob, contentType: response.headers.get('content-type') || blob.type || 'application/pdf' };
  },
};

export function isFieldVerificationNotFound(error) {
  return Number(error?.status || error?.response?.status) === 404;
}

export default fieldVerificationService;
