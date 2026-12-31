import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import backOfficeService from '../../../../../back_office/src/back-office/api/backOfficeService';
import approvalDocumentService from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import { LOGIN_PATH } from '../../../../../../Core/src/auth/authEvents';
import { isFinalOperationsStatus } from '../../../../../../Core/src/utils/applicationWorkflowStatus';
import { buildApplicationRoute, buildOperationsRoute, getOperationsWorkflowRoute, ROUTES } from '../../../config/routeConfig';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import {
  resolveFurtherDisbursementEntry,
  startFurtherDisbursementRequest,
} from '../../../components/FurtherDisbursement/furtherDisbursementRequestEntry';
import { loadFurtherDisbursementEligibility } from '../../../components/FurtherDisbursement/furtherDisbursementEligibility';
import operationsFurtherDisbursementService, { getFurtherDisbursementApiErrorMessage } from '../../../services/operationsFurtherDisbursementService';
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
  mapFurtherDisbursementDraftToForm,
  mapLoanBasicDetailsToForm,
  mapPenaltyToForm,
  validateLoanBasicDetailsForm,
} from './loanBasicDetailsPayload';
import { getRequestLoanBasicSources, getRequestParts, hasData } from '../../../components/FurtherDisbursement/furtherDisbursementData';
import AppDatePicker from '../../../../../../Core/src/components/AppDatePicker/AppDatePicker';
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
  furtherDisbursementAmount: '',
  furtherDisbursementDate: '',
  proposedInterestRate: '',
  proposedBaseRate: '',
  proposedMargin: '',
  proposedTotalDisbursements: '',
  proposedRemainingDisbursementAmount: '',
  remarks: '',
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
  operationsInterestRateId: '',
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
  'furtherDisbursementAmount',
  'availableDisbursementAmount',
  'proposedTotalDisbursements',
  'proposedRemainingDisbursementAmount',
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

function firstDisbursementCorrectionBlockReason(records, applicationProductDetailsId, operationsStatus, workflowStatusCode) {
  const normalizedOperationsStatus = String(operationsStatus || '').trim().toUpperCase();
  const normalizedWorkflowStatusCode = String(workflowStatusCode || '').trim().toUpperCase();
  const terminalStatuses = new Set([
    'CHECKER_APPROVED',
    'APPROVED',
    'ACTIVATED',
  ]);

  if (
    isFinalOperationsStatus(normalizedOperationsStatus)
    || isFinalOperationsStatus(normalizedWorkflowStatusCode)
    || terminalStatuses.has(normalizedOperationsStatus)
    || terminalStatuses.has(normalizedWorkflowStatusCode)
  ) {
    return 'First Disbursement Amount cannot be corrected after approval or loan activation.';
  }
  if (!Array.isArray(records)) {
    return 'Existing disbursement records could not be verified.';
  }

  const activePositiveRows = records.filter((record) => (
    record
    && isActiveDisbursement(record)
    && finiteNumber(readValue(record, 'disbursementAmount', 'DisbursementAmount')) !== null
    && finiteNumber(readValue(record, 'disbursementAmount', 'DisbursementAmount')) > 0
  ));
  const hasUnscopedActiveRow = activePositiveRows.some((record) => (
    readValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId') == null
  ));
  if (hasUnscopedActiveRow) {
    return 'First Disbursement Amount cannot be corrected until the existing disbursement record scope is verified.';
  }

  const productRows = activePositiveRows.filter((record) => sameIdentifier(
    readValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId'),
    applicationProductDetailsId
  ));
  if (productRows.length > 1) {
    return 'First Disbursement Amount cannot be corrected after another active disbursement record exists.';
  }
  if (productRows.length === 1) {
    const remarks = String(readValue(productRows[0], 'remarks', 'Remarks', 'disbursementType', 'DisbursementType') || '')
      .trim()
      .toUpperCase();
    const sequence = Number(readValue(productRows[0], 'sequence', 'Sequence', 'disbursementSequence', 'DisbursementSequence'));
    if ((Number.isInteger(sequence) && sequence > 1) || (remarks && remarks !== 'FIRST_DISBURSEMENT' && sequence !== 1)) {
      return 'The existing ledger record is not verified as the first disbursement.';
    }
  }

  return '';
}

const SCHEDULE_BASIS_FORM_FIELDS = [
  'loanAmount',
  'disbursementAmount',
  'totalDisbursements',
  'loanStartDate',
  'repaymentFrequency',
  'emiDayMasterId',
  'emiDayOfMonth',
  'nextInterestFrequencyDate',
  'nextCapitalizationFrequencyDate',
  'nextPaymentFrequencyDate',
  'scheduleMethodId',
  'interestRate',
];

const REQUEST_FIELDS = [
  { name: 'availableDisbursementAmount', label: 'Available Remaining Amount', type: 'number', readOnly: true },
  { name: 'furtherDisbursementAmount', label: 'Further Disbursement Amount', type: 'number', required: true },
  { name: 'furtherDisbursementDate', label: 'Further Disbursement Date', type: 'date', required: true },
  { name: 'proposedBaseRate', label: 'Proposed Base Rate (%)', type: 'number', required: true },
  { name: 'proposedMargin', label: 'Proposed Margin (%)', type: 'number', readOnly: true },
  { name: 'proposedTotalDisbursements', label: 'Proposed Total Disbursements', type: 'number', readOnly: true },
  { name: 'proposedRemainingDisbursementAmount', label: 'Proposed Remaining Amount', type: 'number', readOnly: true },
  { name: 'remarks', label: 'Remarks', type: 'text' },
];

function formValuesDiffer(left, right, fields) {
  return fields.some((field) => String(left?.[field] ?? '').trim() !== String(right?.[field] ?? '').trim());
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
      { name: 'operationsInterestRateId', label: 'Interest Rate Type', type: 'select', required: true, optionsKey: 'operationsInterestRates' },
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
      { name: 'penaltyType', label: 'Charge Type', type: 'select', required: true, optionsKey: 'chargeTypes' },
      { name: 'gracePeriodDays', label: 'Grace Days', type: 'number', required: true },
      { name: 'chargeCalculatedOn', label: 'Charge Calculated On', type: 'select', required: true, optionsKey: 'chargeCalculatedOnOptions' },
      { name: 'penaltyRate', label: 'Charge Amount / %', type: 'number', required: true },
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

  if (field.type === 'date') {
    return (
      <label className="operations-loan-field">
        <span className="operations-loan-field-label">
          {field.label}
          {field.required && <span className="operations-loan-required">*</span>}
        </span>
        <AppDatePicker
          value={displayValue == null ? '' : displayValue}
          onChange={(nextDate) => onChange(field.name, nextDate)}
          disabled={field.disabled}
          readOnly={field.readOnly}
          required={field.required}
        />
      </label>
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
          value={value ?? ''}
          disabled={field.disabled}
          onChange={(event) => onChange(field.name, event.target.value)}
        >
          <option value="">Select</option>
          {field.protectedMaster && value != null && String(value) !== ''
            && !options.some((option) => sameIdentifier(option.value, value)) && (
            <option value={value}>Selected value unavailable</option>
          )}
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

export function InitialLoanBasicDetails({ requestMode = false } = {}) {
  const navigate = useNavigate();
  const location = useLocation();
  const {
    applicationId,
    applicationProductDetailsId: contextApplicationProductDetailsId,
    application,
    profile,
    makerCanEdit,
    checkerCanEdit,
    roleCode,
    workflowStatus,
    operationsStatus,
    workflowStatusCode,
    workflow,
    requestId: furtherDisbursementRequestId,
    refreshWorkflow,
  } = useOperationsApplication();
  const autoFillIdsRef = useRef(INITIAL_AUTO_FILL_IDS);
  const agentCustomerId = application?.agentCustomerId || applicationId;
  const applicationProductDetailsId = contextApplicationProductDetailsId
    || application?.applicationProductDetailsId
    || application?.ApplicationProductDetailsId
    || autoFillIdsRef.current.applicationProductDetailsId
    || readValue(application, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  const isMakerRole = String(roleCode || '').trim().toUpperCase() === 'MAKER';
  const loanStatus = String(
    operationsStatus
      || application?.operationsStatus
      || application?.OperationsStatus
      || workflow?.operationsStatus
      || workflow?.OperationsStatus
      || workflowStatusCode
      || application?.workflowStatusCode
      || application?.WorkflowStatusCode
      || '',
  ).trim().toUpperCase();
  const activatedFlag = [application, workflow].some((record) => {
    const value = readValue(record, 'isLoanActivated', 'IsLoanActivated');
    return value === true || value === 1 || ['true', '1', 'yes'].includes(String(value || '').trim().toLowerCase());
  });
  const activatedLoan = activatedFlag || isFinalOperationsStatus(loanStatus);
  const workflowRoute = (route) => getOperationsWorkflowRoute(route, roleCode);
  const buildContextRoute = (route) => location.search
    ? `${workflowRoute(route)}${location.search}`
    : buildApplicationRoute(workflowRoute(route), applicationId);
  const isCheckerMode = roleCode === 'CHECKER';
  const [checkerEditMode, setCheckerEditMode] = useState(false);
  const checkerEditAllowed = isCheckerMode && checkerCanEdit;
  const canEditLoanBasic = makerCanEdit || (checkerEditAllowed && checkerEditMode);
  const workflowLocked = workflowStatus !== 'ready' || !canEditLoanBasic;
  const [form, setForm] = useState(INITIAL_FORM);
  const persistedFormRef = useRef(INITIAL_FORM);
  const [approvedTenureMonths, setApprovedTenureMonths] = useState(null);
  const [interestRateExplicit, setInterestRateExplicit] = useState(false);
  const [applicationDataState, setApplicationDataState] = useState({
    loading: false,
    error: '',
    unavailable: [],
  });
  const [autoFillRequest, setAutoFillRequest] = useState(0);
  const previousApplicationIdRef = useRef(null);
  const previousRequestIdentityRef = useRef(null);
  const editedRequestFieldsRef = useRef(new Set());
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
    operationsInterestRates: [],
    emiDays: [],
    chargeTypes: [],
    chargeCalculatedOnOptions: [],
  });
  const [masterLoadState, setMasterLoadState] = useState({ status: 'loading', failed: [] });
  const [masterReloadKey, setMasterReloadKey] = useState(0);
  const [savedBasicId, setSavedBasicId] = useState(null);
  const [savedPenaltyId, setSavedPenaltyId] = useState(null);
  const [saveState, setSaveState] = useState({ saving: false, error: '', success: '' });
  const [scheduleNotice, setScheduleNotice] = useState('');
  const [activeScheduleState, setActiveScheduleState] = useState({ status: 'idle', schedule: null });
  const initialInterestRateRef = useRef(null);
  const interestRateEditedRef = useRef(false);
  const persistedScheduleMethodIdRef = useRef(null);
  const [firstDisbursementRecorded, setFirstDisbursementRecorded] = useState(null);
  const [disbursementState, setDisbursementState] = useState({ status: 'idle', rows: [], error: '' });
  const [marginPreviewActive, setMarginPreviewActive] = useState(false);
  const [furtherDisbursementState, setFurtherDisbursementState] = useState({
    status: 'idle',
    action: null,
    requestId: null,
    requestStatus: '',
    error: '',
  });

  useEffect(() => {
    let active = true;
    if (requestMode || !isMakerRole || !activatedLoan || !agentCustomerId || !applicationProductDetailsId) {
      setFurtherDisbursementState({ status: 'idle', action: null, requestId: null, requestStatus: '', error: '' });
      return () => { active = false; };
    }

    setFurtherDisbursementState({ status: 'loading', action: null, requestId: null, requestStatus: '', error: '' });
    resolveFurtherDisbursementEntry({ agentCustomerId, applicationProductDetailsId })
      .then((entry) => {
        if (active) {
          setFurtherDisbursementState({
            status: entry.action ? 'ready' : 'blocked',
            action: entry.action,
            requestId: entry.requestId,
            requestStatus: entry.requestStatus,
            error: entry.eligibilityError || '',
          });
        }
      })
      .catch((error) => {
        if (active) setFurtherDisbursementState({ status: 'error', action: null, requestId: null, requestStatus: '', error: getFurtherDisbursementApiErrorMessage(error, 'Unable to verify further disbursement eligibility.') });
      });

    return () => { active = false; };
  }, [activatedLoan, agentCustomerId, applicationProductDetailsId, isMakerRole, requestMode]);

  const handleOpenFurtherDisbursement = async () => {
    if (!furtherDisbursementState.action || !agentCustomerId || !applicationProductDetailsId) return;
    setFurtherDisbursementState((current) => ({ ...current, status: 'starting', error: '' }));
    try {
      const createdBy = profile?.operationsUserId ?? profile?.OperationsUserId ?? profile?.staffId ?? profile?.StaffId;
      const result = await startFurtherDisbursementRequest({ agentCustomerId, applicationProductDetailsId, createdBy });
      const requestId = result.requestId;
      setFurtherDisbursementState((current) => ({
        ...current,
        action: result.action || current.action,
        requestId,
        error: '',
        status: 'ready',
      }));
      navigate(buildOperationsRoute(ROUTES.MAKER_LOAN_BASIC_DETAILS, {
        applicationId: agentCustomerId,
        applicationProductDetailsId,
        mode: 'FURTHER_DISBURSEMENT',
        requestId,
      }));
    } catch (error) {
      setFurtherDisbursementState((current) => ({ ...current, status: 'error', error: getFurtherDisbursementApiErrorMessage(error, 'Unable to open the further disbursement request.') }));
    }
  };

  useEffect(() => {
    let isMounted = true;

    const loadMasters = async () => {
      setMasterLoadState({ status: 'loading', failed: [] });
      const failed = [];
      const loadMaster = async (label, load) => {
        try {
          return await load();
        } catch (error) {
          console.error(`Failed to load ${label}:`, error);
          failed.push(label);
          return [];
        }
      };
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
        operationsInterestRates,
        emiDays,
        chargeTypes,
        chargeCalculatedOnOptions,
      ] = await Promise.all([
        loadMaster('divisions', () => mastersLookupService.getDivisions()),
        loadMaster('payment methods', () => mastersLookupService.getPaymentMethods()),
        loadMaster('frequencies', () => mastersLookupService.getFrequencies()),
        loadMaster('loan flags', () => mastersLookupService.getLoanFlags()),
        loadMaster('currencies', () => mastersLookupService.getCurrencies()),
        loadMaster('day bases', () => mastersLookupService.getDayBases()),
        loadMaster('schedule methods', () => mastersLookupService.getScheduleMethods()),
        loadMaster('BPI treatments', () => mastersLookupService.getBPITreatments()),
        loadMaster('loan branches', () => mastersLookupService.getLoanBranches()),
        loadMaster('ops interest rates', () => mastersLookupService.getOperationsInterestRates()),
        loadMaster('EMI days', () => mastersLookupService.getEmiDays()),
        loadMaster('charge types', () => mastersLookupService.getChargeTypes()),
        loadMaster('charge calculated on', () => mastersLookupService.getChargeCalculatedOnOptions()),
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
        operationsInterestRates,
        emiDays,
        chargeTypes,
        chargeCalculatedOnOptions,
      });
      setMasterLoadState({ status: failed.length ? 'error' : 'ready', failed });
    };

    loadMasters();
    return () => {
      isMounted = false;
    };
  }, [masterReloadKey]);

  useEffect(() => {
    const requestId = ++requestSequenceRef.current;
    let isActive = true;
    frequencyDateDerivationRef.current = { requestId, baseline: null, skipInitial: false };
    const isNewApplication = previousApplicationIdRef.current !== applicationId;
    previousApplicationIdRef.current = applicationId;
    const agentCustomerId = application?.agentCustomerId || applicationId;
    const requestIdentity = requestMode
      ? [agentCustomerId, contextApplicationProductDetailsId, furtherDisbursementRequestId].join(':')
      : null;
    if (previousRequestIdentityRef.current !== requestIdentity) {
      editedRequestFieldsRef.current = new Set();
      previousRequestIdentityRef.current = requestIdentity;
      if (requestMode && !isNewApplication) {
        setForm((current) => ({
          ...current,
          furtherDisbursementAmount: '',
          furtherDisbursementDate: '',
          proposedInterestRate: '',
          proposedBaseRate: '',
          proposedMargin: '',
          remarks: '',
        }));
      }
    }

    setApprovedTenureMonths(null);
    setFirstDisbursementRecorded(null);
    setDisbursementState({ status: 'loading', rows: [], error: '' });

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
        operationsLoanBasicDetailsService.getPenaltyByCustomer(agentCustomerId, applicationProductDetailsId),
        requestMode && furtherDisbursementRequestId
          ? operationsFurtherDisbursementService.getRequestLoanBasic(furtherDisbursementRequestId)
          : Promise.resolve(null),
      ]);

      if (!isActive || requestId !== requestSequenceRef.current) return;

      const [
        productDetailsResult,
        creditDecisionResult,
        loanIdentifierResult,
        opsPenaltyResult,
        requestLoanBasicResult,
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
      const requestResponse = requestLoanBasicResult.status === 'fulfilled' ? requestLoanBasicResult.value : null;
      const requestParts = getRequestParts(requestResponse);
      const requestBaselineIsAuthoritative = requestMode
        && hasData(requestParts.baseline)
        && readValue(requestParts.baseline, 'applicationProductDetailsId', 'ApplicationProductDetailsId') != null
        && readValue(requestParts.baseline, 'loanAmount', 'LoanAmount') != null;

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
            value: requestBaselineIsAuthoritative
              ? requestParts.baseline
              : await operationsLoanBasicDetailsService.getByCustomer(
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
        setDisbursementState({
          status: disbursementLoadError ? 'error' : 'ready',
          rows: disbursementLoadError ? [] : disbursementRows,
          error: disbursementLoadError ? 'Existing disbursement records could not be verified.' : '',
        });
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

      if (requestMode && furtherDisbursementRequestId) {
        let requestMetadata = requestParts.request;
        let requestFields = requestLoanBasicResult.status === 'fulfilled'
          ? Object.assign({}, ...getRequestLoanBasicSources(requestResponse).map(mapFurtherDisbursementDraftToForm))
          : {};
        if (requestLoanBasicResult.status === 'rejected') {
          unavailable.push('Unable to load the further disbursement draft; approved values remain read-only.');
        }
        try {
          const details = await operationsFurtherDisbursementService.getRequestById(furtherDisbursementRequestId);
          const detailRequest = getRequestParts(details).request || details;
          const detailCustomer = readValue(detailRequest, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
          const detailProduct = readValue(detailRequest, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
          const detailId = readValue(detailRequest, 'operationsFurtherDisbursementRequestId', 'OperationsFurtherDisbursementRequestId', 'requestId', 'RequestId', 'id', 'Id');
          if ((detailCustomer != null && !sameIdentifier(detailCustomer, agentCustomerId))
            || (detailProduct != null && !sameIdentifier(detailProduct, resolvedApplicationProductDetailsId))
            || (detailId != null && !sameIdentifier(detailId, furtherDisbursementRequestId))) {
            throw new Error('The saved request does not match the selected customer and product.');
          }
          requestMetadata = detailRequest;
          const detailFields = Object.assign({}, ...getRequestLoanBasicSources(details).map(mapFurtherDisbursementDraftToForm));
          requestFields = { ...detailFields, ...requestFields };
        } catch (error) {
          if (requestFields.furtherDisbursementAmount == null || !requestFields.furtherDisbursementDate) {
            unavailable.push(getFurtherDisbursementApiErrorMessage(error, 'Unable to restore saved request details.'));
          }
        }
        const approvedTotal = readValue(requestMetadata, 'totalDisbursed', 'TotalDisbursed');
        const approvedRemaining = readValue(requestMetadata, 'remainingDisbursementAmount', 'RemainingDisbursementAmount');
        if (readValue(nextForm, 'totalDisbursements') == null && approvedTotal != null) {
          nextForm.totalDisbursements = String(approvedTotal);
        }
        if (readValue(nextForm, 'remainingDisbursementAmount') == null && approvedRemaining != null) {
          nextForm.remainingDisbursementAmount = String(approvedRemaining);
        }
        const approvedRate = finiteNumber(nextForm.interestRate);
        const approvedBaseRate = finiteNumber(nextForm.baseRate);
        const defaultMargin = approvedRate !== null && approvedBaseRate !== null
          ? (approvedRate - approvedBaseRate).toFixed(2)
          : nextForm.margin;
        Object.assign(nextForm, requestFields);
        nextForm.proposedInterestRate = requestFields.proposedInterestRate ?? nextForm.interestRate ?? '';
        nextForm.proposedBaseRate = requestFields.proposedBaseRate ?? nextForm.baseRate ?? '';
        nextForm.proposedMargin = requestFields.proposedMargin ?? defaultMargin ?? '';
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
        if (requestMode) {
          editedRequestFieldsRef.current.forEach((field) => { next[field] = current[field]; });
        }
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
      setDisbursementState({ status: 'error', rows: [], error: 'Existing disbursement records could not be verified.' });
      setApplicationDataState({
        loading: false,
        error: error?.response?.data?.message || error?.message || 'Unable to load application data.',
        unavailable: [],
      });
    });

    return () => {
      isActive = false;
    };
  }, [applicationId, application, autoFillRequest, contextApplicationProductDetailsId, furtherDisbursementRequestId, requestMode]);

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
      operationsInterestRates: masterOptions.operationsInterestRates,
      emiDays: masterOptions.emiDays,
      chargeTypes: masterOptions.chargeTypes,
      chargeCalculatedOnOptions: masterOptions.chargeCalculatedOnOptions,
    }),
    [masterOptions]
  );

  const updateField = (field, value) => {
    if (field === 'disbursementAmount' && !firstDisbursementCorrectionAllowed) return;
    if (requestMode && REQUEST_FIELDS.some((item) => item.name === field && !item.readOnly)) {
      editedRequestFieldsRef.current.add(field);
      if (field === 'proposedInterestRate' || field === 'proposedBaseRate') editedRequestFieldsRef.current.add('proposedMargin');
    }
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
    if (field === 'proposedInterestRate' || field === 'proposedBaseRate') {
      setForm((current) => {
        const nextRate = field === 'proposedInterestRate' ? value : current.proposedInterestRate;
        const nextBaseRate = field === 'proposedBaseRate' ? value : current.proposedBaseRate;
        const rate = finiteNumber(nextRate);
        const baseRate = finiteNumber(nextBaseRate);
        return {
          ...current,
          proposedMargin: rate !== null && baseRate !== null ? (rate - baseRate).toFixed(2) : '',
        };
      });
    }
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

  const firstDisbursementCorrectionBlock = firstDisbursementCorrectionBlockReason(
    disbursementState.status === 'ready' ? disbursementState.rows : null,
    applicationProductDetailsId,
    operationsStatus,
    workflowStatusCode,
  );
  const makerCorrectionWorkflowAllowed = roleCode === 'MAKER'
    && makerCanEdit
    && ['PENDING', 'RETURNED_TO_MAKER'].includes(String(operationsStatus || '').trim().toUpperCase());
  const checkerCorrectionWorkflowAllowed = isCheckerMode && checkerEditAllowed && checkerEditMode;
  const firstDisbursementCorrectionAllowed = canEditLoanBasic
    && disbursementState.status === 'ready'
    && !firstDisbursementCorrectionBlock
    && (firstDisbursementRecorded === false
      || (firstDisbursementRecorded === true
        && (makerCorrectionWorkflowAllowed || checkerCorrectionWorkflowAllowed)));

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
  const canPreviewInitialDisbursement = !requestMode && savedBasicId == null && firstDisbursementRecorded === false;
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
  const furtherDisbursementValue = finiteNumber(form.furtherDisbursementAmount);
  const approvedTotalDisbursements = finiteNumber(form.totalDisbursements);
  const approvedRemainingDisbursement = finiteNumber(form.remainingDisbursementAmount);
  const proposedTotalDisbursements = furtherDisbursementValue !== null && approvedTotalDisbursements !== null
    ? String(approvedTotalDisbursements + furtherDisbursementValue)
    : '';
  const proposedRemainingDisbursementAmount = furtherDisbursementValue !== null && approvedRemainingDisbursement !== null
    ? String(Math.max(0, approvedRemainingDisbursement - furtherDisbursementValue))
    : '';

  const hasUnsavedInterestRateChange = (() => {
    const currentRate = form.interestRate === undefined || form.interestRate === null || String(form.interestRate).trim() === ''
      ? null
      : String(form.interestRate).trim();
    return currentRate !== initialInterestRateRef.current;
  })();

  const handleSaveAndContinue = async () => {
    if (workflowLocked) return;
    if (requestMode) {
      if (!furtherDisbursementRequestId || !agentCustomerId || !applicationProductDetailsId) return;
      const requestedAmount = finiteNumber(form.furtherDisbursementAmount);
      if (requestedAmount == null || requestedAmount <= 0 || !form.furtherDisbursementDate) {
        setSaveState({ saving: false, error: 'Enter a valid disbursement amount and date.', success: '' });
        return;
      }
      setSaveState({ saving: true, error: '', success: '' });
      try {
        await loadFurtherDisbursementEligibility(agentCustomerId, applicationProductDetailsId);
        await operationsFurtherDisbursementService.updateRequestLoanBasic(furtherDisbursementRequestId, {
          disbursementAmount: requestedAmount,
          disbursementDate: form.furtherDisbursementDate,
          proposedInterestRatePercent: null,
          proposedBaseRate: finiteNumber(form.proposedBaseRate),
          proposedMargin: finiteNumber(form.proposedMargin),
          remarks: form.remarks || '',
        });
        await loadFurtherDisbursementEligibility(agentCustomerId, applicationProductDetailsId);
        await operationsFurtherDisbursementService.previewRequest(furtherDisbursementRequestId, {});
        await refreshWorkflow();
        setSaveState({ saving: false, error: '', success: 'Further disbursement loan details saved.' });
        navigate(buildOperationsRoute(getOperationsWorkflowRoute(ROUTES.MAKER_FEES, roleCode), {
          applicationId: agentCustomerId,
          applicationProductDetailsId,
          mode: 'FURTHER_DISBURSEMENT',
          requestId: furtherDisbursementRequestId,
        }));
      } catch (error) {
        setSaveState({ saving: false, error: getFurtherDisbursementApiErrorMessage(error, 'Unable to save further disbursement loan details.'), success: '' });
      }
      return;
    }
    if (!firstDisbursementCorrectionAllowed && firstDisbursementRecorded === true) {
      setSaveState({
        saving: false,
        error: firstDisbursementCorrectionBlock || 'First Disbursement Amount cannot be corrected in the current workflow state.',
        success: '',
      });
      return;
    }
    const validationError = validateLoanBasicDetailsForm(form, {
      approvedTenureMonths,
      frequencies: masterOptions.frequencies,
      emiDays: masterOptions.emiDays,
      chargeTypes: masterOptions.chargeTypes,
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
    const previousPersistedForm = persistedFormRef.current || {};
    const firstDisbursementChanged = formValuesDiffer(previousPersistedForm, form, ['disbursementAmount']);
    const scheduleBasisChanged = formValuesDiffer(previousPersistedForm, form, SCHEDULE_BASIS_FORM_FIELDS);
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
      const authoritativeForm = {
        ...form,
        scheduleMethodId: authoritativeScheduleMethodId || form.scheduleMethodId,
        interestRate: authoritativeInterestRate !== null ? String(authoritativeInterestRate) : '',
        baseRate: responseBaseRate != null ? String(responseBaseRate) : form.baseRate,
        margin: responseMargin != null ? String(responseMargin) : form.margin,
        maturityDate: dateInputValue(responseMaturityDate),
        loanAmount: responseLoanAmount != null ? String(responseLoanAmount) : form.loanAmount,
        disbursementAmount:
          responseFirstDisbursementAmount != null
            ? String(responseFirstDisbursementAmount)
            : form.disbursementAmount,
        totalDisbursements:
          responseTotalDisbursements != null
            ? String(responseTotalDisbursements)
            : form.totalDisbursements,
        netLoanAmount: responseNetLoanAmount != null ? String(responseNetLoanAmount) : form.netLoanAmount,
        remainingDisbursementAmount:
          responseRemainingDisbursementAmount != null
            ? String(responseRemainingDisbursementAmount)
            : form.remainingDisbursementAmount,
      };
      setForm(authoritativeForm);
      persistedFormRef.current = { ...authoritativeForm };
      setInterestRateExplicit(validInterestRate(responseInterestRate) !== null);
      interestRateEditedRef.current = false;
      setMarginPreviewActive(false);
      persistedScheduleMethodIdRef.current = authoritativeScheduleMethodId || null;
      initialInterestRateRef.current = validInterestRate(responseInterestRate) === null
        ? null
        : String(responseInterestRate);

      if (scheduleBasisChanged) {
        markScheduleBasisChanged(
          agentCustomerId,
          applicationProductDetailsId,
          {
            ...basicResult,
            tenureMonths: approvedTenureMonths,
            paymentFrequencyId: authoritativeForm.repaymentFrequency,
            emiDayMasterId: authoritativeForm.emiDayMasterId,
            emiDayOfMonth: authoritativeForm.emiDayOfMonth,
            loanStartDate: authoritativeForm.loanStartDate,
            nextInterestFrequencyDate: authoritativeForm.nextInterestFrequencyDate,
            nextCapitalizationFrequencyDate: authoritativeForm.nextCapitalizationFrequencyDate,
            nextPaymentFrequencyDate: authoritativeForm.nextPaymentFrequencyDate,
            interestRatePercent: authoritativeInterestRate,
            scheduleMethodId: authoritativeScheduleMethodId,
            scheduleMethodCode: selectedScheduleMethod?.scheduleMethodCode,
            loanAmount: authoritativeForm.loanAmount,
            firstDisbursementAmount: authoritativeForm.disbursementAmount,
            totalDisbursements: authoritativeForm.totalDisbursements,
          },
          firstDisbursementChanged
            ? 'first-disbursement'
            : scheduleMethodChanged
              ? 'schedule-method'
              : interestRateChanged
                ? 'interest-rate'
                : 'loan-basic'
        );
      }

      const penaltyPayload = buildPenaltyPayload({
        form,
        agentCustomerId,
        applicationProductDetailsId,
        createdBy,
        existingId: savedPenaltyId,
        chargeTypes: masterOptions.chargeTypes,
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

      const refreshedDisbursementRows = await operationsLoanBasicDetailsService.getDisbursementsByCustomer(agentCustomerId);
      const refreshedRecordedState = recordedFirstDisbursementState(
        refreshedDisbursementRows,
        applicationProductDetailsId
      );
      if (refreshedRecordedState === null) {
        throw new Error('Loan Basic Details were saved, but the updated disbursement ledger could not be verified for this product.');
      }
      setDisbursementState({ status: 'ready', rows: refreshedDisbursementRows, error: '' });
      setFirstDisbursementRecorded(refreshedRecordedState);

      setSaveState({ saving: false, error: '', success: 'Loan basic details saved successfully.' });
      const notices = [];
      if (firstDisbursementChanged && activeScheduleState.schedule) {
        notices.push('The First Disbursement Amount was changed and saved. Verify and regenerate the repayment schedule before continuing, then refresh KFS.');
      }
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
        navigate(buildContextRoute(ROUTES.MAKER_FEES));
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

  const requestDataLoadBlocked = requestMode && (applicationDataState.loading || Boolean(applicationDataState.error) || masterLoadState.status === 'loading');

  return (
    <OperationsLayout title="Loan Basic Details" subtitle="Operations Maker workflow">
      <div className="operations-loan-page">
        <OperationsWorkflowSteps
          activeStepId="loan-basic-details"
          applicationId={applicationId}
          roleCode={roleCode}
          completedStepIds={savedBasicId ? ['loan-basic-details'] : []}
        />

        {!requestMode && (furtherDisbursementState.status === 'error' || furtherDisbursementState.status === 'blocked') && (
          <div className="operations-state-card operations-state-card--error" role="alert">
            <p>{furtherDisbursementState.error}</p>
          </div>
        )}

        {applicationDataState.loading && (
          <div className="operations-state-card" role="status">
            Loading application details…
          </div>
        )}
        {requestMode && masterLoadState.status === 'loading' && (
          <div className="operations-state-card" role="status">Loading loan master options…</div>
        )}
        {requestMode && masterLoadState.status === 'error' && (
          <div className="operations-state-card operations-state-card--error" role="alert">
            <p>Some loan master options could not be loaded: {masterLoadState.failed.join(', ')}.</p>
            <button type="button" className="operations-secondary-button" onClick={() => setMasterReloadKey((current) => current + 1)}>
              Retry
            </button>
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

        {!requestDataLoadBlocked && (
        <form className="operations-loan-form" onSubmit={(event) => event.preventDefault()} noValidate>
          {SECTIONS.map((section) => (
              <section
                className={[
                  'operations-loan-section',
                  section.id === 'payment-details' ? 'operations-loan-section--payment-details' : '',
                  section.id === 'overdue-penalty-details' ? 'operations-loan-section--overdue-penalty' : '',
                ]
                  .join(' ')
                  .trim()}
                key={section.id}
              >
              <div className={[
                'operations-loan-section-heading',
                section.id === 'key-details' ? 'operations-loan-section-heading--with-action' : '',
              ].join(' ').trim()}>
                <div>
                  <h2>{section.title}</h2>
                </div>
                {section.id === 'key-details' && (
                  <div className="operations-loan-section-heading-actions">
                    {!requestMode
                      && Boolean(furtherDisbursementState.action)
                      && (furtherDisbursementState.status === 'ready' || furtherDisbursementState.status === 'starting')
                      && (
                        <button
                          type="button"
                          className="operations-loan-button operations-loan-button--primary operations-loan-further-disbursement-button"
                          onClick={handleOpenFurtherDisbursement}
                          disabled={furtherDisbursementState.status === 'starting'}
                        >
                          {furtherDisbursementState.status === 'starting'
                            ? 'Opening…'
                            : furtherDisbursementState.action === 'view'
                              ? 'View Disbursement'
                              : furtherDisbursementState.action === 'resume'
                                ? 'Resume Disbursement'
                                : 'Disbursement'}
                        </button>
                      )}
                  </div>
                )}
              </div>
              <fieldset disabled={workflowLocked} className="operations-loan-workflow-lock">
              <div className="operations-loan-fields">
                {section.fields.map((field) => (
                  <Field
                    key={field.name}
                    field={
                      requestMode
                        ? field.type === 'select' && field.optionsKey
                          ? { ...field, readOnly: false, disabled: true, protectedMaster: true }
                          : { ...field, readOnly: true, disabled: true }
                        : field.name === 'disbursementAmount' && !firstDisbursementCorrectionAllowed
                          ? {
                            ...field,
                            readOnly: true,
                            disabled: true,
                          }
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
              </fieldset>
            </section>
          ))}

          {requestMode && (
            <section className="operations-loan-section" aria-labelledby="further-disbursement-details-title">
              <div className="operations-loan-section-heading">
                <h2 id="further-disbursement-details-title">Further Disbursement Details</h2>
              </div>
              <div className="operations-loan-fields">
                {REQUEST_FIELDS.map((field) => (
                  <Field
                    key={field.name}
                    field={{ ...field, disabled: workflowLocked }}
                    value={field.name === 'availableDisbursementAmount'
                      ? remainingDisbursementAmount
                      : field.name === 'proposedTotalDisbursements'
                        ? proposedTotalDisbursements
                        : field.name === 'proposedRemainingDisbursementAmount'
                          ? proposedRemainingDisbursementAmount
                          : form[field.name]}
                    onChange={updateField}
                    options={EMPTY_OPTIONS}
                  />
                ))}
              </div>
            </section>
          )}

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
                    workflowLocked
                    ||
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
        )}
      </div>
    </OperationsLayout>
  );
}

export default function LoanBasicDetails() {
  const { isFurtherDisbursement } = useOperationsApplication();
  return <InitialLoanBasicDetails requestMode={isFurtherDisbursement} />;
}
