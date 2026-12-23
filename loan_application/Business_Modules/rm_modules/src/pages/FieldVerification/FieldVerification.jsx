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
  const [hasUnsavedGpsDrafts, setHasUnsavedGpsDrafts] = useState(false);
  const [isLoadingApplication, setIsLoadingApplication] = useState(true);
  const [applicationError, setApplicationError] = useState('');

  useEffect(() => {
    let active = true;
    async function loadHeader() {
      if (requiresApplicationSelection) {
        setApplicationError('Select an application with one confirmed loan product to open Field Verification.');
        setIsLoadingApplication(false);
        return;
      }

      try {
        const id = requireApplicationId(requestedApplicationId);
        const productId = requireApplicationProductDetailsId(appProdId);
        const header = await loadApplicationHeader(id, productId);
        if (!active) return;
        ensureApplication(String(id), header);
        saveApplication(String(id), { ...header, _isHydrated: false });
        setApplicationError('');
      } catch (error) {
        if (active) setApplicationError(error.message || 'Unable to load application data');
      } finally {
        if (active) setIsLoadingApplication(false);
      }
    }
    loadHeader();
    return () => { active = false; };
  }, [appProdId, ensureApplication, requestedApplicationId, requiresApplicationSelection, saveApplication]);

  useEffect(() => {
    if (!appId || requiresApplicationSelection) return;
    ensureApplication(appId);
  }, [appId, ensureApplication, requiresApplicationSelection]);

  const appData = appId ? getApplication(appId) : null;
  const canEditApplication = can('APPLICATIONS.EDIT');
  const applicationEditState = useApplicationEditState(appId, appProdId);
  const isReadOnly = isViewMode || !canEditApplication || !isApplicationEditAllowed(applicationEditState);
  const controlsReadOnly = isReadOnly || isLoadingApplication || Boolean(applicationError);
  const ArrowLeftIcon = iconMap['ArrowLeft'];

  const handleFinish = () => {
    if (requiresApplicationSelection || isReadOnly) return;
    if (hasUnsavedGpsDrafts && typeof window !== 'undefined' && !window.confirm('GPS verification changes are not saved. Finish without saving them?')) {
      return;
    }
    navigate(ROUTES.FIELD_VERIFICATION);
  };

  const handleContinue = () => {
    if (requiresApplicationSelection || isLoadingApplication || (!isViewMode && isReadOnly)) return;
    if (!isViewMode && hasUnsavedGpsDrafts && typeof window !== 'undefined' && !window.confirm('GPS verification changes are not saved. Continue without saving them?')) {
      return;
    }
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
        closeTo: buildApplicationRoute(ROUTES.SCHEDULE_CHARGES, appId, appProdId, {
          mode: isViewMode ? 'view' : '',
          flow: 'wizard',
        }),
        reviewMode: true,
      },
    });
  };

  const handleBack = () => {
    if (hasUnsavedGpsDrafts && typeof window !== 'undefined' && !window.confirm('GPS verification changes are not saved. Leave this page and discard them?')) {
      return;
    }
    navigate(isIntegratedWizard
      ? buildApplicationRoute(
        ROUTES.COLLATERAL,
        appId,
        appProdId,
        { mode: isViewMode ? 'view' : '', flow: 'wizard' },
      )
      : ROUTES.DASHBOARD);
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
      subtitle={isIntegratedWizard
        ? 'Optional GPS photo verification. You can continue without adding a verification.'
        : 'Capture GPS photo verification details for the applicant.'}
      backLabel={isIntegratedWizard ? 'Back to Collateral' : 'Back to Dashboard'}
      continueLabel={isIntegratedWizard ? 'Continue to PDF' : 'Finish Verification'}
      onBack={handleBack}
      onContinue={isLoadingApplication || (!isIntegratedWizard && controlsReadOnly) || (isIntegratedWizard && isReadOnly && !isViewMode)
        ? null
        : (isIntegratedWizard ? handleContinue : handleFinish)}
      showContinue={!isLoadingApplication && (isIntegratedWizard ? (!isReadOnly || isViewMode) : !controlsReadOnly)}
      onStepClick={isIntegratedWizard
        ? (step) => navigate(buildApplicationRoute(
          step.route,
          appId,
          appProdId,
          { mode: isViewMode ? 'view' : '', flow: 'wizard' },
        ))
        : undefined}
      headerAction={
        <Button
          variant="secondary"
          size="sm"
          icon={ArrowLeftIcon ? <ArrowLeftIcon size={14} /> : null}
          onClick={handleBack}
        >
          {isIntegratedWizard ? 'Back to Collateral' : 'Back to Dashboard'}
        </Button>
      }
      footerHint={isIntegratedWizard
        ? `Field Verification is optional and is stored against application ${appId} and the selected product ${appProdId}.`
        : `GPS verification is stored against application ${appId} and the selected product ${appProdId}.`}
    >
      {isLoadingApplication && <div className="aw-inline-alert aw-inline-alert--amber">Loading application details from the API...</div>}
      {applicationError && <div className="aw-inline-alert aw-inline-alert--red">{applicationError}</div>}

      <GpsPhotoVerification
        applicationProductDetailsId={appProdId}
        agentCustomerId={isLoadingApplication ? '' : appData?.fieldVerificationAgentCustomerId || ''}
        readOnly={controlsReadOnly}
        editState={applicationEditState}
        onUnsavedChange={setHasUnsavedGpsDrafts}
      />
    </WizardSectionLayout>
  );
}
