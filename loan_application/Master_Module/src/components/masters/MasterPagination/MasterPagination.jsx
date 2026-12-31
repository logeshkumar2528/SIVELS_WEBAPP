import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import './MasterPagination.css';

export function MasterPagination({ currentPage, totalPages, onPageChange, totalItems, pageSize, onPageSizeChange }) {
  const safeTotalPages = Math.max(1, Number(totalPages) || 1);
  const safeCurrentPage = Math.min(Math.max(1, Number(currentPage) || 1), safeTotalPages);

  useEffect(() => {
    if (currentPage > safeTotalPages) {
      onPageChange(safeTotalPages);
    }
  }, [currentPage, onPageChange, safeTotalPages]);

  const startItem = pageSize ? (safeCurrentPage - 1) * pageSize + 1 : 1;
  const endItem = pageSize ? Math.min(safeCurrentPage * pageSize, totalItems) : totalItems;

  const pageItems = useMemo(() => {
    if (safeTotalPages <= 7) {
      return Array.from({ length: safeTotalPages }, (_, index) => index + 1);
    }

    const items = [1];
    const rangeStart = Math.max(2, safeCurrentPage - 1);
    const rangeEnd = Math.min(safeTotalPages - 1, safeCurrentPage + 1);

    if (rangeStart > 2) items.push('ellipsis-left');
    for (let page = rangeStart; page <= rangeEnd; page += 1) items.push(page);
    if (rangeEnd < safeTotalPages - 1) items.push('ellipsis-right');
    items.push(safeTotalPages);
    return items;
  }, [safeCurrentPage, safeTotalPages]);

  if (totalPages <= 1 && !totalItems && !onPageSizeChange) return null;

  return (
    <div className="master-pagination">
      <div className="master-pagination-left">
        {onPageSizeChange && (
          <div className="master-page-size-selector">
            <span className="master-pagination-text">Show</span>
            <select 
              className="master-page-size-select"
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
            >
              <option value={5}>5</option>
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
            <span className="master-pagination-text">entries</span>
          </div>
        )}
        <div className="master-pagination-text">
          {totalItems > 0 
            ? (onPageSizeChange ? `(Showing ${startItem} to ${endItem} of ${totalItems})` : `Showing ${startItem} to ${endItem} of ${totalItems} entries`)
            : `Page ${safeCurrentPage} of ${safeTotalPages}`}
        </div>
      </div>
      
      <div className="master-pagination-controls">
        <button
          type="button"
          className="master-pagination-btn"
          disabled={safeCurrentPage <= 1}
          onClick={() => onPageChange(Math.max(1, safeCurrentPage - 1))}
          aria-label="Previous page"
        >
          <ChevronLeft size={16} />
        </button>

        {pageItems.map((page) => typeof page === 'string' ? (
          <span key={page} className="master-pagination-ellipsis" aria-hidden="true">…</span>
        ) : (
          <button
            key={page}
            type="button"
            className={`master-pagination-btn${page === safeCurrentPage ? ' active' : ''}`}
            aria-current={page === safeCurrentPage ? 'page' : undefined}
            onClick={() => onPageChange(page)}
          >
            {page}
          </button>
        ))}

        <button
          type="button"
          className="master-pagination-btn"
          disabled={safeCurrentPage >= safeTotalPages}
          onClick={() => onPageChange(Math.min(safeTotalPages, safeCurrentPage + 1))}
          aria-label="Next page"
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}
