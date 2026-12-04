import { formatIndianAmount } from '../../../../../Core/src/utils/amountHelper';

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

function finiteAmount(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(number) ? number : null;
}

function formatAmount(value) {
  const number = finiteAmount(value);
  return number === null ? '—' : `₹${formatIndianAmount(number, true)}`;
}

function formatNumber(value) {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : String(value);
}

function formatDate(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatBoolean(value) {
  if (value === true) return 'Yes';
  if (value === false) return 'No';
  return '—';
}

function displayValue(value) {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean') return formatBoolean(value);
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function rowsFrom(value) {
  return Array.isArray(value) ? value.filter((row) => row && typeof row === 'object' && !Array.isArray(row)) : [];
}

function rowKey(row) {
  const emiNo = readValue(row, 'emiNo');
  const emiDate = readValue(row, 'emiDate');
  const detailId = readValue(row, 'operationsRepaymentScheduleDetailId');
  return [emiNo, emiDate, detailId].some((value) => value !== null && value !== undefined && String(value).trim() !== '')
    ? `${String(emiNo ?? '')}-${String(emiDate ?? '')}-${String(detailId ?? '')}`
    : null;
}

function isPaidInstallment(row) {
  const paid = readValue(row, 'isPaid');
  const paidAmount = finiteAmount(readValue(row, 'paidAmount'));
  const status = String(readValue(row, 'paymentStatus') || '').trim().toLowerCase();
  return paid === true
    || ['true', '1', 'yes', 'paid', 'partial', 'partially paid'].includes(status)
    || (paidAmount !== null && paidAmount > 0);
}

function isFrozenInstallment(row) {
  const frozen = readValue(row, 'isFrozen', 'frozen');
  return frozen === true || ['true', '1', 'yes'].includes(String(frozen || '').trim().toLowerCase()) || isPaidInstallment(row);
}

function resolveInstallmentRows(combinedDetails, frozenDetails, futureDetails) {
  const combinedRows = rowsFrom(combinedDetails);
  const backendFrozenRows = rowsFrom(frozenDetails);
  const backendFutureRows = rowsFrom(futureDetails);
  const frozenKeys = new Set(backendFrozenRows.map(rowKey).filter(Boolean));

  const frozenRows = backendFrozenRows.length
    ? backendFrozenRows
    : combinedRows.filter((row) => frozenKeys.has(rowKey(row)) || isFrozenInstallment(row));
  const futureRows = backendFutureRows.length
    ? backendFutureRows
    : combinedRows.filter((row) => !isFrozenInstallment(row) && !frozenKeys.has(rowKey(row)));

  return {
    futureRows: futureRows.length || frozenRows.length ? futureRows : combinedRows,
    frozenRows,
  };
}

function resolveCurrentMonthlyEmi(preview, paymentHistory, eligibility, activeSchedule) {
  const schedule = unwrapSchedule(activeSchedule).schedule;
  const scheduleEmi = finiteAmount(readValue(schedule, 'monthlyEmi', 'MonthlyEmi', 'currentMonthlyEmi', 'CurrentMonthlyEmi'));
  if (scheduleEmi !== null) return scheduleEmi;

  const scheduleDetails = unwrapSchedule(activeSchedule).details;
  const detailEmi = scheduleDetails
    .map((row) => finiteAmount(readValue(row, 'emiAmount', 'EmiAmount')))
    .find((value) => value !== null);
  if (detailEmi !== undefined) return detailEmi;

  const directCandidates = [
    readValue(preview, 'currentMonthlyEmi', 'currentEmi', 'monthlyEmi'),
    readValue(eligibility, 'currentMonthlyEmi', 'currentEmi', 'monthlyEmi'),
  ];
  const directValue = directCandidates.map(finiteAmount).find((value) => value !== null);
  if (directValue !== undefined) return directValue;

  const installments = rowsFrom(readValue(paymentHistory, 'installments'));
  const currentInstallment = installments.find((row) => !isPaidInstallment(row) && finiteAmount(readValue(row, 'emiAmount')) !== null)
    || installments.find((row) => finiteAmount(readValue(row, 'emiAmount')) !== null);
  return currentInstallment ? finiteAmount(readValue(currentInstallment, 'emiAmount')) : null;
}

function unwrapSchedule(value) {
  if (!value || typeof value !== 'object') return { schedule: null, details: [] };
  const schedule = readValue(value, 'schedule') || value;
  const details = readValue(value, 'details', 'installments') || readValue(schedule, 'details', 'installments');
  return {
    schedule: schedule && typeof schedule === 'object' ? schedule : null,
    details: Array.isArray(details) ? details : [],
  };
}

function InstallmentTable({ rows, emptyText }) {
  return (
    <div className="operations-further-disbursement-preview-table-wrap">
      <table className="operations-further-disbursement-preview-table">
        <colgroup>
          <col />
          <col />
          <col />
          <col />
          <col />
          <col />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">EMI No.</th>
            <th scope="col">EMI Date</th>
            <th scope="col">Days</th>
            <th scope="col" className="operations-further-disbursement-preview-cell--financial">Opening Balance</th>
            <th scope="col" className="operations-further-disbursement-preview-cell--financial">EMI Amount</th>
            <th scope="col" className="operations-further-disbursement-preview-cell--financial">Interest Amount</th>
            <th scope="col" className="operations-further-disbursement-preview-cell--financial">Principal Amount</th>
            <th scope="col" className="operations-further-disbursement-preview-cell--financial">Closing Balance</th>
          </tr>
        </thead>
        <tbody>
          {rows.length ? rows.map((row, index) => (
            <tr key={`${rowKey(row) || 'installment'}-${index}`}>
              <td>{displayValue(readValue(row, 'emiNo'))}</td>
              <td>{formatDate(readValue(row, 'emiDate'))}</td>
              <td>{displayValue(readValue(row, 'daysInPeriod'))}</td>
              <td className="operations-further-disbursement-preview-cell--financial">{formatAmount(readValue(row, 'openingBalance'))}</td>
              <td className="operations-further-disbursement-preview-cell--financial">{formatAmount(readValue(row, 'emiAmount'))}</td>
              <td className="operations-further-disbursement-preview-cell--financial">{formatAmount(readValue(row, 'interestAmount'))}</td>
              <td className="operations-further-disbursement-preview-cell--financial">{formatAmount(readValue(row, 'principalAmount'))}</td>
              <td className="operations-further-disbursement-preview-cell--financial">{formatAmount(readValue(row, 'closingBalance'))}</td>
            </tr>
          )) : (
            <tr><td colSpan={8} className="operations-further-disbursement-empty">{emptyText}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function AmortizationSections({ preview }) {
  const { futureRows, frozenRows } = resolveInstallmentRows(
    readValue(preview, 'combinedDetails'),
    readValue(preview, 'frozenDetails'),
    readValue(preview, 'futureDetails')
  );

  return (
    <div className="operations-further-disbursement-preview-schedule">
      <section className="operations-further-disbursement-preview-section operations-further-disbursement-preview-section--combined">
        <div className="operations-further-disbursement-preview-section-heading">
          <div>
            <h3>Recalculated Upcoming Installments</h3>
            <p>Only future installments from the backend revised schedule.</p>
          </div>
        </div>
        <InstallmentTable rows={futureRows} emptyText="No upcoming revised installments returned." />
      </section>

      {frozenRows.length > 0 && (
        <details className="operations-further-disbursement-preview-frozen-details">
          <summary>Paid and Frozen Installments ({frozenRows.length})</summary>
          <InstallmentTable rows={frozenRows} emptyText="No paid or frozen installments returned." />
        </details>
      )}
    </div>
  );
}

function AssumptionNotes({ value }) {
  if (value === null || value === undefined || value === '') return null;
  const notes = Array.isArray(value) ? value : [value];
  return (
    <details className="operations-further-disbursement-preview-notes">
      <summary>Assumption Notes</summary>
      <ul>{notes.map((note, index) => <li key={index}>{displayValue(note)}</li>)}</ul>
    </details>
  );
}

export default function RevisedSchedulePreview({
  previewState,
  paymentHistory,
  eligibility,
  activeSchedule,
  open,
  onClose,
  onEdit,
  onSubmit,
  submitting = false,
  submitError = '',
  canSubmit = true,
  submitDisabledReason = '',
}) {
  const preview = previewState?.data;
  if (!preview || !open) return null;

  const summary = [
    ['Additional Disbursement Amount', formatAmount(readValue(preview, 'disbursementAmount'))],
    ['Disbursement Date', formatDate(readValue(preview, 'disbursementDate'))],
    ['Previous Outstanding Principal', formatAmount(readValue(preview, 'outstandingPrincipalBefore'))],
    ['Revised Outstanding Principal', formatAmount(readValue(preview, 'outstandingPrincipalAfter'))],
    ['Current Monthly EMI', formatAmount(resolveCurrentMonthlyEmi(preview, paymentHistory, eligibility, activeSchedule))],
    ['Revised Monthly EMI', formatAmount(readValue(preview, 'resultMonthlyEmi', 'revisedMonthlyEmi'))],
    ['Remaining EMI Count', formatNumber(readValue(preview, 'remainingEmiCount'))],
    ['Effective EMI Date', formatDate(readValue(preview, 'appliedFromEmiDate'))],
    ['Maturity Date', formatDate(readValue(preview, 'maturityDate'))],
    ['Schedule Method', displayValue(readValue(preview, 'scheduleMethodCode', 'scheduleMethod'))],
  ];

  return (
    <div className="operations-further-disbursement-preview-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <section className="operations-further-disbursement-preview" role="dialog" aria-modal="true" aria-labelledby="revised-schedule-preview-heading">
        <div className="operations-further-disbursement-preview-heading">
          <div>
            <p className="operations-further-disbursement-eyebrow">Backend preview</p>
            <h2 id="revised-schedule-preview-heading">Revised Repayment Schedule Review</h2>
            <p>Review the backend recalculation before sending the request to Checker.</p>
          </div>
          <button type="button" className="operations-further-disbursement-modal-close" onClick={onClose} aria-label="Close revised schedule review">×</button>
        </div>

        <div className="operations-further-disbursement-preview-summary">
          {summary.map(([label, value]) => (
            <div className="operations-further-disbursement-preview-summary-card" key={label}>
              <span>{label}</span>
              <strong>{value}</strong>
            </div>
          ))}
        </div>

        <AmortizationSections preview={preview} />
        <AssumptionNotes value={readValue(preview, 'assumptionNotes')} />

        {submitError && <p className="operations-further-disbursement-submit-note operations-further-disbursement-submit-note--error" role="alert">{submitError}</p>}
        <footer className="operations-further-disbursement-preview-actions">
          <button type="button" className="operations-further-disbursement-secondary-button" onClick={onClose} disabled={submitting}>Cancel</button>
          <button type="button" className="operations-further-disbursement-secondary-button" onClick={onEdit} disabled={submitting}>Edit Details</button>
          <button type="button" className="operations-further-disbursement-primary-button" onClick={onSubmit} disabled={submitting || !canSubmit || typeof onSubmit !== 'function'} title={!canSubmit ? submitDisabledReason : undefined}>
            {submitting ? 'Submitting…' : 'Submit to Checker'}
          </button>
        </footer>
      </section>
    </div>
  );
}
