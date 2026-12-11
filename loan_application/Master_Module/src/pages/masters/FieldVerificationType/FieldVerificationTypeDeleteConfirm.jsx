import { useState } from 'react';
import toast from 'react-hot-toast';
import { MasterModal } from '../../../components/masters/MasterModal/MasterModal';
import { deleteFieldVerificationType } from '../../../api/masters/fieldVerificationTypeApi';
import { getErrorMessage } from '../../../utils/errorHelper';

export function FieldVerificationTypeDeleteConfirm({ isOpen, onClose, onSuccess, record }) {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleDelete = async () => {
    if (!record?.fieldVerificationTypeId || isSubmitting) return;

    setIsSubmitting(true);
    try {
      await deleteFieldVerificationType(record.fieldVerificationTypeId);
      toast.success('Field Verification Type deleted successfully.');
      await onSuccess();
      onClose();
    } catch (error) {
      const message = getErrorMessage(
        error,
        'The Field Verification Type could not be deleted. It may be referenced by existing records.',
      );
      toast.error(message);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!record) return null;

  return (
    <MasterModal isOpen={isOpen} onClose={onClose} title="Delete Field Verification Type?">
      <div style={{ marginBottom: 'var(--spacing-xl)' }}>
        <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}>
          This permanently deletes the following record:
        </p>
        <p style={{ fontSize: 'var(--font-size-sm)', marginTop: 'var(--spacing-sm)' }}>
          <strong>{record.fieldVerificationTypeCode}</strong> — {record.fieldVerificationTypeName}
        </p>
        <p style={{ fontSize: '0.875rem', color: 'var(--color-danger)', marginTop: 'var(--spacing-sm)' }}>
          This action cannot be undone.
        </p>
      </div>
      <div className="form-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--spacing-sm)' }}>
        <button type="button" className="masters-btn-secondary" onClick={onClose} disabled={isSubmitting}>
          Cancel
        </button>
        <button type="button" className="masters-btn-danger masters-btn-primary" onClick={handleDelete} disabled={isSubmitting}>
          {isSubmitting ? 'Deleting...' : 'Delete Permanently'}
        </button>
      </div>
    </MasterModal>
  );
}
