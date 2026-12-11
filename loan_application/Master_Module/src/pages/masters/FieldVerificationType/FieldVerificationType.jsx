import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { MasterTable } from '../../../components/masters/MasterTable/MasterTable';
import { MasterSearch } from '../../../components/masters/MasterSearch/MasterSearch';
import { MasterFilter } from '../../../components/masters/MasterFilter/MasterFilter';
import { MasterPagination } from '../../../components/masters/MasterPagination/MasterPagination';
import { MasterStatusBadge } from '../../../components/masters/MasterStatusBadge/MasterStatusBadge';
import { getFieldVerificationTypes } from '../../../api/masters/fieldVerificationTypeApi';
import { FieldVerificationTypeForm } from './FieldVerificationTypeForm';
import { FieldVerificationTypeDeleteConfirm } from './FieldVerificationTypeDeleteConfirm';
import './FieldVerificationType.css';

const COLUMNS = [
  {
    key: '__serialNumber',
    label: 'S.No',
    className: 'field-verification-type-serial',
  },
  {
    key: 'fieldVerificationTypeCode',
    label: 'Field Verification Type Code',
    render: (row) => <span className="text-code-green">{row.fieldVerificationTypeCode}</span>,
  },
  {
    key: 'fieldVerificationTypeName',
    label: 'Field Verification Type Name',
  },
  {
    key: 'isActive',
    label: 'Status',
    render: (row) => <MasterStatusBadge status={row.isActive} />,
  },
];

const FILTER_OPTIONS = [
  { value: 'All', label: 'All Status' },
  { value: 'Active', label: 'Active' },
  { value: 'Inactive', label: 'Inactive' },
];

function recordsFromResponse(response) {
  const records = Array.isArray(response)
    ? response
    : response?.data || response?.value || response?.result || [];
  return Array.isArray(records) ? records : [];
}

export function FieldVerificationType() {
  const [data, setData] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('All');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deletingRecord, setDeletingRecord] = useState(null);

  const fetchFieldVerificationTypes = async () => {
    setIsLoading(true);
    setIsError(false);
    try {
      const response = await getFieldVerificationTypes();
      setData(recordsFromResponse(response));
    } catch (error) {
      console.error('Failed to fetch field verification types:', error);
      setIsError(true);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchFieldVerificationTypes();
  }, []);

  const filteredData = useMemo(() => {
    const lowerSearch = searchTerm.trim().toLowerCase();
    return data.filter((item) => {
      const matchesSearch = !lowerSearch
        || String(item.fieldVerificationTypeName || '').toLowerCase().includes(lowerSearch)
        || String(item.fieldVerificationTypeCode || '').toLowerCase().includes(lowerSearch);
      const matchesStatus = filterStatus === 'All'
        || item.isActive === (filterStatus === 'Active');
      return matchesSearch && matchesStatus;
    });
  }, [data, searchTerm, filterStatus]);

  const totalPages = Math.ceil(filteredData.length / pageSize) || 1;
  const paginatedData = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return filteredData
      .slice(startIndex, startIndex + pageSize)
      .map((record, index) => ({
        ...record,
        __serialNumber: startIndex + index + 1,
      }));
  }, [filteredData, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filterStatus]);

  const handleAdd = () => {
    setEditingRecord(null);
    setIsFormOpen(true);
  };

  const handleEdit = (row) => {
    if (!row?.fieldVerificationTypeId) {
      console.error('Invalid record or missing fieldVerificationTypeId:', row);
      return;
    }
    setEditingRecord(row);
    setIsFormOpen(true);
  };

  const handleDelete = (row) => {
    if (!row?.fieldVerificationTypeId) {
      console.error('Invalid record or missing fieldVerificationTypeId:', row);
      return;
    }
    setDeletingRecord(row);
    setIsDeleteOpen(true);
  };

  return (
    <div className="masters-page field-verification-type-page">
      <header className="masters-page-header">
        <div className="masters-page-header-icon">
          <ShieldCheck size={24} />
        </div>
        <div>
          <h1 className="masters-page-title">Field Verification Types</h1>
        </div>
      </header>

      <div className="masters-page-toolbar">
        <div className="masters-page-search-area">
          <MasterSearch
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Search by Field Verification Type or Code..."
          />
        </div>
        <div className="masters-page-actions-area">
          <MasterFilter
            value={filterStatus}
            onChange={setFilterStatus}
            options={FILTER_OPTIONS}
          />
          <button
            type="button"
            className="masters-btn-secondary icon-btn"
            onClick={fetchFieldVerificationTypes}
            title="Refresh records"
            disabled={isLoading}
          >
            <RefreshCw size={18} className={isLoading ? 'master-spin' : ''} />
          </button>
          <button type="button" className="masters-btn-primary" onClick={handleAdd}>
            <ShieldCheck size={18} />
            <span>Add Field Verification Type</span>
          </button>
        </div>
      </div>

      <div className="masters-page-content">
        <MasterTable
          columns={COLUMNS}
          data={paginatedData}
          isLoading={isLoading}
          isError={isError}
          onEdit={handleEdit}
          onDelete={handleDelete}
        />

        {!isLoading && !isError && filteredData.length > 0 && (
          <MasterPagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={setCurrentPage}
            totalItems={filteredData.length}
            pageSize={pageSize}
            onPageSizeChange={(newSize) => {
              setPageSize(newSize);
              setCurrentPage(1);
            }}
          />
        )}
      </div>

      <FieldVerificationTypeForm
        isOpen={isFormOpen}
        onClose={() => setIsFormOpen(false)}
        onSuccess={fetchFieldVerificationTypes}
        initialData={editingRecord}
      />

      <FieldVerificationTypeDeleteConfirm
        isOpen={isDeleteOpen}
        onClose={() => setIsDeleteOpen(false)}
        onSuccess={fetchFieldVerificationTypes}
        record={deletingRecord}
      />
    </div>
  );
}
