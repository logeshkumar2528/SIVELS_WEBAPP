import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { matchPath, useLocation, useParams, useSearchParams } from 'react-router-dom';
import {
  APPLICATION_WIZARD_STEPS,
  getWizardActiveStepByPath,
  getWizardStepIndex,
} from '../config/applicationWizard';
import { buildApplicationRoute, ROUTES } from '../config/routeConfig';
import {
  createApplicationApplicabilityLoadingState,
  resolveApplicationApplicability,
} from '../../../../Core/src/services/applicationApplicabilityService';
import { useApplicationDraftStore } from './ApplicationDraftContext';

const ApplicationWizardContext = createContext(null);
const OPTIONAL_STEP_IDS = new Set(['collateral', 'field-verification']);

function positiveId(value) {
  const numeric = Number(value);
  return Number.isInteger(numeric) && numeric > 0 ? numeric : null;
}

function getValue(record, ...keys) {
  if (!record || typeof record !== 'object') return undefined;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && record[key] !== '') return record[key];
  }
  return undefined;
}

function isWizardPath(pathname) {
  return APPLICATION_WIZARD_STEPS.some((step) => matchPath({ path: step.route, end: true }, pathname));
}

function isFieldVerificationPath(pathname) {
  return Boolean(matchPath({ path: ROUTES.FIELD_VERIFICATION_FOR_APPLICATION, end: true }, pathname));
}

function buildIdentity(appId, appData, requestedProductId) {
  const customerId = positiveId(
    getValue(appData, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId') || appId
  );
  const applicationProductDetailsId = positiveId(
    requestedProductId
    || getValue(appData, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
    || getValue(appData?.sections?.productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
  );
  const loanProductId = positiveId(
    getValue(appData, 'loanProductId', 'LoanProductId')
    || getValue(appData, 'loanProduct')
    || getValue(appData?.sections?.productDetails, 'loanProductId', 'LoanProductId')
  );
  return {
    agentCustomerId: customerId,
    applicationProductDetailsId,
    loanProductId,
    productIdentityAmbiguous: appData?.productIdentityAmbiguous === true,
  };
}

function deriveSteps(applicability) {
  if (applicability?.state !== 'resolved') {
    return APPLICATION_WIZARD_STEPS.map((step) => (
      OPTIONAL_STEP_IDS.has(step.id)
        ? { ...step, applicabilityState: applicability?.state || 'loading' }
        : step
    ));
  }

  const collateralApplicable = applicability.collateral?.isCollateralRequired === true;
  const fieldVerificationApplicable = applicability.fieldVerification?.applicable === true;
  return APPLICATION_WIZARD_STEPS.filter((step) => (
    (step.id !== 'collateral' || collateralApplicable)
    && (step.id !== 'field-verification' || fieldVerificationApplicable)
  ));
}

function getOptionalStepIdByPath(pathname) {
  const match = APPLICATION_WIZARD_STEPS.find((step) => (
    OPTIONAL_STEP_IDS.has(step.id) && matchPath({ path: step.route, end: true }, pathname)
  ));
  return match?.id || null;
}

export function ApplicationWizardProvider({ children }) {
  const location = useLocation();
  const { applicationId: routeApplicationId } = useParams();
  const [searchParams] = useSearchParams();
  const { applications, getApplication, loadApplicationFromBackend } = useApplicationDraftStore();
  const appId = String(routeApplicationId || '').trim();
  const requestedProductId = searchParams.get('applicationProductDetailsId') || '';
  const appData = useMemo(
    () => (appId ? getApplication(appId) : null),
    [appId, applications, getApplication],
  );
  const rawCustomerId = getValue(
    appData,
    'agentCustomerId',
    'AgentCustomerId',
    'customerId',
    'CustomerId'
  ) || appId;
  const rawApplicationProductDetailsId = requestedProductId
    || getValue(appData, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
    || getValue(appData?.sections?.productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
    || '';
  const rawLoanProductId = getValue(appData, 'loanProductId', 'LoanProductId')
    || getValue(appData, 'loanProduct')
    || getValue(appData?.sections?.productDetails, 'loanProductId', 'LoanProductId')
    || '';
  const productIdentityAmbiguous = appData?.productIdentityAmbiguous === true;
  const requestedProductIdNumber = positiveId(requestedProductId);
  const hydratedProductId = positiveId(
    getValue(appData, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
    || getValue(appData?.sections?.productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
  );
  const hasHydratedRequestedProduct = Boolean(appData?._isHydrated)
    && (!requestedProductIdNumber || hydratedProductId === requestedProductIdNumber);
  const identity = useMemo(
    () => buildIdentity(
      appId,
      {
        agentCustomerId: rawCustomerId,
        applicationProductDetailsId: rawApplicationProductDetailsId,
        loanProductId: rawLoanProductId,
        productIdentityAmbiguous,
      },
      requestedProductId,
    ),
    [appId, productIdentityAmbiguous, rawApplicationProductDetailsId, rawCustomerId, rawLoanProductId, requestedProductId],
  );
  const identityKey = [
    appId,
    identity.agentCustomerId || '',
    identity.applicationProductDetailsId || '',
    identity.loanProductId || '',
    identity.productIdentityAmbiguous ? 'ambiguous' : 'identified',
    hasHydratedRequestedProduct ? 'hydrated' : 'pending',
  ].join(':');
  const [retryNonce, setRetryNonce] = useState(0);
  const [applicability, setApplicability] = useState(() => createApplicationApplicabilityLoadingState(identity));
  const staleRecoveryRef = useRef({ identityKey: '', attempts: 0 });

  useEffect(() => {
    let active = true;
    const isPersistedApplication = /^\d+$/.test(appId) && Number(appId) > 0;

    if (!isPersistedApplication) {
      setApplicability({
        ...createApplicationApplicabilityLoadingState(identity),
        state: 'awaiting-product',
        overallState: 'awaiting-product',
        errors: [{ code: 'APPLICATION_NOT_PERSISTED', message: 'Save the application product before resolving applicable sections.', status: null }],
      });
      return () => { active = false; };
    }

    if (!hasHydratedRequestedProduct) {
      setApplicability(createApplicationApplicabilityLoadingState(identity));
      loadApplicationFromBackend(appId, false, requestedProductId || null).catch(() => null);
      return () => { active = false; };
    }

    if (identity.productIdentityAmbiguous) {
      setApplicability({
        ...createApplicationApplicabilityLoadingState(identity),
        state: 'conflict',
        overallState: 'conflict',
        errors: [{ code: 'AMBIGUOUS_APPLICATION_PRODUCT', message: 'The selected application has conflicting product identity data.', status: null }],
      });
      return () => { active = false; };
    }

    setApplicability(createApplicationApplicabilityLoadingState(identity));
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    resolveApplicationApplicability(identity, { signal: controller?.signal })
      .then((result) => {
        const staleSessionFailure = result?.state === 'request-failure'
          && result?.errors?.[0]?.code === 'STALE_APPLICATION_APPLICABILITY_SESSION';
        if (active && staleSessionFailure) {
          if (staleRecoveryRef.current.identityKey !== identityKey) {
            staleRecoveryRef.current = { identityKey, attempts: 1 };
            setRetryNonce((value) => value + 1);
            return;
          }
        } else if (active) {
          staleRecoveryRef.current = { identityKey: '', attempts: 0 };
        }
        if (active) setApplicability(result);
      })
      .catch((error) => {
        if (!active) return;
        setApplicability({
          ...createApplicationApplicabilityLoadingState(identity),
          state: 'request-failure',
          overallState: 'request-failure',
          errors: [{ code: error?.code || 'APPLICATION_APPLICABILITY_FAILED', message: error?.message || 'Unable to resolve application applicability.', status: error?.status ?? null }],
        });
      });

    return () => {
      active = false;
      controller?.abort();
    };
  }, [appId, hasHydratedRequestedProduct, identity, identityKey, loadApplicationFromBackend, requestedProductId, retryNonce]);

  const steps = useMemo(() => deriveSteps(applicability), [applicability]);
  const isApplicationWizard = isWizardPath(location.pathname)
    && (!isFieldVerificationPath(location.pathname) || searchParams.get('flow') === 'wizard');
  const activeStep = useMemo(
    () => getWizardActiveStepByPath(location.pathname, steps),
    [location.pathname, steps],
  );

  const getStep = useCallback((stepId) => steps.find((step) => step.id === stepId) || null, [steps]);
  const getNextStep = useCallback((stepId) => {
    if (applicability.state !== 'resolved') return null;
    const index = steps.findIndex((step) => step.id === stepId);
    return index >= 0 ? steps[index + 1] || null : null;
  }, [applicability.state, steps]);
  const getPreviousStep = useCallback((stepId) => {
    if (applicability.state !== 'resolved') return null;
    const index = steps.findIndex((step) => step.id === stepId);
    return index > 0 ? steps[index - 1] || null : null;
  }, [applicability.state, steps]);
  const getFallbackStep = useCallback((stepId) => {
    const staticIndex = getWizardStepIndex(stepId);
    if (staticIndex < 0) return steps[0] || null;
    const previous = [...steps].reverse().find((step) => {
      const index = getWizardStepIndex(step.id);
      return index >= 0 && index < staticIndex;
    });
    if (previous) return previous;
    return steps.find((step) => getWizardStepIndex(step.id) > staticIndex) || steps[0] || null;
  }, [steps]);
  const buildStepPath = useCallback((step, options = {}) => {
    if (!step?.route || !appId) return '';
    const productId = options.productId ?? identity.applicationProductDetailsId ?? requestedProductId;
    return buildApplicationRoute(step.route, appId, productId, {
      mode: options.mode ?? searchParams.get('mode') ?? '',
      flow: options.flow ?? searchParams.get('flow') ?? (isApplicationWizard ? 'wizard' : ''),
    });
  }, [appId, identity.applicationProductDetailsId, isApplicationWizard, requestedProductId, searchParams]);
  const retry = useCallback(() => setRetryNonce((value) => value + 1), []);
  const optionalStepId = getOptionalStepIdByPath(location.pathname);
  const isOptionalStepApplicable = optionalStepId
    ? steps.some((step) => step.id === optionalStepId)
    : true;

  const value = useMemo(() => ({
    appData,
    identity,
    applicability,
    steps,
    activeStep,
    isApplicationWizard,
    optionalStepId,
    isOptionalStepApplicable,
    getStep,
    getNextStep,
    getPreviousStep,
    getFallbackStep,
    buildStepPath,
    retry,
  }), [
    activeStep,
    appData,
    applicability,
    buildStepPath,
    getFallbackStep,
    getNextStep,
    getPreviousStep,
    getStep,
    identity,
    isApplicationWizard,
    isOptionalStepApplicable,
    optionalStepId,
    retry,
    steps,
  ]);

  return <ApplicationWizardContext.Provider value={value}>{children}</ApplicationWizardContext.Provider>;
}

export function useApplicationWizard() {
  const context = useContext(ApplicationWizardContext);
  if (!context) throw new Error('useApplicationWizard must be used within ApplicationWizardProvider');
  return context;
}

export function useOptionalApplicationWizard() {
  return useContext(ApplicationWizardContext);
}

