import { ArrowLeft, ArrowRight, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { useLocation, useNavigate } from 'react-router-dom';
import backOfficeService from '../../../../../back_office/src/back-office/api/backOfficeService';
import { getStoredUser } from '../../../../../../Core/src/auth/session';
import { getFees } from '../../../../../../Master_Module/src/api/masters/feeMasterApi';
import { buildApplicationRoute, getOperationsWorkflowRoute, ROUTES } from '../../../config/routeConfig';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import OperationsWorkflowSteps from '../../../components/OperationsWorkflowSteps';
import OperationsLayout from '../../../layouts/OperationsLayout';
import operationsFeesService, { getFeesApiErrorMessage } from '../../../services/operationsFeesService';
import operationsFurtherDisbursementService from '../../../services/operationsFurtherDisbursementService';
import { loadFurtherDisbursementEligibility } from '../../../components/FurtherDisbursement/furtherDisbursementEligibility';
import { getRequestParts, hasData } from '../../../components/FurtherDisbursement/furtherDisbursementData';
import { markScheduleBasisChanged } from '../../../services/operationsScheduleFreshness';
import {
  createEmptyFeeRow,
  createFeeRowFromMaster,
  DERIVED_FIELDS,
  buildFeesPayload,
  FEE_SCHEDULE_METHOD_OPTIONS,
  getManualRowsSignature,
  getDefaultGstPercent,
  GST_TREATMENTS,
  isLegacyFeeScheduleMethod,
  mapFeesResponse,
  mergeFeeMasterOptions,
  mergePreviewDerivedValues,
  normalizeFeeId,
  normalizeFeeMasterRecords,
  validateFeeRows,
  hasValidationErrors,
} from './feesPayload';
import './Fees.css';

const HEADER_TOTAL_FIELDS = Object.freeze([
  'totalCalculatedFee', 'totalNetFee', 'totalNetGst', 'totalTotNet', 'totalPaidAmount',
  'totalPaidGst', 'totalTotPaid', 'totalRemainingFee', 'totalRemainingGst', 'totalTotRemaining',
]);

const MANUAL_COLUMNS = [
  { key: 'calculatedFee', label: 'Calculated Fee (₹)', className: 'operations-fees-col--financial', type: 'number' },
  { key: 'actualFee', label: 'Actual Fee (₹)', className: 'operations-fees-col--financial', type: 'number' },
  { key: 'feeWaiver', label: 'Fee Waiver (₹)', className: 'operations-fees-col--financial', type: 'number' },
];

const PRE_PAYMENT_DERIVED_COLUMNS = [
  { key: 'netFee', label: 'Net Fee (₹)', className: 'operations-fees-col--financial' },
  { key: 'netGst', label: 'Net GST (₹)', className: 'operations-fees-col--financial' },
  { key: 'totalNet', label: 'Total Net (₹)', className: 'operations-fees-col--financial' },
];

const PAYMENT_COLUMNS = [
  { key: 'paidAmount', label: 'Paid Amount (₹)', className: 'operations-fees-col--financial', type: 'number' },
  { key: 'paidGst', label: 'Paid GST (₹)', className: 'operations-fees-col--financial', type: 'number' },
];

const POST_PAYMENT_DERIVED_COLUMNS = [
  { key: 'totalPaid', label: 'Total Paid (₹)', className: 'operations-fees-col--financial' },
  { key: 'remainingFee', label: 'Remaining Fee (₹)', className: 'operations-fees-col--financial' },
  { key: 'remainingGst', label: 'Remaining GST (₹)', className: 'operations-fees-col--financial' },
  { key: 'totalRemaining', label: 'Total Remaining (₹)', className: 'operations-fees-col--financial' },
];

const TEXT_COLUMNS = [
  { key: 'feeScheduleMethod', label: 'Fee Schedule Method', className: 'operations-fees-col--text' },
  { key: 'bpType', label: 'BP Type', className: 'operations-fees-col--text' },
  { key: 'partnerCode', label: 'Partner Code', className: 'operations-fees-col--text' },
];

function getFeeScheduleMethodOptions(value) {
  const currentValue = String(value ?? '');
  if (!currentValue || FEE_SCHEDULE_METHOD_OPTIONS.some((option) => option.value === currentValue)) {
    return FEE_SCHEDULE_METHOD_OPTIONS;
  }

  return [
    FEE_SCHEDULE_METHOD_OPTIONS[0],
    { value: currentValue, label: `Saved legacy value: ${JSON.stringify(currentValue)}` },
    ...FEE_SCHEDULE_METHOD_OPTIONS.slice(1),
  ];
}

const EMPTY_HEADER = HEADER_TOTAL_FIELDS.reduce((values, field) => ({ ...values, [field]: null }), {});

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null) return record[key];
  }
  return null;
}

function firstRecord(value) {
  if (Array.isArray(value)) return value[0] || null;
  return value && typeof value === 'object' ? value : null;
}

function validId(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function formatCurrency(value) {
  if (value === undefined || value === null || value === '' || !Number.isFinite(Number(value))) return '—';
  return `₹${Number(value).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function getHeaderTotals(header) {
  return HEADER_TOTAL_FIELDS.reduce((values, field) => ({
    ...values,
    [field]: header?.[field] ?? header?.[field[0].toUpperCase() + field.slice(1)] ?? null,
  }), {});
}

function getDisbursementValues(response) {
  return {
    grossDisbursementAmount: response?.grossDisbursementAmount ?? response?.GrossDisbursementAmount ?? null,
    totalApplicableFeeDeduction: response?.totalApplicableFeeDeduction ?? response?.TotalApplicableFeeDeduction ?? null,
    finalNetDisbursementAmount: response?.finalNetDisbursementAmount ?? response?.FinalNetDisbursementAmount ?? null,
  };
}

function getRequestDisbursementValues(response) {
  return {
    grossDisbursementAmount: response?.trancheGrossDisbursementAmount ?? response?.TrancheGrossDisbursementAmount ?? null,
    totalApplicableFeeDeduction: response?.trancheFeeDeduction ?? response?.TrancheFeeDeduction ?? null,
    finalNetDisbursementAmount: response?.trancheNetDisbursementAmount ?? response?.TrancheNetDisbursementAmount ?? null,
  };
}

function getRequestDraftLines(response) {
  const policy = response?.feesCollectedOnFirstDisbursementOnly ?? response?.FeesCollectedOnFirstDisbursementOnly;
  const restricted = response?.additionalFeesNotAllowed ?? response?.AdditionalFeesNotAllowed;
  if (policy !== true || restricted !== true) {
    throw new Error('The further disbursement fee policy could not be confirmed.');
  }
  if (!response || (!Object.prototype.hasOwnProperty.call(response, 'draft') && !Object.prototype.hasOwnProperty.call(response, 'Draft'))) {
    throw new Error('The request fee draft could not be verified.');
  }
  const draft = response.draft ?? response.Draft;
  if (draft == null) return [];
  const lines = draft.lines ?? draft.Lines;
  if (!Array.isArray(lines)) throw new Error('The request fee draft lines could not be verified.');
  return lines;
}

function getRequestFeeTotals(normalizedDraft) {
  const totals = getHeaderTotals(normalizedDraft?.header);
  const rows = normalizedDraft?.lines || [];
  const fields = {
    totalCalculatedFee: 'calculatedFee',
    totalTotPaid: 'totalPaid',
    totalNetGst: 'netGst',
    totalTotRemaining: 'totalRemaining',
  };
  Object.entries(fields).forEach(([total, field]) => {
    if (totals[total] != null || !rows.length) return;
    const values = rows.map((row) => row[field]);
    if (values.every((value) => value !== '' && value != null && Number.isFinite(Number(value)))) {
      totals[total] = values.reduce((sum, value) => sum + Number(value), 0);
    }
  });
  return totals;
}

function clearDerivedValues(row) {
  return DERIVED_FIELDS.reduce((next, field) => ({ ...next, [field]: '' }), { ...row });
}

function cloneFeeRows(rows) {
  return (rows || []).map((row) => ({ ...row }));
}

function errorSummary(errors) {
  return Object.values(errors || {})
    .flatMap((rowErrors) => Object.values(rowErrors || {}))
    .filter(Boolean)[0] || '';
}

function FeeRow({ row, index, feeOptions, selectedFeeIds, errors, onChange, onRemove, disabled, historical = false }) {
  const rowErrors = errors?.[index] || {};
  const feeName = row.feeName || `Fee line ${index + 1}`;
  const currentFeeId = normalizeFeeId(row.feeId);
  const availableFeeOptions = feeOptions.filter((option) => {
    const optionFeeId = normalizeFeeId(option.feeId);
    return optionFeeId === currentFeeId || !selectedFeeIds.has(optionFeeId);
  });

  const renderManualCell = (column) => (
    <td className={['operations-fees-cell', column.className].join(' ').trim()} key={column.key}>
      <input
        className={`operations-fees-input ${rowErrors[column.key] ? 'is-invalid' : ''}`}
        type={column.type}
        min="0"
        step="0.01"
        inputMode="decimal"
        placeholder="0.00"
        aria-label={`${column.label} for ${feeName}`}
        value={row[column.key] ?? ''}
        disabled={disabled}
        onChange={(event) => onChange(row.rowKey, column.key, event.target.value)}
      />
    </td>
  );

  const renderDerivedCell = (column) => (
    <td className={['operations-fees-cell', column.className, 'operations-fees-cell--read-only'].join(' ').trim()} key={column.key}>
      <output aria-label={`${column.label} for ${feeName}`}>{formatCurrency(row[column.key])}</output>
    </td>
  );

  return (
    <tr>
      <td className="operations-fees-cell operations-fees-cell--serial">{index + 1}</td>
      <td className="operations-fees-cell operations-fees-cell--name">
        <select
          className={`operations-fees-select ${rowErrors.feeId ? 'is-invalid' : ''}`}
          aria-label={`Fee Name for line ${index + 1}`}
          value={row.feeId ?? ''}
          disabled={disabled}
          onChange={(event) => {
            const selected = feeOptions.find((option) => normalizeFeeId(option.feeId) === event.target.value);
            onChange(row.rowKey, 'feeId', selected?.feeId ?? '', selected?.feeName ?? '');
          }}
        >
          <option value="">Select Fee</option>
          {availableFeeOptions.map((option) => (
            <option key={option.feeId} value={option.feeId}>
              {option.feeName}{option.isActive ? '' : ' (inactive)'}
            </option>
          ))}
        </select>
      </td>
      <td className="operations-fees-cell operations-fees-cell--manual">
        <select
          className={`operations-fees-select ${rowErrors.gstTreatment ? 'is-invalid' : ''}`}
          aria-label={`GST Treatment for ${feeName}`}
          value={row.gstTreatment}
          disabled={disabled}
          onChange={(event) => onChange(row.rowKey, 'gstTreatment', event.target.value)}
        >
          {GST_TREATMENTS.map((treatment) => <option key={treatment} value={treatment}>{treatment}</option>)}
        </select>
      </td>
      {MANUAL_COLUMNS.map(renderManualCell)}
      {PRE_PAYMENT_DERIVED_COLUMNS.map(renderDerivedCell)}
      {PAYMENT_COLUMNS.map(renderManualCell)}
      {POST_PAYMENT_DERIVED_COLUMNS.map(renderDerivedCell)}
      {TEXT_COLUMNS.map((column) => (
        <td className={['operations-fees-cell', column.className].join(' ').trim()} key={column.key}>
          {column.key === 'feeScheduleMethod' ? (
            <>
              <select
                className={`operations-fees-select ${rowErrors[column.key] ? 'is-invalid' : ''}`}
                aria-label={`${column.label} for ${feeName}`}
                aria-invalid={Boolean(rowErrors[column.key])}
                value={row[column.key] ?? ''}
                disabled={disabled}
                onChange={(event) => onChange(
                  row.rowKey,
                  column.key,
                  event.target.value,
                  undefined,
                  { feeScheduleMethodLegacy: isLegacyFeeScheduleMethod(event.target.value) },
                )}
              >
                {getFeeScheduleMethodOptions(row[column.key]).map((option) => (
                  <option key={`${option.value}-${option.label}`} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
              {rowErrors[column.key] && (
                <small className="operations-fees-state--error" role="alert">
                  {rowErrors[column.key]}
                </small>
              )}
            </>
          ) : (
            <input
              className={`operations-fees-input operations-fees-input--text ${rowErrors[column.key] ? 'is-invalid' : ''}`}
              type="text"
              aria-label={`${column.label} for ${feeName}`}
              value={row[column.key] ?? ''}
              disabled={disabled}
              onChange={(event) => onChange(row.rowKey, column.key, event.target.value)}
            />
          )}
        </td>
      ))}
      <td className="operations-fees-cell operations-fees-cell--action">
        {!historical && <button
          type="button"
          className="operations-fees-remove-button"
          aria-label={`Remove fee line ${index + 1}`}
          title={`Remove fee line ${index + 1}`}
          onClick={() => onRemove(row.rowKey)}
          disabled={disabled}
        >
          <Trash2 size={15} aria-hidden="true" />
        </button>}
      </td>
    </tr>
  );
}

function FeesTable({ rows, feeOptions, selectedFeeIds, errors, onChange, onRemove, disabled, emptyMessage, historical = false }) {
  return (
    <div className="operations-fees-table-wrap">
      <table className="operations-fees-table">
        <colgroup>
          <col className="operations-fees-col operations-fees-col--serial" /><col className="operations-fees-col operations-fees-col--name" /><col className="operations-fees-col operations-fees-col--gst-treatment" />
          {MANUAL_COLUMNS.map((column) => <col className={`operations-fees-col ${column.className}`} key={column.key} />)}
          {PRE_PAYMENT_DERIVED_COLUMNS.map((column) => <col className={`operations-fees-col ${column.className}`} key={column.key} />)}
          {PAYMENT_COLUMNS.map((column) => <col className={`operations-fees-col ${column.className}`} key={column.key} />)}
          {POST_PAYMENT_DERIVED_COLUMNS.map((column) => <col className={`operations-fees-col ${column.className}`} key={column.key} />)}
          {TEXT_COLUMNS.map((column) => <col className={`operations-fees-col ${column.className}`} key={column.key} />)}
          <col className="operations-fees-col operations-fees-col--action" />
        </colgroup>
        <thead><tr>
          <th scope="col">S.No</th><th scope="col">Fee Name / ID</th><th scope="col">GST Treatment</th>
          {MANUAL_COLUMNS.map((column) => <th scope="col" className={column.className} key={column.key}>{column.label}</th>)}
          {PRE_PAYMENT_DERIVED_COLUMNS.map((column) => <th scope="col" className={column.className} key={column.key}>{column.label}</th>)}
          {PAYMENT_COLUMNS.map((column) => <th scope="col" className={column.className} key={column.key}>{column.label}</th>)}
          {POST_PAYMENT_DERIVED_COLUMNS.map((column) => <th scope="col" className={column.className} key={column.key}>{column.label}</th>)}
          {TEXT_COLUMNS.map((column) => <th scope="col" className={column.className} key={column.key}>{column.label}</th>)}
          <th scope="col" className="operations-fees-col--action">Action</th>
        </tr></thead>
        <tbody>
          {rows.length === 0 ? (emptyMessage ? <tr><td className="operations-fees-empty-state" colSpan={19}>{emptyMessage}</td></tr> : null) : rows.map((row, index) => (
            <FeeRow key={row.rowKey} row={row} index={index} feeOptions={feeOptions} selectedFeeIds={selectedFeeIds} errors={errors} onChange={onChange} onRemove={onRemove} disabled={disabled} historical={historical} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function InitialFees({ requestMode = false } = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    applicationId,
    applicationProductDetailsId: contextProductId,
    application,
    profile,
    profileLoading,
    profileError,
    makerCanEdit,
    checkerCanEdit,
    roleCode,
    workflow,
    workflowStatus,
    requestId: furtherDisbursementRequestId,
  } = useOperationsApplication();
  const requestIdRef = useRef(0);
  const previewRequestIdRef = useRef(0);
  const previewTimerRef = useRef(null);
  const suppressPreviewRef = useRef(false);
  const latestPreviewKeyRef = useRef('');
  const savedStateRef = useRef({ manualRowsKey: '', notes: '' });
  const savedSnapshotRef = useRef(null);
  const [masterOptions, setMasterOptions] = useState([]);
  const [rows, setRows] = useState([]);
  const [baselineRows, setBaselineRows] = useState([]);
  const [baselineHeader, setBaselineHeader] = useState(EMPTY_HEADER);
  const [header, setHeader] = useState(EMPTY_HEADER);
  const [disbursement, setDisbursement] = useState({ grossDisbursementAmount: null, totalApplicableFeeDeduction: null, finalNetDisbursementAmount: null });
  const [operationsFeeHeaderId, setOperationsFeeHeaderId] = useState(null);
  const [resolvedApplicationProductDetailsId, setResolvedApplicationProductDetailsId] = useState(null);
  const [notes, setNotes] = useState('');
  const [loadState, setLoadState] = useState({ status: 'idle', error: '' });
  const [previewState, setPreviewState] = useState({ status: 'idle', error: '', errors: {} });
  const [saveState, setSaveState] = useState({ saving: false, error: '' });
  const [clearState, setClearState] = useState({ saving: false, error: '' });
  const clearInProgressRef = useRef(false);
  const [recordMode, setRecordMode] = useState('new');
  const isCheckerMode = roleCode === 'CHECKER';
  const [checkerEditMode, setCheckerEditMode] = useState(false);
  const checkerEditAllowed = isCheckerMode && checkerCanEdit;
  const [reloadKey, setReloadKey] = useState(0);
  const [previewRetryKey, setPreviewRetryKey] = useState(0);

  const agentCustomerId = validId(application?.agentCustomerId);
  const directApplicationProductDetailsId = validId(application?.applicationProductDetailsId);
  const operationsUserId = validId(profile?.operationsUserId);
  const contextSignature = [applicationId, agentCustomerId || '', directApplicationProductDetailsId || '', operationsUserId || ''].join(':');
  const manualRowsKey = useMemo(() => getManualRowsSignature(rows), [rows]);
  const validationErrors = useMemo(() => validateFeeRows(rows), [rows]);
  const saveValidationErrors = useMemo(() => validateFeeRows(rows, { validateAgainstPreview: true }), [rows]);
  const previewReadyForCurrentState = previewState.status === 'ready' && latestPreviewKeyRef.current === manualRowsKey;
  const selectedFeeIds = useMemo(() => new Set(rows.map((row) => normalizeFeeId(row.feeId)).filter(Boolean)), [rows]);
  const activeFeeOptions = useMemo(() => masterOptions.filter((option) => option.isActive), [masterOptions]);
  const unusedActiveFeeOptions = useMemo(
    () => activeFeeOptions.filter((option) => !selectedFeeIds.has(normalizeFeeId(option.feeId))),
    [activeFeeOptions, selectedFeeIds],
  );
  const hasIncompleteFeeRow = rows.some((row) => !normalizeFeeId(row.feeId) || !String(row.feeName || '').trim());
  const addFeeLineDisabled = loadState.status !== 'ready' || saveState.saving || recordMode === 'view' || hasIncompleteFeeRow || unusedActiveFeeOptions.length === 0;
  const hasUnsavedChanges = savedStateRef.current.manualRowsKey !== manualRowsKey || savedStateRef.current.notes !== notes;

  const buildContextRoute = (route) => {
    const resolvedRoute = getOperationsWorkflowRoute(route, roleCode);
    if (requestMode) {
      const params = new URLSearchParams(location.search);
      const customerId = agentCustomerId || applicationId;
      const productId = resolvedApplicationProductDetailsId || directApplicationProductDetailsId || contextProductId;
      if (customerId != null) params.set('applicationId', String(customerId));
      if (productId != null) params.set('applicationProductDetailsId', String(productId));
      params.set('mode', 'FURTHER_DISBURSEMENT');
      if (furtherDisbursementRequestId != null) params.set('requestId', String(furtherDisbursementRequestId));
      return `${resolvedRoute}?${params.toString()}`;
    }
    return location.search ? `${resolvedRoute}${location.search}` : buildApplicationRoute(resolvedRoute, applicationId);
  };
  const confirmNavigation = () => (
    !hasUnsavedChanges
    || typeof window === 'undefined'
    || typeof window.confirm !== 'function'
    || window.confirm('You have unsaved fee changes. Leave this page?')
  );

  const workflowLocked = workflowStatus !== 'ready' || !(makerCanEdit || (checkerEditAllowed && checkerEditMode));
  const controlsDisabled = loadState.status !== 'ready' || saveState.saving || recordMode === 'view' || workflowLocked;
  const storedUser = requestMode && isCheckerMode ? getStoredUser(['CHECKER']) || getStoredUser() || {} : {};
  const assignedCheckerId = readValue(workflow, 'assignedCheckerStaffId', 'AssignedCheckerStaffId', 'assignedStaffId', 'AssignedStaffId');
  const checkerIdentities = [
    readValue(profile, 'staffId', 'StaffId', 'operationsUserId', 'OperationsUserId', 'id', 'Id'),
    readValue(storedUser, 'staffId', 'StaffId', 'operationsUserId', 'OperationsUserId', 'id', 'Id'),
  ].filter((value) => value != null && String(value).trim() !== '');
  const canClearRequestFees = workflowStatus === 'ready' && (makerCanEdit || (
    checkerCanEdit && assignedCheckerId != null
    && checkerIdentities.some((value) => String(value).trim() === String(assignedCheckerId).trim())
  ));

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    previewRequestIdRef.current += 1;
    latestPreviewKeyRef.current = '';
    suppressPreviewRef.current = true;
    setRows([]);
    setBaselineRows([]);
    setBaselineHeader(EMPTY_HEADER);
    setMasterOptions([]);
    setHeader(EMPTY_HEADER);
    setDisbursement({ grossDisbursementAmount: null, totalApplicableFeeDeduction: null, finalNetDisbursementAmount: null });
    setOperationsFeeHeaderId(null);
    setResolvedApplicationProductDetailsId(null);
    setNotes('');
    savedStateRef.current = { manualRowsKey: '', notes: '' };
    savedSnapshotRef.current = null;
    setRecordMode('new');
    setCheckerEditMode(false);
    setPreviewState({ status: 'idle', error: '', errors: {} });
    setSaveState({ saving: false, error: '' });
    setClearState({ saving: false, error: '' });

    if (profileLoading) {
      setLoadState({ status: 'loading', error: '' });
      return undefined;
    }
    if (profileError || !operationsUserId) {
      setLoadState({ status: 'error', error: 'Authenticated Operations Staff details are unavailable.' });
      return undefined;
    }
    if (!agentCustomerId) {
      setLoadState({ status: 'error', error: 'A valid agent customer is required before loading Fees.' });
      return undefined;
    }

    let isMounted = true;
    setLoadState({ status: 'loading', error: '' });

    const loadFees = async () => {
      try {
        let applicationProductDetailsId = directApplicationProductDetailsId;
        if (!applicationProductDetailsId) {
          const productDetails = firstRecord(await backOfficeService.getApplicationProductDetailsByCustomer(agentCustomerId));
          const returnedCustomerId = validId(readValue(productDetails, 'agentCustomerId', 'AgentCustomerId'));
          if (returnedCustomerId && returnedCustomerId !== agentCustomerId) {
            throw new Error('Application Product Details do not match the selected customer.');
          }
          applicationProductDetailsId = validId(readValue(productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId'));
        }
        if (!applicationProductDetailsId) throw new Error('Application Product Details are unavailable for the selected application.');
        setResolvedApplicationProductDetailsId(applicationProductDetailsId);

        if (requestMode && furtherDisbursementRequestId) {
          const [masterResult, requestResult] = await Promise.all([
            getFees(),
            operationsFurtherDisbursementService.getRequestFees(furtherDisbursementRequestId),
          ]);
          if (!isMounted || requestId !== requestIdRef.current) return;
          getRequestDraftLines(requestResult);
          const activeMasters = normalizeFeeMasterRecords(masterResult);
          const { baseline: requestBaseline, draft: requestDraft } = getRequestParts(requestResult);
          const approvedResponse = hasData(requestBaseline)
            ? requestBaseline
            : await operationsFeesService.getByCustomer(agentCustomerId, applicationProductDetailsId);
          if (!isMounted || requestId !== requestIdRef.current) return;
          const normalizedBaseline = approvedResponse ? mapFeesResponse(approvedResponse) : null;
          const normalizedRequest = mapFeesResponse(requestDraft);
          const restoredRows = normalizedRequest.lines;
          const restoredNotes = normalizedRequest.header?.notes ?? normalizedRequest.header?.Notes ?? requestDraft?.notes ?? requestDraft?.Notes ?? '';
          const restoredHeader = getRequestFeeTotals(normalizedRequest);
          const restoredDisbursement = getRequestDisbursementValues(requestResult);
          const restoredManualRowsKey = getManualRowsSignature(restoredRows);
          setMasterOptions(mergeFeeMasterOptions(activeMasters, [...(normalizedBaseline?.lines || []), ...restoredRows]));
          setBaselineRows(normalizedBaseline?.lines || []);
          setBaselineHeader(getHeaderTotals(normalizedBaseline?.header));
          setRows(restoredRows);
          setHeader(restoredHeader);
          setDisbursement(restoredDisbursement);
          setOperationsFeeHeaderId(validId(furtherDisbursementRequestId));
          setNotes(restoredNotes);
          latestPreviewKeyRef.current = restoredManualRowsKey;
          savedStateRef.current = { manualRowsKey: restoredManualRowsKey, notes: restoredNotes };
          savedSnapshotRef.current = {
            rows: cloneFeeRows(restoredRows),
            header: { ...restoredHeader },
            disbursement: { ...restoredDisbursement },
            notes: restoredNotes,
            headerId: validId(furtherDisbursementRequestId),
            manualRowsKey: restoredManualRowsKey,
            previewState: { status: 'ready', error: '', errors: {} },
          };
          setRecordMode(restoredRows.length ? 'view' : 'new');
          setPreviewState({ status: 'ready', error: '', errors: {} });
          setLoadState({ status: 'ready', error: '' });
          return;
        }

        const [masterResult, savedResult] = await Promise.allSettled([
          getFees(),
          operationsFeesService.getByCustomer(agentCustomerId, applicationProductDetailsId),
        ]);
        if (!isMounted || requestId !== requestIdRef.current) return;
        if (masterResult.status === 'rejected') throw masterResult.reason;
        if (savedResult.status === 'rejected') throw savedResult.reason;

        const activeMasters = normalizeFeeMasterRecords(masterResult.value);
        const normalizedSaved = savedResult.value ? mapFeesResponse(savedResult.value) : null;
        const savedHeaderId = validId(normalizedSaved?.header?.operationsFeeHeaderId ?? normalizedSaved?.header?.OperationsFeeHeaderId);
        if (savedResult.value && !savedHeaderId) {
          throw new Error('Saved Fees response does not contain a valid fee header ID.');
        }
        const restoredRows = normalizedSaved ? normalizedSaved.lines : activeMasters.map((record) => createFeeRowFromMaster(record));
        const restoredNotes = normalizedSaved?.header?.notes ?? normalizedSaved?.header?.Notes ?? '';
        const restoredHeader = normalizedSaved ? getHeaderTotals(normalizedSaved.header) : EMPTY_HEADER;
        const restoredDisbursement = normalizedSaved
          ? getDisbursementValues(normalizedSaved)
          : { grossDisbursementAmount: null, totalApplicableFeeDeduction: null, finalNetDisbursementAmount: null };
        const restoredManualRowsKey = getManualRowsSignature(restoredRows);

        setMasterOptions(mergeFeeMasterOptions(activeMasters, restoredRows));
        setRows(restoredRows);
        setHeader(restoredHeader);
        setDisbursement(restoredDisbursement);
        setOperationsFeeHeaderId(savedHeaderId);
        setNotes(restoredNotes);
        latestPreviewKeyRef.current = savedHeaderId ? restoredManualRowsKey : '';
        savedStateRef.current = {
          manualRowsKey: restoredManualRowsKey,
          notes: restoredNotes,
        };
        savedSnapshotRef.current = {
          rows: cloneFeeRows(restoredRows),
          header: { ...restoredHeader },
          disbursement: { ...restoredDisbursement },
          notes: restoredNotes,
          headerId: savedHeaderId,
          manualRowsKey: restoredManualRowsKey,
          previewState: { status: savedHeaderId && restoredRows.length ? 'ready' : 'idle', error: '', errors: {} },
        };
        setRecordMode(savedHeaderId ? 'view' : 'new');
        setPreviewState({ status: savedHeaderId && restoredRows.length ? 'ready' : 'idle', error: '', errors: {} });
        setLoadState({ status: 'ready', error: '' });
      } catch (error) {
        if (!isMounted || requestId !== requestIdRef.current) return;
        const message = getFeesApiErrorMessage(error, 'Unable to load Fees data.');
        setLoadState({ status: 'error', error: message });
        toast.error(message);
      }
    };

    loadFees();
    return () => {
      isMounted = false;
      if (requestMode && requestIdRef.current === requestId) requestIdRef.current += 1;
      previewRequestIdRef.current += 1;
    };
  }, [agentCustomerId, applicationId, contextSignature, directApplicationProductDetailsId, furtherDisbursementRequestId, operationsUserId, profileError, profileLoading, reloadKey, requestMode]);

  useEffect(() => () => {
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
  }, []);

  useEffect(() => {
    if (loadState.status !== 'ready') return undefined;
    if (requestMode) return undefined;
    if (suppressPreviewRef.current) {
      suppressPreviewRef.current = false;
      return undefined;
    }

    const errors = validateFeeRows(rows);
    if (hasValidationErrors(errors)) {
      latestPreviewKeyRef.current = '';
      setPreviewState({ status: 'invalid', error: errorSummary(errors), errors });
      return undefined;
    }

    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    const requestId = ++previewRequestIdRef.current;
    setPreviewState({ status: 'pending', error: '', errors: {} });
    previewTimerRef.current = setTimeout(async () => {
      try {
        const payload = buildFeesPayload({
          agentCustomerId,
          applicationProductDetailsId: resolvedApplicationProductDetailsId,
          createdBy: operationsUserId,
          notes,
          rows,
        });
        const response = await operationsFeesService.preview(payload);
        if (requestId !== previewRequestIdRef.current) return;
        const normalized = mapFeesResponse(response);
        setRows((currentRows) => mergePreviewDerivedValues(currentRows, normalized.lines));
        setHeader(getHeaderTotals(normalized.header));
        setDisbursement(getDisbursementValues(normalized));
        if (normalized.header?.operationsFeeHeaderId ?? normalized.header?.OperationsFeeHeaderId) {
          setOperationsFeeHeaderId(normalized.header.operationsFeeHeaderId ?? normalized.header.OperationsFeeHeaderId);
        }
        latestPreviewKeyRef.current = manualRowsKey;
        setPreviewState({ status: 'ready', error: '', errors: {} });
      } catch (error) {
        if (requestId !== previewRequestIdRef.current) return;
        latestPreviewKeyRef.current = '';
        const message = getFeesApiErrorMessage(error, 'Fee preview failed.');
        setPreviewState({ status: 'error', error: message, errors: {} });
        toast.error(message);
      }
    }, 400);

    return () => {
      if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    };
  }, [agentCustomerId, loadState.status, manualRowsKey, notes, operationsUserId, previewRetryKey, requestMode, resolvedApplicationProductDetailsId]);

  const updateRow = (rowKey, field, value, relatedFeeName, metadata = {}) => {
    if (workflowLocked) return;
    if (requestMode) {
      setHeader(EMPTY_HEADER);
      setDisbursement({ grossDisbursementAmount: null, totalApplicableFeeDeduction: null, finalNetDisbursementAmount: null });
    }
    setRows((currentRows) => currentRows.map((row) => (
        row.rowKey === rowKey
        ? clearDerivedValues({
          ...row,
          [field]: value,
          ...(field === 'feeId' ? { feeName: relatedFeeName || '' } : {}),
          ...(field === 'gstTreatment' ? { gstPercent: String(getDefaultGstPercent(value)) } : {}),
          ...(field === 'feeScheduleMethod' ? { feeScheduleMethodLegacy: metadata.feeScheduleMethodLegacy === true } : {}),
        })
        : row
    )));
  };

  const addFeeRow = () => {
    if (addFeeLineDisabled || workflowLocked) return;
    previewRequestIdRef.current += 1;
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    setRows((currentRows) => [...currentRows.map(clearDerivedValues), createEmptyFeeRow()]);
    latestPreviewKeyRef.current = '';
    setHeader(EMPTY_HEADER);
    setDisbursement({ grossDisbursementAmount: null, totalApplicableFeeDeduction: null, finalNetDisbursementAmount: null });
  };

  const removeFeeRow = (rowKey) => {
    if (workflowLocked) return;
    previewRequestIdRef.current += 1;
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    latestPreviewKeyRef.current = '';
    setRows((currentRows) => currentRows.filter((row) => row.rowKey !== rowKey).map(clearDerivedValues));
    setHeader(EMPTY_HEADER);
    setDisbursement({ grossDisbursementAmount: null, totalApplicableFeeDeduction: null, finalNetDisbursementAmount: null });
    setPreviewState({ status: 'idle', error: '', errors: {} });
  };

  const handleEdit = () => {
    if (loadState.status !== 'ready' || workflowStatus !== 'ready') return;
    if (checkerEditAllowed) setCheckerEditMode(true);
    if (makerCanEdit || checkerEditAllowed) setRecordMode('edit');
  };

  const handleCancel = () => {
    const snapshot = savedSnapshotRef.current;
    if (!snapshot) return;
    previewRequestIdRef.current += 1;
    if (previewTimerRef.current) clearTimeout(previewTimerRef.current);
    setRows(cloneFeeRows(snapshot.rows));
    setHeader({ ...snapshot.header });
    setDisbursement({ ...snapshot.disbursement });
    setNotes(snapshot.notes);
    setOperationsFeeHeaderId(snapshot.headerId);
    latestPreviewKeyRef.current = snapshot.headerId ? snapshot.manualRowsKey : '';
    savedStateRef.current = { manualRowsKey: snapshot.manualRowsKey, notes: snapshot.notes };
    setPreviewState({ ...snapshot.previewState });
    setSaveState({ saving: false, error: '' });
    setCheckerEditMode(false);
    setRecordMode(snapshot.headerId ? 'view' : 'new');
  };

  const requestContinuationBlocked = requestMode && (loadState.status !== 'ready' || rows.length > 0 || clearState.saving
    || !furtherDisbursementRequestId || !(agentCustomerId || applicationId)
    || !(resolvedApplicationProductDetailsId || directApplicationProductDetailsId || contextProductId));

  const handleContinue = () => {
    if (requestContinuationBlocked) return;
    navigate(buildContextRoute(ROUTES.MAKER_REPAYMENT_SCHEDULE));
  };

  const handleClearRequestDraft = async () => {
    if (!requestMode || !canClearRequestFees || !furtherDisbursementRequestId || loadState.status !== 'ready'
      || rows.length === 0 || clearInProgressRef.current) return;
    const activeLoad = requestIdRef.current;
    clearInProgressRef.current = true;
    setClearState({ saving: true, error: '' });
    try {
      await loadFurtherDisbursementEligibility(agentCustomerId, resolvedApplicationProductDetailsId || directApplicationProductDetailsId || contextProductId);
      await operationsFurtherDisbursementService.updateRequestFees(furtherDisbursementRequestId, { lines: [] });
      const response = await operationsFurtherDisbursementService.getRequestFees(furtherDisbursementRequestId);
      const persistedLines = getRequestDraftLines(response);
      if (persistedLines.length !== 0) throw new Error('The existing fee draft has not been cleared.');
      if (activeLoad !== requestIdRef.current) return;
      const { baseline } = getRequestParts(response);
      if (hasData(baseline)) {
        const normalizedBaseline = mapFeesResponse(baseline);
        setBaselineRows(normalizedBaseline.lines);
        setBaselineHeader(getHeaderTotals(normalizedBaseline.header));
      }
      setRows([]);
      setDisbursement(getRequestDisbursementValues(response));
      setHeader(EMPTY_HEADER);
      savedStateRef.current = { manualRowsKey: getManualRowsSignature([]), notes: '' };
      setNotes('');
      setClearState({ saving: false, error: '' });
    } catch (error) {
      if (activeLoad === requestIdRef.current) {
        setClearState({ saving: false, error: getFeesApiErrorMessage(error, 'Unable to clear the existing fee draft.') });
      }
    } finally {
      clearInProgressRef.current = false;
    }
  };

  const handleSave = async () => {
    if (requestMode) return;
    if (workflowLocked) {
      toast.error('This application is read-only under its current workflow status.');
      return;
    }
    if (recordMode === 'view' || (recordMode === 'edit' && !hasUnsavedChanges)) return;
    const currentErrors = validateFeeRows(rows, { validateAgainstPreview: true });
    if (hasValidationErrors(currentErrors)) {
      setPreviewState((current) => ({ ...current, status: 'invalid', error: errorSummary(currentErrors), errors: currentErrors }));
      toast.error(errorSummary(currentErrors) || 'Please correct the highlighted Fees fields.');
      return;
    }
    if (previewState.status === 'pending' || !previewReadyForCurrentState) {
      toast.error('Wait for the latest fee preview to complete before saving.');
      return;
    }
    if (saveState.saving) return;

    setSaveState({ saving: true, error: '' });
    try {
      const feesPayload = buildFeesPayload({
        agentCustomerId,
        applicationProductDetailsId: resolvedApplicationProductDetailsId,
        createdBy: operationsUserId,
        notes,
        rows,
      });
      const response = await operationsFeesService.save(feesPayload);
      const persistedResponse = await operationsFeesService.getByCustomer(agentCustomerId, resolvedApplicationProductDetailsId);
      if (!persistedResponse) throw new Error('Fees were saved, but persistence verification returned no saved record.');
      const normalized = mapFeesResponse(persistedResponse || response);
      const persistedHeader = getHeaderTotals(normalized.header);
      const persistedDisbursement = getDisbursementValues(normalized);
      setRows(normalized.lines);
      setHeader(persistedHeader);
      setDisbursement(persistedDisbursement);
      const savedHeaderId = validId(normalized.header?.operationsFeeHeaderId ?? normalized.header?.OperationsFeeHeaderId);
      setOperationsFeeHeaderId(savedHeaderId);
      setNotes(normalized.header?.notes ?? normalized.header?.Notes ?? notes);
      latestPreviewKeyRef.current = getManualRowsSignature(normalized.lines);
      const savedNotes = normalized.header?.notes ?? normalized.header?.Notes ?? notes;
      if (!savedHeaderId) throw new Error('Fees were saved, but the persistence response did not contain a valid fee header ID.');
      savedSnapshotRef.current = {
        rows: cloneFeeRows(normalized.lines),
        header: { ...persistedHeader },
        disbursement: { ...persistedDisbursement },
        notes: savedNotes,
        headerId: savedHeaderId,
        manualRowsKey: getManualRowsSignature(normalized.lines),
        previewState: { status: normalized.lines.length ? 'ready' : 'idle', error: '', errors: {} },
      };
      savedStateRef.current = {
        manualRowsKey: getManualRowsSignature(normalized.lines),
        notes: savedNotes,
      };
      markScheduleBasisChanged(
        agentCustomerId,
        resolvedApplicationProductDetailsId,
        { feesSignature: getManualRowsSignature(normalized.lines) },
        'fees'
      );
      setPreviewState({ status: normalized.lines.length ? 'ready' : 'idle', error: '', errors: {} });
      setSaveState({ saving: false, error: '' });
      setRecordMode('view');
      if (isCheckerMode) setCheckerEditMode(false);
      toast.success('Fees saved successfully.');
      if (!isCheckerMode) navigate(buildContextRoute(ROUTES.MAKER_REPAYMENT_SCHEDULE));
    } catch (error) {
      const message = getFeesApiErrorMessage(error, 'Unable to save Fees.');
      setSaveState({ saving: false, error: message });
      toast.error(message);
    }
  };

  const loanInformation = [
    ['Loan Type', application?.loanProductName || application?.LoanProductName || '—'],
    ['Loan Reference No.', application?.loanAccountNumber || application?.LoanAccountNumber || '—'],
    ['Customer Name', application?.fullName || '—'],
    ['Agent Customer ID', application?.agentCustomerId || '—'],
    ['Application Product ID', resolvedApplicationProductDetailsId || '—'],
    ['Operations Staff ID', operationsUserId || '—'],
  ];
  const summaryCards = [
    ['Total Calculated Fee', header.totalCalculatedFee],
    ['Total Paid', header.totalTotPaid],
    ['GST Amount', header.totalNetGst],
    ['Total Remaining', header.totalTotRemaining],
  ];
  const isSaveDisabled = loadState.status !== 'ready'
    || saveState.saving
    || recordMode === 'view'
    || (recordMode === 'edit' && !hasUnsavedChanges)
    || (!requestMode && (previewState.status === 'pending' || previewState.status === 'error' || !previewReadyForCurrentState))
    || hasValidationErrors(requestMode && !previewReadyForCurrentState ? validationErrors : saveValidationErrors);

  return (
    <OperationsLayout title="Fees" subtitle="Operations Maker workflow">
      <div className="operations-fees-page">
        <OperationsWorkflowSteps
          activeStepId="fees"
          applicationId={applicationId}
          completedStepIds={operationsFeeHeaderId ? ['fees'] : []}
          roleCode={roleCode}
          onNavigate={(route) => {
            const loanBasicRoute = getOperationsWorkflowRoute(ROUTES.MAKER_LOAN_BASIC_DETAILS, roleCode);
            if (requestMode && (clearState.saving || (requestContinuationBlocked && route !== loanBasicRoute))) {
              toast.error(rows.length > 0 ? 'Clear the existing fee draft before continuing.' : 'Wait until request fees are verified.');
              return;
            }
            if (confirmNavigation()) navigate(buildContextRoute(route));
          }}
        />

        <section className="operations-fees-section operations-fees-loan-summary" aria-label="Loan summary">
          <dl className="operations-fees-information-grid">
            {loanInformation.slice(0, 3).map(([label, value]) => <div className="operations-fees-information-item" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>
        </section>

        {loadState.status === 'loading' && <div className="operations-fees-state" role="status">Loading Fee Master and saved Fees...</div>}
        {loadState.status === 'error' && <div className="operations-fees-state operations-fees-state--error" role="alert"><span>{loadState.error}</span><button type="button" className="operations-fees-button operations-fees-button--secondary" onClick={() => setReloadKey((value) => value + 1)}><RefreshCw size={15} aria-hidden="true" /> Retry</button></div>}

        {requestMode && loadState.status === 'ready' && (
          <section className="operations-fees-section" aria-labelledby="operations-fees-baseline-details">
            <div className="operations-fees-section-heading">
              <h2 id="operations-fees-baseline-details">Approved Fees — Historical</h2>
            </div>
            <FeesTable
              rows={baselineRows}
              feeOptions={masterOptions}
              selectedFeeIds={new Set()}
              errors={{}}
              disabled
              historical
              emptyMessage="No approved fee lines."
            />
            <div className="operations-fees-metrics" aria-label="Approved fee totals">
              {[
                ['Total Calculated Fee', baselineHeader.totalCalculatedFee],
                ['Total Paid', baselineHeader.totalTotPaid],
                ['GST Amount', baselineHeader.totalNetGst],
                ['Total Remaining', baselineHeader.totalTotRemaining],
              ].map(([label, value]) => (
                <div className="operations-fees-metric" key={label}><span>{label}</span><strong>{formatCurrency(value)}</strong></div>
              ))}
            </div>
          </section>
        )}

        {requestMode && loadState.status === 'ready' && (
          <div className="operations-fees-state" role="status">
            All applicable loan fees are deducted during the first disbursement. No additional fees apply.
          </div>
        )}
        {requestMode && loadState.status === 'ready' && rows.length > 0 && (
          <div className="operations-fees-state operations-fees-state--error" role="alert">
            <span>An existing fee draft must be cleared before continuing.</span>
            {canClearRequestFees ? (
              <button type="button" className="operations-fees-button operations-fees-button--secondary" onClick={handleClearRequestDraft} disabled={clearState.saving}>
                {clearState.saving ? 'Clearing…' : 'Clear Existing Fee Draft'}
              </button>
            ) : <span>Only an authorized user can clear this draft.</span>}
          </div>
        )}
        {requestMode && clearState.error && <div className="operations-fees-state operations-fees-state--error" role="alert">{clearState.error}</div>}

        {!requestMode && <section className="operations-fees-section" aria-labelledby="operations-fees-details">
          <div className="operations-fees-section-heading operations-fees-section-heading--actions">
            <div><h2 id="operations-fees-details">{requestMode ? 'Current Tranche Fee Details' : 'Fee Details'}</h2></div>
             <div className="operations-fees-section-actions">
               <button type="button" className="operations-fees-button operations-fees-button--secondary" onClick={addFeeRow} disabled={addFeeLineDisabled}><Plus size={15} aria-hidden="true" /> Add Fee Line</button>
               {loadState.status === 'ready' && unusedActiveFeeOptions.length === 0 && <span className="operations-fees-helper">All available fee types have been added.</span>}
             </div>
          </div>
          <FeesTable rows={rows} feeOptions={masterOptions} selectedFeeIds={selectedFeeIds} errors={validationErrors} onChange={updateRow} onRemove={removeFeeRow} disabled={controlsDisabled} emptyMessage={loadState.status === 'ready' ? 'No saved fee lines. Use Add Fee Line to begin.' : ''} />
        </section>}

        {!requestMode && (previewState.status === 'pending' || previewState.status === 'invalid' || previewState.status === 'error') && (
          <div className="operations-fees-preview-status" role={previewState.status === 'error' ? 'alert' : 'status'}>
            {previewState.status === 'pending' && <span>Calculating latest Fees...</span>}
            {previewState.status === 'invalid' && <span>{previewState.error || 'Correct the highlighted fields before preview.'}</span>}
            {previewState.status === 'error' && (
              <>
                <span>{previewState.error || 'The latest fee preview is not current.'}</span>
                <button
                  type="button"
                  className="operations-fees-button operations-fees-button--secondary"
                  onClick={() => setPreviewRetryKey((value) => value + 1)}
                >
                  Retry Preview
                </button>
              </>
            )}
          </div>
        )}

        <section className="operations-fees-totals" aria-label="Fees and disbursement totals">
          <div className="operations-fees-totals-panel">
            <div className="operations-fees-totals-heading">
              <h3>{requestMode ? 'Current Tranche Disbursement' : 'Disbursement'}</h3>
            </div>
            <div className="operations-fees-formula" role="group" aria-label="Disbursement Summary">
              <div className="operations-fees-formula-item">
                <span>Gross Disbursement Amount</span>
                <strong>{formatCurrency(disbursement.grossDisbursementAmount)}</strong>
              </div>
              <span className="operations-fees-formula-op" aria-hidden="true">−</span>
              <div className="operations-fees-formula-item">
                <span>Applicable Fee Deduction</span>
                <strong>{formatCurrency(disbursement.totalApplicableFeeDeduction)}</strong>
              </div>
              <span className="operations-fees-formula-op" aria-hidden="true">=</span>
              <div className="operations-fees-formula-item operations-fees-formula-item--result">
                <span>Final Net Disbursement Amount</span>
                <strong>{formatCurrency(disbursement.finalNetDisbursementAmount)}</strong>
              </div>
            </div>
          </div>

          {!requestMode && <div className="operations-fees-totals-panel" aria-label="Financial summary">
            <div className="operations-fees-totals-heading">
              <h3>{requestMode ? 'Current Tranche Fee Totals' : 'Fee Totals'}</h3>
            </div>
            <div className="operations-fees-metrics">
              {summaryCards.map(([label, value]) => (
                <div className="operations-fees-metric" key={label}>
                  <span>{label}</span>
                  <strong>{formatCurrency(value)}</strong>
                </div>
              ))}
            </div>
          </div>}
        </section>

        <footer className="operations-fees-footer">
          {saveState.error && <div className="operations-fees-save-error" role="alert">{saveState.error}</div>}
          <div className="operations-fees-actions operations-fees-actions--navigation">
            <button type="button" className="operations-fees-button operations-fees-button--secondary" disabled={requestMode && clearState.saving} onClick={() => confirmNavigation() && navigate(buildContextRoute(ROUTES.MAKER_LOAN_BASIC_DETAILS))}>
              <ArrowLeft size={16} aria-hidden="true" /> Back
            </button>
            {requestMode ? (
              <button type="button" className="operations-fees-button operations-fees-button--primary" onClick={handleContinue} disabled={requestContinuationBlocked}>Continue <ArrowRight size={16} aria-hidden="true" /></button>
            ) : (
              <>
                {(recordMode === 'view' || recordMode === 'new') && (makerCanEdit || checkerEditAllowed) && <button type="button" className="operations-fees-button operations-fees-button--secondary" onClick={handleEdit}>Edit</button>}
                {recordMode === 'edit' && <button type="button" className="operations-fees-button operations-fees-button--secondary" onClick={handleCancel} disabled={saveState.saving}>Cancel</button>}
                <button type="button" className="operations-fees-button operations-fees-button--primary" onClick={handleSave} disabled={isSaveDisabled}>
                  {saveState.saving ? 'Saving…' : (isCheckerMode ? 'Save Changes' : 'Save & Continue')} <ArrowRight size={16} aria-hidden="true" />
                </button>
                {recordMode === 'view' && <button type="button" className="operations-fees-button operations-fees-button--primary" onClick={handleContinue}>Continue <ArrowRight size={16} aria-hidden="true" /></button>}
              </>
            )}
          </div>
        </footer>
      </div>
    </OperationsLayout>
  );
}

export default function Fees() {
  const { isFurtherDisbursement } = useOperationsApplication();
  return <InitialFees requestMode={isFurtherDisbursement} />;
}
