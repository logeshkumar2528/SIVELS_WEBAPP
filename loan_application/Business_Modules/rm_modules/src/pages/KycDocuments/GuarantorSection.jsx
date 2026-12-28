import { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  Pencil,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { APPLICATION_LOCKED_CODE } from '../../../../../Core/src/auth/authEvents';
import {
  getActiveApplicationGuarantor,
  getGuarantorAadhaarDetails,
  getGuarantorDetails,
  getGuarantorDocuments,
  invalidateGuarantorCache,
  validateGuarantorRecord,
} from '../../../../../Core/src/services/guarantorService';
import Button from '../../components/Button/Button';
import Modal from '../../components/Modal/Modal';
import { parseApiErrorBody } from '../../utils/formatUserFacingError';
import '../NewApplications/NewApplications.css';
import './GuarantorSection.css';

const API_BASE = API_BASE_URL;

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.value)) return payload.value;
  if (Array.isArray(payload?.items)) return payload.items;
  return [];
}

async function readErrorMessage(res, fallback) {
  try {
    const text = await res.text();
    if (!text) return fallback;
    try {
      const json = JSON.parse(text);
      return (
        json?.message ||
        json?.Message ||
        json?.title ||
        json?.error ||
        parseApiErrorBody(text) ||
        fallback
      );
    } catch {
      return parseApiErrorBody(text) || text || fallback;
    }
  } catch {
    return fallback;
  }
}

function responseRecord(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return {};
  return payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
    ? payload.data
    : payload.value && typeof payload.value === 'object' && !Array.isArray(payload.value)
    ? payload.value
    : payload.result && typeof payload.result === 'object' && !Array.isArray(payload.result)
    ? payload.result
    : payload;
}

const SUPPORTED_GUARANTOR_FILE_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png']);
const SUPPORTED_GUARANTOR_FILE_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const MAX_GUARANTOR_FILE_SIZE = 10 * 1024 * 1024;
const GUARANTOR_FILE_TYPE_ERROR = 'Please select a valid PDF, JPG, JPEG, or PNG file.';
const GUARANTOR_FILE_SIZE_ERROR = 'Selected file must be 10 MB or smaller.';

function isSupportedGuarantorFile(file) {
  if (!file) return false;
  const fileName = String(file.name || '').toLowerCase();
  const extension = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')) : '';
  const mimeType = String(file.type || '').toLowerCase();
  return SUPPORTED_GUARANTOR_FILE_EXTENSIONS.has(extension)
    && (!mimeType || SUPPORTED_GUARANTOR_FILE_TYPES.has(mimeType));
}

function isWithinGuarantorFileSize(file) {
  return Boolean(file && Number(file.size) <= MAX_GUARANTOR_FILE_SIZE);
}

function normalizeBoolean(value) {
  if (value === true || value === 1) return true;
  if (value === false || value === 0) return false;
  if (value === null || value === undefined) return null;
  const normalized = String(value).trim().toLowerCase();
  if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
  if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  return null;
}

function firstNonEmpty(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '') ?? null;
}

function normalizeGuarantorAddress(value) {
  if (!value || typeof value !== 'object') return null;
  const fields = {
    addressLine1: ['addressLine1', 'AddressLine1', 'line1', 'Line1'],
    addressLine2: ['addressLine2', 'AddressLine2', 'line2', 'Line2'],
    landmark: ['landmark', 'Landmark'],
    city: ['city', 'City'],
    state: ['state', 'State'],
    pincode: ['pincode', 'Pincode', 'pinCode', 'PinCode'],
  };
  const address = {};
  let hasAddressField = false;
  Object.entries(fields).forEach(([name, keys]) => {
    const key = keys.find((candidate) => Object.prototype.hasOwnProperty.call(value, candidate));
    if (key) {
      hasAddressField = true;
      address[name] = value[key] ?? '';
    }
  });
  return hasAddressField ? address : null;
}

function mergeGuarantorAddress(existing, incoming) {
  const normalizedIncoming = normalizeGuarantorAddress(incoming);
  if (!normalizedIncoming) return existing || null;
  return {
    ...(normalizeGuarantorAddress(existing) || {}),
    ...normalizedIncoming,
  };
}

function mergePersistedAadhaarDetails(guarantorDto, aadhaarPayload) {
  const aadhaar = responseRecord(aadhaarPayload);
  const aadhaarAddressSource = aadhaar.aadhaarAddress
    ?? aadhaar.AadhaarAddress
    ?? aadhaar.address
    ?? aadhaar.Address
    ?? aadhaar;
  const normalizedAadhaarAddress = normalizeGuarantorAddress(aadhaarAddressSource);
  const aadhaarVerified = normalizeBoolean(
    aadhaar.aadhaarVerified
      ?? aadhaar.AadhaarVerified
      ?? guarantorDto?.aadhaarVerified
      ?? guarantorDto?.AadhaarVerified,
  );
  return {
    ...guarantorDto,
    aadhaarVerified: aadhaarVerified === null ? guarantorDto?.aadhaarVerified : aadhaarVerified,
    fullName: firstNonEmpty(aadhaar.fullName, aadhaar.FullName, guarantorDto?.fullName),
    dateOfBirth: firstNonEmpty(
      aadhaar.dateOfBirth,
      aadhaar.DateOfBirth,
      aadhaar.dob,
      aadhaar.Dob,
      guarantorDto?.dateOfBirth,
    ),
    gender: firstNonEmpty(aadhaar.gender, aadhaar.Gender, guarantorDto?.gender),
    maskedAadhaar: firstNonEmpty(
      aadhaar.maskedAadhaar,
      aadhaar.MaskedAadhaar,
      aadhaar.aadhaarNumber,
      aadhaar.AadhaarNumber,
      guarantorDto?.maskedAadhaar,
    ),
    aadhaarAddress: mergeGuarantorAddress(guarantorDto?.aadhaarAddress, normalizedAadhaarAddress),
  };
}

async function isApplicationLockedResponse(response) {
  if (!response || response.status !== 409) return false;
  const body = await response.clone().json().catch(() => null);
  return body?.code === APPLICATION_LOCKED_CODE;
}

const GuarantorSection = forwardRef(function GuarantorSection({
  applicationProductDetailsId,
  agentCustomerId,
  canEditApplication = true,
  canReplaceDocuments = true,
  documentTypeOptions = [],
  readOnly = false,
  summaryOnly = false,
  forceForm = false,
  dedicatedPage = false,
  onAdd,
  onView,
  onEdit,
  onMutationStateChange,
  onDirtyStateChange,
}, ref) {
  const appProdId = Number(applicationProductDetailsId) || 0;
  const custId = Number(agentCustomerId) || 0;

  const [loading, setLoading] = useState(false);
  const [guarantor, setGuarantor] = useState(null);
  const [guarantorLookupState, setGuarantorLookupState] = useState('loading');
  const [showForm, setShowForm] = useState(false);
  const [banner, setBanner] = useState(null);
  const [duplicateConflict, setDuplicateConflict] = useState(null);

  // Basic entered fields
  const [detailsForm, setDetailsForm] = useState({
    panCardNo: '',
    mobileNumber: '',
    email: '',
    relationshipToApplicant: '',
  });
  const [savingDetails, setSavingDetails] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Aadhaar OTP state
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpCooldownSeconds, setOtpCooldownSeconds] = useState(0);
  const [aadhaarRefreshError, setAadhaarRefreshError] = useState('');
  const [aadhaarDetailsState, setAadhaarDetailsState] = useState('not-requested');

  // Current / Mailing address state
  const [mailingAsCurrent, setMailingAsCurrent] = useState(true);
  const [mailingForm, setMailingForm] = useState({
    addressLine1: '',
    addressLine2: '',
    landmark: '',
    pincode: '',
    city: '',
    state: '',
  });
  const [savingAddress, setSavingAddress] = useState(false);

  // Documents state
  const [docs, setDocs] = useState([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [proofOptions, setProofOptions] = useState([]);
  const [selectedDocTypeId, setSelectedDocTypeId] = useState('');
  const [selectedProofId, setSelectedProofId] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [docBusy, setDocBusy] = useState(false);
  const fileInputRef = useRef(null);
  const replaceInputRef = useRef(null);
  const [replacingDocId, setReplacingDocId] = useState(null);
  const guarantorRequestRef = useRef(0);
  const documentsRequestRef = useRef(0);
  const guarantorContextRef = useRef('');
  const [hydrationReady, setHydrationReady] = useState(false);
  const dirtyBaselineRef = useRef(null);
  const saveAndReturnInFlightRef = useRef(false);

  const allowDetailsEdit = !readOnly && canEditApplication;
  const allowDocEdit = !readOnly && canReplaceDocuments;
  const documentMutationBusy = docBusy || savingDetails || savingAddress || deleting || otpBusy;

  useEffect(() => {
    onMutationStateChange?.(savingDetails || savingAddress || docBusy || deleting || otpBusy);
  }, [deleting, docBusy, onMutationStateChange, otpBusy, savingAddress, savingDetails]);

  const dirtySnapshot = useMemo(() => JSON.stringify({
    detailsForm,
    aadhaarNumber,
    otp,
    mailingAsCurrent,
    mailingForm,
    selectedFile: selectedFile
      ? {
          name: selectedFile.name || '',
          size: selectedFile.size || 0,
          type: selectedFile.type || '',
          lastModified: selectedFile.lastModified || 0,
        }
      : null,
  }), [aadhaarNumber, detailsForm, mailingAsCurrent, mailingForm, otp, selectedFile]);

  useEffect(() => {
    if (!hydrationReady) {
      onDirtyStateChange?.(false);
      return;
    }
    if (dirtyBaselineRef.current === null) dirtyBaselineRef.current = dirtySnapshot;
    onDirtyStateChange?.(dirtyBaselineRef.current !== dirtySnapshot);
  }, [dirtySnapshot, hydrationReady, onDirtyStateChange]);

  const syncFromDto = useCallback((dto, { preserveLocalForms = false } = {}) => {
    if (!dto) {
      setGuarantor(null);
      return;
    }
    const normalizedAadhaarVerified = normalizeBoolean(dto.aadhaarVerified ?? dto.AadhaarVerified);
    const normalizedDto = normalizedAadhaarVerified === null
      ? dto
      : { ...dto, aadhaarVerified: normalizedAadhaarVerified };
    setGuarantor(normalizedDto);
    if (!summaryOnly) setShowForm(true);
    if (preserveLocalForms) return;
    dirtyBaselineRef.current = null;
    setHydrationReady(false);
    setDetailsForm({
      panCardNo: normalizedDto.panCardNo || '',
      mobileNumber: normalizedDto.mobileNumber || '',
      email: normalizedDto.email || '',
      relationshipToApplicant: normalizedDto.relationshipToApplicant || '',
    });
    const mailingSelection = normalizeBoolean(normalizedDto.mailingAsCurrent ?? normalizedDto.MailingAsCurrent);
    const sameAsAadhaar = mailingSelection;
    setMailingAsCurrent(sameAsAadhaar);
    const cur = normalizedDto.currentAddress || {};
    if (sameAsAadhaar === false && cur) {
      setMailingForm({
        addressLine1: cur.addressLine1 || '',
        addressLine2: cur.addressLine2 || '',
        landmark: cur.landmark || '',
        pincode: cur.pincode || '',
        city: cur.city || '',
        state: cur.state || '',
      });
    } else {
      setMailingForm({
        addressLine1: '',
        addressLine2: '',
        landmark: '',
        pincode: '',
        city: '',
        state: '',
      });
    }
  }, [summaryOnly]);

  useEffect(() => {
    if (otpCooldownSeconds <= 0) return undefined;
    const timer = window.setTimeout(() => {
      setOtpCooldownSeconds((current) => Math.max(0, current - 1));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [otpCooldownSeconds]);

  useEffect(() => {
    setOtpSent(false);
    setOtp('');
    setAadhaarNumber('');
    setOtpCooldownSeconds(0);
    setAadhaarRefreshError('');
  }, [appProdId, guarantor?.guarantorId]);

  const loadDocuments = useCallback(async (guarantorId) => {
    const requestId = ++documentsRequestRef.current;
    if (!guarantorId) {
      setDocs([]);
      return;
    }
    setDocsLoading(true);
    try {
      const rows = await getGuarantorDocuments({
        guarantorId,
        agentCustomerId: custId,
        applicationProductDetailsId: appProdId,
      });
      if (requestId !== documentsRequestRef.current) return;
      setDocs(rows);
    } catch {
      if (requestId !== documentsRequestRef.current) return;
      setDocs([]);
    } finally {
      if (requestId === documentsRequestRef.current) setDocsLoading(false);
    }
  }, [appProdId, custId]);

  const loadGuarantor = useCallback(async ({ preserveLocalForms = false } = {}) => {
    if (!appProdId) {
      setGuarantorLookupState('error');
      return null;
    }
    const requestId = ++guarantorRequestRef.current;
    const contextKey = `${custId}|${appProdId}`;
    if (guarantorContextRef.current !== contextKey) {
      guarantorContextRef.current = contextKey;
      setGuarantor(null);
    }
    // A guarantor refresh supersedes any document request for the previous
    // guarantor. Do not allow that response to repopulate this page later.
    documentsRequestRef.current += 1;
    setDocs([]);
    setDocsLoading(false);
    setAadhaarDetailsState('not-requested');
    if (!preserveLocalForms) {
      dirtyBaselineRef.current = null;
      setHydrationReady(false);
    }
    setLoading(true);
    setGuarantorLookupState('loading');
    if (!preserveLocalForms) setDuplicateConflict(null);
    try {
      const result = await getActiveApplicationGuarantor({
        agentCustomerId: custId,
        applicationProductDetailsId: appProdId,
      });
      if (requestId !== guarantorRequestRef.current) return;
      if (result.state === 'absent') {
        setGuarantor(null);
        setShowForm(false);
        setDocs([]);
        setGuarantorLookupState('confirmed-absent');
        dirtyBaselineRef.current = null;
        setHydrationReady(true);
        return;
      }
      const dto = result.guarantor;
      if (requestId !== guarantorRequestRef.current) return;
      setGuarantorLookupState('ready');
      const aadhaarIsVerified = normalizeBoolean(dto?.aadhaarVerified ?? dto?.AadhaarVerified) === true;
      setAadhaarDetailsState(aadhaarIsVerified ? 'loading' : 'not-applicable');
      let hydratedDto = dto;
      if (aadhaarIsVerified) {
        try {
          const aadhaarPayload = await getGuarantorAadhaarDetails(dto.guarantorId, {
            agentCustomerId: custId,
            applicationProductDetailsId: appProdId,
          });
          if (requestId !== guarantorRequestRef.current) return;
          hydratedDto = mergePersistedAadhaarDetails(dto, aadhaarPayload);
          setAadhaarDetailsState('loaded');
          setAadhaarRefreshError('');
        } catch (err) {
          if (requestId !== guarantorRequestRef.current) return;
          setAadhaarDetailsState('failed');
          setAadhaarRefreshError(err?.message || 'Unable to load persisted Aadhaar details.');
        }
      }
      syncFromDto(hydratedDto, { preserveLocalForms });
      if (!preserveLocalForms) setHydrationReady(true);
      if (preserveLocalForms) setDuplicateConflict(dto);
      if (hydratedDto?.guarantorId && !summaryOnly) {
        loadDocuments(hydratedDto.guarantorId);
      }
      return hydratedDto;
    } catch (err) {
      if (requestId !== guarantorRequestRef.current) return;
      setGuarantorLookupState('error');
      setBanner({ type: 'error', text: err?.message || 'Failed to load guarantor details.' });
      return null;
    } finally {
      if (requestId === guarantorRequestRef.current) setLoading(false);
    }
  }, [appProdId, custId, syncFromDto, loadDocuments, summaryOnly]);

  const refreshPersistedAadhaar = useCallback(
    async (guarantorId) => {
      if (!guarantorId) return false;
      const requestId = ++guarantorRequestRef.current;
      try {
        const [guarantorRes, aadhaarRes] = await Promise.all([
          getGuarantorDetails(guarantorId, {
            agentCustomerId: custId,
            applicationProductDetailsId: appProdId,
          }),
          getGuarantorAadhaarDetails(guarantorId, {
            agentCustomerId: custId,
            applicationProductDetailsId: appProdId,
          }),
        ]);
        if (requestId !== guarantorRequestRef.current) return false;
        const guarantorDto = guarantorRes;
        const aadhaarPayload = aadhaarRes;
        if (requestId !== guarantorRequestRef.current) return false;
        const merged = mergePersistedAadhaarDetails(guarantorDto, aadhaarPayload);
        syncFromDto(merged, { preserveLocalForms: true });
        setAadhaarDetailsState('loaded');
        setGuarantorLookupState('ready');
        setAadhaarRefreshError('');
        return true;
      } catch (err) {
        if (requestId !== guarantorRequestRef.current) return false;
        setAadhaarDetailsState('failed');
        setAadhaarRefreshError(err?.message || 'Unable to refresh persisted Aadhaar details.');
        return false;
      }
    },
    [appProdId, custId, syncFromDto]
  );

  const handleUseExistingGuarantor = () => {
    if (!duplicateConflict) return;
    syncFromDto(duplicateConflict);
    setHydrationReady(true);
    setDuplicateConflict(null);
    setBanner({ type: 'success', text: 'Existing guarantor details loaded.' });
  };

  const handleRetryAadhaarRefresh = async () => {
    if (!guarantor?.guarantorId || otpBusy) return;
    setAadhaarRefreshError('');
    const refreshed = await refreshPersistedAadhaar(guarantor.guarantorId);
    setBanner(refreshed
      ? { type: 'success', text: 'Persisted Aadhaar details refreshed.' }
      : { type: 'error', text: 'Persisted Aadhaar details could not be refreshed. Please try again.' });
  };

  useEffect(() => {
    loadGuarantor();
    return () => {
      guarantorRequestRef.current += 1;
      documentsRequestRef.current += 1;
    };
  }, [loadGuarantor]);

  // Load ProofMaster options once when guarantor form is open
  useEffect(() => {
    if (summaryOnly || (!showForm && !forceForm) || proofOptions.length > 0) return;
    let active = true;
    (async () => {
      try {
        const res = await apiFetch(`${API_BASE}/ProofMaster`);
        if (res.ok && active) {
          const json = await res.json();
          const list = extractList(json).filter((p) => p?.isActive !== false);
          setProofOptions(list);
        }
      } catch {
        // optional
      }
    })();
    return () => {
      active = false;
    };
  }, [forceForm, showForm, proofOptions.length, summaryOnly]);

  const handleSaveDetails = async () => {
    if (!allowDetailsEdit || !appProdId) return false;
    const isUpdate = Boolean(guarantor?.guarantorId);
    if (!isUpdate && guarantorLookupState !== 'confirmed-absent') {
      setBanner({
        type: 'error',
        text: guarantorLookupState === 'loading'
          ? 'Guarantor details are still loading. Please wait before creating a guarantor.'
          : 'The existing guarantor could not be confirmed. Refresh before trying again.',
      });
      return false;
    }
    if (duplicateConflict) {
      setBanner({
        type: 'error',
        text: 'An existing guarantor was found. Review and explicitly load those details before saving changes.',
      });
      return false;
    }
    setBanner(null);
    setSavingDetails(true);
    try {
      const baseBody = {
        panCardNo: detailsForm.panCardNo.trim().toUpperCase() || null,
        mobileNumber: detailsForm.mobileNumber.trim() || null,
        email: detailsForm.email.trim() || null,
        relationshipToApplicant: detailsForm.relationshipToApplicant.trim() || null,
      };
      const url = isUpdate
        ? `${API_BASE}/ApplicationGuarantor/${encodeURIComponent(guarantor.guarantorId)}`
        : `${API_BASE}/ApplicationGuarantor`;
      const body = isUpdate
        ? baseBody
        : { applicationProductDetailsId: appProdId, ...baseBody };

      const res = await apiFetch(url, {
        method: isUpdate ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (await isApplicationLockedResponse(res)) {
        setBanner({ type: 'error', text: 'This application is locked and can no longer be changed.' });
        return false;
      }
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to save guarantor details.');
        if (res.status === 409 && !isUpdate) {
          setBanner({ type: 'error', text: msg || 'This application already has a guarantor. Reloading the existing record.' });
          await loadGuarantor({ preserveLocalForms: true });
          return false;
        }
        setBanner({ type: 'error', text: msg });
        return false;
      }
      const dto = validateGuarantorRecord(responseRecord(await res.json()), {
        agentCustomerId: custId,
        applicationProductDetailsId: appProdId,
      });
      const responseContainsAadhaarAddress = Object.prototype.hasOwnProperty.call(dto, 'aadhaarAddress')
        || Object.prototype.hasOwnProperty.call(dto, 'AadhaarAddress');
      syncFromDto({
        ...guarantor,
        ...dto,
        ...(!responseContainsAadhaarAddress && guarantor?.aadhaarAddress
          ? { aadhaarAddress: guarantor.aadhaarAddress }
          : {}),
      });
      setHydrationReady(true);
      setGuarantorLookupState('ready');
      setDuplicateConflict(null);
      invalidateGuarantorCache({
        agentCustomerId: custId,
        applicationProductDetailsId: appProdId,
        guarantorId: dto?.guarantorId,
      });
      setBanner({
        type: 'success',
        text: isUpdate ? 'Guarantor details updated.' : 'Guarantor created. You can now verify Aadhaar via OTP.',
      });
      if (dto?.guarantorId) {
        loadDocuments(dto.guarantorId);
      }
      return true;
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to save guarantor details.' });
      return false;
    } finally {
      setSavingDetails(false);
    }
  };

  const handleDeleteGuarantor = async () => {
    if (!allowDetailsEdit || !guarantor?.guarantorId) return;
    if (!window.confirm('Remove this optional guarantor from the application?')) return;
    setBanner(null);
    setDeleting(true);
    try {
      const res = await apiFetch(
        `${API_BASE}/ApplicationGuarantor/${encodeURIComponent(guarantor.guarantorId)}`,
        { method: 'DELETE' }
      );
      if (await isApplicationLockedResponse(res)) {
        setBanner({ type: 'error', text: 'This application is locked and can no longer be changed.' });
        return;
      }
      if (!res.ok && res.status !== 204) {
        const msg = await readErrorMessage(res, 'Failed to remove guarantor.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      setGuarantor(null);
      invalidateGuarantorCache({
        agentCustomerId: custId,
        applicationProductDetailsId: appProdId,
        guarantorId: guarantor.guarantorId,
      });
      setShowForm(false);
      setDocs([]);
      setAadhaarNumber('');
      setOtp('');
      setOtpSent(false);
      setOtpCooldownSeconds(0);
      setAadhaarRefreshError('');
      setGuarantorLookupState('confirmed-absent');
      setDuplicateConflict(null);
      dirtyBaselineRef.current = null;
      setHydrationReady(true);
      setDetailsForm({ panCardNo: '', mobileNumber: '', email: '', relationshipToApplicant: '' });
      setBanner(null);
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to remove guarantor.' });
    } finally {
      setDeleting(false);
    }
  };

  const handleSendOtp = async () => {
    if (!allowDetailsEdit || !guarantor?.guarantorId || otpBusy || otpCooldownSeconds > 0) return;
    const cleanAadhaar = aadhaarNumber.trim();
    if (!/^\d{12}$/.test(cleanAadhaar)) {
      setBanner({ type: 'error', text: 'Please enter a valid 12-digit Aadhaar number.' });
      return;
    }
    const hadPendingOtp = otpSent;
    setBanner(null);
    setOtpBusy(true);
    try {
      const res = await apiFetch(`${API_BASE}/AadhaarKyc/initiate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guarantorId: guarantor.guarantorId,
          aadhaarNumber: cleanAadhaar,
        }),
      });
      const responseBody = await res.clone().json().catch(() => null);
      const responseMessage = responseBody?.message || responseBody?.Message;
      const resendAfterSeconds = responseBody?.resendAfterSeconds;
      const parsedCooldown = Number(resendAfterSeconds);
      if (resendAfterSeconds !== null && resendAfterSeconds !== undefined && Number.isFinite(parsedCooldown) && parsedCooldown > 0) {
        setOtpCooldownSeconds(Math.floor(parsedCooldown));
      }
      if (await isApplicationLockedResponse(res)) {
        setBanner({ type: 'error', text: 'This application is locked and can no longer be changed.' });
        return;
      }
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to initiate Aadhaar OTP.');
        const preservesPendingOtp = hadPendingOtp && (
          resendAfterSeconds !== null && resendAfterSeconds !== undefined
          || /wait|cooldown|try again after/i.test(msg)
        );
        if (!preservesPendingOtp) {
          setOtpSent(false);
          setOtp('');
        }
        setBanner({ type: 'error', text: msg });
        return;
      }
      if (responseBody?.success !== true) {
        const msg = responseMessage || 'Aadhaar OTP initiation was not accepted.';
        const preservesPendingOtp = hadPendingOtp && (
          resendAfterSeconds !== null && resendAfterSeconds !== undefined
          || /wait|cooldown|try again after/i.test(msg)
        );
        if (!preservesPendingOtp) {
          setOtpSent(false);
          setOtp('');
        }
        setBanner({ type: 'error', text: msg });
        return;
      }
      setOtpSent(true);
      setOtp('');
      setBanner({ type: 'success', text: responseMessage || 'Aadhaar OTP sent successfully.' });
    } catch (err) {
      setOtpSent(false);
      setOtp('');
      setBanner({ type: 'error', text: err?.message || 'Failed to initiate Aadhaar OTP.' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!allowDetailsEdit || !guarantor?.guarantorId || otpBusy) return;
    if (!otpSent) {
      setBanner({ type: 'error', text: 'Request a new Aadhaar OTP before verifying.' });
      return;
    }
    const cleanOtp = otp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      setBanner({ type: 'error', text: 'Please enter a valid 6-digit OTP.' });
      return;
    }
    setBanner(null);
    setOtpBusy(true);
    try {
      const res = await apiFetch(`${API_BASE}/AadhaarKyc/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guarantorId: guarantor.guarantorId,
          otp: cleanOtp,
        }),
      });
      const responseBody = await res.clone().json().catch(() => null);
      const responseMessage = responseBody?.message || responseBody?.Message;
      if (await isApplicationLockedResponse(res)) {
        setBanner({ type: 'error', text: 'This application is locked and can no longer be changed.' });
        return;
      }
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to verify Aadhaar OTP.');
        if (/no pending|expired|maximum.*attempt/i.test(msg)) {
          setOtpSent(false);
          setOtp('');
          setOtpCooldownSeconds(0);
        }
        setBanner({ type: 'error', text: msg });
        return;
      }
      if (responseBody?.success !== true) {
        const msg = responseMessage || 'Aadhaar OTP verification failed.';
        if (/no pending|expired|maximum.*attempt/i.test(msg)) {
          setOtpSent(false);
          setOtp('');
          setOtpCooldownSeconds(0);
        }
        setBanner({ type: 'error', text: msg });
        return;
      }
      setOtp('');
      setOtpSent(false);
      setAadhaarNumber('');
      setOtpCooldownSeconds(0);
      invalidateGuarantorCache({
        agentCustomerId: custId,
        applicationProductDetailsId: appProdId,
        guarantorId: guarantor.guarantorId,
      });
      const refreshed = await refreshPersistedAadhaar(guarantor.guarantorId);
      if (!refreshed) {
        setBanner({
          type: 'error',
          text: `${responseMessage || 'Guarantor Aadhaar verification succeeded.'} Persisted details could not be refreshed; retry retrieval before using dependent sections.`,
        });
        return;
      }
      setBanner({ type: 'success', text: responseMessage || 'Guarantor Aadhaar verified successfully.' });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to verify Aadhaar OTP.' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleSaveCurrentAddress = async () => {
    if (!allowDetailsEdit || !guarantor?.guarantorId || !guarantor?.aadhaarVerified) return false;
    if (mailingAsCurrent !== true && mailingAsCurrent !== false) {
      setBanner({ type: 'error', text: 'Select whether the current address matches the Aadhaar address.' });
      return false;
    }
    setBanner(null);
    if (mailingAsCurrent === false) {
      if (
        !mailingForm.addressLine1.trim() ||
        !mailingForm.city.trim() ||
        !mailingForm.state.trim() ||
        !/^\d{6}$/.test(mailingForm.pincode.trim())
      ) {
        setBanner({
          type: 'error',
          text: 'Address Line 1, City, State, and a valid 6-digit Pincode are required.',
        });
        return false;
      }
    }
    setSavingAddress(true);
    try {
      const body = mailingAsCurrent === true
        ? { mailingAsCurrent: true }
        : {
            mailingAsCurrent: false,
            addressLine1: mailingForm.addressLine1.trim(),
            addressLine2: mailingForm.addressLine2.trim() || null,
            landmark: mailingForm.landmark.trim() || null,
            pincode: mailingForm.pincode.trim(),
            city: mailingForm.city.trim(),
            state: mailingForm.state.trim(),
          };

      const res = await apiFetch(
        `${API_BASE}/ApplicationGuarantor/${encodeURIComponent(guarantor.guarantorId)}/current-address`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      if (await isApplicationLockedResponse(res)) {
        setBanner({ type: 'error', text: 'This application is locked and can no longer be changed.' });
        return false;
      }
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to save current address.');
        setBanner({ type: 'error', text: msg });
        return false;
      }
      const dto = responseRecord(await res.json());
      invalidateGuarantorCache({
        agentCustomerId: custId,
        applicationProductDetailsId: appProdId,
        guarantorId: guarantor.guarantorId,
      });
      syncFromDto({
        ...guarantor,
        ...dto,
        ...(guarantor?.aadhaarAddress ? { aadhaarAddress: guarantor.aadhaarAddress } : {}),
      });
      setHydrationReady(true);
      setBanner({ type: 'success', text: 'Guarantor current address saved.' });
      return true;
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to save current address.' });
      return false;
    } finally {
      setSavingAddress(false);
    }
  };

  const isCurrentGuarantorDocument = (documentId) => {
    const normalizedId = String(documentId ?? '').trim();
    return Boolean(normalizedId && docs.some((doc) => String(doc?.customerDocumentProofId ?? doc?.id ?? '').trim() === normalizedId));
  };

  const hasValidDocumentType = Boolean(
    selectedDocTypeId
    && documentTypeOptions.some((documentType) => {
      const id = documentType.documentTypeId ?? documentType.id ?? documentType.value;
      return id !== undefined && id !== null && String(id) === String(selectedDocTypeId);
    })
  );

  const hasValidProof = Boolean(
    hasValidDocumentType
    && selectedProofId
    && proofOptions.some((proof) => {
      const id = proof.proofId ?? proof.ProofId ?? proof.id;
      const proofDocumentTypeId = proof.documentTypeId ?? proof.DocumentTypeId;
      return id !== undefined
        && id !== null
        && String(id) === String(selectedProofId)
        && proofDocumentTypeId !== undefined
        && proofDocumentTypeId !== null
        && String(proofDocumentTypeId) === String(selectedDocTypeId);
    })
  );

  const handleUploadDocument = async () => {
    if (!allowDocEdit || !guarantor?.guarantorId || !custId) return;
    if (!hasValidDocumentType || !hasValidProof || !selectedFile || !isSupportedGuarantorFile(selectedFile)) {
      setBanner({ type: 'error', text: GUARANTOR_FILE_TYPE_ERROR });
      return;
    }
    if (!isWithinGuarantorFileSize(selectedFile)) {
      setBanner({ type: 'error', text: GUARANTOR_FILE_SIZE_ERROR });
      return;
    }
    setBanner(null);
    setDocBusy(true);
    try {
      const fd = new FormData();
      fd.append('agentCustomerId', String(custId));
      fd.append('guarantorId', String(guarantor.guarantorId));
      fd.append('applicationProductDetailsId', String(appProdId));
      fd.append('documentTypeId', String(selectedDocTypeId));
      fd.append('proofId', String(selectedProofId));
      fd.append('file', selectedFile);
      // Intentionally omit applicantSequence for guarantor proofs

      const res = await apiFetch(`${API_BASE}/customerdocumentproof`, {
        method: 'POST',
        body: fd,
      });
      if (await isApplicationLockedResponse(res)) {
        setBanner({ type: 'error', text: 'This application is locked and can no longer be changed.' });
        return;
      }
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to upload guarantor document.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      invalidateGuarantorCache({
        agentCustomerId: custId,
        applicationProductDetailsId: appProdId,
        guarantorId: guarantor.guarantorId,
      });
      setSelectedFile(null);
      setSelectedDocTypeId('');
      setSelectedProofId('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadDocuments(guarantor.guarantorId);
      setBanner({ type: 'success', text: 'Guarantor document uploaded.' });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to upload guarantor document.' });
    } finally {
      setDocBusy(false);
    }
  };

  const handleReplaceDocument = async (file) => {
    if (!allowDocEdit || !replacingDocId || !file || !isCurrentGuarantorDocument(replacingDocId)) return;
    setBanner(null);
    setDocBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch(
        `${API_BASE}/customerdocumentproof/${encodeURIComponent(replacingDocId)}`,
        { method: 'PUT', body: fd }
      );
      if (await isApplicationLockedResponse(res)) {
        setBanner({ type: 'error', text: 'This application is locked and can no longer be changed.' });
        return;
      }
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to replace guarantor document.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      invalidateGuarantorCache({
        agentCustomerId: custId,
        applicationProductDetailsId: appProdId,
        guarantorId: guarantor.guarantorId,
      });
      await loadDocuments(guarantor.guarantorId);
      setBanner({ type: 'success', text: 'Guarantor document replaced.' });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to replace guarantor document.' });
    } finally {
      setReplacingDocId(null);
      if (replaceInputRef.current) replaceInputRef.current.value = '';
      setDocBusy(false);
    }
  };

  const fetchDocumentBlob = async (doc) => {
    const id = doc.customerDocumentProofId ?? doc.id;
    if (!id) return null;
    const res = await apiFetch(`${API_BASE}/customerdocumentproof/${encodeURIComponent(id)}/download`);
    if (!res.ok) return null;
    const blob = await res.blob();
    return blob && blob.size > 0 ? blob : null;
  };

  const handleViewDocument = async (doc) => {
    try {
      const blob = await fetchDocumentBlob(doc);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      // ignore
    }
  };

  const handleDownloadDocument = async (doc) => {
    try {
      const blob = await fetchDocumentBlob(doc);
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const rawName = doc.originalFileName || doc.fileName || doc.proofName || doc.documentTypeName || 'guarantor-document';
      const fileName = String(rawName).split(/[\\/]/).pop() || 'guarantor-document';
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      // ignore
    }
  };

  const handleDeleteDocument = async (doc) => {
    if (!allowDocEdit) return;
    const id = doc.customerDocumentProofId ?? doc.id;
    if (!id || !isCurrentGuarantorDocument(id) || !window.confirm('Delete this guarantor document?')) return;
    setBanner(null);
    setDocBusy(true);
    try {
      const res = await apiFetch(`${API_BASE}/customerdocumentproof/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (await isApplicationLockedResponse(res)) {
        setBanner({ type: 'error', text: 'This application is locked and can no longer be changed.' });
        return;
      }
      if (!res.ok && res.status !== 204) {
        const msg = await readErrorMessage(res, 'Failed to delete guarantor document.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      invalidateGuarantorCache({
        agentCustomerId: custId,
        applicationProductDetailsId: appProdId,
        guarantorId: guarantor.guarantorId,
      });
      await loadDocuments(guarantor.guarantorId);
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to delete guarantor document.' });
    } finally {
      setDocBusy(false);
    }
  };

  const resolveGuarantorDocumentTypeName = (doc) => {
    const explicitName = doc?.documentTypeName
      || doc?.DocumentTypeName
      || doc?.documentType?.name
      || doc?.documentType?.documentTypeName
      || doc?.documentTypeMaster?.documentTypeName
      || doc?.DocumentTypeMaster?.DocumentTypeName;
    if (explicitName) return explicitName;

    const documentTypeId = doc?.documentTypeId
      ?? doc?.DocumentTypeId
      ?? doc?.documentType?.documentTypeId
      ?? doc?.documentType?.id;
    const master = documentTypeOptions.find((row) => {
      const masterId = row?.documentTypeId ?? row?.DocumentTypeId ?? row?.id ?? row?.Id;
      return masterId !== undefined
        && masterId !== null
        && documentTypeId !== undefined
        && documentTypeId !== null
        && String(masterId) === String(documentTypeId);
    });
    return master?.documentTypeName
      || master?.DocumentTypeName
      || master?.documentTypeCode
      || master?.DocumentTypeCode
      || 'Document Type unavailable';
  };

  const resolveGuarantorProofName = (doc) => {
    const explicitName = doc?.proofName
      || doc?.ProofName
      || doc?.proof?.name
      || doc?.proof?.proofName
      || doc?.proofMaster?.proofName
      || doc?.ProofMaster?.ProofName;
    if (explicitName) return explicitName;

    const proofId = doc?.proofId
      ?? doc?.ProofId
      ?? doc?.proof?.proofId
      ?? doc?.proof?.id;
    const master = proofOptions.find((row) => {
      const masterId = row?.proofId ?? row?.ProofId ?? row?.id ?? row?.Id;
      return masterId !== undefined
        && masterId !== null
        && proofId !== undefined
        && proofId !== null
        && String(masterId) === String(proofId);
    });
    return master?.proofName
      || master?.ProofName
      || master?.proofCode
      || master?.ProofCode
      || 'Proof unavailable';
  };

  const handleSaveAndReturn = async () => {
    if (!allowDetailsEdit || !hydrationReady || documentMutationBusy || saveAndReturnInFlightRef.current) return false;
    saveAndReturnInFlightRef.current = true;

    try {
      let baseline;
      let current;
      try {
        baseline = dirtyBaselineRef.current ? JSON.parse(dirtyBaselineRef.current) : null;
        current = JSON.parse(dirtySnapshot);
      } catch {
        setBanner({ type: 'error', text: 'Unable to confirm the saved guarantor state. Please refresh and try again.' });
        return false;
      }
      if (!baseline) {
        setBanner({ type: 'error', text: 'Guarantor details are still being loaded. Please wait and try again.' });
        return false;
      }

      if (current.selectedFile) {
        setBanner({ type: 'error', text: 'Upload or remove the selected document before leaving this page.' });
        return false;
      }
      if (current.aadhaarNumber || current.otp) {
        setBanner({ type: 'error', text: 'Complete or cancel the pending Aadhaar verification before leaving this page.' });
        return false;
      }

      const detailsDirty = JSON.stringify(current.detailsForm) !== JSON.stringify(baseline.detailsForm);
      const addressDirty = current.mailingAsCurrent !== baseline.mailingAsCurrent
        || JSON.stringify(current.mailingForm) !== JSON.stringify(baseline.mailingForm);

      if (detailsDirty && !(await handleSaveDetails())) return false;
      if (addressDirty && !(await handleSaveCurrentAddress())) return false;

      // The values above were the values actually submitted (or already persisted),
      // so mark this exact state saved before allowing the parent to navigate.
      dirtyBaselineRef.current = dirtySnapshot;
      onDirtyStateChange?.(false);
      return true;
    } finally {
      saveAndReturnInFlightRef.current = false;
    }
  };

  useImperativeHandle(ref, () => ({ saveAndReturn: handleSaveAndReturn }), [handleSaveAndReturn]);

  if (!appProdId) return null;
  if (loading && !guarantor && !showForm && !forceForm && !dedicatedPage) return null;

  // Empty state: show "Add Guarantor" button for RM
  if (summaryOnly) {
    const name = guarantor?.fullName || guarantor?.FullName || guarantor?.name || guarantor?.guarantorName || '';
    const relationship = guarantor?.relationshipToApplicant || guarantor?.RelationshipToApplicant || '';
    return (
      <div className="rm-guarantor-wrapper rm-guarantor-wrapper--summary">
        <div className="rm-guarantor-summary-card">
          <div className="rm-guarantor-summary-copy">
            <div className="rm-guarantor-summary-heading">
              <h3 className="rm-guarantor-summary-title">Guarantor Details</h3>
              <span className="rm-guarantor-badge rm-guarantor-badge--optional">Optional</span>
            </div>
            {guarantor ? (
              <div className="rm-guarantor-summary-details">
                <strong>{name || 'Name unavailable'}</strong>
                <span>{relationship || 'Relationship unavailable'}</span>
                <span className={`rm-guarantor-badge ${guarantor.aadhaarVerified ? 'rm-guarantor-badge--verified' : 'rm-guarantor-badge--pending'}`}>
                  {guarantor.aadhaarVerified ? 'Aadhaar Verified' : 'Aadhaar Pending'}
                </span>
              </div>
            ) : (
              <span className="rm-guarantor-summary-empty">No guarantor added</span>
            )}
          </div>
          <div className="rm-guarantor-summary-actions">
            {!guarantor ? (
              allowDetailsEdit && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  icon={<UserPlus size={14} />}
                  onClick={onAdd || (() => setShowForm(true))}
                >
                  Add Guarantor
                </Button>
              )
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="rm-guarantor-icon-button"
                  icon={<Eye size={15} />}
                  title="View guarantor details"
                  aria-label="View guarantor details"
                  onClick={onView}
                />
                {allowDetailsEdit && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rm-guarantor-icon-button"
                    icon={<Pencil size={15} />}
                    title="Edit guarantor details"
                    aria-label="Edit guarantor details"
                    onClick={onEdit || (() => setShowForm(true))}
                  />
                )}
                {allowDetailsEdit && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="rm-guarantor-icon-button rm-guarantor-icon-button--danger"
                    icon={<Trash2 size={15} />}
                    title="Remove guarantor"
                    aria-label="Remove guarantor"
                    disabled={deleting}
                    onClick={handleDeleteGuarantor}
                  />
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!forceForm && !showForm && !guarantor) {
    if (!allowDetailsEdit && !dedicatedPage) return null;
    return (
      <div className={`rm-guarantor-wrapper${dedicatedPage ? ' rm-guarantor-wrapper--summary' : ''}`}>
        <div className="rm-guarantor-add-bar">
          <div className="rm-guarantor-add-info">
            <h4>Guarantor Details <span className="rm-guarantor-badge rm-guarantor-badge--optional">Optional</span></h4>
            <p>No guarantor added</p>
          </div>
          {allowDetailsEdit && (
            <Button
              type="button"
              variant="outline"
              icon={<UserPlus size={16} />}
              onClick={() => {
                setBanner(null);
                setShowForm(true);
              }}
            >
              Add Guarantor
            </Button>
          )}
        </div>
      </div>
    );
  }

  const aadhaarAddr = guarantor?.aadhaarAddress;

  return (
    <div className={`rm-guarantor-wrapper${dedicatedPage ? ' rm-guarantor-wrapper--dedicated' : ''}`}>
      <div className="rm-guarantor-card">
          {!dedicatedPage && (
            <div className="rm-guarantor-header">
              <div className="rm-guarantor-header-left">
                <h3 className="rm-guarantor-title">Guarantor Details</h3>
                <span className="rm-guarantor-badge rm-guarantor-badge--optional">Optional</span>
                {guarantor?.aadhaarVerified ? (
                  <span className="rm-guarantor-badge rm-guarantor-badge--verified">
                    <CheckCircle2 size={13} /> Aadhaar Verified
                  </span>
                ) : guarantor?.guarantorId ? (
                  <span className="rm-guarantor-badge rm-guarantor-badge--pending">
                    Aadhaar Pending
                  </span>
                ) : null}
              </div>
              {allowDetailsEdit && (
                <div style={{ display: 'flex', gap: '8px' }}>
                  {guarantor?.guarantorId ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      icon={<Trash2 size={14} />}
                      disabled={deleting}
                      onClick={handleDeleteGuarantor}
                    >
                      {deleting ? 'Removing...' : 'Remove Guarantor'}
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setShowForm(false);
                        setBanner(null);
                      }}
                    >
                      Cancel
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

        <div className="rm-guarantor-body">
          {banner && (
            <div className={`rm-guarantor-alert rm-guarantor-alert--${banner.type}`}>
              {banner.type === 'error' ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
              <span>{banner.text}</span>
            </div>
          )}

          {duplicateConflict && (
            <div className="rm-guarantor-alert rm-guarantor-alert--warning">
              <AlertCircle size={16} />
              <span>An existing guarantor was found. Your unsaved contact values were kept.</span>
              <Button type="button" variant="outline" size="sm" onClick={handleUseExistingGuarantor}>
                Load Existing Details
              </Button>
            </div>
          )}

          {aadhaarRefreshError && (
            <div className="rm-guarantor-alert rm-guarantor-alert--warning">
              <AlertCircle size={16} />
              <span>{aadhaarRefreshError}</span>
              <Button type="button" variant="outline" size="sm" onClick={handleRetryAadhaarRefresh}>
                Retry Retrieval
              </Button>
            </div>
          )}

          {/* 1. Basic / Entered Fields */}
          <div className="rm-guarantor-section">
            <div className="rm-guarantor-section-head">
              <h4 className="rm-guarantor-section-title">1. Contact Information</h4>
            </div>
            <div className="rm-guarantor-grid rm-guarantor-grid--4">
              <div className="rm-guarantor-field">
                <label className="rm-guarantor-label">PAN Number</label>
                <input
                  type="text"
                  className="rm-guarantor-input"
                  placeholder="ABCDE1234F"
                  maxLength={10}
                  value={detailsForm.panCardNo}
                  disabled={!allowDetailsEdit || savingDetails}
                  onChange={(e) =>
                    setDetailsForm((prev) => ({ ...prev, panCardNo: e.target.value.toUpperCase() }))
                  }
                />
              </div>
              <div className="rm-guarantor-field">
                <label className="rm-guarantor-label">Mobile Number</label>
                <input
                  type="tel"
                  className="rm-guarantor-input"
                  placeholder="10-digit mobile number"
                  maxLength={10}
                  value={detailsForm.mobileNumber}
                  disabled={!allowDetailsEdit || savingDetails}
                  onChange={(e) =>
                    setDetailsForm((prev) => ({
                      ...prev,
                      mobileNumber: e.target.value.replace(/\D/g, ''),
                    }))
                  }
                />
              </div>
              <div className="rm-guarantor-field">
                <label className="rm-guarantor-label">Email</label>
                <input
                  type="email"
                  className="rm-guarantor-input"
                  placeholder="guarantor@example.com"
                  value={detailsForm.email}
                  disabled={!allowDetailsEdit || savingDetails}
                  onChange={(e) =>
                    setDetailsForm((prev) => ({ ...prev, email: e.target.value }))
                  }
                />
              </div>
              <div className="rm-guarantor-field">
                <label className="rm-guarantor-label">Relationship to Applicant</label>
                <input
                  type="text"
                  className="rm-guarantor-input"
                  placeholder="e.g. Brother, Spouse, Father"
                  value={detailsForm.relationshipToApplicant}
                  disabled={!allowDetailsEdit || savingDetails}
                  onChange={(e) =>
                    setDetailsForm((prev) => ({
                      ...prev,
                      relationshipToApplicant: e.target.value,
                    }))
                  }
                />
              </div>
            </div>
            {allowDetailsEdit && (
              <div className="rm-guarantor-actions">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={savingDetails || (!guarantor?.guarantorId && guarantorLookupState !== 'confirmed-absent')}
                  onClick={handleSaveDetails}
                >
                  {savingDetails
                    ? 'Saving...'
                    : 'Save Details'}
                </Button>
              </div>
            )}
          </div>

          {/* 2. Aadhaar OTP Verification & Read-Only Aadhaar Profile */}
          {(dedicatedPage || guarantor?.guarantorId) && (
            <div className="rm-guarantor-section">
              <div className="rm-guarantor-section-head">
                <h4 className="rm-guarantor-section-title">2. Aadhaar Verification</h4>
              </div>

              {!guarantor?.guarantorId && (
                <p className="rm-guarantor-prerequisite">
                  Save the contact details first to create the guarantor record before starting Aadhaar verification.
                </p>
              )}

              {!guarantor?.aadhaarVerified && allowDetailsEdit && (
                <div className="rm-guarantor-otp-row">
                  <div className="rm-guarantor-otp-group">
                    <div className="rm-guarantor-field">
                      <label className="rm-guarantor-label">Aadhaar Number</label>
                      <input
                        type="text"
                        className="rm-guarantor-input"
                        placeholder="Enter 12-digit Aadhaar number"
                        maxLength={12}
                        value={aadhaarNumber}
                        disabled={!guarantor?.guarantorId || otpBusy}
                        onChange={(e) => {
                          setAadhaarNumber(e.target.value.replace(/\D/g, ''));
                          setOtp('');
                          setOtpSent(false);
                          setOtpCooldownSeconds(0);
                        }}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      icon={<ShieldCheck size={15} />}
                      disabled={!guarantor?.guarantorId || otpBusy || otpCooldownSeconds > 0}
                      onClick={handleSendOtp}
                    >
                      {otpBusy && !otpSent
                        ? 'Sending...'
                        : otpCooldownSeconds > 0
                        ? `Resend OTP (${otpCooldownSeconds}s)`
                        : otpSent
                        ? 'Resend OTP'
                        : 'Send OTP'}
                    </Button>
                  </div>

                  {otpSent && (
                    <div className="rm-guarantor-otp-group">
                      <div className="rm-guarantor-field">
                        <label className="rm-guarantor-label">Enter OTP</label>
                        <input
                          type="text"
                          className="rm-guarantor-input"
                          placeholder="6-digit OTP"
                          maxLength={6}
                          value={otp}
                          disabled={!guarantor?.guarantorId || otpBusy}
                          onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={!guarantor?.guarantorId || otpBusy}
                        onClick={handleVerifyOtp}
                      >
                        {otpBusy ? 'Verifying...' : 'Verify OTP'}
                      </Button>
                    </div>
                  )}
                </div>
              )}

              <div className="rm-guarantor-grid rm-guarantor-grid--4">
                <div className="rm-guarantor-field">
                  <label className="rm-guarantor-label">Full Name (Aadhaar)</label>
                  <input
                    type="text"
                    className="rm-guarantor-input"
                    value={guarantor?.fullName || '—'}
                    readOnly
                  />
                </div>
                <div className="rm-guarantor-field">
                  <label className="rm-guarantor-label">Date of Birth (Aadhaar)</label>
                  <input
                    type="text"
                    className="rm-guarantor-input"
                    value={guarantor?.dateOfBirth || '—'}
                    readOnly
                  />
                </div>
                <div className="rm-guarantor-field">
                  <label className="rm-guarantor-label">Gender (Aadhaar)</label>
                  <input
                    type="text"
                    className="rm-guarantor-input"
                    value={guarantor?.gender || '—'}
                    readOnly
                  />
                </div>
                <div className="rm-guarantor-field">
                  <label className="rm-guarantor-label">Masked Aadhaar</label>
                  <input
                    type="text"
                    className="rm-guarantor-input"
                    value={guarantor?.maskedAadhaar || '—'}
                    readOnly
                  />
                </div>
              </div>

            </div>
          )}

          {/* 3. Aadhaar & Current / Mailing Address */}
          {(dedicatedPage || guarantor?.guarantorId) && (
            <div className="rm-guarantor-section">
              <div className="rm-guarantor-section-head">
                <h4 className="rm-guarantor-section-title">3. Address Details</h4>
              </div>

              {aadhaarAddr && (
                <div className="rm-guarantor-grid rm-guarantor-grid--address-preview">
                  <div className="rm-guarantor-field rm-guarantor-field--full">
                    <label className="rm-guarantor-label">Aadhaar Address (Read-Only)</label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={[
                        aadhaarAddr.addressLine1,
                        aadhaarAddr.addressLine2,
                        aadhaarAddr.landmark,
                        aadhaarAddr.city,
                        aadhaarAddr.state,
                        aadhaarAddr.pincode,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                      readOnly
                    />
                  </div>
                </div>
              )}

              <div className="rm-guarantor-toggle-row">
                <span className="rm-guarantor-label">
                  Mailing / Current address same as Aadhaar?
                  {!guarantor?.aadhaarVerified && (
                    <span style={{ fontWeight: 400, color: '#64748b', marginLeft: '6px' }}>
                      (Verify Aadhaar first)
                    </span>
                  )}
                </span>
                <div className="rm-guarantor-toggle-btns">
                  <button
                    type="button"
                     className={`rm-guarantor-toggle-btn ${mailingAsCurrent === true ? 'is-active' : ''}`}
                    disabled={!allowDetailsEdit || !guarantor?.aadhaarVerified || savingAddress}
                    onClick={() => setMailingAsCurrent(true)}
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                     className={`rm-guarantor-toggle-btn ${mailingAsCurrent === false ? 'is-active' : ''}`}
                    disabled={!allowDetailsEdit || !guarantor?.aadhaarVerified || savingAddress}
                    onClick={() => setMailingAsCurrent(false)}
                  >
                    No
                  </button>
                </div>
              </div>

              {mailingAsCurrent === false && (
                <div className="rm-guarantor-grid rm-guarantor-grid--4">
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">
                      Address Line 1 <span className="rm-required-star">*</span>
                    </label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={mailingForm.addressLine1}
                      disabled={!allowDetailsEdit || !guarantor?.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({ ...prev, addressLine1: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">Address Line 2</label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={mailingForm.addressLine2}
                      disabled={!allowDetailsEdit || !guarantor?.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({ ...prev, addressLine2: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">Landmark</label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={mailingForm.landmark}
                      disabled={!allowDetailsEdit || !guarantor?.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({ ...prev, landmark: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">
                      City <span className="rm-required-star">*</span>
                    </label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={mailingForm.city}
                      disabled={!allowDetailsEdit || !guarantor?.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({ ...prev, city: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">
                      State <span className="rm-required-star">*</span>
                    </label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={mailingForm.state}
                      disabled={!allowDetailsEdit || !guarantor?.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({ ...prev, state: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">
                      Pincode <span className="rm-required-star">*</span>
                    </label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      maxLength={6}
                      value={mailingForm.pincode}
                      disabled={!allowDetailsEdit || !guarantor?.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({
                          ...prev,
                          pincode: e.target.value.replace(/\D/g, ''),
                        }))
                      }
                    />
                  </div>
                </div>
              )}

              {allowDetailsEdit && guarantor?.aadhaarVerified && (
                <div className="rm-guarantor-actions">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={savingAddress}
                    onClick={handleSaveCurrentAddress}
                  >
                    {savingAddress ? 'Saving...' : 'Save Address'}
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* 4. Guarantor Documents */}
          {(dedicatedPage || guarantor?.guarantorId) && (
            <div className="rm-guarantor-section">
              <div className="rm-guarantor-section-head">
                <h4 className="rm-guarantor-section-title">4. Guarantor Documents</h4>
                <span className="rm-guarantor-document-count">{docs.length} uploaded</span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  icon={<RefreshCw size={13} />}
                  disabled={docsLoading || documentMutationBusy || !guarantor?.guarantorId}
                  onClick={() => guarantor?.guarantorId && loadDocuments(guarantor.guarantorId)}
                >
                  Refresh
                </Button>
              </div>

              {allowDocEdit && guarantor?.guarantorId && (
                <div className="rm-guarantor-doc-upload-bar">
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">Document Type</label>
                    <select
                      className="rm-guarantor-input"
                      value={selectedDocTypeId}
                      disabled={documentMutationBusy}
                      onChange={(e) => {
                        setSelectedDocTypeId(e.target.value);
                        setSelectedProofId('');
                        setSelectedFile(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                    >
                      <option value="">Select Document Type</option>
                      {documentTypeOptions.map((dt) => {
                        const id = dt.documentTypeId ?? dt.id ?? dt.value;
                        const label = dt.documentTypeName ?? dt.name ?? dt.label ?? `Doc #${id}`;
                        return (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">Proof</label>
                    <select
                      className="rm-guarantor-input"
                      value={selectedProofId}
                      disabled={documentMutationBusy || !hasValidDocumentType}
                      onChange={(e) => {
                        setSelectedProofId(e.target.value);
                        setSelectedFile(null);
                        if (fileInputRef.current) fileInputRef.current.value = '';
                      }}
                    >
                      <option value="">
                        {!selectedDocTypeId ? 'Select Document Type first' : 'Select Proof'}
                      </option>
                      {proofOptions
                        .filter((p) => {
                          const pDocTypeId = p.documentTypeId ?? p.DocumentTypeId;
                          return (
                            !selectedDocTypeId ||
                            (pDocTypeId != null && String(pDocTypeId) === String(selectedDocTypeId))
                          );
                        })
                        .map((p) => {
                          const id = p.proofId ?? p.ProofId ?? p.id;
                          const label = p.proofName ?? p.ProofName ?? p.name ?? `Proof #${id}`;
                          return (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          );
                        })}
                    </select>
                  </div>

                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">File (PDF / JPG / PNG)</label>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="rm-guarantor-input"
                      style={{ paddingTop: '6px' }}
                      disabled={documentMutationBusy || !hasValidDocumentType || !hasValidProof}
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        setSelectedFile(file);
                        if (file && !isSupportedGuarantorFile(file)) {
                          setBanner({ type: 'error', text: GUARANTOR_FILE_TYPE_ERROR });
                        } else if (file && !isWithinGuarantorFileSize(file)) {
                          setBanner({ type: 'error', text: GUARANTOR_FILE_SIZE_ERROR });
                        } else if (
                          banner?.text === GUARANTOR_FILE_TYPE_ERROR
                          || banner?.text === GUARANTOR_FILE_SIZE_ERROR
                        ) {
                          setBanner(null);
                        }
                      }}
                    />
                  </div>

                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    icon={<Upload size={14} />}
                    disabled={
                      documentMutationBusy
                      || !custId
                      || !appProdId
                      || !hasValidDocumentType
                      || !hasValidProof
                      || !isSupportedGuarantorFile(selectedFile)
                      || !isWithinGuarantorFileSize(selectedFile)
                    }
                    onClick={handleUploadDocument}
                  >
                    {docBusy ? 'Uploading...' : 'Upload'}
                  </Button>
                </div>
              )}

              <input
                ref={replaceInputRef}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleReplaceDocument(f);
                }}
              />

              {!guarantor?.guarantorId ? (
                <p className="rm-guarantor-prerequisite">
                  Save the contact details first to add guarantor documents.
                </p>
              ) : docsLoading ? (
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#64748b' }}>
                  Loading guarantor documents...
                </p>
              ) : docs.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#64748b' }}>
                  No guarantor documents uploaded yet.
                </p>
              ) : (
                <div className="rm-guarantor-doc-table-wrap">
                  <table className="rm-guarantor-doc-table">
                    <thead>
                      <tr>
                        <th scope="col">S.No</th>
                        <th scope="col">Document Type</th>
                        <th scope="col">Proof</th>
                        <th scope="col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {docs.map((doc, index) => {
                        const id = doc.customerDocumentProofId ?? doc.id;
                        const documentTypeName = resolveGuarantorDocumentTypeName(doc);
                        const proofName = resolveGuarantorProofName(doc);
                        const documentLabel = `${documentTypeName} ${proofName}`.trim();
                        return (
                          <tr key={id || `guarantor-document-${index}`}>
                            <td>{index + 1}</td>
                            <td>{documentTypeName}</td>
                            <td>{proofName}</td>
                            <td>
                              <div className="new-apps-actions-cell">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="new-apps-action-btn"
                                  title="View document"
                                  aria-label={`View ${documentLabel}`}
                                  onClick={() => handleViewDocument(doc)}
                                >
                                  <Eye size={16} />
                                </Button>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  className="new-apps-action-btn"
                                  title="Download document"
                                  aria-label={`Download ${documentLabel}`}
                                  onClick={() => handleDownloadDocument(doc)}
                                >
                                  <Download size={16} />
                                </Button>
                                {allowDocEdit && (
                                  <>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="new-apps-action-btn"
                                      title="Replace document"
                                      aria-label={`Replace ${documentLabel}`}
                                      disabled={docBusy}
                                      onClick={() => {
                                        setReplacingDocId(id);
                                        replaceInputRef.current?.click();
                                      }}
                                    >
                                      <Pencil size={16} />
                                    </Button>
                                    <Button
                                      type="button"
                                      variant="outline"
                                      size="sm"
                                      className="new-apps-action-btn rm-guarantor-icon-button--danger"
                                      title="Remove document"
                                      aria-label={`Remove ${documentLabel}`}
                                      disabled={docBusy}
                                      onClick={() => handleDeleteDocument(doc)}
                                    >
                                      <Trash2 size={16} />
                                    </Button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

export default GuarantorSection;
