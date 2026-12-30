import { useEffect, useMemo, useState } from 'react';
import { Eye, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import useAuthedObjectUrl from '../../../../../../Core/src/auth/useAuthedObjectUrl';
import { resolveApiUrl } from '../../../../../../Core/src/api/apiConfig';
import OperationsDocumentViewer from '../../../components/OperationsDocumentViewer';
import OperationsReadOnlyDocumentViewer from '../../../components/OperationsReadOnlyDocumentViewer';
import OperationsDateFilters from '../../../components/OperationsDateFilters';
import { matchesOperationsDateRange } from '../../../components/operationsDateUtils';
import { getWorkflowStatusName } from '../../../components/operationsDashboardUtils';
import { getSivelsStatusClassName } from '../../../../../../Core/src/utils/statusPresentation';
import {
  getOperationsStatusLabel,
  isFinalOperationsStatus,
} from '../../../../../../Core/src/utils/applicationWorkflowStatus';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import { buildOperationsRoute, ROUTES } from '../../../config/routeConfig';
import { getWorkflowApiErrorMessage } from '../../../services/operationsWorkflowService';
import OperationsLayout from '../../../layouts/OperationsLayout';
import '../NewApplications/NewApplications.css';

const PAGE_SIZE = 10;
const STATUS_LABELS = Object.freeze({
  SUBMITTED_TO_CHECKER: 'Submitted to Checker',
  CHECKER_IN_PROGRESS: 'Checker Verification In Progress',
  RESUBMITTED_TO_CHECKER: 'Resubmitted to Checker',
});

function displayValue(value) {
  return value === null || value === undefined || String(value).trim() === '' ? '—' : String(value);
}

function statusLabel(application) {
  const code = application?.furtherDisbursementRequestId
    ? String(application?.requestStatus || '').trim().toUpperCase()
    : String(application?.operationsStatus || application?.workflowStatusCode || '').trim().toUpperCase();
  if (application?.furtherDisbursementRequestId) {
    return {
      SUBMITTED: 'Further Disbursement Submitted to Checker',
      CHECKER_IN_PROGRESS: 'Further Disbursement Verification In Progress',
    }[code] || 'Further Disbursement';
  }
  if (isFinalOperationsStatus(application?.operationsStatus || code)) {
    return getOperationsStatusLabel(application?.operationsStatus || code);
  }
  return STATUS_LABELS[code] || getWorkflowStatusName(application) || displayValue(application?.operationsStatus);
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

function DocumentAction({ label = 'View', onClick }) {
  return (
    <button type="button" className="operations-new-applications-document-button" onClick={onClick} aria-label={`${label} document`} title={`${label} document`}>
      <Eye size={13} aria-hidden="true" /> {label}
    </button>
  );
}

export default function SubmittedToCheckerApplications() {
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [document, setDocument] = useState(null);
  const { submittedToCheckerApplications, queueStatus, queueError, refreshQueue } = useOperationsApplication();
  const applications = submittedToCheckerApplications || [];
  const loading = queueStatus === 'idle' || queueStatus === 'loading';
  const error = queueStatus === 'error'
    ? getWorkflowApiErrorMessage(queueError, 'Unable to load Submitted to Checker applications.')
    : '';

  const filteredApplications = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    return applications.filter((application) => {
      const code = application?.furtherDisbursementRequestId
        ? String(application?.requestStatus || '').trim().toUpperCase()
        : String(application?.operationsStatus || application?.workflowStatusCode || '').trim().toUpperCase();
      if (statusFilter === 'FINAL_OPERATIONS' && !isFinalOperationsStatus(code)) return false;
      if (statusFilter !== 'ALL' && statusFilter !== 'FINAL_OPERATIONS' && code !== statusFilter) return false;
      if (!matchesOperationsDateRange(application, { fromDate, toDate, queueType: 'submitted' })) return false;
      if (!term) return true;
      return [
        application.fullName,
        application.customerCode,
        application.agentCustomerId,
        application.loanAccountNumber,
        application.applicationProductDetailsId,
        application.loanProductName,
        application.workflowStatusCode,
        application.workflowStatusName,
        application.requestStatus,
      ].some((value) => String(value ?? '').toLowerCase().includes(term));
    });
  }, [applications, searchTerm, statusFilter, fromDate, toDate]);

  const totalPages = Math.max(1, Math.ceil(filteredApplications.length / PAGE_SIZE));
  const pageRows = filteredApplications.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => setCurrentPage(1), [searchTerm, statusFilter, fromDate, toDate]);
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  const openDocument = (application, type) => setDocument({ application, type });
  const openReadOnlyDocuments = (application, mode) => setDocument({ application, type: mode });

  return (
    <OperationsLayout title="Submitted to Checker" subtitle="Operations Maker workflow">
      <div className="operations-new-applications-page sivels-page sivels-listing-page">
        <section className="operations-new-applications-card" aria-label="Submitted to Checker applications list">
          <div className="operations-new-applications-toolbar">
            <label className="operations-new-applications-search-field">
              <span className="operations-new-applications-filter-label">Search</span>
              <span className="operations-new-applications-search">
                <Search size={16} aria-hidden="true" />
                <span className="operations-new-applications-sr-only">Search submitted applications</span>
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Search customer, account, product or status"
                  aria-label="Search Submitted to Checker applications"
                />
              </span>
            </label>
            <label className="operations-new-applications-status-filter">
              <span className="operations-new-applications-filter-label">Status</span>
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)} aria-label="Filter submitted applications by status">
                <option value="ALL">All statuses</option>
                <option value="SUBMITTED_TO_CHECKER">Submitted to Checker</option>
                <option value="SUBMITTED">Further Disbursement Submitted to Checker</option>
                <option value="CHECKER_IN_PROGRESS">Checker Verification In Progress</option>
                <option value="RESUBMITTED_TO_CHECKER">Resubmitted to Checker</option>
                <option value="FINAL_OPERATIONS">Loan Disbursement</option>
              </select>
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
            <span className="operations-new-applications-count">Showing {filteredApplications.length} of {applications.length}</span>
          </div>

          {error ? (
            <div className="operations-new-applications-state operations-new-applications-state--error" role="alert">
              <p>{error}</p>
              <button type="button" onClick={() => refreshQueue({ force: true })} disabled={loading}>Retry</button>
            </div>
          ) : loading ? (
            <div className="operations-new-applications-state" role="status">Loading submitted applications…</div>
          ) : (
            <>
              <div className="operations-new-applications-table-wrap">
                <table className="operations-new-applications-table operations-new-applications-table--document-queue">
                  <thead>
                    <tr>
                      <th scope="col">S.NO</th>
                      <th scope="col">Loan Account Number</th>
                      <th scope="col">Customer</th>
                      <th scope="col">Status</th>
                      <th scope="col">Application Form</th>
                      <th scope="col">Recommendation Sheet</th>
                      <th scope="col">Sanction Letter</th>
                      <th scope="col">All Documents</th>
                      <th scope="col">Verification Documents</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((application, rowIndex) => (
                      <tr key={`${application.agentCustomerId}-${application.applicationProductDetailsId}-${application.furtherDisbursementRequestId || ''}`}>
                        <td className="operations-new-applications-index">{(currentPage - 1) * PAGE_SIZE + rowIndex + 1}</td>
                        <td>{displayValue(application.loanAccountNumber)}</td>
                        <td>
                          <div className="operations-new-applications-customer">
                            <ProfileImage application={application} />
                            <span className="operations-new-applications-customer-copy">
                              <strong>{displayValue(application.fullName || application.agentCustomerId)}</strong>
                              <small>{displayValue(application.customerCode)}{application.furtherDisbursementRequestId && ` · Further Disbursement ${application.disbursementSequence || '—'} · Amount ${displayValue(application.currentDisbursementAmount ?? application.disbursementAmount)}`}</small>
                            </span>
                          </div>
                        </td>
                        <td><div className="operations-new-applications-status"><span className={`operations-new-applications-status-chip ${getSivelsStatusClassName(application.workflowStatusCode || application.requestStatus || application.operationsStatus || application.status)}`}>{statusLabel(application)}</span></div></td>
                        <td><DocumentAction onClick={() => openDocument(application, 'form')} /></td>
                        <td><DocumentAction onClick={() => openDocument(application, 'recommendation')} /></td>
                        <td><DocumentAction onClick={() => openDocument(application, 'sanction')} /></td>
                        <td><DocumentAction onClick={() => openReadOnlyDocuments(application, 'all')} /></td>
                        <td><DocumentAction onClick={() => openReadOnlyDocuments(application, 'verification')} /></td>
                        <td>
                          <button
                            type="button"
                            className="operations-new-applications-verify-button"
                            onClick={() => navigate(buildOperationsRoute(ROUTES.MAKER_LOAN_BASIC_DETAILS, {
                              applicationId: application.agentCustomerId,
                              applicationProductDetailsId: application.applicationProductDetailsId,
                              ...(application.furtherDisbursementRequestId ? {
                                mode: 'FURTHER_DISBURSEMENT',
                                requestId: application.furtherDisbursementRequestId,
                              } : {}),
                            }))}
                          >
                            View Details
                          </button>
                        </td>
                      </tr>
                    ))}
                    {pageRows.length === 0 && <tr><td colSpan={10} className="operations-new-applications-empty">No submitted applications are available.</td></tr>}
                  </tbody>
                </table>
              </div>
              {filteredApplications.length > 0 && (
                <div className="operations-new-applications-pagination" aria-label="Submitted applications pagination">
                  <button type="button" onClick={() => setCurrentPage((page) => page - 1)} disabled={currentPage === 1}>Previous</button>
                  <span>Page {currentPage} of {totalPages}</span>
                  <button type="button" onClick={() => setCurrentPage((page) => page + 1)} disabled={currentPage === totalPages}>Next</button>
                </div>
              )}
            </>
          )}
        </section>
      </div>
      {document && (document.type === 'all' || document.type === 'verification' || document.type === 'guarantor' ? (
        <OperationsReadOnlyDocumentViewer application={document.application} mode={document.type} onClose={() => setDocument(null)} />
      ) : (
        <OperationsDocumentViewer application={document.application} type={document.type} onClose={() => setDocument(null)} />
      ))}
    </OperationsLayout>
  );
}
