import { useEffect, useMemo, useState } from 'react';
import { History, RefreshCw } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import useAuthedObjectUrl from '../../../../../../Core/src/auth/useAuthedObjectUrl';
import { resolveApiUrl } from '../../../../../../Core/src/api/apiConfig';
import OperationsLayout from '../../../layouts/OperationsLayout';
import OperationsDateFilters from '../../../components/OperationsDateFilters';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import { buildApplicationRoute, buildOperationsRoute, ROUTES } from '../../../config/routeConfig';
import operationsWorkflowService, { getWorkflowApiErrorMessage } from '../../../services/operationsWorkflowService';
import {
  formatDashboardDate,
  getCustomerCode,
  getLoanAccountNumber,
  getWorkflowStatusName,
} from '../../../components/operationsDashboardUtils';
import { matchesOperationsDateRange } from '../../../components/operationsDateUtils';
import { getSivelsStatusClassName } from '../../../../../../Core/src/utils/statusPresentation';
import '../NewApplications/NewApplications.css';
import './ReturnedApplications.css';

const PAGE_SIZE = 20;

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') return record[key];
  }
  return null;
}

function ProfileImage({ application }) {
  const [hasError, setHasError] = useState(false);
  const imagePath = String(application.profileImagePath || '').trim();
  const imageUrl = imagePath
    ? resolveApiUrl(`/ApplicationKYCDocuments/download?path=${encodeURIComponent(imagePath)}`)
    : '';
  const authenticatedImageUrl = useAuthedObjectUrl(imageUrl);
  const initials = String(application.fullName || application.agentCustomerId || 'ID')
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

export default function ReturnedApplications() {
  const navigate = useNavigate();
  const {
    returnedApplications,
    returnedApplicationCount,
    queueStatus,
    queueError,
    refreshQueue,
  } = useOperationsApplication();
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [historyState, setHistoryState] = useState({ id: null, status: 'idle', rows: [], error: '' });
  const [currentPage, setCurrentPage] = useState(1);

  const filteredApplications = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return returnedApplications.filter((application) => (
      matchesOperationsDateRange(application, { fromDate, toDate, queueType: 'returned' })
      && (!term || [
        application.fullName,
        getCustomerCode(application),
        application.agentCustomerId,
        getLoanAccountNumber(application),
        application.applicationProductDetailsId,
        application.returnRemarks,
        application.returnedSteps,
      ].some((value) => String(value ?? '').toLowerCase().includes(term)))
    ));
  }, [returnedApplications, searchTerm, fromDate, toDate]);

  const totalPages = Math.max(1, Math.ceil(filteredApplications.length / PAGE_SIZE));
  const pageRows = filteredApplications.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  useEffect(() => setCurrentPage(1), [searchTerm, fromDate, toDate]);

  const openHistory = async (application) => {
    setHistoryState({ id: application.agentCustomerId, status: 'loading', rows: [], error: '' });
    try {
      const rows = await operationsWorkflowService.getHistory(application.agentCustomerId);
      setHistoryState({ id: application.agentCustomerId, status: 'ready', rows, error: '' });
    } catch (error) {
      setHistoryState({ id: application.agentCustomerId, status: 'error', rows: [], error: getWorkflowApiErrorMessage(error, 'Unable to load workflow history.') });
    }
  };

  const loading = queueStatus === 'idle' || queueStatus === 'loading';
  const error = queueStatus === 'error' ? getWorkflowApiErrorMessage(queueError, 'Unable to load Returned Applications.') : '';

  return (
    <OperationsLayout title="Returned Applications" subtitle="Operations Maker workflow">
      <div className="operations-new-applications-page sivels-page sivels-listing-page">
        <section className="operations-new-applications-card" aria-label="Returned Applications list">
          <div className="operations-new-applications-toolbar">
            <label className="operations-new-applications-search-field">
              <span className="operations-new-applications-filter-label">Search</span>
              <span className="operations-new-applications-search">
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Search customer, account or return remark"
                  aria-label="Search Returned Applications"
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
            <span className="operations-new-applications-count">{filteredApplications.length} of {returnedApplicationCount ?? returnedApplications.length}</span>
            <button className="operations-new-applications-toolbar-action" type="button" onClick={() => refreshQueue({ force: true })} disabled={loading}>
              <RefreshCw size={15} aria-hidden="true" /> Refresh
            </button>
          </div>

          {error ? (
            <div className="operations-new-applications-state operations-new-applications-state--error" role="alert">
              <p>{error}</p>
              <button type="button" onClick={() => refreshQueue({ force: true })} disabled={loading}>Retry</button>
            </div>
          ) : loading ? (
            <div className="operations-new-applications-state" role="status">Loading returned applications…</div>
          ) : (
            <>
            <div className="operations-new-applications-table-wrap">
              <table className="operations-new-applications-table operations-new-applications-table--returned">
                <thead>
                  <tr>
                    <th>Customer</th>
                    <th>Loan Account</th>
                    <th>Return Remarks</th>
                    <th>Returned Steps</th>
                    <th>Status</th>
                    <th>History</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((application) => (
                      <tr key={application.furtherDisbursementRequestId ? `FURTHER_DISBURSEMENT:${application.furtherDisbursementRequestId}` : `INITIAL_LOAN:${application.agentCustomerId}:${application.applicationProductDetailsId}`}>
                      <td>
                        <div className="operations-new-applications-customer">
                          <ProfileImage application={application} />
                          <span className="operations-new-applications-customer-copy">
                            <strong>{application.fullName || application.agentCustomerId || '—'}</strong>
                            <small>{getCustomerCode(application) || '—'}{application.furtherDisbursementRequestId && ` · Further Disbursement ${application.disbursementSequence || '—'} · Amount ${application.currentDisbursementAmount ?? application.disbursementAmount ?? '—'}`}</small>
                          </span>
                        </div>
                      </td>
                      <td>{getLoanAccountNumber(application) || '—'}</td>
                      <td>{readValue(application, 'returnRemarks', 'ReturnRemarks') || '—'}</td>
                      <td>{readValue(application, 'returnedSteps', 'ReturnedSteps') || '—'}</td>
                      <td><span className="operations-new-applications-status"><span className={`operations-new-applications-status-chip ${getSivelsStatusClassName(application.furtherDisbursementRequestId ? 'RETURNED' : application.workflowStatusCode || application.status)}`}>{application.furtherDisbursementRequestId ? 'Further Disbursement Returned' : getWorkflowStatusName(application) || 'RETURNED_TO_MAKER'}</span></span></td>
                      <td><button type="button" className="operations-new-applications-document-button" onClick={() => openHistory(application)} aria-label={`View history for ${application.fullName || application.agentCustomerId}`}><History size={15} aria-hidden="true" /></button></td>
                      <td><button type="button" className="operations-new-applications-verify-button" onClick={() => application.furtherDisbursementRequestId
                        ? navigate(buildOperationsRoute(ROUTES.MAKER_LOAN_BASIC_DETAILS, {
                          applicationId: application.agentCustomerId,
                          applicationProductDetailsId: application.applicationProductDetailsId,
                          mode: 'FURTHER_DISBURSEMENT',
                          requestId: application.furtherDisbursementRequestId,
                        }))
                        : navigate(buildApplicationRoute(ROUTES.MAKER_LOAN_BASIC_DETAILS, application.agentCustomerId))}>Correct Application</button></td>
                    </tr>
                  ))}
                  {filteredApplications.length === 0 && <tr><td colSpan={7} className="operations-new-applications-empty">No returned applications are available.</td></tr>}
                </tbody>
              </table>
            </div>
            {(totalPages > 1 || (returnedApplicationCount || 0) > PAGE_SIZE) && (
              <div className="operations-new-applications-pagination">
                <button type="button" onClick={() => setCurrentPage((page) => Math.max(1, page - 1))} disabled={currentPage <= 1}>Previous</button>
                <span>Page {currentPage} of {totalPages}</span>
                <button type="button" onClick={() => setCurrentPage((page) => page + 1)} disabled={currentPage >= totalPages}>Next</button>
              </div>
            )}
            </>
          )}
        </section>

        {historyState.id && (
          <section className="operations-returned-applications-history" aria-live="polite">
            <div className="operations-returned-applications-history-heading">
              <h2>Workflow History</h2>
              <button type="button" onClick={() => setHistoryState({ id: null, status: 'idle', rows: [], error: '' })}>Close</button>
            </div>
            {historyState.status === 'loading' && <p>Loading workflow history…</p>}
            {historyState.status === 'error' && <p role="alert">{historyState.error}</p>}
            {historyState.status === 'ready' && (
              <ul>
                {historyState.rows.length === 0 ? <li>No workflow history is available.</li> : historyState.rows.map((row, index) => (
                  <li key={row.applicationWorkflowHistoryId || index}>
                    <strong>{row.actionType || 'Workflow action'}</strong>
                    <span>{row.fromStatus || '—'} → {row.toStatus || '—'} · {formatDashboardDate(row.createdAt)}</span>
                    <small>{row.remarks || 'No remarks'}</small>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </OperationsLayout>
  );
}
