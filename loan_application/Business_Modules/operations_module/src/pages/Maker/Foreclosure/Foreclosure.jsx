import { useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import useAuthedObjectUrl from '../../../../../../Core/src/auth/useAuthedObjectUrl';
import { resolveApiUrl } from '../../../../../../Core/src/api/apiConfig';
import OperationsDateFilters from '../../../components/OperationsDateFilters';
import { getOperationsDateInfo } from '../../../components/operationsDateUtils';
import OperationsLayout from '../../../layouts/OperationsLayout';
import { buildOperationsRoute, ROUTES } from '../../../config/routeConfig';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import operationsForeclosureService, { getForeclosureApiErrorMessage, resolveForeclosureLoanIdentity } from '../../../services/operationsForeclosureService';
import '../NewApplications/NewApplications.css';
import './Foreclosure.css';

const PAGE_SIZE = 10;

function displayValue(value) {
  return value === null || value === undefined || String(value).trim() === '' ? '—' : String(value);
}

function statusLabel(value) {
  return String(value || 'LOAN_DISBURSEMENT').trim().toUpperCase() === 'LOAN_DISBURSEMENT'
    ? 'Loan Disbursed'
    : displayValue(value);
}

function matchesDisbursementDateRange(loan, { fromDate = '', toDate = '' } = {}) {
  if (!fromDate && !toDate) return true;
  const dateInfo = getOperationsDateInfo(loan.disbursementDate);
  if (!dateInfo) return false;
  return (!fromDate || dateInfo.key >= fromDate) && (!toDate || dateInfo.key <= toDate);
}

function ProfileImage({ application }) {
  const [hasError, setHasError] = useState(false);
  const imagePath = String(application?.profileImagePath || '').trim();
  const imageUrl = imagePath
    ? resolveApiUrl(`/ApplicationKYCDocuments/download?path=${encodeURIComponent(imagePath)}`)
    : '';
  const authenticatedImageUrl = useAuthedObjectUrl(imageUrl);
  const initials = String(application?.fullName || application?.agentCustomerId || 'ID')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');

  useEffect(() => setHasError(false), [imageUrl]);
  if (!authenticatedImageUrl || hasError) {
    return <span className="operations-new-applications-avatar-fallback" aria-hidden="true">{initials || 'ID'}</span>;
  }
  return <img className="operations-new-applications-avatar" src={authenticatedImageUrl} alt="" onError={() => setHasError(true)} />;
}

async function enrichLoanRows(loans) {
  const disbursementDateCache = new Map();
  const getDisbursementDate = (loan) => {
    const cacheKey = `${loan.agentCustomerId}:${loan.applicationProductDetailsId}`;
    if (!disbursementDateCache.has(cacheKey)) {
      disbursementDateCache.set(cacheKey, operationsForeclosureService
        .getDisbursementDate(loan.agentCustomerId, loan.applicationProductDetailsId)
        .catch(() => null));
    }
    return disbursementDateCache.get(cacheKey);
  };

  return Promise.all(loans.map(async (loan) => {
    const [identity, disbursementDate] = await Promise.all([
      resolveForeclosureLoanIdentity(loan.agentCustomerId, loan.applicationProductDetailsId),
      getDisbursementDate(loan),
    ]);
    return {
      ...loan,
      ...identity,
      fullName: identity.customerName || loan.fullName,
      customerCode: identity.customerCode || loan.customerCode,
      loanAccountNumber: identity.loanAccountNumber || loan.loanAccountNumber,
      loanProductName: identity.loanProductName || loan.loanProductName,
      profileImagePath: identity.profileImagePath || loan.profileImagePath,
      disbursementDate,
    };
  }));
}

export default function Foreclosure() {
  const navigate = useNavigate();
  const requestRef = useRef(0);
  const {
    foreclosureApplications,
    foreclosureQueueStatus,
    foreclosureQueueError,
    refreshForeclosureQueue,
  } = useOperationsApplication();
  const [loanState, setLoanState] = useState({ status: 'idle', items: [], error: '' });
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (foreclosureQueueStatus === 'idle' || foreclosureQueueStatus === 'loading') {
      setLoanState((current) => ({ ...current, status: 'loading', error: '' }));
      return undefined;
    }
    if (foreclosureQueueStatus === 'error') {
      setLoanState({ status: 'error', items: [], error: getForeclosureApiErrorMessage(foreclosureQueueError, 'Unable to load the Loan Disbursement queue.') });
      return undefined;
    }

    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setLoanState((current) => ({ ...current, status: 'loading', error: '' }));
    enrichLoanRows(foreclosureApplications)
      .then((items) => {
        if (requestRef.current === requestId) setLoanState({ status: 'ready', items, error: '' });
      })
      .catch((error) => {
        if (requestRef.current === requestId) setLoanState({ status: 'error', items: [], error: getForeclosureApiErrorMessage(error, 'Unable to load the Foreclosure loan list.') });
      });

    return () => { requestRef.current += 1; };
  }, [foreclosureApplications, foreclosureQueueError, foreclosureQueueStatus]);

  const filteredLoans = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return loanState.items.filter((loan) => (
      matchesDisbursementDateRange(loan, { fromDate, toDate })
      && (!query || [
        loan.fullName,
        loan.customerCode,
        loan.agentCustomerId,
        loan.loanAccountNumber,
        loan.loanProductName,
        loan.applicationProductDetailsId,
      ].some((value) => String(value ?? '').toLowerCase().includes(query)))
    ));
  }, [loanState.items, searchTerm, fromDate, toDate]);

  const totalPages = Math.max(1, Math.ceil(filteredLoans.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const visibleLoans = filteredLoans.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => setPage(1), [searchTerm, fromDate, toDate]);
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const openForeclosure = (loan) => {
    if (!loan.agentCustomerId || loan.applicationProductDetailsId == null) return;
    navigate(buildOperationsRoute(ROUTES.MAKER_FORECLOSURE_CALCULATION, {
      applicationId: loan.agentCustomerId,
      applicationProductDetailsId: loan.applicationProductDetailsId,
    }));
  };

  return (
    <OperationsLayout title="Foreclosure" subtitle="Operations Maker workflow">
      <div className="operations-new-applications-page">
        <section className="operations-new-applications-card" aria-label="Disbursed loan selection">
          <div className="operations-new-applications-toolbar">
            <label className="operations-new-applications-search-field">
              <span className="operations-new-applications-filter-label">Search</span>
              <span className="operations-new-applications-search">
              <Search size={16} aria-hidden="true" />
              <span className="operations-new-applications-sr-only">Search disbursed loans</span>
              <input
                type="search"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Search customer, account or product"
                aria-label="Search disbursed loans"
              />
              </span>
            </label>
            <OperationsDateFilters
              fromDate={fromDate}
              toDate={toDate}
              onFromDateChange={setFromDate}
              onToDateChange={setToDate}
              onClear={() => {
                setFromDate('');
                setToDate('');
              }}
            />
            <span className="operations-new-applications-count">Showing {filteredLoans.length} of {loanState.items.length}</span>
          </div>

          {loanState.status === 'loading' && <div className="operations-new-applications-state" role="status">Loading disbursed loans…</div>}
          {loanState.status === 'error' && (
            <div className="operations-new-applications-state operations-new-applications-state--error" role="alert">
              <span>{loanState.error}</span>
              <button type="button" onClick={() => refreshForeclosureQueue({ force: true })} disabled={loanState.status === 'loading'}>Retry</button>
            </div>
          )}
          {loanState.status === 'ready' && (
            <div className="operations-new-applications-table-wrap">
              <table className="operations-new-applications-table operations-new-applications-table--foreclosure">
                <thead>
                  <tr>
                    <th scope="col">S.No</th>
                    <th scope="col">Loan Account Number</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Product</th>
                    <th scope="col">Status</th>
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleLoans.map((loan, rowIndex) => {
                    const hasVerifiedContext = loan.identityStatus === 'verified';
                    return (
                      <tr key={`${loan.agentCustomerId}-${loan.applicationProductDetailsId}`}>
                        <td className="operations-new-applications-index">{(currentPage - 1) * PAGE_SIZE + rowIndex + 1}</td>
                        <td>
                          {displayValue(loan.loanAccountNumber)}
                        </td>
                        <td>
                          <div className="operations-new-applications-customer">
                            <ProfileImage application={loan} />
                            <span className="operations-new-applications-customer-copy">
                              <strong>{displayValue(loan.fullName || loan.customerCode)}</strong>
                              <small>{displayValue(loan.customerCode)}</small>
                            </span>
                          </div>
                        </td>
                        <td>{displayValue(loan.loanProductName)}</td>
                        <td>
                          <div className="operations-new-applications-status">
                            <span className="operations-new-applications-status-chip">{statusLabel(loan.operationsStatus)}</span>
                            {loan.identityStatus !== 'verified' && <small>{loan.identityError || 'Loan identity could not be verified.'}</small>}
                          </div>
                        </td>
                        <td>
                          <button type="button" className="operations-new-applications-verify-button" onClick={() => openForeclosure(loan)} disabled={!hasVerifiedContext} title={hasVerifiedContext ? undefined : (loan.identityError || 'Loan identity could not be verified.') }>
                            <Calculator size={15} aria-hidden="true" />
                            Foreclosure
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                  {visibleLoans.length === 0 && <tr><td colSpan={6} className="operations-new-applications-empty">No disbursed loans match your search.</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {loanState.status === 'ready' && filteredLoans.length > 0 && (
            <div className="operations-new-applications-pagination" aria-label="Disbursed loan pagination">
              <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={currentPage === 1}>Previous</button>
              <span>Page {currentPage} of {totalPages}</span>
              <button type="button" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={currentPage === totalPages}>Next</button>
            </div>
          )}
        </section>
      </div>
    </OperationsLayout>
  );
}
