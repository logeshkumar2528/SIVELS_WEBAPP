import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import { createChequeStatus, updateChequeStatus, getChequeStatusById } from '../../../api/masters/chequeStatusMasterApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import './ChequeStatus.css';

export function ChequeStatusForm({ isOpen, onClose, onSuccess, initialData }) {
  const [chequeStatusName, setChequeStatusName] = useState('');
  const [chequeStatusCode, setChequeStatusCode] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const isEdit = Boolean(initialData);
  const { requestUpdate, updateConfirmation } = useMasterUpdateConfirmation();

  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;

    const loadData = async () => {
      if (initialData) {
        setIsLoading(true);
        try {
          if (!initialData.chequeStatusId) throw new Error('Missing chequeStatusId on selected record');
          const response = await getChequeStatusById(initialData.chequeStatusId);
          const record = response.value || response.data || response;
          if (isMounted) {
            setChequeStatusName(record.chequeStatusName || '');
            setChequeStatusCode(record.chequeStatusCode || '');
            const activeVal = record.isActive;
            setIsActive(activeVal === true || activeVal === 1 || activeVal === '1');
          }
        } catch (err) {
          if (isMounted) {
            toast.error(getErrorMessage(err, 'Failed to load latest record data.'));
            onClose();
          }
        } finally {
          if (isMounted) setIsLoading(false);
        }
      } else {
        setChequeStatusName('');
        setChequeStatusCode('');
        setIsActive(true);
      }
      setError(null);
    };

    loadData();
    return () => { isMounted = false; };
  }, [isOpen, initialData, onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = chequeStatusName.trim();
    const trimmedCode = chequeStatusCode.trim();
    if (!trimmedName) {
      setError('Cheque Status Name is required');
      return;
    }
    if (!trimmedCode) {
      setError('Cheque Status Code is required');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      if (isEdit) {
        const updateOutcome = await requestUpdate(
          () => updateChequeStatus(initialData.chequeStatusId, {
          chequeStatusId: initialData.chequeStatusId,
          chequeStatusName: trimmedName,
          chequeStatusCode: trimmedCode,
          modifiedBy: getCurrentUserId(),
          isActive,
        }),
          "Cheque Status"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('Updated successfully');
      } else {
        await createChequeStatus({
          chequeStatusName: trimmedName,
          chequeStatusCode: trimmedCode,
          createdBy: getCurrentUserId(),
          isActive,
        });
        toast.success('Created successfully');
      }
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Cheque status form submission failed:', err);
      if (err.response?.status === 409) {
        const backendMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : null);
        const errorText = backendMsg || 'Cheque status code or name already exists.';
        setError(errorText);
        toast.error(errorText);
      } else if (err.response?.status === 403) {
        const msg = getErrorMessage(err, 'Access denied.');
        setError(msg);
        toast.error(msg);
      } else if (err.response?.status === 400) {
        const msg = getErrorMessage(err, 'Validation failed. Please check your input.');
        setError(msg);
        toast.error(msg);
      } else {
        toast.error(getErrorMessage(err, 'Request failed'));
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  if (isLoading) {
    return (
      <MasterModal isOpen={isOpen} onClose={onClose} title="Loading...">
        <div style={{ padding: 'var(--spacing-xl)', textAlign: 'center' }}>Loading record...</div>
      </MasterModal>
    );
  }

  return (
    <MasterModal isOpen={isOpen} onClose={onClose} title={isEdit ? 'Edit Cheque Status' : 'Add Cheque Status'}>
      <form onSubmit={handleSubmit} className="masters-form">
        <div className="form-group">
          <label htmlFor="chequeStatusName" className="form-label">
            Cheque Status Name <span className="text-danger">*</span>
          </label>
          <input
            id="chequeStatusName"
            type="text"
            className={`form-input ${error && /name/i.test(error) ? 'form-input-error' : ''}`}
            value={chequeStatusName}
            onChange={(e) => { setChequeStatusName(e.target.value); if (error) setError(null); }}
            placeholder="e.g. Received"
            disabled={isSubmitting}
          />
        </div>

        <div className="form-group">
          <label htmlFor="chequeStatusCode" className="form-label">
            Cheque Status Code <span className="text-danger">*</span>
          </label>
          <input
            id="chequeStatusCode"
            type="text"
            className={`form-input ${error && /code/i.test(error) ? 'form-input-error' : ''}`}
            value={chequeStatusCode}
            onChange={(e) => { setChequeStatusCode(e.target.value); if (error) setError(null); }}
            placeholder="e.g. RECEIVED"
            disabled={isSubmitting}
          />
        </div>

        {error && <span className="form-error-msg">{error}</span>}

        <MasterStatusCheckbox isActive={isActive} onChange={setIsActive} disabled={isSubmitting} />

        <div className="form-actions">
          <button type="button" className="masters-btn-secondary" onClick={onClose} disabled={isSubmitting}>Cancel</button>
          <button type="submit" className="masters-btn-primary" disabled={isSubmitting}>
            {isSubmitting ? (isEdit ? 'Updating...' : 'Saving...') : (isEdit ? 'Update' : 'Save')}
          </button>
        </div>
      {updateConfirmation}
      </form>
    </MasterModal>
  );
}
