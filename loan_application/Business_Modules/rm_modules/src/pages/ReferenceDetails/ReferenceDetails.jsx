import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { APPLICATION_LOCKED_CODE } from '../../../../../Core/src/auth/authEvents';
import { usePermissions } from '../../../../../Core/src/auth/permissions';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { User, Users, Phone, MapPin } from 'lucide-react';
import iconMap from '../../config/iconMap';
import Button from '../../components/Button/Button';
import Select from '../../components/Select/Select';
import { ROUTES, buildApplicationRoute } from '../../config/routeConfig';
import { APPLICATION_WIZARD_STEPS } from '../../config/applicationWizard';
import {
  useApplicationDraftStore,
  useApplicationEditState,
  isApplicationEditAllowed,
  getApplicationEditDeniedMessage,
} from '../../state/ApplicationDraftContext';
import { useApplicationWizard } from '../../state/ApplicationWizardContext';
import WizardSectionLayout from '../../components/WizardSectionLayout/WizardSectionLayout';
import ErrorPopup from '../../components/ErrorPopup/ErrorPopup';
import { buildSectionUpdate, getSectionState } from '../applicationWizard/flowUtils';
import { getCurrentRMContext } from '../../utils/rmContext';
import { fetchRmSharedJson } from '../../services/rmSharedDataService';
import { parseApiErrorBody } from '../../utils/formatUserFacingError';

const REFERENCE_SLOTS = ['reference1', 'reference2'];

function positiveId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

function createReference(source = {}) {
  return {
    applicationReferenceDetailsId: source.applicationReferenceDetailsId || null,
    fullName: source.fullName || '',
    relationship: source.relationship || '',
    relationshipName: source.relationshipName || '',
    address: source.address || '',
    mobileNo: source.mobileNo || '',
    dirty: source.dirty === true,
  };
}

// Shown only until the product's saved references are confirmed; saved IDs are never taken
// from the local draft.
function buildReferenceState(appData) {
  const saved = getSectionState(appData, 'references', {});
  return {
    reference1: { ...createReference(saved.reference1), applicationReferenceDetailsId: null },
    reference2: { ...createReference(saved.reference2), applicationReferenceDetailsId: null },
  };
}

/**
 * Saved references of one application product. Resolves only for a successful, well-formed
 * response in which every record belongs to that product; anything else rejects, so a failure
 * is never mistaken for "no references".
 */
async function loadProductReferences(productId) {
  const result = await fetchRmSharedJson(
    `/ApplicationReferenceDetails/by-application-product/${encodeURIComponent(productId)}`
  );
  if (!result.ok) {
    throw new Error(result.status === 404
      ? 'The application product for these references was not found.'
      : 'Saved references could not be loaded.');
  }
  if (!Array.isArray(result.data)) {
    throw new Error('Saved references could not be read from the server response.');
  }
  const references = result.data.map((row) => {
    const id = positiveId(row?.applicationReferenceDetailsId);
    if (!id || positiveId(row?.applicationProductDetailsId) !== Number(productId)) {
      throw new Error('A saved reference does not belong to this application product.');
    }
    return createReference({
      applicationReferenceDetailsId: id,
      fullName: row.fullName,
      relationship: row.relationshipId,
      relationshipName: row.relationshipName,
      mobileNo: row.mobileNumber,
      address: row.address,
    });
  });
  const ids = new Set(references.map((reference) => reference.applicationReferenceDetailsId));
  if (ids.size !== references.length || references.length > REFERENCE_SLOTS.length) {
    throw new Error('The saved references for this application product could not be matched to Reference 1 and Reference 2.');
  }
  return references.sort((a, b) => a.applicationReferenceDetailsId - b.applicationReferenceDetailsId);
}

/**
 * Server records decide which records are saved and their IDs; every saved record is shown.
 * A local value is kept only when it is an unsaved edit made for this same product, either of
 * the same saved record or of a slot that has not been saved yet.
 */
function mergeReferences(serverReferences, draft, productId) {
  const draftOwned = positiveId(draft?.applicationProductDetailsId) === Number(productId);
  const local = Object.fromEntries(REFERENCE_SLOTS.map((slot) => [slot, draftOwned ? draft?.[slot] : null]));
  const isNewLocal = (slot) => local[slot]?.dirty === true && !positiveId(local[slot]?.applicationReferenceDetailsId);
  const next = { applicationProductDetailsId: Number(productId) };
  const remaining = [...serverReferences];

  // A saved record stays in the slot that already shows it.
  REFERENCE_SLOTS.forEach((slot) => {
    const localId = positiveId(local[slot]?.applicationReferenceDetailsId);
    const index = localId ? remaining.findIndex((server) => server.applicationReferenceDetailsId === localId) : -1;
    if (index < 0) return;
    const [server] = remaining.splice(index, 1);
    next[slot] = local[slot].dirty === true
      ? { ...createReference(local[slot]), applicationReferenceDetailsId: localId, dirty: true }
      : server;
  });

  // Other saved records fill the free slots in ID order, ahead of unsaved new entries.
  const freeSlots = REFERENCE_SLOTS.filter((slot) => !next[slot]);
  const fillOrder = [...freeSlots.filter((slot) => !isNewLocal(slot)), ...freeSlots.filter(isNewLocal)];
  remaining.forEach((server, index) => { next[fillOrder[index]] = server; });
  freeSlots.forEach((slot) => {
    if (next[slot]) return;
    next[slot] = isNewLocal(slot)
      ? { ...createReference(local[slot]), applicationReferenceDetailsId: null, dirty: true }
      : createReference();
  });
  return next;
}

function validateReference(ref = {}) {
  const errors = {};

  if (!String(ref.fullName || '').trim()) {
    errors.fullName = 'Full name is required';
  }

  if (!ref.relationship || String(ref.relationship).trim() === '') {
    errors.relationship = 'Relationship is required';
  }

  const mobileClean = String(ref.mobileNo || '').replace(/\D/g, '');
  if (!mobileClean) {
    errors.mobileNo = 'Mobile number is required';
  } else if (mobileClean.length !== 10) {
    errors.mobileNo = 'Mobile number must be exactly 10 digits';
  }

  if (!String(ref.address || '').trim()) {
    errors.address = 'Address is required';
  }

  return errors;
}

function sameReferenceValues(left = {}, right = {}) {
  return String(left.fullName || '').trim() === String(right.fullName || '').trim()
    && Number(left.relationship || 0) === Number(right.relationship || 0)
    && String(left.mobileNo || '').trim() === String(right.mobileNo || '').trim()
    && String(left.address || '').trim() === String(right.address || '').trim();
}

function ReferenceCard({ 
  title, 
  reference, 
  onChange,
  errors = {},
  relationshipOptions = [],
  isLoadingMasters = false
}) {
  return (
    <div className="aw-mini-card">
      <div className="aw-mini-card__header">
        <div>
          <div className="aw-mini-card__title">{title}</div>
          <div className="aw-mini-card__subtitle">Reference Details</div>
        </div>
      </div>
      <div className="aw-mini-card__body">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px', alignItems: 'start' }}>
          <div className="aw-field">
            <label className="form-label">Name <span className="rm-required-star">*</span></label>
            <div className="aw-input-wrapper">
              <User className="aw-input-icon" size={14} />
              <input
                className={`form-input aw-input aw-input--with-icon ${errors.fullName ? 'aw-input--invalid' : ''}`}
                value={reference.fullName}
                onChange={(e) => onChange('fullName', e.target.value)}
              />
            </div>
            {errors.fullName && <span className="aw-field-error">{errors.fullName}</span>}
          </div>
          <div className="aw-field">
            <label className="form-label">Relationship <span className="rm-required-star">*</span></label>
            <div className="aw-input-wrapper">
              <Select
                error={!!errors.relationship}
                value={reference.relationship}
                onChange={(val) => onChange('relationship', val)}
                placeholder={isLoadingMasters ? "Loading..." : "Select Relationship"}
                options={relationshipOptions}
                disabled={isLoadingMasters}
                icon={<Users size={14} />}
              />
            </div>
            {errors.relationship && <span className="aw-field-error">{errors.relationship}</span>}
          </div>
          <div className="aw-field">
            <label className="form-label">Mobile No. <span className="rm-required-star">*</span></label>
            <div className="aw-input-wrapper">
              <Phone className="aw-input-icon" size={14} />
              <input
                className={`form-input aw-input aw-input--with-icon ${errors.mobileNo ? 'aw-input--invalid' : ''}`}
                value={reference.mobileNo}
                maxLength={10}
                inputMode="numeric"
                onChange={(e) => onChange('mobileNo', e.target.value)}
              />
            </div>
            {errors.mobileNo && <span className="aw-field-error">{errors.mobileNo}</span>}
          </div>
          <div className="aw-field">
            <label className="form-label">Address <span className="rm-required-star">*</span></label>
            <div className="aw-input-wrapper">
              <MapPin className="aw-input-icon" size={14} />
              <input
                className={`form-input aw-input aw-input--with-icon ${errors.address ? 'aw-input--invalid' : ''}`}
                value={reference.address}
                onChange={(e) => onChange('address', e.target.value)}
              />
            </div>
            {errors.address && <span className="aw-field-error">{errors.address}</span>}
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ReferenceDetails() {
  const navigate = useNavigate();
  const { applicationId } = useParams();
  const [searchParams] = useSearchParams();
  const isViewMode = searchParams.get('mode') === 'view';
  const appId = applicationId;
  const { applications, getApplication, ensureApplication, saveApplication } = useApplicationDraftStore();
  const wizard = useApplicationWizard();
  const hydratedAt = applications?.[appId]?._hydratedAt || 0;
  const [form, setForm] = useState(() => buildReferenceState(getApplication(appId)));
  const [errors, setErrors] = useState({});
  const [errorPopup, setErrorPopup] = useState(null);

  const [isLoadingMasters, setIsLoadingMasters] = useState(false);
  const [relationshipOptions, setRelationshipOptions] = useState([]);

  useEffect(() => {
    async function loadMasters() {
      setIsLoadingMasters(true);
      try {
        const baseUrl = API_BASE_URL;
        const res = await apiFetch(`${baseUrl}/RelationshipMaster`);
        if (res.ok) {
          const data = await res.json();
          setRelationshipOptions(data.map(item => ({ value: item.relationshipId, label: item.relationshipName, raw: item })));
        }
      } catch (e) {
        console.error('Failed to fetch RelationshipMaster:', e);
      }
      setIsLoadingMasters(false);
    }
    loadMasters();
  }, []);

  useEffect(() => {
    ensureApplication(appId);
  }, [appId, ensureApplication]);

  const appData = getApplication(appId);
  const ArrowLeftIcon = iconMap['ArrowLeft'];
  const rawProductId = searchParams.get('applicationProductDetailsId')
    || appData?.applicationProductDetailsId
    || appData?.ApplicationProductDetailsId
    || appData?.sections?.productDetails?.applicationProductDetailsId
    || appData?.productDetails?.applicationProductDetailsId
    || '';
  const productId = positiveId(rawProductId) ? String(positiveId(rawProductId)) : '';
  const applicationEditState = useApplicationEditState(appId, productId);
  const applicationEditAllowed = isApplicationEditAllowed(applicationEditState);
  const { can } = usePermissions();
  const [referenceLoad, setReferenceLoad] = useState({ productId: '', status: 'loading', references: [], error: '' });
  const [referenceReloadNonce, setReferenceReloadNonce] = useState(0);
  const [isSaving, setIsSaving] = useState(false);
  const saveInFlightRef = useRef(false);
  const referencesConfirmed = referenceLoad.status === 'loaded' && referenceLoad.productId === productId;

  // References are requested only for a resolved application product, never for a customer.
  useEffect(() => {
    if (!productId) {
      setReferenceLoad({ productId: '', status: 'unavailable', references: [], error: 'References can be added after the application product has been created.' });
      return undefined;
    }
    let active = true;
    setReferenceLoad({ productId, status: 'loading', references: [], error: '' });
    loadProductReferences(productId)
      .then((references) => {
        if (active) setReferenceLoad({ productId, status: 'loaded', references, error: '' });
      })
      .catch((error) => {
        if (active) setReferenceLoad({ productId, status: 'failed', references: [], error: error?.message || 'Saved references could not be loaded.' });
      });
    return () => { active = false; };
  }, [productId, referenceReloadNonce]);

  useEffect(() => {
    const draft = getSectionState(getApplication(appId), 'references', {});
    setForm(referencesConfirmed
      ? mergeReferences(referenceLoad.references, draft, productId)
      : buildReferenceState(getApplication(appId)));
  }, [appId, getApplication, hydratedAt, referencesConfirmed, referenceLoad, productId]);

  const persist = (nextForm) => {
    setForm(nextForm);
    saveApplication(appId, buildSectionUpdate(appData, 'references', nextForm));
  };

  const navigateAfterReferences = (nextStep) => {
    const mode = isViewMode ? 'view' : '';
    const flow = 'wizard';
    if (nextStep?.id !== 'schedule-charges') {
      navigate(wizard.buildStepPath(nextStep, { mode, flow }));
      return;
    }

    const referencesRoute = wizard.buildStepPath(
      { id: 'references', route: ROUTES.REFERENCES },
      { mode, flow },
    );
    const chargesRoute = wizard.buildStepPath(nextStep, { mode, flow });
    navigate(buildApplicationRoute(ROUTES.APPLICATION_PDF_VIEW, appId, productId, { mode, flow }), {
      state: {
        reviewMode: true,
        returnTo: referencesRoute,
        returnLabel: 'Back to Reference Details',
        closeTo: chargesRoute,
      },
    });
  };

  const updateReference = (scope, field, value) => {
    persist({
      ...form,
      applicationProductDetailsId: productId ? Number(productId) : null,
      [scope]: {
        ...form[scope],
        [field]: value,
        dirty: true,
      },
    });
    setErrors((prev) => {
      const next = { ...prev };
      delete next[`${scope}.${field}`];
      return next;
    });
  };

  const handleContinue = async () => {
    const nextStep = wizard.getNextStep('references');
    if (!nextStep) {
      setErrorPopup({
        title: 'Application configuration is still loading',
        message: wizard.applicability.errors?.[0]?.message || 'Applicable wizard sections could not be confirmed. Please retry and try again.',
        variant: 'error',
      });
      return;
    }
    if (isViewMode) {
      const nextPath = wizard.buildStepPath(nextStep, { mode: 'view', flow: 'wizard' });
      if (!nextPath) {
        setErrorPopup({
          title: 'Unable to continue',
          message: 'The next applicable wizard route could not be built for this application product. Please retry applicability resolution.',
          variant: 'error',
        });
        return;
      }
      navigateAfterReferences(nextStep);
      return;
    }
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    setIsSaving(true);
    try {
      await saveReferences();
    } finally {
      saveInFlightRef.current = false;
      setIsSaving(false);
    }
  };

  const saveReferences = async () => {
    const roleAllowed = can('APPLICATIONS.EDIT');
    if (
      !applicationEditAllowed
      || !roleAllowed
      || positiveId(applicationEditState.applicationProductDetailsId) !== Number(productId)
    ) {
      setErrorPopup({
        title: 'Application editing is not available',
        message: !roleAllowed && applicationEditAllowed
          ? 'You do not have permission to edit reference details.'
          : getApplicationEditDeniedMessage(applicationEditState),
        variant: 'error',
      });
      return;
    }
    if (!referencesConfirmed) {
      setErrorPopup({
        title: 'Saved references are not confirmed',
        message: referenceLoad.status === 'loading'
          ? 'Saved references are still loading. Please wait and try again.'
          : `${referenceLoad.error || 'Saved references could not be confirmed.'} Retry loading them before saving.`,
        variant: 'error',
      });
      return;
    }

    const nextErrors = {};
    const ref1Errors = validateReference(form.reference1);
    Object.entries(ref1Errors).forEach(([k, v]) => {
      nextErrors[`reference1.${k}`] = v;
    });

    const ref2Errors = validateReference(form.reference2);
    Object.entries(ref2Errors).forEach(([k, v]) => {
      nextErrors[`reference2.${k}`] = v;
    });

    setErrors(nextErrors);

    if (Object.keys(nextErrors).length > 0) {
      setErrorPopup({
        title: 'Validation Error',
        message: 'Please fill all required fields for Reference 1 and Reference 2 before continuing.',
        variant: 'validation',
      });
      return;
    }

    const rmId = positiveId(getCurrentRMContext()?.rmId);
    if (!rmId) {
      setErrorPopup({
        title: 'RM Identity Error',
        message: 'Unable to identify the authenticated RM. Please sign in again.',
        variant: 'error',
      });
      return;
    }

    const knownIds = new Set(referenceLoad.references.map((reference) => reference.applicationReferenceDetailsId));
    const savedReferences = [...referenceLoad.references];
    let nextForm = { ...form, applicationProductDetailsId: Number(productId) };
    // Every confirmed ID is kept, in the draft and in the loaded server state, even when a
    // later reference fails.
    const commit = () => {
      persist(nextForm);
      setReferenceLoad((current) => (current.productId === productId
        ? { ...current, references: [...savedReferences].sort((a, b) => a.applicationReferenceDetailsId - b.applicationReferenceDetailsId) }
        : current));
    };
    const reloadReferences = () => setReferenceReloadNonce((value) => value + 1);

    for (const slot of REFERENCE_SLOTS) {
      const reference = nextForm[slot];
      if (!reference.fullName) continue;
      const referenceId = positiveId(reference.applicationReferenceDetailsId);
      if (referenceId && !knownIds.has(referenceId)) {
        commit();
        reloadReferences();
        setErrorPopup({
          title: 'Saved references are not confirmed',
          message: 'A reference does not match the saved references of this application product. They are being reloaded; please review and save again.',
          variant: 'error',
        });
        return;
      }
      if (referenceId && !reference.dirty) continue;

      const isUpdate = Boolean(referenceId);
      const payload = {
        ...(isUpdate ? { applicationReferenceDetailsId: referenceId } : {}),
        applicationProductDetailsId: Number(productId),
        fullName: reference.fullName || '',
        relationshipId: Number(reference.relationship) || 0,
        mobileNumber: reference.mobileNo || '',
        address: reference.address || '',
        ...(isUpdate ? { modifiedBy: rmId } : { createdBy: rmId }),
      };

      let response;
      try {
        response = await apiFetch(
          isUpdate
            ? `${API_BASE_URL}/ApplicationReferenceDetails/${referenceId}`
            : `${API_BASE_URL}/ApplicationReferenceDetails`,
          {
            method: isUpdate ? 'PUT' : 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          }
        );
      } catch (err) {
        console.error('Error saving Reference Details:', err);
        commit();
        // A creation whose outcome is unknown must be checked against the server first.
        if (!isUpdate) reloadReferences();
        setErrorPopup({
          title: 'Connection error',
          message: isUpdate
            ? 'Network error while saving reference details. Please try again.'
            : 'Network error while saving reference details. Saved references are being reloaded; please review them before saving again.',
          variant: 'error',
        });
        return;
      }

      if (!response.ok) {
        const errorBody = await response.json().catch(() => ({}));
        commit();
        // apiFetch already shows the lock notice and refreshes edit permissions.
        if (response.status === 409 && errorBody?.code === APPLICATION_LOCKED_CODE) return;
        const parsed = parseApiErrorBody(errorBody, `Unable to save ${slot === 'reference1' ? 'Reference 1' : 'Reference 2'}.`);
        setErrorPopup({
          title: 'Could not save reference details',
          message: parsed.message,
          details: parsed.items,
          variant: parsed.variant,
        });
        return;
      }

      if (isUpdate) {
        nextForm = { ...nextForm, [slot]: { ...reference, dirty: false } };
        const index = savedReferences.findIndex((saved) => saved.applicationReferenceDetailsId === referenceId);
        savedReferences[index] = createReference(nextForm[slot]);
      } else {
        const createdPayload = response.status === 204
          ? null
          : await response.json().catch(() => null);
        const created = createdPayload?.data ?? createdPayload?.value ?? createdPayload?.result ?? createdPayload;
        let createdId = positiveId(created?.applicationReferenceDetailsId);
        let confirmedReference = null;

        // Some deployments correctly return 204 after creating the row. Re-read the exact
        // application product so the saved ID is known before allowing a retry or navigation.
        if (!createdId && response.status === 204) {
          try {
            const refreshedReferences = await loadProductReferences(productId);
            confirmedReference = refreshedReferences.find((saved) => (
              sameReferenceValues(saved, reference)
                && !knownIds.has(saved.applicationReferenceDetailsId)
            )) || refreshedReferences.find((saved) => sameReferenceValues(saved, reference));
            createdId = positiveId(confirmedReference?.applicationReferenceDetailsId);
          } catch (error) {
            commit();
            reloadReferences();
            setErrorPopup({
              title: 'Reference could not be confirmed',
              message: 'The reference was saved, but its product-scoped record could not be reloaded. Saved references are being reloaded; please review them before saving again.',
              variant: 'error',
            });
            return;
          }
        }

        if (!createdId || positiveId(created?.applicationProductDetailsId) !== Number(productId)) {
          if (confirmedReference && createdId) {
            // A 204 confirmation has no response product field; the scoped reload above is
            // authoritative for both the product and the created reference identity.
            nextForm = { ...nextForm, [slot]: { ...reference, applicationReferenceDetailsId: createdId, dirty: false } };
            const existingIndex = savedReferences.findIndex((saved) => saved.applicationReferenceDetailsId === createdId);
            if (existingIndex >= 0) savedReferences[existingIndex] = createReference(nextForm[slot]);
            else savedReferences.push(createReference(nextForm[slot]));
            knownIds.add(createdId);
            continue;
          }
          commit();
          reloadReferences();
          setErrorPopup({
            title: 'Reference could not be confirmed',
            message: 'The reference was sent, but the server did not confirm its saved record. Saved references are being reloaded; please review them before saving again.',
            variant: 'error',
          });
          return;
        }
        nextForm = { ...nextForm, [slot]: { ...reference, applicationReferenceDetailsId: createdId, dirty: false } };
        savedReferences.push(createReference(nextForm[slot]));
        knownIds.add(createdId);
      }
    }

    commit();
    // Resolve the dynamic destination after persistence from the current wizard context.
    // This keeps applicability-driven routing in scope and avoids using a handler-local
    // step value from handleContinue inside this separate save function.
    const savedNextStep = wizard.getNextStep('references');
    if (!savedNextStep) {
      setErrorPopup({
        title: 'Unable to continue',
        message: wizard.applicability.errors?.[0]?.message
          || 'The next applicable wizard step could not be confirmed. Please retry applicability resolution.',
        variant: 'error',
      });
      return;
    }
    const nextPath = wizard.buildStepPath(savedNextStep, { flow: 'wizard' });
    if (!nextPath) {
      setErrorPopup({
        title: 'Unable to continue',
        message: 'The next applicable wizard route could not be built for this application product. Please retry applicability resolution.',
        variant: 'error',
      });
      return;
    }
    navigateAfterReferences(savedNextStep);
  };

  const handleBack = () => {
    const previousStep = wizard.getPreviousStep('references');
    if (previousStep) {
      navigate(wizard.buildStepPath(previousStep, { mode: isViewMode ? 'view' : '' }));
    }
  };

  return (
    <>
      <ErrorPopup
        show={!!errorPopup}
        title={errorPopup?.title}
        message={errorPopup?.message}
        details={errorPopup?.details}
        variant={errorPopup?.variant}
        onClose={() => setErrorPopup(null)}
      />
      <WizardSectionLayout
      appId={appId}
      applicationProductDetailsId={productId}
      appData={appData}
      steps={APPLICATION_WIZARD_STEPS}
      activeStep={7}
      title="Step 7: Reference Details"
      subtitle="Capture two reference contacts exactly as required in the PDF."
      backLabel="Back to Banking"
      continueLabel={isViewMode ? 'Next' : 'Save & Continue'}
      onBack={handleBack}
      onContinue={handleContinue}
      onStepClick={(step) => navigate(wizard.buildStepPath(step, { mode: isViewMode ? 'view' : '' }))}
      headerAction={
        <Button
          variant="secondary"
          size="sm"
          icon={ArrowLeftIcon ? <ArrowLeftIcon size={14} /> : null}
          onClick={handleBack}
        >
          Back to Banking
        </Button>
      }
    >
      {!referencesConfirmed && (
        <div className="app-lock-banner" role={referenceLoad.status === 'failed' ? 'alert' : 'status'}>
          <div>
            <strong>
              {referenceLoad.status === 'loading' ? 'Loading saved references…' : 'Saved references could not be confirmed.'}
            </strong>
            {referenceLoad.status !== 'loading' && <span>{referenceLoad.error}</span>}
            {referenceLoad.status === 'failed' && (
              <button type="button" onClick={() => setReferenceReloadNonce((value) => value + 1)} style={{ marginTop: '6px' }}>
                Retry loading references
              </button>
            )}
          </div>
        </div>
      )}
      <fieldset disabled={isViewMode || !applicationEditAllowed || !referencesConfirmed || isSaving} style={{ border: 'none', padding: 0, margin: 0 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <ReferenceCard
            title="REFERENCE 1"
            reference={form.reference1}
            onChange={(field, value) => updateReference('reference1', field, value)}
            errors={Object.fromEntries(
              Object.entries(errors)
                .filter(([k]) => k.startsWith('reference1.'))
                .map(([k, v]) => [k.replace('reference1.', ''), v])
            )}
            relationshipOptions={relationshipOptions}
            isLoadingMasters={isLoadingMasters}
          />
          <ReferenceCard
            title="REFERENCE 2"
            reference={form.reference2}
            onChange={(field, value) => updateReference('reference2', field, value)}
            errors={Object.fromEntries(
              Object.entries(errors)
                .filter(([k]) => k.startsWith('reference2.'))
                .map(([k, v]) => [k.replace('reference2.', ''), v])
            )}
            relationshipOptions={relationshipOptions}
            isLoadingMasters={isLoadingMasters}
          />
        </div>
      </fieldset>
    </WizardSectionLayout>
    </>
  );
}
