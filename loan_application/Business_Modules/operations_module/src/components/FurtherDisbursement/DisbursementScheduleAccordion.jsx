import { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatIndianAmount } from '../../../../../Core/src/utils/amountHelper';
import './DisbursementScheduleAccordion.css';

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

function rowsFrom(value) {
  return Array.isArray(value)
    ? value.filter((row) => row && typeof row === 'object' && !Array.isArray(row))
    : [];
}

function formatAmount(value) {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(number) ? `₹${formatIndianAmount(number, true)}` : '—';
}

function formatDate(value) {
  if (!value) return '—';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '—';
  return parsed.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

function formatNumber(value) {
  if (value === null || value === undefined || value === '') return '—';
  const number = Number(value);
  return Number.isFinite(number) ? String(number) : String(value);
}

function numericAmount(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(number) ? number : null;
}

function sumRows(rows, field) {
  return rows.reduce((total, row) => {
    const amount = numericAmount(readValue(row, field, `${field.charAt(0).toUpperCase()}${field.slice(1)}`));
    return amount === null ? total : total + amount;
  }, 0);
}

function displayValue(value) {
  return value === null || value === undefined || value === '' ? '—' : String(value);
}

function isTrue(value) {
  return value === true || ['true', '1', 'yes'].includes(String(value || '').trim().toLowerCase());
}

function sameIdentifier(left, right) {
  return left !== null && left !== undefined
    && right !== null && right !== undefined
    && String(left).trim() === String(right).trim();
}

function normalizeSchedule(value) {
  if (!value || typeof value !== 'object') return { schedule: null, details: [] };
  const schedule = readValue(value, 'schedule') || value;
  const details = readValue(value, 'details', 'installments') || readValue(schedule, 'details', 'installments');
  return {
    schedule: schedule && typeof schedule === 'object' ? schedule : null,
    details: rowsFrom(details),
  };
}

function getSectionRows(section) {
  return rowsFrom(
    readValue(section, 'installments', 'details', 'scheduleDetails', 'repaymentScheduleDetails')
  );
}

function sectionValue(section, key, ...aliases) {
  return readValue(section, key, ...aliases)
    ?? readValue(readValue(section, 'summary'), key, ...aliases);
}

function sectionEmiRange(section) {
  const explicitRange = sectionValue(section, 'emiNumberRange', 'emiRange', 'applicableEmiRange');
  if (explicitRange !== null) {
    if (typeof explicitRange === 'object') {
      const from = readValue(explicitRange, 'from', 'start', 'emiStartNo');
      const to = readValue(explicitRange, 'to', 'end', 'emiEndNo');
      if (from !== null && to !== null) return `${from}–${to}`;
    } else {
      return String(explicitRange);
    }
  }

  const from = sectionValue(section, 'emiStartNo', 'startEmiNo', 'fromEmiNo');
  const to = sectionValue(section, 'emiEndNo', 'endEmiNo', 'toEmiNo');
  return from !== null && to !== null ? `${from}–${to}` : '—';
}

export function formatDisbursementSequenceLabel(value) {
  const number = Number(value);
  if (!Number.isInteger(number) || number <= 0) return displayValue(value);
  if (number === 1) return 'First';
  if (number === 2) return 'Second';
  if (number === 3) return 'Third';
  const suffix = number % 100 >= 11 && number % 100 <= 13
    ? 'th'
    : ({ 1: 'st', 2: 'nd', 3: 'rd' }[number % 10] || 'th');
  return `${number}${suffix}`;
}

function installmentKey(row, index) {
  const detailId = readValue(row, 'operationsRepaymentScheduleDetailId', 'id');
  const emiNo = readValue(row, 'emiNo', 'EmiNo');
  const emiDate = readValue(row, 'emiDate', 'EmiDate');
  return `${detailId ?? emiNo ?? emiDate ?? 'installment'}-${index}`;
}

export function DisbursementInstallmentTable({ rows, emptyText = 'No installment rows returned.' }) {
  return (
    <div className="operations-further-disbursement-active-schedule-wrap">
      <table className="operations-further-disbursement-active-schedule">
        <colgroup><col /><col /><col /><col /><col /><col /><col /><col /></colgroup>
        <thead>
          <tr>
            <th scope="col">EMI No.</th>
            <th scope="col">EMI Date</th>
            <th scope="col">Days</th>
            <th scope="col" className="operations-further-disbursement-schedule-financial">Opening Balance</th>
            <th scope="col" className="operations-further-disbursement-schedule-financial">EMI Amount</th>
            <th scope="col" className="operations-further-disbursement-schedule-financial">Interest Amount</th>
            <th scope="col" className="operations-further-disbursement-schedule-financial">Principal Amount</th>
            <th scope="col" className="operations-further-disbursement-schedule-financial">Closing Balance</th>
          </tr>
        </thead>
        <tbody>
          {rows.length ? rows.map((row, index) => (
            <tr key={installmentKey(row, index)}>
              <td>{formatNumber(readValue(row, 'emiNo', 'EmiNo'))}</td>
              <td>{formatDate(readValue(row, 'emiDate', 'EmiDate'))}</td>
              <td>{formatNumber(readValue(row, 'daysInPeriod', 'DaysInPeriod', 'days', 'Days'))}</td>
              <td className="operations-further-disbursement-schedule-financial">{formatAmount(readValue(row, 'openingBalance', 'OpeningBalance'))}</td>
              <td className="operations-further-disbursement-schedule-financial">{formatAmount(readValue(row, 'emiAmount', 'EmiAmount'))}</td>
              <td className="operations-further-disbursement-schedule-financial">{formatAmount(readValue(row, 'interestAmount', 'InterestAmount'))}</td>
              <td className="operations-further-disbursement-schedule-financial">{formatAmount(readValue(row, 'principalAmount', 'PrincipalAmount'))}</td>
              <td className="operations-further-disbursement-schedule-financial">{formatAmount(readValue(row, 'closingBalance', 'ClosingBalance'))}</td>
            </tr>
          )) : (
            <tr><td colSpan={8} className="operations-further-disbursement-empty">{emptyText}</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

function ScheduleTotals({ rows, title }) {
  if (!rows.length) return null;
  const orderedRows = [...rows].sort((left, right) => (
    Number(readValue(left, 'emiNo', 'EmiNo')) - Number(readValue(right, 'emiNo', 'EmiNo'))
  ));
  const finalRow = orderedRows[orderedRows.length - 1];
  return (
    <dl className="operations-further-disbursement-accordion-summary">
      <div><dt>{title} EMI</dt><dd>{formatAmount(sumRows(rows, 'emiAmount'))}</dd></div>
      <div><dt>{title} Interest</dt><dd>{formatAmount(sumRows(rows, 'interestAmount'))}</dd></div>
      <div><dt>{title} Principal</dt><dd>{formatAmount(sumRows(rows, 'principalAmount'))}</dd></div>
      <div><dt>{title} Repayment</dt><dd>{formatAmount(sumRows(rows, 'emiAmount'))}</dd></div>
      <div><dt>{title} Final Closing Balance</dt><dd>{formatAmount(readValue(finalRow, 'closingBalance', 'ClosingBalance'))}</dd></div>
    </dl>
  );
}

function scheduleIdentity(scheduleState) {
  const { schedule } = normalizeSchedule(scheduleState);
  return {
    schedule,
    id: readValue(
      schedule,
      'activeScheduleId',
      'ActiveScheduleId',
      'operationsRepaymentScheduleId',
      'OperationsRepaymentScheduleId',
      'repaymentScheduleId',
      'RepaymentScheduleId',
      'scheduleId',
      'ScheduleId',
      'id',
      'Id',
    ),
    version: readValue(
      schedule,
      'activeScheduleVersion',
      'ActiveScheduleVersion',
      'scheduleVersion',
      'ScheduleVersion',
      'version',
      'Version',
    ),
  };
}

export function validateDisbursementBoundaryHistory(
  boundaries,
  scheduleState,
  { agentCustomerId = null, applicationProductDetailsId = null } = {},
) {
  if (!Array.isArray(boundaries) || !boundaries.length) {
    return { valid: false, error: 'No further-disbursement history is available.' };
  }

  const { schedule, id: activeScheduleId, version: activeScheduleVersion } = scheduleIdentity(scheduleState);
  if (!schedule || activeScheduleId === null || activeScheduleVersion === null) {
    return { valid: false, error: 'The active repayment schedule identity is unavailable.' };
  }

  const envelope = boundaries?.metadata;
  const returnedCustomerId = readValue(envelope, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  const returnedProductId = readValue(envelope, 'applicationProductDetailsId', 'ApplicationProductDetailsId', 'productId', 'ProductId');
  const returnedActiveScheduleId = readValue(envelope, 'activeScheduleId', 'ActiveScheduleId');
  const returnedActiveScheduleVersion = readValue(envelope, 'activeScheduleVersion', 'ActiveScheduleVersion');
  if ((returnedCustomerId !== null && !sameIdentifier(returnedCustomerId, agentCustomerId))
    || (returnedProductId !== null && !sameIdentifier(returnedProductId, applicationProductDetailsId))) {
    return { valid: false, error: 'Further-disbursement history does not match the selected customer and application product.' };
  }
  if (returnedActiveScheduleId === null || returnedActiveScheduleVersion === null) {
    return { valid: false, error: 'Further-disbursement history does not include the active schedule identity.' };
  }
  if (!sameIdentifier(returnedActiveScheduleId, activeScheduleId)
    || !sameIdentifier(returnedActiveScheduleVersion, activeScheduleVersion)) {
    return { valid: false, error: 'Further-disbursement history does not match the active schedule version.' };
  }

  const normalizedBoundaries = boundaries.map((boundary, index) => ({
    boundary,
    sequence: readValue(boundary, 'sequence'),
    amount: readValue(boundary, 'disbursementAmount'),
    date: readValue(boundary, 'disbursementDate'),
    appliedFromEmiDate: readValue(boundary, 'appliedFromEmiDate'),
    appliedFromEmiNo: Number(readValue(boundary, 'appliedFromEmiNo')),
    relatedScheduleId: readValue(boundary, 'relatedScheduleId'),
    relatedScheduleVersion: readValue(boundary, 'relatedScheduleVersion'),
    boundaryCustomerId: readValue(boundary, 'agentCustomerId', 'customerId'),
    boundaryProductId: readValue(boundary, 'applicationProductDetailsId', 'productId'),
    index,
  }));

  if (normalizedBoundaries.some((item) => (
    item.sequence === null
    || item.amount === null
    || item.date === null
    || item.appliedFromEmiDate === null
    || !Number.isInteger(item.appliedFromEmiNo)
    || item.appliedFromEmiNo <= 0
    || item.relatedScheduleId === null
    || item.relatedScheduleVersion === null
    || (item.boundaryCustomerId !== null && !sameIdentifier(item.boundaryCustomerId, agentCustomerId))
    || (item.boundaryProductId !== null && !sameIdentifier(item.boundaryProductId, applicationProductDetailsId))
  ))) {
    return { valid: false, error: 'Further-disbursement history contains invalid boundary metadata.' };
  }

  normalizedBoundaries.sort((left, right) => {
    const sequenceDifference = Number(left.sequence) - Number(right.sequence);
    return Number.isFinite(sequenceDifference) && sequenceDifference !== 0
      ? sequenceDifference
      : left.index - right.index;
  });

  let previousAppliedFromEmiNo = null;
  for (const item of normalizedBoundaries) {
    if (previousAppliedFromEmiNo !== null && item.appliedFromEmiNo < previousAppliedFromEmiNo) {
      return { valid: false, error: 'Further-disbursement history contains an invalid EMI boundary order.' };
    }
    previousAppliedFromEmiNo = item.appliedFromEmiNo;
  }

  const activeMatches = normalizedBoundaries.filter((item) => (
    sameIdentifier(item.relatedScheduleId, activeScheduleId)
    && sameIdentifier(item.relatedScheduleVersion, activeScheduleVersion)
  ));

  const explicitlyActive = normalizedBoundaries.filter((item) => {
    const activeValue = readValue(item.boundary, 'isActive', 'active', 'isCurrent', 'isLatestDisbursement');
    return activeValue !== null && isTrue(activeValue);
  });
  if (explicitlyActive.length > 1) {
    return { valid: false, error: 'Further-disbursement history contains an inconsistent active schedule marker.' };
  }

  return {
    valid: true,
    boundaries: normalizedBoundaries,
    // Boundary schedule identities describe the schedule that was active
    // when the disbursement was applied. After a standalone interest-rate
    // revision they may all be historical, so the root active identity is
    // authoritative and no boundary is forced to reference it.
    activeBoundary: explicitlyActive[0] || activeMatches[0] || normalizedBoundaries[normalizedBoundaries.length - 1],
  };
}

export function buildDisbursementScheduleSections(boundaries, scheduleState, identityOptions = {}) {
  const { details } = normalizeSchedule(scheduleState);
  if (!Array.isArray(boundaries) || !boundaries.length || !details.length) return null;

  const validation = validateDisbursementBoundaryHistory(boundaries, scheduleState, identityOptions);
  if (!validation.valid) return null;

  const normalizedBoundaries = validation.boundaries;
  const detailEmis = details.map((row) => Number(readValue(row, 'emiNo', 'EmiNo')));
  if (detailEmis.some((emiNo) => !Number.isInteger(emiNo)) || new Set(detailEmis).size !== detailEmis.length) return null;

  const activeBoundaryIndex = normalizedBoundaries.indexOf(validation.activeBoundary);
  const installmentsByBoundary = normalizedBoundaries.map(() => []);
  details.forEach((row) => {
    const emiNo = Number(readValue(row, 'emiNo', 'EmiNo'));
    let ownerIndex = -1;
    normalizedBoundaries.forEach((item, index) => {
      if (item.appliedFromEmiNo <= emiNo) ownerIndex = index;
    });
    if (ownerIndex < 0) ownerIndex = 0;
    installmentsByBoundary[ownerIndex].push(row);
  });

  return normalizedBoundaries.map((item, index) => {
    const installments = installmentsByBoundary[index];
    const installmentEmis = installments.map((row) => Number(readValue(row, 'emiNo', 'EmiNo')));
    return {
      ...item.boundary,
      installments,
      emiStartNo: installments.length ? Math.min(...installmentEmis) : null,
      emiEndNo: installments.length ? Math.max(...installmentEmis) : null,
      isLatest: index === activeBoundaryIndex,
      isCurrent: index === activeBoundaryIndex,
    };
  });
}

function SectionSummary({ section }) {
  const fields = [
    ['Previous Outstanding Principal', sectionValue(section, 'previousOutstandingPrincipal', 'outstandingPrincipalBefore')],
    ['Additional Disbursement Amount', sectionValue(section, 'additionalDisbursementAmount', 'disbursementAmount')],
    ['Revised Outstanding Principal', sectionValue(section, 'outstandingPrincipalAfter')],
    ['Remaining Tenure at Revision', sectionValue(section, 'remainingTenureAtRevision', 'remainingTenure')],
    ['Effective EMI Date', sectionValue(section, 'effectiveEmiDate', 'appliedFromEmiDate')],
    ['Schedule Status', isTrue(readValue(section, 'isLatest', 'isCurrent', 'isActive', 'active')) ? 'Active' : 'Historical'],
  ];
  if (!fields.some(([, value]) => value !== null && value !== undefined && value !== '')) return null;

  return (
    <dl className="operations-further-disbursement-accordion-summary">
      {fields.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{label.includes('Date') ? formatDate(value) : label.includes('Principal') || label.includes('Amount') ? formatAmount(value) : displayValue(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

export function DisbursementScheduleSection({ section, sectionKey, expanded, onToggle }) {
  const rows = getSectionRows(section);
  const resolvedSectionKey = sectionKey || String(readValue(section, 'id', 'disbursementId', 'scheduleSectionId', 'sequence') ?? 'section');
  const sequence = sectionValue(section, 'disbursementSequence', 'sequence', 'disbursementNumber');
  const date = sectionValue(section, 'disbursementDate');
  const amount = sectionValue(section, 'disbursementAmount', 'amount');
  const contentId = `disbursement-schedule-section-${resolvedSectionKey.replace(/[^a-zA-Z0-9_-]/g, '-')}`;

  return (
    <section className={`operations-further-disbursement-accordion-section${expanded ? ' operations-further-disbursement-accordion-section--expanded' : ''}`}>
      <button
        type="button"
        className="operations-further-disbursement-accordion-trigger"
        aria-expanded={expanded}
        aria-controls={contentId}
        onClick={onToggle}
      >
        <span className="operations-further-disbursement-accordion-sequence">{formatDisbursementSequenceLabel(sequence)} Disbursement</span>
        <span className="operations-further-disbursement-accordion-meta">
          <span><small>Date</small>{formatDate(date)}</span>
          <span className="operations-further-disbursement-accordion-meta--amount"><small>Amount</small>{formatAmount(amount)}</span>
          <span><small>EMI Range</small>{sectionEmiRange(section)}</span>
        </span>
        <ChevronDown className="operations-further-disbursement-accordion-chevron" size={17} aria-hidden="true" />
      </button>
      <div
        id={contentId}
        className={`operations-further-disbursement-accordion-content${expanded ? ' operations-further-disbursement-accordion-content--expanded' : ''}`}
        aria-hidden={!expanded}
      >
        <div className="operations-further-disbursement-accordion-content-inner">
          <SectionSummary section={section} />
          {rows.length ? (
            <>
              <DisbursementInstallmentTable rows={rows} />
              <ScheduleTotals rows={rows} title="Section" />
            </>
          ) : (
            <div className="operations-further-disbursement-empty" role="status">
              Historical installment rows are not available in the active schedule.
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export function ContinuousScheduleFallback({ scheduleState, loading }) {
  const { schedule, details } = normalizeSchedule(scheduleState);
  return (
    <section className="operations-further-disbursement-section" aria-labelledby="active-repayment-schedule-heading">
      <div className="operations-further-disbursement-section-heading">
        <div>
          <h2 id="active-repayment-schedule-heading">Active Repayment Schedule</h2>
          <p>Saved backend schedule. Preview values are shown separately and do not replace this schedule.</p>
        </div>
        {schedule && readValue(schedule, 'scheduleVersion') !== null && (
          <span>Schedule v{displayValue(readValue(schedule, 'scheduleVersion'))}</span>
        )}
      </div>
      <DisbursementInstallmentTable
        rows={loading ? [] : details}
        emptyText={loading ? 'Loading active repayment schedule…' : schedule ? 'No active schedule rows returned.' : 'No saved active repayment schedule found.'}
      />
    </section>
  );
}

export default function DisbursementScheduleAccordion({ boundaries, sections, fallbackSchedule, loading }) {
  const sectionSource = useMemo(() => (
    Array.isArray(sections) ? sections : buildDisbursementScheduleSections(boundaries, fallbackSchedule)
  ), [boundaries, fallbackSchedule, sections]);
  const normalizedSections = useMemo(
    () => (Array.isArray(sectionSource) ? sectionSource.map((section, index) => ({
      section,
      rows: getSectionRows(section),
      key: `${String(readValue(section, 'id', 'disbursementId', 'scheduleSectionId', 'sequence') ?? 'metadata')}-${index}`,
    })).filter(({ section }) => section && typeof section === 'object') : []),
    [sectionSource]
  );
  const sectionSignature = normalizedSections.map(({ key, rows, section }) => `${key}:${rows.length}:${isTrue(readValue(section, 'isLatest', 'isCurrent'))}`).join('|');
  const [expandedKeys, setExpandedKeys] = useState(() => new Set());

  useEffect(() => {
    if (!normalizedSections.length) {
      setExpandedKeys(new Set());
      return;
    }
    const latestSection = normalizedSections.find(({ section }) => isTrue(
      readValue(section, 'isLatest', 'latest', 'isCurrent', 'isLatestDisbursement')
    ));
    setExpandedKeys(latestSection ? new Set([latestSection.key]) : new Set());
  }, [sectionSignature]);

  if (!normalizedSections.length) {
    return <ContinuousScheduleFallback scheduleState={fallbackSchedule} loading={loading} />;
  }

  const fallbackRows = normalizeSchedule(fallbackSchedule).details;
  const overallRows = fallbackRows.length
    ? fallbackRows
    : normalizedSections.flatMap(({ rows }) => rows);

  const toggleSection = (key) => {
    setExpandedKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  return (
    <section className="operations-further-disbursement-section" aria-labelledby="disbursement-schedule-accordion-heading">
      <div className="operations-further-disbursement-section-heading">
        <div>
          <h2 id="disbursement-schedule-accordion-heading">Repayment Schedule by Disbursement</h2>
          <p>Backend-linked schedule sections. Preview values remain separate from the saved schedule.</p>
        </div>
      </div>
      <div className="operations-further-disbursement-accordion-list">
        {normalizedSections.map(({ section, key }) => (
          <DisbursementScheduleSection
            key={key}
            section={section}
            sectionKey={key}
            expanded={expandedKeys.has(key)}
            onToggle={() => toggleSection(key)}
          />
        ))}
      </div>
      <ScheduleTotals rows={overallRows} title="Overall" />
    </section>
  );
}
