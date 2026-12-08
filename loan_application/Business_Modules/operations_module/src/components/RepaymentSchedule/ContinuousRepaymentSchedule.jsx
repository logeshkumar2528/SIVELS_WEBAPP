import { formatIndianAmount } from '../../../../../Core/src/utils/amountHelper';

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null) return record[key];
  }
  return null;
}

function numeric(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const parsed = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(parsed) ? parsed : null;
}

function decimalToScaled(value, scale = 6) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const raw = String(value).replace(/,/g, '').trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) return null;
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole = '0', fraction = ''] = unsigned.split('.');
  const fractionText = fraction.slice(0, scale).padEnd(scale, '0');
  const scaled = (BigInt(whole) * (10n ** BigInt(scale))) + BigInt(fractionText || '0');
  return negative ? -scaled : scaled;
}

function scaledToDecimal(value, scale = 6) {
  const negative = value < 0n;
  const absolute = negative ? -value : value;
  const factor = 10n ** BigInt(scale);
  const whole = absolute / factor;
  const fraction = String(absolute % factor).padStart(scale, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole.toString()}${fraction ? `.${fraction}` : ''}`;
}

function aggregateAmount(rows, field) {
  if (!Array.isArray(rows) || rows.length === 0) return null;
  let total = 0n;
  for (const row of rows) {
    const scaled = decimalToScaled(readValue(row, field, field[0].toUpperCase() + field.slice(1)));
    if (scaled === null) return null;
    total += scaled;
  }
  return scaledToDecimal(total);
}

export function aggregateScheduleTotals(rows = []) {
  const sourceRows = Array.isArray(rows) ? rows : [];
  const invalidFields = ['emiAmount', 'interestAmount', 'principalAmount']
    .filter((field) => aggregateAmount(sourceRows, field) === null);
  return {
    emi: aggregateAmount(sourceRows, 'emiAmount'),
    interest: aggregateAmount(sourceRows, 'interestAmount'),
    principal: aggregateAmount(sourceRows, 'principalAmount'),
    finalClosingBalance: sourceRows.length
      ? readValue(sourceRows[sourceRows.length - 1], 'closingBalance', 'ClosingBalance')
      : null,
    valid: sourceRows.length > 0 && invalidFields.length === 0,
    invalidFields,
  };
}

function isTrue(value) {
  return value === true || ['true', '1', 'yes'].includes(String(value || '').trim().toLowerCase());
}

function normalizeStatus(value) {
  return String(value || '').trim().toUpperCase().replace(/[\s-]+/g, '_');
}

function titleCaseStatus(value) {
  return String(value || '')
    .toLowerCase()
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

export function formatScheduleAmount(value) {
  const amount = numeric(value);
  return amount === null ? '—' : `₹${formatIndianAmount(amount, true, 6)}`;
}

export function formatScheduleDate(value) {
  if (value === null || value === undefined || String(value).trim() === '') return '—';
  const match = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  const date = match
    ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
    : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return `${String(date.getDate()).padStart(2, '0')}-${String(date.getMonth() + 1).padStart(2, '0')}-${date.getFullYear()}`;
}

export function formatScheduleNumber(value) {
  const parsed = numeric(value);
  return parsed === null ? '—' : parsed.toLocaleString('en-IN', { maximumFractionDigits: 6 });
}

export function getSchedulePaymentStatus(row) {
  const dedicatedStatus = readValue(
    row,
    'paymentStatus',
    'PaymentStatus',
    'installmentStatus',
    'InstallmentStatus',
    'emiStatus',
    'EmiStatus',
    'paymentState',
    'PaymentState',
    'repaymentStatus',
    'RepaymentStatus',
    'paymentStatusCode',
    'PaymentStatusCode',
  );
  const rawStatus = dedicatedStatus ?? readValue(row, 'status', 'Status');
  const normalizedStatus = normalizeStatus(rawStatus);
  const frozen = isTrue(readValue(row, 'isFrozen', 'IsFrozen', 'frozen', 'Frozen'));
  const knownStatus = {
    PAID: 'Paid',
    COMPLETE: 'Paid',
    COMPLETED: 'Paid',
    PARTIAL: 'Partial',
    PARTIALLY_PAID: 'Partial',
    PARTIAL_PAID: 'Partial',
    PARTIALPAYMENT: 'Partial',
    UNPAID: 'Unpaid',
    DUE: 'Unpaid',
    PENDING: 'Unpaid',
    OVERDUE: 'Overdue',
    OVER_DUE: 'Overdue',
  }[normalizedStatus];
  if (knownStatus) return knownStatus === 'Paid' && frozen ? 'Paid / Frozen' : knownStatus;
  if (dedicatedStatus !== null && String(dedicatedStatus).trim() !== '') return titleCaseStatus(dedicatedStatus);

  const paid = isTrue(readValue(row, 'isPaid', 'IsPaid', 'paid', 'Paid', 'isPaymentCompleted', 'IsPaymentCompleted'));
  const paidAmount = numeric(readValue(row, 'paidAmount', 'PaidAmount', 'amountPaid', 'AmountPaid'));
  const emiAmount = numeric(readValue(row, 'emiAmount', 'EmiAmount'));
  const overdue = isTrue(readValue(row, 'isOverdue', 'IsOverdue', 'overdue', 'Overdue'))
    || (numeric(readValue(row, 'daysPastDue', 'DaysPastDue')) || 0) > 0;
  if (overdue) return 'Overdue';
  if (paid && frozen) return 'Paid / Frozen';
  if (paid) return 'Paid';
  if (paidAmount !== null && paidAmount > 0) return emiAmount !== null && paidAmount >= emiAmount ? 'Paid' : 'Partial';
  if (frozen) return 'Frozen';
  return 'Unavailable';
}

export function getSchedulePaymentStatusClass(status) {
  return `operations-repayment-payment-status--${String(status || 'unavailable').toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
}

function markerIdentifier(boundary, index) {
  return readValue(
    boundary,
    'disbursementDetailsId',
    'DisbursementDetailsId',
    'furtherDisbursementRequestId',
    'FurtherDisbursementRequestId',
    'ledgerId',
    'LedgerId',
  ) ?? `boundary-${readValue(boundary, 'sequence', 'Sequence') ?? index}`;
}

function normalizeMarker(boundary, index) {
  const proposed = isTrue(readValue(boundary, 'proposed', 'isProposed', 'IsProposed'))
    || (String(readValue(boundary, 'status', 'Status', 'requestStatus', 'RequestStatus') || '').trim().toUpperCase() !== 'APPROVED'
      && readValue(boundary, 'requestStatus', 'RequestStatus') != null);
  const appliedFromEmiNo = numeric(readValue(boundary, 'appliedFromEmiNo', 'AppliedFromEmiNo'));
  if (!boundary || appliedFromEmiNo === null || !Number.isInteger(appliedFromEmiNo)) return null;
  return {
    kind: 'marker',
    key: `marker-${markerIdentifier(boundary, index)}-${index}`,
    sequence: readValue(boundary, 'sequence', 'Sequence') ?? '—',
    date: readValue(boundary, 'disbursementDate', 'DisbursementDate'),
    amount: readValue(boundary, 'disbursementAmount', 'DisbursementAmount'),
    type: readValue(boundary, 'disbursementType', 'DisbursementType') || '—',
    appliedFromEmiNo,
    outstandingPrincipalBefore: readValue(boundary, 'outstandingPrincipalBefore', 'OutstandingPrincipalBefore'),
    outstandingPrincipalAfter: readValue(boundary, 'outstandingPrincipalAfter', 'OutstandingPrincipalAfter'),
    maturityDate: readValue(boundary, 'maturityDate', 'MaturityDate'),
    relatedScheduleId: readValue(boundary, 'relatedScheduleId', 'RelatedScheduleId'),
    relatedScheduleVersion: readValue(boundary, 'relatedScheduleVersion', 'RelatedScheduleVersion'),
    furtherDisbursementRequestId: readValue(boundary, 'furtherDisbursementRequestId', 'FurtherDisbursementRequestId'),
    proposed,
  };
}

export function formatDisbursementOrdinal(value) {
  const sequence = numeric(value);
  if (!Number.isInteger(sequence) || sequence <= 0) return '';
  const suffix = sequence % 100 >= 11 && sequence % 100 <= 13
    ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[sequence % 10] || 'th');
  return `${sequence}${suffix}`;
}

export function buildContinuousScheduleRows(details = [], boundaries = [], previewMarkers = []) {
  const installments = Array.isArray(details) ? details : [];
  const sourceMarkers = [...(Array.isArray(boundaries) ? boundaries : []), ...(Array.isArray(previewMarkers) ? previewMarkers : [])];
  const markers = sourceMarkers
    .map((boundary, index) => normalizeMarker(boundary, index))
    .filter(Boolean)
    .sort((left, right) => {
      const emiDifference = left.appliedFromEmiNo - right.appliedFromEmiNo;
      if (emiDifference !== 0) return emiDifference;
      const leftSequence = numeric(left.sequence);
      const rightSequence = numeric(right.sequence);
      if (leftSequence !== null && rightSequence !== null && leftSequence !== rightSequence) return leftSequence - rightSequence;
      return left.key.localeCompare(right.key);
    });

  const rows = [];
  let markerIndex = 0;
  installments.forEach((detail, index) => {
    const emiNo = numeric(readValue(detail, 'emiNo', 'EmiNo'));
    while (markerIndex < markers.length && (emiNo === null || markers[markerIndex].appliedFromEmiNo <= emiNo)) {
      rows.push(markers[markerIndex]);
      markerIndex += 1;
    }
    rows.push({
      kind: 'installment',
      detail,
      key: `installment-${readValue(detail, 'operationsRepaymentScheduleDetailId', 'OperationsRepaymentScheduleDetailId', 'id', 'Id') ?? `${emiNo ?? 'row'}-${index}`}`,
    });
  });
  while (markerIndex < markers.length) {
    rows.push(markers[markerIndex]);
    markerIndex += 1;
  }
  return rows;
}

function MarkerRow({ row }) {
  const ordinal = formatDisbursementOrdinal(row.sequence);
  const title = `${ordinal ? `${ordinal} ` : ''}Disbursement — +${formatScheduleAmount(row.amount)}${row.proposed ? ' (Proposed)' : ''}`;
  return (
    <tr className={`operations-repayment-marker-row${row.proposed ? ' operations-repayment-marker-row--proposed' : ''}`}>
      <td colSpan={8}>
        <div className="operations-repayment-marker-content">
          <div className="operations-repayment-marker-line">
            <strong>{title}</strong>
            <span aria-hidden="true">|</span>
            <span>{formatScheduleDate(row.date)}</span>
            <span aria-hidden="true">|</span>
            <span>Outstanding: {formatScheduleAmount(row.outstandingPrincipalBefore)} → {formatScheduleAmount(row.outstandingPrincipalAfter)}</span>
          </div>
        </div>
      </td>
    </tr>
  );
}

export default function ContinuousRepaymentSchedule({
  details = [],
  boundaries = [],
  previewMarkers = [],
  loading = false,
  isPreview = false,
  totals = null,
}) {
  const rows = buildContinuousScheduleRows(details, boundaries, previewMarkers);
  const title = isPreview ? 'Amortization Schedule Preview' : 'Amortization Schedule';
  const emptyText = loading ? 'Loading active repayment schedule…' : isPreview ? 'No combined preview rows available.' : 'No repayment schedule rows available.';

  return (
    <section className="operations-repayment-panel" aria-labelledby="operations-repayment-table-title">
      <div className="operations-repayment-panel-heading">
        <div>
          <h2 id="operations-repayment-table-title">{title}</h2>
          <p>{isPreview ? 'Combined request preview with proposed disbursement markers.' : 'Continuous authoritative schedule with disbursement history markers.'}</p>
        </div>
      </div>
      <div className="operations-repayment-table-wrap">
        <table className="operations-repayment-table operations-repayment-continuous-table">
          <thead>
            <tr>
              <th>EMI No</th>
              <th>EMI Date</th>
              <th>Opening Balance</th>
              <th>EMI Amount</th>
              <th>Interest</th>
              <th>Principal</th>
              <th>Closing Balance</th>
              <th>Payment Status</th>
            </tr>
          </thead>
          <tbody>
            {!rows.length ? <tr><td colSpan={8} className="operations-repayment-empty-cell">{emptyText}</td></tr> : rows.map((row) => (
              row.kind === 'marker' ? <MarkerRow key={row.key} row={row} /> : (
                <tr key={row.key}>
                  <td>{formatScheduleNumber(readValue(row.detail, 'emiNo', 'EmiNo'))}</td>
                  <td>{formatScheduleDate(readValue(row.detail, 'emiDate', 'EmiDate'))}</td>
                  <td>{formatScheduleAmount(readValue(row.detail, 'openingBalance', 'OpeningBalance'))}</td>
                  <td>{formatScheduleAmount(readValue(row.detail, 'emiAmount', 'EmiAmount'))}</td>
                  <td>{formatScheduleAmount(readValue(row.detail, 'interestAmount', 'InterestAmount'))}</td>
                  <td>{formatScheduleAmount(readValue(row.detail, 'principalAmount', 'PrincipalAmount'))}</td>
                  <td>{formatScheduleAmount(readValue(row.detail, 'closingBalance', 'ClosingBalance'))}</td>
                  <td>
                    {(() => {
                      const status = getSchedulePaymentStatus(row.detail);
                      return <span className={`operations-repayment-payment-status ${getSchedulePaymentStatusClass(status)}`}>{status}</span>;
                    })()}
                  </td>
                </tr>
              )
            ))}
          </tbody>
          {details.length > 0 && totals && (
            <tfoot>
              <tr>
                <th colSpan={3}>{isPreview ? 'Full combined schedule total' : 'Total'}</th>
                <th>{formatScheduleAmount(totals.emi)}</th>
                <th>{formatScheduleAmount(totals.interest)}</th>
                <th>{formatScheduleAmount(totals.principal)}</th>
                <th>—</th>
                <th>—</th>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </section>
  );
}

