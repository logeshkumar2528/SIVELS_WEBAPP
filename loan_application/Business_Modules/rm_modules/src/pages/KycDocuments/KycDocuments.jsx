import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import { APPLICATION_LOCKED_CODE } from '../../../../../Core/src/auth/authEvents';
import { needsAuthedFetch } from '../../../../../Core/src/auth/useAuthedObjectUrl';
import { invalidateApplicationDocumentHistory } from '../../../../../Core/src/services/applicationDocumentHistoryService';
import {
  applicationAgentDocumentsPath,
  findCurrentAgentDocument,
  isReplacementOutcomeUncertain,
  isStaleAgentDocumentConflict,
  normalizeAgentCustomerDocument,
  readApplicationAgentDocuments,
  replaceAgentCustomerDocument,
} from '../../../../../Core/src/services/customerDocumentService';
import { useEffect, useMemo, useState, useRef, useCallback } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  FileText,
  UserCheck,
  Image as ImageIcon,
  X,
  Eye,
  ExternalLink,
  Download,
  AlertCircle,
  RefreshCw,
  Trash2,
  FolderOpen,
  FolderArchive,
  Clock,
  FileCheck
} from 'lucide-react';
import iconMap from '../../config/iconMap';
import Button from '../../components/Button/Button';
import Modal from '../../components/Modal/Modal';
import Select from '../../components/Select/Select';
import { ROUTES } from '../../config/routeConfig';
import { APPLICATION_WIZARD_STEPS } from '../../config/applicationWizard';
import {
  useApplicationDraftStore,
  useApplicationEditState,
  isDocumentReplacementAllowed,
  isApplicationEditAllowed,
  getApplicationEditDeniedMessage,
  invalidateApplicationEditState,
  revalidateApplicationEditState,
} from '../../state/ApplicationDraftContext';
import { useApplicationWizard } from '../../state/ApplicationWizardContext';
import WizardSectionLayout from '../../components/WizardSectionLayout/WizardSectionLayout';
import {
  buildSectionUpdate,
  createArray,
  getApplicantCount,
  getSectionState,
  invalidateApplicationAgentDocuments,
  resolveApplicantName,
} from '../applicationWizard/flowUtils';
import ErrorPopup from '../../components/ErrorPopup/ErrorPopup';
import { parseApiErrorBody } from '../../utils/formatUserFacingError';
import { resolveDocumentTypeId, getDocumentApplicability, validateApplicantDocumentFile } from '../../../../../Core/src/utils/documentTypeHelper';
import { resolveVerificationIdByCodeOrName } from '../../../../../Core/src/utils/verificationHelper';
import { getCurrentRMContext } from '../../utils/rmContext';
import rmCustomerService from '../../services/rmCustomerService';
import { replaceManualDocument, documentPaths, uploadResponsePaths, overlayPendingManualDocument, syncManualDocuments, isApplicantDocumentTuple, isExactApplicantDocumentTuple, persistManualUploads, KYC_CATEGORIES, storedCategoryDocuments, updateApplicantSlot, clearUploadedSlot, slotReference, persistIdentitySlot, overlayPendingDocuments, documentHistoryKey } from './kycDocumentState';
import CustomerProofModal from './CustomerProofModal';
import GuarantorSection from './GuarantorSection';
import './KycDocuments.css';

const API_BASE = API_BASE_URL;

export const CANONICAL_CATEGORY_META = {
  PROFILE: { order: 1, name: 'Profile Image', defaultExt: 'jpg', isPdf: false },
  AADHAAR: { order: 2, name: 'Aadhaar Document', defaultExt: 'pdf', isPdf: true },
  PAN: { order: 3, name: 'PAN Card', defaultExt: 'pdf', isPdf: true },
  SALARY_SLIP: { order: 4, name: 'Salary Slip / Income Sheet', defaultExt: 'pdf', isPdf: true },
  BANK_STATEMENT: { order: 5, name: 'Bank Statement', defaultExt: 'pdf', isPdf: true },
  MANUAL: { order: 6, name: 'Manual Document (ZIP/Images)', defaultExt: 'zip', isPdf: false },
};

export function normalizeToCanonicalCategory(typeStr) {
  if (!typeStr) return 'UNKNOWN';
  const s = String(typeStr).toUpperCase().trim();
  const clean = s
    .replace(/^CO_?APPLICANT(_\d+)?_/i, '')
    .replace(/^APPLICANT_/i, '')
    .replace(/_OLD$/i, '');
  if (clean.includes('PROFILE') || clean.includes('PHOTO') || clean === 'IMAGE') return 'PROFILE';
  if (clean.includes('AADHAAR') || clean.includes('AADHAR') || clean.includes('ADHAAR') || clean.includes('UID')) return 'AADHAAR';
  if (clean.includes('PAN')) return 'PAN';
  if (clean.includes('SALARY') || clean.includes('INCOME') || clean.includes('PAYSLIP')) return 'SALARY_SLIP';
  if (clean.includes('BANK') || clean.includes('STATEMENT') || clean.includes('PASSBOOK')) return 'BANK_STATEMENT';
  if (clean.includes('ZIP') || clean.includes('ARCHIVE') || clean.includes('MANUAL')) return 'MANUAL';
  return clean;
}

// Only the backend's APPLICATION_LOCKED code marks a lock; other 409s keep their own handling.
// apiFetch has already shown the server message and invalidated the edit-state for it.
async function isApplicationLockedResponse(response) {
  if (!response || response.status !== 409) return false;
  const body = await response.clone().json().catch(() => null);
  return body?.code === APPLICATION_LOCKED_CODE;
}

function isApplicationLockedAxiosError(error) {
  return error?.response?.status === 409 && error?.response?.data?.code === APPLICATION_LOCKED_CODE;
}

const EMPTY_MODAL_REPLACE = { docId: null, file: null, fileInvalid: false, error: '', notice: '', busy: false, blockedDocIds: [] };

// "Uploaded Documents" storage sources that have a confirmed in-place replacement endpoint.
const MODAL_REPLACEABLE_SOURCES = new Set([
  'AGENT_CUSTOMER_DOCUMENT',
  'APPLICATION_KYC_IDENTITY',
  'APPLICATION_KYC_FINANCIAL',
  'APPLICATION_KYC_MANUAL',
]);

const IDENTITY_REPLACE_ROUTES = {
  PROFILE: { key: 'profile', route: 'profile-image', field: 'profileImagePath' },
  AADHAAR: { key: 'aadhaar', route: 'aadhar', field: 'aadharDocumentPath' },
  PAN: { key: 'pan', route: 'pan', field: 'panCardPath' },
};

function fullAadhaarFromValue(value = '') {
  const digits = String(value).replace(/[^\d]/g, '');
  return digits.length === 12 ? digits : '';
}

// Aadhaar details responses have appeared both as a direct object and wrapped
// in data/value properties. Keep the UI independent of that transport shape
// and support the API's PascalCase response as well.
function readAadhaarShareCode(value) {
  const candidates = [
    value,
    value?.data,
    value?.Data,
    value?.value,
    value?.Value,
    value?.result,
    value?.Result,
    value?.details,
    value?.Details,
    value?.aadhaarKycDetails,
    value?.AadhaarKycDetails,
  ];

  for (const candidate of candidates) {
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) continue;
    const shareCode =
      candidate.shareCode ??
      candidate.ShareCode ??
      candidate.share_code;
    if (shareCode !== undefined && shareCode !== null && String(shareCode).trim()) {
      return String(shareCode);
    }
  }

  return '';
}

function formatFileSize(bytes) {
  if (!bytes || isNaN(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(1)} GB`;
}

const PROFILE_IMAGE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png']);

/**
 * The profile-image API accepts only JPG/JPEG/PNG. Agent documents can arrive
 * without an extension or as WebP, so normalize the browser File before it is
 * sent to ApplicationKYCDocuments/{id}/profile-image.
 */
async function normalizeProfileImageFile(file) {
  if (!file) throw new Error('No profile image file selected.');

  const originalName = String(file.name || 'profile-image').trim();
  const originalExt = originalName.split('.').pop()?.toLowerCase() || '';
  const inputMime = String(file.type || '').toLowerCase();
  const inferredMime = inputMime || (
    originalExt === 'png' ? 'image/png' :
      (originalExt === 'jpg' || originalExt === 'jpeg' || originalExt === 'jfif' ? 'image/jpeg' : '')
  );

  // Convert WebP to PNG because the backend deliberately does not accept WebP.
  if (inferredMime === 'image/webp' || originalExt === 'webp') {
    if (typeof createImageBitmap !== 'function') {
      throw new Error('This browser cannot convert WebP profile images. Please select a JPG, JPEG, or PNG image.');
    }
    const bitmap = await createImageBitmap(file);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      context.drawImage(bitmap, 0, 0);
      const pngBlob = await new Promise((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not convert the profile image to PNG.'))), 'image/png');
      });
      const baseName = originalName.replace(/\.[^.]+$/, '') || 'profile-image';
      return new File([pngBlob], `${baseName}.png`, { type: 'image/png' });
    } finally {
      bitmap.close?.();
    }
  }

  if (!PROFILE_IMAGE_MIMES.has(inferredMime)) {
    throw new Error('Invalid profile image type. Please select a JPG, JPEG, or PNG image.');
  }

  const normalizedMime = inferredMime === 'image/jpg' ? 'image/jpeg' : inferredMime;
  const normalizedExt = normalizedMime === 'image/png' ? 'png' : 'jpg';
  const hasAllowedExtension = /\.(jpg|jpeg|png)$/i.test(originalName);
  if (hasAllowedExtension && file.type === normalizedMime) return file;

  const baseName = originalName.replace(/\.[^.]+$/, '') || 'profile-image';
  return new File([file], `${baseName}.${normalizedExt}`, { type: normalizedMime });
}

function getFileIcon(fileName = '') {
  const ext = String(fileName).split('.').pop()?.toLowerCase();
  if (ext === 'zip' || ext === 'rar' || ext === '7z' || ext === 'tar' || ext === 'gz') {
    return <FolderOpen size={16} color="#d97706" />;
  }
  if (ext === 'jpg' || ext === 'jpeg' || ext === 'png' || ext === 'webp' || ext === 'gif') {
    return <ImageIcon size={16} color="#2563eb" />;
  }
  return <FileText size={16} color="#0F7A4C" />;
}

function formatUploadDate(dateStr) {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return String(dateStr);
    return d.toLocaleDateString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return String(dateStr);
  }
}

function buildKycState(appData) {
  const saved = getSectionState(appData, 'kycDocuments', {});
  const count = getApplicantCount(appData);
  const savedCoApplicants = Array.isArray(saved.coApplicants) ? saved.coApplicants : [];

  const parseNumDocs = (val, docPath, files) => {
    if (val !== undefined && val !== null && val !== '') {
      const n = Number(val);
      if (!isNaN(n) && n >= 0) return n;
    }
    const pathsCount = documentPaths(docPath).length;
    if (pathsCount > 0) return pathsCount;
    if (Array.isArray(files) && files.length > 0) return files.length;
    return 0;
  };

  const appDocPath = saved.applicant?.documentPath || null;
  const appNumDocs = parseNumDocs(
    saved.applicant?.numberOfDocuments ?? saved.applicant?.NumberOfDocuments,
    appDocPath,
    saved.applicant?.identityDocumentFiles
  );

  return {
    applicant: {
      // Main Applicant KYC id is deliberately NOT seeded from the saved draft.
      // It is resolved live from the backend by (applicationProductDetailsId,
      // applicantSequence = 0); a stale browser-held id must never target an upload.
      kycDocumentId: null,
      aadhaarLast4: saved.applicant?.aadhaarLast4 || fullAadhaarFromValue(appData.aadhaarNo),
      panCardNo: saved.applicant?.panCardNo || appData.panCardNo || appData.panNumber || '',
      identityDocumentType: saved.applicant?.identityDocumentType || '',
      numberOfDocuments: appNumDocs,
      identityDocumentCount: String(appNumDocs),
      identityDocumentFiles: Array.isArray(saved.applicant?.identityDocumentFiles)
        ? saved.applicant.identityDocumentFiles
        : documentPaths(appDocPath).map((s) => s.replace(/\\/g, '/').split('/').pop()),
      identityDocumentRawFiles: [],
      identityDocumentNo: saved.applicant?.identityDocumentNo || '',
      verificationStatus: saved.applicant?.verificationStatus || 'Pending',
      documentPath: appDocPath,
      aadharDocumentPath: saved.applicant?.aadharDocumentPath || saved.applicant?.AadharDocumentPath || null,
      panCardPath: saved.applicant?.panCardPath || saved.applicant?.PanCardPath || null,
      profileImagePath: saved.applicant?.profileImagePath || saved.applicant?.ProfileImagePath || null,
      manualDocuments: saved.applicant?.manualDocuments || '',
      fileSize: saved.applicant?.fileSize || null,
    },
    coApplicants: createArray(count, (index) => {
      const coSaved = savedCoApplicants[index] || {};
      const coDocPath = coSaved.documentPath || null;
      const coNumDocs = parseNumDocs(
        coSaved.numberOfDocuments ?? coSaved.NumberOfDocuments,
        coDocPath,
        coSaved.identityDocumentFiles
      );
      return {
        kycDocumentId: coSaved.kycDocumentId || coSaved.applicationKYCDocumentId || null,
        aadhaarLast4: coSaved.aadhaarLast4 || '',
        panCardNo: coSaved.panCardNo || '',
        identityDocumentType: coSaved.identityDocumentType || '',
        numberOfDocuments: coNumDocs,
        identityDocumentCount: String(coNumDocs),
        identityDocumentFiles: Array.isArray(coSaved.identityDocumentFiles)
          ? coSaved.identityDocumentFiles
          : documentPaths(coDocPath).map((s) => s.replace(/\\/g, '/').split('/').pop()),
        identityDocumentRawFiles: [],
        identityDocumentNo: coSaved.identityDocumentNo || '',
        verificationStatus: coSaved.verificationStatus || 'Pending',
        documentPath: coDocPath,
        aadharDocumentPath: coSaved.aadharDocumentPath || coSaved.AadharDocumentPath || null,
        panCardPath: coSaved.panCardPath || coSaved.PanCardPath || null,
        profileImagePath: coSaved.profileImagePath || coSaved.ProfileImagePath || null,
        manualDocuments: coSaved.manualDocuments || '',
        fileSize: coSaved.fileSize || null,
      };
    }),
  };
}

// The five Main Applicant slots mapped from AgentCustomerDocument records.
// Used to compare successive loads by real backend document id.
const AGENT_SOURCE_SLOTS = ['profile', 'aadhaar', 'pan', 'salarySlip', 'bankStatement'];

// Identity verifications that can carry supporting customer proofs.
const CUSTOMER_PROOF_VERIFICATION_TYPES = KYC_CATEGORIES
  .filter((category) => category.key === 'aadhaar' || category.key === 'pan')
  .map(({ code, name }) => ({ code, name }));

// Picks the verification type matching the card's selected identity document,
// falling back to the first type so the modal always opens with one selected.
function resolveCustomerProofVerification(identityDocumentType, documentTypeOptions = []) {
  const selected = documentTypeOptions.find((option) => String(option?.value) === String(identityDocumentType));
  const text = String(selected?.label ?? identityDocumentType ?? '').trim();
  const category = text ? normalizeToCanonicalCategory(text) : '';
  return CUSTOMER_PROOF_VERIFICATION_TYPES.find((type) => normalizeToCanonicalCategory(type.code) === category)
    || CUSTOMER_PROOF_VERIFICATION_TYPES[0];
}

function personName(person) {
  if (!person || typeof person !== 'object') return '';
  const parts = [
    person.firstName ?? person.FirstName,
    person.middleName ?? person.MiddleName,
    person.lastName ?? person.LastName,
  ].map((part) => String(part || '').trim()).filter(Boolean);
  return parts.join(' ') || String(person.fullName ?? person.FullName ?? '').trim();
}

// Canonical identity columns on an ApplicationKYCDocuments row, keyed by UI slot.
// PROFILE_IMAGE -> ProfileImagePath, AADHAAR -> AadharDocumentPath, PAN -> PanCardPath.
const IDENTITY_CANONICAL_FIELDS = {
  profile: ['profileImagePath', 'ProfileImagePath'],
  aadhaar: ['aadharDocumentPath', 'AadharDocumentPath'],
  pan: ['panCardPath', 'PanCardPath'],
};

/**
 * Reads the stored canonical path for one identity slot from a live KYC row.
 * Returns a trimmed non-empty string, or null when the backend has not persisted it.
 */
function readCanonicalIdentityPath(kycRow, key) {
  if (!kycRow) return null;
  const fields = IDENTITY_CANONICAL_FIELDS[key] || [];
  for (const field of fields) {
    const value = kycRow[field];
    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }
  }
  return null;
}

/**
 * Detects whether an ApplicationKYCDocuments record is an applicant-level document tuple
 * (e.g., Salary Slip, Bank Statement) rather than a primary applicant KYC row.
 * Financial tuples carry explicit tuple-specific fields (documentStatus, originalFileName,
 * contentType, fileSize) created via /applicant-document/upload.
 */
/**
 * Authoritative Storage Role Classifier for KYC Documents:
 *
 * 1. Primary KYC Row (isApplicantDocumentTuple(row) === false):
 *    - ProfileImagePath   -> 'PROFILE'
 *    - AadharDocumentPath  -> 'AADHAAR'
 *    - PanCardPath         -> 'PAN'
 *    - DocumentPath        -> 'MANUAL' (ZIP / Images)
 *    * Note: DocumentTypeId on a primary row is strictly metadata for the verification
 *      dropdown and must NEVER be used to classify DocumentPath or documents.
 *
 * 2. Financial Tuple Row (isApplicantDocumentTuple(row) === true):
 *    - DocumentTypeId dynamically matched against Salary Slip   -> 'SALARY_SLIP'
 *    - DocumentTypeId dynamically matched against Bank Statement -> 'BANK_STATEMENT'
 *
 * 3. Agent Customer Document / Other:
 *    - DocumentTypeId resolved dynamically against DocumentTypeMaster.
 */
function classifyKycStoredDocument(row, fieldName = null, documentTypeOptions = []) {
  if (!row) return 'UNKNOWN';

  // 1. Financial Tuple Row (created via /applicant-document/upload)
  if (isApplicantDocumentTuple(row)) {
    const typeId = Number(row.documentTypeId ?? row.DocumentTypeId);
    if (documentTypeOptions && documentTypeOptions.length > 0) {
      const salarySlipId = resolveDocumentTypeId(documentTypeOptions, 'Salary Slip');
      const bankStatementId = resolveDocumentTypeId(documentTypeOptions, 'Bank Statement');
      if (salarySlipId && typeId === salarySlipId) return 'SALARY_SLIP';
      if (bankStatementId && typeId === bankStatementId) return 'BANK_STATEMENT';
    }
    return 'FINANCIAL_DOCUMENT';
  }

  // 2. Primary KYC Row - strictly classified by field/storage role
  if (fieldName) {
    const normField = String(fieldName).toLowerCase();
    if (normField.includes('profile')) return 'PROFILE';
    if (normField.includes('aadhar') || normField.includes('aadhaar')) return 'AADHAAR';
    if (normField.includes('pan')) return 'PAN';
    if (normField.includes('document') || normField.includes('path')) return 'MANUAL';
  }

  return 'MANUAL';
}

function validateKyc(person) {
  const errors = {};

  const aadhaarClean = String(person?.aadhaarLast4 || '').replace(/\D/g, '');
  if (!aadhaarClean) {
    errors.aadhaarLast4 = 'Enter the 12-digit Aadhaar number';
  } else if (aadhaarClean.length !== 12) {
    errors.aadhaarLast4 = 'Aadhaar number must be exactly 12 digits';
  }

  const panClean = String(person?.panCardNo || '').trim();
  if (!panClean) {
    errors.panCardNo = 'PAN card number is required';
  } else if (!/^[A-Z0-9]{10}$/i.test(panClean)) {
    errors.panCardNo = 'PAN card number must be 10 characters';
  }

  if (!person?.identityDocumentType) {
    errors.identityDocumentType = 'Verification document type is required';
  }

  if (!person?.verificationStatus) {
    errors.verificationStatus = 'Verification status is required';
  }

  const numDocs = person?.numberOfDocuments !== undefined && person?.numberOfDocuments !== null
    ? Math.max(0, parseInt(person.numberOfDocuments, 10) || 0)
    : 0;

  const persistedPaths = documentPaths(person?.documentPath);
  const rawFiles = Array.isArray(person?.identityDocumentRawFiles) ? person.identityDocumentRawFiles : [];

  if (numDocs < persistedPaths.length) {
    errors.numberOfDocuments = `Number of documents cannot be less than the ${persistedPaths.length} document${persistedPaths.length > 1 ? 's' : ''} already uploaded.`;
  }

  if (person?.identityDocumentType && numDocs > 0) {
    let occupiedCount = 0;
    for (let i = 0; i < numDocs; i++) {
      const hasStaged = rawFiles[i] && typeof File !== 'undefined' && rawFiles[i] instanceof File;
      const hasPersisted = Boolean(persistedPaths[i]);
      if (hasStaged || hasPersisted) {
        occupiedCount++;
      }
    }

    if (occupiedCount < numDocs) {
      errors.manualDocuments = `Please upload all ${numDocs} manual ${numDocs === 1 ? 'document' : 'documents'}.`;
      errors.identityDocumentFiles = errors.manualDocuments;
    }
  }

  return errors;
}

/**
 * Shared helper to normalize BackOfficeDocumentRejection records across
 * camelCase and PascalCase backend responses.
 */
function normalizeRejectionRecord(r) {
  if (!r) return null;
  const seq = Number(
    r.applicantSequence ??
    r.ApplicantSequence ??
    (String(r.rejectedDocumentType || r.RejectedDocumentType || '').match(/CO_?APPLICANT_?(\d+)/i)?.[1] || 0)
  );
  const kycId = Number(
    r.kycDocumentId ??
    r.KYCDocumentId ??
    r.applicationKYCDocumentId ??
    r.ApplicationKYCDocumentId ??
    0
  );
  const rejectedType = String(
    r.rejectedDocumentType ??
    r.RejectedDocumentType ??
    ''
  ).toUpperCase().trim();
  const originalPath =
    r.originalDocumentPath ??
    r.OriginalDocumentPath ??
    null;
  const currentPath =
    r.currentDocumentPath ??
    r.CurrentDocumentPath ??
    null;
  const rejectionId = Number(
    r.backOfficeDocumentRejectionId ??
    r.BackOfficeDocumentRejectionId ??
    r.id ??
    0
  );
  const status = String(r.status ?? r.Status ?? '').trim();
  const rejectionRemarks = r.rejectionRemarks ?? r.RejectionRemarks ?? '';
  const createdAt =
    r.resubmittedAt ??
    r.ResubmittedAt ??
    r.verifiedAt ??
    r.VerifiedAt ??
    r.rejectedAt ??
    r.RejectedAt ??
    r.createdAt ??
    r.CreatedAt ??
    null;

  return {
    ...r,
    applicantSequence: seq,
    kycDocumentId: kycId,
    rejectedDocumentType: rejectedType,
    originalDocumentPath: originalPath,
    currentDocumentPath: currentPath,
    backOfficeDocumentRejectionId: rejectionId,
    status,
    rejectionRemarks,
    createdAt,
  };
}

function KycCard({
  title,
  person,
  onChange,
  errors,
  onViewDocuments,
  onOpenCustomerProof,
  isCoApplicant,
  documentTypeOptions = [],
  verificationOptions = [],
  isLoadingMasters = false,
  coApplicantDocs,
  coApplicantPersistedDocs,
  onCoApplicantDocChange,
  onCoApplicantDocRemove,
  applicantDocs,
  applicantPersistedDocs,
  agentSourceDocs,
  onApplicantDocChange,
  onApplicantDocRemove,
  onViewLocalFile,
  onViewPersistedDoc,
  onViewAgentDoc,
  onReplacePersistedSlot,
  employmentTypeDocMappings = [],
  coApplicantEmploymentTypeId = null,
  isReadOnly = false,
  isDocumentReadOnly = false,
  applicantSequence = 0,
  canReplaceDocument = () => false,
  onEnsureKycRecordId,
}) {
  const [otpStep, setOtpStep] = useState(person.verificationStatus === 'Verified' ? 'verified' : 'idle');
  const [otpValue, setOtpValue] = useState('');
  const [fileSizeError, setFileSizeError] = useState('');
  const [countError, setCountError] = useState('');
  const [replacingSlot, setReplacingSlot] = useState(null);
  const [slotError, setSlotError] = useState({});
  const fileInputRefs = useRef([]);

  useEffect(() => {
    if (person.verificationStatus !== 'Verified' && otpStep === 'verified') {
      setOtpStep('idle');
    } else if (person.verificationStatus === 'Verified' && otpStep !== 'verified') {
      setOtpStep('verified');
    }
  }, [person.verificationStatus, otpStep]);

  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpMessage, setOtpMessage] = useState(null);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  const apiErrorMessage = (err, fallback) => {
    const data = err?.response?.data;
    if (data?.errors && typeof data.errors === 'object') {
      const first = Object.values(data.errors).flat()[0];
      if (first) return String(first);
    }
    return data?.message || data?.Message || err?.message || fallback;
  };

  const handleSendOtp = async () => {
    if (aadhaarNumber.length !== 12 || otpBusy) return;
    setOtpBusy(true);
    setOtpMessage(null);
    try {
      const kycId = await onEnsureKycRecordId();
      const res = await rmCustomerService.initiateAadhaarOtp(kycId, aadhaarNumber);
      const success = res?.success ?? res?.Success;
      const message = res?.message ?? res?.Message;
      const wait = Number(res?.resendAfterSeconds ?? res?.ResendAfterSeconds) || 0;
      if (!success) {
        if (wait > 0) setResendIn(wait);
        setOtpMessage({ type: 'error', text: message || 'Could not send the Aadhaar OTP.' });
        return;
      }
      setOtpStep('otp_sent');
      setOtpValue('');
      setResendIn(wait || 60);
      setOtpMessage({ type: 'success', text: message || 'OTP sent to the Aadhaar-linked mobile number.' });
    } catch (err) {
      setOtpMessage({ type: 'error', text: apiErrorMessage(err, 'Could not send the Aadhaar OTP.') });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (otpValue.length !== 6 || otpBusy) return;
    setOtpBusy(true);
    setOtpMessage(null);
    try {
      const kycId = await onEnsureKycRecordId();
      const res = await rmCustomerService.verifyAadhaarOtp(kycId, otpValue);
      const success = res?.success ?? res?.Success;
      const message = res?.message ?? res?.Message;
      if (!success) {
        setOtpMessage({ type: 'error', text: message || 'Aadhaar OTP verification failed.' });
        return;
      }
      const fullName = res?.fullName ?? res?.FullName;
      onChange('aadhaarLast4', (current) => ({ ...current, aadhaarLast4: aadhaarNumber || current.aadhaarLast4, verificationStatus: 'Verified' }));
      setOtpStep('verified');
      setOtpValue('');
      setAadhaarNumber('');
      setOtpMessage({ type: 'success', text: fullName ? `Aadhaar verified for ${fullName}.` : (message || 'Aadhaar verified successfully.') });
    } catch (err) {
      setOtpMessage({ type: 'error', text: apiErrorMessage(err, 'Aadhaar OTP verification failed.') });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleChangeAadhaar = () => {
    setOtpStep('idle');
    setOtpValue('');
    setOtpMessage(null);
  };

  const isAadhaarComplete = aadhaarNumber.length === 12;

  const selectedDocumentRawFiles = Array.isArray(person.identityDocumentRawFiles) ? person.identityDocumentRawFiles : [];

  const persistedFiles = useMemo(() => {
    const list = [];

    if (person.documentPath) {
      const rawPaths = documentPaths(person.documentPath);
      rawPaths.forEach((path, i) => {
        const cleanName = path.split('/').pop() || path.split('\\').pop() || `Document ${i + 1}`;
        list.push({
          path,
          fileName: cleanName,
          size: person.fileSize || null,
          isPersisted: true,
        });
      });
    }

    return list;
  }, [person.documentPath, person.fileSize]);

  const numberOfDocs = person?.numberOfDocuments !== undefined && person?.numberOfDocuments !== null
    ? Math.max(0, parseInt(person.numberOfDocuments, 10) || 0)
    : 0;

  const handleNumberOfDocumentsChange = (newVal) => {
    const rawCount = newVal === '' ? 0 : parseInt(newVal, 10);
    if (isNaN(rawCount)) return;
    const count = Math.max(0, rawCount);
    const persistedCount = persistedFiles.length;
    if (count < persistedCount) {
      setCountError(`Number of documents cannot be less than the ${persistedCount} document${persistedCount > 1 ? 's' : ''} already uploaded.`);
      return;
    }
    setCountError('');
    onChange('numberOfDocuments', (current) => {
      const rawFiles = Array.isArray(current.identityDocumentRawFiles) ? [...current.identityDocumentRawFiles] : [];
      const resizedRaw = rawFiles.slice(0, count);
      return {
        ...current,
        numberOfDocuments: count,
        identityDocumentCount: String(count),
        identityDocumentRawFiles: resizedRaw,
      };
    });
  };

  const handleDownloadPersisted = async (fileObj) => {
    if (!fileObj || !fileObj.path) return;
    const path = fileObj.path;
    const fileName = fileObj.fileName || path.split('/').pop() || path.split('\\').pop() || 'document.zip';

    let downloadUrl = path;
    if (!downloadUrl.startsWith('http://') && !downloadUrl.startsWith('https://')) {
      const cleanPath = path.replace(/\\/g, '/').replace(/^\/+/, '');
      downloadUrl = `${API_BASE}/ApplicationKYCDocuments/download?path=${encodeURIComponent(cleanPath)}`;
    }

    try {
      const token = getAccessToken();
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await apiFetch(downloadUrl, { headers });
      if (res.ok) {
        const blob = await res.blob();
        const blobUrl = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        return;
      }
    } catch (err) {
      console.warn('Direct fetch download failed, fallback to direct window open:', err);
    }

    if (!needsAuthedFetch(downloadUrl)) window.open(downloadUrl, '_blank');
  };

  const handleDocumentTypeChange = (value) => {
    onChange('identityDocumentType', value);
  };

  const canEditManualSlot = (slotIdx) => !isDocumentReadOnly && canReplaceDocument({
    kycDocumentId: person?.kycDocumentId,
    applicantSequence,
    manualDocumentIndex: slotIdx,
    rejectedDocumentType: 'MANUAL',
  });

  const handleSlotFileChange = async (slotIdx, event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!canEditManualSlot(slotIdx)) {
      event.target.value = '';
      setSlotError((prev) => ({ ...prev, [slotIdx]: 'This manual document cannot be uploaded or replaced for the selected application.' }));
      return;
    }

    if (file.size > 150 * 1024 * 1024) {
      setFileSizeError(`File "${file.name}" exceeds the 150 MB limit`);
      event.target.value = '';
      return;
    }
    setFileSizeError('');
    setSlotError((prev) => ({ ...prev, [slotIdx]: null }));

    const isPersistedSlot = Boolean(persistedFiles[slotIdx]);
    if (isPersistedSlot && person?.kycDocumentId && onReplacePersistedSlot) {
      setReplacingSlot(slotIdx);
      try {
        await onReplacePersistedSlot(slotIdx, file);
      } catch (err) {
        // A locked application was already reported by the central 409 handler.
        if (!err?.applicationLocked) {
          setSlotError((prev) => ({ ...prev, [slotIdx]: err.message || 'Failed to replace file.' }));
        }
      } finally {
        setReplacingSlot(null);
      }
    } else {
      onChange('identityDocumentRawFiles', (current) => {
        const rawFiles = Array.isArray(current.identityDocumentRawFiles) ? [...current.identityDocumentRawFiles] : [];
        rawFiles[slotIdx] = file;
        return {
          ...current,
          identityDocumentRawFiles: rawFiles,
        };
      });
    }

    event.target.value = '';
  };

  const handleRemoveStagedSlotFile = (slotIdx) => {
    onChange('identityDocumentRawFiles', (current) => {
      const rawFiles = Array.isArray(current.identityDocumentRawFiles) ? [...current.identityDocumentRawFiles] : [];
      rawFiles[slotIdx] = null;
      return {
        ...current,
        identityDocumentRawFiles: rawFiles,
      };
    });
  };

  return (
    <div className="aw-mini-card">
      <div className="aw-mini-card__header">
        <div>
          <div className="aw-mini-card__title">{title}</div>
          <div className="aw-mini-card__subtitle">Aadhaar, PAN and identity document details</div>
        </div>
        <span
          className={`aw-status-pill ${
            person.verificationStatus === 'Verified' ? 'aw-status-pill--verified' : 'aw-status-pill--muted'
          }`}
        >
          {person.verificationStatus}
        </span>
      </div>

      <div className="aw-mini-card__body">
        <div className="aw-grid">
          <div className="aw-field">
            <label className="form-label">
              {otpStep === 'otp_sent' ? 'Aadhaar OTP' : 'Aadhaar Number'} <span className="rm-required-star">*</span>
            </label>
            <div className="aw-input-wrapper">
              <FileText className="aw-input-icon" size={14} />
              <input
                className={`form-input aw-input aw-input--with-icon ${errors.aadhaarLast4 ? 'aw-input--invalid' : ''}`}
                value={
                  otpStep === 'otp_sent'
                    ? otpValue
                    : otpStep === 'verified' || isReadOnly
                      ? (person.aadhaarLast4 ? `XXXX XXXX ${String(person.aadhaarLast4).slice(-4)}` : '')
                      : aadhaarNumber
                }
                placeholder={
                  otpStep === 'otp_sent'
                    ? 'Enter 6-digit OTP'
                    : person.aadhaarLast4
                      ? `XXXX XXXX ${String(person.aadhaarLast4).slice(-4)}`
                      : 'Enter 12-digit Aadhaar number'
                }
                inputMode="numeric"
                autoComplete="off"
                maxLength={otpStep === 'otp_sent' ? 6 : 12}
                disabled={otpStep === 'verified' || isReadOnly || otpBusy}
                style={{
                  paddingRight:
                    !isReadOnly && otpStep !== 'verified' && (isAadhaarComplete || otpStep === 'otp_sent') ? '86px' : '12px',
                }}
                onChange={(e) => {
                  const digits = e.target.value.replace(/[^\d]/g, '');
                  if (otpStep === 'otp_sent') {
                    setOtpValue(digits.slice(0, 6));
                    return;
                  }
                  const next = digits.slice(0, 12);
                  setAadhaarNumber(next);
                  setOtpMessage(null);
                  onChange('aadhaarLast4', next.length === 12 ? next : '');
                }}
              />
              {otpStep === 'idle' && isAadhaarComplete && !isReadOnly && (
                <button
                  type="button"
                  className="aw-aadhaar-otp-btn"
                  onClick={handleSendOtp}
                  disabled={otpBusy || resendIn > 0}
                >
                  {otpBusy ? 'Sending…' : resendIn > 0 ? `Wait ${resendIn}s` : 'Send OTP'}
                </button>
              )}
              {otpStep === 'otp_sent' && !isReadOnly && (
                <button
                  type="button"
                  className="aw-aadhaar-otp-btn"
                  onClick={handleVerifyOtp}
                  disabled={otpBusy || otpValue.length !== 6}
                >
                  {otpBusy ? 'Verifying…' : 'Verify'}
                </button>
              )}
            </div>
            {otpStep === 'otp_sent' && !isReadOnly && (
              <div className="aw-aadhaar-otp-links">
                <button type="button" onClick={handleSendOtp} disabled={otpBusy || resendIn > 0}>
                  {resendIn > 0 ? `Resend OTP in ${resendIn}s` : 'Resend OTP'}
                </button>
                <button type="button" onClick={handleChangeAadhaar} disabled={otpBusy}>
                  Change Aadhaar number
                </button>
              </div>
            )}
            {otpMessage && (
              <span className={otpMessage.type === 'error' ? 'aw-field-error' : 'aw-aadhaar-otp-success'}>{otpMessage.text}</span>
            )}
            {errors.aadhaarLast4 && <span className="aw-field-error">{errors.aadhaarLast4}</span>}
          </div>

          <div className="aw-field">
            <label className="form-label">PAN Card No. <span className="rm-required-star">*</span></label>
            <div className="aw-input-wrapper">
              <FileText className="aw-input-icon" size={14} />
              <input
                className={`form-input aw-input aw-input--with-icon ${errors.panCardNo ? 'aw-input--invalid' : ''}`}
                value={person.panCardNo}
                maxLength={10}
                disabled={isReadOnly}
                onChange={(e) => onChange('panCardNo', e.target.value.toUpperCase())}
                placeholder="ABCDE1234F"
              />
            </div>
            {errors.panCardNo && <span className="aw-field-error">{errors.panCardNo}</span>}
          </div>

          <div className="aw-field">
            <label className="form-label">Verification Status</label>
            <div className="aw-input-wrapper">
              <Select
                value={person.verificationStatus}
                onChange={(val) => onChange('verificationStatus', val)}
                placeholder={isLoadingMasters ? 'Loading...' : 'Select status'}
                options={verificationOptions}
                disabled={isLoadingMasters || isReadOnly}
                icon={<UserCheck size={14} />}
              />
            </div>
          </div>

          {onViewDocuments && (
            <div className="aw-field">
              <label className="form-label">Uploaded Documents</label>
              <Button
                variant="secondary"
                size="sm"
                onClick={onViewDocuments}
                icon={<ImageIcon size={14} />}
                style={{
                  width: '100%',
                  height: '38px',
                  justifyContent: 'center',
                  background: '#f8fafc',
                  border: '1px dashed #cbd5e1',
                  color: '#0f172a',
                }}
              >
                View Documents
              </Button>
            </div>
          )}

          {onOpenCustomerProof && (
            <div className="aw-field">
              <label className="form-label">Customer Documents</label>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => onOpenCustomerProof(resolveCustomerProofVerification(person.identityDocumentType, documentTypeOptions))}
                icon={<FileCheck size={14} />}
                title="Upload customer documents"
                style={{
                  width: '100%',
                  height: '38px',
                  justifyContent: 'center',
                  background: '#f8fafc',
                  border: '1px dashed #cbd5e1',
                  color: '#0f172a',
                }}
              >
                Customer Documents
              </Button>
            </div>
          )}

          <div className="aw-field">
            <label className="form-label">Verification Documents <span className="rm-required-star">*</span></label>
            <div className="aw-input-wrapper">
              <Select
                value={person.identityDocumentType}
                onChange={handleDocumentTypeChange}
                options={documentTypeOptions}
                placeholder={isLoadingMasters ? 'Loading...' : 'Select document type'}
                disabled={isLoadingMasters || isReadOnly}
                className={errors.identityDocumentType ? 'aw-input--invalid' : ''}
              />
            </div>
            {errors.identityDocumentType && <span className="aw-field-error">{errors.identityDocumentType}</span>}
          </div>

          {person.identityDocumentType && (
            <div className="aw-field">
              <label className="form-label">Additional Documents</label>
              <div className="aw-input-wrapper">
                <input
                  type="number"
                  min={persistedFiles.length || 0}
                  step="1"
                  className={`form-input aw-input ${countError || errors.numberOfDocuments ? 'aw-input--invalid' : ''}`}
                  aria-label="Additional documents"
                  disabled={isReadOnly}
                  value={person.numberOfDocuments !== undefined && person.numberOfDocuments !== null ? person.numberOfDocuments : 0}
                  onChange={(e) => handleNumberOfDocumentsChange(e.target.value)}
                />
              </div>
              {(countError || errors.numberOfDocuments) && (
                <span className="aw-field-error">{countError || errors.numberOfDocuments}</span>
              )}
            </div>
          )}

          {person.identityDocumentType && numberOfDocs > 0 && (
            <div className="aw-field aw-upload-field">
              <label className="form-label">
                Upload Manual Document (ZIP / Image / PDF) <span className="rm-required-star">*</span>
              </label>
              <div className="kyc-upload-container">
                {Array.from({ length: numberOfDocs }).map((_, slotIdx) => {
                  const stagedFile = selectedDocumentRawFiles[slotIdx];
                  const persistedFile = persistedFiles[slotIdx];
                  const slotLabel = numberOfDocs > 1 ? `Manual Document ${slotIdx + 1}` : 'Manual Document 1';

                  const slotCanEdit = canEditManualSlot(slotIdx);

                  return (
                    <div className="kyc-doc-slot" key={`manual-slot-${slotIdx}`}>
                      <div className="kyc-doc-slot-header">
                        <span className="kyc-doc-slot-title">{slotLabel}</span>
                      </div>

                      {stagedFile instanceof File ? (
                        <div className="kyc-selected-file-row">
                          <div className="kyc-selected-file-main">
                            <div className="kyc-existing-file-icon">
                              {getFileIcon(stagedFile.name)}
                            </div>
                            <span className="kyc-selected-label">New:</span>
                            <span className="kyc-selected-name" title={stagedFile.name}>
                              {stagedFile.name}
                            </span>
                            <span className="kyc-selected-size">
                              • {formatFileSize(stagedFile.size)}
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <button
                              type="button"
                              className="co-doc-btn co-doc-btn--view"
                              onClick={() => onViewLocalFile?.(stagedFile, `${title} - ${slotLabel}`)}
                              title="View document"
                            >
                              <Eye size={12} />
                              <span>View</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveStagedSlotFile(slotIdx)}
                              className="kyc-clear-file-btn"
                              title="Remove selected file"
                              aria-label={`Remove ${stagedFile.name}`}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>
                      ) : persistedFile ? (
                        <div className="kyc-existing-file-row">
                          <div className="kyc-existing-file-main">
                            <div className="kyc-existing-file-icon">
                              {getFileIcon(persistedFile.fileName)}
                            </div>
                            <div className="kyc-existing-file-details">
                              <span className="kyc-existing-file-name" title={persistedFile.fileName}>
                                {persistedFile.fileName}
                              </span>
                              <span className="kyc-existing-file-status">
                                {persistedFile.size ? `${formatFileSize(persistedFile.size)} • ` : ''}Uploaded successfully
                              </span>
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <button
                              type="button"
                              className="kyc-download-btn"
                              onClick={() => handleDownloadPersisted(persistedFile)}
                              title={`Download ${persistedFile.fileName}`}
                            >
                              <Download size={12} />
                              <span>Download</span>
                            </button>
                            {slotCanEdit && (
                              <button
                                type="button"
                                className="co-doc-btn co-doc-btn--replace"
                                onClick={() => fileInputRefs.current[slotIdx]?.click()}
                                disabled={replacingSlot === slotIdx}
                                title="Replace document"
                              >
                                <RefreshCw size={12} className={replacingSlot === slotIdx ? 'aw-spin' : ''} />
                                <span>{replacingSlot === slotIdx ? 'Replacing...' : 'Replace'}</span>
                              </button>
                            )}
                            <input
                              ref={(el) => {
                                fileInputRefs.current[slotIdx] = el;
                              }}
                              type="file"
                              style={{ display: 'none' }}
                              accept=".zip,.rar,.7z,image/*,application/pdf"
                              aria-label={`Replace ${slotLabel}`}
                              onChange={(e) => handleSlotFileChange(slotIdx, e)}
                            />
                          </div>
                        </div>
                      ) : slotCanEdit ? (
                        <div className="kyc-file-input-wrapper">
                          <input
                            ref={(el) => {
                              fileInputRefs.current[slotIdx] = el;
                            }}
                            type="file"
                            className="form-input aw-input kyc-compact-file-input"
                            accept=".zip,.rar,.7z,image/*,application/pdf"
                            aria-label={`Upload ${slotLabel}`}
                            onChange={(e) => handleSlotFileChange(slotIdx, e)}
                          />
                        </div>
                      ) : null}
                      {slotError[slotIdx] && (
                        <span className="aw-field-error" style={{ marginTop: '4px', display: 'block' }}>
                          {slotError[slotIdx]}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              {(fileSizeError || errors.manualDocuments || errors.identityDocumentFiles) && (
                <span className="aw-field-error">
                  {fileSizeError || errors.manualDocuments || errors.identityDocumentFiles}
                </span>
              )}
            </div>
          )}
        </div>

        {/*
          Main Applicant Profile / Aadhaar / PAN / Salary Slip / Bank Statement are
          Agent-uploaded customer documents. They are reviewed through
          "Attached Documents -> View Documents" above and are deliberately NOT
          duplicated as cards here.

          Agent source state (agentSourceDocs) still satisfies the Save & Continue
          availability check; Agent files are replaced in place from "Uploaded
          Documents" and are never copied into the application KYC automatically.
        */}
      </div>
    </div>
  );
}

export default function KycDocuments() {
  const navigate = useNavigate();
  const location = useLocation();
  const { applicationId } = useParams();
  const [searchParams] = useSearchParams();
  const isViewMode = searchParams.get('mode') === 'view';
  const appId = applicationId;
  const { getApplication, ensureApplication, saveApplication, loadApplicationFromBackend } = useApplicationDraftStore();
  const wizard = useApplicationWizard();
  const nextWizardStep = wizard.getNextStep('kyc-documents');
  const [form, setForm] = useState(() => buildKycState(getApplication(appId)));
  const [errors, setErrors] = useState({});
  const [errorPopup, setErrorPopup] = useState(null);
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const manualUploadUncertainRef = useRef(false);

  // Main Applicant identity upload state. These are selected browser File objects only;
  // persisted previews are kept separately and are never used as upload input.
  const [applicantDocs, setApplicantDocs] = useState({});
  const [applicantPersistedDocs, setApplicantPersistedDocs] = useState({});
  const [agentSourceDocs, setAgentSourceDocs] = useState({});
  const [agentSourceDocsError, setAgentSourceDocsError] = useState('');
  const [agentDocumentsNonce, setAgentDocumentsNonce] = useState(0);

  const handleViewAgentDoc = async (agentDoc, docLabel) => {
    if (!agentDoc) return;
    const docId = agentDoc.agentCustomerDocumentId || agentDoc.id;
    try {
      const token = getAccessToken();
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;
      const res = await apiFetch(`${API_BASE}/AgentCustomerDocument/download/${docId}`, { headers });
      if (!res.ok) throw new Error(`Download failed with HTTP ${res.status}`);
      const blob = await res.blob();
      if (!blob || blob.size === 0) throw new Error('File is empty');
      const fileName = agentDoc.fileName || `${docLabel}.jpg`;
      const isPdf = blob.type === 'application/pdf' || fileName.toLowerCase().endsWith('.pdf');
      let mimeType = blob.type || (isPdf ? 'application/pdf' : 'image/jpeg');
      if (/\.(jpg|jpeg)$/i.test(fileName)) mimeType = 'image/jpeg';
      else if (/\.png$/i.test(fileName)) mimeType = 'image/png';
      else if (/\.webp$/i.test(fileName)) mimeType = 'image/webp';
      const typedBlob = new Blob([blob], { type: mimeType });
      const blobUrl = URL.createObjectURL(typedBlob);
      activeBlobUrlsRef.current.push(blobUrl);
      setSelectedPreviewDoc({
        documentTypeName: docLabel,
        fileName,
        fileType: isPdf ? 'pdf' : 'image',
        previewUrl: blobUrl,
      });
    } catch (err) {
      console.error('Failed to view agent document:', err);
      setErrorPopup({
        title: 'Preview Error',
        message: err.message || 'Unable to download Agent document preview.',
        variant: 'error',
      });
    }
  };

  // Co-Applicant document local state (keyed by coApplicant index: { [index]: { aadhaar: File|null, pan: File|null, profile: File|null, salarySlip: File|null, bankStatement: File|null } })
  const [coApplicantDocs, setCoApplicantDocs] = useState({});
  const coDocumentRevisionRef = useRef({});

  // Co-Applicant persisted document state hydrated from GET APIs: { [index]: { aadhaar: { exists, fileName, blobUrl, mimeType, size }|null, salarySlip: ..., bankStatement: ... } }
  const [coApplicantPersistedDocs, setCoApplicantPersistedDocs] = useState({});

  // Supplementary KYC records discovered from server for dynamic resolution
  const [kycRecordsList, setKycRecordsList] = useState([]);
  const [kycRecordsLoaded, setKycRecordsLoaded] = useState(false);

  const handleApplicantDocChange = (docType, file) => {
    setApplicantDocs((prev) => ({
      ...prev,
      [docType]: file,
    }));
  };

  const handleApplicantDocRemove = (docType) => {
    setApplicantDocs((prev) => ({
      ...prev,
      [docType]: null,
    }));
  };

  const handleCoApplicantDocChange = (index, docType, file) => {
    setCoApplicantDocs((prev) => updateApplicantSlot(prev, index, docType, file));
  };

  const handleCoApplicantDocRemove = (index, docType) => {
    // Cancelling a pending replacement reveals the saved document in this slot.
    setCoApplicantDocs((prev) => updateApplicantSlot(prev, index, docType, null));
  };

  const handleViewLocalFile = (file, docLabel) => {
    if (!file) return;
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    const url = URL.createObjectURL(file);
    activeBlobUrlsRef.current.push(url);
    setSelectedPreviewDoc({
      documentTypeName: docLabel,
      fileName: file.name,
      fileType: isPdf ? 'pdf' : 'image',
      previewUrl: url,
    });
  };

  const handleViewPersistedDoc = async (persistedDoc, docLabel) => {
    if (!persistedDoc) return;
    let previewUrl = persistedDoc.blobUrl;
    if (!previewUrl && persistedDoc.documentPath) {
      const preview = await fetchCoAppDocBlobByPath(persistedDoc.documentPath, persistedDoc.fileName);
      if (preview.error) {
        setErrorPopup({ title: 'Preview unavailable', message: preview.error, variant: 'error' });
        return;
      }
      previewUrl = preview.url;
    }
    if (!previewUrl) return;
    setSelectedPreviewDoc({ documentTypeName: docLabel, fileName: persistedDoc.fileName,
      fileType: persistedDoc.mimeType === 'application/pdf' || /\.pdf$/i.test(persistedDoc.fileName) ? 'pdf' : 'image',
      previewUrl });
  };

  // Document viewing state
  const [viewingDocsFor, setViewingDocsFor] = useState(null); // 'applicant' | number (coApplicant index)
  const [customerDocs, setCustomerDocs] = useState([]);
  const docsRequestRef = useRef(0);
  const [activeDocsTab, setActiveDocsTab] = useState('original'); // 'original' | 'updated'
  // Replacement from "Uploaded Documents": one card at a time, single-flight.
  const [modalReplace, setModalReplace] = useState(EMPTY_MODAL_REPLACE);
  const modalReplaceInFlightRef = useRef(false);
  const modalReplaceInputRef = useRef(null);
  const modalReplaceTargetRef = useRef(null);
  const [isLoadingDocs, setIsLoadingDocs] = useState(false);
  const [docsLoadError, setDocsLoadError] = useState('');
  const [selectedPreviewDoc, setSelectedPreviewDoc] = useState(null);

  // Group and sort documents into Original and Updated (replacements)
  const { originalDocs, updatedDocs } = useMemo(() => {
    const active = customerDocs.filter((d) => d && d.isActive !== false);

    const original = active.filter((d) => d.isOriginal);
    const updated = active.filter((d) => !d.isOriginal);

    const getDocOrder = (doc) => {
      const cat = doc.canonicalCategory || normalizeToCanonicalCategory(doc.documentTypeCode || doc.documentTypeName);
      return CANONICAL_CATEGORY_META[cat]?.order || 99;
    };

    original.sort((a, b) => getDocOrder(a) - getDocOrder(b));

    updated.sort((a, b) => {
      const orderA = getDocOrder(a);
      const orderB = getDocOrder(b);
      if (orderA !== orderB) return orderA - orderB;
      const timeA = new Date(a.createdAt || 0).getTime();
      const timeB = new Date(b.createdAt || 0).getTime();
      return timeB - timeA; // Descending: latest update first
    });

    return { originalDocs: original, updatedDocs: updated };
  }, [customerDocs]);

  const [isLoadingMasters, setIsLoadingMasters] = useState(false);
  const [documentTypeOptions, setDocumentTypeOptions] = useState([]);
  const [verificationOptions, setVerificationOptions] = useState([]);
  const [employmentTypeDocMappings, setEmploymentTypeDocMappings] = useState([]);

  // Dynamic resolver for VerificationMaster ID.
  // Delegates name/code matching to the shared Core helper so that only active
  // master rows are considered. A numeric status (the backend stores VerificationId
  // on the KYC record) is accepted only when that exact id is present and active in
  // the loaded master - never as an unvalidated passthrough, and never with a
  // hardcoded fallback.
  const resolveVerificationId = useCallback(
    (status) => {
      if (status === null || status === undefined || status === '') {
        return null;
      }

      const numericValue = Number(status);
      if (Number.isFinite(numericValue) && numericValue > 0) {
        const confirmed = verificationOptions.find((option) => {
          if (!option) return false;
          if (option.isActive === false || option.raw?.isActive === false) return false;
          const optionId = Number(
            option.value ?? option.verificationId ?? option.raw?.verificationId
          );
          return Number.isFinite(optionId) && optionId === numericValue;
        });
        if (confirmed) {
          return numericValue;
        }
        // Not present in the active master - fall through to name/code resolution
        // rather than trusting an arbitrary number.
      }

      return resolveVerificationIdByCodeOrName(verificationOptions, String(status));
    },
    [verificationOptions]
  );

  // Keep ref of active preview URLs and fetched doc keys for cleanup & de-duplication
  const activeBlobUrlsRef = useRef([]);
  const modalBlobUrlsRef = useRef([]);
  const hydratedKycIdsRef = useRef(new Set());
  const hydratedApplicantDocKeysRef = useRef(new Set());
  const hydratedCoDocKeysRef = useRef(new Set());
  // One-time guard for saved Co-Applicant Salary/Bank tuple lookups, keyed by real
  // primitives: applicationProductDetailsId + applicantSequence + documentTypeId.
  const hydratedCoFinancialKeysRef = useRef(new Set());

  useEffect(() => {
    if (appId && loadApplicationFromBackend) {
      loadApplicationFromBackend(appId);
    }
  }, [appId, loadApplicationFromBackend]);

  // Master Data loading
  useEffect(() => {
    async function fetchMaster(endpoint, idField, nameField, setState) {
      try {
        const res = await apiFetch(`${API_BASE}/${endpoint}`);
        if (res.ok) {
          const data = await res.json();
          setState(data.map((item) => ({ value: item[idField], label: item[nameField], raw: item })));
        }
      } catch (e) {
        console.error(`Failed to fetch ${endpoint}:`, e);
      }
    }
    async function loadMasters() {
      setIsLoadingMasters(true);
      await Promise.allSettled([
        fetchMaster('DocumentTypeMaster', 'documentTypeId', 'documentTypeName', setDocumentTypeOptions),
        fetchMaster('VerificationMaster', 'verificationId', 'verificationName', setVerificationOptions),
        (async () => {
          try {
            const res = await apiFetch(`${API_BASE}/EmploymentTypeDocumentMapping`);
            if (res.ok) {
              const data = await res.json();
              setEmploymentTypeDocMappings(Array.isArray(data) ? data : []);
            }
          } catch (e) {
            console.error('Failed to fetch EmploymentTypeDocumentMapping:', e);
          }
        })(),
      ]);
      setIsLoadingMasters(false);
    }
    loadMasters();
  }, []);

  const appData = getApplication(appId);
  const ArrowLeftIcon = iconMap['ArrowLeft'];
  const activeCount = useMemo(() => getApplicantCount(appData), [appData]);

  const getCoApplicantEmploymentTypeId = useCallback(
    (index) => {
      const coEmp =
        appData?.employmentIncome?.coApplicants?.[index] ||
        appData?.sections?.employmentIncome?.coApplicants?.[index] ||
        appData?.raw?.employmentIncome?.coApplicants?.[index];

      const fromDraft =
        coEmp?.employmentTypeId ??
        coEmp?.EmploymentTypeId ??
        coEmp?.employmentNature ??
        coEmp?.EmploymentNature ??
        coEmp?.employmentType;

      if (fromDraft !== undefined && fromDraft !== null && fromDraft !== '' && !isNaN(Number(fromDraft))) {
        return Number(fromDraft);
      }

      const rawList =
        appData?.raw?.employmentDetails ??
        appData?.raw?.EmploymentDetails ??
        appData?.employmentDetails ??
        appData?.EmploymentDetails;

      if (Array.isArray(rawList)) {
        const targetSeq = index + 1;
        const matched = rawList.find(
          (row) =>
            Number(row.applicantSequence ?? row.ApplicantSequence) === targetSeq
        );
        const tid = matched?.employmentTypeId ?? matched?.EmploymentTypeId;
        if (tid !== undefined && tid !== null && tid !== '' && !isNaN(Number(tid))) {
          return Number(tid);
        }
      }

      return null;
    },
    [appData]
  );

  // Stable scalar id for callbacks that must always use the live application.
  // Depending on the whole `appData` object would re-create those callbacks on
  // every render; depending on this primitive keeps them stable while still
  // invalidating them the moment the real id changes.
  const resolvedProductDetailsId = useMemo(() => {
    const raw =
      searchParams.get('applicationProductDetailsId') ||
      appData?.applicationProductDetailsId ||
      appData?.ApplicationProductDetailsId ||
      null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  }, [appData, searchParams]);

  const documentEditState = useApplicationEditState(appId, resolvedProductDetailsId, 'documents');
  const applicationFieldsReadOnly = isViewMode || (
    documentEditState.applicable && documentEditState.canEditApplication !== true
  );
  const documentPermissionUnavailable = documentEditState.applicable && (
    documentEditState.loading
    || Boolean(documentEditState.error)
    || documentEditState.canReplaceDocuments !== true
    || !['ALL', 'REJECTED_ONLY', 'NONE'].includes(String(documentEditState.documentReplacementScope || '').toUpperCase())
  );
  // Owner of an existing ApplicationKYCDocuments primary row, taken only from the
  // server-loaded KYC list. Unknown rows resolve to no owner and are rejected.
  const kycRowOwner = useCallback((kycDocumentId) => {
    if (!kycDocumentId) return {};
    const row = (kycRecordsList || []).find((k) => k
      && !isApplicantDocumentTuple(k)
      && Number(k.applicationKYCDocumentId ?? k.ApplicationKYCDocumentId) === Number(kycDocumentId));
    if (!row) return {};
    return {
      ownerApplicationProductDetailsId: row.applicationProductDetailsId ?? row.ApplicationProductDetailsId,
      ownerApplicantSequence: row.applicantSequence ?? row.ApplicantSequence,
    };
  }, [kycRecordsList]);
  // `editState` lets a caller authorize against a freshly revalidated state.
  const canReplaceDocument = useCallback((descriptor = {}, editState = documentEditState) => {
    if (isViewMode) return false;
    if (!editState.applicable) return true;
    // A caller-supplied write target must be the selected customer and product.
    const targetCustomerId = descriptor.agentCustomerId;
    const targetProductId = descriptor.applicationProductDetailsId;
    if (targetCustomerId !== undefined && String(targetCustomerId) !== String(appId)) return false;
    if (targetProductId !== undefined && Number(targetProductId) !== Number(resolvedProductDetailsId)) return false;
    const owner = descriptor.kycDocumentId && descriptor.ownerApplicationProductDetailsId === undefined
      ? kycRowOwner(descriptor.kycDocumentId)
      : {};
    return isDocumentReplacementAllowed(editState, {
      ...descriptor,
      ...owner,
      agentCustomerId: appId,
      applicationProductDetailsId: resolvedProductDetailsId,
    });
  }, [isViewMode, documentEditState, kycRowOwner, appId, resolvedProductDetailsId]);
  const canUploadCustomerProof = useCallback((descriptor = {}) => {
    if (isViewMode) return false;
    if (!documentEditState.applicable) return true;
    return String(documentEditState.documentReplacementScope || '').toUpperCase() === 'ALL'
      && canReplaceDocument({
        agentCustomerId: descriptor.agentCustomerId,
        applicationProductDetailsId: descriptor.applicationProductDetailsId,
        applicantSequence: descriptor.applicantSequence,
      });
  }, [isViewMode, documentEditState, canReplaceDocument]);
  const canReplaceCustomerProof = useCallback((descriptor = {}) => canReplaceDocument(descriptor), [canReplaceDocument]);
  const canRemoveCustomerProof = useCallback((descriptor = {}) => {
    if (isViewMode) return false;
    if (!documentEditState.applicable) return true;
    return documentEditState.canEditApplication === true
      && documentEditState.documentReplacementScope === 'ALL'
      && canReplaceDocument(descriptor);
  }, [isViewMode, documentEditState, canReplaceDocument]);

  // ── Helper: Normalize server path ─────────────────────────────────────────
  const normalizeDocPath = useCallback((rawPath) => {
    if (!rawPath || typeof rawPath !== 'string' || !rawPath.trim()) return '';
    let clean = rawPath.trim().replace(/\\/g, '/').replace(/^\/+/, '');
    if (!clean.startsWith('UploadedFiles/') && clean.startsWith('KYCDocuments/')) {
      clean = `UploadedFiles/${clean}`;
    }
    return clean;
  }, []);

  const formApplicationIdRef = useRef(appId);
  useEffect(() => {
    const fresh = buildKycState(getApplication(appId));
    if (formApplicationIdRef.current !== appId) {
      formApplicationIdRef.current = appId;
      docsRequestRef.current += 1;
      setViewingDocsFor(null);
      setForm(fresh);
      setApplicantDocs({});
      setCoApplicantDocs({});
      setApplicantPersistedDocs({});
      setCoApplicantPersistedDocs({});
      setAgentSourceDocs({});
      setKycRecordsList([]);
      hydratedKycIdsRef.current.clear();
      hydratedApplicantDocKeysRef.current.clear();
      hydratedCoDocKeysRef.current.clear();
      hydratedCoFinancialKeysRef.current.clear();
    } else {
      // Late applicant-count hydration must preserve pending browser Files.
      setForm((prev) => ({ ...prev, coApplicants: fresh.coApplicants.map((co, index) => prev.coApplicants[index] || co) }));
    }
  }, [appId, activeCount, getApplication]);

  // Supplementary fetch for dynamic discovery of KYC records from server
  useEffect(() => {
    let isMounted = true;
    setKycRecordsLoaded(false);
    async function fetchSupplementaryKyc() {
      if (!appId) return;
      const token = getAccessToken();
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      let targetCustomerId =
        appData?.agentCustomerId ||
        appData?.AgentCustomerId ||
        appData?.customerId ||
        null;
      const productDetailsId =
        appData?.applicationProductDetailsId ||
        appData?.ApplicationProductDetailsId ||
        null;

      if (!targetCustomerId && appId) {
        try {
          const custRes = await apiFetch(`${API_BASE}/AgentAddCustomer/${appId}`, { headers });
          if (custRes.ok) {
            const custData = await custRes.json();
            const record = Array.isArray(custData) ? custData[0] : (custData?.value ? custData.value[0] : custData);
            if (record) {
              targetCustomerId = record.agentCustomerId || record.AgentCustomerId || record.customerId || null;
            }
          }
        } catch {
          // ignore
        }
      }

      try {
        const kycUrl = productDetailsId
          ? `${API_BASE}/ApplicationKYCDocuments/by-application/${encodeURIComponent(productDetailsId)}`
          : `${API_BASE}/ApplicationKYCDocuments`;
        const kycRes = await apiFetch(kycUrl, { headers });
        if (kycRes.ok && isMounted) {
          const allKyc = await kycRes.json();
          if (!isMounted) return;
          const kycArr = Array.isArray(allKyc) ? allKyc : (allKyc?.value || allKyc?.data || []);
          const filteredKyc = kycArr
            .filter((k) => {
              const kCustId = String(k.agentCustomerId ?? k.AgentCustomerId ?? '');
              const kProdId = String(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId ?? '');
              const matchCust = targetCustomerId && kCustId === String(targetCustomerId);
              const matchProd = productDetailsId && kProdId === String(productDetailsId);
              const matchApp = appId && kCustId === String(appId);
              return matchCust || matchProd || matchApp;
            })
            .sort((a, b) => (a.applicationKYCDocumentId || 0) - (b.applicationKYCDocumentId || 0));

          setKycRecordsList(filteredKyc);
          setKycRecordsLoaded(true);
          if (filteredKyc.length > 0) {

            // Main Applicant is seeded strictly from the live sequence-0 primary row of THIS
            // application, excluding applicant-document tuples (Salary Slip, Bank Statement).
            // If it is absent or ambiguous, the applicant fields stay unseeded rather
            // than adopting another applicant's identity paths.
            const seqZeroRows = filteredKyc.filter((k) => {
              if (!k || k.isActive === false || k.IsActive === false) return false;
              if (isApplicantDocumentTuple(k)) return false;
              const rowProdId = Number(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId);
              if (!productDetailsId || !Number.isFinite(rowProdId) || rowProdId !== Number(productDetailsId)) return false;
              const rawSeq = k.applicantSequence ?? k.ApplicantSequence;
              if (rawSeq === undefined || rawSeq === null) return false;
              return Number(rawSeq) === 0;
            });
            const appKycRec = seqZeroRows.length === 1 ? seqZeroRows[0] : null;

            const appDocPath =
              appKycRec?.documentPath ||
              appKycRec?.DocumentPath ||
              null;
            const rawAppNum = appKycRec?.numberOfDocuments ?? appKycRec?.NumberOfDocuments;
            const backendAppNum = rawAppNum !== undefined && rawAppNum !== null ? Number(rawAppNum) : null;

            setForm((prev) => {
              if (savingRef.current) return prev;
              const resolvedAppDocPath = appDocPath || prev.applicant.documentPath || null;
              const appNumDocs = backendAppNum !== null
                ? backendAppNum
                : (prev.applicant.numberOfDocuments !== undefined && prev.applicant.numberOfDocuments !== null
                    ? Number(prev.applicant.numberOfDocuments)
                    : documentPaths(resolvedAppDocPath).length);
              const updatedApplicant = {
                ...prev.applicant,
                // Live value only - never retain a previously drafted id.
                kycDocumentId: appKycRec?.applicationKYCDocumentId ?? null,
                numberOfDocuments: appNumDocs,
                identityDocumentCount: String(appNumDocs),
                aadharDocumentPath:
                  appKycRec?.aadharDocumentPath ||
                  appKycRec?.AadharDocumentPath ||
                  prev.applicant.aadharDocumentPath ||
                  null,
                panCardPath:
                  appKycRec?.panCardPath ||
                  appKycRec?.PanCardPath ||
                  prev.applicant.panCardPath ||
                  null,
                profileImagePath:
                  appKycRec?.profileImagePath ||
                  appKycRec?.ProfileImagePath ||
                  prev.applicant.profileImagePath ||
                  null,
                documentPath: resolvedAppDocPath,
              };

              // Co-Applicant seeding resolved strictly by applicantSequence (1..N), excluding document tuples.
              const updatedCo = prev.coApplicants.map((co, idx) => {
                const coSeq = idx + 1;
                const coSeqRows = filteredKyc.filter((k) => {
                  if (!k || k.isActive === false || k.IsActive === false) return false;
                  if (isApplicantDocumentTuple(k)) return false;
                  const rowProdId = Number(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId);
                  if (!productDetailsId || !Number.isFinite(rowProdId) || rowProdId !== Number(productDetailsId)) return false;
                  const rawSeq = k.applicantSequence ?? k.ApplicantSequence;
                  if (rawSeq === undefined || rawSeq === null) return false;
                  return Number(rawSeq) === coSeq;
                });
                const rec = coSeqRows.length === 1 ? coSeqRows[0] : null;
                const coDocPath =
                  rec?.documentPath ||
                  rec?.DocumentPath ||
                  co.documentPath ||
                  null;
                const rawCoNum = rec?.numberOfDocuments ?? rec?.NumberOfDocuments;
                const backendCoNum = rawCoNum !== undefined && rawCoNum !== null ? Number(rawCoNum) : null;
                const coNumDocs = backendCoNum !== null
                  ? backendCoNum
                  : (co.numberOfDocuments !== undefined && co.numberOfDocuments !== null
                      ? Number(co.numberOfDocuments)
                      : documentPaths(coDocPath).length);

                return {
                  ...co,
                  kycDocumentId: co.kycDocumentId || rec?.applicationKYCDocumentId || null,
                  numberOfDocuments: coNumDocs,
                  identityDocumentCount: String(coNumDocs),
                  aadharDocumentPath:
                    rec?.aadharDocumentPath ||
                    rec?.AadharDocumentPath ||
                    co.aadharDocumentPath ||
                    null,
                  panCardPath:
                    rec?.panCardPath ||
                    rec?.PanCardPath ||
                    co.panCardPath ||
                    null,
                  profileImagePath:
                    rec?.profileImagePath ||
                    rec?.ProfileImagePath ||
                    co.profileImagePath ||
                    null,
                  documentPath: coDocPath,
                };
              });

              return {
                ...prev,
                applicant: updatedApplicant,
                coApplicants: updatedCo,
              };
            });
          }
        }
      } catch (err) {
        console.warn('Could not fetch supplementary KYC records list:', err);
      }
    }

    fetchSupplementaryKyc();
    return () => {
      isMounted = false;
    };
  }, [appId, appData?.agentCustomerId, appData?.applicationProductDetailsId]);

  // ── Authoritative Main Applicant KYC row resolution (live backend data only) ──
  // The Main Applicant row is identified by its real identity in the backend model:
  //   applicationProductDetailsId === current application  AND  applicantSequence === 0
  // Excludes document tuples (Salary Slip, Bank Statement) which share the table.
  // Positional guesses (kycRecordsList[0]) and browser-persisted draft ids are NOT used,
  // because neither is guaranteed to point at the sequence-0 row of THIS application.
  const mainApplicantKycResolution = useMemo(() => {
    if (!resolvedProductDetailsId) {
      return { rows: [], row: null, id: null, ambiguous: false, sequenceFieldMissing: false };
    }

    // Primary KYC rows belonging to this application, regardless of sequence.
    const appRows = (kycRecordsList || []).filter((k) => {
      if (!k) return false;
      if (k.isActive === false || k.IsActive === false) return false;
      if (isApplicantDocumentTuple(k)) return false;
      const rowProdId = Number(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId);
      return Number.isFinite(rowProdId) && rowProdId === Number(resolvedProductDetailsId);
    });

    // If this application has KYC rows but none of them expose applicantSequence, the
    // list payload cannot be used to identify the Main Applicant. That is a data-shape
    // problem, not "no row yet" - treating it as the latter would POST a duplicate
    // sequence-0 row on every save.
    const sequenceFieldMissing =
      appRows.length > 0 &&
      appRows.every((k) => (k.applicantSequence ?? k.ApplicantSequence) === undefined ||
        (k.applicantSequence ?? k.ApplicantSequence) === null);

    const rows = (kycRecordsList || []).filter((k) => {
      if (!k) return false;
      if (k.isActive === false || k.IsActive === false) return false;
      if (isApplicantDocumentTuple(k)) return false;

      const rowProdId = Number(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId);
      if (!Number.isFinite(rowProdId) || rowProdId !== Number(resolvedProductDetailsId)) return false;

      const rawSeq = k.applicantSequence ?? k.ApplicantSequence;
      if (rawSeq === undefined || rawSeq === null) return false;
      return Number(rawSeq) === 0;
    });

    const row = rows.length === 1 ? rows[0] : null;
    const id = row
      ? Number(row.applicationKYCDocumentId ?? row.ApplicationKYCDocumentId ?? row.kycDocumentId) || null
      : null;

    return { rows, row, id, ambiguous: rows.length > 1, sequenceFieldMissing };
  }, [kycRecordsList, resolvedProductDetailsId]);

  // Live sequence-0 KYC id. Null is a valid state (row not created yet) and simply
  // means the create flow will POST a new row.
  const applicantKycId = mainApplicantKycResolution.id;

  const coApplicantKycIds = useMemo(() => {
    return (form.coApplicants || []).map((co, i) => {
      const coSeq = i + 1;
      const coRow = (kycRecordsList || []).find((k) => {
        if (!k || k.isActive === false || k.IsActive === false) return false;
        if (isApplicantDocumentTuple(k)) return false;
        const rowProdId = Number(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId);
        if (!Number.isFinite(rowProdId) || rowProdId !== Number(resolvedProductDetailsId)) return false;
        const rawSeq = k.applicantSequence ?? k.ApplicantSequence;
        if (rawSeq === undefined || rawSeq === null) return false;
        return Number(rawSeq) === coSeq;
      });

      return (
        (coRow ? Number(coRow.applicationKYCDocumentId ?? coRow.ApplicationKYCDocumentId) : null) ||
        co?.kycDocumentId ||
        co?.applicationKYCDocumentId ||
        appData?.kycDocuments?.coApplicants?.[i]?.kycDocumentId ||
        appData?.kycDocuments?.coApplicants?.[i]?.applicationKYCDocumentId ||
        null
      );
    });
  }, [form.coApplicants, appData?.kycDocuments?.coApplicants, kycRecordsList, resolvedProductDetailsId]);

  const coApplicantKycIdsKey = coApplicantKycIds.map((id) => id || '').join(',');

  // Hydrate KYC record metadata from API if kycDocumentId exists
  useEffect(() => {
    if (!applicantKycId && !coApplicantKycIds.some(Boolean)) return;

    let isMounted = true;
    async function hydrateAllKyc() {
      const token = getAccessToken();
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      // 1. Hydrate Applicant
      if (applicantKycId && !hydratedKycIdsRef.current.has(applicantKycId)) {
        try {
          const res = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${applicantKycId}`, { headers });
          if (res.ok && isMounted) {
            const data = await res.json();
            if (!isMounted) return;
            hydratedKycIdsRef.current.add(applicantKycId);
            if (data) {
              let aadhaarDetails = null;
              try {
                const detailsRes = await apiFetch(`${API_BASE}/AadhaarKyc/details/${applicantKycId}`, { headers });
                if (detailsRes.ok) aadhaarDetails = await detailsRes.json();
                else console.warn(`Aadhaar details request failed for KYC document ${applicantKycId}:`, detailsRes.status);
              } catch (err) {
                console.warn('Could not load Aadhaar share code:', err);
              }
              const aadhaarShareCode =
                readAadhaarShareCode(aadhaarDetails) ||
                readAadhaarShareCode(data);
              const isTuple = isApplicantDocumentTuple(data);
              const rawDocPath =
                data.documentPath ||
                data.DocumentPath ||
                data.filePath ||
                data.FilePath ||
                data.url ||
                data.Url ||
                null;
              const docPath = !isTuple ? rawDocPath : null;
              const rawNum = data.numberOfDocuments ?? data.NumberOfDocuments;
              const backendNum = rawNum !== undefined && rawNum !== null ? Number(rawNum) : null;

              setForm((prev) => {
                if (savingRef.current) return prev;
                const app = prev.applicant;
                const numDocs = backendNum !== null
                  ? backendNum
                  : (app.numberOfDocuments !== undefined && app.numberOfDocuments !== null
                      ? Number(app.numberOfDocuments)
                      : documentPaths(docPath).length);

                return {
                  ...prev,
                  applicant: {
                    ...app,
                    kycDocumentId: applicantKycId,
                    numberOfDocuments: numDocs,
                    identityDocumentCount: String(numDocs),
                    aadhaarLast4:
                      app.aadhaarLast4 ||
                      (data.aadhaarLastFourDigits ? String(data.aadhaarLastFourDigits) : ''),
                    panCardNo: app.panCardNo || data.panCardNo || data.PANCardNo || '',
                    identityDocumentNo:
                      aadhaarShareCode || app.identityDocumentNo || data.documentNumber || data.DocumentNumber || '',
                    identityDocumentType:
                      app.identityDocumentType || (data.documentTypeId ? String(data.documentTypeId) : ''),
                    verificationStatus:
                      app.verificationStatus && app.verificationStatus !== 'Pending'
                        ? app.verificationStatus
                        : data.verificationId
                        ? String(data.verificationId)
                        : 'Pending',
                    documentPath: docPath,
                    aadharDocumentPath:
                      data.aadharDocumentPath ||
                      data.AadharDocumentPath ||
                      app.aadharDocumentPath ||
                      null,
                    panCardPath:
                      data.panCardPath ||
                      data.PanCardPath ||
                      app.panCardPath ||
                      null,
                    profileImagePath:
                      data.profileImagePath ||
                      data.ProfileImagePath ||
                      app.profileImagePath ||
                      null,
                    identityDocumentFiles: syncManualDocuments({ ...app, numberOfDocuments: numDocs, documentPath: docPath }).identityDocumentFiles,
                    manualDocuments: syncManualDocuments({ ...app, numberOfDocuments: numDocs, documentPath: docPath }).manualDocuments,
                    fileSize: data.fileSize || data.FileSize || null,
                  },
                };
              });
            }
          }
        } catch (err) {
          console.warn('Could not hydrate Applicant KYC record from server:', err);
        }
      }

      // 2. Hydrate Co-Applicants
      for (let i = 0; i < coApplicantKycIds.length; i++) {
        const coKycId = coApplicantKycIds[i];
        if (coKycId && !hydratedKycIdsRef.current.has(coKycId)) {
          try {
            const res = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${coKycId}`, { headers });
            if (res.ok && isMounted) {
              const data = await res.json();
              if (!isMounted) return;
              hydratedKycIdsRef.current.add(coKycId);
              if (data) {
                let aadhaarDetails = null;
                try {
                  const detailsRes = await apiFetch(`${API_BASE}/AadhaarKyc/details/${coKycId}`, { headers });
                  if (detailsRes.ok) aadhaarDetails = await detailsRes.json();
                  else console.warn(`Co-applicant Aadhaar details request failed for KYC document ${coKycId}:`, detailsRes.status);
                } catch (err) {
                  console.warn('Could not load co-applicant Aadhaar share code:', err);
                }
                const aadhaarShareCode =
                  readAadhaarShareCode(aadhaarDetails) ||
                  readAadhaarShareCode(data);
                const isTuple = isApplicantDocumentTuple(data);
                const rawDocPath =
                  data.documentPath ||
                  data.DocumentPath ||
                  data.filePath ||
                  data.FilePath ||
                  data.url ||
                  data.Url ||
                  null;
                const docPath = !isTuple ? rawDocPath : null;
                const rawNum = data.numberOfDocuments ?? data.NumberOfDocuments;
                const backendNum = rawNum !== undefined && rawNum !== null ? Number(rawNum) : null;

                setForm((prev) => {
                if (savingRef.current) return prev;
                  const newCo = [...prev.coApplicants];
                  if (newCo[i]) {
                    const co = newCo[i];
                    const numDocs = backendNum !== null
                      ? backendNum
                      : (co.numberOfDocuments !== undefined && co.numberOfDocuments !== null
                          ? Number(co.numberOfDocuments)
                          : documentPaths(docPath).length);

                    newCo[i] = {
                      ...co,
                      kycDocumentId: coKycId,
                      numberOfDocuments: numDocs,
                      identityDocumentCount: String(numDocs),
                      aadhaarLast4:
                        co.aadhaarLast4 ||
                        (data.aadhaarLastFourDigits ? String(data.aadhaarLastFourDigits) : ''),
                      panCardNo: co.panCardNo || data.panCardNo || data.PANCardNo || '',
                      identityDocumentNo:
                        aadhaarShareCode || co.identityDocumentNo || data.documentNumber || data.DocumentNumber || '',
                      identityDocumentType:
                        co.identityDocumentType || (data.documentTypeId ? String(data.documentTypeId) : ''),
                      verificationStatus:
                        co.verificationStatus && co.verificationStatus !== 'Pending'
                          ? co.verificationStatus
                          : data.verificationId
                          ? String(data.verificationId)
                          : 'Pending',
                      documentPath: docPath,
                      aadharDocumentPath:
                        data.aadharDocumentPath ||
                        data.AadharDocumentPath ||
                        co.aadharDocumentPath ||
                        null,
                      panCardPath:
                        data.panCardPath ||
                        data.PanCardPath ||
                        co.panCardPath ||
                        null,
                      profileImagePath:
                        data.profileImagePath ||
                        data.ProfileImagePath ||
                        co.profileImagePath ||
                        null,
                      identityDocumentFiles: syncManualDocuments({ ...co, numberOfDocuments: numDocs, documentPath: docPath }).identityDocumentFiles,
                      manualDocuments: syncManualDocuments({ ...co, numberOfDocuments: numDocs, documentPath: docPath }).manualDocuments,
                      fileSize: data.fileSize || data.FileSize || null,
                    };
                  }
                  return { ...prev, coApplicants: newCo };
                });
              }
            }
          } catch (err) {
            console.warn(`Could not hydrate Co-Applicant ${i + 1} KYC record from server:`, err);
          }
        }
      }
    }

    hydrateAllKyc();
    return () => {
      isMounted = false;
    };
  }, [applicantKycId, coApplicantKycIdsKey]);

  // Hydrate Main Applicant canonical identity files through their dedicated endpoints.
  // This deliberately relies only on ApplicationKYCDocuments paths; it never reads
  // AgentCustomerDocument records or turns a preview blob into an upload File.
  useEffect(() => {
    if (!applicantKycId) return;

    let isMounted = true;
    async function hydrateApplicantDocs() {
      const token = getAccessToken();
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const docConfigs = [
        { key: 'profile', route: 'profile-image', path: form.applicant?.profileImagePath, defaultName: 'Applicant_Profile' },
        { key: 'aadhaar', route: 'aadhar', path: form.applicant?.aadharDocumentPath, defaultName: 'Applicant_Aadhaar' },
        { key: 'pan', route: 'pan', path: form.applicant?.panCardPath, defaultName: 'Applicant_PAN' },
      ];

      for (const { key, route, path, defaultName } of docConfigs) {
        if (!path) continue;
        const cleanPath = normalizeDocPath(path);
        const cacheKey = `${applicantKycId}_${route}_${cleanPath || ''}`;
        if (hydratedApplicantDocKeysRef.current.has(cacheKey)) continue;

        try {
          let blob = null;
          let resolvedFileName = '';

          // 1. Try dedicated sub-route
          try {
            const res = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${applicantKycId}/${route}`, { headers });
            if (res.ok && isMounted) {
              const b = await res.blob();
              if (b && b.size > 0) {
                blob = b;
                const disposition = res.headers.get('content-disposition');
                if (disposition) {
                  const match = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/.exec(disposition);
                  if (match && match[1]) {
                    resolvedFileName = match[1].replace(/['"]/g, '').trim();
                  }
                }
              }
            }
          } catch {
            // fallback
          }

          // 2. Fallback to download by canonical path
          if (!blob && cleanPath) {
            try {
              const dlRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/download?path=${encodeURIComponent(cleanPath)}`, { headers });
              if (dlRes.ok && isMounted) {
                const b = await dlRes.blob();
                if (b && b.size > 0) {
                  blob = b;
                  resolvedFileName = cleanPath.split('/').pop() || cleanPath.split('\\').pop() || '';
                }
              }
            } catch {
              // ignore
            }
          }

          if (!blob || !isMounted) continue;

          hydratedApplicantDocKeysRef.current.add(cacheKey);
          const isPdf = blob.type === 'application/pdf' || (resolvedFileName && resolvedFileName.toLowerCase().endsWith('.pdf'));
          if (!resolvedFileName) {
            const ext = isPdf ? 'pdf' : (blob.type === 'image/png' ? 'png' : 'jpg');
            resolvedFileName = `${defaultName}.${ext}`;
          }

          let mimeType = blob.type || (isPdf ? 'application/pdf' : 'image/jpeg');
          if (/\.(jpg|jpeg)$/i.test(resolvedFileName)) mimeType = 'image/jpeg';
          else if (/\.png$/i.test(resolvedFileName)) mimeType = 'image/png';
          else if (/\.webp$/i.test(resolvedFileName)) mimeType = 'image/webp';
          else if (isPdf) mimeType = 'application/pdf';

          const typedBlob = new Blob([blob], { type: mimeType });
          const blobUrl = URL.createObjectURL(typedBlob);
          activeBlobUrlsRef.current.push(blobUrl);

          setApplicantPersistedDocs((prev) => ({
            ...prev,
            [key]: {
              exists: true,
              fileName: resolvedFileName,
              blobUrl,
              mimeType: typedBlob.type,
              size: blob.size,
              documentPath: cleanPath || null,
            },
          }));
        } catch (err) {
          console.warn(`Could not hydrate Applicant ${key} document:`, err);
        }
      }
    }

    hydrateApplicantDocs();
    return () => {
      isMounted = false;
    };
  }, [
    applicantKycId,
    form.applicant?.profileImagePath,
    form.applicant?.aadharDocumentPath,
    form.applicant?.panCardPath,
  ]);

  // ── Resolve exact agentCustomerId ─────────────────────────────────────────
  // Primitive projections of the draft record.
  // `getApplication()` runs `normalizeApplicationRecord()`, which returns a NEW object
  // on every call, so `appData` has a fresh identity on every render. Depending on the
  // object itself would give the callback below a new identity each render and
  // re-trigger every effect that lists it, producing an endless fetch/render cycle.
  // These three primitives carry the only values the callback reads, using the exact
  // same `||` precedence as before so resolution behaviour is unchanged.
  const appAgentCustomerId =
    appData?.agentCustomerId ||
    appData?.AgentCustomerId ||
    appData?.customerId ||
    null;
  const appCustomerName = appData?.customerName || '';
  const appMobile = appData?.mobile || '';

  const resolveAgentCustomerId = useCallback(async () => {
    let resolvedId = appAgentCustomerId;

    if (!resolvedId && appId) {
      try {
        const res = await apiFetch(`${API_BASE}/AgentAddCustomer/${appId}`);
        if (res.ok) {
          const data = await res.json();
          const record = Array.isArray(data) ? data[0] : (data?.value ? data.value[0] : data);
          if (record) {
            resolvedId = record.agentCustomerId || record.AgentCustomerId || record.customerId || null;
            if (resolvedId) {
              saveApplication(appId, {
                agentCustomerId: resolvedId,
                customerName: record.fullName || record.customerName || appCustomerName || '',
                mobile: record.mobileNumber || record.mobile || appMobile || '',
              });
            }
          }
        } else {
          console.error('Failed to resolve customer record from AgentAddCustomer for appId:', appId, 'Status:', res.status);
        }
      } catch (err) {
        console.error('Failed to resolve customer record for agentCustomerId:', err);
      }
    }

    return resolvedId || null;
  }, [appId, saveApplication, appAgentCustomerId, appCustomerName, appMobile]);

  // Customer Proof modal target: { target: 'applicant' | coApplicantIndex, verification: { code, name } } | null.
  const [customerProofFor, setCustomerProofFor] = useState(null);

  const customerProofContext = useMemo(() => {
    if (!customerProofFor) return null;
    const { target, verification } = customerProofFor;
    const isApplicant = target === 'applicant';
    const personalInformation = getSectionState(appData, 'personalInformation', {});
    const applicantName = isApplicant
      ? resolveApplicantName(appData)
      : personName(personalInformation?.coApplicants?.[target]);
    return {
      applicationId: appId,
      applicationProductDetailsId: resolvedProductDetailsId,
      applicantSequence: isApplicant ? 0 : target + 1,
      verificationTypeCode: verification?.code ?? null,
      verificationTypeName: verification?.name ?? '',
      applicantRole: isApplicant ? 'Applicant' : `Co-Applicant ${target + 1}`,
      applicantName,
    };
  }, [customerProofFor, appData, appId, resolvedProductDetailsId]);

  // Load the selected product's AgentCustomerDocuments for the Main Applicant
  useEffect(() => {
    let isMounted = true;
    async function loadAgentSourceDocuments() {
      const agentCustId = await resolveAgentCustomerId();
      const documentsPath = applicationAgentDocumentsPath(agentCustId, resolvedProductDetailsId);
      if (!documentsPath) {
        if (isMounted) setAgentSourceDocs((prev) => (prev && Object.keys(prev).length === 0 ? prev : {}));
        return;
      }

      try {
        const token = getAccessToken();
        const headers = {};
        if (token) headers['Authorization'] = `Bearer ${token}`;

        const res = await apiFetch(`${API_BASE}${documentsPath}`, { headers });
        if (!isMounted) return;
        if (!res.ok) throw new Error(`Agent documents could not be loaded (HTTP ${res.status}).`);

        const data = await res.json();
        const activeDocs = readApplicationAgentDocuments(data, agentCustId, resolvedProductDetailsId)
          .filter((d) => d && d.isActive !== false)
          .map((d) => ({ ...d, sourceAgentCustomerId: agentCustId }));

        // Agent documents belong to the Main Applicant (sequence 0) only. Co-applicant
        // documents come from their own KYC rows or Customer Document Proofs.
        const mapped = {};
        activeDocs.forEach((doc) => {
          const seq = 0;
          if (!mapped[seq]) mapped[seq] = {};

          const rawName = String(doc.documentTypeName || doc.customerDocumentTypeName || doc.documentType || doc.name || '').trim();
          const rawCode = String(doc.documentTypeCode || doc.code || '').trim().toUpperCase();
          const fileName = String(doc.fileName || '').toLowerCase();
          const normCat = normalizeToCanonicalCategory(rawCode || rawName || fileName);

          // 1. Profile / Photo
          if (
            normCat === 'PROFILE' ||
            rawCode === 'PHOTO' ||
            rawCode === 'PROFILE' ||
            rawCode === 'PROFILE_IMAGE' ||
            /(profile|photo)/i.test(rawName) ||
            /(profile|photo)/i.test(fileName)
          ) {
            if (!mapped[seq].profile) mapped[seq].profile = doc;
            if (seq === 0 && !mapped.profile) mapped.profile = doc;
          }
          // 2. Aadhaar
          else if (
            normCat === 'AADHAAR' ||
            rawCode === 'AADHAAR' ||
            rawCode === 'AADHAR' ||
            /(aadhaar|aadhar)/i.test(rawName) ||
            /(aadhaar|aadhar)/i.test(fileName)
          ) {
            if (!mapped[seq].aadhaar) mapped[seq].aadhaar = doc;
            if (seq === 0 && !mapped.aadhaar) mapped.aadhaar = doc;
          }
          // 3. PAN
          else if (
            normCat === 'PAN' ||
            rawCode === 'PAN' ||
            rawCode === 'PANCARD' ||
            /\bpan\b/i.test(rawName) ||
            /\bpan\b/i.test(fileName)
          ) {
            if (!mapped[seq].pan) mapped[seq].pan = doc;
            if (seq === 0 && !mapped.pan) mapped.pan = doc;
          }
          // 4. Salary Slip
          else if (
            normCat === 'SALARY_SLIP' ||
            rawCode === 'SALARY_SLIP' ||
            rawCode === 'SALARY' ||
            /(salary|payslip|income)/i.test(rawName) ||
            /(salary|payslip)/i.test(fileName)
          ) {
            if (!mapped[seq].salarySlip) mapped[seq].salarySlip = doc;
            if (seq === 0 && !mapped.salarySlip) mapped.salarySlip = doc;
          }
          // 5. Bank Statement
          else if (
            normCat === 'BANK_STATEMENT' ||
            rawCode === 'BANK_STATEMENT' ||
            rawCode === 'BANK' ||
            /(bank|statement|passbook)/i.test(rawName) ||
            /(bank|statement|passbook)/i.test(fileName)
          ) {
            if (!mapped[seq].bankStatement) mapped[seq].bankStatement = doc;
            if (seq === 0 && !mapped.bankStatement) mapped.bankStatement = doc;
          }
        });

        if (isMounted) {
          // Second line of defence against a render/fetch cycle: `mapped` is a fresh
          // object every run, so setting it unconditionally always re-renders even when
          // the backend returned the same documents. Compare the real backend primary
          // keys of the slots and keep the previous state when nothing changed.
          setAgentSourceDocs((prev) => {
            const docKey = (doc) =>
              doc ? (doc.agentCustomerDocumentId ?? doc.AgentCustomerDocumentId ?? doc.id ?? null) : null;

            const allSeqKeys = Array.from(new Set([...Object.keys(prev || {}), ...Object.keys(mapped)]));
            const unchanged = AGENT_SOURCE_SLOTS.every(
              (slot) => docKey(prev?.[slot]) === docKey(mapped[slot])
            ) && allSeqKeys.every((seqKey) => {
              const prevSeq = prev?.[seqKey] || {};
              const nextSeq = mapped[seqKey] || {};
              return AGENT_SOURCE_SLOTS.every((slot) => docKey(prevSeq[slot]) === docKey(nextSeq[slot]));
            });

            return unchanged ? prev : mapped;
          });
          setAgentSourceDocsError('');
        }
      } catch (err) {
        if (isMounted) {
          setAgentSourceDocsError(err?.message || 'Agent documents could not be loaded.');
        }
      }
    }

    loadAgentSourceDocuments();
    return () => {
      isMounted = false;
    };
  }, [resolveAgentCustomerId, resolvedProductDetailsId, documentTypeOptions, agentDocumentsNonce]);

  // Display saved identity references immediately; previews are downloaded on demand.
  useEffect(() => {
    setCoApplicantPersistedDocs((prev) => {
      let next = prev;
      form.coApplicants.forEach((person, index) => {
        for (const category of KYC_CATEGORIES.filter((item) => item.fields)) {
          const path = person[category.fields[0]] ?? person[category.fields[1]];
          if (!path || next[index]?.[category.key]?.documentPath === path) continue;
          next = updateApplicantSlot(next, index, category.key, slotReference(path));
        }
      });
      return next;
    });
  }, [form.coApplicants]);

  // Financial references are fetched by application + sequence + document type.
  const savedCoApplicantSequences = useMemo(() => {
    if (!resolvedProductDetailsId) return [];

    const sequences = new Set();
    (kycRecordsList || []).forEach((k) => {
      if (!k) return;
      if (k.isActive === false || k.IsActive === false) return;
      if (isApplicantDocumentTuple(k)) return;

      const rowProdId = Number(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId);
      if (!Number.isFinite(rowProdId) || rowProdId !== Number(resolvedProductDetailsId)) return;

      const rawSeq = k.applicantSequence ?? k.ApplicantSequence;
      if (rawSeq === undefined || rawSeq === null) return;

      const seq = Number(rawSeq);
      if (Number.isFinite(seq) && seq >= 1) sequences.add(seq);
    });

    return Array.from(sequences).sort((a, b) => a - b);
  }, [kycRecordsList, resolvedProductDetailsId]);

  // Primitive key so the effect below depends on a stable string, not an array identity.
  const savedCoApplicantSequencesKey = savedCoApplicantSequences.join(',');

  useEffect(() => {
    if (!resolvedProductDetailsId) return;
    if (!savedCoApplicantSequencesKey) return;
    if (documentTypeOptions.length === 0) return;
    if (isSaving) return;

    let isMounted = true;

    async function hydrateSavedCoApplicantFinancialDocs() {
      const salarySlipTypeId = resolveDocumentTypeId(documentTypeOptions, 'Salary Slip');
      const bankStatementTypeId = resolveDocumentTypeId(documentTypeOptions, 'Bank Statement');

      const docConfigs = [
        { key: 'salarySlip', typeId: salarySlipTypeId, defaultBase: 'SalarySlip' },
        { key: 'bankStatement', typeId: bankStatementTypeId, defaultBase: 'BankStatement' },
      ];

      const sequences = savedCoApplicantSequencesKey
        .split(',')
        .map((value) => Number(value))
        .filter((value) => Number.isFinite(value) && value >= 1);

      for (const seq of sequences) {
        const i = seq - 1; // coApplicantPersistedDocs is keyed by co-applicant index
        for (const { key, typeId, defaultBase } of docConfigs) {
          if (!typeId) continue;
          if (key === 'salarySlip') {
            const coEmpTypeId = getCoApplicantEmploymentTypeId(i);
            const applicability = getDocumentApplicability({
              documentTypeId: typeId,
              employmentTypeId: coEmpTypeId,
              mappings: employmentTypeDocMappings,
            });
            if (applicability.isNotRequired) continue;
          }
          const cacheKey = `coapp_doc_${resolvedProductDetailsId}_${seq}_${typeId}`;
          if (hydratedCoFinancialKeysRef.current.has(cacheKey)) continue;


          const revision = coDocumentRevisionRef.current[i] || 0;
          try {
            // getApplicantDocument returns null only for the endpoint's 404 "no active
            // document" answer; that absence is cached. Any other failure throws and is
            // not cached, so the slot is retried instead of being treated as empty.
            const docRes = await rmCustomerService.getApplicantDocument(resolvedProductDetailsId, seq, typeId);
            const docData = docRes ? (docRes?.data || docRes?.value || docRes) : null;
            if (!docData) {
              hydratedCoFinancialKeysRef.current.add(cacheKey);
              continue;
            }
            if (!isExactApplicantDocumentTuple(docData, resolvedProductDetailsId, seq, typeId)) {
              throw new Error('The returned document does not match this co-applicant and document type.');
            }
            const path = docData?.documentPath || docData?.DocumentPath || docData?.filePath || null;
            if (path && isMounted && !savingRef.current && revision === (coDocumentRevisionRef.current[i] || 0)) {
              hydratedCoFinancialKeysRef.current.add(cacheKey);
              const cleanPath = normalizeDocPath(path);
              const cleanName =
                docData.originalFileName ||
                docData.OriginalFileName ||
                cleanPath.split('/').pop() ||
                `CoApplicant_${seq}_${defaultBase}.pdf`;
              const isPdf = cleanName.toLowerCase().endsWith('.pdf') || docData.contentType === 'application/pdf';

              // Set preliminary persisted state immediately so UI slot is populated
              setCoApplicantPersistedDocs((prev) => ({
                ...prev,
                [i]: {
                  ...(prev[i] || {}),
                  [key]: {
                    exists: true,
                    fileName: cleanName,
                    blobUrl: null,
                    mimeType: isPdf ? 'application/pdf' : (docData.contentType || docData.ContentType || 'image/jpeg'),
                    size: Number(docData.fileSize || docData.FileSize) || null,
                    documentPath: cleanPath,
                    documentTypeId: typeId,
                    applicantDocumentId: docData?.applicationKYCDocumentId || docData?.id || null,
                    applicantSequence: seq,
                  },
                },
              }));


            }
          } catch (e) {
            console.warn(`Co-Applicant ${seq} ${defaultBase} could not be loaded and was not marked as absent.`, e);
          }
        }
      }
    }

    hydrateSavedCoApplicantFinancialDocs();

    return () => {
      isMounted = false;
    };
  }, [resolvedProductDetailsId, savedCoApplicantSequencesKey, documentTypeOptions, isSaving, normalizeDocPath, getCoApplicantEmploymentTypeId, employmentTypeDocMappings]);


  // NOTE: Main Applicant (sequence 0) Salary Slip / Bank Statement are NOT probed on
  // page load - those cards were removed from this screen, so the lookup had no rendered
  // consumer. The sequence-0 tuple check still runs inside Save & Continue, where it
  // decides whether to skip or promote the Agent document.
  //
  // Co-Applicant Salary/Bank hydration is handled above, gated on a saved DB record.

  // ── Document Cleanup Helpers ─────────────────────────────────────────────
  const revokeAllBlobUrls = useCallback(() => {
    if (activeBlobUrlsRef.current.length > 0) {
      activeBlobUrlsRef.current.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      });
      activeBlobUrlsRef.current = [];
    }
  }, []);

  const revokeModalBlobUrls = useCallback(() => {
    if (modalBlobUrlsRef.current.length > 0) {
      modalBlobUrlsRef.current.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      });
      modalBlobUrlsRef.current = [];
    }
  }, []);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      docsRequestRef.current += 1;
      revokeAllBlobUrls();
      revokeModalBlobUrls();
    };
  }, [revokeAllBlobUrls, revokeModalBlobUrls]);

  // ── Helper: Fetch a single document blob by server path (Safe Provenance) ─
  const fetchCoAppDocBlobByPath = useCallback(async (rawPath, defaultName, optDocId = null) => {
    const cleanPath = normalizeDocPath(rawPath);
    if (!cleanPath) return { url: null, fileName: defaultName || '', error: 'No path provided' };

    const ext = cleanPath.split('.').pop()?.toLowerCase();
    const isZip = ext === 'zip' || ext === 'rar' || ext === '7z';
    if (isZip) {
      return {
        url: null,
        fileName: cleanPath.split('/').pop() || defaultName || 'archive.zip',
        fileType: 'zip',
        error: null,
      };
    }

    try {
      const token = getAccessToken();
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      // Prevent routing AgentCustomerDocument paths to ApplicationKYCDocuments (causes HTTP 400)
      if (cleanPath.startsWith('UploadedFiles/AgentCustomers/') || cleanPath.startsWith('AgentCustomers/')) {
        let resolvedDocId = optDocId;
        if (!resolvedDocId) {
          const matchCust = cleanPath.match(/AgentCustomers\/(\d+)\//i);
          const documentsPath = matchCust ? applicationAgentDocumentsPath(matchCust[1], resolvedProductDetailsId) : null;
          if (documentsPath) {
            try {
              const agentListRes = await apiFetch(`${API_BASE}${documentsPath}`, { headers });
              if (agentListRes.ok) {
                const listData = await agentListRes.json();
                const list = readApplicationAgentDocuments(listData, matchCust[1], resolvedProductDetailsId);
                const cleanLower = cleanPath.toLowerCase();
                const matched = list.find((d) => normalizeDocPath(d.filePath || d.documentPath || d.path || '').toLowerCase() === cleanLower);
                if (matched?.agentCustomerDocumentId || matched?.id) {
                  resolvedDocId = Number(matched.agentCustomerDocumentId || matched.id);
                }
              }
            } catch {}
          }
        }

        if (resolvedDocId) {
          try {
            const agentRes = await apiFetch(`${API_BASE}/AgentCustomerDocument/download/${resolvedDocId}`, { headers });
            if (agentRes.ok) {
              const rawBlob = await agentRes.blob();
              let mimeType = 'image/jpeg';
              if (ext === 'pdf' || rawBlob.type === 'application/pdf') mimeType = 'application/pdf';
              else if (ext === 'png') mimeType = 'image/png';
              else if (ext === 'webp') mimeType = 'image/webp';
              const typedBlob = new Blob([rawBlob], { type: mimeType });
              const previewUrl = URL.createObjectURL(typedBlob);
              modalBlobUrlsRef.current.push(previewUrl);
              return {
                url: previewUrl,
                fileName: cleanPath.split('/').pop() || defaultName || 'document',
                fileType: mimeType === 'application/pdf' ? 'pdf' : 'image',
                size: rawBlob.size,
                error: null,
              };
            }
          } catch (agentErr) {
            console.warn(`[KycDocuments] Agent download failed for ID ${resolvedDocId}:`, agentErr);
          }
        }
        return {
          url: null,
          fileName: cleanPath.split('/').pop() || defaultName || 'document',
          isHistoricalUnavailable: true,
          error: 'Previous version file is no longer available on the server.',
        };
      }

      let serverPath = cleanPath;
      if (!serverPath.startsWith('UploadedFiles/') && (serverPath.startsWith('KYCDocuments/') || serverPath.startsWith('AgentCustomers/'))) {
        serverPath = `UploadedFiles/${serverPath}`;
      }

      const res = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/download?path=${encodeURIComponent(serverPath)}`, { headers });
      if (res.status === 404) {
        return {
          url: null,
          fileName: cleanPath.split('/').pop() || defaultName || 'document',
          isHistoricalUnavailable: true,
          error: 'Previous version file is no longer available on the server.',
        };
      }
      if (!res.ok) {
        return {
          url: null,
          fileName: cleanPath.split('/').pop() || defaultName || 'document',
          error: 'Document could not be retrieved from server.',
        };
      }

      const blob = await res.blob();
      if (!blob || blob.size === 0) {
        return {
          url: null,
          fileName: cleanPath.split('/').pop() || defaultName || 'document',
          error: 'Document file is empty.',
        };
      }

      let fileName = '';
      const disposition = res.headers.get('content-disposition');
      if (disposition) {
        const match = /filename[^;=\n]*=((['"]).*?\2|[^;\n]*)/.exec(disposition);
        if (match && match[1]) {
          fileName = match[1].replace(/['"]/g, '').trim();
        }
      }
      if (!fileName) {
        fileName = cleanPath.split('/').pop() || defaultName || 'document';
      }

      const isPdf = blob.type === 'application/pdf' || /\.pdf$/i.test(fileName);
      let mimeType = blob.type || (isPdf ? 'application/pdf' : 'image/jpeg');
      if (/\.(jpg|jpeg)$/i.test(fileName)) mimeType = 'image/jpeg';
      else if (/\.png$/i.test(fileName)) mimeType = 'image/png';
      else if (/\.webp$/i.test(fileName)) mimeType = 'image/webp';
      else if (isPdf) mimeType = 'application/pdf';

      const typedBlob = new Blob([blob], { type: mimeType });
      const previewUrl = URL.createObjectURL(typedBlob);
      modalBlobUrlsRef.current.push(previewUrl);

      return {
        url: previewUrl,
        fileName,
        fileType: isPdf ? 'pdf' : 'image',
        size: blob.size,
        error: null,
      };
    } catch (err) {
      console.error(`Failed to download doc by path ${cleanPath}:`, err);
      return {
        url: null,
        fileName: cleanPath.split('/').pop() || defaultName || 'document',
        isHistoricalUnavailable: true,
        error: 'Previous version file is no longer available on the server.',
      };
    }
  }, [normalizeDocPath, resolvedProductDetailsId]);

  // Centralized archive / manual document download helper respecting storage provenance
  const handleDownloadArchiveDoc = useCallback(
    async (doc) => {
      if (!doc) return;
      const path = doc.filePath || doc.documentPath || doc.path || '';
      const cleanPath = normalizeDocPath(path);
      const fileName = doc.fileName || cleanPath.split('/').pop() || 'document.zip';

      try {
        let blob = null;
        const rawDocId = doc.agentCustomerDocumentId ?? doc.id;
        const isNumericDocId = rawDocId && Number.isInteger(Number(rawDocId)) && Number(rawDocId) > 0;
        const isAgentPath = cleanPath.startsWith('UploadedFiles/AgentCustomers/') || cleanPath.startsWith('AgentCustomers/');

        if (isAgentPath || (doc.storageSource === 'AGENT_CUSTOMER_DOCUMENT' && isNumericDocId)) {
          if (isNumericDocId) {
            blob = await rmCustomerService.downloadAgentCustomerDocument(Number(rawDocId));
          } else {
            console.warn('[KycDocuments] Agent archive document missing numeric ID for download:', doc);
          }
        } else {
          let serverPath = cleanPath;
          if (!serverPath.startsWith('UploadedFiles/') && serverPath.startsWith('KYCDocuments/')) {
            serverPath = `UploadedFiles/${serverPath}`;
          }
          blob = await rmCustomerService.downloadKycDocumentByPath(serverPath);
        }

        if (blob && blob.size > 0) {
          const blobUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = blobUrl;
          a.download = fileName;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
        }
      } catch (err) {
        console.warn('[KycDocuments] Archive download failed:', err);
      }
    },
    [normalizeDocPath]
  );

  // ── Resolve a BackOfficeDocumentRejection record to a numeric DocumentTypeId ──
  // BackOfficeDocumentRejection rows identify the document by `rejectedDocumentType`
  // (a code such as AADHAAR / PAN / PROFILE_IMAGE / CO_APPLICANT_SALARY_SLIP) and
  // generally carry no documentTypeId. Without resolving it, a replacement is grouped
  // under its code string while the original is grouped under its numeric id, so the
  // two never meet and the replacement is misread as an Original.
  // Resolution is fully dynamic against the active DocumentTypeMaster - no numeric
  // assumptions are made here.
  const resolveRejectionDocumentTypeId = useCallback(
    (rejection) => {
      const explicit = Number(rejection?.documentTypeId ?? rejection?.DocumentTypeId);
      if (Number.isFinite(explicit) && explicit > 0) {
        return explicit;
      }

      const rejType = String(rejection?.rejectedDocumentType || '').trim();
      if (!rejType) return null;

      // Try the code as-is first (the helper understands APPLICANT_/CO_APPLICANT_ forms),
      // then the co-applicant prefix stripped, so both applicant and co-applicant
      // replacements land on the same master row as their original.
      return (
        resolveDocumentTypeId(documentTypeOptions, rejType) ||
        resolveDocumentTypeId(
          documentTypeOptions,
          rejType.replace(/^(CO_?APPLICANT|APPLICANT)_/i, '')
        ) ||
        null
      );
    },
    [documentTypeOptions]
  );

  // ── Load and Download Documents for Customer ─────────────────────────────
  // ── Load and Download Documents for Customer ─────────────────────────────
  const loadCustomerDocuments = useCallback(async () => {
    const requestId = ++docsRequestRef.current;
    setIsLoadingDocs(true);
    setDocsLoadError('');
    revokeModalBlobUrls();
    setCustomerDocs([]);

    try {
      const agentCustomerId = await resolveAgentCustomerId();
      console.log('Agent Customer ID:', agentCustomerId);

      const headers = {};
      const token = getAccessToken();
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      // 1. Fetch the selected product's Agent document metadata
      const productDetailsId = resolvedProductDetailsId;
      let documentList = [];
      let agentDocumentsError = '';
      const documentsPath = applicationAgentDocumentsPath(agentCustomerId, productDetailsId);
      if (!documentsPath) {
        agentDocumentsError = 'Customer documents could not be loaded because the application product is not identified.';
      } else {
        try {
          const res = await apiFetch(`${API_BASE}${documentsPath}`, { headers });
          // 200 with [] is the empty contract; 400 means the product is not this customer's.
          if (res.ok) {
            documentList = readApplicationAgentDocuments(await res.json(), agentCustomerId, productDetailsId);
          } else if (res.status === 400) {
            agentDocumentsError = 'Customer documents were not loaded because this application product does not belong to the selected customer.';
          } else {
            agentDocumentsError = `Customer documents could not be loaded (${res.status}). Please retry.`;
          }
        } catch (err) {
          agentDocumentsError = err?.malformedResponse
            ? `${err.message} Please retry.`
            : 'Customer documents could not be loaded. Please retry.';
        }
      }

      const activeDocs = documentList.filter((doc) => doc.isActive !== false);

      // 2. Fetch live BackOfficeDocumentRejection history for the application to reconstruct updated versions.

      let allRejections = [];
      if (productDetailsId) {
        try {
          const rejRes = await apiFetch(`${API_BASE}/BackOfficeDocumentRejection/application/${productDetailsId}`, { headers });
          if (rejRes.ok) {
            const rejData = await rejRes.json();
            allRejections = Array.isArray(rejData) ? rejData : (rejData?.value || rejData?.data || []);
          }
        } catch (rejErr) {
          console.warn('Failed to fetch application document rejections for customer modal:', rejErr);
        }
      }

      const normalizedAllRejections = allRejections.map(normalizeRejectionRecord).filter(Boolean);

      // Filter for primary applicant rejections (applicantSequence = 0 or KYC ID matching Main Applicant)
      const applicantRejections = normalizedAllRejections.filter((r) => {
        if (r.isActive === false || r.IsActive === false) return false;
        const isSeqZero = r.applicantSequence === 0;
        const isTargetKyc = form.applicant?.kycDocumentId && r.kycDocumentId === Number(form.applicant.kycDocumentId);
        if (!isSeqZero && !isTargetKyc) return false;
        if (r.rejectedDocumentType.startsWith('CO_APPLICANT') || r.rejectedDocumentType.startsWith('COAPPLICANT')) return false;
        return Boolean(r.currentDocumentPath && r.currentDocumentPath !== r.originalDocumentPath);
      });

      // 3. Download and create preview blobs for AgentCustomerDocument items
      // Ensure at most 1 Original per canonical category from AgentCustomerDocument
      const agentCategoryMap = new Map();

      const loadedAgentDocs = (await Promise.all(
        activeDocs.map(async (doc) => {
          const docId = doc.agentCustomerDocumentId || doc.AgentCustomerDocumentId || doc.id;
          const fileName = doc.fileName || 'document';
          const ext = fileName.split('.').pop()?.toLowerCase();
          const isPdf = ext === 'pdf';
          const canonicalCategory = normalizeToCanonicalCategory(doc.documentTypeCode || doc.documentTypeName || doc.customerDocumentTypeName || doc.documentType);
          const dlUrl = `${API_BASE}/AgentCustomerDocument/download/${docId}`;

          try {
            const dlRes = await apiFetch(dlUrl, { headers });
            if (!dlRes.ok) {
              throw new Error(`Download failed with status ${dlRes.status}`);
            }

            const rawBlob = await dlRes.blob();
            let mimeType = 'application/octet-stream';
            if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
            else if (ext === 'png') mimeType = 'image/png';
            else if (ext === 'pdf') mimeType = 'application/pdf';
            else if (ext === 'webp') mimeType = 'image/webp';
            else if (rawBlob.type && rawBlob.type !== 'application/octet-stream') {
              mimeType = rawBlob.type;
            }

            const typedBlob = new Blob([rawBlob], { type: mimeType });
            const previewUrl = URL.createObjectURL(typedBlob);
            modalBlobUrlsRef.current.push(previewUrl);

            return {
              ...doc,
              id: `agent_${docId}`,
              agentCustomerDocumentId: docId,
              canonicalCategory,
              applicantSequence: 0,
              storageSource: 'AGENT_CUSTOMER_DOCUMENT',
              documentTypeId: doc.documentTypeId,
              documentTypeName: CANONICAL_CATEGORY_META[canonicalCategory]?.name || doc.documentTypeName || doc.customerDocumentTypeName || doc.documentType || 'Uploaded Document',
              fileName,
              filePath: doc.filePath,
              fileType: isPdf ? 'pdf' : 'image',
              previewUrl,
              versionLabel: 'Original Document',
              versionDisplay: 'Original Document',
              isOriginal: true,
              isLatest: true,
              isCurrent: true,
              status: 'Active',
              createdAt: doc.createdAt,
              createdBy: doc.createdBy,
              isActive: doc.isActive !== false,
              error: null,
            };
          } catch (dlErr) {
            console.error(`Failed to download document ${docId} (${fileName}):`, dlErr);
            return {
              ...doc,
              id: `agent_${docId}`,
              agentCustomerDocumentId: docId,
              canonicalCategory,
              applicantSequence: 0,
              storageSource: 'AGENT_CUSTOMER_DOCUMENT',
              documentTypeId: doc.documentTypeId,
              documentTypeName: CANONICAL_CATEGORY_META[canonicalCategory]?.name || doc.documentTypeName || doc.customerDocumentTypeName || doc.documentType || 'Uploaded Document',
              fileName,
              filePath: doc.filePath,
              fileType: isPdf ? 'pdf' : 'image',
              previewUrl: null,
              versionLabel: 'Original Document',
              versionDisplay: 'Original Document',
              isOriginal: true,
              isLatest: true,
              isCurrent: true,
              status: 'Active',
              createdAt: doc.createdAt,
              createdBy: doc.createdBy,
              isActive: doc.isActive !== false,
              error: 'Failed to load preview',
            };
          }
        })
      )).filter(Boolean);

      // Keep only 1 latest Original per canonical category
      const uniqueAgentOriginals = [];
      loadedAgentDocs.forEach((doc) => {
        if (!agentCategoryMap.has(doc.canonicalCategory)) {
          agentCategoryMap.set(doc.canonicalCategory, doc);
          uniqueAgentOriginals.push(doc);
        }
      });

      // 4. Resolve the Primary Main Applicant KYC row (Sequence 0, not a tuple)
      let mainKycRow = mainApplicantKycResolution.row || form.applicant;
      let mainKycDocPath = form.applicant?.documentPath || null;
      let mainKycCreatedAt = form.applicant?.createdAt || null;
      let mainKycId = form.applicant?.kycDocumentId || null;

      if (!mainKycDocPath || !mainKycId) {
        const seqZeroRow = (kycRecordsList || []).find((k) => {
          if (!k || k.isActive === false || k.IsActive === false) return false;
          if (isApplicantDocumentTuple(k)) return false;
          const rowProdId = Number(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId);
          if (productDetailsId && (!Number.isFinite(rowProdId) || rowProdId !== Number(productDetailsId))) return false;
          const rawSeq = k.applicantSequence ?? k.ApplicantSequence;
          return rawSeq === undefined || rawSeq === null || Number(rawSeq) === 0;
        });
        if (seqZeroRow) {
          mainKycRow = seqZeroRow;
          mainKycId = seqZeroRow.applicationKYCDocumentId ?? seqZeroRow.ApplicationKYCDocumentId ?? mainKycId;
          mainKycDocPath = seqZeroRow.documentPath || seqZeroRow.DocumentPath || mainKycDocPath;
          mainKycCreatedAt = seqZeroRow.createdAt || seqZeroRow.CreatedAt || mainKycCreatedAt;
        }
      }

      if (mainKycId) {
        try {
          const mRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${mainKycId}`, { headers });
          if (mRes.ok) {
            const mData = await mRes.json();
            if (mData && !isApplicantDocumentTuple(mData)) {
              mainKycRow = mData;
              mainKycDocPath = mData.documentPath || mData.DocumentPath || null;
              mainKycCreatedAt = mData.createdAt || mData.CreatedAt || mainKycCreatedAt;
            }
          }
        } catch {}
      }

      // 5. Reconstruct Updated Documents from BackOfficeDocumentRejection
      // Group by canonical category and select only the latest authoritative rejection per category
      const getRejectionTimestamp = (r) =>
        new Date(r?.verifiedAt || r?.resubmittedAt || r?.rejectedAt || r?.createdAt || 0).getTime();

      const isLaterRejection = (newRej, existingRej) => {
        const tNew = getRejectionTimestamp(newRej);
        const tExist = getRejectionTimestamp(existingRej);
        if (tNew !== tExist) return tNew > tExist;
        return (Number(newRej?.backOfficeDocumentRejectionId) || 0) > (Number(existingRej?.backOfficeDocumentRejectionId) || 0);
      };

      const latestByCategory = new Map();
      applicantRejections.forEach((rej) => {
        const cat = normalizeToCanonicalCategory(rej.rejectedDocumentType);
        const existing = latestByCategory.get(cat);
        if (!existing || isLaterRejection(rej, existing)) {
          latestByCategory.set(cat, rej);
        }
      });

      const updatedDocsFromRej = [];
      const downloadRejPromises = [];

      latestByCategory.forEach((rej, cat) => {
        const cleanCurr = normalizeDocPath(rej.currentDocumentPath);
        if (!cleanCurr) return;

        const isLatest = true;
        const versionLabel = 'Latest Updated';
        const fileName = cleanCurr.split('/').pop() || rej.rejectedDocumentType || 'Updated_Document';
        const ext = fileName.split('.').pop()?.toLowerCase();
        const isPdf = ext === 'pdf';

        // Resolve real AgentCustomerDocumentId if cleanCurr points to an Agent document
        let agentDocId = null;
        const isAgentPath = cleanCurr.startsWith('UploadedFiles/AgentCustomers/') || cleanCurr.startsWith('AgentCustomers/');
        if (isAgentPath) {
          const cleanCurrLower = cleanCurr.toLowerCase();
          const matchedAgentDoc = activeDocs.find((d) => {
            const p = normalizeDocPath(d.filePath || d.documentPath || d.path || '');
            return p && p.toLowerCase() === cleanCurrLower;
          });
          const rawId = matchedAgentDoc?.agentCustomerDocumentId ?? matchedAgentDoc?.id ?? null;
          if (rawId && Number.isInteger(Number(rawId)) && Number(rawId) > 0) {
            agentDocId = Number(rawId);
          }
        }

        const updatedItem = {
          id: `rej_${rej.backOfficeDocumentRejectionId || cleanCurr}`,
          agentCustomerDocumentId: agentDocId,
          rejectionId: rej.backOfficeDocumentRejectionId,
          canonicalCategory: cat,
          applicantSequence: 0,
          storageSource: isAgentPath ? 'AGENT_CUSTOMER_DOCUMENT' : 'REJECTION_HISTORY',
          documentTypeId: resolveRejectionDocumentTypeId(rej),
          documentTypeName: CANONICAL_CATEGORY_META[cat]?.name || (rej.rejectedDocumentType ? String(rej.rejectedDocumentType).replace(/_/g, ' ') : 'Updated Document'),
          fileName,
          filePath: cleanCurr,
          fileType: isPdf ? 'pdf' : 'image',
          previewUrl: null,
          versionLabel,
          versionDisplay: versionLabel,
          isOriginal: false,
          isLatest: true,
          isCurrent: Boolean(rej.status === 'Verified'),
          status: rej.status || 'Resubmitted',
          rejectionRemarks: rej.rejectionRemarks,
          createdAt: rej.resubmittedAt || rej.verifiedAt || rej.rejectedAt,
          isActive: true,
          error: null,
        };

        updatedDocsFromRej.push(updatedItem);
        downloadRejPromises.push(
          fetchCoAppDocBlobByPath(cleanCurr, fileName, agentDocId).then((blobRes) => {
            updatedItem.previewUrl = blobRes.url;
            updatedItem.fileType = blobRes.fileType || updatedItem.fileType;
            updatedItem.error = blobRes.error;
            updatedItem.isHistoricalUnavailable = blobRes.isHistoricalUnavailable;
          })
        );
      });

      // 6. Manual document (ZIP / Images) from documentPath
      const manualApplicantDocs = [];
      const allMainManualPaths = documentPaths(mainKycDocPath);
      if (allMainManualPaths.length > 0) {
        allMainManualPaths.forEach((manualPath, mIdx) => {
          const cleanM = normalizeDocPath(manualPath);
          if (cleanM) {
            const fileName = cleanM.split('/').pop() || (allMainManualPaths.length > 1 ? `Manual_Document_${mIdx + 1}` : 'manual_document');
            const ext = fileName.split('.').pop()?.toLowerCase();
            const isZip = ext === 'zip' || ext === 'rar' || ext === '7z';
            const isPdf = ext === 'pdf';

            const manualItem = {
              id: `main_manual_${mIdx}`,
              agentCustomerDocumentId: null,
              kycDocumentId: mainKycId,
              manualDocumentIndex: mIdx,
              canonicalCategory: 'MANUAL',
              applicantSequence: 0,
              storageSource: 'APPLICATION_KYC_MANUAL',
              documentTypeId: null,
              documentTypeName: allMainManualPaths.length > 1 ? `Manual Document ${mIdx + 1}` : 'Manual Document (ZIP/Images)',
              documentTypeCode: 'APPLICANT_MANUAL',
              fileName,
              filePath: cleanM,
              fileType: isZip ? 'zip' : (isPdf ? 'pdf' : 'image'),
              previewUrl: null,
              versionLabel: 'Original Document',
              versionDisplay: 'Original Document',
              isOriginal: true,
              isLatest: true,
              isCurrent: true,
              createdAt: mainKycCreatedAt,
              isActive: true,
              error: null,
            };

            manualApplicantDocs.push(manualItem);
            if (!isZip) {
              downloadRejPromises.push(
                fetchCoAppDocBlobByPath(cleanM, fileName).then((blobRes) => {
                  manualItem.previewUrl = blobRes.url;
                  manualItem.fileType = blobRes.fileType || manualItem.fileType;
                  manualItem.error = blobRes.error;
                  manualItem.isHistoricalUnavailable = blobRes.isHistoricalUnavailable;
                })
              );
            }
          }
        });
      }

      // 7. Fallback: If any canonical category is missing from AgentCustomerDocument,
      // load from primary KYC row / financial tuple rows
      const financialRows = {};
      const typeIds = Object.fromEntries(KYC_CATEGORIES.map((category) =>
        [category.key, resolveDocumentTypeId(documentTypeOptions, category.name)]));

      if (productDetailsId) {
        // null is the endpoint's 404 "no active document"; any other failure means the KYC
        // tuple is unknown, so the Agent document must not be shown as if it were current.
        await Promise.all(['salarySlip', 'bankStatement'].map(async (key) => {
          if (!typeIds[key]) return;
          const result = await rmCustomerService.getApplicantDocument(productDetailsId, 0, typeIds[key]);
          if (!result) return;
          const row = result?.data ?? result?.value ?? result;
          if (!isExactApplicantDocumentTuple(row, productDetailsId, 0, typeIds[key])) {
            throw new Error('The KYC document service returned a document that does not match this applicant and document type.');
          }
          financialRows[key] = row;
        }));
      }

      const canonicalKycDocs = storedCategoryDocuments(mainKycRow, financialRows, typeIds)
        .map((doc) => {
          const cat = normalizeToCanonicalCategory(doc.documentTypeCode || doc.documentTypeName);
          const isIdentity = ['PROFILE', 'AADHAAR', 'PAN'].includes(cat);

          // If this category has a rejection history for the Main Applicant, use the immutable originalDocumentPath
          const matchingRejs = applicantRejections
            .filter((r) => normalizeToCanonicalCategory(r.rejectedDocumentType) === cat)
            .sort((a, b) => {
              const timeA = new Date(a.createdAt || 0).getTime();
              const timeB = new Date(b.createdAt || 0).getTime();
              if (timeA !== timeB) return timeA - timeB;
              return (Number(a.backOfficeDocumentRejectionId) || 0) - (Number(b.backOfficeDocumentRejectionId) || 0);
            });

          const firstRej =
            matchingRejs.find((r) => {
              const path = normalizeDocPath(r.originalDocumentPath);
              return Boolean(path);
            }) ||
            matchingRejs[0] ||
            null;
          const immutableOrigPath = firstRej?.originalDocumentPath ? normalizeDocPath(firstRej.originalDocumentPath) : null;
          const effectiveFilePath = immutableOrigPath || doc.filePath;
          const effectiveFileName = immutableOrigPath ? immutableOrigPath.split('/').pop() : doc.fileName;

          const financialKey = cat === 'SALARY_SLIP' ? 'salarySlip' : (cat === 'BANK_STATEMENT' ? 'bankStatement' : null);
          return {
            ...doc,
            agentCustomerDocumentId: null,
            kycDocumentId: isIdentity ? mainKycId : null,
            applicantDocumentTuple: financialKey && financialRows[financialKey]
              ? { row: financialRows[financialKey], documentTypeId: typeIds[financialKey] }
              : null,
            canonicalCategory: cat,
            applicantSequence: 0,
            storageSource: isIdentity ? 'APPLICATION_KYC_IDENTITY' : 'APPLICATION_KYC_FINANCIAL',
            documentTypeName: CANONICAL_CATEGORY_META[cat]?.name || doc.documentTypeName,
            fileName: effectiveFileName,
            filePath: effectiveFilePath,
            isOriginal: true,
            versionLabel: 'Original Document',
            versionDisplay: 'Original Document',
            isLatest: !firstRej,
            isCurrent: !firstRej,
            status: firstRej?.status || 'Active',
            rejectionRemarks: firstRej?.rejectionRemarks || null,
            createdAt: firstRej?.createdAt || doc.createdAt,
            error: null,
          };
        });

      // ApplicationKYCDocuments is canonical; Agent documents fill only categories it does not cover.
      const kycCategories = new Set([
        ...canonicalKycDocs.map((d) => d.canonicalCategory),
        ...manualApplicantDocs.map((d) => d.canonicalCategory),
      ]);
      const agentOnlyOriginals = uniqueAgentOriginals.filter((d) => !kycCategories.has(d.canonicalCategory));

      await Promise.allSettled([
        ...downloadRejPromises,
        ...canonicalKycDocs.map(async (doc) => {
          const preview = await fetchCoAppDocBlobByPath(doc.filePath, doc.fileName);
          doc.previewUrl = preview.url;
          doc.fileType = preview.fileType || (/\.pdf$/i.test(doc.fileName) ? 'pdf' : 'image');
          doc.error = preview.error;
          doc.isHistoricalUnavailable = preview.isHistoricalUnavailable;
        }),
      ]);

      const allApplicantDocs = [
        ...agentOnlyOriginals,
        ...manualApplicantDocs,
        ...canonicalKycDocs,
        ...updatedDocsFromRej,
      ];

      if (requestId === docsRequestRef.current) {
        if (agentDocumentsError) setDocsLoadError(agentDocumentsError);
        setCustomerDocs(
          overlayPendingManualDocument(
            allApplicantDocs,
            form.applicant.identityDocumentRawFiles || [],
            (file) => {
              const url = URL.createObjectURL(file);
              modalBlobUrlsRef.current.push(url);
              return url;
            },
            'APPLICANT_MANUAL'
          )
        );
      }
    } catch (err) {
      console.error('Error in loadCustomerDocuments:', err);
      if (requestId === docsRequestRef.current) setDocsLoadError(err.message || 'Unable to load documents. The document service returned a server error.');
    } finally {
      if (requestId === docsRequestRef.current) setIsLoadingDocs(false);
    }
  }, [
    resolveAgentCustomerId,
    revokeModalBlobUrls,
    resolvedProductDetailsId,
    normalizeDocPath,
    fetchCoAppDocBlobByPath,
    resolveRejectionDocumentTypeId,
    form.applicant,
    kycRecordsList,
    mainApplicantKycResolution,
    documentTypeOptions,
  ]);

  // ── Load and Reconstruct Documents for Co-Applicant ──────────────────────
  const loadCoApplicantDocuments = useCallback(async (coAppIndex) => {
    const requestId = ++docsRequestRef.current;
    setIsLoadingDocs(true);
    setDocsLoadError('');
    revokeModalBlobUrls();
    setCustomerDocs([]);

    try {
      const coApp = form.coApplicants[coAppIndex];
      let kycId = coApp?.kycDocumentId || coApp?.applicationKYCDocumentId || null;

      if (!kycId) {
        const coSeq = coAppIndex + 1;
        const coSeqRow = (kycRecordsList || []).find((k) => {
          if (!k || k.isActive === false || k.IsActive === false) return false;
          if (isApplicantDocumentTuple(k)) return false;
          const rowProdId = Number(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId);
          if (!Number.isFinite(rowProdId) || rowProdId !== Number(resolvedProductDetailsId)) return false;
          const rawSeq = k.applicantSequence ?? k.ApplicantSequence;
          if (rawSeq === undefined || rawSeq === null) return false;
          return Number(rawSeq) === coSeq;
        });
        kycId = coSeqRow?.applicationKYCDocumentId ?? coSeqRow?.ApplicationKYCDocumentId ?? null;
      }

      const token = getAccessToken();
      const headers = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      // 1. Fetch current KYC record data to ensure latest paths
      let latestKyc = coApp || {};
      try {
        const kycRes = kycId ? await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${kycId}`, { headers }) : null;
        if (kycRes?.ok) {
          const kycData = await kycRes.json();
          if (kycData) {
            const serverDocPath = kycData.documentPath || kycData.DocumentPath || null;
            latestKyc = {
              ...coApp,
              ...kycData,
              aadharDocumentPath: kycData.aadharDocumentPath || kycData.AadharDocumentPath || coApp.aadharDocumentPath || null,
              panCardPath: kycData.panCardPath || kycData.PanCardPath || coApp.panCardPath || null,
              profileImagePath: kycData.profileImagePath || kycData.ProfileImagePath || coApp.profileImagePath || null,
              documentPath: serverDocPath || null,
              createdAt: kycData.createdAt || kycData.CreatedAt || coApp.createdAt || null,
              modifiedAt: kycData.modifiedAt || kycData.ModifiedAt || coApp.modifiedAt || null,
            };
          }
        }
      } catch (e) {
        console.warn('Could not fetch fresh ApplicationKYCDocuments record:', e);
      }

      // 2. Fetch rejections for the application
      const productDetailsId =
        appData?.applicationProductDetailsId ||
        appData?.ApplicationProductDetailsId ||
        latestKyc?.applicationProductDetailsId ||
        resolvedProductDetailsId ||
        null;

      let allRejections = [];
      try {
        let rejUrl = `${API_BASE}/BackOfficeDocumentRejection`;
        if (productDetailsId) {
          rejUrl = `${API_BASE}/BackOfficeDocumentRejection/application/${productDetailsId}`;
        }
        const rejRes = await apiFetch(rejUrl, { headers });
        if (rejRes.ok) {
          const rejData = await rejRes.json();
          allRejections = Array.isArray(rejData) ? rejData : (rejData?.value || rejData?.data || []);
        } else if (productDetailsId) {
          const fallbackRes = await apiFetch(`${API_BASE}/BackOfficeDocumentRejection`, { headers });
          if (fallbackRes.ok) {
            const fallbackData = await fallbackRes.json();
            allRejections = Array.isArray(fallbackData) ? fallbackData : (fallbackData?.value || fallbackData?.data || []);
          }
        }
      } catch (err) {
        console.warn('Failed to fetch document rejections:', err);
      }

      const normalizedAllRejections = allRejections.map(normalizeRejectionRecord).filter(Boolean);

      // Filter by target Co-Applicant sequence or KYC Document ID
      const coSeq = coAppIndex + 1;
      const targetCoAppKycId = Number(kycId || 0);
      const coRejections = normalizedAllRejections.filter((r) => {
        if (r.isActive === false || r.IsActive === false) return false;
        const matchesSeq = r.applicantSequence === coSeq;
        const matchesKyc = targetCoAppKycId > 0 && r.kycDocumentId === targetCoAppKycId;
        return matchesSeq || matchesKyc;
      });

      const persistedDocs = coApplicantPersistedDocs[coAppIndex] || {};

      // Fetch latest applicant-level documents for Salary Slip & Bank Statement if not in local persisted state
      let salarySlipPath = persistedDocs.salarySlip?.documentPath || null;
      let bankStatementPath = persistedDocs.bankStatement?.documentPath || null;
      let salarySlipTuple = null;
      let bankStatementTuple = null;

      if (productDetailsId && documentTypeOptions.length > 0) {
        const salarySlipTypeId = resolveDocumentTypeId(documentTypeOptions, 'Salary Slip');
        const bankStatementTypeId = resolveDocumentTypeId(documentTypeOptions, 'Bank Statement');
        const seq = coAppIndex + 1;

        const coEmpTypeId = getCoApplicantEmploymentTypeId(coAppIndex);
        const salaryApplicability = getDocumentApplicability({
          documentTypeId: salarySlipTypeId,
          employmentTypeId: coEmpTypeId,
          mappings: employmentTypeDocMappings,
        });

        // getApplicantDocument returns null for the endpoint's 404 "no active document";
        // any other failure leaves the co-applicant's documents unknown and stops the load.
        if (salarySlipTypeId && !salaryApplicability.isNotRequired) {
          const res = await rmCustomerService.getApplicantDocument(productDetailsId, seq, salarySlipTypeId);
          const d = res ? (res?.data || res?.value || res) : null;
          if (d && !isExactApplicantDocumentTuple(d, productDetailsId, seq, salarySlipTypeId)) {
            throw new Error('The KYC document service returned a document that does not match this co-applicant and document type.');
          }
          if (d?.documentPath || d?.DocumentPath) {
            salarySlipPath = d.documentPath || d.DocumentPath;
          }
          salarySlipTuple = d ? { row: d, documentTypeId: salarySlipTypeId } : null;
        }

        if (bankStatementTypeId) {
          const res = await rmCustomerService.getApplicantDocument(productDetailsId, seq, bankStatementTypeId);
          const d = res ? (res?.data || res?.value || res) : null;
          if (d && !isExactApplicantDocumentTuple(d, productDetailsId, seq, bankStatementTypeId)) {
            throw new Error('The KYC document service returned a document that does not match this co-applicant and document type.');
          }
          if (d?.documentPath || d?.DocumentPath) {
            bankStatementPath = d.documentPath || d.DocumentPath;
          }
          bankStatementTuple = d ? { row: d, documentTypeId: bankStatementTypeId } : null;
        }
      }

      // 3. Define the 6 Canonical Categories
      const categories = [
        {
          code: 'CO_APPLICANT_PROFILE',
          canonicalCategory: 'PROFILE',
          name: 'Profile Image',
          activePath: latestKyc.profileImagePath,
          persistedKey: 'profile',
          defaultName: `CoApplicant_${coAppIndex + 1}_Profile.jpg`,
          storageSource: 'APPLICATION_KYC_IDENTITY',
        },
        {
          code: 'CO_APPLICANT_AADHAAR',
          canonicalCategory: 'AADHAAR',
          name: 'Aadhaar Document',
          activePath: latestKyc.aadharDocumentPath,
          persistedKey: 'aadhaar',
          defaultName: `CoApplicant_${coAppIndex + 1}_Aadhaar`,
          storageSource: 'APPLICATION_KYC_IDENTITY',
        },
        {
          code: 'CO_APPLICANT_PAN',
          canonicalCategory: 'PAN',
          name: 'PAN Card',
          activePath: latestKyc.panCardPath,
          persistedKey: 'pan',
          defaultName: `CoApplicant_${coAppIndex + 1}_PAN`,
          storageSource: 'APPLICATION_KYC_IDENTITY',
        },
        {
          code: 'CO_APPLICANT_SALARY_SLIP',
          canonicalCategory: 'SALARY_SLIP',
          name: 'Salary Slip / Income Sheet',
          activePath: salarySlipPath,
          persistedKey: 'salarySlip',
          defaultName: `CoApplicant_${coAppIndex + 1}_SalarySlip.pdf`,
          storageSource: 'APPLICATION_KYC_FINANCIAL',
        },
        {
          code: 'CO_APPLICANT_BANK_STATEMENT',
          canonicalCategory: 'BANK_STATEMENT',
          name: 'Bank Statement',
          activePath: bankStatementPath,
          persistedKey: 'bankStatement',
          defaultName: `CoApplicant_${coAppIndex + 1}_BankStatement.pdf`,
          storageSource: 'APPLICATION_KYC_FINANCIAL',
        },
      ];

      const reconstructedDocs = [];
      const downloadPromises = [];

      for (const cat of categories) {
        const catRejections = coRejections
          .filter((r) => normalizeToCanonicalCategory(r.rejectedDocumentType) === cat.canonicalCategory)
          .sort((a, b) => {
            const timeA = new Date(a.createdAt || 0).getTime();
            const timeB = new Date(b.createdAt || 0).getTime();
            if (timeA !== timeB) return timeA - timeB;
            return (Number(a.backOfficeDocumentRejectionId) || 0) - (Number(b.backOfficeDocumentRejectionId) || 0);
          });

        const seenPaths = new Set();
        const persisted = persistedDocs[cat.persistedKey];

        if (catRejections.length === 0) {
          // ── CASE A: NEVER REJECTED ──
          if (cat.activePath || (persisted && persisted.exists)) {
            const cleanPath = normalizeDocPath(cat.activePath);
            if (cleanPath) seenPaths.add(cleanPath.toLowerCase());

            const fileName =
              cleanPath ? cleanPath.split('/').pop() : (persisted?.fileName || cat.defaultName);
            const ext = fileName.split('.').pop()?.toLowerCase();
            const isPdf = ext === 'pdf' || persisted?.mimeType === 'application/pdf';

            const item = {
              id: `${kycId}_${cat.code}_orig`,
              agentCustomerDocumentId: null,
              kycDocumentId: kycId,
              canonicalCategory: cat.canonicalCategory,
              applicantSequence: coSeq,
              storageSource: cat.storageSource,
              documentTypeName: cat.name,
              documentTypeCode: cat.code,
              fileName,
              filePath: cleanPath || null,
              fileType: isPdf ? 'pdf' : 'image',
              previewUrl: null,
              versionLabel: 'Original Document',
              versionDisplay: 'Original Document',
              isOriginal: true,
              isLatest: true,
              isCurrent: true,
              status: 'Active',
              createdAt: latestKyc.createdAt,
              error: null,
            };

            reconstructedDocs.push(item);

            if (cleanPath) {
              downloadPromises.push(
                fetchCoAppDocBlobByPath(cleanPath, fileName).then((blobRes) => {
                  item.previewUrl = blobRes.url;
                  item.fileType = blobRes.fileType || item.fileType;
                  item.error = blobRes.error;
                  item.isHistoricalUnavailable = blobRes.isHistoricalUnavailable;
                })
              );
            }
          }
        } else {
          // ── CASE B: REJECTED ONE OR MORE TIMES ──
          const firstRej =
            catRejections.find((r) => {
              const path = normalizeDocPath(r.originalDocumentPath);
              return Boolean(path);
            }) ||
            catRejections[0] ||
            null;
          const origPathRaw = firstRej?.originalDocumentPath;
          const cleanOrig = normalizeDocPath(origPathRaw);

          if (cleanOrig) {
            seenPaths.add(cleanOrig.toLowerCase());
            const fileName = cleanOrig.split('/').pop() || `${cat.name}_Old`;
            const ext = fileName.split('.').pop()?.toLowerCase();
            const isPdf = ext === 'pdf';

            const origItem = {
              id: `${kycId}_${cat.code}_v1`,
              agentCustomerDocumentId: null,
              kycDocumentId: kycId,
              canonicalCategory: cat.canonicalCategory,
              applicantSequence: coSeq,
              storageSource: cat.storageSource,
              documentTypeName: cat.name,
              documentTypeCode: cat.code,
              fileName,
              filePath: cleanOrig,
              fileType: isPdf ? 'pdf' : 'image',
              previewUrl: null,
              versionLabel: 'Original Document',
              versionDisplay: 'Original Document',
              isOriginal: true,
              isLatest: false,
              isCurrent: false,
              status: firstRej?.status || 'ReturnedToRM',
              rejectionRemarks: firstRej?.rejectionRemarks,
              createdAt: firstRej?.createdAt || latestKyc.createdAt,
              error: null,
            };

            reconstructedDocs.push(origItem);
            downloadPromises.push(
              fetchCoAppDocBlobByPath(cleanOrig, fileName).then((blobRes) => {
                origItem.previewUrl = blobRes.url;
                origItem.fileType = blobRes.fileType || origItem.fileType;
                origItem.error = blobRes.error;
                origItem.isHistoricalUnavailable = blobRes.isHistoricalUnavailable;
              })
            );
          } else {
            // Legacy record where originalDocumentPath is null across ALL rejection records for this category
            const legacyItem = {
              id: `${kycId}_${cat.code}_legacy_orig`,
              agentCustomerDocumentId: null,
              kycDocumentId: kycId,
              canonicalCategory: cat.canonicalCategory,
              applicantSequence: coSeq,
              storageSource: cat.storageSource,
              documentTypeName: cat.name,
              documentTypeCode: cat.code,
              fileName: 'Prior Version',
              filePath: null,
              fileType: 'other',
              previewUrl: null,
              versionLabel: 'Original Document',
              versionDisplay: 'Original Document',
              isOriginal: true,
              isLatest: false,
              isCurrent: false,
              isLegacyFallback: true,
              status: firstRej?.status || 'ReturnedToRM',
              rejectionRemarks: firstRej?.rejectionRemarks,
              createdAt: firstRej?.createdAt || latestKyc.createdAt,
              error: null,
            };
            reconstructedDocs.push(legacyItem);
          }

          // Build Updated Versions (keep only latest authoritative updated rejection per category)
          const validRejs = catRejections.filter((r) => {
            const curr = normalizeDocPath(r.currentDocumentPath);
            const orig = normalizeDocPath(r.originalDocumentPath);
            return curr && (!orig || curr.toLowerCase() !== orig.toLowerCase());
          });

          const latestValidRej = validRejs.length > 0 ? validRejs[validRejs.length - 1] : null;
          if (latestValidRej) {
            const rej = latestValidRej;
            const cleanCurr = normalizeDocPath(rej.currentDocumentPath);
            const isLatest = true;
            const versionLabel = 'Latest Updated';
            const fileName = cleanCurr.split('/').pop() || cat.defaultName;
            const ext = fileName.split('.').pop()?.toLowerCase();
            const isPdf = ext === 'pdf';

            const updatedItem = {
              id: `${kycId}_${cat.code}_rej_${rej.backOfficeDocumentRejectionId || 'latest'}`,
              agentCustomerDocumentId: null,
              rejectionId: rej.backOfficeDocumentRejectionId,
              kycDocumentId: kycId,
              canonicalCategory: cat.canonicalCategory,
              applicantSequence: coSeq,
              storageSource: 'REJECTION_HISTORY',
              documentTypeName: cat.name,
              documentTypeCode: cat.code,
              fileName,
              filePath: cleanCurr,
              fileType: isPdf ? 'pdf' : 'image',
              previewUrl: null,
              versionLabel,
              versionDisplay: versionLabel,
              isOriginal: false,
              isLatest: true,
              isCurrent: Boolean(rej.status === 'Verified'),
              status: rej.status === 'ReturnedToRM' ? 'ReturnedToRM' : (rej.status || 'Resubmitted'),
              rejectionRemarks: rej.rejectionRemarks,
              createdAt: rej.createdAt,
              error: null,
            };

            reconstructedDocs.push(updatedItem);

            if (cleanCurr) {
              downloadPromises.push(
                fetchCoAppDocBlobByPath(cleanCurr, fileName).then((blobRes) => {
                  updatedItem.previewUrl = blobRes.url;
                  updatedItem.fileType = blobRes.fileType || updatedItem.fileType;
                  updatedItem.error = blobRes.error;
                  updatedItem.isHistoricalUnavailable = blobRes.isHistoricalUnavailable;
                })
              );
            }
          }
        }
      }

      // 4. Process Manual Documents (ZIP/Images) from documentPath
      if (latestKyc.documentPath) {
        const normSalary = normalizeDocPath(salarySlipPath)?.toLowerCase();
        const normBank = normalizeDocPath(bankStatementPath)?.toLowerCase();
        const allCoManualPaths = documentPaths(latestKyc.documentPath);

        allCoManualPaths.forEach((manualPath, mIdx) => {
          const cleanM = normalizeDocPath(manualPath);
          const cleanMLower = cleanM?.toLowerCase();

          if (cleanM && cleanMLower !== normSalary && cleanMLower !== normBank) {
            const fileName = cleanM.split('/').pop() || (allCoManualPaths.length > 1 ? `CoApplicant_${coAppIndex + 1}_Manual_${mIdx + 1}` : `CoApplicant_${coAppIndex + 1}_Manual`);
            const ext = fileName.split('.').pop()?.toLowerCase();
            const isZip = ext === 'zip' || ext === 'rar' || ext === '7z';
            const isPdf = ext === 'pdf';

            const manualItem = {
              id: `${kycId}_manual_${mIdx}`,
              agentCustomerDocumentId: null,
              kycDocumentId: kycId,
              manualDocumentIndex: mIdx,
              canonicalCategory: 'MANUAL',
              applicantSequence: coSeq,
              storageSource: 'APPLICATION_KYC_MANUAL',
              documentTypeName: allCoManualPaths.length > 1 ? `Manual Document ${mIdx + 1}` : 'Manual Document (ZIP/Images)',
              documentTypeCode: 'CO_APPLICANT_MANUAL',
              fileName,
              filePath: cleanM,
              fileType: isZip ? 'zip' : (isPdf ? 'pdf' : 'image'),
              previewUrl: null,
              versionLabel: 'Original Document',
              versionDisplay: 'Original Document',
              isOriginal: true,
              isLatest: true,
              isCurrent: true,
              status: 'Active',
              createdAt: latestKyc.createdAt,
              error: null,
            };

            reconstructedDocs.push(manualItem);

            if (!isZip) {
              downloadPromises.push(
                fetchCoAppDocBlobByPath(cleanM, fileName).then((blobRes) => {
                  manualItem.previewUrl = blobRes.url;
                  manualItem.fileType = blobRes.fileType || manualItem.fileType;
                  manualItem.error = blobRes.error;
                  manualItem.isHistoricalUnavailable = blobRes.isHistoricalUnavailable;
                })
              );
            }
          }
        });
      }

      // Financial cards are written through their exact applicant-document tuple.
      const financialTuples = { SALARY_SLIP: salarySlipTuple, BANK_STATEMENT: bankStatementTuple };
      reconstructedDocs.forEach((doc) => {
        if (doc.storageSource === 'APPLICATION_KYC_FINANCIAL') {
          doc.applicantDocumentTuple = financialTuples[doc.canonicalCategory] || null;
        }
      });

      await Promise.allSettled(downloadPromises);
      if (requestId !== docsRequestRef.current) return;
      const visibleDocuments = overlayPendingDocuments(
        reconstructedDocs,
        coApplicantDocs[coAppIndex] || {},
        coApp?.identityDocumentRawFiles || [],
        (file) => {
          const url = URL.createObjectURL(file);
          modalBlobUrlsRef.current.push(url);
          return url;
        }
      );
      setCustomerDocs(visibleDocuments);
    } catch (err) {
      console.error('Error loading Co-Applicant documents:', err);
      if (requestId === docsRequestRef.current) setDocsLoadError(err.message || 'Unable to load Co-Applicant documents.');
    } finally {
      if (requestId === docsRequestRef.current) setIsLoadingDocs(false);
    }
  }, [
    form.coApplicants,
    kycRecordsList,
    appData,
    coApplicantPersistedDocs,
    coApplicantDocs,
    documentTypeOptions,
    resolvedProductDetailsId,
    normalizeDocPath,
    fetchCoAppDocBlobByPath,
    revokeModalBlobUrls,
    getCoApplicantEmploymentTypeId,
    employmentTypeDocMappings,
    setIsLoadingDocs,
    setDocsLoadError,
    setCustomerDocs,
  ]);

  // Open modal handler
  const handleOpenDocsModal = (target) => {
    setViewingDocsFor(target);
    setActiveDocsTab('original');
    setModalReplace(EMPTY_MODAL_REPLACE);
    if (target === 'applicant') {
      loadCustomerDocuments();
    } else if (typeof target === 'number') {
      loadCoApplicantDocuments(target);
    }
  };

  // Close modal handler
  const handleCloseDocsModal = () => {
    // Closing while a replacement is in flight would hide its outcome.
    if (modalReplaceInFlightRef.current) return;
    setModalReplace(EMPTY_MODAL_REPLACE);
    docsRequestRef.current += 1;
    setViewingDocsFor(null);
    setSelectedPreviewDoc(null);
    setActiveDocsTab('original');
    revokeModalBlobUrls();
    setCustomerDocs([]);
  };

  const updatePerson = (type, field, value, index = null) => {
    setForm((prev) => {
      if (type === 'applicant') {
        return { ...prev, applicant: typeof value === 'function' ? value(prev.applicant) : { ...prev.applicant, [field]: value } };
      } else {
        const newCo = [...prev.coApplicants];
        newCo[index] = typeof value === 'function' ? value(newCo[index]) : { ...newCo[index], [field]: value };
        return { ...prev, coApplicants: newCo };
      }
    });
    const prefix = `${type}${index !== null ? `.${index}` : ''}`;
    setErrors((prev) => {
      const newE = { ...prev };
      delete newE[`${prefix}.${field}`];
      if (field === 'numberOfDocuments' || field === 'identityDocumentRawFiles') {
        delete newE[`${prefix}.manualDocuments`];
        delete newE[`${prefix}.identityDocumentFiles`];
        delete newE[`${prefix}.numberOfDocuments`];
      }
      return newE;
    });
  };

  // The Aadhaar OTP API needs an existing ApplicationKYCDocuments row. Reuse the live row
  // for this applicant sequence, otherwise create a minimal one and register it so the
  // later Save & Continue updates it instead of creating a duplicate.
  const ensureKycRecordId = async (personType, personIndex = null) => {
    const isApplicant = personType === 'applicant';
    const person = isApplicant ? form.applicant : form.coApplicants[personIndex];
    const existingId = isApplicant
      ? applicantKycId || person?.kycDocumentId
      : coApplicantKycIds[personIndex] || person?.kycDocumentId;
    if (existingId) return Number(existingId);

    if (isViewMode || (documentEditState.applicable && !isApplicationEditAllowed(documentEditState))) {
      throw new Error(getApplicationEditDeniedMessage(documentEditState));
    }
    if (isApplicant && (mainApplicantKycResolution.ambiguous || mainApplicantKycResolution.sequenceFieldMissing)) {
      throw new Error('The Main Applicant KYC record could not be identified. Please reload the page and try again.');
    }
    if (!resolvedProductDetailsId) {
      throw new Error('Application details are still loading. Please try again in a moment.');
    }
    const verificationId = resolveVerificationId(person?.verificationStatus) || resolveVerificationId('Pending');
    if (!verificationId) {
      throw new Error('Verification statuses are still loading. Please try again in a moment.');
    }
    const documentTypeId =
      (person?.identityDocumentType ? Number(person.identityDocumentType) : null) ||
      resolveDocumentTypeId(documentTypeOptions, 'Aadhaar Card');
    if (!documentTypeId) {
      throw new Error('Please select a Document Type before sending the Aadhaar OTP.');
    }

    const payload = {
      ApplicationProductDetailsId: Number(resolvedProductDetailsId),
      ApplicantSequence: isApplicant ? 0 : personIndex + 1,
      AadhaarLastFourDigits: null,
      PANCardNo: person?.panCardNo || null,
      DocumentNumber: person?.identityDocumentNo || null,
      VerificationId: verificationId,
      DocumentTypeId: Number(documentTypeId),
      DocumentPath: null,
      AadharDocumentPath: null,
      PanCardPath: null,
      ProfileImagePath: null,
      numberOfDocuments: 0,
      CreatedBy: getCurrentRMContext().rmId,
    };

    const token = getAccessToken();
    const response = await apiFetch(`${API_BASE}/ApplicationKYCDocuments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      const fieldError = errData?.errors && typeof errData.errors === 'object'
        ? Object.values(errData.errors).flat()[0]
        : null;
      throw new Error(fieldError || parseApiErrorBody(errData, 'Could not create the KYC record for Aadhaar verification.').message);
    }
    const text = await response.text();
    let saved = {};
    try {
      saved = text ? JSON.parse(text) : {};
    } catch {
      saved = {};
    }
    const newId = Number(
      (typeof saved === 'number' ? saved : null) ||
        saved.applicationKYCDocumentId ||
        saved.ApplicationKYCDocumentId ||
        saved.id ||
        saved?.data?.applicationKYCDocumentId ||
        saved?.data?.id
    ) || null;
    if (!newId) {
      throw new Error('The KYC record was created but the server did not return its identifier. Please reload and try again.');
    }

    updatePerson(personType, null, (current) => ({ ...current, kycDocumentId: newId, applicationKYCDocumentId: newId }), personIndex);
    setKycRecordsList((prev) => [...prev, { ...payload, applicationKYCDocumentId: newId }]);
    return newId;
  };

  const handleReplacePersistedManualSlot = async (personType, personIndex, slotIdx, file, expectedPath = null) => {
    if (manualUploadUncertainRef.current) {
      throw new Error('A previous manual-document upload needs reconciliation before another document mutation can be attempted.');
    }
    const person = personType === 'applicant' ? form.applicant : form.coApplicants[personIndex];
    const kycId = person?.kycDocumentId;
    const sequence = personType === 'applicant' ? 0 : personIndex + 1;
    if (!Number.isInteger(slotIdx) || slotIdx < 0) {
      throw new Error('A valid manual document slot is required. The replacement was stopped.');
    }
    const freshState = await revalidateApplicationEditState(appId, resolvedProductDetailsId);
    if (!freshState.applicable || !canReplaceDocument({
      kycDocumentId: kycId,
      applicantSequence: sequence,
      manualDocumentIndex: slotIdx,
      rejectedDocumentType: 'MANUAL',
    }, freshState)) {
      throw new Error(freshState.documentsReason || 'This manual document cannot be replaced for the selected application.');
    }
    if (!kycId) {
      updatePerson(personType, 'identityDocumentRawFiles', (current) => {
        const raw = Array.isArray(current.identityDocumentRawFiles) ? [...current.identityDocumentRawFiles] : [];
        raw[slotIdx] = file;
        return { ...current, identityDocumentRawFiles: raw };
      }, personIndex);
      return;
    }

    const token = getAccessToken();
    const authHeaders = {};
    if (token) authHeaders['Authorization'] = `Bearer ${token}`;

    const formData = new FormData();
    formData.append('file', file);

    const beforeRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${kycId}`, { headers: authHeaders });
    if (!beforeRes.ok) throw new Error(`KYC record could not be read (HTTP ${beforeRes.status}).`);
    const beforeRow = await beforeRes.json();
    const ownerProduct = beforeRow.applicationProductDetailsId ?? beforeRow.ApplicationProductDetailsId;
    const ownerSequence = beforeRow.applicantSequence ?? beforeRow.ApplicantSequence;
    const liveKycId = beforeRow.applicationKYCDocumentId ?? beforeRow.ApplicationKYCDocumentId;
    if (Number(liveKycId) !== Number(kycId)
      || Number(ownerProduct) !== Number(resolvedProductDetailsId)
      || Number(ownerSequence) !== sequence) {
      throw new Error('The selected KYC record does not belong to this application and applicant. Reload before replacing the document.');
    }
    const beforeSlots = documentPaths(beforeRow.documentPath ?? beforeRow.DocumentPath);
    if (slotIdx >= beforeSlots.length || !beforeSlots[slotIdx]) {
      throw new Error('The selected manual document slot is no longer stored. Reload the documents before trying again.');
    }
    if (expectedPath
      && String(beforeSlots[slotIdx]).replace(/\\/g, '/').trim() !== String(expectedPath).replace(/\\/g, '/').trim()) {
      throw new Error('The selected manual document slot changed while it was open. Reload the documents and confirm the current slot before replacing it.');
    }

    const replaceUrl = `${API_BASE}/ApplicationKYCDocuments/${kycId}/manual/${slotIdx}`;
    const res = await apiFetch(replaceUrl, {
      method: 'PUT',
      headers: authHeaders,
      body: formData,
    });
    // The central 409 handler already notified the RM; stop without a retry or another write.
    if (await isApplicationLockedResponse(res)) {
      const lockedError = new Error('This application is locked and can no longer be changed.');
      lockedError.applicationLocked = true;
      throw lockedError;
    }

    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      const replaceError = new Error(`Failed to replace Manual Document ${slotIdx + 1} (${res.status}): ${errTxt || res.statusText}`);
      if (res.status >= 500) replaceError.replacementUncertain = true;
      else replaceError.definite = true;
      throw replaceError;
    }
    // Confirmed response: comma-separated documentPath with the replaced slot updated.
    const replaceBody = await res.clone().json().catch(() => null);
    const responseDocPath = uploadResponsePaths(replaceBody).join(',') || null;

    // Re-fetch Primary KYC row to refresh DocumentPath while preserving NumberOfDocuments
    const getRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${kycId}`, { headers: authHeaders });
    if (!getRes.ok) {
      const rereadError = new Error(
        `Manual Document ${slotIdx + 1} was sent, but the saved KYC record could not be re-read (${getRes.status}). ` +
        'The documents have been reloaded; review them before trying again.'
      );
      rereadError.replacementUncertain = true;
      throw rereadError;
    }
    const updatedRow = await getRes.json();
    const newDocPath = updatedRow.documentPath ?? updatedRow.DocumentPath ?? null;
    const afterSlots = documentPaths(newDocPath);
    const responseSlots = documentPaths(responseDocPath);
    const otherSlotsUnchanged = afterSlots.length === beforeSlots.length
      && afterSlots.every((path, index) => index === slotIdx || path === beforeSlots[index]);
    if (!afterSlots[slotIdx] || !otherSlotsUnchanged
      || responseSlots.length === 0 || responseSlots.join(',') !== afterSlots.join(',')) {
      const uncertain = new Error('The server did not confirm that only the selected manual document slot changed. Review the documents before trying again.');
      uncertain.replacementUncertain = true;
      throw uncertain;
    }
    const preservedNumDocs = updatedRow.numberOfDocuments ?? updatedRow.NumberOfDocuments ?? person.numberOfDocuments;

    updatePerson(personType, 'documentPath', newDocPath, personIndex);
    updatePerson(personType, 'numberOfDocuments', preservedNumDocs, personIndex);
    updatePerson(personType, 'identityDocumentRawFiles', (current) => {
      const raw = Array.isArray(current.identityDocumentRawFiles) ? [...current.identityDocumentRawFiles] : [];
      raw[slotIdx] = null;
      return { ...current, identityDocumentRawFiles: raw, documentPath: newDocPath, numberOfDocuments: preservedNumDocs };
    }, personIndex);

    // Keep the persisted application draft in sync with the local form.
    // `setDraftSection` is not part of the application draft store; using it
    // here caused a ReferenceError after a successful manual-document upload.
    const currentApplication = getApplication(appId) || appData;
    const currentKycSection = getSectionState(currentApplication, 'kycDocuments', {});
    const nextKycSection = {
      ...currentKycSection,
      ...(personType === 'applicant'
        ? {
            applicant: {
              ...(currentKycSection.applicant || {}),
              documentPath: newDocPath,
              numberOfDocuments: preservedNumDocs,
            },
          }
        : {
            coApplicants: (currentKycSection.coApplicants || []).map((co, i) =>
              i === personIndex ? { ...co, documentPath: newDocPath, numberOfDocuments: preservedNumDocs } : co
            ),
          }),
    };
    saveApplication(appId, buildSectionUpdate(currentApplication, 'kycDocuments', nextKycSection));
    return { responseDocPath, newDocPath };
  };

  // ── Replacement from "Uploaded Documents" ─────────────────────────────────
  // Write descriptor for one modal card, or null when the card has no confirmed
  // in-place replacement target. Owners come only from server-loaded rows.
  const modalReplacementDescriptor = (doc) => {
    if (!doc || !MODAL_REPLACEABLE_SOURCES.has(doc.storageSource)) return null;
    const sequence = Number(doc.applicantSequence);
    if (!Number.isInteger(sequence) || sequence < 0) return null;
    const base = { applicantSequence: sequence, rejectedDocumentType: doc.canonicalCategory };

    if (doc.storageSource === 'AGENT_CUSTOMER_DOCUMENT') {
      const ownerAgentCustomerId = doc.agentCustomerId ?? doc.AgentCustomerId;
      if (sequence !== 0 || !doc.agentCustomerDocumentId || ownerAgentCustomerId == null) return null;
      return { ...base, agentCustomerDocumentId: doc.agentCustomerDocumentId, ownerAgentCustomerId };
    }
    if (doc.storageSource === 'APPLICATION_KYC_IDENTITY') {
      if (!doc.kycDocumentId || !IDENTITY_REPLACE_ROUTES[doc.canonicalCategory]) return null;
      return { ...base, kycDocumentId: doc.kycDocumentId };
    }
    if (doc.storageSource === 'APPLICATION_KYC_MANUAL') {
      if (!doc.kycDocumentId || !Number.isInteger(doc.manualDocumentIndex)) return null;
      return {
        ...base,
        kycDocumentId: doc.kycDocumentId,
        manualDocumentIndex: doc.manualDocumentIndex,
        rejectedDocumentType: 'MANUAL',
      };
    }
    // Financial tuple: the row must carry exactly this product, sequence and type.
    const tuple = doc.applicantDocumentTuple;
    const row = tuple?.row;
    if (!isExactApplicantDocumentTuple(row, resolvedProductDetailsId, sequence, tuple?.documentTypeId)) return null;
    return {
      ...base,
      documentTypeId: tuple.documentTypeId,
      kycDocumentId: row.applicationKYCDocumentId ?? row.ApplicationKYCDocumentId,
      ownerApplicationProductDetailsId: row.applicationProductDetailsId ?? row.ApplicationProductDetailsId,
      ownerApplicantSequence: row.applicantSequence ?? row.ApplicantSequence,
    };
  };

  const modalDocSequence = viewingDocsFor === 'applicant'
    ? 0
    : (typeof viewingDocsFor === 'number' ? viewingDocsFor + 1 : null);

  const isModalDocReplaceable = (doc) => {
    if (isViewMode || !documentEditState.applicable || docsLoadError || !doc || doc.isPending) return false;
    if (modalDocSequence === null || Number(doc.applicantSequence) !== modalDocSequence) return false;
    if (modalReplace.blockedDocIds.includes(doc.id)) return false;
    const descriptor = modalReplacementDescriptor(doc);
    return Boolean(descriptor) && canReplaceDocument(descriptor);
  };

  const handlePickModalReplacement = (doc) => {
    if (modalReplaceInFlightRef.current || !isModalDocReplaceable(doc)) return;
    const input = modalReplaceInputRef.current;
    if (!input) return;
    modalReplaceTargetRef.current = doc;
    input.value = '';
    if (doc.storageSource === 'APPLICATION_KYC_MANUAL') {
      input.accept = '.zip,.rar,.7z,image/*,application/pdf';
    } else if (doc.storageSource === 'APPLICATION_KYC_IDENTITY' && doc.canonicalCategory === 'PROFILE') {
      input.accept = 'image/*';
    } else {
      input.accept = '.pdf,.jpg,.jpeg,.png';
    }
    input.click();
  };

  const handleModalReplacementFileChange = (event) => {
    const file = event.target.files?.[0] || null;
    event.target.value = '';
    const doc = modalReplaceTargetRef.current;
    if (!file || !doc || modalReplaceInFlightRef.current) return;

    let error = '';
    if (doc.storageSource === 'APPLICATION_KYC_MANUAL') {
      if (file.size > 150 * 1024 * 1024) error = `File "${file.name}" exceeds the 150 MB limit`;
    } else if (!(doc.storageSource === 'APPLICATION_KYC_IDENTITY' && doc.canonicalCategory === 'PROFILE')) {
      // The profile image is validated and normalized by normalizeProfileImageFile on confirm.
      const validation = validateApplicantDocumentFile(file);
      if (!validation.valid) error = validation.error;
    }
    setModalReplace((prev) => ({ ...prev, docId: doc.id, file, fileInvalid: Boolean(error), error, notice: '' }));
  };

  const handleCancelModalReplacement = () => {
    if (modalReplaceInFlightRef.current) return;
    modalReplaceTargetRef.current = null;
    setModalReplace((prev) => ({ ...EMPTY_MODAL_REPLACE, blockedDocIds: prev.blockedDocIds }));
  };

  const definiteReplaceError = (message) => {
    const error = new Error(message);
    error.definite = true;
    return error;
  };

  // Response from a KYC write: throws for lock (stop), 4xx (definite) and 5xx (uncertain).
  const assertKycWriteResponse = async (response, label) => {
    if (await isApplicationLockedResponse(response)) {
      const lockedError = new Error('This application is locked and can no longer be changed.');
      lockedError.applicationLocked = true;
      throw lockedError;
    }
    if (response.ok) return;
    const errText = await response.text().catch(() => '');
    let errorBody = {};
    try {
      errorBody = errText ? JSON.parse(errText) : {};
    } catch {
      errorBody = { message: errText };
    }
    const parsed = parseApiErrorBody(errorBody, `${label} could not be replaced (HTTP ${response.status}).`);
    const error = new Error(parsed.message || `${label} could not be replaced (HTTP ${response.status}).`);
    if (response.status >= 500) error.replacementUncertain = true;
    else error.definite = true;
    throw error;
  };

  // The card's document when a fresh, strictly validated product list still resolves it as the
  // unique current version of its root lineage; null when another version is current.
  const readCurrentAgentDocument = async (doc) => {
    const documentsPath = applicationAgentDocumentsPath(appId, resolvedProductDetailsId);
    if (!documentsPath) throw new Error('The application product is not identified.');
    const token = getAccessToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const listRes = await apiFetch(`${API_BASE}${documentsPath}`, { headers });
    if (!listRes.ok) throw new Error(`Customer documents could not be reloaded (${listRes.status}). Please retry.`);
    const documents = readApplicationAgentDocuments(await listRes.json(), appId, resolvedProductDetailsId)
      .map(normalizeAgentCustomerDocument);
    const current = findCurrentAgentDocument(documents, doc.agentCustomerDocumentId, {
      applicationProductDetailsId: resolvedProductDetailsId,
    });
    return current && Number(current.agentCustomerDocumentId) === Number(doc.agentCustomerDocumentId) ? current : null;
  };

  // Unknown counts as not current, so an unconfirmed target is never written again.
  const isAgentDocumentStillCurrent = async (doc) => {
    try {
      return Boolean(await readCurrentAgentDocument(doc));
    } catch {
      return false;
    }
  };

  const replaceModalAgentDocument = async (doc, file) => {
    const agentCustomerId = await resolveAgentCustomerId();
    if (!agentCustomerId || String(agentCustomerId) !== String(appId)) {
      throw definiteReplaceError('The customer for this document could not be confirmed.');
    }
    const modifiedBy = getCurrentRMContext()?.rmId;
    if (!modifiedBy) throw definiteReplaceError('No RM context found in session. Please sign in again.');

    // The target must still be the current document for this customer and product.
    let current;
    try {
      current = await readCurrentAgentDocument(doc);
    } catch (listError) {
      throw definiteReplaceError(listError.message);
    }
    if (!current) {
      const goneError = definiteReplaceError('This document is no longer the current version. The documents have been reloaded.');
      goneError.targetGone = true;
      throw goneError;
    }

    await replaceAgentCustomerDocument({
      agentCustomerDocumentId: doc.agentCustomerDocumentId,
      agentCustomerId,
      applicationProductDetailsId: resolvedProductDetailsId,
      file,
      modifiedBy,
      customerDocumentTypeId: current.customerDocumentTypeId ?? null,
      rootDocumentId: current.originalAgentCustomerDocumentId ?? current.agentCustomerDocumentId,
    });
  };

  const replaceModalIdentityDocument = async (doc, file, sequence) => {
    const config = IDENTITY_REPLACE_ROUTES[doc.canonicalCategory];
    const person = sequence === 0 ? form.applicant : form.coApplicants[sequence - 1];
    const kycId = doc.kycDocumentId;
    if (!config || !person || Number(person.kycDocumentId) !== Number(kycId)) {
      throw definiteReplaceError('The KYC record for this document could not be confirmed.');
    }
    let uploadFile = file;
    if (config.key === 'profile') {
      try {
        uploadFile = await normalizeProfileImageFile(file);
      } catch (imageError) {
        throw definiteReplaceError(imageError.message || 'Please select a JPG, JPEG, or PNG profile image.');
      }
    }

    const token = getAccessToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const readRow = async () => {
      const res = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${kycId}`, { headers });
      if (!res.ok) throw new Error(`KYC record could not be read (HTTP ${res.status}).`);
      return res.json();
    };
    let before;
    try {
      before = await readRow();
    } catch (readError) {
      throw definiteReplaceError(readError.message);
    }
    if (!readCanonicalIdentityPath(before, config.key)) {
      throw definiteReplaceError('This document is no longer stored on the KYC record. The documents have been reloaded.');
    }

    const formData = new FormData();
    formData.append('file', uploadFile);
    const response = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${kycId}/${config.route}`, {
      method: 'PUT',
      headers,
      body: formData,
    });
    await assertKycWriteResponse(response, doc.documentTypeName || 'Document');
    // Confirmed response: { message, path }. The stored path is then confirmed by a re-read.
    const responseBody = await response.clone().json().catch(() => null);
    const responsePath = normalizeDocPath(String(responseBody?.path ?? responseBody?.Path ?? ''));

    let after;
    try {
      after = await readRow();
    } catch (readError) {
      const uncertain = new Error(`The file was sent, but the KYC record could not be re-read to confirm it. ${readError.message}`);
      uncertain.replacementUncertain = true;
      throw uncertain;
    }
    const newPath = readCanonicalIdentityPath(after, config.key);
    const otherPathsChanged = Object.values(IDENTITY_REPLACE_ROUTES)
      .filter((other) => other.key !== config.key)
      .some((other) => readCanonicalIdentityPath(after, other.key) !== readCanonicalIdentityPath(before, other.key));
    const pathMismatch = !responsePath
      || normalizeDocPath(String(newPath || '')).toLowerCase() !== responsePath.toLowerCase();
    if (!newPath || otherPathsChanged || pathMismatch) {
      const uncertain = new Error('The server did not confirm that only this document was replaced. Review the documents before trying again.');
      uncertain.replacementUncertain = true;
      throw uncertain;
    }
    updatePerson(sequence === 0 ? 'applicant' : 'coApplicants', config.field, newPath, sequence === 0 ? null : sequence - 1);
  };

  const replaceModalFinancialDocument = async (doc, file, sequence) => {
    const tuple = doc.applicantDocumentTuple;
    const row = tuple?.row;
    const documentTypeId = tuple?.documentTypeId;
    const key = doc.canonicalCategory === 'SALARY_SLIP' ? 'salarySlip' : 'bankStatement';
    // verificationId is optional when replacing an existing active tuple; the tuple's own value
    // is sent only when it resolves against the active master.
    const verificationId = resolveVerificationId(row?.verificationId ?? row?.VerificationId);
    const currentRm = getCurrentRMContext();
    const token = getAccessToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : {};

    const formData = new FormData();
    formData.append('file', file);
    formData.append('applicationProductDetailsId', String(resolvedProductDetailsId));
    formData.append('applicantSequence', String(sequence));
    formData.append('documentTypeId', String(documentTypeId));
    if (verificationId) formData.append('verificationId', String(verificationId));
    if (currentRm?.rmId) formData.append('uploadedBy', String(currentRm.rmId));

    // The tuple already exists, so only the in-place PUT is used.
    const response = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/applicant-document/upload`, {
      method: 'PUT',
      headers,
      body: formData,
    });
    await assertKycWriteResponse(response, doc.documentTypeName || 'Document');
    // Confirmed response carries documentStatus=Uploaded and isActive=true.
    const responseBody = await response.clone().json().catch(() => null);
    const responseRow = responseBody?.data ?? responseBody?.value ?? responseBody;
    const responseConfirmed = (responseRow?.isActive ?? responseRow?.IsActive) === true;

    let saved;
    try {
      saved = await rmCustomerService.getApplicantDocument(resolvedProductDetailsId, sequence, documentTypeId);
    } catch {
      saved = null;
    }
    const savedRow = saved ? (saved?.data ?? saved?.value ?? saved) : null;
    const savedPath = savedRow?.documentPath || savedRow?.DocumentPath || null;
    if (!responseConfirmed || !savedPath
      || !isExactApplicantDocumentTuple(savedRow, resolvedProductDetailsId, sequence, documentTypeId)) {
      const uncertain = new Error('The file was sent, but the saved document could not be re-read to confirm it. Review the documents before trying again.');
      uncertain.replacementUncertain = true;
      throw uncertain;
    }
    const persisted = {
      exists: true,
      fileName: savedRow.originalFileName || savedRow.OriginalFileName || file.name,
      blobUrl: null,
      mimeType: file.type || null,
      size: Number(savedRow.fileSize || savedRow.FileSize) || file.size,
      documentPath: normalizeDocPath(savedPath),
      documentTypeId,
      applicantDocumentId: savedRow.applicationKYCDocumentId ?? savedRow.ApplicationKYCDocumentId ?? null,
      applicantSequence: sequence,
    };
    if (sequence === 0) {
      setApplicantPersistedDocs((prev) => ({ ...prev, [key]: persisted }));
    } else {
      setCoApplicantPersistedDocs((prev) => updateApplicantSlot(prev, sequence - 1, key, persisted));
    }
  };

  const replaceModalManualDocument = async (doc, file, sequence) => {
    const person = sequence === 0 ? form.applicant : form.coApplicants[sequence - 1];
    if (!person || Number(person.kycDocumentId) !== Number(doc.kycDocumentId)) {
      throw definiteReplaceError('The KYC record for this document could not be confirmed.');
    }
    const slot = doc.manualDocumentIndex;
    const token = getAccessToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const beforeRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${doc.kycDocumentId}`, { headers });
    if (!beforeRes.ok) throw definiteReplaceError(`KYC record could not be read (HTTP ${beforeRes.status}).`);
    const beforeRow = await beforeRes.json();
    const beforeSlots = documentPaths(beforeRow.documentPath ?? beforeRow.DocumentPath);
    if (!beforeSlots[slot]) {
      throw definiteReplaceError('This manual document slot is no longer stored on the KYC record. The documents have been reloaded.');
    }

    const { responseDocPath, newDocPath } = await handleReplacePersistedManualSlot(
      sequence === 0 ? 'applicant' : 'coApplicants',
      sequence === 0 ? null : sequence - 1,
      slot,
      file,
      doc.filePath
    );
    // The zero-based slot must be set and every other slot unchanged, in both the response
    // and the re-read row.
    const afterSlots = documentPaths(newDocPath);
    const responseSlots = documentPaths(responseDocPath);
    const sameOtherSlots = (slots) => slots.length === beforeSlots.length
      && slots.every((path, index) => index === slot || path === beforeSlots[index]);
    if (!afterSlots[slot] || !sameOtherSlots(afterSlots)
      || responseSlots.length === 0 || responseSlots.join(',') !== afterSlots.join(',')) {
      const uncertain = new Error('The server did not confirm that only this manual document was replaced. Review the documents before trying again.');
      uncertain.replacementUncertain = true;
      throw uncertain;
    }
  };

  const confirmModalReplacement = async (doc) => {
    if (modalReplaceInFlightRef.current) return;
    const file = modalReplace.docId === doc.id ? modalReplace.file : null;
    if (!(file instanceof File) || modalReplace.fileInvalid || modalReplace.busy) return;

    modalReplaceInFlightRef.current = true;
    setModalReplace((prev) => ({ ...prev, busy: true, error: '', notice: '' }));
    const sequence = Number(doc.applicantSequence);
    const reloadModal = () => (sequence === 0 ? loadCustomerDocuments() : loadCoApplicantDocuments(sequence - 1));
    const invalidateAfterWrite = () => {
      invalidateApplicationAgentDocuments(resolvedProductDetailsId);
      invalidateApplicationDocumentHistory(resolvedProductDetailsId, sequence);
      setAgentDocumentsNonce((value) => value + 1);
      invalidateApplicationEditState(appId, resolvedProductDetailsId);
    };

    try {
      // Permission is re-read from the server immediately before the write.
      const descriptor = modalReplacementDescriptor(doc);
      const freshState = await revalidateApplicationEditState(appId, resolvedProductDetailsId);
      if (!descriptor || !freshState.applicable || !canReplaceDocument(descriptor, freshState)) {
        setModalReplace((prev) => ({
          ...prev,
          busy: false,
          error: freshState.documentsReason || freshState.error || 'This document can no longer be replaced for the selected application.',
        }));
        return;
      }

      if (doc.storageSource === 'AGENT_CUSTOMER_DOCUMENT') await replaceModalAgentDocument(doc, file);
      else if (doc.storageSource === 'APPLICATION_KYC_IDENTITY') await replaceModalIdentityDocument(doc, file, sequence);
      else if (doc.storageSource === 'APPLICATION_KYC_FINANCIAL') await replaceModalFinancialDocument(doc, file, sequence);
      else await replaceModalManualDocument(doc, file, sequence);

      invalidateAfterWrite();
      modalReplaceTargetRef.current = null;
      setModalReplace((prev) => ({
        ...EMPTY_MODAL_REPLACE,
        blockedDocIds: prev.blockedDocIds,
        notice: `${doc.documentTypeName || 'Document'} was replaced.`,
      }));
      await reloadModal();
    } catch (error) {
      if (error?.applicationLocked || isApplicationLockedAxiosError(error)) {
        // The central 409 handler has already informed the RM; keep the selected file.
        setModalReplace((prev) => ({ ...prev, busy: false }));
        return;
      }
      const isAgent = doc.storageSource === 'AGENT_CUSTOMER_DOCUMENT';
      if (isAgent && isStaleAgentDocumentConflict(error, APPLICATION_LOCKED_CODE)) {
        // A newer version exists: reload and require a fresh confirmation on the current card.
        error.targetGone = true;
        error.definite = true;
        error.staleVersion = true;
        error.message = 'This document was replaced by a newer version. The documents have been reloaded; ' +
          'select Replace on the current document to continue.';
        invalidateAfterWrite();
      }
      const uncertain = !error?.definite && (isAgent ? isReplacementOutcomeUncertain(error) : true);
      const message = error?.response?.data && !error?.staleVersion
        ? parseApiErrorBody(error.response.data, error.message).message || error.message
        : error?.message;
      if (!uncertain && !error?.targetGone) {
        setModalReplace((prev) => ({ ...prev, busy: false, error: message || 'The document could not be replaced.' }));
        return;
      }
      // The server may have stored the file: reload before any further attempt and never repeat it.
      // An Agent document that is no longer current (or cannot be confirmed as current) is not targeted again.
      if (uncertain) invalidateAfterWrite();
      const targetGone = error?.targetGone || (uncertain && isAgent && !(await isAgentDocumentStillCurrent(doc)));
      setModalReplace((prev) => ({
        ...prev,
        busy: false,
        error: uncertain
          ? `${message || 'The replacement could not be confirmed.'} The documents have been reloaded; review them before trying again.`
          : message,
        blockedDocIds: targetGone ? [...prev.blockedDocIds, doc.id] : prev.blockedDocIds,
      }));
      await reloadModal();
    } finally {
      modalReplaceInFlightRef.current = false;
    }
  };

  const handleContinue = async () => {
    if (!nextWizardStep) return;
    if (isViewMode) {
      navigate(wizard.buildStepPath(nextWizardStep, { mode: 'view' }));
      return;
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      await saveKycDocuments();
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const saveKycDocuments = async () => {
    if (manualUploadUncertainRef.current) {
      setErrorPopup({
        title: 'Manual document upload needs reconciliation',
        message: 'A previous manual-document upload could not be confirmed. Review the saved documents or reload the application before attempting another upload.',
        variant: 'error',
      });
      return;
    }
    if (!kycRecordsLoaded) {
      setErrorPopup({ title: 'KYC documents are not loaded',
        message: 'Please wait for existing documents to load before saving. If loading failed, refresh and try again.',
        variant: 'error' });
      return;
    }
    const applicationEditAllowed = isApplicationEditAllowed(documentEditState);
    const documentWritesAllowed = !documentEditState.applicable || (
      documentEditState.loading === false
      && !documentEditState.error
      && documentEditState.enforced === true
      && documentEditState.canReplaceDocuments === true
      && ['ALL', 'REJECTED_ONLY'].includes(documentEditState.documentReplacementScope)
    );
    // Document-only correction: application data (the KYC row itself) is read-only and only
    // explicitly authorized document files may be written.
    const documentOnlyCorrection = documentEditState.applicable && !applicationEditAllowed;
    if (!applicationEditAllowed && !documentWritesAllowed) {
      setErrorPopup({
        title: 'Document changes are not available',
        message: documentEditState.documentsReason || getApplicationEditDeniedMessage(documentEditState),
        variant: 'error',
      });
      return;
    }
    let currentErrors = {};
    const appErrs = validateKyc(form.applicant);
    if (Object.keys(appErrs).length > 0) {
      Object.entries(appErrs).forEach(([k, v]) => (currentErrors[`applicant.${k}`] = v));
    }

    // Main Applicant identity document availability, evaluated against real backend
    // sources only: canonical ApplicationKYCDocuments path, hydrated server file, or a
    // matching AgentCustomerDocument record.
    //
    // These documents have no card or file chooser on this screen (they are reviewed via
    // "Attached Documents"), so a missing one is reported below as a named, actionable
    // message rather than as a field-level error on a control that does not exist.
    const missingAgentIdentityDocs = [
      {
        label: 'Profile Image',
        present: Boolean(
          form.applicant.profileImagePath ||
          applicantPersistedDocs.profile?.exists ||
          agentSourceDocs.profile
        ),
      },
      {
        label: 'Aadhaar',
        present: Boolean(
          form.applicant.aadharDocumentPath ||
          applicantPersistedDocs.aadhaar?.exists ||
          agentSourceDocs.aadhaar
        ),
      },
      {
        label: 'PAN Card',
        present: Boolean(
          form.applicant.panCardPath ||
          applicantPersistedDocs.pan?.exists ||
          agentSourceDocs.pan
        ),
      },
    ]
      .filter((doc) => !doc.present)
      .map((doc) => doc.label);

    form.coApplicants.forEach((co, i) => {
      const coErrs = validateKyc(co);
      if (Object.keys(coErrs).length > 0) {
        Object.entries(coErrs).forEach(([k, v]) => (currentErrors[`coApplicants.${i}.${k}`] = v));
      }
    });
    if (Object.keys(currentErrors).length > 0) {
      setErrors(currentErrors);
      setErrorPopup({
        title: 'Validation Error',
        message: 'Please fill all required KYC fields and upload required documents before continuing.',
        variant: 'validation',
      });
      return;
    }

    // Without the Agent list, a missing document cannot be told apart from a failed load.
    if (missingAgentIdentityDocs.length > 0 && agentSourceDocsError) {
      setErrorPopup({
        title: 'Agent documents could not be loaded',
        message: `${agentSourceDocsError} Reload the documents before continuing.`,
        variant: 'error',
      });
      return;
    }

    // Identity documents are supplied by the Agent and cannot be uploaded from this
    // screen, so the message names exactly what is missing and where it must come from.
    if (missingAgentIdentityDocs.length > 0) {
      setErrorPopup({
        title: 'Agent documents missing',
        message:
          `The Main Applicant ${missingAgentIdentityDocs.join(', ')} ` +
          `${missingAgentIdentityDocs.length > 1 ? 'documents have' : 'document has'} not been uploaded by the Agent. ` +
          'These are reviewed under "Uploaded Documents" and cannot be uploaded from this screen. ' +
          'Please ask the Agent to upload them before continuing.',
        variant: 'validation',
      });
      return;
    }

    // Verification/DocumentType IDs are resolved strictly from loaded master data.
    // If the masters are unavailable there is nothing valid to resolve against, so
    // block here with an accurate message instead of failing later as "invalid status".
    if (!Array.isArray(verificationOptions) || verificationOptions.length === 0) {
      setErrorPopup({
        title: 'Master data unavailable',
        message:
          'Verification Master could not be loaded. Please refresh the page and try again before saving KYC documents.',
        variant: 'error',
      });
      return;
    }

    // Live application id only. `appData.id` is deliberately NOT accepted as a fallback:
    // it is the route/customer identifier and must never stand in for an
    // ApplicationProductDetailsId.
    const applicationProductDetailsId = resolvedProductDetailsId;

    if (!applicationProductDetailsId || isNaN(Number(applicationProductDetailsId))) {
      setErrorPopup({
        title: 'Missing application details',
        message: 'Application product details are not saved yet. Please go back and save Application Details first.',
        variant: 'validation',
      });
      return;
    }

    // Deterministic data-integrity gate: more than one active sequence-0 KYC row for this
    // application is ambiguous. Silently picking one would write identity files to a row
    // Back Office may not read, so the save is blocked instead.
    // The Main Applicant row cannot be identified because the KYC list does not carry
    // applicantSequence. Creating a row here would duplicate an existing one.
    if (mainApplicantKycResolution.sequenceFieldMissing) {
      setErrorPopup({
        title: 'Cannot identify Main Applicant KYC record',
        message:
          'The KYC records returned for this application do not include an applicant sequence, ' +
          'so the Main Applicant record cannot be identified reliably. Saving has been stopped to ' +
          'avoid creating a duplicate KYC record. Please report this to support.',
        variant: 'error',
      });
      return;
    }

    if (mainApplicantKycResolution.ambiguous) {
      const duplicateIds = mainApplicantKycResolution.rows
        .map((r) => r.applicationKYCDocumentId ?? r.ApplicationKYCDocumentId)
        .filter(Boolean)
        .join(', ');
      setErrorPopup({
        title: 'KYC data inconsistency',
        message:
          `This application has ${mainApplicantKycResolution.rows.length} active Main Applicant (sequence 0) KYC records` +
          `${duplicateIds ? ` (IDs: ${duplicateIds})` : ''}. ` +
          'Exactly one is required. Please have this corrected before saving KYC documents.',
        variant: 'error',
      });
      return;
    }

    const savedSection = appData.kycDocuments || {};
    const allPersons = [
      {
        ...form.applicant,
        personType: 'applicant',
        index: null,
        // Main Applicant identity comes exclusively from the live sequence-0 KYC row.
        // No draft/localStorage id precedence and no positional kycRecordsList[0] guess:
        // a wrong row here silently writes identity files to another applicant's record.
        kycDocumentId: mainApplicantKycResolution.id,
        aadharDocumentPath:
          mainApplicantKycResolution.row?.aadharDocumentPath ??
          mainApplicantKycResolution.row?.AadharDocumentPath ??
          null,
        panCardPath:
          mainApplicantKycResolution.row?.panCardPath ??
          mainApplicantKycResolution.row?.PanCardPath ??
          null,
        profileImagePath:
          mainApplicantKycResolution.row?.profileImagePath ??
          mainApplicantKycResolution.row?.ProfileImagePath ??
          null,
      },
      ...form.coApplicants.map((co, i) => {
        const coSeq = i + 1;
        const coRow = (kycRecordsList || []).find((k) => {
          if (!k || k.isActive === false || k.IsActive === false) return false;
          if (isApplicantDocumentTuple(k)) return false;
          const rowProdId = Number(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId);
          if (!Number.isFinite(rowProdId) || rowProdId !== Number(applicationProductDetailsId)) return false;
          const rawSeq = k.applicantSequence ?? k.ApplicantSequence;
          if (rawSeq === undefined || rawSeq === null) return false;
          return Number(rawSeq) === coSeq;
        });

        const resolvedCoKycId =
          (coRow ? Number(coRow.applicationKYCDocumentId ?? coRow.ApplicationKYCDocumentId) : null) ||
          co.kycDocumentId ||
          co.applicationKYCDocumentId ||
          savedSection?.coApplicants?.[i]?.kycDocumentId ||
          savedSection?.coApplicants?.[i]?.applicationKYCDocumentId ||
          null;

        return {
          ...co,
          personType: 'coApplicants',
          index: i,
          kycDocumentId: resolvedCoKycId,
          aadharDocumentPath:
            coRow?.aadharDocumentPath ??
            coRow?.AadharDocumentPath ??
            null,
          panCardPath:
            coRow?.panCardPath ??
            coRow?.PanCardPath ??
            null,
          profileImagePath:
            coRow?.profileImagePath ??
            coRow?.ProfileImagePath ??
            null,
        };
      }),
    ];

    try {
      const token = getAccessToken();
      const authHeaders = {};
      if (token) {
        authHeaders['Authorization'] = `Bearer ${token}`;
      }

      for (const person of allPersons) {
        const resolvedVerificationId = resolveVerificationId(person.verificationStatus);
        if (!resolvedVerificationId) {
          setErrorPopup({
            title: 'Verification status required',
            message: 'Please select a valid verification status.',
            variant: 'validation',
          });
          return;
        }

        const isUpdate = !!person.kycDocumentId;
        const url = isUpdate
          ? `${API_BASE}/ApplicationKYCDocuments/${person.kycDocumentId}`
          : `${API_BASE}/ApplicationKYCDocuments`;
        const expectedSequence = person.personType === 'applicant' ? 0 : (person.index + 1);
        const personLabelForOwnership = person.personType === 'applicant' ? 'the Main Applicant' : `Co-Applicant ${person.index + 1}`;
        let ownerApplicationProductDetailsId = null;
        let ownerApplicantSequence = null;
        let latestRow = null;

        if (!isUpdate && documentEditState.applicable && !applicationEditAllowed) {
          setErrorPopup({
            title: 'Application editing is not available',
            message: `A new KYC record cannot be created for ${personLabelForOwnership}. ${getApplicationEditDeniedMessage(documentEditState)}`,
            variant: 'error',
          });
          return;
        }

        // A previous attempt may have saved identity uploads before a later file failed.
        // Read their current paths before PUT so retrying cannot clear those uploads.
        if (isUpdate) {
          const latestResponse = await apiFetch(url, { headers: authHeaders });
          if (!latestResponse.ok) throw new Error('Could not load current KYC documents before saving. Please retry.');
          const latest = await latestResponse.json();
          const latestProductId = latest.applicationProductDetailsId ?? latest.ApplicationProductDetailsId;
          const latestSequence = latest.applicantSequence ?? latest.ApplicantSequence;
          if (
            Number(latestProductId) !== Number(applicationProductDetailsId)
            || latestSequence === undefined || latestSequence === null
            || Number(latestSequence) !== expectedSequence
          ) {
            setErrorPopup({
              title: 'KYC record ownership mismatch',
              message: `The KYC record ${person.kycDocumentId} does not belong to ${personLabelForOwnership} of the selected application. Please reload the page before saving.`,
              variant: 'error',
            });
            return;
          }
          ownerApplicationProductDetailsId = Number(latestProductId);
          ownerApplicantSequence = Number(latestSequence);
          latestRow = latest;
          person.aadharDocumentPath = latest.aadharDocumentPath ?? latest.AadharDocumentPath ?? null;
          person.panCardPath = latest.panCardPath ?? latest.PanCardPath ?? null;
          person.profileImagePath = latest.profileImagePath ?? latest.ProfileImagePath ?? null;
          if (documentOnlyCorrection) {
            // Manual document metadata comes from the server row, not from the form.
            person.documentPath = latest.documentPath ?? latest.DocumentPath ?? null;
            person.numberOfDocuments = latest.numberOfDocuments ?? latest.NumberOfDocuments ?? 0;
            person.fileSize = latest.fileSize ?? latest.FileSize ?? person.fileSize;
          }
        }

        const numDocs = Number(person.numberOfDocuments) >= 0 ? Number(person.numberOfDocuments) : 0;
        // Existing rows carry the authoritative comma-separated path. Preserve it byte-for-byte
        // on unrelated whole-row updates; only staged/new rows use the backend-compatible parser.
        const authoritativeDocumentPath = isUpdate
          ? (latestRow?.documentPath ?? latestRow?.DocumentPath ?? null)
          : person.documentPath;
        const safeDocumentPath = isUpdate
          ? (authoritativeDocumentPath || null)
          : (documentPaths(authoritativeDocumentPath).join(',') || null);
        person.documentPath = safeDocumentPath;

        const payload = {
          ApplicationProductDetailsId: Number(applicationProductDetailsId),
          ApplicantSequence: person.personType === 'applicant' ? 0 : (person.index + 1),
          AadhaarLastFourDigits: person.aadhaarLast4 || null,
          PANCardNo: person.panCardNo || null,
          DocumentNumber: person.identityDocumentNo || null,
          VerificationId: resolvedVerificationId,
          DocumentTypeId: person.identityDocumentType ? Number(person.identityDocumentType) : null,
          DocumentPath: safeDocumentPath,
          AadharDocumentPath: person.aadharDocumentPath || null,
          PanCardPath: person.panCardPath || null,
          ProfileImagePath: person.profileImagePath || null,
          numberOfDocuments: numDocs,
          CreatedBy: getCurrentRMContext().rmId,
        };
        if (isUpdate) {
          payload.ApplicationKYCDocumentId = Number(person.kycDocumentId);
        }

        let savedData = {};
        if (!documentOnlyCorrection) {
          console.log(`Saving KYC [${isUpdate ? 'PUT' : 'POST'}]:`, payload);

          const response = await apiFetch(url, {
            method: isUpdate ? 'PUT' : 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...authHeaders,
            },
            body: JSON.stringify(payload),
          });

          if (await isApplicationLockedResponse(response)) return;

          if (!response.ok) {
            const errData = await response.json().catch(() => ({}));
            const parsed = parseApiErrorBody(errData, 'Unable to save KYC documents. Please check the form and try again.');
            setErrorPopup({
              title: 'Could not save KYC',
              message: parsed.message,
              details: parsed.items,
              variant: parsed.variant,
            });
            return;
          }

          if (response.status !== 204) {
            const text = await response.text();
            if (text) {
              try {
                savedData = JSON.parse(text);
              } catch {
                /* ignore */
              }
            }
          }
        }
        // The id returned by the create/update call is authoritative for the rest of this
        // Save & Continue cycle. On PUT the server may return 204/no body, in which case
        // the row we just updated (resolved live by sequence) is the correct id.
        const savedId =
          (typeof savedData === 'number' ? savedData : null) ||
          savedData.applicationKYCDocumentId ||
          savedData.ApplicationKYCDocumentId ||
          savedData.id ||
          savedData.Id ||
          savedData?.data?.applicationKYCDocumentId ||
          savedData?.data?.id ||
          (isUpdate ? person.kycDocumentId : null);

        if (savedId) {
          person.kycDocumentId = savedId;
          person.applicationKYCDocumentId = savedId;
        }
        if (!isUpdate) {
          ownerApplicationProductDetailsId = Number(applicationProductDetailsId);
          ownerApplicantSequence = expectedSequence;
        }
        const ownedKycDescriptor = {
          kycDocumentId: person.kycDocumentId,
          ownerApplicationProductDetailsId,
          ownerApplicantSequence,
          applicantSequence: expectedSequence,
        };

        // A newly created row that returns no usable id cannot be targeted for identity
        // uploads. Continuing would upload against `undefined` or an unrelated row.
        if (!person.kycDocumentId) {
          setErrorPopup({
            title: 'KYC record id unavailable',
            message:
              `The KYC record for ${
                person.personType === 'applicant' ? 'the Main Applicant' : `Co-Applicant ${person.index + 1}`
              } was saved but the server did not return its identifier, so documents cannot be attached to it. Please retry.`,
            variant: 'error',
          });
          return;
        }

        // Record progress after every commit so a later failure can be retried.
        const rememberPerson = (current) => {
          Object.assign(person, current);
          setForm((prev) => person.personType === 'applicant'
            ? { ...prev, applicant: { ...prev.applicant, ...current } }
            : { ...prev, coApplicants: prev.coApplicants.map((co, index) => index === person.index ? { ...co, ...current } : co) });
          setKycRecordsList((prev) => {
            const row = { ...(documentOnlyCorrection && latestRow ? latestRow : payload), applicationKYCDocumentId: person.kycDocumentId,
              documentPath: person.documentPath,
              numberOfDocuments: person.numberOfDocuments,
              aadharDocumentPath: person.aadharDocumentPath,
              panCardPath: person.panCardPath, profileImagePath: person.profileImagePath };
            return [...prev.filter((record) => Number(record.applicationKYCDocumentId ?? record.ApplicationKYCDocumentId) !== Number(person.kycDocumentId)), row];
          });
        };
        rememberPerson(person);

        const manualCount = Math.max(0, parseInt(person.numberOfDocuments, 10) || 0);
        const stagedManualSlots = (person.identityDocumentRawFiles || [])
          .slice(0, manualCount)
          .map((file, slotIdx) => (typeof File !== 'undefined' && file instanceof File ? slotIdx : -1))
          .filter((slotIdx) => slotIdx >= 0);
        // The batch upload appends files without a slot identity, so it can never be the exact
        // replacement of a rejected slot. Rejected slots are replaced through /manual/{slot}.
        if (stagedManualSlots.length > 0 && documentEditState.applicable && documentEditState.documentReplacementScope === 'REJECTED_ONLY') {
          setErrorPopup({
            title: 'Document replacement is not authorized',
            message: `New manual documents cannot be added for ${personLabelForOwnership} while only rejected documents may be corrected. Replace the rejected manual document in its own slot instead.`,
            variant: 'error',
          });
          return;
        }
        const unauthorizedManualSlot = stagedManualSlots.find((slotIdx) => !canReplaceDocument({
          ...ownedKycDescriptor,
          manualDocumentIndex: slotIdx,
          rejectedDocumentType: 'MANUAL',
        }));
        if (unauthorizedManualSlot !== undefined) {
          setErrorPopup({
            title: 'Document replacement is not authorized',
            message: documentEditState.documentsReason
              || `Manual Document ${unauthorizedManualSlot + 1} for ${personLabelForOwnership} cannot be uploaded for the selected application.`,
            variant: 'error',
          });
          return;
        }

        const recordUrl = API_BASE + '/ApplicationKYCDocuments/' + person.kycDocumentId;
        const readRecord = async () => {
          const result = await apiFetch(recordUrl, { headers: authHeaders });
          if (!result.ok) throw new Error('Could not verify saved KYC documents. Please retry.');
          return result.json();
        };
        await persistManualUploads({
          person,
          upload: async (body) => {
            const result = await apiFetch(recordUrl + '/upload', { method: 'POST', headers: authHeaders, body });
            if (await isApplicationLockedResponse(result)) {
              const lockedError = new Error('This application is locked and can no longer be changed.');
              lockedError.applicationLocked = true;
              throw lockedError;
            }
            if (!result.ok) throw new Error('A document upload failed. Your file is still selected; please retry.');
            return result.status === 204 ? null : result.json().catch(() => null);
          },
          read: readRecord,
          onCommitted: rememberPerson,
        }).catch((error) => {
          if (error?.manualUploadUncertain) {
            manualUploadUncertainRef.current = true;
            setErrorPopup({
              title: 'Manual document upload needs reconciliation',
              message: error.message,
              variant: 'error',
            });
            throw error;
          }
          throw error;
        });

        // Step 2a: Identity documents (Profile Image, Aadhaar, PAN) promotion/upload across all applicant sequences
        // Priority:
        // 1. RM explicitly selected fresh File -> use RM File
        // 2. Existing canonical ApplicationKYCDocuments path exists -> preserve existing
        // 3. Matching real AgentCustomerDocument for this sequence exists -> download actual bytes and promote
        // 4. Neither exists -> skip (validation already checked required docs)
        const isApplicant = person.personType === 'applicant';
        const personSeq = isApplicant ? 0 : (person.index + 1);
        const personLabel = isApplicant ? 'Main Applicant' : `Co-Applicant ${person.index + 1}`;
        const coIdx = person.index;

        if (person.kycDocumentId) {
          const identityDocTypes = [
            { key: 'profile', route: 'profile-image', canonicalField: 'profileImagePath', targetName: 'Profile Image' },
            { key: 'aadhaar', route: 'aadhar', canonicalField: 'aadharDocumentPath', targetName: 'Aadhaar' },
            { key: 'pan', route: 'pan', canonicalField: 'panCardPath', targetName: 'PAN Card' },
          ];
          let anyIdentityFileUploaded = false;

          for (const { key, route, canonicalField, targetName } of identityDocTypes) {
            let effectiveFile = isApplicant ? applicantDocs[key] : (coApplicantDocs[coIdx]?.[key] || null);
            const canonicalPath = person[canonicalField];
            const hasCanonicalPath = Boolean(
              canonicalPath &&
              typeof canonicalPath === 'string' &&
              canonicalPath.trim() !== ''
            );
            const persistedDoc = isApplicant ? applicantPersistedDocs[key] : (coApplicantPersistedDocs[coIdx]?.[key] || null);
            // Agent documents belong to the Main Applicant only and are never copied into the
            // application KYC automatically; they stay in AgentCustomerDocument until the RM
            // explicitly replaces one from "Uploaded Documents".
            const agentDoc = isApplicant ? (agentSourceDocs[key] || agentSourceDocs[0]?.[key]) : null;
            let currentAgentDoc = null;

            // Only a file the RM explicitly selected is written; an existing canonical file is kept.
            if (effectiveFile instanceof File) {
              if (isApplicant && !hasCanonicalPath && agentDoc) currentAgentDoc = agentDoc;
            } else {
              continue;
            }

            if (!canReplaceDocument({
              ...ownedKycDescriptor,
              ...(currentAgentDoc ? {
                agentCustomerDocumentId: currentAgentDoc.agentCustomerDocumentId ?? currentAgentDoc.AgentCustomerDocumentId ?? currentAgentDoc.id,
                ownerAgentCustomerId: currentAgentDoc.agentCustomerId ?? currentAgentDoc.AgentCustomerId ?? currentAgentDoc.sourceAgentCustomerId,
              } : {}),
              rejectedDocumentType: normalizeToCanonicalCategory(key),
            })) {
              setErrorPopup({
                title: 'Document replacement is not authorized',
                message: documentEditState.documentsReason || 'This document cannot be uploaded or replaced for the selected application.',
                variant: 'error',
              });
              return;
            }

            if (key === 'profile') {
              try {
                effectiveFile = await normalizeProfileImageFile(effectiveFile);
              } catch (imageError) {
                setErrorPopup({
                  title: 'Profile Image Upload Failed',
                  message: imageError.message || 'Please select a JPG, JPEG, or PNG profile image.',
                  variant: 'validation',
                });
                return;
              }
            }

            anyIdentityFileUploaded = true;
            const isReplacement = hasCanonicalPath;
            const uploadMethod = isReplacement ? 'PUT' : 'POST';
            const uploadUrl = `${API_BASE}/ApplicationKYCDocuments/${person.kycDocumentId}/${route}`;
            const formData = new FormData();
            formData.append('file', effectiveFile);

            const uploadHeaders = {};
            if (token) uploadHeaders['Authorization'] = `Bearer ${token}`;

            let uploadResponse = await apiFetch(uploadUrl, {
              method: uploadMethod,
              headers: uploadHeaders,
              body: formData,
            });
            // A locked application ends the save: no fallback method and no further writes.
            // Selected files stay staged so nothing the RM chose is lost.
            if (await isApplicationLockedResponse(uploadResponse)) return;

            if (!uploadResponse.ok) {
              const uploadErrText = await uploadResponse.text().catch(() => '');
              let errorBody = {};
              try {
                errorBody = uploadErrText ? JSON.parse(uploadErrText) : {};
              } catch {
                errorBody = { message: uploadErrText };
              }
              const parsed = parseApiErrorBody(
                errorBody,
                `${personLabel} ${targetName} upload failed with HTTP ${uploadResponse.status}.`
              );
              setErrorPopup({
                title: 'Identity Document Upload Failed',
                message: parsed.message || uploadErrText || `${personLabel} ${targetName} upload failed with HTTP ${uploadResponse.status}.`,
                details: parsed.items,
                variant: parsed.variant || 'error',
              });
              return;
            }

            // ── Live persistence verification ──────────────────────────────
            let verifiedRow = null;
            try {
              const verifyRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${person.kycDocumentId}`, {
                headers: authHeaders,
              });
              if (!verifyRes.ok) {
                throw new Error(`KYC record could not be re-read (HTTP ${verifyRes.status}).`);
              }
              verifiedRow = await verifyRes.json();
            } catch (verifyErr) {
              setErrorPopup({
                title: 'Document Persistence Not Confirmed',
                message:
                  `${personLabel} ${targetName} was uploaded but the saved KYC record could not be re-read to confirm it. ` +
                  `${verifyErr.message || ''}`.trim(),
                variant: 'error',
              });
              return;
            }

            const verifiedProduct = verifiedRow?.applicationProductDetailsId ?? verifiedRow?.ApplicationProductDetailsId;
            const verifiedSequence = verifiedRow?.applicantSequence ?? verifiedRow?.ApplicantSequence;
            const verifiedId = verifiedRow?.applicationKYCDocumentId ?? verifiedRow?.ApplicationKYCDocumentId;
            if (Number(verifiedId) !== Number(person.kycDocumentId)
              || Number(verifiedProduct) !== Number(applicationProductDetailsId)
              || Number(verifiedSequence) !== Number(personSeq)) {
              setErrorPopup({
                title: 'Document Persistence Not Confirmed',
                message: `${personLabel} ${targetName} was uploaded, but the returned KYC record does not match this product and applicant. Save has been stopped.`,
                variant: 'error',
              });
              return;
            }
            const verifiedPath = readCanonicalIdentityPath(verifiedRow, key);
            const identityResponseBody = await uploadResponse.clone().json().catch(() => null);
            const identityResponsePath = identityResponseBody?.path
              ?? identityResponseBody?.Path
              ?? identityResponseBody?.filePath
              ?? identityResponseBody?.FilePath
              ?? null;
            if (identityResponsePath && String(identityResponsePath).replace(/\\/g, '/').trim()
              !== String(verifiedPath || '').replace(/\\/g, '/').trim()) {
              setErrorPopup({
                title: 'Document Persistence Not Confirmed',
                message: `${personLabel} ${targetName} returned a path that does not match the authoritative KYC record. Save has been stopped.`,
                variant: 'error',
              });
              return;
            }

            if (!verifiedPath) {
              setErrorPopup({
                title: 'Document Not Saved',
                message:
                  `${personLabel} ${targetName} upload returned success, but the KYC record (ID ${person.kycDocumentId}) ` +
                  `still has no stored ${key === 'profile' ? 'ProfileImagePath' : key === 'aadhaar' ? 'AadharDocumentPath' : 'PanCardPath'}. ` +
                  'The file was not persisted, so Back Office would show it as Not Uploaded. Save has been stopped.',
                variant: 'error',
              });
              return;
            }

            // Reflect the verified backend value into the working record.
            if (key === 'profile') person.profileImagePath = verifiedPath;
            else if (key === 'aadhaar') person.aadharDocumentPath = verifiedPath;
            else if (key === 'pan') person.panCardPath = verifiedPath;

            rememberPerson(person);

            // Preview refresh only after persistence is confirmed.
            try {
              const getDocRes = await apiFetch(`${API_BASE}/ApplicationKYCDocuments/${person.kycDocumentId}/${route}`, {
                headers: uploadHeaders,
              });
              if (getDocRes.ok) {
                const blob = await getDocRes.blob();
                if (blob && blob.size > 0) {
                  const blobUrl = URL.createObjectURL(blob);
                  activeBlobUrlsRef.current.push(blobUrl);
                  if (isApplicant) {
                    setApplicantPersistedDocs((prev) => ({
                      ...prev,
                      [key]: {
                        exists: true,
                        fileName: effectiveFile.name,
                        blobUrl,
                        mimeType: blob.type || effectiveFile.type,
                        size: blob.size || effectiveFile.size,
                        documentPath: verifiedPath,
                      },
                    }));
                  } else {
                    setCoApplicantPersistedDocs((prev) =>
                      updateApplicantSlot(prev, coIdx, key, {
                        exists: true,
                        fileName: effectiveFile.name,
                        blobUrl,
                        mimeType: blob.type || effectiveFile.type,
                        size: blob.size || effectiveFile.size,
                        documentPath: verifiedPath,
                      })
                    );
                  }
                }
              }
            } catch (getErr) {
              console.warn(`Failed to refresh ${personLabel} ${key} preview after upload:`, getErr);
            }

            if (isApplicant) {
              setApplicantDocs((prev) => ({ ...prev, [key]: null }));
            } else {
              setCoApplicantDocs((prev) => clearUploadedSlot(prev, coIdx, key, effectiveFile));
            }
          }

          if (anyIdentityFileUploaded) {
            const refreshedKycResponse = await apiFetch(
              `${API_BASE}/ApplicationKYCDocuments/${person.kycDocumentId}`,
              { headers: authHeaders }
            );
            if (refreshedKycResponse.ok) {
              const latestKyc = await refreshedKycResponse.json();
              person.aadharDocumentPath =
                readCanonicalIdentityPath(latestKyc, 'aadhaar') || person.aadharDocumentPath || null;
              person.panCardPath =
                readCanonicalIdentityPath(latestKyc, 'pan') || person.panCardPath || null;
              person.profileImagePath =
                readCanonicalIdentityPath(latestKyc, 'profile') || person.profileImagePath || null;
              rememberPerson(person);
            }
          }

          // Step 2b: Financial Documents (Salary Slip / Bank Statement)
          const financialDocTypes = [
            { key: 'salarySlip', targetName: 'Salary Slip' },
            { key: 'bankStatement', targetName: 'Bank Statement' },
          ];

          const currentRm = getCurrentRMContext();
          const currentUser = (() => {
            try {
              return JSON.parse(localStorage.getItem('sivels_currentUser') || '{}');
            } catch {
              return {};
            }
          })();
          const uploadedBy =
            currentRm?.rmId ||
            currentUser?.userId ||
            currentUser?.id ||
            currentUser?.rmId ||
            Number(localStorage.getItem('userId')) ||
            Number(localStorage.getItem('rmId')) ||
            null;

          for (const { key, targetName } of financialDocTypes) {
            const docTypeId = resolveDocumentTypeId(documentTypeOptions, targetName);
            if (!docTypeId) continue;

            const effectiveFile = isApplicant ? applicantDocs[key] : (coApplicantDocs[coIdx]?.[key] || null);
            // Only a file the RM explicitly selected is written. Agent documents are never
            // copied into the application tuple automatically.
            if (!(effectiveFile instanceof File)) continue;

            // Check if application-level tuple already exists. null is the confirmed
            // "no active document" answer; any other failure stops the save.
            let existingTuple = null;
            try {
              const lookup = await rmCustomerService.getApplicantDocument(applicationProductDetailsId, personSeq, docTypeId);
              existingTuple = lookup ? (lookup?.data ?? lookup?.value ?? lookup) : null;
            } catch {
              setErrorPopup({
                title: 'Financial Document Not Saved',
                message: `${personLabel} ${targetName} could not be checked before upload. Please retry.`,
                variant: 'error',
              });
              return;
            }
            if (existingTuple && !isExactApplicantDocumentTuple(existingTuple, applicationProductDetailsId, personSeq, docTypeId)) {
              setErrorPopup({
                title: 'Financial Document Not Saved',
                message: `The stored ${targetName} record does not match ${personLabel} on this application.`,
                variant: 'error',
              });
              return;
            }

            // The backend chooses POST vs PUT by active tuple identity, not by whether
            // the existing row already has a file path.
            const hasTuple = Boolean(existingTuple);

            // The write target is the (product, sequence, type) tuple, identified by the row the
            // server returned with exactly those ownership fields.
            const tupleId = existingTuple
              ? (existingTuple.applicationKYCDocumentId ?? existingTuple.ApplicationKYCDocumentId)
              : null;
            const financialAgentDoc = isApplicant && !hasTuple
              ? (agentSourceDocs[key] || agentSourceDocs[0]?.[key] || null)
              : null;
            if (!canReplaceDocument({
              applicantSequence: personSeq,
              documentTypeId: docTypeId,
              rejectedDocumentType: normalizeToCanonicalCategory(key),
              ...(tupleId ? {
                kycDocumentId: tupleId,
                ownerApplicationProductDetailsId: existingTuple.applicationProductDetailsId ?? existingTuple.ApplicationProductDetailsId,
                ownerApplicantSequence: existingTuple.applicantSequence ?? existingTuple.ApplicantSequence,
              } : {}),
              ...(financialAgentDoc ? {
                agentCustomerDocumentId: financialAgentDoc.agentCustomerDocumentId ?? financialAgentDoc.AgentCustomerDocumentId ?? financialAgentDoc.id,
                ownerAgentCustomerId: financialAgentDoc.agentCustomerId ?? financialAgentDoc.AgentCustomerId ?? financialAgentDoc.sourceAgentCustomerId,
              } : {}),
            })) {
              setErrorPopup({
                title: 'Document replacement is not authorized',
                message: documentEditState.documentsReason || 'This document cannot be uploaded or replaced for the selected application.',
                variant: 'error',
              });
              return;
            }

            const rawVerificationValue =
              person.verificationId ||
              person.VerificationId ||
              person.verificationStatus ||
              null;
            const resolvedFinVerificationId = resolveVerificationId(rawVerificationValue) || resolvedVerificationId;

            if (!resolvedFinVerificationId) {
              setErrorPopup({
                title: 'Verification Status Required',
                message: `Verification Status must be selected for ${personLabel} before uploading financial documents.`,
                variant: 'validation',
              });
              return;
            }

            const uploadUrl = `${API_BASE}/ApplicationKYCDocuments/applicant-document/upload`;
            const formData = new FormData();
            formData.append('file', effectiveFile);
            formData.append('applicationProductDetailsId', String(applicationProductDetailsId));
            formData.append('applicantSequence', String(personSeq));
            formData.append('documentTypeId', String(docTypeId));
            formData.append('verificationId', String(resolvedFinVerificationId));
            if (uploadedBy) formData.append('uploadedBy', String(uploadedBy));

            const uploadHeaders = {};
            if (token) uploadHeaders['Authorization'] = `Bearer ${token}`;

            const uploadResponse = await apiFetch(uploadUrl, {
              method: hasTuple ? 'PUT' : 'POST',
              headers: uploadHeaders,
              body: formData,
            });
            if (await isApplicationLockedResponse(uploadResponse)) return;

            if (!uploadResponse.ok) {
              const uploadErrText = await uploadResponse.text().catch(() => '');
              let errorBody = {};
              try {
                errorBody = uploadErrText ? JSON.parse(uploadErrText) : {};
              } catch {
                errorBody = { message: uploadErrText };
              }
              const parsed = parseApiErrorBody(
                errorBody,
                `${personLabel} ${targetName} upload failed with HTTP ${uploadResponse.status}.`
              );
              setErrorPopup({
                title: 'Financial Document Upload Failed',
                message: parsed.message || uploadErrText || `${personLabel} ${targetName} upload failed with HTTP ${uploadResponse.status}.`,
                details: parsed.items,
                variant: parsed.variant || 'error',
              });
              return;
            }

            // Refresh the stored application-level document so the UI shows the saved server file
            try {
              const getDocRes = await apiFetch(
                `${API_BASE}/ApplicationKYCDocuments/applicant-document?applicationProductDetailsId=${applicationProductDetailsId}&applicantSequence=${personSeq}&documentTypeId=${docTypeId}`,
                { headers: uploadHeaders }
              );
              if (!getDocRes.ok) throw new Error(`Saved ${targetName} could not be re-read (HTTP ${getDocRes.status}).`);
              const docRecord = await getDocRes.json();
              if (!isExactApplicantDocumentTuple(docRecord, applicationProductDetailsId, personSeq, docTypeId)) {
                throw new Error(`Saved ${targetName} does not match this product, applicant and document type.`);
              }
              const savedPath = docRecord?.documentPath || docRecord?.DocumentPath || null;
              if (savedPath) {
                  const cleanPath = savedPath.replace(/\\/g, '/').replace(/^\/+/, '');
                  const dlRes = await apiFetch(
                    `${API_BASE}/ApplicationKYCDocuments/download?path=${encodeURIComponent(cleanPath)}`,
                    { headers: uploadHeaders }
                  );
                  if (dlRes.ok) {
                    const blob = await dlRes.blob();
                    if (blob && blob.size > 0) {
                      const blobUrl = URL.createObjectURL(blob);
                      activeBlobUrlsRef.current.push(blobUrl);
                      if (isApplicant) {
                        setApplicantPersistedDocs((prev) => ({
                          ...prev,
                          [key]: {
                            exists: true,
                            fileName: effectiveFile.name,
                            blobUrl,
                            mimeType: blob.type || effectiveFile.type,
                            size: blob.size || effectiveFile.size,
                            documentPath: savedPath,
                            documentTypeId: docTypeId,
                            applicantSequence: 0,
                          },
                        }));
                        setApplicantDocs((prev) => ({ ...prev, [key]: null }));
                      } else {
                        setCoApplicantPersistedDocs((prev) =>
                          updateApplicantSlot(prev, coIdx, key, {
                            exists: true,
                            fileName: effectiveFile.name,
                            blobUrl,
                            mimeType: blob.type || effectiveFile.type,
                            size: blob.size || effectiveFile.size,
                            documentPath: savedPath,
                            documentTypeId: docTypeId,
                            applicantSequence: personSeq,
                          })
                        );
                        setCoApplicantDocs((prev) => clearUploadedSlot(prev, coIdx, key, effectiveFile));
                      }
                    }
                  }
                }
            } catch (getErr) {
              setErrorPopup({
                title: 'Financial Document Persistence Not Confirmed',
                message: `${personLabel} ${targetName} was uploaded, but the authoritative document record could not be confirmed. ${getErr.message || ''}`.trim(),
                variant: 'error',
              });
              return;
            }
          }
        }
      }

      const updatedForm = {
        applicant: {
          ...form.applicant,
          kycDocumentId:
            form.applicant.kycDocumentId ||
            form.applicant.applicationKYCDocumentId ||
            allPersons[0]?.kycDocumentId ||
            allPersons[0]?.applicationKYCDocumentId ||
            appData.kycDocuments?.applicant?.kycDocumentId ||
            appData.kycDocuments?.applicant?.applicationKYCDocumentId ||
            appData.sections?.kycDocuments?.applicant?.kycDocumentId ||
            appData.sections?.kycDocuments?.applicant?.applicationKYCDocumentId ||
            null,
          applicationKYCDocumentId:
            form.applicant.applicationKYCDocumentId ||
            form.applicant.kycDocumentId ||
            allPersons[0]?.applicationKYCDocumentId ||
            allPersons[0]?.kycDocumentId ||
            appData.kycDocuments?.applicant?.applicationKYCDocumentId ||
            appData.kycDocuments?.applicant?.kycDocumentId ||
            appData.sections?.kycDocuments?.applicant?.applicationKYCDocumentId ||
            appData.sections?.kycDocuments?.applicant?.kycDocumentId ||
            null,
          numberOfDocuments: Number(allPersons[0].numberOfDocuments) || 0,
          documentPath: allPersons[0].documentPath || null,
          aadharDocumentPath: allPersons[0].aadharDocumentPath || form.applicant.aadharDocumentPath || null,
          panCardPath: allPersons[0].panCardPath || form.applicant.panCardPath || null,
          profileImagePath: allPersons[0].profileImagePath || form.applicant.profileImagePath || null,
          manualDocuments: allPersons[0].manualDocuments || '',
          identityDocumentFiles: allPersons[0].identityDocumentFiles || [],
          identityDocumentCount: String(allPersons[0].numberOfDocuments || 0),
          fileSize: allPersons[0].fileSize || null,
          identityDocumentRawFiles: [],
        },
        coApplicants: form.coApplicants.map((co, i) => {
          const rawCoDocPath = allPersons[i + 1]?.documentPath || co.documentPath;
          const coNumDocs = Number(allPersons[i + 1]?.numberOfDocuments ?? co.numberOfDocuments) || 0;
          return {
            ...co,
            kycDocumentId: allPersons[i + 1]?.kycDocumentId || co.kycDocumentId || co.applicationKYCDocumentId,
            applicationKYCDocumentId: allPersons[i + 1]?.kycDocumentId || co.kycDocumentId || co.applicationKYCDocumentId,
            numberOfDocuments: coNumDocs,
            documentPath: rawCoDocPath || null,
            aadharDocumentPath: allPersons[i + 1]?.aadharDocumentPath || co.aadharDocumentPath || null,
            panCardPath: allPersons[i + 1]?.panCardPath || co.panCardPath || null,
            profileImagePath: allPersons[i + 1]?.profileImagePath || co.profileImagePath || null,
            manualDocuments: allPersons[i + 1]?.manualDocuments || co.manualDocuments || '',
            identityDocumentFiles: allPersons[i + 1]?.identityDocumentFiles || co.identityDocumentFiles || [],
            identityDocumentCount: String(coNumDocs),
            fileSize: allPersons[i + 1]?.fileSize || co.fileSize || null,
            identityDocumentRawFiles: [],
          };
        }),
      };

      saveApplication(appId, buildSectionUpdate(appData, 'kycDocuments', updatedForm));
      invalidateApplicationDocumentHistory(resolvedProductDetailsId);

      navigate(wizard.buildStepPath(nextWizardStep));
    } catch (err) {
      if (err?.applicationLocked) return;
      if (err?.manualUploadUncertain) return;
      console.error('Error saving KYC:', err);
      setErrorPopup({
        title: 'Connection error',
        message: err.message || 'Network error while saving KYC documents. Please try again.',
        variant: 'error',
      });
    }
  };

  const handleBack = () => {
    const previousWizardStep = wizard.getPreviousStep('kyc-documents');
    if (previousWizardStep) {
      navigate(wizard.buildStepPath(previousWizardStep, { mode: isViewMode ? 'view' : '' }), { state: location.state });
    }
  };

  const buildGuarantorRoute = (mode = '') => {
    const path = ROUTES.GUARANTOR.replace(':applicationId', encodeURIComponent(appId));
    const params = new URLSearchParams();
    if (resolvedProductDetailsId) params.set('applicationProductDetailsId', String(resolvedProductDetailsId));
    const targetMode = mode || (isViewMode ? 'view' : '');
    const flow = searchParams.get('flow');
    if (targetMode) params.set('mode', targetMode);
    if (targetMode === 'view') params.set('returnMode', applicationFieldsReadOnly ? 'view' : 'edit');
    if (flow) params.set('flow', flow);
    return `${path}?${params.toString()}`;
  };

  const handleAddGuarantor = () => {
    // Preserve only the current RM draft in the existing session-scoped draft store.
    // This does not call an API or submit applicant/co-applicant KYC changes.
    if (!isViewMode) {
      saveApplication(appId, buildSectionUpdate(appData, 'kycDocuments', form));
    }
    navigate(buildGuarantorRoute());
  };

  const viewingPersonTitle =
    viewingDocsFor === 'applicant'
      ? 'Applicant'
      : viewingDocsFor !== null
      ? `Co-Applicant ${viewingDocsFor + 1}`
      : '';

  return (
    <>
      <ErrorPopup
        show={!!errorPopup}
        title={errorPopup?.title}
        message={errorPopup?.message}
        details={errorPopup?.details}
        variant={errorPopup?.variant}
        onClose={() => setErrorPopup(null)}
      />
      <WizardSectionLayout
        appId={appId}
        appData={appData}
        steps={APPLICATION_WIZARD_STEPS}
        activeStep={2}
        lockArea="documents"
        title="Step 2: KYC Documents"
        subtitle="Capture Aadhaar, PAN and identity document details. Validate Aadhaar using OTP where required."
        backLabel="Back to Application Details"
        continueLabel={isViewMode ? 'Next' : isSaving ? 'Saving documents…' : 'Save & Continue'}
        onBack={handleBack}
        onContinue={handleContinue}
        onStepClick={(step) => navigate(wizard.buildStepPath(step, { mode: isViewMode ? 'view' : '' }))}
        headerAction={
          <Button
            variant="secondary"
            size="sm"
            icon={ArrowLeftIcon ? <ArrowLeftIcon size={14} /> : null}
            onClick={handleBack}
          >
            Back to Application Details
          </Button>
        }
        footerHint={`KYC details are stored for ${
          activeCount > 1 ? `${activeCount} applicant records` : 'the applicant record'
        } on the same application.`}
      >
        <fieldset disabled={isSaving} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <KycCard
          title="Applicant KYC"
          person={form.applicant}
          isCoApplicant={false}
           isReadOnly={applicationFieldsReadOnly}
           isDocumentReadOnly={documentPermissionUnavailable}
           applicantSequence={0}
           canReplaceDocument={canReplaceDocument}
          applicantDocs={applicantDocs}
          applicantPersistedDocs={applicantPersistedDocs}
          agentSourceDocs={agentSourceDocs}
          onApplicantDocChange={handleApplicantDocChange}
          onApplicantDocRemove={handleApplicantDocRemove}
          onViewLocalFile={handleViewLocalFile}
          onViewPersistedDoc={handleViewPersistedDoc}
          onViewAgentDoc={handleViewAgentDoc}
          onReplacePersistedSlot={(slotIdx, file) => handleReplacePersistedManualSlot('applicant', null, slotIdx, file)}
          onChange={(field, value) => updatePerson('applicant', field, value)}
          onEnsureKycRecordId={() => ensureKycRecordId('applicant')}
          onViewDocuments={() => handleOpenDocsModal('applicant')}
          onOpenCustomerProof={(verification) => setCustomerProofFor({ target: 'applicant', verification })}
          documentTypeOptions={documentTypeOptions}
          verificationOptions={verificationOptions}
          isLoadingMasters={isLoadingMasters}
          errors={Object.fromEntries(
            Object.entries(errors)
              .filter(([key]) => key.startsWith('applicant.'))
              .map(([key, value]) => [key.split('.').slice(1).join('.'), value])
          )}
        />

        {activeCount > 0 &&
          form.coApplicants.map((person, index) => (
            <KycCard
              key={`co-kyc-${index}`}
              title={`Co-Applicant ${index + 1} KYC`}
              person={person}
              isCoApplicant={true}
               isReadOnly={applicationFieldsReadOnly}
               isDocumentReadOnly={documentPermissionUnavailable}
               applicantSequence={index + 1}
               canReplaceDocument={canReplaceDocument}
              coApplicantDocs={coApplicantDocs[index]}
              coApplicantPersistedDocs={coApplicantPersistedDocs[index]}
              onCoApplicantDocChange={(docType, file) => handleCoApplicantDocChange(index, docType, file)}
              onCoApplicantDocRemove={(docType) => handleCoApplicantDocRemove(index, docType)}
              onViewLocalFile={handleViewLocalFile}
              onViewPersistedDoc={handleViewPersistedDoc}
              onReplacePersistedSlot={(slotIdx, file) => handleReplacePersistedManualSlot('coApplicants', index, slotIdx, file)}
              onChange={(field, value) => updatePerson('coApplicants', field, value, index)}
              onEnsureKycRecordId={() => ensureKycRecordId('coApplicants', index)}
              onOpenCustomerProof={(verification) => setCustomerProofFor({ target: index, verification })}
              documentTypeOptions={documentTypeOptions}
              verificationOptions={verificationOptions}
              isLoadingMasters={isLoadingMasters}
              employmentTypeDocMappings={employmentTypeDocMappings}
              coApplicantEmploymentTypeId={getCoApplicantEmploymentTypeId(index)}
              errors={Object.fromEntries(
                Object.entries(errors)
                  .filter(([key]) => key.startsWith(`coApplicants.${index}.`))
                  .map(([key, value]) => [key.split('.').slice(2).join('.'), value])
              )}
            />
          ))}
        </fieldset>

        <GuarantorSection
          applicationProductDetailsId={resolvedProductDetailsId}
          agentCustomerId={appData?.agentCustomerId || appId}
          canEditApplication={!applicationFieldsReadOnly}
          canReplaceDocuments={
            !isViewMode &&
            (!documentEditState.applicable || documentEditState.canReplaceDocuments === true)
          }
          documentTypeOptions={documentTypeOptions}
          readOnly={isViewMode}
          summaryOnly
          onAdd={handleAddGuarantor}
          onView={() => navigate(buildGuarantorRoute('view'))}
          onEdit={() => navigate(buildGuarantorRoute())}
        />
      </WizardSectionLayout>

      {/* ===================================================================
          DOCUMENTS PREVIEW GALLERY MODAL
      ==================================================================== */}
      <Modal
        show={viewingDocsFor !== null}
        onHide={handleCloseDocsModal}
        title={`${viewingPersonTitle} - Uploaded Documents`}
        size="lg"
        footer={
          <Button variant="primary" onClick={handleCloseDocsModal}>
            Done
          </Button>
        }
      >
        {/* Loading state */}
        {isLoadingDocs && (
          <div className="kyc-docs-loading">
            <div className="kyc-docs-spinner" />
            <span className="kyc-docs-loading-text">Loading documents...</span>
          </div>
        )}

        {/* Error state */}
        {!isLoadingDocs && docsLoadError && (
          <div className="kyc-docs-empty" style={{ borderColor: '#fca5a5', backgroundColor: '#fff5f5' }}>
            <div className="kyc-docs-empty-icon" style={{ backgroundColor: '#fee2e2', color: '#dc2626' }}>
              <AlertCircle size={24} />
            </div>
            <p className="kyc-docs-empty-title" style={{ color: '#b91c1c' }}>
              {docsLoadError}
            </p>
            <Button
              variant="outline"
              size="sm"
              icon={<RefreshCw size={13} />}
              onClick={() => {
                if (viewingDocsFor === 'applicant') {
                  loadCustomerDocuments();
                } else if (typeof viewingDocsFor === 'number') {
                  loadCoApplicantDocuments(viewingDocsFor);
                }
              }}
            >
              Retry Loading
            </Button>
          </div>
        )}

        {/* Empty state */}
        {!isLoadingDocs && !docsLoadError && customerDocs.length === 0 && (
          <div className="kyc-docs-empty">
            <div className="kyc-docs-empty-icon">
              <FolderOpen size={24} />
            </div>
            <p className="kyc-docs-empty-title">
              {viewingDocsFor === 'applicant'
                ? 'No documents uploaded for this applicant'
                : 'No documents uploaded for this Co-Applicant'}
            </p>
            <p className="kyc-docs-empty-desc">
              {viewingDocsFor === 'applicant'
                ? 'Customer has not submitted any KYC or verification documents yet.'
                : 'No KYC or verification documents have been uploaded for this Co-Applicant yet.'}
            </p>
          </div>
        )}

        {/* Tabs for Original vs Updated Documents */}
        {!isLoadingDocs && !docsLoadError && customerDocs.length > 0 && (
          <div className="kyc-docs-tabs-nav">
            <button
              type="button"
              className={`kyc-docs-tab-btn ${activeDocsTab === 'original' ? 'kyc-docs-tab-btn--active' : ''}`}
              onClick={() => setActiveDocsTab('original')}
            >
              <span>Original Documents</span>
              <span className="kyc-docs-tab-count">{originalDocs.length}</span>
            </button>
            <button
              type="button"
              className={`kyc-docs-tab-btn ${activeDocsTab === 'updated' ? 'kyc-docs-tab-btn--active' : ''}`}
              onClick={() => setActiveDocsTab('updated')}
            >
              <span>Updated Documents</span>
              <span className="kyc-docs-tab-count">{updatedDocs.length}</span>
            </button>
          </div>
        )}

        <input
          ref={modalReplaceInputRef}
          type="file"
          style={{ display: 'none' }}
          onChange={handleModalReplacementFileChange}
        />
        {modalReplace.notice && !isLoadingDocs && (
          <p className="kyc-docs-empty-desc" role="status" style={{ color: '#15803d', margin: '0 0 8px' }}>
            {modalReplace.notice}
          </p>
        )}

        {/* Original Documents Tab Content */}
        {!isLoadingDocs && customerDocs.length > 0 && activeDocsTab === 'original' && (
          <div className="kyc-docs-grid">
            {originalDocs.map((doc) => {
              const isPdf = doc.fileType === 'pdf';
              const isZip = doc.fileType === 'zip';

              return (
                <div key={doc.id || doc.agentCustomerDocumentId} className="kyc-doc-card">
                  <div className="kyc-doc-header">
                    <div className="kyc-doc-title-row">
                      <span className="kyc-doc-type-label" title={doc.documentTypeName}>
                        {doc.documentTypeName}
                      </span>
                      <div className="kyc-doc-badges-group">
                        <span className="kyc-doc-badge kyc-doc-badge--original">
                          {doc.isPending ? 'Not saved' : 'Original'}
                        </span>
                        {doc.status && doc.status !== 'Active' && (
                          <span className={`kyc-doc-badge ${
                            doc.status === 'ReturnedToRM' ? 'kyc-doc-badge--returned' :
                            doc.status === 'Verified' ? 'kyc-doc-badge--verified' :
                            'kyc-doc-badge--resubmitted'
                          }`}>
                            {doc.status === 'ReturnedToRM' ? 'Returned to RM' : doc.status}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="kyc-doc-filename" title={doc.fileName}>
                      {doc.fileName}
                    </span>
                    {doc.createdAt && (
                      <span className="kyc-doc-date">
                        <Clock size={11} />
                        <span>{formatUploadDate(doc.createdAt)}</span>
                      </span>
                    )}
                  </div>

                  {/* Failed or unavailable individual download */}
                  {doc.isHistoricalUnavailable ? (
                    <div className="kyc-doc-error-card" style={{ backgroundColor: '#fffbeb', borderColor: '#fef3c7' }}>
                      <AlertCircle size={18} color="#d97706" />
                      <span className="kyc-doc-error-text" style={{ color: '#92400e', fontSize: '11.5px', textAlign: 'center', padding: '0 8px' }}>
                        Previous version file is no longer available on the server.
                      </span>
                    </div>
                  ) : doc.error ? (
                    <div className="kyc-doc-error-card">
                      <AlertCircle size={18} color="#dc2626" />
                      <span className="kyc-doc-error-text">{doc.error || 'Preview unavailable'}</span>
                    </div>
                  ) : doc.isLegacyFallback ? (
                    <div className="kyc-doc-legacy-card">
                      <AlertCircle size={20} color="#d97706" />
                      <span className="kyc-doc-legacy-text">
                        Prior version path was not recorded for this legacy entry.
                      </span>
                    </div>
                  ) : isZip ? (
                    <div className="kyc-doc-zip-card">
                      <div className="kyc-doc-zip-icon-wrap">
                        <FolderArchive size={22} />
                      </div>
                      {doc.filePath ? (
                        <button
                          type="button"
                          className="kyc-doc-zip-view-btn"
                          title="Download Archive"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDownloadArchiveDoc(doc);
                          }}
                        >
                          <Download size={12} />
                          <span>Download ZIP</span>
                        </button>
                      ) : (
                        <span className="kyc-doc-filename" style={{ fontSize: '11px', color: '#64748b' }}>Archive file</span>
                      )}
                    </div>
                  ) : isPdf ? (
                    /* PDF Document Preview Card */
                    <div
                      className="kyc-doc-pdf-card"
                      onClick={() => setSelectedPreviewDoc(doc)}
                      title="Click to view PDF"
                    >
                      <div className="kyc-doc-pdf-icon-wrap">
                        <FileText size={22} />
                      </div>
                      <span className="kyc-doc-pdf-view-btn">
                        <Eye size={12} />
                        <span>View PDF</span>
                      </span>
                    </div>
                  ) : (
                    /* Image Document Thumbnail */
                    <div
                      className="kyc-doc-thumb-wrapper"
                      onClick={() => setSelectedPreviewDoc(doc)}
                      title="Click to zoom image"
                    >
                      <img
                        src={doc.previewUrl}
                        alt={doc.documentTypeName}
                        className="kyc-doc-thumb-img"
                        loading="lazy"
                      />
                      <div className="kyc-doc-zoom-hint">
                        <Eye size={11} />
                        <span>Zoom</span>
                      </div>
                    </div>
                  )}

                  {(() => {
                    const isTarget = modalReplace.docId === doc.id;
                    const replaceable = isModalDocReplaceable(doc);
                    if (!replaceable && !(isTarget && modalReplace.error)) return null;
                    const selectedFile = isTarget ? modalReplace.file : null;
                    return (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', padding: '8px 10px 10px' }}>
                        {replaceable && selectedFile && (
                          <span className="kyc-doc-filename" title={selectedFile.name}>
                            Replace with: {selectedFile.name}
                          </span>
                        )}
                        {isTarget && modalReplace.error && (
                          <span className="kyc-doc-error-text" style={{ color: '#b91c1c', fontSize: '11.5px' }}>
                            {modalReplace.error}
                          </span>
                        )}
                        {replaceable && (
                          <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                            {selectedFile ? (
                              <>
                                <Button
                                  variant="primary"
                                  size="sm"
                                  disabled={modalReplace.busy || modalReplace.fileInvalid}
                                  onClick={() => confirmModalReplacement(doc)}
                                >
                                  {modalReplace.busy ? 'Replacing...' : 'Confirm Replace'}
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={modalReplace.busy}
                                  onClick={() => handlePickModalReplacement(doc)}
                                >
                                  Change File
                                </Button>
                                <Button
                                  variant="outline"
                                  size="sm"
                                  disabled={modalReplace.busy}
                                  onClick={handleCancelModalReplacement}
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                icon={<Trash2 size={12} />}
                                className="kyc-modal-delete-btn"
                                disabled={modalReplace.busy}
                                onClick={() => handlePickModalReplacement(doc)}
                                title="Delete opens file selection to replace this document"
                                aria-label="Delete document; choose a replacement file"
                              >
                                Delete
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        )}

        {/* Updated Documents Tab Content */}
        {!isLoadingDocs && customerDocs.length > 0 && activeDocsTab === 'updated' && (
          <>
            {updatedDocs.length === 0 ? (
              <div className="kyc-docs-empty" style={{ padding: '36px 20px' }}>
                <div className="kyc-docs-empty-icon" style={{ backgroundColor: '#f1f5f9', color: '#64748b' }}>
                  <FolderOpen size={24} />
                </div>
                <p className="kyc-docs-empty-title">No updated documents</p>
                <p className="kyc-docs-empty-desc">
                  {viewingDocsFor === 'applicant'
                    ? 'No updated or replacement documents uploaded for this applicant.'
                    : 'No updated or replacement documents uploaded for this Co-Applicant.'}
                </p>
              </div>
            ) : (
              <div className="kyc-docs-grid">
                {updatedDocs.map((doc) => {
                  const isPdf = doc.fileType === 'pdf';
                  const isZip = doc.fileType === 'zip';

                  return (
                    <div key={doc.id || doc.agentCustomerDocumentId} className="kyc-doc-card">
                      <div className="kyc-doc-header">
                        <div className="kyc-doc-title-row">
                          <span className="kyc-doc-type-label" title={doc.documentTypeName}>
                            {doc.documentTypeName}
                          </span>
                          <div className="kyc-doc-badges-group">
                            <span className="kyc-doc-badge kyc-doc-badge--updated">
                              {doc.versionLabel}
                            </span>
                            {doc.isLatest ? (
                              <span className="kyc-doc-badge kyc-doc-badge--latest">
                                Latest
                              </span>
                            ) : (
                              <span className="kyc-doc-badge kyc-doc-badge--previous">
                                Previous Update
                              </span>
                            )}
                            {doc.isCurrent && doc.status === 'Verified' && (
                              <span className="kyc-doc-badge kyc-doc-badge--current">
                                Current
                              </span>
                            )}
                            {doc.status && doc.status !== 'Active' && (
                              <span className={`kyc-doc-badge ${
                                doc.status === 'ReturnedToRM' ? 'kyc-doc-badge--returned' :
                                doc.status === 'Verified' ? 'kyc-doc-badge--verified' :
                                'kyc-doc-badge--resubmitted'
                              }`}>
                                {doc.status === 'ReturnedToRM' ? 'Returned to RM' : doc.status}
                              </span>
                            )}
                          </div>
                        </div>
                        <span className="kyc-doc-filename" title={doc.fileName}>
                          {doc.fileName}
                        </span>
                        {doc.createdAt && (
                          <span className="kyc-doc-date">
                            <Clock size={11} />
                            <span>{formatUploadDate(doc.createdAt)}</span>
                          </span>
                        )}
                      </div>

                      {/* Failed or unavailable individual download */}
                      {doc.isHistoricalUnavailable ? (
                        <div className="kyc-doc-error-card" style={{ backgroundColor: '#fffbeb', borderColor: '#fef3c7' }}>
                          <AlertCircle size={18} color="#d97706" />
                          <span className="kyc-doc-error-text" style={{ color: '#92400e', fontSize: '11.5px', textAlign: 'center', padding: '0 8px' }}>
                            Previous version file is no longer available on the server.
                          </span>
                        </div>
                      ) : doc.error ? (
                        <div className="kyc-doc-error-card">
                          <AlertCircle size={18} color="#dc2626" />
                          <span className="kyc-doc-error-text">{doc.error || 'Preview unavailable'}</span>
                        </div>
                      ) : doc.isLegacyFallback ? (
                        <div className="kyc-doc-legacy-card">
                          <AlertCircle size={20} color="#d97706" />
                          <span className="kyc-doc-legacy-text">
                            Prior version path was not recorded for this legacy entry.
                          </span>
                        </div>
                      ) : isZip ? (
                        <div className="kyc-doc-zip-card">
                          <div className="kyc-doc-zip-icon-wrap">
                            <FolderArchive size={22} />
                          </div>
                          {doc.filePath ? (
                            <button
                              type="button"
                              className="kyc-doc-zip-view-btn"
                              title="Download Archive"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDownloadArchiveDoc(doc);
                              }}
                            >
                              <Download size={12} />
                              <span>Download ZIP</span>
                            </button>
                          ) : (
                            <span className="kyc-doc-filename" style={{ fontSize: '11px', color: '#64748b' }}>Archive file</span>
                          )}
                        </div>
                      ) : isPdf ? (
                        /* PDF Document Preview Card */
                        <div
                          className="kyc-doc-pdf-card"
                          onClick={() => setSelectedPreviewDoc(doc)}
                          title="Click to view PDF"
                        >
                          <div className="kyc-doc-pdf-icon-wrap">
                            <FileText size={22} />
                          </div>
                          <span className="kyc-doc-pdf-view-btn">
                            <Eye size={12} />
                            <span>View PDF</span>
                          </span>
                        </div>
                      ) : (
                        /* Image Document Thumbnail */
                        <div
                          className="kyc-doc-thumb-wrapper"
                          onClick={() => setSelectedPreviewDoc(doc)}
                          title="Click to zoom image"
                        >
                          <img
                            src={doc.previewUrl}
                            alt={doc.documentTypeName}
                            className="kyc-doc-thumb-img"
                            loading="lazy"
                          />
                          <div className="kyc-doc-zoom-hint">
                            <Eye size={11} />
                            <span>Zoom</span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </>
        )}
      </Modal>

      {customerProofContext && (
        <CustomerProofModal
          key={`${appId}-${customerProofContext.applicantSequence}-${customerProofContext.verificationTypeCode}`}
          onClose={() => setCustomerProofFor(null)}
          context={customerProofContext}
          resolveAgentCustomerId={resolveAgentCustomerId}
          canUploadProof={canUploadCustomerProof}
          canReplaceProof={canReplaceCustomerProof}
          canRemoveProof={canRemoveCustomerProof}
        />
      )}

      {/* ===================================================================
          FULLSCREEN LIGHTBOX / PREVIEW MODAL
      ==================================================================== */}
      {selectedPreviewDoc && (
        <div
          className="kyc-lightbox-overlay"
          onClick={() => setSelectedPreviewDoc(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="kyc-lightbox-header" onClick={(e) => e.stopPropagation()}>
            <div className="kyc-lightbox-title-group">
              <span className="kyc-lightbox-title">{selectedPreviewDoc.documentTypeName}</span>
              <span className="kyc-lightbox-filename">{selectedPreviewDoc.fileName}</span>
            </div>

            <div className="kyc-lightbox-actions">
              {selectedPreviewDoc.previewUrl && (
                <a
                  href={selectedPreviewDoc.previewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="kyc-lightbox-action-btn"
                  title="Open in new window"
                >
                  <ExternalLink size={14} />
                  <span>Open in Tab</span>
                </a>
              )}
              {selectedPreviewDoc.previewUrl && (
                <a
                  href={selectedPreviewDoc.previewUrl}
                  download={selectedPreviewDoc.fileName}
                  className="kyc-lightbox-action-btn"
                  title="Download file"
                >
                  <Download size={14} />
                  <span>Download</span>
                </a>
              )}
              <button
                type="button"
                className="kyc-lightbox-close-btn"
                onClick={() => setSelectedPreviewDoc(null)}
                aria-label="Close Preview"
              >
                <X size={20} />
              </button>
            </div>
          </div>

          <div className="kyc-lightbox-body" onClick={(e) => e.stopPropagation()}>
            {selectedPreviewDoc.fileType === 'pdf' ? (
              <iframe
                src={selectedPreviewDoc.previewUrl}
                title={selectedPreviewDoc.fileName}
                className="kyc-lightbox-iframe"
              />
            ) : (
              <img
                src={selectedPreviewDoc.previewUrl}
                alt={selectedPreviewDoc.documentTypeName}
                className="kyc-lightbox-img"
              />
            )}
          </div>
        </div>
      )}
    </>
  );
}
