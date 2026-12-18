/**
 * CustomerMonitoring.jsx
 * --------------------
 * Purpose:
 *   Real-time customer loan applications queue for the Back Office module.
 *
 * Architecture:
 *   - Phase 2 Real API Integration: Connected to `GET /AgentAddCustomer` via `useCustomerQueue`.
 *   - Zero Dummy Data Dependencies: Customer records are sourced directly from backend.
 *   - Dynamic Filters: District, RM, Agent, and Status filter options are derived dynamically from live records.
 *   - Real Identifier Routing: "Verify Now" navigates using the authentic primary key (`agentCustomerId`).
 */

import React, { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import iconMap from '../../config/iconMap';
import { buildRoute } from '../../config/routeConfig';
import { useCustomerQueue } from '../../hooks/useCustomerQueue';
import Pagination from '../../components/Pagination/Pagination';
import {
  isWithinDateRange,
  getIstTodayDateString,
  getIstNDaysAgoDateString,
} from '../../../../../../Core/src/utils/dateHelper';
import '../DistrictOverview/DistrictOverview.css';
import '../RMMonitoring/RMMonitoring.css';
import './CustomerMonitoring.css';

/**
 * Currency formatter for loan amounts.
 */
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

/**
 * Resolves standard display label and CSS class modifier for backend status.
 * Handles numeric enums (0-6), string labels, or null/undefined.
 */
const STATUS_UNAVAILABLE_FILTER = '__STATUS_UNAVAILABLE__';

function getStatusInfo(customer) {
  const workflowCode = String(customer?.workflowStatusCode || '').trim().toUpperCase();
  if (workflowCode) {
    const className = workflowCode.includes('REJECTED') || workflowCode.includes('RETURNED')
      ? 'is-rejected'
      : workflowCode.includes('APPROVED')
        ? 'is-approved'
        : workflowCode.includes('VERIFICATION') || workflowCode.includes('REVIEW') || workflowCode.includes('APPROVAL')
          ? 'is-review'
          : 'is-pending';
    return {
      label: customer.workflowStatusName || 'Status unavailable',
      className,
    };
  }

  const status = customer?.status;
  if (status === null || status === undefined) {
    return { label: 'Status unavailable', className: 'is-pending' };
  }

  // Handle Numeric Status Codes
  if (typeof status === 'number') {
    switch (status) {
      case 2:
        return { label: 'Status unavailable', className: 'is-review' };
      case 3:
        return { label: 'Status unavailable', className: 'is-review' };
      case 4:
        return { label: 'Status unavailable', className: 'is-approved' };
      case 5:
        return { label: 'Status unavailable', className: 'is-rejected' };
      case 6:
        return { label: 'Status unavailable', className: 'is-rejected' };
      case 1:
        return { label: 'Status unavailable', className: 'is-pending' };
      case 0:
        return { label: 'Status unavailable', className: 'is-pending' };
      default:
        return { label: 'Status unavailable', className: 'is-pending' };
    }
  }

  // Handle String Status Values
  const s = String(status).toLowerCase().trim();
  if (s === '2' || s.includes('logged to ho') || s.includes('submitted to ho') || s.includes('received')) {
    return { label: 'Status unavailable', className: 'is-review' };
  }
  if (s === '3' || s.includes('cm pending') || s.includes('review') || s.includes('verification')) {
    return { label: 'Status unavailable', className: 'is-review' };
  }
  if (s === '4' || s.includes('approved')) {
    return { label: 'Status unavailable', className: 'is-approved' };
  }
  if (s === '5' || s.includes('reject')) {
    return { label: 'Status unavailable', className: 'is-rejected' };
  }
  if (s === '6' || s.includes('bo returned') || s.includes('return')) {
    return { label: 'Status unavailable', className: 'is-rejected' };
  }
  if (s === '1' || s.includes('rm pending') || s.includes('pending') || s.includes('sourced')) {
    return { label: 'Status unavailable', className: 'is-pending' };
  }
  if (s === '0' || s.includes('draft') || s.includes('new')) {
    return { label: 'Status unavailable', className: 'is-pending' };
  }

  return { label: 'Status unavailable', className: 'is-pending' };
}

/**
 * Standardized listing date predicate for Customer Monitoring:
 * - When searchActive: searches full dataset (bypasses 30-day default). If custom dates exist, applies custom range.
 * - When !searchActive: applies custom range if custom dates exist; otherwise applies default latest 30 calendar days (today + previous 29 days in IST).
 */
function matchesCustomerMonitoringDateCriteria({
  dateValue,
  searchActive = false,
  fromDate = '',
  toDate = '',
}) {
  const hasCustomDate = Boolean((fromDate && String(fromDate).trim()) || (toDate && String(toDate).trim()));

  if (searchActive) {
    if (hasCustomDate) {
      return isWithinDateRange(dateValue, fromDate, toDate);
    }
    return true;
  }

  if (hasCustomDate) {
    return isWithinDateRange(dateValue, fromDate, toDate);
  }

  return isWithinDateRange(dateValue, getIstNDaysAgoDateString(29), getIstTodayDateString());
}

export default function CustomerMonitoring() {
  const navigate = useNavigate();
  const [identityError, setIdentityError] = useState('');

  // 1. Fetch Real Live Customers from Backend via Hook
  const { customers, loading, error, refetch } = useCustomerQueue();

  // 2. Filter & Search State
  const [searchTerm, setSearchTerm] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [districtFilter, setDistrictFilter] = useState('All');
  const [rmFilter, setRmFilter] = useState('All');
  const [agentFilter, setAgentFilter] = useState('All');
  const [statusFilter, setStatusFilter] = useState('All');

  // 3. Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(6);

  // 4. Icons
  const FileTextIcon = iconMap['FileText'];
  const SearchIcon = iconMap['Search'];
  const FilterIcon = iconMap['Filter'];
  const ArrowRightIcon = iconMap['ArrowRight'];
  const AlertTriangleIcon = iconMap['AlertTriangle'] || iconMap['AlertCircle'];
  const RefreshCwIcon = iconMap['RefreshCw'] || iconMap['RotateCcw'];
  const CalendarIcon = iconMap['Calendar'] || iconMap['Clock'];

  // 5. Dynamic Dropdown Options Derived from Real Customers List
  const districtOptions = useMemo(() => {
    const list = [...new Set(customers.map((c) => c.districtName).filter(Boolean))].sort();
    return list;
  }, [customers]);

  const rmOptions = useMemo(() => {
    const list = [...new Set(customers.map((c) => c.rmName).filter(Boolean))].sort();
    return list;
  }, [customers]);

  const agentOptions = useMemo(() => {
    const list = [...new Set(customers.map((c) => c.agentName).filter(Boolean))].sort();
    return list;
  }, [customers]);

  const statusOptions = useMemo(() => {
    const options = new Map();
    customers.forEach((customer) => {
      const value = customer.workflowStatusCode || STATUS_UNAVAILABLE_FILTER;
      options.set(value, getStatusInfo(customer).label);
    });
    return [...options.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((left, right) => left.label.localeCompare(right.label));
  }, [customers]);

  // 6. Reset Page to 1 When Search or Filters Change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, districtFilter, rmFilter, agentFilter, statusFilter, fromDate, toDate]);

  // 7. Multi-Dimensional Search & Filtering Logic (Sorted Newest-First)
  const filteredCustomers = useMemo(() => {
    const term = searchTerm.trim().toLowerCase();
    const searchActive = term.length > 0;

    return customers
      .filter((c) => {
        // Date Filter (Default: Last 30 Calendar Days in IST)
        const appDate = c.createdAt || c.appliedDate;
        const matchesDate = matchesCustomerMonitoringDateCriteria({
          dateValue: appDate,
          searchActive,
          fromDate,
          toDate,
        });
        if (!matchesDate) return false;

        // District Filter
        const matchDistrict =
          districtFilter === 'All' ||
          (c.districtName && c.districtName.toLowerCase() === districtFilter.toLowerCase()) ||
          String(c.districtId) === districtFilter;

        // RM Filter
        const matchRM =
          rmFilter === 'All' ||
          (c.rmName && c.rmName.toLowerCase() === rmFilter.toLowerCase()) ||
          String(c.rmId) === rmFilter;

        // Agent Filter
        const matchAgent =
          agentFilter === 'All' ||
          (c.agentName && c.agentName.toLowerCase() === agentFilter.toLowerCase()) ||
          String(c.agentId) === agentFilter;

        // Status Filter
        const matchStatus =
          statusFilter === 'All' ||
          (c.workflowStatusCode
            ? c.workflowStatusCode === statusFilter
            : statusFilter === STATUS_UNAVAILABLE_FILTER);

        if (!matchDistrict || !matchRM || !matchAgent || !matchStatus) return false;

        // Search Query
        if (!searchActive) return true;

        const customerName = (c.customerName || c.name || '').toLowerCase();
        const mobile = String(c.mobile || '');
        const customerCode = String(c.customerCode || '').toLowerCase();
        const appId = String(c.appId || '').toLowerCase();
        const agentName = (c.agentName || '').toLowerCase();
        const rmName = (c.rmName || '').toLowerCase();
        const district = (c.districtName || '').toLowerCase();
        const loanProduct = (c.loanProductName || '').toLowerCase();
        const loanPurpose = (c.loanPurpose || c.loanType || '').toLowerCase();

        const matchSearch =
          customerName.includes(term) ||
          mobile.includes(term) ||
          customerCode.includes(term) ||
          appId.includes(term) ||
          agentName.includes(term) ||
          rmName.includes(term) ||
          district.includes(term) ||
          loanProduct.includes(term) ||
          loanPurpose.includes(term);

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
  }, [customers, districtFilter, rmFilter, agentFilter, statusFilter, searchTerm, fromDate, toDate]);

  // 8. Sliced Paginated Slice
  const paginatedCustomers = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredCustomers.slice(start, start + pageSize);
  }, [filteredCustomers, currentPage, pageSize]);

  // 9. Navigate to Verification Workspace Using Real agentCustomerId
  const handleVerifyNow = (customer) => {
    const targetId = customer.agentCustomerId || customer.id;
    const applicationProductDetailsId = customer.applicationProductDetailsId;

    if (!targetId) {
      setIdentityError('This record does not have a valid customer identity. Refresh the queue and try again.');
      return;
    }

    const hasValidProductIdentity = /^\d+$/.test(String(applicationProductDetailsId ?? '').trim()) && Number(applicationProductDetailsId) > 0;
    if (!hasValidProductIdentity || customer.isApplicationProductIdentityAmbiguous) {
      setIdentityError('This customer has a missing or ambiguous loan product identity. The verification workspace was not opened to prevent showing another product.');
      return;
    }

    setIdentityError('');
    navigate(buildRoute.customerVerification(targetId, applicationProductDetailsId));
  };

  return (
    <div className="bo-page-container">
      {/* Multi-Dimensional Filter Control Bar (Two-Tier Standard) */}
      <div className="bo-customer-filter-panel">
        {/* Tier 1: Search + Results Count */}
        <div className="bo-filter-row-top">
          <div className="bo-search-box">
            {SearchIcon && <SearchIcon size={16} className="bo-search-icon" />}
            <input
              type="text"
              placeholder="Search customer, app no, agent, RM or district..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="bo-search-input"
              aria-label="Search applications"
            />
          </div>

          <span className="bo-customer-count-badge">
            Showing <strong>{filteredCustomers.length}</strong> Applications
          </span>
        </div>

        {/* Tier 2: Dynamic Multi-Dimensional Dropdowns & Date Controls */}
        <div className="bo-filter-row-bottom">
          {/* District Dropdown */}
          <div className="bo-select-wrap">
            <select
              value={districtFilter}
              onChange={(e) => setDistrictFilter(e.target.value)}
              className="bo-filter-select"
              aria-label="Filter by district"
            >
              <option value="All">All Districts</option>
              {districtOptions.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>

          {/* RM Dropdown */}
          <div className="bo-select-wrap">
            <select
              value={rmFilter}
              onChange={(e) => setRmFilter(e.target.value)}
              className="bo-filter-select"
              aria-label="Filter by RM"
            >
              <option value="All">All RMs</option>
              {rmOptions.map((rm) => (
                <option key={rm} value={rm}>
                  {rm}
                </option>
              ))}
            </select>
          </div>

          {/* Agent Dropdown */}
          <div className="bo-select-wrap">
            <select
              value={agentFilter}
              onChange={(e) => setAgentFilter(e.target.value)}
              className="bo-filter-select"
              aria-label="Filter by Agent"
            >
              <option value="All">All Agents</option>
              {agentOptions.map((ag) => (
                <option key={ag} value={ag}>
                  {ag}
                </option>
              ))}
            </select>
          </div>

          {/* Loan Status Dropdown */}
          <div className="bo-select-wrap">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bo-filter-select"
              aria-label="Filter by Loan Status"
            >
              <option value="All">All Statuses</option>
              {statusOptions.length > 0 ? (
                statusOptions.map((st) => (
                  <option key={st.value} value={st.value}>
                    {st.label}
                  </option>
                ))
              ) : (
                <>
                  <option value={STATUS_UNAVAILABLE_FILTER}>Status unavailable</option>
                </>
              )}
            </select>
          </div>

          {/* Date Range Inputs */}
          <label className="bo-unified-date-box">
            {CalendarIcon && <CalendarIcon size={14} className="bo-date-icon" />}
            <span className="bo-date-prefix">From Date:</span>
            <input
              type="date"
              value={fromDate}
              max={toDate || undefined}
              onChange={(e) => setFromDate(e.target.value)}
              className="bo-date-input"
              aria-label="From Date"
            />
          </label>

          <label className="bo-unified-date-box">
            {CalendarIcon && <CalendarIcon size={14} className="bo-date-icon" />}
            <span className="bo-date-prefix">To Date:</span>
            <input
              type="date"
              value={toDate}
              min={fromDate || undefined}
              onChange={(e) => setToDate(e.target.value)}
              className="bo-date-input"
              aria-label="To Date"
            />
          </label>

          {(searchTerm || fromDate || toDate || districtFilter !== 'All' || rmFilter !== 'All' || agentFilter !== 'All' || statusFilter !== 'All') && (
            <button
              type="button"
              className="bo-btn-reset-filter"
              onClick={() => {
                setSearchTerm('');
                setFromDate('');
                setToDate('');
                setDistrictFilter('All');
                setRmFilter('All');
                setAgentFilter('All');
                setStatusFilter('All');
                setCurrentPage(1);
              }}
            >
              Reset
            </button>
          )}
        </div>
      </div>

      {/* Applications Table Card */}
      <div className="bo-table-card">
        <div className="bo-table-header">
          <div className="bo-table-title-wrap">
            {FileTextIcon && <FileTextIcon size={18} className="bo-table-icon" />}
            <h3>Customer Loan Applications Queue</h3>
          </div>
          <span className="bo-table-count">
            Total <strong>{filteredCustomers.length}</strong> of {customers.length} Applications
          </span>
        </div>

        {/* Error State Banner */}
        {error && (
          <div className="bo-table-error-container" role="alert">
            <div className="bo-error-flex">
              {AlertTriangleIcon && <AlertTriangleIcon size={24} className="bo-error-icon" />}
              <div className="bo-error-content">
                <h4>Unable to Load Customer Applications</h4>
                <p>{error}</p>
              </div>
            </div>
            <button type="button" className="bo-btn-retry" onClick={refetch}>
              {RefreshCwIcon && <RefreshCwIcon size={13} />}
              <span>Retry</span>
            </button>
          </div>
        )}

        {identityError && (
          <div className="bo-table-error-container" role="alert">
            <div className="bo-error-flex">
              {AlertTriangleIcon && <AlertTriangleIcon size={24} className="bo-error-icon" />}
              <div className="bo-error-content">
                <h4>Application Product Identity Required</h4>
                <p>{identityError}</p>
              </div>
            </div>
            <button type="button" className="bo-btn-retry" onClick={() => setIdentityError('')}>
              Dismiss
            </button>
          </div>
        )}

        {/* Loading State */}
        {loading && (
          <div className="bo-table-loading-container" aria-live="polite">
            <div className="bo-loading-spinner" aria-hidden="true" />
            <p className="bo-loading-text">Loading customer applications from backend...</p>
          </div>
        )}

        {/* Live Applications Table */}
        {!loading && !error && (
          <>
            <div className="bo-table-scroll">
              <table className="bo-table">
                <thead>
                  <tr>
                    <th>S.No</th>
                    <th>Customer Code &amp; Date</th>
                    <th>Customer Name</th>
                    <th>Loan Product</th>
                    <th>Amount</th>
                    <th>Assigned Agent &amp; RM</th>
                    <th>KYC Status</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedCustomers.map((c, index) => {
                    const statusInfo = getStatusInfo(c);
                    const appliedDate = c.appliedDate || (c.createdAt ? String(c.createdAt).slice(0, 10) : '—');
                    const customerName = c.name || c.customerName || c.fullName || '—';
                    const mobile = c.mobile ? `+91 ${c.mobile}` : '—';
                    const loanProductName = c.loanProductName || 'N/A';
                    const amountVal = c.amount || c.expectedLoanAmount || c.loanAmount;
                    const agentName = c.agentName || '—';
                    const rmName = c.rmName || '—';
                    const kycStatus = c.kycStatus || 'Verified';

                    return (
                      <tr key={c.id || c.agentCustomerId}>
                        <td>{(currentPage - 1) * pageSize + index + 1}</td>
                        <td>
                          <div className="bo-app-no-cell">
                            <strong>{c.customerCode || 'N/A'}</strong>
                            <small>{appliedDate}</small>
                          </div>
                        </td>
                        <td>
                          <div className="bo-user-text">
                            <strong>{customerName}</strong>
                            <small>{mobile}</small>
                          </div>
                        </td>
                        <td>
                          <span className="bo-loan-type-tag">{loanProductName}</span>
                        </td>
                        <td>
                          <strong className="bo-amount-highlight">
                            {amountVal ? formatCurrency(amountVal) : '₹0'}
                          </strong>
                        </td>
                        <td>
                          <div className="bo-team-cell">
                            <span><strong>Agent:</strong> {agentName}</span>
                            <small><strong>RM:</strong> {rmName}</small>
                          </div>
                        </td>
                        <td>
                          <span
                            className={`bo-kyc-pill ${
                              kycStatus === 'Verified' ? 'is-verified' : 'is-pending'
                            }`}
                          >
                            {kycStatus}
                          </span>
                        </td>
                        <td>
                          <span className={`bo-cust-status-badge ${statusInfo.className}`}>
                            {statusInfo.label}
                          </span>
                        </td>
                        <td>
                          <div className="bo-actions-cell-wrap">
                            <button
                              type="button"
                              className="bo-verify-btn"
                              onClick={() => handleVerifyNow(c)}
                              aria-label={`Verify application for ${customerName}`}
                            >
                              <span>Verify Now</span>
                              {ArrowRightIcon && <ArrowRightIcon size={13} />}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                  {filteredCustomers.length === 0 && (
                    <tr>
                      <td colSpan={9} className="bo-empty-table-cell">
                        No customer applications found matching your criteria.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination Controls */}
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
