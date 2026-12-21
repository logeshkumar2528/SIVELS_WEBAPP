import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Search } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { getStoredRoleCode } from '../../../../../../Core/src/auth/session';
import useAuthedObjectUrl from '../../../../../../Core/src/auth/useAuthedObjectUrl';
import { resolveApiUrl } from '../../../../../../Core/src/api/apiConfig';
import { formatDate } from '../../../../../../Core/src/utils/dateHelper';
import OperationsDateFilters from '../../../components/OperationsDateFilters';
import { getOperationsDateInfo } from '../../../components/operationsDateUtils';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import OperationsLayout from '../../../layouts/OperationsLayout';
import { buildOperationsRoute, ROUTES } from '../../../config/routeConfig';
import ForeclosureCalculation from '../../Maker/Foreclosure/ForeclosureCalculation';
import { getForeclosureApiErrorMessage } from '../../../services/operationsForeclosureService';
import operationsForeclosureRequestService, { getForeclosureRequestStatusLabel } from '../../../services/operationsForeclosureRequestService';
import { getSivelsStatusClassName } from '../../../../../../Core/src/utils/statusPresentation';
import '../../Maker/NewApplications/NewApplications.css';
import '../../Maker/Foreclosure/Foreclosure.css';

const PAGE_SIZE = 10;
const TAB_KEYS = Object.freeze({
  PENDING: 'pending',
  IN_PROGRESS: 'in-progress',
  RETURNED: 'returned',
  APPROVED: 'approved',
});
const TAB_DEFINITIONS = Object.freeze([
  { key: TAB_KEYS.PENDING, label: 'Pending Review' },
  { key: TAB_KEYS.IN_PROGRESS, label: 'In Progress' },
  { key: TAB_KEYS.RETURNED, label: 'Returned' },
  { key: TAB_KEYS.APPROVED, label: 'Approved' },
]);
const STATUS_GROUPS = Object.freeze({
  [TAB_KEYS.PENDING]: ['SUBMITTED'],
  [TAB_KEYS.IN_PROGRESS]: ['CHECKER_IN_PROGRESS'],
  [TAB_KEYS.RETURNED]: ['RETURNED'],
  [TAB_KEYS.APPROVED]: ['SETTLEMENT_PENDING', 'SETTLEMENT_RECORDED', 'SETTLEMENT_VERIFIED', 'CLOSED'],
});

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') return record[key];
  }
  return null;
}

function displayValue(value) {
  return value === null || value === undefined || String(value).trim() === '' ? '—' : String(value);
}

function requestRows(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  const nested = value.items
    ?? value.Items
    ?? value.requests
    ?? value.Requests
    ?? value.value
    ?? value.data
    ?? value.result;
  return Array.isArray(nested) ? nested : nested && typeof nested === 'object' ? [nested] : [value];
}

function requestRecord(value) {
  if (!value || typeof value !== 'object') return {};
  const nested = value.request || value.Request;
  return nested && typeof nested === 'object' ? { ...value, ...nested } : value;
}

function requestId(value) {
  return readValue(value, 'operationsForeclosureRequestId', 'OperationsForeclosureRequestId', 'requestId', 'RequestId', 'id', 'Id');
}

function requestStatus(value) {
  return String(readValue(value, 'requestStatus', 'RequestStatus', 'status', 'Status', 'workflowStatusCode', 'WorkflowStatusCode') || '').trim().toUpperCase();
}

function sameIdentifier(left, right) {
  return left !== null
    && left !== undefined
    && right !== null
    && right !== undefined
    && String(left).trim() === String(right).trim();
}

function requestDate(value) {
  return getOperationsDateInfo(readValue(value, 'foreclosureDate', 'ForeclosureDate'));
}

function matchesDateRange(request, { fromDate = '', toDate = '' } = {}) {
  if (!fromDate && !toDate) return true;
  const dateInfo = requestDate(request);
  if (!dateInfo) return false;
  return (!fromDate || dateInfo.key >= fromDate) && (!toDate || dateInfo.key <= toDate);
}

function formatAmount(value) {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number(value);
  return Number.isFinite(amount)
    ? `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : String(value);
}

function normalizeRequest(value) {
  const request = requestRecord(value);
  const calculation = readValue(request, 'calculation', 'Calculation', 'foreclosureCalculation', 'ForeclosureCalculation') || {};
  const permissions = readValue(request, 'permissions', 'Permissions') || {};
  const workflow = readValue(request, 'workflow', 'Workflow') || {};
  const status = requestStatus(request) || requestStatus(workflow);
  return {
    ...request,
    operationsForeclosureRequestId: requestId(request),
    operationsForeclosureCalculationId: readValue(request, 'operationsForeclosureCalculationId', 'OperationsForeclosureCalculationId')
      ?? readValue(calculation, 'operationsForeclosureCalculationId', 'OperationsForeclosureCalculationId'),
    agentCustomerId: readValue(request, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId')
      ?? readValue(calculation, 'agentCustomerId', 'AgentCustomerId'),
    applicationProductDetailsId: readValue(request, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
      ?? readValue(calculation, 'applicationProductDetailsId', 'ApplicationProductDetailsId'),
    fullName: readValue(request, 'customerName', 'CustomerName', 'fullName', 'FullName'),
    customerCode: readValue(request, 'customerCode', 'CustomerCode'),
    loanAccountNumber: readValue(request, 'loanAccountNumber', 'LoanAccountNumber')
      ?? readValue(calculation, 'loanAccountNumber', 'LoanAccountNumber'),
    loanProductName: readValue(request, 'loanProductName', 'LoanProductName'),
    profileImagePath: readValue(request, 'profileImagePath', 'ProfileImagePath'),
    checkerRemarks: readValue(request, 'checkerRemarks', 'CheckerRemarks', 'returnRemarks', 'ReturnRemarks')
      ?? readValue(workflow, 'checkerRemarks', 'CheckerRemarks', 'returnRemarks', 'ReturnRemarks'),
    foreclosureDate: readValue(request, 'foreclosureDate', 'ForeclosureDate')
      ?? readValue(calculation, 'foreclosureDate', 'ForeclosureDate'),
    finalForeclosureAmount: readValue(request, 'finalForeclosureAmount', 'FinalForeclosureAmount')
      ?? readValue(calculation, 'finalForeclosureAmount', 'FinalForeclosureAmount'),
    requestStatus: status,
    canCheckerReview: readValue(request, 'canCheckerReview', 'CanCheckerReview') === true
      || readValue(permissions, 'canCheckerReview', 'CanCheckerReview') === true,
  };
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

async function enrichRequests(rows, resolveIdentity) {
  return Promise.all(rows.map(async (row) => {
    const request = normalizeRequest(row);
    const identity = request.agentCustomerId != null && request.applicationProductDetailsId != null
      ? await resolveIdentity(request.agentCustomerId, request.applicationProductDetailsId).catch(() => null)
      : null;
    return {
      ...request,
      fullName: request.fullName || identity?.customerName,
      customerCode: request.customerCode || identity?.customerCode,
      loanAccountNumber: request.loanAccountNumber || identity?.loanAccountNumber,
      loanProductName: request.loanProductName || identity?.loanProductName,
      profileImagePath: request.profileImagePath || identity?.profileImagePath,
    };
  }));
}

function mergeRequests(responses) {
  const seen = new Set();
  return responses.flatMap((response) => requestRows(response).map(normalizeRequest)).filter((request) => {
    const identifier = requestId(request);
    if (identifier == null) return true;
    const key = String(identifier);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function CheckerForeclosureList() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const isCheckerRole = getStoredRoleCode(['CHECKER']) === 'CHECKER';
  const requestRef = useRef(0);
  const rawTab = searchParams.get('tab') || TAB_KEYS.PENDING;
  const activeTab = TAB_DEFINITIONS.some((tab) => tab.key === rawTab) ? rawTab : TAB_KEYS.PENDING;
  const [listState, setListState] = useState({ status: 'idle', items: [], error: '' });
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [actionKey, setActionKey] = useState(null);
  const [actionError, setActionError] = useState('');
  const { getForeclosureRequestRows, resolveForeclosureIdentity } = useOperationsApplication();

  const loadList = useCallback(async ({ force = false } = {}) => {
    const currentRequest = requestRef.current + 1;
    requestRef.current = currentRequest;
    setListState((current) => ({
      ...current,
      status: current.items.length > 0 ? 'refreshing' : 'loading',
      error: '',
    }));
    try {
      const statuses = STATUS_GROUPS[activeTab] || [];
      const requestsByStatus = await getForeclosureRequestRows(statuses, { force });
      const rows = mergeRequests(statuses.flatMap((status) => requestsByStatus[status] || []));
      const items = (await enrichRequests(rows, resolveForeclosureIdentity)).filter((request) => statuses.includes(request.requestStatus));
      if (requestRef.current === currentRequest) setListState({ status: 'ready', items, error: '' });
    } catch (error) {
      if (requestRef.current === currentRequest) {
        setListState((current) => ({
          status: current.items.length > 0 ? 'ready' : 'error',
          items: current.items,
          error: getForeclosureApiErrorMessage(error, 'Unable to load Checker foreclosure requests.'),
        }));
      }
    }
  }, [activeTab, getForeclosureRequestRows, resolveForeclosureIdentity]);

  useEffect(() => {
    loadList();
    return () => { requestRef.current += 1; };
  }, [loadList]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') loadList({ force: true });
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loadList]);

  useEffect(() => {
    const refresh = () => loadList({ force: true });
    window.addEventListener('foreclosure-workflow-changed', refresh);
    return () => window.removeEventListener('foreclosure-workflow-changed', refresh);
  }, [loadList]);

  const filteredItems = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return listState.items.filter((request) => (
      matchesDateRange(request, { fromDate, toDate })
      && (!query || [
        request.fullName,
        request.customerCode,
        request.loanAccountNumber,
        request.loanProductName,
        request.requestStatus,
        request.checkerRemarks,
      ].some((value) => String(value ?? '').toLowerCase().includes(query)))
    ));
  }, [fromDate, listState.items, searchTerm, toDate]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const visibleItems = filteredItems.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => setPage(1), [activeTab, fromDate, searchTerm, toDate]);
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const selectTab = (tab) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', tab);
    setSearchParams(nextParams);
  };

  const openRequest = (request) => {
    if (request.operationsForeclosureRequestId == null) return;
    navigate(buildOperationsRoute(ROUTES.CHECKER_FORECLOSURE, {
      applicationId: request.agentCustomerId,
      applicationProductDetailsId: request.applicationProductDetailsId,
      requestId: request.operationsForeclosureRequestId,
    }));
  };

  const handleVerify = async (request) => {
    const requestIdentifier = request.operationsForeclosureRequestId;
    if (!isCheckerRole || actionKey || requestIdentifier == null || request.requestStatus !== 'SUBMITTED' || request.canCheckerReview !== true) return;

    setActionKey(String(requestIdentifier));
    setActionError('');
    try {
      const authoritativeResponse = await operationsForeclosureRequestService.getById(requestIdentifier);
      const authoritative = normalizeRequest(authoritativeResponse);
      if (requestId(authoritative) == null
        || String(requestId(authoritative)).trim() !== String(requestIdentifier).trim()
        || requestStatus(authoritative) !== 'SUBMITTED'
        || authoritative.canCheckerReview !== true
        || !sameIdentifier(authoritative.agentCustomerId, request.agentCustomerId)
        || !sameIdentifier(authoritative.applicationProductDetailsId, request.applicationProductDetailsId)) {
        throw new Error('The server did not confirm that this foreclosure request is ready for Checker verification. Refresh and retry.');
      }

      await operationsForeclosureRequestService.startReview({
        operationsForeclosureRequestId: requestIdentifier,
      });

      const refreshedResponse = await operationsForeclosureRequestService.getById(requestIdentifier);
      const refreshed = normalizeRequest(refreshedResponse);
      if (requestId(refreshed) == null
        || String(requestId(refreshed)).trim() !== String(requestIdentifier).trim()
        || requestStatus(refreshed) !== 'CHECKER_IN_PROGRESS'
        || !sameIdentifier(refreshed.agentCustomerId, request.agentCustomerId)
        || !sameIdentifier(refreshed.applicationProductDetailsId, request.applicationProductDetailsId)) {
        throw new Error('The backend did not confirm Checker review in progress. Refresh and retry.');
      }

      toast.success('Foreclosure review started.');
      window.dispatchEvent(new CustomEvent('foreclosure-workflow-changed'));
      navigate(buildOperationsRoute(ROUTES.CHECKER_FORECLOSURE, {
        applicationId: refreshed.agentCustomerId || request.agentCustomerId,
        applicationProductDetailsId: refreshed.applicationProductDetailsId || request.applicationProductDetailsId,
        requestId: requestIdentifier,
      }));
    } catch (error) {
      setActionError(getForeclosureApiErrorMessage(error, 'Unable to start Checker foreclosure review.'));
    } finally {
      setActionKey(null);
    }
  };

  const activeLabel = TAB_DEFINITIONS.find((tab) => tab.key === activeTab)?.label || 'Foreclosure';

  return (
    <OperationsLayout title="Foreclosure" subtitle="Operations Checker workflow">
      <div className="operations-new-applications-page operations-foreclosure-workspace sivels-page sivels-listing-page">
        <nav className="operations-foreclosure-tabs" aria-label="Checker foreclosure request views">
          {TAB_DEFINITIONS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={`operations-foreclosure-tab${activeTab === tab.key ? ' operations-foreclosure-tab--active' : ''}`}
              onClick={() => selectTab(tab.key)}
              aria-current={activeTab === tab.key ? 'page' : undefined}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <section className="operations-new-applications-card" aria-label={`${activeLabel} Checker foreclosure requests`}>
          <div className="operations-new-applications-toolbar">
            <label className="operations-new-applications-search-field">
              <span className="operations-new-applications-filter-label">Search</span>
              <span className="operations-new-applications-search">
                <Search size={16} aria-hidden="true" />
                <span className="operations-new-applications-sr-only">Search Checker foreclosure requests</span>
                <input type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Search customer, account or product" aria-label="Search Checker foreclosure requests" />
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
            <span className="operations-new-applications-count">Showing {filteredItems.length} of {listState.items.length}</span>
          </div>

          {actionError && <div className="operations-foreclosure-alert" role="alert">{actionError}</div>}

          {listState.status === 'loading' && <div className="operations-new-applications-state" role="status">Loading Checker foreclosure requests…</div>}
          {(listState.status === 'error' || listState.error) && (
            <div className="operations-new-applications-state operations-new-applications-state--error" role="alert">
              <span>{listState.error}</span>
              <button type="button" onClick={() => loadList({ force: true })} disabled={listState.status === 'loading'}>Retry</button>
            </div>
          )}
          {['ready', 'refreshing'].includes(listState.status) && (
            <div className="operations-new-applications-table-wrap">
              <table className={`operations-new-applications-table operations-new-applications-table--foreclosure operations-foreclosure-request-table${activeTab === TAB_KEYS.RETURNED ? ' operations-foreclosure-request-table--returned' : ''}`}>
                <thead>
                  <tr>
                    <th scope="col">S.No</th>
                    <th scope="col">Loan Account Number</th>
                    <th scope="col">Customer</th>
                    <th scope="col">Product</th>
                    <th scope="col">Foreclosure Date</th>
                    <th scope="col">Final Foreclosure Amount</th>
                    <th scope="col">Status</th>
                    {activeTab === TAB_KEYS.RETURNED && <th scope="col">Checker Remarks</th>}
                    <th scope="col">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleItems.map((request, rowIndex) => (
                    <tr key={request.operationsForeclosureRequestId != null ? String(request.operationsForeclosureRequestId) : `${request.agentCustomerId}-${request.applicationProductDetailsId}-${rowIndex}`}>
                      <td className="operations-new-applications-index">{(currentPage - 1) * PAGE_SIZE + rowIndex + 1}</td>
                      <td>{displayValue(request.loanAccountNumber)}</td>
                      <td>
                        <div className="operations-new-applications-customer">
                          <ProfileImage application={request} />
                          <span className="operations-new-applications-customer-copy">
                            <strong>{displayValue(request.fullName || request.customerCode)}</strong>
                            <small>{displayValue(request.customerCode)}</small>
                          </span>
                        </div>
                      </td>
                      <td>{displayValue(request.loanProductName)}</td>
                      <td>{request.foreclosureDate ? formatDate(request.foreclosureDate) : '—'}</td>
                      <td>{formatAmount(request.finalForeclosureAmount)}</td>
                          <td><span className="operations-new-applications-status"><span className={`operations-new-applications-status-chip ${getSivelsStatusClassName(request.requestStatus)}`}>{getForeclosureRequestStatusLabel(request.requestStatus)}</span></span></td>
                      {activeTab === TAB_KEYS.RETURNED && <td title={displayValue(request.checkerRemarks)}>{displayValue(request.checkerRemarks)}</td>}
                      <td>
                        {(() => {
                          const requestIdentifier = request.operationsForeclosureRequestId;
                          const canVerify = isCheckerRole
                            && activeTab === TAB_KEYS.PENDING
                            && request.requestStatus === 'SUBMITTED'
                            && request.canCheckerReview === true;
                          const isVerifying = actionKey === String(requestIdentifier);
                          return (
                            <button
                              type="button"
                              className="operations-new-applications-verify-button"
                              onClick={() => (canVerify ? handleVerify(request) : openRequest(request))}
                              disabled={requestIdentifier == null || Boolean(actionKey)}
                              title={canVerify ? 'Start Checker verification' : 'Open foreclosure request details'}
                            >
                              <Eye size={15} aria-hidden="true" /> {isVerifying ? 'Verifying…' : canVerify ? 'Verify' : 'View'}
                            </button>
                          );
                        })()}
                      </td>
                    </tr>
                  ))}
                  {visibleItems.length === 0 && <tr><td colSpan={activeTab === TAB_KEYS.RETURNED ? 9 : 8} className="operations-new-applications-empty">No Checker foreclosure requests match your search.</td></tr>}
                </tbody>
              </table>
            </div>
          )}

          {['ready', 'refreshing'].includes(listState.status) && filteredItems.length > 0 && (
            <div className="operations-new-applications-pagination" aria-label="Checker foreclosure pagination">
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

export default function CheckerForeclosure() {
  const [searchParams] = useSearchParams();
  return searchParams.get('requestId')
    ? <ForeclosureCalculation readOnly backRoute={ROUTES.CHECKER_FORECLOSURE} />
    : <CheckerForeclosureList />;
}
