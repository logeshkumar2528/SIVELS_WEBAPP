import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, Search } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import useAuthedObjectUrl from '../../../../../../Core/src/auth/useAuthedObjectUrl';
import { resolveApiUrl } from '../../../../../../Core/src/api/apiConfig';
import { formatDate } from '../../../../../../Core/src/utils/dateHelper';
import OperationsDateFilters from '../../../components/OperationsDateFilters';
import { getOperationsDateInfo } from '../../../components/operationsDateUtils';
import OperationsLayout from '../../../layouts/OperationsLayout';
import { buildOperationsRoute, ROUTES } from '../../../config/routeConfig';
import operationsForeclosureService, { getForeclosureApiErrorMessage, resolveForeclosureLoanIdentity } from '../../../services/operationsForeclosureService';
import operationsForeclosureRequestService, {
  FORECLOSURE_ELIGIBILITY_EXCLUSION_STATUSES,
  getForeclosureRequestIdentityKey,
  getForeclosureRequestStatusLabel,
} from '../../../services/operationsForeclosureRequestService';
import '../NewApplications/NewApplications.css';
import './Foreclosure.css';

const PAGE_SIZE = 10;
const TAB_KEYS = Object.freeze({
  ELIGIBLE: 'eligible',
  DRAFTS: 'drafts',
  SUBMITTED: 'submitted',
  RETURNED: 'returned',
  APPROVED: 'approved',
});
const TAB_DEFINITIONS = Object.freeze([
  { key: TAB_KEYS.ELIGIBLE, label: 'Eligible Loans' },
  { key: TAB_KEYS.DRAFTS, label: 'Drafts' },
  { key: TAB_KEYS.SUBMITTED, label: 'Submitted' },
  { key: TAB_KEYS.RETURNED, label: 'Returned' },
  { key: TAB_KEYS.APPROVED, label: 'Approved' },
]);
const REQUEST_STATUS_GROUPS = Object.freeze({
  [TAB_KEYS.DRAFTS]: ['DRAFT'],
  [TAB_KEYS.SUBMITTED]: ['SUBMITTED', 'CHECKER_IN_PROGRESS'],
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

function statusLabel(value) {
  return String(value || 'LOAN_DISBURSEMENT').trim().toUpperCase() === 'LOAN_DISBURSEMENT'
    ? 'Loan Disbursed'
    : displayValue(value);
}

function requestStatusLabel(value) {
  const status = String(value || '').trim().toUpperCase();
  return status ? getForeclosureRequestStatusLabel(status) : '—';
}

function formatAmount(value) {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number(value);
  return Number.isFinite(amount)
    ? `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : String(value);
}

function recordRows(value) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  const nested = value.items
    ?? value.Items
    ?? value.requests
    ?? value.Requests
    ?? value.eligibleLoans
    ?? value.EligibleLoans
    ?? value.loans
    ?? value.Loans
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

function requestDate(value) {
  return getOperationsDateInfo(readValue(value, 'foreclosureDate', 'ForeclosureDate'));
}

function matchesRequestDateRange(request, { fromDate = '', toDate = '' } = {}) {
  const dateInfo = requestDate(request);
  if (!fromDate && !toDate) return true;
  if (!dateInfo) return false;
  return (!fromDate || dateInfo.key >= fromDate) && (!toDate || dateInfo.key <= toDate);
}

function mergeRequestRows(rows) {
  const seen = new Set();
  return rows.filter((row) => {
    const id = requestId(row);
    if (id == null) return true;
    const key = String(id);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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
  const getDisbursementDate = (agentCustomerId, applicationProductDetailsId) => {
    if (!agentCustomerId || applicationProductDetailsId == null) return null;
    const cacheKey = `${agentCustomerId}:${applicationProductDetailsId}`;
    if (!disbursementDateCache.has(cacheKey)) {
      disbursementDateCache.set(cacheKey, operationsForeclosureService
        .getDisbursementDate(agentCustomerId, applicationProductDetailsId)
        .catch(() => null));
    }
    return disbursementDateCache.get(cacheKey);
  };

  return Promise.all(loans.map(async (loan) => {
    const agentCustomerId = readValue(loan, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
    const applicationProductDetailsId = readValue(loan, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    const [identity, disbursementDate] = await Promise.all([
      resolveForeclosureLoanIdentity(agentCustomerId, applicationProductDetailsId),
      readValue(loan, 'disbursementDate', 'DisbursementDate') || getDisbursementDate(agentCustomerId, applicationProductDetailsId),
    ]);
    return {
      ...loan,
      ...identity,
      agentCustomerId: identity.agentCustomerId || agentCustomerId,
      applicationProductDetailsId: identity.applicationProductDetailsId ?? applicationProductDetailsId,
      fullName: identity.customerName || loan.fullName,
      customerCode: identity.customerCode || loan.customerCode,
      loanAccountNumber: identity.loanAccountNumber || loan.loanAccountNumber,
      loanProductName: identity.loanProductName || loan.loanProductName,
      profileImagePath: identity.profileImagePath || loan.profileImagePath,
      disbursementDate,
    };
  }));
}

async function enrichRequestRows(rows) {
  const identityCache = new Map();
  const loadIdentity = async (agentCustomerId, applicationProductDetailsId) => {
    const cacheKey = `${agentCustomerId}:${applicationProductDetailsId}`;
    if (!identityCache.has(cacheKey)) {
      identityCache.set(cacheKey, resolveForeclosureLoanIdentity(agentCustomerId, applicationProductDetailsId).catch(() => null));
    }
    return identityCache.get(cacheKey);
  };

  return Promise.all(rows.map(async (record) => {
    const request = requestRecord(record);
    const calculation = readValue(request, 'calculation', 'Calculation', 'foreclosureCalculation', 'ForeclosureCalculation') || {};
    const workflow = readValue(request, 'workflow', 'Workflow') || {};
    const permissions = readValue(request, 'permissions', 'Permissions') || {};
    const agentCustomerId = readValue(request, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId')
      ?? readValue(calculation, 'agentCustomerId', 'AgentCustomerId');
    const applicationProductDetailsId = readValue(request, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
      ?? readValue(calculation, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
    const identity = agentCustomerId != null && applicationProductDetailsId != null
      ? await loadIdentity(agentCustomerId, applicationProductDetailsId)
      : null;
    const resolvedStatus = requestStatus(request) || requestStatus(workflow);
    return {
      ...request,
      fullName: readValue(request, 'customerName', 'CustomerName', 'fullName', 'FullName') || identity?.customerName,
      customerCode: readValue(request, 'customerCode', 'CustomerCode') || identity?.customerCode,
      loanAccountNumber: readValue(request, 'loanAccountNumber', 'LoanAccountNumber') || identity?.loanAccountNumber,
      loanProductName: readValue(request, 'loanProductName', 'LoanProductName') || identity?.loanProductName,
      profileImagePath: readValue(request, 'profileImagePath', 'ProfileImagePath') || identity?.profileImagePath,
      agentCustomerId,
      applicationProductDetailsId,
      operationsForeclosureRequestId: requestId(request),
      operationsForeclosureCalculationId: readValue(request, 'operationsForeclosureCalculationId', 'OperationsForeclosureCalculationId')
        ?? readValue(calculation, 'operationsForeclosureCalculationId', 'OperationsForeclosureCalculationId'),
      foreclosureDate: readValue(request, 'foreclosureDate', 'ForeclosureDate')
        ?? readValue(calculation, 'foreclosureDate', 'ForeclosureDate'),
      finalForeclosureAmount: readValue(request, 'finalForeclosureAmount', 'FinalForeclosureAmount')
        ?? readValue(calculation, 'finalForeclosureAmount', 'FinalForeclosureAmount'),
      makerRemarks: readValue(request, 'makerRemarks', 'MakerRemarks')
        || readValue(workflow, 'makerRemarks', 'MakerRemarks') || '',
      checkerRemarks: readValue(request, 'checkerRemarks', 'CheckerRemarks', 'returnRemarks', 'ReturnRemarks')
        || readValue(workflow, 'checkerRemarks', 'CheckerRemarks', 'returnRemarks', 'ReturnRemarks') || '',
      requestStatus: resolvedStatus,
      canMakerEdit: readValue(request, 'canMakerEdit', 'CanMakerEdit') === true || readValue(permissions, 'canMakerEdit', 'CanMakerEdit') === true,
      canMakerSubmit: readValue(request, 'canMakerSubmit', 'CanMakerSubmit') === true || readValue(permissions, 'canMakerSubmit', 'CanMakerSubmit') === true,
    };
  }));
}

export default function Foreclosure() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const requestRef = useRef(0);
  const rawTab = searchParams.get('tab') || TAB_KEYS.ELIGIBLE;
  const activeTab = TAB_DEFINITIONS.some((tab) => tab.key === rawTab) ? rawTab : TAB_KEYS.ELIGIBLE;
  const [listState, setListState] = useState({ status: 'idle', items: [], error: '' });
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);

  const loadList = useCallback(async () => {
    const requestId = requestRef.current + 1;
    requestRef.current = requestId;
    setListState((current) => ({ ...current, status: 'loading', error: '' }));
    try {
      if (activeTab === TAB_KEYS.ELIGIBLE) {
        const [eligibleResponse, ...activeResponses] = await Promise.all([
          operationsForeclosureRequestService.getEligible(),
          ...FORECLOSURE_ELIGIBILITY_EXCLUSION_STATUSES.map((status) => operationsForeclosureRequestService.getRequests(status)),
        ]);
        const activeKeys = new Set(
          activeResponses
            .flatMap((response) => recordRows(response).map(requestRecord))
            .map(getForeclosureRequestIdentityKey)
            .filter(Boolean),
        );
        const eligibleKeys = new Set();
        const eligibleRows = recordRows(eligibleResponse)
          .map(requestRecord)
          .filter((loan) => {
            const identityKey = getForeclosureRequestIdentityKey(loan);
            if (!identityKey || activeKeys.has(identityKey) || eligibleKeys.has(identityKey)) return false;
            eligibleKeys.add(identityKey);
            return true;
          });
        const items = await enrichLoanRows(eligibleRows);
        if (requestRef.current === requestId) setListState({ status: 'ready', items, error: '' });
        return;
      }

      const statuses = REQUEST_STATUS_GROUPS[activeTab] || [];
      const responses = await Promise.all(statuses.map((status) => operationsForeclosureRequestService.getRequests(status)));
      const rows = mergeRequestRows(responses.flatMap((response) => recordRows(response).map(requestRecord)));
      const items = (await enrichRequestRows(rows)).filter((item) => statuses.includes(item.requestStatus));
      if (requestRef.current === requestId) setListState({ status: 'ready', items, error: '' });
    } catch (error) {
      if (requestRef.current === requestId) {
        const fallback = activeTab === TAB_KEYS.ELIGIBLE
          ? 'Unable to load eligible foreclosure loans.'
          : 'Unable to load foreclosure requests.';
        setListState({ status: 'error', items: [], error: getForeclosureApiErrorMessage(error, fallback) });
      }
    }
  }, [activeTab]);

  useEffect(() => {
    loadList();
    return () => { requestRef.current += 1; };
  }, [loadList]);

  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === 'visible') loadList();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [loadList]);

  const filteredItems = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return listState.items.filter((item) => (
      (activeTab === TAB_KEYS.ELIGIBLE
        ? matchesDisbursementDateRange(item, { fromDate, toDate })
        : matchesRequestDateRange(item, { fromDate, toDate }))
      && (!query || [
        item.fullName,
        item.customerCode,
        item.agentCustomerId,
        item.loanAccountNumber,
        item.loanProductName,
        item.applicationProductDetailsId,
        item.operationsForeclosureRequestId,
        item.requestStatus,
      ].some((value) => String(value ?? '').toLowerCase().includes(query)))
    ));
  }, [activeTab, listState.items, searchTerm, fromDate, toDate]);

  const totalPages = Math.max(1, Math.ceil(filteredItems.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const visibleItems = filteredItems.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => setPage(1), [activeTab, searchTerm, fromDate, toDate]);
  useEffect(() => {
    if (page > totalPages) setPage(totalPages);
  }, [page, totalPages]);

  const selectTab = (tab) => {
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', tab);
    setSearchParams(nextParams);
  };

  const openForeclosure = (loan) => {
    if (!loan.agentCustomerId || loan.applicationProductDetailsId == null) return;
    navigate(buildOperationsRoute(ROUTES.MAKER_FORECLOSURE_CALCULATION, {
      applicationId: loan.agentCustomerId,
      applicationProductDetailsId: loan.applicationProductDetailsId,
    }));
  };

  const openRequest = (request) => {
    const requestIdentifier = request.operationsForeclosureRequestId;
    if (requestIdentifier == null || request.agentCustomerId == null || request.applicationProductDetailsId == null) return;
    const editable = ['DRAFT', 'RETURNED'].includes(request.requestStatus) && request.canMakerEdit === true;
    navigate(buildOperationsRoute(ROUTES.MAKER_FORECLOSURE_CALCULATION, {
      applicationId: request.agentCustomerId,
      applicationProductDetailsId: request.applicationProductDetailsId,
      requestId: requestIdentifier,
      mode: editable ? 'edit' : 'readonly',
    }));
  };

  const isEligibleTab = activeTab === TAB_KEYS.ELIGIBLE;
  const activeTabLabel = TAB_DEFINITIONS.find((tab) => tab.key === activeTab)?.label || 'Foreclosure';

  return (
    <OperationsLayout title="Foreclosure" subtitle="Operations Maker workflow">
      <div className="operations-new-applications-page operations-foreclosure-workspace">
        <nav className="operations-foreclosure-tabs" aria-label="Foreclosure request views">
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

        <section className="operations-new-applications-card" aria-label={`${activeTabLabel} list`}>
          <div className="operations-new-applications-toolbar">
            <label className="operations-new-applications-search-field">
              <span className="operations-new-applications-filter-label">Search</span>
              <span className="operations-new-applications-search">
                <Search size={16} aria-hidden="true" />
                <span className="operations-new-applications-sr-only">Search foreclosure records</span>
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(event) => setSearchTerm(event.target.value)}
                  placeholder={isEligibleTab ? 'Search customer, account or product' : 'Search customer, account, product or status'}
                  aria-label="Search foreclosure records"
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
            <span className="operations-new-applications-count">Showing {filteredItems.length} of {listState.items.length}</span>
          </div>

          {listState.status === 'loading' && <div className="operations-new-applications-state" role="status">Loading foreclosure records…</div>}
          {listState.status === 'error' && (
            <div className="operations-new-applications-state operations-new-applications-state--error" role="alert">
              <span>{listState.error}</span>
              <button type="button" onClick={loadList} disabled={listState.status === 'loading'}>Retry</button>
            </div>
          )}
          {listState.status === 'ready' && (
            <div className="operations-new-applications-table-wrap">
              {isEligibleTab ? (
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
                    {visibleItems.map((loan, rowIndex) => {
                      const hasVerifiedContext = loan.identityStatus === 'verified';
                      return (
                        <tr key={`${loan.agentCustomerId}-${loan.applicationProductDetailsId}`}>
                          <td className="operations-new-applications-index">{(currentPage - 1) * PAGE_SIZE + rowIndex + 1}</td>
                          <td>{displayValue(loan.loanAccountNumber)}</td>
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
                            <button
                              type="button"
                              className="operations-new-applications-verify-button"
                              onClick={() => openForeclosure(loan)}
                              disabled={!hasVerifiedContext}
                              title={hasVerifiedContext ? undefined : (loan.identityError || 'Loan identity could not be verified.')}
                            >
                              <Calculator size={15} aria-hidden="true" />
                              Foreclosure
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {visibleItems.length === 0 && <tr><td colSpan={6} className="operations-new-applications-empty">No eligible foreclosure loans match your search.</td></tr>}
                  </tbody>
                </table>
              ) : (
                <table className="operations-new-applications-table operations-new-applications-table--foreclosure operations-foreclosure-request-table">
                  <thead>
                    <tr>
                      <th scope="col">S.No</th>
                      <th scope="col">Loan Account Number</th>
                      <th scope="col">Customer</th>
                      <th scope="col">Product</th>
                      <th scope="col">Foreclosure Date</th>
                      <th scope="col">Final Foreclosure Amount</th>
                      <th scope="col">Status</th>
                      <th scope="col">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleItems.map((request, rowIndex) => (
                      <tr
                        key={request.operationsForeclosureRequestId != null
                          ? String(request.operationsForeclosureRequestId)
                          : `${request.agentCustomerId}-${request.applicationProductDetailsId}-${request.requestStatus}-${rowIndex}`}
                      >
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
                        <td>{readValue(request, 'foreclosureDate', 'ForeclosureDate') ? formatDate(readValue(request, 'foreclosureDate', 'ForeclosureDate')) : '—'}</td>
                        <td>{formatAmount(readValue(request, 'finalForeclosureAmount', 'FinalForeclosureAmount'))}</td>
                        <td>
                          <div className="operations-new-applications-status">
                            <span className="operations-new-applications-status-chip">{requestStatusLabel(request.requestStatus)}</span>
                            {request.requestStatus === 'RETURNED' && <small>Checker remarks: {displayValue(request.checkerRemarks || 'No remarks provided')}</small>}
                          </div>
                        </td>
                        <td>
                          <button
                            type="button"
                            className="operations-new-applications-verify-button"
                            onClick={() => openRequest(request)}
                            disabled={request.operationsForeclosureRequestId == null || request.agentCustomerId == null || request.applicationProductDetailsId == null}
                          >
                            {['DRAFT', 'RETURNED'].includes(request.requestStatus) && request.canMakerEdit === true ? 'Continue' : 'View'}
                          </button>
                        </td>
                      </tr>
                    ))}
                    {visibleItems.length === 0 && <tr><td colSpan={8} className="operations-new-applications-empty">No foreclosure requests match your search.</td></tr>}
                  </tbody>
                </table>
              )}
            </div>
          )}

          {listState.status === 'ready' && filteredItems.length > 0 && (
            <div className="operations-new-applications-pagination" aria-label="Foreclosure pagination">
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
