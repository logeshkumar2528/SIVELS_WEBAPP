import { useState } from 'react';
import toast from 'react-hot-toast';
import { Trash2 } from 'lucide-react';
import { MasterModal } from '../../../components/masters/MasterModal/MasterModal';
import { deleteFieldVerificationPhotoType } from '../../../api/masters/fieldVerificationPhotoTypeApi';
import { getErrorMessage } from '../../../utils/errorHelper';

export function FieldVerificationPhotoTypeDeleteConfirm({ isOpen, onClose, onSuccess, record }) {
  const [isDeleting, setIsDeleting] = useState(false);

  const handleConfirm = async () => {
    if (!record?.fieldVerificationPhotoTypeId) return;
    setIsDeleting(true);
    try {
      await deleteFieldVerificationPhotoType(record.fieldVerificationPhotoTypeId);
      toast.success('FI photo type deactivated successfully.');
      onSuccess();
      onClose();
    } catch (error) {
      toast.error(getErrorMessage(error, 'Failed to delete FI photo type.'));
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <MasterModal isOpen={isOpen} onClose={onClose} title="Delete FI Photo Type?" icon={<Trash2 size={24} />}>
      <div style={{ marginBottom: 'var(--spacing-xl)' }}>
        <p style={{ fontSize: 'var(--font-size-sm)', color: 'var(--color-text-secondary)' }}>
          This deactivates the following photo slot:
        </p>
        <p style={{ fontSize: 'var(--font-size-sm)', marginTop: 'var(--spacing-sm)' }}>
          <strong>{record?.photoTypeCode}</strong> — {record?.photoTypeName}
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
