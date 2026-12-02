import { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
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

function displayValue(value) {
  return value === null || value === undefined || value === '' ? '—' : String(value);
}

function isTrue(value) {
  return value === true || ['true', '1', 'yes'].includes(String(value || '').trim().toLowerCase());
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

export function buildDisbursementScheduleSections(boundaries, scheduleState) {
  const { details } = normalizeSchedule(scheduleState);
  if (!Array.isArray(boundaries) || !boundaries.length || !details.length) return null;

  const normalizedBoundaries = boundaries.map((boundary) => ({
    boundary,
    sequence: readValue(boundary, 'sequence'),
    amount: readValue(boundary, 'disbursementAmount'),
    date: readValue(boundary, 'disbursementDate'),
    appliedFromEmiDate: readValue(boundary, 'appliedFromEmiDate'),
    appliedFromEmiNo: Number(readValue(boundary, 'appliedFromEmiNo')),
    relatedScheduleId: readValue(boundary, 'relatedScheduleId'),
    relatedScheduleVersion: readValue(boundary, 'relatedScheduleVersion'),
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
  ))) return null;

  const seenBoundaryEmis = new Set();
  let previousBoundaryEmi = null;
  for (const item of normalizedBoundaries) {
    if (seenBoundaryEmis.has(item.appliedFromEmiNo)) return null;
    if (previousBoundaryEmi !== null && item.appliedFromEmiNo <= previousBoundaryEmi) return null;
    seenBoundaryEmis.add(item.appliedFromEmiNo);
    previousBoundaryEmi = item.appliedFromEmiNo;
  }

  const detailEmis = details.map((row) => Number(readValue(row, 'emiNo', 'EmiNo')));
  if (detailEmis.some((emiNo) => !Number.isInteger(emiNo)) || new Set(detailEmis).size !== detailEmis.length) return null;
  const maxDetailEmi = Math.max(...detailEmis);
  const assignedEmis = new Set();
  const mappedSections = normalizedBoundaries.map((item, index) => {
    const nextBoundary = normalizedBoundaries[index + 1];
    const endEmi = nextBoundary ? nextBoundary.appliedFromEmiNo - 1 : maxDetailEmi;
    if (endEmi < item.appliedFromEmiNo) return null;
    const installments = details.filter((row) => {
      const emiNo = Number(readValue(row, 'emiNo', 'EmiNo'));
      return emiNo >= item.appliedFromEmiNo && emiNo <= endEmi;
    });
    if (!installments.length) return null;
    installments.forEach((row) => assignedEmis.add(Number(readValue(row, 'emiNo', 'EmiNo'))));
    return {
      ...item.boundary,
      installments,
      emiStartNo: item.appliedFromEmiNo,
      emiEndNo: endEmi,
      isLatest: index === normalizedBoundaries.length - 1,
    };
  });

  if (mappedSections.some((section) => !section) || assignedEmis.size !== detailEmis.length) return null;
  return mappedSections;
}

function SectionSummary({ section }) {
  const fields = [
    ['Previous Outstanding Principal', sectionValue(section, 'previousOutstandingPrincipal', 'outstandingPrincipalBefore')],
    ['Additional Disbursement Amount', sectionValue(section, 'additionalDisbursementAmount', 'disbursementAmount')],
    ['Revised Outstanding Principal', sectionValue(section, 'outstandingPrincipalAfter')],
    ['Remaining Tenure at Revision', sectionValue(section, 'remainingTenureAtRevision', 'remainingTenure')],
    ['Effective EMI Date', sectionValue(section, 'effectiveEmiDate', 'appliedFromEmiDate')],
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
          <DisbursementInstallmentTable rows={rows} />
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
    })).filter(({ rows }) => rows.length > 0) : []),
    [sectionSource]
  );
  const sectionSignature = normalizedSections.map(({ key, rows }) => `${key}:${rows.length}`).join('|');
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
    </section>
  );
}
