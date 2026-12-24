import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  FolderOpen,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  applicantLabel,
  downloadAgentCustomerDocument,
  downloadCustomerDocumentProof,
  getApplicationKycRows,
  downloadDocumentByPath,
  getCustomerDocumentTypes,
  getProofCategories,
  getProofs,
  getRejectionsByApplication,
  hasValue,
  findCurrentAgentDocument,
  isAgentDocumentSupersededByKyc,
  isCustomerFlowRejection,
  kycCoveredCategories,
  loadCombinedCustomerDocuments,
  normalizeCustomerDocumentType,
  sameId,
  sortRejectionsByLatest,
} from '../../../../../../Core/src/services/customerDocumentService';
import {
  getActiveApplicationGuarantor,
  getGuarantorDocuments,
} from '../../../../../../Core/src/services/guarantorService';
import { downloadDocument, openDocument, readApiError } from '../../../../../../Core/src/utils/documentFileActions';
import { resolveDocumentTypeId } from '../../../../../../Core/src/utils/documentTypeHelper';
import './CustomerDocumentsPanel.css';

function formatDateTime(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true,
  });
}

/**
 * Back Office view of every applicant and co-applicant document:
 *   - customer-page documents (AgentCustomerDocument, CustomerDocumentTypeId)
 *   - RM-uploaded proofs (CustomerDocumentProof, ApplicantSequence)
 * with BackOfficeDocumentRejection cycles (reject -> RM resubmit -> verify / reject again).
 */
export default function CustomerDocumentsPanel({
  open,
  onClose,
  agentCustomerId,
  applicationProductDetailsId,
  rmId,
  backOfficeId,
  applicants = [],
  onChanged,
  readOnly = false,
}) {
  const [isLoading, setIsLoading] = useState(false);
  const [loadErrors, setLoadErrors] = useState([]);
  const [customerPageDocs, setCustomerPageDocs] = useState([]);
  const [proofDocs, setProofDocs] = useState([]);
  const [rejections, setRejections] = useState([]);
  const [categories, setCategories] = useState([]);
  const [proofCategories, setProofCategories] = useState([]);
  const [proofs, setProofs] = useState([]);
  const [guarantorState, setGuarantorState] = useState({ status: 'idle', guarantor: null, documents: [], error: null });
  // null until the application's KYC rows are confirmed; Agent rows cannot be rejected before then.
  const [kycRows, setKycRows] = useState(null);

  const [busy, setBusy] = useState(null); // { key, action }
  const [messages, setMessages] = useState({}); // { [key]: { type, text } }
  const loadRequestRef = useRef(0);
  const mastersLoadedRef = useRef(false);

  const load = useCallback(async () => {
    if (!hasValue(agentCustomerId)) return;
    const requestId = ++loadRequestRef.current;
    setIsLoading(true);
    setLoadErrors([]);
    setGuarantorState({ status: 'loading', guarantor: null, documents: [], error: null });

    const mastersPromise = mastersLoadedRef.current
      ? Promise.resolve(null)
      : Promise.allSettled([getCustomerDocumentTypes(), getProofCategories(), getProofs()]);

    const [documents, rejectionResult, masters, kycResult, guarantorResult] = await Promise.all([
      loadCombinedCustomerDocuments({ agentCustomerId, applicationProductDetailsId }),
      hasValue(applicationProductDetailsId)
        ? getRejectionsByApplication(applicationProductDetailsId).then(
          (rows) => ({ rows }),
          (error) => ({ rows: [], error })
        )
        : Promise.resolve({ rows: [] }),
      mastersPromise,
      hasValue(applicationProductDetailsId)
        ? getApplicationKycRows(applicationProductDetailsId).then(
          (rows) => ({ rows }),
          (error) => ({ rows: null, error })
        )
        : Promise.resolve({ rows: null }),
      hasValue(applicationProductDetailsId)
        ? getActiveApplicationGuarantor({ agentCustomerId, applicationProductDetailsId }).then(async (result) => {
          if (result.state === 'absent') return result;
          return {
            ...result,
            documents: await getGuarantorDocuments({
              guarantorId: result.guarantor.guarantorId,
              agentCustomerId,
              applicationProductDetailsId,
            }),
          };
        }).then((result) => ({ result }), (error) => ({ error }))
        : Promise.resolve({ result: { state: 'absent', guarantor: null, documents: [] } }),
    ]);
    if (requestId !== loadRequestRef.current) return;

    const errors = [];
    for (const { source, error } of documents.errors) {
      errors.push(await readApiError(error, `Unable to load ${source === 'AgentCustomerDocument' ? 'customer-page documents' : 'proof documents'}.`));
    }
    if (rejectionResult.error) {
      errors.push(await readApiError(rejectionResult.error, 'Unable to load rejection history.'));
    }
    if (kycResult.error) {
      errors.push(await readApiError(kycResult.error, 'Unable to load the application KYC documents.'));
    }
    if (guarantorResult.error) {
      const guarantorError = await readApiError(guarantorResult.error, 'Unable to load Guarantor details.');
      errors.push(guarantorError);
      setGuarantorState({ status: 'error', guarantor: null, documents: [], error: guarantorError });
    } else if (guarantorResult.result?.state === 'absent') {
      setGuarantorState({ status: 'absent', guarantor: null, documents: [], error: null });
    } else {
      setGuarantorState({ status: 'available', guarantor: guarantorResult.result?.guarantor || null, documents: guarantorResult.result?.documents || [], error: null });
    }

    if (masters) {
      const [categoryRes, proofCategoryRes, proofRes] = masters;
      if (categoryRes.status === 'fulfilled') setCategories(categoryRes.value.map(normalizeCustomerDocumentType));
      if (proofCategoryRes.status === 'fulfilled') setProofCategories(proofCategoryRes.value);
      if (proofRes.status === 'fulfilled') setProofs(proofRes.value);
      mastersLoadedRef.current = masters.every((m) => m.status === 'fulfilled');
    }

    setCustomerPageDocs(documents.customerPageDocs);
    setKycRows(kycResult.rows);
    setProofDocs(documents.proofDocs);
    setRejections(rejectionResult.rows.filter((r) => r.isActive && isCustomerFlowRejection(r)));
    setLoadErrors(errors);
    setIsLoading(false);
  }, [agentCustomerId, applicationProductDetailsId]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onClose]);

  const categoryName = useCallback(
    (id) => categories.find((c) => sameId(c.customerDocumentTypeId, id))?.documentTypeName,
    [categories]
  );
  const proofCategoryName = useCallback(
    (id) => proofCategories.find((c) => sameId(c.documentTypeId, id))?.documentTypeName,
    [proofCategories]
  );
  const proofName = useCallback(
    (id) => proofs.find((p) => sameId(p.proofId, id))?.proofName,
    [proofs]
  );

  // Main Applicant categories already stored on the application's KYC rows; null when unknown.
  const kycCovered = useMemo(() => {
    if (!Array.isArray(kycRows) || proofCategories.length === 0) return null;
    return kycCoveredCategories(kycRows, {
      applicationProductDetailsId,
      applicantSequence: 0,
      salarySlipTypeId: resolveDocumentTypeId(proofCategories, 'Salary Slip'),
      bankStatementTypeId: resolveDocumentTypeId(proofCategories, 'Bank Statement'),
    });
  }, [kycRows, proofCategories, applicationProductDetailsId]);

  const sections = useMemo(() => {
    // Customer-page documents: one group per category; only the authoritative current
    // lineage row is presented.
    const customerGroups = new Map();
    customerPageDocs.forEach((doc) => {
      const isCustomerFlow = hasValue(doc.customerDocumentTypeId);
      const key = isCustomerFlow
        ? `cdt-${doc.customerDocumentTypeId}`
        : `legacy-${doc.documentTypeId ?? doc.agentCustomerDocumentId}`;
      if (!customerGroups.has(key)) customerGroups.set(key, { key, kind: 'customer', isCustomerFlow, docs: [] });
      customerGroups.get(key).docs.push(doc);
    });

    const cpGroups = [...customerGroups.values()].map((group) => {
      const docs = [...group.docs];
      const activeDocs = docs.filter((d) => d.isActive === true);
      const resolvedCurrentIds = new Set(
        activeDocs
          .map((candidate) => findCurrentAgentDocument(docs, candidate.agentCustomerDocumentId, {
            applicationProductDetailsId,
          }))
          .filter(Boolean)
          .map((candidate) => String(candidate.agentCustomerDocumentId))
      );
      // The lineage-aware resolver is authoritative for AgentCustomerDocument replacements.
      // If the backend does not identify one unique current row, do not fall back to an older
      // file merely because it happens to be present in the response.
      const current = resolvedCurrentIds.size === 1
        ? activeDocs.find((doc) => resolvedCurrentIds.has(String(doc.agentCustomerDocumentId)))
        : (activeDocs.length === 1 ? activeDocs[0] : null);
      if (!current) return null;
      const groupRejections = rejections
        .filter((r) => (group.isCustomerFlow && sameId(r.customerDocumentTypeId, current.customerDocumentTypeId))
          || docs.some((d) => sameId(d.agentCustomerDocumentId, r.agentCustomerDocumentId)))
        .sort(sortRejectionsByLatest);
      return {
        ...group,
        sequence: 0,
        current,
        precedenceUnknown: kycCovered === null,
        supersededByKyc: kycCovered !== null && isAgentDocumentSupersededByKyc(current, kycCovered),
        rejections: groupRejections,
        title: group.isCustomerFlow
          ? current.customerDocumentTypeName || categoryName(current.customerDocumentTypeId) || 'Customer Document'
          : current.documentTypeName || 'Document',
        subtitle: group.isCustomerFlow ? 'Customer page document' : 'Customer page document (legacy type)',
      };
    }).filter(Boolean).filter((group) => !group.supersededByKyc);

    // The selected product's current KYC rows are the authoritative source for
    // categories already promoted into ApplicationKYCDocuments. Keep the same
    // category/sequence identity used by verification rows and do not show an
    // older Agent row beside the current KYC document.
    const kycCandidates = new Map();
    const addKycCandidate = (sequence, category, label, row, path) => {
      if (!path) return;
      const key = `${sequence}:${category}`;
      const current = kycCandidates.get(key) || [];
      current.push({ sequence, category, label, row, path });
      kycCandidates.set(key, current);
    };
    const salaryTypeId = resolveDocumentTypeId(proofCategories, 'Salary Slip');
    const bankTypeId = resolveDocumentTypeId(proofCategories, 'Bank Statement');
    (Array.isArray(kycRows) ? kycRows : [])
      .filter((row) => row && row.isActive !== false && row.IsActive !== false
        && Number(row.applicationProductDetailsId ?? row.ApplicationProductDetailsId) === Number(applicationProductDetailsId))
      .forEach((row) => {
        const sequence = Number(row.applicantSequence ?? row.ApplicantSequence);
        if (!Number.isInteger(sequence) || sequence < 0) return;
        const isIdentityRow = Boolean(
          row.profileImagePath || row.ProfileImagePath
          || row.aadharDocumentPath || row.AadharDocumentPath
          || row.panCardPath || row.PanCardPath
        );
        addKycCandidate(sequence, 'PROFILE', 'Profile Image', row, row.profileImagePath ?? row.ProfileImagePath);
        addKycCandidate(sequence, 'AADHAAR', 'Aadhaar Card', row, row.aadharDocumentPath ?? row.AadharDocumentPath);
        addKycCandidate(sequence, 'PAN', 'PAN Card', row, row.panCardPath ?? row.PanCardPath);
        const typeId = Number(row.documentTypeId ?? row.DocumentTypeId);
        const path = row.documentPath ?? row.DocumentPath ?? row.filePath ?? row.FilePath;
        if (salaryTypeId && typeId === Number(salaryTypeId)) addKycCandidate(sequence, 'SALARY_SLIP', 'Salary Slip / Income Sheet', row, path);
        if (bankTypeId && typeId === Number(bankTypeId)) addKycCandidate(sequence, 'BANK_STATEMENT', 'Bank Statement', row, path);
        if (isIdentityRow && path) {
          String(path).split(',').map((item) => item.trim()).filter(Boolean).forEach((manualPath, index) => {
            addKycCandidate(sequence, `MANUAL_${index}`, 'Manual Document', row, manualPath);
          });
        }
      });
    const kycGroups = [...kycCandidates.values()]
      .filter((candidates) => candidates.length === 1)
      .map(([candidate]) => {
        const fileName = String(candidate.path).replace(/\\/g, '/').split('/').pop() || candidate.label;
        const id = candidate.row.applicationKYCDocumentId ?? candidate.row.ApplicationKYCDocumentId;
        return {
          key: `kyc-${candidate.sequence}-${candidate.category}`,
          kind: 'kyc',
          isCustomerFlow: false,
          sequence: candidate.sequence,
          current: {
            source: 'ApplicationKYCDocuments',
            applicationKYCDocumentId: id,
            filePath: candidate.path,
            fileName,
            createdAt: candidate.row.createdAt ?? candidate.row.CreatedAt,
          },
          rejections: [],
          title: candidate.label,
          subtitle: 'Application KYC document',
          precedenceUnknown: false,
          supersededByKyc: false,
        };
      });

    const proofIds = new Set(proofDocs.map((p) => String(p.customerDocumentProofId)));
    const proofRejections = rejections.filter((r) => hasValue(r.customerDocumentProofId));
    const proofGroups = proofDocs.map((proof) => ({
      key: proof.key,
      kind: 'proof',
      isCustomerFlow: true,
      sequence: proof.applicantSequence,
      current: proof,
      rejections: proofRejections.filter((r) => sameId(r.customerDocumentProofId, proof.customerDocumentProofId)),
      title: proofName(proof.proofId) || 'Proof Document',
      subtitle: [proofCategoryName(proof.documentTypeId), proof.verificationTypeCode].filter(Boolean).join(' · ') || 'Proof document',
    }));

    // A corrected proof is a new record, so earlier cycles reference a proof id that is no
    // longer active. Attach them to the applicant's current proof of the same category.
    const orphanBySequence = {};
    proofRejections
      .filter((r) => !proofIds.has(String(r.customerDocumentProofId)))
      .forEach((r) => {
        const target = proofGroups.find((g) => g.sequence === r.applicantSequence && sameId(g.current.documentTypeId, r.documentTypeId));
        if (target) target.rejections.push(r);
        else (orphanBySequence[r.applicantSequence] ||= []).push(r);
      });
    proofGroups.forEach((g) => g.rejections.sort(sortRejectionsByLatest));

    const names = new Map(applicants.map((a) => [Number(a.sequence) || 0, a.name]));
    const sequences = new Set([
      0,
      ...names.keys(),
      ...kycGroups.map((g) => g.sequence),
      ...proofGroups.map((g) => g.sequence),
      ...Object.keys(orphanBySequence).map(Number),
    ]);

    const baseSections = [...sequences].sort((a, b) => a - b).map((sequence) => ({
      sequence,
      label: applicantLabel(sequence),
      name: names.get(sequence) || '',
      groups: [
        ...kycGroups.filter((g) => g.sequence === sequence),
        ...(sequence === 0 ? cpGroups : []),
        ...proofGroups.filter((g) => g.sequence === sequence),
      ],
      orphanRejections: (orphanBySequence[sequence] || []).sort(sortRejectionsByLatest),
    }));

    if (guarantorState.status === 'available' && guarantorState.guarantor) {
      baseSections.push({
        sequence: 'guarantor',
        label: 'Guarantor',
        name: guarantorState.guarantor.fullName || guarantorState.guarantor.FullName || 'Guarantor',
        groups: guarantorState.documents.map((document) => ({
          key: `guarantor-${document.customerDocumentProofId}`,
          kind: 'guarantor',
          isCustomerFlow: false,
          sequence: 'guarantor',
          current: document,
          rejections: [],
          title: document.documentTypeName
            || proofCategoryName(document.documentTypeId)
            || proofName(document.proofId)
            || 'Guarantor Document',
          subtitle: proofName(document.proofId) || 'Guarantor document',
        })),
        orphanRejections: [],
      });
    }
    return baseSections;
  }, [customerPageDocs, proofDocs, rejections, applicants, categoryName, proofCategoryName, proofName, kycCovered, kycRows, proofCategories, applicationProductDetailsId, guarantorState]);

  const totals = useMemo(() => {
    const groups = sections.flatMap((s) => s.groups);
    return {
      documents: groups.length,
    };
  }, [sections]);

  const setMessage = (key, type, text) => setMessages((prev) => ({ ...prev, [key]: text ? { type, text } : null }));

  const loaderFor = (doc) => {
    if (doc.source === 'CustomerDocumentProof' || doc.source === 'GuarantorCustomerDocumentProof') return () => downloadCustomerDocumentProof(doc.customerDocumentProofId);
    if (doc.source === 'ApplicationKYCDocuments') return () => downloadDocumentByPath(doc.filePath);
    return () => downloadAgentCustomerDocument(doc.agentCustomerDocumentId);
  };

  const runFileAction = async (key, action, run) => {
    setBusy({ key, action });
    setMessage(key, null, null);
    try {
      await run();
    } catch (err) {
      setMessage(key, 'error', await readApiError(err, 'Unable to open this file.'));
    } finally {
      setBusy(null);
    }
  };

  if (!open) return null;

  const renderGroup = (group) => {
    const { key, current } = group;
    const isBusy = busy?.key === key;
    const message = messages[key];

    return (
      <li key={key} className="bo-cdp-doc">
        <div className="bo-cdp-doc-main">
          <div className="bo-cdp-doc-icon"><FileText size={18} /></div>
          <div className="bo-cdp-doc-info">
            <div className="bo-cdp-doc-title-row">
              <span className="bo-cdp-doc-title">{group.title}</span>
              {group.kind === 'customer' && (
                <span className="bo-cdp-source is-customer">Customer Page</span>
              )}
            </div>
            {current.createdAt && (
              <span className="bo-cdp-doc-uploaded">Uploaded {formatDateTime(current.createdAt)}</span>
            )}
          </div>
          <div className="bo-cdp-doc-actions">
            <button
              type="button"
              className="bo-cdp-btn"
              disabled={isBusy}
              aria-label={`View ${group.title}`}
              title={`View ${group.title}`}
              onClick={() => runFileAction(key, 'view', () => openDocument(loaderFor(current), current.fileName))}
            >
              <Eye size={14} />
            </button>
            <button
              type="button"
              className="bo-cdp-btn"
              disabled={isBusy}
              aria-label={`Download ${group.title}`}
              title={`Download ${group.title}`}
              onClick={() => runFileAction(key, 'download', () => downloadDocument(loaderFor(current), current.fileName))}
            >
              <Download size={14} />
            </button>
          </div>
        </div>

        {message && (
          <div className={`bo-cdp-message is-${message.type}`} role={message.type === 'error' ? 'alert' : 'status'}>
            {message.type === 'error' ? <AlertCircle size={14} /> : <CheckCircle2 size={14} />}
            <span>{message.text}</span>
          </div>
        )}
      </li>
    );
  };

  return (
    <div className="bo-cdp-overlay" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="bo-cdp-dialog" role="dialog" aria-modal="true" aria-labelledby="bo-cdp-title">
        <header className="bo-cdp-header">
          <div>
            <h2 id="bo-cdp-title" className="bo-cdp-title">Applicant, Co-Applicant &amp; Guarantor Documents</h2>
            <p className="bo-cdp-subtitle">
              {totals.documents} documents
            </p>
          </div>
          <div className="bo-cdp-header-actions">
            <button type="button" className="bo-cdp-btn" onClick={load} disabled={isLoading}>
              <RefreshCw size={13} className={isLoading ? 'bo-cdp-spin' : ''} /> Refresh
            </button>
            <button type="button" className="bo-cdp-close" onClick={onClose} aria-label="Close" disabled={Boolean(busy)}>
              <X size={18} />
            </button>
          </div>
        </header>

        <div className="bo-cdp-body">
          {loadErrors.map((error) => (
            <div key={error} className="bo-cdp-message is-error" role="alert">
              <AlertCircle size={14} /> <span>{error}</span>
            </div>
          ))}
          {isLoading && sections.every((s) => s.groups.length === 0) ? (
            <div className="bo-cdp-empty"><RefreshCw size={20} className="bo-cdp-spin" /><span>Loading documents...</span></div>
          ) : (
            sections.map((section) => (
              <section key={section.sequence} className="bo-cdp-section">
                <h3 className="bo-cdp-section-title">
                  {section.label}
                  {section.name && <span className="bo-cdp-section-name">{section.name}</span>}
                </h3>
                {section.groups.length === 0 ? (
                   <div className="bo-cdp-empty is-inline"><FolderOpen size={16} /><span>No documents uploaded for this {section.sequence === 0 ? 'applicant' : section.sequence === 'guarantor' ? 'guarantor' : 'co-applicant'}.</span></div>
                ) : (
                  <ul className="bo-cdp-docs">{section.groups.map(renderGroup)}</ul>
                )}
              </section>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
