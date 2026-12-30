/**
 * ApplicationReview.jsx
 * --------------------
 * Credit Manager application workspace.
 *
 * Renders the exact Back Office Customer Verification workspace (all 16 steps) so the Credit
 * Manager sees and can correct everything the Back Office entered. Differences from the Back
 * Office view:
 *   - Saves are attributed to the logged-in Credit Manager (acting identity).
 *   - Back Office-only workflow actions (Return to RM, Send to Credit Manager) are hidden; Step 16
 *     "Final Action" shows the Credit Manager decision panel instead.
 *   - Every section has an Edit / Approve / Reject bar. Sections are read-only until "Edit" is clicked.
 *   - Reject (section or document) flags the item for the Back Office instead of sending it to the RM.
 *     Flags and section approvals are saved on the server per application (useReviewSections); flags
 *     are sent with "Return to Back Office", and the application can only be approved once every
 *     section is approved.
 *
 * Route: /credit/applications/:customerId
 */

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import iconMap from '../../../back_office/src/back-office/config/iconMap';
import CustomerVerification, {
  CREDIT_REVIEW_SECTIONS,
  resolveReviewSectionId,
} from '../../../back_office/src/back-office/pages/CustomerVerification/CustomerVerification';
import VerificationReportPdf from '../../../back_office/src/back-office/components/VerificationReportPdf/VerificationReportPdf';
import { useVerificationWorkspace } from '../../../back_office/src/back-office/hooks/useVerificationWorkspace';
import ApprovedDocumentsViewer, {
  DOC_TYPES,
} from '../../../../Core/src/features/approval-documents/components/ApprovedDocumentsViewer';
import approvalDocumentService, {
  resolveApplicationProductDetailsId,
} from '../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import { setActingIdentity } from '../../../back_office/src/back-office/auth/authStorage';
import {
  RETURN_ITEM_STATUS,
  getAttentionSections,
  mapCreditReturnItem,
} from '../../../back_office/src/back-office/mappers/creditReturnMapper';
import { getReturnItemStep } from '../../../back_office/src/back-office/config/creditReturnFields';
import '../../../back_office/src/back-office/pages/SubmitToCredit/SubmitToCredit.css';
import '../styles/creditManager.css';
import creditManagerService from '../api/creditManagerService';
import backOfficeService from '../../../back_office/src/back-office/api/backOfficeService';
import { getCreditManagerAuth, getCreditManagerId } from '../auth/authStorage';
import { usePermissions } from '../../../../Core/src/auth/permissions';
import { ROUTES } from '../config/routeConfig';
import { useCreditApplications } from '../context/CreditApplicationsContext';
import {
  CM_STATUS,
  CM_STATUS_META,
  CREDIT_DECISION,
  CREDIT_DECISION_META,
  isCreditManagerIncomingWorkflow,
  isCreditManagerHistoricalApprovedWorkflow,
  isCreditManagerPendingWorkflow,
  isCreditManagerReviewWorkflow,
  mapApprovalEscalation,
  mapApprovalLimit,
  mapCreditDecision,
} from '../mappers/creditMapper';
import CreditDecisionModal, { DECISION_ACTIONS, getErrorMessage } from '../components/CreditDecisionModal';
import ReturnIssuesList from '../components/ReturnIssuesList';
import {
  ApprovalRangeNote,
  EscalationBanner,
  EscalationHistoryCard,
  limitExceededReason,
} from '../components/ApprovalEscalation';
import SectionReviewBar from '../components/SectionReviewBar';
import { useReviewSections } from '../hooks/useReviewSections';
import { getApplicationNo, parseDate } from '../utils/formatters';
import { extractApiErrorMessage } from '../../../../Core/src/utils/apiErrorHandler';
import { extractWorkflowStatus } from '../../../../Core/src/utils/applicationWorkflowStatus';

function normalizeIdentityPart(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  return /^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, '') : text;
}

function formatRupees(amount) {
  const num = Number(amount);
  if (amount === null || amount === undefined || amount === '' || isNaN(num)) return '—';
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function formatDateTime(value) {
  const date = parseDate(value);
  if (!date) return '—';
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getPendingEscalation(value) {
  if (!value || typeof value !== 'object') return null;
  const sources = [
    value,
    value.value,
    value.Value,
    value.data,
    value.Data,
    value.result,
    value.Result,
    value.workflow,
    value.Workflow,
  ];
  return sources.find((source) => source?.pendingEscalation || source?.PendingEscalation)?.pendingEscalation ||
    sources.find((source) => source?.pendingEscalation || source?.PendingEscalation)?.PendingEscalation ||
    null;
}

export function getCreditDecisionEligibility({ workflowStatusCode, legacyStatus, pendingEscalation }) {
  const hasDetailedStatus = Boolean(workflowStatusCode);
  const isIncoming = workflowStatusCode === 'CM_APPROVAL_PENDING';
  const isReviewInProgress = isCreditManagerReviewWorkflow(workflowStatusCode);
  const isPending = hasDetailedStatus
    ? isCreditManagerPendingWorkflow(workflowStatusCode)
    : Number(legacyStatus) === CM_STATUS.PENDING;
  const isWaitingForAnotherRole = Boolean(pendingEscalation?.isWaitingForAnotherRole);
  const canCurrentUserApprove = pendingEscalation?.canCurrentUserApprove === true;

  return {
    isPending,
    isIncoming,
    isWaitingForAnotherRole,
    canCurrentUserApprove,
    canWork:
      isPending &&
      !isIncoming &&
      !isWaitingForAnotherRole &&
      (!hasDetailedStatus || isReviewInProgress || canCurrentUserApprove),
  };
}

function expectedTransitionCodes(actionKey) {
  switch (actionKey) {
    case 'APPROVE':
      return ['CREDIT_APPROVED_MAKER_PENDING'];
    case 'REJECT':
      return ['APPLICATION_REJECTED'];
    case 'RETURN':
      return ['RETURNED_TO_BO_CORRECTION_PENDING'];
    default:
      return [];
  }
}

function useCreditManagerActingIdentity() {
  const identity = useMemo(() => {
    const auth = getCreditManagerAuth();
    const id = Number(auth?.creditManagerId);
    return id > 0 ? { id, name: auth?.name || '', role: auth?.role || 'CreditManager' } : null;
  }, []);

  // Set synchronously so the workspace's first render already resolves the Credit Manager.
  useState(() => setActingIdentity(identity));

  useEffect(() => {
    setActingIdentity(identity);
    return () => setActingIdentity(null);
  }, [identity]);
}

function PendingFlagsCard({ flags, onRemove, onReturn, canReturn, canEdit }) {
  const TrashIcon = iconMap['Trash2'];
  const RotateCcwIcon = iconMap['RotateCcw'];

  return (
    <div className="stc-submit-card">
      <div className="cm-issues-card-head">
        <h3 className="stc-docs-section-title" style={{ margin: 0 }}>Flagged for Back Office (not sent yet)</h3>
        <span className="stc-customer-sub">
          {flags.length} item{flags.length === 1 ? '' : 's'} · sent when you click Return to Back Office
        </span>
      </div>
      <ul className="cm-issues-list">
        {flags.map((item, index) => (
          <li key={`${item.sectionCode}-${item.fieldKey}-${item.fieldLabel}`}>
            <div>
              <strong>{item.sectionName} › {item.fieldLabel}</strong>
              <p>{item.issue}</p>
            </div>
            <button
              type="button"
              onClick={() => onRemove(index)}
              disabled={!canEdit}
              aria-label={`Remove ${item.fieldLabel}`}
            >
              {TrashIcon && <TrashIcon size={15} />}
            </button>
          </li>
        ))}
      </ul>
      {canReturn && (
        <div className="cm-decision-actions">
          <button type="button" className="stc-btn-doc cm-btn-return" onClick={onReturn}>
            {RotateCcwIcon && <RotateCcwIcon size={15} />}
            <span>Return to Back Office with {flags.length} flag{flags.length === 1 ? '' : 's'}</span>
          </button>
        </div>
      )}
    </div>
  );
}

function SectionChecklistCard({ review, onOpenSection }) {
  const sections = review.applicableSections || CREDIT_REVIEW_SECTIONS;
  return (
    <div className="stc-submit-card">
      <div className="cm-issues-card-head">
        <h3 className="stc-docs-section-title" style={{ margin: 0 }}>Section Review</h3>
        <span className="stc-customer-sub">
          {review.approvedCount} of {review.totalSections} sections approved
        </span>
      </div>
      <ul className="cm-section-checklist">
        {sections.map((section) => {
          const status = review.getStatus(section.id);
          return (
            <li key={section.id}>
              <button type="button" onClick={() => onOpenSection(section.visibleNum)}>
                <span className="cm-section-bar-num">{section.visibleNum}</span>
                <span className="cm-section-checklist-title">{section.title}</span>
                <span className={`cm-step-status cm-step-status--${(status || 'pending').toLowerCase()}`}>
                  {status === 'APPROVED' ? '✓ Approved' : status === 'FLAGGED' ? '⚑ Rejected' : 'Pending'}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function CreditDecisionPanel({
  isPending,
  review,
  onOpenSection,
  pendingFlags,
  onRemoveFlag,
  latestDecision,
  latestReturn,
  latestReturnItems,
  awaitingReviewSections,
  loading,
  error,
  successMessage,
  onDismissSuccess,
  synchronizationWarning,
  onAction,
  onViewDocument,
  onDownloadDocument,
  identifierWarning,
  onDismissIdentifierWarning,
  approvalLimit = null,
  approvalCheck = null,
  sanctionedAmount = null,
  pendingEscalation = null,
  escalations = [],
  workflowStatusName = null,
  finalApprovalConfirmed = false,
  decisionProductMatches = false,
  canStartReview = false,
  startingReview = false,
  onStartReview,
  applicabilityResolved = false,
  canWork = isPending,
}) {
  const { can } = usePermissions();
  const canDecide = can('CREDIT.APPROVE');
  const CheckCircleIcon = iconMap['CheckCircle'];
  const XCircleIcon = iconMap['XCircle'];
  const RotateCcwIcon = iconMap['RotateCcw'];
  const AlertCircleIcon = iconMap['AlertCircle'];
  const EyeIcon = iconMap['Eye'];
  const DownloadIcon = iconMap['Download'];
  const FileTextIcon = iconMap['FileText'];
  const ArrowRightIcon = iconMap['ArrowRight'];

  const isDecisionComplete = useMemo(() => {
    if (
      !finalApprovalConfirmed ||
      !decisionProductMatches ||
      !latestDecision ||
      latestDecision.decision !== CREDIT_DECISION.APPROVED
    ) return false;
    const amount = Number(latestDecision.sanctionedLoanAmount);
    const roi = latestDecision.sanctionedROI;
    const tenure = Number(latestDecision.sanctionedTenureMonths);
    return (
      Number.isFinite(amount) &&
      amount > 0 &&
      roi !== null &&
      roi !== undefined &&
      roi !== '' &&
      Number.isFinite(Number(roi)) &&
      Number.isFinite(tenure) &&
      tenure > 0
    );
  }, [latestDecision, finalApprovalConfirmed, decisionProductMatches]);
  const XIcon = iconMap['X'];
  const acceptedCount = latestReturnItems.filter((item) => item.itemStatus === RETURN_ITEM_STATUS.ACCEPTED).length;
  const awaitingReviewCount = awaitingReviewSections.reduce((sum, s) => sum + s.count, 0);
  const allSectionsApproved = applicabilityResolved
    && review.approvedCount === review.totalSections;
  const isWaitingForAnotherRole = Boolean(pendingEscalation?.isWaitingForAnotherRole);
  const canAct = canWork && canDecide && !isWaitingForAnotherRole;
  const limitReason = limitExceededReason(approvalCheck);
  const approvalCheckUnavailable =
    !approvalCheck ||
    approvalCheck.loading ||
    approvalCheck.amount == null ||
    Number(approvalCheck.amount) !== Number(sanctionedAmount);
  const approveBlockedReason = !applicabilityResolved
    ? 'Application applicability is not resolved. Review actions remain locked.'
    : approvalCheck?.loading
    ? 'Checking your approval limit…'
    : approvalCheckUnavailable
    ? 'Approval limit confirmation is not available for the current sanctioned amount.'
    : limitReason
    ? limitReason
    : awaitingReviewCount
    ? `Review and accept ${awaitingReviewCount} Back Office resolution${awaitingReviewCount === 1 ? '' : 's'} first.`
    : pendingFlags.length
      ? 'Some sections are rejected. Return the application to the Back Office, or clear the flags first.'
      : !allSectionsApproved
        ? `Approve every section first (${review.approvedCount} of ${review.totalSections} approved).`
        : '';

  return (
    <div className="cm-decision-panel">
      {successMessage && (
        <div className="cm-success-banner" role="status">
          {CheckCircleIcon && <CheckCircleIcon size={18} />}
          <span>{successMessage}</span>
          <button type="button" onClick={onDismissSuccess} aria-label="Dismiss">
            {XIcon && <XIcon size={16} />}
          </button>
        </div>
      )}

      {error && <div className="cm-form-alert" role="alert">{error}</div>}

      {synchronizationWarning && (
        <div className="cm-form-alert" role="alert">
          {AlertCircleIcon && <AlertCircleIcon size={16} />}
          <span>{synchronizationWarning}</span>
        </div>
      )}

      {identifierWarning && (
        <div className="cm-form-alert" role="alert" style={{ marginBottom: 12 }}>
          {AlertCircleIcon && <AlertCircleIcon size={16} />}
          <span>{identifierWarning}</span>
          {onDismissIdentifierWarning && (
            <button
              type="button"
              onClick={onDismissIdentifierWarning}
              aria-label="Dismiss warning"
              style={{ marginLeft: 'auto', background: 'none', border: 'none', cursor: 'pointer', color: 'inherit' }}
            >
              {XIcon && <XIcon size={14} />}
            </button>
          )}
        </div>
      )}

      {awaitingReviewSections.length > 0 && (
        <div className="crp-strip" role="region" aria-label="Back Office resolutions awaiting review">
          <div className="crp-strip-head">
            <span className="crp-indicator" aria-hidden="true" />
            <strong>
              Resubmitted to Credit Manager · {awaitingReviewCount} Back Office resolution
              {awaitingReviewCount === 1 ? '' : 's'} awaiting your review
            </strong>
          </div>
          <div className="crp-strip-sections">
            {awaitingReviewSections.map((section) => (
              <button
                key={section.stepId}
                type="button"
                className="crp-strip-btn"
                onClick={() => onOpenSection(section.visibleNum)}
              >
                <span className="crp-indicator" aria-hidden="true" />
                <span className="crp-strip-num">{section.visibleNum}</span>
                <span>{section.sectionName}</span>
                <span className="crp-strip-count">{section.count}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {isPending && <SectionChecklistCard review={review} onOpenSection={onOpenSection} />}

      {pendingFlags.length > 0 && (
        <PendingFlagsCard
          flags={pendingFlags}
          onRemove={onRemoveFlag}
          canReturn={canAct}
          canEdit={canAct}
          onReturn={() => onAction(DECISION_ACTIONS.RETURN)}
        />
      )}

      <EscalationHistoryCard escalations={escalations} />

      {latestReturnItems.length > 0 && (
        <div className="stc-submit-card">
          <div className="cm-issues-card-head">
            <h3 className="stc-docs-section-title" style={{ margin: 0 }}>Sections Rejected in Last Return</h3>
            <span className="stc-customer-sub">
              Returned on {formatDateTime(latestReturn?.decidedAt)} ·{' '}
              {acceptedCount} of {latestReturnItems.length} accepted
            </span>
          </div>
          <ReturnIssuesList items={latestReturnItems} />
        </div>
      )}

      <div className="stc-submit-card">
        <h3 className="stc-docs-section-title" style={{ margin: 0 }}>Credit Manager Decision</h3>

        {isPending ? (
          <>
            {workflowStatusName && (
              <div className="stc-submit-info-box" role="status">
                Current workflow status: <strong>{workflowStatusName}</strong>
              </div>
            )}
            {canStartReview && (
              <div className="cm-decision-actions">
                <button type="button" className="stc-btn-doc cm-btn-forward" onClick={onStartReview} disabled={startingReview}>
                  {startingReview ? 'Starting Review…' : 'Start Credit Review'}
                </button>
              </div>
            )}
            <EscalationBanner
              escalation={pendingEscalation}
              remarks={escalations.find((item) => item.isPending)?.remarks}
            />
            {!isWaitingForAnotherRole && !canStartReview && (
              <div className="stc-submit-info-box">
                {AlertCircleIcon && <AlertCircleIcon size={18} style={{ flexShrink: 0 }} />}
                <div>
                  Open each section and use <strong>Edit</strong>, <strong>Approve</strong> or{' '}
                  <strong>Reject</strong> at the top. Rejected sections are sent together with{' '}
                  <strong>Return to Back Office</strong>. The application can be approved once every section is
                  approved and the amount is within your approval range; otherwise <strong>Forward</strong> it to an
                  approving authority.
                </div>
              </div>
            )}
            <ApprovalRangeNote limit={canAct ? approvalLimit : null} />
            {isWaitingForAnotherRole ? (
              <p className="cm-approve-blocked" data-testid="forwarded-read-only">
                This application has been forwarded to {pendingEscalation?.toRoleName || 'another role'} and is
                read-only for you.
              </p>
            ) : canAct && !canStartReview ? (
              <>
                {approveBlockedReason && <p className="cm-approve-blocked">{approveBlockedReason}</p>}
                <div className="cm-decision-actions">
                  <button
                    type="button"
                    className="stc-btn-doc cm-btn-approve"
                    onClick={() => onAction(DECISION_ACTIONS.APPROVE)}
                    disabled={!!approveBlockedReason}
                    title={approveBlockedReason || undefined}
                  >
                    {CheckCircleIcon && <CheckCircleIcon size={15} />}
                    <span>Approve</span>
                  </button>
                  <button type="button" className="stc-btn-doc cm-btn-reject" onClick={() => onAction(DECISION_ACTIONS.REJECT)}>
                    {XCircleIcon && <XCircleIcon size={15} />}
                    <span>Reject</span>
                  </button>
                  <button type="button" className="stc-btn-doc cm-btn-return" onClick={() => onAction(DECISION_ACTIONS.RETURN)}>
                    {RotateCcwIcon && <RotateCcwIcon size={15} />}
                    <span>Return to Back Office</span>
                  </button>
                  <button
                    type="button"
                    className="stc-btn-doc cm-btn-forward"
                    onClick={() => onAction(DECISION_ACTIONS.FORWARD)}
                  >
                    {ArrowRightIcon && <ArrowRightIcon size={15} />}
                    <span>Forward</span>
                  </button>
                </div>
              </>
            ) : (
              <p className="cm-approve-blocked">
                {canDecide
                  ? 'This application is not currently assigned to you for a Credit Manager decision.'
                  : "Your role can review this application but can't record a credit decision."}
              </p>
            )}
          </>
        ) : latestDecision ? (
          <div className="cm-decision-summary">
            <div className="cm-decision-summary-head">
              <span className={`stc-pill ${CREDIT_DECISION_META[latestDecision.decision]?.className || 'stc-pill--progress'}`}>
                {CREDIT_DECISION_META[latestDecision.decision]?.label || latestDecision.decision || 'Decision'}
              </span>
              <span className="stc-customer-sub">Decided on {formatDateTime(latestDecision.decidedAt)}</span>
            </div>
            {latestDecision.decision === CREDIT_DECISION.APPROVED && (
              <div className="stc-summary-grid">
                <div className="stc-summary-item">
                  <span className="stc-summary-label">Sanctioned Amount</span>
                  <span className="stc-summary-value stc-summary-value--highlight">
                    {formatRupees(latestDecision.sanctionedLoanAmount)}
                  </span>
                </div>
                <div className="stc-summary-item">
                  <span className="stc-summary-label">Sanctioned ROI</span>
                  <span className="stc-summary-value">
                    {latestDecision.sanctionedROI != null ? `${latestDecision.sanctionedROI}% p.a.` : '—'}
                  </span>
                </div>
                <div className="stc-summary-item">
                  <span className="stc-summary-label">Sanctioned Tenure</span>
                  <span className="stc-summary-value">
                    {latestDecision.sanctionedTenureMonths != null ? `${latestDecision.sanctionedTenureMonths} Months` : '—'}
                  </span>
                </div>
              </div>
            )}
            {latestDecision.conditions && (
              <p className="cm-decision-text"><strong>Conditions:</strong> {latestDecision.conditions}</p>
            )}
            {latestDecision.remarks && (
              <p className="cm-decision-text"><strong>Remarks:</strong> {latestDecision.remarks}</p>
            )}
          </div>
        ) : (
          <p className="stc-customer-sub" style={{ margin: 0 }}>
            {loading ? 'Loading decision...' : 'This application is not awaiting a Credit Manager decision.'}
          </p>
        )}
      </div>

      {finalApprovalConfirmed && decisionProductMatches && latestDecision?.decision === CREDIT_DECISION.APPROVED && (
        <div className="stc-submit-card cm-approved-docs-card">
          <div className="cm-issues-card-head" style={{ marginBottom: 16 }}>
            <div>
              <h3 className="stc-docs-section-title" style={{ margin: 0 }}>Approved Documents</h3>
            </div>
          </div>

          {!isDecisionComplete && (
            <div className="cm-form-alert" role="alert" style={{ marginBottom: 16 }}>
              The approved decision is missing required financial terms (sanctioned loan amount, interest rate, or tenure). Document viewing and generation are disabled.
            </div>
          )}

          <div
            className="cm-approved-docs-grid"
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))',
              gap: '16px',
            }}
          >
            {/* 1. Sanction Letter Card */}
            <div
              className="cm-approved-doc-card"
              style={{
                border: '1px solid #e2e8f0',
                borderRadius: '8px',
                padding: '16px',
                background: '#ffffff',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '8px' }}>
                  {FileTextIcon && <FileTextIcon size={18} color="#0F7A4C" />}
                  <strong style={{ fontSize: '15px', color: '#0f172a' }}>Sanction Letter</strong>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '8px' }}>
                <button
                  type="button"
                  className="stc-btn-doc"
                  onClick={() => onViewDocument && onViewDocument(DOC_TYPES.SANCTION_LETTER)}
                  disabled={!isDecisionComplete}
                  title={!isDecisionComplete ? 'Decision terms incomplete' : 'View Sanction Letter'}
                  style={{ flex: 1, justifyContent: 'center' }}
                >
                  {EyeIcon && <EyeIcon size={14} />}
                  <span>View</span>
                </button>
                <button
                  type="button"
                  className="stc-btn-doc cm-btn-approve"
                  onClick={() => onDownloadDocument && onDownloadDocument(DOC_TYPES.SANCTION_LETTER)}
                  disabled={!isDecisionComplete}
                  title={!isDecisionComplete ? 'Decision terms incomplete' : 'Download Sanction Letter PDF'}
                  style={{ flex: 1, justifyContent: 'center' }}
                >
                  {DownloadIcon && <DownloadIcon size={14} />}
                  <span>Download</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      )}
    </div>
  );
}

export default function ApplicationReview() {
  const { customerId } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const { applications, refetch: refetchQueue } = useCreditApplications();
  useCreditManagerActingIdentity();
  const selectedApplicationProductDetailsId = searchParams.get('applicationProductDetailsId') || null;
  const customerApplications = useMemo(
    () => applications.filter((app) => String(app.agentCustomerId) === String(customerId)),
    [applications, customerId]
  );
  const queueApp = useMemo(() => {
    if (selectedApplicationProductDetailsId) {
      const selectedProductId = normalizeIdentityPart(selectedApplicationProductDetailsId);
      return customerApplications.find((app) => (
        normalizeIdentityPart(app.applicationProductDetailsId) === selectedProductId
      )) || null;
    }

    // Without an explicit product, only a single unambiguous customer record
    // may be used. Never select the first product for a multi-product customer.
    return customerApplications.length === 1 ? customerApplications[0] : null;
  }, [customerApplications, selectedApplicationProductDetailsId]);

  const [showReport, setShowReport] = useState(false);
  const [activeAction, setActiveAction] = useState(null);
  const [rtrTerms, setRtrTerms] = useState({ loading: false, amount: null, roi: null, tenure: null });
  const [successMessage, setSuccessMessage] = useState('');
  const [decisions, setDecisions] = useState([]);
  const [returnItems, setReturnItems] = useState([]);
  const [decisionLoading, setDecisionLoading] = useState(true);
  const [decisionError, setDecisionError] = useState('');
  const [identifierWarning, setIdentifierWarning] = useState('');
  const [approvalLimit, setApprovalLimit] = useState(null);
  const [escalations, setEscalations] = useState([]);
  const [approvalCheck, setApprovalCheck] = useState(null);
  const [startingReview, setStartingReview] = useState(false);
  const [confirmedWorkflow, setConfirmedWorkflow] = useState(null);
  const [decisionLock, setDecisionLock] = useState(false);
  const [synchronizationWarning, setSynchronizationWarning] = useState('');
  const [loanClassification, setLoanClassification] = useState(null);
  const [applicableReviewSections, setApplicableReviewSections] = useState([]);
  const [applicabilityResolved, setApplicabilityResolved] = useState(false);
  const [fiExempt, setFiExempt] = useState(null);
  const isUnsecured =
    loanClassification?.status === 'RESOLVED' && loanClassification?.typeCode === 'UNSEC';

  const handleClassificationChange = useCallback((classification) => {
    setLoanClassification(classification);
  }, []);

  const handleApplicabilityChange = useCallback((applicability) => {
    const resolved = applicability?.state === 'resolved';
    const sections = resolved && Array.isArray(applicability.sections)
      ? applicability.sections
      : [];
    setApplicabilityResolved(resolved && sections.length > 0);
    setApplicableReviewSections(sections);
  }, []);

  useEffect(() => {
    setLoanClassification(null);
    setConfirmedWorkflow(null);
    setDecisionLock(false);
    setSynchronizationWarning('');
    setApplicableReviewSections([]);
    setApplicabilityResolved(false);
    setFiExempt(null);
  }, [customerId, selectedApplicationProductDetailsId]);

  useEffect(() => {
    let cancelled = false;
    const requestedProductId = selectedApplicationProductDetailsId || queueApp?.applicationProductDetailsId;
    if (!customerId || !requestedProductId) {
      setFiExempt(null);
      return () => { cancelled = true; };
    }

    backOfficeService.getApplicationReadiness(customerId)
      .then((readiness) => {
        if (cancelled) return;
        const readinessProductId = normalizeIdentityPart(
          readiness?.applicationProductDetailsId
          ?? readiness?.ApplicationProductDetailsId,
        );
        const selectedProductId = normalizeIdentityPart(requestedProductId);
        if (!readinessProductId || readinessProductId !== selectedProductId) {
          setFiExempt(null);
          return;
        }
        const value = readiness?.fiExempt ?? readiness?.FiExempt;
        setFiExempt(typeof value === 'boolean' ? value : null);
      })
      .catch(() => {
        if (!cancelled) setFiExempt(null);
      });

    return () => { cancelled = true; };
  }, [customerId, selectedApplicationProductDetailsId, queueApp?.applicationProductDetailsId]);

  const review = useReviewSections(
    customerId,
    isUnsecured,
    applicableReviewSections,
    applicabilityResolved,
    fiExempt,
  );
  const { flags: pendingFlags, setFlags: setPendingFlags, addFlag } = review;

  const { verificationData } = useVerificationWorkspace(
    customerId,
    selectedApplicationProductDetailsId || queueApp?.applicationProductDetailsId || null,
  );
  const coApplicants = useMemo(() => {
    return Array.isArray(verificationData?.coApplicants)
      ? verificationData.coApplicants
      : [];
  }, [verificationData]);

  const [docViewerState, setDocViewerState] = useState({
    isOpen: false,
    docType: DOC_TYPES.SANCTION_LETTER,
    autoDownload: false,
  });

  const handleViewDocument = useCallback((docType) => {
    setDocViewerState({
      isOpen: true,
      docType: docType || DOC_TYPES.SANCTION_LETTER,
      autoDownload: false,
    });
  }, []);

  const handleDownloadDocument = useCallback((docType) => {
    setDocViewerState({
      isOpen: true,
      docType: docType || DOC_TYPES.SANCTION_LETTER,
      autoDownload: true,
    });
  }, []);

  const handleCloseDocViewer = useCallback(() => {
    setDocViewerState((prev) => ({ ...prev, isOpen: false, autoDownload: false }));
  }, []);

  const ShieldCheckIcon = iconMap['ShieldCheck'];
  const AlertTriangleIcon = iconMap['AlertTriangle'];
  const XIcon = iconMap['X'];

  const loadDecisions = useCallback(async () => {
    if (!customerId) return false;
    setDecisionLoading(true);
    setDecisionError('');
    let successful = true;
    const [decisionRes, itemsRes] = await Promise.allSettled([
      creditManagerService.getCreditDecisions(customerId),
      creditManagerService.getCreditReturnItems(customerId),
    ]);
    if (decisionRes.status === 'fulfilled') {
      setDecisions(decisionRes.value.map(mapCreditDecision).filter(Boolean));
    } else if (decisionRes.reason?.response?.status === 404) {
      setDecisions([]);
    } else {
      successful = false;
      setDecisionError(getErrorMessage(decisionRes.reason, 'Unable to load credit decisions.'));
    }
    if (itemsRes.status !== 'fulfilled') successful = false;
    setReturnItems(
      itemsRes.status === 'fulfilled' ? itemsRes.value.map(mapCreditReturnItem).filter(Boolean) : []
    );
    setDecisionLoading(false);
    return successful;
  }, [customerId]);

  useEffect(() => {
    loadDecisions();
  }, [loadDecisions]);

  const loadApprovalState = useCallback(async () => {
    if (!customerId) return false;
    const [limitRes, escalationRes] = await Promise.allSettled([
      creditManagerService.getMyApprovalLimit({ agentCustomerId: customerId }),
      creditManagerService.getApprovalEscalations(customerId),
    ]);
    if (limitRes.status === 'fulfilled') {
      setApprovalLimit(mapApprovalLimit(limitRes.value));
    } else {
      console.warn('[ApplicationReview] Unable to load the approval limit:', limitRes.reason);
      setApprovalLimit(null);
    }
    setEscalations(
      escalationRes.status === 'fulfilled' ? escalationRes.value.map(mapApprovalEscalation).filter(Boolean) : []
    );
    return limitRes.status === 'fulfilled' && escalationRes.status === 'fulfilled';
  }, [customerId]);

  useEffect(() => {
    loadApprovalState();
  }, [loadApprovalState]);

  const applicationProductDetailsId =
    selectedApplicationProductDetailsId ||
    verificationData?.applicationProductDetailsId ||
    queueApp?.applicationProductDetailsId ||
    (customerApplications.length <= 1 ? resolveApplicationProductDetailsId(verificationData) : null) ||
    null;

  const isApproveOpen = activeAction?.key === 'APPROVE';
  const hasVerificationData = Boolean(verificationData);
  useEffect(() => {
    let cancelled = false;
    const empty = { loading: false, amount: null, roi: null, tenure: null };
    if (!applicationProductDetailsId) {
      setRtrTerms({ ...empty, loading: !hasVerificationData });
      return undefined;
    }
    setRtrTerms((prev) => ({ ...prev, loading: true }));
    approvalDocumentService
      .getLoanObligationsSummary(applicationProductDetailsId, 0)
      .then((summary) => {
        if (cancelled) return;
        setRtrTerms({
          loading: false,
          amount: summary?.proposedLoanAmount ?? summary?.ProposedLoanAmount ?? null,
          roi: summary?.proposedROI ?? summary?.ProposedROI ?? summary?.proposedRoi ?? null,
          tenure: summary?.proposedTenureMonths ?? summary?.ProposedTenureMonths ?? null,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        if (err?.response?.status !== 404) {
          console.error('[ApplicationReview] Failed to load RTR proposed loan terms:', err);
        }
        setRtrTerms(empty);
      });
    return () => {
      cancelled = true;
    };
  }, [isApproveOpen, applicationProductDetailsId, hasVerificationData]);

  useEffect(() => {
    const amount = Number(rtrTerms.amount);
    if (rtrTerms.loading) {
      setApprovalCheck((prev) => prev || { loading: true });
      return undefined;
    }
    if (!(amount > 0)) {
      setApprovalCheck(null);
      return undefined;
    }
    let cancelled = false;
    setApprovalCheck((prev) => (prev && !prev.loading && prev.amount === amount ? prev : { loading: true }));
    creditManagerService
      .getMyApprovalLimit({ amount, agentCustomerId: customerId })
      .then((raw) => {
        if (cancelled) return;
        const limit = mapApprovalLimit(raw);
        setApprovalCheck({
          loading: false,
          amount,
          outcome: limit?.outcome || null,
          message: limit?.message || '',
          maximumApprovalAmount: limit?.maximumApprovalAmount ?? null,
        });
      })
      .catch((err) => {
        if (cancelled) return;
        // The backend checks the limit again on approve, so the modal works without this preview.
        console.warn('[ApplicationReview] Unable to check the approval limit:', err);
        setApprovalCheck(null);
      });
    return () => {
      cancelled = true;
    };
  }, [rtrTerms.loading, rtrTerms.amount, customerId]);

  const queueWorkflowStatus = extractWorkflowStatus(queueApp);
  const detailWorkflowStatus = extractWorkflowStatus(verificationData);
  const workflowStatus = confirmedWorkflow?.status || (queueWorkflowStatus.hasDetailedWorkflowStatus
    ? queueWorkflowStatus
    : detailWorkflowStatus);
  const workflowStatusCode = workflowStatus.workflowStatusCode;
  const workflowStatusName = workflowStatus.workflowStatusName;
  const status = Number(queueApp?.status ?? verificationData?.overallStatus);
  const pendingEscalation = confirmedWorkflow?.pendingEscalation || queueApp?.pendingEscalation || approvalLimit?.pendingEscalation || null;
  const decisionEligibility = getCreditDecisionEligibility({
    workflowStatusCode,
    legacyStatus: workflowStatus.legacyStatus ?? status,
    pendingEscalation,
  });
  const isPending = decisionEligibility.isPending;
  const canStartReview = isCreditManagerIncomingWorkflow(workflowStatusCode);
  const statusMeta = CM_STATUS_META[status];
  const selectedProductIdentity = normalizeIdentityPart(applicationProductDetailsId);
  const latestDecision = selectedProductIdentity
    ? decisions.find((decision) => (
      normalizeIdentityPart(decision?.applicationProductDetailsId) === selectedProductIdentity
    )) || null
    : null;
  const decisionProductMatches = Boolean(
    selectedProductIdentity &&
    latestDecision?.applicationProductDetailsId != null &&
    normalizeIdentityPart(latestDecision.applicationProductDetailsId) === selectedProductIdentity
  );
  const finalApprovalConfirmed = Boolean(
    decisionProductMatches &&
    latestDecision?.decision === CREDIT_DECISION.APPROVED &&
    isCreditManagerHistoricalApprovedWorkflow(
      workflowStatusCode,
      workflowStatus.operationsStatus
    )
  );
  const latestReturn = decisions.find((d) => d.decision === CREDIT_DECISION.RETURNED) || null;
  const latestReturnItems = useMemo(() => {
    if (!latestReturn) return [];
    if (latestReturn.id == null) return returnItems;
    return returnItems.filter((item) => String(item.decisionId) === String(latestReturn.id));
  }, [latestReturn, returnItems]);
  const openReturnItemCount = latestReturnItems.filter((item) => item.itemStatus === RETURN_ITEM_STATUS.OPEN).length;
  const applicableReviewIds = useMemo(
    () => new Set(review.applicableSections.map((section) => Number(section.id))),
    [review.applicableSections]
  );
  const awaitingReviewSections = useMemo(
    () => getAttentionSections(returnItems, 'CreditManager')
      .filter((section) => applicableReviewIds.has(Number(section.stepId))),
    [returnItems, applicableReviewIds]
  );
  const awaitingReviewBySection = useMemo(() => {
    const counts = {};
    returnItems.forEach((item) => {
      if (item.itemStatus !== RETURN_ITEM_STATUS.RESUBMITTED) return;
      const sectionId = resolveReviewSectionId(getReturnItemStep(item).stepId);
      if (!applicableReviewIds.has(Number(sectionId))) return;
      counts[sectionId] = (counts[sectionId] || 0) + 1;
    });
    return counts;
  }, [returnItems, applicableReviewIds]);
  const isResubmitted = isPending && latestDecision?.decision === CREDIT_DECISION.RETURNED;
  const canWork = !decisionLock && decisionEligibility.canWork;

  const handleStartReview = async () => {
    if (startingReview || !canStartReview || !customerId) return;
    const auth = getCreditManagerAuth();
    const actorId = Number(auth?.creditManagerId);
    if (!actorId) {
      setDecisionError('Your Credit Manager session has expired. Please log in again.');
      return;
    }
    setStartingReview(true);
    setDecisionError('');
    try {
      const response = await creditManagerService.startCreditReview(customerId, {
        performedByUserId: actorId,
        performedByRole: auth?.role || 'CreditManager',
        remarks: 'Started Credit Manager review',
      });
      const transitionStatus = extractWorkflowStatus(response);
      const refreshedApplications = await refetchQueue();
      const refreshedApplication = Array.isArray(refreshedApplications)
        ? refreshedApplications.find((item) => String(item.agentCustomerId) === String(customerId))
        : null;
      const refreshedStatus = extractWorkflowStatus(refreshedApplication);
      const confirmedStatus = transitionStatus.hasDetailedWorkflowStatus ? transitionStatus : refreshedStatus;
      if (confirmedStatus.workflowStatusCode !== 'CM_REVIEW_IN_PROGRESS') {
        throw new Error('The server did not confirm Credit Manager Review In Progress. Please refresh and retry.');
      }
      setSuccessMessage(confirmedStatus.workflowStatusName || 'Credit Manager review started.');
    } catch (err) {
      setDecisionError(extractApiErrorMessage(err, 'Unable to start Credit Manager review.'));
    } finally {
      setStartingReview(false);
    }
  };

  const handleBack = useCallback(() => {
    // 1. Priority: Validated originating queue route from navigation state
    const origin = location.state?.from;
    const validQueues = [
      ROUTES.RECEIVED,
      ROUTES.PENDING,
      ROUTES.ESCALATED,
      ROUTES.WAITING,
      ROUTES.APPROVED,
      ROUTES.REJECTED,
      `/credit${ROUTES.RECEIVED}`,
      `/credit${ROUTES.PENDING}`,
      `/credit${ROUTES.ESCALATED}`,
      `/credit${ROUTES.WAITING}`,
      `/credit${ROUTES.APPROVED}`,
      `/credit${ROUTES.REJECTED}`,
    ];

    if (typeof origin === 'string' && validQueues.includes(origin)) {
      navigate(origin);
      return;
    }

    // 2. Fallback: Resolve destination from application's existing status
    if (status === CM_STATUS.APPROVED) {
      navigate(ROUTES.APPROVED);
      return;
    }
    if (status === CM_STATUS.REJECTED) {
      navigate(ROUTES.REJECTED);
      return;
    }
    if (status === CM_STATUS.PENDING) {
      navigate(ROUTES.PENDING);
      return;
    }

    // 3. Final fallback: Received Applications route
    navigate(ROUTES.RECEIVED);
  }, [location.state, navigate, status]);

  const goToStep = (visibleStep) => {
    const next = new URLSearchParams(searchParams);
    next.set('step', String(Number(visibleStep)));
    setSearchParams(next);
  };
  const handleDecisionValidationFailure = (failedChecks) => {
    const fiCheck = (Array.isArray(failedChecks) ? failedChecks : []).find((check) => {
      const code = String(check?.code || '').trim().toUpperCase();
      return code === 'PROPERTY_FI' || code === 'OFFICE_FI' || code === 'RESIDENCE_FI';
    });
    if (!fiCheck) return;
    const target = review.applicableSections.find((section) => (
      String(section.sectionCode || '').trim().toUpperCase() === String(fiCheck.code || '').trim().toUpperCase()
    ));
    if (target?.apiDisplayStepNo) goToStep(target.apiDisplayStepNo);
  };
  const sectionReview = {
    canEdit: canWork,
    getStatus: review.getStatus,
    approve: review.approve,
    unapprove: review.unapprove,
    renderBar: ({ section, isEditing, onToggleEdit, onReject, compact = false, hideEdit = false, hideStatus = false, hideApprovalActions = false, hideApprovalCheckbox = false, useApprovalCheckbox = true, hideReject = true, iconOnlyReject = false }) => (
      <SectionReviewBar
        section={section}
        status={review.getStatus(section.id)}
        flagCount={pendingFlags.filter((flag) => flag.stepId === section.id).length}
        awaitingReviewCount={awaitingReviewBySection[section.id] || 0}
        isEditing={isEditing}
        canEdit={canWork}
        hideEdit={hideEdit}
        compact={compact}
         hideStatus={hideStatus}
         hideApprovalActions={hideApprovalActions}
         hideApprovalCheckbox={hideApprovalCheckbox}
         useApprovalCheckbox={useApprovalCheckbox}
         hideReject={hideReject}
         iconOnlyReject={iconOnlyReject}
        onToggleEdit={onToggleEdit}
        onApprove={() => canWork && review.approve(section.id)}
        onUnapprove={() => canWork && review.unapprove(section.id)}
        onReject={() => canWork && onReject()}
        onClearFlags={() => canWork && review.clearSectionFlags(section.id)}
      />
    ),
  };

  const handleSectionFlag = (step, { returnNow = false } = {}) => {
    if (!canWork) return;
    addFlag(step);
    if (returnNow && canWork) setActiveAction(DECISION_ACTIONS.RETURN);
  };

  const handleAcceptReturnItem = async (item, reviewRemarks) => {
    if (!canWork) throw new Error('This application is not currently assigned to you for a Credit Manager decision.');
    const creditManagerId = getCreditManagerId();
    if (!creditManagerId) throw new Error('Your Credit Manager session has expired. Please log in again.');
    await creditManagerService.acceptCreditReturnItem(item.id, {
      reviewedByUserId: Number(creditManagerId),
      reviewedByRole: 'CreditManager',
      reviewRemarks,
    });
    setSuccessMessage(`${item.sectionName} › ${item.fieldLabel}: resolution accepted.`);
    await loadDecisions();
  };

  const creditReturn = {
    items: returnItems,
    reload: loadDecisions,
    canAct: canWork,
    onAccept: handleAcceptReturnItem,
  };

  const handleDecisionSubmit = async (action, payload) => {
    setSynchronizationWarning('');
    const currentEligibility = getCreditDecisionEligibility({
      workflowStatusCode,
      legacyStatus: workflowStatus.legacyStatus ?? status,
      pendingEscalation,
    });
    if (decisionLock || !currentEligibility.canWork) {
      throw new Error('This application is not currently assigned to you for a Credit Manager decision.');
    }

    const latestApplications = await refetchQueue();
    if (!Array.isArray(latestApplications)) {
      throw new Error('Unable to confirm the latest application workflow. Refresh and retry.');
    }
    const latestApplication = latestApplications.find(
      (item) => String(item.agentCustomerId) === String(customerId)
    );
    const latestWorkflow = extractWorkflowStatus(latestApplication);
    const latestEscalation = latestApplication?.pendingEscalation || pendingEscalation;
    const latestEligibility = getCreditDecisionEligibility({
      workflowStatusCode: latestWorkflow.workflowStatusCode,
      legacyStatus: latestWorkflow.legacyStatus ?? latestApplication?.status,
      pendingEscalation: latestEscalation,
    });
    if (!latestEligibility.canWork) {
      throw new Error('This application is no longer assigned to you for a Credit Manager decision.');
    }

    let result;
    try {
      result = await action.call(customerId, payload);
    } catch (err) {
      if (err?.response?.status === 409) {
        await Promise.allSettled([refetchQueue(), loadDecisions(), loadApprovalState()]);
      }
      throw err;
    }

    const responseWorkflow = extractWorkflowStatus(result);
    const responseEscalation = getPendingEscalation(result);
    const expectedCodes = expectedTransitionCodes(action?.key);
    const isForward = action?.key === 'FORWARD';

    const refreshResults = await Promise.allSettled([
      refetchQueue(),
      review.reload(),
      loadDecisions(),
      loadApprovalState(),
    ]);
    const queueRefresh = refreshResults[0].status === 'fulfilled' ? refreshResults[0].value : undefined;
    const reviewRefresh = refreshResults[1].status === 'fulfilled' ? refreshResults[1].value : false;
    const decisionRefresh = refreshResults[2].status === 'fulfilled' ? refreshResults[2].value : false;
    const approvalRefresh = refreshResults[3].status === 'fulfilled' ? refreshResults[3].value : false;
    const refreshedApplication = Array.isArray(queueRefresh)
      ? queueRefresh.find((item) => String(item.agentCustomerId) === String(customerId))
      : null;
    const refreshedWorkflow = extractWorkflowStatus(refreshedApplication);
    const confirmedStatus = responseWorkflow.hasDetailedWorkflowStatus ? responseWorkflow : refreshedWorkflow;
    const confirmedEscalation = responseEscalation || refreshedApplication?.pendingEscalation || null;
    const transitionIsValid = isForward
      ? isCreditManagerPendingWorkflow(confirmedStatus.workflowStatusCode) &&
        confirmedStatus.workflowStatusCode !== 'CM_APPROVAL_PENDING' &&
        (Boolean(confirmedEscalation) || confirmedStatus.workflowStatusCode !== 'CM_REVIEW_IN_PROGRESS')
      : expectedCodes.includes(confirmedStatus.workflowStatusCode);

    setActiveAction(null);
    setDecisionLock(true);

    if (!transitionIsValid) {
      setConfirmedWorkflow({ status: confirmedStatus, pendingEscalation: confirmedEscalation });
      setDecisionError(
        `The server returned an unexpected workflow state${confirmedStatus.workflowStatusName ? `: ${confirmedStatus.workflowStatusName}` : ''}. Refresh before taking another action.`
      );
      setSuccessMessage('');
      return;
    }

    setConfirmedWorkflow(
      Array.isArray(queueRefresh) ? null : { status: confirmedStatus, pendingEscalation: confirmedEscalation }
    );
    setSuccessMessage(
      result?.message ||
        (isForward
          ? `Application forwarded to ${result?.toRoleName || confirmedEscalation?.toRoleName || 'the approving authority'}.`
          : action.successMessage)
    );
    const refreshFailed =
      refreshResults.some((result) => result.status === 'rejected') ||
      [queueRefresh, reviewRefresh, decisionRefresh, approvalRefresh].some(
        (value) => value === false || value === undefined
      );
    setSynchronizationWarning(
      refreshFailed
        ? 'The workflow transition was confirmed, but some application details could not be synchronized. Refresh before continuing.'
        : ''
    );

    if (action?.key === 'APPROVE') {
      try {
        await approvalDocumentService.generateLoanIdentifier(customerId);
        setIdentifierWarning('');
      } catch (idErr) {
        console.warn('[ApplicationReview] Loan identifier generation failed after approval:', idErr);
        setIdentifierWarning(
          'Application approved successfully, but official Loan Identifier generation encountered a network issue. You can retry generating identifiers from the Approved Documents section.'
        );
      }
    }
  };

  return (
    <div className="cm-workspace">
      {review.error && (
        <div className="cm-form-alert" role="alert">
          <span>{review.error}</span>
        </div>
      )}

      <CustomerVerification
        viewerRole="CreditManager"
        onBack={handleBack}
        backLabel="Back to Applications"
        onCreditManagerFlag={handleSectionFlag}
        sectionReview={sectionReview}
        creditReturn={creditReturn}
        onClassificationChange={handleClassificationChange}
        onApplicabilityChange={handleApplicabilityChange}
        finalActionsSlot={
          <CreditDecisionPanel
            isPending={isPending}
            review={review}
            onOpenSection={goToStep}
            pendingFlags={pendingFlags}
            onRemoveFlag={(index) => canWork && setPendingFlags((prev) => prev.filter((_, i) => i !== index))}
            latestDecision={latestDecision}
            latestReturn={latestReturn}
            latestReturnItems={latestReturnItems}
            awaitingReviewSections={awaitingReviewSections}
            loading={decisionLoading}
            error={decisionError}
            successMessage={successMessage}
            onDismissSuccess={() => setSuccessMessage('')}
            synchronizationWarning={synchronizationWarning}
            onAction={setActiveAction}
            onViewDocument={handleViewDocument}
            onDownloadDocument={handleDownloadDocument}
            identifierWarning={identifierWarning}
            onDismissIdentifierWarning={() => setIdentifierWarning('')}
            approvalLimit={approvalLimit}
            approvalCheck={approvalCheck}
            sanctionedAmount={rtrTerms.amount}
            pendingEscalation={pendingEscalation}
            escalations={escalations}
            workflowStatusName={workflowStatusName}
            finalApprovalConfirmed={finalApprovalConfirmed}
            decisionProductMatches={decisionProductMatches}
            canStartReview={canStartReview}
            startingReview={startingReview}
            onStartReview={handleStartReview}
            applicabilityResolved={applicabilityResolved && (review.totalSections > 0 || fiExempt === true)}
            canWork={canWork}
          />
        }
      />

      {showReport && (
        <div className="stc-modal-overlay" role="dialog" aria-modal="true">
          <div className="stc-modal-window">
            <div className="stc-modal-header">
              <h3>Back Office Verification &amp; Underwriting Report</h3>
              <button
                type="button"
                className="stc-modal-close-btn"
                onClick={() => setShowReport(false)}
                aria-label="Close modal"
              >
                {XIcon && <XIcon size={20} />}
              </button>
            </div>
            <div className="stc-modal-body">
              <VerificationReportPdf customerId={customerId} showActions={true} onClose={() => setShowReport(false)} />
            </div>
          </div>
        </div>
      )}

      {docViewerState.isOpen && (
        <ApprovedDocumentsViewer
          isOpen={docViewerState.isOpen}
          onClose={handleCloseDocViewer}
          initialDocument={docViewerState.docType}
          autoDownload={docViewerState.autoDownload}
          customerId={customerId}
          verificationData={verificationData}
          coApplicants={coApplicants}
          applicationProductDetailsId={applicationProductDetailsId}
          creditDecision={latestDecision}
          finalApprovalConfirmed={finalApprovalConfirmed}
          decisionProductMatches={decisionProductMatches}
           showKfs={false}
        />
      )}

      {activeAction && (
        <CreditDecisionModal
          action={activeAction}
          agentCustomerId={customerId}
          sanctionTerms={rtrTerms}
          approvalCheck={activeAction.key === 'APPROVE' ? approvalCheck : null}
          initialIssues={activeAction.key === 'RETURN' ? pendingFlags : []}
          onIssuesChange={setPendingFlags}
          canSubmitAction={canWork}
          onClose={() => setActiveAction(null)}
          onSubmitted={handleDecisionSubmit}
          onValidationFailure={handleDecisionValidationFailure}
        />
      )}
    </div>
  );
}
