import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  User,
  CreditCard,
  FileText,
  Eye,
  IdCard,
  Landmark,
  Clock,
  AlertCircle,
  ArrowRight,
  UserCheck,
  RefreshCw,
} from 'lucide-react';
import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import { rmCustomerService } from '../../services/rmCustomerService';
import { getCurrentRMContext } from '../../utils/rmContext';
import { extractWorkflowStatus } from '../../../../../Core/src/utils/applicationWorkflowStatus';
import {
  getCustomerDocumentTypes,
  normalizeAgentCustomerDocument,
  normalizeCustomerDocumentType,
  normalizeRejection,
} from '../../../../../Core/src/services/customerDocumentService';
import './CustomerSubmissionHistory.css';

export default function ViewCustomerDrawer({
  customer,
  profileImageUrl,
  onProfileImageError,
  masterData = {},
  onClose,
  onPromote,
  onContinueToApp,
  isPromoting = false,
}) {
  const [modalImage, setModalImage] = useState(null);
  const [documents, setDocuments] = useState([]);
  const [customerDocumentTypes, setCustomerDocumentTypes] = useState([]);
  const [rejectionRecords, setRejectionRecords] = useState([]);
  const [activeDocTab, setActiveDocTab] = useState('original');
  const [loadingDocs, setLoadingDocs] = useState(true);
  const [viewError, setViewError] = useState('');

  const blobUrlsRef = useRef([]);
  const previewRequestRef = useRef(0);
  const previewUrlRef = useRef('');

  const releasePreviewUrl = () => {
    if (!previewUrlRef.current) return;
    try {
      URL.revokeObjectURL(previewUrlRef.current);
    } catch {}
    blobUrlsRef.current = blobUrlsRef.current.filter((url) => url !== previewUrlRef.current);
    previewUrlRef.current = '';
  };

  const cleanupBlobUrls = () => {
    blobUrlsRef.current.forEach((url) => {
      try {
        URL.revokeObjectURL(url);
      } catch (e) {
        console.error('Error revoking blob url:', e);
      }
    });
    blobUrlsRef.current = [];
    previewUrlRef.current = '';
  };

  useEffect(() => {
    return () => {
      previewRequestRef.current += 1;
      cleanupBlobUrls();
    };
  }, []);

  const { loanPurposes = [], loanProducts = [], loanTypes = [], employmentTypes = [], documentTypes = [] } = masterData;

  const rmContext = getCurrentRMContext();
  const currentRmId = rmContext.rmId ? Number(rmContext.rmId) : null;
  const isDirectRmOwned =
    (!customer?.agentId || customer?.agentId === '') &&
    Number(customer?.rmId || customer?.RMId || customer?.createdBy || customer?.CreatedBy) === Number(currentRmId);
  const isConverted = Boolean(customer?.isConverted || customer?.IsConverted || isDirectRmOwned);

  const rmCustomerId = customer?.rmCustomerId || customer?.rMCustomerId || customer?.id;

  const valueFrom = (row, ...keys) => {
    if (!row || typeof row !== 'object') return undefined;
    for (const key of keys) {
      const value = row[key];
      if (value !== undefined && value !== null && value !== '') return value;
    }
    return undefined;
  };

  const hasValue = (value) => value !== undefined && value !== null && String(value).trim() !== '';
  const sameId = (a, b) => hasValue(a) && hasValue(b) && String(a) === String(b);
  const normalizePath = (value) => String(value || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .toLowerCase();

  const documentIdFor = (doc) => valueFrom(
    doc,
    'agentCustomerDocumentId',
    'AgentCustomerDocumentId',
    'rmCustomerDocumentId',
    'RMCustomerDocumentId',
    'RmCustomerDocumentId',
    'id',
    'Id'
  );

  const documentKeyFor = (doc) => `${doc.documentSource || 'document'}:${documentIdFor(doc) || normalizePath(
    valueFrom(doc, 'filePath', 'FilePath', 'documentPath', 'DocumentPath', 'path', 'Path')
  ) || doc.__historyIndex || 'unknown'}`;

  const documentPathsFor = (doc) => [
    valueFrom(doc, 'currentDocumentPath', 'CurrentDocumentPath'),
    valueFrom(doc, 'filePath', 'FilePath'),
    valueFrom(doc, 'documentPath', 'DocumentPath'),
    valueFrom(doc, 'path', 'Path'),
  ].map(normalizePath).filter(Boolean);

  const getCustomerCategoryId = (doc) => valueFrom(doc, 'customerDocumentTypeId', 'CustomerDocumentTypeId');
  const getLegacyCategoryId = (doc) => valueFrom(doc, 'documentTypeId', 'DocumentTypeId');

  const documentCategoryKey = (doc, index) => {
    const customerCategoryId = getCustomerCategoryId(doc);
    if (hasValue(customerCategoryId)) return `customer:${String(customerCategoryId)}`;

    const legacyCategoryId = getLegacyCategoryId(doc);
    if (hasValue(legacyCategoryId)) return `legacy:${String(legacyCategoryId)}`;

    const name = valueFrom(
      doc,
      'customerDocumentTypeName',
      'CustomerDocumentTypeName',
      'documentTypeName',
      'DocumentTypeName',
      'documentName',
      'DocumentName'
    );
    if (hasValue(name)) return `name:${String(name).trim().toLowerCase().replace(/\s+/g, ' ')}`;

    return `record:${documentIdFor(doc) || index}`;
  };

  const documentTimestamp = (doc) => new Date(
    valueFrom(doc, 'createdAt', 'CreatedAt', 'updatedAt', 'UpdatedAt') || 0
  ).getTime() || 0;

  const sortDocuments = (a, b) => {
    const timeDiff = documentTimestamp(a) - documentTimestamp(b);
    if (timeDiff !== 0) return timeDiff;
    return (Number(documentIdFor(a)) || 0) - (Number(documentIdFor(b)) || 0);
  };

  const customerTypeNameById = useMemo(() => new Map(
    customerDocumentTypes
      .map((rawType) => {
        const type = normalizeCustomerDocumentType(rawType);
        return {
          ...type,
          documentTypeName: type.documentTypeName
            || valueFrom(rawType, 'customerDocumentTypeName', 'CustomerDocumentTypeName', 'name', 'Name'),
        };
      })
      .filter((type) => hasValue(type.customerDocumentTypeId))
      .map((type) => [String(type.customerDocumentTypeId), type.documentTypeName])
  ), [customerDocumentTypes]);

  const legacyTypeNameById = useMemo(() => new Map(
    documentTypes
      .map((type) => [
        valueFrom(type, 'documentTypeId', 'DocumentTypeId', 'id', 'Id'),
        valueFrom(type, 'documentTypeName', 'DocumentTypeName', 'name', 'Name'),
      ])
      .filter(([id, name]) => hasValue(id) && hasValue(name))
      .map(([id, name]) => [String(id), name])
  ), [documentTypes]);

  const getDocumentName = (doc) => {
    const customerCategoryId = getCustomerCategoryId(doc);
    const customerName = hasValue(customerCategoryId)
      ? customerTypeNameById.get(String(customerCategoryId))
        || valueFrom(doc, 'customerDocumentTypeName', 'CustomerDocumentTypeName')
      : null;
    if (hasValue(customerName)) return customerName;

    const legacyCategoryId = getLegacyCategoryId(doc);
    const legacyName = hasValue(legacyCategoryId)
      ? legacyTypeNameById.get(String(legacyCategoryId))
        || valueFrom(doc, 'documentTypeName', 'DocumentTypeName')
      : null;
    if (hasValue(legacyName)) return legacyName;

    return valueFrom(doc, 'documentName', 'DocumentName', 'documentTypeName', 'DocumentTypeName')
      || valueFrom(doc, 'fileName', 'FileName')
      || 'Document';
  };

  // A document is Updated only when an active rejection record points at the
  // path of an actual uploaded replacement. Initial rows remain Original.
  const { originalDocs, updatedDocs } = useMemo(() => {
    const active = (documents || []).filter((d) => d && d.isActive !== false);
    const targetCustomerId = customer?.agentCustomerId
      || customer?.AgentCustomerId
      || customer?.rmCustomerId
      || customer?.rMCustomerId
      || customer?.id;
    const targetApplicationId = customer?.applicationProductDetailsId
      || customer?.ApplicationProductDetailsId;

    const matchingRejections = (rejectionRecords || []).filter((rejection) => {
      if (!rejection || rejection.isActive === false) return false;
      const matchesCustomer = hasValue(targetCustomerId)
        && sameId(rejection.agentCustomerId, targetCustomerId);
      const matchesApplication = hasValue(targetApplicationId)
        && sameId(rejection.applicationProductDetailsId, targetApplicationId);
      if (!matchesCustomer && !matchesApplication) return false;
      if (hasValue(rejection.applicantSequence) && Number(rejection.applicantSequence) !== 0) return false;
      const rejectedType = String(rejection.rejectedDocumentType || '').toUpperCase();
      if (rejectedType.startsWith('CO_APPLICANT') || rejectedType.startsWith('COAPPLICANT')) return false;
      const currentPath = normalizePath(rejection.currentDocumentPath);
      const originalPath = normalizePath(rejection.originalDocumentPath);
      return Boolean(currentPath && currentPath !== originalPath);
    });

    const replacementByDocumentKey = new Map();
    [...matchingRejections]
      .sort((a, b) => {
        const timeA = new Date(a.resubmittedAt || a.rejectedAt || a.createdAt || 0).getTime() || 0;
        const timeB = new Date(b.resubmittedAt || b.rejectedAt || b.createdAt || 0).getTime() || 0;
        if (timeA !== timeB) return timeA - timeB;
        return (Number(a.backOfficeDocumentRejectionId) || 0) - (Number(b.backOfficeDocumentRejectionId) || 0);
      })
      .forEach((rejection) => {
        const currentPath = normalizePath(rejection.currentDocumentPath);
        const replacement = active.find((doc) => documentPathsFor(doc).includes(currentPath));
        if (!replacement) return;

        const originalPath = normalizePath(rejection.originalDocumentPath);
        const originalId = rejection.agentCustomerDocumentId;
        const originalIsLinked = active.some((doc) => (
          (originalPath && documentPathsFor(doc).includes(originalPath))
          || (hasValue(originalId) && sameId(documentIdFor(doc), originalId))
        ));
        if ((originalPath || hasValue(originalId)) && !originalIsLinked) return;

        const rejectionCustomerTypeId = rejection.customerDocumentTypeId;
        const replacementCustomerTypeId = getCustomerCategoryId(replacement);
        if (hasValue(rejectionCustomerTypeId) && hasValue(replacementCustomerTypeId)
          && !sameId(rejectionCustomerTypeId, replacementCustomerTypeId)) return;

        const rejectionLegacyTypeId = rejection.documentTypeId;
        const replacementLegacyTypeId = getLegacyCategoryId(replacement);
        if (hasValue(rejectionLegacyTypeId) && hasValue(replacementLegacyTypeId)
          && !sameId(rejectionLegacyTypeId, replacementLegacyTypeId)) return;

        replacementByDocumentKey.set(documentKeyFor(replacement), {
          timestamp: new Date(rejection.resubmittedAt || rejection.rejectedAt || rejection.createdAt || 0).getTime() || 0,
        });
      });

    const grouped = new Map();
    active.forEach((doc, index) => {
      const key = documentCategoryKey(doc, index);
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key).push(doc);
    });

    const original = [];
    const updated = [];
    grouped.forEach((list) => {
      list.sort(sortDocuments);
      const replacements = list
        .filter((doc) => replacementByDocumentKey.has(documentKeyFor(doc)))
        .sort((a, b) => {
          const timeA = replacementByDocumentKey.get(documentKeyFor(a)).timestamp;
          const timeB = replacementByDocumentKey.get(documentKeyFor(b)).timestamp;
          return timeA - timeB || sortDocuments(a, b);
        });
      const replacementVersions = new Map(
        replacements.map((doc, index) => [documentKeyFor(doc), `V${index + 2}`])
      );

      list.forEach((doc) => {
        const replacementVersion = replacementVersions.get(documentKeyFor(doc));
        const item = {
          ...doc,
          isOriginal: !replacementVersion,
          isLatest: Boolean(replacementVersion && replacementVersion === `V${replacements.length + 1}`),
          versionLabel: replacementVersion || 'Original',
          versionDisplay: replacementVersion || 'Original',
        };
        if (replacementVersion) updated.push(item);
        else original.push(item);
      });
    });

    updated.sort((a, b) => sortDocuments(b, a));
    return { originalDocs: original, updatedDocs: updated };
  }, [documents, rejectionRecords, customer, customerTypeNameById, legacyTypeNameById]);

  useEffect(() => {
    let isMounted = true;

    const extractArray = (data) => {
      if (Array.isArray(data)) return data;
      if (data && typeof data === 'object') {
        if (Array.isArray(data.data)) return data.data;
        if (Array.isArray(data.items)) return data.items;
        if (Array.isArray(data.result)) return data.result;
        if (Array.isArray(data.list)) return data.list;
        for (const key of Object.keys(data)) {
          if (Array.isArray(data[key])) return data[key];
        }
      }
      return [];
    };

    const normalizeHistoryDocument = (rawDocument, source) => {
      const normalized = normalizeAgentCustomerDocument(rawDocument);
      const commonId = valueFrom(rawDocument, 'agentCustomerDocumentId', 'AgentCustomerDocumentId');
      const legacyId = valueFrom(rawDocument, 'rmCustomerDocumentId', 'RMCustomerDocumentId', 'RmCustomerDocumentId');
      const genericId = valueFrom(rawDocument, 'id', 'Id');
      const filePath = valueFrom(rawDocument, 'filePath', 'FilePath', 'documentPath', 'DocumentPath', 'path', 'Path') || '';

      return {
        ...rawDocument,
        ...normalized,
        documentSource: source,
        agentCustomerDocumentId: source === 'common' ? (commonId || genericId) : commonId,
        rmCustomerDocumentId: source === 'legacy' ? (legacyId || genericId) : legacyId,
        customerDocumentTypeId: valueFrom(rawDocument, 'customerDocumentTypeId', 'CustomerDocumentTypeId'),
        customerDocumentTypeName: valueFrom(rawDocument, 'customerDocumentTypeName', 'CustomerDocumentTypeName'),
        documentTypeId: valueFrom(rawDocument, 'documentTypeId', 'DocumentTypeId'),
        documentTypeName: valueFrom(rawDocument, 'documentTypeName', 'DocumentTypeName'),
        documentName: valueFrom(rawDocument, 'documentName', 'DocumentName'),
        fileName: valueFrom(rawDocument, 'fileName', 'FileName') || normalized.fileName || filePath.split(/[\\/]/).pop(),
        filePath,
        documentPath: valueFrom(rawDocument, 'documentPath', 'DocumentPath') || filePath,
        createdAt: valueFrom(rawDocument, 'createdAt', 'CreatedAt'),
        updatedAt: valueFrom(rawDocument, 'updatedAt', 'UpdatedAt'),
        currentDocumentPath: valueFrom(rawDocument, 'currentDocumentPath', 'CurrentDocumentPath'),
        originalDocumentPath: valueFrom(rawDocument, 'originalDocumentPath', 'OriginalDocumentPath'),
        isActive: valueFrom(rawDocument, 'isActive', 'IsActive') !== false,
      };
    };

    const loadDocuments = async () => {
      if (!rmCustomerId) {
        setLoadingDocs(false);
        return;
      }
      setLoadingDocs(true);
      setViewError('');
      try {
        let loadedList = [];
        let isCommon = false;

        // Step 1: Try Primary Common AgentCustomerDocument endpoint
        try {
          const commonRes = await rmCustomerService.getAgentCustomerDocumentsByCustomerId(rmCustomerId);
          const commonList = extractArray(commonRes);
          if (commonList.length > 0) {
            loadedList = commonList.map((doc) => normalizeHistoryDocument(doc, 'common'));
            isCommon = true;
          }
        } catch (commonErr) {
          console.warn('Common AgentCustomerDocument lookup failed or not found, attempting legacy fallback:', commonErr);
        }

        // Step 2: Fallback to Legacy RMCustomerDocument endpoint if common is empty or failed
        if (!isCommon || loadedList.length === 0) {
          try {
            const legacyRes = await rmCustomerService.getDocumentsByCustomerId(rmCustomerId);
            const legacyList = extractArray(legacyRes);
            if (legacyList.length > 0) {
              loadedList = legacyList.map((doc) => normalizeHistoryDocument(doc, 'legacy'));
            }
          } catch (legacyErr) {
            console.warn('Legacy RMCustomerDocument lookup failed:', legacyErr);
          }
        }

        const token = getAccessToken();
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const [customerTypesRes, rejectionRes] = await Promise.all([
          getCustomerDocumentTypes().catch(() => []),
          apiFetch(`${API_BASE_URL}/BackOfficeDocumentRejection`, { headers })
            .then((response) => (response.ok ? response.json() : []))
            .catch(() => []),
        ]);

        if (isMounted) {
          setDocuments(loadedList.map((doc, index) => ({ ...doc, __historyIndex: index })));
          setCustomerDocumentTypes(extractArray(customerTypesRes));
          setRejectionRecords(extractArray(rejectionRes).map(normalizeRejection));
        }
      } catch (err) {
        if (isMounted) {
          console.error('Failed to load customer documents:', err);
          setViewError('Unable to load customer documents.');
        }
      } finally {
        if (isMounted) {
          setLoadingDocs(false);
        }
      }
    };

    loadDocuments();

    return () => {
      isMounted = false;
    };
  }, [rmCustomerId]);

  if (!customer) return null;

  const customerName = customer.fullName || 'Unknown Customer';
  const rawCustomerCode =
    customer.customerCode ||
    customer.CustomerCode ||
    '';
  const displayCustomerCode =
    rawCustomerCode && String(rawCustomerCode).trim() !== ''
      ? String(rawCustomerCode).trim()
      : '—';
  const initial = customerName.charAt(0).toUpperCase();
  const mobile = customer.mobileNumber || 'N/A';
  const email =
    customer.email ||
    customer.Email ||
    customer.emailAddress ||
    customer.EmailAddress ||
    customer.emailId ||
    customer.EmailId ||
    'N/A';

  const formatDate = (dateString) => {
    if (!dateString) return '-';
    const d = new Date(dateString);
    if (isNaN(d.getTime())) return String(dateString);
    return d.toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      hour12: true,
    });
  };

  const submittedOn = formatDate(customer.createdAt);
  const workflowStatus = customer.workflowStatus || extractWorkflowStatus(customer);
  const status = workflowStatus.workflowStatusName || 'Status unavailable';

  // Resolve Names
  let productName = customer.loanProductName || customer.productName;
  const rawProdId = customer.loanProductId ?? customer.LoanProductId;
  const rawPurpId = customer.loanPurposeId ?? customer.LoanPurposeId;

  let matchedProd = null;
  if (rawProdId !== null && rawProdId !== undefined && rawProdId !== '') {
    matchedProd = loanProducts.find((x) => Number(x.loanProductId || x.id) === Number(rawProdId) || String(x.loanProductId || x.id) === String(rawProdId));
    if (matchedProd) {
      productName = matchedProd.productName || matchedProd.name;
    }
  }

  if (!productName || productName === 'N/A') {
    if (rawPurpId !== null && rawPurpId !== undefined && rawPurpId !== '') {
      const p = loanPurposes.find((x) => Number(x.loanPurposeId || x.id) === Number(rawPurpId) || String(x.loanPurposeId || x.id) === String(rawPurpId));
      if (p) productName = p.productName || p.purposeName || p.name;
    }
  }
  if (!productName) {
    productName = 'N/A';
  }

  const rawTypeId = matchedProd?.loanTypeId ?? matchedProd?.LoanTypeId ?? customer.loanTypeId ?? customer.LoanTypeId;
  const matchedType = rawTypeId !== null && rawTypeId !== undefined && rawTypeId !== ''
    ? loanTypes.find((t) => Number(t.loanTypeId || t.id) === Number(rawTypeId) || String(t.loanTypeId || t.id) === String(rawTypeId))
    : null;

  const loanTypeName = matchedType?.typeName || matchedType?.name || customer.loanTypeName || customer.LoanTypeName || 'N/A';

  let employmentTypeName = customer.employmentTypeName;
  if (!employmentTypeName && customer.employmentTypeId) {
    const e = employmentTypes.find((x) => Number(x.employmentTypeId || x.id) === Number(customer.employmentTypeId));
    if (e) employmentTypeName = e.employmentTypeName || e.name;
  }

  const loanAmount = customer.expectedLoanAmount
    ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(
        customer.expectedLoanAmount
      )
    : 'N/A';

  const remarks = customer.remarks || 'No remarks provided.';

  const getDocumentIcon = (name) => {
    const n = (name || '').toLowerCase();
    if (n.includes('image') || n.includes('photo')) return User;
    if (n.includes('pan') || n.includes('aadhaar') || n.includes('id')) return IdCard;
    if (n.includes('bank') || n.includes('passbook')) return Landmark;
    return FileText;
  };

  const handleViewDocument = async (doc) => {
    setViewError('');
    const requestId = ++previewRequestRef.current;
    releasePreviewUrl();
    setModalImage(null);
    try {
      const documentId =
        doc.agentCustomerDocumentId ??
        doc.rmCustomerDocumentId ??
        doc.id;

      if (!documentId) {
        throw new Error('Document ID is missing.');
      }

      let blob;
      if (doc.documentSource === 'common' || Boolean(doc.agentCustomerDocumentId)) {
        blob = await rmCustomerService.downloadAgentCustomerDocument(documentId);
      } else {
        blob = await rmCustomerService.downloadDocument(documentId);
      }

      const fileName = doc.fileName || doc.documentName || '';
      let mimeType = 'application/octet-stream';
      if (/\.(jpg|jpeg)$/i.test(fileName)) mimeType = 'image/jpeg';
      else if (/\.png$/i.test(fileName)) mimeType = 'image/png';
      else if (/\.pdf$/i.test(fileName)) mimeType = 'application/pdf';
      else if (/\.gif$/i.test(fileName)) mimeType = 'image/gif';

      const typedBlob = new Blob([blob], { type: mimeType });
      const url = window.URL.createObjectURL(typedBlob);
      if (requestId !== previewRequestRef.current) {
        window.URL.revokeObjectURL(url);
        return;
      }
      previewUrlRef.current = url;
      blobUrlsRef.current.push(url);
      setModalImage({
        src: url,
        kind: mimeType === 'application/pdf' ? 'pdf' : 'image',
        title: getDocumentName(doc),
      });
    } catch (err) {
      if (requestId !== previewRequestRef.current) return;
      console.error('Failed to view document', err);
      if (!err?.response) {
        setViewError('Unable to connect to document server.');
      } else if (err.response.status === 404) {
        setViewError('Document file not found.');
      } else if (err.response.status >= 500) {
        setViewError('Unable to retrieve document from server.');
      } else {
        setViewError('Unable to view document.');
      }
    }
  };

  const handleClose = () => {
    previewRequestRef.current += 1;
    releasePreviewUrl();
    setModalImage(null);
    cleanupBlobUrls();
    onClose();
  };

  return (
    <>
      <div className="customer-modal-backdrop" onClick={handleClose}>
        <div
          className="customer-modal-drawer"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
        >
          {/* Header Bar */}
          <div className="drawer-header">
            <div className="drawer-header-info">
              {profileImageUrl ? (
                <img
                  src={profileImageUrl}
                  alt={customerName}
                  className="drawer-avatar drawer-avatar-img"
                  onError={onProfileImageError}
                />
              ) : (
                <div
                  className="drawer-avatar"
                  style={{
                    backgroundColor: initial.match(/[A-M]/) ? '#EAF5EE' : '#EFF6FF',
                    color: initial.match(/[A-M]/) ? '#1A7A3C' : '#2563EB',
                  }}
                >
                  {initial}
                </div>
              )}
              <div className="drawer-title-text">
                <h2 title={customerName}>{customerName}</h2>
                <span>Customer Code: {displayCustomerCode}</span>
              </div>
            </div>
            <button
              type="button"
              className="drawer-close-btn"
              onClick={handleClose}
              aria-label="Close details"
            >
              <X size={18} />
            </button>
          </div>

          {/* Drawer Scrollable Content Body */}
          <div className="drawer-body">
            {viewError ? (
              <div className="drawer-error-alert" role="alert">
                <AlertCircle size={16} />
                <span>{viewError}</span>
              </div>
            ) : null}

            {/* Section 1: Basic Details */}
            <div className="drawer-section-card">
              <div className="drawer-section-title">
                <User size={16} /> Basic Information
              </div>
              <div className="drawer-grid-2">
                <div className="drawer-detail-item">
                  <span className="detail-label">Full Name</span>
                  <span className="detail-value">{customerName}</span>
                </div>
                <div className="drawer-detail-item">
                  <span className="detail-label">Mobile Number</span>
                  <span className="detail-value">{mobile}</span>
                </div>
                <div className="drawer-detail-item">
                  <span className="detail-label">Email Address</span>
                  <span className="detail-value">{email}</span>
                </div>
                <div className="drawer-detail-item">
                  <span className="detail-label">Employment Type</span>
                  <span className="detail-value">{employmentTypeName || 'N/A'}</span>
                </div>
                <div className="drawer-detail-item">
                  <span className="detail-label">Submitted Date & Time</span>
                  <span className="detail-value">{submittedOn}</span>
                </div>
                <div className="drawer-detail-item">
                  <span className="detail-label">Application Status</span>
                  <span className="detail-value" style={{ color: '#D97706', fontWeight: 600 }}>
                    {status}
                  </span>
                </div>
              </div>
            </div>

            {/* Section 2: Loan Requirements */}
            <div className="drawer-section-card">
              <div className="drawer-section-title">
                <CreditCard size={16} /> Loan Requirement
              </div>
              <div className="drawer-grid-2">
                <div className="drawer-detail-item">
                  <span className="detail-label">Loan Type</span>
                  <span className="detail-value">{loanTypeName}</span>
                </div>
                <div className="drawer-detail-item">
                  <span className="detail-label">Loan Product</span>
                  <span className="detail-value">{productName}</span>
                </div>
                <div className="drawer-detail-item">
                  <span className="detail-label">Expected Loan Amount</span>
                  <span className="detail-value detail-value--amount">{loanAmount}</span>
                </div>
              </div>
              <div className="drawer-detail-item" style={{ marginTop: '12px' }}>
                <span className="detail-label">Remarks / Notes</span>
                <span className="detail-value">{remarks}</span>
              </div>
            </div>

            {/* Section 3: Uploaded Documents */}
            <div className="drawer-section-card">
              <div className="drawer-section-title">
                <FileText size={16} /> Uploaded Documents ({documents.length})
              </div>

              {/* Tabs */}
              {!loadingDocs && documents.length > 0 && (
                <div className="drawer-doc-tabs">
                  <button
                    type="button"
                    className={`drawer-doc-tab-btn ${activeDocTab === 'original' ? 'drawer-doc-tab-btn--active' : ''}`}
                    onClick={() => setActiveDocTab('original')}
                  >
                    <span>Original Documents</span>
                    <span className="drawer-doc-tab-badge">{originalDocs.length}</span>
                  </button>
                  <button
                    type="button"
                    className={`drawer-doc-tab-btn ${activeDocTab === 'updated' ? 'drawer-doc-tab-btn--active' : ''}`}
                    onClick={() => setActiveDocTab('updated')}
                  >
                    <span>Updated Documents</span>
                    <span className="drawer-doc-tab-badge">{updatedDocs.length}</span>
                  </button>
                </div>
              )}

              <div className="drawer-documents-list">
                {loadingDocs ? (
                  <div style={{ color: '#64748b', fontSize: '13px', padding: '12px 0', textAlign: 'center' }}>
                    Loading documents...
                  </div>
                ) : documents.length === 0 ? (
                  <div style={{ color: '#64748b', fontSize: '13px', padding: '12px 0', textAlign: 'center' }}>
                    No documents uploaded.
                  </div>
                ) : activeDocTab === 'original' ? (
                  originalDocs.length === 0 ? (
                    <div style={{ color: '#64748b', fontSize: '13px', padding: '12px 0', textAlign: 'center' }}>
                      No original documents found.
                    </div>
                  ) : (
                    originalDocs.map((doc, idx) => {
                      const docName = getDocumentName(doc);
                      const IconComp = getDocumentIcon(docName);
                      return (
                        <div className="drawer-doc-card" key={doc.agentCustomerDocumentId || doc.rmCustomerDocumentId || doc.id || idx}>
                          <div className="drawer-doc-info">
                            <div className="drawer-doc-icon">
                              <IconComp size={18} />
                            </div>
                            <div>
                              <div className="drawer-doc-title-row">
                                <span className="drawer-doc-title">{docName}</span>
                                <span className="drawer-doc-badge drawer-doc-badge--original">Original</span>
                              </div>
                              <div className="drawer-doc-status">{doc.fileName || 'Uploaded'}</div>
                              {doc.createdAt && (
                                <div className="drawer-doc-date">
                                  <Clock size={10} /> {formatDate(doc.createdAt)}
                                </div>
                              )}
                            </div>
                          </div>
                          <button
                            type="button"
                            className="btn-doc-view"
                            onClick={() => handleViewDocument(doc)}
                          >
                            <Eye size={14} /> View
                          </button>
                        </div>
                      );
                    })
                  )
                ) : updatedDocs.length === 0 ? (
                  <div style={{ color: '#64748b', fontSize: '13px', padding: '12px 0', textAlign: 'center' }}>
                    No updated or replacement documents uploaded for this applicant.
                  </div>
                ) : (
                  updatedDocs.map((doc, idx) => {
                    const docName = getDocumentName(doc);
                    const IconComp = getDocumentIcon(docName);
                    return (
                      <div className="drawer-doc-card" key={doc.agentCustomerDocumentId || doc.rmCustomerDocumentId || doc.id || idx}>
                        <div className="drawer-doc-info">
                          <div className="drawer-doc-icon">
                            <IconComp size={18} />
                          </div>
                          <div>
                            <div className="drawer-doc-title-row">
                              <span className="drawer-doc-title">{docName}</span>
                              <div className="drawer-doc-badges-group">
                                <span className="drawer-doc-badge drawer-doc-badge--updated">
                                  {doc.versionLabel}
                                </span>
                                {doc.isLatest && (
                                  <span className="drawer-doc-badge drawer-doc-badge--latest">Latest</span>
                                )}
                              </div>
                            </div>
                            <div className="drawer-doc-status">{doc.fileName || 'Uploaded'}</div>
                            {doc.createdAt && (
                              <div className="drawer-doc-date">
                                <Clock size={10} /> {formatDate(doc.createdAt)}
                              </div>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          className="btn-doc-view"
                          onClick={() => handleViewDocument(doc)}
                        >
                          <Eye size={14} /> View
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="drawer-footer">
            <button type="button" className="btn-close-drawer" onClick={handleClose}>
              Close Details
            </button>
            {isConverted ? (
              <button
                type="button"
                className="btn-drawer-continue-app"
                onClick={() => onContinueToApp && onContinueToApp(customer)}
              >
                <ArrowRight size={15} />
                <span>Continue to Application</span>
              </button>
            ) : (
              <button
                type="button"
                className="btn-drawer-promote-app"
                onClick={() => onPromote && onPromote(customer)}
                disabled={Boolean(isPromoting)}
              >
                {isPromoting ? (
                  <>
                    <RefreshCw size={15} className="animate-spin" />
                    <span>Creating Application...</span>
                  </>
                ) : (
                  <>
                    <UserCheck size={15} />
                    <span>Promote to Application</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* FULL DOCUMENT PREVIEW */}
      {modalImage && (
        <div
          className="rm-document-preview-backdrop"
          onClick={() => {
            previewRequestRef.current += 1;
            releasePreviewUrl();
            setModalImage(null);
          }}
        >
          <div className="rm-document-preview-content" onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-label={`${modalImage.title} preview`}>
            <div className="rm-document-preview-header">
              <span className="rm-document-preview-title">{modalImage.title}</span>
              <button
                type="button"
                className="rm-document-preview-close"
                aria-label="Close document preview"
                onClick={() => {
                  previewRequestRef.current += 1;
                  releasePreviewUrl();
                  setModalImage(null);
                }}
              >
                <X size={18} />
              </button>
            </div>
            <div className="rm-document-preview-body">
              {modalImage.kind === 'pdf' ? (
                <iframe title={modalImage.title} src={modalImage.src} className="rm-document-preview-frame" />
              ) : (
                <img src={modalImage.src} alt={`${modalImage.title} preview`} className="rm-document-preview-image" />
              )}
            </div>
            <div className="rm-document-preview-footer">
              <button
                type="button"
                className="rm-document-preview-footer-btn"
                onClick={() => {
                  previewRequestRef.current += 1;
                  releasePreviewUrl();
                  setModalImage(null);
                }}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
