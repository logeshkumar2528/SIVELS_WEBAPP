import { useState } from 'react';
import toast from 'react-hot-toast';
import { Trash2 } from 'lucide-react';
import { MasterModal } from '../../../components/masters/MasterModal/MasterModal';
import { deleteFieldVerificationField } from '../../../api/masters/fieldVerificationFieldApi';
import { getErrorMessage } from '../../../utils/errorHelper';

export function FieldVerificationFieldDeleteConfirm({ isOpen, onClose, onSuccess, record }) {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleConfirm = async () => {
    if (!record?.fieldVerificationFieldId) return;
    setIsDeleting(true);
    try {
      await deleteFieldVerificationField(record.fieldVerificationFieldId);
      toast.success('FI question deactivated successfully.');
      onSuccess();
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, 'Failed to delete FI question.'));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <MasterModal isOpen={isOpen} onClose={onClose} title="Delete FI Question?" icon={<Trash2 size={24} />}>
      <div style={{ marginBottom: 'var(--spacing-xl)' }}>
        <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}>
          This deactivates the following question:
        </p>
        <p style={{ fontSize: 'var(--font-size-sm)', marginTop: 'var(--spacing-sm)' }}>
          <strong>{record?.fieldCode}</strong> — {record?.fieldLabel}
        </p>
      </div>
      <div>
        <div className="form-actions" style={{ display: 'flex', justifyContent: 'flex-end', gap: 'var(--spacing-sm)' }}>
          <button
            type="button"
            className="masters-btn-secondary"
            onClick={onClose}
            disabled={isDeleting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="masters-btn-danger masters-btn-primary"
            onClick={handleConfirm}
            disabled={isDeleting}
          >
            {isDeleting ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </div>
    </MasterModal>
  );
}
