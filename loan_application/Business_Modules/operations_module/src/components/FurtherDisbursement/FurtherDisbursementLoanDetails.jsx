import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Plus } from 'lucide-react';
import toast from 'react-hot-toast';
import { getStoredUser } from '../../../../../Core/src/auth/session';
import { formatIndianAmount } from '../../../../../Core/src/utils/amountHelper';
import DisbursementScheduleAccordion, { formatDisbursementSequenceLabel } from './DisbursementScheduleAccordion';
import FurtherDisbursementRequestModal from './FurtherDisbursementRequestModal';
import RevisedSchedulePreview from './RevisedSchedulePreview';
import operationsFurtherDisbursementService, { getFurtherDisbursementApiErrorMessage } from '../../services/operationsFurtherDisbursementService';
import { loadFurtherDisbursementEligibility } from './furtherDisbursementEligibility';

function formatAmount(value) {
  if (value === null || value === undefined || value === '' || !Number.isFinite(Number(value))) return '—';
  return `₹${formatIndianAmount(value, true)}`;
}

function finiteAmount(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(number) ? number : null;
}

function formatDate(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function displayValue(value) {
  return value === null || value === undefined || String(value).trim() === '' ? '—' : String(value);
}

function readValue(record, key, ...aliases) {
  if (!record || typeof record !== 'object') return null;
  const keys = [key, ...aliases].flatMap((candidate) => [
    candidate,
    `${candidate.charAt(0).toUpperCase()}${candidate.slice(1)}`,
  ]);
  for (const candidate of keys) {
    if (record[candidate] !== undefined && record[candidate] !== null) return record[candidate];
  }
  return null;
}

function resolveOperationsUserId() {
  const storedUser = getStoredUser(['MAKER', 'CHECKER']) || getStoredUser() || {};
  const value = storedUser?.userId ?? storedUser?.staffId ?? storedUser?.id ?? storedUser?.operationsUserId;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

function sameIdentifier(left, right) {
  return left !== null && left !== undefined && right !== null && right !== undefined
    && String(left).trim() === String(right).trim();
}

function normalizeLedgerRows(records, applicationProductDetailsId) {
  if (!Array.isArray(records)) return [];
  return records.filter((record) => {
    const recordProductId = readValue(record, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    return record
      && record.isActive !== false
      && record.IsActive !== false
      && sameIdentifier(recordProductId, applicationProductDetailsId);
  });
}

function normalizeBoundaryHistoryRows(boundaries, ledgerRows) {
  if (!Array.isArray(boundaries)) return [];
  return boundaries
    .filter((boundary) => (
      boundary
      && readValue(boundary, 'sequence') !== null
      && readValue(boundary, 'disbursementAmount') !== null
      && readValue(boundary, 'disbursementDate') !== null
    ))
    .map((boundary) => {
      const requestId = readValue(boundary, 'furtherDisbursementRequestId');
      const relatedLedger = requestId == null ? null : ledgerRows.find((row) => sameIdentifier(
        requestId,
        readValue(row, 'furtherDisbursementRequestId', 'operationsFurtherDisbursementRequestId', 'relatedRequestId')
      ));
      return {
        sequence: readValue(boundary, 'sequence'),
        date: readValue(boundary, 'disbursementDate'),
        amount: readValue(boundary, 'disbursementAmount'),
        remarks: readValue(relatedLedger, 'remarks', 'Remarks') || readValue(boundary, 'remarks', 'Remarks'),
      };
    });
}

function normalizeRequestRows(value) {
  if (Array.isArray(value)) return value.filter((row) => row && typeof row === 'object');
  return value && typeof value === 'object' ? [value] : [];
}

function hasSubmittedRequest(rows) {
  return rows.some((row) => String(readValue(row, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase() === 'SUBMITTED');
}

function requestIdFrom(row) {
  return readValue(row, 'operationsFurtherDisbursementRequestId', 'OperationsFurtherDisbursementRequestId', 'requestId', 'RequestId', 'id', 'Id');
}

function RequestHistory({ rows, loading, error, detailState, onViewDetails }) {
  return (
    <section className="operations-further-disbursement-section" aria-labelledby="further-disbursement-request-history-heading">
      <div className="operations-further-disbursement-section-heading">
        <div>
          <h2 id="further-disbursement-request-history-heading">Further Disbursement Request History</h2>
          <p>Backend-confirmed Maker request records for the selected customer and product.</p>
        </div>
      </div>
      {error && <div className="operations-further-disbursement-alert operations-further-disbursement-alert--error" role="alert">{error}</div>}
      {loading ? (
        <div className="operations-further-disbursement-loading">Loading request history…</div>
      ) : rows.length ? (
        <div className="operations-further-disbursement-request-history-wrap">
          <table className="operations-further-disbursement-request-history-table">
            <thead>
              <tr>
                <th scope="col">Request ID</th>
                <th scope="col">Status</th>
                <th scope="col">Amount</th>
                <th scope="col">Disbursement Date</th>
                <th scope="col">Remarks</th>
                <th scope="col">Details</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const requestId = requestIdFrom(row);
                return (
                  <tr key={`${requestId ?? 'request'}-${index}`}>
                    <td>{displayValue(requestId)}</td>
                    <td>{displayValue(readValue(row, 'requestStatus', 'RequestStatus', 'status', 'Status'))}</td>
                    <td className="operations-further-disbursement-history-financial">{formatAmount(readValue(row, 'disbursementAmount', 'DisbursementAmount'))}</td>
                    <td>{formatDate(readValue(row, 'disbursementDate', 'DisbursementDate'))}</td>
                    <td>{displayValue(readValue(row, 'remarks', 'Remarks'))}</td>
                    <td>
                      {requestId != null && (
                        <button type="button" className="operations-further-disbursement-view-button" onClick={() => onViewDetails(requestId)} disabled={detailState.status === 'loading' && detailState.id === requestId}>
                          {detailState.status === 'loading' && detailState.id === requestId ? 'Loading…' : 'View Details'}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {detailState.error && <div className="operations-further-disbursement-alert operations-further-disbursement-alert--error" role="alert">{detailState.error}</div>}
          {detailState.data && (
            <div className="operations-further-disbursement-request-detail" aria-live="polite">
              {(() => {
                const status = String(readValue(detailState.data, 'requestStatus') || '').trim();
                const isSubmitted = status.toUpperCase() === 'SUBMITTED';
                const fields = [
                  ['Request ID', displayValue(requestIdFrom(detailState.data))],
                  ['Request Status', <span className={`operations-further-disbursement-request-status${isSubmitted ? ' operations-further-disbursement-request-status--submitted' : ''}`}>{displayValue(status)}</span>],
                  ['Disbursement Amount', formatAmount(readValue(detailState.data, 'disbursementAmount'))],
                  ['Disbursement Date', formatDate(readValue(detailState.data, 'disbursementDate'))],
                  ['Previous Outstanding Principal', formatAmount(readValue(detailState.data, 'outstandingPrincipalBefore'))],
                  ['Revised Outstanding Principal', formatAmount(readValue(detailState.data, 'outstandingPrincipalAfter'))],
                  ['Proposed Monthly EMI', formatAmount(readValue(detailState.data, 'resultMonthlyEmi', 'revisedMonthlyEmi'))],
                  ['Applied From EMI Number', displayValue(readValue(detailState.data, 'appliedFromEmiNo'))],
                  ['Applied From EMI Date', formatDate(readValue(detailState.data, 'appliedFromEmiDate'))],
                  ['Remaining EMI Count', displayValue(readValue(detailState.data, 'remainingEmiCount'))],
                  ['Maturity Date', formatDate(readValue(detailState.data, 'maturityDate'))],
                  ['Remarks', displayValue(readValue(detailState.data, 'remarks'))],
                ];
                return (
                  <>
                    <div className="operations-further-disbursement-request-detail-heading">
                      <strong>Request Details</strong>
                      {isSubmitted && <span className="operations-further-disbursement-request-awaiting">Awaiting Checker Approval</span>}
                    </div>
                    <dl className="operations-further-disbursement-request-detail-grid">
                      {fields.map(([label, value]) => (
                        <div key={label} className={label === 'Remarks' ? 'operations-further-disbursement-request-detail-field--wide' : ''}>
                          <dt>{label}</dt>
                          <dd>{value}</dd>
                        </div>
                      ))}
                    </dl>
                  </>
                );
              })()}
            </div>
          )}
        </div>
      ) : (
        <div className="operations-further-disbursement-loading">No further disbursement requests found.</div>
      )}
    </section>
  );
}

function DisbursementHistory({ rows, boundaryRows, eligibility, loan, loading }) {
  const totalDisbursed = eligibility?.totalDisbursed ?? loan.totalDisbursed;
  const remaining = eligibility?.remainingDisbursementAmount ?? loan.remainingDisbursementAmount;
  const displayRows = boundaryRows.length ? boundaryRows : rows;
  const hasVerifiedSequence = boundaryRows.length > 0;
  return (
    <section className="operations-further-disbursement-section" aria-labelledby="disbursement-history-heading">
      <div className="operations-further-disbursement-section-heading">
        <div>
          <h2 id="disbursement-history-heading">Disbursement History</h2>
          <p>Active ledger records for the selected customer and product.</p>
        </div>
        <div className="operations-further-disbursement-history-totals">
          <span>Total Disbursed: {formatAmount(totalDisbursed)}</span>
          <span>Remaining: {formatAmount(remaining)}</span>
        </div>
      </div>
      <div className="operations-further-disbursement-history-wrap">
        <table className={`operations-further-disbursement-history-table${hasVerifiedSequence ? ' operations-further-disbursement-history-table--sequenced' : ''}`}>
          <thead><tr>{hasVerifiedSequence && <th scope="col">Disbursement</th>}<th scope="col">Disbursement Date</th><th scope="col" className="operations-further-disbursement-history-financial">Disbursement Amount</th><th scope="col">Remarks</th></tr></thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={hasVerifiedSequence ? 4 : 3} className="operations-further-disbursement-empty">Loading disbursement history…</td></tr>
            ) : displayRows.length ? displayRows.map((row, index) => (
              <tr key={`${readValue(row, 'operationsDisbursementDetailsId', 'OperationsDisbursementDetailsId', 'id') ?? 'ledger'}-${index}`}>
                {hasVerifiedSequence && <td>{formatDisbursementSequenceLabel(row.sequence)} Disbursement</td>}
                <td>{formatDate(row.date ?? readValue(row, 'disbursementDate', 'DisbursementDate'))}</td>
                <td className="operations-further-disbursement-history-financial">{formatAmount(row.amount ?? readValue(row, 'disbursementAmount', 'DisbursementAmount'))}</td>
                <td>{displayValue(row.remarks ?? readValue(row, 'remarks', 'Remarks'))}</td>
              </tr>
            )) : <tr><td colSpan={hasVerifiedSequence ? 4 : 3} className="operations-further-disbursement-empty">No active disbursement ledger records found.</td></tr>}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default function FurtherDisbursementLoanDetails({ loan, detailsState, onBack, onSubmitted, onStartRequest }) {
  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [reviewModalOpen, setReviewModalOpen] = useState(false);
  const [previewInput, setPreviewInput] = useState(null);
  const [previewState, setPreviewState] = useState({ status: 'idle', data: null, error: '' });
  const [submissionState, setSubmissionState] = useState({ status: 'idle', error: '' });
  const [requestDetailState, setRequestDetailState] = useState({ status: 'idle', id: null, data: null, error: '' });
  const previewRequestRef = useRef(0);
  const previewInFlightRef = useRef(false);
  const submissionInFlightRef = useRef(false);
  const requestDetailInFlightRef = useRef(false);
  const eligibility = detailsState.eligibility;
  const history = detailsState.paymentHistory;
  const eligibilityKnown = eligibility?.canFurtherDisburse === true || eligibility?.canFurtherDisburse === false;
  const isEligible = eligibility?.canFurtherDisburse === true;
  const errorClass = detailsState.status === 'error' ? ' operations-further-disbursement-alert--error' : '';
  const operationsUserId = resolveOperationsUserId();
  const availableAmount = finiteAmount(eligibility?.remainingDisbursementAmount ?? loan.remainingDisbursementAmount);
  const ledgerRows = normalizeLedgerRows(detailsState.disbursementHistory, loan.applicationProductDetailsId);
  const requestRows = normalizeRequestRows(detailsState.requestHistory);
  const existingSubmittedRequest = hasSubmittedRequest(requestRows);
  const boundaryHistoryRows = normalizeBoundaryHistoryRows(detailsState.boundaries, ledgerRows);
  const canRequest = isEligible
    && availableAmount !== null
    && availableAmount > 0
    && Boolean(operationsUserId)
    && !existingSubmittedRequest;
  const customerDisplayName = displayValue(loan.customerName || loan.agentCustomerId);
  const customerDisplayCode = displayValue(loan.customerCode);
  const loanAccountDisplay = displayValue(loan.loanAccountNumber);

  useEffect(() => {
    previewRequestRef.current += 1;
    previewInFlightRef.current = false;
    setRequestModalOpen(false);
    setReviewModalOpen(false);
    setPreviewInput(null);
    setPreviewState({ status: 'idle', data: null, error: '' });
    setSubmissionState({ status: 'idle', error: '' });
    setRequestDetailState({ status: 'idle', id: null, data: null, error: '' });
    return () => {
      previewRequestRef.current += 1;
      previewInFlightRef.current = false;
    };
  }, [loan.agentCustomerId, loan.applicationProductDetailsId]);

  const invalidatePreview = () => {
    previewRequestRef.current += 1;
    setPreviewInput(null);
    setPreviewState({ status: 'idle', data: null, error: '' });
    setReviewModalOpen(false);
  };

  const handlePreview = async (payload) => {
    if (previewInFlightRef.current) return false;
    previewInFlightRef.current = true;
    const requestId = ++previewRequestRef.current;
    setPreviewState({ status: 'pending', data: null, error: '' });
    setSubmissionState({ status: 'idle', error: '' });
    try {
      await loadFurtherDisbursementEligibility(loan.agentCustomerId, loan.applicationProductDetailsId, { requireCanFurtherDisburse: true });
      const data = await operationsFurtherDisbursementService.previewFurtherDisbursement(payload);
      if (requestId !== previewRequestRef.current) return false;
      setPreviewState({ status: 'ready', data, error: '' });
      setPreviewInput({
        amount: payload?.disbursementAmount ?? '',
        date: payload?.disbursementDate ?? '',
        remarks: payload?.remarks ?? '',
        agentCustomerId: payload?.agentCustomerId,
        applicationProductDetailsId: payload?.applicationProductDetailsId,
      });
      setReviewModalOpen(true);
      return true;
    } catch (error) {
      if (requestId !== previewRequestRef.current) return false;
      setReviewModalOpen(false);
      setPreviewInput(null);
      setPreviewState({ status: 'error', data: null, error: getFurtherDisbursementApiErrorMessage(error, 'Unable to generate the revised schedule preview.') });
      return false;
    } finally {
      if (requestId === previewRequestRef.current) previewInFlightRef.current = false;
    }
  };

  const handleCancelReview = () => {
    invalidatePreview();
  };

  const handleEditReview = () => {
    setReviewModalOpen(false);
    setRequestModalOpen(true);
  };

  const handleViewRequestDetails = async (requestId) => {
    if (requestDetailInFlightRef.current || requestId == null) return;
    requestDetailInFlightRef.current = true;
    setRequestDetailState({ status: 'loading', id: requestId, data: null, error: '' });
    try {
      const data = await operationsFurtherDisbursementService.getRequestById(requestId);
      setRequestDetailState({ status: 'ready', id: requestId, data, error: '' });
    } catch (error) {
      setRequestDetailState({ status: 'error', id: requestId, data: null, error: getFurtherDisbursementApiErrorMessage(error, 'Unable to load request details.') });
    } finally {
      requestDetailInFlightRef.current = false;
    }
  };

  const handleSubmitToChecker = async () => {
    if (submissionInFlightRef.current) return;
    if (previewState.status !== 'ready' || !previewState.data || !previewInput) {
      setSubmissionState({ status: 'error', error: 'Generate a current Preview before submitting to Checker.' });
      return;
    }
    if (!isEligible || existingSubmittedRequest) {
      setSubmissionState({ status: 'error', error: existingSubmittedRequest ? 'A SUBMITTED request already exists for this customer and product.' : (eligibility?.blockReason || 'Backend eligibility does not allow submission.') });
      return;
    }
    if (!operationsUserId) {
      setSubmissionState({ status: 'error', error: 'The authenticated Maker staff ID is unavailable.' });
      return;
    }
    if (!sameIdentifier(previewInput.agentCustomerId, loan.agentCustomerId) || !sameIdentifier(previewInput.applicationProductDetailsId, loan.applicationProductDetailsId)) {
      setSubmissionState({ status: 'error', error: 'The Preview does not match the currently selected customer and product.' });
      invalidatePreview();
      return;
    }
    const amount = finiteAmount(previewInput.amount);
    if (amount === null || amount <= 0 || !previewInput.date) {
      setSubmissionState({ status: 'error', error: 'The Preview input is incomplete. Generate a fresh Preview.' });
      invalidatePreview();
      return;
    }
    if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm('Submit this further disbursement request to Checker?')) return;

    submissionInFlightRef.current = true;
    setSubmissionState({ status: 'submitting', error: '' });
    try {
      await loadFurtherDisbursementEligibility(loan.agentCustomerId, loan.applicationProductDetailsId, { requireCanFurtherDisburse: true });
      const response = await operationsFurtherDisbursementService.submitFurtherDisbursement({
        agentCustomerId: loan.agentCustomerId,
        applicationProductDetailsId: loan.applicationProductDetailsId,
        disbursementAmount: amount,
        disbursementDate: previewInput.date,
        remarks: String(previewInput.remarks || '').trim(),
        exceptionOverride: false,
        exceptionReason: null,
        createdBy: Number(operationsUserId),
      });
      const requestStatus = String(readValue(response, 'requestStatus', 'status') || '').trim().toUpperCase();
      if (requestStatus !== 'SUBMITTED') throw new Error('The submission response did not confirm SUBMITTED status.');
      const requestId = requestIdFrom(response);
      setSubmissionState({ status: 'success', error: requestId == null ? 'Request submitted to Checker with status SUBMITTED.' : `Request ${requestId} submitted to Checker with status SUBMITTED.` });
      toast.success('Further disbursement request submitted to Checker.');
      invalidatePreview();
      onSubmitted?.();
    } catch (error) {
      const message = getFurtherDisbursementApiErrorMessage(error, 'Unable to submit the further disbursement request.');
      setSubmissionState({ status: 'error', error: message });
      toast.error(message);
      invalidatePreview();
    } finally {
      submissionInFlightRef.current = false;
    }
  };

  const summary = [
    ['Sanctioned Loan Amount', eligibility?.sanctionedLoanAmount ?? loan.sanctionedLoanAmount, true],
    ['Total Disbursed', eligibility?.totalDisbursed ?? loan.totalDisbursed, true],
    ['Available Disbursement', eligibility?.remainingDisbursementAmount ?? loan.remainingDisbursementAmount, true],
    ['Outstanding Principal', eligibility?.outstandingPrincipal ?? loan.outstandingPrincipal, true],
    ['Remaining EMI Count', eligibility?.remainingEmiCount ?? loan.remainingEmiCount, false],
    ['Schedule Method', eligibility?.scheduleMethodCode ?? loan.scheduleMethodCode, false],
    ['Maturity Date', eligibility?.maturityDate ?? loan.maturityDate, false],
    ['Active Schedule Version', eligibility?.activeScheduleVersion ?? loan.scheduleVersion, false],
  ];

  return (
    <section className="operations-further-disbursement-details" aria-labelledby="further-disbursement-details-heading">
      <div className="operations-further-disbursement-details-header">
        <button type="button" className="operations-further-disbursement-back-button" onClick={onBack}>
          <ArrowLeft size={16} aria-hidden="true" />
          Back to active loans
        </button>
        <div>
          <h1 id="further-disbursement-details-heading">Further Disbursement Details</h1>
          <p className="operations-further-disbursement-details-identity">
            <strong>{customerDisplayName}</strong>
            <span>{customerDisplayCode}</span>
            <span>{loanAccountDisplay}</span>
          </p>
          <p className="operations-further-disbursement-details-ids">
            Customer ID: {displayValue(loan.agentCustomerId)} · Product Details ID: {displayValue(loan.applicationProductDetailsId)}
          </p>
        </div>
        <button
          type="button"
          className="operations-further-disbursement-primary-button operations-further-disbursement-request-button"
          onClick={() => onStartRequest?.(loan, detailsState)}
          disabled={!canRequest || detailsState.status === 'loading'}
          title={existingSubmittedRequest ? 'A SUBMITTED request already exists for this customer and product.' : (!canRequest && eligibility?.blockReason ? eligibility.blockReason : undefined)}
        >
          <Plus size={15} aria-hidden="true" />
          Disbursement
        </button>
        <button
          type="button"
          className="operations-further-disbursement-secondary-button"
          onClick={() => { invalidatePreview(); setRequestModalOpen(true); }}
          disabled={!canRequest || detailsState.status === 'loading'}
        >
          Legacy Preview
        </button>
      </div>

      <div className={`operations-further-disbursement-alert${eligibilityKnown ? (isEligible ? ' operations-further-disbursement-alert--success' : ' operations-further-disbursement-alert--warning') : ''}${errorClass}`} role={detailsState.status === 'error' || detailsState.status === 'partial' ? 'alert' : undefined}>
        <strong>{eligibilityKnown ? (isEligible ? 'Eligible for further disbursement' : 'Further disbursement blocked') : 'Eligibility unavailable'}</strong>
        {eligibility?.blockReason && <span>{eligibility.blockReason}</span>}
        {detailsState.status === 'partial' && <span>{detailsState.error || 'Some supporting information could not be loaded.'}</span>}
        {detailsState.status === 'error' && <span>{detailsState.error}</span>}
        {existingSubmittedRequest && <span>A SUBMITTED further disbursement request already exists for this customer and product.</span>}
      </div>

      {submissionState.error && (
        <div className={`operations-further-disbursement-alert operations-further-disbursement-alert--${submissionState.status === 'success' ? 'success' : 'error'}`} role={submissionState.status === 'success' ? 'status' : 'alert'}>
          {submissionState.error}
        </div>
      )}

      <div className="operations-further-disbursement-summary-grid">
        {summary.map(([label, value, amount]) => (
          <div className="operations-further-disbursement-summary-card" key={label}>
            <span>{label}</span>
            <strong>{amount ? formatAmount(value) : label === 'Maturity Date' ? formatDate(value) : displayValue(value)}</strong>
          </div>
        ))}
      </div>

      {previewState.status === 'error' && (
        <div className="operations-further-disbursement-alert operations-further-disbursement-alert--error" role="alert">
          {previewState.error}
        </div>
      )}
      <DisbursementHistory rows={ledgerRows} boundaryRows={boundaryHistoryRows} eligibility={eligibility} loan={loan} loading={detailsState.status === 'loading'} />

      <DisbursementScheduleAccordion
        boundaries={detailsState.boundaries}
        fallbackSchedule={detailsState.activeSchedule}
        loading={detailsState.status === 'loading'}
      />

      <RequestHistory
        rows={requestRows}
        loading={detailsState.status === 'loading'}
        error={detailsState.requestHistoryError}
        detailState={requestDetailState}
        onViewDetails={handleViewRequestDetails}
      />

      <RevisedSchedulePreview
        previewState={previewState}
        paymentHistory={history}
        eligibility={eligibility}
        activeSchedule={detailsState.activeSchedule}
        open={reviewModalOpen}
        onClose={handleCancelReview}
        onEdit={handleEditReview}
        onSubmit={handleSubmitToChecker}
        submitting={submissionState.status === 'submitting'}
        submitError={submissionState.status === 'error' ? submissionState.error : ''}
        canSubmit={isEligible && !existingSubmittedRequest}
        submitDisabledReason={existingSubmittedRequest ? 'A SUBMITTED request already exists for this customer and product.' : eligibility?.blockReason || 'Backend eligibility does not allow submission.'}
      />

      <FurtherDisbursementRequestModal
        open={requestModalOpen}
        loan={loan}
        eligibility={eligibility}
        operationsUserId={operationsUserId}
        initialValues={previewInput}
        previewing={previewState.status === 'pending'}
        error={previewState.status === 'error' ? previewState.error : ''}
        onPreview={handlePreview}
        onDraftChange={invalidatePreview}
        onClose={() => setRequestModalOpen(false)}
      />
    </section>
  );
}
