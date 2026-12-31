import { useState, useEffect, useMemo } from 'react';
import { RefreshCw, Edit, Trash2, Percent } from 'lucide-react';
import { MasterSearch } from '../../../components/masters/MasterSearch/MasterSearch';
import { MasterFilter } from '../../../components/masters/MasterFilter/MasterFilter';
import { MasterPagination } from '../../../components/masters/MasterPagination/MasterPagination';
import { MasterStatusBadge } from '../../../components/masters/MasterStatusBadge/MasterStatusBadge';
import { getOperationsInterestRates } from '../../../api/masters/operationsInterestRateMasterApi';
import { OperationsInterestRateForm } from './OperationsInterestRateForm';
import { OperationsInterestRateDeleteConfirm } from './OperationsInterestRateDeleteConfirm';
import { formatDateTime } from '../../../utils/dateHelper';
import './OperationsInterestRate.css';

const FILTER_OPTIONS = [
  { value: 'All', label: 'All Status' },
  { value: 'Active', label: 'Active' },
  { value: 'Inactive', label: 'Inactive' },
];

export function OperationsInterestRate() {
  const [records, setRecords] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('All');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deletingRecord, setDeletingRecord] = useState(null);

  const fetchRecords = async () => {
    setIsLoading(true);
    setIsError(false);
    try {
      const response = await getOperationsInterestRates();
      const data = Array.isArray(response)
        ? response
        : response?.value ?? response?.data ?? response?.result ?? [];
      setRecords(data);
    } catch (error) {
      console.error('Failed to fetch operations interest rates:', error);
      setIsError(true);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchRecords();
  }, []);

  const isActiveValue = (value) => value === true || value === 1 || value === '1';

  const filteredRecords = useMemo(() => {
    return records.filter((item) => {
      const matchesSearch =
        !searchTerm
        || item.interestRateCode?.toLowerCase().includes(searchTerm.toLowerCase())
        || item.interestRateName?.toLowerCase().includes(searchTerm.toLowerCase());
      const statusFilterLower = filterStatus.toLowerCase();
      const matchesStatus =
        statusFilterLower === 'all'
          ? true
          : statusFilterLower === 'active'
            ? isActiveValue(item.isActive)
            : !isActiveValue(item.isActive);
      return matchesSearch && matchesStatus;
    });
  }, [records, searchTerm, filterStatus]);

  const totalPages = Math.ceil(filteredRecords.length / pageSize) || 1;
  const paginatedData = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return filteredRecords.slice(startIndex, startIndex + pageSize);
  }, [filteredRecords, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterStatus]);

  const handleAdd = () => {
    setEditingRecord(null);
    setIsFormOpen(true);
  };

  const handleEdit = (row) => {
    if (!row?.operationsInterestRateId) return;
    setEditingRecord(row);
    setIsFormOpen(true);
  };

  const handleDelete = (row) => {
    if (!row?.operationsInterestRateId) return;
    setDeletingRecord(row);
    setIsDeleteOpen(true);
  };

  return (
    <div className="masters-page">
      <header className="masters-page-header">
        <div className="masters-page-header-icon">
          <Percent size={24} />
        </div>
        <div>
          <h1 className="masters-page-title">Ops Interest Rate</h1>
        </div>
      </header>

      <div className="masters-page-toolbar">
        <div className="masters-page-search-area">
          <MasterSearch
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Search by Interest Rate Code or Name..."
          />
        </div>
        <div className="masters-page-actions-area">
          <MasterFilter value={filterStatus} onChange={setFilterStatus} options={FILTER_OPTIONS} />
          <button type="button" className="masters-btn-secondary" onClick={fetchRecords} title="Refresh records" disabled={isLoading}>
            <RefreshCw size={18} className={isLoading ? 'master-spin' : ''} />
          </button>
          <button type="button" className="masters-btn-primary" onClick={handleAdd}>
            <Percent size={18} />
            <span>Add Ops Interest Rate</span>
          </button>
        </div>
      </div>

      <div className="masters-page-content">
        {isLoading ? (
          <div className="master-table-state">
            <div className="master-table-spinner" aria-label="Loading records..." />
          </div>
        ) : isError ? (
          <div className="master-table-state">
            <p className="master-table-error">Failed to load ops interest rate data.</p>
          </div>
        ) : filteredRecords.length === 0 ? (
          <div className="master-table-state">
            <p className="master-table-empty">No ops interest rate records found.</p>
          </div>
        ) : (
          <div className="master-table-container sivels-page sivels-listing-page">
            <table className="master-table">
              <thead>
                <tr>
                  <th className="master-table-th">Interest Rate Code</th>
                  <th className="master-table-th">Interest Rate Name</th>
                  <th className="master-table-th">Created Date</th>
                  <th className="master-table-th">Status</th>
                  <th className="master-table-th master-table-actions-th">Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedData.map((row) => (
                  <tr key={row.operationsInterestRateId} className="master-table-row">
                    <td className="master-table-td">{row.interestRateCode}</td>
                    <td className="master-table-td">{row.interestRateName}</td>
                    <td className="master-table-td">{formatDateTime(row.createdAt)}</td>
                    <td className="master-table-td">
                      <MasterStatusBadge status={row.isActive} />
                    </td>
                    <td className="master-table-td master-table-actions-td">
                      <div className="master-table-actions">
                        <button type="button" className="master-action-btn edit-btn" onClick={() => handleEdit(row)} aria-label="Edit record">
                          <Edit size={16} />
                        </button>
                        <button type="button" className="master-action-btn delete-btn" onClick={() => handleDelete(row)} aria-label="Delete record">
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {!isLoading && !isError && filteredRecords.length > 0 && (
          <MasterPagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={setCurrentPage}
            totalItems={filteredRecords.length}
            pageSize={pageSize}
            onPageSizeChange={(newSize) => { setPageSize(newSize); setCurrentPage(1); }}
          />
        )}
      </div>

      <OperationsInterestRateForm
        isOpen={isFormOpen}
        onClose={() => setIsFormOpen(false)}
        onSuccess={fetchRecords}
        initialData={editingRecord}
      />
      <OperationsInterestRateDeleteConfirm
        isOpen={isDeleteOpen}
        onClose={() => setIsDeleteOpen(false)}
        onSuccess={fetchRecords}
        record={deletingRecord}
      />
    </div>
  );
}
