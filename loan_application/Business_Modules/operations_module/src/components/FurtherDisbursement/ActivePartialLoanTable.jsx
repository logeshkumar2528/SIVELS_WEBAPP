import { useEffect, useState } from 'react';
import { Eye } from 'lucide-react';
import useAuthedObjectUrl from '../../../../../Core/src/auth/useAuthedObjectUrl';
import { resolveApiUrl } from '../../../../../Core/src/api/apiConfig';
import { formatIndianAmount } from '../../../../../Core/src/utils/amountHelper';

function formatAmount(value) {
  const number = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isFinite(number)
    ? `₹${formatIndianAmount(number, true)}`
    : '—';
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

function initialsFor(loan) {
  const name = String(loan.customerName || '').trim();
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0].toUpperCase()).join('');
  return initials || 'ID';
}

function CustomerAvatar({ loan }) {
  const [hasError, setHasError] = useState(false);
  const imagePath = String(loan.profileImagePath || '').trim();
  const imageUrl = imagePath
    ? resolveApiUrl(`/ApplicationKYCDocuments/download?path=${encodeURIComponent(imagePath)}`)
    : '';
  const authenticatedImageUrl = useAuthedObjectUrl(imageUrl);

  useEffect(() => setHasError(false), [imageUrl]);

  if (!authenticatedImageUrl || hasError) {
    return <span className="operations-further-disbursement-avatar-fallback" aria-hidden="true">{initialsFor(loan)}</span>;
  }

  return <img className="operations-further-disbursement-avatar" src={authenticatedImageUrl} alt="" onError={() => setHasError(true)} />;
}

export default function ActivePartialLoanTable({ loans, onViewDetails }) {
  return (
    <div className="operations-further-disbursement-table-wrap">
      <table className="operations-further-disbursement-table">
        <colgroup>
          <col className="operations-further-disbursement-col--customer" />
          <col className="operations-further-disbursement-col--product" />
          <col className="operations-further-disbursement-col--amount" />
          <col className="operations-further-disbursement-col--amount" />
          <col className="operations-further-disbursement-col--amount" />
          <col className="operations-further-disbursement-col--amount" />
          <col className="operations-further-disbursement-col--method" />
          <col className="operations-further-disbursement-col--date" />
          <col className="operations-further-disbursement-col--action" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col">Customer</th>
            <th scope="col">Loan Product</th>
            <th scope="col">Sanctioned Amount</th>
            <th scope="col">Total Disbursed</th>
            <th scope="col">Available Disbursement</th>
            <th scope="col">Outstanding Principal</th>
            <th scope="col">Schedule Method</th>
            <th scope="col">Maturity Date</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {loans.map((loan) => (
            <tr key={`${loan.agentCustomerId}-${loan.applicationProductDetailsId}`}>
              <td className="operations-further-disbursement-customer-cell">
                <div className="operations-further-disbursement-customer">
                  <CustomerAvatar loan={loan} />
                  <span className="operations-further-disbursement-customer-copy">
                    <strong>{displayValue(loan.customerName || loan.agentCustomerId)}</strong>
                    <small>{displayValue(loan.customerCode)}</small>
                  </span>
                </div>
              </td>
              <td className="operations-further-disbursement-product-cell">
                <span className="operations-further-disbursement-product-copy">
                  <strong>{displayValue(loan.loanAccountNumber)}</strong>
                  <small>{displayValue(loan.loanProductName)}</small>
                </span>
              </td>
              <td>{formatAmount(loan.sanctionedLoanAmount)}</td>
              <td>{formatAmount(loan.totalDisbursed)}</td>
              <td>{formatAmount(loan.remainingDisbursementAmount)}</td>
              <td>{formatAmount(loan.outstandingPrincipal)}</td>
              <td><span className="operations-further-disbursement-method">{displayValue(loan.scheduleMethodCode)}</span></td>
              <td>{formatDate(loan.maturityDate)}</td>
              <td>
                <button
                  type="button"
                  className="operations-further-disbursement-view-button"
                  onClick={() => onViewDetails(loan)}
                >
                  <Eye size={14} aria-hidden="true" />
                  View Details
                </button>
              </td>
            </tr>
          ))}
          {loans.length === 0 && (
            <tr>
              <td colSpan={9} className="operations-further-disbursement-empty">No active partial loans match the selected filters.</td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
