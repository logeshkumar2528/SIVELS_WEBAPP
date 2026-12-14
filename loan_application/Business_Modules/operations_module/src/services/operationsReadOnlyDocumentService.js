import axiosInstance from '../../../../Core/src/api/axiosInstance';
import { apiFetch } from '../../../../Core/src/api/apiFetch';
import {
  downloadAgentCustomerDocument,
  downloadCustomerDocumentProof,
  downloadDocumentByPath,
  getProofCategories,
  getProofs,
  loadCombinedCustomerDocuments,
} from '../../../../Core/src/services/customerDocumentService';
import backOfficeService from '../../../back_office/src/back-office/api/backOfficeService';
import operationsApplicationService from './operationsApplicationService';

const APPLICATION_KYC_ENDPOINT = (applicationProductDetailsId) =>
  `/ApplicationKYCDocuments/by-application/${encodeURIComponent(applicationProductDetailsId)}`;

const CONFIRMED_VERIFICATION_TYPES = Object.freeze({
  LEGAL_OPINION: 'Legal Opinion Report',
  TECHNICAL_VALUATION: 'Technical Valuation Report',
  CIBIL_REPORT: 'CIBIL Report',
});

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
  if (existingProductDetailsId !== null) {
    return { agentCustomerId, applicationProductDetailsId: existingProductDetailsId };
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

function normalizeFieldVerificationDocuments(response, applicationProductDetailsId) {
  return toList(response).flatMap((record) => {
    const verificationType = String(readValue(
      record,
      'fieldVerificationTypeName',
      'FieldVerificationTypeName',
      'fieldVerificationTypeCode',
      'FieldVerificationTypeCode'
    ) || 'Field Verification');
    const remarks = readValue(record, 'remarks', 'Remarks') || '';
    const images = toList(readValue(record, 'images', 'Images', 'fieldVerificationImages', 'FieldVerificationImages'));

    return images.map((image) => {
      const imageId = readValue(image, 'fieldVerificationImageId', 'FieldVerificationImageId', 'id', 'Id');
      const imageType = readValue(image, 'imageType', 'ImageType') || 'Other';
      const address = readValue(image, 'stampAddress', 'StampAddress') || '';
      const latitude = readValue(image, 'stampLatitude', 'StampLatitude');
      const longitude = readValue(image, 'stampLongitude', 'StampLongitude');
      const capturedOn = readValue(image, 'stampDateTimeText', 'StampDateTimeText', 'stampCapturedOn', 'StampCapturedOn');
      const fileName = readValue(image, 'originalFileName', 'OriginalFileName', 'fileName', 'FileName')
        || `${verificationType.toLowerCase().replace(/\s+/g, '-')}-${imageType.toLowerCase()}-${imageId || 'image'}.jpg`;

      return {
        source: 'FieldVerification',
        sourceLabel: `Field Verification · ${verificationType}`,
        id: imageId,
        applicationProductDetailsId,
        applicantSequence: 0,
        documentType: verificationType,
        documentName: String(fileName),
        fileName: String(fileName),
        filePath: '',
        contentType: readValue(image, 'contentType', 'ContentType') || 'image/jpeg',
        createdAt: capturedOn,
        remarks,
        imageType,
        stampAddress: address,
        stampLatitude: latitude,
        stampLongitude: longitude,
        stampCapturedOn: capturedOn,
        canView: imageId !== null,
      };
    }).filter((document) => document.id !== null);
  });
}

async function downloadFieldVerificationImage(imageId) {
  const response = await apiFetch(`/field-verification/images/${encodeURIComponent(imageId)}/file`);
  if (!response.ok) throw new Error(`Field Verification image download failed (${response.status})`);
  return {
    blob: await response.blob(),
    contentType: response.headers.get('content-type') || 'image/jpeg',
  };
}

export const operationsReadOnlyDocumentService = {
  async loadAllDocuments(application) {
    const context = await resolveApplicationContext(application);
    const [combinedResult, proofNamesResult, proofCategoriesResult, kycResult] = await Promise.allSettled([
      loadCombinedCustomerDocuments(context),
      getProofs(),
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
      const [applicationDocumentsResult, fieldVerificationResult] = await Promise.allSettled([
        backOfficeService.getApplicationDocuments(context.applicationProductDetailsId),
        backOfficeService.getFieldVerificationByApplication(context.applicationProductDetailsId),
      ]);
      if (applicationDocumentsResult.status === 'rejected') throw applicationDocumentsResult.reason;

      const documents = toList(applicationDocumentsResult.value)
        .filter((row) => CONFIRMED_VERIFICATION_TYPES[String(
          readValue(row, 'documentType', 'DocumentType', 'documentTypeCode', 'DocumentTypeCode') || ''
        ).toUpperCase()])
        .map((row) => normalizeVerificationDocument(row, context.applicationProductDetailsId))
        .filter((document) => document.id !== null);
      const fieldVerificationDocuments = fieldVerificationResult.status === 'fulfilled'
        ? normalizeFieldVerificationDocuments(fieldVerificationResult.value, context.applicationProductDetailsId)
        : [];
      return {
        documents: dedupeDocuments([...documents, ...fieldVerificationDocuments], context.agentCustomerId, context.applicationProductDetailsId),
        applicationProductDetailsId: context.applicationProductDetailsId,
        warning: fieldVerificationResult.status === 'rejected' && fieldVerificationResult.reason?.response?.status !== 404
          ? 'Field Verification documents could not be loaded.'
          : '',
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
    if (document.source === 'FieldVerification') {
      return downloadFieldVerificationImage(document.id);
    }
    return backOfficeService.downloadApplicationDocument(document.id);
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
