import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Eye, RefreshCw, X } from 'lucide-react';
import {
  getApplicationDocumentApplicantLabel,
  getApplicationDocumentTypeLabel,
  normalizeDocumentDownload,
  operationsReadOnlyDocumentService,
} from '../services/operationsReadOnlyDocumentService';
import './OperationsReadOnlyDocumentViewer.css';

const VIEW_TITLES = Object.freeze({
  all: 'All Documents',
  verification: 'Verification Documents',
  guarantor: 'Guarantor Details',
});

const MIME_BY_EXTENSION = Object.freeze({
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
});

function getErrorMessage(error) {
  const status = error?.response?.status;
  if (status === 401) return 'Your session has expired. Please sign in again to view documents.';
  if (status === 403) return 'You do not have permission to view documents for this application.';
  if (status === 404) return 'The requested document is not available.';
  return error?.response?.data?.message || error?.message || 'Unable to load documents.';
}

function getFileExtension(fileName) {
  const normalized = String(fileName || '').toLowerCase();
  const dotIndex = normalized.lastIndexOf('.');
  return dotIndex >= 0 ? normalized.slice(dotIndex) : '';
}

function firstValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && String(record[key]).trim() !== '') return record[key];
  }
  return '';
}

function formatAddress(value) {
  if (!value || typeof value !== 'object') return String(value || '').trim();
  return [
    firstValue(value, 'addressLine1', 'AddressLine1', 'line1', 'Line1'),
    firstValue(value, 'addressLine2', 'AddressLine2', 'line2', 'Line2'),
    firstValue(value, 'landmark', 'Landmark'),
    firstValue(value, 'city', 'City'),
    firstValue(value, 'state', 'State'),
    firstValue(value, 'pincode', 'Pincode', 'pinCode', 'PinCode'),
  ].filter(Boolean).join(', ');
}

function formatGuarantorDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return [
    String(date.getDate()).padStart(2, '0'),
    String(date.getMonth() + 1).padStart(2, '0'),
    date.getFullYear(),
  ].join('-');
}

function formatGuarantorGender(value) {
  const normalized = String(value || '').trim().toUpperCase();
  if (normalized === 'M' || normalized === 'MALE') return 'Male';
  if (normalized === 'F' || normalized === 'FEMALE') return 'Female';
  if (normalized === 'O' || normalized === 'OTHER') return 'Other';
  return value || '';
}

function renderReadOnlyField(label, value) {
  return (
    <div className="operations-readonly-documents-info-field" key={label}>
      <span>{label}</span>
      <strong>{value || 'Not available'}</strong>
    </div>
  );
}

function resolvePreviewType(download) {
  const declaredType = String(download.contentType || download.blob?.type || '').toLowerCase();
  const extensionType = MIME_BY_EXTENSION[getFileExtension(download.fileName)];
  const inferredType = declaredType === 'application/octet-stream' || !declaredType
    ? extensionType || declaredType
    : declaredType;
  if (inferredType === 'application/pdf') return 'pdf';
  if (['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/bmp'].includes(inferredType)) return 'image';
  return null;
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-IN');
}

function DocumentRow({ document, onView, onDownload, loading, downloading }) {
  return (
    <tr>
      <td>{getApplicationDocumentTypeLabel(document)}</td>
      <td>{document.documentName || '—'}</td>
      <td>
        <div className="operations-readonly-documents-metadata">
          <span>{document.sourceLabel}</span>
          {formatDate(document.createdAt) && <span>{formatDate(document.createdAt)}</span>}
          {document.remarks && <span>Remarks: {document.remarks}</span>}
          {document.verificationResult && <span>Result: {document.verificationResult}</span>}
          {document.ownerType === 'guarantor' && <span>{document.isVerified ? 'Verified' : 'Not verified'}</span>}
          {document.reportMessage && <span>{document.reportMessage}</span>}
          {!document.canView && <span>{document.unavailableMessage || 'No downloadable file is available.'}</span>}
          {document.stampAddress && <span>Address: {document.stampAddress}</span>}
          {(document.stampLatitude || document.stampLongitude) && <span>GPS: {document.stampLatitude || '—'}, {document.stampLongitude || '—'}</span>}
        </div>
      </td>
      <td>
        <div className="operations-readonly-documents-actions">
          <button
            type="button"
            className="operations-readonly-documents-view-button"
            onClick={(event) => onView(document, event)}
            disabled={!document.canView || loading}
          >
            <Eye size={13} aria-hidden="true" />
            {loading ? 'Opening…' : document.canView ? 'View' : 'Unavailable'}
          </button>
          <button
            type="button"
            className="operations-readonly-documents-download-button"
            onClick={() => onDownload(document)}
            disabled={!document.canView || downloading}
          >
            <Download size={13} aria-hidden="true" />
            {downloading ? 'Downloading…' : 'Download'}
          </button>
        </div>
      </td>
    </tr>
  );
}

export default function OperationsReadOnlyDocumentViewer({ application, mode, onClose }) {
  const requestIdRef = useRef(0);
  const previewRequestIdRef = useRef(0);
  const objectUrlRef = useRef(null);
  const applicationRef = useRef(application);
  const previewCloseButtonRef = useRef(null);
  const previewTriggerRef = useRef(null);
  const [loadState, setLoadState] = useState({ status: 'loading', message: '' });
  const [documents, setDocuments] = useState([]);
  const [warning, setWarning] = useState('');
  const [applicationInfo, setApplicationInfo] = useState(null);
  const [guarantorAvailability, setGuarantorAvailability] = useState({ state: 'loading', message: '' });
  const [guarantorViewOpen, setGuarantorViewOpen] = useState(mode === 'guarantor');
  const [guarantorInfo, setGuarantorInfo] = useState(null);
  const [guarantorLoadState, setGuarantorLoadState] = useState({ status: 'idle', message: '' });
  const [guarantorRetryKey, setGuarantorRetryKey] = useState(0);
  const [downloadingKey, setDownloadingKey] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [preview, setPreview] = useState(null);

  const isGuarantorMode = guarantorViewOpen || mode === 'guarantor';
  const title = isGuarantorMode ? VIEW_TITLES.guarantor : (VIEW_TITLES[mode] || VIEW_TITLES.all);
  applicationRef.current = application;
  const productDetails = application?.applicationProductDetails
    || application?.ApplicationProductDetails
    || application?.productDetails
    || application?.ProductDetails
    || null;
  const applicationCustomerId = String(firstValue(application, 'agentCustomerId', 'AgentCustomerId') || '');
  const applicationProductDetailsId = String(
    firstValue(application, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
      || firstValue(productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'id', 'Id')
      || '',
  );
  const applicationLoanProductId = String(
    firstValue(application, 'loanProductId', 'LoanProductId')
      || firstValue(productDetails, 'loanProductId', 'LoanProductId')
      || '',
  );
  const loadDocuments = useMemo(() => (
    mode === 'verification'
      ? operationsReadOnlyDocumentService.loadVerificationDocuments
      : operationsReadOnlyDocumentService.loadAllDocuments
  ), [mode]);

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    let active = true;
    setLoadState({ status: 'loading', message: '' });
    setDocuments([]);
    setWarning('');
    setApplicationInfo(null);
    if (mode === 'all') setGuarantorAvailability({ state: 'loading', message: '' });
    else setGuarantorAvailability({ state: 'idle', message: '' });
    setDownloadError('');
    setPreview(null);

    const currentApplication = applicationRef.current;
    const documentsRequest = mode === 'guarantor'
      ? Promise.resolve({ documents: [], warning: '', errors: [] })
      : loadDocuments(currentApplication);
    const informationRequest = mode === 'guarantor'
      ? operationsReadOnlyDocumentService.loadReadOnlyApplicationInformation(currentApplication)
      : Promise.resolve(null);
    const availabilityRequest = mode === 'all'
      ? operationsReadOnlyDocumentService.loadReadOnlyGuarantorAvailability(currentApplication)
      : Promise.resolve(null);

    Promise.allSettled([documentsRequest, informationRequest, availabilityRequest])
      .then(([documentsResult, informationResult, availabilityResult]) => {
        if (!active || requestId !== requestIdRef.current) return;
        if (documentsResult.status === 'rejected') {
          setLoadState({ status: 'error', message: getErrorMessage(documentsResult.reason) });
          return;
        }
        const result = documentsResult.value;
        if (result.errors?.length) {
          setLoadState({ status: 'error', message: getErrorMessage(result.errors[0]) });
          return;
        }
        const info = informationResult.status === 'fulfilled'
          ? informationResult.value
          : {
            guarantor: { state: 'unavailable', message: getErrorMessage(informationResult.reason), documents: [] },
          };
        const infoGuarantorDocuments = mode === 'guarantor' && info?.guarantor?.state === 'available'
          ? (info.guarantor.documents || [])
          : [];
        const availability = availabilityResult.status === 'fulfilled'
          ? availabilityResult.value
          : { state: 'unavailable', message: getErrorMessage(availabilityResult.reason) };
        setApplicationInfo(mode === 'guarantor' ? info : null);
        setGuarantorAvailability(mode === 'all' ? availability : { state: 'idle', message: '' });
        setDocuments(mode === 'guarantor' ? infoGuarantorDocuments : (result.documents || []));
        setWarning([mode === 'guarantor' ? '' : result.warning, mode === 'guarantor' && info?.guarantor?.state === 'unavailable' ? info.guarantor.message : '']
          .filter(Boolean)
          .join(' '));
        setLoadState({ status: 'ready', message: '' });
      });

    return () => {
      active = false;
      requestIdRef.current += 1;
      previewRequestIdRef.current += 1;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [applicationCustomerId, applicationProductDetailsId, applicationLoanProductId, loadDocuments, mode, retryKey]);

  useEffect(() => {
    if (!guarantorViewOpen || mode === 'guarantor') return undefined;
    let active = true;
    setGuarantorLoadState({ status: 'loading', message: '' });
    setGuarantorInfo(null);
    operationsReadOnlyDocumentService.loadReadOnlyApplicationInformation(applicationRef.current)
      .then((info) => {
        if (!active) return;
        setGuarantorInfo(info);
        setGuarantorLoadState({ status: 'ready', message: '' });
      })
      .catch((error) => {
        if (!active) return;
        setGuarantorInfo({ guarantor: { state: 'unavailable', documents: [], message: getErrorMessage(error) } });
        setGuarantorLoadState({ status: 'ready', message: '' });
      });
    return () => {
      active = false;
    };
  }, [applicationCustomerId, applicationLoanProductId, applicationProductDetailsId, guarantorRetryKey, guarantorViewOpen, mode]);

  const activeGuarantorInfo = guarantorViewOpen && mode !== 'guarantor'
    ? guarantorInfo
    : applicationInfo;
  const visibleDocuments = guarantorViewOpen && mode !== 'guarantor'
    ? (guarantorInfo?.guarantor?.state === 'available' ? guarantorInfo.guarantor.documents || [] : [])
    : mode === 'all'
      ? documents.filter((document) => document.ownerType !== 'guarantor' && document.source !== 'GuarantorCustomerDocumentProof')
      : documents;

  const groupedDocuments = useMemo(() => {
    const groups = new Map();
    visibleDocuments.forEach((document) => {
      const groupKey = document.ownerType === 'guarantor'
        ? 'guarantor'
        : Number(document.applicantSequence) || 0;
      if (!groups.has(groupKey)) groups.set(groupKey, []);
      groups.get(groupKey).push(document);
    });
    return [...groups.entries()].sort(([left], [right]) => {
      if (left === 'guarantor') return 1;
      if (right === 'guarantor') return -1;
      return left - right;
    });
  }, [visibleDocuments]);

  const closePreview = ({ restoreFocus = true } = {}) => {
    previewRequestIdRef.current += 1;
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setPreview(null);
    if (restoreFocus) requestAnimationFrame(() => previewTriggerRef.current?.focus());
  };

  const openGuarantorView = () => {
    closePreview({ restoreFocus: false });
    setGuarantorRetryKey(0);
    setGuarantorViewOpen(true);
  };

  const retryGuarantorView = () => {
    if (mode === 'guarantor') setRetryKey((value) => value + 1);
    else setGuarantorRetryKey((value) => value + 1);
  };

  const handleViewerClose = () => {
    if (isGuarantorMode && mode !== 'guarantor') {
      closePreview({ restoreFocus: false });
      setGuarantorViewOpen(false);
      setGuarantorInfo(null);
      setGuarantorLoadState({ status: 'idle', message: '' });
      return;
    }
    onClose();
  };

  useEffect(() => {
    if (preview) previewCloseButtonRef.current?.focus();
  }, [preview?.status]);

  const viewDocument = async (document, event) => {
    if (!document.canView) return;
    previewTriggerRef.current = event?.currentTarget || null;
    closePreview({ restoreFocus: false });
    const previewRequestId = ++previewRequestIdRef.current;
    setPreview({ status: 'loading', document, message: '' });
    try {
      const result = normalizeDocumentDownload(
        await operationsReadOnlyDocumentService.downloadDocument(document),
        document.fileName || document.documentName
      );
      if (previewRequestId !== previewRequestIdRef.current) return;
      const previewType = resolvePreviewType(result);
      if (!previewType) {
        setPreview({
          status: 'unsupported',
          document,
          message: 'This file format cannot be previewed safely in the Maker viewer.',
        });
        return;
      }
      const objectUrl = URL.createObjectURL(result.blob);
      if (previewRequestId !== previewRequestIdRef.current) {
        URL.revokeObjectURL(objectUrl);
        return;
      }
      objectUrlRef.current = objectUrl;
      setPreview({ status: 'ready', document, objectUrl, previewType, message: '' });
    } catch (error) {
      if (previewRequestId !== previewRequestIdRef.current) return;
      setPreview({ status: 'error', document, message: getErrorMessage(error) });
    }
  };

  const downloadDocument = async (documentRecord) => {
    if (!documentRecord.canView) return;
    const key = `${documentRecord.source}-${documentRecord.id ?? documentRecord.documentName}`;
    setDownloadingKey(key);
    setDownloadError('');
    try {
      let objectUrl = preview?.status === 'ready' && preview.document === documentRecord
        ? preview.objectUrl
        : null;
      let shouldRevoke = false;
      if (!objectUrl) {
        const result = normalizeDocumentDownload(
          await operationsReadOnlyDocumentService.downloadDocument(documentRecord),
          documentRecord.fileName || documentRecord.documentName
        );
        objectUrl = URL.createObjectURL(result.blob);
        shouldRevoke = true;
      }
      const anchor = window.document.createElement('a');
      anchor.href = objectUrl;
      anchor.download = documentRecord.fileName || documentRecord.documentName || 'document';
      anchor.click();
      if (shouldRevoke) URL.revokeObjectURL(objectUrl);
    } catch (error) {
      setDownloadError(getErrorMessage(error));
    } finally {
      setDownloadingKey('');
    }
  };

  const displayedLoadState = isGuarantorMode && mode !== 'guarantor' ? guarantorLoadState : loadState;
  const displayedWarning = [
    isGuarantorMode ? '' : warning,
    isGuarantorMode && mode !== 'guarantor' && activeGuarantorInfo?.guarantor?.state === 'unavailable'
      ? activeGuarantorInfo.guarantor.message
      : '',
  ].filter(Boolean).join(' ');
  const guarantor = activeGuarantorInfo?.guarantor?.state === 'available'
    ? activeGuarantorInfo.guarantor.guarantor
    : null;
  const guarantorAadhaar = guarantor?.aadhaar || {};
  const guarantorName = firstValue(guarantor, 'fullName', 'FullName', 'guarantorName', 'GuarantorName', 'name', 'Name');
  const guarantorAadhaarAddress = firstValue(guarantorAadhaar, 'address', 'Address')
    || firstValue(guarantor, 'aadhaarAddress', 'AadhaarAddress');
  const guarantorUsesAadhaarAddress = String(firstValue(guarantor, 'mailingAsCurrent', 'MailingAsCurrent') || '').toLowerCase() === 'true'
    || firstValue(guarantor, 'mailingAsCurrent', 'MailingAsCurrent') === true;
  const guarantorCurrentAddress = guarantorUsesAadhaarAddress
    ? 'Same as Aadhaar Address'
    : formatAddress(firstValue(guarantor, 'currentAddress', 'CurrentAddress', 'mailingAddress', 'MailingAddress'));
  const guarantorAadhaarVerified = firstValue(guarantor, 'aadhaarVerified', 'AadhaarVerified') === true
    || String(firstValue(guarantor, 'aadhaarVerified', 'AadhaarVerified') || '').toLowerCase() === 'true';

  return (
    <>
      <div className="operations-readonly-documents" role="dialog" aria-modal="true" aria-labelledby="operations-readonly-documents-title">
      <div className="operations-readonly-documents-window">
        <header className="operations-readonly-documents-header">
          <div>
            <h2 id="operations-readonly-documents-title">{title}</h2>
            <p>{application?.fullName || 'Selected application'}</p>
          </div>
          <button type="button" className="operations-readonly-documents-close" onClick={handleViewerClose} aria-label={`Close ${title}`}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="operations-readonly-documents-body">
          {displayedLoadState.status === 'loading' && <p className="operations-readonly-documents-state" role="status">Loading documents…</p>}
          {displayedLoadState.status === 'error' && (
            <div className="operations-readonly-documents-state" role="alert">
              <p>{displayedLoadState.message}</p>
              <button type="button" onClick={() => setRetryKey((value) => value + 1)}>
                <RefreshCw size={14} aria-hidden="true" /> Retry
              </button>
            </div>
          )}
          {displayedLoadState.status === 'ready' && (
            <>
              {displayedWarning && <p className="operations-readonly-documents-warning">{displayedWarning}</p>}
              {downloadError && <p className="operations-readonly-documents-warning" role="alert">{downloadError}</p>}
              {isGuarantorMode && activeGuarantorInfo?.guarantor?.state === 'unavailable' && (
                <div className="operations-readonly-documents-state" role="alert">
                  <p>{activeGuarantorInfo.guarantor.message || 'Guarantor details could not be loaded.'}</p>
                  <button type="button" onClick={retryGuarantorView}>
                    <RefreshCw size={14} aria-hidden="true" /> Retry
                  </button>
                </div>
              )}
              {isGuarantorMode && activeGuarantorInfo?.guarantor?.state === 'available' && (
                <div className="operations-readonly-documents-information">
                  <section className="operations-readonly-documents-info-card" aria-labelledby="operations-guarantor-title">
                    <h3 id="operations-guarantor-title">Guarantor Details</h3>
                    <div className="operations-readonly-documents-info-grid">
                      {renderReadOnlyField('Full Name', guarantorName)}
                      {renderReadOnlyField('PAN Number', firstValue(guarantor, 'panCardNo', 'PanCardNo', 'panNumber', 'PanNumber', 'pan', 'PAN'))}
                      {renderReadOnlyField('Mobile Number', firstValue(guarantor, 'mobileNumber', 'MobileNumber', 'mobile', 'Mobile'))}
                      {renderReadOnlyField('Email', firstValue(guarantor, 'email', 'Email', 'emailAddress', 'EmailAddress'))}
                      {renderReadOnlyField('Relationship to Applicant', firstValue(guarantor, 'relationshipToApplicant', 'RelationshipToApplicant', 'relationship', 'Relationship', 'relationshipName', 'RelationshipName'))}
                      {renderReadOnlyField('Date of Birth', formatGuarantorDate(firstValue(guarantor, 'dateOfBirth', 'DateOfBirth', 'dob', 'Dob')))}
                      {renderReadOnlyField('Gender', formatGuarantorGender(firstValue(guarantor, 'gender', 'Gender', 'genderName', 'GenderName')))}
                      {renderReadOnlyField('Masked Aadhaar', firstValue(guarantorAadhaar, 'maskedAadhaar', 'MaskedAadhaar', 'maskedAadhaarNumber', 'MaskedAadhaarNumber'))}
                      {renderReadOnlyField('Aadhaar Verification', guarantorAadhaarVerified ? 'Verified' : 'Not Verified')}
                      {renderReadOnlyField('Aadhaar Address', formatAddress(guarantorAadhaarAddress))}
                      {renderReadOnlyField('Current / Mailing Address', guarantorCurrentAddress)}
                    </div>
                  </section>
                </div>
              )}
              {isGuarantorMode && activeGuarantorInfo?.guarantor?.state === 'absent' ? (
                <p className="operations-readonly-documents-state">No active Guarantor exists for this application.</p>
              ) : isGuarantorMode && activeGuarantorInfo?.guarantor?.state === 'unavailable' ? null : visibleDocuments.length === 0 ? (
                <p className="operations-readonly-documents-state">No saved documents are available for this application.</p>
              ) : (
                groupedDocuments.map(([sequence, group]) => (
                  <section key={sequence} className="operations-readonly-documents-group" aria-labelledby={`operations-documents-group-${sequence}`}>
                    <h3 id={`operations-documents-group-${sequence}`}>
                      {sequence === 'guarantor' ? 'Guarantor Documents' : getApplicationDocumentApplicantLabel(sequence)}
                    </h3>
                    <div className="operations-readonly-documents-table-wrap">
                      <table className="operations-readonly-documents-table">
                        <thead>
                          <tr>
                            <th scope="col">Document Type</th>
                            <th scope="col">Document Name</th>
                            <th scope="col">Details</th>
                            <th scope="col">Action</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.map((document) => (
                            <DocumentRow
                              key={`${document.source}-${document.id ?? document.documentName}`}
                              document={document}
                              onView={viewDocument}
                              onDownload={downloadDocument}
                              loading={preview?.status === 'loading' && preview.document === document}
                              downloading={downloadingKey === `${document.source}-${document.id ?? document.documentName}`}
                            />
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </section>
                ))
              )}
              {mode === 'all' && !isGuarantorMode && guarantorAvailability.state !== 'absent' && (
                <section className="operations-readonly-documents-info-card operations-readonly-documents-guarantor-card" aria-labelledby="operations-guarantor-card-title">
                  <div className="operations-readonly-documents-guarantor-card__header">
                    <h3 id="operations-guarantor-card-title">Guarantor</h3>
                    {guarantorAvailability.state === 'available' && (
                      <button type="button" className="operations-readonly-documents-view-button" onClick={openGuarantorView}>
                        <Eye size={13} aria-hidden="true" /> View
                      </button>
                    )}
                  </div>
                  {guarantorAvailability.state === 'loading' && <p className="operations-readonly-documents-info-count">Checking guarantor availability…</p>}
                  {guarantorAvailability.state === 'unavailable' && (
                    <div className="operations-readonly-documents-info-count" role="alert">
                      <span>{guarantorAvailability.message || 'Guarantor availability could not be determined.'}</span>
                      <button type="button" onClick={() => setRetryKey((value) => value + 1)}>Retry</button>
                    </div>
                  )}
                </section>
              )}
            </>
          )}

        </div>

        <footer className="operations-readonly-documents-footer">
          <button type="button" onClick={handleViewerClose}>Close</button>
        </footer>
      </div>
      </div>
      {preview && (
        <div className="operations-readonly-document-preview-modal" role="dialog" aria-modal="true" aria-labelledby="operations-readonly-document-preview-title">
          <div className="operations-readonly-document-preview-modal__window">
            <header className="operations-readonly-document-preview-modal__header">
              <div>
                <h2 id="operations-readonly-document-preview-title">{preview.document.documentName || 'Document preview'}</h2>
                <p>{getApplicationDocumentTypeLabel(preview.document)}</p>
              </div>
              <button
                ref={previewCloseButtonRef}
                type="button"
                className="operations-readonly-documents-close"
                onClick={closePreview}
                aria-label="Close document preview"
              >
                <X size={18} aria-hidden="true" />
              </button>
            </header>
            <div className="operations-readonly-document-preview-modal__body">
              {preview.status === 'loading' && <p className="operations-readonly-documents-state">Opening document preview…</p>}
              {preview.status === 'error' && <p className="operations-readonly-documents-state" role="alert">{preview.message}</p>}
              {preview.status === 'unsupported' && <p className="operations-readonly-documents-state">{preview.message}</p>}
              {preview.status === 'ready' && preview.previewType === 'pdf' && (
                <iframe title={`${preview.document.documentName || 'Document'} preview`} src={preview.objectUrl} />
              )}
              {preview.status === 'ready' && preview.previewType === 'image' && (
                <img src={preview.objectUrl} alt={preview.document.documentName || 'Document preview'} />
              )}
            </div>
            <footer className="operations-readonly-document-preview-modal__footer">
              <button type="button" onClick={closePreview}>Close</button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
