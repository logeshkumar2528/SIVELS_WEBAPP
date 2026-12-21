import { useState } from 'react';
import { MasterModal } from '../../../components/masters/MasterModal/MasterModal';
import { deleteVerificationSection } from '../../../api/masters/verificationSectionApi';

export function VerificationSectionDeleteConfirm({ isOpen, onClose, onSuccess, record }) {
  const [isDeleting, setIsDeleting] = useState(false);
  const [error, setError] = useState(null);

  const handleConfirm = async () => {
    if (!record?.verificationSectionId) return;
    setIsDeleting(true);
    setError(null);
    try {
      await deleteVerificationSection(record.verificationSectionId);
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Failed to delete verification section:', err);
      setError(err?.response?.data?.message || 'Failed to deactivate verification section.');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <MasterModal isOpen={isOpen} onClose={onClose} title="Deactivate Verification Section">
      <div style={{ padding: '8px 0' }}>
        {error && (
          <div className="form-error-msg" role="alert" style={{ marginBottom: '12px' }}>
            {error}
          </div>
        )}
        <p>
          Are you sure you want to deactivate{' '}
          <strong>&quot;{record?.sectionName}&quot;</strong> (ID: {record?.verificationSectionId})?
        </p>
        <div className="master-modal-footer" style={{ marginTop: '20px' }}>
          <button
            type="button"
            className="master-btn master-btn-secondary"
            onClick={onClose}
            disabled={isDeleting}
          >
            Cancel
          </button>
          <button
            type="button"
            className="master-btn master-btn-danger"
            onClick={handleConfirm}
            disabled={isDeleting}
          >
            {isDeleting ? 'Deactivating...' : 'Deactivate'}
          </button>
        </div>
      </div>
    </MasterModal>
  );
}
