import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { FileText } from 'lucide-react';
import axiosInstance from '../../../../../../Core/src/api/axiosInstance';
import { getStoredUser } from '../../../../../../Core/src/auth/session';
import backOfficeService from '../../api/backOfficeService';
import {
  getActiveApplicationGuarantor,
  getGuarantorDetails,
  invalidateGuarantorCache,
} from '../../../../../../Core/src/services/guarantorService';
import KycDocuments from './KycDocuments';
import PersonalInformation from './PersonalInformation';
import AddressDetails from './AddressDetails';
import EmploymentIncome from './EmploymentIncome';
import BankExistingLoans from './BankExistingLoans';
import Declaration from './Declaration';
import './GuarantorWizard.css';

const STEPS = [
  ['kyc', 'KYC Documents'],
  ['personal', 'Personal Information'],
  ['address', 'Address Details'],
  ['employment', 'Employment & Income'],
  ['bank', 'Bank / Existing Loans'],
  ['declaration', 'Declaration'],
];

function positive(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : 0;
}

function roleAllowed(user) {
  const role = String(user?.roleCode || user?.role || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
  return role === 'BACK_OFFICE' || role === 'BACKOFFICE';
}

export default function GuarantorWizard({
  agentCustomerId: customerProp,
  applicationProductDetailsId: productProp,
  guarantorId: guarantorProp,
  onBack,
  readOnly = false,
}) {
  const params = useParams();
  const [searchParams] = useSearchParams();
  const customerId = positive(customerProp || params.customerId || params.agentCustomerId || searchParams.get('customerId'));
  const productId = positive(productProp || searchParams.get('applicationProductDetailsId'));
  const requestedGuarantorId = positive(guarantorProp || searchParams.get('guarantorId'));
  const [step, setStep] = useState(0);
  const [guarantor, setGuarantor] = useState(null);
  const [auth, setAuth] = useState({ status: 'loading', error: '', edit: null });
  const [state, setState] = useState({ status: 'loading', error: '' });
  const screenRef = useRef(null);
  const [screenDirty, setScreenDirty] = useState(false);

  const load = useCallback(async ({ silent = false } = {}) => {
    if (!customerId || !productId) {
      setAuth({ status: 'error', error: 'A valid customer and application product are required.', edit: null });
      return;
    }
    const user = getStoredUser();
    if (!roleAllowed(user) || (!readOnly && (!Array.isArray(user?.permissions)
      || !user.permissions.map((value) => String(value).toUpperCase()).includes('APPLICATIONS.EDIT')))) {
      setAuth({ status: 'error', error: 'Back Office guarantor edit authorization could not be confirmed.', edit: null });
      return;
    }
    if (!silent) {
      setAuth((current) => ({ ...current, status: 'loading', error: '' }));
      setState({ status: 'loading', error: '' });
    }
    try {
      const edit = readOnly
        ? { status: null, canEditApplication: false, canReplaceDocuments: false, enforced: false }
        : await backOfficeService.getApplicationEditState(customerId, productId, { force: true });
      if (!readOnly && (edit.status !== 2 || edit.canEditApplication !== true || edit.enforced !== true)) {
        throw new Error('Guarantor editing is unavailable for this application status.');
      }
      const active = await getActiveApplicationGuarantor({
        agentCustomerId: customerId,
        applicationProductDetailsId: productId,
      });
      if (readOnly && active.state !== 'available') {
        throw new Error('No active Guarantor exists for this application product.');
      }
      let current = active.state === 'available' ? active.guarantor : null;
      if (current && requestedGuarantorId && Number(current.guarantorId) !== requestedGuarantorId) {
        current = await getGuarantorDetails(requestedGuarantorId, { agentCustomerId: customerId, applicationProductDetailsId: productId });
      }
      setAuth({ status: 'ready', error: '', edit });
      setGuarantor(current);
      setState({ status: active.state === 'absent' && !current ? 'absent' : 'ready', error: '' });
    } catch (error) {
      if (silent) {
        setState((current) => ({ ...current, error: error?.message || 'Unable to refresh Guarantor details.' }));
        return;
      }
      setAuth({ status: 'error', error: error?.message || 'Unable to authorize the Guarantor wizard.', edit: null });
      setState({ status: 'error', error: error?.message || 'Unable to load Guarantor details.' });
      setGuarantor(null);
    }
  }, [customerId, productId, readOnly, requestedGuarantorId]);

  useEffect(() => { load(); }, [load]);

  const context = useMemo(() => ({
    agentCustomerId: customerId,
    applicationProductDetailsId: productId,
    guarantorId: guarantor?.guarantorId,
    status: auth.edit?.status,
    canEditApplication: !readOnly && auth.edit?.canEditApplication === true,
    canReplaceDocuments: !readOnly && auth.edit?.canReplaceDocuments === true,
    readOnly,
  }), [auth.edit, customerId, guarantor?.guarantorId, productId, readOnly]);

  const refresh = useCallback(() => {
    invalidateGuarantorCache({ agentCustomerId: customerId, applicationProductDetailsId: productId, guarantorId: guarantor?.guarantorId });
    return load({ silent: true });
  }, [customerId, guarantor?.guarantorId, load, productId]);

  const handleCreated = useCallback((record) => {
    setGuarantor(record);
    setState({ status: 'ready', error: '' });
  }, []);

  const handleContinue = useCallback(async () => {
    if (readOnly) return;
    if (screenRef.current?.saveAndContinue) {
      const saved = await screenRef.current.saveAndContinue();
      if (!saved) return;
      setScreenDirty(false);
    }
    setStep((value) => Math.min(STEPS.length - 1, value + 1));
  }, [readOnly]);

  if (auth.status === 'loading' || state.status === 'loading') return <div className="bo-guarantor-wizard__state">Loading Guarantor authorization and details…</div>;
  if (auth.status === 'error') return <div className="bo-guarantor-wizard__state" role="alert">{auth.error}</div>;

  const common = { context, guarantor, onSaved: refresh, onCreated: handleCreated, readOnly };
  const screen = [
    <KycDocuments key="kyc" ref={screenRef} {...common} onDirtyChange={setScreenDirty} />,
    <PersonalInformation key="personal" ref={screenRef} {...common} onDirtyChange={setScreenDirty} />,
    <AddressDetails key="address" ref={screenRef} {...common} onDirtyChange={setScreenDirty} />,
    <EmploymentIncome key="employment" ref={screenRef} {...common} onDirtyChange={setScreenDirty} />,
    <BankExistingLoans key="bank" ref={screenRef} {...common} onDirtyChange={setScreenDirty} />,
    <Declaration key="declaration" ref={screenRef} {...common} onBack={onBack} onDirtyChange={setScreenDirty} />,
  ][step];

  return (
    <div className="bo-guarantor-wizard">
      <div className="bo-guarantor-wizard__header">
        <div className="bo-guarantor-wizard__title-group">
          <div className="bo-guarantor-wizard__icon-wrapper"><FileText size={20} strokeWidth={2.5} /></div>
          <div>
            <h1 className="bo-guarantor-wizard__title">Guarantor Details</h1>
            <div className="bo-guarantor-wizard__context">Optional Guarantor</div>
          </div>
        </div>
        <nav className="bo-guarantor-wizard__stepper" aria-label="Guarantor steps">
        {STEPS.map(([id, label], index) => (
          <button key={id} type="button" className={`bo-guarantor-wizard__step ${index === step ? 'is-active' : ''} ${index < step ? 'is-completed' : ''}`} onClick={() => setStep(index)} disabled={(!guarantor && index > 0) || screenDirty}>
            <span className="bo-guarantor-wizard__step-index">{index < step ? '✓' : index + 1}</span>
            <span className="bo-guarantor-wizard__step-label">{label}</span>
          </button>
        ))}
        </nav>
        {onBack && <button type="button" className="bo-guarantor-wizard__button bo-guarantor-wizard__button--outline" disabled={screenDirty} onClick={() => step > 0 ? setStep((value) => value - 1) : onBack()}>Back</button>}
      </div>
      <div className="bo-guarantor-wizard__card">{screen}</div>
      {step < STEPS.length - 1 && <div className="bo-guarantor-wizard__footer"><span className="bo-guarantor-wizard__muted">{screenDirty ? 'Unsaved changes — save before navigating.' : guarantor ? 'Guarantor details are saved.' : ''}</span><button type="button" className="bo-guarantor-wizard__button bo-guarantor-wizard__button--primary" onClick={handleContinue}>Save &amp; Continue</button></div>}
    </div>
  );
}
