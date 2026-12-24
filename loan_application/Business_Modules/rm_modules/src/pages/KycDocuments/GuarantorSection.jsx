import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
} from 'lucide-react';
import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import Button from '../../components/Button/Button';
import { parseApiErrorBody } from '../../utils/formatUserFacingError';
import './GuarantorSection.css';

const API_BASE = API_BASE_URL;

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.value)) return payload.value;
  if (Array.isArray(payload?.items)) return payload.items;
  return [];
}

async function readErrorMessage(res, fallback) {
  try {
    const text = await res.text();
    if (!text) return fallback;
    try {
      const json = JSON.parse(text);
      return (
        json?.message ||
        json?.Message ||
        json?.title ||
        json?.error ||
        parseApiErrorBody(text) ||
        fallback
      );
    } catch {
      return parseApiErrorBody(text) || text || fallback;
    }
  } catch {
    return fallback;
  }
}

export default function GuarantorSection({
  applicationProductDetailsId,
  agentCustomerId,
  canEditApplication = true,
  canReplaceDocuments = true,
  documentTypeOptions = [],
  readOnly = false,
}) {
  const appProdId = Number(applicationProductDetailsId) || 0;
  const custId = Number(agentCustomerId) || 0;

  const [loading, setLoading] = useState(false);
  const [guarantor, setGuarantor] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [banner, setBanner] = useState(null);

  // Basic entered fields
  const [detailsForm, setDetailsForm] = useState({
    panCardNo: '',
    mobileNumber: '',
    email: '',
    relationshipToApplicant: '',
  });
  const [savingDetails, setSavingDetails] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Aadhaar OTP state
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpBusy, setOtpBusy] = useState(false);

  // Current / Mailing address state
  const [mailingAsCurrent, setMailingAsCurrent] = useState(true);
  const [mailingForm, setMailingForm] = useState({
    addressLine1: '',
    addressLine2: '',
    landmark: '',
    pincode: '',
    city: '',
    state: '',
  });
  const [savingAddress, setSavingAddress] = useState(false);

  // Documents state
  const [docs, setDocs] = useState([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [proofOptions, setProofOptions] = useState([]);
  const [selectedDocTypeId, setSelectedDocTypeId] = useState('');
  const [selectedProofId, setSelectedProofId] = useState('');
  const [selectedFile, setSelectedFile] = useState(null);
  const [docBusy, setDocBusy] = useState(false);
  const fileInputRef = useRef(null);
  const replaceInputRef = useRef(null);
  const [replacingDocId, setReplacingDocId] = useState(null);

  const allowDetailsEdit = !readOnly && canEditApplication;
  const allowDocEdit = !readOnly && canReplaceDocuments;

  const syncFromDto = useCallback((dto) => {
    setGuarantor(dto);
    if (!dto) return;
    setShowForm(true);
    setDetailsForm({
      panCardNo: dto.panCardNo || '',
      mobileNumber: dto.mobileNumber || '',
      email: dto.email || '',
      relationshipToApplicant: dto.relationshipToApplicant || '',
    });
    const sameAsAadhaar = dto.mailingAsCurrent !== false;
    setMailingAsCurrent(sameAsAadhaar);
    const cur = dto.currentAddress || {};
    if (!sameAsAadhaar && cur) {
      setMailingForm({
        addressLine1: cur.addressLine1 || '',
        addressLine2: cur.addressLine2 || '',
        landmark: cur.landmark || '',
        pincode: cur.pincode || '',
        city: cur.city || '',
        state: cur.state || '',
      });
    } else {
      setMailingForm({
        addressLine1: '',
        addressLine2: '',
        landmark: '',
        pincode: '',
        city: '',
        state: '',
      });
    }
  }, []);

  const loadDocuments = useCallback(async (guarantorId) => {
    if (!guarantorId) {
      setDocs([]);
      return;
    }
    setDocsLoading(true);
    try {
      const res = await apiFetch(
        `${API_BASE}/customerdocumentproof?guarantorId=${encodeURIComponent(guarantorId)}`
      );
      if (res.ok) {
        const json = await res.json();
        setDocs(extractList(json));
      } else if (res.status === 404) {
        setDocs([]);
      }
    } catch {
      setDocs([]);
    } finally {
      setDocsLoading(false);
    }
  }, []);

  const loadGuarantor = useCallback(async () => {
    if (!appProdId) return;
    setLoading(true);
    try {
      const res = await apiFetch(
        `${API_BASE}/ApplicationGuarantor/by-application/${encodeURIComponent(appProdId)}`
      );
      if (res.status === 404) {
        setGuarantor(null);
        setShowForm(false);
        setDocs([]);
        return;
      }
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to load guarantor details.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      const dto = await res.json();
      syncFromDto(dto);
      if (dto?.guarantorId) {
        loadDocuments(dto.guarantorId);
      }
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to load guarantor details.' });
    } finally {
      setLoading(false);
    }
  }, [appProdId, syncFromDto, loadDocuments]);

  const reloadGuarantorById = useCallback(
    async (guarantorId) => {
      if (!guarantorId) return;
      const res = await apiFetch(
        `${API_BASE}/ApplicationGuarantor/${encodeURIComponent(guarantorId)}`
      );
      if (res.ok) {
        const dto = await res.json();
        syncFromDto(dto);
      }
    },
    [syncFromDto]
  );

  useEffect(() => {
    loadGuarantor();
  }, [loadGuarantor]);

  // Load ProofMaster options once when guarantor form is open
  useEffect(() => {
    if (!showForm || proofOptions.length > 0) return;
    let active = true;
    (async () => {
      try {
        const res = await apiFetch(`${API_BASE}/ProofMaster`);
        if (res.ok && active) {
          const json = await res.json();
          const list = extractList(json).filter((p) => p?.isActive !== false);
          setProofOptions(list);
        }
      } catch {
        // optional
      }
    })();
    return () => {
      active = false;
    };
  }, [showForm, proofOptions.length]);

  const handleSaveDetails = async () => {
    if (!allowDetailsEdit || !appProdId) return;
    setBanner(null);
    setSavingDetails(true);
    try {
      const baseBody = {
        panCardNo: detailsForm.panCardNo.trim().toUpperCase() || null,
        mobileNumber: detailsForm.mobileNumber.trim() || null,
        email: detailsForm.email.trim() || null,
        relationshipToApplicant: detailsForm.relationshipToApplicant.trim() || null,
      };
      const isUpdate = Boolean(guarantor?.guarantorId);
      const url = isUpdate
        ? `${API_BASE}/ApplicationGuarantor/${encodeURIComponent(guarantor.guarantorId)}`
        : `${API_BASE}/ApplicationGuarantor`;
      const body = isUpdate
        ? baseBody
        : { applicationProductDetailsId: appProdId, ...baseBody };

      const res = await apiFetch(url, {
        method: isUpdate ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to save guarantor details.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      const dto = await res.json();
      syncFromDto(dto);
      setBanner({
        type: 'success',
        text: isUpdate ? 'Guarantor details updated.' : 'Guarantor created. You can now verify Aadhaar via OTP.',
      });
      if (dto?.guarantorId) {
        loadDocuments(dto.guarantorId);
      }
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to save guarantor details.' });
    } finally {
      setSavingDetails(false);
    }
  };

  const handleDeleteGuarantor = async () => {
    if (!allowDetailsEdit || !guarantor?.guarantorId) return;
    if (!window.confirm('Remove this optional guarantor from the application?')) return;
    setBanner(null);
    setDeleting(true);
    try {
      const res = await apiFetch(
        `${API_BASE}/ApplicationGuarantor/${encodeURIComponent(guarantor.guarantorId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok && res.status !== 204) {
        const msg = await readErrorMessage(res, 'Failed to remove guarantor.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      setGuarantor(null);
      setShowForm(false);
      setDocs([]);
      setAadhaarNumber('');
      setOtp('');
      setOtpSent(false);
      setDetailsForm({ panCardNo: '', mobileNumber: '', email: '', relationshipToApplicant: '' });
      setBanner(null);
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to remove guarantor.' });
    } finally {
      setDeleting(false);
    }
  };

  const handleSendOtp = async () => {
    if (!allowDetailsEdit || !guarantor?.guarantorId) return;
    const cleanAadhaar = aadhaarNumber.replace(/\D/g, '');
    if (cleanAadhaar.length !== 12) {
      setBanner({ type: 'error', text: 'Please enter a valid 12-digit Aadhaar number.' });
      return;
    }
    setBanner(null);
    setOtpBusy(true);
    try {
      const res = await apiFetch(`${API_BASE}/AadhaarKyc/initiate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guarantorId: guarantor.guarantorId,
          aadhaarNumber: cleanAadhaar,
        }),
      });
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to initiate Aadhaar OTP.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      setOtpSent(true);
      setBanner({ type: 'success', text: 'Aadhaar OTP sent successfully.' });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to initiate Aadhaar OTP.' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleVerifyOtp = async () => {
    if (!allowDetailsEdit || !guarantor?.guarantorId) return;
    const cleanOtp = otp.trim();
    if (!cleanOtp) {
      setBanner({ type: 'error', text: 'Please enter the OTP.' });
      return;
    }
    setBanner(null);
    setOtpBusy(true);
    try {
      const res = await apiFetch(`${API_BASE}/AadhaarKyc/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guarantorId: guarantor.guarantorId,
          otp: cleanOtp,
        }),
      });
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to verify Aadhaar OTP.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      const data = await res.json();
      if (data?.success === false) {
        setBanner({ type: 'error', text: data?.message || 'Aadhaar OTP verification failed.' });
        return;
      }
      await reloadGuarantorById(guarantor.guarantorId);
      setOtp('');
      setOtpSent(false);
      setAadhaarNumber('');
      setBanner({ type: 'success', text: 'Guarantor Aadhaar verified successfully.' });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to verify Aadhaar OTP.' });
    } finally {
      setOtpBusy(false);
    }
  };

  const handleSaveCurrentAddress = async () => {
    if (!allowDetailsEdit || !guarantor?.guarantorId || !guarantor?.aadhaarVerified) return;
    setBanner(null);
    if (!mailingAsCurrent) {
      if (
        !mailingForm.addressLine1.trim() ||
        !mailingForm.city.trim() ||
        !mailingForm.state.trim() ||
        !/^\d{6}$/.test(mailingForm.pincode.trim())
      ) {
        setBanner({
          type: 'error',
          text: 'Address Line 1, City, State, and a valid 6-digit Pincode are required.',
        });
        return;
      }
    }
    setSavingAddress(true);
    try {
      const body = mailingAsCurrent
        ? { mailingAsCurrent: true }
        : {
            mailingAsCurrent: false,
            addressLine1: mailingForm.addressLine1.trim(),
            addressLine2: mailingForm.addressLine2.trim() || null,
            landmark: mailingForm.landmark.trim() || null,
            pincode: mailingForm.pincode.trim(),
            city: mailingForm.city.trim(),
            state: mailingForm.state.trim(),
          };

      const res = await apiFetch(
        `${API_BASE}/ApplicationGuarantor/${encodeURIComponent(guarantor.guarantorId)}/current-address`,
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }
      );
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to save current address.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      const dto = await res.json();
      syncFromDto(dto);
      setBanner({ type: 'success', text: 'Guarantor current address saved.' });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to save current address.' });
    } finally {
      setSavingAddress(false);
    }
  };

  const handleUploadDocument = async () => {
    if (!allowDocEdit || !guarantor?.guarantorId || !custId) return;
    if (!selectedDocTypeId || !selectedProofId || !selectedFile) {
      setBanner({ type: 'error', text: 'Please select Document Type, Proof, and a file to upload.' });
      return;
    }
    setBanner(null);
    setDocBusy(true);
    try {
      const fd = new FormData();
      fd.append('agentCustomerId', String(custId));
      fd.append('guarantorId', String(guarantor.guarantorId));
      fd.append('documentTypeId', String(selectedDocTypeId));
      fd.append('proofId', String(selectedProofId));
      fd.append('file', selectedFile);
      // Intentionally omit applicantSequence for guarantor proofs

      const res = await apiFetch(`${API_BASE}/customerdocumentproof`, {
        method: 'POST',
        body: fd,
      });
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to upload guarantor document.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      await loadDocuments(guarantor.guarantorId);
      setBanner({ type: 'success', text: 'Guarantor document uploaded.' });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to upload guarantor document.' });
    } finally {
      setDocBusy(false);
    }
  };

  const handleReplaceDocument = async (file) => {
    if (!allowDocEdit || !replacingDocId || !file) return;
    setBanner(null);
    setDocBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiFetch(
        `${API_BASE}/customerdocumentproof/${encodeURIComponent(replacingDocId)}`,
        { method: 'PUT', body: fd }
      );
      if (!res.ok) {
        const msg = await readErrorMessage(res, 'Failed to replace guarantor document.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      await loadDocuments(guarantor.guarantorId);
      setBanner({ type: 'success', text: 'Guarantor document replaced.' });
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to replace guarantor document.' });
    } finally {
      setReplacingDocId(null);
      if (replaceInputRef.current) replaceInputRef.current.value = '';
      setDocBusy(false);
    }
  };

  const handleDownloadDocument = async (doc) => {
    const id = doc.customerDocumentProofId ?? doc.id;
    if (!id) return;
    try {
      const res = await apiFetch(`${API_BASE}/customerdocumentproof/${encodeURIComponent(id)}/download`);
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      // ignore
    }
  };

  const handleDeleteDocument = async (doc) => {
    if (!allowDocEdit) return;
    const id = doc.customerDocumentProofId ?? doc.id;
    if (!id || !window.confirm('Delete this guarantor document?')) return;
    setBanner(null);
    setDocBusy(true);
    try {
      const res = await apiFetch(`${API_BASE}/customerdocumentproof/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      if (!res.ok && res.status !== 204) {
        const msg = await readErrorMessage(res, 'Failed to delete guarantor document.');
        setBanner({ type: 'error', text: msg });
        return;
      }
      await loadDocuments(guarantor.guarantorId);
    } catch (err) {
      setBanner({ type: 'error', text: err?.message || 'Failed to delete guarantor document.' });
    } finally {
      setDocBusy(false);
    }
  };

  if (!appProdId) return null;
  if (loading && !guarantor && !showForm) return null;

  // Empty state: show "Add Guarantor" button for RM
  if (!showForm && !guarantor) {
    if (!allowDetailsEdit) return null;
    return (
      <div className="rm-guarantor-wrapper">
        <div className="rm-guarantor-add-bar">
          <div className="rm-guarantor-add-info">
            <h4>Guarantor (Optional)</h4>
            <p>You may add at most 1 optional guarantor for this application.</p>
          </div>
          <Button
            type="button"
            variant="outline"
            icon={<UserPlus size={16} />}
            onClick={() => {
              setBanner(null);
              setShowForm(true);
            }}
          >
            Add Guarantor
          </Button>
        </div>
      </div>
    );
  }

  const aadhaarAddr = guarantor?.aadhaarAddress;

  return (
    <div className="rm-guarantor-wrapper">
      <div className="rm-guarantor-card">
        <div className="rm-guarantor-header">
          <div className="rm-guarantor-header-left">
            <h3 className="rm-guarantor-title">Guarantor Details</h3>
            <span className="rm-guarantor-badge rm-guarantor-badge--optional">Optional</span>
            {guarantor?.aadhaarVerified ? (
              <span className="rm-guarantor-badge rm-guarantor-badge--verified">
                <CheckCircle2 size={13} /> Aadhaar Verified
              </span>
            ) : guarantor?.guarantorId ? (
              <span className="rm-guarantor-badge rm-guarantor-badge--pending">
                Aadhaar Pending
              </span>
            ) : null}
          </div>

          {allowDetailsEdit && (
            <div style={{ display: 'flex', gap: '8px' }}>
              {guarantor?.guarantorId ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  icon={<Trash2 size={14} />}
                  disabled={deleting}
                  onClick={handleDeleteGuarantor}
                >
                  {deleting ? 'Removing...' : 'Remove Guarantor'}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setShowForm(false);
                    setBanner(null);
                  }}
                >
                  Cancel
                </Button>
              )}
            </div>
          )}
        </div>

        <div className="rm-guarantor-body">
          {banner && (
            <div className={`rm-guarantor-alert rm-guarantor-alert--${banner.type}`}>
              {banner.type === 'error' ? <AlertCircle size={16} /> : <CheckCircle2 size={16} />}
              <span>{banner.text}</span>
            </div>
          )}

          {/* 1. Basic / Entered Fields */}
          <div className="rm-guarantor-section">
            <div className="rm-guarantor-section-head">
              <h4 className="rm-guarantor-section-title">1. Contact &amp; KYC Information</h4>
            </div>
            <div className="rm-guarantor-grid">
              <div className="rm-guarantor-field">
                <label className="rm-guarantor-label">PAN Number</label>
                <input
                  type="text"
                  className="rm-guarantor-input"
                  placeholder="ABCDE1234F"
                  maxLength={10}
                  value={detailsForm.panCardNo}
                  disabled={!allowDetailsEdit || savingDetails}
                  onChange={(e) =>
                    setDetailsForm((prev) => ({ ...prev, panCardNo: e.target.value.toUpperCase() }))
                  }
                />
              </div>
              <div className="rm-guarantor-field">
                <label className="rm-guarantor-label">Mobile Number</label>
                <input
                  type="tel"
                  className="rm-guarantor-input"
                  placeholder="10-digit mobile number"
                  maxLength={10}
                  value={detailsForm.mobileNumber}
                  disabled={!allowDetailsEdit || savingDetails}
                  onChange={(e) =>
                    setDetailsForm((prev) => ({
                      ...prev,
                      mobileNumber: e.target.value.replace(/\D/g, ''),
                    }))
                  }
                />
              </div>
              <div className="rm-guarantor-field">
                <label className="rm-guarantor-label">Email</label>
                <input
                  type="email"
                  className="rm-guarantor-input"
                  placeholder="guarantor@example.com"
                  value={detailsForm.email}
                  disabled={!allowDetailsEdit || savingDetails}
                  onChange={(e) =>
                    setDetailsForm((prev) => ({ ...prev, email: e.target.value }))
                  }
                />
              </div>
              <div className="rm-guarantor-field">
                <label className="rm-guarantor-label">Relationship to Applicant</label>
                <input
                  type="text"
                  className="rm-guarantor-input"
                  placeholder="e.g. Brother, Spouse, Father"
                  value={detailsForm.relationshipToApplicant}
                  disabled={!allowDetailsEdit || savingDetails}
                  onChange={(e) =>
                    setDetailsForm((prev) => ({
                      ...prev,
                      relationshipToApplicant: e.target.value,
                    }))
                  }
                />
              </div>
            </div>
            {allowDetailsEdit && (
              <div className="rm-guarantor-actions">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={savingDetails}
                  onClick={handleSaveDetails}
                >
                  {savingDetails
                    ? 'Saving...'
                    : guarantor?.guarantorId
                    ? 'Update Guarantor Details'
                    : 'Save Guarantor'}
                </Button>
              </div>
            )}
          </div>

          {/* 2. Aadhaar OTP Verification & Read-Only Aadhaar Profile */}
          {guarantor?.guarantorId && (
            <div className="rm-guarantor-section">
              <div className="rm-guarantor-section-head">
                <h4 className="rm-guarantor-section-title">2. Aadhaar KYC Verification</h4>
              </div>

              {!guarantor.aadhaarVerified && allowDetailsEdit && (
                <div className="rm-guarantor-otp-row" style={{ marginBottom: '14px' }}>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">Aadhaar Number</label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      placeholder="Enter 12-digit Aadhaar number"
                      maxLength={12}
                      value={aadhaarNumber}
                      disabled={otpBusy}
                      onChange={(e) => setAadhaarNumber(e.target.value.replace(/\D/g, ''))}
                    />
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    icon={<ShieldCheck size={15} />}
                    disabled={otpBusy}
                    onClick={handleSendOtp}
                  >
                    {otpBusy && !otpSent ? 'Sending...' : otpSent ? 'Resend OTP' : 'Send OTP'}
                  </Button>

                  {otpSent && (
                    <>
                      <div className="rm-guarantor-field">
                        <label className="rm-guarantor-label">Enter OTP</label>
                        <input
                          type="text"
                          className="rm-guarantor-input"
                          placeholder="6-digit OTP"
                          maxLength={6}
                          value={otp}
                          disabled={otpBusy}
                          onChange={(e) => setOtp(e.target.value.replace(/\D/g, ''))}
                        />
                      </div>
                      <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        disabled={otpBusy}
                        onClick={handleVerifyOtp}
                      >
                        {otpBusy ? 'Verifying...' : 'Verify OTP'}
                      </Button>
                    </>
                  )}
                </div>
              )}

              <div className="rm-guarantor-grid rm-guarantor-grid--3">
                <div className="rm-guarantor-field">
                  <label className="rm-guarantor-label">Full Name (Aadhaar)</label>
                  <input
                    type="text"
                    className="rm-guarantor-input"
                    value={guarantor.fullName || '—'}
                    readOnly
                  />
                </div>
                <div className="rm-guarantor-field">
                  <label className="rm-guarantor-label">Date of Birth (Aadhaar)</label>
                  <input
                    type="text"
                    className="rm-guarantor-input"
                    value={guarantor.dateOfBirth || '—'}
                    readOnly
                  />
                </div>
                <div className="rm-guarantor-field">
                  <label className="rm-guarantor-label">Gender (Aadhaar)</label>
                  <input
                    type="text"
                    className="rm-guarantor-input"
                    value={guarantor.gender || '—'}
                    readOnly
                  />
                </div>
                <div className="rm-guarantor-field">
                  <label className="rm-guarantor-label">Masked Aadhaar</label>
                  <input
                    type="text"
                    className="rm-guarantor-input"
                    value={guarantor.maskedAadhaar || '—'}
                    readOnly
                  />
                </div>
              </div>
            </div>
          )}

          {/* 3. Aadhaar & Current / Mailing Address */}
          {guarantor?.guarantorId && (
            <div className="rm-guarantor-section">
              <div className="rm-guarantor-section-head">
                <h4 className="rm-guarantor-section-title">3. Aadhaar &amp; Current / Mailing Address</h4>
              </div>

              {aadhaarAddr && (
                <div className="rm-guarantor-grid rm-guarantor-grid--3" style={{ marginBottom: '14px' }}>
                  <div className="rm-guarantor-field rm-guarantor-field--full">
                    <label className="rm-guarantor-label">Aadhaar Address (Read-Only)</label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={[
                        aadhaarAddr.addressLine1,
                        aadhaarAddr.addressLine2,
                        aadhaarAddr.landmark,
                        aadhaarAddr.city,
                        aadhaarAddr.state,
                        aadhaarAddr.pincode,
                      ]
                        .filter(Boolean)
                        .join(', ')}
                      readOnly
                    />
                  </div>
                </div>
              )}

              <div className="rm-guarantor-toggle-row">
                <span className="rm-guarantor-label">
                  Mailing / Current address same as Aadhaar?
                  {!guarantor.aadhaarVerified && (
                    <span style={{ fontWeight: 400, color: '#64748b', marginLeft: '6px' }}>
                      (Verify Aadhaar first)
                    </span>
                  )}
                </span>
                <div className="rm-guarantor-toggle-btns">
                  <button
                    type="button"
                    className={`rm-guarantor-toggle-btn ${mailingAsCurrent ? 'is-active' : ''}`}
                    disabled={!allowDetailsEdit || !guarantor.aadhaarVerified || savingAddress}
                    onClick={() => setMailingAsCurrent(true)}
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    className={`rm-guarantor-toggle-btn ${!mailingAsCurrent ? 'is-active' : ''}`}
                    disabled={!allowDetailsEdit || !guarantor.aadhaarVerified || savingAddress}
                    onClick={() => setMailingAsCurrent(false)}
                  >
                    No
                  </button>
                </div>
              </div>

              {!mailingAsCurrent && (
                <div className="rm-guarantor-grid rm-guarantor-grid--3">
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">
                      Address Line 1 <span className="rm-required-star">*</span>
                    </label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={mailingForm.addressLine1}
                      disabled={!allowDetailsEdit || !guarantor.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({ ...prev, addressLine1: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">Address Line 2</label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={mailingForm.addressLine2}
                      disabled={!allowDetailsEdit || !guarantor.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({ ...prev, addressLine2: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">Landmark</label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={mailingForm.landmark}
                      disabled={!allowDetailsEdit || !guarantor.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({ ...prev, landmark: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">
                      City <span className="rm-required-star">*</span>
                    </label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={mailingForm.city}
                      disabled={!allowDetailsEdit || !guarantor.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({ ...prev, city: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">
                      State <span className="rm-required-star">*</span>
                    </label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      value={mailingForm.state}
                      disabled={!allowDetailsEdit || !guarantor.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({ ...prev, state: e.target.value }))
                      }
                    />
                  </div>
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">
                      Pincode <span className="rm-required-star">*</span>
                    </label>
                    <input
                      type="text"
                      className="rm-guarantor-input"
                      maxLength={6}
                      value={mailingForm.pincode}
                      disabled={!allowDetailsEdit || !guarantor.aadhaarVerified || savingAddress}
                      onChange={(e) =>
                        setMailingForm((prev) => ({
                          ...prev,
                          pincode: e.target.value.replace(/\D/g, ''),
                        }))
                      }
                    />
                  </div>
                </div>
              )}

              {allowDetailsEdit && guarantor.aadhaarVerified && (
                <div className="rm-guarantor-actions">
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    disabled={savingAddress}
                    onClick={handleSaveCurrentAddress}
                  >
                    {savingAddress ? 'Saving...' : 'Save Address'}
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* 4. Guarantor Documents */}
          {guarantor?.guarantorId && (
            <div className="rm-guarantor-section">
              <div className="rm-guarantor-section-head">
                <h4 className="rm-guarantor-section-title">4. Guarantor Documents</h4>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  icon={<RefreshCw size={13} />}
                  disabled={docsLoading}
                  onClick={() => loadDocuments(guarantor.guarantorId)}
                >
                  Refresh
                </Button>
              </div>

              {allowDocEdit && (
                <div className="rm-guarantor-doc-upload-bar">
                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">Document Type</label>
                    <select
                      className="rm-guarantor-input"
                      value={selectedDocTypeId}
                      disabled={docBusy}
                      onChange={(e) => {
                        setSelectedDocTypeId(e.target.value);
                        setSelectedProofId('');
                      }}
                    >
                      <option value="">Select Document Type</option>
                      {documentTypeOptions.map((dt) => {
                        const id = dt.documentTypeId ?? dt.id ?? dt.value;
                        const label = dt.documentTypeName ?? dt.name ?? dt.label ?? `Doc #${id}`;
                        return (
                          <option key={id} value={id}>
                            {label}
                          </option>
                        );
                      })}
                    </select>
                  </div>

                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">Proof</label>
                    <select
                      className="rm-guarantor-input"
                      value={selectedProofId}
                      disabled={docBusy || !selectedDocTypeId}
                      onChange={(e) => setSelectedProofId(e.target.value)}
                    >
                      <option value="">
                        {!selectedDocTypeId ? 'Select Document Type first' : 'Select Proof'}
                      </option>
                      {proofOptions
                        .filter((p) => {
                          const pDocTypeId = p.documentTypeId ?? p.DocumentTypeId;
                          return (
                            !selectedDocTypeId ||
                            (pDocTypeId != null && String(pDocTypeId) === String(selectedDocTypeId))
                          );
                        })
                        .map((p) => {
                          const id = p.proofId ?? p.ProofId ?? p.id;
                          const label = p.proofName ?? p.ProofName ?? p.name ?? `Proof #${id}`;
                          return (
                            <option key={id} value={id}>
                              {label}
                            </option>
                          );
                        })}
                    </select>
                  </div>

                  <div className="rm-guarantor-field">
                    <label className="rm-guarantor-label">File (PDF / JPG / PNG)</label>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png"
                      className="rm-guarantor-input"
                      style={{ paddingTop: '6px' }}
                      disabled={docBusy}
                      onChange={(e) => setSelectedFile(e.target.files?.[0] || null)}
                    />
                  </div>

                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    icon={<Upload size={14} />}
                    disabled={docBusy || !selectedFile || !selectedDocTypeId || !selectedProofId}
                    onClick={handleUploadDocument}
                  >
                    {docBusy ? 'Uploading...' : 'Upload'}
                  </Button>
                </div>
              )}

              <input
                ref={replaceInputRef}
                type="file"
                accept=".pdf,.jpg,.jpeg,.png"
                style={{ display: 'none' }}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleReplaceDocument(f);
                }}
              />

              {docsLoading ? (
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#64748b' }}>
                  Loading guarantor documents...
                </p>
              ) : docs.length === 0 ? (
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#64748b' }}>
                  No guarantor documents uploaded yet.
                </p>
              ) : (
                <div className="rm-guarantor-doc-list">
                  {docs.map((doc) => {
                    const id = doc.customerDocumentProofId ?? doc.id;
                    return (
                      <div key={id} className="rm-guarantor-doc-item">
                        <div className="rm-guarantor-doc-meta">
                          <span className="rm-guarantor-doc-name">
                            {doc.documentTypeName || doc.proofName || `Document #${id}`}
                          </span>
                          <span className="rm-guarantor-doc-sub">
                            {doc.proofName ? `${doc.proofName} • ` : ''}
                            {doc.fileName || doc.originalFileName || ''}
                            {doc.isVerified ? ' • Verified' : ''}
                          </span>
                        </div>
                        <div className="rm-guarantor-doc-actions">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            icon={<Download size={13} />}
                            onClick={() => handleDownloadDocument(doc)}
                          >
                            View
                          </Button>
                          {allowDocEdit && (
                            <>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={docBusy}
                                onClick={() => {
                                  setReplacingDocId(id);
                                  replaceInputRef.current?.click();
                                }}
                              >
                                Replace
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                icon={<Trash2 size={13} />}
                                disabled={docBusy}
                                onClick={() => handleDeleteDocument(doc)}
                              >
                                Delete
                              </Button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
