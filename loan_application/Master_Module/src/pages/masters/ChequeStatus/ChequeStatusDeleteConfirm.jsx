import { useState } from 'react';
import toast from 'react-hot-toast';
import { MasterModal } from '../../../components/masters/MasterModal/MasterModal';
import { deleteChequeStatus } from '../../../api/masters/chequeStatusMasterApi';
import { getErrorMessage } from '../../../utils/errorHelper';

export function ChequeStatusDeleteConfirm({ isOpen, onClose, onSuccess, record }) {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleDelete = async () => {
    if (!record?.chequeStatusId) return;
    setIsSubmitting(true);
    try {
      const res = await deleteChequeStatus(record.chequeStatusId);
      toast.success(res?.message || 'Deleted successfully');
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Cheque status delete failed:', err);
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
    <MasterModal isOpen={isOpen} onClose={onClose} title="Delete Cheque Status?">
      <div style={{ padding: 'var(--spacing-md) 0' }}>
        <p style={{ marginBottom: 'var(--spacing-md)' }}>
          Are you sure you want to delete <br />
          <strong>&quot;{record.chequeStatusName}&quot;</strong>?
        </p>
        <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}>
          This action cannot be undone.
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
