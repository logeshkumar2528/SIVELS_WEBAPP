import axiosInstance from '../api/axiosInstance';
import { getAccessToken, LOGOUT_EVENT_KEY, TAB_USER_KEY } from '../auth/tokenStore';
import { PERMISSIONS_CHANGED_EVENT } from '../auth/permissions';

const historyCache = new Map();
const historyInFlight = new Map();
let sessionKey = '';
let historyRevision = 0;

function fingerprint(value) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0;
  }
  return String(hash >>> 0);
}

function currentSessionKey() {
  let user = {};
  try {
    const raw = sessionStorage.getItem(TAB_USER_KEY) || localStorage.getItem('sivels_currentUser');
    user = raw ? JSON.parse(raw) : {};
  } catch {
    user = {};
  }
  const role = String(user?.roleCode || user?.role || '').trim().toUpperCase();
  const identity = user?.userId ?? user?.id ?? user?.rmId ?? user?.agentId ?? '';
  const token = getAccessToken() || '';
  return token ? `${role}:${identity}:${fingerprint(token)}` : 'anonymous';
}

function syncSession() {
  const next = currentSessionKey();
  if (next !== sessionKey) {
    historyCache.clear();
    historyInFlight.clear();
    sessionKey = next;
    historyRevision += 1;
  }
  return next;
}

function toList(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  return value.data || value.value || value.items || value.result || [];
}

function firstValue(row, ...keys) {
  for (const key of keys) {
    if (row?.[key] !== undefined && row?.[key] !== null && row?.[key] !== '') return row[key];
  }
  return undefined;
}

function normalizeHistoryRecord(row) {
  const applicationProductDetailsId = firstValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  const applicantSequence = firstValue(row, 'applicantSequence', 'ApplicantSequence');
  const historyId = firstValue(
    row,
    'applicationDocumentHistoryId',
    'ApplicationDocumentHistoryId',
    'historyId',
    'HistoryId',
    'documentVersionHistoryId',
    'DocumentVersionHistoryId',
  );
  return {
    ...row,
    historyId,
    applicationProductDetailsId,
    applicantSequence: applicantSequence === undefined ? undefined : Number(applicantSequence),
    documentId: firstValue(row, 'agentCustomerDocumentId', 'AgentCustomerDocumentId', 'applicationKYCDocumentId', 'ApplicationKYCDocumentId'),
    documentTypeId: firstValue(row, 'documentTypeId', 'DocumentTypeId'),
    documentTypeCode: firstValue(row, 'documentTypeCode', 'DocumentTypeCode'),
    documentType: firstValue(row, 'documentType', 'DocumentType', 'documentTypeCode', 'DocumentTypeCode', 'documentTypeName', 'DocumentTypeName'),
    fileName: firstValue(row, 'fileName', 'FileName', 'originalFileName', 'OriginalFileName'),
    filePath: firstValue(row, 'filePath', 'FilePath', 'documentPath', 'DocumentPath'),
    mimeType: firstValue(row, 'contentType', 'ContentType', 'mimeType', 'MimeType'),
    isOriginal: firstValue(row, 'isOriginal', 'IsOriginal'),
    isCurrent: firstValue(row, 'isCurrent', 'IsCurrent'),
    versionNumber: firstValue(row, 'versionNumber', 'VersionNumber', 'versionNo', 'VersionNo'),
    recordedAt: firstValue(row, 'createdAt', 'CreatedAt', 'recordedAt', 'RecordedAt', 'updatedAt', 'UpdatedAt'),
  };
}

function historyUrl(applicationProductDetailsId, applicantSequence) {
  const base = `/ApplicationDocumentHistory/application/${encodeURIComponent(applicationProductDetailsId)}`;
  return applicantSequence === undefined || applicantSequence === null || applicantSequence === ''
    ? base
    : `${base}?applicantSequence=${encodeURIComponent(applicantSequence)}`;
}

export async function getApplicationDocumentHistory(applicationProductDetailsId, applicantSequence) {
  const productId = Number(applicationProductDetailsId);
  if (!Number.isInteger(productId) || productId <= 0) throw new Error('A valid application product is required to load document history.');
  const activeSession = syncSession();
  const sequenceKey = applicantSequence === undefined || applicantSequence === null || applicantSequence === ''
    ? 'all'
    : String(Number(applicantSequence));
  const key = `${activeSession}|${productId}|${sequenceKey}`;
  if (historyCache.has(key)) return historyCache.get(key);
  if (historyInFlight.has(key)) return historyInFlight.get(key);

  const requestRevision = historyRevision;
  const request = axiosInstance.get(historyUrl(productId, applicantSequence))
    .then((response) => {
      if (activeSession !== syncSession() || requestRevision !== historyRevision) {
        throw new Error('The authenticated session or document history changed while loading document history.');
      }
      const records = toList(response?.data).map(normalizeHistoryRecord);
      historyCache.set(key, records);
      return records;
    })
    .finally(() => {
      if (historyInFlight.get(key) === request) historyInFlight.delete(key);
    });

  historyInFlight.set(key, request);
  return request;
}

export async function downloadApplicationDocumentHistory(customerId, historyId) {
  const id = Number(customerId);
  if (!Number.isInteger(id) || id <= 0 || historyId === undefined || historyId === null || historyId === '') {
    throw new Error('A valid customer and document history record are required.');
  }
  const activeSession = syncSession();
  const response = await axiosInstance.get(
    `/ApplicationDocumentHistory/customer/${encodeURIComponent(id)}/${encodeURIComponent(historyId)}/download`,
    { responseType: 'blob' },
  );
  if (activeSession !== syncSession()) throw new Error('The authenticated session changed while downloading document history.');
  return {
    blob: response?.data,
    contentType: response?.headers?.['content-type'] || response?.data?.type || '',
    contentDisposition: response?.headers?.['content-disposition'] || '',
  };
}

export function invalidateApplicationDocumentHistory(applicationProductDetailsId, applicantSequence) {
  historyRevision += 1;
  const productId = String(applicationProductDetailsId ?? '');
  const sequence = applicantSequence === undefined || applicantSequence === null || applicantSequence === ''
    ? null
    : String(Number(applicantSequence));
  for (const key of historyCache.keys()) {
    const marker = `|${productId}|`;
    if (!key.includes(marker)) continue;
    const cachedSequence = key.slice(key.indexOf(marker) + marker.length);
    if (sequence === null || cachedSequence === sequence || cachedSequence === 'all') historyCache.delete(key);
  }
  for (const key of historyInFlight.keys()) {
    const marker = `|${productId}|`;
    if (!key.includes(marker)) continue;
    const cachedSequence = key.slice(key.indexOf(marker) + marker.length);
    if (sequence === null || cachedSequence === sequence || cachedSequence === 'all') historyInFlight.delete(key);
  }
}

export function clearApplicationDocumentHistoryCache() {
  historyCache.clear();
  historyInFlight.clear();
  sessionKey = '';
  historyRevision += 1;
}

if (typeof window !== 'undefined') {
  window.addEventListener(LOGOUT_EVENT_KEY, clearApplicationDocumentHistoryCache);
  window.addEventListener(PERMISSIONS_CHANGED_EVENT, clearApplicationDocumentHistoryCache);
  window.addEventListener('storage', (event) => {
    if (
      event.key === null ||
      event.key === LOGOUT_EVENT_KEY ||
      event.key === TAB_USER_KEY ||
      event.key === 'sivels_currentUser' ||
      event.key === 'authToken' ||
      event.key === 'refreshToken'
    ) clearApplicationDocumentHistoryCache();
  });
}

export default {
  getApplicationDocumentHistory,
  downloadApplicationDocumentHistory,
  invalidateApplicationDocumentHistory,
  clearApplicationDocumentHistoryCache,
};
