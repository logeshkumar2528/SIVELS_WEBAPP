import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Plus,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useNavigate } from 'react-router-dom';
import backOfficeService from '../../../../../back_office/src/back-office/api/backOfficeService';
import { buildApplicationRoute, ROUTES } from '../../../config/routeConfig';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import OperationsWorkflowSteps from '../../../components/OperationsWorkflowSteps';
import OperationsLayout from '../../../layouts/OperationsLayout';
import { mastersLookupService } from '../../../services/mastersLookupService';
import operationsLoanBasicDetailsService from '../../../services/operationsLoanBasicDetailsService';
import operationsChequeDetailsService, {
  getChequeApiErrorMessage,
  getChequeApiErrorMessageAsync,
  getCreatedByUserId,
} from '../../../services/operationsChequeDetailsService';
import operationsWorkflowService, { getWorkflowApiErrorMessage } from '../../../services/operationsWorkflowService';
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

export default function ChequeDetails() {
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
  } = useOperationsApplication();
  const fileInputRef = useRef(null);
  const fileTargetIdRef = useRef(null);
  const loadRequestIdRef = useRef(0);

  const [form, setForm] = useState(INITIAL_FORM);
  const [cheques, setCheques] = useState([]);
  const [validationErrors, setValidationErrors] = useState({});
  const [isBranchModalOpen, setIsBranchModalOpen] = useState(false);
  const [branchSearchTerm, setBranchSearchTerm] = useState('');
  const [temporaryBranch, setTemporaryBranch] = useState(null);
  const [branchCurrentPage, setBranchCurrentPage] = useState(1);
  const [branchPageSize, setBranchPageSize] = useState(5);
  const [fileTargetId, setFileTargetId] = useState(null);
  const [preview, setPreview] = useState(null);
  const [previewUrl, setPreviewUrl] = useState('');
  const [deleteFrontendId, setDeleteFrontendId] = useState(null);
  const [chequeTypeOptions, setChequeTypeOptions] = useState([]);
  const [accountTypeOptions, setAccountTypeOptions] = useState([]);
  const [chequeStatusOptions, setChequeStatusOptions] = useState([]);
  const [resolvedApplicationProductDetailsId, setResolvedApplicationProductDetailsId] = useState(null);
  const [savedLoanBasic, setSavedLoanBasic] = useState(null);
  const [loadState, setLoadState] = useState({ status: 'idle', error: '' });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [uploadingFrontendId, setUploadingFrontendId] = useState(null);
  const [submitModalOpen, setSubmitModalOpen] = useState(false);
  const [submitRemarks, setSubmitRemarks] = useState('');
  const [submitState, setSubmitState] = useState({ status: 'idle', error: '' });
  const isCheckerMode = roleCode === 'CHECKER';
  const [checkerEditMode, setCheckerEditMode] = useState(false);
  const checkerEditAllowed = isCheckerMode && checkerCanEdit;
  const canEditCheque = makerCanEdit || (checkerEditAllowed && checkerEditMode);

  const agentCustomerId = validId(application?.agentCustomerId) || validId(applicationId);
  const directApplicationProductDetailsId = validId(application?.applicationProductDetailsId);
  const operationsUserId = validId(profile?.operationsUserId) || getCreatedByUserId();
  const branchRecords = useMemo(() => [], []);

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
  }, [agentCustomerId, directApplicationProductDetailsId, profileLoading]);

  useEffect(() => {
    if (roleCode !== 'MAKER' || !agentCustomerId || !resolvedApplicationProductDetailsId) {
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
  }, [agentCustomerId, resolvedApplicationProductDetailsId, roleCode]);

  const updateFormField = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    setValidationErrors((current) => (current[field] ? { ...current, [field]: '' } : current));
  };

  const filteredBranches = useMemo(() => {
    const query = branchSearchTerm.trim().toLowerCase();
    if (!query) return branchRecords;
    return branchRecords.filter((record) => JSON.stringify(record).toLowerCase().includes(query));
  }, [branchSearchTerm, branchRecords]);
  const branchTotalPages = Math.max(1, Math.ceil(filteredBranches.length / branchPageSize));
  const branchPageStart = (Math.min(branchCurrentPage, branchTotalPages) - 1) * branchPageSize;
  const visibleBranches = filteredBranches.slice(branchPageStart, branchPageStart + branchPageSize);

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

  const openBranchModal = () => {
    setTemporaryBranch(form.branch || null);
    setBranchSearchTerm('');
    setBranchCurrentPage(1);
    setIsBranchModalOpen(true);
  };

  const closeBranchModal = () => {
    setIsBranchModalOpen(false);
    setTemporaryBranch(null);
    setBranchSearchTerm('');
    setBranchCurrentPage(1);
  };

  const clearBranchModal = () => {
    setTemporaryBranch(null);
    setBranchSearchTerm('');
    setBranchCurrentPage(1);
  };

  const confirmBranchSelection = () => {
    if (temporaryBranch == null) return;
    updateFormField('branch', branchToString(temporaryBranch) || temporaryBranch);
    closeBranchModal();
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

    if (target.operationsChequeDetailsId && operationsUserId) {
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

  const submitToChecker = async () => {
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

    setSubmitState({ status: 'loading', error: '' });
    try {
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
      const message = getWorkflowApiErrorMessage(error, 'Unable to submit the application to Checker.');
      setSubmitState({ status: 'error', error: message });
      toast.error(message);
    }
  };

  const previewRecord = preview ? cheques.find((record) => record.frontendId === preview.chequeId) : null;
  const previewIsPdf = previewFile?.type === 'application/pdf' || previewFile?.name?.toLowerCase().endsWith('.pdf');
  const previewIsImage = previewFile?.type?.startsWith('image/');
  const deleteRecord = cheques.find((record) => record.frontendId === deleteFrontendId);
  const controlsDisabled = loadState.status !== 'ready' || saving || deleting || !canEditCheque || workflowStatus !== 'ready';
  const isReturnedToMaker = String(workflow?.operationsStatus || '').toUpperCase() === 'RETURNED_TO_MAKER';

  return (
    <OperationsLayout title="Cheque Details" subtitle="Operations Maker workflow">
      <div className="operations-cheque-page">
        <OperationsWorkflowSteps
          activeStepId="cheque-details"
          applicationId={applicationId}
          roleCode={roleCode}
          completedStepIds={cheques.some((record) => record.operationsChequeDetailsId != null) ? ['cheque-details'] : []}
          skippedStepIds={workflow?.mandateRequired === false && workflow?.mandateSkipped === true ? ['mandate-details'] : []}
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
            <div className="operations-cheque-field">
              <span className="operations-cheque-label">Branch</span>
              <div className="operations-cheque-selection-control">
                <input
                  className="operations-cheque-control"
                  type="text"
                  value={branchToString(form.branch)}
                  onChange={(event) => updateFormField('branch', event.target.value)}
                  placeholder="Enter branch"
                  disabled={controlsDisabled}
                />
                <button
                  type="button"
                  className="operations-cheque-icon-button"
                  onClick={openBranchModal}
                  aria-label="Search Branch"
                  title="Search Branch"
                  disabled={controlsDisabled}
                >
                  <Search size={16} aria-hidden="true" />
                </button>
              </div>
            </div>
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
              onClick={() => {
                setSubmitState({ status: 'idle', error: '' });
                setSubmitModalOpen(true);
              }}
              disabled={controlsDisabled || hasUnsavedChanges || submitState.status === 'loading'}
              title={isReturnedToMaker ? 'Resubmit corrections to Checker' : 'Submit this application to Checker'}
            >
              {isReturnedToMaker ? 'Resubmit to Checker' : 'Submit to Checker'}
            </button>}
          </div>
        </footer>

        {submitModalOpen && (
          <div className="operations-cheque-modal-overlay" role="presentation">
            <div className="operations-cheque-confirmation operations-cheque-submit-confirmation" role="dialog" aria-modal="true" aria-labelledby="operations-cheque-submit-title">
              <div className="operations-cheque-modal-header">
                <h2 id="operations-cheque-submit-title">{isReturnedToMaker ? 'Resubmit to Checker' : 'Submit to Checker'}</h2>
                <button type="button" className="operations-cheque-modal-close" onClick={() => setSubmitModalOpen(false)} disabled={submitState.status === 'loading'} aria-label="Close submission confirmation"><X size={18} aria-hidden="true" /></button>
              </div>
              <div className="operations-cheque-submit-summary">
                <p><strong>Customer:</strong> {application?.fullName || '—'}</p>
                <p><strong>Loan account:</strong> {application?.loanAccountNumber || '—'}</p>
                <p><strong>Sanctioned amount:</strong> {formatOptionalCurrency(application?.sanctionedLoanAmount ?? application?.sanctionedAmount)}</p>
                <p><strong>First disbursement:</strong> {formatOptionalCurrency(readValue(savedLoanBasic, 'firstDisbursementAmount', 'FirstDisbursementAmount'))}</p>
                {isReturnedToMaker && (
                  <>
                    <p><strong>Previous Checker remarks:</strong> {workflow?.returnRemarks || workflow?.reviewRemarks || '—'}</p>
                    <p><strong>Correction guidance:</strong> {Array.isArray(workflow?.returnedSteps) ? workflow.returnedSteps.join(', ') : (workflow?.returnedSteps || '—')}</p>
                  </>
                )}
                <p className="operations-cheque-submit-lock-note">
                  {isReturnedToMaker
                    ? 'After backend confirmation, this returned application will be locked while Checker reviews the resubmission.'
                    : 'After backend confirmation, Maker editing will be locked while Checker reviews this application.'}
                </p>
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

        {isBranchModalOpen && (
          <div className="operations-cheque-modal-overlay" role="presentation">
            <div className="operations-cheque-modal" role="dialog" aria-modal="true" aria-labelledby="operations-cheque-branch-modal-title">
              <div className="operations-cheque-modal-header">
                <h2 id="operations-cheque-branch-modal-title">Select Branch</h2>
                <button type="button" className="operations-cheque-modal-close" onClick={closeBranchModal} aria-label="Close branch selection">
                  <X size={18} aria-hidden="true" />
                </button>
              </div>
              <div className="operations-cheque-modal-body">
                <div className="operations-cheque-modal-search">
                  <Search size={16} aria-hidden="true" />
                  <input
                    type="search"
                    value={branchSearchTerm}
                    onChange={(event) => {
                      setBranchSearchTerm(event.target.value);
                      setBranchCurrentPage(1);
                    }}
                    placeholder="Search branch"
                    aria-label="Search branch"
                  />
                  {branchSearchTerm && (
                    <button
                      type="button"
                      onClick={() => {
                        setBranchSearchTerm('');
                        setBranchCurrentPage(1);
                      }}
                      aria-label="Clear branch search"
                    >
                      <X size={15} aria-hidden="true" />
                    </button>
                  )}
                </div>
                <div className="operations-cheque-modal-table-wrap">
                  <table className="operations-cheque-modal-table">
                    <thead>
                      <tr>
                        <th scope="col">Select</th>
                        <th scope="col">#</th>
                        <th scope="col">Branch</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visibleBranches.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="operations-cheque-modal-empty-state">
                            No branch master records available. Enter branch manually in the form.
                          </td>
                        </tr>
                      ) : visibleBranches.map((record, index) => {
                        const recordKey = getMasterKey(record, branchPageStart + index);
                        const isSelected = temporaryBranch != null
                          && getMasterKey(temporaryBranch, branchPageStart + index) === recordKey;
                        return (
                          <tr className={isSelected ? 'is-selected' : ''} key={recordKey}>
                            <td>
                              <input
                                type="radio"
                                name="cheque-branch-selection"
                                checked={isSelected}
                                onChange={() => setTemporaryBranch(record)}
                                aria-label={`Select ${getMasterLabel(record)}`}
                              />
                            </td>
                            <td>{branchPageStart + index + 1}</td>
                            <td>{getMasterLabel(record)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="operations-cheque-modal-pagination">
                  <span>
                    {filteredBranches.length === 0
                      ? 'Showing 0 entries.'
                      : `Showing ${branchPageStart + 1} to ${Math.min(branchPageStart + branchPageSize, filteredBranches.length)} of ${filteredBranches.length} entries.`}
                  </span>
                  <div className="operations-cheque-pagination-controls">
                    <label>
                      <span>Rows</span>
                      <select
                        value={branchPageSize}
                        onChange={(event) => {
                          setBranchPageSize(Number(event.target.value));
                          setBranchCurrentPage(1);
                        }}
                        aria-label="Branch rows per page"
                      >
                        <option value="5">5</option>
                        <option value="10">10</option>
                        <option value="25">25</option>
                      </select>
                    </label>
                    <button type="button" onClick={() => setBranchCurrentPage((current) => Math.max(1, current - 1))} disabled={branchCurrentPage <= 1} aria-label="Previous branch page">
                      <ChevronLeft size={15} aria-hidden="true" />
                    </button>
                    <span>Page {Math.min(branchCurrentPage, branchTotalPages)} of {branchTotalPages}</span>
                    <button type="button" onClick={() => setBranchCurrentPage((current) => Math.min(branchTotalPages, current + 1))} disabled={branchCurrentPage >= branchTotalPages} aria-label="Next branch page">
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </div>
              <div className="operations-cheque-modal-footer">
                <button type="button" className="operations-cheque-button operations-cheque-button--secondary" onClick={clearBranchModal}>Clear</button>
                <div>
                  <button type="button" className="operations-cheque-button operations-cheque-button--secondary" onClick={closeBranchModal}>Close</button>
                  <button type="button" className="operations-cheque-button operations-cheque-button--primary" onClick={confirmBranchSelection} disabled={temporaryBranch == null}>OK</button>
                </div>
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
