import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Download, Eye, FileText, FolderOpen } from 'lucide-react';
import Modal from '../Modal/Modal';
import Button from '../Button/Button';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import { fetchDocumentBlobWithMeta } from '../../pages/applicationWizard/flowUtils';
import {
  downloadApplicationDocumentHistory,
  getApplicationDocumentHistory,
} from '../../../../../Core/src/services/applicationDocumentHistoryService';
import '../../pages/KycDocuments/KycDocuments.css';

const identityCategories = [
  { key: 'profileImagePath', pascal: 'ProfileImagePath', code: 'PROFILE', name: 'Profile Image' },
  { key: 'aadharDocumentPath', pascal: 'AadharDocumentPath', code: 'AADHAAR', name: 'Aadhaar Document' },
  { key: 'panCardPath', pascal: 'PanCardPath', code: 'PAN', name: 'PAN Card' },
];

function paths(value) {
  return String(value || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function getKycPerson(appData = {}, target) {
  const kyc = appData.sections?.kycDocuments || appData.kycDocuments || {};
  return target === 'applicant'
    ? kyc.applicant || {}
    : (kyc.coApplicants?.[Number(target)] || {});
}

function personName(person) {
  if (!person) return '';
  return [
    person.firstName ?? person.FirstName,
    person.middleName ?? person.MiddleName,
    person.lastName ?? person.LastName,
  ].filter(Boolean).join(' ').trim() || person.fullName || person.FullName || '';
}

function getDocumentOwner(appData, target, document) {
  const personal = appData?.sections?.personalInformation
    || appData?.registration?.personalInformation
    || appData?.personalInformation
    || {};
  const sequenceValue = document?.sequence ?? (target === 'applicant' ? 0 : Number(target) + 1);
  const sequence = Number.isInteger(Number(sequenceValue)) ? Number(sequenceValue) : 0;

  if (sequence === 0) {
    return {
      name: personName(personal.applicant) || appData?.customerName || appData?.fullName || 'Applicant',
      role: 'APPLICANT',
    };
  }

  return {
    name: personName(personal.coApplicants?.[sequence - 1]) || `Co-Applicant ${sequence}`,
    role: `CO-APPLICANT ${sequence}`,
  };
}

function getDocumentTitle(document) {
  const value = String(document?.documentTitle || document?.documentTypeName || 'Document');
  return value.replace(/^(Applicant|Co-Applicant\s+\d+)\s*[—-]\s*/i, '').trim() || 'Document';
}

function getDownloadFileName(document) {
  const rawName = String(document?.fileName || document?.documentTypeName || 'document');
  const fileName = rawName.split(/[\\/]/).pop() || 'document';
  if (/\.[a-z0-9]{2,5}$/i.test(fileName)) return fileName;
  const mimeType = String(document?.mimeType || '').toLowerCase();
  const extension = mimeType === 'application/pdf'
    ? 'pdf'
    : mimeType === 'image/png'
      ? 'png'
      : mimeType === 'image/webp'
        ? 'webp'
        : mimeType === 'image/gif'
          ? 'gif'
          : 'jpg';
  return `${fileName}.${extension}`;
}

function downloadPreview(document) {
  if (!document?.previewUrl) return;
  const link = window.document.createElement('a');
  link.href = document.previewUrl;
  link.download = getDownloadFileName(document);
  window.document.body.appendChild(link);
  link.click();
  link.remove();
}

function historyLabel(record) {
  if (record?.isOriginal === true || String(record?.isOriginal).toLowerCase() === 'true') return 'Original';
  if (record?.isCurrent === true || String(record?.isCurrent).toLowerCase() === 'true') return 'Updated';
  if (record?.versionNumber !== undefined && record?.versionNumber !== null && record?.versionNumber !== '') {
    return `Version ${record.versionNumber}`;
  }
  return 'Historical version';
}

function historyFileName(record, contentDisposition = '', contentType = '') {
  const dispositionName = String(contentDisposition).match(/filename\*?=(?:UTF-8''|\")?([^;\"]+)/i)?.[1];
  const raw = dispositionName || record?.fileName || record?.documentType || 'document-history';
  const rawFileName = String(raw).replace(/\"/g, '').trim().split(/[\\/]/).pop() || 'document-history';
  let fileName = rawFileName;
  try { fileName = decodeURIComponent(rawFileName); } catch { fileName = rawFileName; }
  if (/\.[a-z0-9]{2,5}$/i.test(fileName)) return fileName;
  const type = String(contentType).toLowerCase();
  return `${fileName}.${type.includes('pdf') ? 'pdf' : type.includes('png') ? 'png' : type.includes('webp') ? 'webp' : 'jpg'}`;
}

function buildDocumentList(appData, target) {
  if (target === 'all') {
    const kyc = appData.sections?.kycDocuments || appData.kycDocuments || {};
    const people = ['applicant', ...(kyc.coApplicants || []).map((_, index) => index)];
    return people.flatMap((personTarget) => buildDocumentList(appData, personTarget).map((doc) => ({
      ...doc,
      sequence: personTarget === 'applicant' ? 0 : Number(personTarget) + 1,
      documentTypeName: `${personTarget === 'applicant' ? 'Applicant' : `Co-Applicant ${Number(personTarget) + 1}`} — ${doc.documentTypeName}`,
    })));
  }
  const person = getKycPerson(appData, target);
  const result = [];

  identityCategories.forEach(({ key, pascal, code, name }) => {
    const filePath = person[key] || person[pascal];
    if (!filePath) return;
    result.push({
      id: `${target}-${key}`,
      documentTypeName: name,
      documentTypeCode: code,
      filePath,
      fileName: String(filePath).replace(/\\/g, '/').split('/').pop() || name,
      isOriginal: true,
      isLatest: true,
      isCurrent: true,
      status: 'Active',
    });
  });

  paths(person.documentPath).forEach((filePath, index) => {
    result.push({
      id: `${target}-manual-${index}`,
      documentTypeName: 'Manual Document',
      documentTypeCode: 'APPLICANT_MANUAL',
      filePath,
      fileName: filePath.replace(/\\/g, '/').split('/').pop() || `Manual Document ${index + 1}`,
      fileType: /\.(zip|rar|7z)$/i.test(filePath) ? 'zip' : undefined,
      isOriginal: true,
      isLatest: true,
      isCurrent: true,
      status: 'Active',
    });
  });

  return result;
}

function filterDocuments(source, allowedCategories) {
  if (!Array.isArray(allowedCategories) || allowedCategories.length === 0) return source;
  const allowed = new Set(allowedCategories.map((value) => String(value).toUpperCase()));
  return source.filter((doc) => allowed.has(String(doc.documentTypeCode || doc.category || '').toUpperCase()));
}

async function loadDocumentPreview(doc, headers) {
  if (doc.error || doc.fileType === 'zip' || doc.previewUrl) return doc;

  if (typeof doc.downloadDocument === 'function') {
    const result = await doc.downloadDocument();
    if (result?.url) {
      return {
        ...doc,
        previewUrl: result.url,
        fileType: result.isPdf ? 'pdf' : (doc.fileType || 'image'),
        mimeType: result.mimeType || doc.mimeType || '',
        error: null,
      };
    }
    if (!result?.blob || result.blob.size === 0) {
      return { ...doc, previewUrl: null, error: 'Document preview unavailable' };
    }
    const contentType = String(result.contentType || result.blob.type || '').toLowerCase().split(';')[0];
    const isPdf = contentType === 'application/pdf' || /\.pdf$/i.test(String(doc.fileName || ''));
    const typedBlob = new Blob([result.blob], {
      type: contentType || (isPdf ? 'application/pdf' : 'image/jpeg'),
    });
    return {
      ...doc,
      previewUrl: URL.createObjectURL(typedBlob),
      fileType: isPdf ? 'pdf' : (doc.fileType || 'image'),
      mimeType: contentType || typedBlob.type,
      error: null,
    };
  }

  const cleanPath = String(doc.filePath || '').replace(/^[\\/]+/, '').replace(/\\/g, '/');
  const serverPath = cleanPath.startsWith('UploadedFiles/') ? cleanPath : `UploadedFiles/${cleanPath}`;
  const meta = await fetchDocumentBlobWithMeta(
    `${API_BASE_URL}/ApplicationKYCDocuments/download?path=${encodeURIComponent(serverPath)}`,
    headers,
    doc.fileName,
  );
  return {
    ...doc,
    previewUrl: meta?.url || null,
    fileType: meta?.isPdf ? 'pdf' : (doc.fileType || 'image'),
    mimeType: meta?.mimeType || '',
    error: meta ? null : 'Document preview unavailable',
  };
}

export default function UploadedDocumentsViewer({ show, onHide, appData, target = 'applicant', title = 'Uploaded Documents', documents: providedDocuments = null, documentLoader = null, allowedCategories = null }) {
  const [documents, setDocuments] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(null);
  const blobUrlsRef = useRef([]);
  const previewRequestsRef = useRef(new Map());
  const previewGenerationRef = useRef(0);
  const autoPreviewStartedRef = useRef(false);
  const [previewLoadingIds, setPreviewLoadingIds] = useState(() => new Set());
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [historyRecords, setHistoryRecords] = useState([]);
  const [selectedHistory, setSelectedHistory] = useState(null);
  const [historyPreview, setHistoryPreview] = useState({ status: 'idle', url: '', kind: '', fileName: '', error: '' });
  const historyPreviewUrlRef = useRef('');
  const historyRequestRef = useRef(0);
  const allowedCategoryKey = Array.isArray(allowedCategories)
    ? allowedCategories.map((value) => String(value).toUpperCase()).join('|')
    : '';
  const normalizedAllowedCategories = allowedCategoryKey ? allowedCategoryKey.split('|') : null;

  const sourceDocuments = useMemo(() => {
    if (documentLoader) return null;
    const source = providedDocuments || buildDocumentList(appData, target);
    return filterDocuments(source, normalizedAllowedCategories);
  }, [appData, target, providedDocuments, documentLoader, allowedCategoryKey]);

  useEffect(() => {
    if (!show) return undefined;
    let active = true;
    const generation = ++previewGenerationRef.current;
    const load = async () => {
      setLoading(true);
      setError('');
      setDocuments([]);
      setPreviewLoadingIds(new Set());
      try {
        const loadedSource = documentLoader ? await documentLoader() : sourceDocuments;
        const loaded = filterDocuments(loadedSource || [], normalizedAllowedCategories)
          .map((doc) => ({ ...doc, previewUrl: doc.previewUrl || null }));
        const pendingPreviewIds = loaded
          .filter((doc) => !doc.error && doc.fileType !== 'zip' && !doc.previewUrl)
          .map((doc) => String(doc.id));
        if (active && generation === previewGenerationRef.current) {
          setPreviewLoadingIds(new Set(pendingPreviewIds));
          setDocuments(loaded);
        }
      } catch (loadError) {
        if (active && generation === previewGenerationRef.current) setError(loadError?.message || 'Unable to load uploaded documents.');
      } finally {
        if (active && generation === previewGenerationRef.current) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
      previewGenerationRef.current += 1;
      previewRequestsRef.current.clear();
      autoPreviewStartedRef.current = false;
      setSelected(null);
      setPreviewLoadingIds(new Set());
      blobUrlsRef.current.forEach((url) => {
        try { URL.revokeObjectURL(url); } catch {}
      });
      blobUrlsRef.current = [];
    };
  }, [show, sourceDocuments, documentLoader, allowedCategoryKey]);

  const loadPreviewForDocument = useCallback(async (document) => {
    if (!document || document.error || document.previewUrl) return document;
    const documentKey = String(document.id);
    const existingRequest = previewRequestsRef.current.get(documentKey);
    if (existingRequest) return existingRequest;

    const generation = previewGenerationRef.current;
    const request = (async () => {
       setPreviewLoadingIds((current) => {
         if (current.has(documentKey)) return current;
         return new Set(current).add(documentKey);
       });
      try {
        const token = getAccessToken();
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const preview = await loadDocumentPreview(document, headers);
        const result = preview || { ...document, previewUrl: null, error: 'Document preview unavailable' };
        if (result?.previewUrl?.startsWith('blob:')) blobUrlsRef.current.push(result.previewUrl);
        if (generation === previewGenerationRef.current) {
          setDocuments((current) => current.map((item) => item.id === document.id ? result : item));
        }
        return result;
      } catch {
        const result = { ...document, previewUrl: null, error: 'Document preview unavailable' };
        if (generation === previewGenerationRef.current) {
          setDocuments((current) => current.map((item) => item.id === document.id ? result : item));
        }
        return result;
      } finally {
        setPreviewLoadingIds((current) => {
          const next = new Set(current);
          next.delete(documentKey);
          return next;
        });
        previewRequestsRef.current.delete(documentKey);
      }
    })();
    previewRequestsRef.current.set(documentKey, request);
    return request;
  }, []);

  const openDocument = useCallback(async (document) => {
    const generation = previewGenerationRef.current;
    const loaded = await loadPreviewForDocument(document);
    if (generation === previewGenerationRef.current) setSelected(loaded || document);
  }, [loadPreviewForDocument]);

  const downloadDocument = useCallback(async (document) => {
    const loaded = document?.previewUrl ? document : await loadPreviewForDocument(document);
    if (loaded?.previewUrl) downloadPreview(loaded);
  }, [loadPreviewForDocument]);

  // Begin previews only after the popup has loaded its metadata cards. A small worker
  // pool keeps the popup responsive while still showing previews without per-card clicks.
  useEffect(() => {
    if (!show || loading || documents.length === 0 || autoPreviewStartedRef.current) return undefined;

    const candidates = documents.filter((document) => (
      !document.error && document.fileType !== 'zip' && !document.previewUrl
    ));
    if (candidates.length === 0) return undefined;

    autoPreviewStartedRef.current = true;
    let cancelled = false;
    let nextIndex = 0;
    const workerCount = Math.min(2, candidates.length);

    const runWorker = async () => {
      while (!cancelled) {
        const index = nextIndex;
        nextIndex += 1;
        if (index >= candidates.length) return;
        await loadPreviewForDocument(candidates[index]);
      }
    };

    Promise.all(Array.from({ length: workerCount }, () => runWorker())).catch(() => {
      // Individual preview failures are represented on their own cards by loadPreviewForDocument.
    });

    return () => {
      cancelled = true;
    };
  }, [show, loading, documents.length, loadPreviewForDocument]);

  const historyProductId = Number(appData?.applicationProductDetailsId ?? appData?.sections?.productDetails?.applicationProductDetailsId);
  const historyCustomerId = Number(appData?.agentCustomerId ?? appData?.customerId ?? appData?.id);

  const releaseHistoryPreview = useCallback(() => {
    if (historyPreviewUrlRef.current) {
      URL.revokeObjectURL(historyPreviewUrlRef.current);
      historyPreviewUrlRef.current = '';
    }
  }, []);

  useEffect(() => releaseHistoryPreview, [releaseHistoryPreview]);

  useEffect(() => {
    if (show) return;
    historyRequestRef.current += 1;
    setHistoryOpen(false);
    setHistoryRecords([]);
    setHistoryError('');
    setSelectedHistory(null);
    setHistoryPreview({ status: 'idle', url: '', kind: '', fileName: '', error: '' });
    releaseHistoryPreview();
  }, [show, releaseHistoryPreview]);

  const openHistory = useCallback(async (document) => {
    if (!Number.isInteger(historyProductId) || historyProductId <= 0) return;
    const sequence = Number(document?.sequence ?? (target === 'applicant' ? 0 : Number(target) + 1));
    if (!Number.isInteger(sequence) || sequence < 0) return;
    setHistoryOpen(true);
    setHistoryLoading(true);
    setHistoryError('');
    setSelectedHistory(null);
    releaseHistoryPreview();
    const requestId = ++historyRequestRef.current;
    try {
      const records = await getApplicationDocumentHistory(historyProductId, sequence);
      if (requestId !== historyRequestRef.current) return;
      const expectedTypes = new Set([
        String(document?.documentTypeCode || '').trim().toUpperCase(),
        String(document?.documentTypeName || '').trim().toUpperCase(),
      ].filter(Boolean));
      const matching = records.filter((record) => (
        Number(record.applicationProductDetailsId) === historyProductId &&
        Number(record.applicantSequence) === sequence &&
        expectedTypes.has(String(record.documentTypeCode || record.documentType || '').trim().toUpperCase()) &&
        record.historyId !== undefined && record.historyId !== null && record.historyId !== ''
      ));
      setHistoryRecords(matching);
      if (matching.length === 0) setHistoryError('No document history is available for this document.');
    } catch (err) {
      if (requestId === historyRequestRef.current) setHistoryError(err?.message || 'Unable to load document history.');
    } finally {
      if (requestId === historyRequestRef.current) setHistoryLoading(false);
    }
  }, [historyProductId, releaseHistoryPreview, target]);

  const openHistoryRecord = useCallback(async (record) => {
    if (!record || !Number.isInteger(historyCustomerId) || historyCustomerId <= 0) return;
    releaseHistoryPreview();
    setSelectedHistory(record);
    setHistoryPreview({ status: 'loading', url: '', kind: '', fileName: '', error: '' });
    const requestId = ++historyRequestRef.current;
    try {
      const result = await downloadApplicationDocumentHistory(historyCustomerId, record.historyId);
      if (requestId !== historyRequestRef.current) return;
      if (!result?.blob || result.blob.size === 0) throw new Error('Historical document preview unavailable.');
      const fileName = historyFileName(record, result.contentDisposition, result.contentType);
      const kind = previewKind(result.contentType, fileName);
      const typed = new Blob([result.blob], { type: blobTypeFor(kind, result.contentType, fileName) });
      const url = URL.createObjectURL(typed);
      historyPreviewUrlRef.current = url;
      setHistoryPreview({ status: 'ready', url, kind, fileName, error: '' });
    } catch (err) {
      if (requestId === historyRequestRef.current) setHistoryPreview({ status: 'error', url: '', kind: '', fileName: '', error: err?.message || 'Unable to open historical document.' });
    }
  }, [historyCustomerId, releaseHistoryPreview]);

  const galleryOwner = documents.length > 0 ? getDocumentOwner(appData, target, documents[0]) : null;

  return (
    <>
      <Modal show={show} onHide={onHide} title={title} size="lg" className="uploaded-documents-modal">
        <div className="uploaded-documents-viewer">
          {loading && (
            <div className="kyc-docs-loading"><span className="kyc-docs-spinner" /><span className="kyc-docs-loading-text">Loading documents...</span></div>
          )}
          {!loading && error && (
            <div className="kyc-docs-empty">
              <AlertCircle size={24} />
              <p className="kyc-docs-empty-title">{error}</p>
            </div>
          )}
          {!loading && !error && documents.length === 0 && (
            <div className="kyc-docs-empty">
              <FolderOpen size={24} />
              <p className="kyc-docs-empty-title">No documents uploaded for this applicant</p>
            </div>
          )}
          {!loading && !error && documents.length > 0 && (
            <>
              <div className="uploaded-documents-summary">
                <div className="uploaded-documents-owner">
                  <strong title={galleryOwner?.name}>
                    {galleryOwner?.name}
                  </strong>
                  <span className="uploaded-documents-owner-role">{galleryOwner?.role}</span>
                </div>
                <span className="uploaded-documents-count">
                  {documents.length} {documents.length === 1 ? 'document' : 'documents'}
                </span>
              </div>
              <div className="kyc-docs-grid">
                {documents.map((doc) => {
                  const isPdf = doc.fileType === 'pdf';
                  const isZip = doc.fileType === 'zip';
                  const documentTitle = getDocumentTitle(doc);
                  const isPreviewLoading = previewLoadingIds.has(String(doc.id));
                  const hasHistory = Number.isInteger(historyProductId) && historyProductId > 0;
                  const actionButtons = !isZip && (
                    <div className="uploaded-documents-actions">
                      <button
                        type="button"
                        className="uploaded-documents-icon-btn"
                        onClick={() => openDocument(doc)}
                        disabled={isPreviewLoading}
                        aria-label={`View ${documentTitle}`}
                        title="View document"
                      >
                        <Eye size={15} aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        className="uploaded-documents-icon-btn"
                        onClick={() => downloadDocument(doc)}
                        disabled={isPreviewLoading}
                        aria-label={`Download ${documentTitle}`}
                        title="Download document"
                      >
                        <Download size={15} aria-hidden="true" />
                      </button>
                      {hasHistory && (
                        <button
                          type="button"
                          className="uploaded-documents-icon-btn"
                          onClick={() => openHistory(doc)}
                          aria-label={`View history for ${documentTitle}`}
                          title="View document history"
                        >
                          <FolderOpen size={15} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  );
                  return (
                    <div className="kyc-doc-card" key={doc.id}>
                      <div className="kyc-doc-header">
                        <span className="kyc-doc-category-title" title={documentTitle}>{documentTitle}</span>
                      </div>
                  {doc.error ? (
                    <>
                      <div className="kyc-doc-legacy-card"><FolderOpen size={18} /><span className="kyc-doc-legacy-text">{doc.error || 'Document not available'}</span></div>
                      {hasHistory && (
                        <div className="uploaded-documents-actions">
                          <button type="button" className="uploaded-documents-icon-btn" onClick={() => openHistory(doc)} aria-label={`View history for ${documentTitle}`} title="View document history"><FolderOpen size={15} aria-hidden="true" /></button>
                        </div>
                      )}
                    </>
                  ) : !doc.previewUrl ? (
                    <>
                      <button type="button" className="kyc-doc-legacy-card" onClick={() => openDocument(doc)} title="Load document preview">
                        <FolderOpen size={18} /><span className="kyc-doc-legacy-text">{isPreviewLoading ? 'Loading document preview...' : 'Select to load document preview'}</span>
                      </button>
                      {actionButtons}
                    </>
                  ) : isZip ? (
                    <div className="kyc-doc-zip-card"><span className="kyc-doc-filename">Archive file</span></div>
                  ) : isPdf ? (
                    <>
                      <button type="button" className="kyc-doc-pdf-card" onClick={() => openDocument(doc)} title="Click to view PDF">
                        <FileText size={28} /><span>PDF preview</span>
                      </button>
                      {actionButtons}
                    </>
                  ) : (
                    <>
                      <button type="button" className="kyc-doc-thumb-wrapper" onClick={() => openDocument(doc)} title="Click to view full size">
                        <img src={doc.previewUrl} alt={doc.documentTypeName} className="kyc-doc-thumb-img" loading="lazy" />
                      </button>
                      {actionButtons}
                    </>
                  )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      </Modal>

      <Modal
        show={Boolean(selected)}
        onHide={() => setSelected(null)}
        title={selected ? `${getDocumentOwner(appData, target, selected).name} — ${getDocumentTitle(selected)}` : 'Document'}
        size="lg"
      >
        {selected?.fileType === 'pdf' ? (
          <iframe title={selected.fileName} src={selected.previewUrl} style={{ width: '100%', height: '70vh', border: 0 }} />
        ) : selected?.previewUrl ? (
          <img src={selected.previewUrl} alt={selected.documentTypeName} style={{ display: 'block', maxWidth: '100%', maxHeight: '70vh', margin: '0 auto', objectFit: 'contain' }} />
        ) : null}
        {selected?.previewUrl && (
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
            <Button variant="outline" size="sm" onClick={() => downloadPreview(selected)}>
              <Download size={13} /> Download
            </Button>
          </div>
        )}
      </Modal>

      <Modal
        show={historyOpen}
        onHide={() => {
          historyRequestRef.current += 1;
          setHistoryOpen(false);
          setSelectedHistory(null);
          setHistoryRecords([]);
          setHistoryError('');
          setHistoryPreview({ status: 'idle', url: '', kind: '', fileName: '', error: '' });
          releaseHistoryPreview();
        }}
        title="Document History"
        size="lg"
      >
        {historyLoading ? (
          <div className="kyc-docs-loading"><span className="kyc-docs-spinner" /><span className="kyc-docs-loading-text">Loading document history...</span></div>
        ) : historyError ? (
          <div className="kyc-docs-empty"><FolderOpen size={24} /><p className="kyc-docs-empty-title">{historyError}</p></div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 0.8fr) minmax(0, 1.2fr)', gap: 16, minHeight: 360 }}>
            <div style={{ overflowY: 'auto', borderRight: '1px solid #dbe7e1', paddingRight: 12 }}>
              {historyRecords.map((record) => (
                <button
                  key={String(record.historyId)}
                  type="button"
                  onClick={() => openHistoryRecord(record)}
                  style={{ display: 'block', width: '100%', textAlign: 'left', padding: '10px 8px', marginBottom: 6, border: '1px solid #dbe7e1', borderRadius: 6, background: selectedHistory?.historyId === record.historyId ? '#e8f4ee' : '#fff', cursor: 'pointer' }}
                >
                  <strong>{historyLabel(record)}</strong>
                  <span style={{ display: 'block', color: '#64748b', fontSize: 12 }}>{getDocumentTitle(record)}</span>
                </button>
              ))}
            </div>
            <div style={{ minWidth: 0 }}>
              {!selectedHistory ? (
                <div className="kyc-docs-empty"><FolderOpen size={24} /><p className="kyc-docs-empty-title">Select a version to view it.</p></div>
              ) : historyPreview.status === 'loading' ? (
                <div className="kyc-docs-loading"><span className="kyc-docs-spinner" /><span className="kyc-docs-loading-text">Loading historical document...</span></div>
              ) : historyPreview.status === 'error' ? (
                <div className="kyc-docs-empty"><AlertCircle size={24} /><p className="kyc-docs-empty-title">{historyPreview.error}</p></div>
              ) : historyPreview.status === 'ready' ? (
                <>
                  {historyPreview.kind === 'pdf' ? (
                    <iframe title={historyPreview.fileName} src={historyPreview.url} style={{ width: '100%', height: '60vh', border: 0 }} />
                  ) : historyPreview.kind === 'image' ? (
                    <img src={historyPreview.url} alt={historyPreview.fileName} style={{ display: 'block', maxWidth: '100%', maxHeight: '60vh', margin: '0 auto', objectFit: 'contain' }} />
                  ) : (
                    <div className="kyc-docs-empty"><p className="kyc-docs-empty-title">This historical file cannot be previewed.</p></div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                    <Button variant="outline" size="sm" onClick={() => downloadPreview({ previewUrl: historyPreview.url, fileName: historyPreview.fileName, mimeType: historyPreview.kind === 'pdf' ? 'application/pdf' : 'image/jpeg' })}><Download size={13} /> Download</Button>
                  </div>
                </>
              ) : null}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
