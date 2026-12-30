import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Search } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { resolveApiUrl } from '../../../../../../Core/src/api/apiConfig';
import useAuthedObjectUrl from '../../../../../../Core/src/auth/useAuthedObjectUrl';
import OperationsLayout from '../../../layouts/OperationsLayout';
import OperationsDocumentViewer from '../../../components/OperationsDocumentViewer';
import OperationsReadOnlyDocumentViewer from '../../../components/OperationsReadOnlyDocumentViewer';
import OperationsDateFilters from '../../../components/OperationsDateFilters';
import { matchesOperationsDateRange } from '../../../components/operationsDateUtils';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import { ROUTES } from '../../../config/routeConfig';
import operationsApplicationService from '../../../services/operationsApplicationService';
import { extractApiErrorMessage } from '../../../../../../Core/src/utils/apiErrorHandler';
import { getSivelsStatusClassName } from '../../../../../../Core/src/utils/statusPresentation';
import { extractWorkflowStatus } from '../../../../../../Core/src/utils/applicationWorkflowStatus';
import './NewApplications.css';

const PAGE_SIZE = 10;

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

  useEffect(() => {
    setHasError(false);
  }, [imageUrl]);

  if (!authenticatedImageUrl || hasError) {
    return <span className="operations-new-applications-avatar-fallback" aria-hidden="true">{initials || application.agentCustomerId || '—'}</span>;
  }

  return (
    <img
      className="operations-new-applications-avatar"
      src={authenticatedImageUrl}
      alt=""
      onError={() => setHasError(true)}
    />
  );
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

export default function NewApplications() {
  const navigate = useNavigate();
  const mountedRef = useRef(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [verifyingId, setVerifyingId] = useState(null);
  const [actionError, setActionError] = useState('');
  const [document, setDocument] = useState(null);
  const {
    newApplications,
    queueStatus,
    queueError,
    refreshQueue,
  } = useOperationsApplication();
  const applications = newApplications;
  const loading = queueStatus === 'idle' || queueStatus === 'loading';
  const error = queueStatus === 'error'
    ? getErrorMessage(queueError, 'Unable to load New Applications.')
    : '';
  const loadApplications = () => refreshQueue({ force: true });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const filteredApplications = useMemo(() => {
    const orderedApplications = sortByLatestStatusChange(applications);
    const term = searchTerm.trim().toLowerCase();
    return orderedApplications.filter((application) => (
      matchesOperationsDateRange(application, { fromDate, toDate, queueType: 'new' }) && (!term || (
        application.fullName.toLowerCase().includes(term) ||
        application.loanAccountNumber.toLowerCase().includes(term)
      ))
    ));
  }, [applications, searchTerm, fromDate, toDate]);

  const totalPages = Math.max(1, Math.ceil(filteredApplications.length / PAGE_SIZE));
  const pageRows = filteredApplications.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, fromDate, toDate]);

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(totalPages);
  }, [currentPage, totalPages]);

  const handleVerifyNow = async (application) => {
    if (verifyingId || !application.agentCustomerId) return;

    setVerifyingId(application.agentCustomerId);
    setActionError('');

    try {
      const transitionResponse = await operationsApplicationService.verifyNow(application.agentCustomerId);
      const transitionStatus = extractWorkflowStatus(transitionResponse);
      await refreshQueue({ queueScope: 'new', force: true });
      const refreshedQueues = await refreshQueue({ queueScope: 'pending', force: true });
      const refreshedApplication = refreshedQueues?.pendingApplications?.find(
        (item) => String(item.agentCustomerId) === String(application.agentCustomerId)
      );
      const confirmedStatus = transitionStatus.workflowStatusCode
        ? transitionStatus
        : extractWorkflowStatus(refreshedApplication);
      if (confirmedStatus.workflowStatusCode !== 'MAKER_VERIFICATION_IN_PROGRESS') {
        throw new Error('The server did not confirm Maker Verification In Progress. Please refresh and retry.');
      }
      navigate(`${ROUTES.MAKER_LOAN_BASIC_DETAILS}?applicationId=${encodeURIComponent(application.agentCustomerId)}`);
    } catch (verifyError) {
      if (!mountedRef.current) return;
      if (verifyError?.response?.status === 409) {
        setActionError('This application is already being processed. The list was refreshed.');
        await loadApplications();
      } else {
        setActionError(getErrorMessage(verifyError, 'Unable to start Operations verification.'));
      }
    } finally {
      if (mountedRef.current) setVerifyingId(null);
    }
  };

  const openDocument = (application, type) => setDocument({ application, type });
  const openReadOnlyDocuments = (application, mode) => setDocument({ application, type: mode });

  return (
    <OperationsLayout title="New Applications">
      <div className="operations-new-applications-page sivels-page sivels-listing-page">
        <section className="operations-new-applications-card" aria-label="New Applications list">
          <div className="operations-new-applications-toolbar">
            <label className="operations-new-applications-search-field">
              <span className="operations-new-applications-filter-label">Search</span>
              <span className="operations-new-applications-search">
                <Search size={16} aria-hidden="true" />
                <span className="operations-new-applications-sr-only">Search applications</span>
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder="Search customer name or loan account number"
                  aria-label="Search by customer name or loan account number"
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
            <span className="operations-new-applications-count">
              Showing {filteredApplications.length} of {applications.length}
            </span>
          </div>

          {actionError && <div className="operations-new-applications-alert" role="alert">{actionError}</div>}

          {error ? (
            <div className="operations-new-applications-state operations-new-applications-state--error" role="alert">
              <p>{error}</p>
              <button type="button" onClick={loadApplications} disabled={loading}>Retry</button>
            </div>
          ) : loading ? (
            <div className="operations-new-applications-state" role="status">Loading New Applications…</div>
          ) : (
            <>
              <div className="operations-new-applications-table-wrap">
                <table className="operations-new-applications-table">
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
                      <th scope="col">Verify Now</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pageRows.map((application, rowIndex) => (
                      <tr key={application.agentCustomerId}>
                        <td className="operations-new-applications-index">{(currentPage - 1) * PAGE_SIZE + rowIndex + 1}</td>
                        <td>{application.loanAccountNumber || '—'}</td>
                        <td>
                          <div className="operations-new-applications-customer">
                            <ProfileImage application={application} />
                            <span className="operations-new-applications-customer-copy">
                              <strong>{application.fullName || '—'}</strong>
                              <small>{application.customerCode || '—'}</small>
                            </span>
                          </div>
                        </td>
                        <td>
                          <div className="operations-new-applications-status">
                            <span className={`operations-new-applications-status-chip ${getSivelsStatusClassName(application.workflowStatusCode || application.operationsStatus || application.status)}`}>
                              {application.workflowStatusName || 'Status unavailable'}
                            </span>
                          </div>
                        </td>
                        <td><DocumentAction label="View" onClick={() => openDocument(application, 'form')} /></td>
                        <td><DocumentAction label="View" onClick={() => openDocument(application, 'recommendation')} /></td>
                        <td><DocumentAction label="View" onClick={() => openDocument(application, 'sanction')} /></td>
                        <td><DocumentAction label="View" onClick={() => openReadOnlyDocuments(application, 'all')} /></td>
                        <td><DocumentAction label="View" onClick={() => openReadOnlyDocuments(application, 'verification')} /></td>
                        <td>
                          <button
                            type="button"
                            className="operations-new-applications-verify-button"
                            onClick={() => handleVerifyNow(application)}
                            disabled={Boolean(verifyingId)}
                          >
                            {verifyingId === application.agentCustomerId ? 'Starting…' : 'Verify Now'}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {pageRows.length === 0 && (
                      <tr>
                        <td colSpan={10} className="operations-new-applications-empty">
                          {applications.length === 0 ? 'No new applications are available.' : 'No applications match your search.'}
                        </td>
                      </tr>
                    )}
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
