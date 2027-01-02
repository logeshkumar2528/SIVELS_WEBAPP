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

function mutationError(message, code = 'GUARANTOR_MUTATION_NOT_AUTHORIZED') {
  const error = new Error(message);
  error.code = code;
  return error;
}

function mutationContext(context = {}) {
  const user = getStoredUser() || {};
  const roleCode = normalizeSessionValue(
    pick(user, 'roleCode', 'RoleCode', 'role', 'Role', 'userRole', 'UserRole')
  ).replace(/[^a-z0-9]/g, '_').toUpperCase();
  const permissions = Array.isArray(user.permissions)
    ? user.permissions.map((permission) => String(permission).trim().toUpperCase())
    : null;
  const status = Number(pick(
    context,
    'status',
    'applicationStatus',
    'applicationStatusId',
    'workflowStatusId',
    'editStateStatus',
  ));
  const canEditApplication = context.canEditApplication === true
    || context.editState?.canEditApplication === true;
  const canReplaceDocuments = context.canReplaceDocuments === true
    || context.editState?.canReplaceDocuments === true;

  if (roleCode !== 'BACK_OFFICE' && roleCode !== 'BACKOFFICE') {
    throw mutationError('Only an authorized Back Office user may change guarantor data.');
  }
  if (!permissions || !permissions.includes('APPLICATIONS.EDIT')) {
    throw mutationError('Back Office application-edit permission is required for guarantor changes.');
  }
  if (status !== 2 || !canEditApplication) {
    throw mutationError('Guarantor changes are available only while the application is editable.');
  }
  return { canReplaceDocuments, user };
}

function requireDocumentMutationContext(context, { replace = false } = {}) {
  const result = mutationContext(context);
  const permissions = Array.isArray(result.user?.permissions)
    ? result.user.permissions.map((permission) => String(permission).trim().toUpperCase())
    : [];
  if (!permissions.includes('DOCUMENTS.EDIT')) {
    throw mutationError('Back Office document-edit permission is required for guarantor documents.');
  }
  if (replace && result.canReplaceDocuments !== true) {
    throw mutationError('Guarantor document replacement is not authorized for this application.');
  }
  return result;
}

function requireGuarantorContext(guarantorId, context) {
  return {
    guarantorId: positiveId(guarantorId, 'guarantor ID'),
    agentCustomerId: positiveId(context?.agentCustomerId, 'customer ID'),
    applicationProductDetailsId: positiveId(
      context?.applicationProductDetailsId,
      'application product details ID'
    ),
  };
}

function validateOwnedPayload(payload, context, { requireGuarantor = true } = {}) {
  const record = unwrapRecord(payload) || {};
  const responseGuarantorId = pick(record, 'guarantorId', 'GuarantorId', 'GuarantorID');
  const responseCustomerId = pick(record, 'agentCustomerId', 'AgentCustomerId', 'AgentCustomerID');
  const responseProductId = pick(
    record,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
    'ApplicationProductDetailsID'
  );
  if ((requireGuarantor && (!hasValue(responseGuarantorId) || !sameId(responseGuarantorId, context.guarantorId)))
    || !hasValue(responseCustomerId)
    || !sameId(responseCustomerId, context.agentCustomerId)
    || !hasValue(responseProductId)
    || !sameId(responseProductId, context.applicationProductDetailsId)) {
    throw mutationError('The guarantor response did not match the requested application.', 'INVALID_GUARANTOR_RESPONSE');
  }
  return payload;
}

function validateGuarantorBankPayload(payload, context, expectedBankId = null) {
  const record = unwrapRecord(payload) || {};
  const bankId = pick(record, 'guarantorBankDetailsId', 'GuarantorBankDetailsId');
  const responseGuarantorId = pick(record, 'guarantorId', 'GuarantorId', 'GuarantorID');
  const responseCustomerId = pick(record, 'agentCustomerId', 'AgentCustomerId', 'AgentCustomerID');
  const responseProductId = pick(
    record,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
    'ApplicationProductDetailsID'
  );
  if (!hasValue(bankId)
    || (hasValue(expectedBankId) && !sameId(bankId, expectedBankId))
    || !sameId(responseGuarantorId, context.guarantorId)
    || (hasValue(responseCustomerId) && !sameId(responseCustomerId, context.agentCustomerId))
    || (hasValue(responseProductId) && !sameId(responseProductId, context.applicationProductDetailsId))) {
    throw mutationError(
      'The Guarantor bank response did not match the requested owner.',
      'INVALID_GUARANTOR_BANK_RESPONSE'
    );
  }
  return { ...record, guarantorBankDetailsId: bankId };
}

function validateGuarantorPrefillPayload(payload, context) {
  const record = unwrapRecord(payload) || {};
  const responseGuarantorId = pick(record, 'guarantorId', 'GuarantorId', 'GuarantorID');
  if (hasValue(responseGuarantorId) && !sameId(responseGuarantorId, context.guarantorId)) {
    throw mutationError(
      'The guarantor Aadhaar prefill response did not match the requested Guarantor.',
      'INVALID_GUARANTOR_PREFILL_RESPONSE'
    );
  }
  return payload;
}

function validateGuarantorPersonalInformationPayload(payload, context) {
  const record = unwrapRecord(payload) || {};
  const responseGuarantorId = pick(record, 'guarantorId', 'GuarantorId', 'GuarantorID');
  const responseCustomerId = pick(record, 'agentCustomerId', 'AgentCustomerId', 'AgentCustomerID');
  const responseProductId = pick(
    record,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
    'ApplicationProductDetailsID'
  );
  if (!hasValue(responseGuarantorId) || !sameId(responseGuarantorId, context.guarantorId)
    || (hasValue(responseCustomerId) && !sameId(responseCustomerId, context.agentCustomerId))
    || (hasValue(responseProductId) && !sameId(responseProductId, context.applicationProductDetailsId))) {
    throw mutationError(
      'The guarantor personal information response did not match the requested application.',
      'INVALID_GUARANTOR_PERSONAL_INFORMATION_RESPONSE'
    );
  }
  return payload;
}

function validateGuarantorEmploymentIncomePayload(payload, context) {
  const record = unwrapRecord(payload) || {};
  const responseGuarantorId = pick(record, 'guarantorId', 'GuarantorId', 'GuarantorID');
  const responseCustomerId = pick(record, 'agentCustomerId', 'AgentCustomerId', 'AgentCustomerID');
  const responseProductId = pick(
    record,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
    'ApplicationProductDetailsID'
  );
  if (!hasValue(responseGuarantorId) || !sameId(responseGuarantorId, context.guarantorId)
    || (hasValue(responseCustomerId) && !sameId(responseCustomerId, context.agentCustomerId))
    || (hasValue(responseProductId) && !sameId(responseProductId, context.applicationProductDetailsId))) {
    throw mutationError(
      'The guarantor employment and income response did not match the requested application.',
      'INVALID_GUARANTOR_EMPLOYMENT_RESPONSE'
    );
  }
  return payload;
}

function validateGuarantorDeclarationPayload(payload, context) {
  const record = unwrapRecord(payload) || {};
  const responseGuarantorId = pick(record, 'guarantorId', 'GuarantorId', 'GuarantorID');
  const responseCustomerId = pick(record, 'agentCustomerId', 'AgentCustomerId', 'AgentCustomerID');
  const responseProductId = pick(
    record,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
    'ApplicationProductDetailsID'
  );
  if (!hasValue(responseGuarantorId)
    || !sameId(responseGuarantorId, context.guarantorId)
    || (hasValue(responseCustomerId) && !sameId(responseCustomerId, context.agentCustomerId))
    || (hasValue(responseProductId) && !sameId(responseProductId, context.applicationProductDetailsId))) {
    throw mutationError(
      'The Guarantor declaration response did not match the requested application.',
      'INVALID_GUARANTOR_DECLARATION_RESPONSE'
    );
  }
  return payload;
}

function validateGuarantorAddressPrefillPayload(payload, context) {
  const record = unwrapRecord(payload) || {};
  const responseGuarantorId = pick(record, 'guarantorId', 'GuarantorId', 'GuarantorID');
  const responseCustomerId = pick(record, 'agentCustomerId', 'AgentCustomerId', 'AgentCustomerID');
  const responseProductId = pick(
    record,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
    'ApplicationProductDetailsID'
  );
  if (!hasValue(responseGuarantorId) || !sameId(responseGuarantorId, context.guarantorId)
    || (hasValue(responseCustomerId) && !sameId(responseCustomerId, context.agentCustomerId))
    || (hasValue(responseProductId) && !sameId(responseProductId, context.applicationProductDetailsId))) {
    throw mutationError(
      'The guarantor address prefill response did not match the requested application.',
      'INVALID_GUARANTOR_ADDRESS_PREFILL_RESPONSE'
    );
  }
  return payload;
}

async function requestJson(method, url, payload, fallback) {
  const response = await axiosInstance.request({
    method,
    url,
    ...(payload === undefined ? {} : { data: payload }),
  });
  if (response.status < 200 || response.status >= 300) {
    throw makeRequestError(response, fallback);
  }
  return response.status === 204 ? null : response.data;
}

function invalidateAfterMutation(context, guarantorId) {
  invalidateGuarantorCache({
    agentCustomerId: context.agentCustomerId,
    applicationProductDetailsId: context.applicationProductDetailsId,
    guarantorId,
  });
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

export async function createGuarantor(payload, context) {
  mutationContext(context);
  const productId = positiveId(payload?.applicationProductDetailsId, 'application product details ID');
  const expectedProductId = positiveId(context?.applicationProductDetailsId, 'application product details ID');
  if (productId !== expectedProductId) {
    throw mutationError('The guarantor payload did not match the selected application.', 'INVALID_GUARANTOR_CONTEXT');
  }
  const response = await requestJson('post', '/ApplicationGuarantor', payload, 'Unable to create guarantor details.');
  const guarantor = validateGuarantorRecord(response, {
    agentCustomerId: context.agentCustomerId,
    applicationProductDetailsId: expectedProductId,
  });
  invalidateAfterMutation(context, guarantor.guarantorId);
  return guarantor;
}

export async function updateGuarantor(guarantorId, payload, context) {
  mutationContext(context);
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'put',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}`,
    payload,
    'Unable to update guarantor details.'
  );
  const guarantor = validateGuarantorRecord(response, ids);
  invalidateAfterMutation(context, ids.guarantorId);
  return guarantor;
}

export async function removeGuarantor(guarantorId, context) {
  mutationContext(context);
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'delete',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}`,
    undefined,
    'Unable to remove guarantor details.'
  );
  invalidateAfterMutation(context, ids.guarantorId);
  return response;
}

export async function initiateGuarantorAadhaar(guarantorId, aadhaarNumber, context) {
  mutationContext(context);
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'post',
    '/AadhaarKyc/initiate',
    { guarantorId: ids.guarantorId, aadhaarNumber },
    'Unable to initiate guarantor Aadhaar OTP.'
  );
  // The OTP initiation response is an acknowledgement and does not carry an
  // ownership DTO. The validated guarantor context above is the ownership
  // guard for this guarantor-scoped endpoint.
  return response;
}

export async function verifyGuarantorAadhaar(guarantorId, otp, context) {
  mutationContext(context);
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'post',
    '/AadhaarKyc/verify',
    { guarantorId: ids.guarantorId, otp },
    'Unable to verify guarantor Aadhaar OTP.'
  );
  invalidateAfterMutation(context, ids.guarantorId);
  // Verification returns an acknowledgement in the current contract; the
  // request is already bound to the validated guarantor context.
  return response;
}

export async function getGuarantorAadhaarPrefill(guarantorId, context) {
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'get',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/aadhaar-prefill`,
    undefined,
    'Unable to load guarantor Aadhaar prefill.'
  );
  return validateGuarantorPrefillPayload(response, ids);
}

export async function getGuarantorPersonalInformation(guarantorId, context) {
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'get',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/personal-information`,
    undefined,
    'Unable to load guarantor personal information.'
  );
  return validateGuarantorPersonalInformationPayload(response, ids);
}

export async function updateGuarantorPersonalInformation(guarantorId, payload, context) {
  mutationContext(context);
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'put',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/personal-information`,
    payload,
    'Unable to save guarantor personal information.'
  );
  const result = validateGuarantorPersonalInformationPayload(response, ids);
  invalidateAfterMutation(context, ids.guarantorId);
  return result;
}

export async function getGuarantorAddressPrefill(guarantorId, context) {
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'get',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/address-prefill`,
    undefined,
    'Unable to load guarantor address prefill.'
  );
  return validateGuarantorAddressPrefillPayload(response, ids);
}

export async function updateGuarantorAddress(guarantorId, payload, context) {
  mutationContext(context);
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'put',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/current-address`,
    payload,
    'Unable to save guarantor address.'
  );
  const result = validateOwnedPayload(response, ids);
  invalidateAfterMutation(context, ids.guarantorId);
  return result;
}

export async function getGuarantorEmploymentIncome(guarantorId, context) {
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'get',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/employment-income`,
    undefined,
    'Unable to load guarantor employment and income details.'
  );
  return validateGuarantorEmploymentIncomePayload(response, ids);
}

export async function updateGuarantorEmploymentIncome(guarantorId, payload, context) {
  mutationContext(context);
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'put',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/employment-income`,
    payload,
    'Unable to save guarantor employment and income details.'
  );
  const result = validateGuarantorEmploymentIncomePayload(response, ids);
  invalidateAfterMutation(context, ids.guarantorId);
  return result;
}

export async function getGuarantorBanks(guarantorId, context) {
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'get',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/banks`,
    undefined,
    'Unable to load guarantor bank details.'
  );
  const responseRows = Array.isArray(response)
    ? response
    : [response?.data, response?.value, response?.items, response?.result].find(Array.isArray);
  if (Array.isArray(responseRows)) {
    if (responseRows.length === 0) return [];
    return responseRows.map((row) => validateGuarantorBankPayload(row, ids));
  }
  return validateGuarantorBankPayload(response, ids);
}

function childMutationContext(guarantorId, context) {
  mutationContext(context);
  return requireGuarantorContext(guarantorId, context);
}

export async function createGuarantorBank(guarantorId, payload, context) {
  const ids = childMutationContext(guarantorId, context);
  const response = await requestJson(
    'post',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/banks`,
    payload,
    'Unable to save guarantor bank details.'
  );
  invalidateAfterMutation(context, ids.guarantorId);
  return validateGuarantorBankPayload(response, ids);
}

export async function updateGuarantorBank(guarantorId, bankDetailsId, payload, context) {
  const ids = childMutationContext(guarantorId, context);
  const bankId = positiveId(bankDetailsId, 'bank details ID');
  const response = await requestJson(
    'put',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/banks/${encodeURIComponent(bankId)}`,
    payload,
    'Unable to update guarantor bank details.'
  );
  invalidateAfterMutation(context, ids.guarantorId);
  return validateGuarantorBankPayload(response, ids, bankId);
}

export async function removeGuarantorBank(guarantorId, bankDetailsId, context) {
  const ids = childMutationContext(guarantorId, context);
  const bankId = positiveId(bankDetailsId, 'bank details ID');
  const response = await requestJson(
    'delete',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/banks/${encodeURIComponent(bankId)}`,
    undefined,
    'Unable to remove guarantor bank details.'
  );
  invalidateAfterMutation(context, ids.guarantorId);
  return response;
}

async function guarantorNestedMutation(guarantorId, path, method, payload, context, fallback) {
  const ids = childMutationContext(guarantorId, context);
  const response = await requestJson(method, path, payload, fallback);
  invalidateAfterMutation(context, ids.guarantorId);
  return validateOwnedPayload(response, ids);
}

export const createGuarantorLoan = (guarantorId, bankDetailsId, payload, context) =>
  guarantorNestedMutation(
    guarantorId,
    `/ApplicationGuarantor/${encodeURIComponent(positiveId(guarantorId, 'guarantor ID'))}/banks/${encodeURIComponent(positiveId(bankDetailsId, 'bank details ID'))}/loans`,
    'post',
    payload,
    context,
    'Unable to save guarantor loan details.'
  );

export const updateGuarantorLoan = (guarantorId, loanId, payload, context) =>
  guarantorNestedMutation(
    guarantorId,
    `/ApplicationGuarantor/${encodeURIComponent(positiveId(guarantorId, 'guarantor ID'))}/loans/${encodeURIComponent(positiveId(loanId, 'loan ID'))}`,
    'put',
    payload,
    context,
    'Unable to update guarantor loan details.'
  );

export const removeGuarantorLoan = async (guarantorId, loanId, context) => {
  const ids = childMutationContext(guarantorId, context);
  const response = await requestJson(
    'delete',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/loans/${encodeURIComponent(positiveId(loanId, 'loan ID'))}`,
    undefined,
    'Unable to remove guarantor loan details.'
  );
  invalidateAfterMutation(context, ids.guarantorId);
  return response;
};

export const createGuarantorCreditCard = (guarantorId, bankDetailsId, payload, context) =>
  guarantorNestedMutation(
    guarantorId,
    `/ApplicationGuarantor/${encodeURIComponent(positiveId(guarantorId, 'guarantor ID'))}/banks/${encodeURIComponent(positiveId(bankDetailsId, 'bank details ID'))}/credit-cards`,
    'post',
    payload,
    context,
    'Unable to save guarantor credit card details.'
  );

export const updateGuarantorCreditCard = (guarantorId, cardId, payload, context) =>
  guarantorNestedMutation(
    guarantorId,
    `/ApplicationGuarantor/${encodeURIComponent(positiveId(guarantorId, 'guarantor ID'))}/credit-cards/${encodeURIComponent(positiveId(cardId, 'credit card ID'))}`,
    'put',
    payload,
    context,
    'Unable to update guarantor credit card details.'
  );

export const removeGuarantorCreditCard = async (guarantorId, cardId, context) => {
  const ids = childMutationContext(guarantorId, context);
  const response = await requestJson(
    'delete',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/credit-cards/${encodeURIComponent(positiveId(cardId, 'credit card ID'))}`,
    undefined,
    'Unable to remove guarantor credit card details.'
  );
  invalidateAfterMutation(context, ids.guarantorId);
  return response;
};

export async function getGuarantorDeclaration(guarantorId, context) {
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'get',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/declaration`,
    undefined,
    'Unable to load guarantor declaration.'
  );
  return validateGuarantorDeclarationPayload(response, ids);
}

export async function completeGuarantorDeclaration(guarantorId, context) {
  mutationContext(context);
  const ids = requireGuarantorContext(guarantorId, context);
  const response = await requestJson(
    'post',
    `/ApplicationGuarantor/${encodeURIComponent(ids.guarantorId)}/declaration-complete`,
    { applicationProductDetailsId: ids.applicationProductDetailsId },
    'Unable to complete guarantor declaration.'
  );
  invalidateAfterMutation(context, ids.guarantorId);
  return validateGuarantorDeclarationPayload(response, ids);
}

function documentFormData({ agentCustomerId, applicationProductDetailsId, guarantorId, documentTypeId, proofId, file, verificationTypeCode }) {
  const formData = new FormData();
  formData.append('agentCustomerId', String(agentCustomerId));
  formData.append('applicationProductDetailsId', String(applicationProductDetailsId));
  formData.append('guarantorId', String(guarantorId));
  formData.append('documentTypeId', String(documentTypeId));
  formData.append('proofId', String(proofId));
  if (hasValue(verificationTypeCode)) formData.append('verificationTypeCode', String(verificationTypeCode));
  formData.append('file', file);
  return formData;
}

export async function uploadGuarantorDocument(details, context) {
  requireDocumentMutationContext(context, { replace: true });
  const ids = requireGuarantorContext(details?.guarantorId, context);
  if (!details?.file) throw mutationError('A guarantor document file is required.', 'INVALID_GUARANTOR_DOCUMENT');
  const formData = documentFormData({ ...details, ...ids });
  const response = await axiosInstance.post('/customerdocumentproof', formData);
  const result = normalizeGuarantorDocument(response.data?.data || response.data, ids);
  invalidateAfterMutation(context, ids.guarantorId);
  return result;
}

export async function replaceGuarantorDocument(documentId, file, context) {
  requireDocumentMutationContext(context, { replace: true });
  const id = positiveId(documentId, 'document ID');
  if (!file) throw mutationError('A guarantor document file is required.', 'INVALID_GUARANTOR_DOCUMENT');
  const formData = new FormData();
  formData.append('file', file);
  const response = await axiosInstance.put(`/customerdocumentproof/${encodeURIComponent(id)}`, formData);
  const ids = requireGuarantorContext(context.guarantorId, context);
  const result = normalizeGuarantorDocument(response.data?.data || response.data, ids);
  invalidateAfterMutation(context, ids.guarantorId);
  return result;
}

export async function deleteGuarantorDocument(documentId, context) {
  requireDocumentMutationContext(context, { replace: true });
  const id = positiveId(documentId, 'document ID');
  const ids = requireGuarantorContext(context.guarantorId, context);
  const response = await requestJson(
    'delete',
    `/customerdocumentproof/${encodeURIComponent(id)}`,
    undefined,
    'Unable to delete guarantor document.'
  );
  invalidateAfterMutation(context, ids.guarantorId);
  return response;
}

export async function verifyGuarantorDocument(documentId, payload, context) {
  requireDocumentMutationContext(context);
  const id = positiveId(documentId, 'document ID');
  const response = await requestJson(
    'put',
    `/customerdocumentproof/${encodeURIComponent(id)}/verify`,
    payload,
    'Unable to update guarantor document verification.'
  );
  const ids = requireGuarantorContext(context.guarantorId, context);
  const result = normalizeGuarantorDocument(response, ids);
  invalidateAfterMutation(context, ids.guarantorId);
  return result;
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

