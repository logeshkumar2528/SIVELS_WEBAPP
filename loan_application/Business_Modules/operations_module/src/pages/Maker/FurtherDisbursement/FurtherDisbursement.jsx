import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, RefreshCw, Search, SlidersHorizontal, TriangleAlert, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { buildOperationsRoute, ROUTES } from '../../../config/routeConfig';
import OperationsLayout from '../../../layouts/OperationsLayout';
import ActivePartialLoanTable from '../../../components/FurtherDisbursement/ActivePartialLoanTable';
import FurtherDisbursementLoanDetails from '../../../components/FurtherDisbursement/FurtherDisbursementLoanDetails';
import { startFurtherDisbursementRequest } from '../../../components/FurtherDisbursement/furtherDisbursementRequestEntry';
import operationsApplicationService from '../../../services/operationsApplicationService';
import operationsFurtherDisbursementService, { getFurtherDisbursementApiErrorMessage } from '../../../services/operationsFurtherDisbursementService';
import operationsLoanBasicDetailsService from '../../../services/operationsLoanBasicDetailsService';
import operationsRepaymentScheduleService from '../../../services/operationsRepaymentScheduleService';
import '../NewApplications/NewApplications.css';
import './FurtherDisbursement.css';

const PAGE_SIZE = 10;
const CUSTOMER_ENRICHMENT_CONCURRENCY = 4;

function readScheduleValue(record, key, ...aliases) {
  if (!record || typeof record !== 'object') return null;
  for (const candidate of [key, ...aliases]) {
    const value = record[candidate] ?? record[`${candidate.charAt(0).toUpperCase()}${candidate.slice(1)}`];
    if (value !== undefined && value !== null) return value;
  }
  return null;
}

function scheduleRecord(response) {
  return response?.schedule ?? response?.Schedule ?? response;
}

function scheduleDetails(response) {
  const details = response?.details ?? response?.Details ?? response?.installments ?? response?.Installments;
  return Array.isArray(details) ? details : [];
}

function readCustomerValue(record, key, ...aliases) {
  if (!record || typeof record !== 'object') return null;
  for (const candidate of [key, ...aliases]) {
    const value = record[candidate] ?? record[`${candidate.charAt(0).toUpperCase()}${candidate.slice(1)}`];
    if (value !== undefined && value !== null) return value;
  }
  return null;
}

function sameIdentifier(left, right) {
  return left !== null && left !== undefined
    && right !== null && right !== undefined
    && String(left).trim() === String(right).trim();
}

function customerRecord(response) {
  if (!response || typeof response !== 'object') return null;
  return response.application ?? response.Application ?? response;
}

function enrichLoan(loan, response) {
  const customer = customerRecord(response);
  const returnedCustomerId = readCustomerValue(customer, 'agentCustomerId', 'customerId');
  const customerMatches = returnedCustomerId == null || sameIdentifier(returnedCustomerId, loan.agentCustomerId);
  const returnedProductId = readCustomerValue(customer, 'applicationProductDetailsId');
  const productMatches = customerMatches && returnedProductId != null
    && sameIdentifier(returnedProductId, loan.applicationProductDetailsId);

  return {
    ...loan,
    customerName: customerMatches ? (readCustomerValue(customer, 'fullName', 'name') ?? loan.customerName) : loan.customerName,
    customerCode: customerMatches ? (readCustomerValue(customer, 'customerCode') ?? loan.customerCode) : loan.customerCode,
    profileImagePath: customerMatches ? (readCustomerValue(customer, 'profileImagePath') ?? loan.profileImagePath) : loan.profileImagePath,
    loanAccountNumber: productMatches ? (readCustomerValue(customer, 'loanAccountNumber') ?? loan.loanAccountNumber) : loan.loanAccountNumber,
    loanProductName: productMatches ? (readCustomerValue(customer, 'loanProductName') ?? loan.loanProductName) : loan.loanProductName,
    customerDetailsStatus: customer == null
      ? 'unavailable'
      : productMatches
        ? 'ready'
        : 'product-mismatch',
  };
}

function extractScheduleDetails(response) {
  if (Array.isArray(response)) return response;
  return scheduleDetails(response);
}

async function loadActiveSchedule(agentCustomerId, applicationProductDetailsId) {
  const response = await operationsRepaymentScheduleService.getByCustomer(agentCustomerId, applicationProductDetailsId);
  if (!response) return null;

  const schedule = scheduleRecord(response);
  const active = readScheduleValue(schedule, 'isActive');
  if (active === false || ['false', '0', 'no'].includes(String(active).trim().toLowerCase())) return null;

  if (scheduleDetails(response).length > 0) return response;

  const scheduleId = readScheduleValue(
    schedule,
    'operationsRepaymentScheduleId',
    'OperationsRepaymentScheduleId',
    'repaymentScheduleId',
    'RepaymentScheduleId',
    'id'
  );
  if (scheduleId == null) return response;

  const detailResponse = await operationsRepaymentScheduleService.getDetails(scheduleId);
  const details = extractScheduleDetails(detailResponse);
  if (!details.length) return response;
  return { ...response, details };
}

function normalizeLoan(row) {
  return {
    agentCustomerId: row?.agentCustomerId ?? row?.AgentCustomerId ?? null,
    applicationProductDetailsId: row?.applicationProductDetailsId ?? row?.ApplicationProductDetailsId ?? null,
    sanctionedLoanAmount: row?.sanctionedLoanAmount ?? row?.SanctionedLoanAmount ?? null,
    totalDisbursed: row?.totalDisbursed ?? row?.TotalDisbursed ?? null,
    remainingDisbursementAmount: row?.remainingDisbursementAmount ?? row?.RemainingDisbursementAmount ?? null,
    outstandingPrincipal: row?.outstandingPrincipal ?? row?.OutstandingPrincipal ?? null,
    remainingEmiCount: row?.remainingEmiCount ?? row?.RemainingEmiCount ?? null,
    maturityDate: row?.maturityDate ?? row?.MaturityDate ?? null,
    scheduleMethodCode: row?.scheduleMethodCode ?? row?.ScheduleMethodCode ?? null,
    activeScheduleId: row?.activeScheduleId ?? row?.ActiveScheduleId ?? null,
    scheduleVersion: row?.scheduleVersion ?? row?.ScheduleVersion ?? null,
    canFurtherDisburse: row?.canFurtherDisburse ?? row?.CanFurtherDisburse ?? null,
    otcHoldBlocksDisbursement: row?.otcHoldBlocksDisbursement ?? row?.OtcHoldBlocksDisbursement ?? null,
    blockReason: row?.blockReason ?? row?.BlockReason ?? null,
    operationsStatus: row?.operationsStatus ?? row?.OperationsStatus ?? null,
    customerName: row?.fullName ?? row?.FullName ?? null,
    customerCode: row?.customerCode ?? row?.CustomerCode ?? null,
    profileImagePath: row?.profileImagePath ?? row?.ProfileImagePath ?? null,
    loanAccountNumber: row?.loanAccountNumber ?? row?.LoanAccountNumber ?? null,
    loanProductName: row?.loanProductName ?? row?.LoanProductName ?? null,
    customerDetailsStatus: 'pending',
  };
}

export default function FurtherDisbursement() {
  const navigate = useNavigate();
  const [loanState, setLoanState] = useState({ status: 'idle', items: [], error: '' });
  const [searchTerm, setSearchTerm] = useState('');
  const [scheduleFilter, setScheduleFilter] = useState('');
  const [page, setPage] = useState(1);
  const [selectedLoan, setSelectedLoan] = useState(null);
  const [detailsReloadKey, setDetailsReloadKey] = useState(0);
  const [detailsState, setDetailsState] = useState({
    status: 'idle',
    eligibility: null,
    paymentHistory: null,
    disbursementHistory: [],
    activeSchedule: null,
    boundaries: null,
    requestHistory: [],
    boundariesError: '',
    requestHistoryError: '',
    error: '',
  });
  const loanRequestRef = useRef(0);
  const detailsRequestRef = useRef(0);
  const customerDetailsCacheRef = useRef(new Map());
  const customerDetailsRequestsRef = useRef(new Map());
  const startRequestInFlightRef = useRef(false);
  const [startRequestError, setStartRequestError] = useState('');

  const getCustomerDetails = useCallback((agentCustomerId) => {
    const cacheKey = String(agentCustomerId ?? '').trim();
    if (!cacheKey) return Promise.resolve(null);
    if (customerDetailsCacheRef.current.has(cacheKey)) {
      return Promise.resolve(customerDetailsCacheRef.current.get(cacheKey));
    }
    const existingRequest = customerDetailsRequestsRef.current.get(cacheKey);
    if (existingRequest) return existingRequest;

    const request = operationsApplicationService.getApplicationById(agentCustomerId)
      .then((response) => {
        const record = customerRecord(response);
        customerDetailsCacheRef.current.set(cacheKey, record);
        return record;
      });
    customerDetailsRequestsRef.current.set(cacheKey, request);
    request.then(
      () => {
        if (customerDetailsRequestsRef.current.get(cacheKey) === request) customerDetailsRequestsRef.current.delete(cacheKey);
      },
      () => {
        if (customerDetailsRequestsRef.current.get(cacheKey) === request) customerDetailsRequestsRef.current.delete(cacheKey);
      },
    );
    return request;
  }, []);

  const enrichLoans = useCallback(async (loans, requestId) => {
    const customerIds = [...new Set(loans
      .map((loan) => String(loan.agentCustomerId ?? '').trim())
      .filter(Boolean))];
    const pendingCustomerIds = customerIds.filter((id) => !customerDetailsCacheRef.current.has(id));
    let nextIndex = 0;

    const worker = async () => {
      while (nextIndex < pendingCustomerIds.length) {
        const customerId = pendingCustomerIds[nextIndex];
        nextIndex += 1;
        try {
          await getCustomerDetails(customerId);
        } catch {
          // Preserve the original loan row and let the table use its ID fallback.
        }
      }
    };

    const workerCount = Math.min(CUSTOMER_ENRICHMENT_CONCURRENCY, pendingCustomerIds.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    if (loanRequestRef.current !== requestId) return null;

    return loans.map((loan) => {
      const customerId = String(loan.agentCustomerId ?? '').trim();
      const response = customerDetailsCacheRef.current.get(customerId);
      return enrichLoan(loan, response);
    });
  }, [getCustomerDetails]);

  const loadLoans = useCallback(async () => {
    const requestId = loanRequestRef.current + 1;
    loanRequestRef.current = requestId;
    setLoanState((current) => ({ ...current, status: 'loading', error: '' }));
    try {
      const rows = await operationsFurtherDisbursementService.getActivePartialLoans();
      if (loanRequestRef.current !== requestId) return;
      const normalizedRows = rows.map(normalizeLoan);
      const enrichedRows = await enrichLoans(normalizedRows, requestId);
      if (!enrichedRows || loanRequestRef.current !== requestId) return;
      setLoanState({ status: 'ready', items: enrichedRows, error: '' });
    } catch (error) {
      if (loanRequestRef.current !== requestId) return;
      setLoanState({ status: 'error', items: [], error: getFurtherDisbursementApiErrorMessage(error, 'Unable to load active partial loans.') });
    }
  }, [enrichLoans]);

  useEffect(() => { loadLoans(); }, [loadLoans]);

  useEffect(() => () => {
    loanRequestRef.current += 1;
    detailsRequestRef.current += 1;
  }, []);

  useEffect(() => {
    if (!selectedLoan) {
      setDetailsState({
        status: 'idle',
        eligibility: null,
        paymentHistory: null,
        disbursementHistory: [],
        activeSchedule: null,
        boundaries: null,
        requestHistory: [],
        boundariesError: '',
        requestHistoryError: '',
        error: '',
      });
      return undefined;
    }

    const requestId = detailsRequestRef.current + 1;
    detailsRequestRef.current = requestId;
    let cancelled = false;
    setDetailsState({
      status: 'loading',
      eligibility: null,
      paymentHistory: null,
      disbursementHistory: [],
      activeSchedule: null,
      boundaries: null,
      requestHistory: [],
      boundariesError: '',
      requestHistoryError: '',
      error: '',
    });

    Promise.allSettled([
      operationsFurtherDisbursementService.getEligibility(selectedLoan.agentCustomerId, selectedLoan.applicationProductDetailsId),
      operationsFurtherDisbursementService.getPaymentHistory(selectedLoan.agentCustomerId, selectedLoan.applicationProductDetailsId),
      operationsLoanBasicDetailsService.getDisbursementsByCustomer(selectedLoan.agentCustomerId),
      loadActiveSchedule(selectedLoan.agentCustomerId, selectedLoan.applicationProductDetailsId),
      operationsFurtherDisbursementService.getBoundaries(selectedLoan.agentCustomerId, selectedLoan.applicationProductDetailsId),
      operationsFurtherDisbursementService.getRequestsByCustomer(selectedLoan.agentCustomerId, selectedLoan.applicationProductDetailsId),
    ]).then((results) => {
      if (cancelled || detailsRequestRef.current !== requestId) return;
      const [eligibility, paymentHistory, disbursements, activeSchedule, boundaries, requestHistory] = results;
      const errors = results.filter((result) => result.status === 'rejected');
      const supportingErrors = [];
      if (boundaries.status === 'rejected') {
        supportingErrors.push(`Boundary mapping unavailable: ${getFurtherDisbursementApiErrorMessage(boundaries.reason, 'The boundary endpoint is unavailable after deployment.')}`);
      }
      if (requestHistory.status === 'rejected') {
        supportingErrors.push(`Request history unavailable: ${getFurtherDisbursementApiErrorMessage(requestHistory.reason, 'The request-history endpoint is unavailable after deployment.')}`);
      }
      setDetailsState({
        status: errors.length === results.length ? 'error' : errors.length ? 'partial' : 'ready',
        eligibility: eligibility.status === 'fulfilled' ? eligibility.value : null,
        paymentHistory: paymentHistory.status === 'fulfilled' ? paymentHistory.value : null,
        disbursementHistory: disbursements.status === 'fulfilled' ? disbursements.value : [],
        activeSchedule: activeSchedule.status === 'fulfilled' ? activeSchedule.value : null,
        boundaries: boundaries.status === 'fulfilled' ? boundaries.value : null,
        requestHistory: requestHistory.status === 'fulfilled' ? requestHistory.value : null,
        boundariesError: boundaries.status === 'rejected' ? supportingErrors.find((message) => message.startsWith('Boundary mapping')) || '' : '',
        requestHistoryError: requestHistory.status === 'rejected' ? supportingErrors.find((message) => message.startsWith('Request history')) || '' : '',
        error: supportingErrors.join(' ') || (errors.length ? getFurtherDisbursementApiErrorMessage(errors[0].reason, 'Unable to load supporting loan details.') : ''),
      });
    });

    return () => { cancelled = true; };
  }, [selectedLoan, detailsReloadKey]);

  const scheduleOptions = useMemo(() => Array.from(new Set(
    loanState.items.map((loan) => loan.scheduleMethodCode).filter(Boolean).map(String)
  )).sort(), [loanState.items]);

  const filteredLoans = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return loanState.items.filter((loan) => {
      const matchesSearch = !query
        || [
          loan.customerName,
          loan.customerCode,
          loan.agentCustomerId,
          loan.loanAccountNumber,
          loan.applicationProductDetailsId,
          loan.loanProductName,
        ].some((value) => String(value ?? '').toLowerCase().includes(query));
      const matchesMethod = !scheduleFilter || String(loan.scheduleMethodCode ?? '') === scheduleFilter;
      return matchesSearch && matchesMethod;
    });
  }, [loanState.items, scheduleFilter, searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredLoans.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const visibleLoans = filteredLoans.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => { setPage(1); }, [searchTerm, scheduleFilter]);

  const handleRefresh = () => {
    setSelectedLoan(null);
    setPage(1);
    loadLoans();
  };

  const clearFilters = () => {
    setSearchTerm('');
    setScheduleFilter('');
  };

  const handleStartRequest = async (loan) => {
    if (startRequestInFlightRef.current) return;
    startRequestInFlightRef.current = true;
    setStartRequestError('');
    try {
      const { requestId: resolvedRequestId } = await startFurtherDisbursementRequest({
        agentCustomerId: loan.agentCustomerId,
        applicationProductDetailsId: loan.applicationProductDetailsId,
      });
      navigate(buildOperationsRoute(ROUTES.MAKER_LOAN_BASIC_DETAILS, {
        applicationId: loan.agentCustomerId,
        applicationProductDetailsId: loan.applicationProductDetailsId,
        mode: 'FURTHER_DISBURSEMENT',
        requestId: resolvedRequestId,
      }));
    } catch (error) {
      setStartRequestError(getFurtherDisbursementApiErrorMessage(error, 'Unable to open the further disbursement request.'));
    } finally {
      startRequestInFlightRef.current = false;
    }
  };

  return (
    <OperationsLayout title="Further Disbursement" subtitle="Operations Maker workspace">
      <div className="operations-further-disbursement-page sivels-page sivels-listing-page">
        {startRequestError && <div className="operations-further-disbursement-alert operations-further-disbursement-alert--error" role="alert"><TriangleAlert size={17} aria-hidden="true" /><span>{startRequestError}</span></div>}
        {selectedLoan ? (
          <FurtherDisbursementLoanDetails
            loan={selectedLoan}
            detailsState={detailsState}
            onBack={() => setSelectedLoan(null)}
            onSubmitted={() => setDetailsReloadKey((value) => value + 1)}
            onStartRequest={handleStartRequest}
          />
        ) : (
          <>
            <section className="operations-new-applications-card" aria-label="Active partial loan filters and results">
              <div className="operations-new-applications-toolbar">
                <label className="operations-new-applications-search">
                  <Search size={16} aria-hidden="true" />
                  <span className="operations-new-applications-sr-only">Search by customer, account, product or internal ID</span>
                  <input value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Search customer, account, product or ID" />
                </label>
                <label className="operations-further-disbursement-filter">
                  <SlidersHorizontal size={15} aria-hidden="true" />
                  <span className="operations-new-applications-sr-only">Schedule Method</span>
                  <select value={scheduleFilter} onChange={(event) => setScheduleFilter(event.target.value)}>
                    <option value="">All Schedule Methods</option>
                    {scheduleOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                  </select>
                </label>
                <span className="operations-new-applications-count">{loanState.items.length} active loan{loanState.items.length === 1 ? '' : 's'}</span>
                <button type="button" className="operations-new-applications-toolbar-action" onClick={handleRefresh} disabled={loanState.status === 'loading'}>
                  <RefreshCw size={15} aria-hidden="true" />
                  Refresh
                </button>
                {(searchTerm || scheduleFilter) && <button type="button" className="operations-further-disbursement-clear-button" onClick={clearFilters}><X size={14} aria-hidden="true" /> Clear</button>}
              </div>

              {loanState.status === 'error' && (
                <div className="operations-further-disbursement-alert operations-further-disbursement-alert--error" role="alert">
                  <TriangleAlert size={17} aria-hidden="true" />
                  <span>{loanState.error}</span>
                  <button type="button" onClick={loadLoans}>Retry</button>
                </div>
              )}
              {loanState.status === 'loading' && <div className="operations-further-disbursement-loading">Loading active partial loans…</div>}
              {loanState.status === 'ready' && <ActivePartialLoanTable loans={visibleLoans} onViewDetails={setSelectedLoan} />}

              {loanState.status === 'ready' && filteredLoans.length > 0 && (
                <div className="operations-new-applications-pagination">
                  <span>Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, filteredLoans.length)} of {filteredLoans.length}</span>
                  <div>
                    <button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={currentPage === 1} aria-label="Previous page"><ChevronLeft size={16} /></button>
                    <span>Page {currentPage} of {totalPages}</span>
                    <button type="button" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={currentPage === totalPages} aria-label="Next page"><ChevronRight size={16} /></button>
                  </div>
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </OperationsLayout>
  );
}
