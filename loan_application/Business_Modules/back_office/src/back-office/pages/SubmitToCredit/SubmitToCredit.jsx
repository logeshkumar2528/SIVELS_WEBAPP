/**
 * SubmitToCredit.jsx
 * --------------------
 * Back Office queue for applications ready for review and submission to the Credit Manager.
 *
 * Route: /backoffice/submit-to-credit
 *
 * Responsibilities:
 * - Displays customer applications sourced directly from live backend API (`useCustomerQueue`).
 * - Provides search and dynamic filters (District, RM, Agent, Status).
 * - Clicking "Review & Submit" routes to `/backoffice/submit-to-credit/:customerId`.
 */

import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import iconMap from '../../config/iconMap';
import { buildRoute } from '../../config/routeConfig';
import { useCustomerQueue } from '../../hooks/useCustomerQueue';
import Pagination from '../../components/Pagination/Pagination';
import { matchesListingDateCriteria } from '../../../../../../Core/src/utils/dateHelper';
import './SubmitToCredit.css';

function formatCurrency(amount) {
  const num = Number(amount);
  if (!amount || isNaN(num) || num === 0) return '₹0';
  if (num >= 10000000) return `₹${(num / 10000000).toFixed(2)} Cr`;
  if (num >= 100000) return `₹${(num / 100000).toFixed(2)} L`;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(num);
}

const STATUS_UNAVAILABLE_FILTER = '__STATUS_UNAVAILABLE__';
const SUBMITTED_WORKFLOW_CODES = new Set([
  'CM_APPROVAL_PENDING',
  'CM_REVIEW_IN_PROGRESS',
  'CH_APPROVAL_PENDING',
  'CH_REVIEW_IN_PROGRESS',
  'CREDIT_APPROVED_MAKER_PENDING',
  'MAKER_VERIFICATION_IN_PROGRESS',
  'SUBMITTED_TO_CHECKER',
  'RESUBMITTED_TO_CHECKER',
  'CHECKER_IN_PROGRESS',
  'RETURNED_TO_MAKER',
  'CHECKER_APPROVED',
  'LOAN_ACTIVATED',
  'LOAN_DISBURSEMENT',
]);

function normalizeIdentityPart(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  return /^\d+$/.test(text) ? text.replace(/^0+(?=\d)/, '') : text;
}

function applicationIdentityKey(application, index) {
  const customerId = normalizeIdentityPart(application?.agentCustomerId ?? application?.id);
  const productId = normalizeIdentityPart(application?.applicationProductDetailsId);
  // Keep unresolved product identities visible without inventing a product ID.
  if (!customerId || !productId) return `UNRESOLVED:${index}`;
  return `${customerId}:${productId}`;
}

function getCurrentWorkflowCode(application) {
  return String(
    application?.workflowStatusCode
      || application?.workflowStatus?.workflowStatusCode
      || application?.workflowStatus?.operationsStatus
      || ''
  ).trim().toUpperCase();
}

function getStatusInfo(status, workflowStatusCode, workflowStatusName) {
  const workflowCode = String(workflowStatusCode || '').trim().toUpperCase();
  if (workflowCode) {
    const className = workflowCode.includes('REJECTED') || workflowCode.includes('RETURNED')
      ? 'stc-pill--pending'
      : workflowCode.includes('APPROVED')
        ? 'stc-pill--verified'
        : 'stc-pill--progress';
    return { label: workflowStatusName || workflowCode || 'Status unavailable', className };
  }

  if (status === null || status === undefined) {
    return { label: 'Status unavailable', className: 'stc-pill--pending' };
  }
  if (typeof status === 'number') {
    switch (status) {
      case 2:
        return { label: 'Status unavailable', className: 'stc-pill--progress' };
      case 3:
        return { label: 'Status unavailable', className: 'stc-pill--progress' };
      case 4:
        return { label: 'Status unavailable', className: 'stc-pill--verified' };
      case 5:
        return { label: 'Status unavailable', className: 'stc-pill--pending' };
      case 6:
        return { label: 'Status unavailable', className: 'stc-pill--pending' };
      case 1:
        return { label: 'Status unavailable', className: 'stc-pill--pending' };
      case 0:
        return { label: 'Status unavailable', className: 'stc-pill--pending' };
      default:
        return { label: 'Status unavailable', className: 'stc-pill--pending' };
    }
  }
  const s = String(status).toLowerCase().trim();
  if (s === '2' || s.includes('logged to ho') || s.includes('received')) return { label: 'Status unavailable', className: 'stc-pill--progress' };
  if (s === '3' || s.includes('cm pending') || s.includes('review') || s.includes('verification')) return { label: 'Status unavailable', className: 'stc-pill--progress' };
  if (s === '4' || s.includes('approved')) return { label: 'Status unavailable', className: 'stc-pill--verified' };
  if (s === '5' || s.includes('reject')) return { label: 'Status unavailable', className: 'stc-pill--pending' };
  if (s === '6' || s.includes('bo returned') || s.includes('return')) return { label: 'Status unavailable', className: 'stc-pill--pending' };
  if (s === '1' || s.includes('rm pending') || s.includes('pending') || s.includes('sourced')) return { label: 'Status unavailable', className: 'stc-pill--pending' };
  if (s === '0' || s.includes('draft') || s.includes('new')) return { label: 'Status unavailable', className: 'stc-pill--pending' };
  return { label: 'Status unavailable', className: 'stc-pill--pending' };
}

export default function SubmitToCredit() {
  const navigate = useNavigate();
  const { customers, allCustomers, loading, error, refetch } = useCustomerQueue();

  // Search & Filter State
  const [searchTerm, setSearchTerm] = useState('');
  const [districtFilter, setDistrictFilter] = useState('All');
  const [rmFilter, setRmFilter] = useState('All');
  const [agentFilter, setAgentFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [identityError, setIdentityError] = useState('');

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Icons
  const SearchIcon = iconMap['Search'];
  const CalendarIcon = iconMap['Calendar'];
  const FileTextIcon = iconMap['FileText'];
  const ArrowRightIcon = iconMap['ArrowRight'];
  const RefreshCwIcon = iconMap['RefreshCw'];
  const AlertTriangleIcon = iconMap['AlertTriangle'];

  // Gated Queue: Show ONLY applications that have completed the required Back Office verification workflow
  const readyCustomers = useMemo(() => {
    return customers.filter((c) => Boolean(c.isCreditReady || c.isUnderwritingReady));
  }, [customers]);

  const submittedCustomers = useMemo(() => (
    allCustomers.filter((customer) => SUBMITTED_WORKFLOW_CODES.has(getCurrentWorkflowCode(customer)))
  ), [allCustomers]);

  const tableCustomers = useMemo(() => {
    const customersById = new Map();
    const queueCustomers = [
      ...readyCustomers.map((customer) => ({ ...customer, isReadyForSubmission: true })),
      ...submittedCustomers.map((customer) => ({ ...customer, isReadyForSubmission: false })),
    ];

    queueCustomers.forEach((customer, index) => {
      const customerId = customer.agentCustomerId || customer.id;
      const identityKey = applicationIdentityKey(customer, index);
      if (customerId != null && !customersById.has(identityKey)) {
        customersById.set(identityKey, customer);
      }
    });

    return [...customersById.values()];
  }, [readyCustomers, submittedCustomers]);

  // Dynamic filter options derived from the combined application queue
  const districtOptions = useMemo(() => {
    return [...new Set(tableCustomers.map((c) => c.districtName).filter(Boolean))].sort();
  }, [tableCustomers]);

  const rmOptions = useMemo(() => {
    return [...new Set(tableCustomers.map((c) => c.rmName).filter(Boolean))].sort();
  }, [tableCustomers]);

  const agentOptions = useMemo(() => {
    return [...new Set(tableCustomers.map((c) => c.agentName).filter(Boolean))].sort();
  }, [tableCustomers]);

  const statusOptions = useMemo(() => {
    const options = new Map();
    tableCustomers.forEach((customer) => {
      const workflowCode = getCurrentWorkflowCode(customer);
      const value = workflowCode || STATUS_UNAVAILABLE_FILTER;
      options.set(value, getStatusInfo(customer.status, workflowCode, customer.workflowStatusName).label);
    });
    return [...options.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [tableCustomers]);

  // Reset page on filter change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, districtFilter, rmFilter, agentFilter, statusFilter, fromDate, toDate]);

  // Filtering on verified applications queue (Sorted Newest-First)
  const filteredCustomers = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const searchActive = term.length > 0;

    return tableCustomers
      .filter((c) => {
        const appDate = c.createdAt || c.appliedDate;
        const matchesDate = matchesListingDateCriteria({
          dateValue: appDate,
          searchActive,
          fromDate,
          toDate,
        });
        if (!matchesDate) return false;

        const matchDistrict = districtFilter === 'All' || (c.districtName && c.districtName.toLowerCase() === districtFilter.toLowerCase());
        const matchRM = rmFilter === 'All' || (c.rmName && c.rmName.toLowerCase() === rmFilter.toLowerCase());
        const matchAgent = agentFilter === 'All' || (c.agentName && c.agentName.toLowerCase() === agentFilter.toLowerCase());
        const matchStatus = statusFilter === 'All' || (
            getCurrentWorkflowCode(c)
              ? getCurrentWorkflowCode(c) === statusFilter
            : statusFilter === STATUS_UNAVAILABLE_FILTER
        );

        if (!matchDistrict || !matchRM || !matchAgent || !matchStatus) return false;

        if (!searchActive) return true;

        const custName = String(c.customerName || c.fullName || '').toLowerCase();
        const mobile = String(c.mobile || c.mobileNumber || '');
        const customerCode = String(c.customerCode || '').toLowerCase();
        const appId = String(c.appId || '').toLowerCase();

        const matchSearch =
          custName.includes(term) ||
          mobile.includes(term) ||
          customerCode.includes(term) ||
          appId.includes(term);

        return matchSearch;
      })
      .sort((a, b) => {
        const timeA = new Date(a.createdAt || a.appliedDate || 0).getTime() || 0;
        const timeB = new Date(b.createdAt || b.appliedDate || 0).getTime() || 0;
        if (timeA !== timeB) return timeB - timeA;
        const idA = Number(a.agentCustomerId ?? a.id ?? 0) || 0;
        const idB = Number(b.agentCustomerId ?? b.id ?? 0) || 0;
        return idB - idA;
      });
  }, [tableCustomers, districtFilter, rmFilter, agentFilter, statusFilter, searchTerm, fromDate, toDate]);

  // Pagination Slice
  const paginatedCustomers = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredCustomers.slice(start, start + pageSize);
  }, [filteredCustomers, currentPage, pageSize]);

  const handleReviewClick = (customer) => {
    const targetId = customer.agentCustomerId || customer.id;
    const productId = normalizeIdentityPart(customer.applicationProductDetailsId);
    const hasValidProductIdentity = /^\d+$/.test(String(productId || '')) && Number(productId) > 0;
    if (!targetId || !hasValidProductIdentity || customer.isApplicationProductIdentityAmbiguous) {
      setIdentityError('This application has a missing or ambiguous loan product identity. Review was not opened to prevent selecting another product.');
      return;
    }
    setIdentityError('');
    navigate(buildRoute.submitToCreditDetail(targetId, productId));
  };

  const handleViewClick = (customer) => {
    const targetId = customer.agentCustomerId || customer.id;
    const productId = normalizeIdentityPart(customer.applicationProductDetailsId);
    const hasValidProductIdentity = /^\d+$/.test(String(productId || '')) && Number(productId) > 0;
    if (!targetId || !hasValidProductIdentity || customer.isApplicationProductIdentityAmbiguous) {
      setIdentityError('This application has a missing or ambiguous loan product identity. The read-only workspace was not opened to prevent showing another product.');
      return;
    }
    setIdentityError('');
    const route = buildRoute.customerVerification(targetId, productId);
    const readOnlyRoute = `${route}${route.includes('?') ? '&' : '?'}mode=view&step=1`;
    navigate(readOnlyRoute, { state: { returnTo: readOnlyRoute } });
  };

  return (
    <div className="stc-page-container">
      {/* Search & Dynamic Filter Controls (Two-Tier Standard) */}
      <div className="stc-controls-card">
        {/* Tier 1: Search + Results Count */}
        <div className="stc-filter-row-top">
          <div className="stc-search-bar">
            {SearchIcon && <SearchIcon size={16} className="stc-search-icon" />}
            <input
              type="text"
              placeholder="Search by customer name, mobile, application ID..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="stc-search-input"
              aria-label="Search applications"
            />
          </div>

          <div className="stc-count-badge">
            Showing <strong>{filteredCustomers.length}</strong> of {tableCustomers.length} Applications
          </div>
        </div>

        {/* Tier 2: Dynamic Multi-Dimensional Dropdowns & Unified Date Controls */}
        <div className="stc-filter-row-bottom">
          <div className="stc-select-wrap">
            <select
              value={districtFilter}
              onChange={(e) => setDistrictFilter(e.target.value)}
              className="stc-filter-select"
              aria-label="Filter by District"
            >
              <option value="All">All Districts</option>
              {districtOptions.map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
            </select>
          </div>

          <div className="stc-select-wrap">
            <select
              value={rmFilter}
              onChange={(e) => setRmFilter(e.target.value)}
              className="stc-filter-select"
              aria-label="Filter by Relationship Manager"
            >
              <option value="All">All RMs</option>
              {rmOptions.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>

          <div className="stc-select-wrap">
            <select
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              className="stc-filter-select"
              aria-label="Filter by Agent"
            >
              <option value="All">All Agents</option>
              {agentOptions.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>

          <div className="stc-select-wrap">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="stc-filter-select"
              aria-label="Filter by Status"
            >
              <option value="All">All Statuses</option>
              {statusOptions.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </div>

          {/* Unified Date Range Controls */}
          <label className="stc-unified-date-box">
            {CalendarIcon && <CalendarIcon size={14} className="stc-date-icon" />}
            <span className="stc-date-prefix">From Date:</span>
            <input
              type="date"
              value={fromDate}
              max={toDate || undefined}
              onChange={(e) => setFromDate(e.target.value)}
              className="stc-date-input"
              aria-label="From Date"
            />
          </label>

          <label className="stc-unified-date-box">
            {CalendarIcon && <CalendarIcon size={14} className="stc-date-icon" />}
            <span className="stc-date-prefix">To Date:</span>
            <input
              type="date"
              value={toDate}
              min={fromDate || undefined}
              onChange={(e) => setToDate(e.target.value)}
              className="stc-date-input"
              aria-label="To Date"
            />
          </label>

          {(searchTerm || fromDate || toDate || districtFilter !== 'All' || rmFilter !== 'All' || agentFilter !== 'All' || statusFilter !== 'All') && (
            <button
              type="button"
              className="stc-btn-reset-filter"
              onClick={() => {
                setSearchTerm('');
                setFromDate('');
                setToDate('');
                setDistrictFilter('All');
                setRmFilter('All');
                setAgentFilter('All');
                setStatusFilter('All');
              }}
              title="Reset all filters"
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Applications Table Card */}
      <div className="stc-table-card">
        <div className="stc-table-header">
          <h2 className="stc-table-title">
            {FileTextIcon && <FileTextIcon size={18} style={{ color: '#00593b' }} />}
            <span>Underwriting Review Queue for Credit Manager Submission</span>
          </h2>
          <span style={{ fontSize: '0.825rem', color: '#64748b' }}>
            Live Applications
          </span>
        </div>

        {identityError && (
          <div
            role="alert"
            style={{
              margin: '0 1rem 1rem',
              padding: '0.75rem 1rem',
              border: '1px solid #fecaca',
              borderRadius: '6px',
              background: '#fef2f2',
              color: '#b91c1c',
              fontSize: '0.875rem',
            }}
          >
            {identityError}
          </div>
        )}

        {error && (
          <div style={{ padding: '2rem', textAlign: 'center', color: '#dc2626' }}>
            <p>Unable to load customer applications: {error}</p>
            <button
              type="button"
              className="stc-btn-review"
              onClick={refetch}
              style={{ marginTop: '0.5rem', display: 'inline-flex' }}
            >
              {RefreshCwIcon && <RefreshCwIcon size={14} />} Retry
            </button>
          </div>
        )}

        {loading && (
          <div style={{ padding: '3rem', textAlign: 'center', color: '#64748b' }}>
            <p>Loading real-time customer queue from backend...</p>
          </div>
        )}

        {!loading && !error && (
          <>
            <div className="stc-table-scroll">
              <table className="stc-table">
                <thead>
                  <tr>
                    <th>S.No</th>
                    <th>Customer Code &amp; Date</th>
                    <th>Customer Name</th>
                    <th>Loan Product</th>
                    <th>Amount</th>
                    <th>Assigned RM &amp; Agent</th>
                    <th>Verification Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedCustomers.map((c, index) => {
                    const custId = c.agentCustomerId || c.id;
                    const custName = c.customerName || c.fullName || 'Customer';
                    const customerCode = c.customerCode || 'N/A';
                    const appliedDate = c.createdAt || c.appliedDate;
                    const statusInfo = getStatusInfo(c.status, getCurrentWorkflowCode(c), c.workflowStatusName);

                    return (
                      <tr key={custId}>
                        <td>{(currentPage - 1) * pageSize + index + 1}</td>
                        <td>
                          <strong>{customerCode}</strong>
                          <div className="stc-customer-sub">
                            {appliedDate ? String(appliedDate).slice(0, 10) : '—'}
                          </div>
                        </td>
                        <td>
                          <div className="stc-customer-cell">
                            <span className="stc-customer-name">{custName}</span>
                            <span className="stc-customer-sub">{c.mobile || c.mobileNumber || ''}</span>
                          </div>
                        </td>
                        <td>{c.loanProductName || 'N/A'}</td>
                        <td>
                          <span className="stc-amount-cell">
                            {formatCurrency(c.expectedLoanAmount || c.loanAmount || c.amount)}
                          </span>
                        </td>
                        <td>
                          <div><strong>RM:</strong> {c.rmName || '—'}</div>
                          <div className="stc-customer-sub"><strong>Agent:</strong> {c.agentName || '—'}</div>
                        </td>
                        <td>
                          <span className={`stc-pill ${statusInfo.className}`}>
                            {statusInfo.label}
                          </span>
                        </td>
                        <td>
                          {!c.isReadyForSubmission ? (
                            <button
                              type="button"
                              className="stc-btn-view"
                              onClick={() => handleViewClick(c)}
                              aria-label={`View application ${customerCode}`}
                            >
                              <span>View</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="stc-btn-review"
                              onClick={() => handleReviewClick(c)}
                              aria-label={`Review and submit application ${customerCode}`}
                            >
                              <span>Review &amp; Submit</span>
                              {ArrowRightIcon && <ArrowRightIcon size={14} />}
                            </button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredCustomers.length === 0 && (
                    <tr>
                      <td colSpan={8} style={{ textAlign: 'center', padding: '2.5rem', color: '#64748b' }}>
                        No customer applications found matching your criteria.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {filteredCustomers.length > 0 && (
              <Pagination
                currentPage={currentPage}
                totalItems={filteredCustomers.length}
                pageSize={pageSize}
                onPageChange={setCurrentPage}
                onPageSizeChange={setPageSize}
                pageSizeOptions={[6, 10, 20, 50]}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}
