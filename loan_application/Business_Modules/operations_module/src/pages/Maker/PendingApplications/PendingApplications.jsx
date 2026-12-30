import { useEffect, useMemo, useState } from 'react';
import { Eye, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import useAuthedObjectUrl from '../../../../../../Core/src/auth/useAuthedObjectUrl';
import { resolveApiUrl } from '../../../../../../Core/src/api/apiConfig';
import OperationsLayout from '../../../layouts/OperationsLayout';
import OperationsDocumentViewer from '../../../components/OperationsDocumentViewer';
import OperationsReadOnlyDocumentViewer from '../../../components/OperationsReadOnlyDocumentViewer';
import OperationsDateFilters from '../../../components/OperationsDateFilters';
import { matchesOperationsDateRange } from '../../../components/operationsDateUtils';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import { getWorkflowStatusName } from '../../../components/operationsDashboardUtils';
import { buildOperationsRoute, ROUTES } from '../../../config/routeConfig';
import { extractApiErrorMessage } from '../../../../../../Core/src/utils/apiErrorHandler';
import { getSivelsStatusClassName } from '../../../../../../Core/src/utils/statusPresentation';
import './PendingApplications.css';

const PAGE_SIZE = 10;
const WORKFLOW_STATUS_LABELS = Object.freeze({
  MAKER_VERIFICATION_IN_PROGRESS: 'Maker Verification In Progress',
});

function getPendingStatusLabel(application) {
  if (application?.furtherDisbursementRequestId) {
    return {
      DRAFT: 'Further Disbursement Draft',
      PREVIEWED: 'Further Disbursement Previewed',
    }[String(application.requestStatus || '').trim().toUpperCase()] || 'Further Disbursement';
  }
  const workflowStatusCode = String(application?.workflowStatusCode || '').trim().toUpperCase();
  return WORKFLOW_STATUS_LABELS[workflowStatusCode]
    || getWorkflowStatusName(application)
    || 'Status unavailable';
}

function getStatusChangedTime(application) {
  const rawValue = application?.statusChangedAt;
  if (typeof rawValue === 'number' && Number.isFinite(rawValue)) return rawValue < 1e12 ? rawValue * 1000 : rawValue;
  const timestamp = Date.parse(String(rawValue || ''));
  return Number.isFinite(timestamp) ? timestamp : null;
}

function sortByLatestStatusChange(applications) {
  return applications
    .map((application, index) => ({ application, index, timestamp: getStatusChangedTime(application) }))
    .sort((left, right) => {
      if (left.timestamp === null && right.timestamp === null) return left.index - right.index;
      if (left.timestamp === null) return 1;
      if (right.timestamp === null) return -1;
      return right.timestamp - left.timestamp || left.index - right.index;
    })
    .map(({ application }) => application);
}

function getErrorMessage(error, fallback) {
  return extractApiErrorMessage(error, fallback);
}

function ProfileImage({ application }) {
  const [hasError, setHasError] = useState(false);
  const imagePath = application.profileImagePath.trim();
  const imageUrl = imagePath
    ? resolveApiUrl(`/ApplicationKYCDocuments/download?path=${encodeURIComponent(imagePath)}`)
    : '';
  const authenticatedImageUrl = useAuthedObjectUrl(imageUrl);
  const initials = application.fullName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');

  useEffect(() => setHasError(false), [imageUrl]);

  if (!authenticatedImageUrl || hasError) {
    return <span className="operations-new-applications-avatar-fallback" aria-hidden="true">{initials || application.agentCustomerId || '—'}</span>;
  }

  return <img className="operations-new-applications-avatar" src={authenticatedImageUrl} alt="" onError={() => setHasError(true)} />;
}

function DocumentAction({ label, onClick }) {
  return (
    <button
      type="button"
      className="operations-new-applications-document-button"
      onClick={onClick}
      aria-label={`${label} document`}
      title={`${label} document`}
    >
      <Eye size={13} aria-hidden="true" />
      {label}
    </button>
  );
}

export default function PendingApplications() {
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [document, setDocument] = useState(null);
  const {
    pendingApplications,
    queueStatus,
    queueError,
    refreshQueue,
  } = useOperationsApplication();
  const applications = pendingApplications;
  const loading = queueStatus === 'idle' || queueStatus === 'loading';
  const error = queueStatus === 'error'
    ? getErrorMessage(queueError, 'Unable to load Pending Applications.')
    : '';
  const loadApplications = () => refreshQueue({ force: true });

  const filteredApplications = useMemo(() => {
    const orderedApplications = sortByLatestStatusChange(applications);
    const term = searchTerm.trim().toLowerCase();
    return orderedApplications.filter((application) => (
      matchesOperationsDateRange(application, { fromDate, toDate, queueType: 'pending' }) && (!term || (
        application.fullName.toLowerCase().includes(term) ||
        application.loanAccountNumber.toLowerCase().includes(term)
      ))
    ));
  }, [applications, searchTerm, fromDate, toDate]);

  const totalPages = Math.max(1, Math.ceil(filteredApplications.length / PAGE_SIZE));
  const pageRows = filteredApplications.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => setCurrentPage(1), [searchTerm, fromDate, toDate]);
  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  const openDocument = (application, type) => setDocument({ application, type });
  const openReadOnlyDocuments = (application, mode) => setDocument({ application, type: mode });

  return (
    <OperationsLayout title="Pending Applications">
      <div className="operations-new-applications-page sivels-page sivels-listing-page">
        <section className="operations-new-applications-card" aria-label="Pending Applications list">
          <div className="operations-new-applications-toolbar">
            <label className="operations-new-applications-search-field">
              <span className="operations-new-applications-filter-label">Search</span>
              <span className="operations-new-applications-search">
                <Search size={16} aria-hidden="true" />
                <span className="operations-new-applications-sr-only">Search applications</span>
                <input type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Search customer name or loan account number" aria-label="Search by customer name or loan account number" />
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
            <span className="operations-new-applications-count">Showing {filteredApplications.length} of {applications.length}</span>
          </div>

          {error ? (
            <div className="operations-new-applications-state operations-new-applications-state--error" role="alert">
              <p>{error}</p>
              <button type="button" onClick={loadApplications} disabled={loading}>Retry</button>
            </div>
          ) : loading ? (
            <div className="operations-new-applications-state" role="status">Loading Pending Applications…</div>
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
                      <tr key={application.furtherDisbursementRequestId ? `FURTHER_DISBURSEMENT:${application.furtherDisbursementRequestId}` : `INITIAL_LOAN:${application.agentCustomerId}:${application.applicationProductDetailsId}`}>
                        <td className="operations-new-applications-index">{(currentPage - 1) * PAGE_SIZE + rowIndex + 1}</td>
                        <td>{application.loanAccountNumber || '—'}</td>
                        <td>
                          <div className="operations-new-applications-customer">
                            <ProfileImage application={application} />
                            <span className="operations-new-applications-customer-copy">
                              <strong>{application.fullName || '—'}</strong>
                            <small>{application.customerCode || '—'}{application.furtherDisbursementRequestId && ` · Further Disbursement ${application.disbursementSequence || '—'} · Amount ${application.currentDisbursementAmount ?? application.disbursementAmount ?? '—'}`}</small>
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className="operations-new-applications-status">
                            <span className={`operations-new-applications-status-chip ${getSivelsStatusClassName(application.workflowStatusCode || application.requestStatus || application.status)}`}>
                              {getPendingStatusLabel(application)}
                            </span>
                          </div>
                        </td>
                        <td><DocumentAction label="View" onClick={() => openDocument(application, 'form')} /></td>
                        <td><DocumentAction label="View" onClick={() => openDocument(application, 'recommendation')} /></td>
                        <td><DocumentAction label="View" onClick={() => openDocument(application, 'sanction')} /></td>
                        <td><DocumentAction label="View" onClick={() => openReadOnlyDocuments(application, 'all')} /></td>
                        <td><DocumentAction label="View" onClick={() => openReadOnlyDocuments(application, 'verification')} /></td>
                        <td><button type="button" className="operations-new-applications-verify-button" onClick={() => application.furtherDisbursementRequestId
                          ? navigate(buildOperationsRoute(ROUTES.MAKER_LOAN_BASIC_DETAILS, {
                            applicationId: application.agentCustomerId,
                            applicationProductDetailsId: application.applicationProductDetailsId,
                            mode: 'FURTHER_DISBURSEMENT',
                            requestId: application.furtherDisbursementRequestId,
                          }))
                          : navigate(`${ROUTES.MAKER_LOAN_BASIC_DETAILS}?applicationId=${encodeURIComponent(application.agentCustomerId)}`)}>Continue</button></td>
                      </tr>
                    ))}
                    {pageRows.length === 0 && <tr><td colSpan={10} className="operations-new-applications-empty">{applications.length === 0 ? 'No pending applications are available.' : 'No applications match your search.'}</td></tr>}
                  </tbody>
                </table>
              </div>
              {filteredApplications.length > 0 && (
                <div className="operations-new-applications-pagination" aria-label="Applications pagination">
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
