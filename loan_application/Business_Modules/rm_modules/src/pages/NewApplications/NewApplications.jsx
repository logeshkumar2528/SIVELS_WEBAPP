import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import { APPLICATION_LOCKED_CODE, handleSessionExpired } from '../../../../../Core/src/auth/authEvents';
import { PERMISSIONS_CHANGED_EVENT } from '../../../../../Core/src/auth/permissions';
import { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FileText, Eye, Pencil } from 'lucide-react';
import iconMap from '../../config/iconMap';
import DataTable from '../../components/DataTable/DataTable';
import StatusBadge from '../../components/StatusBadge/StatusBadge';
import ErrorPopup from '../../components/ErrorPopup/ErrorPopup';
import Button from '../../components/Button/Button';
import Pagination from '../../components/Pagination/Pagination';
import Select from '../../components/Select/Select';
import Modal from '../../components/Modal/Modal';
import { ROUTES, buildApplicationRoute, buildFieldVerificationRoute } from '../../config/routeConfig';
import { formatDate, matchesListingDateCriteria } from '../../utils/dateHelper';
import {
  buildAllowedAgentIdSet,
  filterAgentsForRm,
  getCurrentRMContext,
  getCurrentRMSessionSignature,
  resolveApiArray,
} from '../../utils/rmContext';
import { resolveApplicationOwnership } from '../../utils/ownershipHelper';
import { fetchRmSharedJson, resolveCurrentRmProfileWithStatus } from '../../services/rmSharedDataService';
import { clearLockForcedView } from '../../utils/lockForcedView';
import rmCustomerService from '../../services/rmCustomerService';
import AppDatePicker from '../../../../../Core/src/components/AppDatePicker/AppDatePicker';
import './NewApplications.css';
import { buildApplicationDisplayId, invalidateApplicationAgentDocuments } from '../applicationWizard/flowUtils';
import { resolveDocumentTypeId, validateApplicantDocumentFile } from '../../../../../Core/src/utils/documentTypeHelper';
import { resolveVerificationIdByCodeOrName } from '../../../../../Core/src/utils/verificationHelper';
import { documentPaths, isApplicantDocumentTuple, isExactApplicantDocumentTuple } from '../KycDocuments/kycDocumentState';
import {
  isApplicantDocumentAbsence,
  isCustomerFlowRejection,
  isReplacementOutcomeUncertain,
  isStaleAgentDocumentConflict,
  replaceAgentCustomerDocument,
  resolveCurrentAgentDocument,
  resubmitRejection,
  uploadCorrectionForRejection,
} from '../../../../../Core/src/services/customerDocumentService';
import { readApiError } from '../../../../../Core/src/utils/documentFileActions';
import { extractApiErrorMessage, extractApiValidationMessage } from '../../../../../Core/src/utils/apiErrorHandler';
import { extractWorkflowStatus } from '../../../../../Core/src/utils/applicationWorkflowStatus';
import { RM_DASHBOARD_REFRESH_EVENT } from '../../hooks/useRmDashboardData';
import ReturnedDocumentDetails from './ReturnedDocumentDetails';
import {
  RM_WORKFLOW_CODES,
  getRmWorkflowStatusLabel,
  isRmDownstreamStatus,
  matchesRmStatusFilter,
} from '../../utils/rmWorkflowStatus';
import {
  cacheWorkflowRecord,
  getRmVerificationAction,
} from '../../utils/rmWorkflowEligibility';
import {
  getRmApplicationReadiness,
  submitRmApplicationToBackOffice,
} from '../../services/rmSubmissionService';
import {
  invalidateApplicationEditState,
  invalidateInitialProductEditState,
  isApplicationEditAllowed,
  isDocumentReplacementAllowed,
  revalidateApplicationEditState,
  useApplicationEditState,
} from '../../state/ApplicationDraftContext';

const API_BASE = API_BASE_URL;
const MAX_RM_IDENTITY_RECOVERY_RETRIES = 2;

function positiveIdentity(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function readBooleanField(record, keys) {
  if (!record || typeof record !== 'object') return undefined;
  const key = keys.find((candidate) => Object.prototype.hasOwnProperty.call(record, candidate));
  if (!key) return undefined;
  const value = record[key];
  if (value === true || value === false) return value;
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true') return true;
    if (normalized === 'false') return false;
  }
  return undefined;
}

function resolveProductReadinessFields(item, matchedProduct) {
  const productId = positiveIdentity(
    matchedProduct?.applicationProductDetailsId
      ?? matchedProduct?.ApplicationProductDetailsId,
  );
  if (!productId) {
    return { declarationCompleted: undefined, rmSubmissionReady: undefined, readinessState: 'unresolved' };
  }

  const nestedProducts = [
    item?.applicationProductDetails,
    item?.ApplicationProductDetails,
  ].filter((candidate) => candidate && typeof candidate === 'object');
  const exactNestedProduct = nestedProducts.find((candidate) => positiveIdentity(
    candidate.applicationProductDetailsId ?? candidate.ApplicationProductDetailsId,
  ) === productId);
  const directProductId = positiveIdentity(
    item?.applicationProductDetailsId ?? item?.ApplicationProductDetailsId,
  );
  const sources = [
    matchedProduct,
    exactNestedProduct,
    directProductId === productId ? item : null,
  ].filter(Boolean);
  const source = sources.find((candidate) => (
    readBooleanField(candidate, ['declarationCompleted', 'DeclarationCompleted']) !== undefined
    || readBooleanField(candidate, ['rmSubmissionReady', 'RmSubmissionReady']) !== undefined
  ));
  if (!source) {
    return { declarationCompleted: undefined, rmSubmissionReady: undefined, readinessState: 'unavailable' };
  }
  return {
    declarationCompleted: readBooleanField(source, ['declarationCompleted', 'DeclarationCompleted']),
    rmSubmissionReady: readBooleanField(source, ['rmSubmissionReady', 'RmSubmissionReady']),
    declarationCompletedAt: source.declarationCompletedAt ?? source.DeclarationCompletedAt ?? null,
    declarationCompletedBy: source.declarationCompletedBy ?? source.DeclarationCompletedBy ?? null,
    readinessState: 'resolved',
  };
}

function isAgentDocumentRejection(rejection) {
  return isCustomerFlowRejection(rejection)
    && positiveIdentity(rejection.customerDocumentProofId ?? rejection.CustomerDocumentProofId) === null;
}

// Thrown to end a resubmission once the server reports APPLICATION_LOCKED; apiFetch and the
// shared axios instance have already shown the lock notice and refreshed edit permissions.
const APPLICATION_LOCKED_STOP = { applicationLocked: true };

async function stopIfApplicationLocked(response) {
  if (response?.status !== 409) return;
  const body = await response.clone().json().catch(() => null);
  if (body?.code === APPLICATION_LOCKED_CODE) throw APPLICATION_LOCKED_STOP;
}

function isApplicationLockedError(error) {
  return error === APPLICATION_LOCKED_STOP
    || (error?.response?.status === 409 && error.response.data?.code === APPLICATION_LOCKED_CODE);
}

const normalizeMobile = (value) => String(value || '').replace(/\D/g, '');

function getWorkflowHistoryProductId(record) {
  return positiveIdentity(record?.applicationProductDetailsId ?? record?.ApplicationProductDetailsId);
}

function isBackOfficeReturnHistoryRecord(record) {
  const action = String(
    record?.actionType
      ?? record?.ActionType
      ?? record?.action
      ?? record?.Action
      ?? record?.actionName
      ?? record?.ActionName
      ?? '',
  ).trim().toLowerCase();
  const toStatus = Number(record?.toStatus ?? record?.ToStatus ?? record?.nextStatus ?? record?.NextStatus);
  return action.includes('return') || toStatus === 6;
}

function getWorkflowHistorySortValue(record) {
  const historyId = Number(record?.applicationWorkflowHistoryId ?? record?.historyId ?? record?.HistoryId ?? 0);
  if (Number.isFinite(historyId) && historyId > 0) return historyId;
  const timestamp = new Date(
    record?.createdDate
      ?? record?.CreatedDate
      ?? record?.createdAt
      ?? record?.CreatedAt
      ?? record?.performedAt
      ?? record?.PerformedAt
      ?? record?.actionDate
      ?? record?.ActionDate
      ?? 0,
  ).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function resolveLatestProductReturn(history, customerId, applicationProductDetailsId) {
  const matching = (Array.isArray(history) ? history : [])
    .filter((record) => {
      if (!isBackOfficeReturnHistoryRecord(record)) return false;
      const historyProductId = getWorkflowHistoryProductId(record);
      if (!historyProductId || historyProductId !== applicationProductDetailsId) return false;
      const historyCustomerId = positiveIdentity(record?.agentCustomerId ?? record?.AgentCustomerId ?? record?.customerId ?? record?.CustomerId);
      return !historyCustomerId || historyCustomerId === customerId;
    })
    .sort((a, b) => getWorkflowHistorySortValue(b) - getWorkflowHistorySortValue(a));
  return matching[0] || null;
}

const formatCurrency = (value) => {
  if (value === null || value === undefined || value === '') return '';
  return `Rs. ${Number(value).toLocaleString('en-IN')}`;
};

export const getRejectionSortTime = (r) => {
  const vTime = new Date(r?.verifiedAt || r?.VerifiedAt || 0).getTime();
  if (vTime > 0) return vTime;
  const resTime = new Date(r?.resubmittedAt || r?.ResubmittedAt || 0).getTime();
  if (resTime > 0) return resTime;
  const rejTime = new Date(r?.rejectedAt || r?.RejectedAt || 0).getTime();
  if (rejTime > 0) return rejTime;
  const cTime = new Date(r?.createdAt || r?.CreatedAt || 0).getTime();
  return cTime > 0 ? cTime : 0;
};

export const sortRejectionsByLatest = (a, b) => {
  const timeA = getRejectionSortTime(a);
  const timeB = getRejectionSortTime(b);
  if (timeA !== timeB) return timeB - timeA;
  const idA = Number(a?.backOfficeDocumentRejectionId ?? a?.BackOfficeDocumentRejectionId ?? a?.id ?? 0);
  const idB = Number(b?.backOfficeDocumentRejectionId ?? b?.BackOfficeDocumentRejectionId ?? b?.id ?? 0);
  return idB - idA;
};

export const getRejectionSlotKey = (r) => {
  const seq =
    r?.applicantSequence !== undefined && r?.applicantSequence !== null
      ? Number(r.applicantSequence)
      : (r?.ApplicantSequence !== undefined && r?.ApplicantSequence !== null ? Number(r.ApplicantSequence) : 0);
  const proofId = r?.customerDocumentProofId ?? r?.CustomerDocumentProofId;
  if (proofId !== undefined && proofId !== null) return `${seq}_CUSTOMER_PROOF_${proofId}`;
  const customerDocTypeId = r?.customerDocumentTypeId ?? r?.CustomerDocumentTypeId;
  if (customerDocTypeId !== undefined && customerDocTypeId !== null) return `${seq}_CUSTOMER_DOC_TYPE_${customerDocTypeId}`;
  const rawType = String(r?.rejectedDocumentType || r?.RejectedDocumentType || '').toUpperCase().trim();
  const isZipManual = rawType.includes('ZIP') || rawType.includes('ARCHIVE') || rawType.includes('MANUAL');
  const manualIdx =
    r?.manualDocumentIndex !== undefined && r?.manualDocumentIndex !== null
      ? Number(r.manualDocumentIndex)
      : (r?.ManualDocumentIndex !== undefined && r?.ManualDocumentIndex !== null ? Number(r.ManualDocumentIndex) : null);

  if (isZipManual && manualIdx !== null && !isNaN(manualIdx)) {
    return `${seq}_MANUAL_SLOT_${manualIdx}`;
  }
  const docTypeId = r?.documentTypeId ?? r?.DocumentTypeId ?? '';
  return `${seq}_${rawType}_${docTypeId}`;
};

export const deduplicateRejectionsPerSlot = (rejections = []) => {
  if (!Array.isArray(rejections) || rejections.length === 0) return [];
  const sorted = [...rejections].sort(sortRejectionsByLatest);
  const seenKeys = new Set();
  const deduped = [];
  for (const rej of sorted) {
    if (!rej) continue;
    const key = getRejectionSlotKey(rej);
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      deduped.push(rej);
    }
  }
  return deduped;
};

export const getRejectedDocumentLabel = (rejection) => {
  if (!rejection) return 'Document';
  const rawType = String(rejection.rejectedDocumentType || rejection.RejectedDocumentType || '').toUpperCase().trim();

  const isCoApp =
    rawType.includes('CO_APPLICANT') ||
    rawType.includes('COAPPLICANT') ||
    rawType.startsWith('CO_') ||
    rawType.startsWith('CO-') ||
    ((rejection.applicantSequence ?? rejection.ApplicantSequence) !== undefined &&
      (rejection.applicantSequence ?? rejection.ApplicantSequence) !== null &&
      Number(rejection.applicantSequence ?? rejection.ApplicantSequence) > 0);

  let prefix = isCoApp ? 'Co-Applicant' : 'Applicant';
  if ((rejection.applicantSequence ?? rejection.ApplicantSequence) !== undefined &&
      (rejection.applicantSequence ?? rejection.ApplicantSequence) !== null) {
    const seq = Number(rejection.applicantSequence ?? rejection.ApplicantSequence);
    if (seq === 0) prefix = 'Applicant';
    else if (seq === 1) prefix = 'Co-Applicant 1';
    else if (seq === 2) prefix = 'Co-Applicant 2';
    else if (seq === 3) prefix = 'Co-Applicant 3';
    else if (seq > 3) prefix = `Co-Applicant ${seq}`;
  }

  if (isCustomerFlowRejection(rejection)) {
    const isProof = (rejection.customerDocumentProofId ?? rejection.CustomerDocumentProofId) != null;
    return `${prefix} ${isProof ? 'Proof Document' : 'Customer Document'}`;
  }

  const isSalary = rawType.includes('SALARY') || rawType.includes('INCOME_SHEET') || rawType.includes('INCOME SHEET');
  const isBank = rawType.includes('BANK') || rawType.includes('STATEMENT');
  const isProfile = rawType.includes('PROFILE') || rawType.includes('PHOTO') || rawType.includes('IMAGE');
  const isAadhaar = rawType.includes('AADHAAR') || rawType.includes('AADHAR') || rawType.includes('ADHAAR') || rawType.includes('UID');
  const isPan = rawType.includes('PAN');
  const isZip = rawType.includes('ZIP') || rawType.includes('MANUAL') || rawType.includes('ARCHIVE');

  if (isSalary) return `${prefix} Salary Slip / Income Sheet`;
  if (isBank) return `${prefix} Bank Statement`;
  if (isProfile) return `${prefix} Profile Image`;
  if (isAadhaar) return `${prefix} Aadhaar Card`;
  if (isPan) return `${prefix} PAN Card`;
  if (isZip) {
    const rawIdx = rejection.manualDocumentIndex ?? rejection.ManualDocumentIndex;
    if (rawIdx !== undefined && rawIdx !== null && !isNaN(Number(rawIdx))) {
      return `${prefix} Manual Document ${Number(rawIdx) + 1}`;
    }
    return `${prefix} Manual Document`;
  }
  return `${prefix} ${rejection.rejectedDocumentType || 'Document'}`;
};

/**
 * Correlates a customer/application record with their corresponding ApplicationProductDetails record.
 * Supports both direct-RM and Agent-sourced applications according to ownership rules.
 *
 * Safety rules:
 * 1. Excludes explicitly inactive application records (isActive === false || IsActive === false).
 * 2. Matches across customer/application ID fields without cross-namespace pollution.
 * 3. Enforces ownership alignment:
 *    - For direct RM applications: verifies RM identity and excludes agent-owned records.
 *    - For Agent-sourced applications: verifies Agent identity.
 * 4. Disambiguates multiple candidates only through an exact product-ID match.
 *    Otherwise, candidates are returned for an explicit user selection.
 * 5. Never substitutes the customer/application ID for the product ID.
 */
function correlateApplicationProduct(item, appProdList = [], ownership = {}, currentRmId = null) {
  const directProductId = item?.applicationProductDetailsId ?? item?.ApplicationProductDetailsId;
  const hasDirectProductId = /^\d+$/.test(String(directProductId ?? '').trim()) && Number(directProductId) > 0;

  if (!item || !Array.isArray(appProdList) || appProdList.length === 0) {
    return hasDirectProductId
      ? {
          matchedProduct: { ...item, applicationProductDetailsId: Number(directProductId) },
          candidates: [],
          reason: 'resolved',
        }
      : { matchedProduct: null, candidates: [], reason: 'missing' };
  }

  const rawAgentCustId = item.agentCustomerId ?? item.AgentCustomerId ?? (item.rmCustomerId || item.RmCustomerId || item.rMCustomerId ? null : (item.customerId ?? item.CustomerId ?? null));
  const itemAgentCustId = (rawAgentCustId !== null && rawAgentCustId !== undefined && rawAgentCustId !== '') ? Number(rawAgentCustId) : 0;

  const rawRmCustId = item.rmCustomerId ?? item.RmCustomerId ?? item.rMCustomerId ?? null;
  const itemRmCustId = (rawRmCustId !== null && rawRmCustId !== undefined && rawRmCustId !== '') ? Number(rawRmCustId) : 0;

  const rawAppProdId = item.applicationProductDetailsId ?? item.ApplicationProductDetailsId ?? null;
  const itemAppProdId = (rawAppProdId !== null && rawAppProdId !== undefined && rawAppProdId !== '') ? Number(rawAppProdId) : 0;

  const targetRmId = Number(currentRmId || ownership?.rmId || item.rmId || item.RmId || item.createdBy || item.CreatedBy || 0);
  const targetAgentId = Number(ownership?.agentId || item.agentId || item.AgentId || 0);

  const identityCandidates = appProdList.filter((p) => {
    if (!p || p.isActive === false || p.IsActive === false) return false;
    const pAppProdId = Number(p.applicationProductDetailsId ?? p.ApplicationProductDetailsId ?? 0);
    const pAgentCustId = Number(p.agentCustomerId ?? p.AgentCustomerId ?? 0);
    const pRmCustId = Number(p.rmCustomerId ?? p.RmCustomerId ?? p.RMCustomerId ?? 0);
    return (
      (itemAppProdId > 0 && pAppProdId > 0 && pAppProdId === itemAppProdId) ||
      (itemAgentCustId > 0 && pAgentCustId > 0 && pAgentCustId === itemAgentCustId) ||
      (itemRmCustId > 0 && pRmCustId > 0 && pRmCustId === itemRmCustId)
    );
  });

  const eligibleCandidates = identityCandidates.filter((p) => {
    if (!p) return false;

    // 1. Exclude explicitly inactive application records
    if (p.isActive === false || p.IsActive === false) {
      return false;
    }

    // 2. ID matching across segregated customer/application identifiers
    const pAppProdId = Number(p.applicationProductDetailsId ?? p.ApplicationProductDetailsId ?? 0);
    const pAgentCustId = Number(p.agentCustomerId ?? p.AgentCustomerId ?? 0);
    const pRmCustId = Number(p.rmCustomerId ?? p.RmCustomerId ?? p.RMCustomerId ?? 0);

    const isExactAppProdMatch = itemAppProdId > 0 && pAppProdId > 0 && pAppProdId === itemAppProdId;
    const isAgentCustMatch = itemAgentCustId > 0 && pAgentCustId > 0 && pAgentCustId === itemAgentCustId;
    const isRmCustMatch = itemRmCustId > 0 && pRmCustId > 0 && pRmCustId === itemRmCustId;

    if (!isExactAppProdMatch && !isAgentCustMatch && !isRmCustMatch) {
      return false;
    }

    // 3. Ownership alignment for direct-RM vs Agent-sourced applications
    const pAgentId = Number(p.agentId ?? p.AgentId ?? 0);
    const pRmId = Number(p.rmId ?? p.RmId ?? 0);
    const pCreatedBy = Number(p.createdBy ?? p.CreatedBy ?? 0);

    if (ownership?.isDirectRm) {
      if (pAgentId > 0) return false;
      if (targetRmId > 0) {
        const isConfirmedRm = pRmId === targetRmId || (pRmId === 0 && pCreatedBy === targetRmId);
        if (!isConfirmedRm) return false;
      }
    } else if (ownership?.isAgentCreated) {
      if (targetAgentId > 0 && pAgentId > 0 && pAgentId !== targetAgentId) {
        return false;
      }
    }

    return true;
  });

  if (eligibleCandidates.length === 0) {
    return {
      matchedProduct: null,
      candidates: [],
      reason: identityCandidates.length > 0 ? 'ownership-mismatch' : 'missing',
    };
  }

  if (eligibleCandidates.length === 1) {
    return { matchedProduct: eligibleCandidates[0], candidates: eligibleCandidates, reason: 'resolved' };
  }

  // --- MULTIPLE CANDIDATES DISAMBIGUATION ---

  // Priority A: Exact primary key match
  if (itemAppProdId > 0) {
    const exactMatches = eligibleCandidates.filter((p) => {
      const pAppProdId = Number(p.applicationProductDetailsId ?? p.ApplicationProductDetailsId ?? 0);
      return pAppProdId === itemAppProdId;
    });
    if (exactMatches.length === 1) {
      return { matchedProduct: exactMatches[0], candidates: exactMatches, reason: 'resolved' };
    }
  }

  const distinctProductIds = Array.from(
    new Set(
      eligibleCandidates
        .map((p) => Number(p.loanProductId ?? p.LoanProductId ?? 0))
        .filter((id) => id > 0)
    )
  );

  console.warn(
    `[NewApplications] Ambiguous ApplicationProductDetails for customer "${item.fullName || item.customerName || ''}" (ID: ${itemAgentCustId || itemRmCustId || itemAppProdId || 'N/A'}): ` +
    `Found ${eligibleCandidates.length} eligible application records with LoanProductIds: [${distinctProductIds.join(', ')}]. ` +
    'An explicit product selection is required.',
    { item, candidates: eligibleCandidates }
  );
  return { matchedProduct: null, candidates: eligibleCandidates, reason: 'ambiguous' };
}

// The product carried into the wizard must be the one correlateApplicationProduct resolved
// for this customer; ambiguous or missing products are never guessed.
const resolvedRowProductId = (row) => {
  if (!row || row.productIdentityState !== 'resolved') return '';
  const productId = String(row.applicationProductDetailsId ?? '').trim();
  return /^\d+$/.test(productId) && Number(productId) > 0 ? productId : '';
};

const buildApplicationDetailsRoute = (row, applicationId, options) => buildApplicationRoute(
  ROUTES.APPLICATION_DETAILS,
  applicationId,
  resolvedRowProductId(row),
  options,
);

const mapBackendApplication = (item, index, agentsById = {}, rmsById = {}, rejections = [], productResolution = {}, loanProductsById = {}) => {
  const matchedProduct = productResolution.matchedProduct || null;
  const productCandidates = (productResolution.candidates || []).map((candidate) => {
    const productDetailsId = candidate.applicationProductDetailsId ?? candidate.ApplicationProductDetailsId;
    const loanProductId = candidate.loanProductId ?? candidate.LoanProductId;
    const productMaster = loanProductsById[String(loanProductId)] || loanProductsById[Number(loanProductId)] || {};
    const label =
      candidate.loanProductName ||
      candidate.LoanProductName ||
      candidate.productName ||
      candidate.ProductName ||
      productMaster.productName ||
      productMaster.name ||
      (loanProductId ? `Product ${loanProductId}` : 'Loan product');

    if (!/^\d+$/.test(String(productDetailsId ?? '').trim()) || Number(productDetailsId) <= 0) return null;
    return {
      value: String(Number(productDetailsId)),
      label: String(label),
      loanProductId: loanProductId ?? null,
    };
  }).filter(Boolean);
  const applicationId = item.applicationId || item.applicationNumber || item.agentCustomerId || item.customerId || `${index + 1}`;
  const ownership = resolveApplicationOwnership(item, agentsById, rmsById);
  const workflowStatus = extractWorkflowStatus(item);
  const legacyStatus = workflowStatus.legacyStatus;
  const rawEditState = item.editState || item.EditState || item.applicationEditState || item.ApplicationEditState
    || matchedProduct?.editState || matchedProduct?.EditState || matchedProduct?.applicationEditState || matchedProduct?.ApplicationEditState
    || null;
  const editAuthorization = {
    canEditApplication: rawEditState?.canEditApplication ?? rawEditState?.CanEditApplication
      ?? item.canEditApplication ?? item.CanEditApplication
      ?? matchedProduct?.canEditApplication ?? matchedProduct?.CanEditApplication,
    enforced: rawEditState?.enforced ?? rawEditState?.Enforced
      ?? item.editStateEnforced ?? item.EditStateEnforced
      ?? matchedProduct?.editStateEnforced ?? matchedProduct?.EditStateEnforced,
  };

  const officialAppId = item.appId || item.AppId || item.App_Id || null;
  const rawCustomerCode = item.customerCode || item.CustomerCode || '';
  const customerCode = rawCustomerCode ? String(rawCustomerCode).trim() : 'N/A';

  let sourcerName = '—';
  let sourcerRole = '—';
  let sourcerCode = '—';

  if (ownership.isAgentCreated) {
    sourcerRole = 'Agent';
    const agentRecord = (ownership.agentId && agentsById[String(ownership.agentId)]) || {};
    sourcerName =
      agentRecord.fullName ||
      agentRecord.FullName ||
      agentRecord.agentName ||
      agentRecord.AgentName ||
      agentRecord.name ||
      agentRecord.Name ||
      ownership.agentName ||
      'Agent';
    const rawCode =
      agentRecord.agentCode ||
      agentRecord.AgentCode ||
      agentRecord.code ||
      agentRecord.Code ||
      item.agentCode ||
      item.AgentCode ||
      '';
    sourcerCode = rawCode ? String(rawCode).trim() : '—';
  } else if (ownership.isDirectRm) {
    sourcerRole = 'RM';
    const rmRecord = (ownership.rmId && rmsById[String(ownership.rmId)]) || {};
    sourcerName =
      rmRecord.fullName ||
      rmRecord.FullName ||
      rmRecord.rmName ||
      rmRecord.RMName ||
      rmRecord.name ||
      rmRecord.Name ||
      ownership.rmName ||
      'RM';
    const rawCode =
      rmRecord.rmCode ||
      rmRecord.RMCode ||
      rmRecord.code ||
      rmRecord.Code ||
      item.rmCode ||
      item.RMCode ||
      '';
    sourcerCode = rawCode ? String(rawCode).trim() : '—';
  } else {
    const hasAgent = Boolean(ownership.agentId || item.agentId || item.AgentId);
    const hasRm = Boolean(ownership.rmId || item.rmId || item.RmId || item.RMId);
    if (hasAgent) {
      sourcerRole = 'Agent';
      const aId = ownership.agentId || item.agentId || item.AgentId;
      const agentRecord = (aId && agentsById[String(aId)]) || {};
      sourcerName =
        agentRecord.fullName ||
        agentRecord.FullName ||
        agentRecord.agentName ||
        agentRecord.AgentName ||
        agentRecord.name ||
        agentRecord.Name ||
        ownership.agentName ||
        'Agent';
      const rawCode =
        agentRecord.agentCode ||
        agentRecord.AgentCode ||
        agentRecord.code ||
        agentRecord.Code ||
        item.agentCode ||
        item.AgentCode ||
        '';
      sourcerCode = rawCode ? String(rawCode).trim() : '—';
    } else if (hasRm) {
      sourcerRole = 'RM';
      const rId = ownership.rmId || item.rmId || item.RmId || item.RMId;
      const rmRecord = (rId && rmsById[String(rId)]) || {};
      sourcerName =
        rmRecord.fullName ||
        rmRecord.FullName ||
        rmRecord.rmName ||
        rmRecord.RMName ||
        rmRecord.name ||
        rmRecord.Name ||
        ownership.rmName ||
        'RM';
      const rawCode =
        rmRecord.rmCode ||
        rmRecord.RMCode ||
        rmRecord.code ||
        rmRecord.Code ||
        item.rmCode ||
        item.RMCode ||
        '';
      sourcerCode = rawCode ? String(rawCode).trim() : '—';
    } else {
      sourcerName = ownership.agentName || '—';
    }
  }

  const appLoanProductId = matchedProduct
    ? (matchedProduct.loanProductId ?? matchedProduct.LoanProductId ?? null)
    : null;

  const matchedProductMaster =
    appLoanProductId !== null && appLoanProductId !== undefined && appLoanProductId !== ''
      ? (loanProductsById[String(appLoanProductId)] || loanProductsById[Number(appLoanProductId)])
      : null;

  const resolvedLoanProduct =
    matchedProductMaster?.productName ||
    matchedProductMaster?.name ||
    (matchedProduct ? (matchedProduct.loanProductName || matchedProduct.LoanProductName || matchedProduct.productName || matchedProduct.ProductName) : null) ||
    item.loanProductName ||
    item.loanPurposeName ||
    item.loanType ||
    '';

  const productReadiness = resolveProductReadinessFields(item, matchedProduct);


  return {
    id: String(applicationId),
    appId: officialAppId,
    customerCode,
    displayId: officialAppId || buildApplicationDisplayId(item, 'N/A'),
    customerName: item.fullName || item.customerName || '',
    mobile: normalizeMobile(item.mobileNumber || item.mobile || ''),
    loanType: resolvedLoanProduct,
    amount: formatCurrency(item.expectedLoanAmount ?? item.amount),
    agentName: ownership.agentName,
    sourcerName,
    sourcerRole,
    sourcerCode,
    createdDate: formatDate(item.createdAt || item.createdDate),
    createdAt: item.createdAt || item.createdDate || item.CreatedAt || item.CreatedDate || null,
    rawCreatedAt: item.createdAt || item.createdDate || item.CreatedAt || item.CreatedDate || item.submittedAt || item.SubmittedAt || null,
    workflowStatus,
    workflowStatusCode: workflowStatus.workflowStatusCode,
    workflowStatusName: workflowStatus.workflowStatusName,
    rawStatusCode: legacyStatus,
    status: getRmWorkflowStatusLabel(workflowStatus),
    rawStatus: legacyStatus,
    agentCustomerId: item.agentCustomerId || item.customerId || null,
    applicationProductDetailsId:
      matchedProduct?.applicationProductDetailsId ||
      matchedProduct?.ApplicationProductDetailsId ||
      null,
    productCandidates,
    productIdentityState: productResolution.reason || (matchedProduct ? 'resolved' : 'missing'),
    agentId: ownership.agentId,
    editAuthorization,
    rejections: rejections || [],
    declarationCompleted: productReadiness.declarationCompleted,
    declarationCompletedAt: productReadiness.declarationCompletedAt || null,
    declarationCompletedBy: productReadiness.declarationCompletedBy || null,
    rmSubmissionReady: productReadiness.rmSubmissionReady,
    readinessState: productReadiness.readinessState,
  };
};

export default function NewApplications({ initialFilter = 'All', fieldVerificationSelection = false }) {
  const isLoggedToHoRoute = initialFilter === 'Logged to HO';
  const defaultFilter = isLoggedToHoRoute ? 'All' : initialFilter;
  const applicationListRoute = initialFilter === 'Pending'
    ? ROUTES.PENDING_APPLICATIONS
    : initialFilter === 'New'
      ? ROUTES.NEW_APPLICATIONS
      : null;
  const returnToRoute = fieldVerificationSelection ? ROUTES.FIELD_VERIFICATION : applicationListRoute;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [statusFilter, setStatusFilter] = useState(defaultFilter);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(7);
  const [applications, setApplications] = useState([]);
  const [selectedProductByApp, setSelectedProductByApp] = useState({});
  const [verificationStatusByApp, setVerificationStatusByApp] = useState({});
  const [verifyingId, setVerifyingId] = useState(null);
  const [editCheckingId, setEditCheckingId] = useState(null);
  const [submissionTarget, setSubmissionTarget] = useState(null);
  const [submittingApplicationId, setSubmittingApplicationId] = useState(null);
  const [isLoading, setIsLoading] = useState(false);
  const [errorPopup, setErrorPopup] = useState('');
  const pageSizeOptions = [7, 10, 15, 20];

  // Returned Application Review & Correction Modal state
  const [selectedReturnApp, setSelectedReturnApp] = useState(null);
  const [returnQueryModal, setReturnQueryModal] = useState({
    open: false,
    row: null,
    record: null,
    loading: false,
    error: '',
  });
  const returnQueryRequestRef = useRef(0);
  const returnQueryNavigationRef = useRef(false);
  const applicationLoadRef = useRef({
    inFlight: false,
    pending: false,
    generation: 0,
    retryTimer: null,
    identityRetries: 0,
  });
  const mountedRef = useRef(true);
  const [selectedFiles, setSelectedFiles] = useState({});
  const [isSubmittingRejection, setIsSubmittingRejection] = useState({});
  const [rejectionFeedback, setRejectionFeedback] = useState({});
  const resubmitInFlightRef = useRef(new Set());
  const submitInFlightRef = useRef(new Set());
  // Agent replacements already stored for a rejection whose resubmit has not succeeded yet,
  // so a retry only resubmits instead of replacing the document again.
  const replacedAgentDocumentsRef = useRef(new Map());
  const returnEditState = useApplicationEditState(
    selectedReturnApp?.agentCustomerId ?? '',
    selectedReturnApp?.applicationProductDetailsId ?? ''
  );

  const handlePageSizeChange = (newSize) => {
    setPageSize(newSize);
    setCurrentPage(1);
  };

  const SearchIcon = iconMap['Search'];
  const FilterIcon = iconMap['Filter'];

  useEffect(() => {
    setStatusFilter(defaultFilter);
    setCurrentPage(1);
    setSearchTerm('');
    setFromDate('');
    setToDate('');
  }, [initialFilter]);

  useEffect(() => {
    const workflowGuardMessage = location.state?.workflowGuardMessage;
    if (!workflowGuardMessage) return;

    setErrorPopup(workflowGuardMessage);
    navigate(location.pathname, { replace: true, state: null });
  }, [location.pathname, location.state, navigate]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
    mountedRef.current = false;
    applicationLoadRef.current.generation += 1;
    if (applicationLoadRef.current.retryTimer) {
      window.clearTimeout(applicationLoadRef.current.retryTimer);
      applicationLoadRef.current.retryTimer = null;
    }
    };
  }, []);

  const loadApplications = useCallback(async () => {
    const loadState = applicationLoadRef.current;
    if (loadState.inFlight) {
      loadState.pending = true;
      return;
    }
    loadState.inFlight = true;
    loadState.pending = false;
    const requestGeneration = ++loadState.generation;
    let keepLoading = false;
    setIsLoading(true);
    setErrorPopup('');

    try {
      const sessionBeforeIdentity = getCurrentRMSessionSignature();
      const identityResult = await resolveCurrentRmProfileWithStatus();
      if (!mountedRef.current || requestGeneration !== loadState.generation) return;

      if (!identityResult?.identity?.rmId) {
        if (identityResult?.retryable && loadState.identityRetries < MAX_RM_IDENTITY_RECOVERY_RETRIES) {
          loadState.identityRetries += 1;
          keepLoading = true;
          const retryDelay = 250 * loadState.identityRetries;
          if (loadState.retryTimer) window.clearTimeout(loadState.retryTimer);
          loadState.retryTimer = window.setTimeout(() => {
            loadState.retryTimer = null;
            if (mountedRef.current) loadApplications();
          }, retryDelay);
          return;
        }

        setApplications([]);
        setVerificationStatusByApp({});
        setErrorPopup(identityResult?.reason === 'unmatched'
          ? 'The authenticated RM could not be matched to an RM profile.'
          : 'Unable to restore the authenticated RM session. Please sign in again.');
        return;
      }

      const currentContext = getCurrentRMContext();
      if (currentContext.rmId && Number(currentContext.rmId) !== Number(identityResult.identity.rmId)) {
        loadState.pending = true;
        setApplications([]);
        setVerificationStatusByApp({});
        return;
      }

      const resolvedSessionSignature = getCurrentRMSessionSignature();
      if (sessionBeforeIdentity && resolvedSessionSignature !== sessionBeforeIdentity && currentContext.rmId) {
        loadState.pending = true;
        setApplications([]);
        setVerificationStatusByApp({});
        return;
      }

      loadState.identityRetries = 0;
      const rmContext = {
        ...currentContext,
        rmId: Number(identityResult.identity.rmId),
        fullName: currentContext.fullName || identityResult.identity.profile?.fullName || '',
        branch: currentContext.branch || identityResult.identity.profile?.branch || '',
      };

      const [agentRes, customerRes, rmRes, rejectionsRes, appProdRes, loanProductsRes] = await Promise.all([
        fetchRmSharedJson('/AgentMaster/my'),
        fetchRmSharedJson('/AgentAddCustomer/my'),
        fetchRmSharedJson('/RMMaster/my').catch(() => null),
        fetchRmSharedJson(`/BackOfficeDocumentRejection/rm/${rmContext.rmId}/returned`).catch(() => null),
        fetchRmSharedJson('/ApplicationProductDetails/my').catch(() => null),
        fetchRmSharedJson('/LoanProductMaster').catch(() => null),
      ]);

      if (!agentRes.ok) {
        throw new Error(`Failed to load agents (${agentRes.status})`);
      }
      if (!customerRes.ok) {
        throw new Error(`Failed to load applications (${customerRes.status})`);
      }

      const agentsData = agentRes.data;
      const customersData = customerRes.data;

      let rmsData = [];
      if (rmRes && rmRes.ok) {
        try {
          rmsData = resolveApiArray(rmRes.data);
        } catch {
          rmsData = [];
        }
      }
      const rmsById = rmsData.reduce((result, rm) => {
        const id = rm.rmId || rm.RMId || rm.id;
        if (id !== undefined && id !== null) result[String(id)] = rm;
        return result;
      }, {});

      let returnedRejections = [];
      if (rejectionsRes && rejectionsRes.ok) {
        try {
          returnedRejections = resolveApiArray(rejectionsRes.data);
        } catch {
          returnedRejections = [];
        }
      }

      let appProdList = [];
      if (appProdRes && appProdRes.ok) {
        try {
          appProdList = resolveApiArray(appProdRes.data);
        } catch {
          appProdList = [];
        }
      }

      let loanProductsList = [];
      if (loanProductsRes && loanProductsRes.ok) {
        try {
          loanProductsList = resolveApiArray(loanProductsRes.data);
        } catch {
          loanProductsList = [];
        }
      }

      const loanProductsById = loanProductsList.reduce((result, p) => {
        const id = p.loanProductId || p.LoanProductId || p.id || p.Id;
        if (id !== undefined && id !== null) {
          result[String(id)] = p;
          result[Number(id)] = p;
        }
        return result;
      }, {});

      // Build Set of customer IDs that belong directly to this RM
      const rmOwnedCustomerIds = new Set();
      appProdList.forEach((p) => {
        if (Number(p.rmId || p.RMId) === Number(rmContext.rmId) && p.agentCustomerId) {
          rmOwnedCustomerIds.add(String(p.agentCustomerId));
        }
      });

      // Index active rejections by agentCustomerId & applicationProductDetailsId
      const activeRejectionsByCustId = {};
      const activeRejectionsByAppProdId = {};
      returnedRejections.forEach((rej) => {
        if (rej.status === 'ReturnedToRM') {
          if (rej.agentCustomerId) {
            const k = String(rej.agentCustomerId);
            if (!activeRejectionsByCustId[k]) activeRejectionsByCustId[k] = [];
            activeRejectionsByCustId[k].push(rej);
          }
          if (rej.applicationProductDetailsId) {
            const k = String(rej.applicationProductDetailsId);
            if (!activeRejectionsByAppProdId[k]) activeRejectionsByAppProdId[k] = [];
            activeRejectionsByAppProdId[k].push(rej);
          }
        }
      });

      const allAgents = resolveApiArray(agentsData);
      const agentsById = allAgents.reduce((result, agent) => {
        const id = agent.agentId || agent.AgentId;
        if (id !== undefined && id !== null) result[String(id)] = agent;
        return result;
      }, {});

      const matchedAgents = filterAgentsForRm(allAgents, rmContext.rmId);
      const agentIds = buildAllowedAgentIdSet(matchedAgents);

      const allCustomers = resolveApiArray(customersData);
      const filtered = allCustomers.filter((item) => {
        const ownership = resolveApplicationOwnership(item, agentsById, rmsById);
        const rowCustId = String(item.agentCustomerId || item.customerId || '');

        // 1. Normal agent-sourced customer: belongs to an agent assigned to this RM
        const isAgentMapped = Boolean(
          ownership.isAgentCreated &&
          ownership.agentId &&
          agentIds.has(Number(ownership.agentId))
        );

        // 2. Promoted RM-sourced customer: belongs directly to this RM
        const isRmDirectOwned = Boolean(
          ownership.isDirectRm && (
            rmOwnedCustomerIds.has(rowCustId) ||
            Number(ownership.rmId) === Number(rmContext.rmId) ||
            Number(item.rmId || item.RMId) === Number(rmContext.rmId) ||
            Number(item.createdBy || item.CreatedBy) === Number(rmContext.rmId)
          )
        );

        // 3. Active rejection for this RM
        const hasActiveRejection = Boolean(activeRejectionsByCustId[rowCustId]);

        return isAgentMapped || isRmDirectOwned || hasActiveRejection;
      });

      const mapped = filtered.map((item, index) => {
        const custId = String(item.agentCustomerId || item.customerId || '');
        const rawItemRejections = activeRejectionsByCustId[custId] || [];
        const itemRejections = deduplicateRejectionsPerSlot(rawItemRejections);
        const itemOwnership = resolveApplicationOwnership(item, agentsById, rmsById);
        const productResolution = correlateApplicationProduct(item, appProdList, itemOwnership, rmContext.rmId);
        return mapBackendApplication(item, index, agentsById, rmsById, itemRejections, productResolution, loanProductsById);
      });

      // The list response is authoritative when it carries product-matched readiness fields.
      // Only rows with a resolved product and no such fields use the product-specific fallback.
      const readinessRows = mapped.filter((row) => {
        const isRmWorkflow = Number(row.rawStatusCode ?? row.rawStatus) === 1
          || row.workflowStatusCode === RM_WORKFLOW_CODES.RM_PENDING
          || row.workflowStatusCode === RM_WORKFLOW_CODES.RM_IN_PROGRESS;
        return row.readinessState === 'unavailable'
          && isRmWorkflow
          && positiveIdentity(row.agentCustomerId || row.id)
          && positiveIdentity(row.applicationProductDetailsId);
      });
      const readinessResults = await Promise.allSettled(
        readinessRows.map(async (row) => ({
          key: `${row.agentCustomerId || row.id}:${row.applicationProductDetailsId}`,
          readiness: await getRmApplicationReadiness({
            agentCustomerId: row.agentCustomerId || row.id,
            applicationProductDetailsId: row.applicationProductDetailsId,
          }),
        })),
      );
      const readinessByKey = new Map();
      readinessResults.forEach((result) => {
        if (result.status === 'fulfilled' && result.value?.readiness) {
          readinessByKey.set(result.value.key, result.value.readiness);
        }
      });
      const mappedWithReadiness = mapped.map((row) => {
        const key = `${row.agentCustomerId || row.id}:${row.applicationProductDetailsId}`;
        const readiness = readinessByKey.get(key);
        if (!readiness) return row;
        return {
          ...row,
          declarationCompleted: readBooleanField(readiness, ['declarationCompleted', 'DeclarationCompleted']),
          declarationCompletedAt: readiness.declarationCompletedAt ?? readiness.DeclarationCompletedAt ?? null,
          declarationCompletedBy: readiness.declarationCompletedBy ?? readiness.DeclarationCompletedBy ?? null,
          rmSubmissionReady: readBooleanField(readiness, ['rmSubmissionReady', 'RmSubmissionReady']),
          readinessState: 'resolved',
        };
      });

      if (!mountedRef.current
        || requestGeneration !== loadState.generation
        || resolvedSessionSignature !== getCurrentRMSessionSignature()) {
        loadState.pending = true;
        return;
      }

      setApplications(mappedWithReadiness);
      setSelectedProductByApp({});
      setSelectedReturnApp((prev) => {
        if (!prev) return null;
        const fresh = mappedWithReadiness.find(
          (a) => String(a.id) === String(prev.id) || (a.agentCustomerId && String(a.agentCustomerId) === String(prev.agentCustomerId))
        );
        return fresh || prev;
      });

      // Fetch Back Office Step Verification records ONLY for Logged to HO applications
      const loggedToHoApps = mappedWithReadiness.filter((a) => isRmDownstreamStatus(a.workflowStatus));

      if (loggedToHoApps.length > 0) {
        const verifResults = await Promise.allSettled(
          loggedToHoApps.map(async (app) => {
            const prodId = app.applicationProductDetailsId;
            const appKey = String(app.agentCustomerId || app.id);
            if (!prodId) {
              return { appKey, status: 'error', hasActiveVerification: true };
            }
            try {
              const res = await rmCustomerService.getStepVerificationsByApplication(prodId);
              const records = Array.isArray(res) ? res : (res?.value || res?.data || []);
              const activeRecords = records.filter((r) => r && r.isActive !== false);
              return {
                appKey,
                status: 'loaded',
                hasActiveVerification: activeRecords.length > 0,
              };
            } catch {
              return { appKey, status: 'error', hasActiveVerification: true };
            }
          })
        );

        const verifMap = {};
        verifResults.forEach((r) => {
          if (r.status === 'fulfilled' && r.value) {
            verifMap[r.value.appKey] = {
              status: r.value.status,
              hasActiveVerification: r.value.hasActiveVerification,
            };
          }
        });
        if (!mountedRef.current
          || requestGeneration !== loadState.generation
          || resolvedSessionSignature !== getCurrentRMSessionSignature()) {
          loadState.pending = true;
          return;
        }
        setVerificationStatusByApp(verifMap);
      } else {
        setVerificationStatusByApp({});
      }
    } catch (error) {
      if (!mountedRef.current || requestGeneration !== loadState.generation) return;
      console.error('Failed to fetch applications or rejections:', error);
      setApplications([]);
      setVerificationStatusByApp({});
      setErrorPopup('Unable to load live applications for this RM. Please try again.');
    } finally {
      loadState.inFlight = false;
      if (mountedRef.current) {
        if (!keepLoading) setIsLoading(false);
        if (loadState.pending) {
          loadState.pending = false;
          window.setTimeout(() => {
            if (mountedRef.current) loadApplications();
          }, 0);
        }
      }
    }
  }, []);

  useEffect(() => {
    loadApplications();
  }, [loadApplications, location.key]);

  useEffect(() => {
    const refreshForSessionChange = () => {
      const loadState = applicationLoadRef.current;
      loadState.generation += 1;
      loadState.pending = true;
      loadState.identityRetries = 0;
      if (loadState.retryTimer) {
        window.clearTimeout(loadState.retryTimer);
        loadState.retryTimer = null;
      }
      setApplications([]);
      setVerificationStatusByApp({});
      setErrorPopup('');
      setIsLoading(true);
      if (!loadState.inFlight) loadApplications();
    };

    const handleStorage = (event) => {
      if (
        event.key === null
        || event.key === 'sivels_currentUser'
        || event.key === 'sivels_logout_event'
        || event.key?.startsWith('sivels_session_')
        || event.key === 'rmData'
        || event.key === 'rmId'
      ) {
        refreshForSessionChange();
      }
    };

    window.addEventListener(PERMISSIONS_CHANGED_EVENT, refreshForSessionChange);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(PERMISSIONS_CHANGED_EVENT, refreshForSessionChange);
      window.removeEventListener('storage', handleStorage);
    };
  }, [loadApplications]);

  // The server has already shown the lock notice; clear this card's message, keep the selected
  // file and reload the list so the locked state is reflected.
  const handleResubmitLocked = async (rejId) => {
    setRejectionFeedback((prev) => ({ ...prev, [rejId]: null }));
    await loadApplications();
  };

  // Replaces the rejected Agent document for the rejection's application product only, after
  // re-checking the authoritative edit-state against the product's current document.
  const replaceRejectedAgentDocument = async (rejection, file, rmId) => {
    const rejectedId = positiveIdentity(rejection.agentCustomerDocumentId ?? rejection.AgentCustomerDocumentId);
    const productId = positiveIdentity(rejection.applicationProductDetailsId ?? rejection.ApplicationProductDetailsId);
    const appCustomerId = positiveIdentity(selectedReturnApp?.agentCustomerId);
    const appProductId = positiveIdentity(selectedReturnApp?.applicationProductDetailsId);
    const customerId = positiveIdentity(rejection.agentCustomerId ?? rejection.AgentCustomerId) ?? appCustomerId;

    if (!rejectedId) {
      throw new Error('This rejection does not identify the rejected customer document, so it cannot be changed here. Please ask Back Office to reject the specific document.');
    }
    if (!productId || !customerId
      || (appCustomerId && appCustomerId !== customerId)
      || (appProductId && appProductId !== productId)) {
      throw new Error('The application for this rejection could not be confirmed. Please refresh and try again.');
    }

    const editState = await revalidateApplicationEditState(customerId, productId);
    // Reloads the product's list and resolves the rejected document's current version through
    // its root lineage. Permission below is still checked against the rejected identity only.
    const { current, rootDocumentId } = await resolveCurrentAgentDocument({
      agentCustomerId: customerId,
      applicationProductDetailsId: productId,
      targetDocumentId: rejectedId,
    });
    if (!current) {
      throw new Error('The rejected customer document is not current for this application. Please refresh and try again.');
    }
    const allowed = isDocumentReplacementAllowed(editState, {
      agentCustomerId: customerId,
      applicationProductDetailsId: productId,
      applicantSequence: 0,
      agentCustomerDocumentId: rejectedId,
      ownerAgentCustomerId: current.agentCustomerId,
    });
    if (!allowed) {
      throw new Error(editState?.documentsReason || 'Changing this document is not permitted for this application.');
    }

    const result = await replaceAgentCustomerDocument({
      agentCustomerDocumentId: current.agentCustomerDocumentId,
      agentCustomerId: customerId,
      applicationProductDetailsId: productId,
      file,
      modifiedBy: rmId,
      customerDocumentTypeId: current.customerDocumentTypeId ?? null,
      rootDocumentId,
    });
    invalidateApplicationAgentDocuments(productId);
    return { ...result, agentCustomerId: customerId, applicationProductDetailsId: productId };
  };

  // Customer-page (AgentCustomerDocument) rejections are replaced for their application product;
  // proof rejections upload a new CustomerDocumentProof. The rejection is then resubmitted.
  const handleResubmitCustomerFlowDocument = async (rejection) => {
    const rejId = rejection.backOfficeDocumentRejectionId ?? rejection.BackOfficeDocumentRejectionId ?? rejection.id;
    const file = selectedFiles[rejId];
    const setFeedback = (type, message) => setRejectionFeedback((prev) => ({ ...prev, [rejId]: { type, message } }));

    // A replacement already stored for this rejection only needs the resubmission retried.
    const alreadyReplaced = isAgentDocumentRejection(rejection) && replacedAgentDocumentsRef.current.has(rejId);
    if (!file && !alreadyReplaced) {
      setFeedback('error', 'Please select a document to change before resubmitting.');
      return;
    }
    if (file && !alreadyReplaced) {
      const valRes = validateApplicantDocumentFile(file);
      if (!valRes.valid) {
        setFeedback('error', valRes.error);
        return;
      }
    }
    const rmId = getCurrentRMContext().rmId;
    if (!rmId) {
      setFeedback('error', 'No RM context found in session. Please sign in again.');
      return;
    }
    if (resubmitInFlightRef.current.has(rejId)) return;
    resubmitInFlightRef.current.add(rejId);

    const isAgentDocument = isAgentDocumentRejection(rejection);
    setIsSubmittingRejection((prev) => ({ ...prev, [rejId]: true }));
    setRejectionFeedback((prev) => ({ ...prev, [rejId]: null }));
    try {
      if (isAgentDocument) {
        let replacement = replacedAgentDocumentsRef.current.get(rejId);
        if (!replacement) {
          try {
            replacement = await replaceRejectedAgentDocument(rejection, file, rmId);
          } catch (replaceError) {
            if (isApplicationLockedError(replaceError)) throw replaceError;
            if (isStaleAgentDocumentConflict(replaceError, APPLICATION_LOCKED_CODE)) {
              // The target was replaced meanwhile. Reload; the next confirmed attempt resolves the
              // current version again. The PUT is never retried automatically.
              const staleProductId = positiveIdentity(rejection.applicationProductDetailsId ?? rejection.ApplicationProductDetailsId);
              if (staleProductId) invalidateApplicationAgentDocuments(staleProductId);
              await loadApplications();
              setFeedback('error', 'This document was superseded by a newer version. The application has been reloaded; ' +
                'review the current document and resubmit again to change it.');
              return;
            }
            if (!isReplacementOutcomeUncertain(replaceError)) throw replaceError;
            // The server may have stored the file. Reload instead of repeating the PUT; a later
            // attempt re-reads the product's documents and stops if the target is no longer current.
            const productId = positiveIdentity(rejection.applicationProductDetailsId ?? rejection.ApplicationProductDetailsId);
            const customerId = positiveIdentity(rejection.agentCustomerId ?? rejection.AgentCustomerId)
              ?? positiveIdentity(selectedReturnApp?.agentCustomerId);
            if (productId) invalidateApplicationAgentDocuments(productId);
            if (customerId && productId) invalidateApplicationEditState(customerId, productId);
            await loadApplications();
            setFeedback('error', `${await readApiError(replaceError, 'The change could not be confirmed.')} ` +
              'The application has been reloaded; review the document before trying again.');
            return;
          }
          replacedAgentDocumentsRef.current.set(rejId, replacement);
          // The replacement is stored: refresh permissions and the list before resubmitting.
          invalidateApplicationEditState(replacement.agentCustomerId, replacement.applicationProductDetailsId);
          await loadApplications();
        }
        try {
          await resubmitRejection(rejId, rmId);
        } catch (resubmitError) {
          if (isApplicationLockedError(resubmitError)) throw resubmitError;
          console.error('Corrected document replaced but resubmission failed:', resubmitError);
          setFeedback('error', 'The corrected document was changed for this application, but resubmission to Back Office failed: ' +
            `${await readApiError(resubmitError, 'Please try again.')} Resubmitting again will not upload the file again.`);
          await loadApplications();
          return;
        }
        replacedAgentDocumentsRef.current.delete(rejId);
        invalidateApplicationEditState(replacement.agentCustomerId, replacement.applicationProductDetailsId);
      } else {
        await uploadCorrectionForRejection(rejection, file, {
          agentCustomerId: selectedReturnApp?.agentCustomerId,
        });
        await resubmitRejection(rejId, rmId);
      }
      setFeedback('success', isAgentDocument
        ? 'Corrected document changed for this application and resubmitted to Back Office.'
        : 'Corrected document uploaded as a new file and resubmitted to Back Office.');
      setSelectedFiles((prev) => ({ ...prev, [rejId]: null }));
      await loadApplications();
    } catch (err) {
      if (isApplicationLockedError(err)) {
        await handleResubmitLocked(rejId);
        return;
      }
      console.error('Error during customer document resubmission:', err);
      setFeedback('error', await readApiError(err, 'Failed to resubmit document. Please try again.'));
    } finally {
      resubmitInFlightRef.current.delete(rejId);
      setIsSubmittingRejection((prev) => ({ ...prev, [rejId]: false }));
    }
  };

  const handleResubmitDocument = async (rejection) => {
    if (isCustomerFlowRejection(rejection)) {
      await handleResubmitCustomerFlowDocument(rejection);
      return;
    }
    const rejId = rejection.backOfficeDocumentRejectionId ?? rejection.BackOfficeDocumentRejectionId ?? rejection.id;
    const file = selectedFiles[rejId];
    if (!file) {
      setRejectionFeedback((prev) => ({
        ...prev,
        [rejId]: { type: 'error', message: 'Please select a document to change before resubmitting.' }
      }));
      return;
    }

    const valRes = validateApplicantDocumentFile(file);
    if (!valRes.valid) {
      setRejectionFeedback((prev) => ({
        ...prev,
        [rejId]: { type: 'error', message: valRes.error }
      }));
      return;
    }

    const rmContext = getCurrentRMContext();
    if (!rmContext.rmId) {
      handleSessionExpired();
      return;
    }
    const rmId = Number(rmContext.rmId);
    const token = getAccessToken();
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    setIsSubmittingRejection((prev) => ({ ...prev, [rejId]: true }));
    setRejectionFeedback((prev) => ({ ...prev, [rejId]: null }));

    try {
      const rawSeq = rejection.applicantSequence ?? rejection.ApplicantSequence;
      const rawType = String(rejection.rejectedDocumentType ?? rejection.RejectedDocumentType ?? '').toUpperCase().trim();
      const rawKycId =
        rejection.kycDocumentId ??
        rejection.KYCDocumentId ??
        rejection.applicationKYCDocumentId ??
        rejection.ApplicationKYCDocumentId;
      const rawAppProdId =
        rejection.applicationProductDetailsId ??
        rejection.ApplicationProductDetailsId ??
        selectedReturnApp?.applicationProductDetailsId ??
        selectedReturnApp?.ApplicationProductDetailsId;

      if (rawSeq === undefined || rawSeq === null || rawSeq === '') {
        throw new Error('This rejection does not identify the applicant sequence. Resubmission is blocked.');
      }
      const seq = Number(rawSeq);
      if (!Number.isInteger(seq) || seq < 0) {
        throw new Error(`Invalid applicant sequence: ${rawSeq}. Resubmission is blocked.`);
      }

      const appProdId = rawAppProdId;
      const resubmissionCustomerId = positiveIdentity(
        rejection.agentCustomerId ?? rejection.AgentCustomerId ?? selectedReturnApp?.agentCustomerId
      );
      if (!resubmissionCustomerId) {
        throw new Error('Customer identity is missing. Resubmission is blocked.');
      }
      if (!positiveIdentity(appProdId)) {
        throw new Error('Application Product Details ID is missing. Resubmission is blocked.');
      }
      const resubmissionEditState = await revalidateApplicationEditState(resubmissionCustomerId, appProdId);
      if (!resubmissionEditState.applicable || !isApplicationEditAllowed(resubmissionEditState)) {
        throw new Error(resubmissionEditState.documentsReason || 'Document correction is not authorized for this application.');
      }

      const isProfile = rawType.includes('PROFILE') || rawType.includes('PHOTO') || rawType.includes('IMAGE');
      const isAadhaar = rawType.includes('AADHAAR') || rawType.includes('AADHAR') || rawType.includes('ADHAAR') || rawType.includes('UID');
      const isPan = rawType.includes('PAN');
      const isIdentityDoc = isProfile || isAadhaar || isPan;

      const isZipManual =
        rawType.includes('ZIP') ||
        rawType.includes('ARCHIVE') ||
        rawType.includes('MANUAL') ||
        rawType === 'MANUAL_DOCUMENT' ||
        rawType === 'ZIP_ARCHIVE';

      if (isIdentityDoc || isZipManual) {
        // Step 1: Resolve the exact product/applicant KYC row. A missing sequence or a
        // product-mismatched row is never inferred from document type or array position.
        let kycId = (rawKycId !== undefined && rawKycId !== null && rawKycId !== '') ? Number(rawKycId) : null;
        let authoritativeKyc = null;
        const kycRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/by-application/${appProdId}`, { headers });
        if (!kycRes.ok) throw new Error(`Application KYC records could not be loaded (HTTP ${kycRes.status}). Resubmission blocked.`);
        const kycData = await kycRes.json();
        const kycArr = resolveApiArray(kycData);
        authoritativeKyc = kycArr.find((k) => {
          if (!k || k.isActive === false || k.IsActive === false || isApplicantDocumentTuple(k)) return false;
          const kProduct = k.applicationProductDetailsId ?? k.ApplicationProductDetailsId;
          const kSequence = k.applicantSequence ?? k.ApplicantSequence;
          const kId = k.applicationKYCDocumentId ?? k.ApplicationKYCDocumentId ?? k.kycDocumentId ?? k.KYCDocumentId ?? k.id ?? k.Id;
          return Number(kProduct) === Number(appProdId)
            && Number(kSequence) === seq
            && (!kycId || Number(kId) === Number(kycId));
        });
        if (authoritativeKyc) {
          kycId = Number(authoritativeKyc.applicationKYCDocumentId ?? authoritativeKyc.ApplicationKYCDocumentId ?? authoritativeKyc.kycDocumentId ?? authoritativeKyc.KYCDocumentId ?? authoritativeKyc.id ?? authoritativeKyc.Id);
        }

        if (!kycId) {
          throw new Error(`Application KYC Document ID could not be resolved for applicant sequence ${seq}. Please ensure KYC record exists before resubmitting.`);
        }
        if (!authoritativeKyc) throw new Error('The selected KYC record does not match this application product and applicant. Resubmission blocked.');

        const identityCategory = isProfile ? 'PROFILE' : (isAadhaar ? 'AADHAAR' : (isPan ? 'PAN' : 'MANUAL'));
        if (!isDocumentReplacementAllowed(resubmissionEditState, {
          agentCustomerId: resubmissionCustomerId,
          applicationProductDetailsId: appProdId,
          applicantSequence: seq,
          kycDocumentId: kycId,
          ownerApplicationProductDetailsId: authoritativeKyc.applicationProductDetailsId ?? authoritativeKyc.ApplicationProductDetailsId,
          ownerApplicantSequence: authoritativeKyc.applicantSequence ?? authoritativeKyc.ApplicantSequence,
          rejectedDocumentType: identityCategory,
          ...(isZipManual ? { manualDocumentIndex: rejection.manualDocumentIndex ?? rejection.ManualDocumentIndex } : {}),
        })) {
          throw new Error(resubmissionEditState.documentsReason || 'Changing this KYC document is not authorized.');
        }

        if (isZipManual) {
          // Confirmed backend contract: Slot-level manual document replacement
          // PUT /api/ApplicationKYCDocuments/{kycDocumentId}/manual/{manualDocumentIndex} with multipart 'file'
          // Only a rejection naming its exact slot may replace a manual document; a missing
          // index must never be treated as slot 0.
          const rawManualIdx = rejection.manualDocumentIndex ?? rejection.ManualDocumentIndex;
          if (rawManualIdx === undefined || rawManualIdx === null || rawManualIdx === '') {
            throw new Error('This rejection does not identify which manual document was rejected, so it cannot be changed here. Please ask Back Office to reject the specific manual document.');
          }
          const manualDocumentIndex = Number(rawManualIdx);

          if (!Number.isInteger(manualDocumentIndex) || manualDocumentIndex < 0) {
            throw new Error(`Invalid manual document slot index: ${rawManualIdx}. Resubmission blocked.`);
          }
          const manualBeforePaths = documentPaths(authoritativeKyc.documentPath ?? authoritativeKyc.DocumentPath);
          if (manualDocumentIndex >= manualBeforePaths.length || !manualBeforePaths[manualDocumentIndex]) {
            throw new Error('The rejected manual document slot is no longer present on the authoritative KYC record. Resubmission blocked.');
          }
          const rejectedCurrentPath = rejection.currentDocumentPath ?? rejection.CurrentDocumentPath;
          if (rejectedCurrentPath
            && String(manualBeforePaths[manualDocumentIndex]).replace(/\\/g, '/').trim()
              !== String(rejectedCurrentPath).replace(/\\/g, '/').trim()) {
            throw new Error('The rejected manual document changed after it was selected. Reload the application before resubmitting.');
          }

          const formData = new FormData();
          formData.append('file', file);

          const uploadUrl = `${API_BASE}/ApplicationKYCDocuments/${kycId}/manual/${manualDocumentIndex}`;
          let uploadRes = await apiFetch(uploadUrl, {
            method: 'PUT',
            headers,
            body: formData,
          });
          await stopIfApplicationLocked(uploadRes);

          if (!uploadRes.ok) {
            const errTxt = await uploadRes.text().catch(() => '');
          throw new Error(`Failed to upload changed manual document slot ${manualDocumentIndex + 1} (${uploadRes.status}): ${errTxt}`);
          }
          const manualVerifyRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${kycId}`, { headers });
          if (!manualVerifyRes.ok) throw new Error(`Manual document change could not be confirmed (HTTP ${manualVerifyRes.status}).`);
          const manualVerifyRow = await manualVerifyRes.json();
          const manualProduct = manualVerifyRow.applicationProductDetailsId ?? manualVerifyRow.ApplicationProductDetailsId;
          const manualSequence = manualVerifyRow.applicantSequence ?? manualVerifyRow.ApplicantSequence;
          const manualId = manualVerifyRow.applicationKYCDocumentId ?? manualVerifyRow.ApplicationKYCDocumentId;
          const manualSlots = documentPaths(manualVerifyRow.documentPath ?? manualVerifyRow.DocumentPath);
          if (Number(manualId) !== Number(kycId) || Number(manualProduct) !== Number(appProdId)
            || Number(manualSequence) !== seq || manualDocumentIndex >= manualSlots.length) {
            throw new Error('The manual document change could not be confirmed for this applicant and product.');
          }
        } else {
          // Identity Documents: profile-image, aadhar, pan
          let route = 'profile-image';
          if (isAadhaar) route = 'aadhar';
          else if (isPan) route = 'pan';

          const formData = new FormData();
          formData.append('file', file);
          formData.append('File', file);

          const uploadUrl = `${API_BASE}/ApplicationKYCDocuments/${kycId}/${route}`;
          const existingIdentityPath = isProfile
            ? (authoritativeKyc.profileImagePath ?? authoritativeKyc.ProfileImagePath)
            : isAadhaar
              ? (authoritativeKyc.aadharDocumentPath ?? authoritativeKyc.AadharDocumentPath)
              : (authoritativeKyc.panCardPath ?? authoritativeKyc.PanCardPath);
          const rejectedIdentityPath = rejection.currentDocumentPath ?? rejection.CurrentDocumentPath;
          if (rejectedIdentityPath && existingIdentityPath
            && String(rejectedIdentityPath).replace(/\\/g, '/').trim()
              !== String(existingIdentityPath).replace(/\\/g, '/').trim()) {
            throw new Error('The rejected identity document changed after it was selected. Reload the application before resubmitting.');
          }
          let uploadRes = await apiFetch(uploadUrl, {
            method: existingIdentityPath ? 'PUT' : 'POST',
            headers,
            body: formData,
          });
          await stopIfApplicationLocked(uploadRes);

          if (!uploadRes.ok) {
            const errTxt = await uploadRes.text().catch(() => '');
          throw new Error(`Failed to upload changed identity document (${uploadRes.status}): ${errTxt}`);
          }
          const identityVerifyRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${kycId}`, { headers });
          if (!identityVerifyRes.ok) throw new Error(`Identity document change could not be confirmed (HTTP ${identityVerifyRes.status}).`);
          const identityVerifyRow = await identityVerifyRes.json();
          const identityProduct = identityVerifyRow.applicationProductDetailsId ?? identityVerifyRow.ApplicationProductDetailsId;
          const identitySequence = identityVerifyRow.applicantSequence ?? identityVerifyRow.ApplicantSequence;
          const identityPath = isProfile
            ? (identityVerifyRow.profileImagePath ?? identityVerifyRow.ProfileImagePath)
            : isAadhaar
              ? (identityVerifyRow.aadharDocumentPath ?? identityVerifyRow.AadharDocumentPath)
              : (identityVerifyRow.panCardPath ?? identityVerifyRow.PanCardPath);
          const identityResponseBody = await uploadRes.clone().json().catch(() => null);
          const identityResponsePath = identityResponseBody?.path
            ?? identityResponseBody?.Path
            ?? identityResponseBody?.filePath
            ?? identityResponseBody?.FilePath
            ?? null;
          if (Number(identityVerifyRow.applicationKYCDocumentId ?? identityVerifyRow.ApplicationKYCDocumentId) !== Number(kycId)
            || Number(identityProduct) !== Number(appProdId) || Number(identitySequence) !== seq || !identityPath
            || (identityResponsePath && String(identityResponsePath).replace(/\\/g, '/').trim()
              !== String(identityPath).replace(/\\/g, '/').trim())) {
            throw new Error('The identity document change could not be confirmed for this applicant and product.');
          }
        }
      } else {
        // Generic Applicant Documents (Salary Slip, Bank Statement, Property, etc.)
        // Step 1: Dynamically resolve DocumentTypeId from DocumentTypeMaster
        let docTypeId = rejection.documentTypeId ?? rejection.DocumentTypeId;
        if (!docTypeId) {
          let targetCategory = rejection.rejectedDocumentType ?? rejection.RejectedDocumentType ?? '';
          if (rawType.includes('SALARY') || rawType.includes('INCOME')) targetCategory = 'Salary Slip';
          else if (rawType.includes('BANK') || rawType.includes('STATEMENT')) targetCategory = 'Bank Statement';
          else if (rawType.includes('PROPERTY')) targetCategory = 'property';

          try {
            const masterRes = await apiFetch(`${API_BASE}/DocumentTypeMaster`, { headers });
            if (masterRes.ok) {
              const masterData = await masterRes.json();
              const masterList = resolveApiArray(masterData);
              docTypeId = resolveDocumentTypeId(masterList, targetCategory);
            }
          } catch {}
        }

        if (!docTypeId) {
          throw new Error(`Document Type could not be dynamically resolved from DocumentTypeMaster for "${rejection.rejectedDocumentType ?? rejection.RejectedDocumentType}". Resubmission blocked.`);
        }

        // Step 2: Dynamically resolve VerificationId from VerificationMaster
        let verificationId = null;
        try {
          const vRes = await apiFetch(`${API_BASE}/VerificationMaster`, { headers });
          if (vRes.ok) {
            const vData = await vRes.json();
            const vList = resolveApiArray(vData);
            verificationId = resolveVerificationIdByCodeOrName(vList, 'Pending');
          }
        } catch {}

        if (!verificationId) {
          throw new Error('Unable to resolve Pending verification status from Verification Master.');
        }

        if (!appProdId) {
          throw new Error('Application Product Details ID is missing. Resubmission blocked.');
        }

        // Step 3: Check whether tuple already exists in ApplicationKYCDocuments
        // Only the confirmed "no active document" 404 means absent; any other failure or a row for
        // another product, applicant or type stops the resubmission instead of creating a duplicate.
        const checkRes = await apiFetch(
          `${API_BASE}/ApplicationKYCDocuments/applicant-document?applicationProductDetailsId=${appProdId}&applicantSequence=${seq}&documentTypeId=${docTypeId}`,
          { headers }
        );
        const checkData = await checkRes.clone().json().catch(() => null);
        let tupleExists = false;
        if (checkRes.ok) {
          if (!isExactApplicantDocumentTuple(checkData, appProdId, seq, docTypeId)) {
            throw new Error('The stored document does not match this applicant and document type. Resubmission blocked.');
          }
          tupleExists = true;
        } else if (!isApplicantDocumentAbsence(checkRes.status, checkData)) {
          throw new Error(`The existing document could not be checked (HTTP ${checkRes.status}). Please try again.`);
        }

        if (!isDocumentReplacementAllowed(resubmissionEditState, {
          agentCustomerId: resubmissionCustomerId,
          applicationProductDetailsId: appProdId,
          applicantSequence: seq,
          documentTypeId: docTypeId,
          rejectedDocumentType: rejection.rejectedDocumentType ?? rejection.RejectedDocumentType,
          ...(tupleExists ? {
            kycDocumentId: checkData.applicationKYCDocumentId ?? checkData.ApplicationKYCDocumentId,
            ownerApplicationProductDetailsId: checkData.applicationProductDetailsId ?? checkData.ApplicationProductDetailsId,
            ownerApplicantSequence: checkData.applicantSequence ?? checkData.ApplicantSequence,
          } : {}),
        })) {
          throw new Error(resubmissionEditState.documentsReason || 'Changing this document is not authorized.');
        }

        // Step 4: Construct FormData
        const formData = new FormData();
        formData.append('file', file);
        formData.append('File', file);
        formData.append('applicationProductDetailsId', String(appProdId));
        formData.append('applicantSequence', String(seq));
        formData.append('documentTypeId', String(docTypeId));
        formData.append('verificationId', String(verificationId));
        formData.append('uploadedBy', String(rmId));

        // Step 5: Upload via PUT (if tuple exists) or POST (if new)
        const uploadUrl = `${API_BASE}/ApplicationKYCDocuments/applicant-document/upload`;
        let uploadRes;

        uploadRes = await apiFetch(uploadUrl, {
          method: tupleExists ? 'PUT' : 'POST',
          headers,
          body: formData,
        });
        await stopIfApplicationLocked(uploadRes);

        if (!uploadRes.ok) {
          const errTxt = await uploadRes.text().catch(() => '');
        throw new Error(`Failed to upload changed document (${uploadRes.status}): ${errTxt}`);
        }
        const financialVerifyRes = await apiFetch(
          `${API_BASE}/ApplicationKYCDocuments/applicant-document?applicationProductDetailsId=${appProdId}&applicantSequence=${seq}&documentTypeId=${docTypeId}`,
          { headers }
        );
        if (!financialVerifyRes.ok) throw new Error(`Changed document could not be confirmed (HTTP ${financialVerifyRes.status}).`);
        const financialVerifyRow = await financialVerifyRes.json();
        if (!isExactApplicantDocumentTuple(financialVerifyRow, appProdId, seq, docTypeId)
          || !(financialVerifyRow.documentPath || financialVerifyRow.DocumentPath)) {
          throw new Error('The changed document could not be confirmed for this product, applicant and document type.');
        }
      }

      // Step 2: Call Resubmit on BackOfficeDocumentRejection
      const resubmitRes = await apiFetch(`${API_BASE}/BackOfficeDocumentRejection/${rejId}/resubmit`, {
        method: 'PUT',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ rmId }),
      });
      await stopIfApplicationLocked(resubmitRes);

      if (!resubmitRes.ok) {
        const errTxt = await resubmitRes.text().catch(() => '');
        throw new Error(`Failed to update rejection status to Resubmitted (${resubmitRes.status}): ${errTxt}`);
      }

      setRejectionFeedback((prev) => ({
        ...prev,
        [rejId]: { type: 'success', message: 'Document corrected and successfully resubmitted to Back Office!' }
      }));

      // Refresh application list from backend (source of truth)
      await loadApplications();
    } catch (err) {
      if (isApplicationLockedError(err)) {
        await handleResubmitLocked(rejId);
        return;
      }
      console.error('Error during resubmission:', err);
      setRejectionFeedback((prev) => ({
        ...prev,
        [rejId]: { type: 'error', message: err.message || 'Failed to resubmit document. Please try again.' }
      }));
    } finally {
      setIsSubmittingRejection((prev) => ({ ...prev, [rejId]: false }));
    }
  };

  const filteredData = useMemo(() => {
    const searchTrimmed = searchTerm.trim();
    const searchLower = searchTrimmed.toLowerCase();
    const searchActive = searchTrimmed.length > 0;

    return applications
      .filter((app) => {
        const appDate = app.rawCreatedAt || app.createdAt || app.createdDate;
        const matchesDate = matchesListingDateCriteria({
          dateValue: appDate,
          searchActive,
          fromDate,
          toDate,
        });
        if (!matchesDate) return false;

        const matchesSearch =
          !searchActive ||
          app.customerName.toLowerCase().includes(searchLower) ||
          (app.customerCode && app.customerCode.toLowerCase().includes(searchLower)) ||
          (app.appId && app.appId.toLowerCase().includes(searchLower)) ||
          (app.displayId && app.displayId.toLowerCase().includes(searchLower)) ||
          app.id.toLowerCase().includes(searchLower) ||
          app.mobile.includes(searchTrimmed);

        const isHoSubmitted = isRmDownstreamStatus(app.workflowStatus);
        if (isLoggedToHoRoute && !isHoSubmitted) return false;

        const matchesStatus =
          statusFilter === 'All'
            ? (isLoggedToHoRoute ? isHoSubmitted : true)
            : matchesRmStatusFilter(app.workflowStatus, statusFilter);
        return matchesSearch && matchesStatus;
      })
      .sort((a, b) => {
        const timeA = new Date(a.rawCreatedAt || a.createdAt || a.createdDate || 0).getTime() || 0;
        const timeB = new Date(b.rawCreatedAt || b.createdAt || b.createdDate || 0).getTime() || 0;
        if (timeA !== timeB) return timeB - timeA;
        const idA = Number(a.agentCustomerId ?? a.id ?? 0) || 0;
        const idB = Number(b.agentCustomerId ?? b.id ?? 0) || 0;
        return idB - idA;
      });
  }, [applications, searchTerm, statusFilter, fromDate, toDate]);

  const totalPages = Math.max(1, Math.ceil(filteredData.length / pageSize));

  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(1);
    }
  }, [currentPage, totalPages]);

  const paginatedData = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredData.slice(start, start + pageSize).map((row, index) => ({
      ...row,
      sno: start + index + 1
    }));
  }, [filteredData, currentPage, pageSize]);

  const getCanEdit = useCallback((row) => {
    // Only BO verification pending / legacy status 2 can ever be considered for editing.
    const isLoggedToHo =
      row.workflowStatusCode === RM_WORKFLOW_CODES.BO_PENDING ||
      row.rawStatus === 2 ||
      row.rawStatus === '2';
    if (!isLoggedToHo) return false;

    if (row.workflowStatusCode && row.workflowStatusCode !== RM_WORKFLOW_CODES.BO_PENDING) return false;

    // If applicationProductDetailsId is missing, cannot verify -> fail closed (hide edit)
    const appProdId = row.applicationProductDetailsId;
    if (!appProdId) return false;

    const key = String(row.agentCustomerId || row.id);
    const verifState = verificationStatusByApp[key];

    // Must be positively loaded with zero active verification records (fail-closed on loading/error/undefined)
    if (!verifState || verifState.status !== 'loaded') return false;
    if (verifState.hasActiveVerification === true) return false;

    // The listing must carry an explicit, enforced product-level grant. A workflow status
    // or absence of active verification records is never an authorization grant.
    return row.editAuthorization?.canEditApplication === true
      && row.editAuthorization?.enforced === true;
  }, [verificationStatusByApp]);

  const handleOpenEditableApplication = async (row, applicationId) => {
    if (editCheckingId) return;
    if (!getCanEdit(row)) {
      setErrorPopup('Application edit permissions could not be confirmed for this product.');
      return;
    }

    const productId = row.applicationProductDetailsId;
    const customerId = row.agentCustomerId || applicationId;
    if (!customerId || !productId) {
      setErrorPopup('The application product could not be identified, so editing is blocked.');
      return;
    }

    setEditCheckingId(String(applicationId));
    try {
      const latestEditState = await revalidateApplicationEditState(customerId, productId);
      if (!isApplicationEditAllowed(latestEditState)) {
        throw new Error(latestEditState?.applicationReason || 'Application editing is not authorized for this product.');
      }
      navigate(buildApplicationDetailsRoute(row, applicationId));
    } catch (error) {
      setErrorPopup(error?.message || 'Application edit permissions could not be confirmed for this product.');
    } finally {
      setEditCheckingId(null);
    }
  };

  const handleOpenReturnedApplication = async (row, applicationId) => {
    if (editCheckingId) return;
    const productId = row.applicationProductDetailsId;
    const customerId = row.agentCustomerId || applicationId;
    if (!customerId || !productId) {
      setErrorPopup('The returned application product could not be identified, so correction is blocked.');
      return;
    }
    setEditCheckingId(String(applicationId));
    try {
      const latestEditState = await revalidateApplicationEditState(customerId, productId);
      if (!isApplicationEditAllowed(latestEditState)) {
        throw new Error(latestEditState?.applicationReason || 'Application correction is not authorized for this product.');
      }
      navigate(buildApplicationDetailsRoute(row, applicationId));
    } catch (error) {
      setErrorPopup(error?.message || 'Application correction could not be authorized for this product.');
    } finally {
      setEditCheckingId(null);
    }
  };

  const loadReturnQueryDetails = async (row, applicationId) => {
    const requestId = ++returnQueryRequestRef.current;
    const customerId = positiveIdentity(row?.agentCustomerId ?? applicationId);
    const applicationProductDetailsId = positiveIdentity(row?.applicationProductDetailsId);

    setReturnQueryModal({
      open: true,
      row,
      record: null,
      loading: true,
      error: '',
    });

    if (!customerId || !applicationProductDetailsId) {
      setReturnQueryModal((current) => (returnQueryRequestRef.current === requestId
        ? {
          ...current,
          loading: false,
          error: 'The returned application product could not be identified, so Back Office queries cannot be loaded safely.',
        }
        : current));
      return;
    }

    try {
      const history = await rmCustomerService.getApplicationWorkflowHistory(customerId);
      if (returnQueryRequestRef.current !== requestId) return;
      const record = resolveLatestProductReturn(history, customerId, applicationProductDetailsId);
      setReturnQueryModal((current) => ({
        ...current,
        loading: false,
        record,
        error: record
          ? ''
          : 'Back Office return history did not contain a product-matched return event. The queries cannot be displayed without an authoritative application product identity.',
      }));
    } catch (error) {
      if (returnQueryRequestRef.current !== requestId) return;
      setReturnQueryModal((current) => ({
        ...current,
        loading: false,
        error: extractApiErrorMessage(error, 'Unable to load Back Office queries. Please retry.'),
      }));
    }
  };

  const handleOpenReturnQueries = (row, applicationId) => {
    if (editCheckingId || returnQueryModal.open || returnQueryNavigationRef.current) return;
    loadReturnQueryDetails(row, applicationId);
  };

  const handleCloseReturnQueries = () => {
    returnQueryRequestRef.current += 1;
    setReturnQueryModal({ open: false, row: null, record: null, loading: false, error: '' });
  };

  const handleProceedFromReturnQueries = async () => {
    if (returnQueryNavigationRef.current || returnQueryModal.loading || returnQueryModal.error || !returnQueryModal.record) return;
    const row = returnQueryModal.row;
    const applicationId = row?.agentCustomerId || row?.id;
    if (!row || !applicationId || !positiveIdentity(row.applicationProductDetailsId)) return;
    returnQueryNavigationRef.current = true;
    handleCloseReturnQueries();
    try {
      await handleOpenReturnedApplication(row, applicationId);
    } finally {
      returnQueryNavigationRef.current = false;
    }
  };

  const handleVerifyNow = async (row, selectedProductId = '') => {
    const applicationId = row.agentCustomerId || row.id;
    const applicationProductDetailsId = selectedProductId || row.applicationProductDetailsId;
    const verificationAction = getRmVerificationAction(row.workflowStatus || row);

    const hasValidApplicationId = /^\d+$/.test(String(applicationId ?? '').trim()) && Number(applicationId) > 0;
    const hasValidApplicationProductId = /^\d+$/.test(String(applicationProductDetailsId ?? '').trim()) && Number(applicationProductDetailsId) > 0;
    // An explicitly selected candidate or the list-resolved product; otherwise no product.
    const applicationDetailsRoute = selectedProductId && hasValidApplicationProductId
      ? buildApplicationRoute(ROUTES.APPLICATION_DETAILS, applicationId, applicationProductDetailsId)
      : buildApplicationDetailsRoute(row, applicationId);
    if (fieldVerificationSelection && (!hasValidApplicationId || !hasValidApplicationProductId)) {
      setErrorPopup(
        !hasValidApplicationId
          ? 'Field Verification cannot open this application because its application identity is invalid.'
          : 'Field Verification cannot open this application because its product identity is missing or ambiguous. Please select a record with one confirmed loan product.',
      );
      return;
    }

    const fieldVerificationRoute = fieldVerificationSelection
      ? buildFieldVerificationRoute(applicationId, applicationProductDetailsId)
      : '';

    if (verificationAction.action === 'resume') {
      navigate(
        fieldVerificationSelection ? fieldVerificationRoute : applicationDetailsRoute,
        returnToRoute ? { state: { returnTo: returnToRoute } } : undefined,
      );
      return;
    }

    if (verificationAction.action !== 'start' || verifyingId === String(applicationId)) {
      if (verificationAction.action === 'blocked') {
        setErrorPopup(verificationAction.message);
      }
      return;
    }

    const rmContext = getCurrentRMContext();
    const performedByUserId = Number(rmContext?.rmId);
    if (!Number.isFinite(performedByUserId) || performedByUserId <= 0) {
      setErrorPopup('Unable to identify the authenticated RM. Please sign in again.');
      return;
    }

    setVerifyingId(String(applicationId));
    setErrorPopup('');
    try {
      const transitionResponse = await rmCustomerService.startRmVerification(applicationId, {
        performedByUserId,
        performedByRole: 'RM',
        remarks: null,
      });
      const latestRecord = await rmCustomerService.getCustomerById(applicationId);
      const confirmedStatus = extractWorkflowStatus(latestRecord || transitionResponse);
      if (
        confirmedStatus.workflowStatusCode !== RM_WORKFLOW_CODES.RM_IN_PROGRESS ||
        Number(confirmedStatus.legacyStatus) !== 1
      ) {
        throw new Error('RM verification could not be confirmed by the server. Please refresh and try again.');
      }
      cacheWorkflowRecord(applicationId, latestRecord);
      invalidateApplicationEditState(applicationId, applicationProductDetailsId);
      invalidateInitialProductEditState(applicationId);
      await loadApplications();
      navigate(
        fieldVerificationSelection ? fieldVerificationRoute : applicationDetailsRoute,
        returnToRoute ? { state: { returnTo: returnToRoute } } : undefined,
      );
    } catch (error) {
      setErrorPopup(extractApiErrorMessage(error, 'Unable to start RM verification. Please try again.'));
    } finally {
      setVerifyingId(null);
    }
  };

  const handleSubmitToBackOffice = async () => {
    const row = submissionTarget;
    const applicationId = row?.agentCustomerId || row?.id;
    const productId = row?.applicationProductDetailsId;
    const targetKey = `${applicationId || ''}:${productId || ''}`;
    if (!applicationId || !productId || submitInFlightRef.current.has(targetKey)) return;
    submitInFlightRef.current.add(targetKey);
    setSubmittingApplicationId(String(applicationId));
    setErrorPopup('');
    try {
      const result = await submitRmApplicationToBackOffice({
        agentCustomerId: applicationId,
        applicationProductDetailsId: productId,
      });
      setSubmissionTarget(null);
      await loadApplications();
      window.dispatchEvent(new CustomEvent(RM_DASHBOARD_REFRESH_EVENT));
      if (result?.alreadySubmitted) {
        setErrorPopup('This application was already submitted to Back Office.');
      }
    } catch (error) {
      setErrorPopup(extractApiValidationMessage(error, 'Unable to submit the application to Back Office. Please try again.'));
    } finally {
      submitInFlightRef.current.delete(targetKey);
      setSubmittingApplicationId(null);
    }
  };

  const columns = [
    { key: 'sno', label: 'S.NO' },
    {
      key: 'customerCode',
      label: 'CUSTOMER CODE',
      render: (row) => (
        <span className="rm-new-applications-cell-text" title={row.customerCode}>
          {row.customerCode}
        </span>
      ),
    },
    {
      key: 'customerName',
      label: 'CUSTOMER NAME',
      render: (row) => (
        <span
          className="rm-new-applications-cell-text"
          title={row.customerName}
          tabIndex={0}
        >
          {row.customerName}
        </span>
      ),
    },
    {
      key: 'mobile',
      label: 'MOBILE',
      render: (row) => (
        <span className="rm-new-applications-cell-text rm-new-applications-cell-text--mobile">
          {row.mobile}
        </span>
      ),
    },
    {
      key: 'loanType',
      label: 'LOAN PURPOSE',
      render: (row) => (
        <span
          className="rm-new-applications-cell-text"
          title={row.loanType}
          tabIndex={0}
        >
          {row.loanType}
        </span>
      ),
    },
    {
      key: 'amount',
      label: 'AMOUNT',
      render: (row) => (
        <span className="rm-new-applications-cell-text">
          {row.amount}
        </span>
      ),
    },
    {
      key: 'sourcedBy',
      label: 'SOURCED BY',
      render: (row) => {
        const role = row.sourcerRole && row.sourcerRole !== '—' ? String(row.sourcerRole).toUpperCase() : '';
        const code = row.sourcerCode && row.sourcerCode !== '—' ? row.sourcerCode : '';
        const metaText = role && code ? `${role} · ${code}` : (role || code || '—');

        return (
          <div className="new-apps-sourced-cell">
            <span className="new-apps-sourcer-name" title={row.sourcerName}>
              {row.sourcerName || '—'}
            </span>
            <span className="new-apps-sourcer-meta" title={metaText}>
              {metaText}
            </span>
          </div>
        );
      },
    },
    {
      key: 'createdDate',
      label: 'DATE',
      render: (row) => (
        <span className="rm-new-applications-cell-text">
          {row.createdDate}
        </span>
      ),
    },
    {
      key: 'status',
      label: 'STATUS',
      render: (row) => (
        <div className="new-apps-status-cell">
          <StatusBadge
            workflowStatus={row.workflowStatus}
          />
        </div>
      ),
    },
    {
      key: 'action',
      label: 'ACTIONS',
      render: (row) => {
        const applicationId = row.agentCustomerId || row.id;

        if (fieldVerificationSelection) {
          const appProdId = row.applicationProductDetailsId;
          const selectedProductId = selectedProductByApp[String(applicationId)] || '';
          const effectiveAppProdId = appProdId || selectedProductId;
          const fieldVerificationAction = getRmVerificationAction(row.workflowStatus || row);
          const isDownstream = isRmDownstreamStatus(row.workflowStatus);
          const productCandidates = Array.isArray(row.productCandidates) ? row.productCandidates : [];

          const hasValidAppProdId = /^\d+$/.test(String(effectiveAppProdId ?? '').trim()) && Number(effectiveAppProdId) > 0;

          if (!hasValidAppProdId) {
            if (productCandidates.length > 1) {
              return (
                <div className="new-apps-product-identity-cell">
                  <Select
                    value={selectedProductId}
                    placeholder="Select loan product"
                    options={productCandidates.map((candidate) => ({ value: candidate.value, label: candidate.label }))}
                    onChange={(value) => setSelectedProductByApp((current) => ({
                      ...current,
                      [String(applicationId)]: value,
                    }))}
                  />
                  <span className="new-apps-product-identity-reason">Multiple authorized products require selection.</span>
                </div>
              );
            }

            const productIdentityReason = row.productIdentityState === 'ownership-mismatch'
              ? 'No authorized product matches this RM.'
              : 'Product identity is missing or unavailable.';
            return (
              <div className="new-apps-product-identity-cell">
                <Button
                  size="sm"
                  variant="secondary"
                  title={productIdentityReason}
                  onClick={() => setErrorPopup(productIdentityReason)}
                >
                  Unavailable
                </Button>
                <span className="new-apps-product-identity-reason">{productIdentityReason}</span>
              </div>
            );
          }

          if (isDownstream || row.rawStatus === 2 || row.rawStatus === '2') {
            return (
              <div className="new-apps-actions-cell">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => navigate(buildFieldVerificationRoute(applicationId, effectiveAppProdId, { mode: 'view' }), {
                    state: { returnTo: ROUTES.FIELD_VERIFICATION },
                  })}
                >
                  View
                </Button>
              </div>
            );
          }

          if (fieldVerificationAction.action === 'blocked') {
            return (
              <div className="new-apps-actions-cell">
                <Button
                  size="sm"
                  variant="secondary"
                  title={fieldVerificationAction.message}
                  onClick={() => setErrorPopup(fieldVerificationAction.message)}
                >
                  {fieldVerificationAction.label}
                </Button>
              </div>
            );
          }

          return (
            <div className="new-apps-actions-cell">
              <Button
                size="sm"
                variant="primary"
                onClick={() => handleVerifyNow(row, effectiveAppProdId)}
                disabled={verifyingId === String(applicationId)}
              >
                {fieldVerificationAction.label}
              </Button>
            </div>
          );
        }

        const hasDocRejections = Array.isArray(row.rejections) && row.rejections.length > 0;
        const isLegacyAppLevelReturn =
          !row.workflowStatusCode && Number(row.rawStatusCode ?? row.rawStatus) === 6;
        if (row.workflowStatusCode === RM_WORKFLOW_CODES.RETURNED_TO_RM || isLegacyAppLevelReturn || hasDocRejections) {
          const isAppLevelReturn = row.workflowStatusCode === RM_WORKFLOW_CODES.RETURNED_TO_RM || isLegacyAppLevelReturn;

          // CASE B: raw status === 6 AND no document rejections
          if (isAppLevelReturn && !hasDocRejections) {
            return (
              <div className="new-apps-actions-cell">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => handleOpenReturnQueries(row, applicationId)}
                >
                  Review Queries
                </Button>
              </div>
            );
          }

          // CASE C: raw status === 6 AND document rejections also exist
          if (isAppLevelReturn && hasDocRejections) {
            return (
              <div className="new-apps-actions-cell" style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => handleOpenReturnQueries(row, applicationId)}
                >
                  Review Queries
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  title="Review & Change Rejected Documents"
                  onClick={() => {
                    setSelectedReturnApp(row);
                    setSelectedFiles({});
                    setRejectionFeedback({});
                  }}
                >
                  Review Documents
                </Button>
              </div>
            );
          }

          // CASE A: status !== 6 AND document rejections exist (preserve existing Review Return behavior)
          return (
            <div className="new-apps-actions-cell">
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  setSelectedReturnApp(row);
                  setSelectedFiles({});
                  setRejectionFeedback({});
                }}
              >
                Review Return
              </Button>
            </div>
          );
        }

        const isDownstream = isRmDownstreamStatus(row.workflowStatus);
        if (isDownstream || row.rawStatus === 2 || row.rawStatus === '2') {
          const canEdit = getCanEdit(row);
          return (
            <div className="new-apps-actions-cell" style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
              <Button
                size="sm"
                variant="secondary"
                title="View Form"
                aria-label="View Form"
                className="new-apps-action-btn"
                onClick={() => navigate(ROUTES.APPLICATION_PDF_VIEW.replace(':applicationId', applicationId), {
                  state: {
                    returnTo: ROUTES.APPROVED_APPLICATIONS,
                  },
                })}
              >
                <FileText size={16} />
              </Button>
              <Button
                size="sm"
                variant="outline"
                title="View Details"
                aria-label="View Details"
                className="new-apps-action-btn"
                onClick={() => {
                  clearLockForcedView(applicationId);
                  navigate(buildApplicationDetailsRoute(row, applicationId, { mode: 'view' }));
                }}
              >
                <Eye size={16} />
              </Button>
              {canEdit && (
                <Button
                  size="sm"
                  variant="outline"
                  title="Edit Application"
                  aria-label="Edit Application"
                  className="new-apps-action-btn"
                  onClick={() => handleOpenEditableApplication(row, applicationId)}
                  disabled={editCheckingId === String(applicationId)}
                >
                  <Pencil size={16} />
                </Button>
              )}
            </div>
          );
        }

        const declarationAndRmReadinessComplete = (
          (row.workflowStatusCode === RM_WORKFLOW_CODES.RM_IN_PROGRESS
            || (!row.workflowStatusCode && Number(row.rawStatusCode ?? row.rawStatus) === 1))
          && Number(row.rawStatusCode ?? row.rawStatus) === 1
          && row.readinessState === 'resolved'
          && row.declarationCompleted === true
          && row.rmSubmissionReady === true
        );
        if (declarationAndRmReadinessComplete) {
          return (
            <div className="new-apps-actions-cell new-apps-actions-cell--pending">
              <Button
                size="sm"
                variant="outline"
                title="View Application"
                aria-label="View Application"
                className="new-apps-action-btn"
                onClick={() => navigate(buildApplicationDetailsRoute(row, applicationId, { mode: 'view', flow: 'wizard' }))}
              >
                <Eye size={16} />
              </Button>
              <Button
                size="sm"
                variant="secondary"
                title="View PDF"
                aria-label="View PDF"
                className="new-apps-action-btn"
                onClick={() => navigate(
                  buildApplicationRoute(
                    ROUTES.APPLICATION_PDF_VIEW,
                    applicationId,
                    row.applicationProductDetailsId,
                    { flow: 'wizard' },
                  ),
                  { state: { returnTo: ROUTES.PENDING_APPLICATIONS } },
                )}
              >
                <FileText size={16} />
              </Button>
              <Button
                size="sm"
                variant="primary"
                className="new-apps-submit-btn"
                onClick={() => setSubmissionTarget(row)}
                disabled={submittingApplicationId === String(applicationId)}
              >
                Submit to BO
              </Button>
            </div>
          );
        }

        const verificationAction = getRmVerificationAction(row.workflowStatus || row);
        if (verificationAction.action === 'blocked') {
          return (
            <div className="new-apps-actions-cell">
              <Button
                size="sm"
                variant="secondary"
                title={verificationAction.message}
                onClick={() => setErrorPopup(verificationAction.message)}
              >
                {verificationAction.label}
              </Button>
            </div>
          );
        }

        return (
          <div className="new-apps-actions-cell">
            <Button
              size="sm"
              variant="primary"
              onClick={() => handleVerifyNow(row)}
              disabled={verifyingId === String(applicationId)}
            >
              {verificationAction.label}
            </Button>
          </div>
        );
      },
    },
  ];

  const returnQueryRecord = returnQueryModal.record;
  const returnQueryRemarks = returnQueryRecord?.remarks ?? returnQueryRecord?.Remarks ?? '';
  const ArrowRightIcon = iconMap['ArrowRight'];

  return (
    <div className="listing-page-wrapper sivels-page sivels-listing-page">
      <div className="panel listing-card-full">
        <ErrorPopup
          show={!!errorPopup}
          title="Application List Error"
          message={errorPopup}
          onClose={() => setErrorPopup('')}
        />
        {isLoading && (
          <div style={{ marginBottom: '12px', color: '#64748b', fontSize: '14px' }}>
            Loading applications...
          </div>
        )}
        <div className="filter-bar">
          <div className="search-box">
            {SearchIcon && <SearchIcon size={16} className="search-icon" />}
            <input
              type="text"
              placeholder="Search by ID, Customer or Mobile..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
            />
          </div>

          <div className="flex-align-center gap-2" style={{ flexWrap: 'wrap' }}>
            <div className="filter-unified-date-box">
              <span className="filter-date-prefix">From Date:</span>
              <AppDatePicker
                className="filter-date-picker"
                value={fromDate}
                max={toDate || undefined}
                onChange={(nextDate) => {
                  setFromDate(nextDate);
                  setCurrentPage(1);
                }}
                ariaLabel="From Date"
              />
            </div>

            <div className="filter-unified-date-box">
              <span className="filter-date-prefix">To Date:</span>
              <AppDatePicker
                className="filter-date-picker"
                value={toDate}
                min={fromDate || undefined}
                onChange={(nextDate) => {
                  setToDate(nextDate);
                  setCurrentPage(1);
                }}
                ariaLabel="To Date"
              />
            </div>

            <div style={{ width: '160px' }}>
              <Select
                value={statusFilter}
                onChange={(val) => {
                  setStatusFilter(val);
                  setCurrentPage(1);
                }}
                options={
                  isLoggedToHoRoute
                    ? [
                        { value: 'All', label: 'All HO Submissions' },
                        { value: 'Logged to HO', label: 'Logged to HO' },
                        { value: 'Under Review', label: 'Under Review' },
                        { value: 'Approved', label: 'Approved' },
                        { value: 'Rejected', label: 'Rejected' },
                        { value: 'Returned', label: 'Returned' },
                      ]
                    : [
                        { value: 'All', label: 'All Statuses' },
                        { value: 'New', label: 'New' },
                        { value: 'Pending', label: 'RM Pending' },
                        { value: 'Under Review', label: 'CM Pending' },
                        { value: 'Logged to HO', label: 'Logged to HO' },
                        { value: 'Returned', label: 'BO Returned' },
                      ]
                }
                placeholder={null}
              />
            </div>

            {(searchTerm || fromDate || toDate || statusFilter !== defaultFilter) && (
              <button
                type="button"
                className="btn-reset-filter"
                onClick={() => {
                  setSearchTerm('');
                  setFromDate('');
                  setToDate('');
                  setStatusFilter(defaultFilter);
                  setCurrentPage(1);
                }}
              >
                Reset
              </button>
            )}
          </div>
        </div>

        <div className="listing-table-flex">
          <DataTable
            columns={columns}
            data={paginatedData}
            rowKeyField="id"
            className={`rm-new-applications-table ${isLoggedToHoRoute ? 'rm-new-applications-table--logged' : 'rm-new-applications-table--pending'}`}
          />
          <Pagination
            currentPage={currentPage}
            totalPages={totalPages}
            totalRecords={filteredData.length}
            pageSize={pageSize}
            pageSizeOptions={pageSizeOptions}
            onPageSizeChange={handlePageSizeChange}
            onPageChange={(p) => setCurrentPage(p)}
          />
        </div>
      </div>

      {submissionTarget && (
        <Modal
          show
          onHide={() => {
            if (!submittingApplicationId) setSubmissionTarget(null);
          }}
          title="Submit to Back Office?"
          size="sm"
          footer={(
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', width: '100%' }}>
              <Button
                variant="secondary"
                onClick={() => setSubmissionTarget(null)}
                disabled={Boolean(submittingApplicationId)}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={handleSubmitToBackOffice}
                disabled={Boolean(submittingApplicationId)}
              >
                {submittingApplicationId ? 'Submitting...' : 'Yes, Submit'}
              </Button>
            </div>
          )}
        >
          <p style={{ margin: 0, color: '#334155', lineHeight: 1.5 }}>
            Are you sure you want to submit this application to Back Office for verification?
          </p>
        </Modal>
      )}

      {/* Returned Application Review Queries Modal */}
      {returnQueryModal.open && (
        <Modal
          show
          onHide={handleCloseReturnQueries}
          title="Review Queries"
          size="md"
          className="return-query-modal"
          footer={(
            <div className="return-query-modal-footer">
              <Button size="sm" variant="outline" onClick={handleCloseReturnQueries}>
                Close
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={ArrowRightIcon ? <ArrowRightIcon size={14} /> : null}
                disabled={returnQueryModal.loading || Boolean(returnQueryModal.error) || !returnQueryModal.record || returnQueryNavigationRef.current}
                onClick={handleProceedFromReturnQueries}
              >
                Proceed to Changes
              </Button>
            </div>
          )}
        >
          <section className="return-query-section" aria-labelledby="back-office-queries-title">
            <h4 id="back-office-queries-title">Back Office Queries</h4>
            {returnQueryModal.loading ? (
              <div className="return-query-state" role="status">Loading return queries…</div>
            ) : returnQueryModal.error ? (
              <div className="return-query-state return-query-state--error" role="alert">
                <span>{returnQueryModal.error}</span>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => loadReturnQueryDetails(
                    returnQueryModal.row,
                    returnQueryModal.row?.agentCustomerId || returnQueryModal.row?.id,
                  )}
                >
                  Retry
                </Button>
              </div>
            ) : (
              <div className="return-query-remarks">
                {returnQueryRemarks || 'No return remarks were provided by Back Office.'}
              </div>
            )}
          </section>
        </Modal>
      )}

      {/* Returned Application Review & Correction Modal */}
      {selectedReturnApp && (
        <Modal
          show={Boolean(selectedReturnApp)}
          onHide={() => {
            setSelectedReturnApp(null);
            setSelectedFiles({});
            setRejectionFeedback({});
          }}
          title="Returned Application — Document Correction"
          size="lg"
          footer={
            <div style={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  const appId = selectedReturnApp.agentCustomerId || selectedReturnApp.id;
                  navigate(buildApplicationDetailsRoute(selectedReturnApp, appId));
                }}
              >
                Open Full Application
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  setSelectedReturnApp(null);
                  setSelectedFiles({});
                  setRejectionFeedback({});
                }}
              >
                Close
              </Button>
            </div>
          }
        >
          <div className="return-modal-header-info">
            <div>
              <div className="return-modal-cust-name">{selectedReturnApp.customerName}</div>
              <div className="return-modal-app-id">Application #{selectedReturnApp.displayId} • {selectedReturnApp.mobile}</div>
            </div>
            <StatusBadge workflowStatus={selectedReturnApp.workflowStatus} />
          </div>

          <div className="return-rejections-list">
            {(selectedReturnApp.rejections || []).map((rej) => {
              const rejId = rej.backOfficeDocumentRejectionId ?? rej.BackOfficeDocumentRejectionId ?? rej.id;
              const docLabel = getRejectedDocumentLabel(rej);
              const isResubmitted = (rej.status ?? rej.Status) === 'Resubmitted';
              const isSubmitting = isSubmittingRejection[rejId];
              const feedback = rejectionFeedback[rejId];
              const isCustomerFlow = isCustomerFlowRejection(rej);
              const isAgentDocument = isAgentDocumentRejection(rej);
              const agentReplacementBlocked = isAgentDocument && !isDocumentReplacementAllowed(returnEditState, {
                agentCustomerId: selectedReturnApp.agentCustomerId,
                applicationProductDetailsId: rej.applicationProductDetailsId ?? rej.ApplicationProductDetailsId,
                applicantSequence: 0,
                agentCustomerDocumentId: rej.agentCustomerDocumentId ?? rej.AgentCustomerDocumentId,
                ownerAgentCustomerId: rej.agentCustomerId ?? rej.AgentCustomerId ?? selectedReturnApp.agentCustomerId,
              });

              return (
                <div
                  key={rejId}
                  className={`return-rejection-card ${isResubmitted ? 'is-resubmitted' : ''}`}
                >
                  <div className="return-rejection-card-header">
                    <div className="return-doc-type-badge">
                      {isResubmitted ? '✓' : '⚠️'} {docLabel}
                    </div>
                    <span className="return-rejection-date">
                      {(rej.createdAt || rej.CreatedAt) ? `Returned on: ${formatDate(rej.createdAt || rej.CreatedAt)}` : ''}
                    </span>
                  </div>

                  <div className="return-rejection-remarks-box">
                    <div className="return-rejection-remarks-label">Back Office Rejection Remarks</div>
                    <p className="return-rejection-remarks-text">{(rej.rejectionRemarks || rej.RejectionRemarks) || 'Document rejected. Please provide a clear updated copy.'}</p>
                  </div>

                  <ReturnedDocumentDetails rejection={rej} fallbackLabel={docLabel} />

                  {!isResubmitted ? (
                    <div className="return-upload-section">
                      <label className="return-upload-label" htmlFor={`return-file-input-${rejId}`}>
                        {isAgentDocument
                          ? 'Select Corrected Document (PDF, JPG, JPEG, PNG) — changes it for this application only:'
                          : isCustomerFlow
                            ? 'Select Corrected Document (PDF, JPG, JPEG, PNG) — saved as a new file:'
                            : 'Select Document to Change (PDF, JPEG, PNG, ZIP):'}
                      </label>
                      <input
                        id={`return-file-input-${rejId}`}
                        type="file"
                        className="return-file-input"
                        accept={isCustomerFlow ? '.pdf,.jpg,.jpeg,.png' : 'image/*,application/pdf,.zip'}
                        onChange={(e) => {
                          const f = e.target.files?.[0] || null;
                          setSelectedFiles((prev) => ({ ...prev, [rejId]: f }));
                          if (rejectionFeedback[rejId]) {
                            setRejectionFeedback((prev) => ({ ...prev, [rejId]: null }));
                          }
                        }}
                      />

                      <div className="return-card-actions">
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={!selectedFiles[rejId] || isSubmitting || agentReplacementBlocked}
                          onClick={() => handleResubmitDocument(rej)}
                        >
                          {isSubmitting ? 'Resubmitting...' : 'Upload & Resubmit to Back Office'}
                        </Button>
                      </div>
                      {agentReplacementBlocked && !returnEditState.loading && (
                        <div className="return-modal-feedback is-error">
                          {returnEditState.documentsReason || 'Changing this document is not permitted for this application.'}
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ fontSize: '13px', color: '#166534', fontWeight: 600, display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span>✓ Successfully Resubmitted — Awaiting Back Office verification</span>
                    </div>
                  )}

                  {feedback && (
                    <div className={`return-modal-feedback ${feedback.type === 'error' ? 'is-error' : 'is-success'}`}>
                      {feedback.message}
                    </div>
                  )}
                </div>
              );
            })}

            {(!selectedReturnApp.rejections || selectedReturnApp.rejections.length === 0) && (
              <div style={{ padding: '20px', textAlign: 'center', color: '#64748b' }}>
                No active document rejection records found for this application.
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}
