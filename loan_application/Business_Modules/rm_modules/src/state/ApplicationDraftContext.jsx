import { apiFetch } from '../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../Core/src/api/apiConfig';
import { mapKycPerson, primaryKycForSequence } from '../pages/KycDocuments/kycDocumentState';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { allNewApplications } from '../pages/NewApplications/newApplicationsData';
import {
  LOAN_PRODUCTS,
  LOAN_VARIATIONS,
} from '../config/onboardingFlow';
import {
  mergeSectionData,
  mergeEntityObject,
  mergeApplicantArrays,
  KNOWN_DB_ID_FIELDS,
  resolveApplicantName,
  splitFullName,
} from '../pages/applicationWizard/flowUtils';
import { normalizeDateOfBirth, toIstDateInput } from '../utils/dateHelper';
import { resolveApplicationOwnership } from '../utils/ownershipHelper';
import { fetchRmSharedJson } from '../services/rmSharedDataService';
import {
  getAccessToken,
  getTabRole,
  LOGOUT_EVENT_KEY,
  TAB_USER_KEY,
} from '../../../../Core/src/auth/tokenStore';
import { PERMISSIONS_CHANGED_EVENT } from '../../../../Core/src/auth/permissions';
import { APPLICATION_LOCKED_EVENT } from '../../../../Core/src/auth/authEvents';
import {
  readOnboardingDraftScope,
  writeOnboardingDraftScope,
} from '../../../../Core/src/storage/onboardingDraftStorage';

const STORAGE_KEY = 'sivels-rm-onboarding-drafts-v9';
const EDIT_STATE_CHANGED_EVENT = 'sivels:rm-application-edit-state-changed';
const EDIT_STATE_CACHE_TTL_MS = 15_000;
const EDIT_STATE_SCOPES = new Set(['ALL', 'REJECTED_ONLY', 'NONE']);
const INITIAL_PRODUCT_SCOPE = 'initial-product';
const editStateCache = new Map();
const editStateRequests = new Map();
let editStateSessionKey = null;
let editStateRevision = 0;

function readDraftSessionUser() {
  try {
    const raw = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TAB_USER_KEY) : null)
      || (typeof localStorage !== 'undefined' ? localStorage.getItem('sivels_currentUser') : null);
    const user = raw ? JSON.parse(raw) : null;
    return user && typeof user === 'object' ? user : {};
  } catch {
    return {};
  }
}

function getDraftSessionKey() {
  const token = getAccessToken() || '';
  const user = readDraftSessionUser();
  const role = String(user.roleCode || user.role || getTabRole() || '').trim().toUpperCase();
  const identity = user.rmId ?? user.RmId ?? user.userId ?? user.id ?? user.legacyId ?? '';
  return token && identity ? `${role}:${identity}` : '';
}

function getDraftStorageKey() {
  const sessionKey = getDraftSessionKey();
  return sessionKey ? `${STORAGE_KEY}:${sessionKey}` : '';
}

function readEditStateSessionKey() {
  try {
    const raw = (typeof sessionStorage !== 'undefined' ? sessionStorage.getItem(TAB_USER_KEY) : null)
      || (typeof localStorage !== 'undefined' ? localStorage.getItem('sivels_currentUser') : null);
    const user = raw ? JSON.parse(raw) : null;
    return user && typeof user === 'object' ? user : {};
  } catch {
    return {};
  }
}

function getEditStateSessionKey() {
  const token = getAccessToken() || '';
  const user = readEditStateSessionKey();
  const role = String(user.roleCode || user.role || getTabRole() || '').trim().toUpperCase();
  const identity = user.rmId ?? user.RmId ?? user.userId ?? user.id ?? user.legacyId ?? '';
  const nextKey = token ? `${role}:${identity}` : 'anonymous';
  if (editStateSessionKey !== nextKey) {
    editStateCache.clear();
    editStateRequests.clear();
    editStateSessionKey = nextKey;
    editStateRevision += 1;
  }
  return nextKey;
}

function clearEditStateCache({ invalidateInFlight = true, cacheKey = '', productId = '' } = {}) {
  const productSuffix = productId ? `:${productId}` : '';
  const matches = (key) => (cacheKey ? key === cacheKey : !productSuffix || key.endsWith(productSuffix));
  if (!cacheKey && !productSuffix) editStateCache.clear();
  else [...editStateCache.keys()].filter(matches).forEach((key) => editStateCache.delete(key));
  if (invalidateInFlight) {
    if (!cacheKey && !productSuffix) editStateRequests.clear();
    else [...editStateRequests.keys()].filter(matches).forEach((key) => editStateRequests.delete(key));
    editStateRevision += 1;
  }
}

function notifyEditStateChange(cacheKey = '', productId = '') {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EDIT_STATE_CHANGED_EVENT, { detail: { cacheKey, productId } }));
  }
}

// Identity of the application a locked mutation targeted, read only from parts of the
// request URL that unambiguously carry it. Null when the product cannot be determined.
function lockedMutationIdentity(url) {
  let parsed;
  try {
    parsed = new URL(url, window.location.origin);
  } catch {
    return null;
  }
  const productIds = new Set();
  parsed.searchParams.forEach((value, name) => {
    if (name.toLowerCase() === 'applicationproductdetailsid') productIds.add(String(value).trim());
  });
  const productPath = parsed.pathname.match(/\/ApplicationProductDetails\/(\d+)(?:\/|$)/i);
  if (productPath) productIds.add(productPath[1]);
  if (productIds.size !== 1) return null;
  const [productId] = productIds;
  if (!/^[1-9]\d*$/.test(productId)) return null;
  const customerMatch = parsed.pathname.match(/\/ApplicationWorkflow\/([1-9]\d*)(?:\/|$)/i);
  return { productId, customerId: customerMatch ? customerMatch[1] : '' };
}

// Several writes rejected in the same burst (for example a multi-document save) produce one
// refresh per affected scope instead of one per response.
let pendingLockInvalidation = null;

function scheduleLockInvalidation(identity) {
  if (!pendingLockInvalidation) {
    pendingLockInvalidation = { global: false, keys: new Set(), products: new Set() };
    setTimeout(() => {
      const pending = pendingLockInvalidation;
      pendingLockInvalidation = null;
      if (pending.global) {
        notifyEditStateChange();
        return;
      }
      pending.keys.forEach((key) => notifyEditStateChange(key));
      pending.products.forEach((productId) => notifyEditStateChange('', productId));
    }, 0);
  }
  if (!identity) {
    clearEditStateCache();
    pendingLockInvalidation.global = true;
  } else if (identity.customerId) {
    const cacheKey = editStateKey(identity.customerId, identity.productId);
    clearEditStateCache({ cacheKey });
    pendingLockInvalidation.keys.add(cacheKey);
  } else {
    clearEditStateCache({ productId: identity.productId });
    pendingLockInvalidation.products.add(identity.productId);
  }
}

if (typeof window !== 'undefined') {
  const invalidateForSessionChange = () => {
    clearEditStateCache();
    notifyEditStateChange();
  };
  window.addEventListener(PERMISSIONS_CHANGED_EVENT, invalidateForSessionChange);
  window.addEventListener(LOGOUT_EVENT_KEY, invalidateForSessionChange);
  window.addEventListener(APPLICATION_LOCKED_EVENT, (event) => {
    scheduleLockInvalidation(lockedMutationIdentity(String(event?.detail?.url || '')));
  });
  window.addEventListener('storage', (event) => {
    const tokenRemoved = (event.key === 'authToken' || event.key === 'refreshToken') && event.newValue === null;
    if (
      event.key === null
      || event.key === LOGOUT_EVENT_KEY
      || event.key === TAB_USER_KEY
      || event.key === 'sivels_currentUser'
      || tokenRemoved
    ) {
      invalidateForSessionChange();
    }
  });
}

const ApplicationDraftContext = createContext(null);

function getStoredApplications() {
  return readStoredApplicationsResult().value;
}

function readStoredApplicationsResult() {
  if (typeof window === 'undefined') {
    return { value: {}, ok: true };
  }

  try {
    const storageKey = getDraftStorageKey();
    if (!storageKey) return { value: {}, ok: true };
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return { value: {}, ok: true };
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { value: {}, ok: false, error: new Error('The saved onboarding draft has an invalid shape.') };
    }
    return { value, ok: true };
  } catch (error) {
    return { value: {}, ok: false, error };
  }
}

const draftPersistenceWarnings = new Set();

function normalizeStoredApplications(stored) {
  return Object.entries(stored || {}).reduce((acc, [id, value]) => {
    acc[id] = normalizeApplicationRecord({ id, ...value });
    return acc;
  }, {});
}

function buildApplicationsFromStored(stored) {
  return {
    ...buildSeedApplications(),
    ...normalizeStoredApplications(stored),
  };
}

function extractDigits(value) {
  const digits = String(value ?? '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : '';
}

function formatRupees(value) {
  if (value === '' || value === null || value === undefined) {
    return '';
  }

  const digits = String(value).replace(/[^\d]/g, '');
  if (!digits) {
    return String(value);
  }

  return `Rs. ${Number(digits).toLocaleString('en-IN')}`;
}

function inferBranch(address = '') {
  const [branch] = String(address).split(',');
  return branch ? branch.trim() : '';
}

function inferLocation(address = '') {
  const parts = String(address)
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);

  if (parts.length >= 2) {
    return parts[1];
  }

  return parts[0] || '';
}

function inferLoanProductCode(record) {
  // The loan purpose is free text, so it must never decide the product.
  const source = `${record.loanProduct || ''} ${record.loanType || ''}`.toLowerCase();

  if (source.includes('home') || source.includes('property') || source.includes('lap')) {
    return source.includes('lap') || source.includes('property') ? 'LAP' : 'HL';
  }

  if (source.includes('micro')) {
    return 'ML';
  }

  if (source.includes('personal')) {
    return 'PL';
  }

  if (source.includes('business')) {
    return 'BL';
  }

  return '';
}

function getLoanProductMeta(code) {
  return LOAN_PRODUCTS.find((item) => item.value === code) || null;
}

function getLoanProductDisplay(code, variation = '') {
  const meta = getLoanProductMeta(code);
  if (!meta) {
    return '';
  }

  const variationSuffix = variation ? ` - ${variation}` : '';
  return `${meta.label}${variationSuffix}`;
}

function deepMergeApplicationData(target = {}, source = {}) {
  if (!target && !source) return {};
  if (!target) return { ...source };
  if (!source) return { ...target };

  const result = { ...target };

  for (const [key, value] of Object.entries(source)) {
    if (key === 'sections') {
      const targetSections = target.sections || {};
      const sourceSections = value || {};
      const mergedSections = { ...targetSections };

      for (const [sKey, sVal] of Object.entries(sourceSections)) {
        mergedSections[sKey] = mergeSectionData(targetSections[sKey], sVal);
      }
      result.sections = mergedSections;
    } else if (
      key === 'kycDocuments' ||
      key === 'addressDetails' ||
      key === 'employmentIncome' ||
      key === 'bankExistingLoans' ||
      key === 'collateral' ||
      key === 'collateralDetails' ||
      key === 'references' ||
      key === 'sourcing' ||
      key === 'scheduleCharges' ||
      key === 'scheduleOfCharges' ||
      key === 'documentChecklist' ||
      key === 'declaration'
    ) {
      result[key] = mergeSectionData(target[key], value);
    } else if (key === 'registration') {
      const targetReg = target.registration || {};
      const sourceReg = value || {};
      result.registration = {
        ...targetReg,
        ...sourceReg,
        personalInformation: mergeSectionData(
          targetReg.personalInformation || targetReg,
          sourceReg.personalInformation || sourceReg
        ),
        primaryApplicant: mergeEntityObject(
          targetReg.primaryApplicant || targetReg.personalInformation?.applicant,
          sourceReg.primaryApplicant || sourceReg.personalInformation?.applicant
        ),
        coApplicants: mergeApplicantArrays(
          targetReg.coApplicants || targetReg.personalInformation?.coApplicants,
          sourceReg.coApplicants || sourceReg.personalInformation?.coApplicants
        ),
      };
    } else {
      if (value !== undefined) {
        result[key] = value;
      }
    }
  }

  // Preserve known database IDs at top-level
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

function normalizeApplicationRecord(record = {}) {
  const rawLoanProductId = record.loanProductId ?? record.LoanProductId;
  const rawLoanProduct = (rawLoanProductId !== undefined && rawLoanProductId !== null && rawLoanProductId !== '')
    ? rawLoanProductId
    : (record.loanProduct !== undefined && record.loanProduct !== null && record.loanProduct !== '' ? record.loanProduct : inferLoanProductCode(record));
  const loanProduct = (rawLoanProduct !== '' && rawLoanProduct !== null && rawLoanProduct !== undefined && !isNaN(Number(rawLoanProduct)))
    ? Number(rawLoanProduct)
    : rawLoanProduct;

  const rawLoanVariation = record.loanVariation !== undefined && record.loanVariation !== null && record.loanVariation !== ''
    ? record.loanVariation
    : (record.loanProductVariationId ?? record.LoanProductVariationId ?? '');
  const loanVariation = (rawLoanVariation !== '' && rawLoanVariation !== null && rawLoanVariation !== undefined && !isNaN(Number(rawLoanVariation)))
    ? Number(rawLoanVariation)
    : rawLoanVariation;

  // Free text. Older drafts kept a purpose ID in purposeOfLoan; that value is ignored.
  const loanPurposeName = String(record.loanPurposeName ?? record.LoanPurposeName ?? '');

  const rawAmount = record.loanAmount !== undefined && record.loanAmount !== null && record.loanAmount !== ''
    ? record.loanAmount
    : (record.amount !== undefined && record.amount !== null && record.amount !== '' ? record.amount : '');
  const loanAmount = rawAmount !== '' && rawAmount !== null && rawAmount !== undefined && !isNaN(Number(String(rawAmount).replace(/,/g, '')))
    ? Number(String(rawAmount).replace(/,/g, ''))
    : (rawAmount !== '' ? extractDigits(rawAmount) : '');

  const rawTenure = record.loanTenureMonths !== undefined && record.loanTenureMonths !== null && record.loanTenureMonths !== ''
    ? record.loanTenureMonths
    : (record.loanTenure ?? record.LoanTenure ?? '');
  const loanTenureMonths = rawTenure !== '' && rawTenure !== null && rawTenure !== undefined && !isNaN(Number(rawTenure))
    ? Number(rawTenure)
    : (rawTenure !== '' ? extractDigits(rawTenure) : '');

  const rawRoi = record.roi !== undefined && record.roi !== null && record.roi !== ''
    ? record.roi
    : (record.ROI !== undefined && record.ROI !== null && record.ROI !== '' ? record.ROI : '');
  const roi = (rawRoi !== '' && rawRoi !== null && rawRoi !== undefined && !isNaN(Number(rawRoi)))
    ? Number(rawRoi)
    : '';

  const rawTransType = record.loanTransactionType !== undefined && record.loanTransactionType !== null && record.loanTransactionType !== ''
    ? record.loanTransactionType
    : (record.loanTransactionTypeId ?? record.LoanTransactionTypeId ?? '');
  const loanTransactionType = (rawTransType !== '' && rawTransType !== null && rawTransType !== undefined && !isNaN(Number(rawTransType)))
    ? Number(rawTransType)
    : rawTransType;

  const rawInterestType = record.interestType !== undefined && record.interestType !== null && record.interestType !== ''
    ? record.interestType
    : (record.interestTypeId ?? record.InterestTypeId ?? '');
  const interestType = (rawInterestType !== '' && rawInterestType !== null && rawInterestType !== undefined && !isNaN(Number(rawInterestType)))
    ? Number(rawInterestType)
    : rawInterestType;

  const sourcingChannel = record.sourcingChannel !== undefined && record.sourcingChannel !== null && record.sourcingChannel !== ''
    ? record.sourcingChannel
    : (record.sourcingChannelId ?? record.SourcingChannelId ?? '');

  // Compute coApplicantsCount accurately
  const countFromSections = Math.max(
    Number(record.sections?.personalInformation?.coApplicants?.length || 0),
    Number(record.registration?.personalInformation?.coApplicants?.length || 0),
    Number(record.registration?.coApplicants?.length || 0),
    Number(record.personalInformation?.coApplicants?.length || 0),
    Number(record.sections?.kycDocuments?.coApplicants?.length || 0),
    Number(record.kycDocuments?.coApplicants?.length || 0),
    Number(record.sections?.addressDetails?.coApplicants?.length || 0),
    Number(record.addressDetails?.coApplicants?.length || 0),
    Number(record.sections?.employmentIncome?.coApplicants?.length || 0),
    Number(record.employmentIncome?.coApplicants?.length || 0),
    Number(record.sections?.bankExistingLoans?.coApplicants?.length || 0),
    Number(record.bankExistingLoans?.coApplicants?.length || 0),
    Number(record.sections?.declaration?.coApplicants?.length || 0),
    Number(record.declaration?.coApplicants?.length || 0)
  );

  const rawCoAppCount =
    record.coApplicantsCount !== '' &&
    record.coApplicantsCount !== undefined &&
    record.coApplicantsCount !== null
      ? Number(record.coApplicantsCount)
      : (record.noOfCoApplicants !== undefined && record.noOfCoApplicants !== null && record.noOfCoApplicants !== '' ? Number(record.noOfCoApplicants) : null);

  const coApplicantsCount =
    rawCoAppCount !== null && Number.isFinite(rawCoAppCount)
      ? Math.max(0, rawCoAppCount)
      : countFromSections;

  const rawDistance = record.distanceFromBranchKm !== '' && record.distanceFromBranchKm !== undefined && record.distanceFromBranchKm !== null
    ? record.distanceFromBranchKm
    : (record.distanceFromBranch !== '' && record.distanceFromBranch !== undefined && record.distanceFromBranch !== null
      ? record.distanceFromBranch
      : (record.DistanceFromBranch !== '' && record.DistanceFromBranch !== undefined && record.DistanceFromBranch !== null ? record.DistanceFromBranch : ''));
  const distanceFromBranchKm = (rawDistance !== '' && rawDistance !== null && rawDistance !== undefined && !isNaN(Number(rawDistance)))
    ? Number(rawDistance)
    : '';

  const applicationNumber = record.applicationNumber || record.id || '';
  const loanProductDisplay = getLoanProductDisplay(loanProduct, loanVariation);

  // Synchronize section objects and root keys
  const sections = { ...(record.sections || {}) };

  const personalInfo = mergeSectionData(
    record.registration?.personalInformation || record.personalInformation || {},
    sections.personalInformation || {}
  );
  sections.personalInformation = personalInfo;

  const kycDocs = mergeSectionData(record.kycDocuments || {}, sections.kycDocuments || {});
  sections.kycDocuments = kycDocs;

  const address = mergeSectionData(record.addressDetails || {}, sections.addressDetails || {});
  sections.addressDetails = address;

  const employment = mergeSectionData(record.employmentIncome || {}, sections.employmentIncome || {});
  sections.employmentIncome = employment;

  const bankLoans = mergeSectionData(record.bankExistingLoans || {}, sections.bankExistingLoans || {});
  sections.bankExistingLoans = bankLoans;

  const collateral = mergeSectionData(
    record.collateralDetails || record.collateral || {},
    sections.collateralDetails || sections.collateral || {}
  );
  sections.collateral = collateral;

  const references = mergeSectionData(record.references || {}, sections.references || {});
  sections.references = references;

  const sourcing = mergeSectionData(record.sourcing || {}, sections.sourcing || {});
  sections.sourcing = sourcing;

  const scheduleCharges = mergeSectionData(
    record.scheduleCharges || record.scheduleOfCharges || {},
    sections.scheduleCharges || sections.scheduleOfCharges || {}
  );
  sections.scheduleCharges = scheduleCharges;

  const documentChecklist = mergeSectionData(record.documentChecklist || {}, sections.documentChecklist || {});
  sections.documentChecklist = documentChecklist;

  const declaration = mergeSectionData(record.declaration || {}, sections.declaration || {});
  sections.declaration = declaration;

  const resolvedApplicant = resolveApplicantName({
    ...record,
    sections,
    personalInformation: personalInfo,
    registration: {
      ...(record.registration || {}),
      personalInformation: personalInfo,
      primaryApplicant: personalInfo.applicant || personalInfo.primaryApplicant || {},
    },
  });

  const customerName = resolvedApplicant !== 'Applicant'
    ? resolvedApplicant
    : (record.customerName || record.fullName || record.applicantName || '');

  const ownership = resolveApplicationOwnership(record);
  const isRmSourced = record.isRmSourced !== undefined
    ? Boolean(record.isRmSourced)
    : ownership.isDirectRm;
  const isAgentSourced = record.isAgentSourced !== undefined
    ? Boolean(record.isAgentSourced)
    : ownership.isAgentCreated;
  const resolvedAgentId = ownership.agentId ?? (isAgentSourced ? (record.agentId ?? record.AgentId ?? null) : null);
  const rmId = record.rmId ?? record.RMId ?? ownership.rmId ?? (isRmSourced ? (record.createdBy ?? record.CreatedBy ?? null) : null);
  const rmCustomerId = record.rmCustomerId ?? record.RmCustomerId ?? record.RMCustomerId ?? null;

  return {
    ...record,
    customerName,
    id: record.id || applicationNumber,
    applicationNumber,
    agentCustomerId: record.agentCustomerId || record.AgentCustomerId || record.id || applicationNumber,
    AgentCustomerId: record.AgentCustomerId || record.agentCustomerId || record.id || applicationNumber,
    agentId: resolvedAgentId,
    AgentId: resolvedAgentId,
    agentName: record.agentName || record.AgentName || ownership.agentName || '',
    agentCode: record.agentCode || record.AgentCode || '',
    rmId,
    RMId: rmId,
    rmCustomerId,
    RmCustomerId: rmCustomerId,
    RMCustomerId: rmCustomerId,
    createdByRole: record.createdByRole || record.CreatedByRole || '',
    CreatedByRole: record.CreatedByRole || record.createdByRole || '',
    createdByUserId: record.createdByUserId ?? record.CreatedByUserId ?? null,
    CreatedByUserId: record.CreatedByUserId ?? record.createdByUserId ?? null,
    createdBy: record.createdBy ?? record.CreatedBy ?? null,
    CreatedBy: record.CreatedBy ?? record.createdBy ?? null,
    isRmSourced,
    isAgentSourced,
    branch: record.branch || inferBranch(record.address),
    location: record.location || inferLocation(record.address),
    sourcingChannel: sourcingChannel || '',
    loanProduct,
    loanProductDisplay: loanProductDisplay || record.loanType || '',
    loanVariation,
    loanTransactionType: loanTransactionType !== undefined && loanTransactionType !== null && loanTransactionType !== '' ? loanTransactionType : '',
    loanPurposeName,
    purposeOfLoan: loanPurposeName,
    loanPurpose: loanPurposeName,
    loanAmount,
    loanAmountDisplay: loanAmount === '' ? record.amount || '' : formatRupees(loanAmount),
    loanTenureMonths,
    interestType: interestType !== undefined && interestType !== null && interestType !== '' ? interestType : '',
    roi,
    coApplicantsCount,
    distanceFromBranchKm,
    loanType: record.loanType || loanProductDisplay || '',
    amount: record.amount || (loanAmount === '' ? '' : formatRupees(loanAmount)),
    status: record.status || 'Draft',
    branchDisplay: record.branchDisplay || inferBranch(record.address),
    locationDisplay: record.locationDisplay || inferLocation(record.address),
    sourcingChannelDisplay: record.sourcingChannelDisplay || record.sourcingChannel || '',
    createdDate: record.createdDate || '',
    _isHydrated: record._isHydrated || false,
    _hydratedAt: record._hydratedAt || 0,

    // Synchronized section structures
    sections,
    registration: {
      ...(record.registration || {}),
      personalInformation: personalInfo,
      primaryApplicant: personalInfo.applicant || personalInfo.primaryApplicant || {},
      coApplicants: personalInfo.coApplicants || [],
      coApplicantsCount: coApplicantsCount !== undefined && coApplicantsCount !== null ? coApplicantsCount : (personalInfo.coApplicants?.length || 0),
    },
    kycDocuments: kycDocs,
    addressDetails: address,
    employmentIncome: employment,
    bankExistingLoans: bankLoans,
    collateralDetails: collateral,
    collateral,
    references,
    sourcing,
    scheduleCharges,
    documentChecklist,
    declaration,
  };
}

function buildBlankApplication(applicationId) {
  return normalizeApplicationRecord({
    id: applicationId,
    applicationNumber: applicationId,
    status: 'Draft',
    sourcingChannel: '',
    loanProduct: '',
    loanTransactionType: '',
    loanPurposeName: '',
    loanAmount: '',
    loanTenureMonths: '',
    interestType: '',
    roi: '',
    coApplicantsCount: '',
    distanceFromBranchKm: '',
    registration: {
      personalInformation: {
        applicant: {
          relationshipWithApplicant: '',
          title: '',
          firstName: '',
          middleName: '',
          lastName: '',
          fatherOrSpouseName: '',
          mothersMaidenName: '',
          dateOfBirth: '',
          religion: '',
          category: '',
          gender: '',
          maritalStatus: '',
          mobileNo: '',
          emailId: '',
          panCardNo: ''
        },
        coApplicants: []
      }
    },
    addressDetails: {
      applicant: {
        addressLine1: '',
        addressLine2: '',
        landmark: '',
        city: '',
        state: '',
        pincode: '',
        mailingSameAsCurrent: ''
      },
      coApplicants: []
    },
    kycDocuments: {
      applicant: {
        aadhaarLast4: '',
        panCardNo: '',
        identityDocumentType: '',
        identityDocumentNo: '',
        verificationStatus: ''
      },
      coApplicants: []
    },
    employmentIncome: {
      applicant: {
        employerBusinessName: '',
        designationNatureOfBusiness: '',
        employmentNature: '',
        qualification: '',
        industryType: '',
        totalExperienceYears: '',
        grossMonthlyIncome: '',
        otherIncomeMonthly: '',
        netMonthlyIncome: '',
        grossAnnualIncome: ''
      },
      coApplicants: []
    },
    bankExistingLoans: {
      applicant: {
        primaryBank: {
          applicationBankExistingLoanDetailsId: null,
          bankName: '',
          branch: '',
          accountType: '',
          accountNumber: '',
          ifscCode: '',
          accountHolderName: '',
          bankAddress: '',
          noOfActiveLoans: '',
          noOfActiveCreditCards: '',
          isPrimaryBank: true,
          activeLoansDetails: [],
          activeCreditCardsDetails: [],
        },
        otherBank: {
          applicationBankExistingLoanDetailsId: null,
          bankName: '',
          branch: '',
          accountType: '',
          accountNumber: '',
          ifscCode: '',
          accountHolderName: '',
          bankAddress: '',
          noOfActiveLoans: '',
          noOfActiveCreditCards: '',
          isPrimaryBank: false,
          activeLoansDetails: [],
          activeCreditCardsDetails: [],
        },
      },
      primaryBank: {
        applicationBankExistingLoanDetailsId: null,
        bankName: '',
        branch: '',
        accountType: '',
        accountNumber: '',
        ifscCode: '',
        accountHolderName: '',
        bankAddress: '',
        noOfActiveLoans: '',
        noOfActiveCreditCards: '',
        isPrimaryBank: true,
        activeLoansDetails: [],
        activeCreditCardsDetails: [],
      },
      otherBank: {
        applicationBankExistingLoanDetailsId: null,
        bankName: '',
        branch: '',
        accountType: '',
        accountNumber: '',
        ifscCode: '',
        accountHolderName: '',
        bankAddress: '',
        noOfActiveLoans: '',
        noOfActiveCreditCards: '',
        isPrimaryBank: false,
        activeLoansDetails: [],
        activeCreditCardsDetails: [],
      },
      coApplicants: [],
      existingLoans: []
    },
    collateralDetails: {
      propertyType: '',
      propertyAddress: '',
      propertyValue: '',
      ownerName: ''
    },
    references: {
      reference1: { fullName: '', relationship: '', mobileNo: '', address: '' },
      reference2: { fullName: '', relationship: '', mobileNo: '', address: '' }
    },
    sourcing: {
      sourcedBy: '',
      employeeId: ''
    },
    scheduleCharges: {
      values: {}
    },
    documentChecklist: {
      items: [
        { status: true },
        { status: true },
        { status: true },
        { status: true },
        { status: true },
        { status: true }
      ]
    },
    declaration: {
      applicantSignature: '',
      applicantDate: '',
      coApplicantSignature: '',
      coApplicantDate: '',
      ackApplicantName: '',
      ackProduct: '',
      ackReceivedBy: '',
      ackDate: ''
    }
  });
}

export function normalizeBankBackendRow(rawRow = {}) {
  if (!rawRow || typeof rawRow !== 'object') return rawRow;
  const inner = rawRow.bankLoan ?? rawRow.BankLoan ?? null;
  const hasInner = inner && typeof inner === 'object';
  const effectiveInner = hasInner ? inner : {};

  const applicationBankExistingLoanDetailsId =
    effectiveInner.applicationBankExistingLoanDetailsId ??
    effectiveInner.ApplicationBankExistingLoanDetailsId ??
    rawRow.applicationBankExistingLoanDetailsId ??
    rawRow.ApplicationBankExistingLoanDetailsId ??
    effectiveInner.bankExistingLoansId ??
    effectiveInner.id ??
    effectiveInner.Id ??
    rawRow.id ??
    rawRow.Id ??
    null;

  const applicationEmploymentIncomeDetailsId =
    effectiveInner.applicationEmploymentIncomeDetailsId ??
    effectiveInner.ApplicationEmploymentIncomeDetailsId ??
    rawRow.applicationEmploymentIncomeDetailsId ??
    rawRow.ApplicationEmploymentIncomeDetailsId ??
    effectiveInner.employmentIncomeDetailsId ??
    effectiveInner.EmploymentIncomeDetailsId ??
    rawRow.employmentIncomeDetailsId ??
    rawRow.EmploymentIncomeDetailsId ??
    null;

  const rawBankId =
    effectiveInner.bankId ??
    effectiveInner.BankId ??
    rawRow.bankId ??
    rawRow.BankId ??
    (rawRow.bankName !== undefined && rawRow.bankName !== null && !isNaN(Number(rawRow.bankName)) && String(rawRow.bankName).trim() !== '' ? Number(rawRow.bankName) : null);

  const bankId = rawBankId !== null && rawBankId !== undefined && !isNaN(Number(rawBankId)) && String(rawBankId).trim() !== ''
    ? Number(rawBankId)
    : rawBankId;

  const bankBranchName = String(
    effectiveInner.bankBranchName ??
    effectiveInner.BankBranchName ??
    rawRow.bankBranchName ??
    rawRow.BankBranchName ??
    ''
  ).trim();

  const accountNumber =
    effectiveInner.accountNumber ??
    effectiveInner.AccountNumber ??
    rawRow.accountNumber ??
    rawRow.AccountNumber ??
    '';

  const accountType =
    effectiveInner.accountType ??
    effectiveInner.AccountType ??
    rawRow.accountType ??
    rawRow.AccountType ??
    'Savings';

  const accountHolderName =
    effectiveInner.accountHolderName ??
    effectiveInner.AccountHolderName ??
    rawRow.accountHolderName ??
    rawRow.AccountHolderName ??
    '';

  const rawLoans =
    effectiveInner.noOfActiveLoans ??
    effectiveInner.NoOfActiveLoans ??
    rawRow.noOfActiveLoans ??
    rawRow.NoOfActiveLoans;
  const noOfActiveLoans =
    rawLoans !== undefined && rawLoans !== null && rawLoans !== ''
      ? (typeof rawLoans === 'number' ? rawLoans : (!isNaN(Number(rawLoans)) ? Number(rawLoans) : rawLoans))
      : '';

  const rawCards =
    effectiveInner.noOfActiveCreditCards ??
    effectiveInner.NoOfActiveCreditCards ??
    rawRow.noOfActiveCreditCards ??
    rawRow.NoOfActiveCreditCards;
  const noOfActiveCreditCards =
    rawCards !== undefined && rawCards !== null && rawCards !== ''
      ? (typeof rawCards === 'number' ? rawCards : (!isNaN(Number(rawCards)) ? Number(rawCards) : rawCards))
      : '';

  const isPrimaryBank = Boolean(
    effectiveInner.isPrimaryBank ??
    effectiveInner.IsPrimaryBank ??
    rawRow.isPrimaryBank ??
    rawRow.IsPrimaryBank ??
    false
  );

  const isActive = Boolean(
    effectiveInner.isActive ??
    effectiveInner.IsActive ??
    rawRow.isActive ??
    rawRow.IsActive ??
    true
  );

  return {
    ...rawRow,
    ...effectiveInner,
    applicationBankExistingLoanDetailsId: applicationBankExistingLoanDetailsId !== null ? Number(applicationBankExistingLoanDetailsId) : null,
    applicationEmploymentIncomeDetailsId: applicationEmploymentIncomeDetailsId !== null ? Number(applicationEmploymentIncomeDetailsId) : null,
    bankId: bankId ?? '',
    bankBranchName,
    accountNumber,
    accountType,
    accountHolderName,
    noOfActiveLoans,
    noOfActiveCreditCards,
    isPrimaryBank,
    isActive,
    bankNameText: rawRow.bankName ?? effectiveInner.bankName ?? '',
  };
}

function hasRecordId(value) {
  return value !== undefined && value !== null && value !== '';
}

function toRecordList(raw) {
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.value)) return raw.value;
  if (Array.isArray(raw?.data)) return raw.data;
  if (Array.isArray(raw?.items)) return raw.items;
  return raw && typeof raw === 'object' && Object.keys(raw).length > 0 ? [raw] : [];
}

const personalRowId = (p) => p?.personalInformationId ?? p?.PersonalInformationId;
const personalRowKycId = (p) =>
  p?.applicationKYCDocumentId ?? p?.ApplicationKYCDocumentId ?? p?.kycDocumentId ?? p?.KycDocumentId;

/**
 * True when a personal information row belongs to the current application: by its KYC record
 * when it has one, otherwise by agentCustomerId / applicationProductDetailsId.
 */
function personalRowBelongsToApplication(row, { kycIds, agentCustomerId, productDetailsId }) {
  const kycId = personalRowKycId(row);
  if (hasRecordId(kycId)) return kycIds.has(String(kycId));
  const rowCustomerId = row?.agentCustomerId ?? row?.AgentCustomerId;
  const rowProductId = row?.applicationProductDetailsId ?? row?.ApplicationProductDetailsId;
  return (hasRecordId(rowCustomerId) && hasRecordId(agentCustomerId) && String(rowCustomerId) === String(agentCustomerId))
    || (hasRecordId(rowProductId) && hasRecordId(productDetailsId) && String(rowProductId) === String(productDetailsId));
}

const kycRowId = (k) => k?.applicationKYCDocumentId ?? k?.ApplicationKYCDocumentId ?? k?.kycDocumentId ?? k?.KycDocumentId;

async function fetchRecordList(url) {
  try {
    const res = await apiFetch(url);
    return res.ok ? toRecordList(await res.json()) : null;
  } catch {
    return null;
  }
}

/** Adds rows from `incoming` whose id is not already present; rows already present win. */
function mergeRowsById(existing, incoming, getId) {
  const merged = [...existing];
  const seen = new Set(existing.map(getId).filter(hasRecordId).map(String));
  incoming.forEach((row) => {
    const id = getId(row);
    if (hasRecordId(id)) {
      if (seen.has(String(id))) return;
      seen.add(String(id));
    }
    merged.push(row);
  });
  return merged;
}

/**
 * Loads the KYC and personal information rows of every person on this application (primary
 * and co-applicants) from the list endpoints. KYC rows belong by applicationProductDetailsId /
 * agentCustomerId; personal rows by their KYC record, or by customer / product ids when they
 * have no KYC link.
 */
async function mergeApplicationPeopleRows(backendResult, baseUrl, agentCustomerId) {
  const rawProduct =
    backendResult.productDetails ??
    backendResult.ProductDetails ??
    backendResult.applicationProductDetails ??
    backendResult.ApplicationProductDetails;
  const productRow = toRecordList(rawProduct)[0];
  const product = productRow?.product ?? productRow?.Product ?? productRow;
  const productDetailsId =
    product?.applicationProductDetailsId ??
    product?.ApplicationProductDetailsId ??
    backendResult.customer?.applicationProductDetailsId ??
    backendResult.customer?.ApplicationProductDetailsId;
  if (!hasRecordId(productDetailsId) && !hasRecordId(agentCustomerId)) return;

  const byApplication = hasRecordId(productDetailsId) ? `/by-application/${encodeURIComponent(productDetailsId)}` : '';
  const [allKycs, allPersonal] = await Promise.all([
    fetchRecordList(`${baseUrl}/ApplicationKYCDocuments${byApplication}`),
    fetchRecordList(`${baseUrl}/ApplicationPersonalInformation${byApplication}`),
  ]);

  let kycs = toRecordList(
    backendResult.kycDocuments ??
    backendResult.KycDocuments ??
    backendResult.applicationKYCDocuments ??
    backendResult.ApplicationKYCDocuments
  );
  if (allKycs) {
    const ownKycs = allKycs.filter((k) => {
      const kProductId = k?.applicationProductDetailsId ?? k?.ApplicationProductDetailsId;
      const kCustomerId = k?.agentCustomerId ?? k?.AgentCustomerId;
      if (hasRecordId(kProductId) && hasRecordId(productDetailsId)) return String(kProductId) === String(productDetailsId);
      return hasRecordId(kCustomerId) && String(kCustomerId) === String(agentCustomerId);
    });
    kycs = mergeRowsById(kycs, ownKycs, kycRowId);
    backendResult.kycDocuments = kycs;
  }

  if (allPersonal) {
    const existingPersonal = toRecordList(
      backendResult.personalInformation ??
      backendResult.PersonalInformation ??
      backendResult.applicationPersonalInformation ??
      backendResult.ApplicationPersonalInformation
    );
    const scope = {
      kycIds: new Set(kycs.map(kycRowId).filter(hasRecordId).map(String)),
      agentCustomerId,
      productDetailsId,
    };
    backendResult.personalInformation = mergeRowsById(
      existingPersonal,
      allPersonal.filter((row) => personalRowBelongsToApplication(row, scope)),
      personalRowId
    );
  }

  await mergeApplicationDetailRows(backendResult, baseUrl);
}

const addressRowId = (a) =>
  a?.applicationAddressDetailsId ?? a?.ApplicationAddressDetailsId ?? a?.addressDetailsId ?? a?.AddressDetailsId;
const addressRowPersonalId = (a) => a?.personalInformationId ?? a?.PersonalInformationId;
const employmentRowId = (e) =>
  e?.applicationEmploymentIncomeDetailsId ??
  e?.ApplicationEmploymentIncomeDetailsId ??
  e?.employmentIncomeDetailsId ??
  e?.EmploymentIncomeDetailsId;
const employmentRowAddressId = (e) =>
  e?.applicationAddressDetailsId ?? e?.ApplicationAddressDetailsId ?? e?.addressDetailsId ?? e?.AddressDetailsId;
const bankRowId = (b) =>
  b?.applicationBankExistingLoanDetailsId ??
  b?.ApplicationBankExistingLoanDetailsId ??
  b?.bankLoan?.applicationBankExistingLoanDetailsId ??
  b?.BankLoan?.ApplicationBankExistingLoanDetailsId;
const bankRowEmploymentId = (b) =>
  b?.applicationEmploymentIncomeDetailsId ??
  b?.ApplicationEmploymentIncomeDetailsId ??
  b?.bankLoan?.applicationEmploymentIncomeDetailsId ??
  b?.BankLoan?.ApplicationEmploymentIncomeDetailsId ??
  b?.employmentIncomeDetailsId ??
  b?.EmploymentIncomeDetailsId;

const idSet = (rows, getId) => new Set(rows.map(getId).filter(hasRecordId).map(String));

/**
 * Address, employment and bank rows hang off personal information → address → employment;
 * every row linked to a person on this application is loaded from the list endpoints.
 */
async function mergeApplicationDetailRows(backendResult, baseUrl) {
  const personalIds = idSet(
    toRecordList(
      backendResult.personalInformation ??
      backendResult.PersonalInformation ??
      backendResult.applicationPersonalInformation ??
      backendResult.ApplicationPersonalInformation
    ),
    personalRowId
  );
  if (personalIds.size === 0) return;

  const [allAddresses, allEmployments, allBanks] = await Promise.all([
    fetchRecordList(`${baseUrl}/ApplicationAddressDetails`),
    fetchRecordList(`${baseUrl}/ApplicationEmploymentIncomeDetails`),
    fetchRecordList(`${baseUrl}/ApplicationBankExistingLoanDetails`),
  ]);

  const addresses = mergeRowsById(
    toRecordList(
      backendResult.addressDetails ??
      backendResult.AddressDetails ??
      backendResult.applicationAddressDetails ??
      backendResult.ApplicationAddressDetails
    ),
    (allAddresses || []).filter((a) => personalIds.has(String(addressRowPersonalId(a)))),
    addressRowId
  );
  if (allAddresses) backendResult.addressDetails = addresses;

  const addressIds = idSet(addresses, addressRowId);
  const employments = mergeRowsById(
    toRecordList(
      backendResult.employmentIncome ??
      backendResult.EmploymentIncome ??
      backendResult.applicationEmploymentIncomeDetails ??
      backendResult.ApplicationEmploymentIncomeDetails
    ),
    (allEmployments || []).filter((e) => addressIds.has(String(employmentRowAddressId(e)))),
    employmentRowId
  );
  if (allEmployments) backendResult.employmentIncome = employments;

  const employmentIds = idSet(employments, employmentRowId);
  if (allBanks) {
    backendResult.bankExistingLoans = mergeRowsById(
      toRecordList(
        backendResult.bankExistingLoans ??
        backendResult.BankExistingLoans ??
        backendResult.applicationBankExistingLoanDetails ??
        backendResult.ApplicationBankExistingLoanDetails
      ),
      allBanks.filter((b) => employmentIds.has(String(bankRowEmploymentId(b)))),
      bankRowId
    );
  }
}

export function mapBackendToApplication(backendData = {}, existingDraft = {}, requestedProductDetailsId = null) {
  const normalizedRequestedProductDetailsId =
    /^\d+$/.test(String(requestedProductDetailsId ?? '').trim()) && Number(requestedProductDetailsId) > 0
      ? Number(requestedProductDetailsId)
      : null;
  if (!backendData) return existingDraft;

  const rawCustomer = backendData.customer || backendData.Customer || backendData;
  const customer = Array.isArray(rawCustomer) ? (rawCustomer[0] || {}) : (rawCustomer || {});
  const extractList = (raw) => {
    if (Array.isArray(raw)) return raw;
    if (Array.isArray(raw?.value)) return raw.value;
    if (Array.isArray(raw?.data)) return raw.data;
    if (raw && typeof raw === 'object' && Object.keys(raw).length > 0) return [raw];
    return [];
  };

  const rawProduct =
    backendData.productDetails ??
    backendData.ProductDetails ??
    backendData.applicationProductDetails ??
    backendData.ApplicationProductDetails ??
    customer.productDetails ??
    customer.ProductDetails ??
    customer.applicationProductDetails ??
    customer.ApplicationProductDetails ??
    backendData.product ??
    backendData.Product;
  const rawProductList = extractList(rawProduct);

  const kycList = extractList(backendData.kycDocuments ?? backendData.KycDocuments ?? backendData.applicationKYCDocuments ?? backendData.ApplicationKYCDocuments);
  const personalList = extractList(backendData.personalInformation ?? backendData.PersonalInformation ?? backendData.applicationPersonalInformation ?? backendData.ApplicationPersonalInformation);
  const addressList = extractList(backendData.addressDetails ?? backendData.AddressDetails ?? backendData.applicationAddressDetails ?? backendData.ApplicationAddressDetails);
  const empList = extractList(backendData.employmentIncome ?? backendData.EmploymentIncome ?? backendData.applicationEmploymentIncomeDetails ?? backendData.ApplicationEmploymentIncomeDetails);
  const rawBankList = extractList(backendData.bankExistingLoans ?? backendData.BankExistingLoans ?? backendData.applicationBankExistingLoanDetails ?? backendData.ApplicationBankExistingLoanDetails);
  const bankList = rawBankList.map(normalizeBankBackendRow);
  const colList = extractList(
    backendData.collateral ??
    backendData.Collateral ??
    backendData.collateralDetails ??
    backendData.CollateralDetails ??
    backendData.applicationCollateralDetails ??
    backendData.ApplicationCollateralDetails
  );
  const refList = extractList(backendData.references ?? backendData.References ?? backendData.applicationReferenceDetails ?? backendData.ApplicationReferenceDetails);

  const agentCustomerId = customer.agentCustomerId || customer.AgentCustomerId || existingDraft.agentCustomerId || existingDraft.id;
  const appIdStr = String(agentCustomerId || existingDraft.id || '');
  const currentAppIdNum = Number(appIdStr);

  // Validate strict ownership of productDetails to current application only (supports both Agent and RM common-customer model)
  const currentAgentCustId = Number(customer.agentCustomerId || customer.AgentCustomerId || agentCustomerId || currentAppIdNum);
  const expectedAppProdId =
    normalizedRequestedProductDetailsId ??
    customer.applicationProductDetailsId ??
    customer.ApplicationProductDetailsId ??
    backendData.applicationProductDetailsId ??
    backendData.ApplicationProductDetailsId ??
    existingDraft.applicationProductDetailsId ??
    existingDraft.ApplicationProductDetailsId;
  const rawLegacyRmCustId = customer.rmCustomerId ?? customer.RmCustomerId ?? customer.RMCustomerId;

  const isEmbeddedInCurrentApp = Boolean(
    (backendData.customer || backendData.Customer || backendData.id || backendData.applicationNumber) &&
    currentAgentCustId &&
    (
      Number(customer.agentCustomerId || customer.AgentCustomerId) === currentAgentCustId ||
      Number(backendData.id) === currentAgentCustId ||
      Number(existingDraft.id) === currentAgentCustId
    )
  );

  // Find the valid ApplicationProductDetails row for the current application.
  // Do NOT take unrelated rows. Do NOT use first row blindly.
  const ownedProductMatches = rawProductList.filter((p) => {
    const pAgentCustId = p.agentCustomerId ?? p.AgentCustomerId;
    const pProdId = p.applicationProductDetailsId ?? p.ApplicationProductDetailsId;
    const pRmCustId = p.rmCustomerId ?? p.RmCustomerId ?? p.RMCustomerId;

    if (normalizedRequestedProductDetailsId !== null) {
      if (pProdId === undefined || pProdId === null || pProdId === '' || Number(pProdId) !== normalizedRequestedProductDetailsId) {
        return false;
      }
      return (
        (pAgentCustId !== undefined && pAgentCustId !== null && pAgentCustId !== '' && Number(pAgentCustId) === currentAgentCustId) ||
        (pRmCustId !== undefined && pRmCustId !== null && pRmCustId !== '' && rawLegacyRmCustId !== undefined && rawLegacyRmCustId !== null && rawLegacyRmCustId !== '' && Number(pRmCustId) === Number(rawLegacyRmCustId)) ||
        (isEmbeddedInCurrentApp && !pAgentCustId && !pRmCustId)
      );
    }

    if (pAgentCustId !== undefined && pAgentCustId !== null && pAgentCustId !== '') {
      return Number(pAgentCustId) === currentAgentCustId;
    }
    if (pProdId !== undefined && pProdId !== null && pProdId !== '' &&
        expectedAppProdId !== undefined && expectedAppProdId !== null && expectedAppProdId !== '') {
      return Number(pProdId) === Number(expectedAppProdId);
    }
    if (pRmCustId !== undefined && pRmCustId !== null && pRmCustId !== '' &&
        rawLegacyRmCustId !== undefined && rawLegacyRmCustId !== null && rawLegacyRmCustId !== '') {
      return Number(pRmCustId) === Number(rawLegacyRmCustId);
    }
    return false;
  });
  // Without a requested product, ownership alone cannot choose between several products of
  // the same customer; the application product is then left unresolved (fail closed).
  const ownedProductIds = new Set(ownedProductMatches
    .map((p) => p.applicationProductDetailsId ?? p.ApplicationProductDetailsId)
    .filter((id) => id !== undefined && id !== null && id !== '')
    .map(Number));
  const productIdentityAmbiguous = normalizedRequestedProductDetailsId === null && (
    backendData.productIdentityAmbiguous === true
    || ownedProductIds.size > 1
    || (ownedProductIds.size === 0 && ownedProductMatches.length > 1)
  );
  const matchedProduct = productIdentityAmbiguous ? null : (ownedProductMatches[0] || null);

  // If no explicit ID match in list, but rawProduct was a single object directly embedded in the current application's details
  const fallbackEmbeddedProduct = (!productIdentityAmbiguous && !matchedProduct && rawProductList.length === 1 &&
    (normalizedRequestedProductDetailsId === null || Number(rawProductList[0]?.applicationProductDetailsId ?? rawProductList[0]?.ApplicationProductDetailsId) === normalizedRequestedProductDetailsId))
    ? rawProductList[0]
    : null;

  const candidateProduct = matchedProduct || (
    fallbackEmbeddedProduct && (
      fallbackEmbeddedProduct.agentCustomerId === undefined ||
      fallbackEmbeddedProduct.agentCustomerId === null ||
      fallbackEmbeddedProduct.agentCustomerId === '' ||
      Number(fallbackEmbeddedProduct.agentCustomerId ?? fallbackEmbeddedProduct.AgentCustomerId) === currentAgentCustId
    ) && isEmbeddedInCurrentApp
      ? fallbackEmbeddedProduct
      : null
  );

  const rawCandidateAgentCustId = candidateProduct?.agentCustomerId ?? candidateProduct?.AgentCustomerId;
  const rawCandidateProdId = candidateProduct?.applicationProductDetailsId ?? candidateProduct?.ApplicationProductDetailsId;
  const rawCandidateRmCustId = candidateProduct?.rmCustomerId ?? candidateProduct?.RmCustomerId ?? candidateProduct?.RMCustomerId;

  const isProductOwnedByCurrentApp = Boolean(
    candidateProduct && (
      // Priority 1: Match by AgentCustomerId for both Agent and RM common customers
      (rawCandidateAgentCustId !== undefined && rawCandidateAgentCustId !== null && rawCandidateAgentCustId !== '' && Number(rawCandidateAgentCustId) === currentAgentCustId) ||
      // Priority 2: Match by ApplicationProductDetailsId
      (rawCandidateProdId !== undefined && rawCandidateProdId !== null && rawCandidateProdId !== '' &&
       expectedAppProdId !== undefined && expectedAppProdId !== null && expectedAppProdId !== '' &&
       Number(rawCandidateProdId) === Number(expectedAppProdId)) ||
      // Priority 3: Embedded current ApplicationFullDetails relationship (do NOT reject when RMId = null, RMCustomerId = null)
      (isEmbeddedInCurrentApp && (!rawCandidateAgentCustId || Number(rawCandidateAgentCustId) === currentAgentCustId)) ||
      // Priority 4: Legacy fallback when candidateProduct.AgentCustomerId is null/absent and authoritative legacy RMCustomerId is present
      ((rawCandidateAgentCustId === undefined || rawCandidateAgentCustId === null || rawCandidateAgentCustId === '') &&
       rawCandidateRmCustId !== undefined && rawCandidateRmCustId !== null && rawCandidateRmCustId !== '' &&
       rawLegacyRmCustId !== undefined && rawLegacyRmCustId !== null && rawLegacyRmCustId !== '' &&
       Number(rawCandidateRmCustId) === Number(rawLegacyRmCustId))
    )
  );

  const effectiveProductDetails = isProductOwnedByCurrentApp ? candidateProduct : null;

  // 1. Customer & Product Details
  const customerName = customer.fullName || customer.FullName || customer.customerName || customer.CustomerName || existingDraft.customerName || '';
  const mobile = customer.mobileNumber || customer.MobileNumber || customer.mobile || customer.Mobile || existingDraft.mobile || '';
  const email = customer.email || customer.Email || customer.emailAddress || customer.EmailAddress || existingDraft.email || '';
  const branch = customer.branch || customer.Branch || existingDraft.branch || '';
  const rawStatus = customer.status !== undefined ? customer.status : customer.Status;
  const status = rawStatus === 2 ? 'Logged to HO' : (rawStatus === 1 ? 'Pending' : (rawStatus === 0 ? 'New' : (existingDraft.status || 'Draft')));
  const createdDate = customer.createdAt || customer.CreatedAt || customer.createdDate || customer.CreatedDate || existingDraft.createdDate || '';
  // Backend-resolved Ownership Fields (Single Source of Truth)
  const createdByRole =
    customer.createdByRole ??
    customer.CreatedByRole ??
    customer.created_by_role ??
    backendData.createdByRole ??
    backendData.CreatedByRole ??
    existingDraft.createdByRole ??
    existingDraft.CreatedByRole ??
    '';

  const createdByUserId =
    customer.createdByUserId ??
    customer.CreatedByUserId ??
    customer.created_by_user_id ??
    backendData.createdByUserId ??
    backendData.CreatedByUserId ??
    existingDraft.createdByUserId ??
    existingDraft.CreatedByUserId ??
    null;

  const createdBy =
    customer.createdBy ??
    customer.CreatedBy ??
    customer.created_by ??
    backendData.createdBy ??
    backendData.CreatedBy ??
    effectiveProductDetails?.createdBy ??
    effectiveProductDetails?.CreatedBy ??
    existingDraft.createdBy ??
    existingDraft.CreatedBy ??
    null;

  const customerSource =
    backendData.customerSource ??
    backendData.CustomerSource ??
    customer.customerSource ??
    customer.CustomerSource ??
    null;

  const rawRmId =
    backendData.rmId ??
    backendData.RmId ??
    backendData.RMId ??
    customer.rmId ??
    customer.RmId ??
    customer.RMId ??
    effectiveProductDetails?.rmId ??
    effectiveProductDetails?.RmId ??
    effectiveProductDetails?.RMId ??
    existingDraft.rmId ??
    existingDraft.RMId ??
    null;
  const rmId = (rawRmId !== null && rawRmId !== undefined && rawRmId !== '') ? Number(rawRmId) : null;

  const rmName =
    backendData.rmName ??
    backendData.RmName ??
    backendData.RMName ??
    customer.rmName ??
    customer.RmName ??
    customer.RMName ??
    existingDraft.rmName ??
    null;

  const rmCode =
    backendData.rmCode ??
    backendData.RmCode ??
    backendData.RMCode ??
    customer.rmCode ??
    customer.RmCode ??
    customer.RMCode ??
    existingDraft.rmCode ??
    null;

  const rawAgentId =
    backendData.agentId !== undefined ? backendData.agentId :
    (backendData.AgentId !== undefined ? backendData.AgentId :
    (customer.agentId !== undefined ? customer.agentId :
    (customer.AgentId !== undefined ? customer.AgentId :
    (effectiveProductDetails?.agentId !== undefined ? effectiveProductDetails.agentId :
    (effectiveProductDetails?.AgentId !== undefined ? effectiveProductDetails.AgentId :
    (existingDraft.agentId !== undefined ? existingDraft.agentId :
    (existingDraft.AgentId !== undefined ? existingDraft.AgentId : null)))))));
  const agentId = (rawAgentId !== null && rawAgentId !== undefined && rawAgentId !== '') ? Number(rawAgentId) : null;

  const rawAgentName =
    backendData.agentName ??
    backendData.AgentName ??
    customer.agentName ??
    customer.AgentName ??
    existingDraft.agentName ??
    null;

  const rawAgentCode =
    backendData.agentCode ??
    backendData.AgentCode ??
    customer.agentCode ??
    customer.AgentCode ??
    existingDraft.agentCode ??
    null;

  // Resolve ownership using the shared helper as the single source of truth
  const ownership = resolveApplicationOwnership({
    ...existingDraft,
    ...customer,
    ...backendData,
    createdByRole,
    CreatedByRole: createdByRole,
    createdByUserId,
    CreatedByUserId: createdByUserId,
    createdBy,
    CreatedBy: createdBy,
    agentId,
    AgentId: agentId,
    rmId,
    RMId: rmId,
  });

  const isAgentSourced = ownership.isAgentCreated;
  const isRmSourced = ownership.isDirectRm;
  const resolvedAgentId = ownership.agentId;
  const resolvedRmId = ownership.rmId ?? rmId;
  const agentName = isAgentSourced ? (rawAgentName || ownership.agentName || '') : '';
  const agentCode = isAgentSourced ? (rawAgentCode || '') : '';
  const resolvedCustomerSource = customerSource || (isAgentSourced ? 'Agent' : (isRmSourced ? 'RM' : ''));
  const rmCustomerId = effectiveProductDetails?.rmCustomerId ?? effectiveProductDetails?.RmCustomerId ?? customer.rmCustomerId ?? customer.RmCustomerId ?? customer.RMCustomerId ?? existingDraft.rmCustomerId ?? null;

  const directProductDetailsId =
    customer.applicationProductDetailsId ??
    customer.ApplicationProductDetailsId ??
    backendData.applicationProductDetailsId ??
    backendData.ApplicationProductDetailsId ??
    null;
  const directProductMatchesRequest =
    normalizedRequestedProductDetailsId === null ||
    (directProductDetailsId !== null && directProductDetailsId !== undefined && Number(directProductDetailsId) === normalizedRequestedProductDetailsId);
  // Authoritative confirmation that this customer has no application product yet. A stale
  // draft product ID must not be revived once the backend has confirmed none exists.
  const productAbsenceConfirmed = normalizedRequestedProductDetailsId === null
    && backendData.productAbsenceConfirmed === true
    && !productIdentityAmbiguous
    && !effectiveProductDetails
    && !hasRecordId(directProductDetailsId);
  const applicationProductDetailsId = (productIdentityAmbiguous || productAbsenceConfirmed) ? null : (
    effectiveProductDetails?.applicationProductDetailsId ||
    effectiveProductDetails?.ApplicationProductDetailsId ||
    (directProductMatchesRequest ? directProductDetailsId : null) ||
    (normalizedRequestedProductDetailsId === null ? (existingDraft.applicationProductDetailsId || null) : null)
  );
  const sourcingChannel = effectiveProductDetails?.sourcingChannelId ?? effectiveProductDetails?.SourcingChannelId ?? (isRmSourced ? 1 : (existingDraft.sourcingChannel ?? ''));
  const rawLoanProduct = effectiveProductDetails?.loanProductId ?? effectiveProductDetails?.LoanProductId ?? customer.loanProductId ?? customer.LoanProductId ?? (isNaN(Number(existingDraft.loanProduct)) ? null : existingDraft.loanProduct);
  const loanProduct = (rawLoanProduct !== null && rawLoanProduct !== undefined && rawLoanProduct !== '' && !isNaN(Number(rawLoanProduct)))
    ? Number(rawLoanProduct)
    : (rawLoanProduct || existingDraft.loanProduct || '');
  const rawLoanVariation = effectiveProductDetails?.loanProductVariationId ?? effectiveProductDetails?.LoanProductVariationId ?? existingDraft.loanVariation ?? '';
  const loanVariation = (rawLoanVariation !== '' && rawLoanVariation !== null && rawLoanVariation !== undefined && !isNaN(Number(rawLoanVariation)))
    ? Number(rawLoanVariation)
    : rawLoanVariation;
  const rawLoanTransactionType = effectiveProductDetails?.loanTransactionTypeId ?? effectiveProductDetails?.LoanTransactionTypeId ?? existingDraft.loanTransactionType ?? '';
  const loanTransactionType = (rawLoanTransactionType !== '' && rawLoanTransactionType !== null && rawLoanTransactionType !== undefined && !isNaN(Number(rawLoanTransactionType)))
    ? Number(rawLoanTransactionType)
    : rawLoanTransactionType;
  const savedLoanPurposeName = String(effectiveProductDetails?.loanPurposeName ?? effectiveProductDetails?.LoanPurposeName ?? '').trim();
  const loanPurposeName = savedLoanPurposeName || existingDraft.loanPurposeName || '';
  const rawLoanAmount = (effectiveProductDetails?.loanAmount !== undefined && effectiveProductDetails?.loanAmount !== null && effectiveProductDetails?.loanAmount !== '')
    ? effectiveProductDetails.loanAmount
    : ((effectiveProductDetails?.LoanAmount !== undefined && effectiveProductDetails?.LoanAmount !== null && effectiveProductDetails?.LoanAmount !== '')
      ? effectiveProductDetails.LoanAmount
      : (customer.expectedLoanAmount ?? customer.ExpectedLoanAmount ?? existingDraft.loanAmount ?? ''));
  const loanAmount = rawLoanAmount !== '' && rawLoanAmount !== null && rawLoanAmount !== undefined && !isNaN(Number(String(rawLoanAmount).replace(/,/g, '')))
    ? Number(String(rawLoanAmount).replace(/,/g, ''))
    : (rawLoanAmount !== '' ? extractDigits(rawLoanAmount) : '');
  const rawLoanTenure = (effectiveProductDetails?.loanTenure !== undefined && effectiveProductDetails?.loanTenure !== null && effectiveProductDetails?.loanTenure !== '')
    ? effectiveProductDetails.loanTenure
    : ((effectiveProductDetails?.LoanTenure !== undefined && effectiveProductDetails?.LoanTenure !== null && effectiveProductDetails?.LoanTenure !== '')
      ? effectiveProductDetails.LoanTenure
      : (effectiveProductDetails?.loanTenureMonths ?? effectiveProductDetails?.LoanTenureMonths ?? existingDraft.loanTenureMonths ?? ''));
  const loanTenureMonths = (rawLoanTenure !== '' && rawLoanTenure !== null && rawLoanTenure !== undefined && !isNaN(Number(rawLoanTenure)))
    ? Number(rawLoanTenure)
    : (rawLoanTenure !== '' ? extractDigits(rawLoanTenure) : '');
  const rawInterestType = effectiveProductDetails?.interestTypeId ?? effectiveProductDetails?.InterestTypeId ?? existingDraft.interestType ?? '';
  const interestType = (rawInterestType !== '' && rawInterestType !== null && rawInterestType !== undefined && !isNaN(Number(rawInterestType)))
    ? Number(rawInterestType)
    : rawInterestType;
  const rawRoi = (effectiveProductDetails?.roi !== undefined && effectiveProductDetails?.roi !== null && effectiveProductDetails?.roi !== '')
    ? effectiveProductDetails.roi
    : ((effectiveProductDetails?.Roi !== undefined && effectiveProductDetails?.Roi !== null && effectiveProductDetails?.Roi !== '')
      ? effectiveProductDetails.Roi
      : ((effectiveProductDetails?.ROI !== undefined && effectiveProductDetails?.ROI !== null && effectiveProductDetails?.ROI !== '')
        ? effectiveProductDetails.ROI
        : (existingDraft.roi !== undefined && existingDraft.roi !== null && existingDraft.roi !== '' ? existingDraft.roi : '')));
  const roi = (rawRoi !== '' && rawRoi !== null && rawRoi !== undefined && !isNaN(Number(rawRoi)))
    ? Number(rawRoi)
    : '';
  const rawDistance = (effectiveProductDetails?.distanceFromBranch !== undefined && effectiveProductDetails?.distanceFromBranch !== null && effectiveProductDetails?.distanceFromBranch !== '')
    ? effectiveProductDetails.distanceFromBranch
    : ((effectiveProductDetails?.DistanceFromBranch !== undefined && effectiveProductDetails?.DistanceFromBranch !== null && effectiveProductDetails?.DistanceFromBranch !== '')
      ? effectiveProductDetails.DistanceFromBranch
      : (effectiveProductDetails?.distanceFromBranchKm ?? effectiveProductDetails?.DistanceFromBranchKm ?? existingDraft.distanceFromBranchKm ?? ''));
  const distanceFromBranchKm = (rawDistance !== '' && rawDistance !== null && rawDistance !== undefined && !isNaN(Number(rawDistance)))
    ? Number(rawDistance)
    : '';
  // Explicit count from the product record wins; otherwise fall back to the highest
  // co-applicant sequence in the backend KYC records, then to the existing draft.
  const explicitCoCountRaw = [
    effectiveProductDetails?.noOfCoApplicants,
    effectiveProductDetails?.NoOfCoApplicants,
    effectiveProductDetails?.coApplicantsCount,
    effectiveProductDetails?.CoApplicantsCount,
  ].find((value) => hasRecordId(value) && Number.isFinite(Number(value)));
  const backendCoCount = kycList.reduce((max, k) => {
    const seq = Number(k?.applicantSequence ?? k?.ApplicantSequence);
    return Number.isInteger(seq) && seq > max ? seq : max;
  }, 0);
  const draftCoCount = Math.max(
    hasRecordId(existingDraft.coApplicantsCount) && Number.isFinite(Number(existingDraft.coApplicantsCount))
      ? Number(existingDraft.coApplicantsCount)
      : 0,
    existingDraft.registration?.personalInformation?.coApplicants?.length || 0,
    existingDraft.personalInformation?.coApplicants?.length || 0
  );
  const coApplicantsCount = explicitCoCountRaw !== undefined
    ? Math.max(0, Number(explicitCoCountRaw))
    : Math.max(backendCoCount, draftCoCount);

  // 2. KYC Documents
  const kycProductId = applicationProductDetailsId;
  const applicantKyc = primaryKycForSequence(kycList, 0, kycProductId);
  const coApplicantKycs = Array.from(
    { length: Number(coApplicantsCount) || 0 },
    (_, index) => primaryKycForSequence(kycList, index + 1, kycProductId)
  );
  const kycDocuments = {
    applicant: mapKycPerson(applicantKyc, existingDraft.kycDocuments?.applicant),
    coApplicants: coApplicantKycs.map((coKyc, index) =>
      mapKycPerson(coKyc, existingDraft.kycDocuments?.coApplicants?.[index])
    ),
  };

  // 3. Personal Information / Customer Registration (Sequence-Aware Relational Matching)
  const claimedPersonalRows = new Set();
  const kycSequenceById = new Map(
    kycList
      .map((k) => [
        k?.applicationKYCDocumentId ?? k?.ApplicationKYCDocumentId ?? k?.kycDocumentId ?? k?.KycDocumentId,
        k?.applicantSequence ?? k?.ApplicantSequence,
      ])
      .filter(([id, seq]) => hasRecordId(id) && hasRecordId(seq))
      .map(([id, seq]) => [String(id), Number(seq)])
  );

  // Match priority: KYC record id -> applicantSequence -> draft personalInformationId ->
  // agentCustomerId + applicationProductDetailsId (single unclaimed row only).
  const findPersonalRowForSequence = (targetSeq, targetKycRow, draftPersonalId = null) => {
    if (!Array.isArray(personalList) || personalList.length === 0) return null;
    const available = personalList.filter((p) => !claimedPersonalRows.has(p));
    const claim = (row) => {
      if (row) claimedPersonalRows.add(row);
      return row || null;
    };
    const targetKycId = targetKycRow?.applicationKYCDocumentId ?? targetKycRow?.ApplicationKYCDocumentId ?? targetKycRow?.kycDocumentId ?? targetKycRow?.KycDocumentId;

    // 1. Primary: Strictly match by applicationKYCDocumentId
    if (hasRecordId(targetKycId)) {
      const matched = available.find((p) => {
        const pKycId = personalRowKycId(p);
        return hasRecordId(pKycId) && Number(pKycId) === Number(targetKycId);
      });
      if (matched) return claim(matched);
    }

    // 2. applicantSequence on the personal row, or on the KYC record it points to
    const matchedBySeq = available.find((p) => {
      const rawSeq = p.applicantSequence ?? p.ApplicantSequence;
      if (hasRecordId(rawSeq)) return Number(rawSeq) === targetSeq;
      const pKycId = personalRowKycId(p);
      return hasRecordId(pKycId) && kycSequenceById.get(String(pKycId)) === targetSeq;
    });
    if (matchedBySeq) return claim(matchedBySeq);

    // 3. personalInformationId already known from the draft
    if (hasRecordId(draftPersonalId)) {
      const matchedById = available.find((p) => hasRecordId(personalRowId(p)) && Number(personalRowId(p)) === Number(draftPersonalId));
      if (matchedById) return claim(matchedById);
    }

    // 4. Rows without a KYC link that carry this application's customer / product ids
    const unlinked = available.filter((p) => !hasRecordId(personalRowKycId(p)) && personalRowBelongsToApplication(p, {
      kycIds: new Set(),
      agentCustomerId: appIdStr,
      productDetailsId: applicationProductDetailsId,
    }));
    if (unlinked.length === 1) return claim(unlinked[0]);

    return null;
  };

  const mapPersonalPerson = (persRow = {}, draftPers = {}, kycRow = {}, defaultName = '', defaultMobile = '', defaultEmail = '', isPrimary = false) => {
    const rawPersId = persRow.personalInformationId ?? persRow.PersonalInformationId;
    const rawDraftPersId = draftPers.personalInformationId;
    const fallbackDraftPersId = isPrimary
      ? (
          existingDraft.registration?.personalInformation?.applicant?.personalInformationId ||
          existingDraft.sections?.personalInformation?.applicant?.personalInformationId ||
          existingDraft.personalInformation?.applicant?.personalInformationId ||
          null
        )
      : null;
    // First non-empty value wins, so an empty backend field never wipes a saved draft value.
    const filled = (...values) => values.find((value) => hasRecordId(value) && String(value).trim() !== '');
    const personalInformationId = filled(rawPersId, rawDraftPersId, fallbackDraftPersId) ?? null;
    const relationshipWithApplicant = filled(persRow.relationshipId, persRow.RelationshipId, persRow.relationshipWithApplicant, persRow.RelationshipWithApplicant, draftPers.relationshipWithApplicant) ?? (isPrimary ? 'SELF' : '');
    const title = filled(persRow.titleId, persRow.TitleId, persRow.title, persRow.Title, draftPers.title) ?? '';
    const rawFirst = filled(persRow.firstName, persRow.FirstName, draftPers.firstName);
    const rawMiddle = filled(persRow.middleName, persRow.MiddleName, draftPers.middleName);
    const rawLast = filled(persRow.lastName, persRow.LastName, draftPers.lastName);

    const hasSavedStructuredName = Boolean(rawFirst || rawMiddle || rawLast);

    let firstName = rawFirst ?? '';
    let middleName = rawMiddle ?? '';
    let lastName = rawLast ?? '';

    if (!hasSavedStructuredName && isPrimary && defaultName) {
      const split = splitFullName(defaultName);
      firstName = split.firstName;
      middleName = split.middleName;
      lastName = split.lastName;
    }
    const fatherOrSpouseName = filled(persRow.fatherSpouseName, persRow.FatherSpouseName, persRow.fatherOrSpouseName, persRow.FatherOrSpouseName, draftPers.fatherOrSpouseName) ?? '';
    const mothersMaidenName = filled(persRow.mothersMaidenName, persRow.MothersMaidenName, draftPers.mothersMaidenName) ?? '';
    const rawDob = filled(persRow.dateOfBirth, persRow.DateOfBirth, draftPers.dateOfBirth);
    const dateOfBirth = normalizeDateOfBirth(rawDob);
    const religion = filled(persRow.religionId, persRow.ReligionId, persRow.religion, persRow.Religion, draftPers.religion) ?? '';
    const category = filled(persRow.casteId, persRow.CasteId, persRow.category, persRow.Category, draftPers.category) ?? '';
    const gender = filled(persRow.genderId, persRow.GenderId, persRow.gender, persRow.Gender, draftPers.gender) ?? '';
    const maritalStatus = filled(persRow.maritalStatusId, persRow.MaritalStatusId, persRow.maritalStatus, persRow.MaritalStatus, draftPers.maritalStatus) ?? '';
    const mobileNo = filled(persRow.mobileNumber, persRow.MobileNumber, persRow.mobileNo, persRow.MobileNo, isPrimary ? defaultMobile : undefined, draftPers.mobileNo) ?? '';
    const emailId = filled(persRow.emailId, persRow.EmailId, persRow.email, persRow.Email, isPrimary ? defaultEmail : undefined, draftPers.emailId) ?? '';
    const panCardNo = filled(kycRow?.panCardNo, kycRow?.PanCardNo, kycRow?.PANCardNo, persRow.panCardNo, persRow.PanCardNo, draftPers.panCardNo) ?? '';

    return {
      personalInformationId,
      relationshipWithApplicant,
      title,
      firstName,
      middleName,
      lastName,
      fatherOrSpouseName,
      mothersMaidenName,
      dateOfBirth,
      religion,
      category,
      gender,
      maritalStatus,
      mobileNo,
      emailId,
      panCardNo,
    };
  };

  const draftCoApplicantPersonal = (idx) =>
    existingDraft.registration?.personalInformation?.coApplicants?.[idx] ||
    existingDraft.personalInformation?.coApplicants?.[idx] ||
    {};
  // Co-applicants are matched by their own KYC records before the applicant, so the
  // applicant fallbacks can never claim a co-applicant row.
  const coApplicantPersList = Array.from({ length: Number(coApplicantsCount) || 0 }, (_, idx) =>
    findPersonalRowForSequence(idx + 1, coApplicantKycs[idx], draftCoApplicantPersonal(idx).personalInformationId)
  );
  const applicantPers = findPersonalRowForSequence(0, applicantKyc);

  const coApplicantPersonalIds = new Set(
    coApplicantPersList
      .map((p) => p?.personalInformationId ?? p?.PersonalInformationId)
      .filter((id) => id !== undefined && id !== null && id !== '')
      .map(Number)
  );

  const mappedCoApplicants = Array.from({ length: Number(coApplicantsCount) || 0 }, (_, idx) => {
    const coPers = coApplicantPersList[idx] || {};
    const draftCo = draftCoApplicantPersonal(idx);
    return mapPersonalPerson(coPers, draftCo, coApplicantKycs[idx], '', '', '', false);
  });

  const draftApplicant =
    existingDraft.registration?.personalInformation?.applicant ||
    existingDraft.sections?.personalInformation?.applicant ||
    existingDraft.personalInformation?.applicant ||
    {};
  const draftAppId =
    draftApplicant.personalInformationId ??
    existingDraft.registration?.personalInformation?.applicant?.personalInformationId ??
    existingDraft.sections?.personalInformation?.applicant?.personalInformationId ??
    existingDraft.personalInformation?.applicant?.personalInformationId ??
    null;
  const isDraftAppIdConflicting = draftAppId && coApplicantPersonalIds.has(Number(draftAppId));

  const cleanDraftApplicant = isDraftAppIdConflicting
    ? {
        ...draftApplicant,
        personalInformationId: null,
        fatherOrSpouseName: '',
        mothersMaidenName: '',
        dateOfBirth: '',
        religion: '',
        category: '',
        gender: '',
        maritalStatus: '',
      }
    : {
        ...draftApplicant,
        personalInformationId: draftAppId,
      };

  const mappedApplicant = mapPersonalPerson(
    applicantPers || {},
    cleanDraftApplicant,
    applicantKyc,
    customerName,
    mobile,
    email,
    true
  );

  // Guarantee applicant personalInformationId cannot collide with any co-applicant ID
  if (mappedApplicant.personalInformationId && coApplicantPersonalIds.has(Number(mappedApplicant.personalInformationId))) {
    mappedApplicant.personalInformationId = null;
  }

  const personalInformation = {
    applicant: mappedApplicant,
    coApplicants: mappedCoApplicants,
  };

  // 4. Address Details (Sequence-Aware Relational Matching with Claimed ID Protection)
  const rawAddressSource =
    backendData.addressDetails ??
    backendData.AddressDetails ??
    backendData.applicationAddressDetails ??
    backendData.ApplicationAddressDetails;
  const isBackendAddressExplicit = rawAddressSource !== undefined && rawAddressSource !== null;

  const claimedAddressIds = new Set();

  const getAddrId = (a) =>
    a?.applicationAddressDetailsId ??
    a?.ApplicationAddressDetailsId ??
    a?.addressDetailsId ??
    a?.AddressDetailsId ??
    a?.id ??
    a?.Id ??
    null;

  // addressType: "AADHAAR" (Aadhaar/current address, default) or "MAILING" (separate mailing address).
  // Rows without addressType are treated as AADHAAR, matching the backend default.
  const isMailingAddressRow = (a) =>
    String(a?.addressType ?? a?.AddressType ?? '').trim().toUpperCase() === 'MAILING';

  const findAddressRowForSequence = (targetSeq, resolvedPers, resolvedKyc) => {
    if (!Array.isArray(addressList) || addressList.length === 0) return null;
    const persId = resolvedPers?.personalInformationId ?? resolvedPers?.PersonalInformationId;
    const kycId = resolvedKyc?.applicationKYCDocumentId ?? resolvedKyc?.ApplicationKYCDocumentId ?? resolvedKyc?.kycDocumentId;

    // Mailing rows are never the Aadhaar/current address.
    const unclaimedList = addressList.filter((a) => {
      if (isMailingAddressRow(a)) return false;
      const id = getAddrId(a);
      return !id || !claimedAddressIds.has(Number(id));
    });

    if (unclaimedList.length === 0) return null;

    // 1. Primary: Match by exact relational ownership: address.personalInformationId === resolvedPerson.personalInformationId
    if (persId) {
      const matchedByPers = unclaimedList.filter((a) => {
        const aPersId = a.personalInformationId ?? a.PersonalInformationId;
        return aPersId !== undefined && aPersId !== null && aPersId !== '' && Number(aPersId) === Number(persId);
      });

      if (matchedByPers.length === 1) {
        const chosen = matchedByPers[0];
        const id = getAddrId(chosen);
        if (id) claimedAddressIds.add(Number(id));
        return chosen;
      }

      if (matchedByPers.length > 1) {
        // Multiple addresses under same personalInformationId (historical corrupted state)
        // Check explicit sequence if present
        const matchedBySeq = matchedByPers.find((a) => {
          const rawSeq = a.applicantSequence ?? a.ApplicantSequence;
          return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
        });
        if (matchedBySeq) {
          const id = getAddrId(matchedBySeq);
          if (id) claimedAddressIds.add(Number(id));
          return matchedBySeq;
        }

        // Last-resort recovery for historical records: deterministic stable allocation among unclaimed rows
        const sorted = [...matchedByPers].sort((x, y) => (Number(getAddrId(x)) || 0) - (Number(getAddrId(y)) || 0));
        const chosen = sorted[0];
        if (chosen) {
          const id = getAddrId(chosen);
          if (id) claimedAddressIds.add(Number(id));
          return chosen;
        }
      }

      // Explicit personalInformationId exists but no matching address was found in backend.
      // Do NOT fall back to addresses belonging to another person.
      return null;
    }

    // 2. Secondary: Match by applicationKYCDocumentId if present
    if (kycId) {
      const matched = unclaimedList.find((a) => {
        const aKycId = a.applicationKYCDocumentId ?? a.ApplicationKYCDocumentId;
        return aKycId !== undefined && aKycId !== null && aKycId !== '' && Number(aKycId) === Number(kycId);
      });
      if (matched) {
        const id = getAddrId(matched);
        if (id) claimedAddressIds.add(Number(id));
        return matched;
      }
    }

    // 3. Match by applicantSequence if present
    const matchedBySeq = unclaimedList.find((a) => {
      const rawSeq = a.applicantSequence ?? a.ApplicantSequence;
      return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
    });
    if (matchedBySeq) {
      const id = getAddrId(matchedBySeq);
      if (id) claimedAddressIds.add(Number(id));
      return matchedBySeq;
    }

    // 4. Main Applicant ONLY: fallback only if applicant has NO personalInformation row yet
    // and candidate belongs to current application and does not belong to a co-applicant
    if (targetSeq === 0 && !persId && unclaimedList.length > 0) {
      const candidate = unclaimedList.find((a) => {
        const aPersId = a.personalInformationId ?? a.PersonalInformationId;
        if (aPersId && coApplicantPersonalIds.has(Number(aPersId))) return false;
        const rawSeq = a.applicantSequence ?? a.ApplicantSequence;
        return rawSeq === undefined || rawSeq === null || Number(rawSeq) === 0;
      });
      if (candidate) {
        const id = getAddrId(candidate);
        if (id) claimedAddressIds.add(Number(id));
        return candidate;
      }
    }

    return null;
  };

  // Finds the MAILING row for a person (same personalInformation, not the Aadhaar row).
  const findMailingRowForPerson = (resolvedPers, aadhaarRow) => {
    if (!Array.isArray(addressList) || addressList.length === 0) return null;
    const persId = resolvedPers?.personalInformationId ?? resolvedPers?.PersonalInformationId;
    if (!persId) return null;
    const aadhaarId = getAddrId(aadhaarRow);
    const chosen = addressList.find((a) => {
      if (!isMailingAddressRow(a)) return false;
      const id = getAddrId(a);
      if (!id || Number(id) === Number(aadhaarId) || claimedAddressIds.has(Number(id))) return false;
      const aPersId = a.personalInformationId ?? a.PersonalInformationId;
      return aPersId !== undefined && aPersId !== null && aPersId !== '' && Number(aPersId) === Number(persId);
    }) || null;
    const chosenId = getAddrId(chosen);
    if (chosenId) claimedAddressIds.add(Number(chosenId));
    return chosen;
  };

  // Maps the MAILING row. Backend is authoritative when address rows are returned: no MAILING row means no mailing address.
  const mapMailingRow = (mailingRow, draftMailing = {}) => {
    const source = mailingRow || (isBackendAddressExplicit ? {} : (draftMailing || {}));
    const rawId = mailingRow ? getAddrId(mailingRow) : (isBackendAddressExplicit ? null : draftMailing?.addressDetailsId);
    const addressDetailsId =
      rawId !== null && rawId !== undefined && !isNaN(Number(rawId)) && Number(rawId) > 0
        ? Number(rawId)
        : null;
    const city = source.cityId ?? source.CityId ?? source.city ?? source.City ?? '';
    const state = source.stateId ?? source.StateId ?? source.state ?? source.State ?? '';
    return {
      addressDetailsId,
      addressLine1: source.addressLine1 ?? source.AddressLine1 ?? '',
      addressLine2: source.addressLine2 ?? source.AddressLine2 ?? '',
      landmark: source.landmark ?? source.Landmark ?? '',
      city,
      state,
      pincode: source.pincode ?? source.Pincode ?? source.postalCode ?? source.PostalCode ?? source.pinCode ?? source.PinCode ?? '',
    };
  };

  const mapAddressPerson = (addrRow = {}, draftAddr = {}, targetSeq = 0, resolvedPersId = null, mailingRow = null) => {
    // Foreign parent ID guard: reject if addrRow's personalInformationId conflicts with resolvedPersId
    const rowPersId = addrRow.personalInformationId ?? addrRow.PersonalInformationId;
    const isRowForeign = resolvedPersId && rowPersId && Number(rowPersId) !== Number(resolvedPersId);
    const effectiveAddrRow = isRowForeign ? {} : addrRow;

    const rawAddressId = getAddrId(effectiveAddrRow);
    const addressDetailsId =
      rawAddressId !== null && rawAddressId !== undefined && !isNaN(Number(rawAddressId)) && Number(rawAddressId) > 0
        ? Number(rawAddressId)
        : null;

    // Stale draft protection: Do not restore draft address if its ID was claimed by another person,
    // or if its personalInformationId belongs to a co-applicant while targetSeq is 0,
    // or if its personalInformationId conflicts with resolvedPersId,
    // or if backend returned an authoritative address array and this person has no address row in backend.
    const isDraftIdClaimed = draftAddr.addressDetailsId && claimedAddressIds.has(Number(draftAddr.addressDetailsId)) && (!addressDetailsId || Number(draftAddr.addressDetailsId) !== addressDetailsId);
    const isDraftPersConflicting =
      (targetSeq === 0 && draftAddr.personalInformationId && coApplicantPersonalIds.has(Number(draftAddr.personalInformationId))) ||
      (resolvedPersId && draftAddr.personalInformationId && Number(draftAddr.personalInformationId) !== Number(resolvedPersId));
    const isDraftSuppressedByExplicitBackend =
      isBackendAddressExplicit && !addressDetailsId && hasRecordId(draftAddr.addressDetailsId ?? draftAddr.applicationAddressDetailsId);

    const safeDraftAddr = isDraftIdClaimed || isDraftPersConflicting || isDraftSuppressedByExplicitBackend ? {} : draftAddr;

    const personalInformationId =
      effectiveAddrRow.personalInformationId ??
      effectiveAddrRow.PersonalInformationId ??
      (targetSeq === 0 && safeDraftAddr.personalInformationId && coApplicantPersonalIds.has(Number(safeDraftAddr.personalInformationId)) ? null : safeDraftAddr.personalInformationId) ??
      resolvedPersId ??
      null;

    const addressLine1 = effectiveAddrRow.addressLine1 ?? effectiveAddrRow.AddressLine1 ?? safeDraftAddr.addressLine1 ?? safeDraftAddr.current?.addressLine1 ?? '';
    const addressLine2 = effectiveAddrRow.addressLine2 ?? effectiveAddrRow.AddressLine2 ?? safeDraftAddr.addressLine2 ?? safeDraftAddr.current?.addressLine2 ?? '';
    const landmark = effectiveAddrRow.landmark ?? effectiveAddrRow.Landmark ?? safeDraftAddr.landmark ?? safeDraftAddr.current?.landmark ?? '';
    const city = effectiveAddrRow.cityId ?? effectiveAddrRow.CityId ?? effectiveAddrRow.city ?? effectiveAddrRow.City ?? safeDraftAddr.city ?? safeDraftAddr.current?.city ?? '';
    const state = effectiveAddrRow.stateId ?? effectiveAddrRow.StateId ?? effectiveAddrRow.state ?? effectiveAddrRow.State ?? safeDraftAddr.state ?? safeDraftAddr.current?.state ?? '';
    const pincode = effectiveAddrRow.pincode ?? effectiveAddrRow.Pincode ?? effectiveAddrRow.postalCode ?? effectiveAddrRow.PostalCode ?? effectiveAddrRow.pinCode ?? effectiveAddrRow.PinCode ?? safeDraftAddr.pincode ?? safeDraftAddr.current?.pincode ?? '';
    const rawMailing = effectiveAddrRow.mailingAsCurrent ?? effectiveAddrRow.MailingAsCurrent ?? effectiveAddrRow.mailingSameAsCurrent ?? effectiveAddrRow.MailingSameAsCurrent ?? safeDraftAddr.mailingSameAsCurrent;
    const mailingSameAsCurrent = rawMailing !== undefined && rawMailing !== null && rawMailing !== ''
      ? (rawMailing === true || rawMailing === 1 || String(rawMailing).toLowerCase() === 'yes' ? 'Yes' : 'No')
      : (safeDraftAddr.mailingSameAsCurrent || 'Yes');

    return {
      addressDetailsId,
      applicationAddressDetailsId: addressDetailsId,
      personalInformationId,
      addressLine1,
      addressLine2,
      landmark,
      city,
      cityId: city,
      state,
      stateId: state,
      pincode,
      mailingSameAsCurrent,
      // Separate MAILING address (only meaningful when mailingSameAsCurrent is 'No').
      mailing: mapMailingRow(mailingRow, safeDraftAddr.mailing),
      current: {
        addressLine1,
        addressLine2,
        landmark,
        city,
        cityId: city,
        state,
        stateId: state,
        pincode,
      },
    };
  };

  const applicantAddr = findAddressRowForSequence(0, applicantPers, applicantKyc) || {};
  const coApplicantAddrsList = Array.from({ length: Number(coApplicantsCount) || 0 }, (_, idx) => {
    return findAddressRowForSequence(idx + 1, coApplicantPersList[idx], coApplicantKycs[idx]) || {};
  });
  const applicantMailingRow = findMailingRowForPerson(applicantPers, applicantAddr);
  const coApplicantMailingRowsList = Array.from({ length: Number(coApplicantsCount) || 0 }, (_, idx) => {
    return findMailingRowForPerson(coApplicantPersList[idx], coApplicantAddrsList[idx]);
  });

  const addressDetails = {
    applicant: mapAddressPerson(
      applicantAddr,
      existingDraft.addressDetails?.applicant || existingDraft.sections?.addressDetails?.applicant,
      0,
      mappedApplicant?.personalInformationId || applicantPers?.personalInformationId,
      applicantMailingRow
    ),
    coApplicants: Array.from({ length: Number(coApplicantsCount) || 0 }, (_, idx) => {
      const coAddr = coApplicantAddrsList[idx] || {};
      const draftCo = existingDraft.addressDetails?.coApplicants?.[idx] || existingDraft.sections?.addressDetails?.coApplicants?.[idx] || {};
      return mapAddressPerson(
        coAddr,
        draftCo,
        idx + 1,
        mappedCoApplicants[idx]?.personalInformationId || coApplicantPersList[idx]?.personalInformationId,
        coApplicantMailingRowsList[idx]
      );
    }),
  };

  // 5. Employment & Income Details (Sequence-Aware Relational Matching with Claimed ID Protection)
  const rawEmpSource =
    backendData.employmentIncome ??
    backendData.EmploymentIncome ??
    backendData.applicationEmploymentIncomeDetails ??
    backendData.ApplicationEmploymentIncomeDetails;
  const isBackendEmpExplicit = rawEmpSource !== undefined && rawEmpSource !== null;

  const claimedEmploymentIds = new Set();

  const getEmpId = (e) =>
    e?.applicationEmploymentIncomeDetailsId ??
    e?.ApplicationEmploymentIncomeDetailsId ??
    e?.employmentIncomeDetailsId ??
    e?.EmploymentIncomeDetailsId ??
    e?.id ??
    e?.Id ??
    null;

  const findEmploymentRowForSequence = (targetSeq, resolvedAddr, resolvedPers, personName = '') => {
    if (!Array.isArray(empList) || empList.length === 0) return null;
    const addrId = resolvedAddr?.applicationAddressDetailsId ?? resolvedAddr?.ApplicationAddressDetailsId ?? resolvedAddr?.addressDetailsId;
    const persId = resolvedPers?.personalInformationId ?? resolvedPers?.PersonalInformationId;

    const unclaimedEmps = empList.filter((e) => {
      const id = getEmpId(e);
      return !id || !claimedEmploymentIds.has(Number(id));
    });

    if (unclaimedEmps.length === 0) return null;

    // 1. Exact matching address ID + unclaimed employment row
    if (addrId) {
      const matchedByAddr = unclaimedEmps.filter((e) => {
        const eAddrId = e.applicationAddressDetailsId ?? e.ApplicationAddressDetailsId ?? e.addressDetailsId ?? e.AddressDetailsId;
        return eAddrId !== undefined && eAddrId !== null && eAddrId !== '' && Number(eAddrId) === Number(addrId);
      });

      if (matchedByAddr.length === 1) {
        const chosen = matchedByAddr[0];
        const id = getEmpId(chosen);
        if (id) claimedEmploymentIds.add(Number(id));
        return chosen;
      }

      if (matchedByAddr.length > 1) {
        // Multiple employment records share the same addressId (historical corrupted state)
        // Check explicit sequence if present
        const matchedBySeq = matchedByAddr.find((e) => {
          const rawSeq = e.applicantSequence ?? e.ApplicantSequence;
          return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
        });
        if (matchedBySeq) {
          const id = getEmpId(matchedBySeq);
          if (id) claimedEmploymentIds.add(Number(id));
          return matchedBySeq;
        }

        // Weak recovery signal: check if employerBusinessName contains or matches the person's name
        if (personName && String(personName).trim().length > 2) {
          const nameLower = String(personName).trim().toLowerCase();
          const nameParts = nameLower.split(/\s+/).filter((p) => p.length > 2);
          const matchedByName = matchedByAddr.find((e) => {
            const bizName = String(e.employerBusinessName || e.EmployerBusinessName || '').toLowerCase();
            return nameParts.some((part) => bizName.includes(part));
          });
          if (matchedByName) {
            const id = getEmpId(matchedByName);
            if (id) claimedEmploymentIds.add(Number(id));
            return matchedByName;
          }
        }

        // Stable unclaimed candidate allocation for historical corrupted data with same address ID
        const sorted = [...matchedByAddr].sort((x, y) => (Number(getEmpId(x)) || 0) - (Number(getEmpId(y)) || 0));
        const chosen = sorted[0];
        if (chosen) {
          const id = getEmpId(chosen);
          if (id) claimedEmploymentIds.add(Number(id));
          return chosen;
        }
      }

      // Explicit addressId provided but no matching employment record found.
      // Do NOT fall back to employments belonging to other addresses.
      return null;
    }

    // 2. Secondary: If addrId is missing, check explicit sequence ONLY among current application records
    const matchedBySeq = unclaimedEmps.find((e) => {
      const rawSeq = e.applicantSequence ?? e.ApplicantSequence;
      return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
    });
    if (matchedBySeq) {
      const id = getEmpId(matchedBySeq);
      if (id) claimedEmploymentIds.add(Number(id));
      return matchedBySeq;
    }

    // 3. Match by personalInformationId if present on employment record
    if (persId) {
      const matched = unclaimedEmps.find((e) => {
        const ePersId = e.personalInformationId ?? e.PersonalInformationId;
        return ePersId !== undefined && ePersId !== null && ePersId !== '' && Number(ePersId) === Number(persId);
      });
      if (matched) {
        const id = getEmpId(matched);
        if (id) claimedEmploymentIds.add(Number(id));
        return matched;
      }
    }

    return null;
  };

  const mapEmploymentPerson = (empRow = {}, draftEmp = {}, resolvedAddrId = null) => {
    // Foreign parent ID guard: reject if empRow's applicationAddressDetailsId conflicts with resolvedAddrId
    const rowAddrId = empRow.applicationAddressDetailsId ?? empRow.ApplicationAddressDetailsId ?? empRow.addressDetailsId ?? empRow.AddressDetailsId;
    const isRowForeign = resolvedAddrId && rowAddrId && Number(rowAddrId) !== Number(resolvedAddrId);
    const effectiveEmpRow = isRowForeign ? {} : empRow;

    const rawEmpId = getEmpId(effectiveEmpRow);
    const isDraftIdClaimed = draftEmp.employmentIncomeDetailsId && claimedEmploymentIds.has(Number(draftEmp.employmentIncomeDetailsId)) && (!rawEmpId || Number(draftEmp.employmentIncomeDetailsId) !== Number(rawEmpId));
    const isDraftAddrConflicting = resolvedAddrId && draftEmp.applicationAddressDetailsId && Number(draftEmp.applicationAddressDetailsId) !== Number(resolvedAddrId);
    const isDraftSuppressedByExplicitBackend =
      isBackendEmpExplicit && !rawEmpId && hasRecordId(draftEmp.employmentIncomeDetailsId ?? draftEmp.applicationEmploymentIncomeDetailsId);

    const safeDraftEmp = isDraftIdClaimed || isDraftAddrConflicting || isDraftSuppressedByExplicitBackend ? {} : draftEmp;

    const employmentIncomeDetailsId =
      rawEmpId !== null && rawEmpId !== undefined && !isNaN(Number(rawEmpId)) && Number(rawEmpId) > 0
        ? Number(rawEmpId)
        : (safeDraftEmp.employmentIncomeDetailsId ?? safeDraftEmp.applicationEmploymentIncomeDetailsId ?? null);

    const applicationAddressDetailsId =
      effectiveEmpRow.applicationAddressDetailsId ??
      effectiveEmpRow.ApplicationAddressDetailsId ??
      effectiveEmpRow.addressDetailsId ??
      effectiveEmpRow.AddressDetailsId ??
      resolvedAddrId ??
      safeDraftEmp.applicationAddressDetailsId ??
      null;

    const employerBusinessName = effectiveEmpRow.employerBusinessName ?? effectiveEmpRow.EmployerBusinessName ?? effectiveEmpRow.employerName ?? effectiveEmpRow.EmployerName ?? safeDraftEmp.employerBusinessName ?? safeDraftEmp.employerName ?? '';
    const designationNatureOfBusiness = effectiveEmpRow.designationNatureOfBusiness ?? effectiveEmpRow.DesignationNatureOfBusiness ?? effectiveEmpRow.designation ?? effectiveEmpRow.Designation ?? safeDraftEmp.designationNatureOfBusiness ?? safeDraftEmp.designation ?? '';
    const employmentNature = effectiveEmpRow.employmentTypeId ?? effectiveEmpRow.EmploymentTypeId ?? effectiveEmpRow.employmentNature ?? effectiveEmpRow.EmploymentNature ?? effectiveEmpRow.employmentType ?? effectiveEmpRow.EmploymentType ?? safeDraftEmp.employmentNature ?? safeDraftEmp.employmentType ?? '';
    const qualification = effectiveEmpRow.educationId ?? effectiveEmpRow.EducationId ?? effectiveEmpRow.qualification ?? effectiveEmpRow.Qualification ?? safeDraftEmp.qualification ?? safeDraftEmp.educationId ?? '';
    const industryType = effectiveEmpRow.industryType ?? effectiveEmpRow.IndustryType ?? safeDraftEmp.industryType ?? '';
    const totalExperience = effectiveEmpRow.totalExperience ?? effectiveEmpRow.TotalExperience ?? effectiveEmpRow.totalExperienceYears ?? effectiveEmpRow.TotalExperienceYears ?? safeDraftEmp.totalExperience ?? safeDraftEmp.totalExperienceYears ?? '';
    const grossMonthlyIncome = effectiveEmpRow.grossMonthlyIncome ?? effectiveEmpRow.GrossMonthlyIncome ?? safeDraftEmp.grossMonthlyIncome ?? '';
    const otherMonthlyIncome = effectiveEmpRow.otherMonthlyIncome ?? effectiveEmpRow.OtherMonthlyIncome ?? effectiveEmpRow.otherIncomeMonthly ?? effectiveEmpRow.OtherIncomeMonthly ?? safeDraftEmp.otherMonthlyIncome ?? safeDraftEmp.otherIncomeMonthly ?? '';
    const netMonthlyIncome = effectiveEmpRow.netMonthlyIncome ?? effectiveEmpRow.NetMonthlyIncome ?? safeDraftEmp.netMonthlyIncome ?? '';
    const grossAnnualIncome = effectiveEmpRow.grossAnnualIncome ?? effectiveEmpRow.GrossAnnualIncome ?? safeDraftEmp.grossAnnualIncome ?? '';

    return {
      employmentIncomeDetailsId,
      applicationEmploymentIncomeDetailsId: employmentIncomeDetailsId,
      applicationAddressDetailsId,
      employerBusinessName,
      employerName: employerBusinessName,
      designationNatureOfBusiness,
      designation: designationNatureOfBusiness,
      employmentNature,
      employmentType: employmentNature,
      employmentTypeId: employmentNature,
      qualification,
      educationId: qualification,
      industryType,
      totalExperienceYears: totalExperience,
      totalExperience,
      grossMonthlyIncome,
      otherIncomeMonthly: otherMonthlyIncome,
      otherMonthlyIncome,
      netMonthlyIncome,
      grossAnnualIncome,
    };
  };

  const applicantAddrId = addressDetails.applicant?.applicationAddressDetailsId ?? addressDetails.applicant?.addressDetailsId;
  const applicantEmp = findEmploymentRowForSequence(0, addressDetails.applicant, applicantPers, customerName) || {};
  const coApplicantEmpsList = Array.from({ length: Number(coApplicantsCount) || 0 }, (_, idx) => {
    const coPers = coApplicantPersList[idx] || {};
    const coName = [
      coPers.firstName ?? coPers.FirstName,
      coPers.middleName ?? coPers.MiddleName,
      coPers.lastName ?? coPers.LastName
    ].filter(Boolean).join(' ') || coPers.fullName || coPers.FullName || '';
    return findEmploymentRowForSequence(idx + 1, addressDetails.coApplicants[idx], coPers, coName) || {};
  });

  const employmentIncome = {
    applicant: mapEmploymentPerson(applicantEmp, existingDraft.employmentIncome?.applicant, applicantAddrId),
    coApplicants: Array.from({ length: Number(coApplicantsCount) || 0 }, (_, idx) => {
      const coEmp = coApplicantEmpsList[idx] || {};
      const draftCo = existingDraft.employmentIncome?.coApplicants?.[idx] || {};
      const coAddrId = addressDetails.coApplicants[idx]?.applicationAddressDetailsId ?? addressDetails.coApplicants[idx]?.addressDetailsId;
      return mapEmploymentPerson(coEmp, draftCo, coAddrId);
    }),
  };

  // 6. Bank & Existing Loans Details (Sequence-Aware Relational Matching with Claimed ID Protection)
  const rawBankSource =
    backendData.bankExistingLoans ??
    backendData.BankExistingLoans ??
    backendData.applicationBankExistingLoanDetails ??
    backendData.ApplicationBankExistingLoanDetails;
  const isBackendBankExplicit = rawBankSource !== undefined && rawBankSource !== null;

  const claimedBankIds = new Set();

  const getBankId = (b) =>
    b?.applicationBankExistingLoanDetailsId ??
    b?.ApplicationBankExistingLoanDetailsId ??
    b?.bankLoan?.applicationBankExistingLoanDetailsId ??
    b?.BankLoan?.ApplicationBankExistingLoanDetailsId ??
    b?.bankExistingLoansId ??
    b?.id ??
    b?.Id ??
    null;

  const filterBankRowsForSequence = (targetSeq, resolvedEmp) => {
    if (!Array.isArray(bankList) || bankList.length === 0) return [];
    const empId = resolvedEmp?.applicationEmploymentIncomeDetailsId ?? resolvedEmp?.ApplicationEmploymentIncomeDetailsId ?? resolvedEmp?.employmentIncomeDetailsId;

    const unclaimedBanks = bankList.filter((b) => {
      const id = getBankId(b);
      return !id || !claimedBankIds.has(Number(id));
    });

    if (unclaimedBanks.length === 0) return [];

    // 1. Primary: Match by applicationEmploymentIncomeDetailsId
    if (empId) {
      const matched = unclaimedBanks.filter((b) => {
        const bEmpId =
          b.applicationEmploymentIncomeDetailsId ??
          b.ApplicationEmploymentIncomeDetailsId ??
          b.bankLoan?.applicationEmploymentIncomeDetailsId ??
          b.BankLoan?.ApplicationEmploymentIncomeDetailsId ??
          b.employmentIncomeDetailsId ??
          b.EmploymentIncomeDetailsId;
        return bEmpId !== undefined && bEmpId !== null && bEmpId !== '' && Number(bEmpId) === Number(empId);
      });
      if (matched.length > 0) {
        matched.forEach((b) => {
          const id = getBankId(b);
          if (id) claimedBankIds.add(Number(id));
        });
        return matched;
      }

      // Explicit empId provided but no matching bank record found.
      // Do NOT fall back to bank rows belonging to other employments.
      return [];
    }

    // 2. Secondary: Match by applicantSequence if present
    const matchedBySeq = unclaimedBanks.filter((b) => {
      const rawSeq = b.applicantSequence ?? b.ApplicantSequence ?? b.bankLoan?.applicantSequence;
      return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
    });
    if (matchedBySeq.length > 0) {
      matchedBySeq.forEach((b) => {
        const id = getBankId(b);
        if (id) claimedBankIds.add(Number(id));
      });
      return matchedBySeq;
    }

    return [];
  };

  const mapBankRecord = (b = {}, defaultHolderName = '', draftBank = {}, resolvedEmpId = null) => {
    const normalizedB = normalizeBankBackendRow(b);
    // Foreign parent ID guard: reject if bank row's applicationEmploymentIncomeDetailsId conflicts with resolvedEmpId
    const rowEmpId =
      normalizedB.applicationEmploymentIncomeDetailsId ??
      normalizedB.ApplicationEmploymentIncomeDetailsId ??
      normalizedB.employmentIncomeDetailsId ??
      normalizedB.EmploymentIncomeDetailsId;
    const isRowForeign = resolvedEmpId && rowEmpId && Number(rowEmpId) !== Number(resolvedEmpId);
    const effectiveBankRow = isRowForeign ? {} : normalizedB;

    const rawBankId = getBankId(effectiveBankRow);
    const isDraftIdClaimed = draftBank.applicationBankExistingLoanDetailsId && claimedBankIds.has(Number(draftBank.applicationBankExistingLoanDetailsId)) && (!rawBankId || Number(draftBank.applicationBankExistingLoanDetailsId) !== Number(rawBankId));
    const isDraftEmpConflicting = resolvedEmpId && draftBank.applicationEmploymentIncomeDetailsId && Number(draftBank.applicationEmploymentIncomeDetailsId) !== Number(resolvedEmpId);
    const isDraftSuppressedByExplicitBackend =
      isBackendBankExplicit && !rawBankId && hasRecordId(draftBank.applicationBankExistingLoanDetailsId);

    const safeDraftBank = isDraftIdClaimed || isDraftEmpConflicting || isDraftSuppressedByExplicitBackend ? {} : draftBank;

    const applicationBankExistingLoanDetailsId =
      rawBankId !== null && rawBankId !== undefined && !isNaN(Number(rawBankId)) && Number(rawBankId) > 0
        ? Number(rawBankId)
        : (safeDraftBank.applicationBankExistingLoanDetailsId ?? null);

    const rawBankVal =
      effectiveBankRow.bankId !== undefined && effectiveBankRow.bankId !== null && effectiveBankRow.bankId !== '' && !isNaN(Number(effectiveBankRow.bankId))
        ? Number(effectiveBankRow.bankId)
        : ((effectiveBankRow.BankId !== undefined && effectiveBankRow.BankId !== null && effectiveBankRow.BankId !== '' && !isNaN(Number(effectiveBankRow.BankId)))
          ? Number(effectiveBankRow.BankId)
          : (safeDraftBank.bankId ?? safeDraftBank.bankName ?? ''));
    const bankName = (rawBankVal !== '' && rawBankVal !== null && rawBankVal !== undefined && !isNaN(Number(rawBankVal)))
      ? Number(rawBankVal)
      : rawBankVal;

    // Free text only; an old branch ID in a saved draft is never used.
    const bankBranchName = effectiveBankRow.bankBranchName || safeDraftBank.bankBranchName || '';

    const accountNumber = effectiveBankRow.accountNumber || effectiveBankRow.AccountNumber || safeDraftBank.accountNumber || '';
    const accountHolderName = effectiveBankRow.accountHolderName || effectiveBankRow.AccountHolderName || safeDraftBank.accountHolderName || defaultHolderName || '';
    const rawLoans = effectiveBankRow.noOfActiveLoans ?? effectiveBankRow.NoOfActiveLoans ?? safeDraftBank.noOfActiveLoans;
    const noOfActiveLoans = rawLoans !== undefined && rawLoans !== null && rawLoans !== '' ? (typeof rawLoans === 'number' ? rawLoans : (!isNaN(Number(rawLoans)) ? Number(rawLoans) : rawLoans)) : '';
    const rawCards = effectiveBankRow.noOfActiveCreditCards ?? effectiveBankRow.NoOfActiveCreditCards ?? safeDraftBank.noOfActiveCreditCards;
    const noOfActiveCreditCards = rawCards !== undefined && rawCards !== null && rawCards !== '' ? (typeof rawCards === 'number' ? rawCards : (!isNaN(Number(rawCards)) ? Number(rawCards) : rawCards)) : '';
    const ifscCode = effectiveBankRow.ifscCode || effectiveBankRow.IfscCode || safeDraftBank.ifscCode || '';
    const accountType = effectiveBankRow.accountType || effectiveBankRow.AccountType || safeDraftBank.accountType || 'Savings';
    const isPrimaryBank = Boolean(effectiveBankRow.isPrimaryBank ?? effectiveBankRow.IsPrimaryBank ?? safeDraftBank.isPrimaryBank ?? false);
    const activeLoansDetails = effectiveBankRow.activeLoansDetails || effectiveBankRow.ActiveLoansDetails || safeDraftBank.activeLoansDetails || [];
    const activeCreditCardsDetails = effectiveBankRow.activeCreditCardsDetails || effectiveBankRow.ActiveCreditCardsDetails || safeDraftBank.activeCreditCardsDetails || [];

    return {
      applicationBankExistingLoanDetailsId,
      bankName,
      bankId: bankName,
      bankBranchName,
      ifscCode,
      accountType,
      accountNumber,
      accountHolderName,
      noOfActiveLoans,
      noOfActiveCreditCards,
      isPrimaryBank,
      activeLoansDetails,
      activeCreditCardsDetails,
    };
  };

  const createEmptyBankRecord = (holderName = '', isPrimary = false) => ({
    applicationBankExistingLoanDetailsId: null,
    bankName: '',
    bankId: '',
    bankBranchName: '',
    ifscCode: '',
    accountType: 'Savings',
    accountNumber: '',
    accountHolderName: holderName,
    noOfActiveLoans: '',
    noOfActiveCreditCards: '',
    isPrimaryBank: isPrimary,
    activeLoansDetails: [],
    activeCreditCardsDetails: [],
  });

  // A draft bank never saved to the backend has no id yet and must survive a backend reload.
  const keepDraftBank = (draftBank) =>
    Boolean(draftBank?.bankName) && (!isBackendBankExplicit || !hasRecordId(draftBank.applicationBankExistingLoanDetailsId));

  const applicantEmpId = employmentIncome.applicant?.applicationEmploymentIncomeDetailsId ?? employmentIncome.applicant?.employmentIncomeDetailsId;
  const applicantBankList = filterBankRowsForSequence(0, employmentIncome.applicant);
  const draftAppBanks = Array.isArray(existingDraft.bankExistingLoans?.applicant?.banks)
    ? existingDraft.bankExistingLoans.applicant.banks
    : (Array.isArray(existingDraft.bankExistingLoans?.banks) ? existingDraft.bankExistingLoans.banks : []);
  const draftAppPrimary = existingDraft.bankExistingLoans?.applicant?.primaryBank || existingDraft.bankExistingLoans?.primaryBank || draftAppBanks[0] || {};
  const draftAppOther = existingDraft.bankExistingLoans?.applicant?.otherBank || draftAppBanks[1] || {};

  const primaryBankRecord =
    applicantBankList.find((b) => b.isPrimaryBank === true || b.IsPrimaryBank === true || b.isPrimary === true) ||
    (applicantBankList.length > 0 ? applicantBankList[0] : null);

  const otherBankRecords = applicantBankList.filter((b) => b !== primaryBankRecord);

  const mappedPrimaryBank = primaryBankRecord
    ? mapBankRecord(primaryBankRecord, customerName, draftAppPrimary, applicantEmpId)
    : (keepDraftBank(draftAppPrimary) ? mapBankRecord({}, customerName, draftAppPrimary, applicantEmpId) : createEmptyBankRecord(customerName, true));

  const mappedOtherBanks = otherBankRecords.map((rec, idx) =>
    mapBankRecord(rec, customerName, draftAppBanks[idx + 1] || (idx === 0 ? draftAppOther : {}), applicantEmpId)
  );

  let applicantBanks = [mappedPrimaryBank];
  if (mappedOtherBanks.length > 0) {
    applicantBanks = [mappedPrimaryBank, ...mappedOtherBanks];
  } else if (draftAppBanks.length > 1) {
    for (let i = 1; i < draftAppBanks.length; i++) {
      if (!isBackendBankExplicit || draftAppBanks[i].applicationBankExistingLoanDetailsId) {
        applicantBanks.push(mapBankRecord({}, customerName, draftAppBanks[i], applicantEmpId));
      }
    }
  } else if (keepDraftBank(draftAppOther)) {
    applicantBanks.push(mapBankRecord({}, customerName, draftAppOther, applicantEmpId));
  }

  const mappedOtherBank = applicantBanks[1] || (
    keepDraftBank(draftAppOther)
      ? mapBankRecord({}, customerName, draftAppOther, applicantEmpId)
      : createEmptyBankRecord(customerName, false)
  );

  const coApplicantBankList = Array.from({ length: Number(coApplicantsCount) || 0 }, (_, idx) => {
    const coEmp = employmentIncome.coApplicants[idx] || {};
    const coPers = coApplicantPersList[idx] || {};
    const effectiveBanks = filterBankRowsForSequence(idx + 1, coEmp);
    const coPrimary =
      effectiveBanks.find((b) => b.isPrimaryBank === true || b.IsPrimaryBank === true || b.isPrimary === true) ||
      (effectiveBanks.length > 0 ? effectiveBanks[0] : null);
    const coOtherRecords = effectiveBanks.filter((b) => b !== coPrimary);
    const coName = [
      coPers.firstName ?? coPers.FirstName,
      coPers.middleName ?? coPers.MiddleName,
      coPers.lastName ?? coPers.LastName
    ].filter(Boolean).join(' ') || coPers.fullName || coPers.FullName || '';

    const draftCoBank = existingDraft.bankExistingLoans?.coApplicants?.[idx] || {};
    const draftCoBanks = Array.isArray(draftCoBank.banks) ? draftCoBank.banks : [];
    const draftCoPrimary = draftCoBank.primaryBank || draftCoBanks[0] || {};
    const draftCoOther = draftCoBank.otherBank || draftCoBanks[1] || {};
    const coEmpId = coEmp.applicationEmploymentIncomeDetailsId ?? coEmp.employmentIncomeDetailsId;

    const mappedCoPrimary = coPrimary
      ? mapBankRecord(coPrimary, coName, draftCoPrimary, coEmpId)
      : (keepDraftBank(draftCoPrimary) ? mapBankRecord({}, coName, draftCoPrimary, coEmpId) : createEmptyBankRecord(coName, true));

    const mappedCoOthers = coOtherRecords.map((rec, rIdx) =>
      mapBankRecord(rec, coName, draftCoBanks[rIdx + 1] || (rIdx === 0 ? draftCoOther : {}), coEmpId)
    );

    let coBanks = [mappedCoPrimary];
    if (mappedCoOthers.length > 0) {
      coBanks = [mappedCoPrimary, ...mappedCoOthers];
    } else if (draftCoBanks.length > 1) {
      for (let i = 1; i < draftCoBanks.length; i++) {
        if (!isBackendBankExplicit || draftCoBanks[i].applicationBankExistingLoanDetailsId) {
          coBanks.push(mapBankRecord({}, coName, draftCoBanks[i], coEmpId));
        }
      }
    } else if (keepDraftBank(draftCoOther)) {
      coBanks.push(mapBankRecord({}, coName, draftCoOther, coEmpId));
    }

    const mappedCoOther = coBanks[1] || (
      keepDraftBank(draftCoOther)
        ? mapBankRecord({}, coName, draftCoOther, coEmpId)
        : createEmptyBankRecord(coName, false)
    );

    return {
      banks: coBanks,
      primaryBank: mappedCoPrimary,
      otherBank: mappedCoOther,
    };
  });

  const bankExistingLoans = {
    applicant: {
      banks: applicantBanks,
      primaryBank: mappedPrimaryBank,
      otherBank: mappedOtherBank,
    },
    banks: applicantBanks,
    primaryBank: mappedPrimaryBank,
    otherBank: mappedOtherBank,
    coApplicants: coApplicantBankList,
  };

  // Final Shared-Record Collision Guard between Applicant and Co-Applicants
  const finalApplicantAddressId = addressDetails.applicant?.addressDetailsId;
  if (finalApplicantAddressId) {
    addressDetails.coApplicants.forEach((co) => {
      if (co.addressDetailsId === finalApplicantAddressId) {
        co.addressDetailsId = null;
        co.applicationAddressDetailsId = null;
      }
    });
  }

  const finalApplicantEmpId = employmentIncome.applicant?.employmentIncomeDetailsId;
  if (finalApplicantEmpId) {
    employmentIncome.coApplicants.forEach((co) => {
      if (co.employmentIncomeDetailsId === finalApplicantEmpId) {
        co.employmentIncomeDetailsId = null;
        co.applicationEmploymentIncomeDetailsId = null;
      }
    });
  }

  const finalApplicantBankIds = new Set([
    ...applicantBanks.map((b) => b?.applicationBankExistingLoanDetailsId),
    bankExistingLoans.applicant?.primaryBank?.applicationBankExistingLoanDetailsId,
    bankExistingLoans.applicant?.otherBank?.applicationBankExistingLoanDetailsId,
  ].filter(Boolean));

  if (finalApplicantBankIds.size > 0) {
    bankExistingLoans.coApplicants.forEach((co) => {
      (co.banks || []).forEach((b) => {
        if (b?.applicationBankExistingLoanDetailsId && finalApplicantBankIds.has(b.applicationBankExistingLoanDetailsId)) {
          b.applicationBankExistingLoanDetailsId = null;
        }
      });
      if (co.primaryBank?.applicationBankExistingLoanDetailsId && finalApplicantBankIds.has(co.primaryBank.applicationBankExistingLoanDetailsId)) {
        co.primaryBank.applicationBankExistingLoanDetailsId = null;
      }
      if (co.otherBank?.applicationBankExistingLoanDetailsId && finalApplicantBankIds.has(co.otherBank.applicationBankExistingLoanDetailsId)) {
        co.otherBank.applicationBankExistingLoanDetailsId = null;
      }
    });
  }

  // 7. Collateral Details
  const rawColSource =
    backendData.collateral ??
    backendData.Collateral ??
    backendData.collateralDetails ??
    backendData.CollateralDetails ??
    backendData.applicationCollateralDetails ??
    backendData.ApplicationCollateralDetails;
  const isBackendCollateralExplicit = rawColSource !== undefined && rawColSource !== null;

  const prop1 = colList[0] || null;
  const prop2 = colList[1] || null;

  const createCleanProperty = () => ({
    applicationCollateralDetailsId: null,
    typeOfProperty: '',
    usage: '',
    locationAddress: '',
    estimatedValue: '',
  });

  const mapPropertyRecord = (p) => ({
    applicationCollateralDetailsId: p.applicationCollateralDetailsId || p.ApplicationCollateralDetailsId || null,
    typeOfProperty: p.typeOfProperty ?? p.propertyId ?? p.PropertyId ?? p.propertyType ?? p.PropertyType ?? '',
    usage: p.usage ?? p.propertyUsageId ?? p.PropertyUsageId ?? p.propertyUsage ?? p.PropertyUsage ?? '',
    locationAddress: p.locationAddress || p.LocationAddress || p.propertyAddress || p.PropertyAddress || '',
    estimatedValue: p.estimatedValue !== undefined && p.estimatedValue !== null
      ? p.estimatedValue
      : (p.EstimatedValue !== undefined && p.EstimatedValue !== null ? p.EstimatedValue : ''),
  });

  let collateralDetails;
  if (isBackendCollateralExplicit) {
    // Authoritative backend data: 0 rows = empty Property 1 & 2. Never resurrect existingDraft.
    collateralDetails = {
      propertyOne: prop1 ? mapPropertyRecord(prop1) : createCleanProperty(),
      propertyTwo: prop2 ? mapPropertyRecord(prop2) : createCleanProperty(),
    };
  } else {
    // Fallback only when backend explicitly omitted collateral data entirely
    const draftCol = existingDraft.collateralDetails || {};
    collateralDetails = {
      propertyOne: draftCol.propertyOne ? { ...createCleanProperty(), ...draftCol.propertyOne } : createCleanProperty(),
      propertyTwo: draftCol.propertyTwo ? { ...createCleanProperty(), ...draftCol.propertyTwo } : createCleanProperty(),
    };
  }

  // 8. Reference Details
  const ref1 = refList[0] || {};
  const ref2 = refList[1] || {};
  // The References step re-validates saved identities against the product-level GET; the
  // product stamp and unsaved-edit markers are carried so that step can tell local edits apart.
  const references = {
    applicationProductDetailsId: existingDraft.references?.applicationProductDetailsId ?? null,
    reference1: {
      dirty: existingDraft.references?.reference1?.dirty === true,
      applicationReferenceDetailsId: ref1.applicationReferenceDetailsId || existingDraft.references?.reference1?.applicationReferenceDetailsId || null,
      fullName: ref1.fullName || existingDraft.references?.reference1?.fullName || '',
      relationship: ref1.relationshipId || existingDraft.references?.reference1?.relationship || '',
      mobileNo: ref1.mobileNumber || existingDraft.references?.reference1?.mobileNo || '',
      address: ref1.address || existingDraft.references?.reference1?.address || '',
    },
    reference2: {
      dirty: existingDraft.references?.reference2?.dirty === true,
      applicationReferenceDetailsId: ref2.applicationReferenceDetailsId || existingDraft.references?.reference2?.applicationReferenceDetailsId || null,
      fullName: ref2.fullName || existingDraft.references?.reference2?.fullName || '',
      relationship: ref2.relationshipId || existingDraft.references?.reference2?.relationship || '',
      mobileNo: ref2.mobileNumber || existingDraft.references?.reference2?.mobileNo || '',
      address: ref2.address || existingDraft.references?.reference2?.address || '',
    },
  };

  // 9. Sourcing Details (Pure backend-derived ownership)
  const sourcing = {
    sourcingChannel,
    customerSource: resolvedCustomerSource,
    agentId: isAgentSourced ? resolvedAgentId : null,
    agentName: isAgentSourced ? agentName : '',
    agentCode: isAgentSourced ? agentCode : '',
    rmId: resolvedRmId,
    rmName: rmName || ownership.rmName || '',
    rmCode: rmCode || '',
    sourcedBy: isRmSourced ? (rmName || ownership.rmName || '') : (agentName || ownership.agentName || ''),
    employeeId: isRmSourced ? (rmCode || '') : (agentCode || ''),
    createdByRole,
    CreatedByRole: createdByRole,
    createdByUserId,
    CreatedByUserId: createdByUserId,
    createdBy,
    CreatedBy: createdBy,
  };

  // 10. Declaration & Other Sections
  const declaration = existingDraft.declaration || {
    applicantSignature: customerName,
    applicantDate: '',
    coApplicantSignature: '',
    coApplicantDate: '',
    ackApplicantName: customerName,
    ackProduct: '',
    ackReceivedBy: rmName || '',
    ackDate: '',
  };

  const scheduleCharges = existingDraft.scheduleCharges || existingDraft.scheduleOfCharges || { values: {} };
  const documentChecklist = existingDraft.documentChecklist || {
    items: [
      { status: true },
      { status: true },
      { status: true },
      { status: true },
      { status: true },
      { status: true },
    ],
  };

  const combined = {
    ...existingDraft,
    id: appIdStr,
    applicationNumber: appIdStr,
    agentCustomerId,
    AgentCustomerId: agentCustomerId,
    customerSource: resolvedCustomerSource,
    CustomerSource: resolvedCustomerSource,
    agentId: resolvedAgentId,
    AgentId: resolvedAgentId,
    agentName: isAgentSourced ? agentName : (ownership.agentName || ''),
    AgentName: isAgentSourced ? agentName : (ownership.agentName || ''),
    agentCode: isAgentSourced ? agentCode : '',
    AgentCode: isAgentSourced ? agentCode : '',
    rmId: resolvedRmId,
    RMId: resolvedRmId,
    rmName: rmName || ownership.rmName || '',
    RmName: rmName || ownership.rmName || '',
    RMName: rmName || ownership.rmName || '',
    rmCode: rmCode || '',
    RmCode: rmCode || '',
    RMCode: rmCode || '',
    rmCustomerId,
    RmCustomerId: rmCustomerId,
    RMCustomerId: rmCustomerId,
    createdByRole,
    CreatedByRole: createdByRole,
    createdByUserId,
    CreatedByUserId: createdByUserId,
    createdBy,
    CreatedBy: createdBy,
    customer,
    raw: {
      ...(existingDraft.raw || {}),
      customer,
      backendData,
      createdByRole,
      CreatedByRole: createdByRole,
      createdByUserId,
      CreatedByUserId: createdByUserId,
      createdBy,
      CreatedBy: createdBy,
      agentId: resolvedAgentId,
      AgentId: resolvedAgentId,
      rmId: resolvedRmId,
      RMId: resolvedRmId,
    },
    isRmSourced,
    isAgentSourced,
    customerName,
    fullName: customerName,
    mobile,
    mobileNumber: mobile,
    email,
    branch,
    status,
    rawStatus: rawStatus !== undefined ? rawStatus : (existingDraft.rawStatus ?? 0),
    createdDate,
    applicationProductDetailsId,
    productIdentityAmbiguous,
    productAbsenceConfirmed,
    sourcingChannel,
    loanProduct,
    loanVariation,
    loanTransactionType,
    loanPurposeName,
    loanAmount,
    loanTenureMonths,
    interestType,
    roi,
    distanceFromBranchKm,
    coApplicantsCount,
    _isHydrated: true,

    sections: {
      ...(existingDraft.sections || {}),
      personalInformation,
      kycDocuments,
      addressDetails,
      employmentIncome,
      bankExistingLoans,
      collateral: collateralDetails,
      collateralDetails,
      references,
      sourcing,
      declaration,
      scheduleCharges,
      documentChecklist,
    },
    registration: {
      personalInformation,
      primaryApplicant: personalInformation.applicant,
      coApplicants: personalInformation.coApplicants,
      coApplicantsCount: coApplicantsCount !== undefined && coApplicantsCount !== null ? coApplicantsCount : (personalInformation.coApplicants?.length || 0),
    },
    kycDocuments,
    addressDetails,
    employmentIncome,
    bankExistingLoans,
    collateral: collateralDetails,
    collateralDetails,
    references,
    sourcing,
    declaration,
    scheduleCharges,
    documentChecklist,
  };

  return normalizeApplicationRecord(combined);
}

function buildSeedApplications() {
  return allNewApplications.reduce((acc, app) => {
    acc[app.id] = normalizeApplicationRecord({ ...buildBlankApplication(app.id), ...app });
    return acc;
  }, {});
}

const APP_SEED_MAP = buildSeedApplications();

function generateApplicationNumber(applications) {
  const year = new Date().getFullYear();
  const prefix = `APP-${year}-`;
  const usedNumbers = Object.keys(applications)
    .filter((id) => id.startsWith(prefix))
    .map((id) => Number(id.slice(prefix.length)))
    .filter((num) => Number.isFinite(num));

  const nextSequence = usedNumbers.length ? Math.max(...usedNumbers) + 1 : 1;
  return `${prefix}${String(nextSequence).padStart(3, '0')}`;
}

const inFlightHydrations = new Map();

export function ApplicationDraftProvider({ children, persistDrafts = true }) {
  const [applications, setApplications] = useState(() => buildApplicationsFromStored({}));
  const [draftHydrated, setDraftHydrated] = useState(() => !persistDrafts);
  const [draftHydrationError, setDraftHydrationError] = useState(null);

  const [hydratingMap, setHydratingMap] = useState({});

  const applicationsRef = useRef(applications);
  applicationsRef.current = applications;
  const draftSessionRef = useRef(getDraftSessionKey());
  const draftHydrationGeneration = useRef(0);

  const hydrateDraftScope = useCallback(async () => {
    const generation = draftHydrationGeneration.current + 1;
    draftHydrationGeneration.current = generation;
    if (!persistDrafts) {
      setDraftHydrated(true);
      return;
    }

    setDraftHydrated(false);
    setDraftHydrationError(null);
    const sessionKey = getDraftSessionKey();
    draftSessionRef.current = sessionKey;
    const storageKey = getDraftStorageKey();
    let stored = {};
    let storageError = null;
    let fallbackError = null;

    if (storageKey) {
      const indexed = await readOnboardingDraftScope(storageKey);
      if (indexed.found && indexed.payload && typeof indexed.payload === 'object') {
        stored = indexed.payload;
      } else if (!indexed.available) {
        storageError = indexed.error || new Error('IndexedDB onboarding draft storage is unavailable.');
        // Read-only fallback preserves an unmigrated source draft; it never
        // writes another large localStorage value.
        const fallback = readStoredApplicationsResult();
        stored = fallback.value;
        if (!fallback.ok) fallbackError = fallback.error || storageError;
      } else {
        // A source may remain when migration could not establish exclusive
        // safety. Read it without deleting or rewriting it.
        const fallback = readStoredApplicationsResult();
        stored = fallback.value;
        if (!fallback.ok) fallbackError = fallback.error || new Error('The saved onboarding draft could not be recovered.');
      }
    }

    if (generation !== draftHydrationGeneration.current) return;
    if (fallbackError) setDraftHydrationError(fallbackError);
    if (storageError) {
      const warningKey = `${storageKey || 'no-scope'}:read`;
      if (!draftPersistenceWarnings.has(warningKey)) {
        draftPersistenceWarnings.add(warningKey);
        console.error(
          '[ApplicationDraftContext] IndexedDB recovery failed; the original draft source was retained.',
          storageError,
        );
      }
    }
    const nextApplications = buildApplicationsFromStored(stored);
    applicationsRef.current = nextApplications;
    setApplications(nextApplications);
    setDraftHydrated(true);
  }, [persistDrafts]);

  useEffect(() => {
    hydrateDraftScope();
  }, [hydrateDraftScope]);

  useEffect(() => {
    const syncDraftSession = () => {
      const nextSessionKey = getDraftSessionKey();
      if (nextSessionKey === draftSessionRef.current) return;
      hydrateDraftScope();
    };

    window.addEventListener(PERMISSIONS_CHANGED_EVENT, syncDraftSession);
    window.addEventListener(LOGOUT_EVENT_KEY, syncDraftSession);
    window.addEventListener('storage', syncDraftSession);
    return () => {
      window.removeEventListener(PERMISSIONS_CHANGED_EVENT, syncDraftSession);
      window.removeEventListener(LOGOUT_EVENT_KEY, syncDraftSession);
      window.removeEventListener('storage', syncDraftSession);
    };
  }, [hydrateDraftScope]);

  useEffect(() => {
    if (!persistDrafts || !draftHydrated) return;
    // In-memory drafts belong to the session they were loaded for; never persist them
    // under a different user's key before the session switch has reloaded them.
    if (getDraftSessionKey() !== draftSessionRef.current) return;
    const storageKey = getDraftStorageKey();
    if (!storageKey) return;
    let active = true;
    writeOnboardingDraftScope(storageKey, applications).then((result) => {
      if (!active || result?.verified) return;
      const warningKey = `${storageKey}:${result?.error?.name || 'write'}`;
      if (!draftPersistenceWarnings.has(warningKey)) {
        draftPersistenceWarnings.add(warningKey);
        console.error(
          '[ApplicationDraftContext] IndexedDB draft persistence failed; the in-memory draft remains available and no localStorage fallback was written.',
          result?.error,
        );
      }
    });
    return () => { active = false; };
  }, [applications, persistDrafts, draftHydrated]);

  const getApplication = useCallback((applicationId) => {
    const source = applicationsRef.current[applicationId] || APP_SEED_MAP[applicationId] || buildBlankApplication(applicationId);
    return normalizeApplicationRecord(source);
  }, []);

  const ensureApplication = useCallback((applicationId, overrides = {}) => {
    setApplications((current) => {
      if (current[applicationId]) {
        const merged = deepMergeApplicationData(current[applicationId], overrides);
        const next = normalizeApplicationRecord({ ...merged, id: applicationId });
        if (JSON.stringify(next) === JSON.stringify(current[applicationId])) {
          return current;
        }
        return {
          ...current,
          [applicationId]: next,
        };
      }

      const blank = buildBlankApplication(applicationId);
      const merged = deepMergeApplicationData(blank, overrides);
      return {
        ...current,
        [applicationId]: normalizeApplicationRecord({
          ...merged,
          id: applicationId,
        }),
      };
    });
  }, []);

  const saveApplication = useCallback((applicationId, updates) => {
    const currentRecord = applicationsRef.current[applicationId] || APP_SEED_MAP[applicationId] || buildBlankApplication(applicationId);
    const merged = deepMergeApplicationData(currentRecord, updates);
    const normalized = normalizeApplicationRecord({
      ...merged,
      id: applicationId,
    });

    applicationsRef.current = {
      ...applicationsRef.current,
      [applicationId]: normalized,
    };

    setApplications((current) => ({
      ...current,
      [applicationId]: normalized,
    }));

    return normalized;
  }, []);

  const loadApplicationFromBackend = useCallback(async (applicationId, forceRefresh = false, requestedProductDetailsId = null) => {
    if (!applicationId) return null;
    const appIdStr = String(applicationId);
    const normalizedRequestedProductId =
      /^\d+$/.test(String(requestedProductDetailsId ?? '').trim()) && Number(requestedProductDetailsId) > 0
        ? String(Number(requestedProductDetailsId))
        : '';
    const hydrationKey = `${appIdStr}:${normalizedRequestedProductId}`;

    // If it's a seed or draft prefix without numeric backend ID, return local draft
    if (appIdStr.startsWith('APP-') && isNaN(Number(appIdStr.replace('APP-', '')))) {
      return getApplication(applicationId);
    }

    // De-duplicate concurrent calls for the same ID unless forcing refresh
    if (inFlightHydrations.has(hydrationKey) && !forceRefresh) {
      return inFlightHydrations.get(hydrationKey);
    }

    const hydrationPromise = (async () => {
      setHydratingMap((prev) => ({ ...prev, [appIdStr]: true }));
      const baseUrl = API_BASE_URL;

      try {
        let backendResult = null;

        // 1. Customer record. The RM wizard does not use ApplicationFullDetails.
        const custRes = await apiFetch(`${baseUrl}/AgentAddCustomer/${appIdStr}`);
        if (custRes.ok) {
          const custData = await custRes.json();
          const custRecord = Array.isArray(custData) ? custData[0] : (custData?.value ? custData.value[0] : custData);
          const recordCustomerId = custRecord?.agentCustomerId ?? custRecord?.AgentCustomerId;
          if (custRecord && (!hasRecordId(recordCustomerId) || String(recordCustomerId) === appIdStr)) {
            backendResult = { customer: custRecord };
          }
        }

        // 2. Authoritative product resolution from the RM's own product list.
        if (backendResult) {
          const extractArr = (raw) => {
            if (Array.isArray(raw)) return raw;
            if (Array.isArray(raw?.value)) return raw.value;
            if (Array.isArray(raw?.data)) return raw.data;
            if (Array.isArray(raw?.items)) return raw.items;
            return [];
          };

          // A failed or malformed lookup leaves the product unresolved; it never implies absence.
          const prodRes = await fetchRmSharedJson('/ApplicationProductDetails/my');
          if (prodRes.ok && prodRes.data) {
            const allProds = extractArr(prodRes.data);
            const currentId = Number(appIdStr);
            const custRec = backendResult.customer || {};
            const expectedProdId = requestedProductDetailsId ?? custRec.applicationProductDetailsId ?? custRec.ApplicationProductDetailsId;
            const matches = allProds.filter((p) => {
              const pAgentCustId = p.agentCustomerId ?? p.AgentCustomerId;
              const pProdId = p.applicationProductDetailsId ?? p.ApplicationProductDetailsId;
              if (requestedProductDetailsId && Number(pProdId) !== Number(requestedProductDetailsId)) return false;
              if (pAgentCustId !== undefined && pAgentCustId !== null && pAgentCustId !== '') {
                return Number(pAgentCustId) === currentId;
              }
              if (pProdId !== undefined && pProdId !== null && pProdId !== '' &&
                  expectedProdId !== undefined && expectedProdId !== null && expectedProdId !== '') {
                return Number(pProdId) === Number(expectedProdId);
              }
              const pRmCustId = p.rmCustomerId ?? p.RMCustomerId ?? p.RmCustomerId;
              const legacyCustId = custRec.rmCustomerId ?? custRec.RMCustomerId ?? custRec.RmCustomerId;
              if (pRmCustId !== undefined && pRmCustId !== null && pRmCustId !== '' &&
                  legacyCustId !== undefined && legacyCustId !== null && legacyCustId !== '') {
                return Number(pRmCustId) === Number(legacyCustId);
              }
              return false;
            });
            const matchedIds = new Set(matches
              .map((p) => p.applicationProductDetailsId ?? p.ApplicationProductDetailsId)
              .filter((id) => id !== undefined && id !== null && id !== '')
              .map(Number));
            if (!requestedProductDetailsId && (matchedIds.size > 1 || (matchedIds.size === 0 && matches.length > 1))) {
              // Several products belong to this customer and none was requested: do not pick one.
              backendResult.productIdentityAmbiguous = true;
            } else if (matches.length > 0) {
              backendResult.productDetails = matches[0];
            }
            // Absence is confirmed only from a successful, well-formed product list in which every
            // row names its customer and none names this one.
            const rawProductList = prodRes.data;
            const recognizedList = Array.isArray(rawProductList)
              || Array.isArray(rawProductList?.value)
              || Array.isArray(rawProductList?.data)
              || Array.isArray(rawProductList?.items);
            const everyRowNamesCustomer = allProds.every((p) => hasRecordId(p?.agentCustomerId ?? p?.AgentCustomerId));
            if (
              !requestedProductDetailsId
              && recognizedList
              && everyRowNamesCustomer
              && matches.length === 0
              && !hasRecordId(expectedProdId)
            ) {
              backendResult.productAbsenceConfirmed = true;
            }
          }
        }

        // 3. Applicant, co-applicant and section rows from the existing list endpoints, scoped to
        // the resolved product (or the customer when no product is resolved). Collateral is
        // product-owned, so it is requested only for a resolved product.
        if (backendResult) {
          const effectiveProdId =
            backendResult.productDetails?.applicationProductDetailsId ??
            backendResult.productDetails?.ApplicationProductDetailsId;
          const [, allCollateral] = await Promise.all([
            mergeApplicationPeopleRows(backendResult, baseUrl, appIdStr),
            hasRecordId(effectiveProdId) ? fetchRecordList(`${baseUrl}/ApplicationCollateralDetails`) : Promise.resolve(null),
          ]);
          backendResult.collateralDetails = hasRecordId(effectiveProdId)
            ? (allCollateral || []).filter((c) => Number(c.applicationProductDetailsId ?? c.ApplicationProductDetailsId) === Number(effectiveProdId))
            : [];
          const currentDraft = applicationsRef.current[appIdStr] || getApplication(appIdStr);
          const mapped = { ...mapBackendToApplication(backendResult, currentDraft, normalizedRequestedProductId), _hydratedAt: Date.now() };
          applicationsRef.current = {
            ...applicationsRef.current,
            [appIdStr]: mapped,
          };
          setApplications((prev) => ({
            ...prev,
            [appIdStr]: mapped,
          }));
          return mapped;
        }
      } catch (err) {
        console.warn(`Failed to hydrate application ${appIdStr} from backend:`, err);
      } finally {
        inFlightHydrations.delete(hydrationKey);
        setHydratingMap((prev) => {
          const next = { ...prev };
          delete next[appIdStr];
          return next;
        });
      }

      return getApplication(appIdStr);
    })();

    inFlightHydrations.set(hydrationKey, hydrationPromise);
    return hydrationPromise;
  }, [getApplication]);

  const createApplicationDraft = useCallback(() => {
    const nextId = generateApplicationNumber(applicationsRef.current);

    setApplications((current) => ({
      ...current,
      [nextId]: normalizeApplicationRecord({
        ...buildBlankApplication(nextId),
        id: nextId,
        applicationNumber: nextId,
      }),
    }));

    return nextId;
  }, []);

  const value = useMemo(() => ({
    applications,
    getApplication,
    ensureApplication,
    saveApplication,
    createApplicationDraft,
    loadApplicationFromBackend,
    hydratingMap,
  }), [applications, getApplication, ensureApplication, saveApplication, createApplicationDraft, loadApplicationFromBackend, hydratingMap]);

  if (persistDrafts && !draftHydrated) {
    return <div role="status" aria-live="polite">Loading saved application drafts…</div>;
  }
  if (persistDrafts && draftHydrationError) {
    return (
      <div role="alert">
        Saved application drafts could not be recovered safely. The original stored draft was retained.
      </div>
    );
  }

  return (
    <ApplicationDraftContext.Provider value={value}>
      {children}
    </ApplicationDraftContext.Provider>
  );
}

const EDIT_STATE_LOADING = Object.freeze({
  canEdit: false,
  canEditApplication: false,
  canReplaceDocuments: false,
  documentReplacementScope: 'NONE',
  rejectedDocuments: [],
  reason: '',
  applicationReason: '',
  documentsReason: '',
  enforced: false,
  status: null,
  loading: true,
  error: null,
  applicable: true,
});

function normalizeEditIdentity(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function isBoolean(value) {
  return value === true || value === false;
}

function unwrapEditStatePayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  if (payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)) return payload.data;
  if (payload.value && typeof payload.value === 'object' && !Array.isArray(payload.value)) return payload.value;
  return payload;
}

function editStateKey(applicationId, applicationProductDetailsId) {
  return `${getEditStateSessionKey()}:${String(applicationId)}:${String(applicationProductDetailsId)}`;
}

function createDraftEditState() {
  return {
    ...EDIT_STATE_LOADING,
    canEdit: true,
    canEditApplication: true,
    loading: false,
    applicable: false,
  };
}

function normalizeEditStatePayload(payload, applicationId, applicationProductDetailsId) {
  const data = unwrapEditStatePayload(payload);
  const responseCustomerId = normalizeEditIdentity(data?.agentCustomerId ?? data?.AgentCustomerId);
  const responseProductId = normalizeEditIdentity(
    data?.applicationProductDetailsId ?? data?.ApplicationProductDetailsId
  );
  const requestedCustomerId = normalizeEditIdentity(applicationId);
  const requestedProductId = normalizeEditIdentity(applicationProductDetailsId);
  const scope = String(data?.documentReplacementScope ?? '').trim().toUpperCase();

  if (!data || responseCustomerId !== requestedCustomerId || responseProductId !== requestedProductId) {
    throw new Error('The edit-state response does not match the selected application product.');
  }
  if (!isBoolean(data.canEditApplication) || !isBoolean(data.canReplaceDocuments) || data.enforced !== true) {
    throw new Error('The application edit-state response is incomplete or unenforced.');
  }
  if (!EDIT_STATE_SCOPES.has(scope) || !Array.isArray(data.rejectedDocuments)) {
    throw new Error('The application document replacement scope is invalid.');
  }

  const applicationReason = data.applicationReason ?? data.reason ?? '';
  const documentsReason = data.documentsReason ?? data.reason ?? '';
  return {
    ...data,
    agentCustomerId: responseCustomerId,
    applicationProductDetailsId: responseProductId,
    canEdit: data.canEditApplication,
    canEditApplication: data.canEditApplication,
    canReplaceDocuments: data.canReplaceDocuments,
    documentReplacementScope: scope,
    rejectedDocuments: data.rejectedDocuments,
    reason: applicationReason,
    applicationReason,
    documentsReason,
    enforced: true,
    status: data.status ?? null,
    loading: false,
    error: null,
    applicable: true,
  };
}

/**
 * Customer-level permission used only before the customer's first application product exists.
 * It never carries document permissions and is rejected by every product-scoped check.
 */
function normalizeInitialProductEditStatePayload(payload, applicationId) {
  const data = unwrapEditStatePayload(payload);
  const responseCustomerId = normalizeEditIdentity(data?.agentCustomerId ?? data?.AgentCustomerId);
  const requestedCustomerId = normalizeEditIdentity(applicationId);
  if (!data || !requestedCustomerId || responseCustomerId !== requestedCustomerId) {
    throw new Error('The edit-state response does not match the selected customer.');
  }
  if (hasDocumentValue(data.applicationProductDetailsId ?? data.ApplicationProductDetailsId)) {
    throw new Error('An application product already exists for this customer. Open it from the applications list.');
  }
  if (!isBoolean(data.canEditApplication) || data.enforced !== true) {
    throw new Error('The customer edit-state response is incomplete or unenforced.');
  }
  const applicationReason = data.applicationReason ?? data.reason ?? '';
  return {
    agentCustomerId: responseCustomerId,
    applicationProductDetailsId: null,
    status: data.status ?? null,
    canEdit: data.canEditApplication,
    canEditApplication: data.canEditApplication,
    canReplaceDocuments: false,
    documentReplacementScope: 'NONE',
    rejectedDocuments: [],
    reason: applicationReason,
    applicationReason,
    documentsReason: 'Documents can be uploaded only after the application product has been created.',
    enforced: true,
    initialProductOnly: true,
    loading: false,
    error: null,
    applicable: true,
  };
}

async function fetchApplicationEditState(applicationId, applicationProductDetailsId, force = false) {
  const customerId = normalizeEditIdentity(applicationId);
  const productId = normalizeEditIdentity(applicationProductDetailsId);
  if (!customerId || !productId) throw new Error('A customer and application product are required to verify edit permissions.');
  return requestEditState(customerId, productId, force);
}

async function fetchInitialProductEditState(applicationId, force = false) {
  const customerId = normalizeEditIdentity(applicationId);
  if (!customerId || String(applicationId).startsWith('APP-')) throw new Error('A valid customer is required to verify edit permissions.');
  return requestEditState(customerId, null, force);
}

// productId === null requests the customer-level state; its cache key can never equal or
// suffix-match a product-specific key.
async function requestEditState(customerId, productId, force) {
  const sessionKey = getEditStateSessionKey();
  const cacheKey = productId
    ? `${sessionKey}:${customerId}:${productId}`
    : `${sessionKey}:${customerId}:${INITIAL_PRODUCT_SCOPE}`;
  const cached = editStateCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.createdAt < EDIT_STATE_CACHE_TTL_MS) return cached.state;

  let entry = editStateRequests.get(cacheKey);
  if (!entry) {
    const requestRevision = editStateRevision;
    const requestPromise = (async () => {
      const response = await apiFetch(productId
        ? `${API_BASE_URL}/ApplicationWorkflow/${customerId}/edit-state?applicationProductDetailsId=${productId}`
        : `${API_BASE_URL}/ApplicationWorkflow/${customerId}/edit-state`);
      let body = null;
      try { body = await response.json(); } catch { body = null; }
      if (!response.ok) {
        throw new Error(body?.message || body?.Message || body?.title || `Unable to verify application edit permissions (${response.status}).`);
      }
      const state = productId
        ? normalizeEditStatePayload(body, customerId, productId)
        : normalizeInitialProductEditStatePayload(body, customerId);
      if (requestRevision !== editStateRevision || getEditStateSessionKey() !== sessionKey) {
        throw new Error('The authenticated session or application product changed while verifying edit permissions.');
      }
      editStateCache.set(cacheKey, { state, createdAt: Date.now() });
      return state;
    })();
    entry = { promise: requestPromise };
    editStateRequests.set(cacheKey, entry);
  }

  try {
    return await entry.promise;
  } finally {
    if (editStateRequests.get(cacheKey) === entry) editStateRequests.delete(cacheKey);
  }
}

export function invalidateApplicationEditState(applicationId, applicationProductDetailsId) {
  const customerId = normalizeEditIdentity(applicationId);
  const productId = normalizeEditIdentity(applicationProductDetailsId);
  if (!customerId || !productId) return;
  const cacheKey = editStateKey(customerId, productId);
  clearEditStateCache({ cacheKey });
  notifyEditStateChange(cacheKey);
}

export function invalidateInitialProductEditState(applicationId) {
  const customerId = normalizeEditIdentity(applicationId);
  if (!customerId) return;
  const cacheKey = editStateKey(customerId, INITIAL_PRODUCT_SCOPE);
  clearEditStateCache({ cacheKey });
  notifyEditStateChange(cacheKey);
}

/**
 * True only when application-field mutations are confirmed for the edit-state
 * returned by useApplicationEditState. Pre-product APP-* drafts are the only
 * non-enforced state that may edit. The customer-level initial-product state
 * never authorizes product-scoped mutations.
 */
export function isApplicationEditAllowed(editState) {
  if (!editState || editState.canEditApplication !== true || editState.initialProductOnly) return false;
  if (editState.applicable === false) return true;
  return editState.loading === false && !editState.error && editState.enforced === true;
}

/** True only for a confirmed customer-level grant to create the first application product. */
export function isInitialProductCreationAllowed(editState, applicationId) {
  return Boolean(
    editState
    && editState.initialProductOnly === true
    && editState.applicable === true
    && editState.enforced === true
    && editState.loading === false
    && !editState.error
    && editState.canEditApplication === true
    && editState.applicationProductDetailsId === null
    && editState.agentCustomerId === normalizeEditIdentity(applicationId)
  );
}

/** Uncached customer-level check immediately before the initial product POST; fail-closed. */
export async function revalidateInitialProductEditState(applicationId) {
  try {
    return await fetchInitialProductEditState(applicationId, true);
  } catch (error) {
    return editStateFailure(error);
  }
}

function editStateFailure(error) {
  const message = error?.message || 'Unable to verify application edit permissions.';
  return {
    ...EDIT_STATE_LOADING,
    loading: false,
    error: message,
    reason: message,
    applicationReason: message,
    documentsReason: message,
    applicable: true,
  };
}

export function getApplicationEditDeniedMessage(editState) {
  if (editState?.loading) return 'Application edit permissions are still being verified. Please wait and try again.';
  return editState?.applicationReason
    || editState?.reason
    || editState?.error
    || 'Edit permissions could not be confirmed for this application.';
}

/**
 * Re-fetches the authoritative edit-state, bypassing the cache, immediately
 * before a high-impact mutation. Resolves to a fail-closed state on any error.
 */
export async function revalidateApplicationEditState(applicationId, applicationProductDetailsId) {
  const customerId = normalizeEditIdentity(applicationId);
  const productId = normalizeEditIdentity(applicationProductDetailsId);
  if (!productId && (!customerId || String(applicationId).startsWith('APP-'))) return createDraftEditState();
  try {
    return await fetchApplicationEditState(customerId, productId, true);
  } catch (error) {
    const message = error?.message || 'Unable to verify application edit permissions.';
    return {
      ...EDIT_STATE_LOADING,
      loading: false,
      error: message,
      reason: message,
      applicationReason: message,
      documentsReason: message,
      applicable: true,
    };
  }
}

function hasDocumentValue(value) {
  return value !== null && value !== undefined && String(value).trim() !== '';
}

// Present-but-invalid values return NaN so callers can reject them instead of
// treating them as absent.
function documentId(value) {
  if (!hasDocumentValue(value)) return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : Number.NaN;
}

function documentOrdinal(value) {
  if (!hasDocumentValue(value)) return null;
  const ordinal = Number(value);
  return Number.isInteger(ordinal) && ordinal >= 0 ? ordinal : Number.NaN;
}

function pick(source, ...keys) {
  for (const key of keys) {
    if (hasDocumentValue(source?.[key])) return source[key];
  }
  return undefined;
}

function documentCategory(value) {
  const category = String(value ?? '')
    .trim()
    .toUpperCase()
    .replace(/^CO_?APPLICANT(_\d+)?_/, '')
    .replace(/^APPLICANT_/, '')
    .replace(/_OLD$/, '')
    .replace(/^AADHAR$/, 'AADHAAR');
  // Back Office records manual identity documents as the ZIP / archive package.
  return /ZIP|ARCHIVE|MANUAL/.test(category) ? 'MANUAL' : category;
}

function rejectionSequence(rejection) {
  const explicit = documentOrdinal(pick(rejection, 'applicantSequence', 'ApplicantSequence'));
  // Applicant ownership must come from the explicit backend sequence field; a
  // document-type prefix is not an authoritative ownership identifier.
  return explicit;
}

/**
 * Validates the selected customer/product/applicant against the authoritative
 * edit-state and the target document's authoritative owner. Returns the
 * normalized descriptor, or null when any identity is missing, invalid or
 * mismatched.
 */
function resolveDocumentDescriptor(editState, descriptor) {
  const customerId = documentId(pick(descriptor, 'agentCustomerId', 'AgentCustomerId'));
  const productId = documentId(pick(descriptor, 'applicationProductDetailsId', 'ApplicationProductDetailsId'));
  const sequence = documentOrdinal(pick(descriptor, 'applicantSequence', 'ApplicantSequence'));
  if (!customerId || !productId || sequence === null || Number.isNaN(sequence)) return null;
  if (customerId !== documentId(editState.agentCustomerId)) return null;
  if (productId !== documentId(editState.applicationProductDetailsId)) return null;

  const resolved = {
    customerId,
    productId,
    sequence,
    agentCustomerDocumentId: documentId(pick(descriptor, 'agentCustomerDocumentId', 'AgentCustomerDocumentId')),
    customerDocumentProofId: documentId(pick(descriptor, 'customerDocumentProofId', 'CustomerDocumentProofId')),
    kycDocumentId: documentId(pick(descriptor, 'kycDocumentId', 'KycDocumentId', 'KYCDocumentId')),
    documentTypeId: documentId(pick(descriptor, 'documentTypeId', 'DocumentTypeId')),
    manualDocumentIndex: documentOrdinal(pick(descriptor, 'manualDocumentIndex', 'ManualDocumentIndex')),
    category: documentCategory(pick(descriptor, 'rejectedDocumentType', 'RejectedDocumentType')),
  };
  if ([resolved.agentCustomerDocumentId, resolved.customerDocumentProofId, resolved.kycDocumentId,
    resolved.documentTypeId, resolved.manualDocumentIndex].some(Number.isNaN)) return null;

  const ownerCustomerId = documentId(pick(descriptor, 'ownerAgentCustomerId'));
  const ownerProductId = documentId(pick(descriptor, 'ownerApplicationProductDetailsId'));
  const ownerSequence = documentOrdinal(pick(descriptor, 'ownerApplicantSequence'));

  // AgentCustomerDocument is customer-level and belongs only to the primary applicant.
  if (resolved.agentCustomerDocumentId) {
    if (sequence !== 0 || ownerCustomerId !== customerId) return null;
  }
  // ApplicationKYCDocuments rows are owned by one product and one applicant sequence.
  if (resolved.kycDocumentId) {
    if (ownerProductId !== productId || ownerSequence !== sequence) return null;
  }
  // CustomerDocumentProof rows are owned by customer, product and applicant sequence.
  if (resolved.customerDocumentProofId) {
    if (ownerCustomerId !== customerId || ownerProductId !== productId || ownerSequence !== sequence) return null;
  }
  return resolved;
}

function rejectionMatchesDocument(rejection, document) {
  if (documentId(pick(rejection, 'applicationProductDetailsId', 'ApplicationProductDetailsId')) !== document.productId) return false;
  const sequence = rejectionSequence(rejection);
  if (sequence === null || Number.isNaN(sequence) || sequence !== document.sequence) return false;

  const rejected = {
    agentCustomerDocumentId: documentId(pick(rejection, 'agentCustomerDocumentId', 'AgentCustomerDocumentId')),
    customerDocumentProofId: documentId(pick(rejection, 'customerDocumentProofId', 'CustomerDocumentProofId')),
    kycDocumentId: documentId(pick(rejection, 'kycDocumentId', 'KycDocumentId', 'KYCDocumentId')),
    documentTypeId: documentId(pick(rejection, 'documentTypeId', 'DocumentTypeId')),
  };
  if (Object.values(rejected).some(Number.isNaN)) return false;
  // Any identity present on both sides must agree; a weaker match never overrides a conflict.
  const conflicts = Object.keys(rejected).some((key) => (
    rejected[key] !== null && document[key] !== null && rejected[key] !== document[key]
  ));
  if (conflicts) return false;

  const rejectedIndex = documentOrdinal(pick(rejection, 'manualDocumentIndex', 'ManualDocumentIndex'));
  if (Number.isNaN(rejectedIndex)) return false;
  if (rejectedIndex !== null && rejectedIndex !== document.manualDocumentIndex) return false;
  const category = documentCategory(pick(rejection, 'rejectedDocumentType', 'RejectedDocumentType'));

  // The strongest identity carried by the rejection decides the match.
  if (rejected.agentCustomerDocumentId) {
    return document.agentCustomerDocumentId === rejected.agentCustomerDocumentId && document.sequence === 0;
  }
  if (rejected.customerDocumentProofId) {
    return document.customerDocumentProofId === rejected.customerDocumentProofId;
  }
  if (rejected.kycDocumentId) {
    if (document.kycDocumentId !== rejected.kycDocumentId || !category || category !== document.category) return false;
    // A manual slot matches only a rejection naming that exact slot; a slot-less (package-level)
    // rejection cannot identify which manual document may be replaced.
    return document.manualDocumentIndex === null ? rejectedIndex === null : rejectedIndex !== null;
  }
  if (rejected.documentTypeId && sequence !== null) {
    return document.documentTypeId === rejected.documentTypeId
      && (document.manualDocumentIndex === null ? rejectedIndex === null : rejectedIndex !== null);
  }
  return false;
}

/**
 * Document write eligibility for the selected application product.
 * The descriptor must carry the selected agentCustomerId,
 * applicationProductDetailsId and applicantSequence, plus the authoritative
 * owner (ownerAgentCustomerId / ownerApplicationProductDetailsId /
 * ownerApplicantSequence) of any existing target document it names.
 */
export function isDocumentReplacementAllowed(editState, descriptor = {}) {
  if (!editState || editState.loading || editState.error || editState.enforced !== true || editState.canReplaceDocuments !== true) return false;
  const scope = editState.documentReplacementScope;
  if (scope !== 'ALL' && scope !== 'REJECTED_ONLY') return false;

  const document = resolveDocumentDescriptor(editState, descriptor);
  if (!document) return false;
  if (scope === 'ALL') return true;
  if (!Array.isArray(editState.rejectedDocuments)) return false;
  return editState.rejectedDocuments.some((rejection) => rejectionMatchesDocument(rejection, document));
}

/**
 * Product-specific, fail-closed application edit-state.
 * The two-argument legacy form is accepted only for callers that have not yet
 * supplied a product; it no longer grants write permission for persisted apps.
 */
export function useApplicationEditState(applicationId, applicationProductDetailsIdOrArea, maybeArea) {
  const legacyArea = maybeArea === undefined
    && typeof applicationProductDetailsIdOrArea === 'string'
    && !/^\d+$/.test(applicationProductDetailsIdOrArea)
    ? applicationProductDetailsIdOrArea
    : undefined;
  const productId = legacyArea ? '' : applicationProductDetailsIdOrArea;
  const area = maybeArea ?? legacyArea ?? '';
  const customerId = normalizeEditIdentity(applicationId);
  const normalizedProductId = normalizeEditIdentity(productId);
  const isDraftWithoutProduct = !normalizedProductId && (!customerId || String(applicationId).startsWith('APP-'));
  const [refreshNonce, setRefreshNonce] = useState(0);
  const stateKey = `${customerId || ''}:${normalizedProductId || ''}:${isDraftWithoutProduct ? 'draft' : 'persisted'}:${refreshNonce}`;
  const [resolvedStateKey, setResolvedStateKey] = useState(() => (isDraftWithoutProduct ? stateKey : ''));
  const [state, setState] = useState(() => (isDraftWithoutProduct ? createDraftEditState() : EDIT_STATE_LOADING));

  useEffect(() => {
    let active = true;
    const load = async () => {
      setResolvedStateKey(stateKey);
      if (isDraftWithoutProduct) {
        setState(createDraftEditState());
        return;
      }
      if (!customerId || !normalizedProductId) {
        setState({ ...EDIT_STATE_LOADING, loading: false, error: 'A valid application product is required before editing is enabled.' });
        return;
      }
      setState((previous) => ({ ...previous, ...EDIT_STATE_LOADING, loading: true, applicable: true }));
      try {
        const next = await fetchApplicationEditState(customerId, normalizedProductId, refreshNonce > 0);
        if (active) setState(next);
      } catch (error) {
        if (active) {
          setState({
            ...EDIT_STATE_LOADING,
            loading: false,
            error: error?.message || 'Unable to verify application edit permissions.',
            reason: error?.message || 'Unable to verify application edit permissions.',
            applicationReason: error?.message || 'Unable to verify application edit permissions.',
            documentsReason: error?.message || 'Unable to verify document change permissions.',
            applicable: true,
          });
        }
      }
    };
    load();
    return () => { active = false; };
  }, [customerId, normalizedProductId, isDraftWithoutProduct, refreshNonce, area, stateKey]);

  useEffect(() => {
    const handleChange = (event) => {
      const changedKey = event?.detail?.cacheKey;
      const changedProductId = event?.detail?.productId;
      const affected = changedKey
        ? changedKey === editStateKey(customerId, normalizedProductId)
        : !changedProductId || String(changedProductId) === String(normalizedProductId);
      if (affected) setRefreshNonce((value) => value + 1);
    };
    if (typeof window === 'undefined') return undefined;
    window.addEventListener(EDIT_STATE_CHANGED_EVENT, handleChange);
    return () => window.removeEventListener(EDIT_STATE_CHANGED_EVENT, handleChange);
  }, [customerId, normalizedProductId]);

  const retry = useCallback(() => {
    if (customerId && normalizedProductId) invalidateApplicationEditState(customerId, normalizedProductId);
    setRefreshNonce((value) => value + 1);
  }, [customerId, normalizedProductId]);

  const visibleState = resolvedStateKey === stateKey
    ? state
    : { ...EDIT_STATE_LOADING, applicable: true };
  return { ...visibleState, area, retry, refresh: retry };
}

/**
 * Customer-level, fail-closed permission to create a persisted customer's first application
 * product. Requested only while `enabled` (the caller has confirmed no product exists); it is
 * never merged into product-specific state and authorizes nothing but that initial creation.
 */
export function useInitialProductEditState(applicationId, enabled) {
  const customerId = normalizeEditIdentity(applicationId);
  const active = Boolean(enabled && customerId && !String(applicationId).startsWith('APP-'));
  const [refreshNonce, setRefreshNonce] = useState(0);
  const stateKey = `${customerId || ''}:${active ? 'active' : 'inactive'}:${refreshNonce}`;
  const [resolvedStateKey, setResolvedStateKey] = useState('');
  const [state, setState] = useState(EDIT_STATE_LOADING);

  useEffect(() => {
    let current = true;
    setResolvedStateKey(stateKey);
    if (!active) {
      setState({ ...EDIT_STATE_LOADING, loading: false });
      return () => { current = false; };
    }
    setState(EDIT_STATE_LOADING);
    fetchInitialProductEditState(customerId, refreshNonce > 0)
      .then((next) => { if (current) setState(next); })
      .catch((error) => { if (current) setState(editStateFailure(error)); });
    return () => { current = false; };
  }, [active, customerId, refreshNonce, stateKey]);

  useEffect(() => {
    if (!active || typeof window === 'undefined') return undefined;
    const handleChange = (event) => {
      const changedKey = event?.detail?.cacheKey;
      const changedProductId = event?.detail?.productId;
      const affected = changedKey
        ? changedKey === editStateKey(customerId, INITIAL_PRODUCT_SCOPE)
        : !changedProductId;
      if (affected) setRefreshNonce((value) => value + 1);
    };
    window.addEventListener(EDIT_STATE_CHANGED_EVENT, handleChange);
    return () => window.removeEventListener(EDIT_STATE_CHANGED_EVENT, handleChange);
  }, [active, customerId]);

  const retry = useCallback(() => {
    if (customerId) invalidateInitialProductEditState(customerId);
    setRefreshNonce((value) => value + 1);
  }, [customerId]);

  const visibleState = resolvedStateKey === stateKey ? state : EDIT_STATE_LOADING;
  return { ...visibleState, retry, refresh: retry };
}

export function useApplicationDraftStore() {
  const context = useContext(ApplicationDraftContext);
  if (!context) {
    throw new Error('useApplicationDraftStore must be used within ApplicationDraftProvider');
  }

  return context;
}
