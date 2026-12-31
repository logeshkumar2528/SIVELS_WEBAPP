import { useState, useEffect, useMemo } from 'react';
import { Edit, Trash2, ShieldCheck } from 'lucide-react';
import { MasterTable } from '../../../components/masters/MasterTable/MasterTable';
import { MasterSearch } from '../../../components/masters/MasterSearch/MasterSearch';
import { MasterFilter } from '../../../components/masters/MasterFilter/MasterFilter';
import { MasterPagination } from '../../../components/masters/MasterPagination/MasterPagination';
import { MasterStatusBadge } from '../../../components/masters/MasterStatusBadge/MasterStatusBadge';
import { useMasterEditAccess } from '../../../components/masters/MasterEditAccess';
import { getVerificationSections } from '../../../api/masters/verificationSectionApi';
import { getLoanTypes } from '../../../api/masters/loanTypeApi';
import { VerificationSectionForm } from './VerificationSectionForm';
import { VerificationSectionDeleteConfirm } from './VerificationSectionDeleteConfirm';
import '../Verification/Verification.css';

const FILTER_OPTIONS = [
  { value: 'All', label: 'All' },
  { value: 'Active', label: 'Active' },
  { value: 'Inactive', label: 'Inactive' },
];

export function VerificationSection() {
  const [sections, setSections] = useState([]);
  const [loanTypes, setLoanTypes] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isError, setIsError] = useState(false);

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('All');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(5);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);

  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deletingRecord, setDeletingRecord] = useState(null);
  const canEdit = useMasterEditAccess();

  const fetchData = async () => {
    setIsLoading(true);
    setIsError(false);
    try {
      const [sectionsRes, loanTypesRes] = await Promise.all([
        getVerificationSections(true),
        getLoanTypes().catch(() => []),
      ]);
      const sectionsData = Array.isArray(sectionsRes)
        ? sectionsRes
        : sectionsRes?.value ?? sectionsRes?.data ?? sectionsRes?.result ?? [];
      const loanTypesData = Array.isArray(loanTypesRes)
        ? loanTypesRes
        : loanTypesRes?.value ?? loanTypesRes?.data ?? loanTypesRes?.result ?? [];
      setSections(sectionsData);
      setLoanTypes(loanTypesData);
    } catch (error) {
      console.error('Failed to fetch verification sections:', error);
      setIsError(true);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const loanTypeNameMap = useMemo(() => {
    const map = new Map();
    loanTypes.forEach((lt) => {
      const id = lt.loanTypeId ?? lt.LoanTypeId ?? lt.id;
      const name = lt.loanTypeName ?? lt.LoanTypeName ?? lt.loanTypeCode ?? lt.name ?? `#${id}`;
      if (id !== undefined && id !== null) map.set(Number(id), name);
    });
    return map;
  }, [loanTypes]);

  const filteredSections = useMemo(() => {
    return sections.filter((item) => {
      const q = searchTerm.trim().toLowerCase();
      const matchesSearch =
        !q ||
        String(item.verificationSectionId ?? '').includes(q) ||
        item.sectionCode?.toLowerCase().includes(q) ||
        item.sectionName?.toLowerCase().includes(q) ||
        item.documentTypeCode?.toLowerCase().includes(q) ||
        item.sectionType?.toLowerCase().includes(q);

      const isActive = item.isActive !== false;
      const matchesStatus =
        statusFilter === 'All' ||
        (statusFilter === 'Active' && isActive) ||
        (statusFilter === 'Inactive' && !isActive);

      return matchesSearch && matchesStatus;
    });
  }, [sections, searchTerm, statusFilter]);

  const totalPages = Math.ceil(filteredSections.length / pageSize) || 1;
  const paginatedData = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return filteredSections.slice(startIndex, startIndex + pageSize);
  }, [filteredSections, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, statusFilter]);

  const handleAdd = () => {
    setEditingRecord(null);
    setIsFormOpen(true);
  };

  const handleEdit = (row) => {
    if (!row || !row.verificationSectionId) return;
    setEditingRecord(row);
    setIsFormOpen(true);
  };

  const handleDelete = (row) => {
    if (!row || !row.verificationSectionId) return;
    setDeletingRecord(row);
    setIsDeleteOpen(true);
  };

  const formatLoanTypes = (ids) => {
    if (!Array.isArray(ids) || ids.length === 0) return '—';
    return ids.map((id) => loanTypeNameMap.get(Number(id)) || `#${id}`).join(', ');
  };

  const columns = useMemo(() => {
    const nextColumns = [
      { key: 'verificationSectionId', label: 'ID', className: 'verification-section-id' },
      {
        key: 'sectionCode',
        label: 'Section Code',
        className: 'verification-section-code',
        render: (row) => <span title={row.sectionCode || undefined}>{row.sectionCode || '—'}</span>,
      },
      {
        key: 'sectionName',
        label: 'Section Name',
        className: 'verification-section-name',
        render: (row) => <span title={row.sectionName || undefined}>{row.sectionName || '—'}</span>,
      },
      { key: 'stepNo', label: 'Step', className: 'verification-section-step' },
      { key: 'displayOrder', label: 'Order', className: 'verification-section-order' },
      { key: 'sectionType', label: 'Type', className: 'verification-section-type' },
      {
        key: 'documentTypeCode',
        label: 'Doc Code',
        className: 'verification-section-document-code',
        render: (row) => <span title={row.documentTypeCode || undefined}>{row.documentTypeCode || '—'}</span>,
      },
      {
        key: 'loanTypeIds',
        label: 'Loan Types',
        className: 'verification-section-loan-types',
        render: (row) => {
          const loanTypesText = formatLoanTypes(row.loanTypeIds);
          return <span title={loanTypesText === '—' ? undefined : loanTypesText}>{loanTypesText}</span>;
        },
      },
      {
        key: 'isMandatory',
        label: 'Mandatory',
        className: 'verification-section-mandatory',
        render: (row) => (row.isMandatory ? 'Yes' : 'No'),
      },
      {
        key: 'isActive',
        label: 'Status',
        className: 'verification-section-status',
        render: (row) => <MasterStatusBadge status={row.isActive !== false} />,
      },
    ];

    if (canEdit) {
      nextColumns.push({
        key: 'actions',
        label: 'Actions',
        className: 'verification-section-actions',
        render: (row) => (
          <div className="master-table-actions">
            <button
              type="button"
              className="master-action-btn edit-btn"
              onClick={() => handleEdit(row)}
              title="Edit"
              aria-label="Edit verification section"
            >
              <Edit size={15} />
            </button>
            <button
              type="button"
              className="master-action-btn delete-btn"
              onClick={() => handleDelete(row)}
              title="Delete"
              aria-label="Delete verification section"
            >
              <Trash2 size={15} />
            </button>
          </div>
        ),
      });
    }

    return nextColumns;
  }, [canEdit, loanTypeNameMap]);

  const tableData = useMemo(
    () => paginatedData.map((row) => ({ ...row, id: row.verificationSectionId })),
    [paginatedData],
  );

  return (
    <div className="masters-page verification-sections-page">
      <header className="masters-page-header">
        <div className="masters-page-header-icon">
          <ShieldCheck size={24} />
        </div>
        <div>
          <h1 className="masters-page-title">Verification Sections</h1>
        </div>
      </header>

      <div className="masters-page-toolbar">
        <div className="masters-page-search-area">
          <MasterSearch
            value={searchTerm}
            onChange={setSearchTerm}
            placeholder="Search by ID, Code, Name, Type, or Document Code..."
          />
        </div>
        <div className="masters-page-actions-area">
          <MasterFilter
            options={FILTER_OPTIONS}
            value={statusFilter}
            onChange={setStatusFilter}
          />
          <button
            type="button"
            className="masters-btn-primary"
            onClick={handleAdd}
          >
            + Add Section
          </button>
        </div>
      </div>

      <div className="masters-page-content">
        <MasterTable columns={columns} data={tableData} isLoading={isLoading} isError={isError} />

        {!isLoading && !isError && filteredSections.length > 0 && (
          <MasterPagination
            currentPage={currentPage}
            totalPages={totalPages}
            pageSize={pageSize}
            totalItems={filteredSections.length}
            onPageChange={setCurrentPage}
            onPageSizeChange={(size) => {
              setPageSize(size);
              setCurrentPage(1);
            }}
          />
        )}
      </div>

      <VerificationSectionForm
        isOpen={isFormOpen}
        onClose={() => setIsFormOpen(false)}
        onSuccess={fetchData}
        initialData={editingRecord}
        loanTypes={loanTypes}
      />

      <VerificationSectionDeleteConfirm
        isOpen={isDeleteOpen}
        onClose={() => setIsDeleteOpen(false)}
        onSuccess={fetchData}
        record={deletingRecord}
      />
    </div>
  );
}

export default VerificationSection;
