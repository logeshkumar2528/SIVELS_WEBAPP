import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import { handleSessionExpired } from '../../../../../Core/src/auth/authEvents';
import { useState, useMemo, useEffect, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { FileText, Eye, Pencil, Calendar } from 'lucide-react';
import iconMap from '../../config/iconMap';
import DataTable from '../../components/DataTable/DataTable';
import StatusBadge from '../../components/StatusBadge/StatusBadge';
import ErrorPopup from '../../components/ErrorPopup/ErrorPopup';
import Button from '../../components/Button/Button';
import Pagination from '../../components/Pagination/Pagination';
import Select from '../../components/Select/Select';
import Modal from '../../components/Modal/Modal';
import { ROUTES, buildFieldVerificationRoute } from '../../config/routeConfig';
import { formatDate, matchesListingDateCriteria } from '../../utils/dateHelper';
import {
  buildAllowedAgentIdSet,
  filterAgentsForRm,
  getCurrentRMContext,
  resolveApiArray,
} from '../../utils/rmContext';
import { resolveApplicationOwnership } from '../../utils/ownershipHelper';
import { fetchRmSharedJson } from '../../services/rmSharedDataService';
import { clearLockForcedView } from '../../utils/lockForcedView';
import rmCustomerService from '../../services/rmCustomerService';
import './NewApplications.css';
import { buildApplicationDisplayId } from '../applicationWizard/flowUtils';
import { resolveDocumentTypeId, validateApplicantDocumentFile } from '../../../../../Core/src/utils/documentTypeHelper';
import { resolveVerificationIdByCodeOrName } from '../../../../../Core/src/utils/verificationHelper';
import {
  isCustomerFlowRejection,
  resubmitRejection,
  uploadCorrectionForRejection,
} from '../../../../../Core/src/services/customerDocumentService';
import { readApiError } from '../../../../../Core/src/utils/documentFileActions';
import { extractApiErrorMessage } from '../../../../../Core/src/utils/apiErrorHandler';
import { extractWorkflowStatus } from '../../../../../Core/src/utils/applicationWorkflowStatus';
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

const API_BASE = API_BASE_URL;

const normalizeMobile = (value) => String(value || '').replace(/\D/g, '');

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
    rejections: rejections || [],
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
  const [isLoading, setIsLoading] = useState(false);
  const [errorPopup, setErrorPopup] = useState('');
  const pageSizeOptions = [7, 10, 15, 20];

  // Returned Application Review & Correction Modal state
  const [selectedReturnApp, setSelectedReturnApp] = useState(null);
  const [selectedFiles, setSelectedFiles] = useState({});
  const [isSubmittingRejection, setIsSubmittingRejection] = useState({});
  const [rejectionFeedback, setRejectionFeedback] = useState({});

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

  const loadApplications = useCallback(async () => {
    const rmContext = getCurrentRMContext();

    if (!rmContext.rmId) {
      setApplications([]);
      setErrorPopup('No RM context found in session. Please sign in again.');
      return;
    }

    setIsLoading(true);

    try {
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

      setApplications(mapped);
      setSelectedProductByApp({});
      setSelectedReturnApp((prev) => {
        if (!prev) return null;
        const fresh = mapped.find(
          (a) => String(a.id) === String(prev.id) || (a.agentCustomerId && String(a.agentCustomerId) === String(prev.agentCustomerId))
        );
        return fresh || prev;
      });

      // Fetch Back Office Step Verification records ONLY for Logged to HO applications
      const loggedToHoApps = mapped.filter((a) => isRmDownstreamStatus(a.workflowStatus));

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
        setVerificationStatusByApp(verifMap);
      } else {
        setVerificationStatusByApp({});
      }
    } catch (error) {
      console.error('Failed to fetch applications or rejections:', error);
      setApplications([]);
      setVerificationStatusByApp({});
      setErrorPopup('Unable to load live applications for this RM. Please try again.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadApplications();
  }, [loadApplications]);

  // New customer document flow: the corrected file is uploaded as a new AgentCustomerDocument or
  // CustomerDocumentProof, then the rejection is resubmitted. Original files are never overwritten.
  const handleResubmitCustomerFlowDocument = async (rejection) => {
    const rejId = rejection.backOfficeDocumentRejectionId ?? rejection.BackOfficeDocumentRejectionId ?? rejection.id;
    const file = selectedFiles[rejId];
    const setFeedback = (type, message) => setRejectionFeedback((prev) => ({ ...prev, [rejId]: { type, message } }));

    if (!file) {
      setFeedback('error', 'Please select a replacement document file before resubmitting.');
      return;
    }
    const valRes = validateApplicantDocumentFile(file);
    if (!valRes.valid) {
      setFeedback('error', valRes.error);
      return;
    }
    const rmId = getCurrentRMContext().rmId;
    if (!rmId) {
      setFeedback('error', 'No RM context found in session. Please sign in again.');
      return;
    }

    setIsSubmittingRejection((prev) => ({ ...prev, [rejId]: true }));
    setRejectionFeedback((prev) => ({ ...prev, [rejId]: null }));
    try {
      await uploadCorrectionForRejection(rejection, file, {
        agentCustomerId: selectedReturnApp?.agentCustomerId,
        createdBy: rmId,
      });
      await resubmitRejection(rejId, rmId);
      setFeedback('success', 'Corrected document uploaded as a new file and resubmitted to Back Office.');
      setSelectedFiles((prev) => ({ ...prev, [rejId]: null }));
      await loadApplications();
    } catch (err) {
      console.error('Error during customer document resubmission:', err);
      setFeedback('error', await readApiError(err, 'Failed to resubmit document. Please try again.'));
    } finally {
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
        [rejId]: { type: 'error', message: 'Please select a replacement document file before resubmitting.' }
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
        selectedReturnApp?.ApplicationProductDetailsId ??
        selectedReturnApp?.id;

      const isCoApp =
        rawType.includes('CO_APPLICANT') ||
        rawType.includes('COAPPLICANT') ||
        rawType.startsWith('CO_') ||
        rawType.startsWith('CO-') ||
        (rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) > 0);

      const seq =
        (rawSeq !== undefined && rawSeq !== null && rawSeq !== '')
          ? Number(rawSeq)
          : (isCoApp ? 1 : 0);

      const appProdId = rawAppProdId;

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
        // Step 1: Resolve KYC Document ID from Direct Rejection field or Primary KYC Row fallback
        let kycId = (rawKycId !== undefined && rawKycId !== null && rawKycId !== '') ? Number(rawKycId) : null;
        if (!kycId && appProdId) {
          try {
            const kycRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/by-application/${appProdId}`, { headers });
            if (kycRes.ok) {
              const kycData = await kycRes.json();
              const kycArr = resolveApiArray(kycData);
              const matchedKyc = kycArr.find((k) => {
                if (!k || k.isActive === false || k.IsActive === false) return false;
                // Exclude applicant document tuples (financial records)
                if (k.documentStatus || k.DocumentStatus || k.originalFileName || k.OriginalFileName) return false;
                const kSeq = (k.applicantSequence !== undefined && k.applicantSequence !== null)
                  ? Number(k.applicantSequence)
                  : ((k.ApplicantSequence !== undefined && k.ApplicantSequence !== null) ? Number(k.ApplicantSequence) : 0);
                return kSeq === seq;
              });
              if (matchedKyc) {
                const foundKycId =
                  matchedKyc.applicationKYCDocumentId ??
                  matchedKyc.ApplicationKYCDocumentId ??
                  matchedKyc.kycDocumentId ??
                  matchedKyc.KYCDocumentId ??
                  matchedKyc.id ??
                  matchedKyc.Id;
                if (foundKycId !== undefined && foundKycId !== null && foundKycId !== '') {
                  kycId = Number(foundKycId);
                }
              }
            }
          } catch {}
        }

        if (!kycId) {
          throw new Error(`Application KYC Document ID could not be resolved for applicant sequence ${seq}. Please ensure KYC record exists before resubmitting.`);
        }

        if (isZipManual) {
          // Confirmed backend contract: Slot-level manual document replacement
          // PUT /api/ApplicationKYCDocuments/{kycDocumentId}/manual/{manualDocumentIndex} with multipart 'file'
          const rawManualIdx = rejection.manualDocumentIndex ?? rejection.ManualDocumentIndex;
          const manualDocumentIndex =
            rawManualIdx !== undefined && rawManualIdx !== null ? Number(rawManualIdx) : 0;

          if (isNaN(manualDocumentIndex) || manualDocumentIndex < 0) {
            throw new Error(`Invalid manual document slot index: ${rawManualIdx}. Resubmission blocked.`);
          }

          const formData = new FormData();
          formData.append('file', file);

          const uploadUrl = `${API_BASE}/ApplicationKYCDocuments/${kycId}/manual/${manualDocumentIndex}`;
          let uploadRes = await apiFetch(uploadUrl, {
            method: 'PUT',
            headers,
            body: formData,
          });

          if (!uploadRes.ok) {
            const errTxt = await uploadRes.text().catch(() => '');
            throw new Error(`Failed to upload replacement manual document slot ${manualDocumentIndex + 1} (${uploadRes.status}): ${errTxt}`);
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
          let uploadRes = await apiFetch(uploadUrl, {
            method: 'POST',
            headers,
            body: formData,
          });

          if (!uploadRes.ok && uploadRes.status === 405) {
            uploadRes = await apiFetch(uploadUrl, {
              method: 'PUT',
              headers,
              body: formData,
            });
          }

          if (!uploadRes.ok) {
            const errTxt = await uploadRes.text().catch(() => '');
            throw new Error(`Failed to upload replacement identity document (${uploadRes.status}): ${errTxt}`);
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
        let tupleExists = false;
        try {
          const checkRes = await apiFetch(
            `${API_BASE}/ApplicationKYCDocuments/applicant-document?applicationProductDetailsId=${appProdId}&applicantSequence=${seq}&documentTypeId=${docTypeId}`,
            { headers }
          );
          if (checkRes.ok) {
            const checkData = await checkRes.json().catch(() => null);
            if (checkData) tupleExists = true;
          }
        } catch {
          tupleExists = false;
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

        if (tupleExists) {
          uploadRes = await apiFetch(uploadUrl, {
            method: 'PUT',
            headers,
            body: formData,
          });

          // Fallback to POST only if 404 or "No active document was found"
          if (!uploadRes.ok) {
            const errTxt = await uploadRes.text().catch(() => '');
            if (uploadRes.status === 404 || errTxt.includes('No active document was found') || uploadRes.status === 405) {
              uploadRes = await apiFetch(uploadUrl, {
                method: 'POST',
                headers,
                body: formData,
              });
            } else {
              throw new Error(`Failed to update replacement document (${uploadRes.status}): ${errTxt}`);
            }
          }
        } else {
          uploadRes = await apiFetch(uploadUrl, {
            method: 'POST',
            headers,
            body: formData,
          });
        }

        if (!uploadRes.ok) {
          const errTxt = await uploadRes.text().catch(() => '');
          throw new Error(`Failed to upload replacement document (${uploadRes.status}): ${errTxt}`);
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
    // Only BO verification pending / legacy status 2 can ever be edited.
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

    return true;
  }, [verificationStatusByApp]);

  const handleVerifyNow = async (row, selectedProductId = '') => {
    const applicationId = row.agentCustomerId || row.id;
    const applicationProductDetailsId = selectedProductId || row.applicationProductDetailsId;
    const verificationAction = getRmVerificationAction(row.workflowStatus || row);
    const applicationDetailsRoute = ROUTES.APPLICATION_DETAILS.replace(':applicationId', applicationId);

    const hasValidApplicationId = /^\d+$/.test(String(applicationId ?? '').trim()) && Number(applicationId) > 0;
    const hasValidApplicationProductId = /^\d+$/.test(String(applicationProductDetailsId ?? '').trim()) && Number(applicationProductDetailsId) > 0;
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
                  onClick={() => {
                    navigate(ROUTES.APPLICATION_DETAILS.replace(':applicationId', applicationId));
                  }}
                >
                  Correct Application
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
                  onClick={() => {
                    navigate(ROUTES.APPLICATION_DETAILS.replace(':applicationId', applicationId));
                  }}
                >
                  Correct Application
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  title="Review & Replace Rejected Documents"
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
                  navigate(`${ROUTES.APPLICATION_DETAILS.replace(':applicationId', applicationId)}?mode=view`);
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
                  onClick={() => navigate(ROUTES.APPLICATION_DETAILS.replace(':applicationId', applicationId))}
                >
                  <Pencil size={16} />
                </Button>
              )}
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
            <label className="filter-unified-date-box">
              <Calendar size={14} className="filter-date-icon" />
              <span className="filter-date-prefix">From Date:</span>
              <input
                type="date"
                className="filter-date-input"
                value={fromDate}
                max={toDate || undefined}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="From Date"
              />
            </label>

            <label className="filter-unified-date-box">
              <Calendar size={14} className="filter-date-icon" />
              <span className="filter-date-prefix">To Date:</span>
              <input
                type="date"
                className="filter-date-input"
                value={toDate}
                min={fromDate || undefined}
                onChange={(e) => {
                  setToDate(e.target.value);
                  setCurrentPage(1);
                }}
                aria-label="To Date"
              />
            </label>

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
          <DataTable columns={columns} data={paginatedData} rowKeyField="id" className="rm-new-applications-table" />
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
                  navigate(ROUTES.APPLICATION_DETAILS.replace(':applicationId', appId));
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
                        {isCustomerFlow
                          ? 'Select Corrected Document (PDF, JPG, JPEG, PNG) — saved as a new file:'
                          : 'Select Replacement Document (PDF, JPEG, PNG, ZIP):'}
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
                          disabled={!selectedFiles[rejId] || isSubmitting}
                          onClick={() => handleResubmitDocument(rej)}
                        >
                          {isSubmitting ? 'Resubmitting...' : 'Upload & Resubmit to Back Office'}
                        </Button>
                      </div>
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
