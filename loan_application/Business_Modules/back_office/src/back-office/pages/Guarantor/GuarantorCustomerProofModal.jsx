import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Download, Eye, FileText, FolderOpen, Paperclip, RefreshCw, Trash2, Upload, X } from 'lucide-react';
import axiosInstance from '../../../../../../Core/src/api/axiosInstance';
import Button from '../../../../../rm_modules/src/components/Button/Button';
import Modal from '../../../../../rm_modules/src/components/Modal/Modal';
import { getStoredUser } from '../../../../../../Core/src/auth/session';
import { downloadCustomerDocumentProof } from '../../../../../../Core/src/services/customerDocumentService';
import {
  deleteGuarantorDocument,
  getGuarantorDocuments,
  replaceGuarantorDocument,
  uploadGuarantorDocument,
  verifyGuarantorDocument,
} from '../../../../../../Core/src/services/guarantorService';
import { getBackOfficeAuth } from '../../auth/authStorage';

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ACCEPT = '.pdf,.jpg,.jpeg,.png';

function value(row, ...keys) {
  return keys.map((key) => row?.[key]).find((item) => item !== undefined && item !== null && item !== '') ?? '';
}

function list(payload) {
  if (Array.isArray(payload)) return payload;
  return payload?.data || payload?.value || payload?.items || [];
}

function idOf(row, ...keys) {
  return value(row, ...keys, 'id', 'Id');
}

function fileError(file) {
  if (!file) return 'Choose a file.';
  if (file.size > MAX_FILE_SIZE) return 'Each file must be 10 MB or smaller.';
  const type = String(file.type || '').toLowerCase();
  const name = String(file.name || '').toLowerCase();
  if (!['application/pdf', 'image/jpeg', 'image/png'].includes(type)
    && !/\.(pdf|jpg|jpeg|png)$/.test(name)) return 'Only PDF, JPG and PNG files are supported.';
  return '';
}

function isActiveMaster(row) {
  const status = String(value(row, 'status', 'Status') || '').toLowerCase();
  const active = String(value(row, 'isActive', 'IsActive')).toLowerCase();
  return !['false', '0', 'inactive', 'deleted'].includes(active) && !['inactive', 'deleted'].includes(status);
}

function formatFileSize(bytes) {
  const size = Number(bytes);
  if (!size || size <= 0) return '';
  if (size < 1024) return `${size} B`;
  const kb = size / 1024;
  return kb < 1024 ? `${kb.toFixed(1)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

function formatDate(dateValue) {
  if (!dateValue) return '';
  const date = new Date(dateValue);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function GuarantorCustomerProofModal({
  show,
  onClose,
  context,
  guarantorName = '',
  documentTypes = [],
  onChanged,
  readOnly = false,
}) {
  const [categories, setCategories] = useState([]);
  const [proofs, setProofs] = useState([]);
  const [savedProofs, setSavedProofs] = useState([]);
  const [selectedCategories, setSelectedCategories] = useState([]);
  const [selectedProofs, setSelectedProofs] = useState([]);
  const [files, setFiles] = useState({});
  const [loading, setLoading] = useState(false);
  const [loadingSaved, setLoadingSaved] = useState(false);
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [categoryError, setCategoryError] = useState('');
  const [loadingProofCategories, setLoadingProofCategories] = useState([]);
  const [proofCategoryErrors, setProofCategoryErrors] = useState({});
  const mountedRef = useRef(true);

  const permissions = useMemo(() => {
    const user = getStoredUser() || {};
    return Array.isArray(user.permissions)
      ? user.permissions.map((item) => String(item).trim().toUpperCase())
      : [];
  }, [show]);
  const canDocumentEdit = !readOnly && permissions.includes('DOCUMENTS.EDIT');
  const canReplace = canDocumentEdit && context?.canReplaceDocuments === true;
  const canVerify = canDocumentEdit && context?.canEditApplication === true;

  const categoryName = useCallback((categoryId) => (
    categories.find((row) => String(row.id) === String(categoryId))?.name || 'Document'
  ), [categories]);

  const proofsFor = useCallback((categoryId) => proofs.filter((row) => (
    String(value(row, 'documentTypeId', 'DocumentTypeId')) === String(categoryId)
  )), [proofs]);

  const proofName = useCallback((categoryId, proofId) => (
    proofsFor(categoryId).find((row) => String(idOf(row, 'proofId', 'ProofId')) === String(proofId))?.name || 'Proof'
  ), [proofsFor]);

  const loadSaved = useCallback(async () => {
    if (!context?.guarantorId || !context?.agentCustomerId || !context?.applicationProductDetailsId) return;
    setLoadingSaved(true);
    try {
      const result = await getGuarantorDocuments({
        guarantorId: context.guarantorId,
        agentCustomerId: context.agentCustomerId,
        applicationProductDetailsId: context.applicationProductDetailsId,
      });
      if (mountedRef.current) setSavedProofs(list(result));
    } catch (loadError) {
      if (mountedRef.current) setError(loadError?.message || 'Unable to load Guarantor documents.');
    } finally {
      if (mountedRef.current) setLoadingSaved(false);
    }
  }, [context]);

  const loadMasters = useCallback(async () => {
    setLoading(true);
    setCategoryError('');
    try {
      const categoryResponse = await axiosInstance.get('/DocumentTypeMaster');
      const rawCategories = list(categoryResponse.data);
      const nextCategories = rawCategories
        .map((row) => ({
          id: idOf(row, 'documentTypeId', 'DocumentTypeId'),
          name: value(row, 'documentTypeName', 'DocumentTypeName', 'documentTypeCode', 'DocumentTypeCode'),
        }))
        .filter((row, index) => row.id && isActiveMaster(rawCategories[index]));
      if (mountedRef.current) {
        setCategories(nextCategories);
        setProofs([]);
      }
    } catch (loadError) {
      if (mountedRef.current) setCategoryError(loadError?.message || 'Unable to load proof categories.');
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, []);

  const loadProofsForCategory = useCallback(async (categoryId) => {
    const key = String(categoryId);
    setLoadingProofCategories((current) => current.includes(key) ? current : [...current, key]);
    setProofCategoryErrors((current) => ({ ...current, [key]: '' }));
    try {
      const response = await axiosInstance.get('/proofmaster', { params: { documentTypeId: categoryId } });
      const rawProofs = list(response.data);
      const nextProofs = rawProofs.map((row) => ({
        id: idOf(row, 'proofId', 'ProofId'),
        name: value(row, 'proofName', 'ProofName', 'proofCode', 'ProofCode'),
        documentTypeId: value(row, 'documentTypeId', 'DocumentTypeId') || categoryId,
      })).filter((row, index) => row.id && row.name && isActiveMaster(rawProofs[index]));
      if (mountedRef.current) setProofs((current) => [...current.filter((row) => String(row.documentTypeId) !== key), ...nextProofs]);
    } catch (loadError) {
      if (mountedRef.current) setProofCategoryErrors((current) => ({ ...current, [key]: loadError?.message || 'Unable to load proofs for this category.' }));
    } finally {
      if (mountedRef.current) setLoadingProofCategories((current) => current.filter((item) => item !== key));
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    if (show) {
      setError('');
      setSuccess('');
      setSelectedCategories([]);
      setSelectedProofs([]);
      setFiles({});
      setLoadingProofCategories([]);
      setProofCategoryErrors({});
      loadMasters();
      loadSaved();
    }
    return () => { mountedRef.current = false; };
  }, [loadMasters, loadSaved, show]);

  const toggleCategory = (categoryId) => {
    const key = String(categoryId);
    setError('');
    setSuccess('');
    if (selectedCategories.includes(key)) {
      setSelectedCategories((current) => current.filter((item) => item !== key));
      setSelectedProofs((current) => current.filter((item) => !item.startsWith(`${key}::`)));
      setFiles((current) => Object.fromEntries(Object.entries(current).filter(([item]) => !item.startsWith(`${key}::`))));
    } else {
      setSelectedCategories((current) => [...current, key]);
      loadProofsForCategory(key);
    }
  };

  const toggleProof = (categoryId, proofId) => {
    const key = `${categoryId}::${proofId}`;
    setSelectedProofs((current) => current.includes(key) ? current.filter((item) => item !== key) : [...current, key]);
  };

  const setFile = (key, file) => {
    const message = fileError(file);
    if (message) {
      setError(message);
      return;
    }
    setError('');
    setFiles((current) => ({ ...current, [key]: file }));
  };

  const refresh = async () => {
    setError('');
    await loadSaved();
  };

  const verifyStoredDocument = async (documentId) => {
    const auth = getBackOfficeAuth();
    return verifyGuarantorDocument(documentId, {
      backOfficeId: auth?.backOfficeId ?? auth?.id,
      isVerified: true,
      remarks: 'Verified',
    }, context);
  };

  const upload = async () => {
    if (!canReplace || !canVerify) {
      setError('Guarantor document upload and verification are not authorized for this application.');
      return;
    }
    if (!selectedProofs.length || selectedProofs.some((key) => !files[key])) {
      setError('Select a proof and choose a file for every selected proof.');
      return;
    }
    setBusy('upload');
    setError('');
    const failed = [];
    let uploaded = 0;
    let verified = 0;
    for (const key of selectedProofs) {
      const [documentTypeId, proofId] = key.split('::');
      try {
        const saved = await uploadGuarantorDocument({
          agentCustomerId: context.agentCustomerId,
          applicationProductDetailsId: context.applicationProductDetailsId,
          guarantorId: context.guarantorId,
          documentTypeId,
          proofId,
          file: files[key],
        }, context);
        uploaded += 1;
        const documentId = idOf(saved, 'customerDocumentProofId', 'CustomerDocumentProofId');
        if (!documentId) throw new Error('The uploaded Guarantor document did not return an identity for verification.');
        await verifyStoredDocument(documentId);
        verified += 1;
      } catch (uploadError) {
        failed.push(`${proofName(documentTypeId, proofId)}: ${uploadError?.message || 'Upload failed.'}`);
      }
    }
    if (uploaded) {
      setSelectedProofs([]);
      setFiles({});
      await loadSaved();
      onChanged?.();
      if (verified) setSuccess(`${verified} Guarantor document${verified > 1 ? 's' : ''} uploaded and verified successfully.`);
    }
    if (failed.length) setError(failed.join(' '));
    setBusy(null);
  };

  const openDocument = async (record, download = false) => {
    const id = idOf(record, 'customerDocumentProofId', 'CustomerDocumentProofId');
    if (!id) return;
    const key = `${id}:${download ? 'download' : 'view'}`;
    setBusy(key);
    try {
      const downloadResult = await downloadCustomerDocumentProof(id);
      const blob = downloadResult?.blob || downloadResult;
      if (!(blob instanceof Blob) || blob.size === 0) throw new Error('The stored Guarantor document is unavailable.');
      const url = URL.createObjectURL(blob);
      if (download) {
        const link = document.createElement('a');
        link.href = url;
        link.download = value(record, 'originalFileName', 'fileName') || `guarantor-document-${id}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } else {
        window.open(url, '_blank', 'noopener,noreferrer');
      }
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (actionError) {
      const backendMessage = actionError?.response?.data?.message || actionError?.response?.data?.Message;
      setError(backendMessage || actionError?.message || (download ? 'Unable to download Guarantor document.' : 'Unable to view Guarantor document.'));
    } finally {
      setBusy(null);
    }
  };

  const changeDocument = async (record, file) => {
    if (!file || !canReplace) return;
    if (!canVerify) {
      setError('Guarantor document replacement and verification are not authorized for this application.');
      return;
    }
    const message = fileError(file);
    if (message) { setError(message); return; }
    setBusy(`${idOf(record, 'customerDocumentProofId', 'CustomerDocumentProofId')}:change`);
    let replaced = false;
    try {
      const documentId = idOf(record, 'customerDocumentProofId', 'CustomerDocumentProofId');
      await replaceGuarantorDocument(documentId, file, context);
      replaced = true;
      await verifyStoredDocument(documentId);
      await loadSaved();
      onChanged?.();
      setSuccess('Guarantor document changed and verified successfully.');
    } catch (actionError) {
      if (replaced) {
        await loadSaved();
        onChanged?.();
      }
      setError(actionError?.message || 'Unable to change Guarantor document.');
    } finally {
      setBusy(null);
    }
  };

  const removeDocument = async (record) => {
    if (!canReplace || !window.confirm('Delete this Guarantor document?')) return;
    const id = idOf(record, 'customerDocumentProofId', 'CustomerDocumentProofId');
    setBusy(`${id}:remove`);
    try {
      await deleteGuarantorDocument(id, context);
      await loadSaved();
      onChanged?.();
      setSuccess('Guarantor document deleted successfully.');
    } catch (actionError) {
      setError(actionError?.message || 'Unable to delete Guarantor document.');
    } finally {
      setBusy(null);
    }
  };

  if (!show) return null;

  return (
    <Modal
      show
      onHide={busy ? undefined : onClose}
      title={`Customer Documents${guarantorName ? ` - ${guarantorName}` : ''}`}
      size="lg"
      className="bo-guarantor-proof-modal"
      footer={<Button variant="primary" onClick={onClose} disabled={Boolean(busy)}>Done</Button>}
    >
      {error && <div className="bo-guarantor-proof-alert bo-guarantor-proof-alert--error" role="alert"><AlertCircle size={16} /><span>{error}</span></div>}
      {success && <div className="bo-guarantor-proof-alert bo-guarantor-proof-alert--success" role="status"><CheckCircle2 size={16} /><span>{success}</span><button type="button" onClick={() => setSuccess('')} aria-label="Dismiss"><X size={14} /></button></div>}

      <section className="bo-guarantor-proof-section">
        <div className="bo-guarantor-proof-section__heading"><h4>Upload Proof</h4><span>Guarantor-owned documents</span></div>
        {categoryError ? <div className="bo-guarantor-proof-alert bo-guarantor-proof-alert--error"><span>{categoryError}</span><Button variant="outline" size="sm" icon={<RefreshCw size={13} />} onClick={loadMasters}>Retry</Button></div> : loading ? <div className="bo-guarantor-proof-muted">Loading proof categories…</div> : (
          <>
            <label className="bo-guarantor-proof-label">Proof Category</label>
            <div className="bo-guarantor-proof-chips">
               {categories.map((category) => <button key={category.id} type="button" className={selectedCategories.includes(String(category.id)) ? 'is-selected' : ''} onClick={() => toggleCategory(category.id)} disabled={readOnly || Boolean(busy)}>{selectedCategories.includes(String(category.id)) && <Check size={13} />}{category.name}</button>)}
            </div>
            {selectedCategories.map((categoryId) => {
              const categoryProofs = proofsFor(categoryId);
              const categoryLoading = loadingProofCategories.includes(String(categoryId));
              const categoryErrorMessage = proofCategoryErrors[String(categoryId)];
              return <div className="bo-guarantor-proof-group" key={categoryId}>
                <strong>{categoryName(categoryId)}</strong>
                {categoryLoading ? <span className="bo-guarantor-proof-muted">Loading proofs…</span>
                  : categoryErrorMessage ? <div className="bo-guarantor-proof-inline-error"><span>{categoryErrorMessage}</span><button type="button" onClick={() => loadProofsForCategory(categoryId)}>Retry</button></div>
                    : categoryProofs.length === 0 ? <span className="bo-guarantor-proof-muted">No active proofs are configured for this category.</span>
: <div className="bo-guarantor-proof-chips">{categoryProofs.map((proof) => { const key = `${categoryId}::${proof.id}`; const uploaded = savedProofs.some((row) => String(value(row, 'documentTypeId', 'DocumentTypeId')) === String(categoryId) && String(value(row, 'proofId', 'ProofId')) === String(proof.id)); return <button key={key} type="button" className={selectedProofs.includes(key) ? 'is-selected' : ''} onClick={() => toggleProof(categoryId, proof.id)} disabled={readOnly || uploaded || Boolean(busy)}>{selectedProofs.includes(key) && <Check size={13} />}{proof.name}{uploaded && <small>Uploaded</small>}</button>; })}</div>}
              </div>;
            })}
             {selectedProofs.map((key) => { const [categoryId, proofId] = key.split('::'); const file = files[key]; return <div className="bo-guarantor-proof-file" key={key}><span><FileText size={14} />{proofName(categoryId, proofId)}</span><input type="file" accept={ACCEPT} id={`guarantor-proof-${key}`} onChange={(event) => setFile(key, event.target.files?.[0])} disabled={readOnly || Boolean(busy)} /><label htmlFor={`guarantor-proof-${key}`}><Paperclip size={14} />{file ? 'Change file' : 'Choose file'}</label><em>{file?.name || 'No file selected'}</em></div>; })}
            <div className="bo-guarantor-proof-actions"><Button variant="primary" size="sm" icon={<Upload size={14} />} onClick={upload} disabled={!canReplace || Boolean(busy) || !selectedProofs.length}>{busy === 'upload' ? 'Uploading…' : 'Upload Document'}</Button></div>
          </>
        )}
      </section>

      <section className="bo-guarantor-proof-section">
        <div className="bo-guarantor-proof-section__heading"><h4>Uploaded Proofs</h4><Button variant="outline" size="sm" icon={<RefreshCw size={13} />} onClick={refresh} disabled={loadingSaved || Boolean(busy)}>Refresh</Button></div>
        {loadingSaved ? <div className="bo-guarantor-proof-muted">Loading uploaded proofs…</div> : savedProofs.length === 0 ? <div className="bo-guarantor-proof-empty"><FolderOpen size={22} /><strong>No Guarantor proofs uploaded</strong><span>Uploaded proofs will appear here.</span></div> : <div className="bo-guarantor-proof-list">{savedProofs.map((record) => { const id = idOf(record, 'customerDocumentProofId', 'CustomerDocumentProofId'); const documentTypeId = value(record, 'documentTypeId', 'DocumentTypeId'); const actionBusy = busy && String(busy).startsWith(`${id}:`); const categoryLabel = value(record, 'documentTypeName', 'DocumentTypeName') || categoryName(documentTypeId); const fileSize = formatFileSize(value(record, 'fileSize', 'FileSize')); const uploadedAt = formatDate(value(record, 'uploadedAt', 'UploadedAt', 'updatedAt', 'UpdatedAt', 'createdAt', 'CreatedAt')); return <div className="bo-guarantor-proof-item" key={id}><div className="bo-guarantor-proof-item__main"><FileText size={18} /><div><strong>{value(record, 'proofName', 'ProofName') || proofName(documentTypeId, value(record, 'proofId', 'ProofId'))}</strong><span>{value(record, 'originalFileName', 'OriginalFileName', 'fileName', 'FileName') || 'Uploaded document'}</span><small>{record.isActive === false ? 'Inactive' : 'Active'} · {record.isVerified === true ? 'Verified' : 'Pending verification'}</small><em>{[categoryLabel, fileSize, uploadedAt].filter(Boolean).join(' · ')}</em></div></div><div className="bo-guarantor-proof-item__actions"><button type="button" title="View" disabled={Boolean(actionBusy)} onClick={() => openDocument(record)}><Eye size={14} /><span>View</span></button><button type="button" title="Download" disabled={Boolean(actionBusy)} onClick={() => openDocument(record, true)}><Download size={14} /><span>Download</span></button>{canReplace && <label title="Change"><input type="file" hidden accept={ACCEPT} onChange={(event) => changeDocument(record, event.target.files?.[0])} /><RefreshCw size={14} /><span>Change</span></label>}{canReplace && <button type="button" title="Delete" disabled={Boolean(actionBusy)} onClick={() => removeDocument(record)}><Trash2 size={14} /><span>Delete</span></button>}</div></div>; })}</div>}
      </section>
    </Modal>
  );
}
