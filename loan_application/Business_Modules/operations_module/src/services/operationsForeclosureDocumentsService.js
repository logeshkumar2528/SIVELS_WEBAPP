import approvalDocumentService from '../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import {
  OPERATIONS_DOCUMENT_TYPES,
  operationsApplicationService,
} from './operationsApplicationService';
import operationsLoanBasicDetailsService from './operationsLoanBasicDetailsService';
import operationsRepaymentScheduleService from './operationsRepaymentScheduleService';
import {
  buildStatementOfAccountModel,
  generateStatementOfAccountPdf,
  statementOfAccountFileName,
} from './statementOfAccountExport';
import { getCreatedByUserId } from './operationsLodDetailsService';
import { getForeclosureApiErrorMessage } from './operationsForeclosureService';

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && String(record[key]).trim() !== '') {
      return record[key];
    }
  }
  return null;
}

function sameIdentifier(left, right) {
  if (left === undefined || left === null || right === undefined || right === null) return false;
  return String(left).trim() === String(right).trim();
}

function unwrapScheduleResponse(response) {
  const payload = response?.value ?? response?.data ?? response?.result ?? response;
  const schedule = payload?.schedule ?? payload?.Schedule ?? null;
  const details = payload?.details ?? payload?.Details ?? [];
  return {
    schedule: schedule && typeof schedule === 'object' ? schedule : (payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : null),
    details: Array.isArray(details) ? details : [],
  };
}

function extractDetailsResponse(response) {
  const payload = response?.value ?? response?.data ?? response?.result ?? response;
  if (Array.isArray(payload)) return payload;
  const details = payload?.details ?? payload?.Details;
  return Array.isArray(details) ? details : [];
}

function getCustomerRecord(value) {
  const source = value?.value ?? value?.data ?? value?.result ?? value;
  if (!source || typeof source !== 'object') return null;
  return source.application || source.Application || source.customer || source.Customer || source;
}

export function readDocumentId(document) {
  const id = document?.documentId ?? document?.DocumentId ?? document?.id ?? document?.Id;
  const numeric = Number(id);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

export function readBoundCalculationId(document) {
  return readValue(
    document,
    'operationsForeclosureCalculationId',
    'OperationsForeclosureCalculationId',
  );
}

export function readBoundScheduleId(document) {
  return readValue(
    document,
    'operationsRepaymentScheduleId',
    'OperationsRepaymentScheduleId',
  );
}

export function readBoundScheduleVersion(document) {
  return readValue(document, 'scheduleVersion', 'ScheduleVersion');
}

export function readRequiresRefresh(document, flagKeys = []) {
  for (const key of flagKeys) {
    if (document?.[key] === true) return true;
  }
  return false;
}

/**
 * True when the stored PDF is unbound, BE-marked stale, or bound to a different calc than the open request/calc.
 */
export function isForeclosureBoundDocumentStale(document, expectedCalculationId, refreshFlagKeys = []) {
  if (!expectedCalculationId) return false;
  if (!document) return true;
  if (readRequiresRefresh(document, refreshFlagKeys)) return true;
  const boundId = readBoundCalculationId(document);
  if (boundId == null) return true;
  return !sameIdentifier(boundId, expectedCalculationId);
}

export function isSoaScheduleBindingMismatch(document, expectedScheduleId, expectedScheduleVersion) {
  if (!document || expectedScheduleId == null || expectedScheduleVersion == null) return false;
  return !sameIdentifier(readBoundScheduleId(document), expectedScheduleId)
    || !sameIdentifier(readBoundScheduleVersion(document), expectedScheduleVersion);
}

export async function getForeclosureBoundDocument(applicationProductDetailsId, documentType) {
  if (!applicationProductDetailsId || !documentType) return null;
  return approvalDocumentService.getApplicationDocument(applicationProductDetailsId, documentType);
}

export async function loadForeclosureBoundDocumentStatuses(
  applicationProductDetailsId,
  expectedCalculationId,
  expectedScheduleId = null,
  expectedScheduleVersion = null,
) {
  const [soaResult, letterResult] = await Promise.allSettled([
    getForeclosureBoundDocument(applicationProductDetailsId, OPERATIONS_DOCUMENT_TYPES.SOA),
    getForeclosureBoundDocument(applicationProductDetailsId, OPERATIONS_DOCUMENT_TYPES.FORECLOSURE_LETTER),
  ]);

  const soaDocument = soaResult.status === 'fulfilled' ? soaResult.value : null;
  const letterDocument = letterResult.status === 'fulfilled' ? letterResult.value : null;

  return {
    soa: {
      document: soaDocument,
      documentId: readDocumentId(soaDocument),
      scheduleId: readBoundScheduleId(soaDocument),
      scheduleVersion: readBoundScheduleVersion(soaDocument),
      scheduleBindingMismatch: isSoaScheduleBindingMismatch(
        soaDocument,
        expectedScheduleId,
        expectedScheduleVersion,
      ),
      loadError: soaResult.status === 'rejected'
        ? getForeclosureApiErrorMessage(soaResult.reason, 'Unable to load SOA document status.')
        : '',
    },
    letter: {
      document: letterDocument,
      documentId: readDocumentId(letterDocument),
      calculationId: readBoundCalculationId(letterDocument),
      requiresRefresh: isForeclosureBoundDocumentStale(
        letterDocument,
        expectedCalculationId,
        ['foreclosureLetterRequiresRefresh', 'ForeclosureLetterRequiresRefresh'],
      ),
      loadError: letterResult.status === 'rejected'
        ? getForeclosureApiErrorMessage(letterResult.reason, 'Unable to load Foreclosure Letter status.')
        : '',
    },
  };
}

export async function loadSoaSourceData(agentCustomerId, applicationProductDetailsId) {
  const [applicationResult, loanBasicResult, scheduleResult, disbursementsResult] = await Promise.allSettled([
    operationsApplicationService.getApplicationById(agentCustomerId),
    operationsLoanBasicDetailsService.getByCustomer(agentCustomerId, applicationProductDetailsId),
    operationsRepaymentScheduleService.getByCustomer(agentCustomerId, applicationProductDetailsId),
    operationsLoanBasicDetailsService.getDisbursementsByCustomer(agentCustomerId),
  ]);

  if (applicationResult.status === 'rejected') {
    throw new Error(getForeclosureApiErrorMessage(applicationResult.reason, 'Unable to load the customer application for SOA.'));
  }
  if (loanBasicResult.status === 'rejected') {
    throw new Error(getForeclosureApiErrorMessage(loanBasicResult.reason, 'Unable to load Loan Basic Details for SOA.'));
  }
  if (scheduleResult.status === 'rejected') {
    throw new Error(getForeclosureApiErrorMessage(scheduleResult.reason, 'Unable to load the repayment schedule for SOA.'));
  }

  const application = getCustomerRecord(applicationResult.value);
  const loanBasic = loanBasicResult.value;
  if (!loanBasic) throw new Error('Saved Loan Basic Details are required before generating the SOA.');

  let { schedule, details } = unwrapScheduleResponse(scheduleResult.value);
  if (!schedule) throw new Error('An active repayment schedule is required before generating the SOA.');

  if (!details.length) {
    const scheduleId = readValue(
      schedule,
      'operationsRepaymentScheduleId',
      'OperationsRepaymentScheduleId',
      'repaymentScheduleId',
      'RepaymentScheduleId',
      'id',
    );
    if (scheduleId != null) {
      try {
        details = extractDetailsResponse(await operationsRepaymentScheduleService.getDetails(scheduleId));
      } catch (error) {
        throw new Error(getForeclosureApiErrorMessage(error, 'Unable to load repayment schedule installments for SOA.'));
      }
    }
  }
  if (!details.length) throw new Error('Repayment schedule installments are required before generating the SOA.');

  const disbursements = disbursementsResult.status === 'fulfilled' ? (disbursementsResult.value || []) : [];

  return { application, loanBasic, schedule, details, disbursements };
}

export async function generateAndSaveSoaPdf({
  agentCustomerId,
  applicationProductDetailsId,
  customerCode,
  operationsRepaymentScheduleId,
  scheduleVersion,
  uploadedBy: uploadedByOverride,
}) {
  const uploadedBy = uploadedByOverride || getCreatedByUserId();
  const code = String(customerCode || '').trim();
  if (!agentCustomerId || !applicationProductDetailsId || !code || !uploadedBy) {
    throw new Error('Application, customer code, or signed-in user is missing for SOA save.');
  }

  const { application, loanBasic, schedule, details, disbursements } = await loadSoaSourceData(
    agentCustomerId,
    applicationProductDetailsId,
  );

  const authoritativeScheduleId = readValue(
    schedule,
    'operationsRepaymentScheduleId',
    'OperationsRepaymentScheduleId',
    'repaymentScheduleId',
    'RepaymentScheduleId',
    'id',
    'Id',
  );
  const authoritativeScheduleVersion = readValue(
    schedule,
    'scheduleVersion',
    'ScheduleVersion',
    'version',
    'Version',
  );
  if (authoritativeScheduleId == null || authoritativeScheduleVersion == null) {
    throw new Error('The authoritative repayment schedule ID and version are required before saving the SOA. Refresh the repayment schedule and try again.');
  }
  if (operationsRepaymentScheduleId != null && !sameIdentifier(operationsRepaymentScheduleId, authoritativeScheduleId)) {
    throw new Error('The repayment schedule changed before the SOA was saved. Refresh the schedule and try again.');
  }
  if (scheduleVersion != null && !sameIdentifier(scheduleVersion, authoritativeScheduleVersion)) {
    throw new Error('The repayment schedule version changed before the SOA was saved. Refresh the schedule and try again.');
  }

  const model = await buildStatementOfAccountModel({
    agentCustomerId,
    application,
    loanBasic,
    schedule,
    details,
    disbursements,
  });
  const pdf = await generateStatementOfAccountPdf(model);
  const fileName = statementOfAccountFileName(model.customerCifId || code);

  const result = await approvalDocumentService.uploadApplicationDocument({
    pdf,
    fileName,
    applicationProductDetailsId,
    agentCustomerId,
    customerCode: code,
    documentType: OPERATIONS_DOCUMENT_TYPES.SOA,
    uploadedBy,
    operationsRepaymentScheduleId: authoritativeScheduleId,
    scheduleVersion: authoritativeScheduleVersion,
  });

  return {
    result,
    pdf,
    fileName,
    model,
    operationsRepaymentScheduleId: authoritativeScheduleId,
    scheduleVersion: authoritativeScheduleVersion,
  };
}

export async function downloadForeclosureBoundPdf(documentId) {
  if (!documentId) throw new Error('No saved document is available to download.');
  const response = await operationsApplicationService.downloadExistingApplicationDocument(documentId);
  const blob = response?.data instanceof Blob
    ? response.data
    : new Blob([response?.data], { type: 'application/pdf' });
  return blob;
}

export default {
  OPERATIONS_DOCUMENT_TYPES,
  readDocumentId,
  readBoundCalculationId,
  readBoundScheduleId,
  readBoundScheduleVersion,
  isForeclosureBoundDocumentStale,
  isSoaScheduleBindingMismatch,
  getForeclosureBoundDocument,
  loadForeclosureBoundDocumentStatuses,
  loadSoaSourceData,
  generateAndSaveSoaPdf,
  downloadForeclosureBoundPdf,
};
