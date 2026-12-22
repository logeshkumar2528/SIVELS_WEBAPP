import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Download, Eye, FileText, FolderOpen } from 'lucide-react';
import Modal from '../Modal/Modal';
import Button from '../Button/Button';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import { fetchDocumentBlobWithMeta } from '../../pages/applicationWizard/flowUtils';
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
  const allowedCategoryKey = Array.isArray(allowedCategories)
    ? allowedCategories.map((value) => String(value).toUpperCase()).join('|')
    : '';
  const normalizedAllowedCategories = allowedCategoryKey ? allowedCategoryKey.split('|') : null;

  const sourceDocuments = useMemo(() => {
    const source = providedDocuments || buildDocumentList(appData, target);
    return filterDocuments(source, normalizedAllowedCategories);
  }, [appData, target, providedDocuments, allowedCategoryKey]);

  useEffect(() => {
    if (!show) return undefined;
    let active = true;
    const load = async () => {
      setLoading(true);
      setError('');
      setDocuments([]);
      try {
        const token = getAccessToken();
        const headers = token ? { Authorization: `Bearer ${token}` } : {};
        const loadedSource = documentLoader ? await documentLoader() : sourceDocuments;
        const loaded = await Promise.all(filterDocuments(loadedSource || [], normalizedAllowedCategories).map(async (doc) => {
          try {
            const preview = await loadDocumentPreview(doc, headers);
            if (preview?.previewUrl?.startsWith('blob:')) blobUrlsRef.current.push(preview.previewUrl);
            return preview;
          } catch {
            return { ...doc, previewUrl: null, error: 'Document preview unavailable' };
          }
        }));
        if (active) setDocuments(loaded);
      } catch (loadError) {
        if (active) setError(loadError?.message || 'Unable to load uploaded documents.');
      } finally {
        if (active) setLoading(false);
      }
    };
    load();
    return () => {
      active = false;
      setSelected(null);
      blobUrlsRef.current.forEach((url) => {
        try { URL.revokeObjectURL(url); } catch {}
      });
      blobUrlsRef.current = [];
    };
  }, [show, sourceDocuments, documentLoader, allowedCategoryKey]);

  return (
    <>
      <Modal show={show} onHide={onHide} title={title} size="lg">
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
          <div
            className="kyc-docs-grid"
            style={documents.length === 1 ? { gridTemplateColumns: 'minmax(220px, 360px)', justifyContent: 'center' } : undefined}
          >
            {documents.map((doc) => {
              const isPdf = doc.fileType === 'pdf';
              const isZip = doc.fileType === 'zip';
              const owner = getDocumentOwner(appData, target, doc);
              const documentTitle = getDocumentTitle(doc);
              return (
                <div className="kyc-doc-card" key={doc.id}>
                  <div className="kyc-doc-header">
                    <div className="kyc-doc-title-row">
                      <span className="kyc-doc-type-label" title={owner.name}>{owner.name}</span>
                      <span className="kyc-doc-badge kyc-doc-badge--original">{owner.role}</span>
                    </div>
                    <span className="kyc-doc-filename" title={documentTitle}>{documentTitle}</span>
                  </div>
                  {doc.error || !doc.previewUrl ? (
                    <div className="kyc-doc-legacy-card"><FolderOpen size={18} color="#b45309" /><span className="kyc-doc-legacy-text">{doc.error || 'Document not available'}</span></div>
                  ) : isZip ? (
                    <div className="kyc-doc-zip-card"><span className="kyc-doc-filename">Archive file</span></div>
                  ) : isPdf ? (
                    <>
                      <button type="button" className="kyc-doc-pdf-card" style={{ minHeight: 260 }} onClick={() => setSelected(doc)} title="Click to view PDF">
                        <FileText size={28} /><span>PDF preview</span>
                      </button>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                        <Button variant="outline" size="sm" onClick={() => setSelected(doc)}><Eye size={13} /> Full View</Button>
                        <Button variant="outline" size="sm" onClick={() => downloadPreview(doc)}><Download size={13} /> Download</Button>
                      </div>
                    </>
                  ) : (
                    <>
                      <button type="button" className="kyc-doc-thumb-wrapper" style={{ minHeight: 260 }} onClick={() => setSelected(doc)} title="Click to view full size">
                        <img src={doc.previewUrl} alt={doc.documentTypeName} className="kyc-doc-thumb-img" loading="lazy" />
                      </button>
                      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                        <Button variant="outline" size="sm" onClick={() => setSelected(doc)}><Eye size={13} /> Full View</Button>
                        <Button variant="outline" size="sm" onClick={() => downloadPreview(doc)}><Download size={13} /> Download</Button>
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        )}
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
    </>
  );
}
