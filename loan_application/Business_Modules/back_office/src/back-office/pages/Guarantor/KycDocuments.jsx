import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import axiosInstance from '../../../../../../Core/src/api/axiosInstance';
import GuarantorCustomerProofModal from './GuarantorCustomerProofModal';
import {
  createGuarantor,
  initiateGuarantorAadhaar,
  updateGuarantor,
  verifyGuarantorAadhaar,
  getGuarantorAadhaarDetails,
} from '../../../../../../Core/src/services/guarantorService';

function rows(payload) {
  if (Array.isArray(payload)) return payload;
  return payload?.data || payload?.value || payload?.items || [];
}
function value(row, ...keys) { return keys.map((key) => row?.[key]).find((item) => item !== undefined && item !== null && item !== '') ?? ''; }
function maskAadhaar(input) { const digits = String(input || '').replace(/\D/g, ''); return digits.length >= 4 ? `XXXX XXXX ${digits.slice(-4)}` : 'Aadhaar verified'; }

const KycDocuments = forwardRef(function KycDocuments({ context, guarantor, onCreated, onSaved, onDirtyChange, readOnly = false }, ref) {
  const [form, setForm] = useState({ panCardNo: '', mobileNumber: '', email: '', relationshipToApplicant: '', verificationId: '' });
  const [relationships, setRelationships] = useState([]);
  const [verificationStatuses, setVerificationStatuses] = useState([]);
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [aadhaarDetails, setAadhaarDetails] = useState(null);
  const [aadhaarVerified, setAadhaarVerified] = useState(false);
  const [otp, setOtp] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [errors, setErrors] = useState({});
  const [proofModalOpen, setProofModalOpen] = useState(false);
  const [localGuarantorId, setLocalGuarantorId] = useState('');
  const actionPromiseRef = useRef(null);
  const initialRef = useRef(JSON.stringify(form));

  useEffect(() => {
    let active = true;
    Promise.all([
      axiosInstance.get('/RelationshipMaster'),
      axiosInstance.get('/VerificationMaster'),
    ]).then(([relationshipResponse, verificationResponse]) => {
      if (!active) return;
      setRelationships(rows(relationshipResponse.data).filter((row) => value(row, 'isActive', 'IsActive') !== false));
      setVerificationStatuses(rows(verificationResponse.data).filter((row) => value(row, 'isActive', 'IsActive') !== false));
    }).catch(() => { if (active) setMessage('Unable to load Guarantor master data.'); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!guarantor) return;
    const resolvedGuarantorId = value(guarantor, 'guarantorId', 'GuarantorId');
    setLocalGuarantorId(resolvedGuarantorId);
    setForm({
      panCardNo: value(guarantor, 'panCardNo', 'PanCardNo'),
      mobileNumber: value(guarantor, 'mobileNumber', 'MobileNumber'),
      email: value(guarantor, 'email', 'Email'),
      relationshipToApplicant: value(guarantor, 'relationshipToApplicant', 'RelationshipToApplicant'),
      verificationId: value(guarantor, 'verificationId', 'VerificationId'),
    });
    initialRef.current = JSON.stringify({
      panCardNo: value(guarantor, 'panCardNo', 'PanCardNo'),
      mobileNumber: value(guarantor, 'mobileNumber', 'MobileNumber'),
      email: value(guarantor, 'email', 'Email'),
      relationshipToApplicant: value(guarantor, 'relationshipToApplicant', 'RelationshipToApplicant'),
      verificationId: value(guarantor, 'verificationId', 'VerificationId'),
    });
    getGuarantorAadhaarDetails(resolvedGuarantorId, context).then((payload) => {
      const details = payload?.data || payload?.value || payload || null;
      setAadhaarDetails(details);
      setAadhaarVerified(Boolean(details));
    }).catch(() => { setAadhaarDetails(null); setAadhaarVerified(false); });
  }, [context?.agentCustomerId, context?.applicationProductDetailsId, context?.guarantorId]);

  const verificationName = useMemo(() => {
    const match = verificationStatuses.find((row) => String(value(row, 'verificationId', 'VerificationId')) === String(form.verificationId));
    return match ? value(match, 'verificationName', 'VerificationName', 'name', 'Name') : '';
  }, [form.verificationId, verificationStatuses]);

  useEffect(() => { onDirtyChange?.(JSON.stringify(form) !== initialRef.current || Boolean(otpSent || aadhaarNumber)); }, [form, otpSent, aadhaarNumber, onDirtyChange]);

  const validateForContinue = async () => {
    const next = {};
    const pan = form.panCardNo.trim().toUpperCase();
    const mobile = form.mobileNumber.trim();
    const email = form.email.trim();
    if (!pan || !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) next.panCardNo = 'Enter a valid 10-character PAN.';
    if (!aadhaarVerified) next.aadhaarNumber = 'Complete Aadhaar OTP verification.';
    if (!/^[6-9]\d{9}$/.test(mobile)) next.mobileNumber = 'Enter a valid 10-digit mobile number.';
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) next.email = 'Enter a valid email address.';
    const relationship = relationships.find((row) => (
      String(value(row, 'relationshipName', 'RelationshipName', 'name', 'Name')).trim().toLowerCase()
      === form.relationshipToApplicant.trim().toLowerCase()
    ));
    if (!relationship || !value(relationship, 'relationshipId', 'RelationshipId')) {
      next.relationshipToApplicant = 'Select a valid relationship.';
    }
    setErrors(next);
    if (Object.keys(next).length) return false;

    if (!value(guarantor, 'guarantorId', 'GuarantorId') && !localGuarantorId) {
      setErrors((current) => ({ ...current, aadhaarNumber: 'Save and verify Aadhaar before continuing.' }));
      return false;
    }
    return true;
  };

  const saveDetails = async ({ fullValidation = true } = {}) => {
    if (readOnly) return guarantor || true;
    if (busy) return false;
    if (otpSent) { setMessage('Complete or cancel the Aadhaar OTP verification before continuing.'); return false; }
    if (fullValidation && !(await validateForContinue())) return false;
    if (!guarantor && !context.applicationProductDetailsId) { setMessage('Application product is required.'); return false; }
    if (JSON.stringify(form) === initialRef.current && guarantor) return guarantor;
    setBusy(true); setMessage('');
    try {
      const payload = {
        ...(guarantor ? {} : { applicationProductDetailsId: context.applicationProductDetailsId }),
        panCardNo: form.panCardNo.trim().toUpperCase() || null,
        verificationId: form.verificationId ? Number(form.verificationId) : null,
        mobileNumber: form.mobileNumber.trim() || null,
        email: form.email.trim() || null,
        relationshipToApplicant: form.relationshipToApplicant.trim() || null,
      };
      const saved = guarantor
        ? await updateGuarantor(guarantor.guarantorId, payload, context)
        : await createGuarantor(payload, context);
      if (!guarantor) {
        setLocalGuarantorId(value(saved, 'guarantorId', 'GuarantorId'));
        onCreated(saved);
      } else onSaved();
      setMessage('Guarantor KYC details saved.');
      return saved || guarantor;
    } catch (error) { setMessage(error?.message || 'Unable to save Guarantor KYC details.'); return false; }
    finally { setBusy(false); }
  };

  const ensureGuarantor = async () => {
    const existingId = value(guarantor, 'guarantorId', 'GuarantorId') || localGuarantorId;
    if (existingId) return guarantor || { guarantorId: existingId };
    if (!actionPromiseRef.current) actionPromiseRef.current = saveDetails({ fullValidation: false });
    try { return await actionPromiseRef.current; }
    finally { actionPromiseRef.current = null; }
  };

  useImperativeHandle(ref, () => ({ saveAndContinue: () => saveDetails({ fullValidation: true }) }), [form, guarantor, context, busy, aadhaarVerified, localGuarantorId, readOnly]);

  const sendOtp = async () => {
    if (readOnly) return;
    if (!/^\d{12}$/.test(aadhaarNumber)) return setMessage('Enter a valid 12-digit Aadhaar number.');
    const ensured = await ensureGuarantor();
    const guarantorId = value(ensured, 'guarantorId', 'GuarantorId') || localGuarantorId;
    if (!guarantorId) return;
    setBusy(true); setMessage('');
    try { await initiateGuarantorAadhaar(guarantorId, aadhaarNumber, { ...context, guarantorId }); setAadhaarVerified(false); setOtpSent(true); setMessage('Aadhaar OTP sent.'); }
    catch (error) { setMessage(error?.message || 'Unable to initiate Aadhaar OTP.'); }
    finally { setBusy(false); }
  };

  const verifyOtp = async () => {
    if (readOnly) return;
    const guarantorId = value(guarantor, 'guarantorId', 'GuarantorId') || localGuarantorId;
    if (!guarantorId || !/^\d{6}$/.test(otp) || !otpSent) return setMessage('Enter the 6-digit OTP sent to the Aadhaar holder.');
    setBusy(true); setMessage('');
    try { await verifyGuarantorAadhaar(guarantorId, otp, { ...context, guarantorId }); setOtpSent(false); setOtp(''); setAadhaarVerified(true); setMessage('Aadhaar verified successfully.'); onSaved(); }
    catch (error) { setMessage(error?.message || 'Unable to verify Aadhaar OTP.'); }
    finally { setBusy(false); }
  };

  return <div>
    <div className="bo-guarantor-wizard__section-head"><h2>KYC Documents</h2></div>
    {message && <div className="bo-guarantor-wizard__banner" role="alert">{message}</div>}
    <form onSubmit={(event) => { event.preventDefault(); saveDetails(); }}>
      <div className="bo-guarantor-wizard__grid bo-guarantor-wizard__grid--kyc">
        <div className="bo-guarantor-wizard__field"><label>PAN Card Number <span className="bo-guarantor-wizard__required">*</span></label><input value={form.panCardNo} maxLength={10} disabled={readOnly || busy} onChange={(event) => { setForm({ ...form, panCardNo: event.target.value.toUpperCase() }); setErrors((current) => ({ ...current, panCardNo: '' })); }} />{errors.panCardNo && <span className="bo-guarantor-wizard__field-error">{errors.panCardNo}</span>}</div>
        <div className="bo-guarantor-wizard__field"><label>Aadhaar Number <span className="bo-guarantor-wizard__required">*</span></label><div className="bo-guarantor-wizard__input-group bo-guarantor-wizard__aadhaar-group">{aadhaarVerified ? <div className="bo-guarantor-wizard__aadhaar-status"><span>{maskAadhaar(aadhaarNumber || value(aadhaarDetails, 'aadhaarNumber', 'AadhaarNumber', 'maskedAadhaarNumber', 'MaskedAadhaarNumber'))}</span><strong>Verified</strong></div> : otpSent ? <><input aria-label="Aadhaar OTP" inputMode="numeric" maxLength={6} value={otp} disabled={readOnly || busy} onChange={(event) => setOtp(event.target.value)} /><button type="button" disabled={readOnly || busy} className="bo-guarantor-wizard__button bo-guarantor-wizard__button--primary" onClick={verifyOtp}>Verify</button><button type="button" disabled={readOnly || busy} className="bo-guarantor-wizard__button bo-guarantor-wizard__button--outline" onClick={sendOtp}>Resend OTP</button></> : <><input inputMode="numeric" maxLength={12} value={aadhaarNumber} disabled={readOnly || busy} onChange={(event) => { setAadhaarNumber(event.target.value); setErrors((current) => ({ ...current, aadhaarNumber: '' })); }} /><button type="button" disabled={readOnly || busy} className="bo-guarantor-wizard__button bo-guarantor-wizard__button--outline" onClick={sendOtp}>Send OTP</button></>}</div>{errors.aadhaarNumber && <span className="bo-guarantor-wizard__field-error">{errors.aadhaarNumber}</span>}</div>
        <div className="bo-guarantor-wizard__field"><label>Mobile Number <span className="bo-guarantor-wizard__required">*</span></label><input inputMode="numeric" value={form.mobileNumber} disabled={readOnly || busy} onChange={(event) => { setForm({ ...form, mobileNumber: event.target.value }); setErrors((current) => ({ ...current, mobileNumber: '' })); }} />{errors.mobileNumber && <span className="bo-guarantor-wizard__field-error">{errors.mobileNumber}</span>}</div>
        <div className="bo-guarantor-wizard__field"><label>Email</label><input type="email" value={form.email} disabled={readOnly || busy} onChange={(event) => { setForm({ ...form, email: event.target.value }); setErrors((current) => ({ ...current, email: '' })); }} />{errors.email && <span className="bo-guarantor-wizard__field-error">{errors.email}</span>}</div>
        <div className="bo-guarantor-wizard__field"><label>Relationship <span className="bo-guarantor-wizard__required">*</span></label><select value={form.relationshipToApplicant} disabled={readOnly || busy} onChange={(event) => { setForm({ ...form, relationshipToApplicant: event.target.value }); setErrors((current) => ({ ...current, relationshipToApplicant: '' })); }}><option value="">Select</option>{relationships.map((row) => { const name = value(row, 'relationshipName', 'RelationshipName', 'name', 'Name'); return <option key={name} value={name}>{name}</option>; })}</select>{errors.relationshipToApplicant && <span className="bo-guarantor-wizard__field-error">{errors.relationshipToApplicant}</span>}</div>
        <div className="bo-guarantor-wizard__field bo-guarantor-wizard__document-field"><label>Customer Documents <span className="bo-guarantor-wizard__required">*</span></label><button type="button" className="bo-guarantor-wizard__button bo-guarantor-wizard__document-button" disabled={busy || (!guarantor && !localGuarantorId)} onClick={async () => { if (readOnly) { if (value(guarantor, 'guarantorId', 'GuarantorId') || localGuarantorId) setProofModalOpen(true); return; } const ensured = await ensureGuarantor(); if (value(ensured, 'guarantorId', 'GuarantorId') || localGuarantorId) setProofModalOpen(true); }}>Customer Documents</button>{errors.documents && <span className="bo-guarantor-wizard__field-error">{errors.documents}</span>}</div>
      </div>
    </form>
    <GuarantorCustomerProofModal
      show={proofModalOpen}
      onClose={() => setProofModalOpen(false)}
      context={{ ...context, guarantorId: value(guarantor, 'guarantorId', 'GuarantorId') || localGuarantorId }}
      guarantorName={value(guarantor, 'fullName', 'FullName', 'guarantorName', 'GuarantorName', 'name', 'Name')}
      readOnly={readOnly}
      onChanged={() => onSaved?.()}
    />
  </div>;
});

export default KycDocuments;




