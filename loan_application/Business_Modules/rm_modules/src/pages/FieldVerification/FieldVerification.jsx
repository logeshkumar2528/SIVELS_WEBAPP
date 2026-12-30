import { useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import iconMap from '../../config/iconMap';
import Button from '../../components/Button/Button';
import { ROUTES, buildApplicationRoute } from '../../config/routeConfig';
import { APPLICATION_WIZARD_STEPS } from '../../config/applicationWizard';
import { FIELD_VERIFICATION_STEPS } from '../../config/fieldVerificationWizard';
import {
  useApplicationDraftStore,
  useApplicationEditState,
  isApplicationEditAllowed,
} from '../../state/ApplicationDraftContext';
import { useApplicationWizard } from '../../state/ApplicationWizardContext';
import WizardSectionLayout from '../../components/WizardSectionLayout/WizardSectionLayout';
import { usePermissions } from '../../../../../Core/src/auth/permissions';
import {
  loadApplicationHeader,
  requireApplicationId,
  requireApplicationProductDetailsId,
} from '../../services/applicationApi';
import GpsPhotoVerification from './GpsPhotoVerification';

export default function FieldVerification() {
  const navigate = useNavigate();
  const location = useLocation();
  const { applicationId } = useParams();
  const searchParams = new URLSearchParams(location.search);
  const queryApplicationId = searchParams.get('applicationId');
  const { getApplication, ensureApplication, saveApplication } = useApplicationDraftStore();
  const wizard = useApplicationWizard();
  const resolvedClassification = wizard.applicability?.state === 'resolved'
    ? wizard.applicability.classification
    : null;
  const applicabilityResolved = wizard.applicability?.state === 'resolved';
  const applicableFiSections = wizard.applicability?.state === 'resolved'
    ? (wizard.applicability.fieldVerification?.fieldVerificationSections || [])
    : [];
  const requestedApplicationId = applicationId || queryApplicationId || location.state?.applicationId || '';
  const storedApplication = requestedApplicationId ? getApplication(String(requestedApplicationId)) : null;
  const requestedApplicationProductDetailsId =
    searchParams.get('applicationProductDetailsId') ||
    location.state?.applicationProductDetailsId ||
    storedApplication?.applicationProductDetailsId ||
    storedApplication?.ApplicationProductDetailsId ||
    '';
  const isViewMode = searchParams.get('mode') === 'view';
  const isIntegratedWizard =
    String(searchParams.get('flow') || location.state?.flow || '').trim().toLowerCase() === 'wizard';
  const appId = String(requestedApplicationId || '').trim();
  const appProdId = String(requestedApplicationProductDetailsId || '').trim();
  const hasValidApplicationId = /^\d+$/.test(String(requestedApplicationId || '').trim()) && Number(requestedApplicationId) > 0;
  const hasValidProductId = /^\d+$/.test(String(appProdId).trim()) && Number(appProdId) > 0;
  const requiresApplicationSelection = !hasValidApplicationId || !hasValidProductId;
  const { can } = usePermissions();
  const appData = appId ? getApplication(appId) : null;
  const [hasUnsavedGpsDrafts, setHasUnsavedGpsDrafts] = useState(false);
  const [isLoadingApplication, setIsLoadingApplication] = useState(true);
  const [applicationError, setApplicationError] = useState('');
  const [fieldVerificationLoadState, setFieldVerificationLoadState] = useState({ loading: true, error: '' });

  const hydratedProductId = appData?.applicationProductDetailsId ?? appData?.ApplicationProductDetailsId;
  const hasHydratedSelectedProduct = appData?._isHydrated === true
    && (!appProdId || Number(hydratedProductId) === Number(appProdId));

  useEffect(() => {
    let active = true;
    async function loadHeader() {
      if (requiresApplicationSelection) {
        setApplicationError('Select an application with one confirmed loan product to open Field Verification.');
        setIsLoadingApplication(false);
        return;
      }

      // ApplicationWizardProvider resolves and hydrates the selected product before an
      // applicable wizard step mounts. Do not fetch the customer header again or mark the
      // already-authoritative draft as unhydrated; either action restarts the shared
      // hydration/applicability lifecycle and can remount Field Verification.
      if (hasHydratedSelectedProduct) {
        setApplicationError('');
        setIsLoadingApplication(false);
        return;
      }

      try {
        const id = requireApplicationId(requestedApplicationId);
        const productId = requireApplicationProductDetailsId(appProdId);
        const header = await loadApplicationHeader(id, productId);
        if (!active) return;
        ensureApplication(String(id), header);
        saveApplication(String(id), header);
        setApplicationError('');
      } catch (error) {
        if (active) {
          const status = Number(error?.status || error?.response?.status);
          setApplicationError(
            status === 429
              ? 'Too many requests while loading the application. Please wait and retry.'
              : (error.message || 'Unable to load application data'),
          );
        }
      } finally {
        if (active) setIsLoadingApplication(false);
      }
    }
    loadHeader();
    return () => { active = false; };
  }, [appData?._isHydrated, appProdId, ensureApplication, hasHydratedSelectedProduct, requestedApplicationId, requiresApplicationSelection, saveApplication]);

  useEffect(() => {
    if (!appId || requiresApplicationSelection) return;
    ensureApplication(appId);
  }, [appId, ensureApplication, requiresApplicationSelection]);

  const canEditApplication = can('APPLICATIONS.EDIT');
  const applicationEditState = useApplicationEditState(appId, appProdId);
  const isReadOnly = isViewMode || !canEditApplication || !isApplicationEditAllowed(applicationEditState);
  const fieldVerificationLoadFailed = Boolean(fieldVerificationLoadState.error);
  const fieldVerificationLoading = fieldVerificationLoadState.loading;
  const controlsReadOnly = isReadOnly || isLoadingApplication || Boolean(applicationError) || fieldVerificationLoadFailed;
  const continueBlocked = isLoadingApplication || Boolean(applicationError) || fieldVerificationLoading || fieldVerificationLoadFailed;
  const ArrowLeftIcon = iconMap['ArrowLeft'];
  const previousWizardStep = isIntegratedWizard ? wizard.getPreviousStep('field-verification') : null;
  const previousWizardStepLabel = previousWizardStep?.id === 'references'
    ? 'Reference Details'
    : (previousWizardStep?.label || 'Previous Step');

  const handleFinish = () => {
    if (requiresApplicationSelection || isReadOnly) return;
    if (hasUnsavedGpsDrafts && typeof window !== 'undefined' && !window.confirm('GPS verification changes are not saved. Finish without saving them?')) {
      return;
    }
    navigate(ROUTES.FIELD_VERIFICATION);
  };

  const handleContinue = () => {
    if (requiresApplicationSelection || continueBlocked || (!isViewMode && isReadOnly)) return;
    if (!isViewMode && hasUnsavedGpsDrafts && typeof window !== 'undefined' && !window.confirm('GPS verification changes are not saved. Continue without saving them?')) {
      return;
    }
    const nextStep = wizard.getNextStep('field-verification');
    if (!nextStep) return;
    const fieldRoute = buildApplicationRoute(
      ROUTES.FIELD_VERIFICATION_FOR_APPLICATION,
      appId,
      appProdId,
      { mode: isViewMode ? 'view' : '', flow: 'wizard' },
    );
    navigate(buildApplicationRoute(ROUTES.APPLICATION_PDF_VIEW, appId, appProdId, {
      mode: isViewMode ? 'view' : '',
      flow: 'wizard',
    }), {
      state: {
        returnTo: fieldRoute,
        returnLabel: 'Back to Field Verification',
        closeTo: wizard.buildStepPath(nextStep, { mode: isViewMode ? 'view' : '', flow: 'wizard' }),
        reviewMode: true,
      },
    });
  };

  const handleBack = () => {
    if (hasUnsavedGpsDrafts && typeof window !== 'undefined' && !window.confirm('GPS verification changes are not saved. Leave this page and discard them?')) {
      return;
    }
    if (isIntegratedWizard) {
      const previousStep = wizard.getPreviousStep('field-verification');
      if (previousStep) navigate(wizard.buildStepPath(previousStep, { mode: isViewMode ? 'view' : '', flow: 'wizard' }));
      return;
    }
    navigate(ROUTES.DASHBOARD);
  };

  if (requiresApplicationSelection) {
    return (
      <div className="page-container aw-page-root compact-mode">
        <div className="aw-shell compact">
          <div className="panel aw-form-card">
            <div className="aw-form-body">
              <div className="aw-inline-alert aw-inline-alert--amber">
                Select a valid application and confirmed loan product from the Field Verification list before continuing.
              </div>
              <Button variant="primary" size="sm" onClick={() => navigate(ROUTES.FIELD_VERIFICATION)}>
                Choose Application
              </Button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <WizardSectionLayout
      appId={appId}
      applicationProductDetailsId={appProdId}
      appData={appData}
      steps={isIntegratedWizard ? APPLICATION_WIZARD_STEPS : FIELD_VERIFICATION_STEPS}
      activeStep={isIntegratedWizard ? 9 : 1}
      showStepBadge={isIntegratedWizard}
      title={isIntegratedWizard ? 'Step 9: Field Verification' : 'Field Verification'}
      backLabel={isIntegratedWizard ? `Back to ${previousWizardStepLabel}` : 'Back to Dashboard'}
      continueLabel={isIntegratedWizard ? 'Continue to PDF' : 'Finish Verification'}
      onBack={handleBack}
      onContinue={continueBlocked || (!isIntegratedWizard && controlsReadOnly) || (isIntegratedWizard && isReadOnly && !isViewMode)
        ? null
        : (isIntegratedWizard ? handleContinue : handleFinish)}
      showContinue={!continueBlocked && (isIntegratedWizard ? (!isReadOnly || isViewMode) : !controlsReadOnly)}
      onStepClick={isIntegratedWizard
        ? (step) => navigate(wizard.buildStepPath(step, { mode: isViewMode ? 'view' : '', flow: 'wizard' }))
        : undefined}
      headerAction={
        <Button
          variant="secondary"
          size="sm"
          icon={ArrowLeftIcon ? <ArrowLeftIcon size={14} /> : null}
          onClick={handleBack}
        >
          {isIntegratedWizard ? `Back to ${previousWizardStepLabel}` : 'Back to Dashboard'}
        </Button>
      }
    >
      {isLoadingApplication && <div className="aw-inline-alert aw-inline-alert--amber">Loading application details from the API...</div>}
      {applicationError && <div className="aw-inline-alert aw-inline-alert--red">{applicationError}</div>}

      <GpsPhotoVerification
        applicationProductDetailsId={appProdId}
        agentCustomerId={isLoadingApplication
          ? ''
          : (appData?.agentCustomerId
            ?? appData?.AgentCustomerId
            ?? appData?.fieldVerificationAgentCustomerId
            ?? '')}
        loanTypeName={resolvedClassification?.loanTypeName || ''}
        loanProductName={resolvedClassification?.loanProductName || ''}
        applicableFiSections={applicableFiSections}
        applicabilityResolved={applicabilityResolved}
        appData={appData}
        readOnly={controlsReadOnly}
        editState={applicationEditState}
        onUnsavedChange={setHasUnsavedGpsDrafts}
        onLoadStateChange={setFieldVerificationLoadState}
      />
    </WizardSectionLayout>
  );
}
