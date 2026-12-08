import {
  ChevronLeft,
  Eye,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useLocation, useNavigate } from 'react-router-dom';
import backOfficeService from '../../../../../back_office/src/back-office/api/backOfficeService';
import approvalDocumentService from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import {
  extractWorkflowStatus,
  isFinalOperationsStatus,
} from '../../../../../../Core/src/utils/applicationWorkflowStatus';
import { buildApplicationRoute, ROUTES } from '../../../config/routeConfig';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import OperationsWorkflowSteps from '../../../components/OperationsWorkflowSteps';
import OperationsLayout from '../../../layouts/OperationsLayout';
import { mastersLookupService, resolveFrequencyPeriodMonths } from '../../../services/mastersLookupService';
import operationsFeesService from '../../../services/operationsFeesService';
import operationsLoanBasicDetailsService from '../../../services/operationsLoanBasicDetailsService';
import operationsRepaymentScheduleService from '../../../services/operationsRepaymentScheduleService';
import {
  buildCanonicalScheduleBasisRecord,
  getFurtherDisbursementPreviewFreshness,
  getScheduleFreshness,
} from '../../../services/operationsScheduleFreshness';
import operationsChequeDetailsService, {
  getChequeApiErrorMessage,
  getChequeApiErrorMessageAsync,
  getCreatedByUserId,
} from '../../../services/operationsChequeDetailsService';
import operationsWorkflowService, { getWorkflowApiErrorMessage } from '../../../services/operationsWorkflowService';
import operationsFurtherDisbursementService from '../../../services/operationsFurtherDisbursementService';
import {
  getSubmissionValidationError,
  validateInitialSubmissionReadiness,
} from '../../../services/operationsInitialSubmissionValidation';
import { loadFurtherDisbursementEligibility } from '../../../components/FurtherDisbursement/furtherDisbursementEligibility';
import {
  getCollection,
  getRequestLoanBasicSources,
  getRequestParts,
  hasData,
  mapFurtherDisbursementPreview,
  mergeCollections,
  validateFurtherDisbursementPreview,
} from '../../../components/FurtherDisbursement/furtherDisbursementData';
import { getManualRowsSignature, mapFeesResponse } from '../Fees/feesPayload';
import './ChequeDetails.css';

const INITIAL_FORM = {
  chequeTypeId: '',
  micr: '',
  branch: '',
  city: '',
  accountTypeId: '',
  ifsc: '',
  chequeStatusId: '',
  serialNumber: '',
  accountHolderName: '',
  accountNumber: '',
  chequeAmount: '',
  chequeCount: '',
};

const MAX_UI_BATCH_SIZE = 10000;
const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_DOCUMENT_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']);
const ALLOWED_DOCUMENT_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];

function createFrontendId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `frontend-cheque-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function validId(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') {
      return record[key];
    }
  }
  return null;
}

function firstRecord(value) {
  if (Array.isArray(value)) return value[0] || null;
  if (value?.value && typeof value.value === 'object' && !Array.isArray(value.value)) return value.value;
  if (value?.data && typeof value.data === 'object' && !Array.isArray(value.data)) return value.data;
  if (value?.result && typeof value.result === 'object' && !Array.isArray(value.result)) return value.result;
  return value && typeof value === 'object' ? value : null;
}

function listRecords(value) {
  const payload = value?.value ?? value?.data ?? value?.result ?? value;
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.items)) return payload.items;
  if (Array.isArray(payload?.Items)) return payload.Items;
  return payload && typeof payload === 'object' ? [payload] : [];
}

function resolveApplicationReference(...sources) {
  const keys = [
    'appId',
    'AppId',
    'App_Id',
    'applicationNo',
    'ApplicationNo',
    'applicationNumber',
    'ApplicationNumber',
    'applicationReference',
    'ApplicationReference',
  ];
  for (const source of sources) {
    const value = readValue(source, ...keys);
    const normalized = value == null ? '' : String(value).trim();
    if (normalized && !['-', 'N/A'].includes(normalized.toUpperCase())) return normalized;
  }
  return '';
}

function normalizeGapList(value) {
  if (Array.isArray(value)) return value.flatMap((item) => normalizeGapList(item));
  if (value && typeof value === 'object') return Object.values(value).flatMap((item) => normalizeGapList(item));
  if (value == null || String(value).trim() === '') return [];
  return String(value).split(/[,;|]/).map((item) => item.trim()).filter(Boolean);
}

function workflowReadinessGaps(record) {
  return normalizeGapList(readValue(record, 'readinessGaps', 'ReadinessGaps', 'gaps', 'Gaps'));
}

function getScheduleRecord(value) {
  const payload = value?.value ?? value?.data ?? value?.result ?? value;
  const record = Array.isArray(payload) ? payload[0] || null : payload;
  return record?.schedule ?? record?.Schedule ?? record;
}

function hasActiveFirstDisbursement(records, applicationProductDetailsId) {
  return (Array.isArray(records) ? records : []).some((record) => {
    const productId = readValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    if (productId != null && String(productId) !== String(applicationProductDetailsId)) return false;
    const active = readValue(record, 'isActive', 'IsActive');
    const amount = toAmountNumber(readValue(record, 'disbursementAmount', 'DisbursementAmount'));
    return String(active).toLowerCase() !== 'false' && amount != null && amount > 0;
  });
}

function isAssignedChecker(workflowRecord, identityValues) {
  const assigned = readValue(
    workflowRecord,
    'assignedCheckerStaffId',
    'AssignedCheckerStaffId',
    'assignedStaffId',
    'AssignedStaffId',
  );
  return assigned != null && identityValues.some((value) => String(value) === String(assigned));
}

function getMasterKey(record, index) {
  if (record && typeof record === 'object') {
    if (record.value != null && record.value !== '') return String(record.value);
    return JSON.stringify(record);
  }
  return String(record ?? index);
}

function getMasterLabel(record, options = []) {
  if (record == null || record === '') return '—';
  if (typeof record === 'object') {
    if (record.label) return String(record.label);
    if (record.value != null) {
      const match = options.find((option) => String(option.value) === String(record.value));
      if (match?.label) return String(match.label);
    }
    return 'Master record';
  }
  const match = options.find((option) => String(option.value) === String(record));
  if (match?.label) return String(match.label);
  return String(record);
}

function normalizeSerial(serial) {
  return String(serial || '').replace(/^0+(?=\d)/, '');
}

function incrementDecimalString(serial) {
  const digits = String(serial).split('');
  let carry = 1;

  for (let index = digits.length - 1; index >= 0 && carry; index -= 1) {
    const nextDigit = Number(digits[index]) + carry;
    digits[index] = String(nextDigit % 10);
    carry = nextDigit > 9 ? 1 : 0;
  }

  return carry ? `1${digits.join('')}` : digits.join('');
}

function generateSerials(startSerial, count) {
  const serials = [];
  let current = startSerial;

  for (let index = 0; index < count; index += 1) {
    serials.push(current);
    current = incrementDecimalString(current);
  }

  return serials;
}

function amountToPaise(value) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(String(value).trim())) return null;
  const [whole, fraction = ''] = String(value).trim().split('.');
  return (BigInt(whole) * 100n) + BigInt(fraction.padEnd(2, '0'));
}

function formatIndianInteger(value) {
  const digits = String(value);
  if (digits.length <= 3) return digits;
  const lastThree = digits.slice(-3);
  const leading = digits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${leading},${lastThree}`;
}

function formatIndianCurrency(paise) {
  const rupees = paise / 100n;
  const decimals = String(paise % 100n).padStart(2, '0');
  return `₹${formatIndianInteger(rupees)}.${decimals}`;
}

function formatOptionalCurrency(value) {
  const paise = amountToPaise(value);
  return paise == null ? '—' : formatIndianCurrency(paise);
}

function formatOptionalPercent(value) {
  if (value == null || String(value).trim() === '') return '—';
  const number = Number(value);
  return Number.isFinite(number) ? `${number}%` : '—';
}

function amountsEqual(left, right) {
  const leftPaise = amountToPaise(left);
  const rightPaise = amountToPaise(right);
  return leftPaise != null && rightPaise != null && leftPaise === rightPaise;
}

function getRequestRecord(value) {
  const { request } = getRequestParts(value);
  return request || firstRecord(value);
}

function getRequestLoanBasicFields(response) {
  return getRequestLoanBasicSources(response).reduce((values, source) => {
    const amount = readValue(source, 'disbursementAmount', 'DisbursementAmount', 'furtherDisbursementAmount', 'FurtherDisbursementAmount', 'currentDisbursementAmount', 'CurrentDisbursementAmount');
    const date = readValue(source, 'disbursementDate', 'DisbursementDate', 'furtherDisbursementDate', 'FurtherDisbursementDate', 'currentDisbursementDate', 'CurrentDisbursementDate');
    const interestRate = readValue(source, 'proposedInterestRatePercent', 'ProposedInterestRatePercent');
    const proposedTotal = readValue(source, 'proposedTotalDisbursements', 'ProposedTotalDisbursements');
    const proposedRemaining = readValue(
      source,
      'proposedRemainingDisbursementAmount',
      'ProposedRemainingDisbursementAmount',
    );
    return {
      ...values,
      ...(amount != null ? { amount } : {}),
      ...(date != null ? { date } : {}),
      ...(interestRate != null ? { interestRate } : {}),
      ...(proposedTotal != null ? { proposedTotal } : {}),
      ...(proposedRemaining != null ? { proposedRemaining } : {}),
    };
  }, {});
}

function resolveInstallmentLabel(loanBasic, frequencyOptions) {
  const frequencyId = readValue(
    loanBasic,
    'paymentFrequencyId',
    'PaymentFrequencyId',
    'repaymentFrequency',
    'RepaymentFrequency',
  );
  const frequency = (frequencyOptions || []).find((option) => String(option?.value ?? '') === String(frequencyId ?? ''))
    || {
      frequencyName: readValue(loanBasic, 'paymentFrequencyName', 'PaymentFrequencyName', 'repaymentFrequencyName', 'RepaymentFrequencyName'),
      frequencyCode: readValue(loanBasic, 'paymentFrequencyCode', 'PaymentFrequencyCode', 'repaymentFrequencyCode', 'RepaymentFrequencyCode'),
    };
  const periodMonths = resolveFrequencyPeriodMonths(frequency);
  if (periodMonths === 3) return 'Quarterly Installment';
  if (periodMonths === 6) return 'Half-Yearly Installment';
  if (periodMonths === 12) return 'Yearly Installment';
  if (periodMonths === 1) return 'Monthly Installment';
  const name = readValue(frequency, 'frequencyName', 'FrequencyName', 'label', 'Label', 'name', 'Name');
  return name ? `${name} Installment` : 'Installment Amount';
}

function isExplicitFalse(value) {
  return value === false || ['false', '0', 'no'].includes(String(value).trim().toLowerCase());
}

function toOptionalId(value) {
  return validId(value);
}

function toAmountNumber(value) {
  const paise = amountToPaise(value);
  if (paise == null) return null;
  return Number(paise) / 100;
}

function formatDateInput(value) {
  if (!value) return '';
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  const year = parsed.getFullYear();
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  const day = String(parsed.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function branchToString(branch) {
  if (branch == null || branch === '') return '';
  if (typeof branch === 'object') return String(branch.label || branch.name || branch.branchName || '').trim();
  return String(branch).trim();
}

function validateDocumentFile(file) {
  if (!file) return 'Please select a file.';
  const name = String(file.name || '').toLowerCase();
  const extensionOk = ALLOWED_DOCUMENT_EXTENSIONS.some((ext) => name.endsWith(ext));
  const typeOk = !file.type || ALLOWED_DOCUMENT_TYPES.has(String(file.type).toLowerCase());
  if (!extensionOk && !typeOk) return 'Only PDF, JPG, JPEG, or PNG files are allowed.';
  if (file.size > MAX_DOCUMENT_BYTES) return 'Document must be 10MB or smaller.';
  return null;
}

function mapApiChequeToRow(record) {
  const id = validId(readValue(record, 'operationsChequeDetailsId', 'OperationsChequeDetailsId'));
  const documentFileName = String(readValue(record, 'documentFileName', 'DocumentFileName') || '').trim();
  const documentPath = String(readValue(record, 'documentPath', 'DocumentPath') || '').trim();
  return {
    frontendId: createFrontendId(),
    operationsChequeDetailsId: id,
    chequeTypeId: String(readValue(record, 'chequeTypeId', 'ChequeTypeId') || ''),
    accountTypeId: String(readValue(record, 'accountTypeId', 'AccountTypeId') || ''),
    chequeStatusId: String(readValue(record, 'chequeStatusId', 'ChequeStatusId') || ''),
    chequeStatusName: String(readValue(record, 'chequeStatusName', 'ChequeStatusName') || ''),
    serialNumber: String(readValue(record, 'serialNumber', 'SerialNumber') || ''),
    accountHolderName: String(readValue(record, 'accountHolderName', 'AccountHolderName') || ''),
    accountNumber: String(readValue(record, 'accountNumber', 'AccountNumber') || ''),
    micr: String(readValue(record, 'micr', 'Micr', 'MICR') || ''),
    branch: String(readValue(record, 'branch', 'Branch') || ''),
    city: String(readValue(record, 'city', 'City') || ''),
    ifsc: String(readValue(record, 'ifsc', 'Ifsc', 'IFSC') || ''),
    chequeAmount: record?.chequeAmount != null || record?.ChequeAmount != null
      ? String(readValue(record, 'chequeAmount', 'ChequeAmount'))
      : '',
    dueDate: formatDateInput(readValue(record, 'dueDate', 'DueDate')),
    documentFileName,
    documentPath,
    hasDocument: Boolean(documentFileName || documentPath),
    document: null,
    dirty: false,
    isNew: false,
  };
}

function buildChequePayloadFields(record) {
  return {
    chequeTypeId: toOptionalId(record.chequeTypeId),
    accountTypeId: toOptionalId(record.accountTypeId),
    chequeStatusId: toOptionalId(record.chequeStatusId),
    micr: String(record.micr || '').trim(),
    branch: branchToString(record.branch),
    city: String(record.city || '').trim(),
    ifsc: String(record.ifsc || '').trim(),
    serialNumber: String(record.serialNumber || '').trim(),
    accountHolderName: String(record.accountHolderName || '').trim(),
    accountNumber: String(record.accountNumber || '').trim(),
    chequeAmount: toAmountNumber(record.chequeAmount),
    dueDate: record.dueDate || null,
  };
}

function validateGenerationForm(form, existingCheques) {
  const errors = {};
  const serial = form.serialNumber.trim();
  const accountNumber = form.accountNumber.trim();
  const amount = form.chequeAmount.trim();
  const countValue = form.chequeCount.trim();

  if (!serial) {
    errors.serialNumber = 'Cheque Serial No. is required.';
  } else if (!/^\d+$/.test(serial)) {
    errors.serialNumber = 'Cheque Serial No. must contain only numeric digits.';
  }

  if (!form.accountHolderName.trim()) {
    errors.accountHolderName = 'Account Holder Name is required.';
  }

  if (!accountNumber) {
    errors.accountNumber = 'Account Number is required.';
  }

  const paise = amountToPaise(amount);
  if (!amount) {
    errors.chequeAmount = 'Cheque Amount is required.';
  } else if (paise == null || paise <= 0n) {
    errors.chequeAmount = 'Cheque Amount must be a positive amount with up to two decimals.';
  }

  let count = 0;
  if (!countValue) {
    errors.chequeCount = 'No. of Cheques is required.';
  } else if (!/^\d+$/.test(countValue)) {
    errors.chequeCount = 'No. of Cheques must be a positive integer.';
  } else {
    count = Number(countValue);
    if (!Number.isSafeInteger(count) || count <= 0) {
      errors.chequeCount = 'No. of Cheques must be a safe positive integer.';
    } else if (count > MAX_UI_BATCH_SIZE) {
      errors.chequeCount = 'This generation request is too large for the browser UI.';
    }
  }

  if (Object.keys(errors).length > 0) return { errors, serials: [] };

  const serials = generateSerials(serial, count);
  const existingSerials = new Set(existingCheques.map((record) => normalizeSerial(record.serialNumber)));
  const batchSerials = new Set();

  if (serials.some((candidate) => {
    const normalized = normalizeSerial(candidate);
    if (existingSerials.has(normalized) || batchSerials.has(normalized)) return true;
    batchSerials.add(normalized);
    return false;
  })) {
    errors.serialNumber = 'One or more cheque serial numbers already exist for this application.';
  }

  return { errors, serials };
}

function FieldError({ message }) {
  return message ? <span className="operations-cheque-error">{message}</span> : null;
}

function SectionHeading({ title, description, id }) {
  return (
    <div className="operations-cheque-section-heading">
      <div>
        <h2 id={id}>{title}</h2>
        {description && <p>{description}</p>}
      </div>
    </div>
  );
}

function DynamicSelect({ label, value, options, onChange, error, required = false, className = '', disabled = false }) {
  return (
    <label className={['operations-cheque-field', className].join(' ').trim()}>
      <span className="operations-cheque-label">
        {label}{required && <span className="operations-cheque-required">*</span>}
      </span>
      <select
        className="operations-cheque-control"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-invalid={Boolean(error)}
        disabled={disabled}
      >
        <option value="">Select</option>
        {options.map((option, index) => (
          <option key={getMasterKey(option, index)} value={getMasterKey(option, index)}>
            {getMasterLabel(option)}
          </option>
        ))}
      </select>
      <FieldError message={error} />
    </label>
  );
}

export function InitialChequeDetails({ requestMode = false } = {}) {
  const navigate = useNavigate();
  const {
    applicationId,
    application,
    profile,
    profileLoading,
    workflow,
    workflowStatus,
    makerCanEdit,
    checkerCanEdit,
    roleCode,
    refreshWorkflow,
    refreshQueue,
    refreshCheckerQueue,
    requestId: furtherDisbursementRequestId,
  } = useOperationsApplication();
  const location = useLocation();
  const fileInputRef = useRef(null);
  const fileTargetIdRef = useRef(null);
  const loadRequestIdRef = useRef(0);

  const [form, setForm] = useState(INITIAL_FORM);
  const [cheques, setCheques] = useState([]);
  const [validationErrors, setValidationErrors] = useState({});
  const [fileTargetId, setFileTargetId] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [deleteFrontendId, setDeleteFrontendId] = useState(null);
  const [chequeTypeOptions, setChequeTypeOptions] = useState([]);
  const [accountTypeOptions, setAccountTypeOptions] = useState([]);
  const [chequeStatusOptions, setChequeStatusOptions] = useState([]);
  const [resolvedApplicationProductDetailsId, setResolvedApplicationProductDetailsId] = useState(null);
  const [applicationProductDetails, setApplicationProductDetails] = useState(null);
  const [savedLoanBasic, setSavedLoanBasic] = useState(null);
  const [loadState, setLoadState] = useState({ status: 'idle', error: '' });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploadingFrontendId, setUploadingFrontendId] = useState(null);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitRemarks, setSubmitRemarks] = useState('');
  const [submitState, setSubmitState] = useState({ status: 'idle', error: '' });
  const [submitDetailsState, setSubmitDetailsState] = useState({ status: 'idle', data: null, error: '' });
  const [submissionValidationError, setSubmissionValidationError] = useState(null);
  const [approvalModalOpen, setApprovalModalOpen] = useState(false);
  const [approvalRemarks, setApprovalRemarks] = useState('');
  const [approvalState, setApprovalState] = useState({ status: 'idle', error: '' });
  const [approvalDetailsState, setApprovalDetailsState] = useState({ status: 'idle', data: null, error: '' });
  const [returnInProgress, setReturnInProgress] = useState(false);
  const approvalInFlightRef = useRef(false);
  const isCheckerMode = roleCode === 'CHECKER';
  const [checkerEditMode, setCheckerEditMode] = useState(false);
  const checkerEditAllowed = isCheckerMode && checkerCanEdit;
  const canEditCheque = makerCanEdit || (checkerEditAllowed && checkerEditMode);
  const submitInFlightRef = useRef(false);
  const submitValidationInFlightRef = useRef(false);

  const agentCustomerId = validId(application?.agentCustomerId) || validId(applicationId);
  const directApplicationProductDetailsId = validId(application?.applicationProductDetailsId);
  const operationsUserId = validId(profile?.operationsUserId) || getCreatedByUserId();

  useEffect(() => {
    let isMounted = true;
    const loadMasters = async () => {
      const [chequeTypes, accountTypes, chequeStatuses] = await Promise.all([
        mastersLookupService.getChequeTypes().catch((error) => {
          console.error('Failed to load cheque types:', error);
          return [];
        }),
        mastersLookupService.getAccountTypes().catch((error) => {
          console.error('Failed to load account types:', error);
          return [];
        }),
        mastersLookupService.getChequeStatuses().catch((error) => {
          console.error('Failed to load cheque statuses:', error);
          return [];
        }),
      ]);
      if (!isMounted) return;
      setChequeTypeOptions(chequeTypes);
      setAccountTypeOptions(accountTypes);
      setChequeStatusOptions(chequeStatuses);
    };
    loadMasters();
    return () => {
      isMounted = false;
    };
  }, []);

  const reloadCheques = async (applicationProductDetailsId) => {
    if (requestMode && furtherDisbursementRequestId) {
      const response = await operationsFurtherDisbursementService.getRequestCheques(furtherDisbursementRequestId);
      const { baseline, draft } = getRequestParts(response);
      const approved = hasData(baseline)
        ? baseline
        : await operationsChequeDetailsService.listByCustomer(agentCustomerId, applicationProductDetailsId);
      const baselineRows = getCollection(baseline || approved, ['cheques', 'Cheques', 'items', 'Items', 'records', 'Records']);
      const draftRows = getCollection(draft, ['cheques', 'Cheques', 'items', 'Items', 'records', 'Records']);
      const source = mergeCollections(
        baselineRows,
        draftRows,
        (row) => row?.operationsChequeDetailsId ?? row?.OperationsChequeDetailsId,
      );
      setCheques(source.map(mapApiChequeToRow));
      return;
    }
    const rows = await operationsChequeDetailsService.listByCustomer(
      agentCustomerId,
      applicationProductDetailsId,
    );
    setCheques(rows.map(mapApiChequeToRow));
  };

  useEffect(() => {
    const requestId = ++loadRequestIdRef.current;

    if (profileLoading) {
      setLoadState({ status: 'loading', error: '' });
      return undefined;
    }

    if (!agentCustomerId) {
      setLoadState({ status: 'error', error: 'A valid application is required before loading cheque details.' });
      setCheques([]);
      setResolvedApplicationProductDetailsId(null);
      return undefined;
    }

    let isMounted = true;
    setLoadState({ status: 'loading', error: '' });

    const load = async () => {
      try {
        let applicationProductDetailsId = directApplicationProductDetailsId;
        if (!applicationProductDetailsId) {
          const productDetails = firstRecord(
            await backOfficeService.getApplicationProductDetailsByCustomer(agentCustomerId),
          );
          applicationProductDetailsId = validId(
            readValue(productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId'),
          );
        }
        if (!applicationProductDetailsId) {
          throw new Error('Application Product Details are unavailable for the selected application.');
        }

        if (!isMounted || requestId !== loadRequestIdRef.current) return;
        setResolvedApplicationProductDetailsId(applicationProductDetailsId);
        await reloadCheques(applicationProductDetailsId);
        if (!isMounted || requestId !== loadRequestIdRef.current) return;
        setLoadState({ status: 'ready', error: '' });
      } catch (error) {
        if (!isMounted || requestId !== loadRequestIdRef.current) return;
        const message = getChequeApiErrorMessage(error, 'Unable to load cheque details.');
        setLoadState({ status: 'error', error: message });
        setCheques([]);
        toast.error(message);
      }
    };

    load();
    return () => {
      isMounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentCustomerId, directApplicationProductDetailsId, furtherDisbursementRequestId, profileLoading, requestMode]);

  useEffect(() => {
    if (!agentCustomerId || !resolvedApplicationProductDetailsId) {
      setSavedLoanBasic(null);
      return undefined;
    }

    let active = true;
    operationsLoanBasicDetailsService
      .getByCustomer(agentCustomerId, resolvedApplicationProductDetailsId)
      .then((record) => {
        if (active) setSavedLoanBasic(record || null);
      })
      .catch(() => {
        if (active) setSavedLoanBasic(null);
      });

    return () => {
      active = false;
    };
  }, [agentCustomerId, resolvedApplicationProductDetailsId]);

  useEffect(() => {
    if (
      !agentCustomerId
      || !resolvedApplicationProductDetailsId
      || resolveApplicationReference(application)
    ) {
      setApplicationProductDetails(null);
      return undefined;
    }

    let active = true;
    backOfficeService
      .getApplicationProductDetailsByCustomer(agentCustomerId)
      .then((response) => {
        const match = listRecords(response).find((record) => (
          String(readValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId') ?? '')
            === String(resolvedApplicationProductDetailsId)
        ));
        if (active) setApplicationProductDetails(match || null);
      })
      .catch(() => {
        if (active) setApplicationProductDetails(null);
      });

    return () => {
      active = false;
    };
  }, [agentCustomerId, application, resolvedApplicationProductDetailsId]);

  const updateFormField = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    setValidationErrors((current) => (current[field] ? { ...current, [field]: '' } : current));
  };

  const previewFile = preview?.file || null;
  useEffect(() => {
    if (!previewFile) {
      setPreviewUrl('');
      return undefined;
    }
    const nextUrl = URL.createObjectURL(previewFile);
    setPreviewUrl(nextUrl);
    return () => URL.revokeObjectURL(nextUrl);
  }, [previewFile]);

  const hasUnsavedChanges = cheques.some((record) => record.isNew || record.dirty || record.document);
  const workflowStatusCode = String(
    readValue(workflow, 'workflowStatusCode', 'WorkflowStatusCode') || '',
  ).trim().toUpperCase();
  const isReturnedToMaker = workflowStatusCode === 'RETURNED_TO_MAKER'
    || String(readValue(workflow, 'operationsStatus', 'OperationsStatus') || '').toUpperCase() === 'RETURNED_TO_MAKER';
  const checkerIdentityValues = [
    operationsUserId,
    profile?.staffId,
    profile?.StaffId,
    profile?.id,
    profile?.Id,
  ].filter((value) => value != null && String(value).trim() !== '');
  const canApprove = isCheckerMode
    && checkerCanEdit
    && workflowStatus === 'ready'
    && workflowStatusCode === 'CHECKER_IN_PROGRESS'
    && !hasUnsavedChanges
    && !saving
    && !deleting
    && !uploadingFrontendId
    && !returnInProgress
    && approvalState.status !== 'loading';

  const validateApprovalReadiness = async (currentWorkflow) => {
    const gaps = new Set(workflowReadinessGaps(currentWorkflow));
    if (
      String(readValue(currentWorkflow, 'mandateRequired', 'MandateRequired')).toLowerCase() === 'false'
      && String(readValue(currentWorkflow, 'mandateSkipped', 'MandateSkipped')).toLowerCase() === 'true'
    ) {
      gaps.delete('MANDATE');
    }
    const results = await Promise.allSettled([
      operationsLoanBasicDetailsService.getByCustomer(agentCustomerId, resolvedApplicationProductDetailsId),
      operationsFeesService.getByCustomer(agentCustomerId, resolvedApplicationProductDetailsId),
      operationsRepaymentScheduleService.getByCustomer(agentCustomerId, resolvedApplicationProductDetailsId),
      operationsLoanBasicDetailsService.getDisbursementsByCustomer(agentCustomerId),
      approvalDocumentService.getApplicationDocument(resolvedApplicationProductDetailsId, 'KFS'),
      mastersLookupService.getScheduleMethods(),
    ]);
    const [basicResult, feesResult, scheduleResult, disbursementResult, kfsResult, methodResult] = results;
    const basic = basicResult.status === 'fulfilled' ? basicResult.value : null;
    const fees = feesResult.status === 'fulfilled' ? feesResult.value : null;
    const schedule = scheduleResult.status === 'fulfilled' ? getScheduleRecord(scheduleResult.value) : null;
    const disbursements = disbursementResult.status === 'fulfilled' ? disbursementResult.value : [];
    const kfs = kfsResult.status === 'fulfilled' ? kfsResult.value : null;
    const scheduleMethods = methodResult.status === 'fulfilled' ? methodResult.value : [];

    if (basicResult.status === 'rejected' || !basic) gaps.add('LOAN_BASIC');
    if (feesResult.status === 'rejected' || !fees) gaps.add('FEES');
    if (scheduleResult.status === 'rejected' || !schedule || schedule.isActive === false) gaps.add('REPAYMENT_SCHEDULE');
    if (disbursementResult.status === 'rejected' || !hasActiveFirstDisbursement(disbursements, resolvedApplicationProductDetailsId)) {
      gaps.add('FIRST_DISBURSEMENT');
    }
    if (kfsResult.status === 'rejected' || !kfs) gaps.add('KFS');

    const normalizedFees = fees ? mapFeesResponse(fees) : null;
    const feesSignature = normalizedFees ? getManualRowsSignature(normalizedFees.lines) : null;
    const freshness = basic && schedule && methodResult.status === 'fulfilled'
      ? getScheduleFreshness(
        agentCustomerId,
        resolvedApplicationProductDetailsId,
        buildCanonicalScheduleBasisRecord(
          { ...basic, ...schedule },
          scheduleMethods,
          feesSignature,
        ),
      )
      : { status: 'unverified' };
    if (freshness.status !== 'fresh') gaps.add('SCHEDULE_FRESHNESS');

    return {
      ok: gaps.size === 0,
      gaps: [...gaps],
      basic,
      schedule,
      kfs,
      freshness,
      message: gaps.size > 0
        ? `Approval is blocked. Resolve: ${[...gaps].map((gap) => gap === 'SCHEDULE_FRESHNESS'
          ? 'SCHEDULE_FRESHNESS (revisit Repayment Schedule and complete Verify)'
          : gap).join(', ')}.`
        : '',
    };
  };

  const clearForm = () => {
    setForm(INITIAL_FORM);
    setValidationErrors({});
  };

  const handleGenerate = (event) => {
    event.preventDefault();
    if (!canEditCheque) {
      toast.error('This application is read-only under its current workflow status.');
      return;
    }
    const result = validateGenerationForm(form, cheques);
    setValidationErrors(result.errors);
    if (Object.keys(result.errors).length > 0) return;

    const newRecords = result.serials.map((serialNumber) => ({
      frontendId: createFrontendId(),
      operationsChequeDetailsId: null,
      chequeTypeId: form.chequeTypeId || '',
      accountTypeId: form.accountTypeId || '',
      chequeStatusId: form.chequeStatusId || '',
      chequeStatusName: '',
      serialNumber,
      accountHolderName: form.accountHolderName.trim(),
      accountNumber: form.accountNumber.trim(),
      micr: form.micr.trim(),
      branch: branchToString(form.branch),
      city: form.city.trim(),
      ifsc: form.ifsc.trim(),
      chequeAmount: form.chequeAmount.trim(),
      dueDate: '',
      documentFileName: '',
      documentPath: '',
      hasDocument: false,
      document: null,
      dirty: true,
      isNew: true,
    }));

    setCheques((current) => [...current, ...newRecords]);
    toast.success(`${newRecords.length} cheque draft${newRecords.length === 1 ? '' : 's'} added. Click Save to persist.`);
  };

  const updateChequeField = (frontendId, field, value) => {
    if (!canEditCheque) return;
    setCheques((current) => current.map((record) => (
      record.frontendId === frontendId
        ? { ...record, [field]: value, dirty: true }
        : record
    )));
  };

  const beginFileSelection = (frontendId) => {
    fileTargetIdRef.current = frontendId;
    setFileTargetId(frontendId);
    if (fileInputRef.current) fileInputRef.current.value = '';
    fileInputRef.current?.click();
  };

  const handleFileChange = async (event) => {
    if (!canEditCheque) return;
    const frontendId = fileTargetIdRef.current || fileTargetId;
    const file = event.target.files?.[0] || null;
    if (!frontendId || !file) return;

    const validationMessage = validateDocumentFile(file);
    if (validationMessage) {
      toast.error(validationMessage);
      if (fileInputRef.current) fileInputRef.current.value = '';
      return;
    }

    const target = cheques.find((record) => record.frontendId === frontendId);
    if (!target) return;

    if (preview?.chequeId === frontendId) setPreview(null);

    if (!requestMode && target.operationsChequeDetailsId && operationsUserId) {
      setUploadingFrontendId(frontendId);
      try {
        await operationsChequeDetailsService.uploadDocument(
          target.operationsChequeDetailsId,
          file,
          operationsUserId,
        );
        setCheques((current) => current.map((record) => (
          record.frontendId === frontendId
            ? {
                ...record,
                document: null,
                documentFileName: file.name,
                hasDocument: true,
                dirty: false,
              }
            : record
        )));
        toast.success('Document uploaded.');
      } catch (error) {
        toast.error(await getChequeApiErrorMessageAsync(error, 'Unable to upload document.'));
      } finally {
        setUploadingFrontendId(null);
      }
    } else {
      setCheques((current) => current.map((record) => (
        record.frontendId === frontendId
          ? {
              ...record,
              document: file,
              documentFileName: file.name,
              hasDocument: true,
              dirty: true,
            }
          : record
      )));
    }

    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeDocument = (frontendId) => {
    if (!canEditCheque) return;
    if (preview?.chequeId === frontendId) setPreview(null);
    setCheques((current) => current.map((record) => (
      record.frontendId === frontendId
        ? {
            ...record,
            document: null,
            documentFileName: record.operationsChequeDetailsId ? record.documentFileName : '',
            hasDocument: Boolean(record.operationsChequeDetailsId && record.documentPath),
            dirty: record.isNew || record.dirty,
          }
        : record
    )));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const openPreview = async (record) => {
    if (record.document) {
      setPreview({ chequeId: record.frontendId, file: record.document });
      return;
    }

    if (!record.operationsChequeDetailsId || !record.hasDocument) return;

    try {
      const downloaded = await operationsChequeDetailsService.downloadDocument(record.operationsChequeDetailsId);
      const file = new File(
        [downloaded.blob],
        downloaded.fileName || record.documentFileName || 'cheque-document',
        { type: downloaded.contentType },
      );
      setPreview({ chequeId: record.frontendId, file });
    } catch (error) {
      toast.error(await getChequeApiErrorMessageAsync(error, 'Unable to open document.'));
    }
  };

  const closePreview = () => setPreview(null);

  const confirmDelete = async () => {
    if (!canEditCheque) {
      toast.error('This application is read-only under its current workflow status.');
      return;
    }
    if (!deleteFrontendId) return;
    const target = cheques.find((record) => record.frontendId === deleteFrontendId);
    if (!target) {
      setDeleteFrontendId(null);
      return;
    }

    if (preview?.chequeId === deleteFrontendId) setPreview(null);

    if (!target.operationsChequeDetailsId) {
      setCheques((current) => current.filter((record) => record.frontendId !== deleteFrontendId));
      setDeleteFrontendId(null);
      return;
    }

    if (requestMode) {
      setCheques((current) => current.filter((record) => record.frontendId !== deleteFrontendId));
      setDeleteFrontendId(null);
      return;
    }

    if (!operationsUserId) {
      toast.error('Unable to resolve the logged-in user for delete.');
      return;
    }

    setDeleting(true);
    try {
      await operationsChequeDetailsService.remove(target.operationsChequeDetailsId, operationsUserId);
      setCheques((current) => current.filter((record) => record.frontendId !== deleteFrontendId));
      setDeleteFrontendId(null);
      toast.success('Cheque deleted.');
    } catch (error) {
      toast.error(getChequeApiErrorMessage(error, 'Unable to delete cheque.'));
    } finally {
      setDeleting(false);
    }
  };

  const handleSave = async () => {
    if (!canEditCheque) {
      toast.error('This application is read-only under its current workflow status.');
      return;
    }
    if (!agentCustomerId || !resolvedApplicationProductDetailsId) {
      toast.error('Application context is incomplete.');
      return;
    }
    if (!operationsUserId) {
      toast.error('Unable to resolve the logged-in user for save.');
      return;
    }

    if (requestMode && furtherDisbursementRequestId) {
      const invalid = cheques.some((row) => (
        !String(row.serialNumber || '').trim()
        || !String(row.accountHolderName || '').trim()
        || !String(row.accountNumber || '').trim()
        || toAmountNumber(row.chequeAmount) == null
        || toAmountNumber(row.chequeAmount) <= 0
      ));
      if (invalid) {
        toast.error('Each cheque needs serial number, account holder, account number, and a positive amount.');
        return;
      }
      setSaving(true);
      try {
        await loadFurtherDisbursementEligibility(agentCustomerId, resolvedApplicationProductDetailsId);
        await operationsFurtherDisbursementService.updateRequestCheques(furtherDisbursementRequestId, {
          cheques: cheques.map((row) => buildChequePayloadFields(row)),
        });
        await loadFurtherDisbursementEligibility(agentCustomerId, resolvedApplicationProductDetailsId);
        await operationsFurtherDisbursementService.previewRequest(furtherDisbursementRequestId, {});
        await refreshWorkflow();
        toast.success('Cheque details saved for this request.');
        await reloadCheques(resolvedApplicationProductDetailsId);
      } catch (error) {
        toast.error(getChequeApiErrorMessage(error, 'Unable to save request cheque details.'));
      } finally {
        setSaving(false);
      }
      return;
    }

    const newRows = cheques.filter((record) => record.isNew);
    const dirtyExisting = cheques.filter((record) => !record.isNew && record.dirty && record.operationsChequeDetailsId);
    const pendingUploads = cheques.filter((record) => record.document instanceof File);

    if (newRows.length === 0 && dirtyExisting.length === 0 && pendingUploads.length === 0) {
      toast.error('No cheque changes to save.');
      return;
    }

    for (const row of [...newRows, ...dirtyExisting]) {
      if (!String(row.serialNumber || '').trim()
        || !String(row.accountHolderName || '').trim()
        || !String(row.accountNumber || '').trim()
        || toAmountNumber(row.chequeAmount) == null
        || toAmountNumber(row.chequeAmount) <= 0) {
        toast.error('Each cheque needs serial number, account holder, account number, and a positive amount.');
        return;
      }
    }

    setSaving(true);
    try {
      if (newRows.length > 0) {
        await operationsChequeDetailsService.createBatch({
          agentCustomerId,
          applicationProductDetailsId: resolvedApplicationProductDetailsId,
          createdBy: operationsUserId,
          cheques: newRows.map((row) => buildChequePayloadFields(row)),
        });
      }

      for (const row of dirtyExisting) {
        await operationsChequeDetailsService.update(row.operationsChequeDetailsId, {
          operationsChequeDetailsId: row.operationsChequeDetailsId,
          agentCustomerId,
          applicationProductDetailsId: resolvedApplicationProductDetailsId,
          ...buildChequePayloadFields(row),
          modifiedBy: operationsUserId,
        });
      }

      // Reload to get persisted IDs, then upload any pending draft documents matched by serial.
      await reloadCheques(resolvedApplicationProductDetailsId);

      if (pendingUploads.length > 0) {
        const latestRows = await operationsChequeDetailsService.listByCustomer(
          agentCustomerId,
          resolvedApplicationProductDetailsId,
        );
        const latestBySerial = new Map(
          latestRows.map((row) => [normalizeSerial(readValue(row, 'serialNumber', 'SerialNumber') || ''), row]),
        );

        for (const pending of pendingUploads) {
          const matched = latestBySerial.get(normalizeSerial(pending.serialNumber));
          const id = validId(readValue(matched, 'operationsChequeDetailsId', 'OperationsChequeDetailsId'));
          if (!id || !(pending.document instanceof File)) continue;
          await operationsChequeDetailsService.uploadDocument(id, pending.document, operationsUserId);
        }

        await reloadCheques(resolvedApplicationProductDetailsId);
      }

      toast.success('Cheque details saved.');
      if (isCheckerMode) setCheckerEditMode(false);
    } catch (error) {
      toast.error(getChequeApiErrorMessage(error, 'Unable to save cheque details.'));
    } finally {
      setSaving(false);
    }
  };

  const loadFurtherDisbursementSubmissionDetails = async () => {
    if (!requestMode || !furtherDisbursementRequestId) throw new Error('A valid further disbursement request is required.');
    if (!operationsUserId) throw new Error('Unable to resolve the logged-in user for submission.');
    if (!agentCustomerId || !resolvedApplicationProductDetailsId) throw new Error('Application context is incomplete.');
    if (!makerCanEdit || !canEditCheque) throw new Error('This further disbursement request is read-only under its current workflow status.');

    const [requestResponse, requestLoanBasicResponse, feesResponse, previewResponse, approvedLoanBasic, approvedScheduleResponse, originalWorkflowResponse, frequencyOptions, eligibility] = await Promise.all([
      operationsFurtherDisbursementService.getRequestById(furtherDisbursementRequestId),
      operationsFurtherDisbursementService.getRequestLoanBasic(furtherDisbursementRequestId),
      operationsFurtherDisbursementService.getRequestFees(furtherDisbursementRequestId),
      operationsFurtherDisbursementService.getRequestPreview(furtherDisbursementRequestId),
      operationsLoanBasicDetailsService.getByCustomer(agentCustomerId, resolvedApplicationProductDetailsId),
      operationsRepaymentScheduleService.getByCustomer(agentCustomerId, resolvedApplicationProductDetailsId),
      operationsWorkflowService.getByCustomer(agentCustomerId),
      mastersLookupService.getFrequencies(),
      loadFurtherDisbursementEligibility(agentCustomerId, resolvedApplicationProductDetailsId),
    ]);

    const requestRecord = getRequestRecord(requestResponse);
    if (!requestRecord) throw new Error('The current further disbursement request could not be verified.');
    const returnedRequestId = readValue(
      requestRecord,
      'operationsFurtherDisbursementRequestId',
      'OperationsFurtherDisbursementRequestId',
      'requestId',
      'RequestId',
      'id',
      'Id',
    );
    const returnedCustomerId = readValue(requestRecord, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
    const returnedProductId = readValue(requestRecord, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    if ((returnedRequestId != null && String(returnedRequestId) !== String(furtherDisbursementRequestId))
      || returnedCustomerId == null
      || String(returnedCustomerId) !== String(agentCustomerId)
      || returnedProductId == null
      || String(returnedProductId) !== String(resolvedApplicationProductDetailsId)) {
      throw new Error('The saved request does not match the selected customer, product and request.');
    }

    const requestStatus = String(readValue(requestRecord, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
    if (!['DRAFT', 'PREVIEWED', 'RETURNED'].includes(requestStatus)) {
      throw new Error('This further disbursement request is not available for Maker submission.');
    }
    const makerPermission = readValue(requestRecord, 'makerCanEditRequest', 'MakerCanEditRequest');
    if (isExplicitFalse(makerPermission)) throw new Error('Maker editing is locked for this request.');

    const originalWorkflowStatus = extractWorkflowStatus(originalWorkflowResponse);
    const originalStatus = String(
      originalWorkflowStatus.operationsStatus
        || originalWorkflowStatus.workflowStatusCode
        || originalWorkflowStatus.legacyStatus
        || '',
    ).trim().toUpperCase();
    if (!isFinalOperationsStatus(originalStatus)) {
      throw new Error('The original loan must remain in the final Operations stage before further disbursement submission.');
    }

    const validatedPreview = validateFurtherDisbursementPreview(previewResponse, {
      agentCustomerId,
      applicationProductDetailsId: resolvedApplicationProductDetailsId,
      requestId: furtherDisbursementRequestId,
    });
    if (!validatedPreview.valid) throw new Error(validatedPreview.error);
    if (!eligibility) throw new Error('Further Disbursement eligibility is unavailable. Refresh before submitting.');
    const mappedPreview = mapFurtherDisbursementPreview(validatedPreview.value);
    if (!Array.isArray(mappedPreview.combinedDetails) || mappedPreview.combinedDetails.length === 0) {
      throw new Error('The stored request preview has no combined installment details. Return to Repayment Schedule and click Build.');
    }

    const approvedSchedule = getScheduleRecord(approvedScheduleResponse);
    const approvedBasis = approvedLoanBasic || approvedSchedule
      ? buildCanonicalScheduleBasisRecord({ ...(approvedLoanBasic || {}), ...(approvedSchedule || {}) }, [])
      : null;
    const previewFreshness = getFurtherDisbursementPreviewFreshness({
      request: mappedPreview.request,
      preview: mappedPreview.preview,
      requestId: furtherDisbursementRequestId,
      agentCustomerId,
      applicationProductDetailsId: resolvedApplicationProductDetailsId,
      approvedBasis,
    });
    if (previewFreshness.status !== 'fresh') {
      throw new Error(`${previewFreshness.message || 'The stored request preview is not current.'} Return to Repayment Schedule and click Build before submitting.`);
    }

    const hasFeeDraft = feesResponse && typeof feesResponse === 'object'
      && (Object.prototype.hasOwnProperty.call(feesResponse, 'draft') || Object.prototype.hasOwnProperty.call(feesResponse, 'Draft'));
    if (!hasFeeDraft) throw new Error('The request fee draft could not be verified.');
    const feePolicy = readValue(feesResponse, 'feesCollectedOnFirstDisbursementOnly', 'FeesCollectedOnFirstDisbursementOnly');
    const additionalFeesNotAllowed = readValue(feesResponse, 'additionalFeesNotAllowed', 'AdditionalFeesNotAllowed');
    if (feePolicy !== true || additionalFeesNotAllowed !== true) {
      throw new Error('The further disbursement fee policy could not be confirmed.');
    }
    const feeDraft = feesResponse.draft ?? feesResponse.Draft;
    const feeDraftLines = feeDraft == null ? [] : getCollection(feeDraft, ['lines', 'Lines']);
    if (feeDraft != null && !Array.isArray(feeDraft.lines ?? feeDraft.Lines)) {
      throw new Error('The request fee draft lines could not be verified.');
    }
    if (feeDraftLines.length > 0) throw new Error('Additional fee draft lines must be removed before submission.');

    const loanBasicFields = getRequestLoanBasicFields(requestLoanBasicResponse);
    const currentAmountValue = readValue(
      requestRecord,
      'disbursementAmount',
      'DisbursementAmount',
      'furtherDisbursementAmount',
      'FurtherDisbursementAmount',
      'currentDisbursementAmount',
      'CurrentDisbursementAmount',
    ) ?? loanBasicFields.amount;
    const currentDateValue = readValue(
      requestRecord,
      'disbursementDate',
      'DisbursementDate',
      'furtherDisbursementDate',
      'FurtherDisbursementDate',
      'currentDisbursementDate',
      'CurrentDisbursementDate',
    ) ?? loanBasicFields.date;
    const currentAmount = toAmountNumber(currentAmountValue);
    const currentDate = formatDateInput(currentDateValue);
    const sequence = readValue(requestRecord, 'disbursementSequence', 'DisbursementSequence', 'sequence', 'Sequence');
    if (currentAmount == null || currentAmount <= 0 || !currentDate || sequence == null || String(sequence).trim() === '') {
      throw new Error('Save the current disbursement amount, date and sequence before submission.');
    }

    const sanctionedAmount = readValue(
      approvedLoanBasic,
      'loanAmount',
      'LoanAmount',
      'sanctionedLoanAmount',
      'SanctionedLoanAmount',
    ) ?? readValue(application, 'sanctionedLoanAmount', 'sanctionedAmount');
    const previouslyDisbursed = readValue(
      approvedLoanBasic,
      'totalDisbursements',
      'TotalDisbursements',
      'totalDisbursed',
      'TotalDisbursed',
    );
    const approvedRemaining = readValue(
      approvedLoanBasic,
      'remainingDisbursementAmount',
      'RemainingDisbursementAmount',
    );
    const proposedTotalValue = readValue(
      requestRecord,
      'proposedTotalDisbursements',
      'ProposedTotalDisbursements',
    ) ?? loanBasicFields.proposedTotal;
    const proposedRemainingValue = readValue(
      requestRecord,
      'proposedRemainingDisbursementAmount',
      'ProposedRemainingDisbursementAmount',
    ) ?? loanBasicFields.proposedRemaining;
    const proposedTotal = proposedTotalValue ?? (
      toAmountNumber(previouslyDisbursed) == null ? null : toAmountNumber(previouslyDisbursed) + currentAmount
    );
    const proposedRemaining = proposedRemainingValue ?? (
      toAmountNumber(approvedRemaining) == null ? null : Math.max(0, toAmountNumber(approvedRemaining) - currentAmount)
    );
    if (toAmountNumber(sanctionedAmount) == null
      || toAmountNumber(previouslyDisbursed) == null
      || toAmountNumber(approvedRemaining) == null
      || toAmountNumber(proposedTotal) == null
      || toAmountNumber(proposedRemaining) == null) {
      throw new Error('The approved Loan Basic disbursement totals are incomplete.');
    }

    const grossDisbursement = readValue(feesResponse, 'trancheGrossDisbursementAmount', 'TrancheGrossDisbursementAmount');
    const feeDeduction = readValue(feesResponse, 'trancheFeeDeduction', 'TrancheFeeDeduction');
    const netDisbursement = readValue(feesResponse, 'trancheNetDisbursementAmount', 'TrancheNetDisbursementAmount');
    if (grossDisbursement == null || feeDeduction == null || netDisbursement == null
      || !amountsEqual(grossDisbursement, currentAmount)
      || !amountsEqual(feeDeduction, 0)
      || !amountsEqual(netDisbursement, grossDisbursement)) {
      throw new Error('Current fee deduction must be zero and current net disbursement must equal gross disbursement.');
    }

    const interestRate = mappedPreview.summary.interestRatePercent ?? loanBasicFields.interestRate;
    const installmentAmount = mappedPreview.summary.installmentAmount;
    if (interestRate == null || toAmountNumber(installmentAmount) == null) {
      throw new Error('The stored request preview summary is incomplete. Return to Repayment Schedule and click Build.');
    }
    const requestCustomerName = readValue(requestRecord, 'fullName', 'FullName', 'customerName', 'CustomerName') || application?.fullName;
    const requestLoanAccount = readValue(requestRecord, 'loanAccountNumber', 'LoanAccountNumber') || application?.loanAccountNumber;
    if (!String(requestCustomerName || '').trim() || !String(requestLoanAccount || '').trim()) {
      throw new Error('Customer name and loan account details are required before submission.');
    }
    const fingerprint = JSON.stringify([
      String(furtherDisbursementRequestId),
      String(requestStatus),
      String(currentAmount),
      currentDate,
      String(sequence),
      String(proposedTotal),
      String(proposedRemaining),
      String(feeDeduction),
      String(netDisbursement),
      String(interestRate),
      String(installmentAmount),
      String(previewFreshness.sourceScheduleId),
      String(previewFreshness.sourceScheduleVersion),
    ]);

    return {
      requestId: Number(furtherDisbursementRequestId),
      agentCustomerId: Number(agentCustomerId),
      applicationProductDetailsId: Number(resolvedApplicationProductDetailsId),
      disbursementAmount: currentAmount,
      disbursementDate: currentDate,
      fingerprint,
      summary: {
        customerName: requestCustomerName,
        loanAccountNumber: requestLoanAccount,
        sanctionedAmount,
        sequence,
        previouslyDisbursed,
        currentAmount,
        currentDate,
        proposedTotal,
        proposedRemaining,
        feeDeduction,
        netDisbursement,
        interestRate,
        installmentAmount,
        installmentLabel: resolveInstallmentLabel(approvedLoanBasic, frequencyOptions),
      },
    };
  };

  const openSubmitConfirmation = async () => {
    if (!requestMode) {
      if (isFinalOperationsStatus(
        readValue(application, 'operationsStatus', 'OperationsStatus')
          || readValue(workflow, 'operationsStatus', 'OperationsStatus'),
      )) {
        setSubmitState({ status: 'idle', error: '' });
        setSubmissionValidationError(null);
        setSubmitModalOpen(true);
        return;
      }
      if (submitValidationInFlightRef.current || submitInFlightRef.current) return;
      submitValidationInFlightRef.current = true;
      setSubmitState({ status: 'loading', error: '' });
      setSubmissionValidationError(null);
      try {
        const validation = await validateInitialSubmissionReadiness({
          agentCustomerId,
          applicationProductDetailsId: resolvedApplicationProductDetailsId,
        });
        if (!validation.ok) {
          setSubmitModalOpen(false);
          setSubmissionValidationError({ title: validation.title, message: validation.message });
          return;
        }
      } catch {
        setSubmitModalOpen(false);
        setSubmissionValidationError({
          title: 'Unable to Validate Application',
          message: 'The latest application details could not be verified. Please try again.',
        });
        return;
      } finally {
        submitValidationInFlightRef.current = false;
        setSubmitState((current) => current.status === 'loading' ? { status: 'idle', error: '' } : current);
      }
      setSubmitState({ status: 'idle', error: '' });
      setSubmitModalOpen(true);
      return;
    }
    if (submitInFlightRef.current || submitDetailsState.status === 'loading') return;
    setSubmitState({ status: 'idle', error: '' });
    setSubmitDetailsState({ status: 'loading', data: null, error: '' });
    try {
      const details = await loadFurtherDisbursementSubmissionDetails();
      setSubmitDetailsState({ status: 'ready', data: details, error: '' });
      setSubmitModalOpen(true);
    } catch (error) {
      const message = getChequeApiErrorMessage(error, 'Unable to load the further disbursement submission details.');
      setSubmitDetailsState({ status: 'error', data: null, error: message });
      setSubmitState({ status: 'error', error: message });
      toast.error(message);
    }
  };

  const submitToChecker = async () => {
    if (requestMode && furtherDisbursementRequestId) {
      if (submitInFlightRef.current) return;
      submitInFlightRef.current = true;
      setSubmitState({ status: 'loading', error: '' });
      try {
        const refreshedDetails = await loadFurtherDisbursementSubmissionDetails();
        if (!submitDetailsState.data || submitDetailsState.data.fingerprint !== refreshedDetails.fingerprint) {
          setSubmitDetailsState({ status: 'ready', data: refreshedDetails, error: '' });
          throw new Error('Submission values changed. Review the refreshed request details and confirm again.');
        }
        const response = await operationsFurtherDisbursementService.submitFurtherDisbursement({
          operationsFurtherDisbursementRequestId: refreshedDetails.requestId,
          agentCustomerId: refreshedDetails.agentCustomerId,
          applicationProductDetailsId: refreshedDetails.applicationProductDetailsId,
          disbursementAmount: refreshedDetails.disbursementAmount,
          disbursementDate: refreshedDetails.disbursementDate,
          remarks: submitRemarks.trim(),
          exceptionOverride: false,
          exceptionReason: null,
          createdBy: operationsUserId,
        });
        const responseRecord = getRequestRecord(response);
        const responseId = readValue(responseRecord, 'operationsFurtherDisbursementRequestId', 'OperationsFurtherDisbursementRequestId', 'requestId', 'RequestId', 'id', 'Id');
        const responseStatus = String(readValue(responseRecord, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
        if ((responseId != null && String(responseId) !== String(refreshedDetails.requestId)) || (responseStatus && responseStatus !== 'SUBMITTED')) {
          throw new Error('The submission response did not confirm the selected request.');
        }

        let refreshedResponse;
        try {
          refreshedResponse = await operationsFurtherDisbursementService.getRequestById(refreshedDetails.requestId);
        } catch {
          throw new Error('Submission succeeded, but confirmation is unavailable. Refresh status before retrying.');
        }
        const refreshedRequest = getRequestRecord(refreshedResponse);
        if (!refreshedRequest) throw new Error('Submission succeeded, but confirmation is unavailable. Refresh status before retrying.');
        const refreshedId = readValue(refreshedRequest, 'operationsFurtherDisbursementRequestId', 'OperationsFurtherDisbursementRequestId', 'requestId', 'RequestId', 'id', 'Id');
        const refreshedCustomer = readValue(refreshedRequest, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
        const refreshedProduct = readValue(refreshedRequest, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
        const refreshedStatus = String(readValue(refreshedRequest, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
        const refreshedMakerPermission = readValue(refreshedRequest, 'makerCanEditRequest', 'MakerCanEditRequest');
        if ((refreshedId != null && String(refreshedId) !== String(refreshedDetails.requestId))
          || (refreshedCustomer != null && String(refreshedCustomer) !== String(refreshedDetails.agentCustomerId))
          || (refreshedProduct != null && String(refreshedProduct) !== String(refreshedDetails.applicationProductDetailsId))
          || refreshedStatus !== 'SUBMITTED'
          || ['true', '1', 'yes'].includes(String(refreshedMakerPermission).trim().toLowerCase())) {
          throw new Error('The authoritative request refresh did not confirm SUBMITTED status and Maker lock.');
        }
        const contextRefreshed = await refreshWorkflow();
        if (!contextRefreshed) throw new Error('Submission succeeded, but confirmation is unavailable. Refresh status before retrying.');
        const contextStatus = String(readValue(contextRefreshed, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
        if (contextStatus !== 'SUBMITTED' || contextRefreshed.makerCanEditRequest === true) {
          throw new Error('The refreshed request did not confirm SUBMITTED status and Maker lock.');
        }
        const originalWorkflowAfterSubmit = extractWorkflowStatus(await operationsWorkflowService.getByCustomer(refreshedDetails.agentCustomerId));
        const originalStatusAfterSubmit = String(
          originalWorkflowAfterSubmit.operationsStatus
            || originalWorkflowAfterSubmit.workflowStatusCode
            || originalWorkflowAfterSubmit.legacyStatus
            || '',
        ).trim().toUpperCase();
        if (!isFinalOperationsStatus(originalStatusAfterSubmit)) {
          throw new Error('The original loan workflow changed unexpectedly; submission was not confirmed.');
        }
        await refreshQueue({ queueScope: 'submitted', force: true });
        setSubmitState({ status: 'success', error: '' });
        setSubmitModalOpen(false);
        toast.success('Further disbursement request submitted to Checker.');
        navigate(ROUTES.MAKER_SUBMITTED_TO_CHECKER);
      } catch (error) {
        const message = getChequeApiErrorMessage(error, 'Unable to submit the further disbursement request.');
        setSubmitState({ status: 'error', error: message });
        toast.error(message);
      } finally {
        submitInFlightRef.current = false;
      }
      return;
    }
    if (!makerCanEdit || workflowStatus !== 'ready') {
      toast.error('Workflow state is not verified for Maker submission.');
      return;
    }
    if (!agentCustomerId || !resolvedApplicationProductDetailsId) {
      toast.error('Application context is incomplete.');
      return;
    }
    if (
      String(workflow?.agentCustomerId ?? '') !== String(agentCustomerId)
      || String(workflow?.applicationProductDetailsId ?? '') !== String(resolvedApplicationProductDetailsId)
    ) {
      toast.error('Workflow scope does not match the selected application. Refresh before submitting.');
      return;
    }
    if (isReturnedToMaker && String(workflow?.operationsStatus || '').toUpperCase() !== 'RETURNED_TO_MAKER') {
      toast.error('Resubmission is allowed only for applications returned to Maker.');
      return;
    }
    if (hasUnsavedChanges) {
      toast.error('Save Cheque Details before submitting to Checker.');
      return;
    }
    if (submitState.status === 'loading') return;

    if (submitInFlightRef.current) return;
    submitInFlightRef.current = true;
    setSubmitState({ status: 'loading', error: '' });
    try {
      if (!isFinalOperationsStatus(
        readValue(application, 'operationsStatus', 'OperationsStatus')
          || readValue(workflow, 'operationsStatus', 'OperationsStatus'),
      )) {
        const validation = await validateInitialSubmissionReadiness({
          agentCustomerId,
          applicationProductDetailsId: resolvedApplicationProductDetailsId,
        });
        if (!validation.ok) {
          setSubmitModalOpen(false);
          setSubmitValidationError({ title: validation.title, message: validation.message });
          setSubmitState({ status: 'idle', error: '' });
          return;
        }
      }
      const payload = {
        agentCustomerId,
        applicationProductDetailsId: resolvedApplicationProductDetailsId,
        ...(submitRemarks.trim() ? { remarks: submitRemarks.trim() } : {}),
      };
      const response = isReturnedToMaker
        ? await operationsWorkflowService.resubmit(payload)
        : await operationsWorkflowService.submit(payload);
      const refreshed = await refreshWorkflow();
      const expectedStatus = isReturnedToMaker ? 'RESUBMITTED_TO_CHECKER' : 'SUBMITTED_TO_CHECKER';
      const responseWorkflow = response?.workflow || response?.Workflow || response;
      const refreshedWorkflow = refreshed?.workflow || refreshed?.Workflow || refreshed;
      const confirmedStatus = String(
        readValue(refreshedWorkflow, 'operationsStatus', 'OperationsStatus')
          || readValue(responseWorkflow, 'operationsStatus', 'OperationsStatus')
          || '',
      ).toUpperCase();
      if (confirmedStatus !== expectedStatus) {
        throw new Error(`The backend did not confirm ${expectedStatus}.`);
      }
      await refreshQueue({ queueScope: isReturnedToMaker ? 'returned' : 'pending', force: true });
      await refreshQueue({ queueScope: 'submitted', force: true });
      setSubmitState({ status: 'success', error: '' });
      setSubmitModalOpen(false);
      toast.success(isReturnedToMaker
        ? 'Application resubmitted to Checker. Maker editing is now locked.'
        : 'Application submitted to Checker. Maker editing is now locked.');
      navigate(ROUTES.MAKER_PENDING_APPLICATIONS);
    } catch (error) {
      const validationError = getSubmissionValidationError(error);
      if (validationError) {
        setSubmitModalOpen(false);
        setSubmissionValidationError(validationError);
        setSubmitState({ status: 'idle', error: '' });
        return;
      }
      const message = getWorkflowApiErrorMessage(error, 'Unable to submit the application to Checker.');
      setSubmitState({ status: 'error', error: message });
      toast.error(message);
    } finally {
      submitInFlightRef.current = false;
    }
  };

  const loadFurtherDisbursementApprovalDetails = async () => {
    if (!requestMode || !furtherDisbursementRequestId) {
      throw new Error('A valid further disbursement request is required before approval.');
    }
    if (!agentCustomerId || !resolvedApplicationProductDetailsId) {
      throw new Error('Application context is incomplete.');
    }

    const [requestResponse, requestLoanBasicResponse, feesResponse, previewResponse, approvedLoanBasic, approvedScheduleResponse, originalWorkflowResponse, frequencyOptions, eligibility] = await Promise.all([
      operationsFurtherDisbursementService.getRequestById(furtherDisbursementRequestId),
      operationsFurtherDisbursementService.getRequestLoanBasic(furtherDisbursementRequestId),
      operationsFurtherDisbursementService.getRequestFees(furtherDisbursementRequestId),
      operationsFurtherDisbursementService.getRequestPreview(furtherDisbursementRequestId),
      operationsLoanBasicDetailsService.getByCustomer(agentCustomerId, resolvedApplicationProductDetailsId),
      operationsRepaymentScheduleService.getByCustomer(agentCustomerId, resolvedApplicationProductDetailsId),
      operationsWorkflowService.getByCustomer(agentCustomerId),
      mastersLookupService.getFrequencies(),
      loadFurtherDisbursementEligibility(agentCustomerId, resolvedApplicationProductDetailsId),
    ]);

    const requestRecord = getRequestRecord(requestResponse);
    if (!requestRecord) throw new Error('The current further disbursement request could not be verified.');
    const returnedRequestId = readValue(
      requestRecord,
      'operationsFurtherDisbursementRequestId',
      'OperationsFurtherDisbursementRequestId',
      'requestId',
      'RequestId',
      'id',
      'Id',
    );
    const returnedCustomerId = readValue(requestRecord, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
    const returnedProductId = readValue(requestRecord, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    if (returnedRequestId == null
      || String(returnedRequestId) !== String(furtherDisbursementRequestId)
      || returnedCustomerId == null
      || String(returnedCustomerId) !== String(agentCustomerId)
      || returnedProductId == null
      || String(returnedProductId) !== String(resolvedApplicationProductDetailsId)) {
      throw new Error('The request identity does not match the selected customer and product. Refresh before approving.');
    }

    const requestStatus = String(readValue(requestRecord, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
    if (requestStatus !== 'CHECKER_IN_PROGRESS') {
      throw new Error('Approval requires the selected request to be CHECKER_IN_PROGRESS. Refresh and retry.');
    }
    if (readValue(requestRecord, 'checkerCanEditRequest', 'CheckerCanEditRequest') !== true
      || !isAssignedChecker(requestRecord, checkerIdentityValues)) {
      throw new Error('Approval requires the selected request to be assigned to the current Checker. Refresh and retry.');
    }

    const originalWorkflowStatus = extractWorkflowStatus(originalWorkflowResponse);
    const originalStatus = String(
      originalWorkflowStatus.operationsStatus
        || originalWorkflowStatus.workflowStatusCode
        || originalWorkflowStatus.legacyStatus
        || '',
    ).trim().toUpperCase();
    if (!isFinalOperationsStatus(originalStatus)) {
      throw new Error('The original loan must remain in the final Operations stage before further disbursement approval.');
    }
    if (!eligibility) throw new Error('Further Disbursement eligibility is unavailable. Refresh before approving.');

    const validatedPreview = validateFurtherDisbursementPreview(previewResponse, {
      agentCustomerId,
      applicationProductDetailsId: resolvedApplicationProductDetailsId,
      requestId: furtherDisbursementRequestId,
    });
    if (!validatedPreview.valid) throw new Error(validatedPreview.error);
    const mappedPreview = mapFurtherDisbursementPreview(validatedPreview.value);
    const approvedSchedule = getScheduleRecord(approvedScheduleResponse);
    const approvedBasicRecord = firstRecord(approvedLoanBasic) || approvedLoanBasic;
    const approvedBasis = approvedBasicRecord || approvedSchedule
      ? buildCanonicalScheduleBasisRecord({ ...(approvedBasicRecord || {}), ...(approvedSchedule || {}) }, [])
      : null;
    const previewFreshness = getFurtherDisbursementPreviewFreshness({
      request: mappedPreview.request,
      preview: mappedPreview.preview,
      requestId: furtherDisbursementRequestId,
      agentCustomerId,
      applicationProductDetailsId: resolvedApplicationProductDetailsId,
      approvedBasis,
    });
    if (previewFreshness.status !== 'fresh') {
      throw new Error(`${previewFreshness.message || 'The stored request preview is not current.'} Return to Repayment Schedule and click Build before approving.`);
    }
    if (!Array.isArray(mappedPreview.combinedDetails) || mappedPreview.combinedDetails.length === 0) {
      throw new Error('The stored request preview has no combined installment details. Return to Repayment Schedule and click Build.');
    }

    const hasFeeDraft = feesResponse && typeof feesResponse === 'object'
      && (Object.prototype.hasOwnProperty.call(feesResponse, 'draft') || Object.prototype.hasOwnProperty.call(feesResponse, 'Draft'));
    if (!hasFeeDraft) throw new Error('The request fee draft could not be verified.');
    const feePolicy = readValue(feesResponse, 'feesCollectedOnFirstDisbursementOnly', 'FeesCollectedOnFirstDisbursementOnly');
    const additionalFeesNotAllowed = readValue(feesResponse, 'additionalFeesNotAllowed', 'AdditionalFeesNotAllowed');
    if (feePolicy !== true || additionalFeesNotAllowed !== true) {
      throw new Error('The further disbursement fee policy could not be confirmed.');
    }
    const feeDraft = feesResponse.draft ?? feesResponse.Draft;
    const feeDraftLines = feeDraft == null ? [] : getCollection(feeDraft, ['lines', 'Lines']);
    if (feeDraft != null && !Array.isArray(feeDraft.lines ?? feeDraft.Lines)) {
      throw new Error('The request fee draft lines could not be verified.');
    }
    if (feeDraftLines.length > 0) throw new Error('Additional fee draft lines must be removed before approval.');

    const loanBasicFields = getRequestLoanBasicFields(requestLoanBasicResponse);
    const currentAmountValue = readValue(
      requestRecord,
      'disbursementAmount',
      'DisbursementAmount',
      'furtherDisbursementAmount',
      'FurtherDisbursementAmount',
      'currentDisbursementAmount',
      'CurrentDisbursementAmount',
    ) ?? loanBasicFields.amount;
    const currentDateValue = readValue(
      requestRecord,
      'disbursementDate',
      'DisbursementDate',
      'furtherDisbursementDate',
      'FurtherDisbursementDate',
      'currentDisbursementDate',
      'CurrentDisbursementDate',
    ) ?? loanBasicFields.date;
    const currentAmount = toAmountNumber(currentAmountValue);
    const currentDate = formatDateInput(currentDateValue);
    const sequence = readValue(requestRecord, 'disbursementSequence', 'DisbursementSequence', 'sequence', 'Sequence');
    if (currentAmount == null || currentAmount <= 0 || !currentDate || sequence == null || String(sequence).trim() === '') {
      throw new Error('The current disbursement amount, date and sequence are incomplete.');
    }

    const sanctionedAmount = readValue(
      approvedBasicRecord,
      'loanAmount',
      'LoanAmount',
      'sanctionedLoanAmount',
      'SanctionedLoanAmount',
    ) ?? readValue(application, 'sanctionedLoanAmount', 'sanctionedAmount');
    const previouslyDisbursed = readValue(
      approvedBasicRecord,
      'totalDisbursements',
      'TotalDisbursements',
      'totalDisbursed',
      'TotalDisbursed',
      'totalDisbursedAmount',
      'TotalDisbursedAmount',
    );
    const approvedRemaining = readValue(
      approvedBasicRecord,
      'remainingDisbursementAmount',
      'RemainingDisbursementAmount',
    );
    const proposedTotalValue = readValue(
      requestRecord,
      'proposedTotalDisbursements',
      'ProposedTotalDisbursements',
    ) ?? loanBasicFields.proposedTotal;
    const proposedRemainingValue = readValue(
      requestRecord,
      'proposedRemainingDisbursementAmount',
      'ProposedRemainingDisbursementAmount',
    ) ?? loanBasicFields.proposedRemaining;
    const proposedTotal = proposedTotalValue ?? (
      toAmountNumber(previouslyDisbursed) == null ? null : toAmountNumber(previouslyDisbursed) + currentAmount
    );
    const proposedRemaining = proposedRemainingValue ?? (
      toAmountNumber(approvedRemaining) == null ? null : Math.max(0, toAmountNumber(approvedRemaining) - currentAmount)
    );
    if (toAmountNumber(sanctionedAmount) == null
      || toAmountNumber(previouslyDisbursed) == null
      || toAmountNumber(approvedRemaining) == null
      || toAmountNumber(proposedTotal) == null
      || toAmountNumber(proposedRemaining) == null) {
      throw new Error('The approved Loan Basic disbursement totals are incomplete.');
    }

    const grossDisbursement = readValue(feesResponse, 'trancheGrossDisbursementAmount', 'TrancheGrossDisbursementAmount');
    const feeDeduction = readValue(feesResponse, 'trancheFeeDeduction', 'TrancheFeeDeduction', 'currentFeeDeduction', 'CurrentFeeDeduction');
    const netDisbursement = readValue(feesResponse, 'trancheNetDisbursementAmount', 'TrancheNetDisbursementAmount', 'currentNetDisbursement', 'CurrentNetDisbursement');
    if (grossDisbursement == null || feeDeduction == null || netDisbursement == null
      || !amountsEqual(grossDisbursement, currentAmount)
      || !amountsEqual(feeDeduction, 0)
      || !amountsEqual(netDisbursement, grossDisbursement)) {
      throw new Error('Current fee deduction must be zero and current net disbursement must equal gross disbursement.');
    }

    const installmentAmount = mappedPreview.summary.installmentAmount;
    if (toAmountNumber(installmentAmount) == null) {
      throw new Error('The stored request preview installment amount is incomplete. Return to Repayment Schedule and click Build.');
    }
    const requestLoanBasicRecord = firstRecord(requestLoanBasicResponse) || requestLoanBasicResponse;
    const requestCustomerName = readValue(requestRecord, 'fullName', 'FullName', 'customerName', 'CustomerName') || application?.fullName;
    const customerCode =
      readValue(application, 'customerCode', 'CustomerCode')
      || readValue(requestRecord, 'customerCode', 'CustomerCode');
    const applicationNumber = resolveApplicationReference(requestRecord, applicationProductDetails, application);
    const loanAccountNumber = readValue(requestRecord, 'loanAccountNumber', 'LoanAccountNumber')
      || readValue(application, 'loanAccountNumber', 'LoanAccountNumber')
      || readValue(approvedBasicRecord, 'loanAccountNumber', 'LoanAccountNumber');
    const loanProduct = readValue(
      requestRecord,
      'loanProductName',
      'LoanProductName',
      'productName',
      'ProductName',
    ) || readValue(application, 'loanProductName', 'LoanProductName', 'productName', 'ProductName')
      || readValue(approvedBasicRecord, 'loanProductName', 'LoanProductName', 'productName', 'ProductName');
    if (!String(requestCustomerName || '').trim() || !String(loanAccountNumber || '').trim()) {
      throw new Error('Customer name and loan account details are required before approval.');
    }

    const fingerprint = JSON.stringify([
      String(furtherDisbursementRequestId),
      String(requestStatus),
      String(currentAmount),
      currentDate,
      String(sequence),
      String(feeDeduction),
      String(netDisbursement),
      String(proposedTotal),
      String(proposedRemaining),
      String(installmentAmount),
      String(mappedPreview.summary.sourceScheduleId),
      String(mappedPreview.summary.sourceScheduleVersion),
      String(mappedPreview.summary.maturityDate),
      String(mappedPreview.combinedDetails.length),
    ]);

    return {
      requestId: Number(furtherDisbursementRequestId),
      agentCustomerId: Number(agentCustomerId),
      applicationProductDetailsId: Number(resolvedApplicationProductDetailsId),
      fingerprint,
      summary: {
        customerName: requestCustomerName,
        customerId: agentCustomerId,
        customerCode,
        applicationNumber,
        loanAccountNumber,
        loanProduct,
        sequence,
        currentDate,
        sanctionedAmount,
        previouslyDisbursed,
        currentAmount,
        feeDeduction,
        netDisbursement,
        proposedTotal,
        proposedRemaining,
        installmentAmount,
        installmentLabel: resolveInstallmentLabel({ ...(approvedBasicRecord || {}), ...(requestLoanBasicRecord || {}) }, frequencyOptions),
      },
    };
  };

  const handleOpenApproval = async () => {
    if (!canApprove) {
      toast.error('Approval is available only to the assigned Checker after all changes are saved.');
      return;
    }
    setApprovalState({ status: 'idle', error: '' });
    setApprovalRemarks('');
    if (!requestMode) {
      setApprovalModalOpen(true);
      return;
    }
    if (approvalInFlightRef.current || approvalDetailsState.status === 'loading') return;
    setApprovalDetailsState({ status: 'loading', data: null, error: '' });
    try {
      const details = await loadFurtherDisbursementApprovalDetails();
      setApprovalDetailsState({ status: 'ready', data: details, error: '' });
      setApprovalModalOpen(true);
    } catch (error) {
      const message = getChequeApiErrorMessage(error, 'Unable to load the further disbursement approval details.');
      setApprovalDetailsState({ status: 'error', data: null, error: message });
      setApprovalState({ status: 'error', error: message });
      toast.error(message);
    }
  };

  const approveApplication = async () => {
    if (approvalInFlightRef.current || approvalState.status === 'loading') return;
    if (approvalRemarks.trim().length < 3) {
      setApprovalState({ status: 'error', error: 'Approval remarks must contain at least 3 characters.' });
      return;
    }
    if (!canApprove) {
      setApprovalState({ status: 'error', error: 'Approval is not available for the current workflow state.' });
      return;
    }

    approvalInFlightRef.current = true;
    setApprovalState({ status: 'loading', error: '' });
    let backendConfirmed = false;

    try {
      if (requestMode && furtherDisbursementRequestId) {
        const refreshedDetails = await loadFurtherDisbursementApprovalDetails();
        if (!approvalDetailsState.data || approvalDetailsState.data.fingerprint !== refreshedDetails.fingerprint) {
          setApprovalDetailsState({ status: 'ready', data: refreshedDetails, error: '' });
          throw new Error('Approval values or the stored preview changed. Review the refreshed summary and confirm again.');
        }
        await operationsFurtherDisbursementService.reviewRequest({
          operationsFurtherDisbursementRequestId: Number(furtherDisbursementRequestId),
          approve: true,
          reviewRemarks: approvalRemarks.trim(),
          reviewedBy: operationsUserId,
        });
        const refreshedResponse = await operationsFurtherDisbursementService.getRequestById(furtherDisbursementRequestId);
        const refreshedRequest = getRequestRecord(refreshedResponse);
        const refreshedId = readValue(refreshedRequest, 'operationsFurtherDisbursementRequestId', 'OperationsFurtherDisbursementRequestId', 'requestId', 'RequestId', 'id', 'Id');
        const refreshedStatus = String(readValue(refreshedRequest, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
        if (refreshedId == null || String(refreshedId) !== String(furtherDisbursementRequestId) || refreshedStatus !== 'APPROVED') {
          throw new Error('Approval succeeded, but the authoritative request refresh did not confirm APPROVED status. Refresh status before retrying.');
        }
        const approvedResultScheduleId = readValue(refreshedRequest, 'resultScheduleId', 'ResultScheduleId');
        const approvedScheduleAfter = getScheduleRecord(
          await operationsRepaymentScheduleService.getByCustomer(agentCustomerId, resolvedApplicationProductDetailsId),
        );
        if (approvedResultScheduleId == null && !approvedScheduleAfter) {
          throw new Error('Approval succeeded, but the approved repayment schedule is unavailable. Refresh status before retrying.');
        }
        const originalWorkflowAfterApproval = extractWorkflowStatus(
          await operationsWorkflowService.getByCustomer(agentCustomerId),
        );
        const originalStatusAfterApproval = String(
          originalWorkflowAfterApproval.operationsStatus
            || originalWorkflowAfterApproval.workflowStatusCode
            || originalWorkflowAfterApproval.legacyStatus
            || '',
        ).trim().toUpperCase();
        if (!isFinalOperationsStatus(originalStatusAfterApproval)) {
          throw new Error('Approval succeeded, but the original loan workflow changed unexpectedly. Refresh status before retrying.');
        }
        const refreshedContext = await refreshWorkflow();
        const refreshedContextStatus = String(readValue(refreshedContext, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
        if (refreshedContextStatus !== 'APPROVED') {
          throw new Error('Approval succeeded, but the request context refresh did not confirm APPROVED status. Refresh status before retrying.');
        }
        await refreshCheckerQueue({ force: true });
        setApprovalState({ status: 'success', error: '' });
        setApprovalModalOpen(false);
        toast.success('Further disbursement request approved.');
        navigate(ROUTES.CHECKER_APPROVED_APPLICATIONS);
        return;
      }
      const currentWorkflow = await refreshWorkflow();
      const currentStatus = extractWorkflowStatus(currentWorkflow || {});
      if (
        currentStatus.workflowStatusCode !== 'CHECKER_IN_PROGRESS'
        || currentStatus.operationsStatus !== 'CHECKER_IN_PROGRESS'
        || !isAssignedChecker(currentWorkflow, checkerIdentityValues)
      ) {
        throw new Error('Approval requires an assigned Checker application in CHECKER_IN_PROGRESS. Refresh and retry.');
      }

      const readiness = await validateApprovalReadiness(currentWorkflow);
      if (!readiness.ok) throw new Error(readiness.message);
      if (readiness.basic) setSavedLoanBasic(readiness.basic);

      const response = await operationsWorkflowService.approve({
        agentCustomerId,
        applicationProductDetailsId: resolvedApplicationProductDetailsId,
        remarks: approvalRemarks.trim(),
        activateLoan: true,
      });
      const responseWorkflow = extractWorkflowStatus(response || {});
      if (
        !isFinalOperationsStatus(responseWorkflow.workflowStatusCode)
        || !isFinalOperationsStatus(responseWorkflow.operationsStatus)
      ) {
        throw new Error('The backend did not confirm a final Operations status. Refresh the workflow before retrying.');
      }
      backendConfirmed = true;

      const refreshedWorkflow = await refreshWorkflow();
      const confirmedWorkflow = extractWorkflowStatus(refreshedWorkflow || {});
      if (
        !isFinalOperationsStatus(confirmedWorkflow.workflowStatusCode)
        || !isFinalOperationsStatus(confirmedWorkflow.operationsStatus)
      ) {
        throw new Error('Approval was accepted, but the refreshed workflow did not confirm a final Operations status.');
      }

      let queueRefreshError = null;
      try {
        await refreshCheckerQueue({ force: true });
      } catch (error) {
        queueRefreshError = error;
      }

      setApprovalState({ status: 'success', error: '' });
      setApprovalModalOpen(false);
      toast.success('Application approved and loan activated successfully.');
      const fundReleaseNote = readValue(
        response,
        'fundReleaseNote',
        'FundReleaseNote',
      ) ?? readValue(response?.workflow || response?.Workflow, 'fundReleaseNote', 'FundReleaseNote');
      if (fundReleaseNote) toast(String(fundReleaseNote));
      if (queueRefreshError) toast('Approval confirmed. Approved Applications could not refresh; use Refresh to reload.');
      navigate(ROUTES.CHECKER_APPROVED_APPLICATIONS);
    } catch (error) {
      if (backendConfirmed) {
        setApprovalState({ status: 'success', error: '' });
        setApprovalModalOpen(false);
        toast.success('Application approved and loan activated successfully.');
        toast('Approval was confirmed, but the latest workflow refresh was incomplete. Refresh Approved Applications.');
        navigate(ROUTES.CHECKER_APPROVED_APPLICATIONS);
      } else if (error?.response?.status === 409) {
        const latest = await refreshWorkflow();
        const latestStatus = extractWorkflowStatus(latest || {});
        if (isFinalOperationsStatus(latestStatus.workflowStatusCode)
          || isFinalOperationsStatus(latestStatus.operationsStatus)) {
          try { await refreshCheckerQueue({ force: true }); } catch { /* the authoritative workflow is already confirmed */ }
          setApprovalModalOpen(false);
          toast('This application is already activated.');
          navigate(ROUTES.CHECKER_APPROVED_APPLICATIONS);
        } else {
          setApprovalState({ status: 'error', error: getWorkflowApiErrorMessage(error, 'The application changed state. Refresh before retrying.') });
        }
      } else {
        setApprovalState({ status: 'error', error: getWorkflowApiErrorMessage(error, 'Unable to approve the application.') });
      }
    } finally {
      approvalInFlightRef.current = false;
      setApprovalState((current) => current.status === 'loading' ? { status: 'idle', error: current.error } : current);
    }
  };

  const previewRecord = preview ? cheques.find((record) => record.frontendId === preview.chequeId) : null;
  const previewIsPdf = previewFile?.type === 'application/pdf' || previewFile?.name?.toLowerCase().endsWith('.pdf');
  const previewIsImage = previewFile?.type?.startsWith('image/');
  const deleteRecord = cheques.find((record) => record.frontendId === deleteFrontendId);
  const controlsDisabled = loadState.status !== 'ready' || saving || deleting || !canEditCheque || workflowStatus !== 'ready';
  const requestSubmitSummary = submitDetailsState.data?.summary || {};

  return (
    <OperationsLayout title="Cheque Details" subtitle="Operations Maker workflow">
      <div className="operations-cheque-page">
        <OperationsWorkflowSteps
          activeStepId="cheque-details"
          applicationId={applicationId}
          roleCode={roleCode}
          completedStepIds={cheques.some((record) => record.operationsChequeDetailsId != null) ? ['cheque-details'] : []}
          skippedStepIds={workflow?.mandateRequired === false && workflow?.mandateSkipped === true ? ['mandate-details'] : []}
          onReturnStateChange={setReturnInProgress}
        />

        {loadState.status === 'error' && (
          <div className="operations-cheque-panel">
            <p className="operations-cheque-error">{loadState.error}</p>
          </div>
        )}

        <section className="operations-cheque-panel" aria-labelledby="operations-cheque-generation-title">
          <SectionHeading
            id="operations-cheque-generation-title"
            title="Cheque Generation"
          />
          <form className="operations-cheque-generation-form" onSubmit={handleGenerate} noValidate>
            <DynamicSelect
              label="Type of Cheque"
              value={form.chequeTypeId}
              options={chequeTypeOptions}
              onChange={(value) => updateFormField('chequeTypeId', value)}
              disabled={controlsDisabled}
            />
            <label className="operations-cheque-field">
              <span className="operations-cheque-label">MICR</span>
              <input
                className="operations-cheque-control"
                type="text"
                value={form.micr}
                onChange={(event) => updateFormField('micr', event.target.value)}
                disabled={controlsDisabled}
              />
            </label>
            <label className="operations-cheque-field">
              <span className="operations-cheque-label">Branch</span>
              <input
                className="operations-cheque-control"
                type="text"
                value={branchToString(form.branch)}
                onChange={(event) => updateFormField('branch', event.target.value)}
                placeholder="Enter branch"
                disabled={controlsDisabled}
              />
            </label>
            <label className="operations-cheque-field">
              <span className="operations-cheque-label">City</span>
              <input
                className="operations-cheque-control"
                type="text"
                value={form.city}
                onChange={(event) => updateFormField('city', event.target.value)}
                placeholder="Enter city"
                disabled={controlsDisabled}
              />
            </label>
            <DynamicSelect
              label="Account Type"
              value={form.accountTypeId}
              options={accountTypeOptions}
              onChange={(value) => updateFormField('accountTypeId', value)}
              disabled={controlsDisabled}
            />
            <label className="operations-cheque-field">
              <span className="operations-cheque-label">IFSC</span>
              <input
                className="operations-cheque-control"
                type="text"
                value={form.ifsc}
                onChange={(event) => updateFormField('ifsc', event.target.value)}
                disabled={controlsDisabled}
              />
            </label>
            <DynamicSelect
              label="Status"
              value={form.chequeStatusId}
              options={chequeStatusOptions}
              onChange={(value) => updateFormField('chequeStatusId', value)}
              disabled={controlsDisabled}
            />
            <label className="operations-cheque-field">
              <span className="operations-cheque-label">Cheque Serial No.<span className="operations-cheque-required">*</span></span>
              <input
                className="operations-cheque-control"
                type="text"
                value={form.serialNumber}
                onChange={(event) => updateFormField('serialNumber', event.target.value)}
                aria-invalid={Boolean(validationErrors.serialNumber)}
                disabled={controlsDisabled}
              />
              <FieldError message={validationErrors.serialNumber} />
            </label>
            <label className="operations-cheque-field">
              <span className="operations-cheque-label">Account Holder Name<span className="operations-cheque-required">*</span></span>
              <input
                className="operations-cheque-control"
                type="text"
                value={form.accountHolderName}
                onChange={(event) => updateFormField('accountHolderName', event.target.value)}
                aria-invalid={Boolean(validationErrors.accountHolderName)}
                disabled={controlsDisabled}
              />
              <FieldError message={validationErrors.accountHolderName} />
            </label>
            <label className="operations-cheque-field">
              <span className="operations-cheque-label">Account Number<span className="operations-cheque-required">*</span></span>
              <input
                className="operations-cheque-control"
                type="text"
                value={form.accountNumber}
                onChange={(event) => updateFormField('accountNumber', event.target.value)}
                aria-invalid={Boolean(validationErrors.accountNumber)}
                disabled={controlsDisabled}
              />
              <FieldError message={validationErrors.accountNumber} />
            </label>
            <label className="operations-cheque-field">
              <span className="operations-cheque-label">Cheque Amount (₹)<span className="operations-cheque-required">*</span></span>
              <input
                className="operations-cheque-control"
                type="text"
                inputMode="decimal"
                value={form.chequeAmount}
                onChange={(event) => updateFormField('chequeAmount', event.target.value)}
                aria-invalid={Boolean(validationErrors.chequeAmount)}
                disabled={controlsDisabled}
              />
              <FieldError message={validationErrors.chequeAmount} />
            </label>
            <label className="operations-cheque-field">
              <span className="operations-cheque-label">No. of Cheques<span className="operations-cheque-required">*</span></span>
              <input
                className="operations-cheque-control"
                type="text"
                inputMode="numeric"
                value={form.chequeCount}
                onChange={(event) => updateFormField('chequeCount', event.target.value)}
                aria-invalid={Boolean(validationErrors.chequeCount)}
                disabled={controlsDisabled}
              />
              <FieldError message={validationErrors.chequeCount} />
            </label>
            <div className="operations-cheque-generation-actions">
              <button type="button" className="operations-cheque-button operations-cheque-button--secondary" onClick={clearForm} disabled={controlsDisabled}>Clear</button>
              <button type="submit" className="operations-cheque-button operations-cheque-button--primary" disabled={controlsDisabled}>
                <Plus size={15} aria-hidden="true" /> Generate
              </button>
            </div>
          </form>
        </section>

        <section className="operations-cheque-panel" aria-labelledby="operations-cheque-list-title">
          <SectionHeading
            id="operations-cheque-list-title"
            title="Cheque List"
          />
          <input
            ref={fileInputRef}
            className="operations-cheque-hidden-file-input"
            type="file"
            accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
            onChange={handleFileChange}
            aria-label="Select cheque document"
          />
          <div className="operations-cheque-table-wrap">
            <table className="operations-cheque-table">
              <colgroup>
                <col className="operations-cheque-col--type" />
                <col className="operations-cheque-col--serial" />
                <col className="operations-cheque-col--account-type" />
                <col className="operations-cheque-col--holder" />
                <col className="operations-cheque-col--account-number" />
                <col className="operations-cheque-col--ifsc" />
                <col className="operations-cheque-col--due-date" />
                <col className="operations-cheque-col--due" />
                <col className="operations-cheque-col--amount" />
                <col className="operations-cheque-col--status" />
                <col className="operations-cheque-col--action" />
              </colgroup>
              <thead>
                <tr>
                  <th scope="col">Type</th>
                  <th scope="col">Serial No.</th>
                  <th scope="col">A/c Type</th>
                  <th scope="col">A/c Holder Name</th>
                  <th scope="col">A/c No.</th>
                  <th scope="col">IFSC Code</th>
                  <th scope="col">Due Date</th>
                  <th scope="col">Due</th>
                  <th scope="col">Cheque Amount</th>
                  <th scope="col">Status</th>
                  <th scope="col">Action</th>
                </tr>
              </thead>
              <tbody>
                {cheques.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="operations-cheque-empty-state">
                      {loadState.status === 'loading' ? 'Loading cheque records…' : 'No cheque records available.'}
                    </td>
                  </tr>
                ) : cheques.map((record) => (
                  <tr key={record.frontendId}>
                    <td>{getMasterLabel(record.chequeTypeId, chequeTypeOptions)}</td>
                    <td className="operations-cheque-cell--serial">{record.serialNumber}</td>
                    <td>
                      <select
                        className="operations-cheque-row-control"
                        value={record.accountTypeId}
                        onChange={(event) => updateChequeField(record.frontendId, 'accountTypeId', event.target.value)}
                        aria-label={`Account type for cheque ${record.serialNumber}`}
                        disabled={controlsDisabled}
                      >
                        <option value="">—</option>
                        {accountTypeOptions.map((option, index) => (
                          <option key={getMasterKey(option, index)} value={getMasterKey(option, index)}>
                            {getMasterLabel(option)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="operations-cheque-cell--wrap">{record.accountHolderName}</td>
                    <td className="operations-cheque-cell--string">{record.accountNumber}</td>
                    <td>{record.ifsc || '—'}</td>
                    <td>
                      <input
                        className="operations-cheque-row-control"
                        type="date"
                        value={record.dueDate}
                        onChange={(event) => updateChequeField(record.frontendId, 'dueDate', event.target.value)}
                        aria-label={`Due date for cheque ${record.serialNumber}`}
                        disabled={controlsDisabled}
                      />
                    </td>
                    <td>—</td>
                    <td className="operations-cheque-cell--amount">
                      {formatIndianCurrency(amountToPaise(record.chequeAmount) || 0n)}
                    </td>
                    <td>
                      <select
                        className="operations-cheque-row-control"
                        value={record.chequeStatusId}
                        onChange={(event) => updateChequeField(record.frontendId, 'chequeStatusId', event.target.value)}
                        aria-label={`Status for cheque ${record.serialNumber}`}
                        disabled={controlsDisabled}
                      >
                        <option value="">—</option>
                        {chequeStatusOptions.map((option, index) => (
                          <option key={getMasterKey(option, index)} value={getMasterKey(option, index)}>
                            {getMasterLabel(option)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="operations-cheque-actions-cell">
                      <span className="operations-cheque-document-name" title={record.documentFileName || ''}>
                        {record.documentFileName || ''}
                      </span>
                      <button
                        type="button"
                        className="operations-cheque-row-action"
                        onClick={() => beginFileSelection(record.frontendId)}
                        aria-label={`Upload or replace document for cheque ${record.serialNumber}`}
                        title="Upload or replace document"
                        disabled={controlsDisabled || uploadingFrontendId === record.frontendId}
                      >
                        <Upload size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="operations-cheque-row-action"
                        onClick={() => openPreview(record)}
                        disabled={!record.document && !record.hasDocument}
                        aria-label={`View document for cheque ${record.serialNumber}`}
                        title="View document"
                      >
                        <Eye size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="operations-cheque-row-action operations-cheque-row-action--danger"
                        onClick={() => removeDocument(record.frontendId)}
                        disabled={!record.document || controlsDisabled}
                        aria-label={`Remove pending document for cheque ${record.serialNumber}`}
                        title="Remove pending document"
                      >
                        <X size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="operations-cheque-row-action operations-cheque-row-action--danger"
                        onClick={() => setDeleteFrontendId(record.frontendId)}
                        aria-label={`Delete cheque ${record.serialNumber}`}
                        title="Delete cheque"
                        disabled={controlsDisabled}
                      >
                        <Trash2 size={15} aria-hidden="true" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <footer className="operations-cheque-footer">
          <div className="operations-cheque-footer-actions">
            {isCheckerMode && (
              <button
                type="button"
                className="operations-cheque-button operations-cheque-button--secondary"
                onClick={() => navigate(location.search ? `${ROUTES.CHECKER_MANDATE_DETAILS}${location.search}` : buildApplicationRoute(ROUTES.CHECKER_MANDATE_DETAILS, applicationId))}
              >
                <ChevronLeft size={15} aria-hidden="true" /> Previous
              </button>
            )}
            {checkerEditAllowed && !checkerEditMode && (
              <button
                type="button"
                className="operations-cheque-button operations-cheque-button--secondary"
                onClick={() => setCheckerEditMode(true)}
              >
                Edit
              </button>
            )}
            {checkerEditAllowed && checkerEditMode && (
              <button
                type="button"
                className="operations-cheque-button operations-cheque-button--secondary"
                onClick={async () => {
                  setSaving(true);
                  try {
                    await reloadCheques(resolvedApplicationProductDetailsId);
                    setCheckerEditMode(false);
                  } catch (error) {
                    toast.error(getChequeApiErrorMessage(error, 'Unable to restore saved cheque details.'));
                  } finally {
                    setSaving(false);
                  }
                }}
                disabled={saving || deleting}
              >
                Cancel Changes
              </button>
            )}
            <button
              type="button"
              className="operations-cheque-button operations-cheque-button--primary"
              onClick={handleSave}
              disabled={controlsDisabled || !hasUnsavedChanges}
            >
              <Save size={15} aria-hidden="true" />
              {saving ? 'Saving…' : (isCheckerMode ? 'Save Changes' : 'Save')}
            </button>
            {!isCheckerMode && <button
              type="button"
              className="operations-cheque-button operations-cheque-button--primary"
              onClick={openSubmitConfirmation}
              disabled={controlsDisabled || hasUnsavedChanges || submitState.status === 'loading' || submitDetailsState.status === 'loading'}
              title={requestMode ? 'Submit this further disbursement request to Checker' : (isReturnedToMaker ? 'Resubmit corrections to Checker' : 'Submit this application to Checker')}
            >
              {requestMode ? 'Submit Further Disbursement to Checker' : (isReturnedToMaker ? 'Resubmit to Checker' : 'Submit to Checker')}
            </button>}
            {isCheckerMode && checkerEditAllowed && (
              <button
                type="button"
                className="operations-cheque-button operations-cheque-button--primary"
                onClick={handleOpenApproval}
                disabled={!canApprove}
                title={hasUnsavedChanges ? 'Save Cheque Details before approval.' : 'Approve and activate this application'}
              >
                Approve Application
              </button>
            )}
          </div>
        </footer>

        {submitModalOpen && (
          <div className="operations-cheque-modal-overlay" role="presentation">
            <div className="operations-cheque-confirmation operations-cheque-submit-confirmation operations-cheque-submission-confirmation" role="dialog" aria-modal="true" aria-labelledby="operations-cheque-submit-title">
              <div className="operations-cheque-modal-header">
                <h2 id="operations-cheque-submit-title">{requestMode ? 'Submit Further Disbursement to Checker' : (isReturnedToMaker ? 'Resubmit to Checker' : 'Submit to Checker')}</h2>
                <button type="button" className="operations-cheque-modal-close" onClick={() => setSubmitModalOpen(false)} disabled={submitState.status === 'loading'} aria-label="Close submission confirmation"><X size={18} aria-hidden="true" /></button>
              </div>
              <div className="operations-cheque-submit-summary operations-cheque-submission-summary">
                {requestMode ? (
                  <>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Customer Name</span><span className="operations-cheque-submit-value">{requestSubmitSummary.customerName || '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Loan Account Number</span><span className="operations-cheque-submit-value operations-cheque-submit-value--account">{requestSubmitSummary.loanAccountNumber || '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Sanctioned Amount</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(requestSubmitSummary.sanctionedAmount)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Disbursement Sequence</span><span className="operations-cheque-submit-value">{requestSubmitSummary.sequence ?? '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Previously Disbursed Amount</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(requestSubmitSummary.previouslyDisbursed)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Current Disbursement Amount</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(requestSubmitSummary.currentAmount)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Current Disbursement Date</span><span className="operations-cheque-submit-value">{requestSubmitSummary.currentDate || '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Proposed Total Disbursed</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(requestSubmitSummary.proposedTotal)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Proposed Remaining Disbursement</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(requestSubmitSummary.proposedRemaining)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Current Fee Deduction</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(requestSubmitSummary.feeDeduction)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Current Net Disbursement</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(requestSubmitSummary.netDisbursement)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Interest Rate</span><span className="operations-cheque-submit-value">{formatOptionalPercent(requestSubmitSummary.interestRate)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">{requestSubmitSummary.installmentLabel || 'Installment Amount'}</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(requestSubmitSummary.installmentAmount)}</span></div>
                    <p className="operations-cheque-submit-lock-note">After backend confirmation, Maker editing for this request will be locked while Checker reviews the further disbursement.</p>
                  </>
                ) : (
                  <>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Customer</span><span className="operations-cheque-submit-value">{application?.fullName || '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Loan account</span><span className="operations-cheque-submit-value operations-cheque-submit-value--account">{application?.loanAccountNumber || '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Sanctioned amount</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(application?.sanctionedLoanAmount ?? application?.sanctionedAmount)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">First disbursement</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(readValue(savedLoanBasic, 'firstDisbursementAmount', 'FirstDisbursementAmount'))}</span></div>
                    {isReturnedToMaker && (
                      <>
                        <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Previous Checker remarks</span><span className="operations-cheque-submit-value">{workflow?.returnRemarks || workflow?.reviewRemarks || '—'}</span></div>
                        <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Correction guidance</span><span className="operations-cheque-submit-value">{Array.isArray(workflow?.returnedSteps) ? workflow.returnedSteps.join(', ') : (workflow?.returnedSteps || '—')}</span></div>
                      </>
                    )}
                    <p className="operations-cheque-submit-lock-note">
                      {isReturnedToMaker
                        ? 'After backend confirmation, this returned application will be locked while Checker reviews the resubmission.'
                        : 'After backend confirmation, Maker editing will be locked while Checker reviews this application.'}
                    </p>
                  </>
                )}
                <label className="operations-cheque-field">
                  <span className="operations-cheque-label">Submission remarks</span>
                  <textarea className="operations-cheque-control operations-cheque-control--textarea" rows="3" value={submitRemarks} onChange={(event) => setSubmitRemarks(event.target.value)} disabled={submitState.status === 'loading'} />
                </label>
                {submitState.error && <p className="operations-cheque-error" role="alert">{submitState.error}</p>}
              </div>
              <div className="operations-cheque-modal-footer">
                <button type="button" className="operations-cheque-button operations-cheque-button--secondary" onClick={() => setSubmitModalOpen(false)} disabled={submitState.status === 'loading'}>Cancel</button>
                <button type="button" className="operations-cheque-button operations-cheque-button--primary" onClick={submitToChecker} disabled={submitState.status === 'loading'}>
                  {submitState.status === 'loading' ? 'Submitting…' : 'Confirm Submission'}
                </button>
              </div>
            </div>
          </div>
        )}

        {submissionValidationError && (
          <div className="operations-cheque-modal-overlay" role="presentation">
            <div className="operations-cheque-confirmation operations-cheque-validation-error-modal" role="dialog" aria-modal="true" aria-labelledby="operations-cheque-validation-error-title">
              <div className="operations-cheque-modal-header">
                <h2 id="operations-cheque-validation-error-title">{submissionValidationError.title}</h2>
              </div>
              <p>{submissionValidationError.message}</p>
              <div className="operations-cheque-modal-footer operations-cheque-confirmation-footer">
                <button
                  type="button"
                  className="operations-cheque-button operations-cheque-button--primary"
                  onClick={() => setSubmissionValidationError(null)}
                >
                  OK
                </button>
              </div>
            </div>
          </div>
        )}

        {approvalModalOpen && (
          <div className="operations-cheque-modal-overlay" role="presentation">
            <div className={`operations-cheque-confirmation operations-cheque-submit-confirmation operations-cheque-approval-confirmation${requestMode ? ' operations-cheque-submission-confirmation' : ''}`} role="dialog" aria-modal="true" aria-labelledby="operations-cheque-approval-title">
              <div className="operations-cheque-modal-header">
                <h2 id="operations-cheque-approval-title">{requestMode ? 'Approve Further Disbursement' : 'Approve Application'}</h2>
                <button
                  type="button"
                  className="operations-cheque-modal-close"
                  onClick={() => setApprovalModalOpen(false)}
                  disabled={approvalState.status === 'loading'}
                  aria-label="Close approval confirmation"
                >
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <div className={`operations-cheque-submit-summary operations-cheque-approval-body${requestMode ? ' operations-cheque-submission-summary' : ''}`}>
                {requestMode ? (
                  <>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Customer Name</span><span className="operations-cheque-submit-value">{approvalDetailsState.data?.summary?.customerName || '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Customer Code</span><span className="operations-cheque-submit-value">{approvalDetailsState.data?.summary?.customerCode || '—'}</span></div>
                    {approvalDetailsState.data?.summary?.applicationNumber && (
                      <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Application Number</span><span className="operations-cheque-submit-value">{approvalDetailsState.data.summary.applicationNumber}</span></div>
                    )}
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Loan Account</span><span className="operations-cheque-submit-value operations-cheque-submit-value--account">{approvalDetailsState.data?.summary?.loanAccountNumber || '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Loan Product</span><span className="operations-cheque-submit-value">{approvalDetailsState.data?.summary?.loanProduct || '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Disbursement Sequence</span><span className="operations-cheque-submit-value">{approvalDetailsState.data?.summary?.sequence ?? '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Current Disbursement Date</span><span className="operations-cheque-submit-value">{approvalDetailsState.data?.summary?.currentDate || '—'}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Sanctioned Loan Amount</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(approvalDetailsState.data?.summary?.sanctionedAmount)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Previously Disbursed Amount</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(approvalDetailsState.data?.summary?.previouslyDisbursed)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Current Disbursement Amount</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(approvalDetailsState.data?.summary?.currentAmount)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Fee Deduction</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(approvalDetailsState.data?.summary?.feeDeduction)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Net Disbursement Amount</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(approvalDetailsState.data?.summary?.netDisbursement)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Proposed Total Disbursed After Approval</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(approvalDetailsState.data?.summary?.proposedTotal)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">Proposed Remaining Disbursement After Approval</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(approvalDetailsState.data?.summary?.proposedRemaining)}</span></div>
                    <div className="operations-cheque-submit-detail"><span className="operations-cheque-submit-label">{approvalDetailsState.data?.summary?.installmentLabel || 'Installment Amount'}</span><span className="operations-cheque-submit-value">{formatOptionalCurrency(approvalDetailsState.data?.summary?.installmentAmount)}</span></div>
                    <p className="operations-cheque-submit-lock-note">Are you sure you want to approve this Further Disbursement?</p>
                    <p className="operations-cheque-submit-lock-note">The revised repayment schedule and disbursement records will be updated after approval. The original loan remains in the final Operations stage. Approval does not confirm bank payout.</p>
                  </>
                ) : (
                  <>
                    <p><strong>Customer Name:</strong> {application?.fullName || application?.customerName || '—'}</p>
                    <p><strong>Customer ID:</strong> {application?.customerCode || application?.CustomerCode || '—'}</p>
                    <p><strong>Application number:</strong> {resolveApplicationReference(application, applicationProductDetails) || '—'}</p>
                    <p><strong>Loan account:</strong> {application?.loanAccountNumber || '—'}</p>
                    <p><strong>Loan product:</strong> {application?.loanProductName || application?.productName || '—'}</p>
                    <p><strong>Sanctioned amount:</strong> {formatOptionalCurrency(readValue(savedLoanBasic, 'loanAmount', 'LoanAmount') ?? readValue(application, 'sanctionedLoanAmount', 'sanctionedAmount'))}</p>
                    <p><strong>First disbursement:</strong> {formatOptionalCurrency(readValue(savedLoanBasic, 'firstDisbursementAmount', 'FirstDisbursementAmount'))}</p>
                    <p><strong>Remaining disbursement:</strong> {formatOptionalCurrency(readValue(savedLoanBasic, 'remainingDisbursementAmount', 'RemainingDisbursementAmount'))}</p>
                    <p><strong>Net loan amount:</strong> {formatOptionalCurrency(readValue(savedLoanBasic, 'netLoanAmount', 'NetLoanAmount'))}</p>
                    <p className="operations-cheque-submit-lock-note">Are you sure you want to approve this application and activate the loan?</p>
                    <p className="operations-cheque-submit-lock-note">After approval, the initial loan details will become read-only. Loan activation does not confirm bank payout.</p>
                  </>
                )}
                <label className="operations-cheque-field">
                  <span className="operations-cheque-label">Approval remarks <strong>*</strong></span>
                  <textarea
                    className="operations-cheque-control operations-cheque-control--textarea"
                    rows="3"
                    value={approvalRemarks}
                    onChange={(event) => setApprovalRemarks(event.target.value)}
                    disabled={approvalState.status === 'loading'}
                    placeholder="Enter approval remarks"
                  />
                </label>
                {approvalState.error && <p className="operations-cheque-error" role="alert">{approvalState.error}</p>}
              </div>
              <div className="operations-cheque-modal-footer">
                <button type="button" className="operations-cheque-button operations-cheque-button--secondary" onClick={() => setApprovalModalOpen(false)} disabled={approvalState.status === 'loading'}>Cancel</button>
                <button type="button" className="operations-cheque-button operations-cheque-button--primary" onClick={approveApplication} disabled={approvalState.status === 'loading' || approvalRemarks.trim().length < 3}>
                  {approvalState.status === 'loading' ? 'Approving…' : 'Confirm Approval'}
                </button>
              </div>
            </div>
          </div>
        )}

        {preview && previewUrl && previewRecord && (
          <div className="operations-cheque-modal-overlay" role="presentation">
            <div className="operations-cheque-preview-modal" role="dialog" aria-modal="true" aria-labelledby="operations-cheque-preview-title">
              <div className="operations-cheque-modal-header">
                <div>
                  <h2 id="operations-cheque-preview-title">Cheque Document</h2>
                  <p>Cheque {previewRecord.serialNumber} · {previewFile.name}</p>
                </div>
                <button type="button" className="operations-cheque-modal-close" onClick={closePreview} aria-label="Close cheque document preview">
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <div className="operations-cheque-preview-area">
                {previewIsPdf && <iframe src={previewUrl} title="Cheque Document" />}
                {previewIsImage && <img src={previewUrl} alt={previewFile.name} />}
                {!previewIsPdf && !previewIsImage && <p>Preview is not available for this file type.</p>}
              </div>
              <div className="operations-cheque-modal-footer operations-cheque-preview-footer">
                <button type="button" className="operations-cheque-button operations-cheque-button--secondary" onClick={closePreview}>Close</button>
              </div>
            </div>
          </div>
        )}

        {deleteRecord && (
          <div className="operations-cheque-modal-overlay" role="presentation">
            <div className="operations-cheque-confirmation" role="dialog" aria-modal="true" aria-labelledby="operations-cheque-delete-title">
              <div className="operations-cheque-modal-header">
                <h2 id="operations-cheque-delete-title">Delete Cheque</h2>
                <button type="button" className="operations-cheque-modal-close" onClick={() => setDeleteFrontendId(null)} aria-label="Close delete confirmation">
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <p>
                {deleteRecord.operationsChequeDetailsId
                  ? `Delete cheque ${deleteRecord.serialNumber}? This soft-deletes the saved record.`
                  : `Remove draft cheque ${deleteRecord.serialNumber} from the list?`}
              </p>
              <div className="operations-cheque-modal-footer operations-cheque-confirmation-footer">
                <button type="button" className="operations-cheque-button operations-cheque-button--secondary" onClick={() => setDeleteFrontendId(null)} disabled={deleting}>Cancel</button>
                <button type="button" className="operations-cheque-button operations-cheque-button--danger" onClick={confirmDelete} disabled={deleting}>
                  {deleting ? 'Deleting…' : 'Delete Cheque'}
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </OperationsLayout>
  );
}

export default function ChequeDetails() {
  const { isFurtherDisbursement } = useOperationsApplication();
  return <InitialChequeDetails requestMode={isFurtherDisbursement} />;
}
