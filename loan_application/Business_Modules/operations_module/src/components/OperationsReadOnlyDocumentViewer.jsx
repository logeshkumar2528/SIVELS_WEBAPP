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

function renderReadOnlyField(label, value) {
  if (!value) return null;
  return (
    <div className="operations-readonly-documents-info-field" key={label}>
      <span>{label}</span>
      <strong>{value}</strong>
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
  const objectUrlRef = useRef(null);
  const previewCloseButtonRef = useRef(null);
  const previewTriggerRef = useRef(null);
  const [loadState, setLoadState] = useState({ status: 'loading', message: '' });
  const [documents, setDocuments] = useState([]);
  const [warning, setWarning] = useState('');
  const [applicationInfo, setApplicationInfo] = useState(null);
  const [downloadingKey, setDownloadingKey] = useState('');
  const [downloadError, setDownloadError] = useState('');
  const [retryKey, setRetryKey] = useState(0);
  const [preview, setPreview] = useState(null);

  const title = VIEW_TITLES[mode] || VIEW_TITLES.all;
  const loadDocuments = mode === 'verification'
    ? operationsReadOnlyDocumentService.loadVerificationDocuments
    : operationsReadOnlyDocumentService.loadAllDocuments;

  useEffect(() => {
    const requestId = ++requestIdRef.current;
    let active = true;
    setLoadState({ status: 'loading', message: '' });
    setDocuments([]);
    setWarning('');
    setApplicationInfo(null);
    setDownloadError('');
    setPreview(null);

    const documentsRequest = loadDocuments(application);
    const informationRequest = mode === 'all'
      ? operationsReadOnlyDocumentService.loadReadOnlyApplicationInformation(application)
      : Promise.resolve(null);

    Promise.allSettled([documentsRequest, informationRequest])
      .then(([documentsResult, informationResult]) => {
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
            applicability: { state: 'request-failure' },
            collateral: { state: 'unavailable', message: getErrorMessage(informationResult.reason) },
            guarantor: { state: 'unavailable', message: getErrorMessage(informationResult.reason), documents: [] },
          };
        const infoGuarantorDocuments = info?.guarantor?.state === 'available'
          ? (info.guarantor.documents || [])
          : [];
        setApplicationInfo(info);
        setDocuments([...(result.documents || []), ...infoGuarantorDocuments]);
        setWarning([result.warning, info?.guarantor?.state === 'unavailable' ? info.guarantor.message : '', info?.collateral?.state === 'unavailable' ? info.collateral.message : '']
          .filter(Boolean)
          .join(' '));
        setLoadState({ status: 'ready', message: '' });
      });

    return () => {
      active = false;
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, [application, loadDocuments, mode, retryKey]);

  const groupedDocuments = useMemo(() => {
    const groups = new Map();
    documents.forEach((document) => {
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
  }, [documents]);

  const closePreview = ({ restoreFocus = true } = {}) => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
    setPreview(null);
    if (restoreFocus) requestAnimationFrame(() => previewTriggerRef.current?.focus());
  };

  useEffect(() => {
    if (preview) previewCloseButtonRef.current?.focus();
  }, [preview?.status]);

  const viewDocument = async (document, event) => {
    if (!document.canView) return;
    previewTriggerRef.current = event?.currentTarget || null;
    closePreview({ restoreFocus: false });
    setPreview({ status: 'loading', document, message: '' });
    try {
      const result = normalizeDocumentDownload(
        await operationsReadOnlyDocumentService.downloadDocument(document),
        document.fileName || document.documentName
      );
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
      objectUrlRef.current = objectUrl;
      setPreview({ status: 'ready', document, objectUrl, previewType, message: '' });
    } catch (error) {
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

  const guarantor = applicationInfo?.guarantor?.state === 'available'
    ? applicationInfo.guarantor.guarantor
    : null;
  const guarantorAadhaar = guarantor?.aadhaar || {};
  const guarantorName = firstValue(guarantor, 'fullName', 'FullName', 'guarantorName', 'GuarantorName', 'name', 'Name');
  const collateralRecords = applicationInfo?.collateral?.state === 'available'
    ? applicationInfo.collateral.records
    : [];

  return (
    <>
      <div className="operations-readonly-documents" role="dialog" aria-modal="true" aria-labelledby="operations-readonly-documents-title">
      <div className="operations-readonly-documents-window">
        <header className="operations-readonly-documents-header">
          <div>
            <h2 id="operations-readonly-documents-title">{title}</h2>
            <p>{application?.fullName || 'Selected application'}</p>
          </div>
          <button type="button" className="operations-readonly-documents-close" onClick={onClose} aria-label={`Close ${title}`}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="operations-readonly-documents-body">
          {loadState.status === 'loading' && <p className="operations-readonly-documents-state" role="status">Loading documents…</p>}
          {loadState.status === 'error' && (
            <div className="operations-readonly-documents-state" role="alert">
              <p>{loadState.message}</p>
              <button type="button" onClick={() => setRetryKey((value) => value + 1)}>
                <RefreshCw size={14} aria-hidden="true" /> Retry
              </button>
            </div>
          )}
          {loadState.status === 'ready' && (
            <>
              {warning && <p className="operations-readonly-documents-warning">{warning}</p>}
              {downloadError && <p className="operations-readonly-documents-warning" role="alert">{downloadError}</p>}
              {mode === 'all' && applicationInfo && (
                <div className="operations-readonly-documents-information">
                  {applicationInfo.applicability?.state !== 'resolved' && (
                    <p className="operations-readonly-documents-warning">
                      Applicability is unavailable ({applicationInfo.applicability?.state || 'unknown'}); optional sections were not treated as absent.
                    </p>
                  )}
                  {applicationInfo.collateral?.state === 'available' && (
                    <section className="operations-readonly-documents-info-card" aria-labelledby="operations-collateral-title">
                      <h3 id="operations-collateral-title">Collateral Details</h3>
                      {collateralRecords.length === 0 ? (
                        <p className="operations-readonly-documents-info-empty">No saved collateral details are available.</p>
                      ) : (
                        <div className="operations-readonly-documents-info-grid">
                          {collateralRecords.map((record, index) => (
                            <div className="operations-readonly-documents-info-record" key={String(record.applicationCollateralDetailsId || index)}>
                              {renderReadOnlyField('Property', firstValue(record, 'propertyName', 'PropertyName', 'typeOfProperty', 'TypeOfProperty'))}
                              {renderReadOnlyField('Usage', firstValue(record, 'propertyUsageName', 'PropertyUsageName', 'usage', 'Usage'))}
                              {renderReadOnlyField('Address', firstValue(record, 'locationAddress', 'LocationAddress', 'propertyAddress', 'PropertyAddress'))}
                              {renderReadOnlyField('Estimated Value', firstValue(record, 'estimatedValue', 'EstimatedValue'))}
                            </div>
                          ))}
                        </div>
                      )}
                    </section>
                  )}
                  {applicationInfo.guarantor?.state === 'available' && (
                    <section className="operations-readonly-documents-info-card" aria-labelledby="operations-guarantor-title">
                      <h3 id="operations-guarantor-title">Guarantor Details</h3>
                      <div className="operations-readonly-documents-info-grid">
                        {renderReadOnlyField('Name', guarantorName)}
                        {renderReadOnlyField('Date of Birth', firstValue(guarantor, 'dateOfBirth', 'DateOfBirth', 'dob', 'Dob'))}
                        {renderReadOnlyField('Gender', firstValue(guarantor, 'gender', 'Gender'))}
                        {renderReadOnlyField('Relationship', firstValue(guarantor, 'relationship', 'Relationship', 'relationshipName', 'RelationshipName'))}
                        {renderReadOnlyField('Mobile', firstValue(guarantor, 'mobileNumber', 'MobileNumber', 'mobile', 'Mobile'))}
                        {renderReadOnlyField('Email', firstValue(guarantor, 'email', 'Email', 'emailAddress', 'EmailAddress'))}
                        {renderReadOnlyField('PAN', firstValue(guarantor, 'panNumber', 'PanNumber', 'pan', 'PAN'))}
                        {renderReadOnlyField('Aadhaar', firstValue(guarantorAadhaar, 'maskedAadhaar', 'MaskedAadhaar', 'maskedAadhaarNumber', 'MaskedAadhaarNumber'))}
                        {renderReadOnlyField('Address', formatAddress(firstValue(guarantor, 'currentAddress', 'CurrentAddress', 'address', 'Address')))}
                      </div>
                      <p className="operations-readonly-documents-info-count">
                        Guarantor documents: {applicationInfo.guarantor.documents?.length || 0}
                      </p>
                    </section>
                  )}
                </div>
              )}
              {documents.length === 0 ? (
                <p className="operations-readonly-documents-state">No saved documents are available for this application.</p>
              ) : (
                groupedDocuments.map(([sequence, group]) => (
                  <section key={sequence} className="operations-readonly-documents-group" aria-labelledby={`operations-documents-group-${sequence}`}>
                    <h3 id={`operations-documents-group-${sequence}`}>
                      {sequence === 'guarantor' ? 'Guarantor' : getApplicationDocumentApplicantLabel(sequence)}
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
            </>
          )}

        </div>

        <footer className="operations-readonly-documents-footer">
          <button type="button" onClick={onClose}>Close</button>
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
