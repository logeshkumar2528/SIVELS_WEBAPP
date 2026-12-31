import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import {
  agentDocumentCategory,
  applicationAgentDocumentsPath,
  findCurrentAgentDocument,
  isApplicantOrCoApplicantDocument,
  isGuarantorDocument,
  normalizeAgentCustomerDocument,
  readApplicationAgentDocuments,
  downloadCustomerDocumentProof,
} from '../../../../../Core/src/services/customerDocumentService';
import React, { useRef, useEffect, useState, useMemo } from 'react';
import { useParams, useNavigate, useLocation, useSearchParams } from 'react-router-dom';
import { CheckCircle, AlertCircle } from 'lucide-react';
import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import {
  useApplicationDraftStore,
  invalidateApplicationEditState,
  useApplicationEditState,
  isApplicationEditAllowed,
  getApplicationEditDeniedMessage,
  revalidateApplicationEditState,
} from '../../state/ApplicationDraftContext';
import { ROUTES, buildApplicationRoute } from '../../config/routeConfig';
import { fetchDocumentBlobWithMeta, getApplicantCount } from '../applicationWizard/flowUtils';
import Button from '../../components/Button/Button';
import Modal from '../../components/Modal/Modal';
import ErrorPopup from '../../components/ErrorPopup/ErrorPopup';
import { useLoading } from '../../../../../Core/src/context/LoadingContext';
import { PERMISSIONS_CHANGED_EVENT, usePermissions } from '../../../../../Core/src/auth/permissions';
import { getStoredRoleCode } from '../../../../../Core/src/auth/session';
import { formatDateOfBirth, getIstCalendarDateString } from '../../utils/dateHelper';
import { buildApplicationDisplayId, resolveApplicantName } from '../applicationWizard/flowUtils';
import { isApplicantDocumentTuple } from '../KycDocuments/kycDocumentState';
import { resolveApplicationOwnership } from '../../utils/ownershipHelper';
import { getCurrentRMContext } from '../../utils/rmContext';
import { rmCustomerService } from '../../services/rmCustomerService';
import { getRmApplicationReadiness } from '../../services/rmSubmissionService';
import { fetchRmSharedJson } from '../../services/rmSharedDataService';
import { useOptionalApplicationWizard } from '../../state/ApplicationWizardContext';
import { extractApiErrorMessage, extractApiValidationMessage } from '../../../../../Core/src/utils/apiErrorHandler';
import { extractWorkflowStatus } from '../../../../../Core/src/utils/applicationWorkflowStatus';
import { RM_WORKFLOW_CODES } from '../../utils/rmWorkflowStatus';
import approvalDocumentService from '../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import EsignPanel from '../../../../../Core/src/features/esign/components/EsignPanel';
import fieldVerificationService from '../../services/fieldVerificationService';
import './PdfView.css';
import LogoImage from '../../../../../Core/src/assets/branding/SivelsFinanceLogo.jpg';

const API_BASE = API_BASE_URL;

const readPdfKycField = (row, camel, pascal) => row?.[camel] ?? row?.[pascal];

const readPdfExplicitKycDocumentId = (row) => readPdfKycField(
  row,
  'applicationKYCDocumentId',
  'ApplicationKYCDocumentId',
) ?? readPdfKycField(row, 'kycDocumentId', 'KycDocumentId');

const readPdfKycDocumentId = (row) => readPdfExplicitKycDocumentId(row) ?? readPdfKycField(row, 'id', 'Id');

const readPdfApplicantSequence = (row) => readPdfKycField(row, 'applicantSequence', 'ApplicantSequence');

const readPdfPersonalIdentityId = (row) => (
  readPdfKycField(row, 'personalInformationId', 'PersonalInformationId')
  ?? readPdfKycField(row, 'applicationPersonalInformationId', 'ApplicationPersonalInformationId')
  ?? readPdfKycField(row, 'coApplicantId', 'CoApplicantId')
  ?? readPdfKycField(row, 'applicationCoApplicantId', 'ApplicationCoApplicantId')
);

const getPdfKycPhotoIdentityKey = (row) => {
  const kycId = readPdfKycDocumentId(row);
  if (kycId !== null && kycId !== undefined && String(kycId).trim() !== '') {
    return `kyc:${String(kycId)}`;
  }
  const sequence = readPdfApplicantSequence(row);
  if (sequence !== null && sequence !== undefined && String(sequence).trim() !== '') {
    return `sequence:${String(sequence)}`;
  }
  return null;
};

function isExactPdfKycIdentityRow(row, { customerId, productId, sequence }) {
  if (!row || row.isActive === false || row.IsActive === false) return false;
  if (isApplicantDocumentTuple(row) || isGuarantorDocument(row)) return false;

  const rowProductId = readPdfKycField(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  const rowCustomerId = readPdfKycField(row, 'agentCustomerId', 'AgentCustomerId')
    ?? readPdfKycField(row, 'customerId', 'CustomerId');
  const rowSequence = readPdfKycField(row, 'applicantSequence', 'ApplicantSequence');

  // The selected endpoint is product-scoped. When a DTO includes customer
  // ownership, an explicit mismatch is rejected; an omitted customer field is
  // accepted because the product-scoped response establishes the application.
  if (customerId === '' || customerId === null || customerId === undefined) return false;
  if (productId === '' || productId === null || productId === undefined) return false;
  if (rowCustomerId !== '' && rowCustomerId !== null && rowCustomerId !== undefined
    && String(rowCustomerId) !== String(customerId)) return false;
  if (String(rowProductId) !== String(productId)) return false;
  return rowSequence !== '' && rowSequence !== null && rowSequence !== undefined
    && Number(rowSequence) === Number(sequence);
}

function hasKycCollectionPayload(raw) {
  return Array.isArray(raw)
    || Boolean(raw && ['value', 'data', 'items', 'result'].some((key) => Array.isArray(raw[key])));
}

function isProfileCategoryValue(value) {
  const normalized = String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return normalized === 'PHOTO'
    || normalized === 'PROFILE'
    || normalized === 'PROFILE_IMAGE'
    || normalized.includes('PHOTO')
    || normalized.includes('PROFILE');
}

function isProfileProofName(value) {
  const normalized = String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return normalized === 'PROFILE'
    || normalized === 'PROFILE_PHOTO'
    || normalized === 'PROFILE_IMAGE'
    || normalized === 'PHOTO'
    || normalized === 'PHOTOGRAPH';
}

function isSupportedProfileImageProof(proof) {
  const contentType = String(proof?.contentType || '').toLowerCase().split(';')[0].trim();
  if (contentType.startsWith('image/')) return true;
  const fileName = String(proof?.fileName || '').split('?')[0].toLowerCase();
  return /\.(jpg|jpeg|png|webp|gif)$/.test(fileName);
}

function isAgentProfileDocument(doc, documentTypeMap = {}) {
  if (agentDocumentCategory(doc) === 'PROFILE') return true;

  const documentTypeId = doc?.documentTypeId ?? doc?.DocumentTypeId;
  const master = documentTypeId !== null && documentTypeId !== undefined
    ? (documentTypeMap[documentTypeId] ?? documentTypeMap[String(documentTypeId)])
    : null;
  const values = [
    typeof master === 'string' ? master : null,
    master?.documentTypeCode,
    master?.DocumentTypeCode,
    master?.documentTypeName,
    master?.DocumentTypeName,
    doc?.documentTypeCode,
    doc?.DocumentTypeCode,
    doc?.documentTypeName,
    doc?.DocumentTypeName,
    doc?.customerDocumentTypeCode,
    doc?.CustomerDocumentTypeCode,
    doc?.customerDocumentTypeName,
    doc?.CustomerDocumentTypeName,
  ];
  return values.some(isProfileCategoryValue);
}

function extractArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.value)) return raw.value;
  if (Array.isArray(raw?.data)) return raw.data;
  if (Array.isArray(raw?.items)) return raw.items;
  if (Array.isArray(raw?.result)) return raw.result;
  return [];
}

function positiveReferenceId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Loads the authoritative references for one application product. The shared
 * fetch helper supplies authenticated, session-scoped in-flight deduplication;
 * this normalizer keeps product/customer ownership out of the PDF model.
 */
async function loadPdfReferences(productId, customerId) {
  const selectedProductId = positiveReferenceId(productId);
  const selectedCustomerId = positiveReferenceId(customerId);
  if (!selectedProductId) throw new Error('A valid application product is required to load Reference Details.');

  const result = await fetchRmSharedJson(
    `/ApplicationReferenceDetails/by-application-product/${encodeURIComponent(selectedProductId)}`,
  );
  if (!result.ok) {
    throw new Error(result.status === 404
      ? 'The application product for these references was not found.'
      : 'Saved references could not be loaded.');
  }
  if (!Array.isArray(result.data)) {
    throw new Error('Saved references could not be read from the server response.');
  }

  const references = result.data.map((row) => {
    if (!row || typeof row !== 'object') {
      throw new Error('A saved reference response was invalid.');
    }
    const referenceId = positiveReferenceId(
      row.applicationReferenceDetailsId ?? row.ApplicationReferenceDetailsId,
    );
    const rowProductId = positiveReferenceId(
      row.applicationProductDetailsId ?? row.ApplicationProductDetailsId,
    );
    const rowCustomerId = positiveReferenceId(
      row.agentCustomerId
        ?? row.AgentCustomerId
        ?? row.customerId
        ?? row.CustomerId,
    );
    if (!referenceId || rowProductId !== selectedProductId
      || (rowCustomerId !== null && selectedCustomerId !== null && rowCustomerId !== selectedCustomerId)) {
      throw new Error('A saved reference does not belong to the selected application.');
    }
    return {
      applicationReferenceDetailsId: referenceId,
      fullName: row.fullName ?? row.FullName ?? '',
      relationship: row.relationshipId ?? row.RelationshipId ?? row.relationship ?? row.Relationship ?? '',
      relationshipName: row.relationshipName ?? row.RelationshipName ?? '',
      mobileNo: row.mobileNumber ?? row.MobileNumber ?? row.mobileNo ?? row.MobileNo ?? '',
      address: row.address ?? row.Address ?? '',
    };
  });

  const ids = new Set(references.map((reference) => reference.applicationReferenceDetailsId));
  if (ids.size !== references.length || references.length > 2) {
    throw new Error('The saved references for this application product could not be matched safely.');
  }
  return references.sort((a, b) => a.applicationReferenceDetailsId - b.applicationReferenceDetailsId);
}

async function loadPdfWorkflowHistory(customerId) {
  const result = await fetchRmSharedJson(
    `/ApplicationWorkflow/${encodeURIComponent(customerId)}/history`,
  );
  if (!result.ok) {
    throw new Error(result.status === 404
      ? 'Workflow history was not found for this application.'
      : 'Workflow history could not be loaded.');
  }
  const payload = result.data;
  const history = Array.isArray(payload)
    ? payload
    : (Array.isArray(payload?.value)
      ? payload.value
      : (Array.isArray(payload?.data)
        ? payload.data
        : (Array.isArray(payload?.items) ? payload.items : null)));
  if (!history) {
    throw new Error('Workflow history could not be read from the server response.');
  }
  return history;
}

function resolveEarliestSubmittedToRmDate(history) {
  if (!Array.isArray(history)) return null;
  const candidates = history
    .filter((item) => {
      const actionType = String(item?.actionType ?? item?.ActionType ?? '')
        .replace(/[\s_-]+/g, '')
        .toLowerCase();
      return actionType === 'submittedtorm';
    })
    .map((item) => {
      const rawDate = item?.createdAt ?? item?.CreatedAt;
      const timestamp = rawDate ? new Date(rawDate).getTime() : NaN;
      return Number.isFinite(timestamp) ? { rawDate, timestamp } : null;
    })
    .filter(Boolean)
    .sort((a, b) => a.timestamp - b.timestamp);

  return candidates.length > 0
    ? getIstCalendarDateString(candidates[0].rawDate)
    : null;
}

function normalizeFieldVerificationRecords(payload, selectedProductId) {
  const payloadValue = payload?.data ?? payload?.value ?? payload?.result ?? payload;
  const records = Array.isArray(payloadValue)
    ? payloadValue
    : (Array.isArray(payloadValue?.items)
      ? payloadValue.items
      : (Array.isArray(payloadValue?.verifications) ? payloadValue.verifications : null));

  if (!records) {
    if (!payloadValue || typeof payloadValue !== 'object' || Object.keys(payloadValue).length === 0) return [];
    const hasRecordIdentity = [
      'fieldVerificationId',
      'FieldVerificationId',
      'applicationProductDetailsId',
      'ApplicationProductDetailsId',
      'fieldVerificationTypeId',
      'FieldVerificationTypeId',
      'images',
      'Images',
    ].some((key) => Object.prototype.hasOwnProperty.call(payloadValue, key));
    if (!hasRecordIdentity) {
      throw new Error('The Field Verification response had an unexpected format.');
    }
    return normalizeFieldVerificationRecords([payloadValue], selectedProductId);
  }

  if (records.some((record) => !record || typeof record !== 'object' || Array.isArray(record))) {
    throw new Error('The Field Verification response contained an invalid record.');
  }

  return records
    .filter((record) => {
      const active = firstValue(record, 'isActive', 'IsActive');
      const status = String(firstValue(record, 'status', 'Status') ?? '').trim().toLowerCase();
      const activeText = String(active ?? '').trim().toLowerCase();
      return active !== false && active !== 0 && activeText !== 'false' && activeText !== '0' && status !== 'inactive' && status !== 'deleted';
    })
    .map((record) => {
      const returnedProductId = firstValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
      if (
        returnedProductId !== undefined &&
        returnedProductId !== null &&
        String(returnedProductId).trim() !== '' &&
        String(returnedProductId) !== String(selectedProductId)
      ) {
        throw new Error('The Field Verification response belongs to a different application product.');
      }

      return {
        fieldVerificationTypeName: String(
          firstValue(record, 'fieldVerificationTypeName', 'FieldVerificationTypeName') ?? ''
        ).trim(),
      };
    });
}

function getFieldVerificationDisplayNames(records) {
  const names = [];
  records.forEach((record) => {
    const name = String(record?.fieldVerificationTypeName || '').trim();
    if (name && !names.some((existing) => existing.toLowerCase() === name.toLowerCase())) {
      names.push(name);
    }
  });
  return names;
}

function firstValue(row, ...keys) {
  for (const key of keys) {
    const value = row?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function firstPresentValue(row, ...keys) {
  const key = keys.find((candidate) => Object.prototype.hasOwnProperty.call(row || {}, candidate));
  return key ? row[key] : undefined;
}

function isActiveProofRecord(row) {
  if (firstValue(row, 'isActive', 'IsActive') === false) return false;
  const status = String(firstValue(row, 'status', 'Status') ?? '').trim().toLowerCase();
  return status !== 'inactive' && status !== 'deleted';
}

/**
 * Loads the customer proofs (CustomerDocumentProof) for one customer and application and
 * resolves their display names. Only records that belong to this customer and exact
 * application product are kept when a product context is supplied.
 */
async function loadCustomerProofs({ customerId, productDetailsId, categoryMap = {}, headers = {} }) {
  if (customerId === undefined || customerId === null || customerId === '') return [];
  const query = new URLSearchParams({ agentCustomerId: String(customerId) });
  if (productDetailsId) query.set('applicationProductDetailsId', String(productDetailsId));

  const [proofRes, proofMasterRes] = await Promise.allSettled([
    apiFetch(`${API_BASE}/customerdocumentproof?${query}`, { headers }).then(async (r) => {
      if (!r.ok) throw new Error(`Customer proof metadata request failed (${r.status}).`);
      return r.json();
    }),
    apiFetch(`${API_BASE}/proofmaster`, { headers }).then(async (r) => {
      if (!r.ok) throw new Error(`Proof master request failed (${r.status}).`);
      return r.json();
    }),
  ]);
  if (proofRes.status !== 'fulfilled' || proofMasterRes.status !== 'fulfilled') {
    throw new Error('Customer proof metadata could not be resolved safely.');
  }
  const records = proofRes.status === 'fulfilled' ? extractArray(proofRes.value) : [];
  const proofNames = {};
  if (proofMasterRes.status === 'fulfilled') {
    extractArray(proofMasterRes.value).forEach((row) => {
      const id = firstValue(row, 'proofId', 'ProofId');
      const name = firstValue(row, 'proofName', 'ProofName');
      if (id !== undefined && name) proofNames[String(id)] = String(name).trim();
    });
  }

  return records
    .filter(isActiveProofRecord)
    .filter((row) => isApplicantOrCoApplicantDocument(row) && !isGuarantorDocument(row))
    .filter((row) => String(firstValue(row, 'agentCustomerId', 'AgentCustomerId') ?? '') === String(customerId))
    .filter((row) => {
      const rowProductId = firstValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
      return !productDetailsId
        || (rowProductId !== undefined && String(rowProductId) === String(productDetailsId));
    })
    .map((row) => {
      const sequence = Number(firstValue(row, 'applicantSequence', 'ApplicantSequence'));
      const documentTypeId = firstValue(row, 'documentTypeId', 'DocumentTypeId');
      const proofId = firstValue(row, 'proofId', 'ProofId');
      return {
        id: firstValue(row, 'customerDocumentProofId', 'CustomerDocumentProofId', 'id', 'Id'),
        applicantSequence: sequence,
        agentCustomerId: firstValue(row, 'agentCustomerId', 'AgentCustomerId'),
        applicationProductDetailsId: firstValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId'),
        guarantorId: firstPresentValue(row, 'guarantorId', 'GuarantorId', 'GuarantorID'),
        proofId,
        documentTypeId,
        categoryName: String(
          firstValue(row, 'documentTypeName', 'DocumentTypeName') ?? categoryMap[String(documentTypeId)] ?? ''
        ).trim(),
        proofName: String(
          proofId !== undefined ? proofNames[String(proofId)] || '' : ''
        ).trim(),
        contentType: String(firstValue(row, 'contentType', 'ContentType') ?? '').toLowerCase(),
        fileName: String(firstValue(row, 'originalFileName', 'OriginalFileName', 'fileName', 'FileName', 'filePath', 'FilePath') ?? ''),
        uploadedAt: firstValue(row, 'modifiedAt', 'ModifiedAt', 'createdAt', 'CreatedAt'),
      };
    })
    .filter((proof) => Number.isInteger(proof.applicantSequence) && proof.applicantSequence >= 0);
}

/** Groups one person's proofs as [{ category, proofs: [unique proof names] }]. */
function groupCustomerProofs(proofs, applicantSequence) {
  const groups = [];
  proofs
    .filter((proof) => proof.applicantSequence === applicantSequence && proof.proofName)
    .forEach(({ categoryName, proofName }) => {
      const category = categoryName || 'Customer Proof';
      let group = groups.find((g) => g.category.toLowerCase() === category.toLowerCase());
      if (!group) {
        group = { category, proofs: [] };
        groups.push(group);
      }
      if (!group.proofs.some((name) => name.toLowerCase() === proofName.toLowerCase())) {
        group.proofs.push(proofName);
      }
    });
  return groups;
}

function mergeNonEmpty(primary = {}, fallback = {}) {
  const result = { ...(fallback || {}) };
  Object.entries(primary || {}).forEach(([k, v]) => {
    if (v !== '' && v !== null && v !== undefined) {
      if (typeof v === 'object' && !Array.isArray(v) && v !== null) {
        result[k] = mergeNonEmpty(v, fallback?.[k] || {});
      } else {
        result[k] = v;
      }
    }
  });
  return result;
}

function composeFullName(person = {}) {
  return [person.firstName, person.middleName, person.lastName]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' ');
}

function isObsoleteMock(val) {
  if (!val) return true;
  const s = String(val).trim().toLowerCase();
  return (
    s === 'anil kumar' ||
    s === 'karthik raja' ||
    s === 'rajesh kumar' ||
    s === 'dineshkumar' ||
    s === 'dinesh kumar' ||
    s === 'sivashanmugam m' ||
    s === 'rm001' ||
    s === '2025-06-06' ||
    s === '06-06-2025'
  );
}

const getValCaseInsensitive = (obj, field) => {
  if (!obj || !field) return undefined;
  if (obj[field] !== undefined) return obj[field];
  const target = field.toLowerCase();
  const foundKey = Object.keys(obj).find((k) => k.toLowerCase() === target);
  return foundKey ? obj[foundKey] : undefined;
};

const fetchMaster = async (endpoint, idField, nameField) => {
  try {
    const token = getAccessToken();
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;
    const res = await apiFetch(`${API_BASE}/${endpoint}`, { headers });
    if (res.ok) {
      const data = await res.json();
      const rows = extractArray(data);
      const map = {};
      rows.forEach((r) => {
        const id = getValCaseInsensitive(r, idField);
        const name = getValCaseInsensitive(r, nameField);
        if (id !== undefined && id !== null && name !== undefined && name !== null) {
          const trimmedName = String(name).trim();
          map[id] = trimmedName;
          map[String(id)] = trimmedName;
          const numId = Number(id);
          if (!isNaN(numId)) {
            map[numId] = trimmedName;
          }
        }
      });
      return map;
    }
  } catch (err) {
    console.warn(`Failed to fetch master from ${endpoint}:`, err);
    return {};
  }
  return {};
};

const isReadableString = (v) => {
  if (v === null || v === undefined) return false;
  const s = String(v).trim();
  if (s === '' || s === '-' || s === '—') return false;
  return isNaN(Number(s));
};

const resolveFromMaster = (val, masterMap, payloadName, isMastersLoading) => {
  if (isReadableString(payloadName)) {
    return String(payloadName).trim();
  }
  if (val === null || val === undefined || String(val).trim() === '') {
    return '-';
  }
  if (isReadableString(val)) {
    return String(val).trim();
  }
  if (masterMap) {
    if (masterMap[val] !== undefined && masterMap[val] !== null && String(masterMap[val]).trim() !== '') {
      return String(masterMap[val]).trim();
    }
    const strVal = String(val).trim();
    if (masterMap[strVal] !== undefined && masterMap[strVal] !== null && String(masterMap[strVal]).trim() !== '') {
      return String(masterMap[strVal]).trim();
    }
  }
  if (isMastersLoading) {
    return '-';
  }
  return '-';
};

let globalMastersPromise = null;

const getMasterMapsPromise = () => {
  if (!globalMastersPromise) {
    globalMastersPromise = (async () => {
      const [
        sourcingMap,
        prodMap,
        variationMap,
        titleMap,
        casteMap,
        genderMap,
        maritalMap,
        relMap,
        religionMap,
        docTypeMap,
        verifMap,
        bankMap,
        propertyMap,
        propertyUsageMap,
        empTypeMap,
        eduMap,
        industryTypeMap,
        cityMap,
        stateMap,
      ] = await Promise.allSettled([
        fetchMaster('SourcingChannelMaster', 'sourcingChannelId', 'sourcingChannelName'),
        fetchMaster('LoanProductMaster', 'loanProductId', 'productName'),
        fetchMaster('LoanProductVariationMaster', 'loanProductVariationId', 'variationName'),
        fetchMaster('TitleMaster', 'titleId', 'titleName'),
        fetchMaster('masters/CasteMaster', 'casteId', 'casteName'),
        fetchMaster('gender', 'genderId', 'genderName'),
        fetchMaster('marital-status', 'maritalStatusId', 'maritalStatusName'),
        fetchMaster('RelationshipMaster', 'relationshipId', 'relationshipName'),
        fetchMaster('masters/ReligionMaster', 'religionId', 'religionName'),
        fetchMaster('DocumentTypeMaster', 'documentTypeId', 'documentTypeName'),
        fetchMaster('VerificationMaster', 'verificationId', 'verificationName'),
        fetchMaster('masters/bank/active', 'bankId', 'bankName'),
        fetchMaster('PropertyMaster', 'propertyId', 'propertyName'),
        fetchMaster('PropertyUsageMaster', 'propertyUsageId', 'propertyUsageName'),
        fetchMaster('EmploymentType', 'employmentTypeId', 'employmentTypeName'),
        fetchMaster('EducationMaster', 'educationId', 'educationName'),
        fetchMaster('masters/IndustryTypeMaster', 'industryTypeId', 'industryTypeName'),
        fetchMaster('City', 'cityId', 'cityName'),
        fetchMaster('State', 'stateId', 'stateName'),
      ]);

      return {
        sourcingChannels: sourcingMap.status === 'fulfilled' ? sourcingMap.value : {},
        loanProducts: prodMap.status === 'fulfilled' ? prodMap.value : {},
        loanVariations: variationMap.status === 'fulfilled' ? variationMap.value : {},
        titles: titleMap.status === 'fulfilled' ? titleMap.value : {},
        genders: genderMap.status === 'fulfilled' ? genderMap.value : {},
        castes: casteMap.status === 'fulfilled' ? casteMap.value : {},
        religions: religionMap.status === 'fulfilled' ? religionMap.value : {},
        maritalStatuses: maritalMap.status === 'fulfilled' ? maritalMap.value : {},
        relationships: relMap.status === 'fulfilled' ? relMap.value : {},
        documentTypes: docTypeMap.status === 'fulfilled' ? docTypeMap.value : {},
        verifications: verifMap.status === 'fulfilled' ? verifMap.value : {},
        banks: bankMap.status === 'fulfilled' ? bankMap.value : {},
        properties: propertyMap.status === 'fulfilled' ? propertyMap.value : {},
        propertyUsages: propertyUsageMap.status === 'fulfilled' ? propertyUsageMap.value : {},
        employmentTypes: empTypeMap.status === 'fulfilled' ? empTypeMap.value : {},
        educations: eduMap.status === 'fulfilled' ? eduMap.value : {},
        industryTypes: industryTypeMap.status === 'fulfilled' ? industryTypeMap.value : {},
        cities: cityMap.status === 'fulfilled' ? cityMap.value : {},
        states: stateMap.status === 'fulfilled' ? stateMap.value : {},
      };
    })().catch((err) => {
      globalMastersPromise = null;
      throw err;
    });
  }
  return globalMastersPromise;
};

export default function PdfView({ applicationApplicability = null } = {}) {
  const params = useParams();
  const { showLoader, hideLoader, withLoading } = useLoading();
  const { can, permissions } = usePermissions();
  const applicationId = params.applicationId || params.customerId;
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const { applications, getApplication, loadApplicationFromBackend, saveApplication } = useApplicationDraftStore();
  const appData = applications[applicationId] || getApplication(applicationId) || {};
  const requestedProductDetailsId = new URLSearchParams(location.search).get('applicationProductDetailsId') ||
    appData?.applicationProductDetailsId ||
    appData?.ApplicationProductDetailsId ||
    '';
  const fieldVerificationProductId = String(requestedProductDetailsId ?? '').trim();
  const isViewMode = searchParams.get('mode') === 'view';
  const isRmContext = location.pathname.startsWith('/rm/');
  const isBackOfficeView = location.pathname.startsWith('/backoffice');
  const applicationWizard = useOptionalApplicationWizard();
  const suppliedApplicability = applicationApplicability && typeof applicationApplicability === 'object'
    ? applicationApplicability
    : null;
  const isRmApplicationPdf = Boolean(suppliedApplicability || (isRmContext && applicationWizard?.applicability));
  const rmApplicabilityState = isRmApplicationPdf
    ? (suppliedApplicability || applicationWizard.applicability)
    : null;
  const isRmApplicabilityPending = isRmApplicationPdf
    && (rmApplicabilityState.state === 'loading' || rmApplicabilityState.state === 'awaiting-product');
  const isRmApplicabilityError = isRmApplicationPdf
    && rmApplicabilityState.state !== 'resolved'
    && !isRmApplicabilityPending;
  const isRmFieldVerificationNotApplicable = isRmApplicationPdf
    && rmApplicabilityState.state === 'resolved'
    && rmApplicabilityState.fieldVerification?.applicable !== true;
  const isRmCollateralNotApplicable = isRmApplicationPdf
    && rmApplicabilityState.state === 'resolved'
    && rmApplicabilityState.collateral?.isCollateralRequired !== true;
  const rmApplicabilitySignature = isRmApplicationPdf
    ? `${rmApplicabilityState.state}:${rmApplicabilityState.fieldVerification?.applicable === true ? 'fi' : 'no-fi'}:${rmApplicabilityState.collateral?.isCollateralRequired === true ? 'col' : 'no-col'}`
    : 'non-rm-pdf';
  const applicationEditState = useApplicationEditState(
    isRmContext ? applicationId : '',
    isRmContext ? requestedProductDetailsId : '',
  );
  const canMutateApplicationPdf = isRmContext
    && !isBackOfficeView
    && !isViewMode
    && isApplicationEditAllowed(applicationEditState);
  const canMutatePdfActions = isRmContext ? canMutateApplicationPdf : !isBackOfficeView;
  const applicationDisplayId = buildApplicationDisplayId(appData, applicationId);
  const pdfRef = useRef();
  const prepTokenRef = useRef(null);
  const fieldVerificationRequestRef = useRef(0);
  const referenceRequestRef = useRef(0);

  // Status 6 (Returned to RM) resubmission state
  const [showResubmitModal, setShowResubmitModal] = useState(false);
  const [resubmitRemarks, setResubmitRemarks] = useState('');
  const [resubmitError, setResubmitError] = useState(null);
  const [isResubmitting, setIsResubmitting] = useState(false);
  const [resubmitSuccess, setResubmitSuccess] = useState(false);
  const [workflowHistory, setWorkflowHistory] = useState([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [workflowHistoryError, setWorkflowHistoryError] = useState('');
  const [workflowHistoryRetry, setWorkflowHistoryRetry] = useState(0);
  const [workflowHistoryCustomerId, setWorkflowHistoryCustomerId] = useState('');
  const workflowHistoryRequestRef = useRef(0);

  const [liveCustomer, setLiveCustomer] = useState(null);
  const [liveRM, setLiveRM] = useState(null);
  const [livePersonal, setLivePersonal] = useState(null);
  const [liveAddress, setLiveAddress] = useState(null);
  const [liveEmployment, setLiveEmployment] = useState(null);
  const [liveBank, setLiveBank] = useState(null);
  const [liveCollateral, setLiveCollateral] = useState(null);
  const [liveProductDetails, setLiveProductDetails] = useState(null);
  const [liveKycCoApplicants, setLiveKycCoApplicants] = useState([]);
  const [liveAllKycRecords, setLiveAllKycRecords] = useState([]);
  const [applicantPhotoUrl, setApplicantPhotoUrl] = useState(null);
  const [agentApplicantPhotoUrl, setAgentApplicantPhotoUrl] = useState(null);
  const [isApplicantPhotoLoading, setIsApplicantPhotoLoading] = useState(false);
  const [canonicalApplicantPhotoState, setCanonicalApplicantPhotoState] = useState('unresolved');
  const [applicantKycMetadataState, setApplicantKycMetadataState] = useState('loading');
  const [liveApplicantKyc, setLiveApplicantKyc] = useState(null);
  const [coApplicantPhotos, setCoApplicantPhotos] = useState({});
  const [downloadedDocs, setDownloadedDocs] = useState([]);
  const [documentsLoadError, setDocumentsLoadError] = useState('');
  const [documentsRetry, setDocumentsRetry] = useState(0);
  // Customer proofs (CustomerDocumentProof) as { applicantSequence, categoryName, proofName }
  const [customerProofs, setCustomerProofs] = useState([]);
  const [customerProofsReady, setCustomerProofsReady] = useState(false);
  const [customerProofsLoadState, setCustomerProofsLoadState] = useState('loading');
  // Co-Applicant Address Proof images keyed by applicantSequence (1, 2, ...)
  const [fieldVerificationState, setFieldVerificationState] = useState({
    status: 'loading',
    productId: '',
    records: [],
    error: '',
  });
  const [fieldVerificationRetry, setFieldVerificationRetry] = useState(0);
  const [referenceRetry, setReferenceRetry] = useState(0);
  const [pdfSessionRevision, setPdfSessionRevision] = useState(0);
  const pdfSessionTokenRef = useRef(getAccessToken() || '');
  const [referenceState, setReferenceState] = useState(() => ({
    status: positiveReferenceId(fieldVerificationProductId) ? 'loading' : 'draft',
    productId: positiveReferenceId(fieldVerificationProductId) || '',
    references: [],
    error: '',
  }));
  const [isMastersLoading, setIsMastersLoading] = useState(true);
  const [isMetadataLoading, setIsMetadataLoading] = useState(true);
  const [isDocsDownloading, setIsDocsDownloading] = useState(true);
  const [isPdfSaving, setIsPdfSaving] = useState(false);
  const [showPdfReplaceModal, setShowPdfReplaceModal] = useState(false);
  const [isReplacingPdf, setIsReplacingPdf] = useState(false);
  const [isCoPhotosLoading, setIsCoPhotosLoading] = useState(false);
  const [masterMaps, setMasterMaps] = useState({
    sourcingChannels: {},
    loanProducts: {},
    loanVariations: {},
    titles: {},
    genders: {},
    castes: {},
    religions: {},
    maritalStatuses: {},
    relationships: {},
    documentTypes: {},
    verifications: {},
    banks: {},
    properties: {},
    propertyUsages: {},
    employmentTypes: {},
    educations: {},
    industryTypes: {},
    cities: {},
    states: {},
  });

  const blobUrlsRef = useRef([]);
  const pdfOperationLockRef = useRef(false);

  useEffect(() => {
    const handleSessionChange = () => {
      const nextToken = getAccessToken() || '';
      if (nextToken === pdfSessionTokenRef.current) return;
      pdfSessionTokenRef.current = nextToken;
      workflowHistoryRequestRef.current += 1;
      referenceRequestRef.current += 1;
      setPdfSessionRevision((revision) => revision + 1);
    };
    window.addEventListener(PERMISSIONS_CHANGED_EVENT, handleSessionChange);
    return () => window.removeEventListener(PERMISSIONS_CHANGED_EVENT, handleSessionChange);
  }, []);

  // Cleanup object URLs on unmount
  useEffect(() => {
    return () => {
      blobUrlsRef.current.forEach((url) => {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      });
      blobUrlsRef.current = [];
    };
  }, []);

  // Immediately start loading master maps on mount in parallel
  useEffect(() => {
    let active = true;
    setIsMastersLoading(true);

    getMasterMapsPromise()
      .then((maps) => {
        if (active) {
          setMasterMaps(maps);
          setIsMastersLoading(false);
        }
      })
      .catch((err) => {
        console.warn('Failed loading masters in PdfView:', err);
        if (active) {
          setIsMastersLoading(false);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const requestId = ++fieldVerificationRequestRef.current;
    let active = true;

    setFieldVerificationState({
      status: 'loading',
      productId: fieldVerificationProductId,
      records: [],
      error: '',
    });

    if (isRmApplicabilityPending) {
      return () => {
        active = false;
      };
    }

    if (isRmApplicabilityError) {
      setFieldVerificationState({
        status: 'error',
        productId: fieldVerificationProductId,
        records: [],
        error: rmApplicabilityState.errors?.[0]?.message || 'Application applicability could not be confirmed. Retry before generating the PDF.',
      });
      return () => {
        active = false;
      };
    }

    if (isRmFieldVerificationNotApplicable) {
      setFieldVerificationState({
        status: 'not-applicable',
        productId: fieldVerificationProductId,
        records: [],
        error: '',
      });
      return () => {
        active = false;
      };
    }

    if (!fieldVerificationProductId) {
      setFieldVerificationState({
        status: 'error',
        productId: fieldVerificationProductId,
        records: [],
        error: 'A valid selected application product is required to load Field Verification details.',
      });
      return () => {
        active = false;
      };
    }

    fieldVerificationService
      .getVerification(fieldVerificationProductId)
      .then((response) => {
        if (!active || requestId !== fieldVerificationRequestRef.current) return;
        const records = normalizeFieldVerificationRecords(response, fieldVerificationProductId);
        setFieldVerificationState({
          status: 'success',
          productId: fieldVerificationProductId,
          records,
          error: '',
        });
      })
      .catch((error) => {
        if (!active || requestId !== fieldVerificationRequestRef.current) return;
        const responseStatus = Number(error?.status ?? error?.response?.status);
        const fallbackMessage = responseStatus === 401 || responseStatus === 403
          ? 'You are not authorized to view Field Verification details for this application product.'
          : 'Unable to load Field Verification details. Please retry before generating the PDF.';
        setFieldVerificationState({
          status: 'error',
          productId: fieldVerificationProductId,
          records: [],
          error: responseStatus === 401 || responseStatus === 403
            ? fallbackMessage
            : extractApiErrorMessage(error, error?.message || fallbackMessage),
        });
      });

    return () => {
      active = false;
    };
  }, [fieldVerificationProductId, fieldVerificationRetry, isRmApplicabilityPending, isRmApplicabilityError, isRmFieldVerificationNotApplicable, rmApplicabilitySignature, rmApplicabilityState]);

  useEffect(() => {
    const requestId = ++referenceRequestRef.current;
    let active = true;
    const productId = positiveReferenceId(requestedProductDetailsId);

    if (!productId) {
      setReferenceState({ status: 'draft', productId: '', references: [], error: '' });
      return () => {
        active = false;
      };
    }

    setReferenceState({ status: 'loading', productId, references: [], error: '' });
    loadPdfReferences(productId, applicationId)
      .then((references) => {
        if (!active || requestId !== referenceRequestRef.current) return;
        setReferenceState({ status: 'success', productId, references, error: '' });
      })
      .catch((error) => {
        if (!active || requestId !== referenceRequestRef.current) return;
        setReferenceState({
          status: 'error',
          productId,
          references: [],
          error: error?.message || 'Saved references could not be loaded.',
        });
      });

    return () => {
      active = false;
    };
  }, [applicationId, requestedProductDetailsId, referenceRetry, pdfSessionRevision]);

  useEffect(() => {
    let active = true;
    let documentClassificationMaps = masterMaps;

    async function loadAllData() {
      if (isRmApplicabilityPending || isRmApplicabilityError) {
        setIsMetadataLoading(false);
        setIsDocsDownloading(false);
        setCustomerProofsReady(true);
        setCustomerProofsLoadState('ready');
        setApplicantKycMetadataState('failed');
        return;
      }
      setIsMetadataLoading(true);
      setIsDocsDownloading(true);
      setCustomerProofsReady(false);
      setCustomerProofsLoadState('loading');
      setApplicantKycMetadataState('loading');
      setLiveProductDetails(null);
      let proofsRequested = false;
      try {
        // Hydrate full application data into draft context first (forceRefresh: true)
        try {
          await loadApplicationFromBackend(applicationId, true, requestedProductDetailsId);
        } catch (hErr) {
          console.warn('Hydration in PdfView:', hErr);
        }

        const token = getAccessToken();
        const authHeaders = {};
        if (token) authHeaders['Authorization'] = `Bearer ${token}`;

        const [
          custRes,
          rmRes,
          empDetailsRes,
          addrDetailsRes,
          persInfoRes,
          bankDetailsRes,
          collateralDetailsRes,
          productDetailsRes,
          kycDetailsRes,
          fullDetailsRes,
        ] = await Promise.allSettled([
          apiFetch(`${API_BASE}/AgentAddCustomer/${applicationId}`, { headers: authHeaders }).then((r) => (r.ok ? r.json() : null)),
          apiFetch(`${API_BASE}/RMMaster/my`, { headers: authHeaders }).then((r) => (r.ok ? r.json() : null)),
          apiFetch(`${API_BASE}/ApplicationEmploymentIncomeDetails`, { headers: authHeaders }).then((r) => (r.ok ? r.json() : null)),
          apiFetch(`${API_BASE}/ApplicationAddressDetails`, { headers: authHeaders }).then((r) => (r.ok ? r.json() : null)),
          apiFetch(`${API_BASE}/ApplicationPersonalInformation`, { headers: authHeaders }).then((r) => (r.ok ? r.json() : null)),
          apiFetch(`${API_BASE}/ApplicationBankExistingLoanDetails`, { headers: authHeaders }).then((r) => (r.ok ? r.json() : null)),
          isRmCollateralNotApplicable
            ? Promise.resolve(null)
            : apiFetch(`${API_BASE}/ApplicationCollateralDetails`, { headers: authHeaders }).then((r) => (r.ok ? r.json() : null)),
          apiFetch(`${API_BASE}/ApplicationProductDetails/my`, { headers: authHeaders }).then((r) => (r.ok ? r.json() : null)),
          requestedProductDetailsId
            ? apiFetch(`${API_BASE}/ApplicationKYCDocuments/by-application/${encodeURIComponent(requestedProductDetailsId)}`, { headers: authHeaders }).then((r) => (r.ok ? r.json() : null))
            : Promise.resolve(null),
          apiFetch(`${API_BASE}/ApplicationFullDetails/${applicationId}`, { headers: authHeaders }).then((r) => (r.ok ? r.json() : null)),
        ]);

          // This state is used only by the profile-photo resolver. An empty successful
          // KYC response can establish absence; a failed KYC request cannot.
          if (active) {
            setApplicantKycMetadataState(
              kycDetailsRes?.status === 'fulfilled' && hasKycCollectionPayload(kycDetailsRes.value)
                ? 'success'
                : 'failed'
            );
          }

        let resolvedCustomerId = applicationId;

        if (active) {
          let currentCust = null;
          if (custRes.status === 'fulfilled' && custRes.value) {
            const data = custRes.value;
            const record = Array.isArray(data) ? data[0] : (data?.value ? data.value[0] : data);
            if (record) {
              setLiveCustomer(record);
              currentCust = record;
              resolvedCustomerId = record.agentCustomerId || record.AgentCustomerId || applicationId;
            }
          }

          const productRows = productDetailsRes?.status === 'fulfilled'
            ? extractArray(productDetailsRes.value)
            : [];
          const targetProductId = requestedProductDetailsId
            || appData?.applicationProductDetailsId
            || appData?.ApplicationProductDetailsId
            || '';
          const exactProduct = productRows.find((product) => {
            const productCustomerId = product.agentCustomerId
              ?? product.AgentCustomerId
              ?? product.customerId
              ?? product.CustomerId;
            const productId = product.applicationProductDetailsId ?? product.ApplicationProductDetailsId;
            return String(productCustomerId ?? '') === String(resolvedCustomerId)
              && String(productId ?? '') === String(targetProductId);
          });
          setLiveProductDetails(exactProduct || null);

          // 1. Process KYC Records First (Sequence-Aware)
          let allKycRecords = [];
          if (fullDetailsRes?.status === 'fulfilled' && fullDetailsRes.value) {
            const rawVal = fullDetailsRes.value?.value || fullDetailsRes.value?.data || fullDetailsRes.value;
            const fullKyc =
              rawVal?.kycDocuments ||
              rawVal?.KycDocuments ||
              rawVal?.applicationKYCDocumentId ||
              rawVal?.applicationKYCDocuments ||
              rawVal?.ApplicationKYCDocuments ||
              rawVal;
            allKycRecords.push(...extractArray(fullKyc));
          }

          if (kycDetailsRes?.status === 'fulfilled' && kycDetailsRes.value) {
            const rawKycList = extractArray(kycDetailsRes.value);
            const prodList = productDetailsRes?.status === 'fulfilled' ? extractArray(productDetailsRes.value) : [];

            const matchedProduct = prodList.find(
              (p) =>
                String(p.agentCustomerId ?? p.AgentCustomerId) === String(resolvedCustomerId) ||
                String(p.agentCustomerId ?? p.AgentCustomerId) === String(applicationId)
            );
            const targetProdId =
              requestedProductDetailsId ||
              matchedProduct?.applicationProductDetailsId ||
              matchedProduct?.ApplicationProductDetailsId ||
              fullDetailsRes?.value?.productDetails?.applicationProductDetailsId ||
              fullDetailsRes?.value?.productDetails?.ApplicationProductDetailsId ||
              appData.applicationProductDetailsId;

            const filteredKycs = rawKycList.filter((k) =>
              targetProdId
              && String(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId) === String(targetProdId)
            );

            allKycRecords.push(...filteredKycs);
          }

          // Application KYC rows are product-scoped. Full-details hydration is only an
          // additional source, so discard rows that cannot be proven to belong to the
          // selected application product before any applicant/co-applicant mapping.
          const selectedProductId = requestedProductDetailsId
            || appData.applicationProductDetailsId
            || exactProduct?.applicationProductDetailsId
            || exactProduct?.ApplicationProductDetailsId;
          allKycRecords = allKycRecords.filter((k) =>
            selectedProductId
            && String(k.applicationProductDetailsId ?? k.ApplicationProductDetailsId) === String(selectedProductId)
          );

          let combinedKycList = [];
          let applicantKyc = null;
          let coApplicantKycs = [];

          if (allKycRecords.length > 0) {
            const uniqueKycMap = new Map();
            allKycRecords.forEach((k, index) => {
              const id = readPdfKycDocumentId(k);
              const productId = readPdfKycField(k, 'applicationProductDetailsId', 'ApplicationProductDetailsId') || '';
              const sequence = readPdfApplicantSequence(k);
              const customerId = readPdfKycField(k, 'agentCustomerId', 'AgentCustomerId')
                ?? readPdfKycField(k, 'customerId', 'CustomerId')
                ?? '';
              const personalIdentityId = readPdfPersonalIdentityId(k) || '';
              const profilePath = k.profileImagePath ?? k.ProfileImagePath ?? '';
              const aadhaarPath = k.aadharDocumentPath ?? k.AadharDocumentPath ?? '';
              const panPath = k.panCardPath ?? k.PanCardPath ?? '';
              // Some supported KYC identity DTOs do not expose a document ID. Keep
              // them in the authoritative collection and deduplicate only when the
              // remaining identity/path tuple is identical. Completely anonymous
              // rows remain separate so ambiguity fails closed later.
              const fallbackKey = [
                productId,
                customerId,
                sequence ?? '',
                personalIdentityId,
                profilePath,
                aadhaarPath,
                panPath,
              ].join('|');
              const key = id !== null && id !== undefined && String(id).trim() !== ''
                ? `id:${String(id)}`
                : (fallbackKey.replace(/\|/g, '') ? `fields:${fallbackKey}` : `anonymous:${index}`);
              if (!uniqueKycMap.has(key)) {
                uniqueKycMap.set(key, k);
              }
            });
            combinedKycList = Array.from(uniqueKycMap.values()).sort(
              (a, b) =>
                Number(a.applicantSequence ?? a.ApplicantSequence ?? 0) -
                Number(b.applicantSequence ?? b.ApplicantSequence ?? 0)
            );
            setLiveAllKycRecords(combinedKycList);

            applicantKyc = combinedKycList.find((k) => {
              if (isApplicantDocumentTuple(k)) return false;
              const seq = k.applicantSequence ?? k.ApplicantSequence;
              return seq !== undefined && seq !== null && Number(seq) === 0;
            }) || null;

            if (applicantKyc) {
              setLiveApplicantKyc(applicantKyc);
            }

            const coKycs = combinedKycList.filter((k) => {
              if (isApplicantDocumentTuple(k)) return false;
              const seq = k.applicantSequence ?? k.ApplicantSequence;
              return seq !== undefined && seq !== null && Number(seq) > 0;
            });

            if (coKycs.length > 0) {
              coApplicantKycs = coKycs;
              setLiveKycCoApplicants(coKycs);
            }
          }

          // 2. Personal, Address, Employment, and Bank Relational Matching
          const persList = persInfoRes.status === 'fulfilled' ? extractArray(persInfoRes.value) : [];
          const addrList = addrDetailsRes.status === 'fulfilled' ? extractArray(addrDetailsRes.value) : [];
          const empList = empDetailsRes.status === 'fulfilled' ? extractArray(empDetailsRes.value) : [];
          const bankList = bankDetailsRes.status === 'fulfilled' ? extractArray(bankDetailsRes.value) : [];

          const findPersRow = (targetSeq, targetKyc) => {
            if (!Array.isArray(persList) || persList.length === 0) return null;
            const targetKycId = targetKyc?.applicationKYCDocumentId ?? targetKyc?.ApplicationKYCDocumentId ?? targetKyc?.kycDocumentId;
            if (targetKycId) {
              const matched = persList.find((p) => {
                const pKycId = p.applicationKYCDocumentId ?? p.ApplicationKYCDocumentId ?? p.kycDocumentId;
                return pKycId !== undefined && pKycId !== null && pKycId !== '' && Number(pKycId) === Number(targetKycId);
              });
              if (matched) return matched;
            }
            const matchedBySeq = persList.find((p) => {
              const rawSeq = p.applicantSequence ?? p.ApplicantSequence;
              return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
            });
            if (matchedBySeq) return matchedBySeq;
            if (targetSeq === 0 && persList.length === 1) {
              const only = persList[0];
              const onlySeq = only.applicantSequence ?? only.ApplicantSequence;
              if (onlySeq === undefined || onlySeq === null || Number(onlySeq) === 0) {
                return only;
              }
            }
            return null;
          };

          const claimedPdfAddrIds = new Set();
          const claimedPdfMailingAddrIds = new Set();
          const getPdfAddrId = (a) =>
            a?.applicationAddressDetailsId ??
            a?.ApplicationAddressDetailsId ??
            a?.addressDetailsId ??
            a?.AddressDetailsId ??
            a?.id ??
            a?.Id ??
            null;

          const addressBelongsToSelectedApplication = (address) => {
            const rowProductId = address?.applicationProductDetailsId ?? address?.ApplicationProductDetailsId;
            const rowCustomerId = address?.agentCustomerId ?? address?.AgentCustomerId ?? address?.customerId ?? address?.CustomerId;
            if (rowProductId !== undefined && rowProductId !== null && rowProductId !== ''
              && selectedProductId && Number(rowProductId) !== Number(selectedProductId)) return false;
            if (rowCustomerId !== undefined && rowCustomerId !== null && rowCustomerId !== ''
              && resolvedCustomerId && Number(rowCustomerId) !== Number(resolvedCustomerId)) return false;
            return true;
          };

          const findAddrRow = (targetSeq, resolvedPers, resolvedKyc) => {
            if (!Array.isArray(addrList) || addrList.length === 0) return null;
            const persId = resolvedPers?.personalInformationId ?? resolvedPers?.PersonalInformationId;
            const kycId = resolvedKyc?.applicationKYCDocumentId ?? resolvedKyc?.ApplicationKYCDocumentId ?? resolvedKyc?.kycDocumentId;

            const unclaimedList = addrList.filter((a) => {
              if (!addressBelongsToSelectedApplication(a)) return false;
              // addressType MAILING rows are the separate mailing address; the PDF shows the Aadhaar/current address.
              if (String(a?.addressType ?? a?.AddressType ?? '').trim().toUpperCase() === 'MAILING') return false;
              const id = getPdfAddrId(a);
              return !id || !claimedPdfAddrIds.has(Number(id));
            });
            if (unclaimedList.length === 0) return null;

            if (persId) {
              const matchedByPers = unclaimedList.filter((a) => {
                const aPersId = a.personalInformationId ?? a.PersonalInformationId;
                return aPersId !== undefined && aPersId !== null && aPersId !== '' && Number(aPersId) === Number(persId);
              });

              if (matchedByPers.length === 1) {
                const chosen = matchedByPers[0];
                const id = getPdfAddrId(chosen);
                if (id) claimedPdfAddrIds.add(Number(id));
                return chosen;
              }

              if (matchedByPers.length > 1) {
                const matchedBySeq = matchedByPers.find((a) => {
                  const rawSeq = a.applicantSequence ?? a.ApplicantSequence;
                  return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
                });
                if (matchedBySeq) {
                  const id = getPdfAddrId(matchedBySeq);
                  if (id) claimedPdfAddrIds.add(Number(id));
                  return matchedBySeq;
                }
                const sorted = [...matchedByPers].sort((x, y) => (Number(getPdfAddrId(x)) || 0) - (Number(getPdfAddrId(y)) || 0));
                const chosen = sorted[0];
                if (chosen) {
                  const id = getPdfAddrId(chosen);
                  if (id) claimedPdfAddrIds.add(Number(id));
                  return chosen;
                }
              }
            }

            if (kycId) {
              const matched = unclaimedList.find((a) => {
                const aKycId = a.applicationKYCDocumentId ?? a.ApplicationKYCDocumentId;
                return aKycId !== undefined && aKycId !== null && aKycId !== '' && Number(aKycId) === Number(kycId);
              });
              if (matched) {
                const id = getPdfAddrId(matched);
                if (id) claimedPdfAddrIds.add(Number(id));
                return matched;
              }
            }

            const matchedBySeq = unclaimedList.find((a) => {
              const rawSeq = a.applicantSequence ?? a.ApplicantSequence;
              return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
            });
            if (matchedBySeq) {
              const id = getPdfAddrId(matchedBySeq);
              if (id) claimedPdfAddrIds.add(Number(id));
              return matchedBySeq;
            }

            if (targetSeq === 0 && unclaimedList.length > 0) {
              const candidate = unclaimedList.find((a) => {
                const rawSeq = a.applicantSequence ?? a.ApplicantSequence;
                return rawSeq === undefined || rawSeq === null || Number(rawSeq) === 0;
              });
              if (candidate) {
                const id = getPdfAddrId(candidate);
                if (id) claimedPdfAddrIds.add(Number(id));
                return candidate;
              }
            }

            return null;
          };

          const findMailingAddrRow = (targetSeq, resolvedPers, resolvedKyc) => {
            if (!Array.isArray(addrList) || addrList.length === 0) return null;
            const persId = resolvedPers?.personalInformationId ?? resolvedPers?.PersonalInformationId;
            const kycId = resolvedKyc?.applicationKYCDocumentId ?? resolvedKyc?.ApplicationKYCDocumentId ?? resolvedKyc?.kycDocumentId;
            const mailingRows = addrList.filter((a) => {
              if (!addressBelongsToSelectedApplication(a)) return false;
              if (String(a?.addressType ?? a?.AddressType ?? '').trim().toUpperCase() !== 'MAILING') return false;
              const id = getPdfAddrId(a);
              return !id || !claimedPdfMailingAddrIds.has(Number(id));
            });
            if (mailingRows.length === 0) return null;

            if (persId) {
              const matchedByPers = mailingRows.filter((a) => {
                const aPersId = a.personalInformationId ?? a.PersonalInformationId;
                return aPersId !== undefined && aPersId !== null && aPersId !== '' && Number(aPersId) === Number(persId);
              });
              if (matchedByPers.length === 1) {
                const id = getPdfAddrId(matchedByPers[0]);
                if (id) claimedPdfMailingAddrIds.add(Number(id));
                return matchedByPers[0];
              }
              if (matchedByPers.length > 1) {
                const matchedBySeq = matchedByPers.filter((a) => {
                  const rawSeq = a.applicantSequence ?? a.ApplicantSequence;
                  return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === Number(targetSeq);
                });
                if (matchedBySeq.length === 1) {
                  const id = getPdfAddrId(matchedBySeq[0]);
                  if (id) claimedPdfMailingAddrIds.add(Number(id));
                  return matchedBySeq[0];
                }
                return null;
              }
            }

            if (kycId) {
              const matchedByKyc = mailingRows.filter((a) => {
                const aKycId = a.applicationKYCDocumentId ?? a.ApplicationKYCDocumentId;
                return aKycId !== undefined && aKycId !== null && aKycId !== '' && Number(aKycId) === Number(kycId);
              });
              if (matchedByKyc.length === 1) {
                const id = getPdfAddrId(matchedByKyc[0]);
                if (id) claimedPdfMailingAddrIds.add(Number(id));
                return matchedByKyc[0];
              }
            }

            const matchedBySeq = mailingRows.filter((a) => {
              const rawSeq = a.applicantSequence ?? a.ApplicantSequence;
              return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === Number(targetSeq);
            });
            if (matchedBySeq.length === 1) {
              const id = getPdfAddrId(matchedBySeq[0]);
              if (id) claimedPdfMailingAddrIds.add(Number(id));
              return matchedBySeq[0];
            }
            return null;
          };

          const claimedPdfEmpIds = new Set();
          const getPdfEmpId = (e) =>
            e?.applicationEmploymentIncomeDetailsId ??
            e?.ApplicationEmploymentIncomeDetailsId ??
            e?.employmentIncomeDetailsId ??
            e?.EmploymentIncomeDetailsId ??
            e?.id ??
            e?.Id ??
            null;

          const findEmpRow = (targetSeq, resolvedAddr, resolvedPers, personName = '') => {
            if (!Array.isArray(empList) || empList.length === 0) return null;
            const addrId = resolvedAddr?.applicationAddressDetailsId ?? resolvedAddr?.ApplicationAddressDetailsId ?? resolvedAddr?.addressDetailsId;
            const persId = resolvedPers?.personalInformationId ?? resolvedPers?.PersonalInformationId;

            const unclaimedEmps = empList.filter((e) => {
              const id = getPdfEmpId(e);
              return !id || !claimedPdfEmpIds.has(Number(id));
            });
            if (unclaimedEmps.length === 0) return null;

            if (addrId) {
              const matchedByAddr = unclaimedEmps.filter((e) => {
                const eAddrId = e.applicationAddressDetailsId ?? e.ApplicationAddressDetailsId;
                return eAddrId !== undefined && eAddrId !== null && eAddrId !== '' && Number(eAddrId) === Number(addrId);
              });

              if (matchedByAddr.length === 1) {
                const chosen = matchedByAddr[0];
                const id = getPdfEmpId(chosen);
                if (id) claimedPdfEmpIds.add(Number(id));
                return chosen;
              }

              if (matchedByAddr.length > 1) {
                const matchedBySeq = matchedByAddr.find((e) => {
                  const rawSeq = e.applicantSequence ?? e.ApplicantSequence;
                  return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
                });
                if (matchedBySeq) {
                  const id = getPdfEmpId(matchedBySeq);
                  if (id) claimedPdfEmpIds.add(Number(id));
                  return matchedBySeq;
                }

                if (personName && String(personName).trim().length > 2) {
                  const nameLower = String(personName).trim().toLowerCase();
                  const nameParts = nameLower.split(/\s+/).filter((p) => p.length > 2);
                  const matchedByName = matchedByAddr.find((e) => {
                    const bizName = String(e.employerBusinessName || e.EmployerBusinessName || '').toLowerCase();
                    return nameParts.some((part) => bizName.includes(part));
                  });
                  if (matchedByName) {
                    const id = getPdfEmpId(matchedByName);
                    if (id) claimedPdfEmpIds.add(Number(id));
                    return matchedByName;
                  }
                }

                const sorted = [...matchedByAddr].sort((x, y) => (Number(getPdfEmpId(x)) || 0) - (Number(getPdfEmpId(y)) || 0));
                const chosen = sorted[0];
                if (chosen) {
                  const id = getPdfEmpId(chosen);
                  if (id) claimedPdfEmpIds.add(Number(id));
                  return chosen;
                }
              }
            }

            const matchedBySeq = unclaimedEmps.find((e) => {
              const rawSeq = e.applicantSequence ?? e.ApplicantSequence;
              return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
            });
            if (matchedBySeq) {
              const id = getPdfEmpId(matchedBySeq);
              if (id) claimedPdfEmpIds.add(Number(id));
              return matchedBySeq;
            }

            if (persId) {
              const matched = unclaimedEmps.find((e) => {
                const ePersId = e.personalInformationId ?? e.PersonalInformationId;
                return ePersId !== undefined && ePersId !== null && ePersId !== '' && Number(ePersId) === Number(persId);
              });
              if (matched) {
                const id = getPdfEmpId(matched);
                if (id) claimedPdfEmpIds.add(Number(id));
                return matched;
              }
            }

            if (personName && String(personName).trim().length > 2) {
              const nameLower = String(personName).trim().toLowerCase();
              const nameParts = nameLower.split(/\s+/).filter((p) => p.length > 2);
              const matchedByName = unclaimedEmps.find((e) => {
                const bizName = String(e.employerBusinessName || e.EmployerBusinessName || '').toLowerCase();
                return nameParts.some((part) => bizName.includes(part));
              });
              if (matchedByName) {
                const id = getPdfEmpId(matchedByName);
                if (id) claimedPdfEmpIds.add(Number(id));
                return matchedByName;
              }
            }

            if (unclaimedEmps.length > 0) {
              const sorted = [...unclaimedEmps].sort((x, y) => (Number(getPdfEmpId(x)) || 0) - (Number(getPdfEmpId(y)) || 0));
              const chosen = sorted[0];
              if (chosen) {
                const id = getPdfEmpId(chosen);
                if (id) claimedPdfEmpIds.add(Number(id));
                return chosen;
              }
            }

            return null;
          };

          const claimedPdfBankIds = new Set();
          const getPdfBankId = (b) =>
            b?.applicationBankExistingLoanDetailsId ??
            b?.ApplicationBankExistingLoanDetailsId ??
            b?.bankExistingLoansId ??
            b?.id ??
            b?.Id ??
            null;

          const findBankRowsForEmp = (resolvedEmp, targetSeq) => {
            if (!Array.isArray(bankList) || bankList.length === 0) return [];
            const empId =
              resolvedEmp?.applicationEmploymentIncomeDetailsId ??
              resolvedEmp?.ApplicationEmploymentIncomeDetailsId ??
              resolvedEmp?.employmentIncomeDetailsId;

            const unclaimedBanks = bankList.filter((b) => {
              const id = getPdfBankId(b);
              return !id || !claimedPdfBankIds.has(Number(id));
            });
            if (unclaimedBanks.length === 0) return [];

            if (empId) {
              const matched = unclaimedBanks.filter((b) => {
                const bEmpId = b.applicationEmploymentIncomeDetailsId ?? b.ApplicationEmploymentIncomeDetailsId;
                return bEmpId !== undefined && bEmpId !== null && bEmpId !== '' && Number(bEmpId) === Number(empId);
              });
              if (matched.length > 0) {
                matched.forEach((b) => {
                  const id = getPdfBankId(b);
                  if (id) claimedPdfBankIds.add(Number(id));
                });
                return matched;
              }
            }

            const matchedBySeq = unclaimedBanks.filter((b) => {
              const rawSeq = b.applicantSequence ?? b.ApplicantSequence;
              return rawSeq !== undefined && rawSeq !== null && rawSeq !== '' && Number(rawSeq) === targetSeq;
            });
            if (matchedBySeq.length > 0) {
              matchedBySeq.forEach((b) => {
                const id = getPdfBankId(b);
                if (id) claimedPdfBankIds.add(Number(id));
              });
              return matchedBySeq;
            }

            if (targetSeq === 0 && unclaimedBanks.length === 1) {
              const only = unclaimedBanks[0];
              const onlySeq = only.applicantSequence ?? only.ApplicantSequence;
              if (onlySeq === undefined || onlySeq === null || Number(onlySeq) === 0) {
                const id = getPdfBankId(only);
                if (id) claimedPdfBankIds.add(Number(id));
                return [only];
              }
            }

            return [];
          };

          const transformPers = (p) => {
            if (!p) return null;
            return {
              personalInformationId: p.personalInformationId ?? p.PersonalInformationId ?? null,
              applicantSequence: p.applicantSequence ?? p.ApplicantSequence ?? null,
              applicationKYCDocumentId: p.applicationKYCDocumentId ?? p.ApplicationKYCDocumentId ?? p.kycDocumentId ?? p.KycDocumentId ?? null,
              coApplicantId: p.coApplicantId ?? p.CoApplicantId ?? p.applicationCoApplicantId ?? p.ApplicationCoApplicantId ?? null,
              relationshipWithApplicant: p.relationshipId ?? p.RelationshipId ?? '',
              relationshipName: p.relationshipName ?? p.RelationshipName ?? '',
              title: p.titleId ?? p.TitleId ?? p.titleID ?? p.TitleID ?? '',
              titleName: p.titleName ?? p.TitleName ?? '',
              firstName: p.firstName ?? p.FirstName ?? '',
              middleName: p.middleName ?? p.MiddleName ?? '',
              lastName: p.lastName ?? p.LastName ?? '',
              fatherOrSpouseName: p.fatherSpouseName ?? p.FatherSpouseName ?? p.fatherOrSpouseName ?? '',
              mothersMaidenName: p.mothersMaidenName ?? p.MothersMaidenName ?? '',
              dateOfBirth: formatDateOfBirth(p.dateOfBirth ?? p.DateOfBirth, ''),
              religion: p.religionId ?? p.ReligionId ?? '',
              religionName: p.religionName ?? p.ReligionName ?? '',
              category: p.casteId ?? p.CasteId ?? '',
              categoryName: p.casteName ?? p.CasteName ?? p.categoryName ?? p.CategoryName ?? '',
              casteName: p.casteName ?? p.CasteName ?? p.categoryName ?? p.CategoryName ?? '',
              gender: p.genderId ?? p.GenderId ?? '',
              genderName: p.genderName ?? p.GenderName ?? '',
              maritalStatus: p.maritalStatusId ?? p.MaritalStatusId ?? '',
              maritalStatusName: p.maritalStatusName ?? p.MaritalStatusName ?? '',
              mobileNo: p.mobileNumber ?? p.MobileNumber ?? p.mobileNo ?? '',
              emailId: p.emailId ?? p.EmailId ?? '',
            };
          };

          const transformAddr = (a) => {
            if (!a) return null;
            const addressLine1 = a.addressLine1 ?? a.AddressLine1 ?? '';
            const addressLine2 = a.addressLine2 ?? a.AddressLine2 ?? '';
            const landmark = a.landmark ?? a.Landmark ?? '';
            const city = a.cityId ?? a.CityId ?? a.city ?? a.City ?? '';
            const cityName = a.cityName ?? a.CityName ?? '';
            const state = a.stateId ?? a.StateId ?? a.state ?? a.State ?? '';
            const stateName = a.stateName ?? a.StateName ?? '';
            const pincode = a.pincode ?? a.Pincode ?? a.postalCode ?? a.PostalCode ?? a.pinCode ?? a.PinCode ?? '';
            const rawMailing = a.mailingAsCurrent ?? a.MailingAsCurrent ?? a.mailingSameAsCurrent ?? a.MailingSameAsCurrent;
            const mailingSameAsCurrent = rawMailing !== undefined && rawMailing !== null && rawMailing !== ''
              ? (rawMailing === true || rawMailing === 1 || ['yes', 'true', '1'].includes(String(rawMailing).toLowerCase()) ? 'Yes' : 'No')
              : '';
            return {
              __currentAddressResolved: true,
              addressLine1,
              addressLine2,
              landmark,
              city,
              cityId: city,
              cityName,
              state,
              stateId: state,
              stateName,
              pincode,
              mailingSameAsCurrent,
              current: {
                addressLine1,
                addressLine2,
                landmark,
                city,
                cityId: city,
                cityName,
                state,
                stateId: state,
                stateName,
                pincode,
              },
            };
          };

          const emptyResolvedAddress = () => ({
            __currentAddressResolved: true,
            addressLine1: '',
            addressLine2: '',
            landmark: '',
            city: '',
            cityName: '',
            state: '',
            stateName: '',
            pincode: '',
            current: {
              addressLine1: '',
              addressLine2: '',
              landmark: '',
              city: '',
              cityName: '',
              state: '',
              stateName: '',
              pincode: '',
            },
          });

          const resolveCurrentAddress = (aadhaarRow, mailingRow) => {
            const rawMailing = aadhaarRow?.mailingAsCurrent
              ?? aadhaarRow?.MailingAsCurrent
              ?? aadhaarRow?.mailingSameAsCurrent
              ?? aadhaarRow?.MailingSameAsCurrent;
            const normalized = String(rawMailing ?? '').trim().toLowerCase();
            const communicationAddress = rawMailing === true || rawMailing === 1 || ['yes', 'true', '1'].includes(normalized)
              ? 'Yes'
              : (rawMailing === false || rawMailing === 0 || ['no', 'false', '0'].includes(normalized)
                ? 'No'
                : '');
            if (communicationAddress === 'Yes') return transformAddr(aadhaarRow) || emptyResolvedAddress();
            if (communicationAddress === 'No') return transformAddr(mailingRow) || emptyResolvedAddress();
            return emptyResolvedAddress();
          };

          const transformEmp = (e) => {
            if (!e) return null;
            return {
              applicationEmploymentIncomeDetailsId: e.applicationEmploymentIncomeDetailsId ?? e.ApplicationEmploymentIncomeDetailsId ?? e.employmentIncomeDetailsId ?? null,
              employmentIncomeDetailsId: e.applicationEmploymentIncomeDetailsId ?? e.ApplicationEmploymentIncomeDetailsId ?? e.employmentIncomeDetailsId ?? null,
              employerBusinessName: e.employerBusinessName || e.EmployerBusinessName || '',
              employerName: e.employerBusinessName || e.EmployerBusinessName || '',
              designationNatureOfBusiness: e.designationNatureOfBusiness || e.DesignationNatureOfBusiness || '',
              designation: e.designationNatureOfBusiness || e.DesignationNatureOfBusiness || '',
              employmentNature: e.employmentTypeId ?? e.EmploymentTypeId ?? '',
              employmentType: e.employmentTypeId ?? e.EmploymentTypeId ?? '',
              employmentTypeId: e.employmentTypeId ?? e.EmploymentTypeId ?? '',
              employmentTypeName: e.employmentTypeName || e.EmploymentTypeName || '',
              qualification: e.educationId ?? e.EducationId ?? '',
              educationId: e.educationId ?? e.EducationId ?? '',
              educationName: e.educationName || e.EducationName || e.qualificationName || e.QualificationName || '',
              industryType: e.industryType || e.IndustryType || '',
              industryTypeName: e.industryTypeName || e.IndustryTypeName || '',
              totalExperienceYears: e.totalExperience ?? e.TotalExperience ?? '',
              totalExperience: e.totalExperience ?? e.TotalExperience ?? '',
              grossMonthlyIncome: e.grossMonthlyIncome ?? e.GrossMonthlyIncome ?? '',
              otherIncomeMonthly: e.otherMonthlyIncome ?? e.OtherMonthlyIncome ?? '',
              otherMonthlyIncome: e.otherMonthlyIncome ?? e.OtherMonthlyIncome ?? '',
              netMonthlyIncome: e.netMonthlyIncome ?? e.NetMonthlyIncome ?? '',
              grossAnnualIncome: e.grossAnnualIncome ?? e.GrossAnnualIncome ?? '',
            };
          };

          const transformBank = (b) => {
            if (!b) return null;
            const bankId = b.bankId ?? b.BankId ?? '';
            const bankName = b.bankName ?? b.BankName ?? '';
            const branch = b.bankBranchId ?? b.BankBranchId ?? b.branch ?? b.Branch ?? '';
            const accountNumber = b.accountNumber ?? b.AccountNumber ?? '';
            const accountHolderName = b.accountHolderName ?? b.AccountHolderName ?? '';
            const rawLoans = b.noOfActiveLoans ?? b.NoOfActiveLoans;
            const noOfActiveLoans = rawLoans !== undefined && rawLoans !== null && rawLoans !== '' ? String(rawLoans) : '';
            const rawCards = b.noOfActiveCreditCards ?? b.NoOfActiveCreditCards;
            const noOfActiveCreditCards = rawCards !== undefined && rawCards !== null && rawCards !== '' ? String(rawCards) : '';
            const isPrimaryBank = b.isPrimaryBank ?? b.IsPrimaryBank ?? false;
            return {
              applicationBankExistingLoanDetailsId: b.applicationBankExistingLoanDetailsId ?? b.ApplicationBankExistingLoanDetailsId ?? null,
              bankId: bankId || bankName,
              bankName: bankName,
              branch,
              bankBranchId: branch,
              accountNumber,
              accountHolderName,
              noOfActiveLoans,
              noOfActiveCreditCards,
              isPrimaryBank,
            };
          };

          const liveApplicantPers = findPersRow(0, applicantKyc);
          const liveApplicantAadhaarAddr = findAddrRow(0, liveApplicantPers, applicantKyc);
          const liveApplicantMailingAddr = findMailingAddrRow(0, liveApplicantPers, applicantKyc);
          const liveApplicantAddr = resolveCurrentAddress(liveApplicantAadhaarAddr, liveApplicantMailingAddr);
          const applicantName = composeFullName(liveApplicantPers) || liveCustomer?.customerName || '';
          const liveApplicantEmp = findEmpRow(0, liveApplicantAddr, liveApplicantPers, applicantName);
          const liveApplicantBanks = findBankRowsForEmp(liveApplicantEmp, 0);
          const livePrimaryBank = liveApplicantBanks.find((b) => b.isPrimaryBank === true || b.IsPrimaryBank === true) || liveApplicantBanks[0] || null;
          const liveOtherBank = liveApplicantBanks.find((b) => (b.isPrimaryBank === false || b.IsPrimaryBank === false) && b !== livePrimaryBank) || liveApplicantBanks[1] || null;

          const totalCoCount = Math.max(
            coApplicantKycs.length,
            Number(appData.coApplicantsCount || getApplicantCount(appData)) || 0
          );

          const liveCoPersList = [];
          const liveCoAddrList = [];
          const liveCoEmpList = [];
          const liveCoBanksList = [];

          for (let i = 0; i < totalCoCount; i++) {
            const coKyc = coApplicantKycs[i] || null;
            const rawCoSequence = readPdfApplicantSequence(coKyc);
            const coSequence = rawCoSequence !== null
              && rawCoSequence !== undefined
              && String(rawCoSequence).trim() !== ''
              && Number.isFinite(Number(rawCoSequence))
              ? Number(rawCoSequence)
              : null;
            const coPers = findPersRow(coSequence, coKyc);
            const coAadhaarAddr = findAddrRow(coSequence, coPers, coKyc);
            const coMailingAddr = findMailingAddrRow(coSequence, coPers, coKyc);
            const coAddr = resolveCurrentAddress(coAadhaarAddr, coMailingAddr);
            const coName = composeFullName(coPers);
            const coEmp = findEmpRow(coSequence, coAddr, coPers, coName);
            const coBanks = findBankRowsForEmp(coEmp, coSequence);
            const coPrimary = coBanks.find((b) => b.isPrimaryBank === true || b.IsPrimaryBank === true) || coBanks[0] || null;
            const coOther = coBanks.find((b) => (b.isPrimaryBank === false || b.IsPrimaryBank === false) && b !== coPrimary) || coBanks[1] || null;

            const transformedCoPers = transformPers(coPers) || {};
            const coKycId = readPdfKycDocumentId(coKyc);
            liveCoPersList.push({
              ...transformedCoPers,
              // Preserve the identity supplied by the product-scoped KYC row when
              // the personal-information DTO omits it. This is metadata only; it
              // does not infer a sequence from the display array position.
              applicantSequence: transformedCoPers.applicantSequence ?? coSequence ?? null,
              applicationKYCDocumentId: transformedCoPers.applicationKYCDocumentId ?? coKycId ?? null,
            });
            liveCoAddrList.push(transformAddr(coAddr) || {});
            liveCoEmpList.push(transformEmp(coEmp) || {});
            liveCoBanksList.push({
              primaryBank: transformBank(coPrimary) || {},
              otherBank: transformBank(coOther) || {},
            });
          }

          if (liveApplicantPers || liveCoPersList.length > 0) {
            setLivePersonal({
              applicant: transformPers(liveApplicantPers) || {},
              coApplicants: liveCoPersList,
            });
          }

          if (addrDetailsRes.status === 'fulfilled' && addrDetailsRes.value !== null
            && (liveApplicantAddr || liveCoAddrList.length > 0)) {
            setLiveAddress({
              applicant: transformAddr(liveApplicantAddr) || {},
              coApplicants: liveCoAddrList,
            });
          }

          if (liveApplicantEmp || liveCoEmpList.length > 0) {
            setLiveEmployment({
              applicant: transformEmp(liveApplicantEmp) || {},
              coApplicants: liveCoEmpList,
            });
          }

          if (livePrimaryBank || liveOtherBank || liveCoBanksList.length > 0) {
            setLiveBank({
              applicant: {
                primaryBank: transformBank(livePrimaryBank) || {},
                otherBank: transformBank(liveOtherBank) || {},
              },
              primaryBank: transformBank(livePrimaryBank) || {},
              otherBank: transformBank(liveOtherBank) || {},
              coApplicants: liveCoBanksList,
            });
          }

          // 3. Collateral details
          if (collateralDetailsRes.status === 'fulfilled' && collateralDetailsRes.value) {
            const rawColList = extractArray(collateralDetailsRes.value);
            const prodList = productDetailsRes.status === 'fulfilled' ? extractArray(productDetailsRes.value) : [];

            // 1. Find product details record for this customer
            const matchedProduct = prodList.find(
              (p) =>
                String(p.agentCustomerId ?? p.AgentCustomerId) === String(resolvedCustomerId) ||
                String(p.agentCustomerId ?? p.AgentCustomerId) === String(applicationId)
            );
            const targetProdId =
              requestedProductDetailsId ||
              matchedProduct?.applicationProductDetailsId ||
              matchedProduct?.ApplicationProductDetailsId ||
              appData.applicationProductDetailsId;

            // 2. Filter collateral records for this product
            let matchedCollaterals = [];
            if (targetProdId) {
              matchedCollaterals = rawColList.filter(
                (c) => String(c.applicationProductDetailsId ?? c.ApplicationProductDetailsId) === String(targetProdId)
              );
            }

            if (matchedCollaterals.length === 0 && appData.applicationCollateralDetailsId) {
              matchedCollaterals = rawColList.filter(
                (c) => String(c.applicationCollateralDetailsId ?? c.ApplicationCollateralDetailsId) === String(appData.applicationCollateralDetailsId)
              );
            }

            if (matchedCollaterals.length > 0) {
              const liveList = matchedCollaterals.map((c) => ({
                applicationCollateralDetailsId: c.applicationCollateralDetailsId ?? c.ApplicationCollateralDetailsId,
                typeOfProperty: c.propertyId ?? c.PropertyId ?? c.typeOfProperty ?? c.propertyType ?? '',
                usage: c.propertyUsageId ?? c.PropertyUsageId ?? c.usage ?? c.propertyUsage ?? '',
                locationAddress: c.locationAddress || c.LocationAddress || c.propertyAddress || c.PropertyAddress || '',
                estimatedValue: c.estimatedValue ?? c.EstimatedValue ?? '',
                propertyName: c.propertyName ?? c.PropertyName ?? '',
                propertyUsageName: c.propertyUsageName ?? c.PropertyUsageName ?? '',
              }));
              setLiveCollateral(liveList);
            }
          }

          // 4. Customer proofs selected on the KYC page (applicant + co-applicants)
          {
            const prodList = productDetailsRes.status === 'fulfilled' ? extractArray(productDetailsRes.value) : [];
            const matchedProduct = prodList.find(
              (p) =>
                String(p.agentCustomerId ?? p.AgentCustomerId) === String(resolvedCustomerId) ||
                String(p.agentCustomerId ?? p.AgentCustomerId) === String(applicationId)
            );
            const proofProductId =
              requestedProductDetailsId ||
              matchedProduct?.applicationProductDetailsId ||
              matchedProduct?.ApplicationProductDetailsId ||
              appData.applicationProductDetailsId ||
              null;
            const mastersForProofs = await getMasterMapsPromise();
            const categoryMap = mastersForProofs?.documentTypes || masterMaps?.documentTypes || {};
            proofsRequested = true;
            loadCustomerProofs({
              customerId: resolvedCustomerId,
              productDetailsId: proofProductId,
              categoryMap,
              headers: authHeaders,
            })
              .then((rows) => {
                if (active) {
                  setCustomerProofs(rows);
                  setCustomerProofsLoadState('success');
                }
              })
              .catch((proofErr) => {
                console.warn('Could not load customer proofs for PDF:', proofErr);
                if (active) {
                  setCustomerProofs([]);
                  setCustomerProofsLoadState('failed');
                }
              })
              .finally(() => {
                if (active) setCustomerProofsReady(true);
              });
          }

          // Resolve RM & Ownership strictly from backend ApplicationFullDetails
          let resolvedOwnership = null;
          if (fullDetailsRes?.status === 'fulfilled' && fullDetailsRes.value) {
            const rawVal = fullDetailsRes.value?.value || fullDetailsRes.value?.data || fullDetailsRes.value;
            const fullRmName = rawVal?.rmName ?? rawVal?.RmName ?? rawVal?.customer?.rmName ?? rawVal?.customer?.RmName ?? null;
            const fullRmCode = rawVal?.rmCode ?? rawVal?.RmCode ?? rawVal?.customer?.rmCode ?? rawVal?.customer?.RmCode ?? null;
            const fullCustomerSource = rawVal?.customerSource ?? rawVal?.CustomerSource ?? rawVal?.customer?.customerSource ?? null;
            const fullAgentName = rawVal?.agentName ?? rawVal?.AgentName ?? rawVal?.customer?.agentName ?? null;
            const fullAgentId = rawVal?.agentId ?? rawVal?.AgentId ?? rawVal?.customer?.agentId ?? null;

            if (fullRmName || fullRmCode) {
              resolvedOwnership = {
                name: fullRmName || '',
                employeeId: fullRmCode || '',
                customerSource: fullCustomerSource || '',
                agentName: fullAgentName || '',
                agentId: fullAgentId ?? null,
              };
            }
          }

          // Secondary fallback to RMMaster only if ApplicationFullDetails didn't include rmName/rmCode
          if (!resolvedOwnership && rmRes.status === 'fulfilled' && rmRes.value) {
            const data = rmRes.value;
            const rows = extractArray(data);
            const rmIdFromRecord = Number(
              currentCust?.rmId ||
              currentCust?.RMId ||
              0
            );
            if (rmIdFromRecord > 0) {
              const matched = rows.find((r) => Number(r.rmId || r.RMId || r.id) === rmIdFromRecord);
              if (matched) {
                resolvedOwnership = {
                  name: matched.fullName || matched.name || '',
                  employeeId: matched.rmCode || matched.RmCode || matched.RMCode || matched.employeeId || '',
                  customerSource: currentCust?.customerSource || '',
                  agentName: currentCust?.agentName || '',
                  agentId: currentCust?.agentId ?? null,
                };
              }
            }
          }

          if (resolvedOwnership) {
            setLiveRM(resolvedOwnership);
          }

          const resolvedMasters = await getMasterMapsPromise();
          documentClassificationMaps = resolvedMasters;
          setMasterMaps(resolvedMasters);
          setIsMetadataLoading(false);
        }

        // Fetch and download actual uploaded customer documents
        try {
          const headers = {};
          const token = getAccessToken();
          if (token) headers['Authorization'] = `Bearer ${token}`;

          // Agent documents are loaded only for the selected application product.
          let activeDocs = [];
          if (active) setDocumentsLoadError('');
          const agentDocumentsPath = applicationAgentDocumentsPath(resolvedCustomerId, requestedProductDetailsId);
          if (agentDocumentsPath) {
            const res = await apiFetch(`${API_BASE}${agentDocumentsPath}`, { headers });
            if (!res.ok) {
              throw new Error(`Application documents could not be loaded (HTTP ${res.status}).`);
            }
            const docData = await res.json();
            const rawActiveDocs = readApplicationAgentDocuments(docData, resolvedCustomerId, requestedProductDetailsId)
              .filter((d) => d.isActive !== false && d.IsActive !== false);

            // Resolve the current lineage member for each returned row. A timestamp is
            // not authoritative when replacements share a root document, so ambiguous
            // lineages are excluded rather than showing an older file.
            const normalizedDocs = rawActiveDocs.map((row) => ({
              ...normalizeAgentCustomerDocument(row),
              applicantSequence: row.applicantSequence ?? row.ApplicantSequence ?? null,
              customerDocumentTypeId: row.customerDocumentTypeId ?? row.CustomerDocumentTypeId ?? null,
              customerDocumentTypeName: row.customerDocumentTypeName ?? row.CustomerDocumentTypeName ?? '',
              customerDocumentTypeCode: row.customerDocumentTypeCode ?? row.CustomerDocumentTypeCode ?? '',
              documentTypeId: row.documentTypeId ?? row.DocumentTypeId ?? null,
              documentTypeName: row.documentTypeName ?? row.DocumentTypeName ?? '',
              documentTypeCode: row.documentTypeCode ?? row.DocumentTypeCode ?? '',
            }));
            const currentById = new Map();
            normalizedDocs.forEach((doc) => {
              const current = findCurrentAgentDocument(normalizedDocs, doc.agentCustomerDocumentId, {
                applicationProductDetailsId: requestedProductDetailsId,
              });
              if (current?.agentCustomerDocumentId) {
                currentById.set(String(current.agentCustomerDocumentId), current);
              }
            });
            activeDocs = Array.from(currentById.values());
          }
          if (active && activeDocs.length === 0) setDownloadedDocs([]);

          if (activeDocs.length > 0) {
            // Group documents by person key + document type so Applicant and Co-Applicant don't collide
            const docsByType = {};
            activeDocs.forEach((d) => {
              const seq = d.applicantSequence !== undefined && d.applicantSequence !== null ? String(d.applicantSequence) : '0';
              const kycId = d.applicationKYCDocumentId || d.kycDocumentId || '';
              const personKey = seq !== '0' ? `seq_${seq}` : (kycId ? `kyc_${kycId}` : 'applicant');
              const category = isAgentProfileDocument(d, documentClassificationMaps.documentTypes)
                ? 'PROFILE'
                : (agentDocumentCategory(d) || d.documentTypeId || d.documentTypeName || 'other');
              const typeKey = `${personKey}_${String(category).toLowerCase()}`;
              if (!docsByType[typeKey]) docsByType[typeKey] = [];
              docsByType[typeKey].push(d);
            });

            // Each group already contains lineage-resolved current documents. If more than
            // one independent current record remains for the same person/category, the
            // source is ambiguous; do not choose by timestamp or show an arbitrary file.
            const selectedDocs = [];
            Object.keys(docsByType).forEach((typeKey) => {
              const list = docsByType[typeKey];
              if (list.length === 1) selectedDocs.push(list[0]);
            });

            const loaded = await Promise.all(
              selectedDocs.map(async (doc) => {
                const docId = doc.agentCustomerDocumentId || doc.id;
                const fileName = doc.fileName || '';
                const ext = fileName.split('.').pop()?.toLowerCase();
                const isPdf = ext === 'pdf';

                try {
                  const dlRes = await apiFetch(`${API_BASE}/AgentCustomerDocument/download/${docId}`, { headers });
                  if (dlRes.ok) {
                    const rawBlob = await dlRes.blob();
                    let mimeType = 'application/octet-stream';
                    if (ext === 'jpg' || ext === 'jpeg') mimeType = 'image/jpeg';
                    else if (ext === 'png') mimeType = 'image/png';
                    else if (ext === 'pdf') mimeType = 'application/pdf';
                    else if (ext === 'webp') mimeType = 'image/webp';
                    else if (rawBlob.type && rawBlob.type !== 'application/octet-stream') mimeType = rawBlob.type;

                    const typedBlob = new Blob([rawBlob], { type: mimeType });
                    const previewUrl = URL.createObjectURL(typedBlob);
                    blobUrlsRef.current.push(previewUrl);

                    return {
                      agentCustomerDocumentId: docId,
                      applicantSequence: doc.applicantSequence !== undefined ? doc.applicantSequence : (doc.ApplicantSequence !== undefined ? doc.ApplicantSequence : null),
                      applicationKYCDocumentId: doc.applicationKYCDocumentId || doc.ApplicationKYCDocumentId || doc.kycDocumentId || null,
                      kycDocumentId: doc.applicationKYCDocumentId || doc.ApplicationKYCDocumentId || doc.kycDocumentId || null,
                      documentTypeId: doc.documentTypeId ?? doc.DocumentTypeId ?? null,
                      documentTypeName: doc.documentTypeName || doc.DocumentTypeName || doc.customerDocumentTypeName || doc.CustomerDocumentTypeName || doc.documentType || '',
                      documentTypeCode: doc.documentTypeCode || doc.DocumentTypeCode || '',
                      customerDocumentTypeId: doc.customerDocumentTypeId ?? doc.CustomerDocumentTypeId ?? null,
                      customerDocumentTypeName: doc.customerDocumentTypeName || doc.CustomerDocumentTypeName || '',
                      customerDocumentTypeCode: doc.customerDocumentTypeCode || doc.CustomerDocumentTypeCode || '',
                      agentCustomerId: doc.agentCustomerId ?? doc.AgentCustomerId ?? null,
                      applicationProductDetailsId: doc.applicationProductDetailsId ?? doc.ApplicationProductDetailsId ?? null,
                      canonicalCategory: agentDocumentCategory(doc),
                      fileName,
                      filePath: doc.filePath,
                      fileType: isPdf ? 'pdf' : 'image',
                      previewUrl,
                      createdAt: doc.createdAt,
                      isActive: doc.isActive !== false,
                    };
                  }
                } catch (dlErr) {
                  console.error('Error downloading document for PDF View:', dlErr);
                }

                return {
                  agentCustomerDocumentId: docId,
                  applicantSequence: doc.applicantSequence !== undefined ? doc.applicantSequence : (doc.ApplicantSequence !== undefined ? doc.ApplicantSequence : null),
                  applicationKYCDocumentId: doc.applicationKYCDocumentId || doc.ApplicationKYCDocumentId || doc.kycDocumentId || null,
                  kycDocumentId: doc.applicationKYCDocumentId || doc.ApplicationKYCDocumentId || doc.kycDocumentId || null,
                  documentTypeId: doc.documentTypeId ?? doc.DocumentTypeId ?? null,
                  documentTypeName: doc.documentTypeName || doc.DocumentTypeName || doc.customerDocumentTypeName || doc.CustomerDocumentTypeName || doc.documentType || '',
                  documentTypeCode: doc.documentTypeCode || doc.DocumentTypeCode || '',
                  customerDocumentTypeId: doc.customerDocumentTypeId ?? doc.CustomerDocumentTypeId ?? null,
                  customerDocumentTypeName: doc.customerDocumentTypeName || doc.CustomerDocumentTypeName || '',
                  customerDocumentTypeCode: doc.customerDocumentTypeCode || doc.CustomerDocumentTypeCode || '',
                  agentCustomerId: doc.agentCustomerId ?? doc.AgentCustomerId ?? null,
                  applicationProductDetailsId: doc.applicationProductDetailsId ?? doc.ApplicationProductDetailsId ?? null,
                  canonicalCategory: agentDocumentCategory(doc),
                  fileName,
                  filePath: doc.filePath,
                  fileType: isPdf ? 'pdf' : 'image',
                  previewUrl: null,
                  createdAt: doc.createdAt,
                  isActive: doc.isActive !== false,
                };
              })
            );

            if (active && loaded.length > 0) {
              setDownloadedDocs(loaded);
            }
          }
        } catch (docErr) {
          if (active) {
            setDownloadedDocs([]);
            setDocumentsLoadError(docErr?.message || 'Application documents could not be loaded.');
          }
        } finally {
          if (active) {
            setIsDocsDownloading(false);
          }
        }
      } catch (err) {
        console.error('Error fetching PDF preview data:', err);
      } finally {
        if (active) {
          setIsMetadataLoading(false);
          setIsDocsDownloading(false);
          if (!proofsRequested) {
            setCustomerProofsLoadState('success');
            setCustomerProofsReady(true);
          }
        }
      }
    }

    loadAllData();

    return () => {
      active = false;
    };
  }, [applicationId, requestedProductDetailsId, documentsRetry, isRmApplicabilityPending, isRmApplicabilityError, isRmCollateralNotApplicable, rmApplicabilitySignature]);

  const [isGeneratingPdf, setIsGeneratingPdf] = useState(false);
  const [errorPopup, setErrorPopup] = useState(null);

  const fieldVerificationDisplayNames = useMemo(
    () => getFieldVerificationDisplayNames(fieldVerificationState.records),
    [fieldVerificationState.records],
  );
  const hasLegacyFieldVerification =
    fieldVerificationState.status === 'success' &&
    fieldVerificationState.records.length > 0 &&
    fieldVerificationDisplayNames.length === 0;
  const isFieldVerificationReady =
    isRmFieldVerificationNotApplicable
    || (
      fieldVerificationState.status === 'success' &&
      fieldVerificationState.productId === fieldVerificationProductId
    );

  const refData = appData.references || appData.sections?.references || {};
  const selectedReferenceProductId = positiveReferenceId(requestedProductDetailsId);
  const draftReferenceRows = [
    refData.reference1 || (Array.isArray(refData.references) ? refData.references[0] : null),
    refData.reference2 || (Array.isArray(refData.references) ? refData.references[1] : null),
  ].filter(Boolean);
  const draftReferenceProductId = positiveReferenceId(
    refData.applicationProductDetailsId
      ?? refData.ApplicationProductDetailsId
      ?? appData.applicationProductDetailsId
      ?? appData.ApplicationProductDetailsId,
  );
  const hasDraftReferenceValues = draftReferenceRows.some((reference) => (
    reference.dirty === true
    || reference.fullName
    || reference.mobileNo
    || reference.address
    || reference.relationship
  ));
  const canUseEditableDraftReferences = isRmContext
    && !isViewMode
    && hasDraftReferenceValues
    && (!selectedReferenceProductId
      || draftReferenceRows.some((reference) => reference.dirty === true))
    && (!selectedReferenceProductId
      || !draftReferenceProductId
      || draftReferenceProductId === selectedReferenceProductId);
  const referenceRows = canUseEditableDraftReferences
    ? draftReferenceRows
    : (referenceState.status === 'success' ? referenceState.references : []);
  const isReferenceDataReady = referenceState.status === 'success'
    || referenceState.status === 'draft'
    || canUseEditableDraftReferences;

  const isBasePdfMediaReady =
    !isMastersLoading &&
    !isMetadataLoading &&
    !isDocsDownloading &&
    !isCoPhotosLoading &&
    !isApplicantPhotoLoading &&
    customerProofsReady &&
    !isLoadingHistory &&
    isReferenceDataReady;
  // A PDF generated without the application's documents would misstate what was submitted.
  const isPdfMediaReady = isBasePdfMediaReady && isFieldVerificationReady && !documentsLoadError;
  const isPdfPreparationPending =
    !isBasePdfMediaReady ||
    fieldVerificationState.status === 'loading' ||
    (fieldVerificationState.status === 'success' && !isFieldVerificationReady);
  const pdfPreparationLabel = isLoadingHistory
    ? 'Loading Workflow History...'
    : referenceState.status === 'loading'
    ? 'Loading Reference Details...'
    : referenceState.status === 'error' && !canUseEditableDraftReferences
      ? 'Reference Details unavailable'
     : fieldVerificationState.status === 'loading'
    ? 'Loading Field Verification...'
    : fieldVerificationState.status === 'error'
       ? (isRmApplicabilityError ? 'Application applicability unavailable' : 'Field Verification unavailable')
      : 'Preparing documents...';

  // Global preparation loader lifecycle: displays existing Sivels global loader while documents/media prepare
  useEffect(() => {
    if (isPdfPreparationPending) {
      if (!prepTokenRef.current) {
        prepTokenRef.current = showLoader({
          message: 'Preparing application documents...',
          subMessage: 'Loading application details and verified attachments',
        });
      }
    } else {
      if (prepTokenRef.current) {
        hideLoader(prepTokenRef.current);
        prepTokenRef.current = null;
      }
    }

    return () => {
      if (prepTokenRef.current) {
        hideLoader(prepTokenRef.current);
        prepTokenRef.current = null;
      }
    };
  }, [isPdfPreparationPending, showLoader, hideLoader]);

  // Shared helper to generate jsPDF instance from DOM
  const generatePdfInstance = async () => {
    const element = pdfRef.current;
    if (!element) throw new Error('PDF container not found');

    // Ensure images are fully loaded and decoded before rendering canvas
    const imgElements = Array.from(element.querySelectorAll('img'));
    await Promise.all(
      imgElements.map(async (img) => {
        if (!img.complete) {
          await new Promise((resolve) => {
            img.onload = resolve;
            img.onerror = resolve;
          });
        }
        if (img.decode) {
          try {
            await img.decode();
          } catch {
            // Ignore decode errors if unsupported or already rendered
          }
        }
      })
    );

    const fullHeight = element.scrollHeight || element.offsetHeight || 3000;
    const fullWidth = element.scrollWidth || element.offsetWidth || 820;
    const captureOptions = {
      scale: 2,
      useCORS: true,
      allowTaint: true,
      logging: false,
      backgroundColor: '#ffffff',
      width: fullWidth,
      height: fullHeight,
      windowWidth: window.innerWidth,
      windowHeight: fullHeight,
      x: 0,
      y: 0,
      scrollX: 0,
      scrollY: 0,
      onclone: (clonedDoc) => {
        const clonedContainer = clonedDoc.querySelector('.pdf-container');
        if (clonedContainer) {
          clonedContainer.style.height = 'auto';
          clonedContainer.style.maxHeight = 'none';
          clonedContainer.style.overflow = 'visible';
          clonedContainer.style.position = 'static';
          clonedContainer.style.display = 'block';
        }
        const clonedPage = clonedDoc.querySelector('.pdf-page-continuous');
        if (clonedPage) {
          clonedPage.style.height = 'auto';
          clonedPage.style.maxHeight = 'none';
          clonedPage.style.overflow = 'visible';
          clonedPage.style.position = 'static';
          clonedPage.style.display = 'block';
        }

        const clonedHeight = Math.max(
          clonedContainer?.scrollHeight || 0,
          clonedPage?.scrollHeight || 0,
        );
        captureOptions.height = Math.max(fullHeight, clonedHeight);
      },
    };

    const canvas = await html2canvas(element, captureOptions);

    const imgData = canvas.toDataURL('image/jpeg', 0.98);

    const pdfWidth = 210; // 210mm
    const pdfHeight = (canvas.height * pdfWidth) / canvas.width;

    const pdf = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: [pdfWidth, pdfHeight],
      compress: true,
    });

    pdf.addImage(imgData, 'JPEG', 0, 0, pdfWidth, pdfHeight, undefined, 'FAST');

    return pdf;
  };

  // Compute Applicant (seq 0) & Co-Applicant (seq 1..N) signature box positions in PDF points.
  // RM signature block is intentionally excluded.
  const computeSignatureSlots = () => {
    const container = pdfRef.current;
    if (!container) return [];
    const containerRect = container.getBoundingClientRect();
    const containerWidth = containerRect.width || container.scrollWidth || 820;
    const PDF_WIDTH_PT = 595.28; // 210mm in PDF points
    const pxToPt = PDF_WIDTH_PT / containerWidth;

    const slotNodes = Array.from(container.querySelectorAll('[data-signature-slot]'));
    return slotNodes
      .map((node) => {
        const seq = Number(node.getAttribute('data-signature-slot'));
        if (!Number.isFinite(seq)) return null;
        const rect = node.getBoundingClientRect();
        return {
          applicantSequence: seq,
          page: 1,
          left: Math.round((rect.left - containerRect.left) * pxToPt),
          top: Math.round((rect.top - containerRect.top) * pxToPt),
          width: Math.max(120, Math.round(rect.width * pxToPt)),
          height: Math.max(36, Math.round(rect.height * pxToPt)),
        };
      })
      .filter(Boolean)
      .sort((a, b) => a.applicantSequence - b.applicantSequence);
  };

  // Store the generated application PDF against the current application. The PDF view
  // route parameter may be a customer/application key, so resolve the product ID from
  // the hydrated application/KYC data instead of hardcoding it.
  const saveApplicationPdfToServer = async (pdf, fileName) => {
    const productId =
      requestedProductDetailsId ||
      appData?.applicationProductDetailsId ||
      appData?.ApplicationProductDetailsId ||
      liveApplicantKyc?.applicationProductDetailsId ||
      liveApplicantKyc?.ApplicationProductDetailsId ||
      liveAllKycRecords?.find((row) => row?.applicationProductDetailsId || row?.ApplicationProductDetailsId)?.applicationProductDetailsId ||
      liveAllKycRecords?.find((row) => row?.applicationProductDetailsId || row?.ApplicationProductDetailsId)?.ApplicationProductDetailsId;
    const customerId =
      liveCustomer?.agentCustomerId ??
      liveCustomer?.AgentCustomerId ??
      appData?.agentCustomerId ??
      appData?.AgentCustomerId ??
      applicationId;
    const customerCode =
      liveCustomer?.customerCode ??
      liveCustomer?.CustomerCode ??
      appData?.customerCode ??
      appData?.CustomerCode;
    const rmContext = getCurrentRMContext();
    const uploadedBy = rmContext?.rmId ?? rmContext?.userId ?? localStorage.getItem('userId');

    if (!productId || !customerId || !customerCode) {
      throw new Error('Application details are incomplete. Please reload the application and try again.');
    }

    const signatureSlots = computeSignatureSlots();

    // Lookup existing APPLICATION_PDF → PUT; otherwise POST (same as Sanction/KFS).
    return approvalDocumentService.uploadApplicationDocument({
      pdf,
      fileName,
      applicationProductDetailsId: productId,
      agentCustomerId: customerId,
      customerCode,
      documentType: 'APPLICATION_PDF',
      uploadedBy,
      signatureSlotsJson: signatureSlots.length ? signatureSlots : undefined,
    });
  };

  // The server copy is created once by RM. Back Office can download the
  // generated view but must not attempt a second upload, which is rejected
  // by the backend with 403.
  const ensurePdfMutationAuthorized = async () => {
    if (isBackOfficeView || isViewMode) {
      throw new Error('This application PDF is in read-only mode.');
    }
    const latestEditState = await revalidateApplicationEditState(applicationId, requestedProductDetailsId);
    if (!isApplicationEditAllowed(latestEditState)) {
      invalidateApplicationEditState(applicationId, requestedProductDetailsId);
      throw new Error(getApplicationEditDeniedMessage(latestEditState));
    }
    return latestEditState;
  };

  // Generate continuous single long page PDF for local download only
  const handleDownloadPdf = async () => {
    if (!pdfRef.current || isGeneratingPdf || !isPdfMediaReady || pdfOperationLockRef.current) return;
    pdfOperationLockRef.current = true;
    setIsGeneratingPdf(true);
    setIsPdfSaving(false);

    try {
      await withLoading(async () => {
        const pdf = await generatePdfInstance();
        const fileName = `Loan_Application_${applicationId}.pdf`;
        pdf.save(fileName);
      }, { message: 'Generating application PDF...' });
    } catch (err) {
      console.error('Error generating PDF:', err);
      setErrorPopup({
        title: 'PDF download failed',
        message: extractApiErrorMessage(err, err?.message || 'Failed to generate or store the PDF. Please try again.'),
        variant: 'error',
      });
    } finally {
      setIsPdfSaving(false);
      setIsGeneratingPdf(false);
      pdfOperationLockRef.current = false;
    }
  };

  const currentRoleCode = getStoredRoleCode();
  const canReplaceApplicationPdf =
    Boolean(currentRoleCode) &&
    Array.isArray(permissions) &&
    currentRoleCode !== 'MAKER' &&
    can('DOCUMENTS.EDIT') &&
    canMutatePdfActions;

  const handleOpenPdfReplacement = () => {
    if (!canReplaceApplicationPdf || isGeneratingPdf || !isPdfMediaReady || pdfOperationLockRef.current) return;
    setShowPdfReplaceModal(true);
  };

  const handleConfirmPdfReplacement = async () => {
    if (!canReplaceApplicationPdf || isReplacingPdf || pdfOperationLockRef.current) return;
    pdfOperationLockRef.current = true;
    setIsReplacingPdf(true);
    setIsGeneratingPdf(true);
    setIsPdfSaving(true);

    try {
      await withLoading(async () => {
        if (isRmContext) await ensurePdfMutationAuthorized();
        const pdf = await generatePdfInstance();
        const fileName = `Loan_Application_${applicationId}.pdf`;
        await saveApplicationPdfToServer(pdf, fileName);
        setShowPdfReplaceModal(false);
        setErrorPopup({
          title: 'Application PDF changed',
          message: 'The stored application PDF was changed successfully.',
          variant: 'success',
        });
      }, { message: 'Changing stored application PDF...' });
    } catch (err) {
      console.error('Error replacing application PDF:', err);
      setErrorPopup({
        title: 'PDF change failed',
        message: extractApiErrorMessage(err, err?.message || 'Failed to change the stored application PDF. Please try again.'),
        variant: 'error',
      });
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // Generate PDF and persist file path via ApplicationDocuments API
  const handleSavePdf = async () => {
    if (!canMutatePdfActions || !pdfRef.current || isGeneratingPdf || !isPdfMediaReady) return;
    setIsGeneratingPdf(true);
    setIsPdfSaving(true);

    try {
      await withLoading(async () => {
        if (isRmContext) await ensurePdfMutationAuthorized();
        const pdf = await generatePdfInstance();
        const fileName = `Loan_Application_${applicationId}.pdf`;
        await saveApplicationPdfToServer(pdf, fileName);
      }, { message: 'Saving application PDF...' });
    } catch (err) {
      console.error('Error saving PDF:', err);
      setErrorPopup({
        title: 'PDF save failed',
        message: err?.message || 'Failed to save PDF. Please try again.',
        variant: 'error',
      });
    } finally {
      setIsPdfSaving(false);
      setIsGeneratingPdf(false);
      setIsReplacingPdf(false);
      pdfOperationLockRef.current = false;
    }
  };

  // Generate and share PDF via native Web Share API with download fallback
  const handleSharePdf = async () => {
    if (!pdfRef.current || isGeneratingPdf || !isPdfMediaReady || pdfOperationLockRef.current) return;
    pdfOperationLockRef.current = true;
    setIsGeneratingPdf(true);

    try {
      const pdf = await generatePdfInstance();
      const fileName = `Loan_Application_${applicationId}.pdf`;
      const pdfBlob = pdf.output('blob');
      const pdfFile = new File([pdfBlob], fileName, { type: 'application/pdf' });

      // Runtime feature detection for Web Share API and PDF file sharing support
      const canShareFiles =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [pdfFile] });

      if (canShareFiles) {
        try {
          await navigator.share({
            files: [pdfFile],
            title: 'Loan Application',
            text: 'Loan Application PDF',
          });
        } catch (shareErr) {
          if (shareErr.name === 'AbortError') {
            // User cancelled or closed the native share sheet - do not show error or auto-download
            return;
          }
          throw shareErr;
        }
      } else {
        // Fallback for unsupported browsers: download the already generated PDF and inform user
        pdf.save(fileName);
        setErrorPopup({
          title: 'Direct File Sharing Unsupported',
          message:
            'Direct file sharing is not supported in this browser. The PDF has been downloaded so you can share it manually.',
          variant: 'info',
        });
      }
    } catch (err) {
      console.error('Error sharing PDF:', err);
      setErrorPopup({
        title: 'Sharing failed',
        message: 'Failed to share PDF. Please try downloading it instead.',
        variant: 'error',
      });
    } finally {
      setIsGeneratingPdf(false);
      pdfOperationLockRef.current = false;
    }
  };

  // Master resolvers
  const resolveSourcingChannel = (val, name) => resolveFromMaster(val, masterMaps.sourcingChannels, name, isMastersLoading);
  const resolveLoanProduct = (val, name) => {
    const res = resolveFromMaster(val, masterMaps.loanProducts, name || appData.loanProductDisplay, isMastersLoading);
    return res === '-' ? (appData.loanProductDisplay || '-') : res;
  };
  const resolveLoanVariation = (val, name) => {
    if (val === null || val === undefined || String(val).trim() === '') return '';
    const res = resolveFromMaster(val, masterMaps.loanVariations, name, isMastersLoading);
    return res === '-' ? '' : res;
  };
  const resolveTitle = (val, name) => resolveFromMaster(val, masterMaps.titles, name, isMastersLoading);
  const resolveGender = (val, name) => resolveFromMaster(val, masterMaps.genders, name, isMastersLoading);
  const resolveCategory = (val, name) => resolveFromMaster(val, masterMaps.castes, name, isMastersLoading);
  const resolveReligion = (val, name) => resolveFromMaster(val, masterMaps.religions, name, isMastersLoading);
  const resolveMaritalStatus = (val, name) => resolveFromMaster(val, masterMaps.maritalStatuses, name, isMastersLoading);
  const resolveRelationship = (val, name) => resolveFromMaster(val, masterMaps.relationships, name, isMastersLoading);
  const resolveVerification = (val, name) => {
    if (val === null || val === undefined || String(val).trim() === '') return 'Verified';
    const res = resolveFromMaster(val, masterMaps.verifications, name, isMastersLoading);
    return res === '-' ? 'Verified' : res;
  };
  const resolveDocType = (val, name) => {
    if (val === null || val === undefined || String(val).trim() === '') return '';
    const res = resolveFromMaster(val, masterMaps.documentTypes, name, isMastersLoading);
    return res === '-' ? '' : res;
  };
  const resolveBank = (val, name) => resolveFromMaster(val, masterMaps.banks, name, isMastersLoading);
  const resolveProperty = (val, name) => resolveFromMaster(val, masterMaps.properties, name, isMastersLoading);
  const resolvePropertyUsage = (val, name) => resolveFromMaster(val, masterMaps.propertyUsages, name, isMastersLoading);
  const resolveEmploymentType = (val, name) => resolveFromMaster(val, masterMaps.employmentTypes, name, isMastersLoading);
  const resolveEducation = (val, name) => resolveFromMaster(val, masterMaps.educations, name, isMastersLoading);
  const resolveIndustryType = (val, name) => {
    const res = resolveFromMaster(val, masterMaps.industryTypes, name, isMastersLoading);
    return res || '-';
  };
  const resolveCity = (val, name) => {
    const res = resolveFromMaster(val, masterMaps.cities, name, isMastersLoading);
    return res === '-' ? '' : res;
  };
  const resolveState = (val, name) => {
    const res = resolveFromMaster(val, masterMaps.states, name, isMastersLoading);
    return res === '-' ? '' : res;
  };

  const formatCurrencyOrDash = (val) => {
    if (val === null || val === undefined || val === '') return '-';
    const num = Number(val);
    if (isNaN(num)) return val;
    return `Rs. ${num.toLocaleString('en-IN')}`;
  };

  const formatExperience = (exp) => {
    if (exp === null || exp === undefined || exp === '') return '-';
    const num = Number(exp);
    return !isNaN(num) ? `${num} Years` : `${exp} Years`;
  };

  const personalData = appData.registration?.personalInformation || appData.sections?.personalInformation || {};
  const draftApplicant = personalData.applicant || {};
  const draftCoApplicants = Array.isArray(personalData.coApplicants) ? personalData.coApplicants : [];

  const applicant = useMemo(() => {
    const base = { ...draftApplicant };
    if (livePersonal?.applicant) {
      Object.entries(livePersonal.applicant).forEach(([k, v]) => {
        if (v !== '' && v !== null && v !== undefined) {
          base[k] = v;
        }
      });
    }
    return base;
  }, [draftApplicant, livePersonal]);

  const kycData = appData.kycDocuments || appData.sections?.kycDocuments || {};

  // Dynamic Co-Applicants Resolution using explicit count first
  const explicitCoApplicantCount =
    appData?.coApplicantsCount !== undefined &&
    appData?.coApplicantsCount !== null &&
    appData?.coApplicantsCount !== ''
      ? Number(appData.coApplicantsCount)
      : (appData?.noOfCoApplicants !== undefined &&
         appData?.noOfCoApplicants !== null &&
         appData?.noOfCoApplicants !== ''
        ? Number(appData.noOfCoApplicants)
        : null);

  const applicantCount =
    explicitCoApplicantCount !== null && Number.isFinite(explicitCoApplicantCount)
      ? Math.max(0, explicitCoApplicantCount)
      : Math.max(
          getApplicantCount(appData),
          liveKycCoApplicants.length,
          Array.isArray(kycData.coApplicants) ? kycData.coApplicants.length : 0,
          draftCoApplicants.length,
          livePersonal?.coApplicants?.length || 0
        );

  const coApplicants = useMemo(() => {
    return Array.from({ length: applicantCount }, (_, i) => {
      const draftCo = draftCoApplicants[i] || {};
      const liveCo = livePersonal?.coApplicants?.[i] || {};
      const merged = { ...draftCo };
      Object.entries(liveCo).forEach(([k, v]) => {
        if (v !== '' && v !== null && v !== undefined) {
          merged[k] = v;
        }
      });
      return merged;
    });
  }, [applicantCount, draftCoApplicants, livePersonal]);

  const hasCoApplicants = applicantCount > 0;

  const pdfCustomerId =
    liveCustomer?.agentCustomerId ??
    liveCustomer?.AgentCustomerId ??
    appData?.agentCustomerId ??
    appData?.AgentCustomerId ??
    applicationId;
  const pdfProductId = requestedProductDetailsId
    || appData?.applicationProductDetailsId
    || appData?.ApplicationProductDetailsId
    || '';

  const coApplicantIdentityDescriptors = useMemo(() => (
    coApplicants.map((coApplicant) => {
      const rawSequence = readPdfApplicantSequence(coApplicant);
      const sequence = rawSequence !== null && rawSequence !== undefined && String(rawSequence).trim() !== ''
        && Number.isFinite(Number(rawSequence))
        ? Number(rawSequence)
        : null;
      return {
        sequence,
        kycId: readPdfExplicitKycDocumentId(coApplicant),
        personalIdentityId: readPdfPersonalIdentityId(coApplicant),
      };
    })
  ), [coApplicants]);

  const coApplicantKycIdentityRows = useMemo(() => {
    const authoritativeRows = (Array.isArray(liveAllKycRecords) ? liveAllKycRecords : [])
      .filter((row) => {
        const rowSequence = readPdfApplicantSequence(row);
        return rowSequence !== null
          && rowSequence !== undefined
          && String(rowSequence).trim() !== ''
          && Number(rowSequence) > 0
          && isExactPdfKycIdentityRow(row, {
            customerId: pdfCustomerId,
            productId: pdfProductId,
            sequence: rowSequence,
          });
      });

    return coApplicantIdentityDescriptors.map((descriptor) => {
      let candidates = [];
      const descriptorKycId = descriptor.kycId;
      const descriptorPersonalId = descriptor.personalIdentityId;

      // Prefer an explicit persisted KYC link. If the same DTO also exposes a
      // sequence, both identity fields must agree with the selected row.
      if (descriptorKycId !== null && descriptorKycId !== undefined && String(descriptorKycId).trim() !== '') {
        candidates = authoritativeRows.filter((row) => (
          String(readPdfKycDocumentId(row)) === String(descriptorKycId)
          && (descriptor.sequence === null || Number(readPdfApplicantSequence(row)) === descriptor.sequence)
        ));
      } else if (descriptorPersonalId !== null && descriptorPersonalId !== undefined && String(descriptorPersonalId).trim() !== '') {
        candidates = authoritativeRows.filter((row) => (
          String(readPdfPersonalIdentityId(row)) === String(descriptorPersonalId)
          && (descriptor.sequence === null || Number(readPdfApplicantSequence(row)) === descriptor.sequence)
        ));
      } else if (descriptor.sequence !== null && descriptor.sequence > 0) {
        candidates = authoritativeRows.filter((row) => Number(readPdfApplicantSequence(row)) === descriptor.sequence);
      }

      // Multiple active identity rows are ambiguous. A missing persisted identity
      // is also unresolved; never infer sequence 1 from the display index.
      return candidates.length === 1 ? candidates[0] : null;
    });
  }, [coApplicantIdentityDescriptors, liveAllKycRecords, pdfCustomerId, pdfProductId]);

  const coApplicantKycIds = useMemo(() => coApplicantKycIdentityRows.map((liveKyc) => (
    liveKyc?.applicationKYCDocumentId ||
    liveKyc?.ApplicationKYCDocumentId ||
    liveKyc?.kycDocumentId ||
    liveKyc?.KycDocumentId ||
    liveKyc?.id ||
    liveKyc?.Id ||
    null
  )), [coApplicantKycIdentityRows]);

  // Resolve exactly one active, non-tuple Applicant KYC identity for the
  // selected customer/product. Draft identity rows are not authoritative here.
  const applicantKycIdentityRows = useMemo(() => (
    (Array.isArray(liveAllKycRecords) ? liveAllKycRecords : [])
      .filter((row) => {
        if (!row || row.isActive === false || row.IsActive === false) return false;
        if (isApplicantDocumentTuple(row) || isGuarantorDocument(row)) return false;
        const rowProductId = readPdfKycField(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
        const rowSequence = readPdfKycField(row, 'applicantSequence', 'ApplicantSequence');
        return String(rowProductId ?? '') === String(pdfProductId)
          && rowSequence !== '' && rowSequence !== null && rowSequence !== undefined
          && Number(rowSequence) === 0;
      })
  ), [liveAllKycRecords, pdfProductId]);

  const applicantKycCandidates = useMemo(() => (
    applicantKycIdentityRows
      .filter((row) => isExactPdfKycIdentityRow(row, {
        customerId: pdfCustomerId,
        productId: pdfProductId,
        sequence: 0,
      }))
  ), [applicantKycIdentityRows, pdfCustomerId, pdfProductId]);

  const resolvedApplicantKyc = applicantKycIdentityRows.length === 1 && applicantKycCandidates.length === 1
    ? applicantKycCandidates[0]
    : null;

  const applicantProfilePath = useMemo(() => {
    return (
      resolvedApplicantKyc?.profileImagePath ||
      resolvedApplicantKyc?.ProfileImagePath ||
      null
    );
  }, [resolvedApplicantKyc]);

  const agentApplicantPhotoDoc = useMemo(() => {
    if (!Array.isArray(downloadedDocs) || downloadedDocs.length === 0) return null;

    const candidates = downloadedDocs.filter((doc) => {
      if (!doc || doc.isActive === false || isGuarantorDocument(doc)) return false;
      const sequence = doc.applicantSequence ?? doc.ApplicantSequence;
      if (sequence !== null && sequence !== undefined && sequence !== '' && Number(sequence) !== 0) return false;
      const rowCustomerId = doc.agentCustomerId ?? doc.AgentCustomerId;
      const rowProductId = doc.applicationProductDetailsId ?? doc.ApplicationProductDetailsId;
      if (String(rowCustomerId ?? '') !== String(pdfCustomerId)) return false;
      // Explicit null is the supported shared-document value. A non-null
      // product must match the selected application product exactly.
      if (rowProductId !== null && rowProductId !== undefined && rowProductId !== ''
        && String(rowProductId) !== String(pdfProductId)) return false;
      return isProfileCategoryValue(doc.documentTypeCode)
        || isProfileCategoryValue(doc.documentTypeName)
        || isProfileCategoryValue(doc.customerDocumentTypeCode)
        || isProfileCategoryValue(doc.customerDocumentTypeName)
        || isAgentProfileDocument(doc, masterMaps.documentTypes);
    });

    // The selected-product loader has already resolved current lineage. Never
    // choose between multiple independent current profile records.
    return candidates.length === 1 ? candidates[0] : null;
  }, [downloadedDocs, masterMaps.documentTypes, pdfCustomerId, pdfProductId]);

  // Resolve the canonical Applicant profile first. Agent fallback is permitted only
  // after the product-scoped KYC source confirms that no canonical photo exists.
  useEffect(() => {
    let isMounted = true;
    let currentObjectUrl = null;

    setApplicantPhotoUrl(null);
    setAgentApplicantPhotoUrl(null);
    setCanonicalApplicantPhotoState('unresolved');

    if (applicantKycMetadataState === 'loading') {
      setIsApplicantPhotoLoading(true);
      return () => {
        isMounted = false;
      };
    }

    if (applicantKycMetadataState === 'failed') {
      setIsApplicantPhotoLoading(false);
      setCanonicalApplicantPhotoState('failed');
      return;
    }

    setIsApplicantPhotoLoading(true);
    const token = getAccessToken();
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    const loadAgentPhotoFallback = async () => {
      if (!agentApplicantPhotoDoc) {
        setCanonicalApplicantPhotoState('absent');
        setIsApplicantPhotoLoading(false);
        return;
      }

      const agentDocumentId = agentApplicantPhotoDoc.agentCustomerDocumentId
        ?? agentApplicantPhotoDoc.AgentCustomerDocumentId
        ?? agentApplicantPhotoDoc.id
        ?? agentApplicantPhotoDoc.Id;
      if (agentDocumentId === null || agentDocumentId === undefined || agentDocumentId === '') {
        setCanonicalApplicantPhotoState('failed');
        setIsApplicantPhotoLoading(false);
        return;
      }

      if (agentApplicantPhotoDoc.previewUrl) {
        setAgentApplicantPhotoUrl(agentApplicantPhotoDoc.previewUrl);
        setCanonicalApplicantPhotoState('absent');
        setIsApplicantPhotoLoading(false);
        return;
      }

      try {
        const photo = await fetchDocumentBlobWithMeta(
          `${API_BASE}/AgentCustomerDocument/download/${encodeURIComponent(agentDocumentId)}`,
          headers,
          agentApplicantPhotoDoc.fileName || 'Applicant_Profile',
        );
        if (photo?.url && !isMounted) {
          URL.revokeObjectURL(photo.url);
          return;
        }
        if (!photo?.url || photo.isPdf) {
          if (photo?.url) URL.revokeObjectURL(photo.url);
          if (isMounted) setCanonicalApplicantPhotoState('failed');
          return;
        }
        currentObjectUrl = photo.url;
        blobUrlsRef.current.push(currentObjectUrl);
        if (isMounted) {
          setAgentApplicantPhotoUrl(currentObjectUrl);
          setCanonicalApplicantPhotoState('absent');
        }
      } catch (err) {
        console.warn(`Could not download Agent profile document ${agentDocumentId}:`, err);
        if (isMounted) setCanonicalApplicantPhotoState('failed');
      } finally {
        if (isMounted) setIsApplicantPhotoLoading(false);
      }
    };

    async function loadApplicantPhoto() {
      if (!resolvedApplicantKyc) {
        // No row is a confirmed canonical-photo absence only when the product
        // metadata was successfully loaded. Multiple rows are ambiguous and
        // must fail closed so an Agent image cannot mask the ambiguity.
        if (applicantKycCandidates.length > 1 || applicantKycIdentityRows.length > applicantKycCandidates.length) {
          if (isMounted) {
            setCanonicalApplicantPhotoState('failed');
            setIsApplicantPhotoLoading(false);
          }
          return;
        }
        if (isMounted) await loadAgentPhotoFallback();
        return;
      }

      const cleanPath = String(applicantProfilePath || '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');
      if (!cleanPath) {
        if (isMounted) await loadAgentPhotoFallback();
        return;
      }

      try {
        // The canonical KYC photo is identified by its persisted path. Do not
        // substitute an ID-based profile endpoint or a different document.
        const photo = await fetchDocumentBlobWithMeta(
          `${API_BASE}/ApplicationKYCDocuments/download?path=${encodeURIComponent(cleanPath)}`,
          headers,
          cleanPath,
        );
        if (photo?.url && !isMounted) {
          URL.revokeObjectURL(photo.url);
          return;
        }
        if (photo?.url && isMounted) {
          currentObjectUrl = photo.url;
          blobUrlsRef.current.push(currentObjectUrl);
          setApplicantPhotoUrl(currentObjectUrl);
          setCanonicalApplicantPhotoState('available');
        } else if (isMounted) {
          // A known canonical path whose download failed is not absence; do
          // not fall back to an Agent document in this case.
          setCanonicalApplicantPhotoState('failed');
        }
      } catch (err) {
        console.warn(`Could not download applicant profile by path ${cleanPath}:`, err);
        if (isMounted) setCanonicalApplicantPhotoState('failed');
      }
      if (isMounted) setIsApplicantPhotoLoading(false);
    }

    loadApplicantPhoto();

    return () => {
      isMounted = false;
      if (currentObjectUrl) {
        try {
          URL.revokeObjectURL(currentObjectUrl);
        } catch {
          // ignore
        }
        blobUrlsRef.current = blobUrlsRef.current.filter((url) => url !== currentObjectUrl);
      }
    };
  }, [agentApplicantPhotoDoc, applicantKycCandidates, applicantKycIdentityRows, applicantKycMetadataState, applicantProfilePath, resolvedApplicantKyc]);

  // Fetch each co-applicant photo from the canonical KYC path first. When the
  // exact KYC identity row authoritatively has no profile path, use the
  // matching CustomerDocumentProof Profile Photo only after its master-backed
  // ownership and proof classification have been validated.
  useEffect(() => {
    if (!hasCoApplicants) {
      setCoApplicantPhotos({});
      setIsCoPhotosLoading(false);
      return;
    }

    if (!customerProofsReady || customerProofsLoadState === 'loading') {
      setIsCoPhotosLoading(true);
      return;
    }

    const validRows = coApplicantKycIdentityRows
      .map((row) => ({ row, identityKey: getPdfKycPhotoIdentityKey(row) }))
      .filter(({ identityKey }) => Boolean(identityKey));
    if (validRows.length === 0) {
      setCoApplicantPhotos({});
      setIsCoPhotosLoading(false);
      return;
    }

    setIsCoPhotosLoading(true);
    let isMounted = true;
    const currentObjectUrls = [];
    const token = getAccessToken();
    const headers = {};
    if (token) headers['Authorization'] = `Bearer ${token}`;

    Promise.allSettled(validRows.map(async ({ row, identityKey }) => {
      const storedPath = String(row.profileImagePath ?? row.ProfileImagePath ?? '')
        .trim()
        .replace(/\\/g, '/')
        .replace(/^\/+/, '');

      let photo;
      if (storedPath) {
        // A present canonical path is authoritative. If its download fails,
        // do not substitute a CustomerDocumentProof image.
        photo = await fetchDocumentBlobWithMeta(
          `${API_BASE}/ApplicationKYCDocuments/download?path=${encodeURIComponent(storedPath)}`,
          headers,
          storedPath,
        );
      } else {
        const sequence = Number(readPdfApplicantSequence(row));
        const matchingProofs = customerProofs.filter((proof) => (
          proof
          && proof.id !== null
          && proof.id !== undefined
          && String(proof.agentCustomerId ?? '') === String(pdfCustomerId)
          && String(proof.applicationProductDetailsId ?? '') === String(pdfProductId)
          && proof.guarantorId === null
          && Number(proof.applicantSequence) === sequence
          && isProfileProofName(proof.proofName)
          && isSupportedProfileImageProof(proof)
        ));

        // Ambiguous proof metadata must fail closed; never choose by filename,
        // documentTypeId, MIME type alone or upload order.
        if (matchingProofs.length !== 1) return null;
        const proof = matchingProofs[0];
        const result = await downloadCustomerDocumentProof(proof.id);
        if (!result?.blob) return null;
        const contentType = String(result.contentType || proof.contentType || '').toLowerCase();
        if (!contentType.startsWith('image/')) return null;
        const typedBlob = new Blob([result.blob], { type: contentType });
        photo = { url: URL.createObjectURL(typedBlob) };
      }

      if (photo?.url && !isMounted) {
        URL.revokeObjectURL(photo.url);
        return null;
      }
      if (!photo?.url || !isMounted) return null;
      return { identityKey, objectUrl: photo.url };
    })).then((results) => {
      if (!isMounted) {
        results.forEach((result) => {
          if (result.status === 'fulfilled' && result.value?.objectUrl) {
            URL.revokeObjectURL(result.value.objectUrl);
          }
        });
        return;
      }
      const next = {};
      results.forEach((result) => {
        if (result.status === 'fulfilled' && result.value?.objectUrl) {
          const { identityKey, objectUrl } = result.value;
          if (!identityKey) {
            URL.revokeObjectURL(objectUrl);
            return;
          }
          blobUrlsRef.current.push(objectUrl);
          currentObjectUrls.push(objectUrl);
          next[identityKey] = objectUrl;
        }
      });
      setCoApplicantPhotos(next);
      setIsCoPhotosLoading(false);
    });

    return () => {
      isMounted = false;
      currentObjectUrls.forEach((objectUrl) => {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
      });
      blobUrlsRef.current = blobUrlsRef.current.filter((url) => !currentObjectUrls.includes(url));
    };
  }, [
    customerProofs,
    customerProofsLoadState,
    customerProofsReady,
    hasCoApplicants,
    coApplicantKycIdentityRows,
    pdfCustomerId,
    pdfProductId,
  ]);

  const rawAddress = appData.addressDetails || appData.sections?.addressDetails || {};
  const rawAddressApplicant = rawAddress.applicant || {};
  const liveAddressApplicant = liveAddress?.applicant || {};
  const mergeResolvedAddress = (live, draft) => live?.__currentAddressResolved
    ? live
    : mergeNonEmpty(live, draft);
  const mergedAddressApplicant = mergeResolvedAddress(liveAddressApplicant, rawAddressApplicant);

  const addressData = {
    applicant: mergedAddressApplicant,
    coApplicants: Array.from({ length: applicantCount }, (_, i) => {
      const draftAddrCo = rawAddress.coApplicants?.[i] || {};
      const liveAddrCo = liveAddress?.coApplicants?.[i] || {};
      return mergeResolvedAddress(liveAddrCo, draftAddrCo);
    }),
  };
  
  const rawEmp = appData.employmentIncome || appData.sections?.employmentIncome || {};
  const rawEmpApplicant = rawEmp.applicant || {};
  const liveEmpApplicant = liveEmployment?.applicant || {};
  const mergedEmpApplicant = mergeNonEmpty(liveEmpApplicant, rawEmpApplicant);

  const empData = {
    applicant: mergedEmpApplicant,
    coApplicants: Array.from({ length: applicantCount }, (_, i) => {
      const draftEmpCo = rawEmp.coApplicants?.[i] || {};
      const liveEmpCo = liveEmployment?.coApplicants?.[i] || {};
      return mergeNonEmpty(liveEmpCo, draftEmpCo);
    }),
  };

  const rawBank = appData.bankExistingLoans || appData.sections?.bankExistingLoans || {};
  const rawBankApplicantPrimary = rawBank.applicant?.primaryBank || rawBank.primaryBank || {};
  const rawBankApplicantOther = rawBank.applicant?.otherBank || rawBank.otherBank || {};
  const liveBankApplicantPrimary = liveBank?.applicant?.primaryBank || liveBank?.primaryBank || {};
  const liveBankApplicantOther = liveBank?.applicant?.otherBank || liveBank?.otherBank || {};

  const mergedBankApplicantPrimary = mergeNonEmpty(liveBankApplicantPrimary, rawBankApplicantPrimary);
  const mergedBankApplicantOther = mergeNonEmpty(liveBankApplicantOther, rawBankApplicantOther);

  const bankData = {
    applicant: {
      primaryBank: mergedBankApplicantPrimary,
      otherBank: mergedBankApplicantOther,
    },
    primaryBank: mergedBankApplicantPrimary,
    otherBank: mergedBankApplicantOther,
    coApplicants: Array.from({ length: applicantCount }, (_, i) => {
      const draftCo = rawBank.coApplicants?.[i] || {};
      const liveCo = liveBank?.coApplicants?.[i] || {};
      return {
        primaryBank: mergeNonEmpty(liveCo?.primaryBank, draftCo?.primaryBank),
        otherBank: mergeNonEmpty(liveCo?.otherBank, draftCo?.otherBank),
      };
    }),
  };
  const colData = appData.collateral || appData.sections?.collateral || appData.collateralDetails || appData.sections?.collateralDetails || {};

  const resolveCollateralList = () => {
    // 1. Live collateral from API if available
    if (Array.isArray(liveCollateral) && liveCollateral.length > 0) {
      return liveCollateral;
    }

    // 2. Extract from local / hydrated draft store
    const colSource = appData.collateral || appData.sections?.collateral || appData.collateralDetails || appData.sections?.collateralDetails || {};

    const rawList = [];

    const hasP1 =
      colSource.propertyOne &&
      (colSource.propertyOne.typeOfProperty ||
        colSource.propertyOne.propertyId ||
        colSource.propertyOne.locationAddress ||
        colSource.propertyOne.estimatedValue);
    if (hasP1) {
      rawList.push(colSource.propertyOne);
    }

    const hasP2 =
      colSource.propertyTwo &&
      (colSource.propertyTwo.typeOfProperty ||
        colSource.propertyTwo.propertyId ||
        colSource.propertyTwo.locationAddress ||
        colSource.propertyTwo.estimatedValue);
    if (hasP2) {
      rawList.push(colSource.propertyTwo);
    }

    if (Array.isArray(colSource.properties) && colSource.properties.length > 0) {
      colSource.properties.forEach((p) => rawList.push(p));
    }
    if (Array.isArray(colSource) && colSource.length > 0) {
      colSource.forEach((p) => rawList.push(p));
    }

    if (
      rawList.length === 0 &&
      (colSource.propertyType ||
        colSource.typeOfProperty ||
        colSource.propertyId ||
        colSource.locationAddress ||
        colSource.propertyAddress ||
        colSource.estimatedValue ||
        colSource.estimatedMarketValue)
    ) {
      rawList.push(colSource);
    }

    return rawList.map((item) => ({
      applicationCollateralDetailsId: item.applicationCollateralDetailsId ?? item.ApplicationCollateralDetailsId ?? null,
      typeOfProperty: item.typeOfProperty ?? item.propertyId ?? item.PropertyId ?? item.propertyType ?? item.PropertyType ?? '',
      usage: item.usage ?? item.propertyUsageId ?? item.PropertyUsageId ?? item.propertyUsage ?? item.PropertyUsage ?? '',
      locationAddress: item.locationAddress || item.LocationAddress || item.propertyAddress || item.PropertyAddress || '',
      estimatedValue: item.estimatedValue ?? item.EstimatedValue ?? item.estimatedMarketValue ?? item.EstimatedMarketValue ?? '',
      propertyName: item.propertyName ?? item.PropertyName ?? '',
      propertyUsageName: item.propertyUsageName ?? item.PropertyUsageName ?? '',
    }));
  };

  const collateralList = isRmCollateralNotApplicable ? [] : resolveCollateralList();
  const sourcingData = appData.sourcing || appData.sections?.sourcing || {};
  const declarationData = appData.declaration || appData.sections?.declaration || {};

  const ownership = useMemo(() => {
    return resolveApplicationOwnership({
      ...appData,
      ...(liveCustomer || {}),
      rmName: liveRM?.name || appData?.rmName,
      rmCode: liveRM?.employeeId || appData?.rmCode,
      agentName: liveRM?.agentName || liveCustomer?.agentName || appData?.agentName,
      agentId: liveRM?.agentId ?? liveCustomer?.agentId ?? appData?.agentId,
      createdByRole: liveCustomer?.createdByRole || appData?.createdByRole,
    });
  }, [appData, liveCustomer, liveRM]);

  // Resolved Customer Header Info
  const customerDisplayName =
    composeFullName(applicant) ||
    liveCustomer?.fullName ||
    liveCustomer?.customerName ||
    appData.customerName ||
    '';

  const resolvedApplicantName = customerDisplayName || 'Applicant';
  const resolvedCustomerCode =
    String(liveCustomer?.customerCode || liveCustomer?.CustomerCode || '').trim() || 'N/A';
  const resolvedApplicantDisplayId = applicationDisplayId || buildApplicationDisplayId(appData, applicationId) || applicationId || '-';

  const loanAmount = appData.loanAmount || liveCustomer?.expectedLoanAmount || '';
  const loanTenure = appData.loanTenureMonths || appData.loanTenure || '';

  // Resolved RM Info
  const resolvedRMName =
    liveRM?.name ||
    (ownership.rmName && ownership.rmName !== '—' ? ownership.rmName : '') ||
    appData.rmName ||
    '-';

  const resolvedEmployeeId =
    liveRM?.employeeId ||
    appData.rmCode ||
    appData.RmCode ||
    appData.RMCode ||
    '-';

  // Resolved Agent / Sourcing Info
  const isAgentCreated = Boolean(ownership.isAgentCreated);
  const resolvedAgentName =
    (ownership.agentName && ownership.agentName !== '—' && ownership.agentName !== 'Direct (RM)' ? ownership.agentName : '') ||
    liveRM?.agentName ||
    liveCustomer?.agentName ||
    appData.agentName ||
    '-';

  const resolvedAgentCode =
    appData.agentCode ||
    appData.AgentCode ||
    liveCustomer?.agentCode ||
    liveCustomer?.AgentCode ||
    '-';

  const resolvedSourceType = isAgentCreated ? 'Field Agent' : 'RM';

  // Resolved RM Signature
  const resolvedRMSignature = resolvedRMName || appData.rmName || '-';

  const effectiveDocs = downloadedDocs;

  const applicantDocs = useMemo(() => {
    return effectiveDocs.filter((d) => {
      const seq = Number(d.applicantSequence);
      if (!isNaN(seq) && seq > 0) return false;
      const kycId = d.applicationKYCDocumentId || d.kycDocumentId;
      if (kycId && coApplicantKycIds.some((cId) => cId && String(cId) === String(kycId))) return false;
      return true;
    });
  }, [effectiveDocs, coApplicantKycIds]);

  const coApplicantDocsMap = useMemo(() => {
    const map = {};
    coApplicants.forEach((_, idx) => {
      const targetSeq = idx + 1;
      const targetKycId = coApplicantKycIds[idx];
      map[idx] = effectiveDocs.filter((d) => {
        const seq = Number(d.applicantSequence);
        if (!isNaN(seq) && seq === targetSeq) return true;
        const kycId = d.applicationKYCDocumentId || d.kycDocumentId;
        if (targetKycId && kycId && String(kycId) === String(targetKycId)) return true;
        return false;
      });
    });
    return map;
  }, [effectiveDocs, coApplicants, coApplicantKycIds]);

  // Alias retained for the existing document-name rendering paths.
  const clientPhotoDoc = agentApplicantPhotoDoc || {};

  // A canonical KYC profile is authoritative. The Agent document is only a
  // fallback when no product-scoped Applicant KYC profile identity exists.
  const canUseAgentApplicantPhotoFallback = canonicalApplicantPhotoState === 'absent';

  const getCollectedDocumentNames = (person = {}, documents = [], isCoApplicant = false, coIndex = null) => {
    const names = [];

    const normalizeBadgeName = (raw) => {
      if (!raw || typeof raw !== 'string') return '';
      const s = raw.trim();
      if (!s) return '';

      // Strictly reject raw filenames, paths, UUIDs, or numeric IDs
      if (
        s.includes('/') ||
        s.includes('\\') ||
        /\.(png|jpg|jpeg|pdf|webp|doc|docx|zip|rar|7z)$/i.test(s) ||
        /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}/i.test(s) ||
        /^\d+$/.test(s)
      ) {
        return '';
      }

      const lower = s.toLowerCase();
      if (
        lower === 'aadhaar' ||
        lower === 'aadhaar card' ||
        lower === 'aadhaar proof' ||
        lower === 'aadhar' ||
        lower === 'aadhar card' ||
        lower === 'aadhar proof' ||
        lower.includes('aadhaar') ||
        lower.includes('aadhar')
      ) {
        return 'Aadhaar';
      }
      if (
        lower === 'pan' ||
        lower === 'pan card' ||
        lower === 'pancard' ||
        lower === 'pan card proof' ||
        lower === 'pan proof' ||
        lower.includes('pan card') ||
        lower.includes('pancard')
      ) {
        return 'PAN Card';
      }
      if (
        lower === 'bank statement' ||
        lower === 'bank' ||
        lower === 'statement' ||
        lower.includes('bank statement')
      ) {
        return 'Bank Statement';
      }
      if (
        lower === 'salary slip' ||
        lower === 'salary' ||
        lower === 'salary slip / income sheet' ||
        lower === 'income sheet' ||
        lower.includes('salary slip') ||
        lower.includes('income sheet')
      ) {
        return 'Salary Slip';
      }
      if (
        lower === 'photo' ||
        lower === 'profile' ||
        lower === 'profile photo' ||
        lower === 'profile image' ||
        lower === 'applicant photo' ||
        lower === 'client photo' ||
        lower.includes('profile image') ||
        lower.includes('profile photo')
      ) {
        return 'Photo';
      }
      return s;
    };

    const resolveLogicalDocumentName = (docTypeId, rawDocTypeName = '', canonicalCategory = '') => {
      if (canonicalCategory === 'PROFILE') return 'Photo';
      if (canonicalCategory === 'AADHAAR') return 'Aadhaar';
      if (canonicalCategory === 'PAN') return 'PAN Card';
      if (canonicalCategory === 'BANK_STATEMENT') return 'Bank Statement';
      if (canonicalCategory === 'SALARY_SLIP') return 'Salary Slip';
      const idNum = Number(docTypeId);
      if (idNum === 1) return 'Aadhaar';
      if (idNum === 2) return 'PAN Card';
      if (idNum === 3) return 'Bank Statement';
      if (idNum === 4) return 'Salary Slip';
      if (idNum === 6) return 'Photo';

      const masterName =
        (docTypeId !== undefined &&
          docTypeId !== null &&
          masterMaps.documentTypes &&
          (masterMaps.documentTypes[docTypeId] || masterMaps.documentTypes[String(docTypeId)])) ||
        '';

      const candidate = masterName || rawDocTypeName;
      if (!candidate || typeof candidate !== 'string') return '';

      return normalizeBadgeName(candidate);
    };

    const addName = (name) => {
      const normalized = normalizeBadgeName(name);
      if (normalized && !names.some((existing) => existing.toLowerCase() === normalized.toLowerCase())) {
        names.push(normalized);
      }
    };

    // 1. Aadhaar & PAN from identity fields or file paths (as existence indicators)
    if (person.aadhaarLast4 || person.aadhaarNo || person.aadharDocumentPath || person.AadharDocumentPath) {
      addName('Aadhaar');
    }
    if (person.panCardNo || person.panNumber || person.panCardPath || person.PanCardPath) {
      addName('PAN Card');
    }

    // 2. Specific identity document type
    if (person.identityDocumentType) {
      const identityDocName = resolveLogicalDocumentName(person.identityDocumentType);
      if (identityDocName) addName(identityDocName);
    }

    // 3. Profile Photo verification
    if (!isCoApplicant) {
      if (
        applicantPhotoUrl
        || (canUseAgentApplicantPhotoFallback && (agentApplicantPhotoUrl || clientPhotoDoc?.previewUrl))
        || person.profileImagePath
        || person.ProfileImagePath
      ) {
        addName('Photo');
      }
    } else {
      const coPhotoIdentityKey = coIndex !== null
        ? getPdfKycPhotoIdentityKey(coApplicantKycIdentityRows[coIndex])
        : null;
      const hasCoPhoto = Boolean(
        (coPhotoIdentityKey && coApplicantPhotos[coPhotoIdentityKey]) ||
        person.profileImagePath ||
        person.ProfileImagePath
      );
      if (hasCoPhoto) {
        addName('Photo');
      }
    }

    // 4. Downloaded / Uploaded documents from AgentCustomerDocument
    documents.forEach((document) => {
      const logicalName = resolveLogicalDocumentName(
        document.documentTypeId,
        document.documentTypeName || document.documentTypeCode || document.customerDocumentTypeName,
        document.canonicalCategory
      );
      if (logicalName) {
        addName(logicalName);
      }
    });

    // 5. Backend ApplicationKYCDocuments matching this person
    const targetSeq = isCoApplicant ? (coIndex !== null ? coIndex + 1 : 1) : 0;
    const targetKycId = isCoApplicant && coIndex !== null ? coApplicantKycIds[coIndex] : null;

    liveAllKycRecords.forEach((k) => {
      const seq = Number(k.applicantSequence);
      const kycId = k.applicationKYCDocumentId || k.ApplicationKYCDocumentId || k.kycDocumentId || k.id;
      let matches = false;

      if (!isCoApplicant) {
        // Applicant: sequence is 0 or null, not in coApplicantKycIds
        if ((isNaN(seq) || seq === 0) && (!kycId || !coApplicantKycIds.some((cId) => cId && String(cId) === String(kycId)))) {
          matches = true;
        }
      } else {
        // Co-Applicant: sequence matches targetSeq OR kycId matches targetKycId
        if ((!isNaN(seq) && seq === targetSeq) || (targetKycId && kycId && String(kycId) === String(targetKycId))) {
          matches = true;
        }
      }

      if (matches) {
        const kTypeId = k.documentTypeId ?? k.DocumentTypeId ?? k.customerDocumentTypeId ?? k.CustomerDocumentTypeId;
        const kTypeName = k.documentTypeName || k.DocumentTypeName || k.documentTypeCode || k.DocumentTypeCode || k.customerDocumentTypeName || k.CustomerDocumentTypeName;
        const kCategory = agentDocumentCategory(k);
        const hasDocumentPath = Boolean(
          k.documentPath || k.DocumentPath || k.filePath || k.FilePath
          || k.profileImagePath || k.ProfileImagePath
          || k.aadharDocumentPath || k.AadharDocumentPath
          || k.panCardPath || k.PanCardPath
        );
        if (hasDocumentPath && kTypeId) {
          const typeName = resolveLogicalDocumentName(kTypeId, kTypeName, kCategory);
          if (typeName) addName(typeName);
        } else if (hasDocumentPath && kTypeName) {
          const typeName = resolveLogicalDocumentName(null, kTypeName, kCategory);
          if (typeName) addName(typeName);
        }
        if (k.aadharDocumentPath || k.AadharDocumentPath) addName('Aadhaar');
        if (k.panCardPath || k.PanCardPath) addName('PAN Card');
        if (k.profileImagePath || k.ProfileImagePath) addName('Photo');
      }
    });

    return names;
  };

  // Co-Applicant KYC values: live backend record first (matched by applicantSequence),
  // then the draft, supporting camelCase / PascalCase and raw backend field names.
  const getCoApplicantKyc = (index) => {
    const targetSeq = index + 1;
    const liveKyc =
      liveKycCoApplicants.find((k) => Number(k.applicantSequence ?? k.ApplicantSequence) === targetSeq) ||
      liveKycCoApplicants[index] ||
      {};
    const draftKyc = kycData.coApplicants?.[index] || {};
    const co = coApplicants[index] || {};
    const pickText = (...values) => {
      const found = values.find((v) => v !== undefined && v !== null && String(v).trim() !== '');
      return found === undefined ? '' : String(found).trim();
    };
    return {
      aadhaarLast4: pickText(
        liveKyc.aadhaarLast4, liveKyc.AadhaarLast4, liveKyc.aadhaarLastFourDigits, liveKyc.AadhaarLastFourDigits,
        draftKyc.aadhaarLast4, draftKyc.AadhaarLast4
      ),
      panCardNo: pickText(
        liveKyc.panCardNo, liveKyc.PanCardNo, liveKyc.PANCardNo,
        draftKyc.panCardNo, draftKyc.PanCardNo, co.panCardNo
      ),
      identityDocumentType: pickText(
        liveKyc.identityDocumentType, liveKyc.IdentityDocumentType, liveKyc.documentTypeId, liveKyc.DocumentTypeId,
        draftKyc.identityDocumentType, draftKyc.IdentityDocumentType
      ),
      identityDocumentNo: pickText(
        liveKyc.identityDocumentNo, liveKyc.IdentityDocumentNo, liveKyc.documentNumber, liveKyc.DocumentNumber,
        draftKyc.identityDocumentNo, draftKyc.IdentityDocumentNo
      ),
      verificationStatus: pickText(
        liveKyc.verificationStatus, liveKyc.VerificationStatus, liveKyc.verificationId, liveKyc.VerificationId,
        draftKyc.verificationStatus, draftKyc.VerificationStatus
      ),
    };
  };
  const coApplicantKycRows = hasCoApplicants ? coApplicants.map((_, i) => getCoApplicantKyc(i)) : [];

  const documentPeople = [
    {
      label: 'Applicant',
      isCoApplicant: false,
      coIndex: null,
      applicantSequence: 0,
      kyc: kycData.applicant || {},
      documents: applicantDocs,
    },
    ...(hasCoApplicants
      ? coApplicants.map((_, index) => ({
          label: `Co-Applicant ${index + 1}`,
          isCoApplicant: true,
          coIndex: index,
          applicantSequence: index + 1,
          kyc: kycData.coApplicants?.[index] || {},
          documents: coApplicantDocsMap[index] || [],
        }))
      : []),
  ];

  const isReviewMode = Boolean(location.state?.reviewMode);

  const workflowStatus = extractWorkflowStatus({ ...appData, ...(liveCustomer || {}) });
  const isReturnedApplication =
    workflowStatus.workflowStatusCode === RM_WORKFLOW_CODES.RETURNED_TO_RM ||
    (!workflowStatus.hasDetailedWorkflowStatus && Number(workflowStatus.legacyStatus) === 6);

  // Load the authoritative customer-level workflow history once per selected
  // customer. The same result feeds both return remarks and Received by RM.
  useEffect(() => {
    const requestId = ++workflowHistoryRequestRef.current;
    let active = true;
    setWorkflowHistory([]);
    setWorkflowHistoryError('');
    setWorkflowHistoryCustomerId('');

    if (!applicationId) {
      setIsLoadingHistory(false);
      return () => {
        active = false;
      };
    }

    setIsLoadingHistory(true);
    loadPdfWorkflowHistory(applicationId)
      .then((history) => {
        if (!active || requestId !== workflowHistoryRequestRef.current) return;
        setWorkflowHistory(history);
        setWorkflowHistoryCustomerId(String(applicationId));
      })
      .catch((error) => {
        if (!active || requestId !== workflowHistoryRequestRef.current) return;
        setWorkflowHistory([]);
        setWorkflowHistoryError(error?.message || 'Workflow history could not be loaded.');
        setWorkflowHistoryCustomerId(String(applicationId));
      })
      .finally(() => {
        if (active && requestId === workflowHistoryRequestRef.current) setIsLoadingHistory(false);
      });

    return () => {
      active = false;
    };
  }, [applicationId, workflowHistoryRetry, pdfSessionRevision]);

  const hasCurrentWorkflowHistory = workflowHistoryCustomerId === String(applicationId);
  const historyReceivedDate = hasCurrentWorkflowHistory
    ? resolveEarliestSubmittedToRmDate(workflowHistory)
    : null;
  const confirmedDirectRmCreatedDate = hasCurrentWorkflowHistory
    && !isLoadingHistory
    && !workflowHistoryError
    && ownership.isDirectRm
    ? getIstCalendarDateString(
      liveCustomer?.createdAt
        ?? liveCustomer?.CreatedAt
        ?? liveCustomer?.createdDate
        ?? liveCustomer?.CreatedDate,
    )
    : null;
  const isPersistedApplicationPdf = isViewMode
    || isBackOfficeView
    || workflowStatus.hasDetailedWorkflowStatus;
  const draftReceivedDate = !isPersistedApplicationPdf
    && isRmContext
    && canMutateApplicationPdf
    && !isObsoleteMock(declarationData.ackDate)
    ? getIstCalendarDateString(declarationData.ackDate)
    : null;
  const resolvedRMDate = historyReceivedDate
    || confirmedDirectRmCreatedDate
    || draftReceivedDate
    || '-';

  const latestReturnRemark = useMemo(() => {
    if (!Array.isArray(workflowHistory) || workflowHistory.length === 0) return null;
    const returnedItems = workflowHistory.filter(
      (item) =>
        String(item.actionType || item.ActionType || '').toLowerCase().includes('return') ||
        Number(item.toStatus || item.ToStatus) === 6
    );
    if (returnedItems.length === 0) {
      for (let i = workflowHistory.length - 1; i >= 0; i--) {
        if (workflowHistory[i]?.remarks || workflowHistory[i]?.Remarks) {
          return workflowHistory[i];
        }
      }
      return null;
    }

    returnedItems.sort((a, b) => {
      const idA = Number(a.applicationWorkflowHistoryId ?? a.historyId ?? a.HistoryId ?? 0);
      const idB = Number(b.applicationWorkflowHistoryId ?? b.historyId ?? b.HistoryId ?? 0);
      if (idA && idB && idA !== idB) return idB - idA;

      const timeA = new Date(a.createdAt || a.CreatedAt || 0).getTime();
      const timeB = new Date(b.createdAt || b.CreatedAt || 0).getTime();
      return timeB - timeA;
    });

    return returnedItems[0] || null;
  }, [workflowHistory]);

  const resolvedReturnTargetPerson = useMemo(() => {
    if (!latestReturnRemark) return null;
    const rawSeq = latestReturnRemark.applicantSequence ?? latestReturnRemark.ApplicantSequence;
    if (rawSeq === null || rawSeq === undefined || rawSeq === '') {
      return null;
    }

    const seq = Number(rawSeq);
    if (isNaN(seq)) return null;

    if (seq === 0) {
      const pers =
        appData?.registration?.personalInformation?.applicant ||
        appData?.sections?.personalInformation?.applicant ||
        appData?.personalInformation?.applicant ||
        appData?.raw?.personalInformation?.[0] ||
        appData?.customer ||
        {};
      const nameParts = [
        pers.firstName ?? pers.FirstName,
        pers.middleName ?? pers.MiddleName,
        pers.lastName ?? pers.LastName,
      ].filter(Boolean).join(' ');
      const name =
        nameParts ||
        pers.fullName ||
        pers.FullName ||
        pers.customerName ||
        pers.CustomerName ||
        appData?.customerName ||
        resolveApplicantName(appData) ||
        customerDisplayName ||
        'Primary Applicant';
      return `Primary Applicant — ${name}`;
    }

    const coList =
      appData?.registration?.personalInformation?.coApplicants ||
      appData?.sections?.personalInformation?.coApplicants ||
      appData?.personalInformation?.coApplicants ||
      (Array.isArray(appData?.raw?.personalInformation) ? appData.raw.personalInformation.slice(1) : []) ||
      [];

    let matchedCo = coList.find((co) => {
      const coSeq = co?.applicantSequence ?? co?.ApplicantSequence ?? co?.sequence ?? co?.Sequence;
      return coSeq !== undefined && coSeq !== null && Number(coSeq) === seq;
    });

    if (!matchedCo && coList[seq - 1]) {
      matchedCo = coList[seq - 1];
    }

    if (matchedCo) {
      const nameParts = [
        matchedCo.firstName ?? matchedCo.FirstName,
        matchedCo.middleName ?? matchedCo.MiddleName,
        matchedCo.lastName ?? matchedCo.LastName,
      ].filter(Boolean).join(' ');
      const coName =
        nameParts ||
        matchedCo.fullName ||
        matchedCo.FullName ||
        matchedCo.name ||
        matchedCo.customerName ||
        `Co-Applicant ${seq}`;
      return `Co-Applicant ${seq} — ${coName}`;
    }

    return `Co-Applicant ${seq}`;
  }, [latestReturnRemark, appData, customerDisplayName]);

  const handleOpenResubmitModal = () => {
    if (!canMutatePdfActions) {
      setErrorPopup({
        title: 'Application editing is not available',
        message: 'This application is locked for workflow changes.',
        variant: 'error',
      });
      return;
    }
    setResubmitRemarks('');
    setResubmitError(null);
    setResubmitSuccess(false);
    setShowResubmitModal(true);

  };

  const handleConfirmResubmit = async () => {
    if (isResubmitting) return;

    const trimmedRemarks = resubmitRemarks.trim();
    if (!trimmedRemarks) {
      setResubmitError('Correction remarks are mandatory for resubmitting to Back Office.');
      return;
    }

    setResubmitError(null);
    setIsResubmitting(true);

    try {
      const agentCustomerId = positiveReferenceId(applicationId || appData?.agentCustomerId);
      const applicationProductDetailsId = positiveReferenceId(requestedProductDetailsId);
      if (!agentCustomerId || !applicationProductDetailsId) {
        throw new Error('The returned application customer and product could not be identified safely. Please reload the application.');
      }

      if (isRmContext) await ensurePdfMutationAuthorized();
      const rmContext = getCurrentRMContext();
      const performedByUserId = Number(rmContext?.rmId);
      if (!Number.isFinite(performedByUserId) || performedByUserId <= 0) {
        throw new Error('Unable to identify the authenticated RM. Please log in again.');
      }

      const readiness = await getRmApplicationReadiness({
        agentCustomerId,
        applicationProductDetailsId,
      });
      const declarationCompleted = readiness?.declarationCompleted === true;
      const rmSubmissionReady = readiness?.rmSubmissionReady === true;
      if (!declarationCompleted || !rmSubmissionReady) {
        const readinessError = new Error(
          !declarationCompleted
            ? 'Declaration must be completed again before resubmitting to Back Office.'
            : 'The application is not ready for RM resubmission. Complete all mandatory FI requirements.',
        );
        readinessError.response = { status: 200, data: readiness };
        throw readinessError;
      }

      const payload = {
        performedByUserId,
        performedByRole: 'RM',
        remarks: trimmedRemarks,
      };

      await rmCustomerService.resubmitApplicationToBackOffice(agentCustomerId, payload);
      const confirmedRecord = await rmCustomerService.getCustomerById(agentCustomerId);
      const confirmedStatus = extractWorkflowStatus(confirmedRecord);
      if (
        (confirmedStatus.workflowStatusCode && confirmedStatus.workflowStatusCode !== RM_WORKFLOW_CODES.BO_PENDING) ||
        (!confirmedStatus.workflowStatusCode && Number(confirmedStatus.legacyStatus) !== 2) ||
        (confirmedStatus.legacyStatus !== null && Number(confirmedStatus.legacyStatus) !== 2)
      ) {
        throw new Error('Application resubmission could not be confirmed by the server. Please refresh and try again.');
      }

      invalidateApplicationEditState(agentCustomerId, requestedProductDetailsId);
      saveApplication(applicationId, {
        status: confirmedStatus.workflowStatusName || 'Logged to HO',
        rawStatusCode: confirmedStatus.legacyStatus,
        rawStatus: confirmedStatus.legacyStatus,
        workflowStatus: confirmedStatus,
      });
      setResubmitSuccess(true);
    } catch (err) {
      console.error('Error resubmitting application to Back Office:', err);
      const serverMsg = extractApiValidationMessage(
        err,
        'Failed to resubmit application to Back Office. Please try again.'
      );
      setResubmitError(serverMsg);
    } finally {
      setIsResubmitting(false);
    }
  };

  const handleBack = () => {
    if (isReturnedApplication || isReviewMode) {
      navigate(location.state?.returnTo || ROUTES.COLLATERAL.replace(':applicationId', applicationId));
      return;
    }
    if (location.state?.returnTo) {
      navigate(location.state.returnTo);
      return;
    }
    if (location.state?.closeTo) {
      navigate(location.state.closeTo);
      return;
    }
    if (location.state?.backTo) {
      navigate(location.state.backTo);
      return;
    }

    if (location.pathname.startsWith('/backoffice')) {
      const targetCustomerId = params.customerId || params.applicationId || applicationId || location.state?.customerId;
      navigate(`/backoffice/customers/${targetCustomerId}/verify`);
      return;
    }

    navigate(ROUTES.SUBMISSION_HISTORY);
  };

  const handleConfirmAndContinue = async () => {
    try {
      if (isRmContext) await ensurePdfMutationAuthorized();
    } catch (error) {
      setErrorPopup({
        title: 'Application editing is not available',
        message: error?.message || 'This application is locked for PDF workflow changes.',
        variant: 'error',
      });
      return;
    }
    const nextRoute = location.state?.closeTo || buildApplicationRoute(
      ROUTES.SCHEDULE_CHARGES,
      applicationId,
      requestedProductDetailsId,
      { flow: 'wizard' },
    );
    navigate(nextRoute, {
      state: {
        fromReview: true,
        returnTo: buildApplicationRoute(ROUTES.APPLICATION_PDF_VIEW, applicationId, requestedProductDetailsId, { flow: 'wizard' }),
        collateralRoute: location.state?.returnTo || buildApplicationRoute(ROUTES.COLLATERAL, applicationId, requestedProductDetailsId, { flow: 'wizard' }),
      },
    });
  };

  return (
    <div className="pdf-view-wrapper">
      <ErrorPopup
        show={!!errorPopup}
        title={errorPopup?.title}
        message={errorPopup?.message}
        details={errorPopup?.details}
        variant={errorPopup?.variant}
        onClose={() => setErrorPopup(null)}
      />

      {/* RESUBMISSION MODAL (STATUS 6: RETURNED TO RM) */}
      <Modal
        show={showResubmitModal}
        onHide={() => {
          if (!isResubmitting && !resubmitSuccess) setShowResubmitModal(false);
        }}
        title={resubmitSuccess ? 'Application Resubmitted' : 'Resubmit Application to Back Office'}
        size="md"
        footer={
          resubmitSuccess ? (
            <div style={{ width: '100%' }}>
              <Button
                variant="primary"
                style={{ width: '100%', justifyContent: 'center' }}
                onClick={() => {
                  setShowResubmitModal(false);
                  navigate(ROUTES.APPROVED_APPLICATIONS);
                }}
              >
                Go to Logged to HO Applications
              </Button>
            </div>
          ) : (
            <div style={{ display: 'flex', gap: '8px', justifyContent: 'flex-end', width: '100%' }}>
              <Button
                variant="secondary"
                onClick={() => setShowResubmitModal(false)}
                disabled={isResubmitting}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={handleConfirmResubmit}
                disabled={isResubmitting || !resubmitRemarks.trim()}
              >
                {isResubmitting ? 'Resubmitting...' : 'Confirm Resubmission'}
              </Button>
            </div>
          )
        }
      >
        {resubmitSuccess ? (
          <div
            style={{
              textAlign: 'center',
              padding: '16px 4px',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              minHeight: '140px',
            }}
          >
            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: '48px',
                height: '48px',
                borderRadius: '50%',
                background: '#effaf2',
                color: '#0F7A4C',
                marginBottom: '16px',
                flexShrink: 0,
              }}
            >
              <CheckCircle size={24} />
            </div>
            <h3 style={{ fontSize: '16px', fontWeight: 600, color: '#1e293b', margin: '0 0 8px 0' }}>
              Resubmitted Successfully
            </h3>
            <p style={{ color: '#64748b', fontSize: '13px', margin: 0, lineHeight: 1.5 }}>
              Application <strong>{applicationDisplayId}</strong> for <strong>{customerDisplayName || resolvedApplicantName}</strong> has been resubmitted to Back Office (Status: Logged to HO).
            </p>
          </div>
        ) : (
          <div style={{ padding: '4px 0' }}>
            <p
              style={{
                color: '#475569',
                fontSize: '13px',
                marginBottom: '16px',
                lineHeight: '1.5',
              }}
            >
              You are resubmitting application <strong>{applicationDisplayId}</strong> (<strong>{customerDisplayName || resolvedApplicantName}</strong>) to Back Office for verification.
            </p>

            {latestReturnRemark && (
              <div
                style={{
                  padding: '12px 14px',
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fecaca',
                  borderRadius: '6px',
                  marginBottom: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '2px' }}>
                  <AlertCircle size={14} color="#dc2626" />
                  <strong style={{ fontSize: '12.5px', color: '#991b1b' }}>
                    Reason for Return from Back Office
                  </strong>
                </div>
                {resolvedReturnTargetPerson && (
                  <div style={{ fontSize: '12px', color: '#7f1d1d', lineHeight: 1.4 }}>
                    <strong style={{ color: '#991b1b' }}>Correction For: </strong>
                    <span>{resolvedReturnTargetPerson}</span>
                  </div>
                )}
                <div style={{ fontSize: '12.5px', color: '#7f1d1d', lineHeight: 1.4 }}>
                  {resolvedReturnTargetPerson && <strong style={{ color: '#991b1b' }}>Reason: </strong>}
                  <span>{latestReturnRemark.remarks || latestReturnRemark.Remarks || latestReturnRemark.remark || 'Application returned for correction.'}</span>
                </div>
              </div>
            )}

            <div className="aw-field" style={{ marginBottom: '12px' }}>
              <label className="form-label" style={{ fontWeight: 600, color: '#1e293b' }}>
                RM Correction Remarks <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <textarea
                className={`form-input aw-input ${resubmitError ? 'aw-input--invalid' : ''}`}
                style={{
                  width: '100%',
                  minHeight: '90px',
                  padding: '10px 12px',
                  fontSize: '13px',
                  lineHeight: '1.5',
                  resize: 'vertical',
                }}
                rows={3}
                placeholder="Enter details of corrections made before resubmitting to Back Office..."
                value={resubmitRemarks}
                onChange={(e) => {
                  setResubmitRemarks(e.target.value);
                  if (resubmitError) setResubmitError(null);
                }}
                disabled={isResubmitting}
              />
              <span style={{ fontSize: '11px', color: '#64748b', marginTop: '4px', display: 'block' }}>
                Mandatory: Describe the updates or corrections completed for this application.
              </span>
            </div>

            {resubmitError && (
              <div
                style={{
                  padding: '8px 12px',
                  backgroundColor: '#fef2f2',
                  border: '1px solid #fca5a5',
                  borderRadius: '6px',
                  color: '#b91c1c',
                  fontSize: '12px',
                  marginTop: '8px',
                }}
              >
                {resubmitError}
              </div>
            )}
          </div>
        )}
      </Modal>

      {fieldVerificationState.status === 'error' && fieldVerificationState.productId === fieldVerificationProductId && (
        <div
          data-cm-bypass-lock
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            marginBottom: '12px',
            padding: '9px 12px',
            border: '1px solid #fecaca',
            borderRadius: '6px',
            background: '#fef2f2',
            color: '#991b1b',
            fontSize: '12px',
          }}
        >
          <span>{fieldVerificationState.error}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              if (isRmApplicabilityError) {
                applicationWizard?.retry();
              } else {
                setFieldVerificationRetry((value) => value + 1);
              }
            }}
            disabled={isGeneratingPdf}
          >
            {isRmApplicabilityError ? 'Retry Applicability' : 'Retry Field Verification'}
          </Button>
        </div>
      )}

      {documentsLoadError && (
        <div
          data-cm-bypass-lock
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            marginBottom: '12px',
            padding: '9px 12px',
            border: '1px solid #fecaca',
            borderRadius: '6px',
            background: '#fef2f2',
            color: '#991b1b',
            fontSize: '12px',
          }}
        >
          <span>{documentsLoadError}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setDocumentsRetry((value) => value + 1)}
            disabled={isGeneratingPdf}
          >
            Retry Documents
          </Button>
        </div>
      )}

      {referenceState.status === 'error'
        && referenceState.productId === selectedReferenceProductId
        && !canUseEditableDraftReferences && (
        <div
          data-cm-bypass-lock
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            marginBottom: '12px',
            padding: '9px 12px',
            border: '1px solid #fecaca',
            borderRadius: '6px',
            background: '#fef2f2',
            color: '#991b1b',
            fontSize: '12px',
          }}
        >
          <span>{referenceState.error}</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setReferenceRetry((value) => value + 1)}
            disabled={isGeneratingPdf}
          >
            Retry Reference Details
          </Button>
        </div>
      )}

      {workflowHistoryError
        && workflowHistoryCustomerId === String(applicationId) && (
        <div
          data-cm-bypass-lock
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            marginBottom: '12px',
            padding: '9px 12px',
            border: '1px solid #fecaca',
            borderRadius: '6px',
            background: '#fef2f2',
            color: '#991b1b',
            fontSize: '12px',
          }}
        >
          <span>{workflowHistoryError} Received by RM date is unavailable.</span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setWorkflowHistoryRetry((value) => value + 1)}
            disabled={isGeneratingPdf}
          >
            Retry Workflow History
          </Button>
        </div>
      )}

      <div className="pdf-controls" data-cm-bypass-lock>
        <Button
          variant="secondary"
          onClick={handleBack}
        >
          {isReviewMode || isReturnedApplication
            ? (location.state?.returnLabel || 'Back to Collateral')
            : 'Back to Application'}
        </Button>
        <Button onClick={handleDownloadPdf} disabled={isGeneratingPdf || !isPdfMediaReady} variant="secondary">
          {isGeneratingPdf && !isPdfSaving
            ? 'Generating PDF...'
            : !isPdfMediaReady
            ? pdfPreparationLabel
            : 'Download PDF'}
        </Button>
        {canMutatePdfActions && (
          <Button onClick={handleSavePdf} disabled={isGeneratingPdf || !isPdfMediaReady}>
            {isGeneratingPdf && isPdfSaving
              ? 'Saving...'
              : !isPdfMediaReady
              ? pdfPreparationLabel
              : 'Save'}
          </Button>
        )}
        <Button
          variant="secondary"
          onClick={handleSharePdf}
          disabled={isGeneratingPdf || !isPdfMediaReady}
        >
          Share
        </Button>
        {canReplaceApplicationPdf && (
          <Button
            variant="secondary"
            onClick={handleOpenPdfReplacement}
            disabled={isGeneratingPdf || !isPdfMediaReady}
            data-application-pdf-replacement="true"
          >
            Change Stored PDF
          </Button>
        )}
        {isReturnedApplication && canMutatePdfActions ? (
          <Button
            variant="primary"
            onClick={handleOpenResubmitModal}
            disabled={isGeneratingPdf || !isBasePdfMediaReady}
          >
            Resubmit to Back Office
          </Button>
        ) : isReviewMode && canMutatePdfActions ? (
          <Button
            variant="primary"
            onClick={handleConfirmAndContinue}
            disabled={isGeneratingPdf || !isBasePdfMediaReady}
          >
            Confirm & Continue to Charges
          </Button>
        ) : null}
      </div>

      {!isBackOfficeView && (
        <EsignPanel
          agentCustomerId={
            liveCustomer?.agentCustomerId ??
            liveCustomer?.AgentCustomerId ??
            appData?.agentCustomerId ??
            appData?.AgentCustomerId ??
            applicationId
          }
          applicationProductDetailsId={
            requestedProductDetailsId ||
            appData?.applicationProductDetailsId ||
            appData?.ApplicationProductDetailsId ||
            liveApplicantKyc?.applicationProductDetailsId ||
            liveApplicantKyc?.ApplicationProductDetailsId ||
            liveAllKycRecords?.find((row) => row?.applicationProductDetailsId || row?.ApplicationProductDetailsId)?.applicationProductDetailsId ||
            liveAllKycRecords?.find((row) => row?.applicationProductDetailsId || row?.ApplicationProductDetailsId)?.ApplicationProductDetailsId
          }
          defaultDocumentType="APPLICATION_PDF"
          fileNamePrefix={`Loan_Application_${applicationId}`}
          canMutate={isRmContext ? canMutateApplicationPdf : true}
          beforeMutation={isRmContext ? ensurePdfMutationAuthorized : undefined}
        />
      )}

      <div className="pdf-container" ref={pdfRef}>
        {/* ===================================================================
            CONTINUOUS SINGLE LONG PAGE LOAN APPLICATION FORM
        ==================================================================== */}
        <div className="pdf-page-continuous">
          {/* TOP SUMMARY */}
          <div className="pdf-top-summary">
            {/* Block 1: Logo */}
            <div className="pdf-summary-block pdf-summary-logo-block">
              <img src={LogoImage} alt="Sivels Finance Logo" />
            </div>

            {/* Block 2: Applicant */}
            <div className="pdf-summary-block">
              <div className="pdf-summary-label">APPLICANT</div>
              <div className="pdf-summary-name" title={resolvedApplicantName}>
                {resolvedApplicantName}
              </div>
              <div className="pdf-summary-id" title={`ID: ${resolvedCustomerCode}`}>
                ID: {resolvedCustomerCode}
              </div>
            </div>

            {/* Block 3: RM */}
            <div className="pdf-summary-block">
              <div className="pdf-summary-label">RM</div>
              <div className="pdf-summary-name" title={resolvedRMName}>
                {resolvedRMName}
              </div>
              <div className="pdf-summary-id" title={`ID: ${resolvedEmployeeId}`}>
                ID: {resolvedEmployeeId}
              </div>
            </div>

            {/* Block 4: Agent / Source */}
            <div className="pdf-summary-block">
              {isAgentCreated ? (
                <>
                  <div className="pdf-summary-label">AGENT</div>
                  <div className="pdf-summary-name" title={resolvedAgentName}>
                    {resolvedAgentName}
                  </div>
                  <div className="pdf-summary-id" title={`ID: ${resolvedAgentCode}`}>
                    ID: {resolvedAgentCode}
                  </div>
                </>
              ) : (
                <>
                  <div className="pdf-summary-label">SOURCE</div>
                  <div className="pdf-summary-name" title="Direct (RM)">
                    Direct (RM)
                  </div>
                </>
              )}
            </div>
          </div>

          {/* STEP 1: OFFICE USE & APPLICATION DETAILS */}
          <div className="pdf-section-title">OFFICE USE & APPLICATION DETAILS</div>
          <div className="pdf-office-use">
            <div className="pdf-office-left">
              <div className="pdf-office-row">
                <span className="pdf-office-label">Source Type:</span>
                <div className="pdf-office-value">{resolvedSourceType}</div>
              </div>
              <div className="pdf-office-row">
                <span className="pdf-office-label">Loan Product:</span>
                <div className="pdf-office-value">
                  {resolveLoanProduct(appData.loanProduct, appData.loanProductDisplay)}
                  {resolveLoanVariation(appData.loanVariation) ? ` - ${resolveLoanVariation(appData.loanVariation)}` : ''}
                </div>
              </div>
              <div className="pdf-office-row">
                <span className="pdf-office-label">Purpose of Loan:</span>
                <div className="pdf-office-value">
                  {String(liveProductDetails?.loanPurposeName ?? liveProductDetails?.LoanPurposeName ?? '').trim() || '-'}
                </div>
              </div>
              <div className="pdf-office-row">
                <span className="pdf-office-label">Loan Amount:</span>
                <div className="pdf-office-value">
                  {loanAmount ? (String(loanAmount).startsWith('Rs.') ? loanAmount : `Rs. ${isNaN(Number(String(loanAmount).replace(/,/g, ''))) ? loanAmount : Number(String(loanAmount).replace(/,/g, '')).toLocaleString('en-IN')}`) : '-'}
                </div>
              </div>
              <div className="pdf-office-row">
                <span className="pdf-office-label">Tenure:</span>
                <div className="pdf-office-value">
                  {loanTenure ? (String(loanTenure).toLowerCase().includes('month') ? loanTenure : `${loanTenure} Months`) : '-'}
                </div>
              </div>
            </div>

            <div className="pdf-office-photos">
              <div className="pdf-photo-column">
                <div className="pdf-photo-box">
                  {applicantPhotoUrl || (canUseAgentApplicantPhotoFallback && (agentApplicantPhotoUrl || clientPhotoDoc?.previewUrl)) ? (
                    <img
                      src={applicantPhotoUrl || agentApplicantPhotoUrl || clientPhotoDoc.previewUrl}
                      alt="Applicant"
                      style={{ objectFit: 'cover' }}
                    />
                  ) : (
                    <div style={{ color: '#64748b', fontSize: '10px', padding: '6px', textAlign: 'center' }}>
                      No Photo
                    </div>
                  )}
                  <div className="pdf-photo-timestamp">Applicant</div>
                </div>
              </div>

              {hasCoApplicants &&
                coApplicants.map((_, i) => {
                  const coPhotoIdentityKey = getPdfKycPhotoIdentityKey(coApplicantKycIdentityRows[i]);
                  const coPhotoUrl = coPhotoIdentityKey
                    ? coApplicantPhotos[coPhotoIdentityKey] || null
                    : null;
                  return (
                    <div className="pdf-photo-column" key={i}>
                      <div className="pdf-photo-box">
                        {coPhotoUrl ? (
                          <img
                            src={coPhotoUrl}
                            alt={`Co-Applicant ${i + 1}`}
                            style={{ objectFit: 'contain' }}
                          />
                        ) : (
                          <div style={{ color: '#64748b', fontSize: '10px', padding: '6px', textAlign: 'center' }}>
                            No Photo
                          </div>
                        )}
                        <div className="pdf-photo-timestamp">Co-Applicant {i + 1}</div>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>

          {/* STEP 3: PERSONAL INFORMATION */}
          <div className="pdf-section-title">PERSONAL INFORMATION</div>
          <table className="pdf-table">
            <thead>
              <tr>
                <th className="pdf-row-header">Field</th>
                <th>Applicant</th>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <th key={i}>Co-Applicant {i + 1}</th>
                  ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Title</td>
                <td>{resolveTitle(applicant.title, applicant.titleName) || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{resolveTitle(co.title, co.titleName) || '-'}</td>)}
              </tr>
              <tr>
                <td>First Name</td>
                <td>{applicant.firstName || customerDisplayName}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{co.firstName || '-'}</td>)}
              </tr>
              <tr>
                <td>Middle Name</td>
                <td>{applicant.middleName || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{co.middleName || '-'}</td>)}
              </tr>
              <tr>
                <td>Last Name</td>
                <td>{applicant.lastName || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{co.lastName || '-'}</td>)}
              </tr>
              <tr>
                <td>Father/Spouse Name</td>
                <td>{applicant.fatherOrSpouseName || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{co.fatherOrSpouseName || '-'}</td>)}
              </tr>
              <tr>
                <td>Mother's Maiden Name</td>
                <td>{applicant.mothersMaidenName || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{co.mothersMaidenName || '-'}</td>)}
              </tr>
              <tr>
                <td>Date of Birth</td>
                <td>{applicant.dateOfBirth || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{co.dateOfBirth || '-'}</td>)}
              </tr>
              <tr>
                <td>Gender</td>
                <td>{resolveGender(applicant.gender, applicant.genderName) || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{resolveGender(co.gender, co.genderName) || '-'}</td>)}
              </tr>
              <tr>
                <td>Marital Status</td>
                <td>{resolveMaritalStatus(applicant.maritalStatus, applicant.maritalStatusName) || '-'}</td>
                {hasCoApplicants &&
                  coApplicants.map((co, i) => <td key={i}>{resolveMaritalStatus(co.maritalStatus, co.maritalStatusName) || '-'}</td>)}
              </tr>
              <tr>
                <td>Category</td>
                <td>{resolveCategory(applicant.category, applicant.categoryName || applicant.casteName) || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{resolveCategory(co.category, co.categoryName || co.casteName) || '-'}</td>)}
              </tr>
              <tr>
                <td>Religion</td>
                <td>{resolveReligion(applicant.religion, applicant.religionName) || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{resolveReligion(co.religion, co.religionName) || '-'}</td>)}
              </tr>
              <tr>
                <td>Mobile No</td>
                <td>{applicant.mobileNo || liveCustomer?.mobileNumber || appData.mobile || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{co.mobileNo || '-'}</td>)}
              </tr>
              <tr>
                <td>Email ID</td>
                <td>{applicant.emailId || appData.email || '-'}</td>
                {hasCoApplicants && coApplicants.map((co, i) => <td key={i}>{co.emailId || '-'}</td>)}
              </tr>
              <tr>
                <td>Relationship with Applicant</td>
                <td>SELF</td>
                {hasCoApplicants &&
                  coApplicants.map((co, i) => (
                    <td key={i}>{resolveRelationship(co.relationshipWithApplicant, co.relationshipName) || '-'}</td>
                  ))}
              </tr>
            </tbody>
          </table>

          {/* STEP 2: KYC DOCUMENTS & VERIFICATION */}
          <div className="pdf-section-title">KYC DOCUMENTS & VERIFICATION</div>
          <table className="pdf-table">
            <thead>
              <tr>
                <th className="pdf-row-header">Document</th>
                <th>Applicant</th>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <th key={i}>Co-Applicant {i + 1}</th>
                  ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Aadhaar Last 4</td>
                <td>{kycData.applicant?.aadhaarLast4 ? `XXXX XXXX ${String(kycData.applicant.aadhaarLast4).slice(-4)}` : '-'}</td>
                {hasCoApplicants &&
                  coApplicantKycRows.map((row, i) => <td key={i}>{row.aadhaarLast4 ? `XXXX XXXX ${String(row.aadhaarLast4).slice(-4)}` : '-'}</td>)}
              </tr>
              <tr>
                <td>PAN Card No</td>
                <td>{kycData.applicant?.panCardNo || applicant.panCardNo || '-'}</td>
                {hasCoApplicants &&
                  coApplicantKycRows.map((row, i) => <td key={i}>{row.panCardNo || '-'}</td>)}
              </tr>
              <tr>
                <td>Identity Doc Type</td>
                <td>{resolveDocType(kycData.applicant?.identityDocumentType, kycData.applicant?.identityDocumentTypeName) || '-'}</td>
                {hasCoApplicants &&
                  coApplicantKycRows.map((row, i) => (
                    <td key={i}>{resolveDocType(row.identityDocumentType, row.identityDocumentTypeName) || '-'}</td>
                  ))}
              </tr>
              <tr>
                <td>Identity Doc No</td>
                <td>{kycData.applicant?.identityDocumentNo || '-'}</td>
                {hasCoApplicants &&
                  coApplicantKycRows.map((row, i) => <td key={i}>{row.identityDocumentNo || '-'}</td>)}
              </tr>
              <tr>
                <td>Verification Status</td>
                <td>{resolveVerification(kycData.applicant?.verificationStatus, kycData.applicant?.verificationStatusName) || 'Verified'}</td>
                {hasCoApplicants &&
                  coApplicantKycRows.map((row, i) => (
                    <td key={i}>{resolveVerification(row.verificationStatus, row.verificationStatusName) || 'Pending'}</td>
                  ))}
              </tr>
            </tbody>
          </table>

          {/* DYNAMIC UPLOADED KYC DOCUMENT NAMES */}
          <div className="pdf-section-title">KYC DOCUMENTS AND OTHERS</div>
          <div
            style={{
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
              marginTop: '10px',
              marginBottom: '14px',
            }}
          >
            {documentPeople.map((person) => {
              const documentNames = getCollectedDocumentNames(person.kyc, person.documents, person.isCoApplicant, person.coIndex);
              const proofGroups = groupCustomerProofs(customerProofs, person.applicantSequence);

              return (
                <div
                  key={person.label}
                  style={{
                    border: '1px solid #cbd5e1',
                    borderRadius: '6px',
                    padding: '9px 12px',
                    backgroundColor: '#f8fafc',
                  }}
                >
                  <div style={{ fontWeight: '700', fontSize: '11px', color: '#0f172a', marginBottom: '6px' }}>
                    {person.label}
                  </div>
                  {documentNames.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px' }}>
                      {documentNames.map((name) => (
                        <span key={name} style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '10.5px', color: '#334155' }}>
                          <span aria-hidden="true" style={{ color: '#0F7A4C', fontWeight: '700', fontSize: '13px', lineHeight: 1 }}>✓</span>
                          {name}
                        </span>
                      ))}
                    </div>
                  ) : proofGroups.length === 0 ? (
                    <span style={{ fontSize: '10px', color: '#64748b' }}>No KYC documents collected</span>
                  ) : null}
                  {proofGroups.length > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '3px',
                        marginTop: documentNames.length > 0 ? '7px' : 0,
                        paddingTop: documentNames.length > 0 ? '6px' : 0,
                        borderTop: documentNames.length > 0 ? '1px dashed #cbd5e1' : 'none',
                      }}
                    >
                      {proofGroups.map((group) => (
                        <div key={group.category} style={{ fontSize: '10.5px', color: '#334155' }}>
                          <span style={{ fontWeight: '600', color: '#0f172a' }}>{group.category}:</span>{' '}
                          {group.proofs.join(', ')}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* STEP 4: ADDRESS DETAILS */}
          <div className="pdf-section-title">ADDRESS DETAILS</div>
          <table className="pdf-table">
            <thead>
              <tr>
                <th className="pdf-row-header">Current Address</th>
                <th>Applicant</th>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <th key={i}>Co-Applicant {i + 1}</th>
                  ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Address Line 1</td>
                <td>
                  {addressData.applicant?.current?.addressLine1 ||
                    addressData.applicant?.addressLine1 ||
                    '-'}
                </td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {addressData.coApplicants?.[i]?.current?.addressLine1 ||
                        addressData.coApplicants?.[i]?.addressLine1 ||
                        '-'}
                    </td>
                  ))}
              </tr>
              <tr>
                <td>Address Line 2</td>
                <td>
                  {addressData.applicant?.current?.addressLine2 ||
                    addressData.applicant?.addressLine2 ||
                    '-'}
                </td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {addressData.coApplicants?.[i]?.current?.addressLine2 ||
                        addressData.coApplicants?.[i]?.addressLine2 ||
                        '-'}
                    </td>
                  ))}
              </tr>
              <tr>
                <td>Landmark</td>
                <td>
                  {addressData.applicant?.current?.landmark || addressData.applicant?.landmark || '-'}
                </td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {addressData.coApplicants?.[i]?.current?.landmark ||
                        addressData.coApplicants?.[i]?.landmark ||
                        '-'}
                    </td>
                  ))}
              </tr>
              <tr>
                <td>City & State</td>
                <td>
                  {[
                    resolveCity(addressData.applicant?.current?.city || addressData.applicant?.city, addressData.applicant?.current?.cityName || addressData.applicant?.cityName),
                    resolveState(addressData.applicant?.current?.state || addressData.applicant?.state, addressData.applicant?.current?.stateName || addressData.applicant?.stateName),
                  ]
                    .filter(Boolean)
                    .join(', ') || '-'}
                </td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {[
                        resolveCity(addressData.coApplicants?.[i]?.current?.city || addressData.coApplicants?.[i]?.city, addressData.coApplicants?.[i]?.current?.cityName || addressData.coApplicants?.[i]?.cityName),
                        resolveState(addressData.coApplicants?.[i]?.current?.state || addressData.coApplicants?.[i]?.state, addressData.coApplicants?.[i]?.current?.stateName || addressData.coApplicants?.[i]?.stateName),
                      ]
                        .filter(Boolean)
                        .join(', ') || '-'}
                    </td>
                  ))}
              </tr>
              <tr>
                <td>Pincode</td>
                <td>
                  {addressData.applicant?.current?.pincode ||
                    addressData.applicant?.pincode ||
                    addressData.applicant?.current?.postalCode ||
                    addressData.applicant?.postalCode ||
                    addressData.applicant?.current?.Pincode ||
                    addressData.applicant?.Pincode ||
                    '-'}
                </td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {addressData.coApplicants?.[i]?.current?.pincode ||
                        addressData.coApplicants?.[i]?.pincode ||
                        addressData.coApplicants?.[i]?.current?.postalCode ||
                        addressData.coApplicants?.[i]?.postalCode ||
                        addressData.coApplicants?.[i]?.current?.Pincode ||
                        addressData.coApplicants?.[i]?.Pincode ||
                        '-'}
                    </td>
                  ))}
              </tr>
            </tbody>
          </table>

          {/* STEP 5: EMPLOYMENT & INCOME DETAILS */}
          <div className="pdf-section-title">EMPLOYMENT & INCOME DETAILS</div>
          <table className="pdf-table">
            <thead>
              <tr>
                <th className="pdf-row-header">Employment Info</th>
                <th>Applicant</th>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <th key={i}>Co-Applicant {i + 1}</th>
                  ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Occupation Category</td>
                <td>
                  {resolveEmploymentType(empData.applicant?.employmentNature || empData.applicant?.employmentType || empData.applicant?.employmentTypeId, empData.applicant?.employmentTypeName)}
                </td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {resolveEmploymentType(empData.coApplicants?.[i]?.employmentNature || empData.coApplicants?.[i]?.employmentType || empData.coApplicants?.[i]?.employmentTypeId, empData.coApplicants?.[i]?.employmentTypeName)}
                    </td>
                  ))}
              </tr>
              <tr>
                <td>Employer Name</td>
                <td>{empData.applicant?.employerBusinessName || empData.applicant?.employerName || '-'}</td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>{empData.coApplicants?.[i]?.employerBusinessName || empData.coApplicants?.[i]?.employerName || '-'}</td>
                  ))}
              </tr>
              <tr>
                <td>Designation</td>
                <td>{empData.applicant?.designationNatureOfBusiness || empData.applicant?.designation || '-'}</td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>{empData.coApplicants?.[i]?.designationNatureOfBusiness || empData.coApplicants?.[i]?.designation || '-'}</td>
                  ))}
              </tr>
              <tr>
                <td>Qualification</td>
                <td>
                  {resolveEducation(empData.applicant?.qualification || empData.applicant?.educationId, empData.applicant?.educationName)}
                </td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {resolveEducation(empData.coApplicants?.[i]?.qualification || empData.coApplicants?.[i]?.educationId, empData.coApplicants?.[i]?.educationName)}
                    </td>
                  ))}
              </tr>
              <tr>
                <td>Industry Type</td>
                <td>{resolveIndustryType(empData.applicant?.industryType, empData.applicant?.industryTypeName)}</td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => <td key={i}>{resolveIndustryType(empData.coApplicants?.[i]?.industryType, empData.coApplicants?.[i]?.industryTypeName)}</td>)}
              </tr>
              <tr>
                <td>Total Experience</td>
                <td>{formatExperience(empData.applicant?.totalExperienceYears ?? empData.applicant?.totalExperience)}</td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {formatExperience(empData.coApplicants?.[i]?.totalExperienceYears ?? empData.coApplicants?.[i]?.totalExperience)}
                    </td>
                  ))}
              </tr>
              <tr>
                <td>Gross Monthly Income</td>
                <td>{formatCurrencyOrDash(empData.applicant?.grossMonthlyIncome)}</td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {formatCurrencyOrDash(empData.coApplicants?.[i]?.grossMonthlyIncome)}
                    </td>
                  ))}
              </tr>
              <tr>
                <td>Other Monthly Income</td>
                <td>{formatCurrencyOrDash(empData.applicant?.otherIncomeMonthly ?? empData.applicant?.otherMonthlyIncome)}</td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {formatCurrencyOrDash(empData.coApplicants?.[i]?.otherIncomeMonthly ?? empData.coApplicants?.[i]?.otherMonthlyIncome)}
                    </td>
                  ))}
              </tr>
              <tr>
                <td>Net Monthly Income</td>
                <td>{formatCurrencyOrDash(empData.applicant?.netMonthlyIncome)}</td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {formatCurrencyOrDash(empData.coApplicants?.[i]?.netMonthlyIncome)}
                    </td>
                  ))}
              </tr>
              <tr>
                <td>Net Annual Income</td>
                <td>{formatCurrencyOrDash(empData.applicant?.grossAnnualIncome)}</td>
                {hasCoApplicants &&
                  coApplicants.map((_, i) => (
                    <td key={i}>
                      {formatCurrencyOrDash(empData.coApplicants?.[i]?.grossAnnualIncome)}
                    </td>
                  ))}
              </tr>
            </tbody>
          </table>

          {/* STEP 6: BANK & EXISTING LOAN DETAILS */}
          <div className="pdf-section-title">BANK & EXISTING LOAN DETAILS</div>
          <table className="pdf-table">
            <thead>
              <tr>
                <th style={{ width: '18%' }}>Applicant Type</th>
                <th style={{ width: '22%' }}>Bank Name</th>
                <th style={{ width: '24%' }}>Account Holder</th>
                <th style={{ width: '22%' }}>Account No</th>
                <th style={{ width: '14%' }}>Active Loans</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Applicant</td>
                <td>
                  {resolveBank(
                    bankData.applicant?.primaryBank?.bankId || bankData.applicant?.primaryBank?.bankName || bankData.primaryBank?.bankId || bankData.primaryBank?.bankName,
                    bankData.applicant?.primaryBank?.bankName || bankData.primaryBank?.bankName
                  )}
                </td>
                <td>{bankData.applicant?.primaryBank?.accountHolderName || bankData.primaryBank?.accountHolderName || customerDisplayName || '-'}</td>
                <td>
                  {bankData.applicant?.primaryBank?.accountNumber ||
                    bankData.primaryBank?.accountNumber ||
                    '-'}
                </td>
                <td>
                  {bankData.applicant?.primaryBank?.noOfActiveLoans !== undefined && bankData.applicant?.primaryBank?.noOfActiveLoans !== ''
                    ? String(bankData.applicant.primaryBank.noOfActiveLoans)
                    : (bankData.primaryBank?.noOfActiveLoans !== undefined && bankData.primaryBank?.noOfActiveLoans !== ''
                      ? String(bankData.primaryBank.noOfActiveLoans)
                      : (bankData.applicant?.existingLoans?.[0]?.totalExistingEmi
                        ? String(bankData.applicant.existingLoans[0].totalExistingEmi)
                        : '0'))}
                </td>
              </tr>
              {hasCoApplicants &&
                coApplicants.map((co, i) => (
                  <tr key={i}>
                    <td>Co-Applicant {i + 1}</td>
                    <td>
                      {resolveBank(
                        bankData.coApplicants?.[i]?.primaryBank?.bankId || bankData.coApplicants?.[i]?.primaryBank?.bankName,
                        bankData.coApplicants?.[i]?.primaryBank?.bankName
                      )}
                    </td>
                    <td>
                      {bankData.coApplicants?.[i]?.primaryBank?.accountHolderName ||
                        composeFullName(co) ||
                        '-'}
                    </td>
                    <td>
                      {bankData.coApplicants?.[i]?.primaryBank?.accountNumber ||
                        '-'}
                    </td>
                    <td>
                      {bankData.coApplicants?.[i]?.primaryBank?.noOfActiveLoans !== undefined && bankData.coApplicants?.[i]?.primaryBank?.noOfActiveLoans !== ''
                        ? String(bankData.coApplicants[i].primaryBank.noOfActiveLoans)
                        : bankData.coApplicants?.[i]?.existingLoans?.[0]?.totalExistingEmi
                        ? String(bankData.coApplicants[i].existingLoans[0].totalExistingEmi)
                        : '-'}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>

          {!isRmCollateralNotApplicable && (
            <>
          {/* STEP 7: COLLATERAL DETAILS */}
          <div className="pdf-section-title">COLLATERAL DETAILS</div>
          {collateralList.length > 1 ? (
            <table className="pdf-table">
              <thead>
                <tr>
                  <th className="pdf-row-header">Field</th>
                  {collateralList.map((_, i) => (
                    <th key={i}>Property {i + 1}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="pdf-row-header">Property Type</td>
                  {collateralList.map((prop, i) => (
                    <td key={i}>
                      {resolveProperty(prop.typeOfProperty, prop.propertyName)}
                    </td>
                  ))}
                </tr>
                <tr>
                  <td className="pdf-row-header">Property Address</td>
                  {collateralList.map((prop, i) => (
                    <td key={i}>{prop.locationAddress || '-'}</td>
                  ))}
                </tr>
                <tr>
                  <td className="pdf-row-header">Estimated Market Value</td>
                  {collateralList.map((prop, i) => (
                    <td key={i}>{formatCurrencyOrDash(prop.estimatedValue)}</td>
                  ))}
                </tr>
                <tr>
                  <td className="pdf-row-header">Property Usage</td>
                  {collateralList.map((prop, i) => (
                    <td key={i}>
                      {resolvePropertyUsage(prop.usage, prop.propertyUsageName)}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          ) : collateralList.length === 1 && (
              collateralList[0]?.typeOfProperty ||
              collateralList[0]?.propertyName ||
              collateralList[0]?.locationAddress ||
              (collateralList[0]?.estimatedValue !== '' &&
                collateralList[0]?.estimatedValue !== null &&
                collateralList[0]?.estimatedValue !== undefined) ||
              collateralList[0]?.usage ||
              collateralList[0]?.propertyUsageName
            ) ? (
            <table className="pdf-table">
              <tbody>
                <tr>
                  <td className="pdf-row-header">Property Type</td>
                  <td>
                    {resolveProperty(collateralList[0]?.typeOfProperty, collateralList[0]?.propertyName)}
                  </td>
                </tr>
                <tr>
                  <td className="pdf-row-header">Property Address</td>
                  <td>{collateralList[0]?.locationAddress || '-'}</td>
                </tr>
                <tr>
                  <td className="pdf-row-header">Estimated Market Value</td>
                  <td>{formatCurrencyOrDash(collateralList[0]?.estimatedValue)}</td>
                </tr>
                <tr>
                  <td className="pdf-row-header">Property Usage</td>
                  <td>
                    {resolvePropertyUsage(collateralList[0]?.usage, collateralList[0]?.propertyUsageName)}
                  </td>
                </tr>
              </tbody>
            </table>
          ) : (
            <table className="pdf-table">
              <tbody>
                <tr>
                  <td className="pdf-row-header">Property Type</td>
                  <td>N/A (Not Applicable)</td>
                </tr>
                <tr>
                  <td className="pdf-row-header">Property Address</td>
                  <td>N/A (Not Applicable)</td>
                </tr>
                <tr>
                  <td className="pdf-row-header">Estimated Market Value</td>
                  <td>N/A (Not Applicable)</td>
                </tr>
                <tr>
                  <td className="pdf-row-header">Property Usage</td>
                  <td>N/A (Not Applicable)</td>
                </tr>
              </tbody>
            </table>
          )}
            </>
          )}

          {!isRmFieldVerificationNotApplicable && (
            <>
          {/* STEP 9: FIELD VERIFICATION (saved type names only) */}
          <div className="pdf-section-title">STEP 9: FIELD VERIFICATION</div>
          {isFieldVerificationReady && fieldVerificationDisplayNames.length > 0 ? (
            <table className="pdf-table">
              <thead>
                <tr>
                  <th>S.No</th>
                  <th>Field Verification Type</th>
                </tr>
              </thead>
              <tbody>
                {fieldVerificationDisplayNames.map((name, index) => (
                  <tr key={`${name}-${index}`}>
                    <td>{index + 1}</td>
                    <td>{name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <table className="pdf-table">
              <tbody>
                <tr>
                  <td colSpan={2}>
                    {isFieldVerificationReady
                      ? (hasLegacyFieldVerification
                        ? 'Verification Type Not Available'
                        : 'No Field Verification Submitted')
                      : fieldVerificationState.status === 'error'
                        ? (isRmApplicabilityError
                          ? (rmApplicabilityState.errors?.[0]?.message || 'Application applicability could not be confirmed. Retry before generating a new PDF.')
                          : 'Field Verification details are unavailable. Retry before generating a new PDF.')
                        : 'Loading Field Verification details...'}
                  </td>
                </tr>
              </tbody>
            </table>
          )}
            </>
          )}

          {/* STEP 8: REFERENCE DETAILS */}
          <div className="pdf-section-title">REFERENCE DETAILS</div>
          <table className="pdf-table">
            <thead>
              <tr>
                <th>Reference #</th>
                <th>Full Name</th>
                <th>Relationship</th>
                <th>Mobile No</th>
                <th>Address</th>
              </tr>
            </thead>
            <tbody>
              {referenceRows.length > 0
                ? referenceRows.map((ref, i) => (
                  <tr key={ref.applicationReferenceDetailsId || i}>
                    <td>Reference {i + 1}</td>
                    <td>{ref.fullName || '-'}</td>
                    <td>{resolveRelationship(ref.relationship, ref.relationshipName || ref.relationshipWithApplicant)}</td>
                    <td>{ref.mobileNo || '-'}</td>
                    <td>{ref.address || '-'}</td>
                  </tr>
                ))
                : (
                  <tr>
                    <td colSpan={5}>
                      {referenceState.status === 'loading'
                        ? 'Loading Reference Details...'
                        : referenceState.status === 'error' && !canUseEditableDraftReferences
                          ? `${referenceState.error} Retry before generating a new PDF.`
                          : 'No Reference Details available.'}
                    </td>
                  </tr>
                )}
            </tbody>
          </table>

          {/* STEP 9 & 10: SOURCING & CHARGES */}
          <div className="pdf-section-title">SOURCING & CHARGES</div>
          <table className="pdf-table">
            <tbody>
              <tr>
                <td className="pdf-row-header" style={{ width: '25%' }}>Admin Fee Status</td>
                {/* Temporary presentation-only value pending payment integration. */}
                <td>Paid</td>
              </tr>
            </tbody>
          </table>

          {/* STEP 12: DECLARATION */}
          <div className="pdf-section-title">
            12. DECLARATION
          </div>
          <p className="pdf-text-small pdf-text-justify" style={{ margin: '6px 0 12px 0' }}>
            I/We declare that the information given in this application is true, correct and complete to the best of
            my/our knowledge. I/We authorise Sivels Finance (a unit of Sivels Holding Pvt Ltd) and its representatives
            to verify the details furnished, obtain credit bureau reports, and process my/our personal data for
            evaluation, sanction and servicing of this loan, in accordance with applicable law. I/We understand that
            the Admin Fee is non-refundable, and that submission of this form does not guarantee sanction of the loan
            applied for.
          </p>

          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              gap: '16px',
              justifyContent: 'space-between',
              alignItems: 'flex-start',
              marginTop: '12px',
              marginBottom: '10px',
              padding: '12px 18px',
              border: '1px solid #cbd5e1',
              borderRadius: '6px',
              backgroundColor: '#f8fafc',
            }}
          >
            <div>
              <div style={{ fontWeight: '700', marginBottom: '4px', fontSize: '11px' }}>Applicant Signature:</div>
              <div data-signature-slot="0" aria-hidden="true" style={{ height: '36px', minWidth: '150px' }} />
            </div>

            {hasCoApplicants &&
              coApplicants.map((_, i) => {
                return (
                  <div key={i}>
                    <div style={{ fontWeight: '700', marginBottom: '4px', fontSize: '11px' }}>
                      Co-Applicant {i + 1} Signature:
                    </div>
                    <div data-signature-slot={i + 1} aria-hidden="true" style={{ height: '36px', minWidth: '150px' }} />
                  </div>
                );
              })}

            <div>
              <div style={{ fontWeight: '700', marginBottom: '4px', fontSize: '11px' }}>Received by RM</div>
              <div style={{ fontSize: '13px', color: '#0F7A4C', fontWeight: '700' }}>
                {resolvedRMSignature}
              </div>
              <div style={{ fontSize: '9.5px', color: '#64748b', marginTop: '3px' }}>
                Date: {resolvedRMDate}
              </div>
            </div>
          </div>

          {/* CUSTOMER SUPPORT */}
          <div className="pdf-section-title">
            CUSTOMER SUPPORT
          </div>
          <div
            style={{
              padding: '10px 14px',
              border: '1px solid #cbd5e1',
              borderRadius: '6px',
              backgroundColor: '#f8fafc',
              textAlign: 'center',
            }}
          >
            <div style={{ fontWeight: '700', fontSize: '11px', color: '#1e293b' }}>
              For assistance, please contact Customer Support
            </div>
            <div style={{ marginTop: '4px', fontSize: '13px', color: '#0F7A4C', fontWeight: '700' }}>
              1800-123-4567
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
