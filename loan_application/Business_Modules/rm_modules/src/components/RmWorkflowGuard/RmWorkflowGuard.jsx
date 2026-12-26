import { useEffect, useState } from 'react';
import { Navigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { getCurrentRMContext } from '../../utils/rmContext';
import { usePermissions } from '../../../../../Core/src/auth/permissions';
import {
  fetchCachedWorkflowRecord,
  getRmWizardEligibility,
  isApplicationOwnedByRm,
} from '../../utils/rmWorkflowEligibility';
import { isRmDownstreamStatus } from '../../utils/rmWorkflowStatus';
import { ROUTES } from '../../config/routeConfig';
import { useApplicationWizard } from '../../state/ApplicationWizardContext';
import './RmWorkflowGuard.css';

export default function RmWorkflowGuard({ children, allowDownstreamReadOnly = false }) {
  const { applicationId } = useParams();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const isViewMode = searchParams.get('mode') === 'view';
  const requestKey = `${applicationId || ''}:${isViewMode ? 'view' : 'edit'}`;
  const { can } = usePermissions();
  const wizard = useApplicationWizard();
  const hasApplicationViewPermission = can('APPLICATIONS.VIEW') || can('APPLICATIONS.EDIT');
  const [state, setState] = useState({ key: '', loading: true, allowed: false, forceView: false, reason: '' });

  useEffect(() => {
    let active = true;
    const rmId = getCurrentRMContext()?.rmId;
    const normalizedApplicationId = String(applicationId ?? '').trim();
    const hasValidApplicationId = /^\d+$/.test(normalizedApplicationId) && Number(normalizedApplicationId) > 0;

    if (!hasValidApplicationId) {
      setState({
        key: requestKey,
        loading: false,
        allowed: false,
        forceView: false,
        reason: 'Open Field Verification from an application with a valid application ID.',
      });
      return () => {
        active = false;
      };
    }

    fetchCachedWorkflowRecord({
      applicationId: normalizedApplicationId,
      fetcher: apiFetch,
      apiBase: API_BASE_URL,
    })
      .then((record) => {
        if (!active) return;
        const eligibility = getRmWizardEligibility(record, rmId);
        const ownedByRm = isApplicationOwnedByRm(record, rmId);
        const downstream = isRmDownstreamStatus(eligibility.status);
        setState({
          key: requestKey,
          loading: false,
          allowed: hasApplicationViewPermission && ownedByRm && (isViewMode || eligibility.allowed || (allowDownstreamReadOnly && downstream)),
          forceView: hasApplicationViewPermission && ownedByRm && allowDownstreamReadOnly && downstream && !isViewMode,
          reason: !hasApplicationViewPermission
            ? 'You do not have permission to view Field Verification.'
            : (ownedByRm ? eligibility.reason : 'This application is not assigned to the authenticated RM.'),
        });
      })
      .catch((error) => {
        if (!active) return;
        setState({
          key: requestKey,
          loading: false,
          allowed: false,
          forceView: false,
          reason: error.message || 'Unable to verify application workflow. Please return to the application queue.',
        });
      });

    return () => {
      active = false;
    };
  }, [allowDownstreamReadOnly, applicationId, hasApplicationViewPermission, isViewMode, requestKey]);

  if (state.loading || state.key !== requestKey) {
    return (
      <div className="rm-workflow-guard" role="status">
        Checking application workflow access…
      </div>
    );
  }

  if (wizard.isApplicationWizard && wizard.optionalStepId) {
    if (wizard.applicability.state === 'loading' || wizard.applicability.state === 'awaiting-product') {
      return (
        <div className="rm-workflow-guard" role="status">
          Resolving application applicability…
        </div>
      );
    }

    if (wizard.applicability.state !== 'resolved') {
      return (
        <div className="rm-workflow-guard rm-workflow-guard--blocked" role="alert">
          <h2>Application configuration could not be confirmed</h2>
          <p>{wizard.applicability.errors?.[0]?.message || 'The applicable wizard sections could not be resolved safely.'}</p>
          <button type="button" onClick={wizard.retry}>Retry</button>
        </div>
      );
    }

    if (!wizard.isOptionalStepApplicable) {
      const fallbackStep = wizard.getFallbackStep(wizard.optionalStepId);
      if (fallbackStep) {
        return (
          <Navigate
            to={wizard.buildStepPath(fallbackStep)}
            replace
            state={{ ...(location.state || {}), workflowGuardMessage: 'This wizard section is not applicable to the selected product.' }}
          />
        );
      }
    }
  }

  if (!state.allowed) {
    const fallbackRoute = location.state?.returnTo || ROUTES.PENDING_APPLICATIONS;
    return (
      <div className="rm-workflow-guard rm-workflow-guard--blocked" role="alert">
        <h2>Application is not ready for RM verification</h2>
        <p>{state.reason}</p>
        <Navigate to={fallbackRoute} replace state={{ workflowGuardMessage: state.reason }} />
      </div>
    );
  }

  if (state.forceView) {
    const viewParams = new URLSearchParams(location.search);
    viewParams.set('mode', 'view');
    return <Navigate to={{ pathname: location.pathname, search: `?${viewParams.toString()}` }} replace state={location.state} />;
  }

  return children;
}
