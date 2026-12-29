/**
 * endpoints.js
 * --------------------
 * Purpose:
 *   Centralized backend API endpoint definitions for the Sivels Finance Back Office module.
 *
 * Rules:
 *   - Do NOT hardcode baseURL; axiosInstance handles baseURL and Bearer token injection.
 *   - Use parameterized endpoint builders for ID-based lookups.
 *   - Strict URI encoding on dynamic parameters to prevent injection.
 */

export const BACK_OFFICE_ENDPOINTS = {
  // Master Data (the /my lists return what the caller's role may see)
  DISTRICTS: '/District',
  DISTRICT_BY_ID: (id) => `/District/${encodeURIComponent(id)}`,

  RMS: '/RMMaster/my',
  RM_BY_ID: (id) => `/RMMaster/${encodeURIComponent(id)}`,

  AGENTS: '/AgentMaster/my',
  AGENT_BY_ID: (id) => `/AgentMaster/${encodeURIComponent(id)}`,

  PD_VERIFICATION_TYPES: '/PDVerificationTypeMaster',
  HEALTH_CHECK_TYPES: '/health-check-types',
  CALCULATION_HEALTH_CHECKS: '/calculation/health-checks',
  CALCULATION_HEALTH_CHECK_BY_ID: (applicationHealthCheckDetailsId) =>
    `/calculation/health-checks/${encodeURIComponent(applicationHealthCheckDetailsId)}`,
  RTR_LOAN_STATUS_MASTER: '/rtr-loan-status-master',
  RTR_NORM_MASTER: '/rtr-norm-master',
  PROPERTY_MASTER: '/PropertyMaster',
  PROPERTY_MASTER_BY_ID: (id) => `/PropertyMaster/${encodeURIComponent(id)}`,
  MORTGAGE_STATUS_MASTER: '/MortgageStatusMaster',
  MORTGAGE_STATUS_MASTER_BY_ID: (id) => `/MortgageStatusMaster/${encodeURIComponent(id)}`,

  DEVIATION_MASTERS: '/DeviationMaster',
  CIR_DEVIATION_MASTERS: '/CIRDeviationMaster',
  NEGATIVE_FI_DEVIATION_MASTERS: '/NegativeFIDeviationMaster',
  APPLICATION_DEVIATION_DECISIONS: (applicationProductDetailsId) => `/ApplicationDeviationDecision/by-application/${encodeURIComponent(applicationProductDetailsId)}`,
  APPLICATION_CIR_DEVIATION_DECISIONS: (applicationProductDetailsId) => `/ApplicationCIRDeviationDecision/by-application/${encodeURIComponent(applicationProductDetailsId)}`,
  APPLICATION_NEGATIVE_FI_DECISIONS: (applicationProductDetailsId) => `/ApplicationNegativeFIDecision/by-application/${encodeURIComponent(applicationProductDetailsId)}`,

  BANKS_ACTIVE: '/masters/bank/active',
  BANK_BRANCHES: '/BankBranch',
  BANK_ACTIVE_LOANS: '/ApplicationBankActiveLoanDetails',
  BANK_ACTIVE_LOAN_BY_ID: (id) =>
    `/ApplicationBankActiveLoanDetails/${encodeURIComponent(id)}`,
  BANK_EXISTING_LOANS: '/ApplicationBankExistingLoanDetails',
  EMPLOYMENT_INCOME_DETAILS: '/ApplicationEmploymentIncomeDetails',
  ADDRESS_DETAILS: '/ApplicationAddressDetails',
  KYC_DOCUMENTS: '/ApplicationKYCDocuments',
  PERSONAL_INFORMATION: '/ApplicationPersonalInformation',
  BANK_EXISTING_LOAN_BY_ID: (id) =>
    `/ApplicationBankExistingLoanDetails/${encodeURIComponent(id)}`,

  // Customer / Lead Ingestion
  CUSTOMERS: '/AgentAddCustomer/my',
  CUSTOMER_BY_ID: (id) => `/AgentAddCustomer/${encodeURIComponent(id)}`,

  // Full RM 12-Step Underwriting Application
  APPLICATION_FULL_DETAILS: (agentCustomerId) =>
    `/ApplicationFullDetails/${encodeURIComponent(agentCustomerId)}`,
  PRODUCT_DETAILS: '/ApplicationProductDetails/my',
  PRODUCT_DETAILS_BY_CUSTOMER: (agentCustomerId) =>
    `/ApplicationProductDetails/bycustomer/${encodeURIComponent(agentCustomerId)}`,

  // Customer Uploaded Documents
  CUSTOMER_DOCUMENTS: (agentCustomerId, applicationProductDetailsId) =>
    `/AgentCustomerDocument/bycustomer/${encodeURIComponent(agentCustomerId)}?applicationProductDetailsId=${encodeURIComponent(applicationProductDetailsId)}`,

  DOCUMENT_DOWNLOAD: (documentId) =>
    `/AgentCustomerDocument/download/${encodeURIComponent(documentId)}`,

  // RM Field Verification records and uploaded image files
  FIELD_VERIFICATION_BY_APPLICATION: (applicationProductDetailsId) =>
    `/field-verification/${encodeURIComponent(applicationProductDetailsId)}`,
  FIELD_VERIFICATION_IMAGE_FILE: (fieldVerificationImageId) =>
    `/field-verification/images/${encodeURIComponent(fieldVerificationImageId)}/file`,
  FIELD_VERIFICATION_REPORT: (applicationProductDetailsId, fieldVerificationId) =>
    `/ApplicationDocuments/application/${encodeURIComponent(applicationProductDetailsId)}/application-pdf?documentType=FI_REPORT&fieldVerificationId=${encodeURIComponent(fieldVerificationId)}`,
  APPLICATION_PDF_DOWNLOAD: (documentId) =>
    `/ApplicationDocuments/${encodeURIComponent(documentId)}/download`,

  // Back Office Operator Master & Profile
  BACK_OFFICE_MASTER: '/BackOfficeMaster',
  BACK_OFFICE_BY_ID: (id) =>
    `/BackOfficeMaster/${encodeURIComponent(id)}`,

  // FOIR Eligibility Calculation (Legacy)
  FOIR_CALCULATION: '/FOIREligibilityCalculation',
  FOIR_BY_CUSTOMER: (agentCustomerId) =>
    `/FOIREligibilityCalculation/by-customer/${encodeURIComponent(agentCustomerId)}`,
  FOIR_CALCULATE: '/FOIREligibilityCalculation/calculate',

  // Master Data - FOIR & Assessment
  FOIR_MASTER: '/FOIRMaster',
  EMPLOYMENT_TYPES: '/EmploymentType',

  // New Eligibility Calculation Engine APIs
  CALCULATION_METHODS: '/calculation/methods',
  CALCULATION_CALCULATE: '/calculation/calculate',
  CALCULATION_SALARY_INCOME: '/calculation/salary-income',
  CALCULATION_SALARY_INCOME_BY_ID: (salaryIncomeDetailsId) =>
    `/calculation/salary-income/${encodeURIComponent(salaryIncomeDetailsId)}`,
  CALCULATION_SALARY_INCOME_BY_SEQ: (applicationProductDetailsId, applicantSequence) =>
    `/calculation/salary-income/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,
  CALCULATION_OTHER_INCOME: '/calculation/other-income',
  CALCULATION_OTHER_INCOME_BY_ID: (applicationOtherIncomeDetailsId) =>
    `/calculation/other-income/${encodeURIComponent(applicationOtherIncomeDetailsId)}`,
  CALCULATION_OTHER_INCOME_BY_SEQ: (applicationProductDetailsId, applicantSequence) =>
    `/calculation/other-income/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,
  CALCULATION_ABB_ACCOUNTS: '/calculation/abb-accounts',
  CALCULATION_ABB_ACCOUNTS_BY_SEQ: (applicationProductDetailsId, applicantSequence) =>
    `/calculation/abb-accounts/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,
  CALCULATION_ABB_BALANCES: '/calculation/abb-balances',
  CALCULATION_ABB_BALANCES_BY_ACCOUNT: (abbAccountDetailsId) =>
    `/calculation/abb-balances/${encodeURIComponent(abbAccountDetailsId)}`,
  CALCULATION_FINAL_ASSESSMENT: (applicationProductDetailsId) =>
    `/calculation/final-assessment/${encodeURIComponent(applicationProductDetailsId)}`,
  CALCULATION_ASSESSMENTS_BY_APPLICATION: (applicationProductDetailsId) =>
    `/calculation/assessments/by-application/${encodeURIComponent(applicationProductDetailsId)}`,
  CALCULATION_ASSESSMENT_RECOMMENDATION: (loanEligibilityAssessmentId) =>
    `/calculation/assessments/${encodeURIComponent(loanEligibilityAssessmentId)}/recommendation`,
  ELIGIBILITY_NORMAL_INCOME: (applicationProductDetailsId, agentCustomerId) =>
    `/EligibilityNormalIncome/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(agentCustomerId)}`,
  ELIGIBILITY_NORMAL_INCOME_DOWNLOAD: (applicationProductDetailsId, agentCustomerId) =>
    `/EligibilityNormalIncome/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(agentCustomerId)}/download`,
  ELIGIBILITY_NORMAL_INCOME_DESKTOP_SESSION: (applicationProductDetailsId, agentCustomerId) =>
    `/EligibilityNormalIncome/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(agentCustomerId)}/desktop-session`,
  ELIGIBILITY_NORMAL_INCOME_DESKTOP_SESSION_END: (applicationProductDetailsId, agentCustomerId) =>
    `/EligibilityNormalIncome/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(agentCustomerId)}/desktop-session/end`,
  ELIGIBILITY_NORMAL_INCOME_SAVE_STATUS: (applicationProductDetailsId, agentCustomerId, backOfficeId) =>
    `/EligibilityNormalIncome/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(agentCustomerId)}/save-status${backOfficeId != null ? `?backOfficeId=${encodeURIComponent(backOfficeId)}` : ''}`,

  // LIP Program - Monthly Cash Flow & FOIR Assessment
  LIP_PROGRAM_CURRENT: (applicationProductDetailsId, applicantSequence) =>
    `/lip-program/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,
  LIP_PROGRAM_RECORD: (id) => `/lip-program/record/${encodeURIComponent(id)}`,
  LIP_PROGRAM_HISTORY: (applicationProductDetailsId, applicantSequence) =>
    `/lip-program/history/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,
  LIP_PROGRAM_PREVIEW: '/lip-program/preview',
  LIP_PROGRAM_CALCULATE: '/lip-program/calculate',

  // Banking analysis and eligibility APIs
  BANKING_DETAILS: (applicationProductDetailsId) =>
    `/application/${encodeURIComponent(applicationProductDetailsId)}/banking`,
  BANKING_MONTHLY_DETAILS: (applicationBankingDetailsId) =>
    `/application/banking/${encodeURIComponent(applicationBankingDetailsId)}/monthly`,
  BANKING_ANALYSIS: (applicationProductDetailsId) =>
    `/application/${encodeURIComponent(applicationProductDetailsId)}/banking/analysis`,
  BANKING_DETAILS_READ: (applicationProductDetailsId) =>
    `/application/${encodeURIComponent(applicationProductDetailsId)}/banking`,
  BANKING_MONTHLY_DETAILS_READ: (applicationBankingDetailsId) =>
    `/application/banking/${encodeURIComponent(applicationBankingDetailsId)}/monthly`,
  BANKING_ELIGIBILITY: (applicationProductDetailsId) =>
    `/application/${encodeURIComponent(applicationProductDetailsId)}/eligibility`,
  BANKING_ELIGIBILITY_ANALYSIS: (applicationProductDetailsId) =>
    `/application/${encodeURIComponent(applicationProductDetailsId)}/eligibility/analysis`,

  // RTR (Repayment Track Record) Calculation APIs
  CALCULATION_RTR_LOANS: '/calculation/rtr/loans',
  CALCULATION_RTR_LOAN_BY_ID: (id) =>
    `/calculation/rtr/loans/${encodeURIComponent(id)}`,
  CALCULATION_RTR_LOANS_BY_SEQ: (applicationProductDetailsId, applicantSequence) =>
    `/calculation/rtr/loans/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,
  CALCULATION_RTR_CALCULATE: '/calculation/rtr/calculate',
  CALCULATION_RTR_ASSESSMENTS_BY_SEQ: (applicationProductDetailsId, applicantSequence) =>
    `/calculation/rtr/assessments/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,

  // Loan Obligations (Step 11 RTR Common Sheet)
  LOAN_OBLIGATIONS: '/calculation/loan-obligations',
  LOAN_OBLIGATIONS_BY_APPLICANT: (applicationProductDetailsId, applicantSequence) =>
    `/calculation/loan-obligations/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,
  LOAN_OBLIGATION_BY_ID: (applicationLoanObligationDetailsId) =>
    `/calculation/loan-obligations/${encodeURIComponent(applicationLoanObligationDetailsId)}`,
  LOAN_OBLIGATION_DELETE: (applicationLoanObligationDetailsId, modifiedBy) =>
    `/calculation/loan-obligations/${encodeURIComponent(applicationLoanObligationDetailsId)}?modifiedBy=${encodeURIComponent(modifiedBy)}`,
  LOAN_OBLIGATIONS_PROPOSED: '/calculation/loan-obligations/proposed',
  LOAN_OBLIGATIONS_PROPOSED_BY_SEQ: (applicationProductDetailsId, applicantSequence) =>
    `/calculation/loan-obligations/proposed/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,
  LOAN_OBLIGATIONS_SUMMARY: (applicationProductDetailsId, applicantSequence) =>
    `/calculation/loan-obligations/summary/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,
  LOAN_OBLIGATION_MONTHLY: (obligationId) =>
    `/calculation/loan-obligations/${encodeURIComponent(obligationId)}/monthly`,

  // Application Asset Details (Step 11: Asset Base)
  APPLICATION_ASSETS: '/ApplicationAssetDetails',
  APPLICATION_ASSETS_BY_APPLICATION: (applicationProductDetailsId) =>
    `/ApplicationAssetDetails/by-application/${encodeURIComponent(applicationProductDetailsId)}`,
  APPLICATION_ASSET_BY_ID: (applicationAssetDetailsId) =>
    `/ApplicationAssetDetails/${encodeURIComponent(applicationAssetDetailsId)}`,
  APPLICATION_ASSET_DELETE: (applicationAssetDetailsId) =>
    `/ApplicationAssetDetails/${encodeURIComponent(applicationAssetDetailsId)}`,

  // Normal Income Calculation APIs
  CALCULATION_NORMAL_INCOME_BY_SEQ: (applicationProductDetailsId, applicantSequence) =>
    `/calculation/normal-income/${encodeURIComponent(applicationProductDetailsId)}/${encodeURIComponent(applicantSequence)}`,
  CALCULATION_NORMAL_INCOME_INCOME: '/calculation/normal-income/income',
  CALCULATION_NORMAL_INCOME_INCOME_BY_ID: (id) =>
    `/calculation/normal-income/income/${encodeURIComponent(id)}`,
  CALCULATION_NORMAL_INCOME_OTHER_INCOME: '/calculation/normal-income/other-income',
  CALCULATION_NORMAL_INCOME_OTHER_INCOME_BY_ID: (id) =>
    `/calculation/normal-income/other-income/${encodeURIComponent(id)}`,

  // Document Rejection & Returned Application Workflow
  DOCUMENT_REJECTIONS: '/BackOfficeDocumentRejection',
  DOCUMENT_REJECTION_BY_ID: (id) =>
    `/BackOfficeDocumentRejection/${encodeURIComponent(id)}`,
  DOCUMENT_REJECTIONS_BY_APPLICATION: (applicationProductDetailsId) =>
    `/BackOfficeDocumentRejection/application/${encodeURIComponent(applicationProductDetailsId)}`,
  DOCUMENT_REJECTIONS_BY_RM_RETURNED: (rmId) =>
    `/BackOfficeDocumentRejection/rm/${encodeURIComponent(rmId)}/returned`,
  DOCUMENT_REJECTION_RESUBMIT: (id) =>
    `/BackOfficeDocumentRejection/${encodeURIComponent(id)}/resubmit`,
  DOCUMENT_REJECTION_VERIFY: (id) =>
    `/BackOfficeDocumentRejection/${encodeURIComponent(id)}/verify`,

  // Back Office Application Documents (Steps 09, 10, 11)
  APPLICATION_DOCUMENTS_BY_APPLICATION: (applicationProductDetailsId) =>
    `/BackOfficeApplicationDocuments/application/${encodeURIComponent(applicationProductDetailsId)}`,
  APPLICATION_DOCUMENT_UPLOAD: '/BackOfficeApplicationDocuments/upload',
  APPLICATION_DOCUMENT_DOWNLOAD: (documentId) =>
    `/BackOfficeApplicationDocuments/${encodeURIComponent(documentId)}/download`,
  APPLICATION_DOCUMENT_REPLACE: (documentId) =>
    `/BackOfficeApplicationDocuments/${encodeURIComponent(documentId)}/upload`,
  APPLICATION_DOCUMENT_METADATA: (documentId) =>
    `/BackOfficeApplicationDocuments/${encodeURIComponent(documentId)}`,
  APPLICATION_DOCUMENT_DELETE: (documentId) =>
    `/BackOfficeApplicationDocuments/${encodeURIComponent(documentId)}`,

  // Applicant-Level Documents (Salary Slip, Bank Statement)
  APPLICANT_DOCUMENT: (applicationProductDetailsId, applicantSequence, documentTypeId) =>
    `/ApplicationKYCDocuments/applicant-document?applicationProductDetailsId=${encodeURIComponent(applicationProductDetailsId)}&applicantSequence=${encodeURIComponent(applicantSequence)}&documentTypeId=${encodeURIComponent(documentTypeId)}`,
  APPLICANT_DOCUMENT_UPLOAD: '/ApplicationKYCDocuments/applicant-document/upload',
  KYC_DOCUMENT_DOWNLOAD: (path) =>
    `/ApplicationKYCDocuments/download?path=${encodeURIComponent(path)}`,

  // Verification Section Master (applicable sections per application)
  VERIFICATION_SECTION_APPLICABLE: (applicationProductDetailsId) =>
    `/VerificationSectionMaster/applicable/${encodeURIComponent(applicationProductDetailsId)}`,

  // Step-Level Verification Persistence
  STEP_VERIFICATION: '/BackOfficeStepVerification',
  STEP_VERIFICATION_BY_APPLICATION: (appProdId) =>
    `/BackOfficeStepVerification/application/${encodeURIComponent(appProdId)}`,

  // PD Assessment APIs (Step 09)
  PD_ASSESSMENT: '/ApplicationPdAssessment',
  PD_ASSESSMENT_BY_ID: (id) =>
    `/ApplicationPdAssessment/${encodeURIComponent(id)}`,
  PD_ASSESSMENT_BY_APPLICATION: (applicationProductDetailsId) =>
    `/ApplicationPdAssessment/byapplication/${encodeURIComponent(applicationProductDetailsId)}`,
  PD_ASSESSMENT_BY_CUSTOMER: (agentCustomerId) =>
    `/ApplicationPdAssessment/bycustomer/${encodeURIComponent(agentCustomerId)}`,

  // Application Workflow APIs (Step 13: Final Application Actions)
  APPLICATION_WORKFLOW_START_BACKOFFICE_VERIFICATION: (agentCustomerId) =>
    `/ApplicationWorkflow/${encodeURIComponent(agentCustomerId)}/start-backoffice-verification`,
  APPLICATION_WORKFLOW_EDIT_STATE: (agentCustomerId) =>
    `/ApplicationWorkflow/${encodeURIComponent(agentCustomerId)}/edit-state`,
  APPLICATION_WORKFLOW_RETURN_TO_RM: (agentCustomerId) =>
    `/ApplicationWorkflow/${encodeURIComponent(agentCustomerId)}/return-to-rm`,
  APPLICATION_WORKFLOW_SEND_TO_CREDIT: (agentCustomerId) =>
    `/ApplicationWorkflow/${encodeURIComponent(agentCustomerId)}/send-to-credit-manager`,
  APPLICATION_WORKFLOW_HISTORY: (agentCustomerId) =>
    `/ApplicationWorkflow/${encodeURIComponent(agentCustomerId)}/history`,
  APPLICATION_WORKFLOW_READINESS: (agentCustomerId) =>
    `/ApplicationWorkflow/${encodeURIComponent(agentCustomerId)}/readiness`,

  // Credit Manager decisions (Approved / Rejected / ReturnedToBackOffice)
  LATEST_CREDIT_DECISION: (agentCustomerId) =>
    `/ApplicationCreditDecision/by-customer/${encodeURIComponent(agentCustomerId)}/latest`,
  CREDIT_MANAGERS: '/CreditManagerMaster',

  // Fields flagged by the Credit Manager on return-to-backoffice
  CREDIT_RETURN_ITEMS_BY_CUSTOMER: (agentCustomerId) =>
    `/ApplicationCreditReturnItem/by-customer/${encodeURIComponent(agentCustomerId)}`,
  CREDIT_RETURN_ITEM_RESOLVE: (itemId) =>
    `/ApplicationCreditReturnItem/${encodeURIComponent(itemId)}/resolve`,
};
