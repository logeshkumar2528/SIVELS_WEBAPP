import axiosInstance from '../../../../Core/src/api/axiosInstance';
import { getAccessToken } from '../../../../Core/src/auth/tokenStore';
import {
  agentDocumentCategory,
  downloadAgentCustomerDocument,
  downloadCustomerDocumentProof,
  downloadDocumentByPath,
  findCurrentAgentDocument,
  getProofCategories,
  getProofs,
  loadCombinedCustomerDocuments,
} from '../../../../Core/src/services/customerDocumentService';
import {
  getActiveApplicationGuarantor,
  getGuarantorAadhaarDetails,
  getGuarantorDetails,
  getGuarantorDocuments,
} from '../../../../Core/src/services/guarantorService';
import { resolveApplicationApplicability } from '../../../../Core/src/services/applicationApplicabilityService';
import backOfficeService from '../../../back_office/src/back-office/api/backOfficeService';
import operationsApplicationService from './operationsApplicationService';

const APPLICATION_KYC_ENDPOINT = (applicationProductDetailsId) =>
  `/ApplicationKYCDocuments/by-application/${encodeURIComponent(applicationProductDetailsId)}`;

const CONFIRMED_VERIFICATION_TYPES = Object.freeze({
  LEGAL_OPINION: 'Legal Opinion Report',
  TECHNICAL_VALUATION: 'Technical Valuation Report',
  CIBIL_REPORT: 'CIBIL Report',
});

const readOnlyDocumentRequests = new Map();

function getSharedProofMaster() {
  return shareReadOnlyRequest(`proof-master|${getAccessToken() || ''}`, () => getProofs());
}

function getSharedProofCategories() {
  return shareReadOnlyRequest(`document-type-master|${getAccessToken() || ''}`, () => getProofCategories());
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

function validStoredPath(path) {
  const normalized = String(path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.endsWith('/')) return '';
  if (normalized.toLowerCase() === 'uploadedfiles') return '';
  return normalized;
}

function requestIdentity(application, mode) {
  const productDetails = application?.applicationProductDetails
    || application?.ApplicationProductDetails
    || application?.productDetails
    || application?.ProductDetails
    || null;
  return [
    getAccessToken() || '',
    mode,
    readValue(application, 'agentCustomerId', 'AgentCustomerId') || '',
    readValue(application, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
      || readValue(productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'id', 'Id')
      || '',
    readLoanProductId(application) || '',
  ].join('|');
}

function shareReadOnlyRequest(key, loader) {
  const existing = readOnlyDocumentRequests.get(key);
  if (existing) return existing;
  let request;
  request = Promise.resolve().then(loader).finally(() => {
    if (readOnlyDocumentRequests.get(key) === request) readOnlyDocumentRequests.delete(key);
  });
  readOnlyDocumentRequests.set(key, request);
  return request;
}

// Keep request-sharing callbacks independent of the caller's `this` binding.
// These wrappers are resolved only when a public service method is invoked,
// after the service object has been initialized.
function loadAllDocumentsInternal(application) {
  return operationsReadOnlyDocumentService._loadAllDocuments(application);
}

function loadVerificationDocumentsInternal(application) {
  return operationsReadOnlyDocumentService._loadVerificationDocuments(application);
}

function loadReadOnlyApplicationInformationInternal(application) {
  return operationsReadOnlyDocumentService._loadReadOnlyApplicationInformation(application);
}

function categoryFromText(...values) {
  const text = values.filter((value) => value !== null && value !== undefined && value !== '').join(' ');
  return agentDocumentCategory({ documentTypeName: text }) || null;
}

function kycCategoryFromRow(row, proofCategories) {
  const profilePath = readValue(row, 'profileImagePath', 'ProfileImagePath');
  const aadhaarPath = readValue(row, 'aadharDocumentPath', 'AadharDocumentPath', 'aadhaarDocumentPath', 'AadhaarDocumentPath');
  const panPath = readValue(row, 'panCardPath', 'PanCardPath', 'PANCardPath');
  if (profilePath) return 'PROFILE';
  if (aadhaarPath) return 'AADHAAR';
  if (panPath) return 'PAN';
  const typeId = readValue(row, 'documentTypeId', 'DocumentTypeId');
  const category = proofCategories.find((item) => String(readValue(item, 'documentTypeId', 'DocumentTypeId')) === String(typeId));
  return categoryFromText(
    readValue(category, 'documentTypeName', 'DocumentTypeName'),
    readValue(row, 'documentTypeName', 'DocumentTypeName', 'documentTypeCode', 'DocumentTypeCode', 'documentType', 'DocumentType'),
  );
}

function numericSequence(value) {
  if (value === null || value === undefined || value === '') return null;
  const sequence = Number(value);
  return Number.isFinite(sequence) && sequence >= 0 ? sequence : null;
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

function normalizeKycDocument(row, applicationProductDetailsId, proofCategories = []) {
  const documentId = readValue(
    row,
    'applicationKYCDocumentId',
    'ApplicationKYCDocumentId',
    'kycDocumentId',
    'KYCDocumentId',
    'id',
    'Id'
  );
  const category = kycCategoryFromRow(row, proofCategories);
  const canonicalPath = category === 'PROFILE'
    ? readValue(row, 'profileImagePath', 'ProfileImagePath')
    : category === 'AADHAAR'
      ? readValue(row, 'aadharDocumentPath', 'AadharDocumentPath', 'aadhaarDocumentPath', 'AadhaarDocumentPath')
      : category === 'PAN'
        ? readValue(row, 'panCardPath', 'PanCardPath', 'PANCardPath')
        : null;
  const path = validStoredPath(canonicalPath || readValue(row, 'filePath', 'FilePath', 'documentPath', 'DocumentPath', 'path', 'Path'));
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

  const normalized = {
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
    logicalCategory: category,
    canView: Boolean(path),
    unavailableMessage: path ? '' : 'No downloadable file is available for this document.',
  };
  return normalized;
}

function normalizeKycDocuments(row, applicationProductDetailsId, proofCategories = []) {
  const identityPaths = [
    {
      category: 'PROFILE',
      label: 'Profile Image',
      path: validStoredPath(readValue(row, 'profileImagePath', 'ProfileImagePath')),
    },
    {
      category: 'AADHAAR',
      label: 'Aadhaar Card',
      path: validStoredPath(readValue(row, 'aadharDocumentPath', 'AadharDocumentPath', 'aadhaarDocumentPath', 'AadhaarDocumentPath')),
    },
    {
      category: 'PAN',
      label: 'PAN Card',
      path: validStoredPath(readValue(row, 'panCardPath', 'PanCardPath', 'PANCardPath')),
    },
  ].filter((entry) => entry.path);

  if (identityPaths.length === 0) return [normalizeKycDocument(row, applicationProductDetailsId, proofCategories)];

  const base = normalizeKycDocument(row, applicationProductDetailsId, proofCategories);
  return identityPaths.map((entry) => {
    const fileName = readValue(row, 'originalFileName', 'OriginalFileName', 'fileName', 'FileName')
      || fileNameFromPath(entry.path)
      || entry.label;
    return {
      ...base,
      documentKey: `${base.id ?? 'row'}|${entry.category}`,
      documentType: entry.label,
      documentName: String(fileName),
      fileName: String(fileName),
      filePath: entry.path,
      logicalCategory: entry.category,
      canView: true,
      unavailableMessage: '',
    };
  });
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
      logicalCategory: agentDocumentCategory(document),
      canView: positiveId(document.agentCustomerDocumentId) !== null,
      unavailableMessage: document.filePath ? '' : 'No downloadable file is available for this document.',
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
    logicalCategory: categoryFromText(
      readValue(category, 'documentTypeName', 'DocumentTypeName'),
      proofName?.proofName,
      document.verificationTypeCode,
    ),
    canView: positiveId(document.customerDocumentProofId) !== null,
    unavailableMessage: positiveId(document.customerDocumentProofId) ? '' : 'This document has no valid document identity.',
  };
}

function currentAgentDocuments(documents, applicationProductDetailsId) {
  const active = (documents || []).filter((document) => document?.isActive !== false);
  const current = new Map();
  active.forEach((document) => {
    const id = positiveId(document.agentCustomerDocumentId);
    if (!id) return;
    const resolved = findCurrentAgentDocument(documents, id, { applicationProductDetailsId });
    if (resolved?.agentCustomerDocumentId) {
      current.set(String(resolved.agentCustomerDocumentId), resolved);
      return;
    }
    // A product-scoped original (with no lineage root) is already the current
    // record. Keep it rather than replacing it with an older shared row.
    const directProduct = document.applicationProductDetailsId !== null
      && document.applicationProductDetailsId !== undefined
      && String(document.applicationProductDetailsId) === String(applicationProductDetailsId)
      && !positiveId(document.originalAgentCustomerDocumentId);
    if (directProduct) current.set(String(id), document);
  });
  return [...current.values()];
}

function reconcileCanonicalDocuments(documents, agentCustomerId, applicationProductDetailsId) {
  const kycCoverage = new Set(
    documents
      .filter((document) => document.source === 'ApplicationKYCDocuments' && document.logicalCategory && document.canView)
      .map((document) => `${agentCustomerId}|${applicationProductDetailsId}|${document.applicantSequence}|${document.logicalCategory}`),
  );
  return documents.filter((document) => {
    if (document.source !== 'AgentCustomerDocument') return true;
    const category = document.logicalCategory;
    if (!category) return true;
    const key = `${agentCustomerId}|${applicationProductDetailsId}|${document.applicantSequence}|${category}`;
    return !kycCoverage.has(key);
  });
}

function dedupeDocuments(documents, agentCustomerId, applicationProductDetailsId) {
  const seen = new Set();
  return documents.filter((document) => {
    const scope = document.source === 'AgentCustomerDocument'
      ? `customer:${agentCustomerId}`
      : `application:${applicationProductDetailsId || 'unknown'}`;
    const identity = document.id !== null && document.id !== undefined
      ? `${scope}|${document.source}|id:${document.documentKey || document.id}`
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
  const customerId = readValue(application, 'agentCustomerId', 'AgentCustomerId') || '';
  const productDetails = application?.applicationProductDetails
    || application?.ApplicationProductDetails
    || application?.productDetails
    || application?.ProductDetails
    || null;
  const productId = readValue(application, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
    || readValue(productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'id', 'Id')
    || '';
  return shareReadOnlyRequest(
    `context|${getAccessToken() || ''}|${customerId}|${productId}|${readLoanProductId(application) || ''}`,
    () => resolveApplicationContextUnshared(application),
  );
}

async function resolveApplicationContextUnshared(application) {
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

async function getApplicationKycDocuments(applicationProductDetailsId, agentCustomerId) {
  try {
    const response = await axiosInstance.get(APPLICATION_KYC_ENDPOINT(applicationProductDetailsId));
    return toList(response.data)
      .filter((row) => {
        const rowProduct = readValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
        const rowCustomer = readValue(row, 'agentCustomerId', 'AgentCustomerId');
        const sequence = readValue(row, 'applicantSequence', 'ApplicantSequence');
        const active = readValue(row, 'isActive', 'IsActive');
        return rowProduct !== null
          && String(rowProduct) === String(applicationProductDetailsId)
          && (rowCustomer === null || String(rowCustomer) === String(agentCustomerId))
          && sequence !== null
          && Number.isInteger(Number(sequence))
          && Number(sequence) >= 0
          && active !== false;
      });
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
    unavailableMessage: documentId !== null ? '' : 'This verification document has no valid document identity.',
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
    const documents = documentsResult.value.map((document) => {
      const proofName = proofNames.find((proof) => String(proof.proofId) === String(document.proofId))?.proofName
        || document.proofName
        || '';
      const displayName = proofName
        || document.originalFileName
        || document.fileName
        || document.documentTypeName
        || 'Guarantor document';
      return {
        source: 'GuarantorCustomerDocumentProof',
        sourceLabel: 'Guarantor document',
        ownerType: 'guarantor',
        id: document.customerDocumentProofId,
        applicationProductDetailsId: document.applicationProductDetailsId,
        applicantSequence: 0,
        documentType: displayName,
        documentName: displayName,
        fileName: document.originalFileName || document.fileName || 'Guarantor document',
        filePath: document.filePath || '',
        contentType: document.contentType || '',
        createdAt: readValue(document, 'createdAt', 'CreatedAt', 'uploadedAt', 'UploadedAt'),
        isVerified: document.isVerified === true,
        canView: positiveId(document.customerDocumentProofId) !== null,
        unavailableMessage: positiveId(document.customerDocumentProofId)
          ? ''
          : 'This guarantor document has no valid document identity.',
      };
    });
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

async function loadReadOnlyGuarantorAvailabilityInternal(application) {
  try {
    const context = await resolveApplicationContext(application);
    if (context.applicationProductDetailsId === null || context.loanProductId === null) {
      return {
        state: 'unavailable',
        message: 'The application product identity is not available.',
      };
    }
    const active = await getActiveApplicationGuarantor(context);
    if (active.state === 'absent') return { state: 'absent', guarantorId: null, message: '' };
    return {
      state: 'available',
      guarantorId: active.guarantor.guarantorId,
      message: '',
    };
  } catch (error) {
    return {
      state: 'unavailable',
      guarantorId: null,
      status: error?.response?.status || error?.status || null,
      message: error?.message || 'Guarantor availability could not be determined.',
    };
  }
}

export const operationsReadOnlyDocumentService = {
  async loadAllDocuments(application) {
    const key = `all|${requestIdentity(application, 'all')}`;
    return shareReadOnlyRequest(key, () => loadAllDocumentsInternal(application));
  },

  async loadReadOnlyGuarantorAvailability(application) {
    const key = `guarantor-availability|${requestIdentity(application, 'guarantor-availability')}`;
    return shareReadOnlyRequest(key, () => loadReadOnlyGuarantorAvailabilityInternal(application));
  },

  async _loadAllDocuments(application) {
    const context = await resolveApplicationContext(application);
    const [combinedResult, proofNamesResult, proofCategoriesResult, kycResult] = await Promise.allSettled([
      loadCombinedCustomerDocuments(context),
      getSharedProofMaster(),
      getSharedProofCategories(),
      context.applicationProductDetailsId
        ? getApplicationKycDocuments(context.applicationProductDetailsId, context.agentCustomerId)
        : Promise.resolve([]),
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
    const kycRows = kycResult.status === 'fulfilled' ? kycResult.value : [];
    const currentCustomerPageDocs = currentAgentDocuments(
      combined.customerPageDocs || [],
      context.applicationProductDetailsId,
    );
    const documents = [
      ...currentCustomerPageDocs.map((document) => normalizeAllDocument(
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
      ...kycRows
        .flatMap((row) => normalizeKycDocuments(row, context.applicationProductDetailsId, proofCategories))
        // KYC rows are path-based. An empty or directory-only path is metadata
        // without an uploaded file and must not become an uploaded-document row.
        .filter((document) => document.source !== 'ApplicationKYCDocuments' || document.canView),
    ];

    const reconciledDocuments = reconcileCanonicalDocuments(
      documents,
      context.agentCustomerId,
      context.applicationProductDetailsId,
    );

    return {
      documents: dedupeDocuments(reconciledDocuments, context.agentCustomerId, context.applicationProductDetailsId),
      applicationProductDetailsId: context.applicationProductDetailsId,
      warning: context.applicationProductDetailsId
        ? ''
        : 'Application-level KYC documents are unavailable because this application has no product details ID.',
      errors,
    };
  },

  async loadVerificationDocuments(application) {
    const key = `verification|${requestIdentity(application, 'verification')}`;
    return shareReadOnlyRequest(key, () => loadVerificationDocumentsInternal(application));
  },

  async _loadVerificationDocuments(application) {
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
    if (!document || !document.canView) {
      throw new Error(document?.unavailableMessage || 'This document has no valid downloadable file.');
    }
    if (document.source === 'AgentCustomerDocument') {
      return downloadAgentCustomerDocument(document.id);
    }
    if (document.source === 'CustomerDocumentProof') {
      return downloadCustomerDocumentProof(document.id);
    }
    if (document.source === 'ApplicationKYCDocuments') {
      if (!validStoredPath(document.filePath)) {
        throw new Error(document.unavailableMessage || 'This KYC document has no valid downloadable file.');
      }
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
    const key = `information|${requestIdentity(application, 'information')}`;
    return shareReadOnlyRequest(key, () => loadReadOnlyApplicationInformationInternal(application));
  },

  async _loadReadOnlyApplicationInformation(application) {
    const context = await resolveApplicationContext(application);
    if (context.applicationProductDetailsId === null || context.loanProductId === null) {
      return {
        guarantor: { state: 'unavailable', guarantor: null, documents: [], message: 'The application product identity is not available.' },
        errors: [],
      };
    }

    const guarantor = await loadReadOnlyGuarantor(context);
    return { guarantor, errors: [] };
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
