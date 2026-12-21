import { useState, useEffect, useMemo } from 'react';
import { RefreshCw, Edit, Trash2, ShieldCheck } from 'lucide-react';
import { MasterSearch } from '../../../components/masters/MasterSearch/MasterSearch';
import { MasterFilter } from '../../../components/masters/MasterFilter/MasterFilter';
import { MasterPagination } from '../../../components/masters/MasterPagination/MasterPagination';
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
  const [pageSize, setPageSize] = useState(15);

  const [isFormOpen, setIsFormOpen] = useState(false);
  const [editingRecord, setEditingRecord] = useState(null);

  const [isDeleteOpen, setIsDeleteOpen] = useState(false);
  const [deletingRecord, setDeletingRecord] = useState(null);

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

  return (
    <div className="masters-page">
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
            className="master-btn master-btn-secondary"
            onClick={fetchData}
            disabled={isLoading}
            title="Refresh"
          >
            <RefreshCw size={16} className={isLoading ? 'spin' : ''} />
            Refresh
          </button>
          <button
            type="button"
            className="master-btn master-btn-primary"
            onClick={handleAdd}
          >
            + Add Section
          </button>
        </div>
      </div>

      <div className="master-table-container">
        {isLoading ? (
          <div className="master-table-state">Loading verification sections...</div>
        ) : isError ? (
          <div className="master-table-state">
            <p className="master-table-error">Failed to load verification section data.</p>
          </div>
        ) : paginatedData.length === 0 ? (
          <div className="master-table-state">
            <p className="master-table-empty">No verification sections found.</p>
          </div>
        ) : (
          <table className="master-table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Section Code</th>
                <th>Section Name</th>
                <th>Step</th>
                <th>Order</th>
                <th>Type</th>
                <th>Doc Code</th>
                <th>Loan Types</th>
                <th>Mandatory</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginatedData.map((row) => (
                <tr key={row.verificationSectionId} className="master-table-row">
                  <td className="master-table-td">{row.verificationSectionId}</td>
                  <td className="master-table-td">{row.sectionCode}</td>
                  <td className="master-table-td">{row.sectionName}</td>
                  <td className="master-table-td">{row.stepNo}</td>
                  <td className="master-table-td">{row.displayOrder}</td>
                  <td className="master-table-td">{row.sectionType}</td>
                  <td className="master-table-td">{row.documentTypeCode || '—'}</td>
                  <td className="master-table-td">{formatLoanTypes(row.loanTypeIds)}</td>
                  <td className="master-table-td">{row.isMandatory ? 'Yes' : 'No'}</td>
                  <td className="master-table-td">
                    <span className={`master-status-badge ${row.isActive !== false ? 'active' : 'inactive'}`}>
                      {row.isActive !== false ? 'Active' : 'Inactive'}
                    </span>
                  </td>
                  <td className="master-table-td">
                    <div className="master-table-actions">
                      <button
                        type="button"
                        className="master-action-btn master-action-edit"
                        onClick={() => handleEdit(row)}
                        title="Edit"
                      >
                        <Edit size={15} />
                      </button>
                      <button
                        type="button"
                        className="master-action-btn master-action-delete"
                        onClick={() => handleDelete(row)}
                        title="Delete"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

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
