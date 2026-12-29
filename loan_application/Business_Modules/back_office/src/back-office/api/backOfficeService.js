/**
 * backOfficeService.js
 * --------------------
 * Purpose:
 *   Centralized service layer for Back Office API communications.
 *
 * Architecture:
 *   - Reuses the shared Core axiosInstance for baseURL, timeout, token injection, and error handling.
 *   - Provides typed, clean asynchronous service calls.
 *   - Safely unwraps backend response envelopes ([...], { data: [...] }, { value: [...] }, { result: [...] }).
 */

import axiosInstance from '../../../../../Core/src/api/axiosInstance';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import {
  applicationAgentDocumentsPath,
  readApplicationAgentDocuments,
} from '../../../../../Core/src/services/customerDocumentService';
import { BACK_OFFICE_ENDPOINTS } from './endpoints';

const inFlightReadinessRequests = new Map();
const applicationEditStateCache = new Map();
const applicationEditStateRequests = new Map();
const APPLICATION_EDIT_STATE_CACHE_TTL_MS = 15_000;
let lastApplicationEditStateSessionKey = null;

function readinessRequestKey(agentCustomerId) {
  return `${getAccessToken() || ''}:${String(agentCustomerId ?? '').trim()}`;
}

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

function normalizeEditStateId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function normalizeEditStateCode(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  return String(value).trim().toUpperCase().replace(/[\s-]+/g, '_');
}

function editStateSessionKey() {
  const token = getAccessToken() || '';
  if (lastApplicationEditStateSessionKey !== null && lastApplicationEditStateSessionKey !== token) {
    applicationEditStateCache.clear();
  }
  lastApplicationEditStateSessionKey = token;
  return token;
}

function normalizeApplicationEditState(payload, customerId, productId, sessionKey) {
  const data = unwrapResponse(payload);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('The Back Office application edit-state response is missing.');
  }

  const responseCustomerId = normalizeEditStateId(data.agentCustomerId ?? data.AgentCustomerId);
  const responseProductId = normalizeEditStateId(
    data.applicationProductDetailsId ?? data.ApplicationProductDetailsId,
  );
  if (responseCustomerId !== null && responseCustomerId !== customerId) {
    throw new Error('The Back Office edit-state response does not match the selected customer.');
  }
  if (responseProductId !== null && responseProductId !== productId) {
    throw new Error('The Back Office edit-state response does not match the selected application product.');
  }

  const status = Number(data.status ?? data.Status);
  const workflowStatusCode = normalizeEditStateCode(
    data.workflowStatusCode ?? data.WorkflowStatusCode,
  );
  const canEdit = data.canEdit ?? data.CanEdit;
  const canEditApplication = data.canEditApplication ?? data.CanEditApplication;
  const canReplaceDocuments = data.canReplaceDocuments ?? data.CanReplaceDocuments;
  const enforced = data.enforced ?? data.Enforced;

  if (!Number.isInteger(status) || typeof canEdit !== 'boolean'
    || typeof canEditApplication !== 'boolean'
    || typeof canReplaceDocuments !== 'boolean'
    || enforced !== true || !workflowStatusCode) {
    throw new Error('The Back Office application edit-state response is incomplete or unenforced.');
  }
  if (getAccessToken() !== sessionKey) {
    throw new Error('The authenticated session changed while verifying Back Office edit permissions.');
  }

  return {
    agentCustomerId: customerId,
    applicationProductDetailsId: productId,
    status,
    workflowStatusCode,
    canEdit,
    canEditApplication,
    canReplaceDocuments,
    reason: data.reason ?? data.Reason ?? '',
    enforced: true,
    loading: false,
    error: null,
  };
}

async function getApplicationEditState(agentCustomerId, applicationProductDetailsId, { force = false } = {}) {
  const customerId = normalizeEditStateId(agentCustomerId);
  const productId = normalizeEditStateId(applicationProductDetailsId);
  if (!customerId || !productId) {
    throw new Error('A customer and application product are required to verify Back Office edit permissions.');
  }

  const sessionKey = editStateSessionKey();
  const cacheKey = `${sessionKey}:${customerId}:${productId}`;
  const cached = applicationEditStateCache.get(cacheKey);
  if (!force && cached && Date.now() - cached.createdAt < APPLICATION_EDIT_STATE_CACHE_TTL_MS) {
    return cached.state;
  }

  let entry = applicationEditStateRequests.get(cacheKey);
  if (!entry) {
    const requestPromise = (async () => {
      const response = await axiosInstance.get(
        `${BACK_OFFICE_ENDPOINTS.APPLICATION_WORKFLOW_EDIT_STATE(customerId)}?applicationProductDetailsId=${encodeURIComponent(productId)}`,
      );
      const state = normalizeApplicationEditState(response, customerId, productId, sessionKey);
      applicationEditStateCache.set(cacheKey, { state, createdAt: Date.now() });
      return state;
    })();
    entry = { promise: requestPromise };
    applicationEditStateRequests.set(cacheKey, entry);
  }

  try {
    return await entry.promise;
  } finally {
    if (applicationEditStateRequests.get(cacheKey) === entry) {
      applicationEditStateRequests.delete(cacheKey);
    }
  }
}

function invalidateApplicationEditState(agentCustomerId, applicationProductDetailsId) {
  const customerId = normalizeEditStateId(agentCustomerId);
  const productId = normalizeEditStateId(applicationProductDetailsId);
  if (!customerId || !productId) return;
  const sessionKey = editStateSessionKey();
  applicationEditStateCache.delete(`${sessionKey}:${customerId}:${productId}`);
}

let inFlightDistrictsPromise = null;

export const backOfficeService = {
  getApplicationEditState,
  invalidateApplicationEditState,

  /* ==========================================
     1. MASTER / DISTRICT APIs
  ========================================== */

  /**
   * Retrieve all districts across the state.
   */
  getDistricts: () => {
    if (inFlightDistrictsPromise) {
      return inFlightDistrictsPromise;
    }

    inFlightDistrictsPromise = axiosInstance
      .get(BACK_OFFICE_ENDPOINTS.DISTRICTS)
      .then((response) => unwrapResponse(response))
      .finally(() => {
        inFlightDistrictsPromise = null;
      });

    return inFlightDistrictsPromise;
  },

  /**
   * Retrieve a single district by ID.
   * @param {string|number} id - District ID
   */
  getDistrictById: async (id) => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.DISTRICT_BY_ID(id));
    return unwrapResponse(response);
  },

  /* ==========================================
     2. RELATIONSHIP MANAGER (RM) APIs
  ========================================== */

  /**
   * Retrieve the Relationship Managers the caller may see (all of them for Back Office).
   */
  getAllRMs: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.RMS);
    return unwrapResponse(response);
  },

  /**
   * Retrieve a single RM by ID.
   * @param {string|number} id - RM ID
   */
  getRMById: async (id) => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.RM_BY_ID(id));
    return unwrapResponse(response);
  },

  /* ==========================================
     3. FIELD AGENT APIs
  ========================================== */

  /**
   * Retrieve the Field Agents the caller may see (all of them for Back Office).
   */
  getAllAgents: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.AGENTS);
    return unwrapResponse(response);
  },

  /**
   * Retrieve a single Field Agent by ID.
   * @param {string|number} id - Agent ID
   */
  getAgentById: async (id) => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.AGENT_BY_ID(id));
    return unwrapResponse(response);
  },

  /**
   * Retrieve all PD Verification Types from master data.
   */
  getPDVerificationTypes: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.PD_VERIFICATION_TYPES);
    return unwrapResponse(response);
  },

  /**
   * Retrieve all Health Check Types from master data (GET /api/health-check-types).
   */
  getHealthCheckTypes: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.HEALTH_CHECK_TYPES);
    return unwrapResponse(response);
  },

  /**
   * Retrieve saved Health Check records for an application (GET /api/calculation/health-checks?applicationProductDetailsId={id}).
   * @param {string|number} applicationProductDetailsId
   */
  getHealthChecksByApplication: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.CALCULATION_HEALTH_CHECKS, {
      params: { applicationProductDetailsId },
    });
    return unwrapResponse(response);
  },

  /**
   * Create a new Health Check record (POST /api/calculation/health-checks).
   * @param {object} payload
   */
  createHealthCheck: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.CALCULATION_HEALTH_CHECKS,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Update an existing Health Check record (PUT /api/calculation/health-checks/{applicationHealthCheckDetailsId}).
   * @param {string|number} applicationHealthCheckDetailsId
   * @param {object} payload
   */
  updateHealthCheck: async (applicationHealthCheckDetailsId, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.CALCULATION_HEALTH_CHECK_BY_ID(applicationHealthCheckDetailsId),
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve all RTR Loan Status Master records (GET /rtr-loan-status-master).
   */
  getRtrLoanStatusMaster: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.RTR_LOAN_STATUS_MASTER);
    return unwrapResponse(response);
  },

  getRTRNormMasters: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.RTR_NORM_MASTER);
    return unwrapResponse(response);
  },


  /* ==========================================
     4. CUSTOMER / APPLICATION QUEUE APIs
  ========================================== */

  /**
   * Retrieve the customer loan applications in the caller's queue.
   */
  getAllCustomers: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.CUSTOMERS);
    return unwrapResponse(response);
  },

  /**
   * Retrieve a single customer application record by ID.
   * @param {string|number} id - agentCustomerId / Customer ID
   */
  getCustomerById: async (id) => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.CUSTOMER_BY_ID(id));
    return unwrapResponse(response);
  },

  /* ==========================================
     5. FULL 12-STEP UNDERWRITING APPLICATION
  ========================================== */

  /**
   * Retrieve full aggregated 12-step RM application details.
   * @param {string|number} agentCustomerId - Root customer / application ID
   */
  getApplicationFullDetails: async (agentCustomerId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.APPLICATION_FULL_DETAILS(agentCustomerId)
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve all application product details records.
   */
  getApplicationProductDetails: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.PRODUCT_DETAILS);
    return unwrapResponse(response);
  },

  /**
   * Retrieve application product details for a specific customer ID.
   * @param {string|number} agentCustomerId
   */
  getApplicationProductDetailsByCustomer: async (agentCustomerId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.PRODUCT_DETAILS_BY_CUSTOMER(agentCustomerId)
    );
    return unwrapResponse(response);
  },

  /* ==========================================
     6. CUSTOMER DOCUMENT APIs
  ========================================== */

  /**
   * Retrieve the Agent documents for one application product: the product's replacements plus
   * the customer's shared, unreplaced documents. A row for another customer or product, or a
   * row without its product field, rejects the whole response.
   * @param {string|number} agentCustomerId - Root customer ID
   * @param {string|number} applicationProductDetailsId - Selected application product
   */
  getCustomerDocuments: async (agentCustomerId, applicationProductDetailsId) => {
    if (!applicationAgentDocumentsPath(agentCustomerId, applicationProductDetailsId)) {
      throw new Error('A valid customer and application product are required to load application documents.');
    }
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.CUSTOMER_DOCUMENTS(agentCustomerId, applicationProductDetailsId)
    );
    return readApplicationAgentDocuments(response.data, agentCustomerId, applicationProductDetailsId);
  },

  /** Retrieve RM Field Verification records for one application product. */
  getFieldVerificationByApplication: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.FIELD_VERIFICATION_BY_APPLICATION(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  /** Build the authenticated API URL for an uploaded Field Verification image. */
  getFieldVerificationImageUrl: (fieldVerificationImageId) =>
    BACK_OFFICE_ENDPOINTS.FIELD_VERIFICATION_IMAGE_FILE(fieldVerificationImageId),

  /** Retrieve the stored RM-generated FI report for one exact verification record. */
  getFieldVerificationReportDocument: async (applicationProductDetailsId, fieldVerificationId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.FIELD_VERIFICATION_REPORT(applicationProductDetailsId, fieldVerificationId),
    );
    return unwrapResponse(response);
  },

  /** Download an existing FI report as an authenticated blob. */
  downloadFieldVerificationReport: async (documentId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.APPLICATION_PDF_DOWNLOAD(documentId),
      { responseType: 'blob' },
    );
    const contentType = response.headers?.['content-type'] || response.data?.type || '';
    if (!response.data || !response.data.size) {
      throw new Error('The stored FI report response was empty.');
    }
    if (!String(contentType).toLowerCase().includes('pdf')) {
      throw new Error('The stored FI report response was not a PDF.');
    }
    return { blob: response.data, contentType };
  },

  /**
   * Download a specific document file by document ID (Blob stream).
   * @param {string|number} documentId - Document ID
   */
  downloadCustomerDocument: async (documentId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.DOCUMENT_DOWNLOAD(documentId),
      { responseType: 'blob' }
    );
    return response.data;
  },

  /* ==========================================
     7. BACK OFFICE OPERATOR PROFILE APIs
  ========================================== */

  /**
   * Retrieve Back Office operator profile by ID.
   * @param {string|number} id - Operator ID
   */
  getBackOfficeProfile: async (id) => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.BACK_OFFICE_BY_ID(id));
    return unwrapResponse(response);
  },

  /* ==========================================
     8. FOIR ELIGIBILITY CALCULATION APIs
  ========================================== */

  /**
   * Retrieve all FOIR eligibility calculation records.
   */
  getFoirEligibilityCalculations: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.FOIR_CALCULATION);
    return unwrapResponse(response);
  },

  /**
   * Retrieve FOIR eligibility calculations for a specific customer.
   * Backend returns records sorted newest-first by CalculationId DESC.
   * @param {string|number} agentCustomerId - Customer ID
   */
  getFoirCalculationsByCustomer: async (agentCustomerId) => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.FOIR_BY_CUSTOMER(agentCustomerId));
    return unwrapResponse(response);
  },

  /**
   * Calculate fresh FOIR eligibility snapshot (Legacy).
   * @param {object} payload - { agentCustomerId, applicationEmploymentIncomeDetailsId, applicationProductDetailsId, createdBy }
   */
  calculateFoir: async (payload) => {
    const response = await axiosInstance.post(BACK_OFFICE_ENDPOINTS.FOIR_CALCULATE, payload);
    return unwrapResponse(response);
  },

  /* ==========================================
     8b. NEW ELIGIBILITY CALCULATION ENGINE APIs
  ========================================== */

  /**
   * Retrieve all configured calculation methods (Income Method, ABB Method).
   */
  getCalculationMethods: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.CALCULATION_METHODS);
    return unwrapResponse(response);
  },

  /**
   * Retrieve FOIR Master policies for initial policy FOIR resolution.
   */
  getFoirMaster: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.FOIR_MASTER);
    return unwrapResponse(response);
  },

  /**
   * Retrieve all configured Employment Types from Master.
   */
  getEmploymentTypes: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.EMPLOYMENT_TYPES);
    return unwrapResponse(response);
  },

  /**
   * Retrieve existing salary income records for a specific application product and applicant sequence.
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} applicantSequence
   */
  getSalaryIncomeBySeq: async (applicationProductDetailsId, applicantSequence) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.CALCULATION_SALARY_INCOME_BY_SEQ(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  /**
   * Create a single monthly salary income record.
   * @param {object} payload - { applicationProductDetailsId, agentCustomerId, applicationEmploymentIncomeDetailsId, applicantSequence, salaryMonth, basicAmount, hraAmount, ccaAmount, taAmount, incentiveAmount, deductionAmount, incentivePercentApplied, salarySlipPath, createdBy }
   */
  createSalaryIncome: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.CALCULATION_SALARY_INCOME,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Update an existing monthly salary income record.
   * @param {string|number} salaryIncomeDetailsId
   * @param {object} payload - { salaryIncomeDetailsId, applicationProductDetailsId, agentCustomerId, applicationEmploymentIncomeDetailsId, applicantSequence, salaryMonth, basicAmount, hraAmount, ccaAmount, taAmount, incentiveAmount, deductionAmount, incentivePercentApplied, salarySlipPath, modifiedBy }
   */
  updateSalaryIncome: async (salaryIncomeDetailsId, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.CALCULATION_SALARY_INCOME_BY_ID(salaryIncomeDetailsId),
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve existing other income records for a specific application product and applicant sequence.
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} applicantSequence
   */
  getOtherIncomeBySeq: async (applicationProductDetailsId, applicantSequence) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.CALCULATION_OTHER_INCOME_BY_SEQ(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  /**
   * Create a single other income record.
   * @param {object} payload - { applicationProductDetailsId, agentCustomerId, applicantSequence, incomeName, incomeAmount, considerationPercentage, createdBy }
   */
  createOtherIncome: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.CALCULATION_OTHER_INCOME,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Update an existing other income record.
   * @param {string|number} applicationOtherIncomeDetailsId
   * @param {object} payload - { applicationOtherIncomeDetailsId, applicationProductDetailsId, agentCustomerId, applicantSequence, incomeName, incomeAmount, considerationPercentage, modifiedBy }
   */
  updateOtherIncome: async (applicationOtherIncomeDetailsId, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.CALCULATION_OTHER_INCOME_BY_ID(applicationOtherIncomeDetailsId),
      payload
    );
    return unwrapResponse(response);
  },

  deleteOtherIncome: async (applicationOtherIncomeDetailsId, modifiedBy) => {
    const response = await axiosInstance.delete(
      `${BACK_OFFICE_ENDPOINTS.CALCULATION_OTHER_INCOME_BY_ID(applicationOtherIncomeDetailsId)}?modifiedBy=${encodeURIComponent(modifiedBy)}`
    );
    return unwrapResponse(response);
  },

  /**
   * Update recommended loan amount on an eligibility assessment (Company Recommendation).
   * @param {string|number} loanEligibilityAssessmentId
   * @param {object} payload - { recommendedLoanAmount, modifiedBy }
   */
  updateAssessmentRecommendation: async (loanEligibilityAssessmentId, payload) => {
    const response = await axiosInstance.patch(
      BACK_OFFICE_ENDPOINTS.CALCULATION_ASSESSMENT_RECOMMENDATION(loanEligibilityAssessmentId),
      payload
    );
    return unwrapResponse(response);
  },

  saveBankingDetails: async (applicationProductDetailsId, payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.BANKING_DETAILS(applicationProductDetailsId),
      payload
    );
    return unwrapResponse(response);
  },

  saveBankingMonthlyDetails: async (applicationBankingDetailsId, payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.BANKING_MONTHLY_DETAILS(applicationBankingDetailsId),
      payload
    );
    return unwrapResponse(response);
  },

  getBankingAnalysis: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.BANKING_ANALYSIS(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  getBankingDetails: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.BANKING_DETAILS_READ(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  getBankingMonthlyDetails: async (applicationBankingDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.BANKING_MONTHLY_DETAILS_READ(applicationBankingDetailsId)
    );
    return unwrapResponse(response);
  },

  saveBankingEligibility: async (applicationProductDetailsId, payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.BANKING_ELIGIBILITY(applicationProductDetailsId),
      payload
    );
    return unwrapResponse(response);
  },

  getBankingEligibilityAnalysis: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.BANKING_ELIGIBILITY_ANALYSIS(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  /* ==========================================
     8c. LOAN OBLIGATIONS APIs (Step 10 RTR Common Sheet)
  ========================================== */

  /**
   * Retrieve loan obligations for an application and applicant sequence.
   * GET /api/calculation/loan-obligations/{applicationProductDetailsId}/{applicantSequence}
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} applicantSequence
   */
  getLoanObligations: async (applicationProductDetailsId, applicantSequence = 0) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.LOAN_OBLIGATIONS_BY_APPLICANT(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  /**
   * Create a new loan obligation record.
   * POST /api/calculation/loan-obligations
   * @param {object} payload
   */
  createLoanObligation: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.LOAN_OBLIGATIONS,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Update an existing loan obligation record.
   * PUT /api/calculation/loan-obligations/{applicationLoanObligationDetailsId}
   * @param {string|number} applicationLoanObligationDetailsId
   * @param {object} payload
   */
  updateLoanObligation: async (applicationLoanObligationDetailsId, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.LOAN_OBLIGATION_BY_ID(applicationLoanObligationDetailsId),
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Delete a loan obligation record.
   * DELETE /api/calculation/loan-obligations/{applicationLoanObligationDetailsId}?modifiedBy={modifiedBy}
   * @param {string|number} applicationLoanObligationDetailsId
   * @param {string|number} modifiedBy
   */
  deleteLoanObligation: async (applicationLoanObligationDetailsId, modifiedBy) => {
    const response = await axiosInstance.delete(
      BACK_OFFICE_ENDPOINTS.LOAN_OBLIGATION_DELETE(applicationLoanObligationDetailsId, modifiedBy)
    );
    return unwrapResponse(response);
  },

  /**
   * Upsert Proposed Loan parameters for an application product & applicant sequence.
   * POST /api/calculation/loan-obligations/proposed
   * @param {object} payload - { applicationProductDetailsId, applicantSequence, proposedLoanAmount, proposedROI, proposedTenureMonths, createdBy }
   */
  saveProposedLoan: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.LOAN_OBLIGATIONS_PROPOSED,
      payload
    );
    return unwrapResponse(response);
  },

  /** Retrieve the active RTR proposed-loan record for an applicant. */
  getProposedLoan: async (applicationProductDetailsId, applicantSequence = 0) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.LOAN_OBLIGATIONS_PROPOSED_BY_SEQ(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  getDeviationMasters: async () => unwrapResponse(await axiosInstance.get(BACK_OFFICE_ENDPOINTS.DEVIATION_MASTERS)),
  getCIRDeviationMasters: async () => unwrapResponse(await axiosInstance.get(BACK_OFFICE_ENDPOINTS.CIR_DEVIATION_MASTERS)),
  getNegativeFIDeviationMasters: async () => unwrapResponse(await axiosInstance.get(BACK_OFFICE_ENDPOINTS.NEGATIVE_FI_DEVIATION_MASTERS)),
  getApplicationDeviationDecisions: async (id) => unwrapResponse(await axiosInstance.get(BACK_OFFICE_ENDPOINTS.APPLICATION_DEVIATION_DECISIONS(id))),
  getApplicationCIRDeviationDecisions: async (id) => unwrapResponse(await axiosInstance.get(BACK_OFFICE_ENDPOINTS.APPLICATION_CIR_DEVIATION_DECISIONS(id))),
  getApplicationNegativeFIDecisions: async (id) => unwrapResponse(await axiosInstance.get(BACK_OFFICE_ENDPOINTS.APPLICATION_NEGATIVE_FI_DECISIONS(id))),
  saveDeviationDecision: async (id, payload) => unwrapResponse(await axiosInstance.post('/ApplicationDeviationDecision', payload)),
  updateDeviationDecision: async (id, payload) => unwrapResponse(await axiosInstance.put(`/ApplicationDeviationDecision/${encodeURIComponent(id)}`, payload)),
  saveCIRDeviationDecision: async (payload) => unwrapResponse(await axiosInstance.post('/ApplicationCIRDeviationDecision', payload)),
  updateCIRDeviationDecision: async (id, payload) => unwrapResponse(await axiosInstance.put(`/ApplicationCIRDeviationDecision/${encodeURIComponent(id)}`, payload)),
  saveNegativeFIDecision: async (payload) => unwrapResponse(await axiosInstance.post('/ApplicationNegativeFIDecision', payload)),
  updateNegativeFIDecision: async (id, payload) => unwrapResponse(await axiosInstance.put(`/ApplicationNegativeFIDecision/${encodeURIComponent(id)}`, payload)),

  /**
   * Retrieve authoritative RTR loan obligations summary including live, closure, excluded totals, and proposed loan.
   * GET /api/calculation/loan-obligations/summary/{applicationProductDetailsId}/{applicantSequence}
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} applicantSequence
   */
  getLoanObligationsSummary: async (applicationProductDetailsId, applicantSequence = 0) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.LOAN_OBLIGATIONS_SUMMARY(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  getLoanObligationMonthly: async (obligationId) => unwrapResponse(
    await axiosInstance.get(BACK_OFFICE_ENDPOINTS.LOAN_OBLIGATION_MONTHLY(obligationId))
  ),

  saveLoanObligationMonthly: async (obligationId, payload) => unwrapResponse(
    await axiosInstance.put(BACK_OFFICE_ENDPOINTS.LOAN_OBLIGATION_MONTHLY(obligationId), payload)
  ),

  /* ==========================================
     PROPERTY & MORTGAGE STATUS MASTER APIs
  ========================================== */

  /**
   * Retrieve all property types from Property Master.
   */
  getPropertyMaster: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.PROPERTY_MASTER);
    return unwrapResponse(response);
  },

  /**
   * Retrieve all mortgage statuses from Mortgage Status Master.
   */
  getMortgageStatusMaster: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.MORTGAGE_STATUS_MASTER);
    return unwrapResponse(response);
  },

  /* ==========================================
     APPLICATION ASSET DETAILS (ASSET BASE) APIs
  ========================================== */

  /**
   * Retrieve all asset details for an application.
   * @param {string|number} applicationProductDetailsId
   */
  getApplicationAssets: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.APPLICATION_ASSETS_BY_APPLICATION(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve a single asset detail record by ID.
   * @param {string|number} assetId
   */
  getApplicationAssetById: async (assetId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.APPLICATION_ASSET_BY_ID(assetId)
    );
    return unwrapResponse(response);
  },

  /**
   * Create a new asset detail record.
   * @param {object} payload
   */
  createApplicationAsset: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.APPLICATION_ASSETS,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Update an existing asset detail record.
   * @param {string|number} assetId
   * @param {object} payload
   */
  updateApplicationAsset: async (assetId, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.APPLICATION_ASSET_BY_ID(assetId),
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Soft-delete an asset detail record (IsActive = false).
   * @param {string|number} assetId
   */
  deleteApplicationAsset: async (assetId) => {
    const response = await axiosInstance.delete(
      BACK_OFFICE_ENDPOINTS.APPLICATION_ASSET_DELETE(assetId)
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve active banks from Bank Master.
   */
  getActiveBanks: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.BANKS_ACTIVE);
    return unwrapResponse(response);
  },

  /**
   * Retrieve bank branches from Bank Branch Master.
   */
  getBankBranches: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.BANK_BRANCHES);
    return unwrapResponse(response);
  },

  /**
   * Retrieve all bank active loans.
   */
  getActiveLoans: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.BANK_ACTIVE_LOANS);
    return unwrapResponse(response);
  },

  /**
   * Create a new active loan facility under an existing bank details ID.
   * @param {object} payload - { applicationBankExistingLoanDetailsId, loanType, totalLoanAmount, totalOutstanding, emiAmount, status, createdBy }
   */
  createActiveLoan: async (payload) => {
    const response = await axiosInstance.post(BACK_OFFICE_ENDPOINTS.BANK_ACTIVE_LOANS, payload);
    return unwrapResponse(response);
  },

  /**
   * Update an existing active loan facility.
   * @param {string|number} id
   * @param {object} payload - { applicationBankActiveLoanDetailsId, applicationBankExistingLoanDetailsId, loanType, totalLoanAmount, totalOutstanding, emiAmount, status, modifiedBy }
   */
  updateActiveLoan: async (id, payload) => {
    const response = await axiosInstance.put(BACK_OFFICE_ENDPOINTS.BANK_ACTIVE_LOAN_BY_ID(id), payload);
    return unwrapResponse(response);
  },

  /**
   * Retrieve all bank existing loan records.
   */
  getBankExistingLoans: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.BANK_EXISTING_LOANS);
    return unwrapResponse(response);
  },

  /** Retrieve all application employment & income records. */
  getEmploymentIncomeDetails: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.EMPLOYMENT_INCOME_DETAILS);
    return unwrapResponse(response);
  },

  /** Retrieve all application address records. */
  getAddressDetails: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.ADDRESS_DETAILS);
    return unwrapResponse(response);
  },

  /** Retrieve all application KYC document records. */
  getApplicationKycDocuments: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.KYC_DOCUMENTS);
    return unwrapResponse(response);
  },

  /** Retrieve all application personal information records. */
  getApplicationPersonalInformation: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.PERSONAL_INFORMATION);
    return unwrapResponse(response);
  },

  /**
   * Create an application bank existing loan record.
   * @param {object} payload - { applicationEmploymentIncomeDetailsId, bankId, bankBranchId, accountNumber, noOfActiveLoans, noOfActiveCreditCards, isPrimaryBank, createdBy }
   */
  createBankExistingLoan: async (payload) => {
    const response = await axiosInstance.post(BACK_OFFICE_ENDPOINTS.BANK_EXISTING_LOANS, payload);
    return unwrapResponse(response);
  },

  /**
   * Retrieve ABB accounts for a specific application product and applicant sequence.
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} applicantSequence
   */
  getAbbAccountsBySeq: async (applicationProductDetailsId, applicantSequence) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.CALCULATION_ABB_ACCOUNTS_BY_SEQ(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  /**
   * Create a new ABB account registration record.
   * @param {object} payload - { applicationProductDetailsId, agentCustomerId, applicantSequence, bankId, bankBranchId, accountNumber, statementFromDate, statementToDate, statementDocumentPath, isIncluded, createdBy }
   */
  createAbbAccount: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.CALCULATION_ABB_ACCOUNTS,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve monthly ABB balances for a specific ABB account ID.
   * @param {string|number} abbAccountDetailsId
   */
  getAbbBalances: async (abbAccountDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.CALCULATION_ABB_BALANCES_BY_ACCOUNT(abbAccountDetailsId)
    );
    return unwrapResponse(response);
  },

  /**
   * Create a single monthly balance record for an ABB account.
   * @param {object} payload - { abbAccountDetailsId, balanceMonth, balanceOn5th, balanceOn15th, balanceOn25th, createdBy }
   */
  createAbbBalance: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.CALCULATION_ABB_BALANCES,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Run authoritative Eligibility Calculation engine (Income or ABB method).
   * @param {object} payload - { applicationProductDetailsId, agentCustomerId, applicationEmploymentIncomeDetailsId, applicantSequence, assessmentMethodId, manualROI, manualTenureMonths, manualFOIR, manualExistingObligation, recommendedLoanAmount, pdDocumentPath, calculatedByUserId, calculatedByBackOfficeId, calculatedByRole }
   */
  calculateEligibility: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.CALCULATION_CALCULATE,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve the saved final assessment selection for an application.
   * @param {string|number} applicationProductDetailsId
   */
  getFinalAssessment: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.CALCULATION_FINAL_ASSESSMENT(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  /**
   * Save or replace the final assessment selection for an application.
   * @param {string|number} applicationProductDetailsId
   * @param {{ methodCode: string, assessmentId: number, applicantSequence: number }} payload
   */
  saveFinalAssessment: async (applicationProductDetailsId, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.CALCULATION_FINAL_ASSESSMENT(applicationProductDetailsId),
      payload
    );
    return unwrapResponse(response);
  },
  /**
   * Retrieve all saved calculation assessment results for an application.

   * @param {string|number} applicationProductDetailsId
   */
  getAssessmentsByApplication: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.CALCULATION_ASSESSMENTS_BY_APPLICATION(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  /**
   * Load the saved Google Sheet "Eligibility- Normal Income" snapshot.
   * Returns null when nothing has been saved yet (404).
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} agentCustomerId
   */
  getEligibilityNormalIncome: async (applicationProductDetailsId, agentCustomerId) => {
    try {
      const response = await axiosInstance.get(
        BACK_OFFICE_ENDPOINTS.ELIGIBILITY_NORMAL_INCOME(applicationProductDetailsId, agentCustomerId)
      );
      return unwrapResponse(response);
    } catch (err) {
      if (err?.response?.status === 404) return null;
      throw err;
    }
  },

  /**
   * Download the server-generated Normal Income .xlsx as a Blob with headers.
   */
  downloadEligibilityNormalIncomeExcel: async (applicationProductDetailsId, agentCustomerId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.ELIGIBILITY_NORMAL_INCOME_DOWNLOAD(applicationProductDetailsId, agentCustomerId),
      { responseType: 'blob' }
    );
    return { data: response.data, headers: response.headers };
  },

  /**
   * Create an authenticated Excel Desktop WebDAV editing session.
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} agentCustomerId
   * @param {number|null} backOfficeId
   * @returns {Promise<{ fileName: string, editUrl: string, officeUrl: string, expiresAt: string, isNewWorkbook: boolean }>}
   */
  createEligibilityNormalIncomeDesktopSession: async (applicationProductDetailsId, agentCustomerId, backOfficeId) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.ELIGIBILITY_NORMAL_INCOME_DESKTOP_SESSION(applicationProductDetailsId, agentCustomerId),
      { backOfficeId: backOfficeId != null ? Number(backOfficeId) : null }
    );
    return unwrapResponse(response);
  },

  /**
   * End the authenticated user's unused Normal Income desktop session.
   * The backend remains authoritative: a 409 means Excel still holds the
   * workbook lock and a 403 means another Back Office user owns the session.
   */
  endEligibilityNormalIncomeDesktopSession: async (applicationProductDetailsId, agentCustomerId, backOfficeId) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.ELIGIBILITY_NORMAL_INCOME_DESKTOP_SESSION_END(applicationProductDetailsId, agentCustomerId),
      { backOfficeId: backOfficeId != null ? Number(backOfficeId) : null }
    );
    return unwrapResponse(response);
  },

  /**
   * Check the current save status and version of the customer workbook.
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} agentCustomerId
   * @param {number|null} backOfficeId
   * @returns {Promise<{ status: string, version: number, savedAt: string|null, savedByBackOfficeId: number|null, error: string|null, lock: any, eligibilitySheetSnapshotId: any }>}
   */
  getEligibilityNormalIncomeSaveStatus: async (applicationProductDetailsId, agentCustomerId, backOfficeId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.ELIGIBILITY_NORMAL_INCOME_SAVE_STATUS(applicationProductDetailsId, agentCustomerId, backOfficeId)
    );
    return unwrapResponse(response);
  },

  // LIP Program - Monthly Cash Flow & FOIR Assessment
  getLipProgramCurrent: async (applicationProductDetailsId, applicantSequence) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.LIP_PROGRAM_CURRENT(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  getLipProgramRecord: async (id) => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.LIP_PROGRAM_RECORD(id));
    return unwrapResponse(response);
  },

  getLipProgramHistory: async (applicationProductDetailsId, applicantSequence) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.LIP_PROGRAM_HISTORY(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  previewLipProgram: async (payload) => {
    const response = await axiosInstance.post(BACK_OFFICE_ENDPOINTS.LIP_PROGRAM_PREVIEW, payload);
    return unwrapResponse(response);
  },

  calculateLipProgram: async (payload) => {
    const response = await axiosInstance.post(BACK_OFFICE_ENDPOINTS.LIP_PROGRAM_CALCULATE, payload);
    return unwrapResponse(response);
  },

  /* ==========================================
     8c. RTR (REPAYMENT TRACK RECORD) CALCULATION APIs
  ========================================== */

  /**
   * Retrieve RTR loan records for a specific application product and applicant sequence.
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} applicantSequence
   */
  getRTRLoansBySeq: async (applicationProductDetailsId, applicantSequence) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.CALCULATION_RTR_LOANS_BY_SEQ(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  /**
   * Create a new RTR loan record.
   * @param {object} payload - { applicationRTRLoanDetailsId: 0, applicationProductDetailsId, applicantSequence, lenderName, sanctionAmount, currentPOS, emiStartDate, emiAmount, mob, odCount, bounceCount, isSelectedForRTR, isActive, createdBy, modifiedBy }
   */
  createRTRLoan: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.CALCULATION_RTR_LOANS,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Update an existing RTR loan record.
   * @param {string|number} id - applicationRTRLoanDetailsId
   * @param {object} payload - { applicationRTRLoanDetailsId, applicationProductDetailsId, applicantSequence, lenderName, sanctionAmount, currentPOS, emiStartDate, emiAmount, mob, odCount, bounceCount, isSelectedForRTR, isActive, modifiedBy }
   */
  updateRTRLoan: async (id, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.CALCULATION_RTR_LOAN_BY_ID(id),
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Run authoritative RTR Eligibility Calculation engine.
   * @param {object} payload - { applicationProductDetailsId, applicantSequence, emiAmountFactor, createdBy }
   */
  calculateRTR: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.CALCULATION_RTR_CALCULATE,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve saved RTR calculation assessments for an application product and applicant sequence.
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} applicantSequence
   */
  getRTRAssessmentsBySeq: async (applicationProductDetailsId, applicantSequence) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.CALCULATION_RTR_ASSESSMENTS_BY_SEQ(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  /* ==========================================
     8d. NORMAL INCOME CALCULATION APIs
  ========================================== */

  /**
   * Retrieve Normal Income (Primary Income + Other Income) records for an application product and applicant sequence.
   * @param {string|number} applicationProductDetailsId
   * @param {string|number} applicantSequence
   */
  getNormalIncomeBySeq: async (applicationProductDetailsId, applicantSequence) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.CALCULATION_NORMAL_INCOME_BY_SEQ(applicationProductDetailsId, applicantSequence)
    );
    return unwrapResponse(response);
  },

  /**
   * Create a new Primary Business Income financial year record.
   * @param {object} payload - { applicationProductDetailsId, agentCustomerId, applicantSequence, financialYear, pat, depreciation, salaryToPartners, interestToRelatedParties, isLatestFinancialYear, isActive, createdBy }
   */
  createNormalIncome: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.CALCULATION_NORMAL_INCOME_INCOME,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Update an existing Primary Business Income financial year record.
   * @param {string|number} id - applicationNormalIncomeDetailsId
   * @param {object} payload - { applicationNormalIncomeDetailsId, applicationProductDetailsId, agentCustomerId, applicantSequence, financialYear, pat, depreciation, salaryToPartners, interestToRelatedParties, isLatestFinancialYear, isActive, modifiedBy }
   */
  updateNormalIncome: async (id, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.CALCULATION_NORMAL_INCOME_INCOME_BY_ID(id),
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Create a new Normal Other Income record.
   * @param {object} payload - { applicationProductDetailsId, agentCustomerId, applicantSequence, incomeType, annualIncomeAmount, considerationPercentage, isActive, createdBy }
   */
  createNormalOtherIncome: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.CALCULATION_NORMAL_INCOME_OTHER_INCOME,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Update an existing Normal Other Income record.
   * @param {string|number} id - applicationNormalOtherIncomeDetailsId
   * @param {object} payload - { applicationNormalOtherIncomeDetailsId, applicationProductDetailsId, agentCustomerId, applicantSequence, incomeType, annualIncomeAmount, considerationPercentage, isActive, modifiedBy }
   */
  updateNormalOtherIncome: async (id, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.CALCULATION_NORMAL_INCOME_OTHER_INCOME_BY_ID(id),
      payload
    );
    return unwrapResponse(response);
  },

  /* ==========================================
     9. DOCUMENT REJECTION & RETURNED WORKFLOW
  ========================================== */

  /**
   * Retrieve all rejection records.
   */
  getAllDocumentRejections: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.DOCUMENT_REJECTIONS);
    return unwrapResponse(response);
  },

  /**
   * Retrieve a specific rejection record by ID.
   * @param {string|number} id - Rejection ID
   */
  getDocumentRejectionById: async (id) => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.DOCUMENT_REJECTION_BY_ID(id));
    return unwrapResponse(response);
  },

  /**
   * Retrieve all document rejections associated with an application.
   * @param {string|number} applicationProductDetailsId
   */
  getDocumentRejectionsByApplication: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.DOCUMENT_REJECTIONS_BY_APPLICATION(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve all returned rejections assigned to a specific RM.
   * @param {string|number} rmId - RM ID
   */
  getReturnedRejectionsByRM: async (rmId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.DOCUMENT_REJECTIONS_BY_RM_RETURNED(rmId)
    );
    return unwrapResponse(response);
  },

  /**
   * Create a new document rejection record (Back Office -> RM).
   * @param {object} payload - { backOfficeId, rmId, agentCustomerId, applicationProductDetailsId, kycDocumentId, fieldVerificationId, rejectedDocumentType, rejectionRemarks, createdBy }
   */
  createDocumentRejection: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.DOCUMENT_REJECTIONS,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * RM resubmits a corrected document rejection back to Back Office.
   * @param {string|number} id - Rejection ID
   * @param {number} rmId - Logged-in RM ID
   */
  resubmitDocumentRejection: async (id, rmId) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.DOCUMENT_REJECTION_RESUBMIT(id),
      { rmId: Number(rmId) }
    );
    return unwrapResponse(response);
  },

  /**
   * Back Office verifies a resubmitted document rejection.
   * @param {string|number} id - Rejection ID
   * @param {number} backOfficeId - Logged-in Back Office Operator ID
   */
  verifyDocumentRejection: async (id, backOfficeId) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.DOCUMENT_REJECTION_VERIFY(id),
      { backOfficeId: Number(backOfficeId) }
    );
    return unwrapResponse(response);
  },

  /* ==========================================
     10. BACK OFFICE APPLICATION DOCUMENTS (STEPS 09, 10, 11)
  ========================================== */

  /**
   * Fetch applicable verification sections for an application (sorted by stepNo, displayOrder).
   * @param {string|number} applicationProductDetailsId
   */
  getApplicableVerificationSections: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.VERIFICATION_SECTION_APPLICABLE(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve all uploaded Back Office documents for an application.
   * @param {string|number} applicationProductDetailsId
   */
  getApplicationDocuments: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.APPLICATION_DOCUMENTS_BY_APPLICATION(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  /**
   * Upload a new Back Office application document (multipart/form-data).
   * @param {FormData} formData - { File, DocumentType, DocumentTitle, ApplicationProductDetailsId, BackOfficeId, RmId, Remarks, UploadedBy }
   */
  uploadApplicationDocument: async (formData) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.APPLICATION_DOCUMENT_UPLOAD,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return unwrapResponse(response);
  },

  /**
   * Download a Back Office application document as blob.
   * @param {string|number} documentId
   */
  downloadApplicationDocument: async (documentId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.APPLICATION_DOCUMENT_DOWNLOAD(documentId),
      {
        responseType: 'blob',
      }
    );
    return response;
  },

  /**
   * Replace an existing Back Office application document (PUT multipart/form-data).
   * @param {string|number} documentId
   * @param {FormData} formData - { File, DocumentType, DocumentTitle, ModifiedBy, Remarks }
   */
  replaceApplicationDocument: async (documentId, formData) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.APPLICATION_DOCUMENT_REPLACE(documentId),
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return unwrapResponse(response);
  },

  /**
   * Update metadata (Remarks, DocumentStatus, ModifiedBy) of an application document.
   * @param {string|number} documentId
   * @param {object} payload - { remarks, documentStatus, modifiedBy }
   */
  updateApplicationDocumentMetadata: async (documentId, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.APPLICATION_DOCUMENT_METADATA(documentId),
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Delete an existing Back Office application document by ID.
   * @param {string|number} documentId
   */
  deleteApplicationDocument: async (documentId) => {
    const response = await axiosInstance.delete(
      BACK_OFFICE_ENDPOINTS.APPLICATION_DOCUMENT_DELETE(documentId)
    );
    return unwrapResponse(response);
  },

  /* ==========================================
     11. APPLICANT-LEVEL DOCUMENTS (SALARY SLIP, BANK STATEMENT)
  ========================================== */

  /**
   * Fetch an applicant-level document record by composite key.
   * @param {string|number} applicationProductDetailsId
   * @param {number} applicantSequence
   * @param {number} documentTypeId
   */
  /** DocumentTypeMaster rows (same list Customer Verification reads for type resolution). */
  getDocumentTypes: async () => {
    const response = await axiosInstance.get('/DocumentTypeMaster');
    const data = unwrapResponse(response);
    if (!Array.isArray(data)) throw new Error('Document type master data could not be read.');
    return data;
  },

  getApplicantDocument: async (applicationProductDetailsId, applicantSequence, documentTypeId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.APPLICANT_DOCUMENT(applicationProductDetailsId, applicantSequence, documentTypeId)
    );
    return unwrapResponse(response);
  },

  /**
   * Upload a new applicant-level document (POST multipart/form-data).
   * @param {FormData} formData - { file, applicationProductDetailsId, applicantSequence, documentTypeId, uploadedBy }
   */
  uploadApplicantDocument: async (formData) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.APPLICANT_DOCUMENT_UPLOAD,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return unwrapResponse(response);
  },

  /**
   * Replace an existing applicant-level document (PUT multipart/form-data).
   * @param {FormData} formData - { file, applicationProductDetailsId, applicantSequence, documentTypeId, uploadedBy }
   */
  replaceApplicantDocument: async (formData) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.APPLICANT_DOCUMENT_UPLOAD,
      formData,
      {
        headers: { 'Content-Type': 'multipart/form-data' },
      }
    );
    return unwrapResponse(response);
  },

  /**
   * Download a KYC/applicant document as blob by relative server path.
   * @param {string} path - Server relative path
   */
  downloadKycDocumentByPath: async (path) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.KYC_DOCUMENT_DOWNLOAD(path),
      {
        responseType: 'blob',
      }
    );
    return response.data;
  },

  /* ==========================================
     12. STEP-LEVEL VERIFICATION (BACK OFFICE)
  ========================================== */

  /**
   * Retrieve all step verification records for an application.
   * @param {string|number} appProdId - Application Product Details ID
   */
  getStepVerificationsByApplication: async (appProdId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.STEP_VERIFICATION_BY_APPLICATION(appProdId)
    );
    return unwrapResponse(response);
  },

  /**
   * Create or update a step verification record (PUT /api/BackOfficeStepVerification).
   * @param {object} payload - { applicationProductDetailsId, applicantSequence, stepCode, isVerified, remarks, verifiedByBackOfficeId }
   */
  saveStepVerification: async (payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.STEP_VERIFICATION,
      payload
    );
    return unwrapResponse(response);
  },

  /* ==========================================
     13. PD ASSESSMENT APIs (STEP 09)
  ========================================== */

  /**
   * Retrieve PD Assessment record by applicationProductDetailsId.
   * @param {string|number} applicationProductDetailsId
   */
  getPdAssessmentByApplication: async (applicationProductDetailsId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.PD_ASSESSMENT_BY_APPLICATION(applicationProductDetailsId)
    );
    return unwrapResponse(response);
  },

  /**
   * Retrieve PD Assessment record by agentCustomerId.
   * @param {string|number} agentCustomerId
   */
  getPdAssessmentByCustomer: async (agentCustomerId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.PD_ASSESSMENT_BY_CUSTOMER(agentCustomerId)
    );
    return unwrapResponse(response);
  },

  /**
   * Create a new PD Assessment record (POST /api/ApplicationPdAssessment).
   * @param {object} payload
   */
  createPdAssessment: async (payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.PD_ASSESSMENT,
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Update an existing PD Assessment record (PUT /api/ApplicationPdAssessment/{pdAssessmentId}).
   * @param {string|number} pdAssessmentId
   * @param {object} payload
   */
  updatePdAssessment: async (pdAssessmentId, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.PD_ASSESSMENT_BY_ID(pdAssessmentId),
      payload
    );
    return unwrapResponse(response);
  },

  /* ==========================================
     14. APPLICATION WORKFLOW APIs (STEP 13)
  ========================================== */

  startBackOfficeVerification: async (agentCustomerId, payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.APPLICATION_WORKFLOW_START_BACKOFFICE_VERIFICATION(agentCustomerId),
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Return application to Relationship Manager (Status 2 -> 6).
   * @param {string|number} agentCustomerId
   * @param {object} payload - { applicationProductDetailsId, performedByUserId, performedByRole: "BackOffice", remarks }
   */
  returnApplicationToRM: async (agentCustomerId, payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.APPLICATION_WORKFLOW_RETURN_TO_RM(agentCustomerId),
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Send application to Credit Manager (Status 2 -> 3).
   * @param {string|number} agentCustomerId
   * @param {object} payload - { performedByUserId, performedByRole: "BackOffice", remarks }
   */
  sendApplicationToCreditManager: async (agentCustomerId, payload) => {
    const response = await axiosInstance.post(
      BACK_OFFICE_ENDPOINTS.APPLICATION_WORKFLOW_SEND_TO_CREDIT(agentCustomerId),
      payload
    );
    return unwrapResponse(response);
  },

  /**
   * Get application workflow transition history.
   * @param {string|number} agentCustomerId
   */
  getApplicationWorkflowHistory: async (agentCustomerId) => {
    const response = await axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.APPLICATION_WORKFLOW_HISTORY(agentCustomerId)
    );
    return unwrapResponse(response);
  },

  /**
   * Step 15 readiness evaluated by the server (the same checks send-to-credit-manager enforces).
   * Resolves to { isReady, status, applicationProductDetailsId, checks: [{ code, label, passed, detail, count }] }.
   * @param {string|number} agentCustomerId
   */
  getApplicationReadiness: async (agentCustomerId) => {
    const requestKey = readinessRequestKey(agentCustomerId);
    const existingRequest = inFlightReadinessRequests.get(requestKey);
    if (existingRequest) return existingRequest;

    let request;
    request = axiosInstance.get(
      BACK_OFFICE_ENDPOINTS.APPLICATION_WORKFLOW_READINESS(agentCustomerId)
    )
      .then((response) => unwrapResponse(response))
      .finally(() => {
        if (inFlightReadinessRequests.get(requestKey) === request) {
          inFlightReadinessRequests.delete(requestKey);
        }
      });

    inFlightReadinessRequests.set(requestKey, request);
    return request;
  },

  /**
   * Get the latest Credit Manager decision for an application.
   * Resolves to null when no decision exists (backend returns 404).
   * @param {string|number} agentCustomerId
   */
  getLatestCreditDecision: async (agentCustomerId) => {
    try {
      const response = await axiosInstance.get(
        BACK_OFFICE_ENDPOINTS.LATEST_CREDIT_DECISION(agentCustomerId)
      );
      return unwrapResponse(response);
    } catch (err) {
      if (err?.response?.status === 404) return null;
      throw err;
    }
  },

  /**
   * Get the fields the Credit Manager flagged for an application (all returns, newest first).
   * Resolves to [] when none exist or the endpoint is not deployed yet (404).
   * @param {string|number} agentCustomerId
   */
  getCreditReturnItems: async (agentCustomerId) => {
    try {
      const response = await axiosInstance.get(
        BACK_OFFICE_ENDPOINTS.CREDIT_RETURN_ITEMS_BY_CUSTOMER(agentCustomerId)
      );
      const data = unwrapResponse(response);
      return Array.isArray(data) ? data : [];
    } catch (err) {
      if (err?.response?.status === 404) return [];
      throw err;
    }
  },

  /**
   * Mark a flagged field as corrected.
   * @param {string|number} itemId
   * @param {object} payload - { resolvedByUserId, resolvedByRole: "BackOffice", resolutionNote }
   */
  resolveCreditReturnItem: async (itemId, payload) => {
    const response = await axiosInstance.put(
      BACK_OFFICE_ENDPOINTS.CREDIT_RETURN_ITEM_RESOLVE(itemId),
      payload
    );
    return unwrapResponse(response);
  },

  /** Get all Credit Manager master records. */
  getCreditManagers: async () => {
    const response = await axiosInstance.get(BACK_OFFICE_ENDPOINTS.CREDIT_MANAGERS);
    return unwrapResponse(response);
  },
};

export default backOfficeService;
