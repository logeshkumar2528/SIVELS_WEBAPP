import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { getGuarantorAddressPrefill, updateGuarantorAddress } from '../../../../../../Core/src/services/guarantorService';

const empty = { mailingAsCurrent: false, addressLine1: '', addressLine2: '', landmark: '', pincode: '', city: '', state: '' };
const val = (row, ...keys) => keys.map((key) => row?.[key]).find((value) => value !== undefined && value !== null && value !== '') ?? '';
function errorMessage(error) { return error?.response?.data?.message || error?.response?.data?.Message || error?.message || ''; }
function isExpectedMissingAddress(error) {
  if (Number(error?.response?.status) !== 404) return false;
  const message = errorMessage(error).toLowerCase();
  return /address|prefill/.test(message) && /(not found|does not exist|no .*record|not available|not saved)/.test(message);
}
function addressText(address) {
  return [val(address, 'addressLine1', 'AddressLine1'), val(address, 'landmark', 'Landmark'), val(address, 'city', 'City'), val(address, 'state', 'State'), val(address, 'pincode', 'Pincode', 'pinCode', 'PinCode')].filter(Boolean).join(', ');
}

const AddressDetails = forwardRef(function AddressDetails({ context, guarantor, onSaved, onDirtyChange, readOnly = false }, ref) {
  const [form, setForm] = useState(empty); const [aadhaarAddress, setAadhaarAddress] = useState(''); const [aadhaarVerified, setAadhaarVerified] = useState(false); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false); const initialRef = useRef(JSON.stringify(empty)); const hydratedKeyRef = useRef(''); const editedFieldsRef = useRef(new Set());
  useEffect(() => {
    let active = true;
    const guarantorId = val(guarantor, 'guarantorId', 'GuarantorId');
    const identityKey = [context?.agentCustomerId, context?.applicationProductDetailsId, guarantorId].join(':');
    if (!guarantorId || hydratedKeyRef.current === identityKey) return undefined;
    getGuarantorAddressPrefill(guarantorId, context).then((payload) => {
      if (!active) return;
      const data = payload?.data || payload?.value || payload || {};
      const current = data.currentAddress || data.CurrentAddress || {};
      const aadhaar = data.aadhaarAddress || data.AadhaarAddress || data.address || data.Address || data;
      const next = { mailingAsCurrent: val(current, 'mailingAsCurrent', 'MailingAsCurrent') === true || String(val(current, 'mailingAsCurrent', 'MailingAsCurrent')).toLowerCase() === 'true', addressLine1: val(current, 'addressLine1', 'AddressLine1'), addressLine2: val(current, 'addressLine2', 'AddressLine2'), landmark: val(current, 'landmark', 'Landmark'), pincode: val(current, 'pincode', 'Pincode', 'pinCode', 'PinCode'), city: val(current, 'city', 'City'), state: val(current, 'state', 'State') };
      setAadhaarAddress(addressText(aadhaar));
      setAadhaarVerified(val(data, 'aadhaarVerified', 'AadhaarVerified') === true || val(guarantor, 'aadhaarVerified', 'AadhaarVerified') === true || val(guarantor, 'isAadhaarVerified', 'IsAadhaarVerified') === true);
      setForm((old) => Object.keys(next).reduce((merged, key) => { if (!editedFieldsRef.current.has(key) && !merged[key]) merged[key] = next[key]; return merged; }, { ...old }));
      initialRef.current = JSON.stringify(next);
      hydratedKeyRef.current = identityKey;
    }).catch((error) => { if (!active) return; if (!isExpectedMissingAddress(error)) setMessage(errorMessage(error) || 'Unable to load Guarantor address.'); else hydratedKeyRef.current = identityKey; });
    return () => { active = false; };
  }, [context?.agentCustomerId, context?.applicationProductDetailsId, guarantor]);
  useEffect(() => { onDirtyChange?.(JSON.stringify(form) !== initialRef.current); }, [form, onDirtyChange]);
  const set = (key, event) => { editedFieldsRef.current.add(key); setForm((old) => ({ ...old, [key]: event.target.value })); };
  const save = async (event) => { event?.preventDefault?.(); if (readOnly) return true; if (!aadhaarVerified) { setMessage('Aadhaar must be verified before saving address details.'); return false; } if (!form.mailingAsCurrent && (!form.addressLine1 || !form.city || !form.state || !form.pincode)) { setMessage('Address, city, state and pincode are required when the current address differs.'); return false; } if (JSON.stringify(form) === initialRef.current) return true; setBusy(true); setMessage(''); try { await updateGuarantorAddress(guarantor.guarantorId, form, context); initialRef.current = JSON.stringify(form); editedFieldsRef.current.clear(); setMessage('Address details saved.'); onSaved?.(); return true; } catch (error) { setMessage(error?.message || 'Unable to save address details.'); return false; } finally { setBusy(false); } };
  useImperativeHandle(ref, () => ({ saveAndContinue: save }), [form, guarantor, context, aadhaarVerified, readOnly]);
  return <form onSubmit={save}><div className="bo-guarantor-wizard__section-head"><h2>Address Details</h2></div>{message && <div className="bo-guarantor-wizard__banner" role="alert">{message}</div>}<div className="bo-guarantor-wizard__address-card"><div className="bo-guarantor-wizard__address-card-head"><div><h3>Aadhaar Address</h3><span>Read-only address from verified Aadhaar</span></div></div><div className="bo-guarantor-wizard__address-card-body"><div className="bo-guarantor-wizard__readonly-address" aria-readonly="true">{aadhaarAddress || 'Not available'}</div></div></div><div className="bo-guarantor-wizard__same-address-row"><label><input type="checkbox" checked={form.mailingAsCurrent} disabled={readOnly || busy} onChange={(event) => { editedFieldsRef.current.add('mailingAsCurrent'); setForm((old) => ({ ...old, mailingAsCurrent: event.target.checked })); }} /><span>Mailing address is the same as Aadhaar address</span></label></div>{!form.mailingAsCurrent && <div className="bo-guarantor-wizard__grid"><div className="bo-guarantor-wizard__field"><label>Address Line 1 *</label><input value={form.addressLine1} disabled={readOnly || busy} onChange={(event) => set('addressLine1', event)} /></div><div className="bo-guarantor-wizard__field"><label>Address Line 2</label><input value={form.addressLine2} disabled={readOnly || busy} onChange={(event) => set('addressLine2', event)} /></div><div className="bo-guarantor-wizard__field"><label>Landmark</label><input value={form.landmark} disabled={readOnly || busy} onChange={(event) => set('landmark', event)} /></div><div className="bo-guarantor-wizard__field"><label>Pincode *</label><input value={form.pincode} disabled={readOnly || busy} onChange={(event) => set('pincode', event)} /></div><div className="bo-guarantor-wizard__field"><label>City *</label><input value={form.city} disabled={readOnly || busy} onChange={(event) => set('city', event)} /></div><div className="bo-guarantor-wizard__field"><label>State *</label><input value={form.state} disabled={readOnly || busy} onChange={(event) => set('state', event)} /></div></div>}</form>;
});

export default AddressDetails;
