import { useEffect } from 'react';
import { X, ArrowLeft, CheckCircle2, Clock3 } from 'lucide-react';
import {
  formatEmiPeriod,
  formatPayoutAmount,
  formatPayoutDate,
} from '../../services/agentPayoutService';
import './PayoutModals.css';

function PayoutBreakdownModal({
  open,
  onClose,
  loading,
  error,
  summary,
  selectedCustomer,
  onSelectCustomer,
  onBackToBreakdown,
}) {
  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (selectedCustomer) onBackToBreakdown?.();
        else onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, selectedCustomer, onClose, onBackToBreakdown]);

  if (!open) return null;

  const customers = summary?.customers || [];
  const totalCommission = summary?.totalCommission ?? 0;

  return (
    <div className="agent-payout-backdrop" role="presentation" onClick={onClose}>
      <div
        className={`agent-payout-modal${selectedCustomer ? ' agent-payout-modal--emi' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="agent-payout-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header className="agent-payout-header">
          <div>
            <h2 id="agent-payout-title">
              {selectedCustomer ? 'Monthly EMI Payouts' : 'Payout Breakdown'}
            </h2>
            <p>
              {selectedCustomer
                ? 'Month-by-month EMI payout history for this customer.'
                : 'Per-customer breakdown of commission payouts.'}
            </p>
          </div>
          <button type="button" className="agent-payout-close" onClick={onClose} aria-label="Close payout details">
            <X size={16} />
          </button>
        </header>

        <div className="agent-payout-body">
          {loading && <div className="agent-payout-loading" role="status">Loading payout details…</div>}
          {!loading && error && <div className="agent-payout-error" role="alert">{error}</div>}

          {!loading && !error && !selectedCustomer && (
            <>
              <div className="agent-payout-summary">
                <span className="agent-payout-summary-label">Total Commission Earned</span>
                <span className="agent-payout-summary-value">{formatPayoutAmount(totalCommission)}</span>
              </div>

              {customers.length === 0 ? (
                <div className="agent-payout-empty" role="status">
                  No payout records are available for this agent yet.
                </div>
              ) : (
                <div className="agent-payout-table-wrap">
                  <table className="agent-payout-table">
                    <thead>
                      <tr>
                        <th>Customer Name</th>
                        <th className="num">Loan Amount</th>
                        <th>Date</th>
                        <th className="num">Total Payout</th>
                        <th>Details</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customers.map((row) => (
                        <tr key={row.id}>
                          <td>{row.customerName}</td>
                          <td className="num">{formatPayoutAmount(row.loanAmount)}</td>
                          <td>{formatPayoutDate(row.date)}</td>
                          <td className="num">{formatPayoutAmount(row.totalPayout)}</td>
                          <td>
                            <button
                              type="button"
                              className="agent-payout-link"
                              onClick={() => onSelectCustomer?.(row)}
                            >
                              EMI Wise
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}

          {!loading && !error && selectedCustomer && (
            <>
              <div className="agent-payout-emi-header">
                <strong>{selectedCustomer.customerName}</strong>
                <span>Loan Amount: {formatPayoutAmount(selectedCustomer.loanAmount)}</span>
              </div>

              {(selectedCustomer.emiPayouts || []).length === 0 ? (
                <div className="agent-payout-empty" role="status">
                  No monthly EMI payout rows found for this customer.
                </div>
              ) : (
                <div className="agent-payout-emi-list">
                  {selectedCustomer.emiPayouts.map((emi) => (
                    <article key={emi.id} className="agent-payout-emi-card">
                      <div className="agent-payout-emi-period">{formatEmiPeriod(emi)}</div>
                      <div className="agent-payout-emi-amount">{formatPayoutAmount(emi.amount)}</div>
                      <div className="agent-payout-emi-meta">
                        <span className="agent-payout-chip">{emi.emiStatus || '—'}</span>
                        <span className={`agent-payout-chip ${emi.paidToAgent ? 'is-paid' : 'is-unpaid'}`}>
                          {emi.paidToAgent ? <CheckCircle2 size={12} /> : <Clock3 size={12} />}
                          {emi.paidToAgent ? 'Paid to Agent' : 'Pending payout'}
                        </span>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        <footer className="agent-payout-footer">
          {selectedCustomer ? (
            <button type="button" className="agent-payout-button agent-payout-button--secondary" onClick={onBackToBreakdown}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <ArrowLeft size={14} /> Back to Payout Breakdown
              </span>
            </button>
          ) : (
            <button type="button" className="agent-payout-button agent-payout-button--primary" onClick={onClose}>
              Close
            </button>
          )}
        </footer>
      </div>
    </div>
  );
}

export default PayoutBreakdownModal;
