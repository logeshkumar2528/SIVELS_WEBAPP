import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import backOfficeService from '../../../../../back_office/src/back-office/api/backOfficeService';
import approvalDocumentService from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import { LOGIN_PATH } from '../../../../../../Core/src/auth/authEvents';
import { buildApplicationRoute, getOperationsWorkflowRoute, ROUTES } from '../../../config/routeConfig';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import OperationsWorkflowSteps from '../../../components/OperationsWorkflowSteps';
import OperationsLayout from '../../../layouts/OperationsLayout';
import { mastersLookupService, resolveFrequencyPeriodMonths } from '../../../services/mastersLookupService';
import {
  getApiErrorMessage,
  operationsLoanBasicDetailsService,
} from '../../../services/operationsLoanBasicDetailsService';
import { operationsCovenantDetailsService } from '../../../services/operationsCovenantDetailsService';
import operationsRepaymentScheduleService from '../../../services/operationsRepaymentScheduleService';
import { markScheduleBasisChanged } from '../../../services/operationsScheduleFreshness';
import {
  buildLoanBasicDetailsPayload,
  buildPenaltyPayload,
  deriveNextFrequencyDate,
  getCreatedByUserId,
  getRecordId,
  mapLoanBasicDetailsToForm,
  mapPenaltyToForm,
  validateLoanBasicDetailsForm,
} from './loanBasicDetailsPayload';
import './LoanBasicDetails.css';

const INITIAL_FORM = {
  division: '',
  currency: '',
  applicationNumber: '',
  customerName: '',
  loanStartDate: '',
  loanReferenceNumber: '',
  interestCapsBasis: '',
  applicationRequestCode: '',
  loanBranchId: '',
  product: '',
  disbursementAmount: '',
  netLoanAmount: '',
  totalDisbursements: '',
  repaymentMode: '',
  salesExecutive: '',
  sourcingType: '',
  loanPurpose: '',
  dsaDma: '',
  salesManager: '',
  loanFlagId: '',
  loanAmount: '',
  remainingDisbursementAmount: '',
  installmentCount: '',
  interestRateType: '',
  allowBpi: false,
  baseRate: '',
  scheduleMethodId: '',
  interestFrequency: '',
  capitalizationFrequency: '',
  repaymentFrequency: '',
  emiDayMasterId: '',
  emiDayOfMonth: '',
  maturityDate: '',
  bpiTreatmentId: '',
  interestRate: '',
  margin: '',
  nextInterestFrequencyDate: '',
  nextCapitalizationFrequencyDate: '',
  nextPaymentFrequencyDate: '',
  penaltyApplicable: false,
  includeGraceDaysInPenaltyCalculation: false,
  penaltyType: '',
  chargeCalculatedOn: '',
  penaltyRate: '',
  gracePeriodDays: '',
  allowWaivers: false,
  maximumWaiverPercentage: '',
};

const EMPTY_OPTIONS = [];
const FORMATTED_AMOUNT_FIELDS = new Set([
  'loanAmount',
  'disbursementAmount',
  'netLoanAmount',
  'totalDisbursements',
  'remainingDisbursementAmount',
]);

function normalizeAmountInput(value, allowNegative = false) {
  const source = String(value ?? '');
  const isNegative = allowNegative && /^\s*-/.test(source);
  const sanitized = source.replace(/,/g, '').replace(/[^\d.]/g, '');
  const decimalIndex = sanitized.indexOf('.');
  if (decimalIndex === -1) return `${isNegative ? '-' : ''}${sanitized}`;

  return `${isNegative ? '-' : ''}${sanitized.slice(0, decimalIndex)}.${sanitized.slice(decimalIndex + 1).replace(/\./g, '')}`;
}

function formatIndianAmount(value, allowNegative = false) {
  const rawValue = normalizeAmountInput(value, allowNegative);
  const isNegative = rawValue.startsWith('-');
  const unsignedValue = isNegative ? rawValue.slice(1) : rawValue;
  if (!unsignedValue) return isNegative ? '-' : '';

  const decimalIndex = unsignedValue.indexOf('.');
  const integerPart = decimalIndex === -1 ? unsignedValue : unsignedValue.slice(0, decimalIndex);
  const fractionPart = decimalIndex === -1 ? null : unsignedValue.slice(decimalIndex + 1);
  const integerDigits = (integerPart || '0').replace(/^0+(?=\d)/, '');
  const lastThree = integerDigits.slice(-3);
  const prefix = integerDigits.slice(0, -3);
  const prefixGroups = [];
  for (let end = prefix.length; end > 0; end -= 2) {
    prefixGroups.unshift(prefix.slice(Math.max(0, end - 2), end));
  }
  const groupedPrefix = prefixGroups.join(',');
  const groupedInteger = groupedPrefix ? `${groupedPrefix},${lastThree}` : lastThree;

  const formatted = fractionPart === null ? groupedInteger : `${groupedInteger}.${fractionPart}`;
  return `${isNegative ? '-' : ''}${formatted}`;
}

function preventInvalidAmountKey(event, allowNegative = false) {
  if (event.ctrlKey || event.metaKey) return;
  if (['Backspace', 'Delete', 'Tab', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  if (allowNegative && event.key === '-' && event.currentTarget.selectionStart === 0 && !String(event.currentTarget.value).includes('-')) return;
  if (!/^[\d.]$/.test(event.key)) event.preventDefault();
}

const INITIAL_AUTO_FILL_IDS = {
  customerId: null,
  loanTypeId: null,
  loanProductId: null,
  branchId: null,
  loanPurposeId: null,
  applicationProductDetailsId: null,
  loanAccountNumber: '',
  operationsStatus: '',
  assignedMakerStaffId: null,
  profileImagePath: '',
  rmId: null,
  salesExecutiveRmId: null,
  salesManagerRmId: null,
  agentId: null,
  creatorRole: '',
  creatorId: null,
  sourceSourcingChannelId: null,
  sourceSourcingChannelName: '',
  resolvedSourcingChannelId: null,
};

const AUTO_FILL_FIELDS = [
  'customerName',
  'product',
  'loanAmount',
  'loanReferenceNumber',
  'applicationRequestCode',
  'applicationNumber',
  'loanPurpose',
  'interestRate',
  'salesExecutive',
  'salesManager',
  'dsaDma',
  'sourcingType',
];

const PLACEHOLDER_VALUES = new Set(['', 'n/a', 'na', 'nil', 'not available', 'null', 'undefined', '—', '-']);

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    const value = record[key];
    if (value === undefined || value === null) continue;
    if (typeof value === 'string' && PLACEHOLDER_VALUES.has(value.trim().toLowerCase())) continue;
    if (String(value).trim() === '') continue;
    return value;
  }
  return null;
}

function firstRecord(value) {
  return Array.isArray(value) ? value[0] || null : value || null;
}

function sameIdentifier(left, right) {
  if (left === undefined || left === null || right === undefined || right === null) return false;
  return String(left).trim() === String(right).trim();
}

function dateInputValue(value) {
  if (value === undefined || value === null || String(value).trim() === '') return '';
  const text = String(value).trim();
  const datePart = text.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/);
  if (datePart) return `${datePart[1]}-${datePart[2]}-${datePart[3]}`;

  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  return [parsed.getFullYear(), String(parsed.getMonth() + 1).padStart(2, '0'), String(parsed.getDate()).padStart(2, '0')].join('-');
}

function localDateInputValue() {
  const today = new Date();
  return [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
}

function normalizedRole(value) {
  return String(value ?? '').trim().toLowerCase();
}

function formatNameWithCode(name, code) {
  const cleanName = String(name ?? '').trim();
  const cleanCode = String(code ?? '').trim();
  if (!cleanName) return '';
  return cleanCode ? `${cleanName} (${cleanCode})` : cleanName;
}

function channelDescriptor(record) {
  return [
    readValue(record, 'sourcingChannelName', 'SourcingChannelName', 'sourcingChannel', 'SourcingChannel', 'channelName', 'ChannelName'),
    readValue(record, 'sourcingChannelCode', 'SourcingChannelCode', 'channelCode', 'ChannelCode'),
  ]
    .filter((value) => value != null)
    .join(' ')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, '');
}

function isAgentChannel(record) {
  const descriptor = channelDescriptor(record);
  return descriptor.includes('agent') || descriptor.includes('fieldagent');
}

function isRmChannel(record) {
  const descriptor = channelDescriptor(record);
  return !isAgentChannel(record) && (
    descriptor.includes('rm') ||
    descriptor.includes('relationshipmanager') ||
    descriptor.includes('direct')
  );
}

function finiteNumber(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function validInterestRate(value) {
  const number = finiteNumber(value);
  return number !== null && number > 0 ? number : null;
}

function isActiveDisbursement(record) {
  return record?.isActive !== false && record?.IsActive !== false;
}

function recordedFirstDisbursementState(records, applicationProductDetailsId) {
  if (!Array.isArray(records)) return null;
  if (!records.length) return false;

  const unscopedRecord = records.some((record) =>
    readValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId') == null
  );
  if (unscopedRecord) return null;

  return records.some((record) => {
    const recordProductId = readValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    const amount = finiteNumber(readValue(record, 'disbursementAmount', 'DisbursementAmount'));
    return (
      sameIdentifier(recordProductId, applicationProductDetailsId) &&
      isActiveDisbursement(record) &&
      amount !== null &&
      amount > 0
    );
  });
}

const SECTIONS = [
  {
    id: 'key-details',
    title: 'Key Details',
    fields: [
      { name: 'division', label: 'Division', type: 'select', required: true, optionsKey: 'divisions' },
      { name: 'loanReferenceNumber', label: 'Loan Reference No.', type: 'text', required: true, readOnly: true },
      { name: 'product', label: 'Loan Type', type: 'select', required: true, readOnly: true },
      { name: 'interestCapsBasis', label: 'Interest Days Basis', type: 'select', required: true, optionsKey: 'dayBases' },
      { name: 'currency', label: 'Currency', type: 'select', required: true, optionsKey: 'currencies' },
      { name: 'loanBranchId', label: 'Loan Branch', type: 'select', required: true, optionsKey: 'loanBranches' },
      { name: 'customerName', label: 'Customer', type: 'select', required: true, readOnly: true },
      { name: 'applicationRequestCode', label: 'Application Request Date', type: 'date', readOnly: true },
      { name: 'loanStartDate', label: 'Loan Start Date', type: 'date', required: true },
      { name: 'netLoanAmount', label: 'Net Loan Amount', type: 'number', readOnly: true },
      { name: 'disbursementAmount', label: 'First Disbursement Amount', type: 'number', required: true },
      { name: 'totalDisbursements', label: 'Total Disbursements', type: 'number', readOnly: true },
      { name: 'loanAmount', label: 'Loan Amount', type: 'number', required: true, readOnly: true },
      { name: 'remainingDisbursementAmount', label: 'Remaining Disbursement Amount', type: 'number', readOnly: true },
    ],
  },
  {
    id: 'quick-disbursement',
    title: 'Quick Disbursement / Loan Information',
    fields: [
      { name: 'repaymentMode', label: 'Payment Method', type: 'select', required: true, optionsKey: 'paymentMethods' },
      { name: 'salesExecutive', label: 'Sales Executive', type: 'select', readOnly: true },
      { name: 'dsaDma', label: 'DSA / DMA', type: 'select', readOnly: true },
      { name: 'sourcingType', label: 'Sourcing Type', type: 'select', required: true, readOnly: true },
      { name: 'salesManager', label: 'Sales Manager', type: 'select', readOnly: true },
      { name: 'loanPurpose', label: 'Loan Purpose', type: 'select', required: true, readOnly: true },
      { name: 'applicationNumber', label: 'Application Number', type: 'text', required: true, readOnly: true },
      {
        name: 'loanFlagId',
        label: 'Loan Flag',
        type: 'select',
        optionsKey: 'loanFlags',
      },
    ],
  },
  {
    id: 'payment-details',
    title: 'Payment Details',
    fields: [
      { name: 'installmentCount', label: 'Number of Installments', type: 'number', required: true, readOnly: true },
      { name: 'interestRateType', label: 'Interest Rate Type', type: 'select', required: true, optionsKey: 'interestTypes' },
      { name: 'bpiTreatmentId', label: 'BPI Treatment', type: 'select', required: true, optionsKey: 'bpiTreatments' },
      { name: 'allowBpi', label: 'Allow BPI', type: 'checkbox' },
      { name: 'interestRate', label: 'Actual Interest Rate (%)', type: 'number', required: true },
      { name: 'baseRate', label: 'Base Rate (%)', type: 'number' },
      { name: 'margin', label: 'Margin (%)', type: 'number', readOnly: true },
      { name: 'scheduleMethodId', label: 'Schedule Method', type: 'select', required: true, optionsKey: 'scheduleMethods' },
      { name: 'interestFrequency', label: 'Interest Frequency', type: 'select', required: true, optionsKey: 'frequencies', disabled: true },
      { name: 'nextInterestFrequencyDate', label: 'Next Interest Frequency Date', type: 'date', disabled: true },
      {
        name: 'capitalizationFrequency',
        label: 'Capitalization Frequency',
        type: 'select',
        required: true,
        optionsKey: 'frequencies',
        disabled: true,
      },
      { name: 'nextCapitalizationFrequencyDate', label: 'Next Capitalization Frequency Date', type: 'date', disabled: true },
      {
        name: 'repaymentFrequency',
        label: 'Payment Frequency',
        type: 'select',
        required: true,
        optionsKey: 'frequencies',
      },
      { name: 'nextPaymentFrequencyDate', label: 'Next Payment Frequency Date', type: 'date' },
      { name: 'emiDayMasterId', label: 'EMI Day', type: 'select', required: true, optionsKey: 'emiDays' },
      { name: 'maturityDate', label: 'Maturity Date', type: 'date', readOnly: true },
    ],
  },
  {
    id: 'overdue-penalty-details',
    title: 'Overdue Penalty Details',
    fields: [
      { name: 'penaltyApplicable', label: 'Apply Overdue Penalty', type: 'checkbox' },
      { name: 'includeGraceDaysInPenaltyCalculation', label: 'Include Grace Days in Penalty Calculation', type: 'checkbox' },
      { name: 'gracePeriodDays', label: 'Grace Days', type: 'number' },
      { name: 'chargeCalculatedOn', label: 'Charge Calculated On', type: 'text' },
      { name: 'penaltyRate', label: 'Charge Amount / %', type: 'number' },
      { name: 'allowWaivers', label: 'Allow Waivers', type: 'checkbox' },
      { name: 'maximumWaiverPercentage', label: 'Max Waiver %', type: 'number' },
    ],
  },
];

function Field({ field, value, onChange, options = EMPTY_OPTIONS }) {
  const isFormattedAmount = FORMATTED_AMOUNT_FIELDS.has(field.name);
  const allowNegative = field.name === 'disbursementAmount';
  const displayValue = isFormattedAmount ? formatIndianAmount(value, allowNegative) : value;

  if (field.type === 'radio-group') {
    const selected = value == null ? '' : String(value);

    return (
      <fieldset
        className={[
          'operations-loan-checkbox-group',
          field.fullWidth ? 'operations-loan-field--full' : '',
        ]
          .join(' ')
          .trim()}
      >
        <legend className="operations-loan-field-label">
          {field.label}
          {field.required && <span className="operations-loan-required">*</span>}
        </legend>
        <div className="operations-loan-checkbox-group-options">
          {options.length ? (
            options.map((option) => (
              <label key={option.value} className="operations-loan-checkbox-field">
                <input
                  type="radio"
                  name={field.name}
                  value={option.value}
                  checked={selected === String(option.value)}
                  onChange={(event) => onChange(field.name, event.target.value)}
                />
                <span>{option.label}</span>
              </label>
            ))
          ) : (
            <span className="operations-loan-options-empty">No loan flags available</span>
          )}
        </div>
      </fieldset>
    );
  }

  if (field.type === 'checkbox') {
    return (
      <div className="operations-loan-field operations-loan-field--checkbox">
        <span className="operations-loan-field-label operations-loan-field-label--spacer" aria-hidden="true">
          &nbsp;
        </span>
        <label className="operations-loan-checkbox-control">
          <input
            type="checkbox"
            checked={Boolean(value)}
            disabled={field.disabled}
            onChange={(event) => onChange(field.name, event.target.checked)}
          />
          <span>{field.label}</span>
        </label>
      </div>
    );
  }

  if (field.type === 'radio') {
    return (
      <fieldset className="operations-loan-radio-field">
        <legend>{field.label}</legend>
        <label>
          <input
            type="radio"
            name={field.name}
            value="yes"
            checked={value === 'yes'}
            onChange={(event) => onChange(field.name, event.target.value)}
          />
          Yes
        </label>
        <label>
          <input
            type="radio"
            name={field.name}
            value="no"
            checked={value === 'no'}
            onChange={(event) => onChange(field.name, event.target.value)}
          />
          No
        </label>
      </fieldset>
    );
  }

  return (
    <label className="operations-loan-field">
      <span className="operations-loan-field-label">
        {field.label}
        {field.required && <span className="operations-loan-required">*</span>}
      </span>
      {field.readOnly ? (
        <input
          className="operations-loan-control"
          type={isFormattedAmount || field.type === 'select' ? 'text' : field.type}
          inputMode={isFormattedAmount ? 'decimal' : undefined}
          value={displayValue == null ? '' : displayValue}
          readOnly
          disabled={field.disabled}
          aria-readonly="true"
        />
      ) : field.type === 'select' ? (
        <select
          className="operations-loan-control"
          value={value}
          disabled={field.disabled}
          onChange={(event) => onChange(field.name, event.target.value)}
        >
          <option value="">Select</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      ) : (
        <input
          className="operations-loan-control"
          type={isFormattedAmount ? 'text' : field.type}
          inputMode={isFormattedAmount ? 'decimal' : undefined}
          value={displayValue}
          disabled={field.disabled}
          onChange={(event) => onChange(field.name, isFormattedAmount ? normalizeAmountInput(event.target.value, allowNegative) : event.target.value)}
          onKeyDown={isFormattedAmount ? (event) => preventInvalidAmountKey(event, allowNegative) : undefined}
        />
      )}
    </label>
  );
}

export default function LoanBasicDetails() {
  const navigate = useNavigate();
  const {
    applicationId,
    application,
    makerCanEdit,
    checkerCanEdit,
    roleCode,
    workflowStatus,
  } = useOperationsApplication();
  const workflowRoute = (route) => getOperationsWorkflowRoute(route, roleCode);
  const isCheckerMode = roleCode === 'CHECKER';
  const [checkerEditMode, setCheckerEditMode] = useState(false);
  const checkerEditAllowed = isCheckerMode && checkerCanEdit;
  const canEditLoanBasic = makerCanEdit || (checkerEditAllowed && checkerEditMode);
  const workflowLocked = workflowStatus !== 'ready' || !canEditLoanBasic;
  const [form, setForm] = useState(INITIAL_FORM);
  const persistedFormRef = useRef(INITIAL_FORM);
  const autoFillIdsRef = useRef(INITIAL_AUTO_FILL_IDS);
  const [approvedTenureMonths, setApprovedTenureMonths] = useState(null);
  const [interestRateExplicit, setInterestRateExplicit] = useState(false);
  const [applicationDataState, setApplicationDataState] = useState({
    loading: false,
    error: '',
    unavailable: [],
  });
  const [autoFillRequest, setAutoFillRequest] = useState(0);
  const previousApplicationIdRef = useRef(null);
  const requestSequenceRef = useRef(0);
  const frequencyDateDerivationRef = useRef({ requestId: 0, baseline: null, skipInitial: false });
  const [masterOptions, setMasterOptions] = useState({
    divisions: [],
    paymentMethods: [],
    frequencies: [],
    loanFlags: [],
    currencies: [],
    dayBases: [],
    scheduleMethods: [],
    bpiTreatments: [],
    loanBranches: [],
    interestTypes: [],
    emiDays: [],
  });
  const [savedBasicId, setSavedBasicId] = useState(null);
  const [savedPenaltyId, setSavedPenaltyId] = useState(null);
  const [saveState, setSaveState] = useState({ saving: false, error: '', success: '' });
  const [scheduleNotice, setScheduleNotice] = useState('');
  const [activeScheduleState, setActiveScheduleState] = useState({ status: 'idle', schedule: null });
  const initialInterestRateRef = useRef(null);
  const interestRateEditedRef = useRef(false);
  const persistedScheduleMethodIdRef = useRef(null);
  const [firstDisbursementRecorded, setFirstDisbursementRecorded] = useState(null);
  const [marginPreviewActive, setMarginPreviewActive] = useState(false);

  useEffect(() => {
    let isMounted = true;

    const loadMasters = async () => {
      const [
        divisions,
        paymentMethods,
        frequencies,
        loanFlags,
        currencies,
        dayBases,
        scheduleMethods,
        bpiTreatments,
        loanBranches,
        interestTypes,
        emiDays,
      ] = await Promise.all([
        mastersLookupService.getDivisions().catch((error) => {
          console.error('Failed to load divisions:', error);
          return [];
        }),
        mastersLookupService.getPaymentMethods().catch((error) => {
          console.error('Failed to load payment methods:', error);
          return [];
        }),
        mastersLookupService.getFrequencies().catch((error) => {
          console.error('Failed to load frequencies:', error);
          return [];
        }),
        mastersLookupService.getLoanFlags().catch((error) => {
          console.error('Failed to load loan flags:', error);
          return [];
        }),
        mastersLookupService.getCurrencies().catch((error) => {
          console.error('Failed to load currencies:', error);
          return [];
        }),
        mastersLookupService.getDayBases().catch((error) => {
          console.error('Failed to load day bases:', error);
          return [];
        }),
        mastersLookupService.getScheduleMethods().catch((error) => {
          console.error('Failed to load schedule methods:', error);
          return [];
        }),
        mastersLookupService.getBPITreatments().catch((error) => {
          console.error('Failed to load BPI treatments:', error);
          return [];
        }),
        mastersLookupService.getLoanBranches().catch((error) => {
          console.error('Failed to load loan branches:', error);
          return [];
        }),
        mastersLookupService.getInterestTypes().catch((error) => {
          console.error('Failed to load interest types:', error);
          return [];
        }),
        mastersLookupService.getEmiDays().catch((error) => {
          console.error('Failed to load EMI days:', error);
          return [];
        }),
      ]);

      if (!isMounted) return;
      setMasterOptions({
        divisions,
        paymentMethods,
        frequencies,
        loanFlags,
        currencies,
        dayBases,
        scheduleMethods,
        bpiTreatments,
        loanBranches,
        interestTypes,
        emiDays,
      });
    };

    loadMasters();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    const requestId = ++requestSequenceRef.current;
    let isActive = true;
    frequencyDateDerivationRef.current = { requestId, baseline: null, skipInitial: false };
    const isNewApplication = previousApplicationIdRef.current !== applicationId;
    previousApplicationIdRef.current = applicationId;
    const agentCustomerId = application?.agentCustomerId || applicationId;

    setApprovedTenureMonths(null);
    setFirstDisbursementRecorded(null);

    if (isNewApplication) {
      setForm(INITIAL_FORM);
      autoFillIdsRef.current = INITIAL_AUTO_FILL_IDS;
      setSavedBasicId(null);
      setSavedPenaltyId(null);
      setInterestRateExplicit(false);
      setScheduleNotice('');
      initialInterestRateRef.current = null;
      interestRateEditedRef.current = false;
      persistedScheduleMethodIdRef.current = null;
      setMarginPreviewActive(false);
      setSaveState({ saving: false, error: '', success: '' });
      persistedFormRef.current = INITIAL_FORM;
      setCheckerEditMode(false);
    }

    const contextCustomerName = readValue(application, 'fullName', 'FullName');
    const contextApplicationNumber = readValue(application, 'customerCode', 'CustomerCode');
    const loanType = readValue(application, 'loanProductName', 'LoanProductName');
    const persistedLoanStartDate = dateInputValue(readValue(application, 'loanStartDate', 'LoanStartDate'));
    const appliedDate = dateInputValue(readValue(application, 'createdAt', 'CreatedAt'));
    const rmId = readValue(application, 'rmId', 'RmId', 'RMId');
    const rmName = readValue(application, 'rmName', 'RmName', 'RMName');
    const rmCode = readValue(application, 'rmCode', 'RmCode', 'RMCode');
    const agentId = readValue(application, 'agentId', 'AgentId');
    const agentName = readValue(application, 'agentName', 'AgentName');
    const agentCode = readValue(application, 'agentCode', 'AgentCode');
    const creatorRole = normalizedRole(readValue(application, 'createdByRole', 'CreatedByRole'));
    const creatorId = readValue(application, 'createdByUserId', 'CreatedByUserId');
    const validAgentCreator = creatorRole === 'agent' && sameIdentifier(creatorId, agentId);
    const rmDisplay = formatNameWithCode(rmName, rmCode);
    const dsaDisplay = validAgentCreator
      ? formatNameWithCode(agentName, agentCode)
      : creatorRole === 'rm'
        ? 'Direct RM'
        : '';
    const sourcingTypeDisplay = creatorRole === 'agent'
      ? 'Agent'
      : creatorRole === 'rm'
        ? 'RM'
        : '';
    const applicationDetails = {
      applicationProductDetailsId: readValue(application, 'applicationProductDetailsId', 'ApplicationProductDetailsId'),
      loanAccountNumber: readValue(application, 'loanAccountNumber', 'LoanAccountNumber') || '',
      operationsStatus: readValue(application, 'operationsStatus', 'OperationsStatus') || '',
      assignedMakerStaffId: readValue(application, 'assignedMakerStaffId', 'AssignedMakerStaffId'),
      profileImagePath: readValue(application, 'profileImagePath', 'ProfileImagePath') || '',
      rmId,
      salesExecutiveRmId: rmId,
      salesManagerRmId: rmId,
      agentId,
      creatorRole,
      creatorId,
    };
    const contextPatch = {};
    if (contextCustomerName != null) contextPatch.customerName = String(contextCustomerName);
    if (contextApplicationNumber != null) contextPatch.applicationNumber = String(contextApplicationNumber);
    if (loanType != null && !/^\d+$/.test(String(loanType).trim())) contextPatch.product = String(loanType);
    if (appliedDate) contextPatch.applicationRequestCode = appliedDate;
    contextPatch.salesExecutive = rmDisplay;
    contextPatch.salesManager = rmDisplay;
    contextPatch.dsaDma = dsaDisplay;
    contextPatch.sourcingType = sourcingTypeDisplay;

    const emptyAutoFill = AUTO_FILL_FIELDS.reduce((values, field) => ({ ...values, [field]: '' }), {});
    autoFillIdsRef.current = {
      ...INITIAL_AUTO_FILL_IDS,
      customerId: agentCustomerId || null,
      ...applicationDetails,
    };
    setForm((current) => {
      const next = { ...current, ...emptyAutoFill, ...contextPatch };
      if (isNewApplication || !current.loanStartDate) {
        next.loanStartDate = persistedLoanStartDate || localDateInputValue();
      }
      return next;
    });

    if (!agentCustomerId) {
      setApplicationDataState({
        loading: false,
        error: 'The selected application is unavailable. No application data was populated.',
        unavailable: [],
      });
      return () => {
        isActive = false;
      };
    }

    setApplicationDataState({ loading: true, error: '', unavailable: [] });

    const loadApplicationData = async () => {
      const results = await Promise.allSettled([
        backOfficeService.getApplicationProductDetailsByCustomer(agentCustomerId),
        approvalDocumentService.getLatestCreditDecision(agentCustomerId),
        approvalDocumentService.getLoanIdentifierByCustomer(agentCustomerId),
        operationsLoanBasicDetailsService.getPenaltyByCustomer(agentCustomerId),
      ]);

      if (!isActive || requestId !== requestSequenceRef.current) return;

      const [
        productDetailsResult,
        creditDecisionResult,
        loanIdentifierResult,
        opsPenaltyResult,
      ] = results;
      const unavailable = [];
      const nextForm = {};
      const nextIds = {
        ...INITIAL_AUTO_FILL_IDS,
        customerId: agentCustomerId || null,
        ...applicationDetails,
      };
      const contextAgentCustomerId = readValue(application, 'agentCustomerId', 'AgentCustomerId') || agentCustomerId;
      const contextApplicationProductDetailsId = applicationDetails.applicationProductDetailsId;

      if (contextCustomerName == null) unavailable.push('Customer details are unavailable; Customer remains empty.');

      if (productDetailsResult.status === 'fulfilled') {
        const productDetails = firstRecord(productDetailsResult.value);
        const returnedAgentCustomerId = readValue(productDetails, 'agentCustomerId', 'AgentCustomerId');
        const returnedApplicationProductDetailsId = readValue(
          productDetails,
          'applicationProductDetailsId',
          'ApplicationProductDetailsId'
        );
        const hasMatchingApplication =
          sameIdentifier(returnedAgentCustomerId, contextAgentCustomerId) &&
          returnedApplicationProductDetailsId != null &&
          (contextApplicationProductDetailsId == null
            || sameIdentifier(returnedApplicationProductDetailsId, contextApplicationProductDetailsId));

        if (hasMatchingApplication) {
          const loanPurposeName = readValue(productDetails, 'loanPurposeName', 'LoanPurposeName');
          const sourceSourcingChannelId = readValue(
            productDetails,
            'sourcingChannelId',
            'SourcingChannelId'
          );
          const sourceSourcingChannelName = readValue(
            productDetails,
            'sourcingChannelName',
            'SourcingChannelName',
            'sourcingChannel',
            'SourcingChannel',
            'channelName',
            'ChannelName'
          );
          nextIds.applicationProductDetailsId = returnedApplicationProductDetailsId;
          nextIds.loanPurposeId = readValue(productDetails, 'loanPurposeId', 'LoanPurposeId');
          nextIds.sourceSourcingChannelId = sourceSourcingChannelId;
          nextIds.sourceSourcingChannelName = sourceSourcingChannelName || '';

          const channelMatchesCreator = creatorRole === 'agent'
            ? isAgentChannel(productDetails)
            : creatorRole === 'rm'
              ? isRmChannel(productDetails)
              : false;
          if (sourceSourcingChannelId != null && channelMatchesCreator) {
            nextIds.resolvedSourcingChannelId = sourceSourcingChannelId;
          }

          if (loanPurposeName != null) nextForm.loanPurpose = String(loanPurposeName);
        } else {
          unavailable.push('Application Product Details did not match the selected application.');
        }
      } else {
        unavailable.push('Unable to load Application Product Details.');
      }

      if (creditDecisionResult.status === 'fulfilled') {
        const decision = firstRecord(creditDecisionResult.value);
        const decisionName = readValue(decision, 'decision', 'Decision');
        const decisionAgentCustomerId = readValue(
          decision,
          'agentCustomerId',
          'AgentCustomerId',
          'customerId',
          'CustomerId'
        );
        const decisionApplicationProductDetailsId = readValue(
          decision,
          'applicationProductDetailsId',
          'ApplicationProductDetailsId'
        );
        const sanctionedAmount = readValue(decision, 'sanctionedLoanAmount', 'SanctionedLoanAmount');
        const sanctionedRoi = readValue(decision, 'sanctionedROI', 'SanctionedROI', 'sanctionedRoi');
        const sanctionedTenure = readValue(decision, 'sanctionedTenureMonths', 'SanctionedTenureMonths');
        const isApproved = String(decisionName || '').trim().toLowerCase() === 'approved';
        const parsedSanctionedTenure = finiteNumber(sanctionedTenure);
        const decisionMatchesApplication =
          sameIdentifier(decisionAgentCustomerId, contextAgentCustomerId) &&
          sameIdentifier(
            decisionApplicationProductDetailsId,
            nextIds.applicationProductDetailsId || contextApplicationProductDetailsId
          );
        const hasValidSanctionedTenure =
          parsedSanctionedTenure !== null &&
          Number.isInteger(parsedSanctionedTenure) &&
          parsedSanctionedTenure > 0;
        const hasCompleteApprovedTerms =
          isApproved &&
          decisionMatchesApplication &&
          finiteNumber(sanctionedAmount) !== null &&
          finiteNumber(sanctionedRoi) !== null &&
          hasValidSanctionedTenure;

        if (hasCompleteApprovedTerms) {
          nextForm.loanAmount = String(sanctionedAmount);
          setApprovedTenureMonths(parsedSanctionedTenure);
        } else {
          unavailable.push('An approved Credit Decision with matching application identity and complete sanctioned terms is unavailable; sanctioned fields remain empty.');
        }
      } else {
        unavailable.push('The latest Credit Decision could not be loaded; sanctioned fields remain empty.');
      }

      if (loanIdentifierResult.status === 'fulfilled') {
        const loanIdentifier = firstRecord(loanIdentifierResult.value);
        const sanctionLetterId = readValue(loanIdentifier, 'sanctionLetterId', 'SanctionLetterId');
        if (sanctionLetterId != null) {
          nextForm.loanReferenceNumber = String(sanctionLetterId);
        } else {
          unavailable.push('The official sanction reference is unavailable; Loan Reference No. remains empty.');
        }
      } else {
        unavailable.push('The official loan identifier could not be loaded; Loan Reference No. remains empty.');
      }

      let opsBasicResult = null;
      let recordResolutionError = '';
      const resolvedApplicationProductDetailsId =
        nextIds.applicationProductDetailsId || contextApplicationProductDetailsId;

      if (resolvedApplicationProductDetailsId != null) {
        try {
          opsBasicResult = {
            status: 'fulfilled',
            value: await operationsLoanBasicDetailsService.getByCustomer(
              agentCustomerId,
              resolvedApplicationProductDetailsId
            ),
          };
        } catch (error) {
          opsBasicResult = { status: 'rejected', reason: error };
          recordResolutionError = 'Unable to load saved Operations Loan Basic Details.';
        }
      } else {
        recordResolutionError = 'Unable to resolve the application product for saved Operations Loan Basic Details.';
      }

      let nextSavedBasicId = null;
      let nextSavedPenaltyId = null;
      let savedInterestRate = null;

      let disbursementRows = [];
      let disbursementLoadError = null;
      if (resolvedApplicationProductDetailsId != null) {
        try {
          disbursementRows = await operationsLoanBasicDetailsService.getDisbursementsByCustomer(agentCustomerId);
        } catch (error) {
          disbursementLoadError = error;
        }
      }

      const recordedState =
        disbursementLoadError || resolvedApplicationProductDetailsId == null
          ? null
          : recordedFirstDisbursementState(disbursementRows, resolvedApplicationProductDetailsId);
      if (isActive && requestId === requestSequenceRef.current) {
        setFirstDisbursementRecorded(recordedState);
      }
      if (disbursementLoadError) {
        const status = disbursementLoadError?.response?.status;
        unavailable.push(
          status === 401 || status === 403
            ? 'Existing disbursements could not be verified because the current Maker is not authorized.'
            : 'Existing disbursements could not be verified; saved disbursement values were preserved.'
        );
      }

      if (opsBasicResult?.status === 'fulfilled' && opsBasicResult.value) {
        const opsBasic = opsBasicResult.value;
        const recordAgentCustomerId = readValue(opsBasic, 'agentCustomerId', 'AgentCustomerId');
        const recordApplicationProductDetailsId = readValue(
          opsBasic,
          'applicationProductDetailsId',
          'ApplicationProductDetailsId'
        );
        if (
          sameIdentifier(recordAgentCustomerId, contextAgentCustomerId) &&
          sameIdentifier(recordApplicationProductDetailsId, resolvedApplicationProductDetailsId)
        ) {
          nextSavedBasicId = getRecordId(
            opsBasic,
            'operationsLoanBasicDetailsId',
            'OperationsLoanBasicDetailsId',
            'id'
          );
          persistedScheduleMethodIdRef.current = readValue(opsBasic, 'scheduleMethodId', 'ScheduleMethodId');
          Object.assign(nextForm, mapLoanBasicDetailsToForm(opsBasic));
          savedInterestRate = readValue(opsBasic, 'interestRatePercent', 'InterestRatePercent');
        } else {
          recordResolutionError = 'Saved Operations Loan Basic Details do not match the selected application product.';
        }
      }

      let proposedLoanError = null;
      if (
        validInterestRate(savedInterestRate) === null &&
        validInterestRate(nextForm.interestRate) === null &&
        resolvedApplicationProductDetailsId != null
      ) {
        try {
          const proposedLoan = await backOfficeService.getProposedLoan(resolvedApplicationProductDetailsId, 0);
          const proposedRoi = readValue(proposedLoan, 'proposedROI', 'proposedRoi', 'ProposedROI');
          const validProposedRoi = validInterestRate(proposedRoi);
          if (validProposedRoi !== null) nextForm.interestRate = String(validProposedRoi);
        } catch (error) {
          proposedLoanError = error;
        }
      }
      if (proposedLoanError) {
        const status = proposedLoanError?.response?.status;
        if (status !== 404) {
          unavailable.push(
            status === 401 || status === 403
              ? 'RTR Proposed ROI could not be loaded because the current Maker is not authorized.'
              : 'RTR Proposed ROI could not be loaded; Actual Interest Rate remains empty.'
          );
        }
      }

      if (opsPenaltyResult.status === 'fulfilled' && opsPenaltyResult.value) {
        const opsPenalty = opsPenaltyResult.value;
        nextSavedPenaltyId = getRecordId(
          opsPenalty,
          'operationsOverduePenaltyDetailsId',
          'OperationsOverduePenaltyDetailsId',
          'id'
        );
        Object.assign(nextForm, mapPenaltyToForm(opsPenalty));
      } else if (opsPenaltyResult.status === 'rejected') {
        unavailable.push('Unable to load saved Overdue Penalty Details.');
      }

      if (!isActive || requestId !== requestSequenceRef.current) return;
      const hasSavedInterestRate = validInterestRate(savedInterestRate) !== null;
      if (!interestRateEditedRef.current) setInterestRateExplicit(hasSavedInterestRate);
      initialInterestRateRef.current = hasSavedInterestRate
        ? String(savedInterestRate)
        : validInterestRate(nextForm.interestRate) !== null && !interestRateEditedRef.current
          ? String(nextForm.interestRate)
          : null;
      setForm((current) => {
        const next = { ...current, ...nextForm };
        if (interestRateEditedRef.current) {
          next.interestRate = current.interestRate;
        }
        persistedFormRef.current = { ...next };
        return next;
      });
      autoFillIdsRef.current = nextIds;
      setSavedBasicId(nextSavedBasicId);
      setSavedPenaltyId(nextSavedPenaltyId);
      frequencyDateDerivationRef.current = {
        requestId,
        baseline: null,
        skipInitial: nextSavedBasicId != null,
      };
      setMarginPreviewActive(false);
      setApplicationDataState({
        loading: false,
        error: recordResolutionError,
        unavailable,
      });
    };

    loadApplicationData().catch((error) => {
      if (!isActive || requestId !== requestSequenceRef.current) return;
      setApplicationDataState({
        loading: false,
        error: error?.response?.data?.message || error?.message || 'Unable to load application data.',
        unavailable: [],
      });
    });

    return () => {
      isActive = false;
    };
  }, [applicationId, application, autoFillRequest]);

  useEffect(() => {
    const frequencies = masterOptions.frequencies;
    if (frequencies.length !== 1) return;
    if (savedBasicId != null) return;

    const onlyFrequency = frequencies[0];
    if (resolveFrequencyPeriodMonths(onlyFrequency) === null) return;

    const hasValidSelection = frequencies.some((option) =>
      sameIdentifier(option?.value, form.repaymentFrequency)
    );
    if (hasValidSelection) return;

    setForm((current) => {
      if (current.repaymentFrequency && current.repaymentFrequency !== form.repaymentFrequency) {
        return current;
      }
      if (current.repaymentFrequency === String(onlyFrequency.value)
        && current.interestFrequency === String(onlyFrequency.value)
        && current.capitalizationFrequency === String(onlyFrequency.value)) {
        return current;
      }
      return {
        ...current,
        repaymentFrequency: String(onlyFrequency.value),
        interestFrequency: String(onlyFrequency.value),
        capitalizationFrequency: String(onlyFrequency.value),
      };
    });
  }, [form.repaymentFrequency, masterOptions.frequencies, savedBasicId]);

  useEffect(() => {
    const selectedFrequency = masterOptions.frequencies.find((option) =>
      sameIdentifier(option?.value, form.repaymentFrequency)
    );
    const periodMonths = resolveFrequencyPeriodMonths(selectedFrequency);
    const nextInstallmentCount =
      approvedTenureMonths !== null
      && periodMonths !== null
      && Number.isInteger(approvedTenureMonths)
      && approvedTenureMonths % periodMonths === 0
        ? String(approvedTenureMonths / periodMonths)
        : '';

    setForm((current) => (
      current.installmentCount === nextInstallmentCount
        ? current
        : { ...current, installmentCount: nextInstallmentCount }
    ));
  }, [approvedTenureMonths, form.repaymentFrequency, masterOptions.frequencies]);

  useEffect(() => {
    if (applicationDataState.loading) return;
    if (frequencyDateDerivationRef.current.requestId !== requestSequenceRef.current) return;

    const selectedFrequency = masterOptions.frequencies.find((option) =>
      sameIdentifier(option?.value, form.repaymentFrequency)
    );
    const periodMonths = resolveFrequencyPeriodMonths(selectedFrequency);
    const selectedEmiDay = masterOptions.emiDays.find((option) =>
      sameIdentifier(option?.value, form.emiDayMasterId)
    );
    const dayOfMonth = selectedEmiDay?.dayOfMonth;
    if (!form.loanStartDate || periodMonths === null || dayOfMonth == null) return;

    const inputKey = [form.loanStartDate, form.repaymentFrequency, form.emiDayMasterId].join('|');
    const derivationState = frequencyDateDerivationRef.current;
    if (derivationState.baseline === inputKey) return;

    const isInitialLoad = derivationState.baseline === null;
    derivationState.baseline = inputKey;
    if (isInitialLoad && derivationState.skipInitial) {
      derivationState.skipInitial = false;
      return;
    }

    const nextDate = deriveNextFrequencyDate({
      firstDisbursementDate: form.loanStartDate,
      periodMonths,
      dayOfMonth,
    });
    if (!nextDate) return;

    setForm((current) => (
      current.nextPaymentFrequencyDate === nextDate
      && current.nextInterestFrequencyDate === nextDate
      && current.nextCapitalizationFrequencyDate === nextDate
        ? current
        : {
          ...current,
          nextPaymentFrequencyDate: nextDate,
          nextInterestFrequencyDate: nextDate,
          nextCapitalizationFrequencyDate: nextDate,
        }
    ));
  }, [
    applicationDataState.loading,
    form.emiDayMasterId,
    form.loanStartDate,
    form.repaymentFrequency,
    masterOptions.emiDays,
    masterOptions.frequencies,
  ]);

  const optionsByKey = useMemo(
    () => ({
      divisions: masterOptions.divisions,
      paymentMethods: masterOptions.paymentMethods,
      frequencies: masterOptions.frequencies,
      loanFlags: masterOptions.loanFlags,
      currencies: masterOptions.currencies,
      dayBases: masterOptions.dayBases,
      scheduleMethods: masterOptions.scheduleMethods,
      bpiTreatments: masterOptions.bpiTreatments,
      loanBranches: masterOptions.loanBranches,
      interestTypes: masterOptions.interestTypes,
      emiDays: masterOptions.emiDays,
    }),
    [masterOptions]
  );

  const updateField = (field, value) => {
    if (field === 'disbursementAmount' && firstDisbursementRecorded === true) return;
    setForm((current) => {
      if (field === 'repaymentFrequency') {
        return {
          ...current,
          repaymentFrequency: value,
          interestFrequency: value,
          capitalizationFrequency: value,
        };
      }
      if (field === 'nextPaymentFrequencyDate') {
        return {
          ...current,
          nextPaymentFrequencyDate: value,
          nextInterestFrequencyDate: value,
          nextCapitalizationFrequencyDate: value,
        };
      }
      if (field === 'emiDayMasterId') {
        const selectedEmiDay = masterOptions.emiDays.find((option) => sameIdentifier(option?.value, value));
        return {
          ...current,
          emiDayMasterId: value,
          emiDayOfMonth: selectedEmiDay?.dayOfMonth ?? '',
        };
      }
      return { ...current, [field]: value };
    });
    if (field === 'interestRate') {
      interestRateEditedRef.current = true;
      const hasExplicitValue = value !== undefined && value !== null && String(value).trim() !== '';
      setInterestRateExplicit(hasExplicitValue);
      setMarginPreviewActive(true);
      setScheduleNotice('');
    }
    if (field === 'baseRate') setMarginPreviewActive(true);
    setSaveState((current) => (current.error || current.success ? { ...current, error: '', success: '' } : current));
  };

  const handleCheckerEdit = () => {
    if (!checkerEditAllowed || workflowStatus !== 'ready' || applicationDataState.loading || applicationDataState.error) return;
    setSaveState({ saving: false, error: '', success: '' });
    setCheckerEditMode(true);
  };

  const handleCheckerCancel = () => {
    if (!checkerEditAllowed) return;
    setForm({ ...persistedFormRef.current });
    setInterestRateExplicit(validInterestRate(persistedFormRef.current.interestRate) !== null);
    interestRateEditedRef.current = false;
    setMarginPreviewActive(false);
    setScheduleNotice('');
    setSaveState({ saving: false, error: '', success: '' });
    setCheckerEditMode(false);
    setAutoFillRequest((current) => current + 1);
  };

  const agentCustomerId = application?.agentCustomerId || applicationId;
  const applicationProductDetailsId =
    autoFillIdsRef.current.applicationProductDetailsId ||
    readValue(application, 'applicationProductDetailsId', 'ApplicationProductDetailsId');

  useEffect(() => {
    let active = true;
    if (!agentCustomerId || !applicationProductDetailsId) {
      setActiveScheduleState({ status: 'idle', schedule: null });
      return undefined;
    }

    setActiveScheduleState({ status: 'loading', schedule: null });
    operationsRepaymentScheduleService
      .getByCustomer(agentCustomerId, applicationProductDetailsId)
      .then((response) => {
        if (!active) return;
        const schedule = response?.schedule ?? response?.Schedule ?? null;
        setActiveScheduleState({
          status: 'ready',
          schedule: schedule?.isActive === true ? schedule : null,
        });
      })
      .catch(() => {
        if (active) setActiveScheduleState({ status: 'error', schedule: null });
      });

    return () => {
      active = false;
    };
  }, [agentCustomerId, applicationProductDetailsId]);

  const loanAmountValue = finiteNumber(form.loanAmount);
  const totalDisbursementsValue = finiteNumber(form.totalDisbursements);
  const firstDisbursementValue = finiteNumber(form.disbursementAmount);
  const canPreviewInitialDisbursement = savedBasicId == null && firstDisbursementRecorded === false;
  const hasValidInitialDisbursement =
    canPreviewInitialDisbursement && firstDisbursementValue !== null && firstDisbursementValue >= 0;
  const totalDisbursementsDisplay = hasValidInitialDisbursement
    ? String(firstDisbursementValue)
    : form.totalDisbursements;
  const remainingDisbursementAmount = hasValidInitialDisbursement
    ? loanAmountValue !== null
      ? String(Math.max(0, loanAmountValue - firstDisbursementValue))
      : ''
    : form.remainingDisbursementAmount !== undefined && form.remainingDisbursementAmount !== ''
      ? form.remainingDisbursementAmount
      : loanAmountValue !== null && totalDisbursementsValue !== null
        ? String(Math.max(0, loanAmountValue - totalDisbursementsValue))
        : '';
  const currentInterestRate = finiteNumber(form.interestRate);
  const currentBaseRate = finiteNumber(form.baseRate);
  const calculatedMargin =
    currentInterestRate !== null && currentBaseRate !== null
      ? (currentInterestRate - currentBaseRate).toFixed(2)
      : '';
  const backendMarginValue = finiteNumber(form.margin);
  const backendMarginDisplay = backendMarginValue !== null ? backendMarginValue.toFixed(2) : form.margin;
  const marginDisplay = savedBasicId == null || marginPreviewActive ? calculatedMargin : backendMarginDisplay;

  const hasUnsavedInterestRateChange = (() => {
    const currentRate = form.interestRate === undefined || form.interestRate === null || String(form.interestRate).trim() === ''
      ? null
      : String(form.interestRate).trim();
    return currentRate !== initialInterestRateRef.current;
  })();

  const handleSaveAndContinue = async () => {
    if (workflowLocked) return;
    const validationError = validateLoanBasicDetailsForm(form, {
      approvedTenureMonths,
      frequencies: masterOptions.frequencies,
      emiDays: masterOptions.emiDays,
    });
    if (validationError) {
      setSaveState({ saving: false, error: validationError, success: '' });
      return;
    }

    const createdBy = getCreatedByUserId();
    if (applicationDataState.error) return;
    if (!agentCustomerId || !applicationProductDetailsId) {
      setSaveState({
        saving: false,
        error: 'Application identifiers are missing. Re-open the application from the Maker listing.',
        success: '',
      });
      return;
    }
    if (!createdBy) {
      setSaveState({ saving: false, error: 'Unable to resolve the logged-in user for createdBy.', success: '' });
      return;
    }

    setSaveState({ saving: true, error: '', success: '' });
    const previousInterestRate = initialInterestRateRef.current;
    const currentInterestRate = form.interestRate === undefined || form.interestRate === null || String(form.interestRate).trim() === ''
      ? null
      : String(form.interestRate).trim();
    const interestRateChanged = previousInterestRate !== currentInterestRate;
    try {
      try {
        const block = await operationsCovenantDetailsService.getDisbursementBlockStatus(
          agentCustomerId,
          applicationProductDetailsId
        );
        const isBlocked = Boolean(block?.isBlocked ?? block?.IsBlocked);
        if (isBlocked) {
          setSaveState({
            saving: false,
            error:
              'Disbursement is blocked because OTC is on Hold. Release OTC before disbursement.',
            success: '',
          });
          return;
        }
      } catch {
        // Proceed; backend will still reject disbursement create/update if OTC hold is active.
      }
      const basicPayload = buildLoanBasicDetailsPayload({
        form,
        agentCustomerId,
        applicationProductDetailsId,
        createdBy,
        existingId: savedBasicId,
        interestRateExplicit,
      });
      const basicResult = savedBasicId
        ? await operationsLoanBasicDetailsService.update(savedBasicId, basicPayload)
        : await operationsLoanBasicDetailsService.create(basicPayload);

      const nextBasicId =
        getRecordId(basicResult, 'operationsLoanBasicDetailsId', 'OperationsLoanBasicDetailsId', 'id') ||
        savedBasicId;
      if (nextBasicId) setSavedBasicId(nextBasicId);

      const responseScheduleMethodId = readValue(basicResult, 'scheduleMethodId', 'ScheduleMethodId');
      const authoritativeScheduleMethodId = responseScheduleMethodId != null
        ? String(responseScheduleMethodId)
        : String(form.scheduleMethodId || '');
      const previousScheduleMethodId = persistedScheduleMethodIdRef.current == null
        ? null
        : String(persistedScheduleMethodIdRef.current);
      const scheduleMethodChanged = previousScheduleMethodId != null
        && previousScheduleMethodId !== authoritativeScheduleMethodId;
      const selectedScheduleMethod = masterOptions.scheduleMethods.find((option) =>
        sameIdentifier(option?.value, authoritativeScheduleMethodId)
      );

      const responseInterestRate = readValue(basicResult, 'interestRatePercent', 'InterestRatePercent');
      const responseRtrProposedRoi = readValue(
        basicResult,
        'rtrProposedRoi',
        'RtrProposedRoi',
        'RTRProposedRoi',
        'proposedROI',
        'proposedRoi',
        'ProposedROI'
      );
      const responseBaseRate = readValue(basicResult, 'baseRate', 'BaseRate');
      const responseMargin = readValue(basicResult, 'margin', 'Margin');
      const responseMaturityDate = readValue(basicResult, 'maturityDate', 'MaturityDate');
      const responseLoanAmount = readValue(basicResult, 'loanAmount', 'LoanAmount');
      const responseFirstDisbursementAmount = readValue(
        basicResult,
        'firstDisbursementAmount',
        'FirstDisbursementAmount'
      );
      const responseTotalDisbursements = readValue(
        basicResult,
        'totalDisbursements',
        'TotalDisbursements'
      );
      const responseNetLoanAmount = readValue(basicResult, 'netLoanAmount', 'NetLoanAmount');
      const responseRemainingDisbursementAmount = readValue(
        basicResult,
        'remainingDisbursementAmount',
        'RemainingDisbursementAmount'
      );
      const authoritativeInterestRate =
        validInterestRate(responseInterestRate) ?? validInterestRate(responseRtrProposedRoi);
      setForm((current) => ({
        ...current,
        scheduleMethodId: authoritativeScheduleMethodId || current.scheduleMethodId,
        interestRate: authoritativeInterestRate !== null ? String(authoritativeInterestRate) : '',
        baseRate: responseBaseRate != null ? String(responseBaseRate) : current.baseRate,
        margin: responseMargin != null ? String(responseMargin) : current.margin,
        maturityDate: dateInputValue(responseMaturityDate),
        loanAmount: responseLoanAmount != null ? String(responseLoanAmount) : current.loanAmount,
        disbursementAmount:
          responseFirstDisbursementAmount != null
            ? String(responseFirstDisbursementAmount)
            : current.disbursementAmount,
        totalDisbursements:
          responseTotalDisbursements != null
            ? String(responseTotalDisbursements)
            : current.totalDisbursements,
        netLoanAmount: responseNetLoanAmount != null ? String(responseNetLoanAmount) : current.netLoanAmount,
        remainingDisbursementAmount:
          responseRemainingDisbursementAmount != null
            ? String(responseRemainingDisbursementAmount)
            : current.remainingDisbursementAmount,
      }));
      setInterestRateExplicit(validInterestRate(responseInterestRate) !== null);
      interestRateEditedRef.current = false;
      setMarginPreviewActive(false);
      persistedScheduleMethodIdRef.current = authoritativeScheduleMethodId || null;
      initialInterestRateRef.current = validInterestRate(responseInterestRate) === null
        ? null
        : String(responseInterestRate);
      if (finiteNumber(form.disbursementAmount) !== null && finiteNumber(form.disbursementAmount) > 0) {
        setFirstDisbursementRecorded(true);
      }

      markScheduleBasisChanged(
        agentCustomerId,
        applicationProductDetailsId,
        {
          ...basicResult,
          tenureMonths: approvedTenureMonths,
          paymentFrequencyId: form.repaymentFrequency,
          emiDayMasterId: form.emiDayMasterId,
          emiDayOfMonth: form.emiDayOfMonth,
          loanStartDate: form.loanStartDate,
          nextInterestFrequencyDate: form.nextInterestFrequencyDate,
          nextCapitalizationFrequencyDate: form.nextCapitalizationFrequencyDate,
          nextPaymentFrequencyDate: form.nextPaymentFrequencyDate,
          interestRatePercent: authoritativeInterestRate,
          scheduleMethodId: authoritativeScheduleMethodId,
          scheduleMethodCode: selectedScheduleMethod?.scheduleMethodCode,
          loanAmount: responseLoanAmount ?? form.loanAmount,
          firstDisbursementAmount: responseFirstDisbursementAmount ?? form.disbursementAmount,
          totalDisbursements: responseTotalDisbursements ?? form.totalDisbursements,
        },
        scheduleMethodChanged ? 'schedule-method' : 'loan-basic'
      );

      const penaltyPayload = buildPenaltyPayload({
        form,
        agentCustomerId,
        applicationProductDetailsId,
        createdBy,
        existingId: savedPenaltyId,
      });
      const penaltyResult = savedPenaltyId
        ? await operationsLoanBasicDetailsService.updatePenalty(savedPenaltyId, penaltyPayload)
        : await operationsLoanBasicDetailsService.createPenalty(penaltyPayload);

      const nextPenaltyId =
        getRecordId(
          penaltyResult,
          'operationsOverduePenaltyDetailsId',
          'OperationsOverduePenaltyDetailsId',
          'id'
        ) || savedPenaltyId;
      if (nextPenaltyId) setSavedPenaltyId(nextPenaltyId);

      setSaveState({ saving: false, error: '', success: 'Loan basic details saved successfully.' });
      const notices = [];
      if (scheduleMethodChanged && activeScheduleState.schedule) {
        notices.push('The Schedule Method was changed and saved. Verify and regenerate the repayment schedule before continuing.');
      }
      if (interestRateChanged && activeScheduleState.schedule) {
        notices.push('The interest rate was saved, but the active repayment schedule was not rebuilt. Use Verify and Build for a full rebuild; use Revise Interest Rate for a mid-tenure change.');
      }
      setScheduleNotice(notices.join(' '));
      if (isCheckerMode) {
        setCheckerEditMode(false);
        setAutoFillRequest((current) => current + 1);
      } else {
        navigate(buildApplicationRoute(workflowRoute(ROUTES.MAKER_FEES), applicationId));
      }
    } catch (error) {
      if (error?.response?.status === 401) {
        window.location.assign(LOGIN_PATH);
        return;
      }
      setSaveState({
        saving: false,
        error: getApiErrorMessage(error, 'Unable to save loan basic details.'),
        success: '',
      });
    }
  };

  return (
    <OperationsLayout title="Loan Basic Details" subtitle="Operations Maker workflow">
      <div className="operations-loan-page">
        <OperationsWorkflowSteps
          activeStepId="loan-basic-details"
          applicationId={applicationId}
          roleCode={roleCode}
          completedStepIds={savedBasicId ? ['loan-basic-details'] : []}
        />

        {applicationDataState.loading && (
          <div className="operations-state-card" role="status">
            Loading application details…
          </div>
        )}
        {applicationDataState.error && (
          <div className="operations-state-card operations-state-card--error" role="alert">
            <p>{applicationDataState.error}</p>
            <button type="button" className="operations-secondary-button" onClick={() => setAutoFillRequest((current) => current + 1)}>
              Retry
            </button>
          </div>
        )}
        {!applicationDataState.loading && !applicationDataState.error && applicationDataState.unavailable.length > 0 && (
          <div className="operations-state-card operations-state-card--error" role="alert">
            <p>{applicationDataState.unavailable.join(' ')}</p>
            <button type="button" className="operations-secondary-button" onClick={() => setAutoFillRequest((current) => current + 1)}>
              Retry
            </button>
          </div>
        )}
        {saveState.error && (
          <div className="operations-state-card operations-state-card--error" role="alert">
            <p>{saveState.error}</p>
          </div>
        )}
        {saveState.success && (
          <div className="operations-state-card" role="status">
            <p>{saveState.success}</p>
          </div>
        )}
        {activeScheduleState.schedule && hasUnsavedInterestRateChange && (
          <div className="operations-state-card" role="status">
            <p>
              An active repayment schedule exists. Saving this rate will update Loan Basic only; it will not rebuild the schedule.
              Use the Repayment Schedule Revise Interest Rate action for a mid-tenure change, or Verify and Build for a full rebuild.
            </p>
          </div>
        )}
        {scheduleNotice && (
          <div className="operations-state-card" role="status">
            <p>{scheduleNotice}</p>
          </div>
        )}

        <form className="operations-loan-form" onSubmit={(event) => event.preventDefault()} noValidate>
          <fieldset disabled={workflowLocked} className="operations-loan-workflow-lock">
          {SECTIONS.map((section) => (
              <section
                className={[
                  'operations-loan-section',
                  section.id === 'payment-details' ? 'operations-loan-section--payment-details' : '',
                ]
                  .join(' ')
                  .trim()}
                key={section.id}
              >
              <div className="operations-loan-section-heading">
                <div>
                  <h2>{section.title}</h2>
                </div>
              </div>
              <div className="operations-loan-fields">
                {section.fields.map((field) => (
                  <Field
                    key={field.name}
                    field={
                      field.name === 'disbursementAmount' && firstDisbursementRecorded === true
                        ? { ...field, readOnly: true }
                        : field
                    }
                    value={
                      field.name === 'remainingDisbursementAmount'
                        ? remainingDisbursementAmount
                        : field.name === 'totalDisbursements'
                          ? totalDisbursementsDisplay
                          : field.name === 'margin'
                            ? marginDisplay
                            : form[field.name]
                    }
                    onChange={updateField}
                    options={field.optionsKey ? optionsByKey[field.optionsKey] || EMPTY_OPTIONS : EMPTY_OPTIONS}
                  />
                ))}
              </div>

            </section>
          ))}
          </fieldset>

          <footer className="operations-loan-footer">
            <div className="operations-loan-actions">
              <button type="button" className="operations-loan-button operations-loan-button--secondary" onClick={() => navigate(buildApplicationRoute(workflowRoute(ROUTES.MAKER_DASHBOARD), applicationId))}>
                <ArrowLeft size={16} />
                Back
              </button>
              {checkerEditAllowed && !checkerEditMode && (
                <button
                  type="button"
                  className="operations-loan-button operations-loan-button--secondary"
                  onClick={handleCheckerEdit}
                >
                  Edit
                </button>
              )}
              {checkerEditAllowed && checkerEditMode && (
                <button
                  type="button"
                  className="operations-loan-button operations-loan-button--secondary"
                  onClick={handleCheckerCancel}
                  disabled={saveState.saving}
                >
                  Cancel
                </button>
              )}
              {(!isCheckerMode || checkerEditMode) && (
                <button
                  type="button"
                  className="operations-loan-button operations-loan-button--primary"
                  onClick={handleSaveAndContinue}
                  disabled={
                    saveState.saving
                    || applicationDataState.loading
                    || Boolean(applicationDataState.error)
                  }
                >
                  {saveState.saving ? 'Saving…' : (isCheckerMode ? 'Save Changes' : 'Save & Continue')}
                  <ArrowRight size={16} />
                </button>
              )}
            </div>
          </footer>
        </form>
      </div>
    </OperationsLayout>
  );
}
