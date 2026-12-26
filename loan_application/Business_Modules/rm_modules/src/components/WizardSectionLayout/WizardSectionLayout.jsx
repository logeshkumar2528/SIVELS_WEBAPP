import Button from '../Button/Button';
import InfoBar from '../InfoBar/InfoBar';
import WizardProgress from '../WizardProgress/WizardProgress';
import iconMap from '../../config/iconMap';
import { useLocation, matchPath, useSearchParams } from 'react-router-dom';
import { useMemo, useEffect, useState } from 'react';
import { buildApplicationDisplayId, resolveApplicantName } from '../../pages/applicationWizard/flowUtils';
import { useApplicationDraftStore, useApplicationEditState } from '../../state/ApplicationDraftContext';
import { useApplicationWizard } from '../../state/ApplicationWizardContext';
import { formatDateTime } from '../../utils/dateHelper';
import ApplicationTopSummary from '../ApplicationTopSummary/ApplicationTopSummary';
import ApplicationLockBanner from '../ApplicationLockBanner/ApplicationLockBanner';
import './WizardSectionLayout.css';

function getPrimaryBranch(appData) {
  if (appData?.branch) return appData.branch;
  if (appData?.addressDetails?.applicant?.city) return appData.addressDetails.applicant.city;
  return 'Chennai Main Branch';
}

function formatSubmittedDate(value) {
  return formatDateTime(value, 'Not submitted');
}

export default function WizardSectionLayout({
  appId,
  applicationProductDetailsId = '',
  appData,
  steps,
  activeStep,
  title,
  subtitle,
  chip = 'Draft saved automatically',
  backLabel = 'Back',
  continueLabel = 'Save & Continue',
  onBack,
  onContinue,
  onStepClick,
  children,
  metaAction,
  footerNote = 'Draft changes are stored automatically in the browser.',
  footerHint,
  continueIcon = true,
  backIcon = true,
  showContinue = true,
  extraActions = null,
  headerAction = null,
  lockArea,
  showStepBadge = true,
}) {
  const ArrowRightIcon = iconMap['ArrowRight'];
  const ArrowLeftIcon = iconMap['ArrowLeft'];
  const ClockIcon = iconMap['Clock'];
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const wizard = useApplicationWizard();
  const isViewMode = searchParams.get('mode') === 'view';
  const { saveApplication, loadApplicationFromBackend } = useApplicationDraftStore();
  const effectiveSteps = wizard.isApplicationWizard ? wizard.steps : steps;
  const wizardStepId = effectiveSteps.find((step) => matchPath({ path: step.route, end: true }, location.pathname))?.id || '';
  const wizardApplicabilityBlocked = wizard.isApplicationWizard
    && wizardStepId !== 'application-details'
    && wizard.applicability.state !== 'resolved';
  const resolvedApplicationProductDetailsId = applicationProductDetailsId
    || searchParams.get('applicationProductDetailsId')
    || appData?.applicationProductDetailsId
    || appData?.ApplicationProductDetailsId
    || appData?.sections?.productDetails?.applicationProductDetailsId
    || appData?.productDetails?.applicationProductDetailsId
    || '';
  const serverEditState = useApplicationEditState(appId, resolvedApplicationProductDetailsId, lockArea);
  const applicantName = useMemo(() => resolveApplicantName(appData), [appData]);
  const [isHydrating, setIsHydrating] = useState(() => (!appData?._isHydrated || applicantName === 'Applicant') && Boolean(appId));
  // While hydration may still supply the product, a missing product is pending rather than
  // missing; both stay fail-closed. An ambiguous product gets its own explanation.
  const productIdentityMessage = appData?.productIdentityAmbiguous === true
    ? 'This customer has more than one application product, so the product for this application cannot be determined. Open the application from the applications list after its product has been identified.'
    : '';
  const editState = (!serverEditState.applicable || resolvedApplicationProductDetailsId)
    ? serverEditState
    : (isHydrating
      ? { ...serverEditState, loading: true, error: null }
      : (productIdentityMessage
        ? { ...serverEditState, error: productIdentityMessage, reason: productIdentityMessage, applicationReason: productIdentityMessage }
        : serverEditState));
  const documentReplacementIsAllowed = lockArea === 'documents'
    && editState.applicable
    && editState.loading === false
    && !editState.error
    && editState.canReplaceDocuments === true
    && ['ALL', 'REJECTED_ONLY'].includes(String(editState.documentReplacementScope || '').toUpperCase());
  const mutationPermissionPending = !isViewMode
    && editState.applicable
    && (
      editState.loading
      || Boolean(editState.error)
      || (lockArea === 'documents'
        ? !documentReplacementIsAllowed
        : editState.canEditApplication !== true)
    );
  const guardedContinue = async (...args) => {
    if (!onContinue) return;
    if (!isViewMode && mutationPermissionPending) return;
    if (wizardApplicabilityBlocked) return;
    return onContinue(...args);
  };

  const applicationDisplayId = useMemo(() => buildApplicationDisplayId(appData, appId), [appData, appId]);

  // Safe backend hydration for refresh/direct navigation if applicant data is missing or not hydrated
  useEffect(() => {
    let isMounted = true;

    async function hydrateCustomerIfNeeded() {
      const hydratedProductId = appData?.applicationProductDetailsId ?? appData?.ApplicationProductDetailsId;
      const hasMatchingProduct = !applicationProductDetailsId || Number(hydratedProductId) === Number(applicationProductDetailsId);
      if (appData?._isHydrated && applicantName !== 'Applicant' && hasMatchingProduct) {
        if (isMounted) setIsHydrating(false);
        return;
      }
      if (!appId) {
        if (isMounted) setIsHydrating(false);
        return;
      }

      setIsHydrating(true);
      try {
        await loadApplicationFromBackend(appId, false, applicationProductDetailsId);
      } catch (err) {
        console.warn('Silent hydration of customer record in WizardSectionLayout:', err);
      } finally {
        if (isMounted) {
          setIsHydrating(false);
        }
      }
    }

    hydrateCustomerIfNeeded();

    return () => {
      isMounted = false;
    };
  }, [appId, applicationProductDetailsId, appData?._isHydrated, appData?.applicationProductDetailsId, appData?.ApplicationProductDetailsId, applicantName, loadApplicationFromBackend]);

  const resolvedActiveStep = useMemo(() => {
    const matchedIndex = effectiveSteps.findIndex((step) => matchPath({ path: step.route, end: true }, location.pathname));
    return matchedIndex >= 0 ? matchedIndex + 1 : (activeStep || 1);
  }, [activeStep, effectiveSteps, location.pathname]);
  const displayedTitle = title.replace(/^Step\s+\d+\s*:/i, `Step ${resolvedActiveStep}:`);

  return (
    <div className="page-container aw-page-root compact-mode">
      <div className="aw-shell compact">
        <header className="ad-premium-header">
          <div className="ad-premium-header-top">
            <div className="ad-title-group">
              <div className="ad-icon-wrapper">
                {iconMap['FileText'] && (() => { const FileText = iconMap['FileText']; return <FileText size={20} strokeWidth={2.5} />; })()}
              </div>
              <div>
              <div className="ad-title-row">
                <h1 className="ad-page-title">{displayedTitle}</h1>
                {showStepBadge && <span className="ad-step-badge">Step {resolvedActiveStep} of {effectiveSteps.length}</span>}
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              {metaAction}
              {headerAction}
            </div>
          </div>

          <div className="ad-premium-header-bottom">
            <ApplicationTopSummary appData={appData} appId={appId} isHydrating={isHydrating} />
          </div>
        </header>

        <div className="panel aw-form-card">
          <div className="aw-form-body">
            <ApplicationLockBanner
              appId={appId}
              applicationProductDetailsId={resolvedApplicationProductDetailsId}
              area={lockArea}
              editState={editState}
            />
            {wizardApplicabilityBlocked && (
              <div className="aw-inline-alert aw-inline-alert--amber" role="status">
                <span>
                  {wizard.applicability.state === 'loading'
                    ? 'Resolving the applicable application sections…'
                    : (wizard.applicability.errors?.[0]?.message || 'The applicable application sections could not be confirmed safely.')}
                </span>
                <Button variant="secondary" size="sm" onClick={wizard.retry}>Retry</Button>
              </div>
            )}
            {children}
          </div>

        <div className="aw-form-footer">
          <div className="aw-footer-left">
            {onBack && (
              <Button
                variant="secondary"
                size="sm"
                icon={backIcon && ArrowLeftIcon ? <ArrowLeftIcon size={14} /> : null}
                onClick={onBack}
                style={{ backgroundColor: '#ffffff', color: '#0f172a', border: '1px solid #e2e8f0' }}
              >
                {backLabel}
              </Button>
            )}
          </div>

          <div className="aw-footer-actions">
            {extraActions}
            {showContinue && onContinue && (
              <Button
                variant="primary"
                size="sm"
                icon={continueIcon && ArrowRightIcon ? <ArrowRightIcon size={14} /> : null}
                iconPosition="right"
                 onClick={guardedContinue}
                 disabled={mutationPermissionPending || wizardApplicabilityBlocked}
              >
                {(isViewMode && continueLabel === 'Save & Continue') ? 'Next' : continueLabel}
              </Button>
            )}
          </div>
        </div>
      </div>
      </div>
    </div>
  );
}
