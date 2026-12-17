import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Eye, FileText, RefreshCw, Save, TriangleAlert } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import OperationsLayout from '../../../layouts/OperationsLayout';
import { ROUTES } from '../../../config/routeConfig';
import operationsForeclosureService, { getForeclosureApiErrorMessage, resolveForeclosureLoanIdentity } from '../../../services/operationsForeclosureService';
import {
  downloadForeclosureBoundPdf,
  generateAndSaveSoaPdf,
  loadForeclosureBoundDocumentStatuses,
} from '../../../services/operationsForeclosureDocumentsService';
import { formatDate, formatDateTime, getIstCalendarDateString, getIstTodayDateString } from '../../../../../../Core/src/utils/dateHelper';
import './Foreclosure.css';

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') return record[key];
  }
  return null;
}

function unwrapRecord(value) {
  if (!value || typeof value !== 'object') return {};
  if (value.value && typeof value.value === 'object' && !Array.isArray(value.value)) return value.value;
  if (value.result && typeof value.result === 'object' && !Array.isArray(value.result)) return value.result;
  if (value.data && typeof value.data === 'object' && !Array.isArray(value.data)) return value.data;
  return value;
}

function getCalculationId(record) {
  return readValue(record, 'operationsForeclosureCalculationId', 'foreclosureCalculationId', 'id');
}

function formatAmount(value, missingLabel = '—') {
  if (value === null || value === undefined || value === '') return missingLabel;
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? numericValue.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : String(value);
}

function formatPercent(value) {
  if (value === null || value === undefined || value === '') return '—';
  const numericValue = Number(value);
  return Number.isFinite(numericValue) ? `${numericValue.toFixed(2)}%` : String(value);
}

function normalizeDateInputValue(value) {
  if (value === null || value === undefined || String(value).trim() === '') return '';
  const text = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    const [year, month, day] = text.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day) return text;
    return '';
  }
  return getIstCalendarDateString(value) || '';
}

function isValidDateInput(value) {
  return Boolean(value) && normalizeDateInputValue(value) === value;
}

function formatDisplayDate(value) {
  return value ? formatDate(value) : '—';
}

function isNonNegativeAmount(value) {
  if (String(value ?? '').trim() === '') return false;
  const numericValue = Number(value);
  return Number.isFinite(numericValue) && numericValue >= 0;
}

function calculationFields(record) {
  const source = unwrapRecord(record);
  return {
    ...source,
    operationsForeclosureCalculationId: getCalculationId(source),
    status: readValue(source, 'status'),
    createdAt: readValue(source, 'createdAt'),
  };
}

function FieldValue({ label, value, amount = false, percent = false, missingLabel = '—' }) {
  return (
    <div className="operations-foreclosure-field-value">
      <dt>{label}</dt>
      <dd>{amount ? formatAmount(value, missingLabel) : percent ? formatPercent(value) : (value === null || value === undefined || value === '' ? missingLabel : String(value))}</dd>
    </div>
  );
}

export default function ForeclosureCalculation() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const agentCustomerId = searchParams.get('applicationId') || '';
  const applicationProductDetailsId = searchParams.get('applicationProductDetailsId') || '';
  const previewRequestRef = useRef(0);
  const calculateInFlightRef = useRef(false);
  const formTouchedRef = useRef(false);
  const [form, setForm] = useState({
    foreclosureDate: getIstTodayDateString(),
    interestForTheMonth: '',
    excessRefundable: '',
  });
  const [applicationState, setApplicationState] = useState({ status: 'idle', data: null, error: '' });
  const [previewState, setPreviewState] = useState({ status: 'idle', data: null, error: '', key: '' });
  const [savedState, setSavedState] = useState({ status: 'idle', data: null, error: '', outdated: false });
  const [validationErrors, setValidationErrors] = useState({});
  const [previewRefreshKey, setPreviewRefreshKey] = useState(0);
  const [calculateState, setCalculateState] = useState('idle');
  const [docStatus, setDocStatus] = useState({
    status: 'idle',
    soa: null,
    letter: null,
    error: '',
  });
  const [soaActionState, setSoaActionState] = useState({ status: 'idle', action: '', error: '' });
  const [soaViewerUrl, setSoaViewerUrl] = useState('');
  const soaInFlightRef = useRef(false);
  const soaViewerUrlRef = useRef('');

  const previewKey = useMemo(
    () => `${agentCustomerId}:${applicationProductDetailsId}:${form.foreclosureDate}`,
    [agentCustomerId, applicationProductDetailsId, form.foreclosureDate],
  );

  const refreshDocumentStatuses = useCallback(async (calculationId) => {
    if (!applicationProductDetailsId || calculationId == null || String(calculationId).trim() === '') {
      setDocStatus({ status: 'ready', soa: null, letter: null, error: '' });
      return;
    }
    setDocStatus((current) => ({ ...current, status: 'loading', error: '' }));
    try {
      const statuses = await loadForeclosureBoundDocumentStatuses(applicationProductDetailsId, calculationId);
      setDocStatus({
        status: 'ready',
        soa: statuses.soa,
        letter: statuses.letter,
        error: statuses.soa.loadError || statuses.letter.loadError || '',
      });
    } catch (error) {
      setDocStatus({
        status: 'error',
        soa: null,
        letter: null,
        error: getForeclosureApiErrorMessage(error, 'Unable to load foreclosure document status.'),
      });
    }
  }, [applicationProductDetailsId]);

  useEffect(() => {
    if (!agentCustomerId || !applicationProductDetailsId) {
      setApplicationState({ status: 'error', data: null, error: 'Customer and product context are required to open Foreclosure.' });
      setSavedState({ status: 'ready', data: null, error: '', outdated: false });
      return undefined;
    }

    let cancelled = false;
    setApplicationState({ status: 'loading', data: null, error: '' });
    setSavedState((current) => ({ ...current, status: 'loading', error: '' }));

    Promise.allSettled([
      resolveForeclosureLoanIdentity(agentCustomerId, applicationProductDetailsId),
      operationsForeclosureService.getByCustomer(agentCustomerId, applicationProductDetailsId),
    ]).then(async ([identityResult, latestResult]) => {
      if (cancelled) return;
      if (identityResult.status === 'fulfilled' && identityResult.value.identityStatus === 'verified') {
        setApplicationState({ status: 'ready', data: identityResult.value, error: '' });
      } else {
        const identity = identityResult.status === 'fulfilled' ? identityResult.value : null;
        setApplicationState({
          status: 'error',
          data: identity,
          error: identity?.identityError || getForeclosureApiErrorMessage(identityResult.reason, 'Unable to verify the selected loan identity.'),
        });
      }

      if (latestResult.status === 'rejected') {
        setSavedState({ status: 'error', data: null, error: getForeclosureApiErrorMessage(latestResult.reason, 'Unable to load the latest saved calculation.'), outdated: false });
        setDocStatus({ status: 'ready', soa: null, letter: null, error: '' });
        return;
      }

      const latest = latestResult.value;
      if (!latest) {
        setSavedState({ status: 'ready', data: null, error: '', outdated: false });
        setDocStatus({ status: 'ready', soa: null, letter: null, error: '' });
        return;
      }

      const latestId = getCalculationId(latest);
      let saved = latest;
      if (latestId != null) {
        try {
          saved = await operationsForeclosureService.getById(latestId);
        } catch (error) {
          if (cancelled) return;
          setSavedState({ status: 'error', data: null, error: getForeclosureApiErrorMessage(error, 'Unable to load the saved calculation details.'), outdated: false });
          return;
        }
      }
      if (cancelled) return;
      const mapped = calculationFields(saved);
      setSavedState({ status: 'ready', data: mapped, error: '', outdated: false });
      if (!formTouchedRef.current) {
        setForm((current) => ({
          foreclosureDate: normalizeDateInputValue(readValue(mapped, 'foreclosureDate')) || current.foreclosureDate,
          interestForTheMonth: readValue(mapped, 'interestForTheMonth') ?? current.interestForTheMonth,
          excessRefundable: readValue(mapped, 'excessRefundable') ?? current.excessRefundable,
        }));
      }
      await refreshDocumentStatuses(mapped.operationsForeclosureCalculationId);
    });

    return () => { cancelled = true; };
  }, [agentCustomerId, applicationProductDetailsId, refreshDocumentStatuses]);

  useEffect(() => {
    if (applicationState.status !== 'ready' || !agentCustomerId || !applicationProductDetailsId || !isValidDateInput(form.foreclosureDate)) return undefined;
    const requestId = previewRequestRef.current + 1;
    previewRequestRef.current = requestId;
    const timer = window.setTimeout(async () => {
      setPreviewState((current) => ({ ...current, status: 'loading', error: '' }));
      try {
        const data = await operationsForeclosureService.preview({
          agentCustomerId,
          applicationProductDetailsId,
          foreclosureDate: form.foreclosureDate,
        });
        if (previewRequestRef.current !== requestId) return;
        setPreviewState({ status: 'ready', data, error: '', key: previewKey });
      } catch (error) {
        if (previewRequestRef.current !== requestId) return;
        setPreviewState((current) => ({ ...current, status: 'error', error: getForeclosureApiErrorMessage(error, 'Unable to load the foreclosure preview.') }));
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
      previewRequestRef.current += 1;
    };
  }, [agentCustomerId, applicationProductDetailsId, applicationState.status, form.foreclosureDate, previewKey, previewRefreshKey]);

  useEffect(() => () => { previewRequestRef.current += 1; }, []);

  useEffect(() => () => {
    if (soaViewerUrlRef.current) URL.revokeObjectURL(soaViewerUrlRef.current);
  }, []);

  const updateField = (field, value) => {
    formTouchedRef.current = true;
    setForm((current) => ({ ...current, [field]: value }));
    setSavedState((current) => current.data ? { ...current, outdated: true } : current);
    setValidationErrors((current) => ({ ...current, [field]: '' }));
  };

  const closeSoaViewer = () => {
    if (soaViewerUrlRef.current) URL.revokeObjectURL(soaViewerUrlRef.current);
    soaViewerUrlRef.current = '';
    setSoaViewerUrl('');
  };

  const openSoaViewer = (blob) => {
    const nextUrl = URL.createObjectURL(blob);
    if (soaViewerUrlRef.current) URL.revokeObjectURL(soaViewerUrlRef.current);
    soaViewerUrlRef.current = nextUrl;
    setSoaViewerUrl(nextUrl);
  };

  const handleDateChange = (event) => {
    const rawValue = event.target.value;
    const normalizedValue = normalizeDateInputValue(rawValue);
    if (rawValue && !normalizedValue) toast.error('Enter a valid foreclosure date.');
    updateField('foreclosureDate', normalizedValue);
  };

  const handleCalculate = async () => {
    const errors = {};
    if (!agentCustomerId || !applicationProductDetailsId) errors.context = 'Customer and product context are required.';
    if (!isValidDateInput(form.foreclosureDate)) errors.foreclosureDate = 'Enter a valid foreclosure date.';
    if (!isNonNegativeAmount(form.interestForTheMonth)) errors.interestForTheMonth = 'Enter a non-negative monthly interest amount.';
    if (!isNonNegativeAmount(form.excessRefundable)) errors.excessRefundable = 'Enter a non-negative excess refundable amount.';
    if (applicationState.status !== 'ready') errors.context = applicationState.error || 'The selected loan identity could not be verified.';
    if (previewState.status !== 'ready' || previewState.key !== previewKey) errors.preview = 'Wait for a successful preview for the current foreclosure date before saving.';
    if (Object.keys(errors).length) {
      setValidationErrors(errors);
      toast.error(Object.values(errors)[0]);
      return;
    }
    if (calculateInFlightRef.current) return;

    calculateInFlightRef.current = true;
    setCalculateState('loading');
    setValidationErrors({});
    try {
      const saved = await operationsForeclosureService.calculate({
        agentCustomerId,
        applicationProductDetailsId,
        foreclosureDate: form.foreclosureDate,
        interestForTheMonth: Number(form.interestForTheMonth),
        excessRefundable: Number(form.excessRefundable),
      });
      const mapped = calculationFields(saved);
      setSavedState({ status: 'ready', data: mapped, error: '', outdated: false });
      toast.success('Foreclosure calculation saved. Regenerate SOA and Foreclosure Letter if they are marked stale.');
      await refreshDocumentStatuses(mapped.operationsForeclosureCalculationId);
    } catch (error) {
      toast.error(getForeclosureApiErrorMessage(error, 'Unable to save the foreclosure calculation.'));
    } finally {
      calculateInFlightRef.current = false;
      setCalculateState('idle');
    }
  };

  const application = applicationState.data;
  const preview = previewState.data;
  const saved = savedState.data;
  const canSaveSoa = Boolean(
    saved?.operationsForeclosureCalculationId
    && !savedState.outdated
    && applicationState.status === 'ready'
    && application?.customerCode
  );
  const soaBusy = soaActionState.status === 'loading';
  const soaRequiresRefresh = Boolean(docStatus.soa?.requiresRefresh);
  const letterRequiresRefresh = Boolean(docStatus.letter?.requiresRefresh);

  const handleSaveSoa = async () => {
    const calcId = savedState.data?.operationsForeclosureCalculationId;
    if (!calcId || savedState.outdated || soaInFlightRef.current) return;
    soaInFlightRef.current = true;
    setSoaActionState({ status: 'loading', action: 'save', error: '' });
    try {
      const { pdf, fileName } = await generateAndSaveSoaPdf({
        agentCustomerId,
        applicationProductDetailsId,
        customerCode: applicationState.data?.customerCode,
        operationsForeclosureCalculationId: calcId,
      });
      await refreshDocumentStatuses(calcId);
      openSoaViewer(pdf.output('blob'));
      setSoaActionState({ status: 'ready', action: '', error: '' });
      toast.success(`SOA PDF saved (${fileName}).`);
    } catch (error) {
      const message = getForeclosureApiErrorMessage(error, 'Unable to generate and save the SOA PDF.');
      setSoaActionState({ status: 'error', action: '', error: message });
      toast.error(message);
    } finally {
      soaInFlightRef.current = false;
    }
  };

  const handleViewSavedSoa = async () => {
    const documentId = docStatus.soa?.documentId;
    if (!documentId || soaInFlightRef.current) return;
    soaInFlightRef.current = true;
    setSoaActionState({ status: 'loading', action: 'view', error: '' });
    try {
      openSoaViewer(await downloadForeclosureBoundPdf(documentId));
      setSoaActionState({ status: 'ready', action: '', error: '' });
    } catch (error) {
      const message = getForeclosureApiErrorMessage(error, 'Unable to open the saved SOA PDF.');
      setSoaActionState({ status: 'error', action: '', error: message });
      toast.error(message);
    } finally {
      soaInFlightRef.current = false;
    }
  };

  return (
    <OperationsLayout title="Foreclosure Calculation" subtitle="Operations Maker workspace">
      <div className="operations-foreclosure-page operations-foreclosure-calculation-page">
        <button type="button" className="operations-foreclosure-back-button" onClick={() => navigate(ROUTES.MAKER_FORECLOSURE)}>
          <ArrowLeft size={16} aria-hidden="true" /> Back to Foreclosure loans
        </button>

        {validationErrors.context && <div className="operations-foreclosure-alert" role="alert"><TriangleAlert size={17} aria-hidden="true" />{validationErrors.context}</div>}
        {applicationState.status === 'loading' && <div className="operations-foreclosure-state" role="status">Loading selected loan details…</div>}
        {applicationState.status === 'error' && <div className="operations-foreclosure-alert" role="alert"><TriangleAlert size={17} aria-hidden="true" />{applicationState.error}</div>}

        <section className="operations-foreclosure-card operations-foreclosure-loan-summary" aria-label="Selected loan details">
          <div className="operations-foreclosure-section-heading">
            <div>
              <p className="operations-foreclosure-eyebrow">LOAN DETAILS</p>
              <h2>{application?.customerName || application?.fullName || 'Loan details'}</h2>
            </div>
            <span className="operations-foreclosure-interim-chip">Loan Disbursed</span>
          </div>
          <dl className="operations-foreclosure-summary-grid">
            <FieldValue label="Customer name" value={application?.customerName || application?.fullName} />
            <FieldValue label="Customer code" value={application?.customerCode} />
            <FieldValue label="Loan account number" value={application?.loanAccountNumber} />
            <FieldValue label="Loan product" value={application?.loanProductName} />
            <FieldValue label="Loan status" value="Loan Disbursed" />
          </dl>
        </section>

        <section className="operations-foreclosure-card" aria-labelledby="foreclosure-inputs-heading">
          <div className="operations-foreclosure-section-heading">
            <div>
              <p className="operations-foreclosure-eyebrow">FORECLOSURE</p>
              <h2 id="foreclosure-inputs-heading">Foreclosure inputs</h2>
            </div>
          </div>
          <div className="operations-foreclosure-input-grid">
            <label>
              <span>Foreclosure date</span>
              <input type="date" value={form.foreclosureDate} onChange={handleDateChange} aria-invalid={Boolean(validationErrors.foreclosureDate)} />
              {validationErrors.foreclosureDate && <small className="operations-foreclosure-field-error">{validationErrors.foreclosureDate}</small>}
            </label>
            <label>
              <span>Interest for the month</span>
              <input type="number" min="0" step="0.01" inputMode="decimal" value={form.interestForTheMonth} onChange={(event) => updateField('interestForTheMonth', event.target.value)} aria-invalid={Boolean(validationErrors.interestForTheMonth)} placeholder="Enter amount" />
              {validationErrors.interestForTheMonth && <small className="operations-foreclosure-field-error">{validationErrors.interestForTheMonth}</small>}
            </label>
            <label>
              <span>Excess refundable</span>
              <input type="number" min="0" step="0.01" inputMode="decimal" value={form.excessRefundable} onChange={(event) => updateField('excessRefundable', event.target.value)} aria-invalid={Boolean(validationErrors.excessRefundable)} placeholder="Enter amount" />
              {validationErrors.excessRefundable && <small className="operations-foreclosure-field-error">{validationErrors.excessRefundable}</small>}
            </label>
          </div>
          <div className="operations-foreclosure-actions">
            <button type="button" className="operations-foreclosure-secondary-button" onClick={() => setPreviewRefreshKey((value) => value + 1)} disabled={previewState.status === 'loading'}>
              <RefreshCw size={15} aria-hidden="true" /> Refresh preview
            </button>
            <button type="button" className="operations-foreclosure-primary-button" onClick={handleCalculate} disabled={calculateState === 'loading' || applicationState.status !== 'ready' || !isValidDateInput(form.foreclosureDate)}>
              <Save size={15} aria-hidden="true" /> {calculateState === 'loading' ? 'Saving…' : 'Calculate & Save'}
            </button>
          </div>
          {validationErrors.preview && <div className="operations-foreclosure-field-error operations-foreclosure-preview-error">{validationErrors.preview}</div>}
        </section>

        <section className="operations-foreclosure-card operations-foreclosure-preview-card" aria-labelledby="preview-heading">
          <div className="operations-foreclosure-section-heading">
            <div>
              <p className="operations-foreclosure-eyebrow">FORECLOSURE PREVIEW</p>
              <h2 id="preview-heading">Foreclosure preview</h2>
            </div>
            <span className={`operations-foreclosure-state-chip operations-foreclosure-state-chip--${previewState.status}`}>{previewState.status === 'loading' ? 'Loading…' : previewState.status}</span>
          </div>
          <div className="operations-foreclosure-preview-notice">Preview values are for the selected date. The saved calculation result below is the authoritative backend result.</div>
          {previewState.error && <div className="operations-foreclosure-alert" role="alert"><TriangleAlert size={17} aria-hidden="true" />{previewState.error}</div>}
          <dl className="operations-foreclosure-results-grid">
            <FieldValue label="Rate of interest" value={readValue(preview, 'interestRatePercent', 'rateOfInterest')} percent />
            <FieldValue label="Day-count basis" value={readValue(preview, 'dayCountBasis')} />
            <FieldValue label="Interest from date" value={formatDisplayDate(readValue(preview, 'interestFromDate'))} />
            <FieldValue label="Principal outstanding" value={readValue(preview, 'principalOutstanding')} amount />
            <FieldValue label="Instalment principal pending" value={readValue(preview, 'instalmentPrincipalPending')} amount />
            <FieldValue label="Instalment interest pending" value={readValue(preview, 'instalmentInterestPending')} amount />
            <FieldValue label="Instalment pending amount" value={readValue(preview, 'instalmentPendingAmount')} amount />
            <FieldValue label="Number of days" value={readValue(preview, 'numberOfDays')} />
            <FieldValue label="Per-day broken period interest" value={readValue(preview, 'perDayBrokenPeriodInterest')} amount />
            <FieldValue label="Broken period interest" value={readValue(preview, 'brokenPeriodInterest')} amount />
            <FieldValue label="Gap between monthly and broken-period interest" value={readValue(preview, 'gapMonthVsBrokenPeriod')} amount missingLabel="Not available" />
            <FieldValue label="Preview total foreclosure amount (A)" value={readValue(preview, 'totalForeclosureAmount')} amount />
            <FieldValue label="Preview final amount (not saved)" value={readValue(preview, 'finalForeclosureAmount')} amount />
          </dl>
        </section>

        <section className={`operations-foreclosure-card operations-foreclosure-saved-card${savedState.outdated ? ' operations-foreclosure-saved-card--outdated' : ''}`} aria-labelledby="saved-heading">
          <div className="operations-foreclosure-section-heading">
            <div>
              <p className="operations-foreclosure-eyebrow">SAVED CALCULATION RESULT</p>
              <h2 id="saved-heading">Saved calculation result</h2>
            </div>
            {savedState.outdated && <span className="operations-foreclosure-outdated-badge">Outdated — inputs changed</span>}
          </div>
          {savedState.status === 'loading' && <div className="operations-foreclosure-state" role="status">Loading latest saved calculation…</div>}
          {savedState.error && <div className="operations-foreclosure-alert" role="alert"><TriangleAlert size={17} aria-hidden="true" />{savedState.error}</div>}
          {!savedState.error && saved && (
            <>
              <dl className="operations-foreclosure-saved-meta">
                <FieldValue label="Calculation ID" value={saved.operationsForeclosureCalculationId} />
                <FieldValue label="Status" value={saved.status} />
                <FieldValue label="Foreclosure date" value={formatDisplayDate(readValue(saved, 'foreclosureDate'))} />
                <FieldValue label="Created at" value={saved.createdAt ? formatDateTime(saved.createdAt) : '—'} />
              </dl>
              <dl className="operations-foreclosure-results-grid">
                <FieldValue label="Principal outstanding" value={readValue(saved, 'principalOutstanding')} amount />
                <FieldValue label="Interest for the month" value={readValue(saved, 'interestForTheMonth')} amount />
                <FieldValue label="Instalment pending amount" value={readValue(saved, 'instalmentPendingAmount')} amount />
                <FieldValue label="Number of days" value={readValue(saved, 'numberOfDays')} />
                <FieldValue label="Per-day broken period interest" value={readValue(saved, 'perDayBrokenPeriodInterest')} amount />
                <FieldValue label="Broken period interest" value={readValue(saved, 'brokenPeriodInterest')} amount />
                <FieldValue label="Total foreclosure amount (A)" value={readValue(saved, 'totalForeclosureAmount')} amount />
                <FieldValue label="Excess refundable (B)" value={readValue(saved, 'excessRefundable')} amount />
                <FieldValue label="Final foreclosure amount (A − B)" value={readValue(saved, 'finalForeclosureAmount')} amount />
                <FieldValue label="Gap between monthly and broken-period interest" value={readValue(saved, 'gapMonthVsBrokenPeriod')} amount missingLabel="Not available" />
              </dl>
              <div className="operations-foreclosure-final-amount">
                <span>Backend-calculated final foreclosure amount</span>
                <strong>{formatAmount(readValue(saved, 'finalForeclosureAmount'))}</strong>
              </div>
            </>
          )}
          {!savedState.error && !saved && savedState.status === 'ready' && <div className="operations-foreclosure-empty">No saved foreclosure calculation exists for this loan.</div>}
        </section>

        <section className="operations-foreclosure-card operations-foreclosure-documents-card" aria-labelledby="foreclosure-docs-heading">
          <div className="operations-foreclosure-section-heading">
            <div>
              <p className="operations-foreclosure-eyebrow">FORECLOSURE DOCUMENTS</p>
              <h2 id="foreclosure-docs-heading">SOA &amp; Foreclosure Letter</h2>
            </div>
            <button
              type="button"
              className="operations-foreclosure-secondary-button"
              onClick={() => refreshDocumentStatuses(saved?.operationsForeclosureCalculationId)}
              disabled={!saved?.operationsForeclosureCalculationId || docStatus.status === 'loading'}
            >
              <RefreshCw size={15} aria-hidden="true" /> Refresh status
            </button>
          </div>

          {!saved?.operationsForeclosureCalculationId && (
            <div className="operations-foreclosure-empty">Save a foreclosure calculation before generating SOA or Foreclosure Letter PDFs.</div>
          )}

          {saved?.operationsForeclosureCalculationId && (
            <>
              {(soaRequiresRefresh || letterRequiresRefresh) && (
                <div className="operations-foreclosure-alert operations-foreclosure-alert--warn" role="status">
                  <TriangleAlert size={17} aria-hidden="true" />
                  <span>
                    {soaRequiresRefresh && letterRequiresRefresh
                      ? 'SOA and Foreclosure Letter are stale or unbound for this calculation. Re-generate and replace both before submit/approve.'
                      : soaRequiresRefresh
                        ? 'SOA requires refresh for the current foreclosure calculation. Re-generate and replace the SOA PDF before submit/approve.'
                        : 'Foreclosure Letter requires refresh for the current foreclosure calculation. Re-generate and replace the letter before submit/approve.'}
                  </span>
                </div>
              )}
              {docStatus.error && (
                <div className="operations-foreclosure-alert" role="alert">
                  <TriangleAlert size={17} aria-hidden="true" />
                  {docStatus.error}
                </div>
              )}
              {savedState.outdated && (
                <div className="operations-foreclosure-alert operations-foreclosure-alert--warn" role="status">
                  <TriangleAlert size={17} aria-hidden="true" />
                  Inputs changed after the last saved calculation. Re-calculate before replacing SOA or Foreclosure Letter.
                </div>
              )}

              <div className="operations-foreclosure-doc-grid">
                <div className="operations-foreclosure-doc-panel">
                  <h3>Statement of Account (SOA)</h3>
                  <p className="operations-foreclosure-doc-meta">
                    Bound calc:&nbsp;
                    {docStatus.soa?.calculationId || '—'}
                    {soaRequiresRefresh ? ' · Needs refresh' : docStatus.soa?.documentId ? ' · Current' : ' · Not saved'}
                  </p>
                  <div className="operations-foreclosure-actions">
                    <button
                      type="button"
                      className="operations-foreclosure-primary-button"
                      onClick={handleSaveSoa}
                      disabled={!canSaveSoa || soaBusy}
                      title={docStatus.soa?.documentId ? 'Replace the saved SOA for this calculation' : 'Generate and save SOA for this calculation'}
                    >
                      <FileText size={15} aria-hidden="true" />
                      {soaBusy && soaActionState.action === 'save'
                        ? 'Saving SOA…'
                        : docStatus.soa?.documentId
                          ? 'Replace SOA'
                          : 'Generate & Save SOA'}
                    </button>
                    <button
                      type="button"
                      className="operations-foreclosure-secondary-button"
                      onClick={handleViewSavedSoa}
                      disabled={!docStatus.soa?.documentId || soaBusy}
                      title="View the saved SOA PDF"
                    >
                      <Eye size={15} aria-hidden="true" />
                      {soaBusy && soaActionState.action === 'view' ? 'Opening…' : 'View SOA'}
                    </button>
                  </div>
                  {soaActionState.error && (
                    <div className="operations-foreclosure-field-error" role="alert">{soaActionState.error}</div>
                  )}
                </div>

                <div className="operations-foreclosure-doc-panel">
                  <h3>Foreclosure Letter</h3>
                  <p className="operations-foreclosure-doc-meta">
                    Bound calc:&nbsp;
                    {docStatus.letter?.calculationId || '—'}
                    {letterRequiresRefresh ? ' · Needs refresh' : docStatus.letter?.documentId ? ' · Current' : ' · Not saved'}
                  </p>
                  <p className="operations-foreclosure-doc-note">
                    Uses the same <code>operationsForeclosureCalculationId</code> as SOA. Checker approve requires both documents bound to this calculation.
                  </p>
                </div>
              </div>
            </>
          )}
        </section>

        {soaViewerUrl && (
          <div className="operations-foreclosure-soa-viewer" role="dialog" aria-modal="true" aria-labelledby="foreclosure-soa-viewer-title">
            <div className="operations-foreclosure-soa-viewer-panel">
              <div className="operations-foreclosure-soa-viewer-header">
                <h2 id="foreclosure-soa-viewer-title">Statement of Account</h2>
                <button type="button" className="operations-foreclosure-secondary-button" onClick={closeSoaViewer}>Close</button>
              </div>
              <iframe title="SOA PDF preview" className="operations-foreclosure-soa-frame" src={soaViewerUrl} />
            </div>
          </div>
        )}

      </div>
    </OperationsLayout>
  );
}
