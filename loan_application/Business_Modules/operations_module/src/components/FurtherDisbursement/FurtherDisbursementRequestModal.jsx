import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { formatIndianAmount } from '../../../../../Core/src/utils/amountHelper';

function finiteAmount(value) {
  if (value === null || value === undefined || String(value).trim() === '') return null;
  const number = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(number) ? number : null;
}

function localDateValue() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function formatAmount(value) {
  const number = finiteAmount(value);
  return number === null ? '—' : `₹${formatIndianAmount(number, true)}`;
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

export default function FurtherDisbursementRequestModal({
  open,
  loan,
  eligibility,
  operationsUserId,
  initialValues = null,
  previewing = false,
  error = '',
  onPreview,
  onDraftChange,
  onClose,
}) {
  const [form, setForm] = useState({ amount: '', date: localDateValue(), remarks: '' });
  const [validationError, setValidationError] = useState('');

  useEffect(() => {
    if (!open) return;
    setForm({
      amount: initialValues?.amount == null ? '' : String(initialValues.amount),
      date: initialValues?.date || localDateValue(),
      remarks: initialValues?.remarks || '',
    });
    setValidationError('');
  }, [initialValues, open]);

  const availableAmount = useMemo(
    () => finiteAmount(eligibility?.remainingDisbursementAmount ?? loan?.remainingDisbursementAmount),
    [eligibility?.remainingDisbursementAmount, loan?.remainingDisbursementAmount]
  );

  if (!open || !loan) return null;

  const updateForm = (field, value) => {
    setForm((current) => ({ ...current, [field]: value }));
    setValidationError('');
    onDraftChange?.();
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    const amount = finiteAmount(form.amount);
    if (amount === null || amount <= 0) {
      setValidationError('Disbursement amount must be greater than zero.');
      return;
    }
    if (availableAmount !== null && amount > availableAmount) {
      setValidationError('Disbursement amount cannot exceed the backend-provided available disbursement amount.');
      return;
    }
    if (!form.date) {
      setValidationError('Disbursement date is required.');
      return;
    }
    if (!operationsUserId) {
      setValidationError('The authenticated Operations Staff ID is unavailable.');
      return;
    }

    const succeeded = await onPreview?.({
      agentCustomerId: loan.agentCustomerId,
      applicationProductDetailsId: loan.applicationProductDetailsId,
      disbursementAmount: amount,
      disbursementDate: form.date,
      remarks: String(form.remarks || '').trim(),
      exceptionOverride: false,
      exceptionReason: null,
      createdBy: Number(operationsUserId),
    });

    if (succeeded) onClose?.();
  };

  const readOnlyValues = [
    ['Customer ID', displayValue(loan.agentCustomerId)],
    ['Product Details ID', displayValue(loan.applicationProductDetailsId)],
    ['Sanctioned Amount', formatAmount(eligibility?.sanctionedLoanAmount ?? loan.sanctionedLoanAmount)],
    ['Total Disbursed', formatAmount(eligibility?.totalDisbursed ?? loan.totalDisbursed)],
    ['Available Disbursement', formatAmount(eligibility?.remainingDisbursementAmount ?? loan.remainingDisbursementAmount)],
    ['Outstanding Principal', formatAmount(eligibility?.outstandingPrincipal ?? loan.outstandingPrincipal)],
    ['Schedule Method', displayValue(eligibility?.scheduleMethodCode ?? loan.scheduleMethodCode)],
    ['Maturity Date', formatDate(eligibility?.maturityDate ?? loan.maturityDate)],
  ];

  return (
    <div className="operations-further-disbursement-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}>
      <div className="operations-further-disbursement-modal" role="dialog" aria-modal="true" aria-labelledby="further-disbursement-request-title">
        <header className="operations-further-disbursement-modal-header">
          <div>
            <p className="operations-further-disbursement-eyebrow">Preview only</p>
            <h2 id="further-disbursement-request-title">Further Disbursement</h2>
            <p>Submit the proposed amount for a backend-generated revised schedule preview.</p>
          </div>
          <button type="button" className="operations-further-disbursement-modal-close" onClick={onClose} aria-label="Close further disbursement request">
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <form onSubmit={handleSubmit}>
          <div className="operations-further-disbursement-readonly-grid">
            {readOnlyValues.map(([label, value]) => (
              <div className="operations-further-disbursement-readonly-field" key={label}>
                <span>{label}</span>
                <strong>{value}</strong>
              </div>
            ))}
          </div>

          <div className="operations-further-disbursement-form-grid">
            <label className="operations-further-disbursement-form-field">
              <span>Disbursement Amount</span>
              <input
                type="text"
                inputMode="decimal"
                value={form.amount}
                onChange={(event) => updateForm('amount', event.target.value.replace(/[^0-9.,]/g, ''))}
                placeholder="Enter amount"
                disabled={previewing}
                autoFocus
              />
            </label>
            <label className="operations-further-disbursement-form-field">
              <span>Disbursement Date</span>
              <input type="date" value={form.date} onChange={(event) => updateForm('date', event.target.value)} disabled={previewing} />
            </label>
            <label className="operations-further-disbursement-form-field operations-further-disbursement-form-field--wide">
              <span>Remarks</span>
              <textarea value={form.remarks} onChange={(event) => updateForm('remarks', event.target.value)} placeholder="Optional remarks" rows={2} disabled={previewing} />
            </label>
          </div>

          {(validationError || error) && <p className="operations-further-disbursement-modal-error" role="alert">{validationError || error}</p>}

          <footer className="operations-further-disbursement-modal-actions">
            <button type="button" className="operations-further-disbursement-secondary-button" onClick={onClose} disabled={previewing}>Cancel</button>
            <button type="submit" className="operations-further-disbursement-primary-button" disabled={previewing || eligibility?.canFurtherDisburse !== true}>
              {previewing ? 'Generating Preview…' : 'Preview Revised Schedule'}
            </button>
          </footer>
        </form>
      </div>
    </div>
  );
}
