import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import axiosInstance from '../../../../../../Core/src/api/axiosInstance';
import { getGuarantorAadhaarPrefill, getGuarantorPersonalInformation, updateGuarantorPersonalInformation } from '../../../../../../Core/src/services/guarantorService';

const empty = { relationshipId: '', titleId: '', firstName: '', middleName: '', lastName: '', fatherSpouseName: '', mothersMaidenName: '', dateOfBirth: '', religionId: '', casteId: '', genderId: '', maritalStatusId: '', mobileNumber: '', emailId: '' };
const val = (row, ...keys) => keys.map((key) => row?.[key]).find((value) => value !== undefined && value !== null && value !== '') ?? '';
const list = (payload) => {
  if (Array.isArray(payload)) return payload;
  const data = payload?.data ?? payload?.value ?? payload?.items ?? [];
  return Array.isArray(data) ? data : [];
};
const record = (payload) => payload?.data?.data || payload?.data?.value || payload?.data || payload?.value || payload || {};
function errorMessage(error) { return error?.response?.data?.message || error?.response?.data?.Message || error?.message || ''; }
function isExpectedMissingPersonalInformation(error) {
  if (Number(error?.response?.status) !== 404) return false;
  const message = errorMessage(error).toLowerCase();
  return /personal.?information/.test(message) && /(not found|does not exist|no .*record|not available|not saved)/.test(message);
}
function dateInputValue(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) return raw.slice(0, 10);
  const dmy = raw.match(/^(\d{2})[/-](\d{2})[/-](\d{4})$/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}`;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw.slice(0, 10) : parsed.toISOString().slice(0, 10);
}
function resolveMasterId(values, rawId, rawName, idKeys, nameKeys) {
  const id = String(rawId || '').trim();
  const name = String(rawName || '').trim().toLowerCase();
  const byId = id && values.find((row) => String(val(row, ...idKeys)) === id);
  if (byId) return val(byId, ...idKeys);
  const byName = name && values.find((row) => String(val(row, ...nameKeys)).trim().toLowerCase() === name);
  return byName ? val(byName, ...idKeys) : '';
}

const PersonalInformation = forwardRef(function PersonalInformation({ context, guarantor, onSaved, onDirtyChange, readOnly = false }, ref) {
  const [form, setForm] = useState(empty); const [masters, setMasters] = useState({ relationship: [], title: [], gender: [], marital: [], religion: [], caste: [] }); const [mastersReady, setMastersReady] = useState(false); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  const initialRef = useRef(JSON.stringify(empty));
  const hydratedKeyRef = useRef('');
  const editedFieldsRef = useRef(new Set());

  useEffect(() => { let active = true; const paths = ['/RelationshipMaster', '/TitleMaster', '/gender', '/marital-status', '/masters/ReligionMaster', '/masters/CasteMaster']; const keys = ['relationship', 'title', 'gender', 'marital', 'religion', 'caste']; Promise.allSettled(paths.map((path) => axiosInstance.get(path))).then((results) => { if (!active) return; const next = {}; const failures = []; results.forEach((result, index) => { if (result.status === 'fulfilled') next[keys[index]] = list(result.value.data); else failures.push(errorMessage(result.reason)); }); setMasters((current) => ({ ...current, ...next })); setMastersReady(true); if (failures.length) setMessage(failures.find(Boolean) || 'Unable to load Guarantor personal-information masters.'); }); return () => { active = false; }; }, []);

  useEffect(() => {
    let active = true;
    const guarantorId = val(guarantor, 'guarantorId', 'GuarantorId');
    const identityKey = [context?.agentCustomerId, context?.applicationProductDetailsId, guarantorId].join(':');
    if (!guarantorId || !mastersReady || hydratedKeyRef.current === identityKey) return undefined;
    Promise.allSettled([getGuarantorPersonalInformation(guarantorId, context), getGuarantorAadhaarPrefill(guarantorId, context)]).then(([personalResult, prefillResult]) => {
      if (!active) return;
      const personalMissing = personalResult.status === 'rejected' && isExpectedMissingPersonalInformation(personalResult.reason);
      const messages = [];
      if (personalResult.status === 'rejected' && !personalMissing) messages.push(errorMessage(personalResult.reason));
      if (prefillResult.status === 'rejected') messages.push(errorMessage(prefillResult.reason));
      const persisted = personalResult.status === 'fulfilled' ? record(personalResult.value) : {};
      const aadhaar = prefillResult.status === 'fulfilled' ? record(prefillResult.value) : {};
      const next = {
        relationshipId: resolveMasterId(masters.relationship, val(persisted, 'relationshipId', 'RelationshipId'), val(persisted, 'relationshipName', 'RelationshipName', 'relationship', 'Relationship') || val(guarantor, 'relationshipId', 'RelationshipId', 'relationshipToApplicant', 'RelationshipToApplicant'), ['relationshipId', 'RelationshipId'], ['relationshipName', 'RelationshipName', 'name', 'Name']),
        titleId: resolveMasterId(masters.title, val(persisted, 'titleId', 'TitleId', 'titleID'), val(persisted, 'titleName', 'TitleName', 'title', 'Title'), ['titleId', 'TitleId', 'titleID'], ['titleName', 'TitleName', 'name', 'Name']),
        firstName: val(persisted, 'firstName', 'FirstName') || val(aadhaar, 'firstName', 'FirstName'),
        middleName: val(persisted, 'middleName', 'MiddleName') || val(aadhaar, 'middleName', 'MiddleName'),
        lastName: val(persisted, 'lastName', 'LastName') || val(aadhaar, 'lastName', 'LastName'),
        fatherSpouseName: val(persisted, 'fatherSpouseName', 'FatherSpouseName') || val(aadhaar, 'fatherSpouseName', 'FatherSpouseName', 'careOf', 'CareOf'),
        mothersMaidenName: val(persisted, 'mothersMaidenName', 'MothersMaidenName'),
        dateOfBirth: dateInputValue(val(persisted, 'dateOfBirth', 'DateOfBirth') || val(aadhaar, 'dateOfBirth', 'DateOfBirth')),
        religionId: resolveMasterId(masters.religion, val(persisted, 'religionId', 'ReligionId'), val(persisted, 'religionName', 'ReligionName', 'religion', 'Religion'), ['religionId', 'ReligionId'], ['religionName', 'ReligionName', 'name', 'Name']),
        casteId: resolveMasterId(masters.caste, val(persisted, 'casteId', 'CasteId'), val(persisted, 'casteName', 'CasteName', 'caste', 'Caste'), ['casteId', 'CasteId'], ['casteName', 'CasteName', 'name', 'Name']),
        genderId: resolveMasterId(masters.gender, val(persisted, 'genderId', 'GenderId') || val(aadhaar, 'genderId', 'GenderId'), val(persisted, 'genderName', 'GenderName', 'gender', 'Gender') || val(aadhaar, 'genderName', 'GenderName', 'gender', 'Gender'), ['genderId', 'GenderId'], ['genderName', 'GenderName', 'name', 'Name']),
        maritalStatusId: resolveMasterId(masters.marital, val(persisted, 'maritalStatusId', 'MaritalStatusId'), val(persisted, 'maritalStatusName', 'MaritalStatusName', 'maritalStatus', 'MaritalStatus'), ['maritalStatusId', 'MaritalStatusId'], ['maritalStatusName', 'MaritalStatusName', 'name', 'Name']),
        mobileNumber: val(persisted, 'mobileNumber', 'MobileNumber') || val(guarantor, 'mobileNumber', 'MobileNumber'),
        emailId: val(persisted, 'emailId', 'EmailId', 'email', 'Email') || val(guarantor, 'emailId', 'EmailId', 'email', 'Email'),
      };
      setForm((current) => Object.keys(next).reduce((merged, key) => { if (!editedFieldsRef.current.has(key) && !merged[key]) merged[key] = next[key]; return merged; }, { ...current }));
      initialRef.current = JSON.stringify(next);
      hydratedKeyRef.current = identityKey;
      if (messages.length) setMessage(messages.find(Boolean) || 'Unable to load Guarantor personal information.');
    });
    return () => { active = false; };
  }, [context?.agentCustomerId, context?.applicationProductDetailsId, guarantor, masters.gender, masters.relationship, masters.title, masters.marital, masters.religion, masters.caste, mastersReady]);

  useEffect(() => { onDirtyChange?.(JSON.stringify(form) !== initialRef.current); }, [form, onDirtyChange]);
  const set = (key, event) => { editedFieldsRef.current.add(key); setForm((current) => ({ ...current, [key]: event.target.value })); };
  const save = async (event) => { event?.preventDefault?.(); if (readOnly) return true; const relationshipOption = masters.relationship.find((row) => String(val(row, 'relationshipId', 'RelationshipId')) === String(form.relationshipId)); if (!relationshipOption || !form.relationshipId || !form.titleId || !form.firstName || !form.lastName || !form.genderId) { setMessage('Select a valid relationship, title, first name, last name and gender.'); return false; } if (form.mobileNumber && !/^[6-9]\d{9}$/.test(form.mobileNumber)) { setMessage('Mobile number must contain 10 valid digits.'); return false; } if (JSON.stringify(form) === initialRef.current) return true; setBusy(true); setMessage(''); try { await updateGuarantorPersonalInformation(guarantor.guarantorId, { ...form, relationshipId: Number(form.relationshipId), titleId: Number(form.titleId), genderId: Number(form.genderId), religionId: form.religionId ? Number(form.religionId) : null, casteId: form.casteId ? Number(form.casteId) : null, maritalStatusId: form.maritalStatusId ? Number(form.maritalStatusId) : null, mobileNumber: form.mobileNumber || null, emailId: form.emailId || null }, context); initialRef.current = JSON.stringify(form); editedFieldsRef.current.clear(); setMessage('Personal information saved.'); onSaved?.(); return true; } catch (error) { setMessage(error?.message || 'Unable to save personal information.'); return false; } finally { setBusy(false); } };
  useImperativeHandle(ref, () => ({ saveAndContinue: save }), [form, guarantor, context, readOnly]);
  const select = (key, label, values, idKeys, nameKeys) => <div className="bo-guarantor-wizard__field"><label>{label}</label><select value={form[key]} disabled={readOnly || busy} onChange={(event) => set(key, event)}><option value="">Select</option>{values.map((row) => <option key={val(row, ...idKeys)} value={val(row, ...idKeys)}>{val(row, ...nameKeys)}</option>)}</select></div>;
  return <form onSubmit={save}><div className="bo-guarantor-wizard__section-head"><h2>Personal Information</h2></div>{message && <div className="bo-guarantor-wizard__banner" role="alert">{message}</div>}<div className="bo-guarantor-wizard__grid">{select('relationshipId', 'Relationship *', masters.relationship, ['relationshipId', 'RelationshipId'], ['relationshipName', 'RelationshipName', 'name', 'Name'])}{select('titleId', 'Title *', masters.title, ['titleId', 'TitleId', 'titleID'], ['titleName', 'TitleName', 'name', 'Name'])}<div className="bo-guarantor-wizard__field"><label>First Name *</label><input value={form.firstName} disabled={readOnly || busy} onChange={(event) => set('firstName', event)} /></div><div className="bo-guarantor-wizard__field"><label>Middle Name</label><input value={form.middleName} disabled={readOnly || busy} onChange={(event) => set('middleName', event)} /></div><div className="bo-guarantor-wizard__field"><label>Last Name *</label><input value={form.lastName} disabled={readOnly || busy} onChange={(event) => set('lastName', event)} /></div><div className="bo-guarantor-wizard__field"><label>Father / Spouse Name</label><input value={form.fatherSpouseName} disabled={readOnly || busy} onChange={(event) => set('fatherSpouseName', event)} /></div>{select('genderId', 'Gender *', masters.gender, ['genderId', 'GenderId'], ['genderName', 'GenderName', 'name', 'Name'])}{select('maritalStatusId', 'Marital Status', masters.marital, ['maritalStatusId', 'MaritalStatusId'], ['maritalStatusName', 'MaritalStatusName', 'name', 'Name'])}{select('religionId', 'Religion', masters.religion, ['religionId', 'ReligionId'], ['religionName', 'ReligionName', 'name', 'Name'])}{select('casteId', 'Caste', masters.caste, ['casteId', 'CasteId'], ['casteName', 'CasteName', 'name', 'Name'])}<div className="bo-guarantor-wizard__field"><label>Date of Birth</label><input type="date" value={form.dateOfBirth} disabled={readOnly || busy} onChange={(event) => set('dateOfBirth', event)} /></div><div className="bo-guarantor-wizard__field"><label>Mobile Number</label><input inputMode="numeric" value={form.mobileNumber} disabled={readOnly || busy} onChange={(event) => set('mobileNumber', event)} /></div><div className="bo-guarantor-wizard__field"><label>Email</label><input type="email" value={form.emailId} disabled={readOnly || busy} onChange={(event) => set('emailId', event)} /></div></div></form>;
});

export default PersonalInformation;
