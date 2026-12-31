import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import { createChequeType, updateChequeType, getChequeTypeById } from '../../../api/masters/chequeTypeMasterApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import './ChequeType.css';

export function ChequeTypeForm({ isOpen, onClose, onSuccess, initialData }) {
  const [chequeTypeName, setChequeTypeName] = useState('');
  const [chequeTypeCode, setChequeTypeCode] = useState('');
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
          if (!initialData.chequeTypeId) throw new Error('Missing chequeTypeId on selected record');
          const response = await getChequeTypeById(initialData.chequeTypeId);
          const record = response.value || response.data || response;
          if (isMounted) {
            setChequeTypeName(record.chequeTypeName || '');
            setChequeTypeCode(record.chequeTypeCode || '');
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
        setChequeTypeName('');
        setChequeTypeCode('');
        setIsActive(true);
      }
      setError(null);
    };

    loadData();
    return () => { isMounted = false; };
  }, [isOpen, initialData, onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = chequeTypeName.trim();
    const trimmedCode = chequeTypeCode.trim();
    if (!trimmedName) {
      setError('Cheque Type Name is required');
      return;
    }
    if (!trimmedCode) {
      setError('Cheque Type Code is required');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      if (isEdit) {
        const updateOutcome = await requestUpdate(
          () => updateChequeType(initialData.chequeTypeId, {
          chequeTypeId: initialData.chequeTypeId,
          chequeTypeName: trimmedName,
          chequeTypeCode: trimmedCode,
          modifiedBy: getCurrentUserId(),
          isActive,
        }),
          "Cheque Type"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('Updated successfully');
      } else {
        await createChequeType({
          chequeTypeName: trimmedName,
          chequeTypeCode: trimmedCode,
          createdBy: getCurrentUserId(),
          isActive,
        });
        toast.success('Created successfully');
      }
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Cheque type form submission failed:', err);
      if (err.response?.status === 409) {
        const backendMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : null);
        const errorText = backendMsg || 'Cheque type code or name already exists.';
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
    <MasterModal isOpen={isOpen} onClose={onClose} title={isEdit ? 'Edit Cheque Type' : 'Add Cheque Type'}>
      <form onSubmit={handleSubmit} className="masters-form">
        <div className="form-group">
          <label htmlFor="chequeTypeName" className="form-label">
            Cheque Type Name <span className="text-danger">*</span>
          </label>
          <input
            id="chequeTypeName"
            type="text"
            className={`form-input ${error && /name/i.test(error) ? 'form-input-error' : ''}`}
            value={chequeTypeName}
            onChange={(e) => { setChequeTypeName(e.target.value); if (error) setError(null); }}
            placeholder="e.g. Post Dated Cheque"
            disabled={isSubmitting}
          />
        </div>

        <div className="form-group">
          <label htmlFor="chequeTypeCode" className="form-label">
            Cheque Type Code <span className="text-danger">*</span>
          </label>
          <input
            id="chequeTypeCode"
            type="text"
            className={`form-input ${error && /code/i.test(error) ? 'form-input-error' : ''}`}
            value={chequeTypeCode}
            onChange={(e) => { setChequeTypeCode(e.target.value); if (error) setError(null); }}
            placeholder="e.g. PDC"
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
