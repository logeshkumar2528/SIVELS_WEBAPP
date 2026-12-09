import { useState } from 'react';
import { AlertTriangle, CornerUpLeft, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getStoredRoleCode, getStoredUser } from '../../../../Core/src/auth/session';
import { buildOperationsRoute, getOperationsWorkflowRoute, ROUTES } from '../config/routeConfig';
import { extractWorkflowStatus } from '../../../../Core/src/utils/applicationWorkflowStatus';
import operationsWorkflowService, { getWorkflowApiErrorMessage } from '../services/operationsWorkflowService';
import operationsFurtherDisbursementService, { getFurtherDisbursementApiErrorMessage } from '../services/operationsFurtherDisbursementService';
import { useOperationsApplication } from '../context/OperationsApplicationContext';
import './OperationsWorkflowSteps.css';

export const OPERATIONS_WORKFLOW_STEPS = [
  { id: 'loan-basic-details', label: 'Loan Basic Details', route: ROUTES.MAKER_LOAN_BASIC_DETAILS },
  { id: 'fees', label: 'Fees', route: ROUTES.MAKER_FEES },
  { id: 'repayment-schedule', label: 'Repayment Schedule', route: ROUTES.MAKER_REPAYMENT_SCHEDULE },
  { id: 'covenants', label: 'Covenants', route: ROUTES.MAKER_COVENANTS },
  { id: 'lod-details', label: 'LOD', route: ROUTES.MAKER_LOD_DETAILS },
  { id: 'mandate-details', label: 'Mandate Details', route: ROUTES.MAKER_MANDATE_DETAILS },
  { id: 'cheque-details', label: 'Cheque Details', route: ROUTES.MAKER_CHEQUE_DETAILS },
];

const FURTHER_DISBURSEMENT_WORKFLOW_STEPS = OPERATIONS_WORKFLOW_STEPS.filter(
  (step) => step.id !== 'lod-details',
);

export default function OperationsWorkflowSteps({
  activeStepId,
  applicationId,
  onNavigate,
  completedStepIds = [],
  skippedStepIds = [],
  roleCode,
  onReturnStateChange,
}) {
  const navigate = useNavigate();
  const {
    application,
    workflow,
    roleCode: contextRoleCode,
    checkerCanEdit,
    refreshCheckerQueue,
    refreshWorkflow,
    applicationProductDetailsId,
    mode,
    requestId,
    furtherDisbursementEligibility,
    furtherDisbursementEligibilityStatus,
    furtherDisbursementEligibilityError,
  } = useOperationsApplication();
  const currentRoleCode = roleCode || getStoredRoleCode(['MAKER', 'CHECKER']);
  const isChecker = String(currentRoleCode || contextRoleCode || '').trim().toUpperCase() === 'CHECKER';
  const isFurtherDisbursement = mode === 'FURTHER_DISBURSEMENT';
  const workflowSteps = isFurtherDisbursement
    ? FURTHER_DISBURSEMENT_WORKFLOW_STEPS
    : OPERATIONS_WORKFLOW_STEPS;
  const [returnModalOpen, setReturnModalOpen] = useState(false);
  const [returnRemarks, setReturnRemarks] = useState('');
  const [returnedSteps, setReturnedSteps] = useState([]);
  const [returnState, setReturnState] = useState({ status: 'idle', error: '' });
  const completedSteps = new Set(Array.isArray(completedStepIds) ? completedStepIds : []);
  const skippedSteps = new Set(Array.isArray(skippedStepIds) ? skippedStepIds : []);
  const workflowStatusCode = String(
    workflow?.workflowStatusCode
      || workflow?.WorkflowStatusCode
      || workflow?.workflow?.workflowStatusCode
      || '',
  ).trim().toUpperCase();
  const canReturn = isChecker && checkerCanEdit && workflowStatusCode === 'CHECKER_IN_PROGRESS';
  const returnStepOptions = [
    ['LOAN_BASIC', 'Loan Basic Details'],
    ['FEES', 'Fees'],
    ['SCHEDULE', 'Repayment Schedule'],
    ['COVENANTS', 'Covenants'],
    ['MANDATE', 'Mandate Details'],
    ['CHEQUE', 'Cheque Details'],
  ];

  const toggleReturnedStep = (stepCode) => {
    setReturnedSteps((current) => current.includes(stepCode)
      ? current.filter((value) => value !== stepCode)
      : [...current, stepCode]);
  };

  const submitReturn = async () => {
    if (!canReturn || returnState.status === 'loading') return;
    const agentCustomerId = application?.agentCustomerId || application?.AgentCustomerId || applicationId;
    const applicationProductDetailsId = application?.applicationProductDetailsId
      || application?.ApplicationProductDetailsId
      || workflow?.applicationProductDetailsId
      || workflow?.ApplicationProductDetailsId;
    if (!agentCustomerId || !applicationProductDetailsId) {
      setReturnState({ status: 'error', error: 'Application customer and product identifiers are required.' });
      return;
    }
    if (!returnRemarks.trim()) {
      setReturnState({ status: 'error', error: 'Return remarks are required.' });
      return;
    }

    setReturnState({ status: 'loading', error: '' });
    onReturnStateChange?.(true);
    try {
      const storedUser = getStoredUser(['MAKER', 'CHECKER']) || getStoredUser() || {};
      const reviewedBy = Number(storedUser?.operationsUserId ?? storedUser?.OperationsUserId ?? storedUser?.staffId ?? storedUser?.userId);
      if (mode === 'FURTHER_DISBURSEMENT' && requestId) {
        await operationsFurtherDisbursementService.reviewRequest({
          operationsFurtherDisbursementRequestId: Number(requestId),
          approve: false,
          reviewRemarks: returnRemarks.trim(),
          ...(Number.isFinite(reviewedBy) && reviewedBy > 0 ? { reviewedBy } : {}),
        });
      } else {
        await operationsWorkflowService.returnToMaker({
          agentCustomerId,
          applicationProductDetailsId,
          remarks: returnRemarks.trim(),
          ...(returnedSteps.length ? { returnedSteps } : {}),
        });
      }
      const refreshed = await refreshWorkflow();
      const refreshedStatus = extractWorkflowStatus(refreshed || {});
      const expectedReturnStatuses = mode === 'FURTHER_DISBURSEMENT'
        ? ['RETURNED', 'RETURNED_TO_MAKER']
        : ['RETURNED_TO_MAKER'];
      if (!expectedReturnStatuses.includes(String(refreshedStatus?.workflowStatusCode || '').trim().toUpperCase())) {
        throw new Error('The backend did not confirm RETURNED_TO_MAKER. Refresh and retry.');
      }
      await refreshCheckerQueue({ force: true });
      setReturnState({ status: 'success', error: '' });
      setReturnModalOpen(false);
      setReturnRemarks('');
      setReturnedSteps([]);
      navigate(ROUTES.CHECKER_PENDING_APPLICATIONS);
    } catch (error) {
      setReturnState({ status: 'error', error: mode === 'FURTHER_DISBURSEMENT'
        ? getFurtherDisbursementApiErrorMessage(error, 'Unable to return the request to Maker.')
        : getWorkflowApiErrorMessage(error, 'Unable to return the application to Maker.') });
    } finally {
      onReturnStateChange?.(false);
    }
  };

  return (
    <>
      <nav
        className={[
          'operations-workflow-steps',
          isFurtherDisbursement ? 'operations-workflow-steps--further-disbursement' : '',
        ].join(' ').trim()}
        aria-label="Application workflow steps"
      >
        {workflowSteps.map((step, index) => {
        const route = getOperationsWorkflowRoute(step.route, currentRoleCode);
        const isActive = step.id === activeStepId;
        const isCompleted = !isActive && completedSteps.has(step.id);
        const isSkipped = skippedSteps.has(step.id);
        return (
          <button
            key={step.id}
            type="button"
            className={[
              'operations-workflow-step',
              isActive ? 'is-active' : '',
              isCompleted ? 'is-completed' : '',
              isSkipped ? 'is-skipped' : '',
              !isActive && !isCompleted && !isSkipped ? 'is-pending' : '',
            ].join(' ').trim()}
            aria-current={isActive ? 'step' : undefined}
            aria-label={`${index + 1}. ${step.label}${isSkipped ? ' (skipped)' : isCompleted ? ' (completed)' : isActive ? ' (current)' : ''}`}
            disabled={!route}
            onClick={() => {
              if (!route || isActive) return;
              if (onNavigate) {
                onNavigate(route);
                return;
              }
                navigate(buildOperationsRoute(route, {
                  applicationId,
                  applicationProductDetailsId: applicationProductDetailsId || application?.applicationProductDetailsId,
                  mode,
                  requestId,
                }));
            }}
          >
            <span className="operations-workflow-step-number">{index + 1}</span>
            <span className="operations-workflow-step-label">{step.label}</span>
          </button>
          );
        })}
      </nav>
      {isFurtherDisbursement
        && (furtherDisbursementEligibility?.otcHoldBlocksDisbursement === true
          || furtherDisbursementEligibilityStatus === 'error') && (
        <div className="operations-workflow-otc-alert" role="alert">
          {furtherDisbursementEligibility?.blockReason
            || furtherDisbursementEligibility?.BlockReason
            || furtherDisbursementEligibilityError
            || 'Further Disbursement eligibility is unavailable. Refresh before continuing.'}
        </div>
      )}
      {canReturn && (
        <div className="operations-checker-review-actions">
          <button type="button" className="operations-checker-return-button" onClick={() => { setReturnState({ status: 'idle', error: '' }); setReturnModalOpen(true); }}>
            <CornerUpLeft size={15} aria-hidden="true" /> Return to Maker
          </button>
        </div>
      )}
      {returnModalOpen && (
        <div className="operations-checker-return-overlay" role="presentation">
          <div className="operations-checker-return-modal" role="dialog" aria-modal="true" aria-labelledby="operations-checker-return-title">
            <header className="operations-checker-return-modal__header">
              <div>
                <p className="operations-checker-return-modal__eyebrow">CHECKER REVIEW</p>
                <h2 id="operations-checker-return-title">Return to Maker</h2>
              </div>
              <button type="button" className="operations-checker-return-modal__close" onClick={() => setReturnModalOpen(false)} disabled={returnState.status === 'loading'} aria-label="Close return dialog">
                <X size={18} aria-hidden="true" />
              </button>
            </header>
            <div className="operations-checker-return-modal__body">
              <p className="operations-checker-return-modal__hint">Explain the correction required. Selecting steps is optional guidance for Maker.</p>
              <label className="operations-checker-return-field">
                <span>Remarks <strong>*</strong></span>
                <textarea value={returnRemarks} onChange={(event) => setReturnRemarks(event.target.value)} rows={4} disabled={returnState.status === 'loading'} placeholder="Enter correction remarks" />
              </label>
              <fieldset className="operations-checker-return-steps" disabled={returnState.status === 'loading'}>
                <legend>Correction guidance (optional)</legend>
                <div className="operations-checker-return-steps__grid">
                  {returnStepOptions.map(([code, label]) => (
                    <label key={code}>
                      <input type="checkbox" checked={returnedSteps.includes(code)} onChange={() => toggleReturnedStep(code)} />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              {returnState.error && <p className="operations-checker-return-error" role="alert"><AlertTriangle size={15} aria-hidden="true" /> {returnState.error}</p>}
            </div>
            <footer className="operations-checker-return-modal__footer">
              <button type="button" className="operations-checker-return-button operations-checker-return-button--secondary" onClick={() => setReturnModalOpen(false)} disabled={returnState.status === 'loading'}>Cancel</button>
              <button type="button" className="operations-checker-return-button" onClick={submitReturn} disabled={returnState.status === 'loading' || !returnRemarks.trim()}>
                {returnState.status === 'loading' ? 'Returning…' : 'Confirm Return'}
              </button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
