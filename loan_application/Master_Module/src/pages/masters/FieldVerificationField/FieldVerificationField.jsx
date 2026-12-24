import { useEffect, useMemo, useState } from 'react';
import { ListChecks, RefreshCw } from 'lucide-react';
import { MasterTable } from '../../../components/masters/MasterTable/MasterTable';
import { MasterSearch } from '../../../components/masters/MasterSearch/MasterSearch';
import { MasterFilter } from '../../../components/masters/MasterFilter/MasterFilter';
import { MasterPagination } from '../../../components/masters/MasterPagination/MasterPagination';
import { MasterStatusBadge } from '../../../components/masters/MasterStatusBadge/MasterStatusBadge';
import { getFieldVerificationTypes } from '../../../api/masters/fieldVerificationTypeApi';
import { getFieldVerificationFields } from '../../../api/masters/fieldVerificationFieldApi';
import { FieldVerificationFieldForm } from './FieldVerificationFieldForm';
import { FieldVerificationFieldDeleteConfirm } from './FieldVerificationFieldDeleteConfirm';
import '../FieldVerificationType/FieldVerificationType.css';

const STATUS_FILTER_OPTIONS = [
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

function formatOptionsPreview(optionsJson) {
  if (!optionsJson) return '—';
  try {
    const parsed = JSON.parse(optionsJson);
    if (Array.isArray(parsed)) return parsed.join(', ');
  } catch {
    // fallback to raw
  }
  return String(optionsJson);
}

export function FieldVerificationField() {
  const [data, setData] = useState([]);
  const [fiTypes, setFiTypes] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState('All');
  const [filterTypeId, setFilterTypeId] = useState('All');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);
  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deletingRecord, setDeletingRecord] = useState(null);

  const fetchAll = async () => {
    setIsLoading(true);
    setIsError(false);
    try {
      const [typesRes, fieldsRes] = await Promise.all([
        getFieldVerificationTypes(),
        getFieldVerificationFields({ includeInactive: true }),
      ]);
      setFiTypes(recordsFromResponse(typesRes));
      setData(recordsFromResponse(fieldsRes));
    } catch (error) {
      console.error('Failed to fetch FI questions:', error);
      setIsError(true);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchAll();
  }, []);

  const fiTypeMap = useMemo(() => {
    const map = {};
    fiTypes.forEach((t) => {
      map[t.fieldVerificationTypeId] = `${t.fieldVerificationTypeCode} - ${t.fieldVerificationTypeName}`;
    });
    return map;
  }, [fiTypes]);

  const typeFilterOptions = useMemo(() => [
    { value: 'All', label: 'All FI Types' },
    ...fiTypes.map((t) => ({
      value: String(t.fieldVerificationTypeId),
      label: `${t.fieldVerificationTypeCode} - ${t.fieldVerificationTypeName}`,
    })),
  ], [fiTypes]);

  const columns = useMemo(() => [
    {
      key: '__serialNumber',
      label: 'S.No',
    },
    {
      key: 'fieldVerificationTypeId',
      label: 'FI Type',
      render: (row) => fiTypeMap[row.fieldVerificationTypeId] || `#${row.fieldVerificationTypeId}`,
    },
    {
      key: 'fieldCode',
      label: 'Field Code',
      render: (row) => <span className="text-code-green">{row.fieldCode}</span>,
    },
    {
      key: 'fieldLabel',
      label: 'Question Label',
    },
    {
      key: 'inputType',
      label: 'Input Type',
    },
    {
      key: 'optionsJson',
      label: 'Options',
      render: (row) => (row.inputType === 'RADIO' ? formatOptionsPreview(row.optionsJson) : '—'),
    },
    {
      key: 'isActive',
      label: 'Status',
      render: (row) => <MasterStatusBadge status={row.isActive} />,
    },
  ], [fiTypeMap]);

  const filteredData = useMemo(() => {
    const lowerSearch = searchTerm.trim().toLowerCase();
    return data.filter((item) => {
      const matchesSearch = !lowerSearch
        || String(item.fieldCode || '').toLowerCase().includes(lowerSearch)
        || String(item.fieldLabel || '').toLowerCase().includes(lowerSearch)
        || String(item.inputType || '').toLowerCase().includes(lowerSearch);
      const matchesStatus = filterStatus === 'All'
        || item.isActive === (filterStatus === 'Active');
      const matchesType = filterTypeId === 'All'
        || String(item.fieldVerificationTypeId) === filterTypeId;
      return matchesSearch && matchesStatus && matchesType;
    });
  }, [data, searchTerm, filterStatus, filterTypeId]);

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
  }, [searchTerm, filterStatus, filterTypeId]);

  return (
    <div className="masters-page">
      <header className="masters-page-header">
        <div className="masters-page-header-icon">
          <ListChecks size={24} />
        </div>
        <div>
          <h1 className="masters-page-title">FI Question Master</h1>
        </div>
      </header>

      <div className="masters-page-toolbar">
        <div className="masters-page-search-area">
          <MasterSearch
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Search by Field Code or Question Label..."
          />
        </div>
        <div className="masters-page-actions-area">
          <MasterFilter
            value={filterTypeId}
            onChange={setFilterTypeId}
            options={typeFilterOptions}
          />
          <MasterFilter
            value={filterStatus}
            onChange={setFilterStatus}
            options={STATUS_FILTER_OPTIONS}
          />
          <button
            type="button"
            className="masters-btn-secondary icon-btn"
            onClick={fetchAll}
            title="Refresh records"
            disabled={isLoading}
          >
            <RefreshCw size={18} className={isLoading ? 'master-spin' : ''} />
          </button>
          <button
            type="button"
            className="masters-btn-primary"
            onClick={() => {
              setEditingRecord(null);
              setIsFormOpen(true);
            }}
          >
            <ListChecks size={18} />
            <span>Add FI Question</span>
          </button>
        </div>
      </div>

      <div className="masters-page-content">
        <MasterTable
          columns={columns}
          data={paginatedData}
          isLoading={isLoading}
          isError={isError}
          onEdit={(row) => {
            setEditingRecord(row);
            setIsFormOpen(true);
          }}
          onDelete={(row) => {
            setDeletingRecord(row);
            setIsDeleteOpen(true);
          }}
        />

        {!isLoading && !isError && filteredData.length > 0 && (
          <MasterPagination
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={setCurrentPage}
            totalItems={filteredData.length}
            pageSize={pageSize}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
          />
        )}
      </div>

      <FieldVerificationFieldForm
        isOpen={isFormOpen}
        onClose={() => setIsFormOpen(false)}
        onSuccess={fetchAll}
        initialData={editingRecord}
        fiTypes={fiTypes}
      />

      <FieldVerificationFieldDeleteConfirm
        isOpen={isDeleteOpen}
        onClose={() => setIsDeleteOpen(false)}
        onSuccess={fetchAll}
        record={deletingRecord}
      />
    </div>
  );
}
