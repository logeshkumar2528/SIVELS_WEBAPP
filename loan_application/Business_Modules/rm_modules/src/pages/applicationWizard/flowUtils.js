import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import {
  getAccessToken,
  getTabRole,
  LOGOUT_EVENT_KEY,
  TAB_USER_KEY,
} from '../../../../../Core/src/auth/tokenStore';
import { PERMISSIONS_CHANGED_EVENT } from '../../../../../Core/src/auth/permissions';
import {
  agentDocumentCategory,
  applicationAgentDocumentsPath,
  findCurrentAgentDocument,
  getApplicationAgentCustomerDocuments,
  getApplicationKycRows,
  isApplicantOrCoApplicantDocument,
  isGuarantorDocument,
  isApplicantDocumentAbsence,
  readApplicationAgentDocuments,
} from '../../../../../Core/src/services/customerDocumentService';
import rmCustomerService from '../../services/rmCustomerService';
import { isExactApplicantDocumentTuple } from '../KycDocuments/kycDocumentState';

/**
 * Resolve the customer code for the selected application from the same
 * authoritative customer containers used by application hydration and the
 * application header. Conflicting non-empty values are ambiguous and must
 * fail closed instead of selecting stale application data.
 */
export function resolveCustomerCode(appData = {}) {
  const candidates = [
    appData?.customer?.customerCode,
    appData?.customer?.CustomerCode,
    appData?.Customer?.customerCode,
    appData?.Customer?.CustomerCode,
    appData?.customerCode,
    appData?.CustomerCode,
    appData?.raw?.customer?.customerCode,
    appData?.raw?.customer?.CustomerCode,
    appData?.raw?.Customer?.customerCode,
    appData?.raw?.Customer?.CustomerCode,
  ]
    .map((value) => String(value ?? '').trim())
    .filter(Boolean);

  const distinctCodes = [...new Set(candidates.map((value) => value.toUpperCase()))];
  return distinctCodes.length === 1 ? candidates[0] : '';
}

export const KNOWN_DB_ID_FIELDS = [
  'personalInformationId',
  'PersonalInformationId',
  'kycDocumentId',
  'applicationKYCDocumentId',
  'ApplicationKYCDocumentId',
  'addressDetailsId',
  'applicationAddressDetailsId',
  'ApplicationAddressDetailsId',
  'employmentIncomeDetailsId',
  'applicationEmploymentIncomeDetailsId',
  'ApplicationEmploymentIncomeDetailsId',
  'applicationBankExistingLoanDetailsId',
  'ApplicationBankExistingLoanDetailsId',
  'applicationCollateralDetailsId',
  'ApplicationCollateralDetailsId',
  'applicationReferenceDetailsId',
  'ApplicationReferenceDetailsId',
  'agentCustomerId',
  'AgentCustomerId',
  'rmCustomerId',
  'RmCustomerId',
  'rmId',
  'RmId',
  'RMId',
  'agentId',
  'AgentId',
  'createdBy',
  'CreatedBy',
  'createdByUserId',
  'CreatedByUserId',
  'createdByRole',
  'CreatedByRole',
  'applicationProductDetailsId',
  'ApplicationProductDetailsId',
];

export function mergeEntityObject(target = {}, source = {}) {
  if (!target && !source) return {};
  if (!target) return { ...source };
  if (!source) return { ...target };

  const result = { ...target };

  for (const [key, value] of Object.entries(source)) {
    if (value !== undefined) {
      result[key] = value;
    }
  }

  // Preserve all existing database IDs if missing or null in source
  for (const idField of KNOWN_DB_ID_FIELDS) {
    if (
      target[idField] !== undefined &&
      target[idField] !== null &&
      target[idField] !== '' &&
      (source[idField] === undefined || source[idField] === null || source[idField] === '')
    ) {
      result[idField] = target[idField];
    }
  }

  return result;
}

export function mergeApplicantArrays(targetArray = [], sourceArray = []) {
  const target = Array.isArray(targetArray) ? targetArray : [];
  const source = Array.isArray(sourceArray) ? sourceArray : [];
  const length = Math.max(target.length, source.length);

  const merged = [];
  for (let i = 0; i < length; i++) {
    const tItem = target[i] || {};
    const sItem = source[i] || {};

    const itemResult = mergeEntityObject(tItem, sItem);

    if (tItem.primaryBank || sItem.primaryBank) {
      itemResult.primaryBank = mergeEntityObject(tItem.primaryBank, sItem.primaryBank);
    }
    if (tItem.otherBank || sItem.otherBank) {
      itemResult.otherBank = mergeEntityObject(tItem.otherBank, sItem.otherBank);
    }
    if (tItem.current || sItem.current) {
      itemResult.current = mergeEntityObject(tItem.current, sItem.current);
    }
    if (tItem.mailing || sItem.mailing) {
      itemResult.mailing = mergeEntityObject(tItem.mailing, sItem.mailing);
    }

    merged.push(itemResult);
  }

  return merged;
}

export function mergeSectionData(targetSection = {}, sourceSection = {}) {
  if (!targetSection && !sourceSection) return {};
  if (!targetSection) return { ...sourceSection };
  if (!sourceSection) return { ...targetSection };

  const result = { ...targetSection, ...sourceSection };

  if (targetSection.applicant || sourceSection.applicant) {
    const tApp = targetSection.applicant || {};
    const sApp = sourceSection.applicant || {};
    result.applicant = mergeEntityObject(tApp, sApp);

    if (tApp.primaryBank || sApp.primaryBank) {
      result.applicant.primaryBank = mergeEntityObject(tApp.primaryBank, sApp.primaryBank);
    }
    if (tApp.otherBank || sApp.otherBank) {
      result.applicant.otherBank = mergeEntityObject(tApp.otherBank, sApp.otherBank);
    }
    if (tApp.current || sApp.current) {
      result.applicant.current = mergeEntityObject(tApp.current, sApp.current);
    }
    if (tApp.mailing || sApp.mailing) {
      result.applicant.mailing = mergeEntityObject(tApp.mailing, sApp.mailing);
    }
  }

  if (targetSection.primaryApplicant || sourceSection.primaryApplicant) {
    result.primaryApplicant = mergeEntityObject(targetSection.primaryApplicant, sourceSection.primaryApplicant);
  }

  if (targetSection.coApplicants || sourceSection.coApplicants) {
    result.coApplicants = mergeApplicantArrays(targetSection.coApplicants, sourceSection.coApplicants);
  }

  if (targetSection.primaryBank || sourceSection.primaryBank) {
    result.primaryBank = mergeEntityObject(targetSection.primaryBank, sourceSection.primaryBank);
  }
  if (targetSection.otherBank || sourceSection.otherBank) {
    result.otherBank = mergeEntityObject(targetSection.otherBank, sourceSection.otherBank);
  }

  if (targetSection.propertyOne || sourceSection.propertyOne) {
    result.propertyOne = mergeEntityObject(targetSection.propertyOne, sourceSection.propertyOne);
  }
  if (targetSection.propertyTwo || sourceSection.propertyTwo) {
    const sP2 = sourceSection.propertyTwo;
    const isP2ExplicitlyCleared =
      sP2 &&
      sP2.applicationCollateralDetailsId === null &&
      (!sP2.typeOfProperty || String(sP2.typeOfProperty).trim() === '') &&
      (!sP2.usage || String(sP2.usage).trim() === '') &&
      (!sP2.locationAddress || String(sP2.locationAddress).trim() === '') &&
      (!sP2.estimatedValue || sP2.estimatedValue === '0' || Number(sP2.estimatedValue) === 0);

    if (isP2ExplicitlyCleared) {
      result.propertyTwo = { ...sP2 };
    } else {
      result.propertyTwo = mergeEntityObject(targetSection.propertyTwo, sourceSection.propertyTwo);
    }
  }

  if (targetSection.reference1 || sourceSection.reference1) {
    result.reference1 = mergeEntityObject(targetSection.reference1, sourceSection.reference1);
  }
  if (targetSection.reference2 || sourceSection.reference2) {
    result.reference2 = mergeEntityObject(targetSection.reference2, sourceSection.reference2);
  }

  return result;
}

export function getSectionState(appData, key, fallback = {}) {
  if (!appData) return fallback;

  let sectionVal = appData?.sections?.[key];
  let rootVal = appData?.[key];

  if (key === 'personalInformation') {
    sectionVal = sectionVal || appData?.sections?.registration?.personalInformation;
    rootVal = rootVal || appData?.registration?.personalInformation || appData?.registration;
  } else if (key === 'collateral') {
    sectionVal = sectionVal || appData?.sections?.collateralDetails;
    rootVal = rootVal || appData?.collateralDetails;
  } else if (key === 'scheduleCharges') {
    sectionVal = sectionVal || appData?.sections?.scheduleOfCharges;
    rootVal = rootVal || appData?.scheduleOfCharges;
  }

  if (sectionVal && rootVal) {
    return mergeSectionData(rootVal, sectionVal);
  }

  return sectionVal || rootVal || fallback;
}

export function buildSectionUpdate(appData, key, value) {
  const existingSection = getSectionState(appData, key, {});
  const mergedValue = mergeSectionData(existingSection, value);

  const updates = {
    sections: {
      ...(appData?.sections || {}),
      [key]: mergedValue,
    },
    [key]: mergedValue,
  };

  if (key === 'personalInformation') {
    updates.registration = {
      ...(appData?.registration || {}),
      personalInformation: mergedValue,
      primaryApplicant: mergedValue.applicant || mergedValue.primaryApplicant,
      coApplicants: mergedValue.coApplicants,
      coApplicantsCount: mergedValue.coApplicants?.length || 0,
    };
  } else if (key === 'collateral') {
    updates.collateralDetails = mergedValue;
  } else if (key === 'scheduleCharges') {
    updates.scheduleOfCharges = mergedValue;
  }

  return updates;
}

export function getApplicantCount(appData) {
  if (!appData) return 0;

  const direct =
    appData.coApplicantsCount !== undefined &&
    appData.coApplicantsCount !== null &&
    appData.coApplicantsCount !== ''
      ? Number(appData.coApplicantsCount)
      : (appData.noOfCoApplicants !== undefined &&
         appData.noOfCoApplicants !== null &&
         appData.noOfCoApplicants !== ''
        ? Number(appData.noOfCoApplicants)
        : null);

  if (direct !== null && Number.isFinite(direct)) {
    return Math.max(0, direct);
  }

  const personalSection = Number(appData?.sections?.personalInformation?.coApplicants?.length || 0);
  const personalReg = Number(appData?.registration?.personalInformation?.coApplicants?.length || 0);
  const personalRoot = Number(appData?.personalInformation?.coApplicants?.length || 0);
  const kycSection = Number(appData?.sections?.kycDocuments?.coApplicants?.length || 0);
  const kycRoot = Number(appData?.kycDocuments?.coApplicants?.length || 0);
  const addressSection = Number(appData?.sections?.addressDetails?.coApplicants?.length || 0);
  const addressRoot = Number(appData?.addressDetails?.coApplicants?.length || 0);
  const empSection = Number(appData?.sections?.employmentIncome?.coApplicants?.length || 0);
  const empRoot = Number(appData?.employmentIncome?.coApplicants?.length || 0);
  const bankSection = Number(appData?.sections?.bankExistingLoans?.coApplicants?.length || 0);
  const bankRoot = Number(appData?.bankExistingLoans?.coApplicants?.length || 0);
  const declSection = Number(appData?.sections?.declaration?.coApplicants?.length || 0);
  const declRoot = Number(appData?.declaration?.coApplicants?.length || 0);

  const maxArrayCount = Math.max(
    personalSection,
    personalReg,
    personalRoot,
    kycSection,
    kycRoot,
    addressSection,
    addressRoot,
    empSection,
    empRoot,
    bankSection,
    bankRoot,
    declSection,
    declRoot
  );

  return maxArrayCount;
}

export function createArray(length, mapper) {
  return Array.from({ length: Math.max(0, Number(length) || 0) }, (_, index) => mapper(index));
}

export function createPersonTemplate(overrides = {}) {
  return {
    personalInformationId: overrides.personalInformationId || null,
    relationshipWithApplicant: overrides.relationshipWithApplicant || '',
    title: overrides.title || '',
    firstName: overrides.firstName || '',
    middleName: overrides.middleName || '',
    lastName: overrides.lastName || '',
    fatherOrSpouseName: overrides.fatherOrSpouseName || '',
    mothersMaidenName: overrides.mothersMaidenName || '',
    dateOfBirth: overrides.dateOfBirth || '',
    religion: overrides.religion || '',
    category: overrides.category || '',
    gender: overrides.gender || '',
    maritalStatus: overrides.maritalStatus || '',
    mobileNo: overrides.mobileNo || '',
    emailId: overrides.emailId || '',
    panCardNo: overrides.panCardNo || '',
  };
}

export function createAddressTemplate(overrides = {}) {
  return {
    addressDetailsId: overrides.addressDetailsId || null,
    addressLine1: overrides.addressLine1 || '',
    addressLine2: overrides.addressLine2 || '',
    landmark: overrides.landmark || '',
    city: overrides.city || '',
    state: overrides.state || '',
    cityId: overrides.cityId ?? overrides.CityId ?? null,
    stateId: overrides.stateId ?? overrides.StateId ?? null,
    pincode: overrides.pincode || overrides.Pincode || overrides.postalCode || overrides.PostalCode || overrides.pinCode || overrides.PinCode || '',
    mailingSameAsCurrent: overrides.mailingSameAsCurrent || 'Yes',
  };
}

/**
 * Splits a full name string into structured firstName, middleName, and lastName.
 *
 * Rules:
 * - 0 words / empty: { firstName: '', middleName: '', lastName: '' }
 * - 1 word: { firstName: word1, middleName: '', lastName: '' }
 * - 2 words: { firstName: word1, middleName: '', lastName: word2 }
 * - 3+ words: { firstName: word1, middleName: words_between, lastName: last_word }
 *
 * @param {string} value - Raw full name
 * @returns {{ firstName: string, middleName: string, lastName: string }}
 */
export function splitFullName(value = '') {
  const parts = String(value || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (parts.length === 0) {
    return { firstName: '', middleName: '', lastName: '' };
  }

  if (parts.length === 1) {
    return { firstName: parts[0], middleName: '', lastName: '' };
  }

  if (parts.length === 2) {
    return { firstName: parts[0], middleName: '', lastName: parts[1] };
  }

  return {
    firstName: parts[0],
    middleName: parts.slice(1, -1).join(' '),
    lastName: parts[parts.length - 1],
  };
}

export function resolveApplicantName(appData = {}) {
  if (!appData) return 'Applicant';

  // Priority 1: Structured Personal Information applicant name (Highest Priority)
  const personalApplicant =
    appData.registration?.personalInformation?.applicant ||
    appData.registration?.primaryApplicant ||
    appData.sections?.personalInformation?.applicant ||
    appData.personalInformation?.applicant ||
    appData.sections?.registration?.personalInformation?.applicant;

  if (personalApplicant && typeof personalApplicant === 'object') {
    const parts = [
      personalApplicant.firstName,
      personalApplicant.middleName,
      personalApplicant.lastName,
    ]
      .map((part) => String(part || '').trim())
      .filter(Boolean);

    if (parts.length > 0) {
      return parts.join(' ');
    }
  }

  // Priority 2: Direct applicantDisplayName override
  const applicantDisplayName = String(appData.applicantDisplayName || '').trim();
  if (applicantDisplayName && applicantDisplayName !== 'Applicant') {
    return applicantDisplayName;
  }

  // Priority 3: Direct customer / applicant string fields
  const directCustomerName = String(appData.customerName || '').trim();
  if (directCustomerName && directCustomerName !== 'Applicant') {
    return directCustomerName;
  }

  const directFullName = String(appData.fullName || '').trim();
  if (directFullName && directFullName !== 'Applicant') {
    return directFullName;
  }

  const directApplicantName = String(appData.applicantName || '').trim();
  if (directApplicantName && directApplicantName !== 'Applicant') {
    return directApplicantName;
  }

  // Priority 4: Final fallback (NEVER agentName)
  return 'Applicant';
}

/**
 * Official Application Number Generator (Used ONCE during customer intake creation)
 * Algorithm: First 2 letters of Applicant Name + DOB Day (DD) + Last 3 digits of Mobile Number
 * Returns null if any required input is missing or invalid. Never invents fallback placeholders.
 */
export function generateOfficialAppId({ fullName = '', dateOfBirth = '', mobileNumber = '' } = {}) {
  const firstName = String(fullName || '').trim().split(/\s+/)[0] || '';
  if (firstName.length < 2) return null;
  const initials = firstName.slice(0, 2).toUpperCase();

  if (!dateOfBirth) return null;
  const dobStr = String(dateOfBirth).trim();
  // Match YYYY-MM-DD, YYYY/MM/DD, DD-MM-YYYY, DD/MM/YYYY
  const isoMatch = dobStr.match(/^\d{4}[-/]\d{1,2}[-/](\d{1,2})/);
  const dmyMatch = dobStr.match(/^(\d{1,2})[-/]\d{1,2}[-/]\d{4}/);
  let dayStr = '';
  if (isoMatch) {
    dayStr = isoMatch[1].padStart(2, '0');
  } else if (dmyMatch) {
    dayStr = dmyMatch[1].padStart(2, '0');
  } else {
    const d = new Date(dobStr);
    if (!isNaN(d.getTime())) {
      dayStr = String(d.getDate()).padStart(2, '0');
    }
  }
  if (!dayStr || dayStr === '00' || isNaN(Number(dayStr)) || Number(dayStr) < 1 || Number(dayStr) > 31) return null;

  const cleanMobile = String(mobileNumber || '').replace(/\D/g, '');
  if (cleanMobile.length < 3) return null;
  const mobileTail = cleanMobile.slice(-3);

  return `${initials}${dayStr}${mobileTail}`;
}

/**
 * Official Application Number Reader / Formatter
 * Priority: Returns the backend-persisted official appId (AgentAddCustomer.App_Id).
 * Does NOT regenerate/recalculate IDs on the fly. Fallback for historical empty records is 'N/A'.
 */
export function buildApplicationDisplayId(record = {}, fallbackId = '') {
  if (!record) return fallbackId || 'N/A';
  const existingAppId =
    record.appId ??
    record.AppId ??
    record.App_Id ??
    record.applicationNo ??
    record.ApplicationNo ??
    record.applicationNumber ??
    record.ApplicationNumber;

  if (existingAppId && typeof existingAppId === 'string' && existingAppId.trim() !== '') {
    const trimmed = existingAppId.trim();
    if (!trimmed.startsWith('APP-') && trimmed !== 'N/A' && trimmed !== '-') {
      return trimmed;
    }
  }

  return 'N/A';
}

/**
 * Helper to identify whether a document is an Aadhaar document.
 * Strictly verifies documentTypeId === 1, or name matches aadhaar/aadhar while excluding other types.
 */
export function isAadhaarDoc(doc) {
  if (!doc) return false;
  const typeCode = String(doc.documentTypeCode || doc.DocumentTypeCode || doc.code || '').toUpperCase().trim();
  if (typeCode === 'AADHAAR' || typeCode === 'AADHAR') return true;

  const typeName = String(doc.documentTypeName || doc.documentType || doc.DocumentTypeName || '').toLowerCase();
  if (
    typeName.includes('bank') ||
    typeName.includes('salary') ||
    typeName.includes('income') ||
    typeName.includes('photo') ||
    typeName.includes('profile') ||
    typeName.includes('pan')
  ) {
    return false;
  }
  return typeName.includes('aadhaar') || typeName.includes('aadhar');
}

// In-memory session caches to prevent duplicate requests and infinite lookup loops.
// These caches are never persisted to localStorage/sessionStorage.
const tupleLookupCache = new Map(); // key = `${session}:${prodDetailsId}:${seq}:${docTypeId}`
const rawBlobCache = new Map(); // key = `${session}:${url}` -> { promise, settled, lastUsed }
const agentCustDocsCache = new Map(); // key = `${session}:${custId}:${prodDetailsId}`
const customerProofRecordsCache = new Map(); // key = `${session}:${customerId}:${prodDetailsId}`
const customerProofCategoriesCache = new Map(); // key = `${session}`
const customerProofMastersCache = new Map(); // key = `${session}`
const customerProofBlobCache = new Map(); // key = `${session}:${customerId}:${prodDetailsId}:${proofId}:${version}`
const primaryApplicantDocumentsCache = new Map(); // key = `${session}:${customerId}:${prodDetailsId}`
const primaryApplicantKycRowsCache = new Map(); // key = `${session}:${prodDetailsId}` -> validated request promise
const primaryApplicantAgentRowsCache = new Map(); // key = `${session}:${customerId}:${prodDetailsId}` -> validated request promise
const MAX_CUSTOMER_PROOF_BLOB_CACHE = 24;
const MAX_DOCUMENT_METADATA_CACHE = 24;
const MAX_RAW_BLOB_CACHE = 48;
let activeDocumentSessionKey = null;
let documentSessionRevision = 0;

export const CUSTOMER_PROOFS_CHANGED_EVENT = 'sivels:rm-customer-proofs-changed';

function readSessionUser() {
  try {
    const tabUser = typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TAB_USER_KEY) : null;
    const raw = tabUser || (typeof localStorage !== 'undefined' ? localStorage.getItem('sivels_currentUser') : null);
    const user = raw ? JSON.parse(raw) : null;
    return user && typeof user === 'object' ? user : {};
  } catch {
    return {};
  }
}

function fingerprint(value) {
  let hash = 0;
  for (let index = 0; index < value.length; index += 1) {
    hash = ((hash << 5) - hash + value.charCodeAt(index)) | 0;
  }
  return String(hash >>> 0);
}

function getDocumentSessionKey() {
  const token = getAccessToken() || '';
  const user = readSessionUser();
  const role = String(user.roleCode || user.role || getTabRole() || '').trim().toUpperCase();
  const identity = user.rmId ?? user.RmId ?? user.userId ?? user.id ?? user.legacyId ?? '';
  const nextKey = token ? `${role}:${identity}:${fingerprint(token)}` : 'anonymous';

  if (activeDocumentSessionKey !== nextKey) {
    tupleLookupCache.clear();
    rawBlobCache.clear();
    agentCustDocsCache.clear();
    customerProofRecordsCache.clear();
    customerProofCategoriesCache.clear();
    customerProofMastersCache.clear();
    customerProofBlobCache.clear();
    primaryApplicantDocumentsCache.clear();
    primaryApplicantKycRowsCache.clear();
    primaryApplicantAgentRowsCache.clear();
    activeDocumentSessionKey = nextKey;
    documentSessionRevision += 1;
  }

  return nextKey;
}

/** Drops cached Agent document lists for one application product after its documents change. */
export function invalidateApplicationAgentDocuments(applicationProductDetailsId) {
  const suffix = `:${String(applicationProductDetailsId)}`;
  // Download URLs do not consistently carry the product identity, so clear the
  // session-local raw blob layer rather than risk serving a replaced file.
  rawBlobCache.clear();
  for (const key of agentCustDocsCache.keys()) {
    if (key.endsWith(suffix)) agentCustDocsCache.delete(key);
  }
  for (const key of primaryApplicantDocumentsCache.keys()) {
    if (key.endsWith(suffix)) primaryApplicantDocumentsCache.delete(key);
  }
  for (const key of primaryApplicantKycRowsCache.keys()) {
    if (key.endsWith(suffix)) primaryApplicantKycRowsCache.delete(key);
  }
  for (const key of primaryApplicantAgentRowsCache.keys()) {
    if (key.endsWith(suffix)) primaryApplicantAgentRowsCache.delete(key);
  }
}

function customerProofVersionKey(document = {}) {
  const versionId = document.documentVersionId
    ?? document.DocumentVersionId
    ?? document.versionId
    ?? document.VersionId
    ?? document.versionNumber
    ?? document.VersionNumber
    ?? '';
  const path = document.filePath ?? document.FilePath ?? document.documentPath ?? document.DocumentPath ?? '';
  const updated = document.updatedAt ?? document.UpdatedAt ?? document.modifiedAt ?? document.ModifiedAt ?? '';
  return [versionId, path, updated].map((value) => String(value || '')).join('|');
}

function cachedCustomerProofRequest(cache, key, factory, sessionKey, sessionRevision) {
  const existing = cache.get(key);
  if (existing) {
    if (existing.__sivelsCacheState) existing.__sivelsCacheState.lastUsed = Date.now();
    return existing;
  }

  let request;
  const cacheState = { settled: false, lastUsed: Date.now() };
  request = Promise.resolve()
    .then(factory)
    .then((value) => {
      if (documentSessionRevision !== sessionRevision || getDocumentSessionKey() !== sessionKey) {
        if (cache.get(key) === request) cache.delete(key);
        return null;
      }
      return value;
    })
    .catch((error) => {
      if (cache.get(key) === request) cache.delete(key);
      throw error;
    });
  request.__sivelsCacheState = cacheState;
  request.then(
    () => {
      cacheState.settled = true;
      trimSettledPromiseCache(cache, MAX_DOCUMENT_METADATA_CACHE);
    },
    () => {
      cacheState.settled = true;
      trimSettledPromiseCache(cache, MAX_DOCUMENT_METADATA_CACHE);
    },
  );
  cache.set(key, request);
  trimSettledPromiseCache(cache, MAX_DOCUMENT_METADATA_CACHE);
  return request;
}

function trimSettledPromiseCache(cache, maxEntries) {
  if (cache.size <= maxEntries) return;
  const evictable = [...cache.entries()]
    .filter(([, request]) => request?.__sivelsCacheState?.settled)
    .sort(([, left], [, right]) => (
      left.__sivelsCacheState.lastUsed - right.__sivelsCacheState.lastUsed
    ));
  while (cache.size > maxEntries && evictable.length > 0) {
    const [key] = evictable.shift();
    cache.delete(key);
  }
}

function setBoundedAgentDocumentCache(key, value) {
  agentCustDocsCache.delete(key);
  agentCustDocsCache.set(key, value);
  while (agentCustDocsCache.size > MAX_DOCUMENT_METADATA_CACHE) {
    const oldestKey = agentCustDocsCache.keys().next().value;
    if (oldestKey === undefined) break;
    agentCustDocsCache.delete(oldestKey);
  }
}

/** Loads validated Customer Proof metadata without downloading file content. */
export async function loadCustomerProofMetadata({ appId, applicationProductDetailsId, includeProofMasters = false }) {
  const sessionKey = getDocumentSessionKey();
  const sessionRevision = documentSessionRevision;
  const recordKey = `${sessionKey}:${String(appId ?? '')}:${String(applicationProductDetailsId ?? '')}`;
  const recordsPromise = cachedCustomerProofRequest(
    customerProofRecordsCache,
    recordKey,
    () => rmCustomerService.getApplicationCustomerProofs({
      agentCustomerId: appId,
      applicationProductDetailsId,
    }),
    sessionKey,
    sessionRevision,
  );
  const categoriesPromise = cachedCustomerProofRequest(
    customerProofCategoriesCache,
    sessionKey,
    () => rmCustomerService.getProofCategories(),
    sessionKey,
    sessionRevision,
  );
  const proofMastersPromise = includeProofMasters
    ? cachedCustomerProofRequest(
      customerProofMastersCache,
      sessionKey,
      () => rmCustomerService.getProofsByCategory(),
      sessionKey,
      sessionRevision,
    )
    : Promise.resolve([]);

  const [records, categories, proofMasters] = await Promise.all([
    recordsPromise,
    categoriesPromise.catch(() => []),
    proofMastersPromise.catch(() => []),
  ]);
  if (documentSessionRevision !== sessionRevision || getDocumentSessionKey() !== sessionKey) return null;
  return {
    records: Array.isArray(records) ? records : [],
    categories: Array.isArray(categories) ? categories : [],
    proofMasters: Array.isArray(proofMasters) ? proofMasters : [],
  };
}

/** Shares successful authenticated Customer Proof blobs while retaining per-consumer URL ownership. */
export async function downloadCustomerProofWithMeta(document = {}) {
  const proofId = document.id
    ?? document.customerDocumentProofId
    ?? document.CustomerDocumentProofId;
  if (proofId === undefined || proofId === null || proofId === '') return null;

  const sessionKey = getDocumentSessionKey();
  const sessionRevision = documentSessionRevision;
  const customerId = document.agentCustomerId ?? document.AgentCustomerId ?? '';
  const productId = document.applicationProductDetailsId ?? document.ApplicationProductDetailsId ?? '';
  const cacheKey = `${sessionKey}:${customerId}:${productId}:${proofId}:${customerProofVersionKey(document)}`;
  const cached = customerProofBlobCache.get(cacheKey);
  if (cached) {
    cached.lastUsed = Date.now();
    const result = await cached.promise;
    return documentSessionRevision === sessionRevision && getDocumentSessionKey() === sessionKey ? result : null;
  }

  let request;
  request = Promise.resolve()
    .then(() => rmCustomerService.downloadApplicationCustomerProof(proofId))
    .then((result) => {
      if (!result?.blob || result.blob.size === 0) throw new Error('The uploaded document is empty.');
      return result;
    })
    .catch((error) => {
      if (customerProofBlobCache.get(cacheKey)?.promise === request) customerProofBlobCache.delete(cacheKey);
      throw error;
    });
  customerProofBlobCache.set(cacheKey, { promise: request, lastUsed: Date.now() });
  if (customerProofBlobCache.size > MAX_CUSTOMER_PROOF_BLOB_CACHE) {
    const oldest = [...customerProofBlobCache.entries()]
      .sort(([, left], [, right]) => left.lastUsed - right.lastUsed)[0]?.[0];
    if (oldest) customerProofBlobCache.delete(oldest);
  }
  const result = await request;
  return documentSessionRevision === sessionRevision && getDocumentSessionKey() === sessionKey ? result : null;
}

export function invalidateApplicationCustomerProofMetadata(customerId, applicationProductDetailsId, proofId = null) {
  const suffix = `:${String(customerId ?? '')}:${String(applicationProductDetailsId ?? '')}`;
  for (const key of customerProofRecordsCache.keys()) {
    if (key.endsWith(suffix)) customerProofRecordsCache.delete(key);
  }
  for (const key of customerProofBlobCache.keys()) {
    if (proofId !== null && proofId !== undefined && proofId !== '' && !key.includes(`:${String(proofId)}:`)) continue;
    if (key.includes(suffix)) customerProofBlobCache.delete(key);
  }
  for (const key of primaryApplicantDocumentsCache.keys()) {
    if (key.includes(suffix)) primaryApplicantDocumentsCache.delete(key);
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CUSTOMER_PROOFS_CHANGED_EVENT, {
      detail: { customerId, applicationProductDetailsId, proofId },
    }));
  }
}

function clearDocumentCaches() {
  tupleLookupCache.clear();
  rawBlobCache.clear();
  agentCustDocsCache.clear();
  customerProofRecordsCache.clear();
  customerProofCategoriesCache.clear();
  customerProofMastersCache.clear();
  customerProofBlobCache.clear();
    primaryApplicantDocumentsCache.clear();
  primaryApplicantKycRowsCache.clear();
  primaryApplicantAgentRowsCache.clear();
  activeDocumentSessionKey = null;
  documentSessionRevision += 1;
}

if (typeof window !== 'undefined') {
  window.addEventListener(PERMISSIONS_CHANGED_EVENT, clearDocumentCaches);
  window.addEventListener('storage', (event) => {
    if (
      event.key === null ||
      event.key === LOGOUT_EVENT_KEY ||
      event.key === TAB_USER_KEY ||
      event.key === 'sivels_currentUser' ||
      event.key === 'authToken' ||
      event.key === 'refreshToken'
    ) {
      clearDocumentCaches();
    }
  });
}

/**
 * Downloads a document as a Blob from a given URL and converts it into a browser Object URL.
 * Treats 404 silently as an expected empty state without console logging.
 */
export async function fetchDocumentBlobAsUrl(url, headers = {}, fallbackFileName = '') {
  const meta = await fetchDocumentBlobWithMeta(url, headers, fallbackFileName);
  return meta?.url || null;
}

/**
 * Composite tuple lookup helper for applicant/co-applicant documents.
 * Treats 404 silently as an expected empty state and caches in-memory.
 */
export async function fetchApplicantDocumentTuple(finalBaseUrl, prodDetailsId, seq, docTypeId, headers = {}) {
  const sessionKey = getDocumentSessionKey();
  const sessionRevision = documentSessionRevision;
  const cacheKey = `${sessionKey}:${prodDetailsId}:${seq}:${docTypeId}`;
  if (tupleLookupCache.has(cacheKey)) {
    const cachedMeta = await tupleLookupCache.get(cacheKey);
    if (documentSessionRevision !== sessionRevision || getDocumentSessionKey() !== sessionKey || !cachedMeta?.blob) return null;
    return URL.createObjectURL(new Blob([cachedMeta.blob], { type: cachedMeta.mimeType }));
  }

  const lookupPromise = (async () => {
    try {
      const tupleRes = await apiFetch(
        `${finalBaseUrl}/ApplicationKYCDocuments/applicant-document?applicationProductDetailsId=${encodeURIComponent(prodDetailsId)}&applicantSequence=${encodeURIComponent(seq)}&documentTypeId=${encodeURIComponent(docTypeId)}`,
        { headers }
      );
      if (tupleRes.status === 404) {
        // The confirmed "no active document" answer is a cached empty state; any other 404
        // is a failure and is not cached.
        if (isApplicantDocumentAbsence(404, await tupleRes.clone().json().catch(() => null))) return null;
        tupleLookupCache.delete(cacheKey);
        return null;
      }
      if (!tupleRes.ok) {
        tupleLookupCache.delete(cacheKey);
        return null;
      }
      if (tupleRes.ok) {
        const contentType = tupleRes.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const tupleDoc = await tupleRes.json();
          const docPath = tupleDoc?.documentPath || tupleDoc?.DocumentPath || tupleDoc?.filePath || tupleDoc?.FilePath;
          if (docPath) {
            const cleanPath = String(docPath).replace(/^[\\/]+/, '').replace(/\\/g, '/');
            return loadRawDocumentMeta(
              `${finalBaseUrl}/ApplicationKYCDocuments/download?path=${encodeURIComponent(cleanPath)}`,
              headers,
              docPath,
              sessionKey,
              sessionRevision,
            );
          }
        } else {
          if (!loadPreview) {
            return {
              id: `application-${prodDetailsId}-${seq}-${resolvedTypeId}`,
              applicationProductDetailsId: prodDetailsId,
              applicantSequence: seq,
              documentTypeId: resolvedTypeId,
              documentTypeName: documentCategory,
              fileName: `${documentCategory || 'document'}`,
              downloadDocument: () => {
                const token = getAccessToken();
                return resolveFinancialDocument({
                  appData,
                  appId,
                  applicationProductDetailsId: prodDetailsId,
                  sequence: seq,
                  documentTypeId: resolvedTypeId,
                  documentCategory,
                  baseUrl: finalBaseUrl,
                  headers: token ? { Authorization: `Bearer ${token}` } : {},
                });
              },
            };
          }
          const blob = await tupleRes.blob();
          if (blob && blob.size > 0) {
            return { blob, mimeType: blob.type || 'image/jpeg' };
          }
        }
      }
    } catch {
      // A network failure is not an empty state; leave it uncached.
      tupleLookupCache.delete(cacheKey);
    }
    return null;
  })();

  tupleLookupCache.set(cacheKey, lookupPromise);
  const meta = await lookupPromise;
  if (documentSessionRevision !== sessionRevision || getDocumentSessionKey() !== sessionKey || !meta?.blob) return null;
  return URL.createObjectURL(new Blob([meta.blob], { type: meta.mimeType }));
}

/**
 * Resolves the latest Aadhaar document for Primary Applicant (applicantSequence 0).
 *
 * Contract:
 * 1. Resolve KYC row for applicantSequence = 0.
 * 2. Check canonical AadharDocumentPath (or aadharDocumentPath).
 * 3. If path is null/empty:
 *    - Return null immediately (no Aadhaar uploaded).
 *    - Do NOT call /{id}/aadhar.
 *    - Do NOT call generic applicant-document tuple endpoint.
 *    - Do NOT fallback to AgentCustomerDocument.
 * 4. If path exists:
 *    - Call dedicated endpoint /ApplicationKYCDocuments/{kycDocumentId}/aadhar.
 *    - If blob returned, return object URL.
 *    - Fallback: download via canonical path if dedicated endpoint is not available.
 */
export async function resolveLatestApplicantAadhaar({
  appData = {},
  appId = '',
  applicationProductDetailsId = null,
  baseUrl = '',
  headers = {},
}) {
  const finalBaseUrl = baseUrl || API_BASE_URL;

  // 1. Resolve Applicant KYC record (applicantSequence 0)
  const kycDocs = appData.sections?.kycDocuments || appData.kycDocuments || {};
  const applicantKyc = kycDocs.applicant || appData.applicantKyc || {};

  const aadharPath = (
    applicantKyc.aadharDocumentPath ||
    applicantKyc.AadharDocumentPath ||
    appData.aadharDocumentPath ||
    appData.AadharDocumentPath
  );

  // If path is null/empty, strictly return null (no preview, no /{id}/aadhar, no generic tuple, no AgentCustomerDocument fallback)
  if (!aadharPath || typeof aadharPath !== 'string' || !aadharPath.trim() || aadharPath.trim().toLowerCase() === 'null' || aadharPath.trim().toLowerCase() === 'undefined') {
    return null;
  }

  // 2. Path exists -> Fetch via dedicated endpoint /ApplicationKYCDocuments/{kycDocumentId}/aadhar
  const applicantKycId = (
    applicantKyc.kycDocumentId ||
    applicantKyc.applicationKYCDocumentId ||
    applicantKyc.ApplicationKYCDocumentId ||
    appData.kycDocumentId ||
    appData.applicationKYCDocumentId
  );

  if (applicantKycId && Number(applicantKycId) > 0) {
    const docMeta = await fetchDocumentBlobWithMeta(
      `${finalBaseUrl}/ApplicationKYCDocuments/${encodeURIComponent(applicantKycId)}/aadhar`,
      headers,
      aadharPath || 'aadhar.jpg'
    );
    if (docMeta) return docMeta;
  }

  // Fallback if dedicated endpoint blob fetch fails: download by canonical path
  const cleanPath = String(aadharPath).replace(/^[\\/]+/, '').replace(/\\/g, '/');
  const docMeta = await fetchDocumentBlobWithMeta(
    `${finalBaseUrl}/ApplicationKYCDocuments/download?path=${encodeURIComponent(cleanPath)}`,
    headers,
    aadharPath
  );
  return docMeta || null;
}

/**
 * Resolves the latest Aadhaar document for a specific Co-Applicant.
 *
 * Contract:
 * 1. Strict sequence isolation: Co-App 1 = sequence 1, Co-App 2 = sequence 2, etc.
 * 2. Resolve KYC row by real applicantSequence (seq = coIndex + 1).
 * 3. Check canonical AadharDocumentPath (or aadharDocumentPath).
 * 4. If missing/null/empty:
 *    - Return null immediately (no preview).
 *    - Do NOT call generic tuple lookup.
 *    - Do NOT call /{id}/aadhar.
 *    - Do NOT fallback to AgentCustomerDocument.
 * 5. If present:
 *    - Call dedicated endpoint /ApplicationKYCDocuments/{kycDocumentId}/aadhar.
 *    - If blob returned, return object URL.
 *    - Fallback: download via canonical path if dedicated endpoint is not available.
 */
export async function resolveLatestCoApplicantAadhaar({
  coKyc = {},
  coPersonalInfo = {},
  coIndex = 0,
  appData = {},
  appId = '',
  applicationProductDetailsId = null,
  baseUrl = '',
  headers = {},
}) {
  const finalBaseUrl = baseUrl || API_BASE_URL;
  const seq = coIndex + 1; // Co-App 1 = sequence 1, Co-App 2 = sequence 2

  // 1. Resolve Co-Applicant KYC Data from all possible contexts
  const resolvedCoKyc =
    (coKyc && Object.keys(coKyc).length > 0)
      ? coKyc
      : (appData?.sections?.kycDocuments?.coApplicants?.[coIndex] || appData?.kycDocuments?.coApplicants?.[coIndex] || {});

  const resolvedCoPersonalInfo =
    (coPersonalInfo && Object.keys(coPersonalInfo).length > 0)
      ? coPersonalInfo
      : (appData?.sections?.personalInformation?.coApplicants?.[coIndex] || appData?.personalInformation?.coApplicants?.[coIndex] || {});

  const aadharPath = (
    resolvedCoKyc.aadharDocumentPath ||
    resolvedCoKyc.AadharDocumentPath ||
    resolvedCoPersonalInfo.aadharDocumentPath ||
    resolvedCoPersonalInfo.AadharDocumentPath
  );

  // If path is missing/null/empty, strictly return null (no preview, no generic tuple, no /{id}/aadhar, no AgentCustomerDocument fallback)
  if (!aadharPath || typeof aadharPath !== 'string' || !aadharPath.trim() || aadharPath.trim().toLowerCase() === 'null' || aadharPath.trim().toLowerCase() === 'undefined') {
    return null;
  }

  // 2. Path exists -> Fetch via dedicated endpoint /ApplicationKYCDocuments/{kycDocumentId}/aadhar
  const kycId = (
    resolvedCoKyc.kycDocumentId ||
    resolvedCoKyc.applicationKYCDocumentId ||
    resolvedCoKyc.ApplicationKYCDocumentId ||
    resolvedCoPersonalInfo.kycDocumentId ||
    resolvedCoPersonalInfo.applicationKYCDocumentId ||
    resolvedCoPersonalInfo.ApplicationKYCDocumentId
  );

  if (kycId && Number(kycId) > 0) {
    const docMeta = await fetchDocumentBlobWithMeta(
      `${finalBaseUrl}/ApplicationKYCDocuments/${encodeURIComponent(kycId)}/aadhar`,
      headers,
      aadharPath || `co_applicant_${seq}_aadhar.jpg`
    );
    if (docMeta) return docMeta;
  }

  // Fallback if dedicated endpoint blob fetch fails: download by canonical path
  const cleanPath = String(aadharPath).replace(/^[\\/]+/, '').replace(/\\/g, '/');
  const docMeta = await fetchDocumentBlobWithMeta(
    `${finalBaseUrl}/ApplicationKYCDocuments/download?path=${encodeURIComponent(cleanPath)}`,
    headers,
    aadharPath
  );
  return docMeta || null;
}

// Backward-compatible aliases
export const loadApplicantAadhaarUrl = resolveLatestApplicantAadhaar;
export const loadCoApplicantAadhaarUrl = resolveLatestCoApplicantAadhaar;

/**
 * Downloads a document as a Blob from a given URL and converts it into a browser Object URL
 * along with format metadata (isPdf, mimeType).
 * Treats 404 silently as an expected empty state without console logging.
 */
export async function fetchDocumentBlobWithMeta(url, headers = {}, fallbackFileName = '') {
  if (!url) return null;
  const sessionKey = getDocumentSessionKey();
  const sessionRevision = documentSessionRevision;
  const meta = await loadRawDocumentMeta(url, headers, fallbackFileName, sessionKey, sessionRevision);
  if (documentSessionRevision !== sessionRevision || getDocumentSessionKey() !== sessionKey || !meta?.blob) return null;

  const typedBlob = new Blob([meta.blob], { type: meta.mimeType });
  const objectUrl = URL.createObjectURL(typedBlob);
  return { url: objectUrl, isPdf: meta.isPdf, mimeType: meta.mimeType };
}

async function loadRawDocumentMeta(
  url,
  headers = {},
  fallbackFileName = '',
  sessionKey = getDocumentSessionKey(),
  sessionRevision = documentSessionRevision,
) {
  if (!url) return null;
  const cacheKey = `${sessionKey}:${url}`;
  let entry = rawBlobCache.get(cacheKey);
  if (!entry) {
    entry = { promise: null, settled: false, lastUsed: Date.now() };
    const fetchPromise = (async () => {
      try {
        const res = await apiFetch(url, { headers });
        if (res.status === 404 || !res.ok) {
          return null;
        }
        const blob = await res.blob();
        if (!blob || blob.size === 0) return null;

        const ext = String(fallbackFileName || url).split('?')[0].split('.').pop()?.toLowerCase();
        let mimeType = blob.type || 'image/jpeg';
        if (mimeType === 'application/octet-stream' || !mimeType) {
          if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
          else if (ext === 'png') mimeType = 'image/png';
          else if (ext === 'webp') mimeType = 'image/webp';
          else if (ext === 'pdf') mimeType = 'application/pdf';
        }
        const isPdf = mimeType === 'application/pdf' || ext === 'pdf';
        return { blob, isPdf, mimeType };
      } catch {
        return null;
      }
    })();
    entry.promise = fetchPromise.then((result) => {
      entry.settled = true;
      if (!result && rawBlobCache.get(cacheKey) === entry) rawBlobCache.delete(cacheKey);
      trimRawBlobCache();
      return result;
    }, (error) => {
      entry.settled = true;
      if (rawBlobCache.get(cacheKey) === entry) rawBlobCache.delete(cacheKey);
      trimRawBlobCache();
      throw error;
    });
    rawBlobCache.set(cacheKey, entry);
    trimRawBlobCache();
  }

  entry.lastUsed = Date.now();
  const meta = await entry.promise;
  return documentSessionRevision === sessionRevision && getDocumentSessionKey() === sessionKey ? meta : null;
}

function trimRawBlobCache() {
  if (rawBlobCache.size <= MAX_RAW_BLOB_CACHE) return;
  const evictable = [...rawBlobCache.entries()]
    .filter(([, entry]) => entry?.settled)
    .sort(([, left], [, right]) => left.lastUsed - right.lastUsed);
  while (rawBlobCache.size > MAX_RAW_BLOB_CACHE && evictable.length > 0) {
    const [key] = evictable.shift();
    rawBlobCache.delete(key);
  }
}

function fileNameFromPath(path, fallback) {
  const value = String(path || '').replace(/\\/g, '/').split('/').pop();
  return value || fallback;
}

function normalizeViewerStoragePath(value) {
  const cleanPath = String(value || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!cleanPath || /^https?:\/\//i.test(cleanPath) || cleanPath.startsWith('UploadedFiles/')) return cleanPath;
  return cleanPath.startsWith('KYCDocuments/') || cleanPath.startsWith('AgentCustomers/')
    ? `UploadedFiles/${cleanPath}`
    : cleanPath;
}

function loadUploadedDocumentPreview({ path, fileName, agentCustomerDocumentId = null }) {
  const token = getAccessToken();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (agentCustomerDocumentId !== null && agentCustomerDocumentId !== undefined && agentCustomerDocumentId !== '') {
    return fetchDocumentBlobWithMeta(
      `${API_BASE_URL}/AgentCustomerDocument/download/${encodeURIComponent(agentCustomerDocumentId)}`,
      headers,
      fileName,
    );
  }
  const serverPath = normalizeViewerStoragePath(path);
  if (!serverPath) return null;
  const downloadUrl = /^https?:\/\//i.test(serverPath)
    ? serverPath
    : `${API_BASE_URL}/ApplicationKYCDocuments/download?path=${encodeURIComponent(serverPath)}`;
  return fetchDocumentBlobWithMeta(downloadUrl, headers, fileName);
}

function canonicalIdentityDocuments(row, productId) {
  if (!row) return [];
  const definitions = [
    ['PROFILE', 'Profile Image', row.profileImagePath ?? row.ProfileImagePath],
    ['AADHAAR', 'Aadhaar Card', row.aadharDocumentPath ?? row.AadharDocumentPath],
    ['PAN', 'PAN Card', row.panCardPath ?? row.PanCardPath],
  ];
  return definitions.flatMap(([code, name, path]) => {
    if (!path || !String(path).trim()) return [];
    const fileName = fileNameFromPath(path, name);
    return [{
      id: `kyc-${productId}-0-${code}`,
      applicationProductDetailsId: productId,
      applicantSequence: 0,
      documentTypeCode: code,
      documentTypeName: name,
      filePath: path,
      fileName,
      isOriginal: true,
      isLatest: true,
      isCurrent: true,
      status: 'Active',
      downloadDocument: () => {
        return loadUploadedDocumentPreview({ path, fileName });
      },
    }];
  });
}

function currentAgentDocuments(documents, productId) {
  if (!Array.isArray(documents)) return [];
  const current = new Map();
  documents
    .filter((document) => {
      if (!document || document.isActive === false) return false;
      const sequence = document.applicantSequence ?? document.ApplicantSequence;
      return sequence === undefined || sequence === null || Number(sequence) === 0;
    })
    .forEach((document) => {
      const id = document.agentCustomerDocumentId ?? document.AgentCustomerDocumentId ?? document.id;
      const resolved = findCurrentAgentDocument(documents, id, { applicationProductDetailsId: productId });
      if (resolved?.agentCustomerDocumentId) current.set(String(resolved.agentCustomerDocumentId), resolved);
    });
  return [...current.values()];
}

function agentViewerDocument(document, productId) {
  const category = agentDocumentCategory(document) || 'OTHER';
  const path = document.filePath ?? document.FilePath ?? document.documentPath ?? document.DocumentPath ?? '';
  if (!path) return null;
  const fileName = document.fileName ?? document.FileName ?? fileNameFromPath(path, 'Uploaded Document');
  const id = document.agentCustomerDocumentId ?? document.AgentCustomerDocumentId ?? document.id;
  return {
    id: `agent-${id}`,
    agentCustomerDocumentId: id,
    applicationProductDetailsId: productId,
    applicantSequence: 0,
    documentTypeCode: category,
    documentTypeName: document.documentTypeName || document.DocumentTypeName || document.customerDocumentTypeName || document.CustomerDocumentTypeName || 'Uploaded Document',
    filePath: path,
    fileName,
    isOriginal: !document.originalAgentCustomerDocumentId,
    isLatest: true,
    isCurrent: true,
    status: 'Active',
    downloadDocument: () => {
      return loadUploadedDocumentPreview({ path, fileName, agentCustomerDocumentId: id });
    },
  };
}

/**
 * Reconstructs the current primary-applicant document list for the read-only wizard viewer.
 * The KYC identity row and exact financial tuples win by category; Agent rows fill only
 * categories not held by the application KYC records. No co-applicant rows are included.
 */
export async function resolvePrimaryApplicantUploadedDocuments({
  appId,
  applicationProductDetailsId,
}) {
  const customerId = Number(appId);
  const productId = Number(applicationProductDetailsId);
  if (!Number.isInteger(customerId) || customerId <= 0 || !Number.isInteger(productId) || productId <= 0) return [];

  const sessionKey = getDocumentSessionKey();
  const sessionRevision = documentSessionRevision;
  const cacheKey = `${sessionKey}:${customerId}:${productId}`;
  const existing = primaryApplicantDocumentsCache.get(cacheKey);
  if (existing) {
    if (existing.__sivelsCacheState) existing.__sivelsCacheState.lastUsed = Date.now();
    return existing;
  }

  let request;
  request = Promise.resolve().then(async () => {
    const kycRowsPromise = cachedCustomerProofRequest(
      primaryApplicantKycRowsCache,
      `${sessionKey}:${productId}`,
      async () => {
        const rows = await getApplicationKycRows(productId);
        return (Array.isArray(rows) ? rows : []).filter((row) => (
          row
          && Number(row.applicationProductDetailsId ?? row.ApplicationProductDetailsId) === productId
        ));
      },
      sessionKey,
      sessionRevision,
    );
    const agentRowsCacheKey = `${sessionKey}:${customerId}:${productId}`;
    const existingAgentRows = agentCustDocsCache.get(agentRowsCacheKey);
    const agentRowsPromise = Array.isArray(existingAgentRows)
      ? Promise.resolve(existingAgentRows)
      : cachedCustomerProofRequest(
        primaryApplicantAgentRowsCache,
        agentRowsCacheKey,
        async () => {
          const rows = await getApplicationAgentCustomerDocuments(customerId, productId);
          if (documentSessionRevision !== sessionRevision || getDocumentSessionKey() !== sessionKey) return null;
          setBoundedAgentDocumentCache(agentRowsCacheKey, rows);
          return rows;
        },
        sessionKey,
        sessionRevision,
      );
    const proofCategoriesPromise = cachedCustomerProofRequest(
      customerProofCategoriesCache,
      sessionKey,
      () => rmCustomerService.getProofCategories(),
      sessionKey,
      sessionRevision,
    ).catch(() => []);
    const [kycRows, agentRows, proofCategories] = await Promise.all([
      kycRowsPromise,
      agentRowsPromise,
      proofCategoriesPromise,
    ]);

    if (documentSessionRevision !== sessionRevision || getDocumentSessionKey() !== sessionKey) return null;

    const kycRowsForProduct = (Array.isArray(kycRows) ? kycRows : []).filter((row) => (
      row && row.isActive !== false && row.IsActive !== false
      && Number(row.applicationProductDetailsId ?? row.ApplicationProductDetailsId) === productId
      && Number(row.applicantSequence ?? row.ApplicantSequence) === 0
    ));
    const identityRows = kycRowsForProduct.filter((row) => Boolean(
      row.profileImagePath || row.ProfileImagePath
      || row.aadharDocumentPath || row.AadharDocumentPath
      || row.panCardPath || row.PanCardPath
    ));
    // Multiple active identity rows are ambiguous; never guess one and show another version.
    const identityRow = identityRows.length === 1 ? identityRows[0] : null;
    const documents = canonicalIdentityDocuments(identityRow, productId);
    const identityPaths = new Set(documents.map((document) => String(document.filePath).replace(/\\/g, '/')));
    const manualPath = identityRow ? (identityRow.documentPath ?? identityRow.DocumentPath ?? '') : '';
    String(manualPath || '').split(',').map((path) => path.trim()).filter(Boolean).forEach((path, index) => {
      const normalizedPath = path.replace(/\\/g, '/');
      if (identityPaths.has(normalizedPath)) return;
      const fileName = fileNameFromPath(normalizedPath, `Manual Document ${index + 1}`);
      documents.push({
        id: `kyc-${productId}-0-manual-${index}`,
        applicationProductDetailsId: productId,
        applicantSequence: 0,
        documentTypeCode: 'MANUAL',
        documentTypeName: 'Manual Document',
        filePath: normalizedPath,
        fileName,
        isOriginal: true,
        isLatest: true,
        isCurrent: true,
        status: 'Active',
        downloadDocument: () => {
          return loadUploadedDocumentPreview({ path: normalizedPath, fileName });
        },
      });
    });
    const covered = new Set(documents.map((document) => document.documentTypeCode));

    const typeRows = Array.isArray(proofCategories) ? proofCategories : [];
    const typeId = (name) => {
      const row = typeRows.find((candidate) => String(candidate.documentTypeName || candidate.DocumentTypeName || '').toLowerCase().includes(name));
      return row?.documentTypeId ?? row?.DocumentTypeId ?? null;
    };

    for (const [category, label, typeName] of [
      ['SALARY_SLIP', 'Salary Slip / Income Sheet', 'salary'],
      ['BANK_STATEMENT', 'Bank Statement', 'bank'],
    ]) {
      const resolvedTypeId = typeId(typeName);
      const sourceRow = kycRowsForProduct.find((row) => (
        Boolean(row.documentPath || row.DocumentPath || row.filePath || row.FilePath)
        && (
          (resolvedTypeId && Number(row.documentTypeId ?? row.DocumentTypeId) === Number(resolvedTypeId))
          || (!resolvedTypeId && String(row.documentTypeCode ?? row.DocumentTypeCode ?? row.documentTypeName ?? row.DocumentTypeName ?? '').toLowerCase().includes(typeName))
        )
      ));
      const sourcePath = sourceRow?.documentPath ?? sourceRow?.DocumentPath ?? sourceRow?.filePath ?? sourceRow?.FilePath;
      if (sourceRow && sourcePath) {
        const fileName = fileNameFromPath(sourcePath, label);
        documents.push({
          id: sourceRow.applicationKYCDocumentId ?? sourceRow.ApplicationKYCDocumentId ?? `kyc-${productId}-0-${category}`,
          applicationProductDetailsId: productId,
          applicantSequence: 0,
          documentTypeId: resolvedTypeId,
          documentTypeCode: category,
          documentTypeName: label,
          filePath: sourcePath,
          fileName,
          isOriginal: true,
          isLatest: true,
          isCurrent: true,
          status: 'Active',
          downloadDocument: () => {
            return loadUploadedDocumentPreview({ path: sourcePath, fileName });
          },
        });
        covered.add(category);
      }
    }

    currentAgentDocuments(agentRows, productId).forEach((row) => {
      const category = agentDocumentCategory(row) || 'OTHER';
      if (covered.has(category)) return;
      const document = agentViewerDocument(row, productId);
      if (document) {
        documents.push(document);
      }
    });

    return documents;
  }).then((value) => {
    if (documentSessionRevision !== sessionRevision || getDocumentSessionKey() !== sessionKey) {
      if (primaryApplicantDocumentsCache.get(cacheKey) === request) primaryApplicantDocumentsCache.delete(cacheKey);
      return null;
    }
    return value || [];
  }).catch((error) => {
    if (primaryApplicantDocumentsCache.get(cacheKey) === request) primaryApplicantDocumentsCache.delete(cacheKey);
    throw error;
  });
  const cacheState = { settled: false, lastUsed: Date.now() };
  request.__sivelsCacheState = cacheState;
  request.then(
    () => {
      cacheState.settled = true;
      trimSettledPromiseCache(primaryApplicantDocumentsCache, MAX_DOCUMENT_METADATA_CACHE);
    },
    () => {
      cacheState.settled = true;
      trimSettledPromiseCache(primaryApplicantDocumentsCache, MAX_DOCUMENT_METADATA_CACHE);
    },
  );
  primaryApplicantDocumentsCache.set(cacheKey, request);
  trimSettledPromiseCache(primaryApplicantDocumentsCache, MAX_DOCUMENT_METADATA_CACHE);
  return request;
}

/**
 * Generic Financial Document Resolver (Salary Slip & Bank Statement).
 * Supports both Primary Applicant (seq 0) and Co-Applicants (seq 1..N).
 *
 * Priority Order:
 * 1. Application-Level Tuple (Authoritative Replacement / Resubmitted Document):
 *    GET /ApplicationKYCDocuments/applicant-document?applicationProductDetailsId={id}&applicantSequence={seq}&documentTypeId={typeId}
 *    If tuple exists and has documentPath -> download via /ApplicationKYCDocuments/download?path={cleanPath}
 * 2. Agent document fallback (primary applicant only, ONLY if tuple is 404 / not yet created):
 *    GET /AgentCustomerDocument/bycustomer/{customerId}?applicationProductDetailsId={id}
 *    Match documentTypeId / document category.
 * 3. Fallback: null (Displays "Document not available")
 */
export async function resolveFinancialDocument({
  appData = {},
  appId = '',
  applicationProductDetailsId = null,
  sequence = 0,
  documentTypeId = null,
  documentCategory = '', // 'Salary Slip' | 'Bank Statement'
  baseUrl = '',
  headers = {},
  loadPreview = true,
}) {
  const finalBaseUrl = (baseUrl || API_BASE_URL).replace(/\/$/, '');
  const seq = Number(sequence) || 0;
  const sessionKey = getDocumentSessionKey();
  const sessionRevision = documentSessionRevision;

  const prodDetailsId =
    applicationProductDetailsId ||
    appData?.applicationProductDetailsId ||
    appData?.ApplicationProductDetailsId ||
    appData?.sections?.productDetails?.applicationProductDetailsId ||
    appData?.productDetails?.applicationProductDetailsId ||
    null;

  const resolvedTypeId =
    documentTypeId !== null && documentTypeId !== undefined && !isNaN(Number(documentTypeId)) && Number(documentTypeId) > 0
      ? Number(documentTypeId)
      : null;

  // Priority 1: Check Application-level tuple if product details ID and documentTypeId are available
  if (prodDetailsId && resolvedTypeId) {
    try {
      const tupleRes = await apiFetch(
        `${finalBaseUrl}/ApplicationKYCDocuments/applicant-document?applicationProductDetailsId=${encodeURIComponent(prodDetailsId)}&applicantSequence=${encodeURIComponent(seq)}&documentTypeId=${encodeURIComponent(resolvedTypeId)}`,
        { headers }
      );

      if (tupleRes.ok) {
        const contentType = tupleRes.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const tupleDoc = await tupleRes.json();
          // The endpoint always returns the tuple's ownership fields; a row for another
          // product, applicant or type leaves the document state unknown.
          if (!isExactApplicantDocumentTuple(tupleDoc, prodDetailsId, seq, resolvedTypeId)) return null;
          const docPath = tupleDoc?.documentPath || tupleDoc?.DocumentPath || tupleDoc?.filePath || tupleDoc?.FilePath;
          if (docPath) {
            const cleanPath = String(docPath).replace(/^[\\/]+/, '').replace(/\\/g, '/');
            const downloadUrl = `${finalBaseUrl}/ApplicationKYCDocuments/download?path=${encodeURIComponent(cleanPath)}`;
            if (!loadPreview) {
              const fileName = String(docPath).replace(/\\/g, '/').split('/').pop() || `${documentCategory || 'document'}`;
              return {
                id: `application-${prodDetailsId}-${seq}-${resolvedTypeId}`,
                applicationProductDetailsId: prodDetailsId,
                applicantSequence: seq,
                documentTypeId: resolvedTypeId,
                documentPath: docPath,
                filePath: docPath,
                fileName,
                documentTypeName: documentCategory,
                downloadDocument: () => {
                  const token = getAccessToken();
                  return fetchDocumentBlobWithMeta(downloadUrl, token ? { Authorization: `Bearer ${token}` } : {}, fileName);
                },
              };
            }
            // A canonical document that fails to download is reported as unavailable; an
            // older Agent document is never shown in its place.
            return fetchDocumentBlobWithMeta(
              downloadUrl,
              headers,
              docPath
            );
          }
        } else {
          const blob = await tupleRes.blob();
          if (blob && blob.size > 0) {
            let mimeType = blob.type || 'image/jpeg';
            if (mimeType === 'application/octet-stream') mimeType = 'image/jpeg';
            const isPdf = mimeType === 'application/pdf';
            const typedBlob = new Blob([blob], { type: mimeType });
            return { url: URL.createObjectURL(typedBlob), isPdf, mimeType };
          }
        }
      } else if (!isApplicantDocumentAbsence(tupleRes.status, await tupleRes.clone().json().catch(() => null))) {
        // Only the confirmed "no active document" 404 permits the Agent fallback; any other
        // failure (another 404, 401/403, 5xx) must not show a possibly outdated Agent document.
        return null;
      }
    } catch (err) {
      // The tuple state is unknown, so the Agent document must not be shown in its place.
      console.warn(`Error resolving application tuple for seq ${seq}, type ${resolvedTypeId}:`, err);
      return null;
    }
  }

  // Priority 2: Agent customer document for the selected product, ONLY if the tuple was not found.
  // Agent documents belong to the primary applicant only and are never used for co-applicants.
  const customerId =
    appId ||
    appData?.agentCustomerId ||
    appData?.AgentCustomerId ||
    appData?.customerId ||
    appData?.CustomerId ||
    null;
  const agentDocumentsPath = seq === 0 ? applicationAgentDocumentsPath(customerId, prodDetailsId) : null;

  if (agentDocumentsPath) {
    try {
      const customerCacheKey = `${sessionKey}:${String(customerId)}:${String(prodDetailsId)}`;
      let custDocs = agentCustDocsCache.get(customerCacheKey);
      if (!Array.isArray(custDocs)) {
        const sharedRowsPromise = primaryApplicantAgentRowsCache.get(customerCacheKey);
        if (sharedRowsPromise) custDocs = await sharedRowsPromise;
      }
      if (!Array.isArray(custDocs)) {
        const agentDocRes = await apiFetch(`${finalBaseUrl}${agentDocumentsPath}`, { headers });
        // A failed or unreadable list is not cached and never treated as "no documents".
        if (!agentDocRes.ok) return null;
        const data = await agentDocRes.json();
        custDocs = readApplicationAgentDocuments(data, customerId, prodDetailsId);
        if (documentSessionRevision !== sessionRevision || getDocumentSessionKey() !== sessionKey) return null;
        setBoundedAgentDocumentCache(customerCacheKey, custDocs);
      }

      if (documentSessionRevision !== sessionRevision || getDocumentSessionKey() !== sessionKey) return null;

      if (Array.isArray(custDocs) && custDocs.length > 0) {
        const normalizedCategory = String(documentCategory || '').trim().toLowerCase();
        
        const matched = custDocs.find((d) => {
          if (!d || d.isActive === false || d.IsActive === false) return false;

          // Sequence match
          const dSeq = d.applicantSequence !== undefined && d.applicantSequence !== null ? Number(d.applicantSequence) : (d.ApplicantSequence !== undefined && d.ApplicantSequence !== null ? Number(d.ApplicantSequence) : 0);
          if (dSeq !== seq) return false;

          // Type ID match
          const dTypeId = Number(d.documentTypeId ?? d.DocumentTypeId);
          if (resolvedTypeId && Number.isFinite(dTypeId) && dTypeId === resolvedTypeId) {
            return true;
          }

          // Category match: Agent rows may carry only the CustomerDocumentTypeMaster
          // identity (customerDocumentTypeId / customerDocumentTypeName) with documentTypeId null.
          if (normalizedCategory) {
            const category = agentDocumentCategory(d);
            if (normalizedCategory.includes('salary') && category === 'SALARY_SLIP') return true;
            if (normalizedCategory.includes('bank') && category === 'BANK_STATEMENT') return true;
          }

          return false;
        });

        if (matched) {
          const docPath = matched.documentPath || matched.DocumentPath || matched.filePath || matched.FilePath;
          if (docPath) {
            const cleanPath = String(docPath).replace(/^[\\/]+/, '').replace(/\\/g, '/');
            const downloadUrl = `${finalBaseUrl}/ApplicationKYCDocuments/download?path=${encodeURIComponent(cleanPath)}`;
            if (!loadPreview) {
              const fileName = String(docPath).replace(/\\/g, '/').split('/').pop() || `${documentCategory || 'document'}`;
              return {
                ...matched,
                id: matched.id ?? matched.documentId ?? matched.DocumentId ?? `agent-${customerId}-${prodDetailsId}-${seq}-${resolvedTypeId || documentCategory}`,
                applicationProductDetailsId: prodDetailsId,
                applicantSequence: seq,
                documentTypeId: resolvedTypeId || matched.documentTypeId || matched.DocumentTypeId,
                documentPath: docPath,
                filePath: docPath,
                fileName,
                documentTypeName: documentCategory,
                downloadDocument: () => {
                  const token = getAccessToken();
                  return fetchDocumentBlobWithMeta(downloadUrl, token ? { Authorization: `Bearer ${token}` } : {}, fileName);
                },
              };
            }
            const docResult = await fetchDocumentBlobWithMeta(
              downloadUrl,
              headers,
              docPath
            );
            if (docResult) return docResult;
          }
        }
      }
    } catch (agentErr) {
      console.warn(`Error resolving agent customer document for seq ${seq}:`, agentErr);
    }
  }

  // Priority 3: Document not available
  return null;
}

export async function resolveLatestApplicantSalarySlip(params) {
  return resolveFinancialDocument({
    ...params,
    sequence: 0,
    documentCategory: 'Salary Slip',
  });
}

export async function resolveLatestApplicantSalarySlipMetadata(params) {
  return resolveFinancialDocument({
    ...params,
    sequence: 0,
    documentCategory: 'Salary Slip',
    loadPreview: false,
  });
}

export async function resolveApplicantCustomerProofDocuments({
  appId,
  applicationProductDetailsId,
  categoryAliases = [],
  displayName = 'Customer Proof',
}) {
  const metadata = await loadCustomerProofMetadata({
    appId,
    applicationProductDetailsId,
  });
  if (!metadata) return [];
  const { records, categories } = metadata;
  const categoryNames = {};
  (Array.isArray(categories) ? categories : []).forEach((row) => {
    const id = row?.documentTypeId ?? row?.DocumentTypeId ?? row?.id ?? row?.Id;
    const name = row?.documentTypeName ?? row?.DocumentTypeName ?? row?.name ?? row?.Name;
    if (id !== undefined && name) categoryNames[String(id)] = String(name).trim();
  });
  const allowedCategories = new Set(categoryAliases.map((value) => String(value).toLowerCase().replace(/[^a-z]/g, '')));

  const seenProofIds = new Set();
  return (Array.isArray(records) ? records : [])
    .filter((row) => (row?.isActive ?? row?.IsActive) !== false)
    .filter((row) => isApplicantOrCoApplicantDocument(row) && !isGuarantorDocument(row))
    .filter((row) => {
      const customerId = row?.agentCustomerId ?? row?.AgentCustomerId;
      return customerId !== undefined && String(customerId) === String(appId);
    })
    .filter((row) => {
      const productId = row?.applicationProductDetailsId ?? row?.ApplicationProductDetailsId;
      return applicationProductDetailsId
        && productId !== undefined
        && String(productId) === String(applicationProductDetailsId);
    })
    .map((row) => {
      const documentTypeId = row?.documentTypeId ?? row?.DocumentTypeId;
      const categoryName = String(
        row?.documentTypeName
        ?? row?.DocumentTypeName
        ?? categoryNames[String(documentTypeId)]
        ?? ''
      ).trim();
      const proofId = row?.customerDocumentProofId ?? row?.CustomerDocumentProofId ?? row?.id ?? row?.Id;
      const fileName = String(row?.originalFileName ?? row?.OriginalFileName ?? row?.fileName ?? row?.FileName ?? '');
      return { row, proofId, categoryName, fileName };
    })
    .filter(({ row, proofId, categoryName }) => {
      const sequenceValue = row?.applicantSequence ?? row?.ApplicantSequence;
      const normalizedCategory = categoryName.toLowerCase().replace(/[^a-z]/g, '');
      return proofId !== undefined
        && sequenceValue !== undefined
        && sequenceValue !== null
        && sequenceValue !== ''
        && Number.isInteger(Number(sequenceValue))
        && Number(sequenceValue) === 0
        && allowedCategories.has(normalizedCategory);
    })
    .filter(({ proofId }) => {
      const key = String(proofId);
      if (seenProofIds.has(key)) return false;
      seenProofIds.add(key);
      return true;
    })
    .map(({ row, proofId, categoryName, fileName }) => ({
      id: `customer-proof-${proofId}`,
      customerDocumentProofId: proofId,
      agentCustomerId: row?.agentCustomerId ?? row?.AgentCustomerId ?? appId,
      applicationProductDetailsId: row?.applicationProductDetailsId ?? row?.ApplicationProductDetailsId ?? applicationProductDetailsId,
      applicantSequence: 0,
      documentVersionId: row?.documentVersionId ?? row?.DocumentVersionId ?? row?.versionId ?? row?.VersionId,
      versionNumber: row?.versionNumber ?? row?.VersionNumber,
      filePath: row?.filePath ?? row?.FilePath ?? row?.documentPath ?? row?.DocumentPath,
      updatedAt: row?.updatedAt ?? row?.UpdatedAt ?? row?.modifiedAt ?? row?.ModifiedAt,
      documentTypeCode: displayName === 'Bank Statement'
        ? 'BANK_STATEMENT'
        : (displayName === 'Aadhaar Document' ? 'AADHAAR' : 'SALARY_SLIP'),
      documentTypeName: `Applicant — ${displayName}`,
      fileName: fileName || `Applicant ${displayName}`,
      downloadDocument: () => downloadCustomerProofWithMeta({
        id: proofId,
        agentCustomerId: row?.agentCustomerId ?? row?.AgentCustomerId ?? appId,
        applicationProductDetailsId: row?.applicationProductDetailsId ?? row?.ApplicationProductDetailsId ?? applicationProductDetailsId,
        documentVersionId: row?.documentVersionId ?? row?.DocumentVersionId ?? row?.versionId ?? row?.VersionId,
        versionNumber: row?.versionNumber ?? row?.VersionNumber,
        filePath: row?.filePath ?? row?.FilePath ?? row?.documentPath ?? row?.DocumentPath,
        updatedAt: row?.updatedAt ?? row?.UpdatedAt ?? row?.modifiedAt ?? row?.ModifiedAt,
      }),
      proofCategoryName: categoryName,
    }));
}

export async function resolveLatestCoApplicantSalarySlip(params) {
  const seq = (params.coIndex !== undefined && params.coIndex !== null) ? (params.coIndex + 1) : (params.sequence || 1);
  return resolveFinancialDocument({
    ...params,
    sequence: seq,
    documentCategory: 'Salary Slip',
  });
}

export async function resolveLatestApplicantBankStatement(params) {
  return resolveFinancialDocument({
    ...params,
    sequence: 0,
    documentCategory: 'Bank Statement',
  });
}

export async function resolveLatestApplicantBankStatementMetadata(params) {
  return resolveFinancialDocument({
    ...params,
    sequence: 0,
    documentCategory: 'Bank Statement',
    loadPreview: false,
  });
}

export async function resolveLatestCoApplicantBankStatement(params) {
  const seq = (params.coIndex !== undefined && params.coIndex !== null) ? (params.coIndex + 1) : (params.sequence || 1);
  return resolveFinancialDocument({
    ...params,
    sequence: seq,
    documentCategory: 'Bank Statement',
  });
}


