import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, RefreshCw, X } from 'lucide-react';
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

function DocumentRow({ document, onView, loading }) {
  return (
    <tr>
      <td>{getApplicationDocumentTypeLabel(document)}</td>
      <td>{document.documentName || '—'}</td>
      <td>
        <div className="operations-readonly-documents-metadata">
          <span>{document.sourceLabel}</span>
          {formatDate(document.createdAt) && <span>{formatDate(document.createdAt)}</span>}
          {document.remarks && <span>Remarks: {document.remarks}</span>}
          {document.stampAddress && <span>Address: {document.stampAddress}</span>}
          {(document.stampLatitude || document.stampLongitude) && <span>GPS: {document.stampLatitude || '—'}, {document.stampLongitude || '—'}</span>}
        </div>
      </td>
      <td>
        <button
          type="button"
          className="operations-readonly-documents-view-button"
          onClick={(event) => onView(document, event)}
          disabled={!document.canView || loading}
        >
          <Eye size={13} aria-hidden="true" />
          {loading ? 'Opening…' : document.canView ? 'View' : 'Unavailable'}
        </button>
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
    setPreview(null);

    loadDocuments(application)
      .then((result) => {
        if (!active || requestId !== requestIdRef.current) return;
        if (result.errors?.length) {
          setLoadState({ status: 'error', message: getErrorMessage(result.errors[0]) });
          return;
        }
        setDocuments(result.documents || []);
        setWarning(result.warning || '');
        setLoadState({ status: 'ready', message: '' });
      })
      .catch((error) => {
        if (!active || requestId !== requestIdRef.current) return;
        setLoadState({ status: 'error', message: getErrorMessage(error) });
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
      const sequence = Number(document.applicantSequence) || 0;
      if (!groups.has(sequence)) groups.set(sequence, []);
      groups.get(sequence).push(document);
    });
    return [...groups.entries()].sort(([left], [right]) => left - right);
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
              {documents.length === 0 ? (
                <p className="operations-readonly-documents-state">No saved documents are available for this application.</p>
              ) : (
                groupedDocuments.map(([sequence, group]) => (
                  <section key={sequence} className="operations-readonly-documents-group" aria-labelledby={`operations-documents-group-${sequence}`}>
                    <h3 id={`operations-documents-group-${sequence}`}>{getApplicationDocumentApplicantLabel(sequence)}</h3>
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
                              loading={preview?.status === 'loading' && preview.document === document}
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
