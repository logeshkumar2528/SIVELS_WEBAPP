import { ArrowLeft, Download, Eye, FileText, Image as ImageIcon, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../../Core/src/api/apiConfig';
import { usePermissions } from '../../../../../../Core/src/auth/permissions';
import {
  downloadCustomerDocumentProof,
  getProofCategories,
  getProofs,
  verifyCustomerDocumentProof,
} from '../../../../../../Core/src/services/customerDocumentService';
import {
  getActiveApplicationGuarantor,
  getGuarantorAadhaarDetails,
  getGuarantorDocuments,
  invalidateGuarantorCache,
} from '../../../../../../Core/src/services/guarantorService';
import { openDocument, downloadDocument, readApiError } from '../../../../../../Core/src/utils/documentFileActions';
import { formatDateOfBirth } from '../../../../../../Core/src/utils/dateHelper';
import backOfficeService from '../../api/backOfficeService';
import { getBackOfficeAuth } from '../../auth/authStorage';
import { buildRoute } from '../../config/routeConfig';
import '../CustomerVerification/CustomerVerification.css';
import './GuarantorDetailsPage.css';

const API_BASE = API_BASE_URL;

function firstValue(source, ...keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

function unwrapRecord(payload) {
  if (Array.isArray(payload)) return payload[0] || {};
  return payload?.value?.[0] || payload?.data?.[0] || payload?.value || payload?.data || payload || {};
}

function formatAddress(address) {
  if (!address || typeof address !== 'object') return 'Not available';
  const parts = [
    firstValue(address, 'addressLine1', 'AddressLine1', 'line1', 'Line1'),
    firstValue(address, 'addressLine2', 'AddressLine2', 'line2', 'Line2'),
    firstValue(address, 'landmark', 'Landmark'),
    firstValue(address, 'city', 'City'),
    firstValue(address, 'state', 'State'),
    firstValue(address, 'pincode', 'Pincode', 'pinCode', 'PinCode'),
  ].filter(Boolean);
  return parts.length ? parts.join(', ') : 'Not available';
}

function isProfileDocument(document, proofs, categories) {
  const proof = proofs.find((row) => String(firstValue(row, 'proofId', 'ProofId')) === String(document.proofId));
  const category = categories.find((row) => String(firstValue(row, 'documentTypeId', 'DocumentTypeId')) === String(document.documentTypeId));
  const text = [
    document.proofName,
    proof && firstValue(proof, 'proofName', 'ProofName'),
    document.documentTypeName,
    category && firstValue(category, 'documentTypeName', 'DocumentTypeName'),
  ].filter(Boolean).join(' ').toLowerCase();
  return /profile|photo/.test(text);
}

function displayDocumentName(document, proofs, categories) {
  const category = categories.find((row) => String(firstValue(row, 'documentTypeId', 'DocumentTypeId')) === String(document.documentTypeId));
  const proof = proofs.find((row) => String(firstValue(row, 'proofId', 'ProofId')) === String(document.proofId));
  return document.documentTypeName
    || firstValue(category, 'documentTypeName', 'DocumentTypeName')
    || firstValue(proof, 'proofName', 'ProofName')
    || 'Uploaded Document';
}

function displayProofName(document, proofs) {
  const proof = proofs.find((row) => String(firstValue(row, 'proofId', 'ProofId')) === String(document.proofId));
  return document.proofName || firstValue(proof, 'proofName', 'ProofName') || 'Proof unavailable';
}

function formatGuarantorGender(value) {
  const raw = String(value ?? '').trim();
  const normalized = raw.toUpperCase();
  if (normalized === 'M' || normalized === 'MALE') return 'Male';
  if (normalized === 'F' || normalized === 'FEMALE') return 'Female';
  if (normalized === 'O' || normalized === 'OTHER') return 'Other';
  return raw || 'Not available';
}

export default function GuarantorDetailsPage({ viewerRole = 'BackOffice' }) {
  const { customerId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { can: canPermission } = usePermissions();
  const productId = Number(searchParams.get('applicationProductDetailsId')) || 0;
  const readOnly = viewerRole !== 'BackOffice' || searchParams.get('mode') === 'view';
  const [state, setState] = useState({ status: 'loading', guarantor: null, aadhaar: null, documents: [], error: '' });
  const [customer, setCustomer] = useState(null);
  const [proofs, setProofs] = useState([]);
  const [categories, setCategories] = useState([]);
  const [profileUrl, setProfileUrl] = useState(null);
  const [profileState, setProfileState] = useState('idle');
  const [editState, setEditState] = useState({ loading: viewerRole === 'BackOffice', canEditApplication: false, enforced: false });
  const [busyDocumentId, setBusyDocumentId] = useState(null);
  const [message, setMessage] = useState('');
  const requestRef = useRef(0);
  const profileUrlRef = useRef(null);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    if (!Number.isInteger(Number(customerId)) || Number(customerId) <= 0 || !productId) {
      setState({ status: 'error', guarantor: null, aadhaar: null, documents: [], error: 'A valid customer and application product are required.' });
      return;
    }
    setState({ status: 'loading', guarantor: null, aadhaar: null, documents: [], error: '' });
    setMessage('');
    setCustomer(null);
    setProofs([]);
    setCategories([]);
    try {
      const activeResult = await getActiveApplicationGuarantor({
        agentCustomerId: Number(customerId),
        applicationProductDetailsId: productId,
      });
      if (requestRef.current !== requestId) return;
      if (activeResult.state === 'absent') {
        setState({ status: 'absent', guarantor: null, aadhaar: null, documents: [], error: '' });
        return;
      }

      const guarantorId = activeResult.guarantor.guarantorId;
      const [aadhaarResult, documentsResult, customerResult, proofResult, categoryResult] = await Promise.allSettled([
        getGuarantorAadhaarDetails(guarantorId, { agentCustomerId: Number(customerId), applicationProductDetailsId: productId }),
        getGuarantorDocuments({ guarantorId, agentCustomerId: Number(customerId), applicationProductDetailsId: productId }),
        apiFetch(`${API_BASE}/AgentAddCustomer/${encodeURIComponent(customerId)}`).then((response) => (response.ok ? response.json() : null)),
        getProofs(),
        getProofCategories(),
      ]);
      if (requestRef.current !== requestId) return;
      const documents = documentsResult.status === 'fulfilled' ? documentsResult.value : [];
      setState({
        status: 'available',
        guarantor: activeResult.guarantor,
        aadhaar: aadhaarResult.status === 'fulfilled' ? aadhaarResult.value : null,
        documents,
        error: documentsResult.status === 'rejected' ? 'Unable to load Guarantor documents.' : '',
      });
      if (customerResult.status === 'fulfilled') setCustomer(unwrapRecord(customerResult.value));
      if (proofResult.status === 'fulfilled') setProofs(Array.isArray(proofResult.value) ? proofResult.value : []);
      if (categoryResult.status === 'fulfilled') setCategories(Array.isArray(categoryResult.value) ? categoryResult.value : []);
    } catch (error) {
      if (requestRef.current !== requestId) return;
      setState({ status: 'error', guarantor: null, aadhaar: null, documents: [], error: error?.message || 'Unable to load Guarantor details.' });
    }
  }, [customerId, productId]);

  useEffect(() => {
    load();
    return () => { requestRef.current += 1; };
  }, [load]);

  useEffect(() => {
    let active = true;
    const loadEditState = async () => {
      if (viewerRole !== 'BackOffice') return;
      try {
        const result = await backOfficeService.getApplicationEditState(Number(customerId), productId, { force: true });
        if (active) setEditState({ loading: false, canEditApplication: result.canEditApplication === true, enforced: result.enforced === true });
      } catch {
        if (active) setEditState({ loading: false, canEditApplication: false, enforced: false });
      }
    };
    loadEditState();
    return () => { active = false; };
  }, [customerId, productId, viewerRole]);

  const profileDocument = useMemo(
    () => state.documents.find((document) => isProfileDocument(document, proofs, categories)) || null,
    [categories, proofs, state.documents],
  );

  useEffect(() => {
    let active = true;
    if (profileUrlRef.current) {
      URL.revokeObjectURL(profileUrlRef.current);
      profileUrlRef.current = null;
    }
    setProfileUrl(null);
    if (!profileDocument) {
      setProfileState('absent');
      return () => { active = false; };
    }
    const id = profileDocument.customerDocumentProofId ?? profileDocument.id;
    setProfileState('loading');
    apiFetch(`${API_BASE}/customerdocumentproof/${encodeURIComponent(id)}/download`)
      .then(async (response) => {
        if (!response.ok) throw new Error(`Profile photo unavailable (HTTP ${response.status}).`);
        const blob = await response.blob();
        if (!blob.size) throw new Error('Profile photo is empty.');
        const url = URL.createObjectURL(blob);
        if (!active) {
          URL.revokeObjectURL(url);
          return;
        }
        profileUrlRef.current = url;
        setProfileUrl(url);
        setProfileState('available');
      })
      .catch(() => {
        if (active) setProfileState('error');
      });
    return () => {
      active = false;
      if (profileUrlRef.current) {
        URL.revokeObjectURL(profileUrlRef.current);
        profileUrlRef.current = null;
      }
    };
  }, [profileDocument]);

  const canVerify = !readOnly
    && !editState.loading
    && editState.enforced
    && editState.canEditApplication
    && canPermission('VERIFICATION.APPROVE');

  const returnTo = location.state?.returnTo || (
    viewerRole === 'CreditManager'
      ? `${location.pathname.replace(/\/guarantor\/?$/, '')}?applicationProductDetailsId=${encodeURIComponent(productId)}&step=2`
      : `${buildRoute.customerVerification(customerId, productId)}&step=2`
  );

  const handleBack = () => navigate(returnTo, { state: { guarantorVerificationChanged: true } });

  const runDocumentAction = async (document, action) => {
    const id = document.customerDocumentProofId ?? document.id;
    const filename = document.originalFileName || document.fileName || displayDocumentName(document, proofs, categories);
    const loader = () => downloadCustomerDocumentProof(id);
    setBusyDocumentId(`${id}:${action}`);
    setMessage('');
    try {
      await (action === 'view' ? openDocument(loader, filename) : downloadDocument(loader, filename));
    } catch (error) {
      setMessage(await readApiError(error, `Unable to ${action} this document.`));
    } finally {
      setBusyDocumentId(null);
    }
  };

  const handleVerify = async (document, nextVerified = !Boolean(document?.isVerified)) => {
    const id = document.customerDocumentProofId ?? document.id;
    const backOfficeId = Number(getBackOfficeAuth()?.backOfficeId ?? getBackOfficeAuth()?.id);
    const documentCustomerId = firstValue(document, 'agentCustomerId', 'AgentCustomerId');
    const documentProductId = firstValue(document, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'ApplicationProductDetailsID');
    const documentGuarantorId = firstValue(document, 'guarantorId', 'GuarantorId', 'GuarantorID');
    const documentSequence = Object.prototype.hasOwnProperty.call(document || {}, 'applicantSequence')
      ? document.applicantSequence
      : document?.ApplicantSequence;
    if (!canVerify
      || !Number.isInteger(backOfficeId)
      || backOfficeId <= 0
      || !id
      || !state.guarantor?.guarantorId
      || state.guarantor.isActive !== true
      || !Number.isInteger(Number(documentCustomerId))
      || Number(documentCustomerId) !== Number(customerId)
      || !Number.isInteger(Number(documentProductId))
      || Number(documentProductId) !== productId
      || !Number.isInteger(Number(documentGuarantorId))
      || Number(documentGuarantorId) !== Number(state.guarantor.guarantorId)
      || document.isActive !== true
      || documentSequence !== null) return;
    setBusyDocumentId(`${id}:verify`);
    setMessage('');
    try {
      await verifyCustomerDocumentProof(id, {
        backOfficeId,
        isVerified: nextVerified === true,
        remarks: nextVerified === true ? 'Verified' : '',
      });
      invalidateGuarantorCache({ agentCustomerId: customerId, applicationProductDetailsId: productId, guarantorId: state.guarantor.guarantorId });
      await load();
    } catch (error) {
      setMessage(await readApiError(error, `Unable to ${nextVerified === true ? 'verify' : 'unverify'} this Guarantor document.`));
    } finally {
      setBusyDocumentId(null);
    }
  };

  const guarantor = state.guarantor || {};
  const aadhaar = state.aadhaar || {};
  const customerName = firstValue(customer, 'customerName', 'CustomerName', 'fullName', 'FullName', 'name', 'Name') || 'Name unavailable';
  const customerCode = firstValue(customer, 'customerCode', 'CustomerCode', 'applicantCode', 'ApplicantCode') || 'Code unavailable';
  const aadhaarAddress = firstValue(aadhaar, 'address', 'Address')
    || firstValue(guarantor, 'aadhaarAddress', 'AadhaarAddress');
  const mailingAsCurrent = firstValue(guarantor, 'mailingAsCurrent', 'MailingAsCurrent') === true
    || String(firstValue(guarantor, 'mailingAsCurrent', 'MailingAsCurrent')).toLowerCase() === 'true';
  const currentAddress = mailingAsCurrent
    ? null
    : firstValue(guarantor, 'currentAddress', 'CurrentAddress');
  const aadhaarVerified = firstValue(guarantor, 'aadhaarVerified', 'AadhaarVerified') === true
    || String(firstValue(guarantor, 'aadhaarVerified', 'AadhaarVerified')).toLowerCase() === 'true';
  const verifiedDocumentCount = state.documents.filter((document) => document.isVerified === true).length;
  const profileFields = [
    ['Full Name', firstValue(guarantor, 'fullName', 'FullName')],
    ['Date of Birth', formatDateOfBirth(firstValue(guarantor, 'dateOfBirth', 'DateOfBirth'), 'Not available')],
    ['Gender', formatGuarantorGender(firstValue(guarantor, 'gender', 'Gender', 'genderName', 'GenderName'))],
    ['Relationship', firstValue(guarantor, 'relationshipToApplicant', 'RelationshipToApplicant')],
    ['PAN Number', firstValue(guarantor, 'panCardNo', 'PanCardNo', 'panNumber', 'PanNumber')],
    ['Mobile Number', firstValue(guarantor, 'mobileNumber', 'MobileNumber')],
    ['Email', firstValue(guarantor, 'email', 'Email')],
    ['Masked Aadhaar', firstValue(aadhaar, 'maskedAadhaar', 'MaskedAadhaar') || firstValue(guarantor, 'maskedAadhaar', 'MaskedAadhaar')],
  ];

  if (state.status === 'absent') {
    return <div className="bo-guarantor-page bo-guarantor-page--empty">No active Guarantor exists for this application product.</div>;
  }

  return (
    <div className="bo-guarantor-page">
      <header className="bo-guarantor-page-header">
        <button type="button" className="bo-guarantor-page-back" onClick={handleBack} aria-label="Back to KYC Documents" title="Back to KYC Documents">
          <ArrowLeft size={17} />
        </button>
        <h1>Guarantor Details</h1>
        <span className="bo-guarantor-page-separator" aria-hidden="true" />
        <div className="bo-guarantor-page-customer">
          <strong>{customerName}</strong>
          <span>{customerCode}</span>
        </div>
        <div className="bo-guarantor-page-document-count" aria-live="polite">
          {state.status === 'loading'
            ? 'Loading verification count…'
            : state.status === 'error'
              ? 'Verification unavailable'
            : `${verifiedDocumentCount} of ${state.documents.length} Verified`}
        </div>
      </header>

      {state.status === 'loading' && <div className="bo-guarantor-page-state" role="status"><RefreshCw size={16} className="bo-guarantor-entry-spin" /> Loading Guarantor details…</div>}
      {state.error && <div className="bo-guarantor-page-alert" role="alert">{state.error}</div>}
      {message && <div className="bo-guarantor-page-alert" role="alert">{message}</div>}

      {state.guarantor && (
        <div className="bo-guarantor-card">
          <section className="bo-guarantor-section bo-guarantor-personal">
            <div className="bo-guarantor-section-heading"><h2>Personal Information</h2><span className={`bo-guarantor-aadhaar-status ${aadhaarVerified ? 'is-verified' : ''}`}>{aadhaarVerified ? 'Aadhaar Verified' : 'Aadhaar Pending'}</span></div>
            <div className="bo-guarantor-personal-layout">
              <div className="bo-guarantor-photo">
                {profileUrl ? <img src={profileUrl} alt="Guarantor profile" /> : <ImageIcon size={28} aria-hidden="true" />}
                {profileState === 'loading' && <span>Loading photo…</span>}
                {profileState === 'error' && <span>Profile photo unavailable</span>}
              </div>
              <div className="bo-guarantor-fields-grid">
                {profileFields.map(([label, value]) => (
                  <div className="bo-guarantor-field" key={label}>
                    <span>{label}</span>
                    <strong>{value || 'Not available'}</strong>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="bo-guarantor-section">
            <div className="bo-guarantor-section-heading"><h2>Address Details</h2></div>
            <div className="bo-guarantor-address-grid">
              <div><h3>Aadhaar Address</h3><p>{formatAddress(aadhaarAddress)}</p></div>
              <div><h3>Current / Mailing Address</h3><p>{mailingAsCurrent ? 'Same as Aadhaar Address' : formatAddress(currentAddress)}</p></div>
            </div>
          </section>

          <section className="bo-guarantor-section">
            <div className="bo-guarantor-section-heading"><h2>Guarantor Documents</h2><span>{verifiedDocumentCount} of {state.documents.length} Verified</span></div>
            {state.documents.length === 0 ? <p className="bo-guarantor-muted">No Guarantor documents uploaded.</p> : (
              <div className="bo-cv-doc-table-wrapper">
                <table className="bo-cv-doc-table bo-guarantor-document-table">
                  <thead>
                    <tr>
                      <th style={{ width: '40px', textAlign: 'center' }}>S.No.</th>
                      <th>Document</th>
                      <th style={{ width: '115px', textAlign: 'center' }}>Verified</th>
                       <th style={{ width: '120px', textAlign: 'center' }}>Status</th>
                       <th style={{ width: '140px', textAlign: 'center' }}>Actions</th>
                    </tr>
                  </thead>
                  <tbody>{state.documents.map((document, index) => {
                    const id = document.customerDocumentProofId ?? document.id;
                    const isBusy = busyDocumentId?.startsWith(`${id}:`);
                    const isVerified = document.isVerified === true;
                    const isVerificationBusy = busyDocumentId === `${id}:verify`;
                    const checkboxDisabled = readOnly || !canVerify || isVerificationBusy;
                    const documentName = displayProofName(document, proofs) !== 'Proof unavailable'
                      ? displayProofName(document, proofs)
                      : displayDocumentName(document, proofs, categories);
                    return <tr key={id} className="bo-cv-doc-tr">
                      <td className="bo-cv-doc-td-num"><span className="bo-cv-doc-num-badge">{String(index + 1).padStart(2, '0')}</span></td>
                      <td className="bo-cv-doc-td-type">
                        <div className="bo-cv-doc-type-cell">
                          <div className="bo-cv-doc-type-icon"><FileText size={15} /></div>
                          <span className="bo-cv-doc-type-name">{documentName}</span>
                        </div>
                      </td>
                      <td className="bo-cv-doc-td-verify" style={{ textAlign: 'center' }}>
                        <label
                          className={`bo-cv-doc-verify-checkbox-label ${checkboxDisabled ? 'is-disabled' : ''} ${isVerified ? 'is-checked' : ''}`}
                          title={checkboxDisabled
                            ? 'Verification is unavailable'
                            : isVerified
                              ? 'Click to unverify document'
                              : 'Click to mark document as verified'}
                        >
                          <input
                            type="checkbox"
                            className="bo-cv-doc-verify-checkbox"
                            checked={isVerified}
                            disabled={checkboxDisabled}
                            onChange={(event) => handleVerify(document, event.target.checked)}
                          />
                          <span className={`bo-cv-doc-verify-checkbox-text ${isVerified ? 'is-verified' : ''}`}>
                            {isVerified ? 'Verified' : ''}
                          </span>
                        </label>
                      </td>
                      <td className="bo-cv-doc-td-status" style={{ textAlign: 'center' }}>
                        <span className={`bo-cv-status-badge ${isVerified ? 'is-verified' : 'is-missing'}`}>
                          <span className="bo-cv-badge-dot" />
                          {isVerified ? 'Verified' : 'Not Verified'}
                        </span>
                      </td>
                      <td className="bo-cv-doc-td-actions" style={{ textAlign: 'center' }}>
                        <div className="bo-cv-doc-actions-group">
                          <button type="button" className="bo-cv-doc-action-btn bo-cv-doc-action-btn--view" title="View document" aria-label="View document" disabled={isBusy} onClick={() => runDocumentAction(document, 'view')}><Eye size={14} /></button>
                          <button type="button" className="bo-cv-doc-action-btn bo-cv-doc-action-btn--download" title="Download document" aria-label="Download document" disabled={isBusy} onClick={() => runDocumentAction(document, 'download')}><Download size={14} /></button>
                        </div>
                      </td>
                    </tr>;
                  })}</tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
