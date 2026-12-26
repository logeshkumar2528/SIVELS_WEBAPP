import axiosInstance from '../../../../Core/src/api/axiosInstance';
import {
  downloadAgentCustomerDocument,
  downloadCustomerDocumentProof,
  downloadDocumentByPath,
  getProofCategories,
  getProofs,
  loadCombinedCustomerDocuments,
} from '../../../../Core/src/services/customerDocumentService';
import { resolveApplicationApplicability } from '../../../../Core/src/services/applicationApplicabilityService';
import {
  getActiveApplicationGuarantor,
  getGuarantorAadhaarDetails,
  getGuarantorDetails,
  getGuarantorDocuments,
} from '../../../../Core/src/services/guarantorService';
import backOfficeService from '../../../back_office/src/back-office/api/backOfficeService';
import operationsApplicationService from './operationsApplicationService';

const APPLICATION_KYC_ENDPOINT = (applicationProductDetailsId) =>
  `/ApplicationKYCDocuments/by-application/${encodeURIComponent(applicationProductDetailsId)}`;

const CONFIRMED_VERIFICATION_TYPES = Object.freeze({
  LEGAL_OPINION: 'Legal Opinion Report',
  TECHNICAL_VALUATION: 'Technical Valuation Report',
  CIBIL_REPORT: 'CIBIL Report',
});

let proofMasterRequest = null;

function getSharedProofMaster() {
  if (proofMasterRequest) return proofMasterRequest;
  proofMasterRequest = getProofs().finally(() => {
    proofMasterRequest = null;
  });
  return proofMasterRequest;
}

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') return record[key];
  }
  return null;
}

function toList(value) {
  let payload = value;
  for (let depth = 0; depth < 4; depth += 1) {
    if (Array.isArray(payload)) return payload;
    if (!payload || typeof payload !== 'object') return [];
    const nested = payload.value ?? payload.data ?? payload.result ?? payload.items;
    if (nested === undefined || nested === payload) return [payload];
    payload = nested;
  }
  return Array.isArray(payload) ? payload : [];
}

function fileNameFromPath(path) {
  return String(path || '').replace(/\\/g, '/').split('/').pop() || '';
}

function normalizePath(path) {
  return String(path || '').replace(/\\/g, '/').replace(/^\/+/, '').toLowerCase();
}

function numericSequence(value) {
  const sequence = Number(value);
  return Number.isFinite(sequence) && sequence >= 0 ? sequence : 0;
}

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function readLoanProductId(application) {
  const productDetails = application?.applicationProductDetails
    || application?.ApplicationProductDetails
    || application?.productDetails
    || application?.ProductDetails
    || null;
  return readValue(
    application,
    'loanProductId',
    'LoanProductId'
  )
    || readValue(productDetails, 'loanProductId', 'LoanProductId', 'id', 'Id')
    || readValue(application?.loanProduct, 'loanProductId', 'LoanProductId', 'id', 'Id')
    || readValue(application?.LoanProduct, 'loanProductId', 'LoanProductId', 'id', 'Id');
}

function normalizeKycDocument(row, applicationProductDetailsId) {
  const documentId = readValue(
    row,
    'applicationKYCDocumentId',
    'ApplicationKYCDocumentId',
    'kycDocumentId',
    'KYCDocumentId',
    'id',
    'Id'
  );
  const path = readValue(row, 'filePath', 'FilePath', 'documentPath', 'DocumentPath', 'path', 'Path') || '';
  const fileName = readValue(row, 'originalFileName', 'OriginalFileName', 'fileName', 'FileName') || fileNameFromPath(path);
  const documentType = readValue(
    row,
    'documentTypeName',
    'DocumentTypeName',
    'documentTypeCode',
    'DocumentTypeCode',
    'documentType',
    'DocumentType'
  ) || 'KYC Document';

  return {
    source: 'ApplicationKYCDocuments',
    sourceLabel: 'Application KYC',
    id: documentId,
    applicationProductDetailsId,
    applicantSequence: numericSequence(readValue(row, 'applicantSequence', 'ApplicantSequence')),
    documentType: String(documentType),
    documentName: String(fileName || documentType),
    fileName: String(fileName || documentType),
    filePath: path,
    documentTypeId: readValue(row, 'documentTypeId', 'DocumentTypeId'),
    createdAt: readValue(row, 'createdAt', 'CreatedAt'),
    canView: documentId !== null || Boolean(path),
  };
}

function normalizeAllDocument(document, applicationProductDetailsId, proofNames, proofCategories) {
  if (document.source === 'AgentCustomerDocument') {
    return {
      source: document.source,
      sourceLabel: 'Customer document',
      id: document.agentCustomerDocumentId,
      applicationProductDetailsId: null,
      applicantSequence: 0,
      documentType: document.customerDocumentTypeName || document.documentTypeName || 'Customer document',
      documentName: document.fileName || fileNameFromPath(document.filePath) || 'Document',
      fileName: document.fileName || fileNameFromPath(document.filePath),
      filePath: document.filePath || '',
      createdAt: document.createdAt,
      canView: document.agentCustomerDocumentId !== null,
    };
  }

  const proofName = proofNames.find((proof) => String(proof.proofId) === String(document.proofId));
  const category = proofCategories.find((item) => String(
    readValue(item, 'documentTypeId', 'DocumentTypeId')
  ) === String(document.documentTypeId));
  return {
    source: 'CustomerDocumentProof',
    sourceLabel: 'Customer proof',
    id: document.customerDocumentProofId,
    applicationProductDetailsId: document.applicationProductDetailsId ?? applicationProductDetailsId ?? null,
    applicantSequence: numericSequence(document.applicantSequence),
    documentType: readValue(category, 'documentTypeName', 'DocumentTypeName') || document.verificationTypeCode || 'Customer proof',
    documentName: proofName?.proofName || document.fileName || fileNameFromPath(document.filePath) || 'Proof document',
    fileName: document.fileName || fileNameFromPath(document.filePath),
    filePath: document.filePath || '',
    createdAt: document.createdAt,
    contentType: document.contentType || '',
    canView: document.customerDocumentProofId !== null,
  };
}

function dedupeDocuments(documents, agentCustomerId, applicationProductDetailsId) {
  const seen = new Set();
  return documents.filter((document) => {
    const scope = document.source === 'AgentCustomerDocument'
      ? `customer:${agentCustomerId}`
      : `application:${applicationProductDetailsId || 'unknown'}`;
    const identity = document.id !== null && document.id !== undefined
      ? `${scope}|${document.source}|id:${document.id}`
      : `${scope}|${document.source}|path:${normalizePath(document.filePath)}|sequence:${document.applicantSequence}|type:${document.documentType}`;
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  }).sort((left, right) => (
    left.applicantSequence - right.applicantSequence
      || left.documentType.localeCompare(right.documentType)
      || left.documentName.localeCompare(right.documentName)
  ));
}

function unwrapApplicationRecord(response) {
  let value = response;
  for (let depth = 0; depth < 4; depth += 1) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) break;
    const nested = value.value ?? value.data ?? value.result;
    if (nested === undefined || nested === value) break;
    value = nested;
  }
  return value?.application || value?.Application || value;
}

async function resolveApplicationContext(application) {
  const agentCustomerId = readValue(application, 'agentCustomerId', 'AgentCustomerId');
  if (agentCustomerId === null) throw new Error('The selected application does not contain a valid customer ID.');

  const existingProductDetailsId = readValue(
    application,
    'applicationProductDetailsId',
    'ApplicationProductDetailsId'
  );
  const existingLoanProductId = readLoanProductId(application);
  if (existingProductDetailsId !== null && existingLoanProductId !== null) {
    return {
      agentCustomerId,
      applicationProductDetailsId: existingProductDetailsId,
      loanProductId: existingLoanProductId,
    };
  }

  const response = await operationsApplicationService.getApplicationById(agentCustomerId);
  const resolvedApplication = unwrapApplicationRecord(response);
  const resolvedAgentCustomerId = readValue(resolvedApplication, 'agentCustomerId', 'AgentCustomerId');
  if (resolvedAgentCustomerId !== null && String(resolvedAgentCustomerId) !== String(agentCustomerId)) {
    throw new Error('The selected application could not be validated for document access.');
  }

  return {
    agentCustomerId,
    applicationProductDetailsId: readValue(
      resolvedApplication,
      'applicationProductDetailsId',
      'ApplicationProductDetailsId'
    ),
    loanProductId: readLoanProductId(resolvedApplication),
  };
}

async function getApplicationKycDocuments(applicationProductDetailsId) {
  try {
    const response = await axiosInstance.get(APPLICATION_KYC_ENDPOINT(applicationProductDetailsId));
    return toList(response.data).map((row) => normalizeKycDocument(row, applicationProductDetailsId));
  } catch (error) {
    if (error?.response?.status === 404) return [];
    throw error;
  }
}

function normalizeVerificationDocument(row, applicationProductDetailsId) {
  const documentType = String(readValue(
    row,
    'documentType',
    'DocumentType',
    'documentTypeCode',
    'DocumentTypeCode'
  ) || '').toUpperCase();
  const documentId = readValue(
    row,
    'backOfficeApplicationDocumentId',
    'BackOfficeApplicationDocumentId',
    'id',
    'Id'
  );
  const fileName = readValue(
    row,
    'originalFileName',
    'OriginalFileName',
    'fileName',
    'FileName',
    'documentTitle',
    'DocumentTitle'
  ) || `${CONFIRMED_VERIFICATION_TYPES[documentType] || 'Verification Document'}.pdf`;

  return {
    source: 'BackOfficeApplicationDocuments',
    sourceLabel: 'Verification document',
    id: documentId,
    applicationProductDetailsId,
    applicantSequence: 0,
    documentType: CONFIRMED_VERIFICATION_TYPES[documentType] || documentType,
    documentName: String(fileName),
    fileName: String(fileName),
    filePath: '',
    createdAt: readValue(row, 'uploadedAt', 'UploadedAt', 'createdAt', 'CreatedAt'),
    canView: documentId !== null,
  };
}

function fieldVerificationId(record) {
  return positiveId(readValue(record, 'fieldVerificationId', 'FieldVerificationId', 'id', 'Id'));
}

function normalizeFieldVerificationReport(raw, record, agentCustomerId, applicationProductDetailsId) {
  const candidates = Array.isArray(raw) ? raw : [raw];
  const expectedFieldVerificationId = fieldVerificationId(record);
  const document = candidates.find((candidate) => (
    positiveId(readValue(candidate, 'agentCustomerId', 'AgentCustomerId')) === positiveId(agentCustomerId)
      && positiveId(readValue(candidate, 'applicationProductDetailsId', 'ApplicationProductDetailsId')) === positiveId(applicationProductDetailsId)
      && positiveId(readValue(candidate, 'fieldVerificationId', 'FieldVerificationId')) === expectedFieldVerificationId
  ));

  if (!document) {
    return { status: 'unavailable', message: 'The stored FI report metadata is unavailable.' };
  }

  const documentId = positiveId(readValue(document, 'documentId', 'DocumentId'));
  const documentType = String(readValue(document, 'documentType', 'DocumentType') || '').trim().toUpperCase();
  const contentType = String(readValue(document, 'contentType', 'ContentType') || '').trim().toLowerCase();
  const isActive = readValue(document, 'isActive', 'IsActive');
  const requiresRefresh = readValue(document, 'fiReportRequiresRefresh', 'FiReportRequiresRefresh');
  if (!documentId || documentType !== 'FI_REPORT' || isActive !== true || !contentType.includes('pdf')) {
    return { status: 'unavailable', message: 'The stored FI report metadata could not be validated for this application.' };
  }
  if (requiresRefresh === true) {
    return { status: 'stale', message: 'This FI report requires regeneration in RM before it can be viewed here.' };
  }
  if (requiresRefresh !== false) {
    return { status: 'unavailable', message: 'The FI report freshness state could not be validated.' };
  }

  const typeName = readValue(
    record,
    'fieldVerificationTypeName',
    'FieldVerificationTypeName',
    'fieldVerificationTypeCode',
    'FieldVerificationTypeCode'
  ) || 'Field Verification';
  const fileName = readValue(document, 'fileName', 'FileName') || `${typeName} Report.pdf`;
  return {
    status: 'available',
    document: {
      source: 'FieldVerificationReport',
      sourceLabel: `Field Verification · ${typeName}`,
      id: documentId,
      applicationProductDetailsId,
      applicantSequence: 0,
      fieldVerificationId: expectedFieldVerificationId,
      documentType: `${typeName} Report`,
      documentName: String(fileName),
      fileName: String(fileName),
      filePath: '',
      contentType,
      createdAt: readValue(document, 'createdAt', 'CreatedAt', 'uploadedAt', 'UploadedAt'),
      verificationResult: readValue(record, 'fiStatus', 'FiStatus', 'result', 'Result', 'verificationResult', 'VerificationResult'),
      remarks: readValue(record, 'remarks', 'Remarks') || '',
      reportStatus: 'available',
      canView: true,
    },
  };
}

async function loadFieldVerificationReports(context, applicability) {
  if (applicability.state !== 'resolved') {
    return {
      documents: [],
      warning: `Field Verification reports are unavailable because application applicability is ${applicability.state}.`,
      errors: [],
    };
  }
  if (applicability.fieldVerification?.applicable !== true) {
    return { documents: [], warning: '', errors: [] };
  }

  let records;
  try {
    records = toList(await backOfficeService.getFieldVerificationByApplication(context.applicationProductDetailsId));
  } catch (error) {
    if (error?.response?.status === 404) return { documents: [], warning: '', errors: [] };
    return { documents: [], warning: 'Field Verification records could not be loaded.', errors: [] };
  }

  const reportResults = await Promise.all(records.map(async (record) => {
    const id = fieldVerificationId(record);
    const typeName = readValue(
      record,
      'fieldVerificationTypeName',
      'FieldVerificationTypeName',
      'fieldVerificationTypeCode',
      'FieldVerificationTypeCode'
    ) || 'Field Verification';
    if (!id) return { record, typeName, status: 'unavailable', message: 'A Field Verification record has no valid identity.' };
    try {
      const metadata = await backOfficeService.getFieldVerificationReportDocument(
        context.applicationProductDetailsId,
        id,
      );
      return {
        record,
        typeName,
        ...normalizeFieldVerificationReport(
        metadata,
        record,
        context.agentCustomerId,
        context.applicationProductDetailsId,
        ),
      };
    } catch (error) {
      if (error?.response?.status === 404) return { record, typeName, status: 'missing', message: 'Save the FI report in RM before viewing it here.' };
      if (error?.response?.status === 401 || error?.response?.status === 403) {
        return { record, typeName, status: 'unavailable', message: 'You do not have permission to view this FI report.' };
      }
      return { record, typeName, status: 'unavailable', message: 'This FI report could not be loaded.' };
    }
  }));

  const documents = reportResults.map((result) => {
    if (result.document) return result.document;
    const id = fieldVerificationId(result.record);
    return {
      source: 'FieldVerificationReport',
      sourceLabel: `Field Verification · ${result.typeName}`,
      id: null,
      applicationProductDetailsId: context.applicationProductDetailsId,
      applicantSequence: 0,
      fieldVerificationId: id,
      documentType: `${result.typeName} Report`,
      documentName: `${result.typeName} Report.pdf`,
      fileName: `${result.typeName} Report.pdf`,
      filePath: '',
      createdAt: readValue(result.record, 'verifiedOn', 'VerifiedOn', 'updatedAt', 'UpdatedAt'),
      verificationResult: readValue(result.record, 'fiStatus', 'FiStatus', 'result', 'Result', 'verificationResult', 'VerificationResult'),
      remarks: readValue(result.record, 'remarks', 'Remarks') || '',
      reportStatus: result.status,
      reportMessage: result.message,
      canView: false,
    };
  });
  const warnings = reportResults
    .filter((result) => result.status !== 'available')
    .map((result) => result.message)
    .filter(Boolean);
  return { documents, warning: [...new Set(warnings)].join(' '), errors: [] };
}

async function loadReadOnlyCollateral(context, applicability) {
  if (applicability.state !== 'resolved') {
    return { state: 'unavailable', records: [], message: `Collateral applicability is ${applicability.state}.` };
  }
  if (applicability.collateral?.isCollateralRequired !== true) {
    return { state: 'not-applicable', records: [], message: '' };
  }
  try {
    const response = await axiosInstance.get('/ApplicationCollateralDetails');
    const records = toList(response.data).filter((row) => {
      const rowCustomer = readValue(row, 'agentCustomerId', 'AgentCustomerId');
      const rowProduct = readValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
      return (rowCustomer === null || String(rowCustomer) === String(context.agentCustomerId))
        && String(rowProduct) === String(context.applicationProductDetailsId);
    });
    return { state: 'available', records, message: '' };
  } catch (error) {
    return { state: 'unavailable', records: [], message: 'Collateral details could not be loaded.' };
  }
}

async function loadReadOnlyGuarantor(context) {
  try {
    const active = await getActiveApplicationGuarantor(context);
    if (active.state === 'absent') return { state: 'absent', guarantor: null, documents: [], message: '' };
    const guarantor = active.guarantor;
    const [detailsResult, aadhaarResult, documentsResult, proofsResult] = await Promise.allSettled([
      getGuarantorDetails(guarantor.guarantorId, context),
      getGuarantorAadhaarDetails(guarantor.guarantorId, context),
      getGuarantorDocuments({ guarantorId: guarantor.guarantorId, ...context }),
      getSharedProofMaster(),
    ]);
    const failed = [detailsResult, aadhaarResult, documentsResult, proofsResult].find((result) => result.status === 'rejected');
    if (failed) return { state: 'unavailable', guarantor: null, documents: [], message: failed.reason?.message || 'Guarantor details could not be loaded.' };
    const proofNames = proofsResult.value || [];
    const documents = documentsResult.value.map((document) => ({
      source: 'GuarantorCustomerDocumentProof',
      sourceLabel: 'Guarantor document',
      ownerType: 'guarantor',
      id: document.customerDocumentProofId,
      applicationProductDetailsId: document.applicationProductDetailsId,
      applicantSequence: 0,
      documentType: document.documentTypeName || 'Guarantor document',
      documentName: proofNames.find((proof) => String(proof.proofId) === String(document.proofId))?.proofName
        || document.proofName
        || document.originalFileName
        || document.fileName
        || 'Guarantor document',
      fileName: document.originalFileName || document.fileName || 'Guarantor document',
      filePath: document.filePath || '',
      contentType: document.contentType || '',
      createdAt: readValue(document, 'createdAt', 'CreatedAt', 'uploadedAt', 'UploadedAt'),
      isVerified: document.isVerified === true,
      canView: positiveId(document.customerDocumentProofId) !== null,
    }));
    return {
      state: 'available',
      guarantor: { ...detailsResult.value, aadhaar: aadhaarResult.value },
      documents,
      message: '',
    };
  } catch (error) {
    return { state: 'unavailable', guarantor: null, documents: [], message: error?.message || 'Guarantor details could not be loaded.' };
  }
}

export const operationsReadOnlyDocumentService = {
  async loadAllDocuments(application) {
    const context = await resolveApplicationContext(application);
    const [combinedResult, proofNamesResult, proofCategoriesResult, kycResult] = await Promise.allSettled([
      loadCombinedCustomerDocuments(context),
      getSharedProofMaster(),
      getProofCategories(),
      context.applicationProductDetailsId ? getApplicationKycDocuments(context.applicationProductDetailsId) : Promise.resolve([]),
    ]);

    const errors = [];
    if (combinedResult.status === 'rejected') errors.push(combinedResult.reason);
    if (combinedResult.status === 'fulfilled' && combinedResult.value?.errors?.length) {
      errors.push(...combinedResult.value.errors.map((entry) => entry.error || entry));
    }
    if (proofNamesResult.status === 'rejected') errors.push(proofNamesResult.reason);
    if (proofCategoriesResult.status === 'rejected') errors.push(proofCategoriesResult.reason);
    if (kycResult.status === 'rejected') errors.push(kycResult.reason);

    const combined = combinedResult.status === 'fulfilled'
      ? combinedResult.value
      : { customerPageDocs: [], proofDocs: [] };
    const proofNames = proofNamesResult.status === 'fulfilled' ? proofNamesResult.value : [];
    const proofCategories = proofCategoriesResult.status === 'fulfilled' ? proofCategoriesResult.value : [];
    const kycDocuments = kycResult.status === 'fulfilled' ? kycResult.value : [];
    const documents = [
      ...(combined.customerPageDocs || []).map((document) => normalizeAllDocument(
        document,
        context.applicationProductDetailsId,
        proofNames,
        proofCategories
      )),
      ...((combined.proofDocs || []).filter((document) => (
        context.applicationProductDetailsId !== null
          ? document.applicationProductDetailsId === null
            || String(document.applicationProductDetailsId) === String(context.applicationProductDetailsId)
          : document.applicationProductDetailsId === null
      ))).map((document) => normalizeAllDocument(
        document,
        context.applicationProductDetailsId,
        proofNames,
        proofCategories
      )),
      ...kycDocuments,
    ];

    return {
      documents: dedupeDocuments(documents, context.agentCustomerId, context.applicationProductDetailsId),
      applicationProductDetailsId: context.applicationProductDetailsId,
      warning: context.applicationProductDetailsId
        ? ''
        : 'Application-level KYC documents are unavailable because this application has no product details ID.',
      errors,
    };
  },

  async loadVerificationDocuments(application) {
    const context = await resolveApplicationContext(application);
    if (context.applicationProductDetailsId === null) {
      return {
        documents: [],
        applicationProductDetailsId: null,
        warning: 'Verification documents are unavailable because this application has no product details ID.',
        errors: [],
      };
    }

    try {
      const applicability = await resolveApplicationApplicability(context);
      const [applicationDocumentsResult, fieldReportsResult] = await Promise.allSettled([
        backOfficeService.getApplicationDocuments(context.applicationProductDetailsId),
        loadFieldVerificationReports(context, applicability),
      ]);

      const applicationDocuments = applicationDocumentsResult.status === 'fulfilled'
        ? applicationDocumentsResult.value
        : [];
      const fieldReports = fieldReportsResult.status === 'fulfilled'
        ? fieldReportsResult.value
        : { documents: [], warning: 'Field Verification reports could not be loaded.' };
      const documents = toList(applicationDocuments)
        .filter((row) => CONFIRMED_VERIFICATION_TYPES[String(
          readValue(row, 'documentType', 'DocumentType', 'documentTypeCode', 'DocumentTypeCode') || ''
        ).toUpperCase()])
        .map((row) => normalizeVerificationDocument(row, context.applicationProductDetailsId))
        .filter((document) => document.id !== null);
      return {
        documents: dedupeDocuments([...documents, ...fieldReports.documents], context.agentCustomerId, context.applicationProductDetailsId),
        applicationProductDetailsId: context.applicationProductDetailsId,
        warning: [
          applicationDocumentsResult.status === 'rejected' && applicationDocumentsResult.reason?.response?.status !== 404
            ? 'Legal and Technical verification documents could not be loaded.'
            : '',
          fieldReports.warning || '',
        ].filter(Boolean).join(' '),
        errors: [],
      };
    } catch (error) {
      if (error?.response?.status === 404) {
        return { documents: [], applicationProductDetailsId: context.applicationProductDetailsId, warning: '', errors: [] };
      }
      throw error;
    }
  },

  async downloadDocument(document) {
    if (document.source === 'AgentCustomerDocument') {
      return downloadAgentCustomerDocument(document.id);
    }
    if (document.source === 'CustomerDocumentProof') {
      return downloadCustomerDocumentProof(document.id);
    }
    if (document.source === 'ApplicationKYCDocuments') {
      return downloadDocumentByPath(document.filePath);
    }
    if (document.source === 'FieldVerificationReport') {
      return backOfficeService.downloadFieldVerificationReport(document.id);
    }
    if (document.source === 'GuarantorCustomerDocumentProof') {
      return downloadCustomerDocumentProof(document.id);
    }
    return backOfficeService.downloadApplicationDocument(document.id);
  },

  async loadReadOnlyApplicationInformation(application) {
    const context = await resolveApplicationContext(application);
    if (context.applicationProductDetailsId === null || context.loanProductId === null) {
      return {
        applicability: {
          state: 'awaiting-product',
          errors: [{ message: 'The application product identity is not available.' }],
        },
        collateral: { state: 'unavailable', records: [], message: 'The application product identity is not available.' },
        guarantor: { state: 'unavailable', guarantor: null, documents: [], message: 'The application product identity is not available.' },
        errors: [],
      };
    }

    const applicability = await resolveApplicationApplicability(context);
    const [collateral, guarantor] = await Promise.all([
      loadReadOnlyCollateral(context, applicability),
      loadReadOnlyGuarantor(context),
    ]);
    return { applicability, collateral, guarantor, errors: [] };
  },
};

export function normalizeDocumentDownload(result, fallbackFileName) {
  const blob = result?.blob ?? result?.data ?? result;
  const contentType = result?.contentType
    || result?.headers?.['content-type']
    || blob?.type
    || '';
  return {
    blob: blob instanceof Blob ? blob : new Blob([blob], { type: contentType || 'application/octet-stream' }),
    contentType: String(contentType || '').split(';')[0].trim().toLowerCase(),
    fileName: fallbackFileName,
  };
}

export function getApplicationDocumentTypeLabel(document) {
  return document?.documentType || 'Document';
}

export function getApplicationDocumentApplicantLabel(sequence) {
  const numeric = Number(sequence);
  return Number.isFinite(numeric) && numeric > 0 ? `Co-Applicant ${numeric}` : 'Applicant';
}

export const OPERATIONS_CONFIRMED_VERIFICATION_TYPES = CONFIRMED_VERIFICATION_TYPES;
