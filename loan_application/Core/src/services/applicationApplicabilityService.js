import { API_BASE_URL } from '../api/apiConfig';
import { apiFetch } from '../api/apiFetch';
import { getStoredUser } from '../auth/session';
import { PERMISSIONS_CHANGED_EVENT } from '../auth/permissions';
import {
  getTabRole,
  LOGOUT_EVENT_KEY,
  TAB_USER_KEY,
} from '../auth/tokenStore';

export const APPLICATION_APPLICABILITY_STATES = Object.freeze([
  'loading',
  'resolved',
  'awaiting-product',
  'missing',
  'conflict',
  'invalid',
  'unauthorized',
  'request-failure',
]);

export const APPLICATION_APPLICABILITY_REQUEST_TIMEOUT_MS = 15_000;
export const APPLICATION_APPLICABILITY_CACHE_LIMIT = 64;

const MASTER_CACHE_LIMIT = 12;
const masterCache = new Map();
const masterInFlight = new Map();
const applicationCache = new Map();
const inFlightRequests = new Map();
let cacheGeneration = 0;
let listenersAttached = false;

function hasValue(value) {
  return value !== undefined && value !== null && String(value).trim() !== '';
}

function pick(record, ...keys) {
  if (!record || typeof record !== 'object') return undefined;
  for (const key of keys) {
    if (hasValue(record[key])) return record[key];
  }
  return undefined;
}

function normalizeString(value) {
  return hasValue(value) ? String(value).trim() : null;
}

function normalizeCode(value) {
  const code = normalizeString(value);
  return code ? code.toUpperCase() : null;
}

const FIELD_VERIFICATION_TYPE_TO_SECTION_CODE = Object.freeze({
  OFF: 'OFFICE_FI',
  PRO: 'PROPERTY_FI',
  RES: 'RESIDENCE_FI',
});

export function resolveFieldVerificationSectionCode(recordOrCode) {
  const rawCode = typeof recordOrCode === 'object' && recordOrCode !== null
    ? pick(recordOrCode, 'fieldVerificationTypeCode', 'FieldVerificationTypeCode', 'code', 'Code')
    : recordOrCode;
  return FIELD_VERIFICATION_TYPE_TO_SECTION_CODE[normalizeCode(rawCode)] || null;
}

function positiveId(value) {
  if (!hasValue(value)) return null;
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
}

function uniqueIds(values) {
  return [...new Set(values.map(positiveId).filter(Boolean))];
}

function sameId(left, right) {
  return positiveId(left) !== null && positiveId(left) === positiveId(right);
}

function unwrapObject(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  for (const key of ['data', 'value', 'result']) {
    const value = payload[key];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  }
  return payload;
}

function unwrapArray(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  for (const key of ['data', 'value', 'items', 'results', 'result']) {
    if (Array.isArray(payload[key])) return payload[key];
  }
  return null;
}

function sessionFingerprint() {
  const user = getStoredUser() || {};
  const role = normalizeCode(pick(user, 'roleCode', 'role', 'roleName')) || '';
  const identity = normalizeString(
    pick(user, 'userId', 'UserId', 'id', 'Id', 'staffId', 'StaffId', 'email', 'Email')
  ) || '';
  // Access and refresh tokens rotate during a valid session. They are deliberately not
  // part of the applicability identity; logout, account switching and role changes still
  // invalidate through their explicit user/session events and generation checks.
  return `${role}|${identity}|${getTabRole() || ''}`;
}

function isCurrentSession(scope, generation) {
  return generation === cacheGeneration && sessionFingerprint() === scope;
}

function normalizedStoredIdentity(raw) {
  try {
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return null;
    const role = normalizeCode(pick(parsed, 'roleCode', 'role', 'roleName')) || '';
    const identity = normalizeString(
      pick(parsed, 'userId', 'UserId', 'id', 'Id', 'staffId', 'StaffId', 'email', 'Email')
    ) || '';
    const permissions = Array.isArray(parsed.permissions)
      ? parsed.permissions.map((permission) => String(permission)).sort().join('|')
      : '';
    return `${role}|${identity}|${permissions}`;
  } catch {
    return null;
  }
}

function currentUserStorageChangeRequiresInvalidation(event) {
  if (event.key !== 'sivels_currentUser') return false;
  const previous = normalizedStoredIdentity(event.oldValue);
  const next = normalizedStoredIdentity(event.newValue);
  return previous === null || next === null || previous !== next;
}

function trimCache(cache, limit) {
  while (cache.size > limit) {
    cache.delete(cache.keys().next().value);
  }
}

function makeResult(state, identity, details = {}) {
  return {
    state,
    overallState: state,
    identity: { ...identity },
    classification: details.classification || null,
    collateral: details.collateral || null,
    fieldVerification: details.fieldVerification || null,
    sections: details.sections || [],
    rawSections: details.rawSections || [],
    errors: Array.isArray(details.errors) ? details.errors : [],
  };
}

function makeApplicabilityError(message, state = 'invalid', extra = {}) {
  const error = new Error(message);
  error.name = 'ApplicationApplicabilityError';
  error.state = state;
  Object.assign(error, extra);
  return error;
}

function normalizeIdentity(input = {}) {
  const productDetails = input.applicationProductDetails
    || input.productDetails
    || input.ApplicationProductDetails
    || null;
  const customerIds = uniqueIds([
    input.agentCustomerId,
    input.AgentCustomerId,
    input.customerId,
    input.CustomerId,
    productDetails?.agentCustomerId,
    productDetails?.AgentCustomerId,
  ]);
  const applicationProductDetailsIds = uniqueIds([
    input.applicationProductDetailsId,
    input.ApplicationProductDetailsId,
    productDetails?.applicationProductDetailsId,
    productDetails?.ApplicationProductDetailsId,
    productDetails?.ApplicationProductDetailsID,
  ]);
  const loanProductIds = uniqueIds([
    input.loanProductId,
    input.LoanProductId,
    productDetails?.loanProductId,
    productDetails?.LoanProductId,
  ]);

  return {
    agentCustomerId: customerIds[0] || null,
    applicationProductDetailsId: applicationProductDetailsIds[0] || null,
    loanProductId: loanProductIds[0] || null,
    productIdentityAmbiguous: input.productIdentityAmbiguous === true
      || input.isProductIdentityAmbiguous === true
      || customerIds.length > 1
      || applicationProductDetailsIds.length > 1
      || loanProductIds.length > 1,
  };
}

export function createApplicationApplicabilityLoadingState(identity = {}) {
  return makeResult('loading', normalizeIdentity(identity));
}

export function normalizeApplicationApplicabilityIdentity(identity = {}) {
  return normalizeIdentity(identity);
}

function validateIdentity(identity) {
  if (identity.productIdentityAmbiguous) {
    return makeApplicabilityError(
      'The selected application has conflicting product identity data.',
      'conflict'
    );
  }
  if (!identity.agentCustomerId) {
    return makeApplicabilityError('Customer identity is missing or invalid.', 'invalid');
  }
  if (!identity.applicationProductDetailsId || !identity.loanProductId) {
    return makeApplicabilityError(
      'The application product is not persisted or is still being resolved.',
      'awaiting-product'
    );
  }
  return null;
}

function requestKey(scope, identity) {
  return [
    scope,
    identity.agentCustomerId,
    identity.applicationProductDetailsId,
    identity.loanProductId,
  ].join('|');
}

function masterKey(scope, path) {
  return `${scope}|${path}`;
}

async function fetchJson(path) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timeoutId = null;
  const request = (async () => {
    const response = await apiFetch(
      `${API_BASE_URL}${path}`,
      controller ? { signal: controller.signal } : {}
    );
    if (response.status === 401 || response.status === 403) {
      throw makeApplicabilityError(
        'The authenticated session is not authorized to resolve application applicability.',
        'unauthorized',
        { status: response.status }
      );
    }
    if (!response.ok) {
      throw makeApplicabilityError(
        `Applicability request failed with HTTP ${response.status}.`,
        'request-failure',
        { status: response.status }
      );
    }
    try {
      return await response.json();
    } catch {
      throw makeApplicabilityError('Applicability response was not valid JSON.', 'invalid');
    }
  })();
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      controller?.abort();
      reject(makeApplicabilityError(
        `Applicability request timed out after ${APPLICATION_APPLICABILITY_REQUEST_TIMEOUT_MS}ms.`,
        'request-failure',
        { code: 'APPLICATION_APPLICABILITY_TIMEOUT' }
      ));
    }, APPLICATION_APPLICABILITY_REQUEST_TIMEOUT_MS);
  });

  try {
    return await Promise.race([request, timeout]);
  } catch (error) {
    if (error?.name === 'AbortError') {
      throw makeApplicabilityError('Applicability request was cancelled.', 'request-failure');
    }
    throw error;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}

async function getMasterList(path, scope, generation) {
  const key = masterKey(scope, path);
  const cached = masterCache.get(key);
  if (cached) return cached;
  const existing = masterInFlight.get(key);
  if (existing) return existing;

  let request;
  request = fetchJson(path)
    .then((data) => {
      if (!isCurrentSession(scope, generation)) {
        throw makeApplicabilityError(
          'The authenticated session changed while resolving application applicability.',
          'request-failure',
          { code: 'STALE_APPLICATION_APPLICABILITY_SESSION' }
        );
      }
      const rows = unwrapArray(data);
      if (!rows) {
        throw makeApplicabilityError(`The ${path} response was not a list.`, 'invalid');
      }
      masterCache.set(key, rows);
      trimCache(masterCache, MASTER_CACHE_LIMIT);
      return rows;
    })
    .finally(() => {
      if (masterInFlight.get(key) === request) masterInFlight.delete(key);
    });
  masterInFlight.set(key, request);
  return request;
}

function getMasterId(row, ...keys) {
  return positiveId(pick(row, ...keys));
}

function activeMasterRow(row, label) {
  const isActive = pick(row, 'isActive', 'IsActive');
  if (isActive !== true) {
    throw makeApplicabilityError(`${label} is missing or inactive.`, 'invalid');
  }
}

function resolveLoanClassification(identity, products, loanTypes) {
  const productRows = products
    .filter((row) => sameId(getMasterId(row, 'loanProductId', 'LoanProductId'), identity.loanProductId));
  if (productRows.length === 0) {
    throw makeApplicabilityError('The selected loan product is missing from LoanProductMaster.', 'missing');
  }
  if (productRows.length > 1) {
    throw makeApplicabilityError('LoanProductMaster returned multiple rows for the selected loan product.', 'conflict');
  }

  const product = productRows[0];
  activeMasterRow(product, 'Loan product');
  const loanTypeId = getMasterId(product, 'loanTypeId', 'LoanTypeId');
  if (!loanTypeId) {
    throw makeApplicabilityError('The selected loan product has no valid loan type.', 'invalid');
  }

  const typeRows = loanTypes
    .filter((row) => sameId(getMasterId(row, 'loanTypeId', 'LoanTypeId'), loanTypeId));
  if (typeRows.length === 0) {
    throw makeApplicabilityError('The selected loan type is missing from LoanTypeMaster.', 'missing');
  }
  if (typeRows.length > 1) {
    throw makeApplicabilityError('LoanTypeMaster returned multiple rows for the selected loan type.', 'conflict');
  }

  const loanType = typeRows[0];
  activeMasterRow(loanType, 'Loan type');
  const typeCode = normalizeCode(pick(loanType, 'typeCode', 'TypeCode', 'loanTypeCode', 'LoanTypeCode'));
  const typeName = normalizeString(pick(loanType, 'typeName', 'TypeName', 'loanTypeName', 'LoanTypeName'));
  if (!typeCode || !typeName) {
    throw makeApplicabilityError('LoanTypeMaster has incomplete classification data.', 'invalid');
  }

  return {
    state: 'resolved',
    loanProductId: identity.loanProductId,
    loanProductName: normalizeString(pick(product, 'productName', 'ProductName')),
    productCode: normalizeString(pick(product, 'productCode', 'ProductCode')),
    loanTypeId,
    loanTypeCode: typeCode,
    loanTypeName: typeName,
    product,
    loanType,
  };
}

function resolveCollateral(identity, collateralRows) {
  const matchingRows = collateralRows.filter((row) => (
    sameId(pick(row, 'loanProductId', 'LoanProductId'), identity.loanProductId)
  ));
  if (matchingRows.length === 0) {
    throw makeApplicabilityError(
      'No collateral configuration exists for the selected loan product.',
      'missing'
    );
  }

  const inactiveRows = matchingRows.filter((row) => (
    Object.prototype.hasOwnProperty.call(row, 'isActive')
      || Object.prototype.hasOwnProperty.call(row, 'IsActive')
  ) && pick(row, 'isActive', 'IsActive') === false);
  const invalidActivityRows = matchingRows.filter((row) => {
    const hasActivity = Object.prototype.hasOwnProperty.call(row, 'isActive')
      || Object.prototype.hasOwnProperty.call(row, 'IsActive');
    const value = hasActivity ? pick(row, 'isActive', 'IsActive') : undefined;
    return hasActivity && value !== true && value !== false;
  });
  if (invalidActivityRows.length > 0) {
    throw makeApplicabilityError('Collateral configuration has an invalid active flag.', 'invalid');
  }

  const eligibleRows = matchingRows.filter((row) => {
    const hasActivity = Object.prototype.hasOwnProperty.call(row, 'isActive')
      || Object.prototype.hasOwnProperty.call(row, 'IsActive');
    return !hasActivity || pick(row, 'isActive', 'IsActive') === true;
  });
  if (eligibleRows.length === 0) {
    throw makeApplicabilityError(
      inactiveRows.length > 0
        ? 'The selected loan product collateral configuration is inactive.'
        : 'No active collateral configuration exists for the selected loan product.',
      'missing'
    );
  }
  if (eligibleRows.length > 1) {
    throw makeApplicabilityError(
      'Multiple collateral configurations exist for the selected loan product.',
      'conflict'
    );
  }

  const row = eligibleRows[0];
  const required = pick(row, 'isCollateralRequired', 'IsCollateralRequired');
  if (typeof required !== 'boolean') {
    throw makeApplicabilityError(
      'Collateral configuration does not contain an explicit boolean requirement.',
      'invalid'
    );
  }
  return {
    state: 'resolved',
    loanProductId: identity.loanProductId,
    isCollateralRequired: required,
    record: row,
  };
}

function normalizeVerificationSection(row) {
  if (!row || typeof row !== 'object') {
    throw makeApplicabilityError('Verification section metadata contains an invalid row.', 'invalid');
  }
  const id = positiveId(pick(row, 'verificationSectionId', 'VerificationSectionId', 'id', 'Id'));
  const code = normalizeCode(pick(row, 'sectionCode', 'SectionCode', 'code', 'Code'));
  const name = normalizeString(pick(row, 'sectionName', 'SectionName', 'name', 'Name'));
  const sectionType = normalizeCode(pick(row, 'sectionType', 'SectionType'));
  // Keep the raw master step independent from the derived display number.
  // `stepNo` identifies the configured workflow section; `displayStepNo`
  // is only the current product-visible position.
  const stepValue = pick(row, 'stepNo', 'StepNo');
  const displayStepValue = pick(row, 'displayStepNo', 'DisplayStepNo');
  const displayOrderValue = pick(row, 'displayOrder', 'DisplayOrder', 'stepNo', 'StepNo');
  const stepNo = positiveId(stepValue);
  const displayOrder = positiveId(displayOrderValue);
  const mandatory = pick(row, 'isMandatory', 'IsMandatory');

  if (!id || !code || !name || !sectionType || !stepNo || !displayOrder || typeof mandatory !== 'boolean') {
    throw makeApplicabilityError('Verification section metadata is incomplete.', 'invalid');
  }

  return {
    ...row,
    verificationSectionId: id,
    sectionCode: code,
    sectionName: name,
    sectionType,
    documentTypeCode: normalizeCode(pick(row, 'documentTypeCode', 'DocumentTypeCode')),
    stepNo,
    displayStepNo: positiveId(displayStepValue) || stepNo,
    displayOrder,
    isMandatory: mandatory,
  };
}

function resolveFieldVerification(identity, classification, payload) {
  const response = unwrapObject(payload);
  if (!response) {
    throw makeApplicabilityError('Applicable verification response was not an object.', 'invalid');
  }

  const responseProductId = positiveId(pick(
    response,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
    'ApplicationProductDetailsID'
  ));
  const responseLoanProductId = positiveId(pick(response, 'loanProductId', 'LoanProductId'));
  const responseLoanTypeId = positiveId(pick(response, 'loanTypeId', 'LoanTypeId'));
  const responseLoanTypeCode = normalizeCode(pick(
    response,
    'loanTypeCode',
    'LoanTypeCode',
    'typeCode',
    'TypeCode'
  ));
  const responseLoanTypeName = normalizeString(pick(
    response,
    'loanTypeName',
    'LoanTypeName',
    'typeName',
    'TypeName'
  ));

  if (!sameId(responseProductId, identity.applicationProductDetailsId)
    || !sameId(responseLoanProductId, identity.loanProductId)
    || !sameId(responseLoanTypeId, classification.loanTypeId)
    || responseLoanTypeCode !== classification.loanTypeCode
    || responseLoanTypeName !== classification.loanTypeName) {
    throw makeApplicabilityError(
      'Applicable verification response does not match the selected application product.',
      'conflict'
    );
  }

  const rawSections = response.sections ?? response.Sections;
  if (!Array.isArray(rawSections)) {
    throw makeApplicabilityError('Applicable verification response has no valid sections collection.', 'invalid');
  }
  const sections = rawSections.map(normalizeVerificationSection);
  const fieldVerificationSections = sections.filter((section) => section.sectionType === 'FI_FORM');
  return {
    state: 'resolved',
    applicable: fieldVerificationSections.length > 0,
    mandatorySections: fieldVerificationSections.filter((section) => section.isMandatory),
    optionalSections: fieldVerificationSections.filter((section) => !section.isMandatory),
    fieldVerificationSections,
    sections,
    rawSections,
  };
}

async function resolveUncached(identity, scope, generation) {
  const paths = {
    products: '/LoanProductMaster',
    loanTypes: '/LoanTypeMaster',
    collateral: '/LoanProductCollateralMaster',
    verificationSections: `/VerificationSectionMaster/applicable/${encodeURIComponent(identity.applicationProductDetailsId)}`,
  };
  const [products, loanTypes, collateralRows, verificationPayload] = await Promise.all([
    getMasterList(paths.products, scope, generation),
    getMasterList(paths.loanTypes, scope, generation),
    getMasterList(paths.collateral, scope, generation),
    fetchJson(paths.verificationSections),
  ]);

  if (!isCurrentSession(scope, generation)) {
    throw makeApplicabilityError(
      'The authenticated session changed while resolving application applicability.',
      'request-failure',
      { code: 'STALE_APPLICATION_APPLICABILITY_SESSION' }
    );
  }

  const classification = resolveLoanClassification(identity, products, loanTypes);
  const collateral = resolveCollateral(identity, collateralRows);
  const fieldVerification = resolveFieldVerification(identity, classification, verificationPayload);
  return makeResult('resolved', identity, {
    classification,
    collateral,
    fieldVerification,
    sections: fieldVerification.sections,
    rawSections: fieldVerification.rawSections,
  });
}

function errorResult(error, identity) {
  const state = APPLICATION_APPLICABILITY_STATES.includes(error?.state)
    ? error.state
    : 'request-failure';
  return makeResult(state, identity, {
    errors: [{
      code: error?.code || 'APPLICATION_APPLICABILITY_FAILED',
      message: error?.message || 'Unable to resolve application applicability.',
      status: error?.status ?? null,
    }],
  });
}

function invalidateAll() {
  cacheGeneration += 1;
  masterCache.clear();
  masterInFlight.clear();
  applicationCache.clear();
  for (const entry of inFlightRequests.values()) entry.invalidated = true;
  inFlightRequests.clear();
}

export function clearApplicationApplicabilityCache() {
  invalidateAll();
}

export function invalidateApplicationApplicability({
  agentCustomerId,
  applicationProductDetailsId,
  loanProductId,
} = {}) {
  const customerId = positiveId(agentCustomerId);
  const productDetailsId = positiveId(applicationProductDetailsId);
  const productId = positiveId(loanProductId);
  const matches = (key) => {
    const parts = key.split('|');
    const keyCustomer = Number(parts[parts.length - 3]);
    const keyProductDetails = Number(parts[parts.length - 2]);
    const keyProduct = Number(parts[parts.length - 1]);
    return (!customerId || keyCustomer === customerId)
      && (!productDetailsId || keyProductDetails === productDetailsId)
      && (!productId || keyProduct === productId);
  };
  for (const key of [...applicationCache.keys()]) {
    if (matches(key)) {
      applicationCache.delete(key);
    }
  }
  for (const key of [...inFlightRequests.keys()]) {
    if (matches(key)) {
      inFlightRequests.get(key).invalidated = true;
      inFlightRequests.delete(key);
    }
  }
}

export async function resolveApplicationApplicability(identityInput = {}, options = {}) {
  const identity = normalizeIdentity(identityInput);
  const identityError = validateIdentity(identity);
  if (identityError) return errorResult(identityError, identity);

  const scope = sessionFingerprint();
  const key = requestKey(scope, identity);
  if (!options.forceRefresh && applicationCache.has(key)) {
    return applicationCache.get(key);
  }

  const existing = !options.forceRefresh ? inFlightRequests.get(key) : null;
  if (existing) {
    const result = await existing.promise;
    if (options.signal?.aborted) return errorResult(makeApplicabilityError('Applicability request was cancelled.', 'request-failure'), identity);
    return result;
  }

  if (options.forceRefresh) {
    applicationCache.delete(key);
    const priorRequest = inFlightRequests.get(key);
    if (priorRequest) priorRequest.invalidated = true;
    inFlightRequests.delete(key);
  }

  const generation = cacheGeneration;
  const requestEntry = { invalidated: false, promise: null };
  const request = resolveUncached(identity, scope, generation)
    .then((result) => {
      if (!isCurrentSession(scope, generation)) {
        throw makeApplicabilityError(
          'The authenticated session changed while resolving application applicability.',
          'request-failure',
          { code: 'STALE_APPLICATION_APPLICABILITY_SESSION' }
        );
      }
      if (requestEntry.invalidated) {
        throw makeApplicabilityError(
          'Application applicability changed while the request was in flight.',
          'request-failure',
          { code: 'STALE_APPLICATION_APPLICABILITY_REQUEST' }
        );
      }
      applicationCache.set(key, result);
      trimCache(applicationCache, APPLICATION_APPLICABILITY_CACHE_LIMIT);
      return result;
    })
    .catch((error) => errorResult(error, identity))
    .finally(() => {
      if (inFlightRequests.get(key) === requestEntry) inFlightRequests.delete(key);
    });

  requestEntry.promise = request;
  inFlightRequests.set(key, requestEntry);
  const result = await request;
  if (options.signal?.aborted) {
    return errorResult(makeApplicabilityError('Applicability request was cancelled.', 'request-failure'), identity);
  }
  return result;
}

export function getApplicationApplicabilityCacheKey(identityInput = {}) {
  const identity = normalizeIdentity(identityInput);
  return requestKey(sessionFingerprint(), identity);
}

function attachListeners() {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;
  window.addEventListener(PERMISSIONS_CHANGED_EVENT, invalidateAll);
  window.addEventListener(LOGOUT_EVENT_KEY, invalidateAll);
  window.addEventListener('storage', (event) => {
    const tokenRemoved = (
      event.key === 'authToken'
      || event.key === 'refreshToken'
      || event.key?.startsWith('authToken_')
      || event.key?.startsWith('refreshToken_')
    ) && event.newValue === null;
    if (
      event.key === null
      || event.key === TAB_USER_KEY
      || event.key === LOGOUT_EVENT_KEY
      || currentUserStorageChangeRequiresInvalidation(event)
      || event.key?.startsWith('sivels_session_')
      || tokenRemoved
    ) {
      invalidateAll();
    }
  });
}

attachListeners();

