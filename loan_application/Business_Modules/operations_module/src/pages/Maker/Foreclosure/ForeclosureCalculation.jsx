import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, CornerUpLeft, Download, Eye, FileText, RefreshCw, Save, Share2, TriangleAlert, X } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { getStoredRoleCode } from '../../../../../../Core/src/auth/session';
import OperationsLayout from '../../../layouts/OperationsLayout';
import { ROUTES } from '../../../config/routeConfig';
import operationsForeclosureService, { getForeclosureApiErrorMessage, resolveForeclosureLoanIdentity } from '../../../services/operationsForeclosureService';
import operationsForeclosureRequestService, { FORECLOSURE_ELIGIBILITY_EXCLUSION_STATUSES, getForeclosureRequestStatusLabel, normalizeForeclosureRequestStatus } from '../../../services/operationsForeclosureRequestService';
import operationsApplicationService, { OPERATIONS_DOCUMENT_TYPES } from '../../../services/operationsApplicationService';
import approvalDocumentService, { resolveUploadedBy } from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import { buildForeclosureLetterModel, foreclosureLetterFileName, generateForeclosureLetterPdf } from '../../../services/foreclosureLetterExport';
import { formatDate, formatDateTime, getIstCalendarDateString, getIstTodayDateString } from '../../../../../../Core/src/utils/dateHelper';
import './Foreclosure.css';

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') return record[key];
  }
  return null;
}

function unwrapRecord(value) {
  if (!value || typeof value !== 'object') return {};
  if (value.value && typeof value.value === 'object' && !Array.isArray(value.value)) return value.value;
  if (value.result && typeof value.result === 'object' && !Array.isArray(value.result)) return value.result;
  if (value.data && typeof value.data === 'object' && !Array.isArray(value.data)) return value.data;
  return value;
}

function getCalculationId(record) {
  return readValue(record, 'operationsForeclosureCalculationId', 'OperationsForeclosureCalculationId', 'foreclosureCalculationId', 'id', 'Id');
}

function getApplicationDocumentId(record) {
  return readValue(record, 'documentId', 'DocumentId', 'applicationDocumentId', 'ApplicationDocumentId', 'id', 'Id');
}

function getApplicationDocumentProductId(record) {
  return readValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
}

function getApplicationDocumentType(record) {
  return readValue(record, 'documentType', 'DocumentType', 'documentTypeCode', 'DocumentTypeCode', 'documentTypeName', 'DocumentTypeName');
}

function getApplicationDocumentCalculationId(record) {
  return readValue(record, 'operationsForeclosureCalculationId', 'OperationsForeclosureCalculationId');
}

function getApplicationDocumentRefreshFlag(record) {
  return readValue(record, 'foreclosureLetterRequiresRefresh', 'ForeclosureLetterRequiresRefresh');
}

function validateForeclosureDocument(record, applicationProductDetailsId, requiredCalculationId) {
  if (!getApplicationDocumentId(record)) {
    return { valid: false, message: 'Foreclosure letter must be generated and saved.' };
  }

  const documentType = getApplicationDocumentType(record);
  if (!documentType || String(documentType).trim().toUpperCase() !== OPERATIONS_DOCUMENT_TYPES.FORECLOSURE_LETTER) {
    return { valid: false, message: 'Unable to verify foreclosure letter consistency. Please retry.' };
  }

  const linkedProductId = getApplicationDocumentProductId(record);
  if (linkedProductId == null || !sameIdentifier(linkedProductId, applicationProductDetailsId)) {
    return { valid: false, message: 'The foreclosure letter does not belong to the selected application.' };
  }

  const linkedCalculationId = getApplicationDocumentCalculationId(record);
  if (linkedCalculationId == null) {
    return { valid: false, message: 'The foreclosure letter is not linked to the saved calculation. Please regenerate it.' };
  }
  if (requiredCalculationId == null || !sameIdentifier(linkedCalculationId, requiredCalculationId)) {
    return { valid: false, message: 'The foreclosure letter belongs to a different calculation. Please regenerate it.' };
  }

  const requiresRefresh = getApplicationDocumentRefreshFlag(record);
  if (typeof requiresRefresh !== 'boolean') {
    return { valid: false, message: 'Unable to verify foreclosure letter consistency. Please retry.' };
  }
  if (requiresRefresh) {
    return { valid: false, message: 'The foreclosure calculation has been updated. Regenerate the foreclosure letter before proceeding.' };
  }

  return { valid: true, message: '' };
}

function calculationDocumentKey(record) {
  if (!record) return '';
  return `${getCalculationId(record)}:${record.createdAt || ''}:${record.foreclosureDate || ''}:${record.finalForeclosureAmount ?? ''}`;
}

function responseToPdfBlob(response) {
  const raw = response?.data ?? response;
  if (raw instanceof Blob) return raw.type === 'application/pdf' ? raw : new Blob([raw], { type: 'application/pdf' });
  return new Blob([raw], { type: 'application/pdf' });
}

function formatAmount(value, missingLabel = '—') {
  if (value === null || value === undefined || value === '') return missingLabel;
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(value);
}

function formatPercent(value) {
  if (value === null || value === undefined || value === '') return '—';
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? `${numericValue.toFixed(2)}%` : String(value);
}

function normalizeDateInputValue(value) {
  if (value === null || value === undefined || String(value).trim() === '') return '';
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [year, month, day] = text.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) return text;
    return '';
  }
  return getIstCalendarDateString(value) || '';
}

function isValidDateInput(value) {
  return Boolean(value) && normalizeDateInputValue(value) === value;
}

function formatDisplayDate(value) {
  return value ? formatDate(value) : '—';
}

function isNonNegativeAmount(value) {
  if (String(value ?? '').trim() === '') return false;
  const numericValue = Number(value);
  return Number.isFinite(numericValue) && numericValue >= 0;
}

function savedInputValues(record) {
  return {
    foreclosureDate: normalizeDateInputValue(readValue(record, 'foreclosureDate')),
    interestForTheMonth: readValue(record, 'interestForTheMonth') ?? '',
    excessRefundable: readValue(record, 'excessRefundable') ?? '',
  };
}

function calculationFields(record) {
  const source = unwrapRecord(record);
  return {
    ...source,
    operationsForeclosureCalculationId: getCalculationId(source),
    status: readValue(source, 'status'),
    createdAt: readValue(source, 'createdAt'),
  };
}

const ACTIVE_REQUEST_STATUSES = FORECLOSURE_ELIGIBILITY_EXCLUSION_STATUSES;

function requestRows(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  const nested = value.items
    ?? value.Items
    ?? value.requests
    ?? value.Requests
    ?? value.eligibleLoans
    ?? value.EligibleLoans
    ?? value.loans
    ?? value.Loans
    ?? value.value
    ?? value.data
    ?? value.result;
  return Array.isArray(nested) ? nested : nested && typeof nested === 'object' ? [nested] : [value];
}

function requestRecord(value) {
  if (!value || typeof value !== 'object') return {};
  const nested = value.request || value.Request;
  return nested && typeof nested === 'object' ? { ...value, ...nested } : value;
}

function requestFields(record) {
  const source = requestRecord(record);
  const permissions = readValue(source, 'permissions', 'Permissions') || {};
  const workflow = readValue(source, 'workflow', 'Workflow') || {};
  const calculation = readValue(source, 'calculation', 'Calculation', 'foreclosureCalculation', 'ForeclosureCalculation') || {};
  const status = readValue(source, 'requestStatus', 'RequestStatus', 'status', 'Status', 'workflowStatusCode', 'WorkflowStatusCode')
    || readValue(workflow, 'requestStatus', 'RequestStatus', 'status', 'Status', 'workflowStatusCode', 'WorkflowStatusCode');
  return {
    ...source,
    operationsForeclosureRequestId: readValue(source, 'operationsForeclosureRequestId', 'OperationsForeclosureRequestId', 'requestId', 'RequestId', 'id', 'Id'),
    operationsForeclosureCalculationId: readValue(source, 'operationsForeclosureCalculationId', 'OperationsForeclosureCalculationId')
      ?? readValue(calculation, 'operationsForeclosureCalculationId', 'OperationsForeclosureCalculationId'),
    agentCustomerId: readValue(source, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId')
      ?? readValue(calculation, 'agentCustomerId', 'AgentCustomerId'),
    applicationProductDetailsId: readValue(source, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
      ?? readValue(calculation, 'applicationProductDetailsId', 'ApplicationProductDetailsId'),
    status: normalizeForeclosureRequestStatus(status),
    makerRemarks: readValue(source, 'makerRemarks', 'MakerRemarks')
      || readValue(workflow, 'makerRemarks', 'MakerRemarks') || '',
    checkerRemarks: readValue(source, 'checkerRemarks', 'CheckerRemarks', 'returnRemarks', 'ReturnRemarks')
      || readValue(workflow, 'checkerRemarks', 'CheckerRemarks', 'returnRemarks', 'ReturnRemarks') || '',
    canMakerEdit: readValue(source, 'canMakerEdit', 'CanMakerEdit') === true || readValue(permissions, 'canMakerEdit', 'CanMakerEdit') === true,
    canMakerSubmit: readValue(source, 'canMakerSubmit', 'CanMakerSubmit') === true || readValue(permissions, 'canMakerSubmit', 'CanMakerSubmit') === true,
    canCheckerReview: readValue(source, 'canCheckerReview', 'CanCheckerReview') === true || readValue(permissions, 'canCheckerReview', 'CanCheckerReview') === true,
  };
}

function requestId(record) {
  return readValue(record, 'operationsForeclosureRequestId', 'OperationsForeclosureRequestId', 'requestId', 'RequestId', 'id', 'Id');
}

function sameIdentifier(left, right) {
  return left !== null
    && left !== undefined
    && right !== null
    && right !== undefined
    && String(left).trim() === String(right).trim();
}

function matchesLoanRequest(record, agentCustomerId, applicationProductDetailsId) {
  const request = requestFields(record);
  return sameIdentifier(request.agentCustomerId, agentCustomerId)
    && sameIdentifier(request.applicationProductDetailsId, applicationProductDetailsId);
}

function FieldValue({ label, value, amount = false, percent = false, missingLabel = '—' }) {
  return (
    <div className="operations-foreclosure-field-value">
      <dt>{label}</dt>
      <dd>{amount ? formatAmount(value, missingLabel) : percent ? formatPercent(value) : (value === null || value === undefined || value === '' ? missingLabel : String(value))}</dd>
    </div>
  );
}

export default function ForeclosureCalculation({ readOnly = false, backRoute = ROUTES.MAKER_FORECLOSURE }) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const agentCustomerId = searchParams.get('applicationId') || '';
  const applicationProductDetailsId = searchParams.get('applicationProductDetailsId') || '';
  const routeRequestId = searchParams.get('requestId') || '';
  const requestedMode = searchParams.get('mode') || '';
  const previewRequestRef = useRef(0);
  const requestDetailsRefreshRef = useRef(0);
  const calculateInFlightRef = useRef(false);
  const requestActionInFlightRef = useRef(false);
  const pdfGenerationRef = useRef(0);
  const remarksTouchedRef = useRef(false);
  const letterObjectUrlRef = useRef('');
  const formTouchedRef = useRef(false);
  const [form, setForm] = useState({
    foreclosureDate: getIstTodayDateString(),
    interestForTheMonth: '',
    excessRefundable: '',
  });
  const [applicationState, setApplicationState] = useState({ status: 'idle', data: null, error: '' });
  const [previewState, setPreviewState] = useState({ status: 'idle', data: null, error: '', key: '' });
  const [savedState, setSavedState] = useState({ status: 'idle', data: null, error: '', outdated: false });
  const [requestState, setRequestState] = useState({ status: 'idle', data: null, error: '' });
  const [requestPermissions, setRequestPermissions] = useState({ status: 'idle', canMakerSubmit: false, error: '' });
  const [activeRequestLookup, setActiveRequestLookup] = useState({ status: 'idle', data: null, error: '' });
  const [validationErrors, setValidationErrors] = useState({});
  const [previewRefreshKey, setPreviewRefreshKey] = useState(0);
  const [calculateState, setCalculateState] = useState('idle');
  const [updateState, setUpdateState] = useState('idle');
  const [isEditing, setIsEditing] = useState(false);
  const [makerRemarks, setMakerRemarks] = useState('');
  const [requestActionState, setRequestActionState] = useState('idle');
  const [reviewActionState, setReviewActionState] = useState('idle');
  const [checkerModalMode, setCheckerModalMode] = useState('');
  const [checkerRemarks, setCheckerRemarks] = useState('');
  const [checkerPdfValidation, setCheckerPdfValidation] = useState({ status: 'idle', error: '' });
  const [checkerActionUncertain, setCheckerActionUncertain] = useState(false);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitModalResubmit, setSubmitModalResubmit] = useState(false);
  const [pdfReadiness, setPdfReadiness] = useState({ status: 'idle', key: '', error: '' });
  const [documentState, setDocumentState] = useState({ status: 'idle', data: null, error: '', key: '' });
  const [documentRetryKey, setDocumentRetryKey] = useState(0);
  const [letterState, setLetterState] = useState({ status: 'idle', action: '', error: '', viewerUrl: '' });

  const previewKey = useMemo(
    () => `${agentCustomerId}:${applicationProductDetailsId}:${form.foreclosureDate}`,
    [agentCustomerId, applicationProductDetailsId, form.foreclosureDate],
  );

  useEffect(() => {
    if ((!agentCustomerId || !applicationProductDetailsId) && !routeRequestId) {
      setApplicationState({ status: 'error', data: null, error: 'Customer and product context are required to open Foreclosure.' });
      setSavedState({ status: 'ready', data: null, error: '', outdated: false });
      setRequestState({ status: 'ready', data: null, error: '' });
      setRequestPermissions({ status: 'error', canMakerSubmit: false, error: 'Customer and product context are required.' });
      setActiveRequestLookup({ status: 'error', data: null, error: 'Customer and product context are required.' });
      setIsEditing(false);
      return undefined;
    }

    let cancelled = false;
    formTouchedRef.current = false;
    remarksTouchedRef.current = false;
    setApplicationState({ status: 'loading', data: null, error: '' });
    setSavedState((current) => ({ ...current, status: 'loading', error: '' }));
    setRequestState({ status: routeRequestId ? 'loading' : 'ready', data: null, error: '' });
    setRequestPermissions({ status: routeRequestId ? 'ready' : 'loading', canMakerSubmit: false, error: '' });
    setActiveRequestLookup({ status: routeRequestId ? 'ready' : 'loading', data: null, error: '' });
    setPdfReadiness({ status: 'idle', key: '', error: '' });
    setDocumentState({ status: 'idle', data: null, error: '', key: '' });
    setCheckerPdfValidation({ status: readOnly ? 'loading' : 'idle', error: '' });
    setCheckerActionUncertain(false);

    const applyIdentity = (identityResult) => {
      if (identityResult.status === 'fulfilled' && identityResult.value.identityStatus === 'verified') {
        setApplicationState({ status: 'ready', data: identityResult.value, error: '' });
        return true;
      }
      const identity = identityResult.status === 'fulfilled' ? identityResult.value : null;
      setApplicationState({
        status: 'error',
        data: identity,
        error: identity?.identityError || getForeclosureApiErrorMessage(identityResult.reason, 'Unable to verify the selected loan identity.'),
      });
      return false;
    };

    const applySavedCalculation = (calculation) => {
      const mapped = calculationFields(calculation);
      setSavedState({ status: 'ready', data: mapped, error: '', outdated: false });
      setIsEditing(false);
      setForm((current) => ({ ...current, ...savedInputValues(mapped) }));
    };

    const loadRequestPage = async () => {
      try {
        const response = await operationsForeclosureRequestService.getById(routeRequestId);
        const request = requestFields(response);
        const requestAgentCustomerId = request.agentCustomerId || agentCustomerId;
        const requestProductDetailsId = request.applicationProductDetailsId || applicationProductDetailsId;
        const calculationId = request.operationsForeclosureCalculationId;
        if (!requestAgentCustomerId || requestProductDetailsId == null || calculationId == null) {
          throw new Error('The foreclosure request is missing its verified loan or saved calculation link.');
        }
        if ((agentCustomerId && !sameIdentifier(requestAgentCustomerId, agentCustomerId))
          || (applicationProductDetailsId && !sameIdentifier(requestProductDetailsId, applicationProductDetailsId))) {
          throw new Error('The selected foreclosure request does not match the selected loan.');
        }

        const [identityResult, calculationResult] = await Promise.allSettled([
          resolveForeclosureLoanIdentity(requestAgentCustomerId, requestProductDetailsId),
          operationsForeclosureService.getById(calculationId),
        ]);
        if (cancelled) return;
        applyIdentity(identityResult);
        setRequestState({ status: 'ready', data: request, error: '' });
        setActiveRequestLookup({ status: 'ready', data: request, error: '' });
        if (!remarksTouchedRef.current) setMakerRemarks(request.makerRemarks || '');
        if (calculationResult.status === 'rejected') {
          setSavedState({ status: 'error', data: null, error: getForeclosureApiErrorMessage(calculationResult.reason, 'Unable to load the linked saved calculation.'), outdated: false });
          return;
        }
        const linkedCalculation = calculationFields(calculationResult.value);
        const calculationAgentCustomerId = readValue(linkedCalculation, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
        const calculationProductDetailsId = readValue(linkedCalculation, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
        if ((calculationAgentCustomerId != null && !sameIdentifier(calculationAgentCustomerId, requestAgentCustomerId))
          || (calculationProductDetailsId != null && !sameIdentifier(calculationProductDetailsId, requestProductDetailsId))) {
          throw new Error('The linked foreclosure calculation does not match the requested loan.');
        }
        applySavedCalculation(linkedCalculation);
      } catch (error) {
        if (cancelled) return;
        const message = getForeclosureApiErrorMessage(error, 'Unable to load the foreclosure request.');
        setRequestState({ status: 'error', data: null, error: message });
        setSavedState({ status: 'ready', data: null, error: '', outdated: false });
        setApplicationState({ status: 'error', data: null, error: message });
      }
    };

    const loadEligibleCalculationPage = async () => {
      const [identityResult, latestResult, eligibleResult, activeResult] = await Promise.allSettled([
        resolveForeclosureLoanIdentity(agentCustomerId, applicationProductDetailsId),
        operationsForeclosureService.getByCustomer(agentCustomerId, applicationProductDetailsId),
        operationsForeclosureRequestService.getEligible(),
        Promise.all(ACTIVE_REQUEST_STATUSES.map((status) => operationsForeclosureRequestService.getRequests(status))),
      ]);
      if (cancelled) return;
      applyIdentity(identityResult);

      if (eligibleResult.status === 'fulfilled') {
        const eligible = requestRows(eligibleResult.value)
          .map(requestFields)
          .find((record) => matchesLoanRequest(record, agentCustomerId, applicationProductDetailsId));
        setRequestPermissions({
          status: 'ready',
          canMakerSubmit: eligible?.canMakerSubmit === true,
          error: eligible ? '' : 'The selected loan is not present in the authoritative foreclosure eligibility response.',
        });
      } else {
        setRequestPermissions({
          status: 'error',
          canMakerSubmit: false,
          error: getForeclosureApiErrorMessage(eligibleResult.reason, 'Unable to verify foreclosure request permissions.'),
        });
      }

      let activeRequest = null;
      if (activeResult.status === 'fulfilled') {
        activeRequest = activeResult.value
          .flatMap((response) => requestRows(response).map(requestFields))
          .find((record) => matchesLoanRequest(record, agentCustomerId, applicationProductDetailsId)) || null;
        setActiveRequestLookup({ status: 'ready', data: activeRequest, error: '' });
        setRequestState({ status: 'ready', data: activeRequest, error: '' });
        if (activeRequest && !remarksTouchedRef.current) setMakerRemarks(activeRequest.makerRemarks || '');
      } else {
        setActiveRequestLookup({
          status: 'error',
          data: null,
          error: getForeclosureApiErrorMessage(activeResult.reason, 'Unable to verify existing foreclosure requests.'),
        });
      }

      if (latestResult.status === 'rejected') {
        setSavedState({ status: 'error', data: null, error: getForeclosureApiErrorMessage(latestResult.reason, 'Unable to load the latest saved calculation.'), outdated: false });
        return;
      }

      if (activeRequest) {
        const linkedCalculationId = activeRequest.operationsForeclosureCalculationId;
        if (linkedCalculationId == null) {
          setSavedState({ status: 'error', data: null, error: 'The existing foreclosure request has no linked saved calculation.', outdated: false });
          return;
        }
        try {
          const saved = await operationsForeclosureService.getById(linkedCalculationId);
          if (!cancelled) applySavedCalculation(saved);
        } catch (error) {
          if (!cancelled) setSavedState({ status: 'error', data: null, error: getForeclosureApiErrorMessage(error, 'Unable to load the calculation linked to the existing request.'), outdated: false });
        }
        return;
      }

      const latest = latestResult.value;
      if (!latest) {
        setSavedState({ status: 'ready', data: null, error: '', outdated: false });
        setIsEditing(false);
        return;
      }

      const latestId = getCalculationId(latest);
      if (latestId == null) {
        applySavedCalculation(latest);
        return;
      }
      try {
        const saved = await operationsForeclosureService.getById(latestId);
        if (!cancelled) applySavedCalculation(saved);
      } catch (error) {
        if (!cancelled) setSavedState({ status: 'error', data: null, error: getForeclosureApiErrorMessage(error, 'Unable to load the saved calculation details.'), outdated: false });
      }
    };

    if (routeRequestId) loadRequestPage();
    else loadEligibleCalculationPage();

    return () => { cancelled = true; };
  }, [agentCustomerId, applicationProductDetailsId, routeRequestId]);

  useEffect(() => {
    if (applicationState.status !== 'ready' || !agentCustomerId || !applicationProductDetailsId || !isValidDateInput(form.foreclosureDate)) return undefined;
    const requestId = previewRequestRef.current + 1;
    previewRequestRef.current = requestId;
    const timer = window.setTimeout(async () => {
      setPreviewState((current) => ({ ...current, status: 'loading', error: '' }));
      try {
        const data = await operationsForeclosureService.preview({
          agentCustomerId,
          applicationProductDetailsId,
          foreclosureDate: form.foreclosureDate,
        });
        if (previewRequestRef.current !== requestId) return;
        setPreviewState({ status: 'ready', data, error: '', key: previewKey });
      } catch (error) {
        if (previewRequestRef.current !== requestId) return;
        setPreviewState((current) => ({ ...current, status: 'error', error: getForeclosureApiErrorMessage(error, 'Unable to load the foreclosure preview.') }));
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      previewRequestRef.current += 1;
    };
  }, [agentCustomerId, applicationProductDetailsId, applicationState.status, form.foreclosureDate, previewKey, previewRefreshKey]);

  useEffect(() => () => { previewRequestRef.current += 1; }, []);

  useEffect(() => () => {
    if (letterObjectUrlRef.current) URL.revokeObjectURL(letterObjectUrlRef.current);
  }, []);

  const updateField = (field, value) => {
    formTouchedRef.current = true;
    setForm((current) => ({ ...current, [field]: value }));
    setSavedState((current) => current.data ? { ...current, outdated: true } : current);
    setPdfReadiness({ status: 'idle', key: '', error: '' });
    setDocumentState((current) => current.data
      ? { ...current, status: 'outdated', key: '', error: '' }
      : current);
    setValidationErrors((current) => ({ ...current, [field]: '' }));
  };

  const handleDateChange = (event) => {
    const rawValue = event.target.value;
    const normalizedValue = normalizeDateInputValue(rawValue);
    if (rawValue && !normalizedValue) toast.error('Enter a valid foreclosure date.');
    updateField('foreclosureDate', normalizedValue);
  };

  const handleEdit = () => {
    if (!saved || !canEditCalculation || calculationEditBusy) return;
    setValidationErrors({});
    setIsEditing(true);
  };

  const handleCancelEdit = () => {
    if (!saved) return;
    setForm((current) => ({ ...current, ...savedInputValues(saved) }));
    setSavedState((current) => ({ ...current, outdated: false }));
    setValidationErrors({});
    setIsEditing(false);
    const restoredKey = calculationDocumentKey(saved);
    if (getApplicationDocumentId(documentState.data)) {
      setDocumentState((current) => ({ ...current, status: 'saved', error: '', key: restoredKey }));
      setPdfReadiness({ status: 'ready', key: restoredKey, error: '' });
    }
    setPreviewRefreshKey((value) => value + 1);
  };

  const refreshRequestDetails = async (requestIdentifier = routeRequestId || requestState.data?.operationsForeclosureRequestId) => {
    if (requestIdentifier == null || requestIdentifier === '') return null;
    const response = await operationsForeclosureRequestService.getById(requestIdentifier);
    const request = requestFields(response);
    setRequestState({ status: 'ready', data: request, error: '' });
    if (!remarksTouchedRef.current) setMakerRemarks(request.makerRemarks || '');
    return request;
  };

  const getAuthoritativeCalculation = async (candidate) => {
    const candidateFields = calculationFields(candidate);
    const calculationId = getCalculationId(candidateFields);
    if (calculationId == null) throw new Error('The saved foreclosure calculation ID was not returned by the backend.');
    const response = await operationsForeclosureService.getById(calculationId);
    const authoritative = calculationFields(response);
    if (getCalculationId(authoritative) == null || !sameIdentifier(getCalculationId(authoritative), calculationId)) {
      throw new Error('The backend returned a different foreclosure calculation than the saved calculation.');
    }
    return authoritative;
  };

  useEffect(() => {
    if (!readOnly || !routeRequestId) return undefined;
    let cancelled = false;
    const refresh = async () => {
      if (document.visibilityState !== 'visible') return;
      const refreshId = ++requestDetailsRefreshRef.current;
      try {
        const response = await operationsForeclosureRequestService.getById(routeRequestId);
        const request = requestFields(response);
        if (cancelled || refreshId !== requestDetailsRefreshRef.current) return;
        if (!sameIdentifier(requestId(request), routeRequestId)) throw new Error('The refreshed foreclosure request does not match the open request.');
        setRequestState({ status: 'ready', data: request, error: '' });
      } catch (error) {
        if (cancelled || refreshId !== requestDetailsRefreshRef.current) return;
        setRequestState((current) => ({
          ...current,
          status: current.data ? 'ready' : 'error',
          error: getForeclosureApiErrorMessage(error, 'Unable to refresh the foreclosure request status.'),
        }));
      }
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      cancelled = true;
      requestDetailsRefreshRef.current += 1;
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [readOnly, routeRequestId]);

  const findExistingActiveRequest = async () => {
    const responses = await Promise.all(ACTIVE_REQUEST_STATUSES.map((status) => operationsForeclosureRequestService.getRequests(status)));
    const seen = new Set();
    const matches = responses
      .flatMap((response) => requestRows(response).map(requestFields))
      .filter((request) => {
        const identifier = requestId(request);
        const key = identifier == null ? `${request.agentCustomerId}:${request.applicationProductDetailsId}:${request.status}` : String(identifier);
        if (seen.has(key)) return false;
        seen.add(key);
        return matchesLoanRequest(request, agentCustomerId, applicationProductDetailsId);
      });
    return matches[0] || null;
  };

  const ensureDraftRequest = async () => {
    if (requestState.data) {
      const existingId = requestId(requestState.data);
      return existingId == null ? requestState.data : refreshRequestDetails(existingId);
    }
    const calculationId = getCalculationId(saved);
    if (calculationId == null) throw new Error('A saved foreclosure calculation is required before creating a request.');

    const existing = await findExistingActiveRequest();
    if (existing) {
      const details = await refreshRequestDetails(requestId(existing));
      if (!details) throw new Error('The existing foreclosure request could not be loaded.');
      return details;
    }

    if (requestPermissions.status !== 'ready' || requestPermissions.error) {
      throw new Error(requestPermissions.error || 'You do not have permission to create a foreclosure request.');
    }

    let response;
    try {
      response = await operationsForeclosureRequestService.createDraft({
        agentCustomerId,
        applicationProductDetailsId,
        operationsForeclosureCalculationId: calculationId,
        makerRemarks: String(makerRemarks || '').trim() || undefined,
      });
    } catch (error) {
      if (error?.response?.status === 409) {
        const duplicate = await findExistingActiveRequest();
        if (duplicate) return refreshRequestDetails(requestId(duplicate));
      }
      throw error;
    }
    const created = requestFields(response);
    const createdId = requestId(created);
    if (createdId == null) {
      const authoritative = await findExistingActiveRequest();
      if (!authoritative || requestId(authoritative) == null) {
        throw new Error('The draft response did not include a foreclosure request ID.');
      }
      return refreshRequestDetails(requestId(authoritative));
    }
    return refreshRequestDetails(createdId);
  };

  const submitRequest = async (request, resubmit = false) => {
    const workflowRequestId = requestId(request);
    const calculationId = getCalculationId(saved);
    if (workflowRequestId == null || calculationId == null) throw new Error('The saved foreclosure request or calculation ID is unavailable.');
    if (request.operationsForeclosureCalculationId != null && !sameIdentifier(request.operationsForeclosureCalculationId, calculationId)) {
      throw new Error('The foreclosure request is linked to a different saved calculation.');
    }
    if (request.canMakerSubmit !== true) throw new Error('You do not have permission to submit this foreclosure request.');

    const payload = {
      operationsForeclosureRequestId: workflowRequestId,
      makerRemarks: String(makerRemarks || '').trim() || undefined,
      operationsForeclosureCalculationId: calculationId,
    };
    const response = resubmit
      ? await operationsForeclosureRequestService.resubmit(payload)
      : await operationsForeclosureRequestService.submit(payload);
    const responseRequest = requestFields(response);
    const refreshed = await refreshRequestDetails(workflowRequestId);
    const finalStatus = refreshed?.status || responseRequest.status;
    if (!['SUBMITTED', 'CHECKER_IN_PROGRESS'].includes(finalStatus)) {
      throw new Error(`The backend did not confirm submission. Current status: ${finalStatus || 'Unavailable'}.`);
    }
    return refreshed || responseRequest;
  };

  const handleSubmitToChecker = async (resubmit = false) => {
    if (requestActionInFlightRef.current || !requestActionAllowed) return;
    requestActionInFlightRef.current = true;
    setRequestActionState(resubmit ? 'resubmitting' : 'submitting');
    setValidationErrors({});
    try {
      const request = await ensureDraftRequest();
      const submitted = await submitRequest(request, resubmit || request.status === 'RETURNED');
      toast.success(resubmit || request.status === 'RETURNED' ? 'Foreclosure request resubmitted to Checker.' : 'Foreclosure request submitted to Checker.');
      window.dispatchEvent(new CustomEvent('foreclosure-workflow-changed'));
      setSubmitModalOpen(false);
      navigate(`${ROUTES.MAKER_FORECLOSURE}?tab=submitted`);
      return submitted;
    } catch (error) {
      const message = getForeclosureApiErrorMessage(error, 'Unable to submit the foreclosure request.');
      setRequestState((current) => ({ ...current, error: message }));
      toast.error(message);
      return null;
    } finally {
      requestActionInFlightRef.current = false;
      setRequestActionState('idle');
    }
  };

  const openSubmitModal = (resubmit = false) => {
    if (!requestActionAllowed || requestActionInFlightRef.current) return;
    setSubmitModalResubmit(resubmit);
    setSubmitModalOpen(true);
  };

  const openCheckerModal = (mode) => {
    if (!checkerActionsAllowed || !['approve', 'return'].includes(mode)) return;
    setCheckerModalMode(mode);
    setCheckerRemarks('');
    setRequestState((current) => ({ ...current, error: '' }));
  };

  const handleCheckerDecision = async (mode) => {
    if (!checkerReviewContextAllowed || requestActionInFlightRef.current || !['approve', 'return'].includes(mode)) return;

    const remarks = String(checkerRemarks || '').trim();
    if (mode === 'return' && !remarks) {
      setRequestState((current) => ({ ...current, error: 'Checker remarks are required to return the request.' }));
      return;
    }
    if (mode === 'approve' && !checkerApproveAllowed) {
      setRequestState((current) => ({ ...current, error: checkerPdfValidation.error || 'Approval is blocked until the stored foreclosure letter is verified.' }));
      return;
    }

    const workflowRequestId = requestId(workflowRequest);
    if (workflowRequestId == null) {
      setRequestState((current) => ({ ...current, error: 'The foreclosure request ID is unavailable.' }));
      return;
    }

    requestActionInFlightRef.current = true;
    setReviewActionState(mode === 'approve' ? 'approving' : 'returning');
    setRequestState((current) => ({ ...current, error: '' }));
    let apiAccepted = false;
    try {
      const latest = await refreshRequestDetails(workflowRequestId);
      if (!latest
        || latest.status !== 'CHECKER_IN_PROGRESS'
        || latest.canCheckerReview !== true
        || !matchesLoanRequest(latest, agentCustomerId, applicationProductDetailsId)
        || !sameIdentifier(latest.operationsForeclosureCalculationId, getCalculationId(saved))) {
        throw new Error('The foreclosure request changed or is no longer available for Checker action. Refresh and retry.');
      }
      if (mode === 'approve') {
        const document = await approvalDocumentService.getApplicationDocument(
          applicationProductDetailsId,
          OPERATIONS_DOCUMENT_TYPES.FORECLOSURE_LETTER,
        );
        const validation = validateForeclosureDocument(
          document,
          applicationProductDetailsId,
          latest.operationsForeclosureCalculationId,
        );
        if (!validation.valid) {
          setCheckerPdfValidation({ status: 'blocked', error: validation.message });
          throw new Error(validation.message);
        }
        const documentResponse = await operationsApplicationService.downloadExistingApplicationDocument(getApplicationDocumentId(document));
        const documentBlob = responseToPdfBlob(documentResponse);
        if (!documentBlob.size) throw new Error('The stored foreclosure letter could not be accessed.');
        setDocumentState({ status: 'saved', data: document, error: '', key: currentPdfKey });
        setCheckerPdfValidation({ status: 'ready', error: '' });
      }

      const response = mode === 'approve'
        ? await operationsForeclosureRequestService.approve({
          operationsForeclosureRequestId: workflowRequestId,
          checkerRemarks: remarks,
        })
        : await operationsForeclosureRequestService.returnRequest({
          operationsForeclosureRequestId: workflowRequestId,
          checkerRemarks: remarks,
        });
      apiAccepted = true;
      const refreshed = await refreshRequestDetails(workflowRequestId);
      const responseRequest = requestFields(response);
      const finalStatus = refreshed?.status || responseRequest.status;
      const expectedStatus = mode === 'approve' ? 'SETTLEMENT_PENDING' : 'RETURNED';
      if (!refreshed || finalStatus !== expectedStatus) {
        throw new Error(`The backend did not confirm ${expectedStatus}. Refresh and retry.`);
      }

      setCheckerModalMode('');
      toast.success(mode === 'approve' ? 'Foreclosure request moved to Settlement Pending.' : 'Foreclosure request returned to Maker.');
      window.dispatchEvent(new CustomEvent('foreclosure-workflow-changed'));
      navigate(mode === 'approve'
        ? `${ROUTES.CHECKER_FORECLOSURE}?tab=approved`
        : `${ROUTES.CHECKER_FORECLOSURE}?tab=pending`);
    } catch (error) {
      const message = apiAccepted
        ? 'The backend may have completed this action, but authoritative status refresh failed. Reload the request before trying again.'
        : getForeclosureApiErrorMessage(error, mode === 'approve'
          ? 'Unable to approve the foreclosure request.'
          : 'Unable to return the foreclosure request to Maker.');
      if (apiAccepted) setCheckerActionUncertain(true);
      setRequestState((current) => ({ ...current, error: message }));
      toast.error(message);
    } finally {
      requestActionInFlightRef.current = false;
      setReviewActionState('idle');
    }
  };

  const handleUpdate = async () => {
    if (!saved || !canEditCalculation || calculateInFlightRef.current) return;

    const calculationId = getCalculationId(saved);
    const errors = {};
    if (calculationId == null) errors.update = 'The saved foreclosure calculation ID is unavailable.';
    if (!isValidDateInput(form.foreclosureDate)) errors.foreclosureDate = 'Enter a valid foreclosure date.';
    if (!isNonNegativeAmount(form.interestForTheMonth)) errors.interestForTheMonth = 'Enter a non-negative monthly interest amount.';
    if (!isNonNegativeAmount(form.excessRefundable)) errors.excessRefundable = 'Enter a non-negative excess refundable amount.';
    if (applicationState.status !== 'ready') errors.context = applicationState.error || 'The selected loan identity could not be verified.';
    if (previewState.status !== 'ready' || previewState.key !== previewKey) errors.preview = 'Wait for a successful preview for the current foreclosure date before updating.';
    if (Object.keys(errors).length) {
      setValidationErrors(errors);
      toast.error(Object.values(errors)[0]);
      return;
    }

    calculateInFlightRef.current = true;
    setUpdateState('loading');
    setValidationErrors({});
    setPdfReadiness({ status: 'idle', key: '', error: '' });
    setDocumentState((current) => current.data
      ? { ...current, status: 'outdated', key: '', error: '' }
      : current);
    try {
      const response = await operationsForeclosureService.update(calculationId, {
        foreclosureDate: form.foreclosureDate,
        interestForTheMonth: Number(form.interestForTheMonth),
        excessRefundable: Number(form.excessRefundable),
      });
      const updated = await getAuthoritativeCalculation(response);

      setSavedState({ status: 'ready', data: updated, error: '', outdated: false });
      setForm((current) => ({ ...current, ...savedInputValues(updated) }));
      setIsEditing(false);
      setDocumentRetryKey((value) => value + 1);
      if (routeRequestId) {
        try {
          await refreshRequestDetails(routeRequestId);
        } catch (requestError) {
          setRequestState((current) => ({ ...current, error: getForeclosureApiErrorMessage(requestError, 'The calculation updated, but the linked request could not be refreshed.') }));
        }
      }
      setPreviewRefreshKey((value) => value + 1);
      if (letterObjectUrlRef.current) {
        URL.revokeObjectURL(letterObjectUrlRef.current);
        letterObjectUrlRef.current = '';
      }
      setLetterState({ status: 'idle', action: '', error: '', viewerUrl: '' });
      toast.success('Foreclosure calculation updated.');
    } catch (error) {
      const message = getForeclosureApiErrorMessage(error, 'Unable to update the foreclosure calculation.');
      setValidationErrors((current) => ({ ...current, update: message }));
      toast.error(message);
    } finally {
      calculateInFlightRef.current = false;
      setUpdateState('idle');
    }
  };

  const handleCalculate = async () => {
    const errors = {};
    if (routeRequestId) errors.context = 'This workflow request must use its linked saved calculation.';
    if (!agentCustomerId || !applicationProductDetailsId) errors.context = 'Customer and product context are required.';
    if (!isValidDateInput(form.foreclosureDate)) errors.foreclosureDate = 'Enter a valid foreclosure date.';
    if (!isNonNegativeAmount(form.interestForTheMonth)) errors.interestForTheMonth = 'Enter a non-negative monthly interest amount.';
    if (!isNonNegativeAmount(form.excessRefundable)) errors.excessRefundable = 'Enter a non-negative excess refundable amount.';
    if (applicationState.status !== 'ready') errors.context = applicationState.error || 'The selected loan identity could not be verified.';
    if (previewState.status !== 'ready' || previewState.key !== previewKey) errors.preview = 'Wait for a successful preview for the current foreclosure date before saving.';
    if (Object.keys(errors).length) {
      setValidationErrors(errors);
      toast.error(Object.values(errors)[0]);
      return;
    }
    if (calculateInFlightRef.current) return;

    calculateInFlightRef.current = true;
    setCalculateState('loading');
    setValidationErrors({});
    setPdfReadiness({ status: 'idle', key: '', error: '' });
    setDocumentState((current) => current.data
      ? { ...current, status: 'outdated', key: '', error: '' }
      : current);
    try {
      const response = await operationsForeclosureService.calculate({
        agentCustomerId,
        applicationProductDetailsId,
        foreclosureDate: form.foreclosureDate,
        interestForTheMonth: Number(form.interestForTheMonth),
        excessRefundable: Number(form.excessRefundable),
      });
      const saved = await getAuthoritativeCalculation(response);
      setSavedState({ status: 'ready', data: saved, error: '', outdated: false });
      setForm((current) => ({ ...current, ...savedInputValues(saved) }));
      setIsEditing(false);
      setDocumentRetryKey((value) => value + 1);
      toast.success('Foreclosure calculation saved.');
    } catch (error) {
      toast.error(getForeclosureApiErrorMessage(error, 'Unable to save the foreclosure calculation.'));
    } finally {
      calculateInFlightRef.current = false;
      setCalculateState('idle');
    }
  };

  const application = applicationState.data;
  const preview = previewState.data;
  const saved = savedState.data;
  const workflowRequest = requestState.data;
  const requestStatus = workflowRequest?.status || '';
  const canEditCalculation = !routeRequestId
    ? true
    : Boolean(
      workflowRequest
      && ['DRAFT', 'RETURNED'].includes(requestStatus)
      && workflowRequest.canMakerEdit === true
      && requestedMode !== 'readonly',
    );
  const calculationEditBusy = Boolean(
    calculateState === 'loading'
    || updateState === 'loading'
    || requestActionState !== 'idle'
    || letterState.status === 'loading'
    || pdfReadiness.status === 'loading'
    || ['loading', 'generating', 'saving', 'updating'].includes(documentState.status),
  );
  const canMakerSubmit = workflowRequest
    ? workflowRequest.canMakerSubmit === true
    : !requestPermissions.error;
  const currentPdfKey = calculationDocumentKey(saved);
  const requiredDocumentCalculationId = workflowRequest?.operationsForeclosureCalculationId ?? getCalculationId(saved);
  const storedDocumentId = getApplicationDocumentId(documentState.data);
  const storedDocumentReady = Boolean(
    storedDocumentId
    && documentState.status === 'saved'
    && documentState.key === currentPdfKey,
  );
  const documentValidation = validateForeclosureDocument(
    documentState.data,
    applicationProductDetailsId,
    requiredDocumentCalculationId,
  );
  const documentConsistencyValid = storedDocumentReady && documentValidation.valid;
  const hasAuthoritativeNewRequestContext = !workflowRequest
    && requestPermissions.status === 'ready'
    && activeRequestLookup.status === 'ready'
    && !activeRequestLookup.data
    && !requestPermissions.error;
  const canWriteLetterDocument = Boolean(
    !readOnly
    && applicationState.status === 'ready'
    && requestState.status === 'ready'
    && (routeRequestId
      ? Boolean(
        workflowRequest
        && ['DRAFT', 'RETURNED'].includes(requestStatus)
        && workflowRequest.canMakerEdit === true
        && requestedMode !== 'readonly',
      )
      : Boolean(
        activeRequestLookup.status === 'ready'
        && (!workflowRequest || (['DRAFT', 'RETURNED'].includes(requestStatus) && workflowRequest.canMakerEdit === true)),
      )),
  );
  const requestActionAllowed = Boolean(
    saved
    && !savedState.outdated
    && !isEditing
    && applicationState.status === 'ready'
    && requestState.status === 'ready'
    && activeRequestLookup.status === 'ready'
    && (workflowRequest ? canMakerSubmit : hasAuthoritativeNewRequestContext)
    && pdfReadiness.status === 'ready'
    && pdfReadiness.key === currentPdfKey
    && documentState.status === 'saved'
    && documentState.key === currentPdfKey
    && documentConsistencyValid
    && calculateState !== 'loading'
    && updateState !== 'loading'
    && requestActionState === 'idle',
  );
  const letterModel = useMemo(
    () => saved ? buildForeclosureLetterModel({ application, saved, outdated: savedState.outdated }) : null,
    [application, saved, savedState.outdated],
  );
  const letterFileName = foreclosureLetterFileName(letterModel?.loanAccountNumber, !letterModel?.customerReady);
  const documentFreshnessWarning = documentState.data && !documentValidation.valid
    ? documentValidation.message
    : '';
  const isCheckerRole = getStoredRoleCode(['CHECKER']) === 'CHECKER';
  const linkedCalculationValid = Boolean(
    workflowRequest
    && saved
    && workflowRequest.operationsForeclosureCalculationId != null
    && sameIdentifier(workflowRequest.operationsForeclosureCalculationId, getCalculationId(saved)),
  );
  const checkerReviewContextAllowed = Boolean(
    readOnly
    && isCheckerRole
    && workflowRequest
    && requestStatus === 'CHECKER_IN_PROGRESS'
    && workflowRequest.canCheckerReview === true
    && applicationState.status === 'ready'
    && requestState.status === 'ready'
    && linkedCalculationValid
    && reviewActionState === 'idle'
    && requestActionState === 'idle'
    && calculateState === 'idle'
    && updateState === 'idle'
    && !checkerActionUncertain
  );
  const checkerActionsAllowed = checkerReviewContextAllowed && !checkerModalMode;
  const checkerApproveAllowed = checkerReviewContextAllowed
    && storedDocumentReady
    && documentConsistencyValid
    && checkerPdfValidation.status === 'ready';
  const letterCanPreview = Boolean(
    letterModel
    && !savedState.error
    && !savedState.outdated
    && storedDocumentReady
    && (readOnly || (pdfReadiness.status === 'ready' && pdfReadiness.key === currentPdfKey))
    && calculateState !== 'loading'
    && updateState !== 'loading',
  );
  const letterCanDownload = letterCanPreview;
  const letterCanShare = letterCanPreview;

  useEffect(() => {
    if (letterObjectUrlRef.current) {
      URL.revokeObjectURL(letterObjectUrlRef.current);
      letterObjectUrlRef.current = '';
    }
    setLetterState({ status: 'idle', action: '', error: '', viewerUrl: '' });
  }, [saved?.operationsForeclosureCalculationId, saved?.createdAt, savedState.outdated, saved?.finalForeclosureAmount]);

  useEffect(() => {
    if (canWriteLetterDocument || !saved || applicationState.status !== 'ready') return undefined;

    const requestId = pdfGenerationRef.current + 1;
    pdfGenerationRef.current = requestId;
    let cancelled = false;
    setDocumentState({ status: 'loading', data: null, error: '', key: '' });
    if (readOnly) setCheckerPdfValidation({ status: 'loading', error: '' });
    const loadStoredDocument = async () => {
      const document = await approvalDocumentService.getApplicationDocument(
        applicationProductDetailsId,
        OPERATIONS_DOCUMENT_TYPES.FORECLOSURE_LETTER,
      );
      if (cancelled || pdfGenerationRef.current !== requestId) return;

      const documentId = getApplicationDocumentId(document);
      if (!documentId) throw new Error('Foreclosure letter must be generated and saved.');

      const response = await operationsApplicationService.downloadExistingApplicationDocument(documentId);
      const blob = responseToPdfBlob(response);
      if (!blob.size) throw new Error('The stored foreclosure letter could not be accessed.');
      if (cancelled || pdfGenerationRef.current !== requestId) return;

      setDocumentState({ status: 'saved', data: document, error: '', key: currentPdfKey });
      if (readOnly) {
        const validation = validateForeclosureDocument(document, applicationProductDetailsId, requiredDocumentCalculationId);
        setCheckerPdfValidation(validation.valid
          ? { status: 'ready', error: '' }
          : { status: 'blocked', error: validation.message });
      }
    };

    loadStoredDocument().catch((error) => {
      if (cancelled || pdfGenerationRef.current !== requestId) return;
      const message = getForeclosureApiErrorMessage(error, 'Unable to load the stored foreclosure letter.');
      setDocumentState({ status: 'error', data: null, error: message, key: '' });
      if (readOnly) setCheckerPdfValidation({ status: 'error', error: message });
    });

    return () => {
      cancelled = true;
      pdfGenerationRef.current += 1;
    };
  }, [applicationProductDetailsId, applicationState.status, canWriteLetterDocument, currentPdfKey, readOnly, requiredDocumentCalculationId, saved]);

  useEffect(() => {
    if (!canWriteLetterDocument || !letterModel || !saved || savedState.outdated) {
      if (!saved || savedState.outdated) setPdfReadiness({ status: 'idle', key: '', error: '' });
      return undefined;
    }

    const requestId = pdfGenerationRef.current + 1;
    pdfGenerationRef.current = requestId;
    let cancelled = false;
    const isCurrent = () => !cancelled && pdfGenerationRef.current === requestId;
    setPdfReadiness({ status: 'loading', key: '', error: '' });
    setDocumentState((current) => ({ status: 'generating', data: current.data, error: '', key: '' }));

    const syncDocument = async () => {
      const calculationIdForPdf = getCalculationId(saved);
      if (calculationIdForPdf == null) throw new Error('The saved foreclosure calculation ID is unavailable for PDF storage.');
      const existing = await approvalDocumentService.getApplicationDocument(
        applicationProductDetailsId,
        OPERATIONS_DOCUMENT_TYPES.FORECLOSURE_LETTER,
      );
      const existingDocumentId = getApplicationDocumentId(existing);
      if (isCurrent()) {
        setDocumentState({
          status: existingDocumentId ? 'updating' : 'saving',
          data: existing || null,
          error: '',
          key: '',
        });
      }

      const pdf = await generateForeclosureLetterPdf(letterModel);
      const uploadedBy = resolveUploadedBy(application);
      if (!uploadedBy) throw new Error('The signed-in Operations user could not be resolved for PDF storage.');

      const storedResponse = await approvalDocumentService.uploadApplicationDocument({
        pdf,
        fileName: letterFileName,
        applicationProductDetailsId,
        agentCustomerId,
        customerCode: application?.customerCode,
        documentType: OPERATIONS_DOCUMENT_TYPES.FORECLOSURE_LETTER,
        uploadedBy,
        operationsForeclosureCalculationId: calculationIdForPdf,
        existingDocumentId,
      });
      const confirmed = await approvalDocumentService.getApplicationDocument(
        applicationProductDetailsId,
        OPERATIONS_DOCUMENT_TYPES.FORECLOSURE_LETTER,
      );
      const document = confirmed || storedResponse;
      if (!getApplicationDocumentId(document)) throw new Error('The foreclosure letter was generated but the stored document ID was not returned.');
      const validation = validateForeclosureDocument(document, applicationProductDetailsId, calculationIdForPdf);
      if (!validation.valid) throw new Error(validation.message);
      if (!isCurrent()) return;

      setDocumentState({ status: 'saved', data: document, error: '', key: currentPdfKey });
      setPdfReadiness({ status: 'ready', key: currentPdfKey, error: '' });
    };

    syncDocument().catch((error) => {
      if (!isCurrent()) return;
      const message = getForeclosureApiErrorMessage(error, 'Unable to store the foreclosure letter PDF.');
      setDocumentState((current) => ({ ...current, status: 'error', error: message, key: '' }));
      setPdfReadiness({ status: 'error', key: '', error: message });
    });

    return () => {
      cancelled = true;
      pdfGenerationRef.current += 1;
    };
  }, [agentCustomerId, application, applicationProductDetailsId, canWriteLetterDocument, currentPdfKey, documentRetryKey, letterFileName, letterModel, saved, savedState.outdated]);

  const getStoredLetterBlob = async () => {
    const documentId = getApplicationDocumentId(documentState.data);
    if (!documentId) throw new Error('The current foreclosure letter has not been stored yet.');
    const response = await operationsApplicationService.downloadExistingApplicationDocument(documentId);
    const blob = responseToPdfBlob(response);
    if (!blob.size) throw new Error('The stored foreclosure letter is empty.');
    return blob;
  };

  const releaseLetterViewerUrl = () => {
    if (letterObjectUrlRef.current) {
      URL.revokeObjectURL(letterObjectUrlRef.current);
      letterObjectUrlRef.current = '';
    }
    setLetterState((current) => ({ ...current, viewerUrl: '' }));
  };

  const handleViewLetter = async () => {
    if (!letterCanPreview || letterState.status === 'loading') return;
    setLetterState({ status: 'loading', action: 'view', error: '', viewerUrl: '' });
    try {
      const url = URL.createObjectURL(await getStoredLetterBlob());
      if (letterObjectUrlRef.current) URL.revokeObjectURL(letterObjectUrlRef.current);
      letterObjectUrlRef.current = url;
      setLetterState({ status: 'ready', action: 'view', error: '', viewerUrl: url });
    } catch (error) {
      const message = getForeclosureApiErrorMessage(error, 'Unable to open the stored foreclosure letter PDF.');
      setLetterState({ status: 'error', action: '', error: message, viewerUrl: '' });
      toast.error(message);
    }
  };

  const handleDownloadLetter = async () => {
    if (!letterCanDownload || letterState.status === 'loading') return;
    setLetterState({ status: 'loading', action: 'download', error: '', viewerUrl: '' });
    try {
      const url = URL.createObjectURL(await getStoredLetterBlob());
      const link = document.createElement('a');
      link.href = url;
      link.download = letterFileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setLetterState({ status: 'ready', action: 'download', error: '', viewerUrl: '' });
    } catch (error) {
      const message = getForeclosureApiErrorMessage(error, 'Unable to download the stored foreclosure letter PDF.');
      setLetterState({ status: 'error', action: '', error: message, viewerUrl: '' });
      toast.error(message);
    }
  };

  const handleShareLetter = async () => {
    if (!letterCanShare || letterState.status === 'loading') return;
    setLetterState({ status: 'loading', action: 'share', error: '', viewerUrl: '' });
    try {
      const file = new File([await getStoredLetterBlob()], letterFileName, { type: 'application/pdf' });
      const canShareFile = typeof navigator !== 'undefined'
        && typeof navigator.share === 'function'
        && typeof navigator.canShare === 'function'
        && navigator.canShare({ files: [file] });
      if (canShareFile) {
        try {
          await navigator.share({
            title: 'Foreclosure Letter',
            text: letterModel.customerName ? `Foreclosure letter for ${letterModel.customerName}` : 'Foreclosure letter',
            files: [file],
          });
          setLetterState({ status: 'ready', action: 'share', error: '', viewerUrl: '' });
          return;
        } catch (error) {
          if (error?.name === 'AbortError') {
            setLetterState({ status: 'idle', action: '', error: '', viewerUrl: '' });
            return;
          }
          throw error;
        }
      }
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = letterFileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('Native PDF sharing is unavailable; the PDF was downloaded instead.');
      setLetterState({ status: 'ready', action: 'share', error: '', viewerUrl: '' });
    } catch (error) {
      const message = getForeclosureApiErrorMessage(error, 'Unable to share the stored foreclosure letter PDF.');
      setLetterState({ status: 'error', action: '', error: message, viewerUrl: '' });
      toast.error(message);
    }
  };

  const handleRetryLetterStorage = () => {
    if (!canWriteLetterDocument || !saved || savedState.outdated) return;
    setDocumentRetryKey((value) => value + 1);
  };

  const documentStatusLabel = documentState.status === 'generating'
    ? 'Generating PDF'
    : documentState.status === 'saving'
      ? 'Saving PDF'
      : documentState.status === 'updating'
        ? 'Updating PDF'
        : documentState.status === 'error'
          ? 'Upload failed — Retry'
          : documentState.status === 'saved' && !documentConsistencyValid
            ? 'Saved — refresh required'
            : documentState.status === 'saved'
              ? 'Saved'
              : documentState.status === 'loading'
                ? 'Loading stored PDF'
                : documentState.status === 'outdated'
                  ? 'Refresh required'
                  : 'Not stored';

  return (
    <OperationsLayout title={readOnly ? 'Foreclosure Review' : 'Foreclosure Calculation'} subtitle={readOnly ? 'Operations Checker workflow' : 'Operations Maker workspace'}>
      <div className="operations-foreclosure-page operations-foreclosure-calculation-page">
        {validationErrors.context && <div className="operations-foreclosure-alert" role="alert"><TriangleAlert size={17} aria-hidden="true" />{validationErrors.context}</div>}
        {applicationState.status === 'loading' && <div className="operations-foreclosure-state" role="status">Loading selected loan details…</div>}
        {applicationState.status === 'error' && <div className="operations-foreclosure-alert" role="alert"><TriangleAlert size={17} aria-hidden="true" />{applicationState.error}</div>}

        <section className="operations-foreclosure-card operations-foreclosure-loan-summary" aria-label="Selected loan details">
          <div className="operations-foreclosure-section-heading">
            <div>
              <h2>Loan Details</h2>
            </div>
            <div className="operations-foreclosure-section-heading-actions">
              <button type="button" className="operations-foreclosure-back-button" onClick={() => navigate(backRoute)}>
                <ArrowLeft size={16} aria-hidden="true" /> Back to Foreclosure
              </button>
              <span className="operations-foreclosure-interim-chip">Loan Disbursed</span>
            </div>
          </div>
          <dl className="operations-foreclosure-summary-grid">
            <FieldValue label="Customer name" value={application?.customerName || application?.fullName} />
            <FieldValue label="Customer code" value={application?.customerCode} />
            <FieldValue label="Loan account number" value={application?.loanAccountNumber} />
            <FieldValue label="Loan product" value={application?.loanProductName} />
          </dl>
        </section>

        {!readOnly && (
        <section className="operations-foreclosure-card" aria-labelledby="foreclosure-inputs-heading">
          <div className="operations-foreclosure-section-heading">
            <div>
              <h2 id="foreclosure-inputs-heading">Foreclosure Inputs</h2>
            </div>
            {saved && !isEditing && canEditCalculation && (
              <button type="button" className="operations-foreclosure-secondary-button" onClick={handleEdit} disabled={calculationEditBusy}>
                Edit
              </button>
            )}
          </div>
          <div className="operations-foreclosure-input-grid">
            <label>
              <span>Foreclosure date</span>
              <input type="date" value={form.foreclosureDate} onChange={handleDateChange} disabled={Boolean(saved && !isEditing)} aria-invalid={Boolean(validationErrors.foreclosureDate)} />
              {validationErrors.foreclosureDate && <small className="operations-foreclosure-field-error">{validationErrors.foreclosureDate}</small>}
            </label>
            <label>
              <span>Interest for the month</span>
              <input type="number" min="0" step="0.01" inputMode="decimal" value={form.interestForTheMonth} onChange={(event) => updateField('interestForTheMonth', event.target.value)} disabled={Boolean(saved && !isEditing)} aria-invalid={Boolean(validationErrors.interestForTheMonth)} placeholder="Enter amount" />
              {validationErrors.interestForTheMonth && <small className="operations-foreclosure-field-error">{validationErrors.interestForTheMonth}</small>}
            </label>
            <label>
              <span>Excess refundable</span>
              <input type="number" min="0" step="0.01" inputMode="decimal" value={form.excessRefundable} onChange={(event) => updateField('excessRefundable', event.target.value)} disabled={Boolean(saved && !isEditing)} aria-invalid={Boolean(validationErrors.excessRefundable)} placeholder="Enter amount" />
              {validationErrors.excessRefundable && <small className="operations-foreclosure-field-error">{validationErrors.excessRefundable}</small>}
            </label>
          </div>
          <div className="operations-foreclosure-actions">
            {!saved && (
              <>
                <button type="button" className="operations-foreclosure-secondary-button" onClick={() => setPreviewRefreshKey((value) => value + 1)} disabled={previewState.status === 'loading'}>
                  <RefreshCw size={15} aria-hidden="true" /> Refresh preview
                </button>
                <button type="button" className="operations-foreclosure-primary-button" onClick={handleCalculate} disabled={Boolean(routeRequestId) || calculateState === 'loading' || applicationState.status !== 'ready' || !isValidDateInput(form.foreclosureDate)}>
                  <Save size={15} aria-hidden="true" /> {calculateState === 'loading' ? 'Saving…' : 'Calculate & Save'}
                </button>
              </>
            )}
            {saved && isEditing && (
              <>
                <button type="button" className="operations-foreclosure-secondary-button" onClick={handleCancelEdit}>
                  Cancel
                </button>
                <button type="button" className="operations-foreclosure-secondary-button" onClick={() => setPreviewRefreshKey((value) => value + 1)} disabled={previewState.status === 'loading'}>
                  <RefreshCw size={15} aria-hidden="true" /> Refresh preview
                </button>
                <button type="button" className="operations-foreclosure-primary-button" onClick={handleUpdate} disabled={updateState === 'loading' || calculateState === 'loading'}>
                  <Save size={15} aria-hidden="true" /> {updateState === 'loading' ? 'Updating…' : 'Update'}
                </button>
              </>
            )}
          </div>
          {validationErrors.update && <div className="operations-foreclosure-field-error operations-foreclosure-preview-error" role="alert">{validationErrors.update}</div>}
          {validationErrors.preview && <div className="operations-foreclosure-field-error operations-foreclosure-preview-error">{validationErrors.preview}</div>}
        </section>
        )}

        <section className={`operations-foreclosure-card operations-foreclosure-saved-card${savedState.outdated ? ' operations-foreclosure-saved-card--outdated' : ''}`} aria-labelledby="saved-heading">
          <div className="operations-foreclosure-section-heading">
            <div>
              <h2 id="saved-heading">Saved Calculation Result</h2>
            </div>
            <div className="operations-foreclosure-section-heading-status">
              {saved && <span className="operations-foreclosure-status">{saved.status || 'Saved'}</span>}
              {savedState.outdated && <span className="operations-foreclosure-outdated-badge">Outdated — inputs changed</span>}
            </div>
          </div>
          {savedState.status === 'loading' && <div className="operations-foreclosure-state" role="status">Loading latest saved calculation…</div>}
          {savedState.error && <div className="operations-foreclosure-alert" role="alert"><TriangleAlert size={17} aria-hidden="true" />{savedState.error}</div>}
          {!savedState.error && saved && (
            <>
              <dl className="operations-foreclosure-saved-meta">
                <FieldValue label="Calculation ID" value={saved.operationsForeclosureCalculationId} />
                <FieldValue label="Foreclosure date" value={formatDisplayDate(readValue(saved, 'foreclosureDate'))} />
                <FieldValue label="Created at" value={saved.createdAt ? formatDateTime(saved.createdAt) : '—'} />
              </dl>
              <dl className="operations-foreclosure-results-grid">
                <FieldValue label="Principal outstanding" value={readValue(saved, 'principalOutstanding')} amount />
                <FieldValue label="Interest for the month" value={readValue(saved, 'interestForTheMonth')} amount />
                <FieldValue label="Instalment pending amount" value={readValue(saved, 'instalmentPendingAmount')} amount />
                <FieldValue label="Number of days" value={readValue(saved, 'numberOfDays')} />
                <FieldValue label="Per-day broken period interest" value={readValue(saved, 'perDayBrokenPeriodInterest')} amount />
                <FieldValue label="Broken period interest" value={readValue(saved, 'brokenPeriodInterest')} amount />
                <FieldValue label="Total foreclosure amount (A)" value={readValue(saved, 'totalForeclosureAmount')} amount />
                <FieldValue label="Excess refundable (B)" value={readValue(saved, 'excessRefundable')} amount />
                <FieldValue label="Gap between monthly and broken-period interest" value={readValue(saved, 'gapMonthVsBrokenPeriod')} amount missingLabel="Not available" />
              </dl>
              <div className="operations-foreclosure-final-amount">
                <span>Final Foreclosure Amount (A − B)</span>
                <strong>{formatAmount(readValue(saved, 'finalForeclosureAmount'))}</strong>
              </div>
              <div className="operations-foreclosure-letter-actions">
                <div className="operations-foreclosure-letter-summary">
                  <FileText size={18} aria-hidden="true" />
                  <div>
                    <strong>Foreclosure Letter</strong>
                    {!letterModel?.customerReady && <span>Draft · internal review only</span>}
                    <span className={`operations-foreclosure-letter-storage-state operations-foreclosure-letter-storage-state--${documentState.status}`}>
                      {documentStatusLabel}
                    </span>
                  </div>
                </div>
                <div className="operations-foreclosure-letter-action-buttons">
                  {documentState.status === 'error' && canWriteLetterDocument && (
                    <button type="button" className="operations-foreclosure-secondary-button" onClick={handleRetryLetterStorage} disabled={letterState.status === 'loading'}>
                      <RefreshCw size={15} aria-hidden="true" /> Retry
                    </button>
                  )}
                  <button type="button" className="operations-foreclosure-secondary-button" onClick={handleViewLetter} disabled={!letterCanPreview || letterState.status === 'loading'}>
                    <Eye size={15} aria-hidden="true" /> {letterState.status === 'loading' && letterState.action === 'view' ? 'Preparing…' : 'View PDF'}
                  </button>
                  <button type="button" className="operations-foreclosure-secondary-button" onClick={handleDownloadLetter} disabled={!letterCanDownload || letterState.status === 'loading'} title={!letterCanDownload ? 'A saved calculation is required.' : letterModel?.customerReady ? 'Download the foreclosure letter PDF' : 'Download the clearly marked draft foreclosure letter PDF'}>
                    <Download size={15} aria-hidden="true" /> {letterState.status === 'loading' && letterState.action === 'download' ? 'Downloading…' : 'Download PDF'}
                  </button>
                  <button type="button" className="operations-foreclosure-primary-button" onClick={handleShareLetter} disabled={!letterCanShare || letterState.status === 'loading'} title={!letterCanShare ? 'A current saved calculation is required.' : letterModel?.customerReady ? 'Share the foreclosure letter PDF' : 'Share the clearly marked draft PDF for internal review'}>
                    <Share2 size={15} aria-hidden="true" /> {letterState.status === 'loading' && letterState.action === 'share' ? 'Preparing…' : 'Share PDF'}
                  </button>
                </div>
                {letterState.error && <small className="operations-foreclosure-field-error">{letterState.error}</small>}
                {documentState.error && <small className="operations-foreclosure-field-error">{documentState.error}</small>}
                {documentFreshnessWarning && <small className="operations-foreclosure-document-warning">{documentFreshnessWarning}</small>}
              </div>
            </>
          )}
          {!savedState.error && !saved && savedState.status === 'ready' && <div className="operations-foreclosure-empty">No saved foreclosure calculation exists for this loan.</div>}
          {letterState.viewerUrl && (
            <div className="operations-foreclosure-letter-viewer-overlay" role="presentation" onMouseDown={releaseLetterViewerUrl}>
              <div className="operations-foreclosure-letter-viewer" role="dialog" aria-modal="true" aria-labelledby="foreclosure-letter-view-title" onMouseDown={(event) => event.stopPropagation()}>
                <div className="operations-foreclosure-letter-viewer-header">
                  <h2 id="foreclosure-letter-view-title">Foreclosure Letter PDF</h2>
                  <button type="button" className="operations-foreclosure-letter-close" onClick={releaseLetterViewerUrl} aria-label="Close PDF preview">
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
                <iframe title="Foreclosure Letter PDF preview" className="operations-foreclosure-letter-frame" src={letterState.viewerUrl} />
                <div className="operations-foreclosure-letter-viewer-actions">
                  <button type="button" className="operations-foreclosure-secondary-button" onClick={releaseLetterViewerUrl}>Close</button>
                  <a className="operations-foreclosure-primary-button" href={letterState.viewerUrl} download={letterFileName}>
                    <Download size={15} aria-hidden="true" /> Download PDF
                  </a>
                </div>
              </div>
            </div>
          )}
        </section>

        {readOnly && (
          <section className="operations-foreclosure-card" aria-labelledby="foreclosure-review-heading">
            <div className="operations-foreclosure-section-heading">
              <div>
                <h2 id="foreclosure-review-heading">Foreclosure Review</h2>
              </div>
              {workflowRequest && <span className="operations-foreclosure-status">{getForeclosureRequestStatusLabel(requestStatus)}</span>}
            </div>
            {requestState.status === 'loading' && <div className="operations-foreclosure-state" role="status">Loading authoritative request details…</div>}
            {requestState.error && <div className="operations-foreclosure-alert" role="alert"><TriangleAlert size={17} aria-hidden="true" />{requestState.error}</div>}
            {requestState.status === 'ready' && workflowRequest && (
              <div className="operations-foreclosure-request-body operations-foreclosure-review-body">
                <div className="operations-foreclosure-request-remarks-readonly">
                  <span>Maker Remarks</span>
                  <div>
                    <p>{String(workflowRequest.makerRemarks || '').trim() || 'No remarks provided.'}</p>
                  </div>
                </div>
                {String(workflowRequest.checkerRemarks || '').trim() && (
                  <div className="operations-foreclosure-request-remarks-readonly">
                    <span>Checker Remarks</span>
                    <div>
                      <p>{workflowRequest.checkerRemarks}</p>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {!readOnly && (
        <section className="operations-foreclosure-card operations-foreclosure-preview-card" aria-labelledby="preview-heading">
          <div className="operations-foreclosure-section-heading">
            <div>
              <h2 id="preview-heading">Foreclosure Preview</h2>
            </div>
            <span className={`operations-foreclosure-state-chip operations-foreclosure-state-chip--${previewState.status}`}>{previewState.status === 'loading' ? 'Loading…' : previewState.status}</span>
          </div>
          {previewState.error && <div className="operations-foreclosure-alert" role="alert"><TriangleAlert size={17} aria-hidden="true" />{previewState.error}</div>}
          <dl className="operations-foreclosure-results-grid">
            <FieldValue label="Rate of interest" value={readValue(preview, 'interestRatePercent', 'rateOfInterest')} percent />
            <FieldValue label="Day-count basis" value={readValue(preview, 'dayCountBasis')} />
            <FieldValue label="Interest from date" value={formatDisplayDate(readValue(preview, 'interestFromDate'))} />
            <FieldValue label="Principal outstanding" value={readValue(preview, 'principalOutstanding')} amount />
            <FieldValue label="Instalment principal pending" value={readValue(preview, 'instalmentPrincipalPending')} amount />
            <FieldValue label="Instalment interest pending" value={readValue(preview, 'instalmentInterestPending')} amount />
            <FieldValue label="Instalment pending amount" value={readValue(preview, 'instalmentPendingAmount')} amount />
            <FieldValue label="Number of days" value={readValue(preview, 'numberOfDays')} />
            <FieldValue label="Per-day broken period interest" value={readValue(preview, 'perDayBrokenPeriodInterest')} amount />
            <FieldValue label="Broken period interest" value={readValue(preview, 'brokenPeriodInterest')} amount />
            <FieldValue label="Gap between monthly and broken-period interest" value={readValue(preview, 'gapMonthVsBrokenPeriod')} amount missingLabel="Not available" />
            <FieldValue label="Preview total foreclosure amount (A)" value={readValue(preview, 'totalForeclosureAmount')} amount />
          </dl>
          <div className="operations-foreclosure-final-amount operations-foreclosure-preview-final-amount">
            <span>Preview Final Amount (Not Saved)</span>
            <strong>{formatAmount(readValue(preview, 'finalForeclosureAmount'))}</strong>
          </div>
        </section>
        )}

        {!readOnly && (
          <div className="operations-foreclosure-request-actions-bar" aria-label="Foreclosure request actions">
            <div className="operations-foreclosure-request-action-copy">
              <span className={`operations-foreclosure-status operations-foreclosure-request-status--${requestStatus || 'none'}`}>
                {workflowRequest ? getForeclosureRequestStatusLabel(requestStatus) : 'Not Submitted'}
              </span>
              {requestStatus === 'RETURNED' && <small>Checker remarks: {workflowRequest.checkerRemarks || 'No checker remarks provided.'}</small>}
              {pdfReadiness.status === 'loading' && <small>Preparing the foreclosure letter…</small>}
              {pdfReadiness.error && <small className="operations-foreclosure-field-error">{pdfReadiness.error}</small>}
              {requestPermissions.error && !workflowRequest && <small className="operations-foreclosure-field-error">{requestPermissions.error}</small>}
              {activeRequestLookup.error && <small className="operations-foreclosure-field-error">{activeRequestLookup.error}</small>}
              {requestState.error && <small className="operations-foreclosure-field-error">{requestState.error}</small>}
            </div>
            <div className="operations-foreclosure-request-action-buttons">
              {(!workflowRequest || requestStatus === 'DRAFT') && requestActionAllowed && (
                <button type="button" className="operations-foreclosure-primary-button" onClick={() => openSubmitModal(false)}>
                  <Save size={15} aria-hidden="true" /> Submit to Checker
                </button>
              )}
              {requestStatus === 'RETURNED' && requestActionAllowed && (
                <button type="button" className="operations-foreclosure-primary-button" onClick={() => openSubmitModal(true)}>
                  <Save size={15} aria-hidden="true" /> Resubmit to Checker
                </button>
              )}
            </div>
          </div>
        )}

        {readOnly && (checkerReviewContextAllowed || checkerActionUncertain) && (
          <div className="operations-foreclosure-checker-actions" aria-label="Checker foreclosure actions">
            <div className="operations-foreclosure-checker-action-copy">
              <span className="operations-foreclosure-status">{getForeclosureRequestStatusLabel(requestStatus)}</span>
              {checkerPdfValidation.status === 'blocked' && <small className="operations-foreclosure-document-warning">{checkerPdfValidation.error}</small>}
              {checkerPdfValidation.status === 'error' && <small className="operations-foreclosure-field-error">{checkerPdfValidation.error}</small>}
              {checkerActionUncertain && <small className="operations-foreclosure-field-error">Reload the request to confirm the latest Checker action status before trying again.</small>}
              {requestState.error && <small className="operations-foreclosure-field-error">{requestState.error}</small>}
            </div>
            <div className="operations-foreclosure-checker-action-buttons">
              <button
                type="button"
                className="operations-foreclosure-danger-button"
                onClick={() => openCheckerModal('return')}
                disabled={!checkerActionsAllowed || reviewActionState !== 'idle'}
              >
                <CornerUpLeft size={15} aria-hidden="true" /> Return to Maker
              </button>
              <button
                type="button"
                className="operations-foreclosure-primary-button"
                onClick={() => openCheckerModal('approve')}
                disabled={!checkerApproveAllowed || reviewActionState !== 'idle'}
              >
                <Check size={15} aria-hidden="true" /> Approve
              </button>
            </div>
          </div>
        )}

        {checkerModalMode && readOnly && (
          <div className="operations-foreclosure-checker-modal-overlay" role="presentation">
            <div className="operations-foreclosure-checker-modal" role="dialog" aria-modal="true" aria-labelledby="foreclosure-checker-action-title">
              <header className="operations-foreclosure-checker-modal-header">
                <h2 id="foreclosure-checker-action-title">{checkerModalMode === 'approve' ? 'Approve Foreclosure' : 'Return to Maker'}</h2>
                <button
                  type="button"
                  className="operations-foreclosure-letter-close"
                  onClick={() => setCheckerModalMode('')}
                  disabled={reviewActionState !== 'idle'}
                  aria-label="Close Checker action dialog"
                >
                  <X size={16} aria-hidden="true" />
                </button>
              </header>
              <div className="operations-foreclosure-checker-modal-body">
                <dl className="operations-foreclosure-checker-summary">
                  <div><dt>Customer name</dt><dd>{application?.customerName || application?.fullName || '—'}</dd></div>
                  <div><dt>Loan account number</dt><dd>{application?.loanAccountNumber || '—'}</dd></div>
                  <div><dt>Final Foreclosure Amount</dt><dd>{formatAmount(readValue(saved, 'finalForeclosureAmount'))}</dd></div>
                </dl>
                <label className="operations-foreclosure-request-remarks">
                  <span>Checker remarks {checkerModalMode === 'approve' ? <small>(optional)</small> : <strong>*</strong>}</span>
                  <textarea
                    rows="3"
                    value={checkerRemarks}
                    onChange={(event) => setCheckerRemarks(event.target.value)}
                    disabled={reviewActionState !== 'idle'}
                    placeholder={checkerModalMode === 'approve' ? 'Enter optional remarks' : 'Enter return remarks'}
                  />
                </label>
                <p className="operations-foreclosure-submit-message">
                  {checkerModalMode === 'approve'
                    ? 'This foreclosure request will move to Settlement Pending.'
                    : 'The foreclosure request will be returned to Maker for correction.'}
                </p>
                {requestState.error && <p className="operations-foreclosure-field-error" role="alert">{requestState.error}</p>}
              </div>
              <footer className="operations-foreclosure-checker-modal-actions">
                <button type="button" className="operations-foreclosure-secondary-button" onClick={() => setCheckerModalMode('')} disabled={reviewActionState !== 'idle'}>Cancel</button>
                <button
                  type="button"
                  className={checkerModalMode === 'approve' ? 'operations-foreclosure-primary-button' : 'operations-foreclosure-danger-button'}
                  onClick={() => handleCheckerDecision(checkerModalMode)}
                  disabled={checkerActionUncertain || reviewActionState !== 'idle' || (checkerModalMode === 'return' && !checkerRemarks.trim()) || (checkerModalMode === 'approve' && !checkerApproveAllowed)}
                >
                  {reviewActionState === 'approving' ? 'Approving…' : reviewActionState === 'returning' ? 'Returning…' : checkerModalMode === 'approve' ? 'Confirm Approval' : 'Confirm Return'}
                </button>
              </footer>
            </div>
          </div>
        )}

        {submitModalOpen && !readOnly && (
          <div className="operations-foreclosure-submit-modal-overlay" role="presentation">
            <div className="operations-foreclosure-submit-modal" role="dialog" aria-modal="true" aria-labelledby="foreclosure-submit-title">
              <div className="operations-foreclosure-submit-modal-header">
                <h2 id="foreclosure-submit-title">{submitModalResubmit ? 'Resubmit to Checker' : 'Submit to Checker'}</h2>
                <button type="button" className="operations-foreclosure-letter-close" onClick={() => setSubmitModalOpen(false)} disabled={requestActionState !== 'idle'} aria-label="Close submission confirmation">
                  <X size={16} aria-hidden="true" />
                </button>
              </div>
              <div className="operations-foreclosure-submit-modal-body">
                <dl className="operations-foreclosure-submit-summary">
                  <dt>Final Foreclosure Amount</dt>
                  <dd>{formatAmount(readValue(saved, 'finalForeclosureAmount'))}</dd>
                </dl>
                <label className="operations-foreclosure-request-remarks">
                  <span>Maker remarks <small>(optional)</small></span>
                  <textarea
                    rows="3"
                    value={makerRemarks}
                    onChange={(event) => {
                      remarksTouchedRef.current = true;
                      setMakerRemarks(event.target.value);
                    }}
                    disabled={requestActionState !== 'idle'}
                    placeholder="Enter optional remarks"
                  />
                </label>
                <p className="operations-foreclosure-submit-message">
                  {submitModalResubmit ? 'Confirm that the updated foreclosure request is ready to resubmit to Checker.' : 'Confirm that the current foreclosure calculation and letter are ready to submit to Checker.'}
                </p>
              </div>
              <div className="operations-foreclosure-submit-modal-actions">
                <button type="button" className="operations-foreclosure-secondary-button" onClick={() => setSubmitModalOpen(false)} disabled={requestActionState !== 'idle'}>Cancel</button>
                <button type="button" className="operations-foreclosure-primary-button" onClick={() => handleSubmitToChecker(submitModalResubmit)} disabled={!requestActionAllowed || requestActionState !== 'idle'}>
                  {requestActionState === 'submitting' || requestActionState === 'resubmitting' ? 'Submitting…' : submitModalResubmit ? 'Confirm & Resubmit' : 'Confirm & Submit'}
                </button>
              </div>
            </div>
          </div>
        )}

      </div>
    </OperationsLayout>
  );
}
