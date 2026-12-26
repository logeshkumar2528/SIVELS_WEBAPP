import axiosInstance from '../api/axiosInstance';
import { getStoredUser } from '../auth/session';
import {
  getAccessToken,
  LOGOUT_EVENT_KEY,
  TAB_USER_KEY,
} from '../auth/tokenStore';
import { PERMISSIONS_CHANGED_EVENT } from '../auth/permissions';

const NO_GUARANTOR_MESSAGE = 'This application has no guarantor';
const MAX_CACHE_ENTRIES = 32;

const recordCache = new Map();
const recordInFlight = new Map();
let cacheGeneration = 0;

function hasValue(value) {
  return value !== undefined && value !== null && value !== '';
}

function pick(row, ...keys) {
  if (!row || typeof row !== 'object') return undefined;
  for (const key of keys) {
    if (hasValue(row[key])) return row[key];
  }
  return undefined;
}

function unwrapRecord(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  for (const key of ['data', 'value', 'result']) {
    if (payload[key] && typeof payload[key] === 'object' && !Array.isArray(payload[key])) {
      return payload[key];
    }
  }
  return payload;
}

function unwrapList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  for (const key of ['data', 'value', 'items', 'result']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return [];
}

function positiveId(value, label) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    const error = new Error(`Invalid ${label}.`);
    error.code = 'INVALID_GUARANTOR_CONTEXT';
    throw error;
  }
  return id;
}

function sameId(left, right) {
  return hasValue(left) && hasValue(right) && Number(left) === Number(right);
}

function normalizeSessionValue(value) {
  return String(value ?? '').trim().toLowerCase();
}

function getSessionScope() {
  const user = getStoredUser() || {};
  const token = getAccessToken() || '';
  const role = normalizeSessionValue(pick(user, 'role', 'Role', 'userRole', 'UserRole'));
  const identity = normalizeSessionValue(
    pick(user, 'id', 'Id', 'userId', 'UserId', 'employeeId', 'EmployeeId', 'email', 'Email')
  );
  const tokenFingerprint = token ? `${token.length}:${token.slice(-16)}` : 'no-token';
  return `${role}|${identity}|${tokenFingerprint}`;
}

let lastSessionScope = null;

function ensureSessionScope() {
  const scope = getSessionScope();
  if (lastSessionScope !== null && lastSessionScope !== scope) {
    recordCache.clear();
    recordInFlight.clear();
    cacheGeneration += 1;
  }
  lastSessionScope = scope;
  return scope;
}

function cacheKey(kind, scope, values) {
  return [scope, kind, ...values.map((value) => String(value))].join('|');
}

function trimCache() {
  while (recordCache.size > MAX_CACHE_ENTRIES) {
    recordCache.delete(recordCache.keys().next().value);
  }
}

async function cachedRequest(key, loader) {
  ensureSessionScope();
  if (recordCache.has(key)) return recordCache.get(key);
  if (recordInFlight.has(key)) return recordInFlight.get(key);

  const requestGeneration = cacheGeneration;
  const requestSessionScope = lastSessionScope;
  let request;
  request = Promise.resolve()
    .then(loader)
    .then((value) => {
      if (requestGeneration !== cacheGeneration || getSessionScope() !== requestSessionScope) {
        const error = new Error('The authenticated session changed while loading guarantor data.');
        error.code = 'STALE_GUARANTOR_SESSION';
        throw error;
      }
      recordCache.set(key, value);
      trimCache();
      return value;
    })
    .finally(() => {
      if (recordInFlight.get(key) === request) recordInFlight.delete(key);
    });

  recordInFlight.set(key, request);
  return request;
}

function invalidateMatching(predicate) {
  cacheGeneration += 1;
  for (const key of [...recordCache.keys()]) {
    if (predicate(key)) recordCache.delete(key);
  }
  for (const key of [...recordInFlight.keys()]) {
    if (predicate(key)) recordInFlight.delete(key);
  }
}

function responseMessage(payload) {
  if (typeof payload === 'string') return payload;
  const record = unwrapRecord(payload);
  return String(pick(record, 'message', 'Message', 'title', 'Title', 'error', 'Error') || '');
}

function normalizeAddress(value) {
  if (!value || typeof value !== 'object') return value || null;
  return {
    ...value,
    addressLine1: pick(value, 'addressLine1', 'AddressLine1', 'line1', 'Line1'),
    addressLine2: pick(value, 'addressLine2', 'AddressLine2', 'line2', 'Line2'),
    landmark: pick(value, 'landmark', 'Landmark'),
    city: pick(value, 'city', 'City'),
    state: pick(value, 'state', 'State'),
    pincode: pick(value, 'pincode', 'Pincode', 'pinCode', 'PinCode'),
  };
}

export function normalizeGuarantorRecord(row) {
  const record = unwrapRecord(row) || {};
  return {
    ...record,
    guarantorId: pick(record, 'guarantorId', 'GuarantorId', 'GuarantorID', 'id', 'Id'),
    agentCustomerId: pick(record, 'agentCustomerId', 'AgentCustomerId', 'AgentCustomerID', 'customerId', 'CustomerId'),
    applicationProductDetailsId: pick(
      record,
      'applicationProductDetailsId',
      'ApplicationProductDetailsId',
      'ApplicationProductDetailsID'
    ),
    isActive: pick(record, 'isActive', 'IsActive') === true,
    address: normalizeAddress(pick(record, 'address', 'Address')),
    currentAddress: normalizeAddress(pick(record, 'currentAddress', 'CurrentAddress')),
    aadhaarAddress: normalizeAddress(
      pick(record, 'aadhaarAddress', 'AadhaarAddress', 'address', 'Address')
    ),
  };
}

export function validateGuarantorRecord(row, context) {
  const guarantor = normalizeGuarantorRecord(row);
  if (!hasValue(guarantor.guarantorId)
    || !sameId(guarantor.agentCustomerId, context.agentCustomerId)
    || !sameId(guarantor.applicationProductDetailsId, context.applicationProductDetailsId)
    || guarantor.isActive !== true) {
    const error = new Error('The guarantor response did not match the requested application.');
    error.code = 'INVALID_GUARANTOR_RESPONSE';
    throw error;
  }
  return guarantor;
}

function makeRequestError(response, fallback) {
  const error = new Error(fallback);
  error.status = response?.status;
  error.code = 'GUARANTOR_REQUEST_FAILED';
  return error;
}

export async function getActiveApplicationGuarantor({
  agentCustomerId,
  applicationProductDetailsId,
}) {
  const customerId = positiveId(agentCustomerId, 'customer ID');
  const productId = positiveId(applicationProductDetailsId, 'application product details ID');
  const scope = ensureSessionScope();
  const key = cacheKey('active', scope, [customerId, productId]);

  return cachedRequest(key, async () => {
    const response = await axiosInstance.get(
      `/ApplicationGuarantor/by-application/${encodeURIComponent(productId)}`,
      { validateStatus: (status) => status >= 200 && status < 300 || status === 404 }
    );
    if (response.status === 404) {
      if (responseMessage(response.data).toLowerCase().includes(NO_GUARANTOR_MESSAGE.toLowerCase())) {
        return { state: 'absent', guarantor: null };
      }
      throw makeRequestError(response, 'Unable to resolve the application guarantor.');
    }
    if (!response || response.status < 200 || response.status >= 300) {
      throw makeRequestError(response, 'Unable to resolve the application guarantor.');
    }
    return {
      state: 'available',
      guarantor: validateGuarantorRecord(response.data, { agentCustomerId: customerId, applicationProductDetailsId: productId }),
    };
  });
}

export async function getGuarantorDetails(guarantorId, context) {
  const id = positiveId(guarantorId, 'guarantor ID');
  const customerId = positiveId(context.agentCustomerId, 'customer ID');
  const productId = positiveId(context.applicationProductDetailsId, 'application product details ID');
  const scope = ensureSessionScope();
  const key = cacheKey('details', scope, [id, customerId, productId]);
  return cachedRequest(key, async () => {
    const response = await axiosInstance.get(`/ApplicationGuarantor/${encodeURIComponent(id)}`);
    if (response.status < 200 || response.status >= 300) {
      throw makeRequestError(response, 'Unable to load guarantor details.');
    }
    return validateGuarantorRecord(response.data, { agentCustomerId: customerId, applicationProductDetailsId: productId });
  });
}

export async function getGuarantorAadhaarDetails(guarantorId, context) {
  const id = positiveId(guarantorId, 'guarantor ID');
  const customerId = positiveId(context.agentCustomerId, 'customer ID');
  const productId = positiveId(context.applicationProductDetailsId, 'application product details ID');
  const scope = ensureSessionScope();
  const key = cacheKey('aadhaar', scope, [id, customerId, productId]);
  return cachedRequest(key, async () => {
    const response = await axiosInstance.get(`/AadhaarKyc/details/guarantor/${encodeURIComponent(id)}`);
    if (response.status < 200 || response.status >= 300) {
      throw makeRequestError(response, 'Unable to load guarantor Aadhaar details.');
    }
    const aadhaar = unwrapRecord(response.data) || {};
    const responseGuarantorId = pick(aadhaar, 'guarantorId', 'GuarantorId', 'GuarantorID');
    const responseCustomerId = pick(aadhaar, 'agentCustomerId', 'AgentCustomerId', 'AgentCustomerID');
    const responseProductId = pick(
      aadhaar,
      'applicationProductDetailsId',
      'ApplicationProductDetailsId',
      'ApplicationProductDetailsID'
    );
    if ((hasValue(responseGuarantorId) && !sameId(responseGuarantorId, id))
      || (hasValue(responseCustomerId) && !sameId(responseCustomerId, customerId))
      || (hasValue(responseProductId) && !sameId(responseProductId, productId))) {
      const error = new Error('The guarantor Aadhaar response did not match the requested owner.');
      error.code = 'INVALID_GUARANTOR_AADHAAR_RESPONSE';
      throw error;
    }
    return aadhaar;
  });
}

function normalizeGuarantorDocument(row, context) {
  const id = pick(row, 'customerDocumentProofId', 'CustomerDocumentProofId', 'id', 'Id');
  const rowGuarantorId = pick(row, 'guarantorId', 'GuarantorId', 'GuarantorID');
  const rowSequence = Object.prototype.hasOwnProperty.call(row || {}, 'applicantSequence')
    ? row.applicantSequence
    : row?.ApplicantSequence;
  if (!hasValue(id)
    || !sameId(rowGuarantorId, context.guarantorId)
    || !sameId(pick(row, 'agentCustomerId', 'AgentCustomerId'), context.agentCustomerId)
    || !sameId(pick(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'ApplicationProductDetailsID'), context.applicationProductDetailsId)
    || rowSequence !== null
    || pick(row, 'isActive', 'IsActive') !== true) {
    const error = new Error('The guarantor document response did not match the requested owner.');
    error.code = 'INVALID_GUARANTOR_DOCUMENT_RESPONSE';
    throw error;
  }
  return {
    ...row,
    source: 'GuarantorCustomerDocumentProof',
    ownerType: 'guarantor',
    customerDocumentProofId: id,
    guarantorId: rowGuarantorId,
    agentCustomerId: pick(row, 'agentCustomerId', 'AgentCustomerId'),
    applicationProductDetailsId: pick(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'ApplicationProductDetailsID'),
    applicantSequence: null,
    isActive: true,
    isVerified: pick(row, 'isVerified', 'IsVerified') === true,
    documentTypeId: pick(row, 'documentTypeId', 'DocumentTypeId'),
    documentTypeName: pick(row, 'documentTypeName', 'DocumentTypeName'),
    proofId: pick(row, 'proofId', 'ProofId'),
    proofName: pick(row, 'proofName', 'ProofName'),
    originalFileName: pick(row, 'originalFileName', 'OriginalFileName'),
    fileName: pick(row, 'fileName', 'FileName'),
    filePath: pick(row, 'filePath', 'FilePath'),
    contentType: pick(row, 'contentType', 'ContentType'),
  };
}

export async function getGuarantorDocuments({ guarantorId, agentCustomerId, applicationProductDetailsId }) {
  const id = positiveId(guarantorId, 'guarantor ID');
  const customerId = positiveId(agentCustomerId, 'customer ID');
  const productId = positiveId(applicationProductDetailsId, 'application product details ID');
  const scope = ensureSessionScope();
  const key = cacheKey('documents', scope, [id, customerId, productId]);
  return cachedRequest(key, async () => {
    const response = await axiosInstance.get(
      `/customerdocumentproof?guarantorId=${encodeURIComponent(id)}`
    );
    if (response.status < 200 || response.status >= 300) {
      throw makeRequestError(response, 'Unable to load guarantor documents.');
    }
    return unwrapList(response.data).map((row) => normalizeGuarantorDocument(row, {
      guarantorId: id,
      agentCustomerId: customerId,
      applicationProductDetailsId: productId,
    }));
  });
}

export function invalidateGuarantorCache({ agentCustomerId, applicationProductDetailsId, guarantorId } = {}) {
  const customerId = hasValue(agentCustomerId) ? String(agentCustomerId) : null;
  const productId = hasValue(applicationProductDetailsId) ? String(applicationProductDetailsId) : null;
  const id = hasValue(guarantorId) ? String(guarantorId) : null;
  invalidateMatching((key) => {
    // Cache keys end with the exact context tuple. The product ID is the final
    // segment and the customer ID is the preceding segment. Active records do
    // not contain a guarantor ID; details, Aadhaar and document records do.
    const segments = key.split('|');
    const keyProductId = segments[segments.length - 1];
    const keyCustomerId = segments[segments.length - 2];
    const candidateKind = segments[segments.length - 3];
    const knownKinds = ['active', 'details', 'aadhaar', 'documents'];
    const keyKind = knownKinds.includes(candidateKind)
      ? candidateKind
      : segments[segments.length - 4];
    const keyGuarantorId = keyKind === 'active' ? null : candidateKind;
    if (customerId && keyCustomerId !== customerId) return false;
    if (productId && keyProductId !== productId) return false;
    if (id && keyGuarantorId && keyGuarantorId !== id) return false;
    return true;
  });
}

if (typeof window !== 'undefined') {
  const clear = () => {
    recordCache.clear();
    recordInFlight.clear();
    cacheGeneration += 1;
    lastSessionScope = null;
  };
  window.addEventListener(PERMISSIONS_CHANGED_EVENT, clear);
  window.addEventListener(LOGOUT_EVENT_KEY, clear);
  window.addEventListener('storage', (event) => {
    if (!event.key || event.key === TAB_USER_KEY || event.key === LOGOUT_EVENT_KEY) clear();
  });
}

