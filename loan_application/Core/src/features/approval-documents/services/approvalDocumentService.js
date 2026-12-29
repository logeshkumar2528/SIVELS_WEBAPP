/**
 * approvalDocumentService.js
 * ----------------------------
 * Dedicated API service layer for shared application PDF documents (Sanction Letter, KFS, LOD, foreclosure letter).
 *
 * Architecture:
 *   - Lives under Core/src/features/approval-documents/services/
 *   - Reuses the shared Core axiosInstance for baseURL, auth token injection, timeout, and error handling.
 *   - Decoupled from Business_Modules (zero dependencies on back_office or credit_manager).
 *   - Safely unwraps backend response envelopes.
 */

import axiosInstance from '../../../api/axiosInstance';
import { getStoredUser } from '../../../auth/session';

/**
 * Safely unwrap data from various backend response envelope structures.
 *
 * @param {any} res - Axios response or response.data
 * @returns {any} Unwrapped data
 */
export function unwrapResponse(res) {
  if (res == null) return null;
  const data = res?.data !== undefined ? res.data : res;
  if (data == null) return null;

  // Handle standard .NET / Spring / Node response wrappers
  if (data.value !== undefined) return data.value;
  if (data.data !== undefined) return data.data;
  if (data.result !== undefined) return data.result;

  return data;
}

/** Resolve CustomerCode from either normalized verification data or raw API envelopes. */
export function resolveCustomerCode(value) {
  const queue = [{ value, depth: 0 }];
  const visited = new Set();
  const keys = ['customerCode', 'CustomerCode'];

  while (queue.length) {
    const { value: current, depth } = queue.shift();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);

    for (const key of keys) {
      const candidate = current[key];
      if (candidate !== undefined && candidate !== null) {
        const code = String(candidate).trim();
        if (code && !/^n\/a$/i.test(code)) return code;
      }
    }

    if (depth >= 5) continue;
    Object.values(current).forEach((child) => {
      if (child && typeof child === 'object') queue.push({ value: child, depth: depth + 1 });
    });
  }

  return '';
}

/** Resolve the persisted application-product identifier from normalized/raw data. */
export function resolveApplicationProductDetailsId(value) {
  const queue = [{ value, depth: 0 }];
  const visited = new Set();
  const keys = ['applicationProductDetailsId', 'ApplicationProductDetailsId'];

  while (queue.length) {
    const { value: current, depth } = queue.shift();
    if (!current || typeof current !== 'object' || visited.has(current)) continue;
    visited.add(current);

    for (const key of keys) {
      const candidate = Number(current[key]);
      if (Number.isFinite(candidate) && candidate > 0) return candidate;
    }

    if (depth >= 5) continue;
    Object.values(current).forEach((child) => {
      if (child && typeof child === 'object') queue.push({ value: child, depth: depth + 1 });
    });
  }

  return null;
}

/** Normalize the official identifier DTO once for all approval-document consumers. */
export function normalizeLoanIdentifier(value) {
  const record = unwrapResponse(value);
  if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
  return {
    ...record,
    loanAccountNumber: record.loanAccountNumber ?? record.LoanAccountNumber ?? null,
    sanctionLetterId: record.sanctionLetterId ?? record.SanctionLetterId ?? null,
  };
}

/**
 * Resolve the authenticated staff/user id used for document audit fields.
 * Application verification data describes the customer/application and must
 * not be used as the source of the current uploader identity.
 */
export function resolveUploadedBy(applicationData) {
  const positiveId = (value) => {
    const id = Number(value);
    return Number.isFinite(id) && id > 0 ? id : null;
  };

  const readJson = (key) => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  if (typeof localStorage === 'undefined') return null;

  const currentUser = getStoredUser(['MAKER', 'CHECKER']) || readJson('sivels_currentUser');
  const roleCode = String(currentUser?.roleCode || currentUser?.role || '').toUpperCase();
  const roleSpecificId =
    roleCode.includes('CREDIT')
      ? positiveId(currentUser?.userId ?? currentUser?.staffId ?? currentUser?.operationsUserId ?? currentUser?.creditManagerId)
      : roleCode.includes('BACK')
        ? positiveId(currentUser?.userId ?? currentUser?.staffId ?? currentUser?.operationsUserId ?? currentUser?.backOfficeId)
        : roleCode === 'RM' || roleCode.includes('RELATIONSHIP')
          ? positiveId(currentUser?.userId ?? currentUser?.staffId ?? currentUser?.operationsUserId ?? currentUser?.rmId)
          : positiveId(currentUser?.userId ?? currentUser?.staffId ?? currentUser?.operationsUserId);
  if (roleSpecificId) return roleSpecificId;

  const creditManagerAuth = readJson('creditManagerAuth');
  const creditManagerId = positiveId(
    creditManagerAuth?.userId ?? creditManagerAuth?.staffId ?? creditManagerAuth?.creditManagerId
  );
  if (creditManagerId) return creditManagerId;

  const backOfficeAuth = readJson('backOfficeAuth');
  const backOfficeId = positiveId(
    backOfficeAuth?.userId ?? backOfficeAuth?.staffId ?? backOfficeAuth?.backOfficeId ?? backOfficeAuth?.id
  );
  if (backOfficeId) return backOfficeId;

  const rmData = readJson('rmData');
  const rmId = positiveId(rmData?.userId ?? rmData?.staffId ?? rmData?.rmId ?? localStorage.getItem('rmId'));
  if (rmId) return rmId;

  const directUserId = positiveId(localStorage.getItem('userId'));
  if (directUserId) return directUserId;

  // Last fallback supports older screens that still expose the authenticated
  // identity inside their normalized data, while preferring user/staff IDs.
  return positiveId(
    applicationData?.userId ??
      applicationData?.staffId ??
      applicationData?.operationsUserId ??
      applicationData?.creditManagerUserId ??
      applicationData?.creditManagerId ??
      applicationData?.rmId
  );
}

export const approvalDocumentService = {
  /** Normalize document list envelopes from ApplicationDocuments endpoints. */
  listApplicationDocuments: (payload) => {
    const data = unwrapResponse(payload);
    if (Array.isArray(data)) return data;
    if (Array.isArray(data?.items)) return data.items;
    if (Array.isArray(data?.documents)) return data.documents;
    if (data?.document && typeof data.document === 'object') return [data.document];
    if (data && typeof data === 'object') return [data];
    return [];
  },

  /**
   * Find an existing application document for a specific document type.
   * Tries a typed query first, then falls back to the full application list so
   * older rows (APPLICATION_PDF / RECOMMENDATION_SHEET) are still updated via PUT.
   */
  getApplicationDocument: async (applicationProductDetailsId, documentType) => {
    const matchType = String(documentType || '').toUpperCase();
    const pickMatch = (documents) =>
      (documents || []).find((document) => {
        const type = document?.documentType
          ?? document?.DocumentType
          ?? document?.documentTypeCode
          ?? document?.DocumentTypeCode
          ?? document?.documentTypeName
          ?? document?.DocumentTypeName;
        return String(type || '').toUpperCase() === matchType;
      }) || null;

    const fetchDocuments = async (params) => {
      const response = await axiosInstance.get(
        `/ApplicationDocuments/application/${encodeURIComponent(applicationProductDetailsId)}/application-pdf`,
        params ? { params } : undefined
      );
      return approvalDocumentService.listApplicationDocuments(response);
    };

    try {
      const typed = pickMatch(await fetchDocuments({ documentType }));
      if (typed) return typed;
    } catch (error) {
      if (error?.response?.status !== 404) throw error;
    }

    try {
      return pickMatch(await fetchDocuments());
    } catch (error) {
      if (error?.response?.status === 404) return null;
      throw error;
    }
  },

  /**
   * Persist a generated approval PDF against the application. The backend
    * keeps each document type in its own record (for example SANCTION_LETTER,
    * KFS, LOD, and FORECLOSURE_LETTER), so this is safe to call from any
    * document's save action.
   */
  uploadApplicationDocument: async ({
    pdf,
    fileName,
    applicationProductDetailsId,
    agentCustomerId,
    customerCode,
    documentType,
    uploadedBy,
    operationsRepaymentScheduleId,
    scheduleVersion,
    operationsFurtherDisbursementRequestId,
    operationsForeclosureCalculationId,
    existingDocumentId,
    signatureSlotsJson,
  }) => {
    const missing = [];
    if (!pdf) missing.push('PDF');
    if (!fileName) missing.push('file name');
    if (!applicationProductDetailsId) missing.push('applicationProductDetailsId');
    if (!agentCustomerId) missing.push('agentCustomerId');
    if (!customerCode) missing.push('customerCode');
    if (!documentType) missing.push('documentType');
    const uploaderId = uploadedBy !== undefined && uploadedBy !== null && String(uploadedBy).trim() !== ''
      ? String(uploadedBy).trim()
      : '';
    if (!uploaderId || uploaderId === '0') missing.push('uploadedBy');
    const normalizedType = String(documentType || '').toUpperCase();
    const isSoa = normalizedType === 'SOA';
    const hasScheduleBinding = operationsRepaymentScheduleId != null || scheduleVersion != null;
    const hasFurtherDisbursementBinding = !isSoa && operationsFurtherDisbursementRequestId != null;
    const requiresForeclosureCalc = normalizedType === 'FORECLOSURE_LETTER';
    const hasForeclosureCalcBinding = !isSoa
      && operationsForeclosureCalculationId != null
      && String(operationsForeclosureCalculationId).trim() !== '';
    if (hasScheduleBinding) {
      if (operationsRepaymentScheduleId == null) missing.push('operationsRepaymentScheduleId');
      if (scheduleVersion == null) missing.push('scheduleVersion');
    }
    if (hasFurtherDisbursementBinding && !hasScheduleBinding) {
      missing.push('operationsRepaymentScheduleId', 'scheduleVersion');
    }
    if (requiresForeclosureCalc && !hasForeclosureCalcBinding) {
      missing.push('operationsForeclosureCalculationId');
    }
    if (missing.length) {
      throw new Error(`Application document upload details are incomplete: ${missing.join(', ')}.`);
    }

    const pdfBlob = (typeof Blob !== 'undefined' && pdf instanceof Blob) ? pdf : pdf?.output?.('blob');
    if (!pdfBlob) throw new Error('A generated PDF is required for application document upload.');

    const formData = new FormData();
    formData.append('file', pdfBlob, fileName);
    formData.append('applicationProductDetailsId', String(applicationProductDetailsId));
    formData.append('agentCustomerId', String(agentCustomerId));
    formData.append('customerCode', String(customerCode));
    formData.append('documentType', String(documentType));
    formData.append('uploadedBy', uploaderId);
    if (hasScheduleBinding) {
      formData.append('operationsRepaymentScheduleId', String(operationsRepaymentScheduleId));
      formData.append('scheduleVersion', String(scheduleVersion));
    }
    if (hasFurtherDisbursementBinding) {
      formData.append('operationsFurtherDisbursementRequestId', String(operationsFurtherDisbursementRequestId));
    }
    if (hasForeclosureCalcBinding) {
      formData.append('operationsForeclosureCalculationId', String(operationsForeclosureCalculationId));
    }
    if (signatureSlotsJson !== undefined && signatureSlotsJson !== null && signatureSlotsJson !== '') {
      const serializedSlots = typeof signatureSlotsJson === 'string'
        ? signatureSlotsJson
        : JSON.stringify(signatureSlotsJson);
      formData.append('signatureSlotsJson', serializedSlots);
    }

    const existingDocument = existingDocumentId
      ? { documentId: existingDocumentId }
      : await approvalDocumentService.getApplicationDocument(applicationProductDetailsId, documentType);
    const documentId = existingDocument?.documentId
      ?? existingDocument?.DocumentId
      ?? existingDocument?.applicationDocumentId
      ?? existingDocument?.ApplicationDocumentId;

    if (documentId) {
      const response = await axiosInstance.put(
        `/ApplicationDocuments/${encodeURIComponent(documentId)}/application-pdf`,
        formData
      );
      const updated = unwrapResponse(response);
      return await approvalDocumentService.getApplicationDocument(applicationProductDetailsId, documentType)
        || updated;
    }

    const createdResponse = await axiosInstance.post('/ApplicationDocuments/application-pdf', formData);
    const created = unwrapResponse(createdResponse);
    const confirmed = await approvalDocumentService.getApplicationDocument(
      applicationProductDetailsId,
      documentType,
    );
    const confirmedDocumentId = confirmed?.documentId
      ?? confirmed?.DocumentId
      ?? confirmed?.applicationDocumentId
      ?? confirmed?.ApplicationDocumentId
      ?? created?.documentId
      ?? created?.DocumentId
      ?? created?.applicationDocumentId
      ?? created?.ApplicationDocumentId;

    if (!confirmedDocumentId) {
      throw new Error('Application document upload completed without a saved ApplicationDocuments record. Refresh the document status before retrying.');
    }

    // A 200 POST means the backend returned the existing active row without
    // replacing its file. Replace that row with the generated PDF, while a
    // successful create is confirmed through metadata only.
    if (createdResponse?.status === 200) {
      const replacementResponse = await axiosInstance.put(
        `/ApplicationDocuments/${encodeURIComponent(confirmedDocumentId)}/application-pdf`,
        formData,
      );
      const replaced = unwrapResponse(replacementResponse);
      return await approvalDocumentService.getApplicationDocument(applicationProductDetailsId, documentType)
        || replaced
        || confirmed
        || created;
    }

    return confirmed || created;
  },

  /**
   * Retrieve PD Assessment record by applicationProductDetailsId.
   * @param {string|number} applicationProductDetailsId
   */
  getPdAssessmentByApplication: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      `/ApplicationPdAssessment/byapplication/${encodeURIComponent(applicationProductDetailsId)}`
    );
    return unwrapResponse(response);
  },

  /**
   * Get the latest Credit Manager decision for an application.
   * Resolves to null when no decision exists (backend returns 404).
   * @param {string|number} agentCustomerId
   */
  getLatestCreditDecision: async (agentCustomerId) => {
    try {
      const response = await axiosInstance.get(
        `/ApplicationCreditDecision/by-customer/${encodeURIComponent(agentCustomerId)}/latest`
      );
      return unwrapResponse(response);
    } catch (err) {
      if (err?.response?.status === 404) return null;
      throw err;
    }
  },

  /**
   * Summary of existing obligations for an applicant.
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} applicantSequence
   */
  getLoanObligationsSummary: async (applicationProductDetailsId, applicantSequence = 0) => {
    const response = await axiosInstance.get(
      `/calculation/loan-obligations/summary/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve eligibility assessments by applicationProductDetailsId.
   * @param {string|number} applicationProductDetailsId
   */
  getAssessmentsByApplication: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      `/calculation/assessments/by-application/${encodeURIComponent(applicationProductDetailsId)}`
    );
    return unwrapResponse(response);
  },

  /**
   * Generic master / lookup data fetcher.
   * @param {string} path - Master endpoint path
   */
  getMaster: async (path) => {
    const response = await axiosInstance.get(path);
    return unwrapResponse(response);
  },

  /**
   * Generates official loan identifiers upon Credit Manager approval.
   * Handles 409 Conflict by safely extracting existing identifiers or retrieving them via GET.
   *
   * @param {string|number} agentCustomerId
   * @returns {Promise<Object>}
   */
  generateLoanIdentifier: async (agentCustomerId) => {
    if (!agentCustomerId) {
      throw new Error('Agent Customer ID is required to generate loan identifiers');
    }
    try {
      const response = await axiosInstance.post('/loan-identifiers', {
        agentCustomerId: Number(agentCustomerId),
      });
      return normalizeLoanIdentifier(response);
    } catch (err) {
      if (err?.response?.status === 409) {
        const conflictData = unwrapResponse(err.response);
        const normalizedConflict = normalizeLoanIdentifier(conflictData);
        if (normalizedConflict?.loanAccountNumber && normalizedConflict?.sanctionLetterId) {
          return normalizedConflict;
        }
        return approvalDocumentService.getLoanIdentifierByCustomer(agentCustomerId);
      }
      throw err;
    }
  },

  /**
   * Retrieves active loan identifiers for an approved customer (requires underwriting role).
   * Resolves to null on 404 Not Found.
   *
   * @param {string|number} agentCustomerId
   * @returns {Promise<Object|null>}
   */
  getLoanIdentifierByCustomer: async (agentCustomerId) => {
    if (!agentCustomerId) return null;
    try {
      const response = await axiosInstance.get(
        `/loan-identifiers/by-customer/${encodeURIComponent(agentCustomerId)}`
      );
      return normalizeLoanIdentifier(response);
    } catch (err) {
      if (err?.response?.status === 404) return null;
      throw err;
    }
  },

  /**
   * Retrieves the authenticated customer's own active loan identifiers (customer role).
   * Resolves to null on 404 Not Found.
   *
   * @returns {Promise<Object|null>}
   */
  getMyLoanIdentifier: async () => {
    try {
      const response = await axiosInstance.get('/loan-identifiers/my');
      return unwrapResponse(response);
    } catch (err) {
      if (err?.response?.status === 404) return null;
      throw err;
    }
  },
};

export default approvalDocumentService;
