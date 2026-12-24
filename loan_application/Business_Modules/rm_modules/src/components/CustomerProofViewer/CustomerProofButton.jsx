import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, Eye, File, FileText, Maximize2 } from 'lucide-react';
import Button from '../Button/Button';
import Modal from '../Modal/Modal';
import { downloadCustomerProofWithMeta, loadCustomerProofMetadata } from '../../pages/applicationWizard/flowUtils';
import { isApplicantOrCoApplicantDocument } from '../../../../../Core/src/services/customerDocumentService';
import './CustomerProofViewer.css';

const IMAGE_EXTENSIONS = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };

function firstValue(row, ...keys) {
  for (const key of keys) {
    const value = row?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return undefined;
}

function fileExtension(fileName) {
  return String(fileName || '').split('?')[0].split('.').pop().toLowerCase();
}

/** 'image', 'pdf' or 'other', from the stored content type with the file extension as fallback. */
function previewKind(contentType, fileName) {
  const type = String(contentType || '').toLowerCase().split(';')[0].trim();
  if (type.startsWith('image/')) return 'image';
  if (type === 'application/pdf') return 'pdf';
  const ext = fileExtension(fileName);
  if (IMAGE_EXTENSIONS[ext]) return 'image';
  if (ext === 'pdf') return 'pdf';
  return 'other';
}

function blobTypeFor(kind, contentType, fileName) {
  const type = String(contentType || '').toLowerCase().split(';')[0].trim();
  if (type && type !== 'application/octet-stream') return type;
  if (kind === 'pdf') return 'application/pdf';
  return IMAGE_EXTENSIONS[fileExtension(fileName)] || 'application/octet-stream';
}

function personName(person) {
  if (!person) return '';
  return [person.firstName, person.middleName, person.lastName].filter(Boolean).join(' ').trim()
    || person.fullName
    || '';
}

function personLabel(sequence, appData) {
  const personal = appData?.sections?.personalInformation || appData?.registration?.personalInformation || {};
  if (sequence === 0) {
    const name = personName(personal.applicant) || appData?.customerName || appData?.fullName || '';
    return name ? `Applicant – ${name}` : 'Applicant';
  }
  const name = personName(personal.coApplicants?.[sequence - 1]);
  return name ? `Co-Applicant ${sequence} – ${name}` : `Co-Applicant ${sequence}`;
}

/**
 * "Customer Proof" header button: lists the customer proofs uploaded for this application,
 * grouped by person and proof category, and previews the selected image or PDF.
 */
export default function CustomerProofButton({ appId, appData }) {
  const [show, setShow] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [proofs, setProofs] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [preview, setPreview] = useState({ status: 'idle', url: '', kind: '', error: '' });
  const [downloadError, setDownloadError] = useState('');
  const previewUrlRef = useRef('');

  const productDetailsId = appData?.applicationProductDetailsId
    ?? appData?.ApplicationProductDetailsId
    ?? appData?.sections?.productDetails?.applicationProductDetailsId
    ?? appData?.sections?.productDetails?.ApplicationProductDetailsId
    ?? appData?.productDetails?.applicationProductDetailsId
    ?? appData?.productDetails?.ApplicationProductDetailsId;

  const releasePreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = '';
    }
  }, []);

  useEffect(() => releasePreviewUrl, [releasePreviewUrl]);

  useEffect(() => {
    if (!show || !appId) return undefined;
    let active = true;

    async function loadProofs() {
      setIsLoading(true);
      setLoadError('');
      setProofs([]);
      setSelectedId(null);
      setPreview({ status: 'idle', url: '', kind: '', error: '' });
      try {
        const metadata = await loadCustomerProofMetadata({
          appId,
          applicationProductDetailsId: productDetailsId,
          includeProofMasters: true,
        });
        if (!metadata) return;
        const { records, categories, proofMasters } = metadata;
        if (!active) return;

        const categoryNames = {};
        categories.forEach((row) => {
          const id = firstValue(row, 'documentTypeId', 'DocumentTypeId', 'id', 'Id');
          const name = firstValue(row, 'documentTypeName', 'DocumentTypeName', 'name', 'Name');
          if (id !== undefined && name) categoryNames[String(id)] = String(name).trim();
        });
        const proofNames = {};
        proofMasters.forEach((row) => {
          const id = firstValue(row, 'proofId', 'ProofId');
          const name = firstValue(row, 'proofName', 'ProofName');
          if (id !== undefined && name) proofNames[String(id)] = String(name).trim();
        });

        const mapped = records
          .filter((row) => firstValue(row, 'isActive', 'IsActive') !== false)
          .filter((row) => isApplicantOrCoApplicantDocument(row))
          .filter((row) => String(firstValue(row, 'agentCustomerId', 'AgentCustomerId') ?? appId) === String(appId))
          .filter((row) => {
            const rowProductId = firstValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
            return !productDetailsId
              || (rowProductId !== undefined && String(rowProductId) === String(productDetailsId));
          })
          .map((row) => {
            const documentTypeId = firstValue(row, 'documentTypeId', 'DocumentTypeId');
            const proofId = firstValue(row, 'proofId', 'ProofId');
            const fileName = String(firstValue(row, 'originalFileName', 'OriginalFileName', 'fileName', 'FileName', 'filePath', 'FilePath') ?? '');
            const contentType = String(firstValue(row, 'contentType', 'ContentType') ?? '');
            return {
              id: firstValue(row, 'customerDocumentProofId', 'CustomerDocumentProofId', 'id', 'Id'),
              sequence: Number(firstValue(row, 'applicantSequence', 'ApplicantSequence') ?? 0),
              categoryName: String(
                firstValue(row, 'documentTypeName', 'DocumentTypeName') ?? categoryNames[String(documentTypeId)] ?? 'Other'
              ).trim(),
              proofName: String(
                firstValue(row, 'proofName', 'ProofName') ?? proofNames[String(proofId)] ?? 'Proof'
              ).trim(),
              fileName,
              contentType,
              kind: previewKind(contentType, fileName),
              customerDocumentProofId: firstValue(row, 'customerDocumentProofId', 'CustomerDocumentProofId', 'id', 'Id'),
              agentCustomerId: firstValue(row, 'agentCustomerId', 'AgentCustomerId') ?? appId,
              applicationProductDetailsId: firstValue(row, 'applicationProductDetailsId', 'ApplicationProductDetailsId') ?? productDetailsId,
              documentVersionId: firstValue(row, 'documentVersionId', 'DocumentVersionId', 'versionId', 'VersionId'),
              versionNumber: firstValue(row, 'versionNumber', 'VersionNumber'),
              filePath: firstValue(row, 'filePath', 'FilePath', 'documentPath', 'DocumentPath'),
              updatedAt: firstValue(row, 'updatedAt', 'UpdatedAt', 'modifiedAt', 'ModifiedAt'),
            };
          })
          .filter((proof) => proof.id !== undefined && Number.isInteger(proof.sequence) && proof.sequence >= 0);

        setProofs(mapped);
        setSelectedId(null);
        setPreview({ status: 'idle', url: '', kind: '', error: '' });
      } catch (err) {
        if (active) setLoadError(err?.message || 'Unable to load customer proofs.');
      } finally {
        if (active) setIsLoading(false);
      }
    }

    loadProofs();
    return () => {
      active = false;
    };
  }, [show, appId, productDetailsId]);

  const groups = useMemo(() => {
    const byPerson = new Map();
    proofs.forEach((proof) => {
      if (!byPerson.has(proof.sequence)) byPerson.set(proof.sequence, new Map());
      const byCategory = byPerson.get(proof.sequence);
      if (!byCategory.has(proof.categoryName)) byCategory.set(proof.categoryName, []);
      byCategory.get(proof.categoryName).push(proof);
    });
    return [...byPerson.entries()]
      .sort(([a], [b]) => a - b)
      .map(([sequence, byCategory]) => ({
        sequence,
        label: personLabel(sequence, appData),
        categories: [...byCategory.entries()].map(([name, items]) => ({ name, items })),
      }));
  }, [proofs, appData]);

  const selectedProof = proofs.find((proof) => proof.id === selectedId) || null;

  const openProof = useCallback(async (proof) => {
    setSelectedId(proof.id);
    releasePreviewUrl();
    setDownloadError('');
    setPreview({ status: 'loading', url: '', kind: proof.kind, error: '' });
    try {
      const result = await downloadCustomerProofWithMeta(proof);
      if (!result?.blob) throw new Error('The uploaded proof is no longer available.');
      const { blob, contentType } = result;
      const kind = proof.kind === 'other' ? previewKind(contentType, proof.fileName) : proof.kind;
      const typed = new Blob([blob], { type: blobTypeFor(kind, contentType || proof.contentType, proof.fileName) });
      const url = URL.createObjectURL(typed);
      previewUrlRef.current = url;
      setPreview({ status: 'ready', url, kind, error: '' });
    } catch (err) {
      setPreview({ status: 'error', url: '', kind: proof.kind, error: err?.message || 'Unable to open this proof.' });
    }
  }, [releasePreviewUrl]);

  useEffect(() => {
    if (!show || selectedId || proofs.length === 0) return;
    setSelectedId(proofs[0].id);
  }, [show, selectedId, proofs]);

  useEffect(() => {
    if (!show || !selectedProof || preview.status !== 'idle') return;
    openProof(selectedProof);
  }, [show, selectedProof, preview.status, openProof]);

  const handleDownload = useCallback(() => {
    if (!selectedProof || preview.status !== 'ready' || !preview.url) return;
    try {
      const rawName = String(selectedProof.fileName || selectedProof.proofName || 'customer-proof');
      const fileName = rawName.split(/[\\/]/).pop() || 'customer-proof';
      const link = document.createElement('a');
      link.href = preview.url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setDownloadError('');
    } catch {
      setDownloadError('Unable to download this proof.');
    }
  }, [preview.status, preview.url, selectedProof]);

  const close = () => {
    setShow(false);
    setSelectedId(null);
    releasePreviewUrl();
    setDownloadError('');
    setPreview({ status: 'idle', url: '', kind: '', error: '' });
  };

  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setShow(true)}>
        Customer Proof
      </Button>

      <Modal show={show} onHide={close} title="Customer Proofs" size="lg" className="cpv-modal">
        {isLoading ? (
          <p className="cpv-empty">Loading customer proofs…</p>
        ) : loadError ? (
          <p className="cpv-empty cpv-error">{loadError}</p>
        ) : groups.length === 0 ? (
          <p className="cpv-empty">No customer proofs have been uploaded for this application.</p>
        ) : (
          <div className="cpv-layout">
            <div className="cpv-list">
              {groups.map((person) => (
                <section key={person.sequence} className="cpv-person">
                  <h4 className="cpv-person-title">
                    <span>{person.label}</span>
                    <span className="cpv-person-count">{person.categories.reduce((count, category) => count + category.items.length, 0)}</span>
                  </h4>
                  {person.categories.map((category) => (
                    <div key={category.name} className="cpv-category">
                      <div className="cpv-category-name">{category.name}</div>
                      {category.items.map((proof) => (
                        <button
                          key={proof.id}
                          type="button"
                          className={`cpv-proof${proof.id === selectedId ? ' is-active' : ''}`}
                          onClick={() => openProof(proof)}
                        >
                          {proof.kind === 'pdf' ? <FileText size={16} /> : proof.kind === 'image' ? <Eye size={16} /> : <File size={16} />}
                          <span className="cpv-proof-copy">
                            <span className="cpv-proof-name">{proof.proofName}</span>
                            <span className="cpv-proof-meta">{proof.kind === 'pdf' ? 'PDF' : proof.kind === 'image' ? 'Image' : 'File'}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  ))}
                </section>
              ))}
            </div>

            <div className="cpv-preview">
              {!selectedProof ? (
                <p className="cpv-empty">Select a proof to view the uploaded file.</p>
              ) : preview.status === 'loading' ? (
                <p className="cpv-empty">Loading {selectedProof.proofName}…</p>
              ) : preview.status === 'error' ? (
                <p className="cpv-empty cpv-error">{preview.error}</p>
              ) : preview.status === 'ready' ? (
                <>
                  <div className="cpv-preview-header">
                    <div className="cpv-preview-title">
                      <strong>{personLabel(selectedProof.sequence, appData)}</strong>
                      <span>{selectedProof.categoryName} · {selectedProof.proofName}</span>
                    </div>
                    <div className="cpv-preview-actions">
                      <Button variant="outline" size="sm" onClick={handleDownload}>
                        <Download size={14} /> Download
                      </Button>
                      <a className="cpv-full-view" href={preview.url} target="_blank" rel="noreferrer">
                        <Maximize2 size={14} /> Full View
                      </a>
                    </div>
                  </div>
                  {preview.kind === 'image' ? (
                    <img className="cpv-preview-image" src={preview.url} alt={selectedProof.proofName} />
                  ) : preview.kind === 'pdf' ? (
                    <iframe className="cpv-preview-frame" src={preview.url} title={selectedProof.proofName} />
                  ) : (
                    <p className="cpv-empty">
                      This file type cannot be previewed.{' '}
                      <a href={preview.url} download={selectedProof.fileName.split('/').pop() || 'proof'}>Download it</a>
                    </p>
                  )}
                  {downloadError && <p className="cpv-download-error">{downloadError}</p>}
                </>
              ) : null}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
