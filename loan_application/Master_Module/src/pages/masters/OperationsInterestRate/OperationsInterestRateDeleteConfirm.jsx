import { useState } from 'react';
import toast from 'react-hot-toast';
import { MasterModal } from '../../../components/masters/MasterModal/MasterModal';
import { deleteOperationsInterestRate } from '../../../api/masters/operationsInterestRateMasterApi';
import { getErrorMessage } from '../../../utils/errorHelper';

export function OperationsInterestRateDeleteConfirm({ isOpen, onClose, onSuccess, record }) {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleDelete = async () => {
    if (!record?.operationsInterestRateId) return;
    setIsSubmitting(true);
    try {
      const res = await deleteOperationsInterestRate(record.operationsInterestRateId);
      toast.success(res?.message || 'Deleted successfully');
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Ops interest rate delete failed:', err);
      if (err.response?.status === 404 && !err.response?.data?.message) {
        toast.error('Record not found.');
      } else if (err.response?.status === 403) {
        toast.error(getErrorMessage(err, 'Access denied.'));
      } else {
        toast.error(getErrorMessage(err, 'Request failed'));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!record) return null;

  return (
    <MasterModal isOpen={isOpen} onClose={onClose} title="Delete Ops Interest Rate?">
      <div style={{ padding: 'var(--spacing-md) 0' }}>
        <p style={{ marginBottom: 'var(--spacing-md)' }}>
          Are you sure you want to delete <br />
          <strong>&quot;{record.interestRateName}&quot;</strong>?
        </p>
        <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}>
          This soft-deletes the record (sets inactive).
        </p>
      </div>
      <div className="form-actions" style={{ marginTop: 'var(--spacing-xl)' }}>
        <button type="button" className="masters-btn-secondary" onClick={onClose} disabled={isSubmitting}>Cancel</button>
        <button
          type="button"
          className="masters-btn-primary"
          style={{ backgroundColor: 'var(--color-danger)', borderColor: 'var(--color-danger)' }}
          onClick={handleDelete}
          disabled={isSubmitting}
        >
          {isSubmitting ? 'Deleting...' : 'Delete'}
        </button>
      </div>
    </MasterModal>
  );
}
