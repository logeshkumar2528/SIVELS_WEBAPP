import { useState } from 'react';
import toast from 'react-hot-toast';
import { MasterModal } from '../../../components/masters/MasterModal/MasterModal';
import { deleteChargeCalculatedOn } from '../../../api/masters/chargeCalculatedOnMasterApi';
import { getErrorMessage } from '../../../utils/errorHelper';

export function ChargeCalculatedOnDeleteConfirm({ isOpen, onClose, onSuccess, record }) {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleDelete = async () => {
    if (!record?.chargeCalculatedOnId) return;
    setIsSubmitting(true);
    try {
      const res = await deleteChargeCalculatedOn(record.chargeCalculatedOnId);
      toast.success(res?.message || 'Deleted successfully');
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Charge calculated on delete failed:', err);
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
    <MasterModal isOpen={isOpen} onClose={onClose} title="Delete Charge Calculated On?">
      <div style={{ padding: 'var(--spacing-md) 0' }}>
        <p style={{ marginBottom: 'var(--spacing-md)' }}>
          Are you sure you want to delete <br />
          <strong>&quot;{record.chargeCalculatedOnName}&quot;</strong>?
        </p>
        <p style={{ color: 'var(--color-text-secondary)', fontSize: 'var(--font-size-sm)' }}>
          This will soft-delete the record (set inactive).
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
