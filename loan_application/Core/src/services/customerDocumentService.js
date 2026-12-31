import axiosInstance from '../api/axiosInstance';
import { invalidateApplicationDocumentHistory } from './applicationDocumentHistoryService';

/*
 * Customer document flow (new):
 *   EmploymentTypeMaster -> EmploymentTypeDocumentMapping (CustomerDocumentTypeId)
 *   -> CustomerDocumentTypeMaster -> AgentCustomerDocument -> BackOfficeDocumentRejection
 *
 * Additional applicant / co-applicant proofs stay on the separate
 *   DocumentTypeMaster -> ProofMaster -> CustomerDocumentProof flow.
 */

export const DOCUMENT_SOURCE = {
  CUSTOMER_PAGE: 'AgentCustomerDocument',
  PROOF: 'CustomerDocumentProof',
};

export const REJECTION_STATUS = {
  RETURNED: 'ReturnedToRM',
  RESUBMITTED: 'Resubmitted',
  VERIFIED: 'Verified',
};

export function pick(row, ...keys) {
  if (!row || typeof row !== 'object') return undefined;
  for (const key of keys) {
    const value = row[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

export function hasValue(value) {
  return value !== undefined && value !== null && value !== '';
}

export function sameId(a, b) {
  return hasValue(a) && hasValue(b) && String(a) === String(b);
}

export function toList(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  return data.data || data.value || data.items || data.result || [];
}

export const DOCUMENT_OWNER_TYPE = {
  APPLICANT: 'applicant',
  CO_APPLICANT: 'coApplicant',
  GUARANTOR: 'guarantor',
  UNKNOWN: 'unknown',
};

function ownField(row, ...keys) {
  if (!row || typeof row !== 'object') return undefined;
  return keys.find((key) => Object.prototype.hasOwnProperty.call(row, key));
}

export function getDocumentOwnerType(row) {
  if (row?.ownerType && Object.values(DOCUMENT_OWNER_TYPE).includes(row.ownerType)) {
    return row.ownerType;
  }
  const guarantorKey = ownField(row, 'guarantorId', 'GuarantorId', 'GuarantorID');
  if (guarantorKey && hasValue(row[guarantorKey])) return DOCUMENT_OWNER_TYPE.GUARANTOR;

  const sequenceKey = ownField(row, 'applicantSequence', 'ApplicantSequence');
  if (!sequenceKey || row[sequenceKey] === null || row[sequenceKey] === undefined || row[sequenceKey] === '') {
    return DOCUMENT_OWNER_TYPE.UNKNOWN;
  }
  const sequence = Number(row[sequenceKey]);
  if (!Number.isInteger(sequence) || sequence < 0) return DOCUMENT_OWNER_TYPE.UNKNOWN;
  return sequence === 0 ? DOCUMENT_OWNER_TYPE.APPLICANT : DOCUMENT_OWNER_TYPE.CO_APPLICANT;
}

export function isGuarantorDocument(row) {
  return getDocumentOwnerType(row) === DOCUMENT_OWNER_TYPE.GUARANTOR;
}

export function isApplicantOrCoApplicantDocument(row) {
  const ownerType = getDocumentOwnerType(row);
  return ownerType === DOCUMENT_OWNER_TYPE.APPLICANT || ownerType === DOCUMENT_OWNER_TYPE.CO_APPLICANT;
}

function isActiveFlag(row) {
  return pick(row, 'isActive', 'IsActive') !== false;
}

function fileNameFromPath(path) {
  return path ? String(path).replace(/\\/g, '/').split('/').pop() : '';
}

function toTime(value) {
  const time = new Date(value || 0).getTime();
  return Number.isNaN(time) ? 0 : time;
}

/* ==========================================
   NORMALIZERS
========================================== */

export function normalizeCustomerDocumentType(row) {
  return {
    customerDocumentTypeId: pick(row, 'customerDocumentTypeId', 'CustomerDocumentTypeId'),
    documentTypeCode: pick(row, 'documentTypeCode', 'DocumentTypeCode') || '',
    documentTypeName: pick(row, 'documentTypeName', 'DocumentTypeName') || '',
    isActive: isActiveFlag(row),
    createdBy: pick(row, 'createdBy', 'CreatedBy'),
    createdAt: pick(row, 'createdAt', 'CreatedAt'),
    modifiedBy: pick(row, 'modifiedBy', 'ModifiedBy'),
    modifiedAt: pick(row, 'modifiedAt', 'ModifiedAt'),
  };
}

export function normalizeEmploymentMapping(row) {
  return {
    employmentTypeDocumentMappingId: pick(row, 'employmentTypeDocumentMappingId', 'EmploymentTypeDocumentMappingId'),
    employmentTypeId: pick(row, 'employmentTypeId', 'EmploymentTypeId'),
    customerDocumentTypeId: pick(row, 'customerDocumentTypeId', 'CustomerDocumentTypeId'),
    documentTypeId: pick(row, 'documentTypeId', 'DocumentTypeId'),
    isMandatory: pick(row, 'isMandatory', 'IsMandatory') === true,
    isActive: isActiveFlag(row),
  };
}

export function normalizeAgentCustomerDocument(row) {
  const filePath = pick(row, 'filePath', 'FilePath') || '';
  return {
    source: DOCUMENT_SOURCE.CUSTOMER_PAGE,
    key: `acd-${pick(row, 'agentCustomerDocumentId', 'AgentCustomerDocumentId')}`,
    agentCustomerDocumentId: pick(row, 'agentCustomerDocumentId', 'AgentCustomerDocumentId'),
    agentCustomerId: pick(row, 'agentCustomerId', 'AgentCustomerId'),
    applicationProductDetailsId: pick(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId') ?? null,
    originalAgentCustomerDocumentId: pick(row, 'originalAgentCustomerDocumentId', 'OriginalAgentCustomerDocumentId') ?? null,
    customerDocumentTypeId: pick(row, 'customerDocumentTypeId', 'CustomerDocumentTypeId'),
    customerDocumentTypeName: pick(row, 'customerDocumentTypeName', 'CustomerDocumentTypeName') || '',
    customerDocumentTypeCode: pick(row, 'customerDocumentTypeCode', 'CustomerDocumentTypeCode') || '',
    documentTypeId: pick(row, 'documentTypeId', 'DocumentTypeId'),
    documentTypeName: pick(row, 'documentTypeName', 'DocumentTypeName') || '',
    documentTypeCode: pick(row, 'documentTypeCode', 'DocumentTypeCode') || '',
    fileName: pick(row, 'fileName', 'FileName') || fileNameFromPath(filePath),
    filePath,
    isActive: isActiveFlag(row),
    createdBy: pick(row, 'createdBy', 'CreatedBy'),
    createdAt: pick(row, 'createdAt', 'CreatedAt'),
    modifiedBy: pick(row, 'modifiedBy', 'ModifiedBy'),
    modifiedAt: pick(row, 'modifiedAt', 'ModifiedAt'),
    applicantSequence: 0,
  };
}

export function normalizeCustomerDocumentProof(row) {
  const filePath = pick(row, 'filePath', 'FilePath') || '';
  const id = pick(row, 'customerDocumentProofId', 'CustomerDocumentProofId', 'id', 'Id');
  const sequence = pick(row, 'applicantSequence', 'ApplicantSequence');
  const guarantorId = pick(row, 'guarantorId', 'GuarantorId', 'GuarantorID');
  const ownerType = getDocumentOwnerType(row);
  return {
    source: DOCUMENT_SOURCE.PROOF,
    key: `cdp-${id}`,
    customerDocumentProofId: id,
    agentCustomerId: pick(row, 'agentCustomerId', 'AgentCustomerId'),
    applicationProductDetailsId: pick(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId'),
    ownerType,
    guarantorId: hasValue(guarantorId) ? guarantorId : null,
    applicantSequence: ownerType === DOCUMENT_OWNER_TYPE.GUARANTOR
      ? null
      : hasValue(sequence) && Number.isInteger(Number(sequence)) ? Number(sequence) : null,
    verificationTypeCode: pick(row, 'verificationTypeCode', 'VerificationTypeCode') || '',
    documentTypeId: pick(row, 'documentTypeId', 'DocumentTypeId'),
    proofId: pick(row, 'proofId', 'ProofId'),
    fileName: pick(row, 'originalFileName', 'OriginalFileName', 'fileName', 'FileName') || fileNameFromPath(filePath),
    filePath,
    contentType: pick(row, 'contentType', 'ContentType') || '',
    fileSize: pick(row, 'fileSize', 'FileSize'),
    isActive: isActiveFlag(row),
    isVerified: pick(row, 'isVerified', 'IsVerified') === true,
    verifiedByBackOfficeId: pick(row, 'verifiedByBackOfficeId', 'VerifiedByBackOfficeId'),
    verifiedAt: pick(row, 'verifiedAt', 'VerifiedAt'),
    verificationRemarks: pick(row, 'verificationRemarks', 'VerificationRemarks') || '',
    createdBy: pick(row, 'createdBy', 'CreatedBy'),
    createdAt: pick(row, 'createdAt', 'CreatedAt'),
    modifiedAt: pick(row, 'modifiedAt', 'ModifiedAt'),
  };
}

export function normalizeRejection(row) {
  const sequence = pick(row, 'applicantSequence', 'ApplicantSequence');
  const guarantorId = pick(row, 'guarantorId', 'GuarantorId', 'GuarantorID');
  const ownerType = getDocumentOwnerType(row);
  return {
    raw: row,
    backOfficeDocumentRejectionId: pick(row, 'backOfficeDocumentRejectionId', 'BackOfficeDocumentRejectionId', 'id'),
    agentCustomerDocumentId: pick(row, 'agentCustomerDocumentId', 'AgentCustomerDocumentId'),
    customerDocumentProofId: pick(row, 'customerDocumentProofId', 'CustomerDocumentProofId'),
    customerDocumentTypeId: pick(row, 'customerDocumentTypeId', 'CustomerDocumentTypeId'),
    kycDocumentId: pick(row, 'kycDocumentId', 'KYCDocumentId', 'KycDocumentId'),
    documentTypeId: pick(row, 'documentTypeId', 'DocumentTypeId'),
    agentCustomerId: pick(row, 'agentCustomerId', 'AgentCustomerId'),
    applicationProductDetailsId: pick(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId'),
    guarantorId: hasValue(guarantorId) ? guarantorId : null,
    ownerType,
    rmId: pick(row, 'rmId', 'RMId', 'RmId'),
    backOfficeId: pick(row, 'backOfficeId', 'BackOfficeId'),
    applicantSequence: ownerType === DOCUMENT_OWNER_TYPE.GUARANTOR
      ? null
      : hasValue(sequence) && Number.isInteger(Number(sequence)) ? Number(sequence) : null,
    rejectedDocumentType: pick(row, 'rejectedDocumentType', 'RejectedDocumentType') || '',
    originalDocumentPath: pick(row, 'originalDocumentPath', 'OriginalDocumentPath') || '',
    currentDocumentPath: pick(row, 'currentDocumentPath', 'CurrentDocumentPath') || '',
    rejectionRemarks: pick(row, 'rejectionRemarks', 'RejectionRemarks') || '',
    status: pick(row, 'status', 'Status') || '',
    rejectedAt: pick(row, 'rejectedAt', 'RejectedAt', 'createdAt', 'CreatedAt'),
    resubmittedAt: pick(row, 'resubmittedAt', 'ResubmittedAt'),
    verifiedAt: pick(row, 'verifiedAt', 'VerifiedAt'),
    isActive: isActiveFlag(row),
  };
}

/** True when a rejection belongs to the new customer document flow (not the old KYC flow). */
export function isCustomerFlowRejection(rejection) {
  const r = rejection?.raw ? rejection : normalizeRejection(rejection);
  return hasValue(r.agentCustomerDocumentId) || hasValue(r.customerDocumentTypeId) || hasValue(r.customerDocumentProofId);
}

export function applicantLabel(sequence) {
  const seq = Number(sequence) || 0;
  return seq === 0 ? 'Applicant' : `Co-Applicant ${seq}`;
}

export function sortByLatest(a, b) {
  const diff = toTime(b.createdAt) - toTime(a.createdAt);
  if (diff !== 0) return diff;
  const idA = Number(a.agentCustomerDocumentId ?? a.customerDocumentProofId ?? 0);
  const idB = Number(b.agentCustomerDocumentId ?? b.customerDocumentProofId ?? 0);
  return idB - idA;
}

export function sortRejectionsByLatest(a, b) {
  const diff = toTime(b.rejectedAt) - toTime(a.rejectedAt);
  if (diff !== 0) return diff;
  return Number(b.backOfficeDocumentRejectionId || 0) - Number(a.backOfficeDocumentRejectionId || 0);
}

/* ==========================================
   CUSTOMER DOCUMENT TYPE MASTER
========================================== */

export const getCustomerDocumentTypes = async () => {
  const response = await axiosInstance.get('/CustomerDocumentTypeMaster');
  return toList(response.data);
};

export const getCustomerDocumentTypeById = async (id) => {
  const response = await axiosInstance.get(`/CustomerDocumentTypeMaster/${encodeURIComponent(id)}`);
  return response.data?.data || response.data;
};

export const createCustomerDocumentType = async (payload) => {
  const response = await axiosInstance.post('/CustomerDocumentTypeMaster', payload);
  return response.data;
};

export const updateCustomerDocumentType = async (id, payload) => {
  const response = await axiosInstance.put(`/CustomerDocumentTypeMaster/${encodeURIComponent(id)}`, payload);
  return response.data;
};

export const deleteCustomerDocumentType = async (id) => {
  const response = await axiosInstance.delete(`/CustomerDocumentTypeMaster/${encodeURIComponent(id)}`);
  return response.data;
};

/* ==========================================
   EMPLOYMENT TYPE -> CUSTOMER DOCUMENT CATEGORIES
========================================== */

export const getEmploymentMappingsByEmploymentType = async (employmentTypeId) => {
  const response = await axiosInstance.get(
    `/EmploymentTypeDocumentMapping/byemploymenttype/${encodeURIComponent(employmentTypeId)}`
  );
  return toList(response.data);
};

/**
 * Resolves the active customer document categories required for an employment type.
 * Only mappings that carry a CustomerDocumentTypeId belong to the new flow; mappings that
 * only carry the legacy DocumentTypeId are left to the old document flow.
 *
 * @param {Array} categories - normalized CustomerDocumentTypeMaster rows
 */
export function resolveMappedCategories(mappings, categories) {
  const byId = new Map(categories.map((c) => [String(c.customerDocumentTypeId), c]));
  const seen = new Set();
  const result = [];
  mappings.map(normalizeEmploymentMapping).forEach((mapping) => {
    if (!mapping.isActive || !hasValue(mapping.customerDocumentTypeId)) return;
    const key = String(mapping.customerDocumentTypeId);
    const category = byId.get(key);
    if (!category || !category.isActive || seen.has(key)) return;
    seen.add(key);
    result.push({
      ...category,
      employmentTypeDocumentMappingId: mapping.employmentTypeDocumentMappingId,
      employmentTypeId: mapping.employmentTypeId,
      isMandatory: mapping.isMandatory,
    });
  });
  return result;
}

/* ==========================================
   AGENT CUSTOMER DOCUMENT (customer-page documents)
========================================== */

export const getAllAgentCustomerDocuments = async () => {
  const response = await axiosInstance.get('/AgentCustomerDocument');
  return toList(response.data).map(normalizeAgentCustomerDocument);
};

export const getAgentCustomerDocumentById = async (id) => {
  const response = await axiosInstance.get(`/AgentCustomerDocument/${encodeURIComponent(id)}`);
  return normalizeAgentCustomerDocument(response.data?.data || response.data);
};

export const getAgentCustomerDocumentsByCustomer = async (agentCustomerId) => {
  try {
    const response = await axiosInstance.get(
      `/AgentCustomerDocument/bycustomer/${encodeURIComponent(agentCustomerId)}`
    );
    return toList(response.data).map(normalizeAgentCustomerDocument);
  } catch (err) {
    if (err?.response?.status === 404) return [];
    throw err;
  }
};

function positiveId(value) {
  if (!hasValue(value)) return null;
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Application-specific Agent document list: the product's replacements plus the customer's
 * shared, unreplaced documents (applicationProductDetailsId = null). Returns null when either
 * identity is missing, so callers never fall back to the customer-level list.
 */
export function applicationAgentDocumentsPath(agentCustomerId, applicationProductDetailsId) {
  const customerId = positiveId(agentCustomerId);
  const productId = positiveId(applicationProductDetailsId);
  if (!customerId || !productId) return null;
  return `/AgentCustomerDocument/bycustomer/${customerId}?applicationProductDetailsId=${productId}`;
}

export class AgentDocumentResponseError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AgentDocumentResponseError';
    this.malformedResponse = true;
  }
}

// Value of the first key the row actually carries. An explicit null is returned as null;
// `??` cannot be used here because it would skip the null and read the absent alias.
function ownValue(row, ...keys) {
  const key = keys.find((candidate) => Object.prototype.hasOwnProperty.call(row, candidate));
  return key === undefined ? undefined : row[key];
}

/**
 * Reads the product-specific Agent document list. Every row must name the customer and carry an
 * applicationProductDetailsId field: an explicit null marks a shared, unreplaced document, while a
 * missing field, another customer or another product makes the whole response unusable. Throws
 * AgentDocumentResponseError instead of returning a partial or empty list.
 */
export function readApplicationAgentDocuments(body, agentCustomerId, applicationProductDetailsId) {
  const customerId = positiveId(agentCustomerId);
  const productId = positiveId(applicationProductDetailsId);
  if (!customerId || !productId) {
    throw new AgentDocumentResponseError('A valid customer and application product are required to read application documents.');
  }
  let rows = null;
  if (Array.isArray(body)) rows = body;
  else if (body && typeof body === 'object') {
    rows = [body.data, body.value, body.items, body.result].find(Array.isArray) || null;
  }
  if (!rows) {
    throw new AgentDocumentResponseError('The document service returned an unreadable document list.');
  }
  const malformed = rows.filter((row) => {
    if (!row || typeof row !== 'object') return true;
    if (!positiveId(pick(row, 'agentCustomerDocumentId', 'AgentCustomerDocumentId'))) return true;
    if (positiveId(pick(row, 'agentCustomerId', 'AgentCustomerId')) !== customerId) return true;
    if (!ownField(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId')) return true;
    const product = ownValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    return product !== null && positiveId(product) !== productId;
  });
  if (malformed.length > 0) {
    throw new AgentDocumentResponseError(
      `The document service returned ${malformed.length} document record(s) that cannot be matched to this application. ` +
      'Documents were not loaded to avoid showing another application\'s files.'
    );
  }
  return rows;
}

export const getApplicationAgentCustomerDocuments = async (agentCustomerId, applicationProductDetailsId) => {
  const path = applicationAgentDocumentsPath(agentCustomerId, applicationProductDetailsId);
  if (!path) throw new Error('A valid customer and application product are required to load application documents.');
  const response = await axiosInstance.get(path);
  return readApplicationAgentDocuments(response.data, agentCustomerId, applicationProductDetailsId)
    .map(normalizeAgentCustomerDocument);
};

const CATEGORY_PATTERNS = [
  ['PROFILE', /profile|photo/],
  ['AADHAAR', /aadha?a?r/],
  ['PAN', /\bpan\b|pan[\s_-]*card/],
  ['SALARY_SLIP', /salary|pay[\s_-]*slip|income/],
  ['BANK_STATEMENT', /bank/],
];

/** Document category of an Agent row from its type name/code; ARCHIVE for type-less ZIP files. */
export function agentDocumentCategory(doc) {
  const text = [
    pick(doc, 'customerDocumentTypeName', 'CustomerDocumentTypeName'),
    pick(doc, 'customerDocumentTypeCode', 'CustomerDocumentTypeCode'),
    pick(doc, 'documentTypeName', 'DocumentTypeName'),
    pick(doc, 'documentTypeCode', 'DocumentTypeCode'),
  ].filter(hasValue).join(' ').toLowerCase();
  const match = CATEGORY_PATTERNS.find(([, pattern]) => pattern.test(text));
  if (match) return match[0];
  return /\.(zip|rar|7z)$/i.test(String(pick(doc, 'fileName', 'FileName', 'filePath', 'FilePath') || ''))
    ? 'ARCHIVE'
    : null;
}

/**
 * Categories already stored on the application's ApplicationKYCDocuments rows for one applicant.
 * Identity paths come from the applicant's KYC row; Salary Slip / Bank Statement come from the
 * applicant-document rows whose DocumentTypeId matches the master IDs supplied by the caller.
 */
export function kycCoveredCategories(kycRows, {
  applicationProductDetailsId,
  applicantSequence = 0,
  salarySlipTypeId = null,
  bankStatementTypeId = null,
} = {}) {
  const covered = new Set();
  const productId = positiveId(applicationProductDetailsId);
  if (!productId || !Array.isArray(kycRows)) return covered;
  kycRows.forEach((row) => {
    if (!row || pick(row, 'isActive', 'IsActive') === false) return;
    if (positiveId(pick(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId')) !== productId) return;
    const sequence = pick(row, 'applicantSequence', 'ApplicantSequence');
    if (!hasValue(sequence) || Number(sequence) !== Number(applicantSequence)) return;
    if (pick(row, 'profileImagePath', 'ProfileImagePath')) covered.add('PROFILE');
    if (pick(row, 'aadharDocumentPath', 'AadharDocumentPath')) covered.add('AADHAAR');
    if (pick(row, 'panCardPath', 'PanCardPath')) covered.add('PAN');
    const typeId = positiveId(pick(row, 'documentTypeId', 'DocumentTypeId'));
    if (!typeId || !pick(row, 'documentPath', 'DocumentPath')) return;
    if (typeId === positiveId(salarySlipTypeId)) covered.add('SALARY_SLIP');
    else if (typeId === positiveId(bankStatementTypeId)) covered.add('BANK_STATEMENT');
  });
  return covered;
}

/** True when an Agent row is superseded by the application's own KYC document of the same category. */
export function isAgentDocumentSupersededByKyc(doc, coveredCategories) {
  const category = agentDocumentCategory(doc);
  return Boolean(category && coveredCategories?.has?.(category));
}

/**
 * Replaces an Agent document for one application product:
 *   PUT /AgentCustomerDocument/{agentCustomerDocumentId}/upload (file, modifiedBy, applicationProductDetailsId)
 * The server keeps the original for other applications. The returned document must belong to the
 * same customer and product; later replacements must target its ID.
 */
function uncertainReplacement(message, cause) {
  const error = new Error(message);
  error.replacementUncertain = true;
  if (cause) error.cause = cause;
  return error;
}

/**
 * A failed PUT is uncertain when the server may have stored the file anyway (no response,
 * timeout, 5xx) or answered without a verifiable confirmation. Callers must reload the
 * authoritative document list before another attempt and never repeat the PUT automatically.
 */
export function isReplacementOutcomeUncertain(error) {
  if (error?.replacementUncertain) return true;
  const status = error?.response?.status;
  return !status || status >= 500;
}

export const replaceAgentCustomerDocument = async (
  {
    agentCustomerDocumentId,
    agentCustomerId,
    applicationProductDetailsId,
    file,
    modifiedBy,
    customerDocumentTypeId = null,
    rootDocumentId = null,
  },
  { onUploadProgress } = {}
) => {
  const documentId = positiveId(agentCustomerDocumentId);
  const customerId = positiveId(agentCustomerId);
  const productId = positiveId(applicationProductDetailsId);
  const editorId = positiveId(modifiedBy);
  const expectedRoot = positiveId(rootDocumentId);
  if (!documentId || !customerId || !productId || !expectedRoot) {
    throw new Error('The document, its lineage, customer and application product must be identified before changing a document.');
  }
  if (!editorId) throw new Error('No RM context found in session. Please sign in again.');
  if (!file) throw new Error('Please select a document to change.');

  const formData = new FormData();
  formData.append('file', file);
  formData.append('modifiedBy', String(editorId));
  formData.append('applicationProductDetailsId', String(productId));
  const response = await axiosInstance.put(`/AgentCustomerDocument/${documentId}/upload`, formData, {
    onUploadProgress,
    timeout: 120000,
  });

  // Confirmed response: document { agentCustomerDocumentId, agentCustomerId,
  // applicationProductDetailsId, originalAgentCustomerDocumentId, fileName, filePath, isActive,
  // createdAt }, replacedDocumentId, originalRetainedForOtherApplications, history.
  // The document type fields are optional in this response and are checked after the reload.
  const body = response.data?.data || response.data || {};
  const rawDocument = pick(body, 'document', 'Document');
  const document = rawDocument ? normalizeAgentCustomerDocument(rawDocument) : null;
  const newId = positiveId(document?.agentCustomerDocumentId);
  const replacedDocumentId = positiveId(pick(body, 'replacedDocumentId', 'ReplacedDocumentId'));
  const expectedType = positiveId(customerDocumentTypeId);
  const returnedType = positiveId(document?.customerDocumentTypeId);
  if (!document
    || !newId
    || newId === documentId
    || pick(rawDocument, 'isActive', 'IsActive') !== true
    || positiveId(document.agentCustomerId) !== customerId
    || positiveId(document.applicationProductDetailsId) !== productId
    || positiveId(document.originalAgentCustomerDocumentId) !== expectedRoot
    || replacedDocumentId !== documentId
    || (expectedType && returnedType && expectedType !== returnedType)) {
    throw uncertainReplacement(
      'The server response did not confirm this document change for the selected document and application. ' +
      'The documents have been reloaded; review them before trying again.'
    );
  }

  // The authoritative product list must now show the new row as the unique current version.
  let confirmed = null;
  try {
    const documents = await getApplicationAgentCustomerDocuments(customerId, productId);
    const current = findCurrentAgentDocument(documents, newId, {
      rootDocumentId: expectedRoot,
      applicationProductDetailsId: productId,
    });
    if (current && positiveId(current.agentCustomerDocumentId) === newId) confirmed = current;
  } catch (reloadError) {
    throw uncertainReplacement(
      'The document change was sent, but the document list could not be reloaded to confirm it. ' +
      'Review the documents before trying again.',
      reloadError
    );
  }
  const listedType = positiveId(confirmed?.customerDocumentTypeId);
  if (!confirmed || (expectedType && listedType && expectedType !== listedType)) {
    throw uncertainReplacement(
      'The document change was sent, but the reloaded document list did not confirm it as the current document. ' +
      'Review the documents before trying again.'
    );
  }
  invalidateApplicationDocumentHistory(productId);
  return {
    document: confirmed,
    replacedDocumentId,
    originalRetainedForOtherApplications:
      pick(body, 'originalRetainedForOtherApplications', 'OriginalRetainedForOtherApplications') === true,
    history: pick(body, 'history', 'History') ?? null,
  };
};

export const downloadAgentCustomerDocument = async (id) => {
  const response = await axiosInstance.get(`/AgentCustomerDocument/download/${encodeURIComponent(id)}`, {
    responseType: 'blob',
  });
  return { blob: response.data, contentType: response.headers?.['content-type'] || '' };
};

/**
 * Uploads a customer-page document. Every call stores a new physical file and a new
 * AgentCustomerDocument row, so replacements never overwrite earlier files.
 */
export const uploadAgentCustomerDocument = async (
  { file, agentCustomerId, customerDocumentTypeId, createdBy },
  { onUploadProgress } = {}
) => {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('agentCustomerId', String(agentCustomerId));
  formData.append('customerDocumentTypeId', String(customerDocumentTypeId));
  if (hasValue(createdBy)) formData.append('createdBy', String(createdBy));
  const response = await axiosInstance.post('/AgentCustomerDocument/upload', formData, {
    onUploadProgress,
    timeout: 120000,
  });
  return normalizeAgentCustomerDocument(response.data?.data || response.data);
};

/** Metadata-only update; the stored file is never changed by this call. */
export const updateAgentCustomerDocument = async (id, document, modifiedBy) => {
  const payload = {
    agentCustomerDocumentId: Number(id),
    agentCustomerId: Number(document.agentCustomerId),
    customerDocumentTypeId: hasValue(document.customerDocumentTypeId) ? Number(document.customerDocumentTypeId) : null,
    fileName: document.fileName,
    filePath: document.filePath,
    isActive: document.isActive !== false,
    modifiedBy: hasValue(modifiedBy) ? Number(modifiedBy) : null,
  };
  if (hasValue(document.documentTypeId)) payload.documentTypeId = Number(document.documentTypeId);
  const response = await axiosInstance.put(`/AgentCustomerDocument/${encodeURIComponent(id)}`, payload);
  return response.data;
};

export const deactivateAgentCustomerDocument = async (id, document, modifiedBy) =>
  updateAgentCustomerDocument(id, { ...document, isActive: false }, modifiedBy);

export const deleteAgentCustomerDocument = async (id) => {
  const response = await axiosInstance.delete(`/AgentCustomerDocument/${encodeURIComponent(id)}`);
  return response.data;
};

/* ==========================================
   CUSTOMER DOCUMENT PROOF (additional applicant + co-applicant proofs)
========================================== */

export const getCustomerDocumentProofs = async (filters = {}) => {
  const params = Object.fromEntries(Object.entries(filters).filter(([, v]) => hasValue(v)));
  try {
    const response = await axiosInstance.get('/customerdocumentproof', { params });
    return toList(response.data).map(normalizeCustomerDocumentProof);
  } catch (err) {
    if (err?.response?.status === 404) return [];
    throw err;
  }
};

export const getCustomerDocumentProofById = async (id) => {
  const response = await axiosInstance.get(`/customerdocumentproof/${encodeURIComponent(id)}`);
  return normalizeCustomerDocumentProof(response.data?.data || response.data);
};

export const downloadCustomerDocumentProof = async (id) => {
  const response = await axiosInstance.get(`/customerdocumentproof/${encodeURIComponent(id)}/download`, {
    responseType: 'blob',
  });
  return { blob: response.data, contentType: response.headers?.['content-type'] || '' };
};

/** Back Office marks one customer proof as verified (or resets it with isVerified: false). */
export const verifyCustomerDocumentProof = async (id, { backOfficeId, isVerified, remarks = '' }) => {
  const response = await axiosInstance.put(`/customerdocumentproof/${encodeURIComponent(id)}/verify`, {
    backOfficeId: Number(backOfficeId),
    isVerified: Boolean(isVerified),
    remarks: String(remarks || '').trim(),
  });
  return normalizeCustomerDocumentProof(response.data?.data || response.data);
};

function proofFormData(proof, file) {
  const formData = new FormData();
  formData.append('AgentCustomerId', String(proof.agentCustomerId));
  if (hasValue(proof.applicationProductDetailsId)) {
    formData.append('ApplicationProductDetailsId', String(proof.applicationProductDetailsId));
  }
  formData.append('ApplicantSequence', String(proof.applicantSequence ?? 0));
  if (hasValue(proof.verificationTypeCode)) formData.append('VerificationTypeCode', proof.verificationTypeCode);
  formData.append('DocumentTypeId', String(proof.documentTypeId));
  formData.append('ProofId', String(proof.proofId));
  formData.append('File', file);
  return formData;
}

/**
 * Stores a corrected proof as a new CustomerDocumentProof record. When the server rejects a
 * duplicate, the active records for the same applicant/proof are soft-deleted (IsActive = false)
 * first, so their files and history stay on the server. PUT is avoided because it replaces the
 * stored file.
 */
export const uploadCorrectedCustomerDocumentProof = async (previousProof, file, { onUploadProgress } = {}) => {
  const post = () => axiosInstance.post('/customerdocumentproof', proofFormData(previousProof, file), {
    onUploadProgress,
    timeout: 120000,
  });
  try {
    const response = await post();
    const saved = normalizeCustomerDocumentProof(response.data?.data || response.data);
    invalidateApplicationDocumentHistory(previousProof.applicationProductDetailsId, previousProof.applicantSequence);
    return saved;
  } catch (err) {
    if (err?.response?.status !== 409) throw err;
    const duplicates = (await getCustomerDocumentProofs({
      agentCustomerId: previousProof.agentCustomerId,
      applicationProductDetailsId: previousProof.applicationProductDetailsId,
      applicantSequence: previousProof.applicantSequence,
    })).filter((p) => p.isActive
      && sameId(p.documentTypeId, previousProof.documentTypeId)
      && sameId(p.proofId, previousProof.proofId)
      && String(p.verificationTypeCode || '').toUpperCase() === String(previousProof.verificationTypeCode || '').toUpperCase());
    if (duplicates.length === 0) throw err;
    for (const duplicate of duplicates) {
      await axiosInstance.delete(`/customerdocumentproof/${encodeURIComponent(duplicate.customerDocumentProofId)}`);
    }
    const response = await post();
    const saved = normalizeCustomerDocumentProof(response.data?.data || response.data);
    invalidateApplicationDocumentHistory(previousProof.applicationProductDetailsId, previousProof.applicantSequence);
    return saved;
  }
};

/**
 * The selected product's current document in a lineage. Every replacement records the ROOT
 * document in originalAgentCustomerDocumentId (never the immediate predecessor), so:
 *   - a product-specific active row whose root is the lineage root is the current version, and
 *     it must be unique;
 *   - otherwise the shared root itself (applicationProductDetailsId = null) is current, but only
 *     when the target is that root.
 * `rootDocumentId` is the target's root when the target is no longer listed (for example an
 * inactive earlier replacement). Timestamps are never used. Rows must be normalized.
 */
export function findCurrentAgentDocument(documents, targetDocumentId, {
  rootDocumentId = null,
  applicationProductDetailsId = null,
} = {}) {
  const id = positiveId(targetDocumentId);
  if (!id || !Array.isArray(documents)) return null;
  const productId = positiveId(applicationProductDetailsId);
  const active = documents.filter((d) => d && d.isActive !== false);
  const direct = active.find((d) => positiveId(d.agentCustomerDocumentId) === id) || null;
  const root = positiveId(rootDocumentId) || positiveId(direct?.originalAgentCustomerDocumentId) || id;

  const replacements = active.filter((d) => positiveId(d.originalAgentCustomerDocumentId) === root
    && hasValue(d.applicationProductDetailsId)
    && (!productId || positiveId(d.applicationProductDetailsId) === productId));
  if (replacements.length > 1) return null;
  if (replacements.length === 1) return replacements[0];

  if (id !== root) return null;
  const shared = active.filter((d) => positiveId(d.agentCustomerDocumentId) === root
    && !hasValue(d.applicationProductDetailsId));
  return shared.length === 1 ? shared[0] : null;
}

/**
 * Reloads the selected product's authoritative list and resolves the current document for a
 * target. When the target is not listed, its root is read from GET /AgentCustomerDocument/{id};
 * that record must belong to the same customer. Returns { documents, current, rootDocumentId }.
 */
export const resolveCurrentAgentDocument = async ({
  agentCustomerId,
  applicationProductDetailsId,
  targetDocumentId,
}) => {
  const customerId = positiveId(agentCustomerId);
  const targetId = positiveId(targetDocumentId);
  if (!customerId || !targetId) throw new Error('The document and customer must be identified.');
  const documents = await getApplicationAgentCustomerDocuments(customerId, applicationProductDetailsId);
  const listed = documents.find((d) => d.isActive !== false && positiveId(d.agentCustomerDocumentId) === targetId);
  let rootDocumentId = listed ? (positiveId(listed.originalAgentCustomerDocumentId) || targetId) : null;
  if (!listed) {
    const target = await getAgentCustomerDocumentById(targetId);
    if (positiveId(target?.agentCustomerId) !== customerId) {
      throw new Error('The rejected document does not belong to this customer.');
    }
    rootDocumentId = positiveId(target.originalAgentCustomerDocumentId) || targetId;
  }
  const current = findCurrentAgentDocument(documents, targetId, { rootDocumentId, applicationProductDetailsId });
  return { documents, current, rootDocumentId };
};

/** 409 from the replacement PUT that is not APPLICATION_LOCKED: the target is no longer current. */
export function isStaleAgentDocumentConflict(error, lockedCode) {
  return error?.response?.status === 409 && error?.response?.data?.code !== lockedCode;
}

/**
 * Uploads the RM's corrected file for a proof rejection as a new CustomerDocumentProof record.
 * The rejected file is never overwritten, so OriginalDocumentPath and history stay valid.
 * Customer-page (AgentCustomerDocument) rejections are replaced per application through
 * replaceAgentCustomerDocument, never by uploading a new customer-level document.
 */
export const uploadCorrectionForRejection = async (rejectionRow, file, { agentCustomerId } = {}) => {
  const rejection = rejectionRow?.raw ? rejectionRow : normalizeRejection(rejectionRow);
  const customerId = rejection.agentCustomerId ?? agentCustomerId;

  if (hasValue(rejection.customerDocumentProofId)) {
    let proof = null;
    try {
      proof = await getCustomerDocumentProofById(rejection.customerDocumentProofId);
    } catch (err) {
      if (err?.response?.status !== 404) throw err;
    }
    if (!proof) {
      // The rejected record was already superseded by an earlier correction attempt.
      const candidates = (await getCustomerDocumentProofs({
        agentCustomerId: customerId,
        applicationProductDetailsId: rejection.applicationProductDetailsId,
        applicantSequence: rejection.applicantSequence,
        documentTypeId: rejection.documentTypeId,
      })).filter((p) => p.isActive).sort(sortByLatest);
      proof = candidates[0] || null;
    }
    if (!proof) throw new Error('The rejected proof document could not be found. Please contact Back Office.');
    return uploadCorrectedCustomerDocumentProof({
      ...proof,
      agentCustomerId: proof.agentCustomerId ?? customerId,
      applicationProductDetailsId: proof.applicationProductDetailsId ?? rejection.applicationProductDetailsId,
      applicantSequence: proof.applicantSequence ?? rejection.applicantSequence,
    }, file);
  }

  throw new Error('Customer documents must be changed for the specific application. Please reopen the returned application and try again.');
};

/** Proof categories (DocumentTypeMaster) used to label CustomerDocumentProof rows. */
export const getProofCategories = async () => {
  const response = await axiosInstance.get('/DocumentTypeMaster');
  return toList(response.data).map((row) => ({
    documentTypeId: pick(row, 'documentTypeId', 'DocumentTypeId'),
    documentTypeName: pick(row, 'documentTypeName', 'DocumentTypeName', 'documentTypeCode', 'DocumentTypeCode') || '',
  }));
};

/**
 * GET /ApplicationKYCDocuments/applicant-document answers a missing tuple with
 * 404 { message: "No active document was found for the supplied application, applicant sequence,
 * and document type." }. Only that response means absence; any other 404 (for example a missing
 * route) is a retrieval failure.
 */
export function isApplicantDocumentAbsence(status, body) {
  if (Number(status) !== 404 || !body || typeof body !== 'object') return false;
  const message = String(pick(body, 'message', 'Message') || '').toLowerCase();
  return message.includes('no active document was found');
}

/** ApplicationKYCDocuments rows of one application product (identity rows and applicant-document tuples). */
export const getApplicationKycRows = async (applicationProductDetailsId) => {
  const productId = positiveId(applicationProductDetailsId);
  if (!productId) throw new Error('A valid application product is required to load KYC documents.');
  const response = await axiosInstance.get(`/ApplicationKYCDocuments/by-application/${productId}`);
  const body = response.data;
  const rows = Array.isArray(body)
    ? body
    : [body?.data, body?.value, body?.items, body?.result].find(Array.isArray);
  if (!rows) throw new Error('The KYC document service returned an unreadable list.');
  return rows;
};

/** Proof names (ProofMaster) used to label CustomerDocumentProof rows. */
export const getProofs = async () => {
  const response = await axiosInstance.get('/proofmaster');
  return toList(response.data).map((row) => ({
    proofId: pick(row, 'proofId', 'ProofId'),
    proofName: pick(row, 'proofName', 'ProofName', 'proofCode', 'ProofCode') || '',
    documentTypeId: pick(row, 'documentTypeId', 'DocumentTypeId'),
  }));
};

/** Downloads a stored file by its server path (used for archived originals on rejections). */
export const downloadDocumentByPath = async (path) => {
  let serverPath = String(path || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!serverPath.startsWith('UploadedFiles/')) serverPath = `UploadedFiles/${serverPath}`;
  const response = await axiosInstance.get('/ApplicationKYCDocuments/download', {
    params: { path: serverPath },
    responseType: 'blob',
  });
  return { blob: response.data, contentType: response.headers?.['content-type'] || '' };
};

/* ==========================================
   BACK OFFICE DOCUMENT REJECTION
========================================== */

export const getRejectionsByApplication = async (applicationProductDetailsId) => {
  try {
    const response = await axiosInstance.get(
      `/BackOfficeDocumentRejection/application/${encodeURIComponent(applicationProductDetailsId)}`
    );
    return toList(response.data).map(normalizeRejection);
  } catch (err) {
    if (err?.response?.status === 404) return [];
    throw err;
  }
};

export const getReturnedRejectionsForRm = async (rmId) => {
  const response = await axiosInstance.get(`/BackOfficeDocumentRejection/rm/${encodeURIComponent(rmId)}/returned`);
  return toList(response.data).map(normalizeRejection);
};

/** Rejects a customer-page document (AgentCustomerDocument). */
export const rejectCustomerPageDocument = async ({
  document,
  rmId,
  applicationProductDetailsId,
  backOfficeId,
  rejectionRemarks,
}) => {
  const payload = {
    agentCustomerDocumentId: Number(document.agentCustomerDocumentId),
    customerDocumentTypeId: Number(document.customerDocumentTypeId),
    agentCustomerId: Number(document.agentCustomerId),
    rmId: Number(rmId),
    applicationProductDetailsId: Number(applicationProductDetailsId),
    applicantSequence: 0,
    rejectionRemarks: rejectionRemarks.trim(),
    backOfficeId: Number(backOfficeId),
    createdBy: Number(backOfficeId),
  };
  const response = await axiosInstance.post('/BackOfficeDocumentRejection', payload);
  return normalizeRejection(response.data?.data || response.data);
};

/** Rejects an RM-uploaded proof (CustomerDocumentProof) for the applicant or a co-applicant. */
export const rejectCustomerDocumentProof = async ({
  proof,
  agentCustomerId,
  rmId,
  applicationProductDetailsId,
  backOfficeId,
  rejectionRemarks,
  rejectedDocumentType,
}) => {
  const payload = {
    customerDocumentProofId: Number(proof.customerDocumentProofId),
    documentTypeId: hasValue(proof.documentTypeId) ? Number(proof.documentTypeId) : null,
    agentCustomerId: Number(agentCustomerId ?? proof.agentCustomerId),
    rmId: Number(rmId),
    applicationProductDetailsId: Number(applicationProductDetailsId),
    applicantSequence: Number(proof.applicantSequence) || 0,
    rejectedDocumentType: rejectedDocumentType ? String(rejectedDocumentType).slice(0, 50) : undefined,
    rejectionRemarks: rejectionRemarks.trim(),
    backOfficeId: Number(backOfficeId),
    createdBy: Number(backOfficeId),
  };
  const response = await axiosInstance.post('/BackOfficeDocumentRejection', payload);
  return normalizeRejection(response.data?.data || response.data);
};

/** RM resubmits a rejection after the corrected file was uploaded as a new document. */
export const resubmitRejection = async (id, rmId) => {
  const response = await axiosInstance.put(
    `/BackOfficeDocumentRejection/${encodeURIComponent(id)}/resubmit`,
    { rmId: Number(rmId) }
  );
  return normalizeRejection(response.data?.data || response.data);
};

/** Back Office accepts a resubmitted document and closes the rejection cycle. */
export const verifyRejection = async (id, backOfficeId) => {
  const response = await axiosInstance.put(
    `/BackOfficeDocumentRejection/${encodeURIComponent(id)}/verify`,
    { backOfficeId: Number(backOfficeId) }
  );
  return normalizeRejection(response.data?.data || response.data);
};

/* ==========================================
   COMBINED DOCUMENT SET (Back Office)
========================================== */

/**
 * Loads every applicant and co-applicant document for one application product from both sources:
 *   GET /AgentCustomerDocument/bycustomer/{agentCustomerId}?applicationProductDetailsId={id}
 *   GET /customerdocumentproof
 * Records stay in their original tables; they are only merged for display.
 */
export const loadCombinedCustomerDocuments = async ({ agentCustomerId, applicationProductDetailsId }) => {
  const [customerPage, proofs] = await Promise.allSettled([
    getApplicationAgentCustomerDocuments(agentCustomerId, applicationProductDetailsId),
    getCustomerDocumentProofs({ agentCustomerId }),
  ]);

  const errors = [];
  if (customerPage.status === 'rejected') errors.push({ source: DOCUMENT_SOURCE.CUSTOMER_PAGE, error: customerPage.reason });
  if (proofs.status === 'rejected') errors.push({ source: DOCUMENT_SOURCE.PROOF, error: proofs.reason });

  const customerPageDocs = customerPage.value || [];
  const proofDocs = (proofs.value || [])
    .filter((p) => p.isActive)
    .filter((p) => isApplicantOrCoApplicantDocument(p))
    .filter((p) => !hasValue(p.agentCustomerId) || sameId(p.agentCustomerId, agentCustomerId))
    .filter((p) => !hasValue(applicationProductDetailsId)
      || (hasValue(p.applicationProductDetailsId)
        && sameId(p.applicationProductDetailsId, applicationProductDetailsId)));

  return { customerPageDocs, proofDocs, errors };
};
