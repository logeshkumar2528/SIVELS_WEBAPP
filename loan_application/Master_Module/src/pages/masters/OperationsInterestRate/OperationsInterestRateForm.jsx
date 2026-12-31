import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import {
  createOperationsInterestRate,
  updateOperationsInterestRate,
  getOperationsInterestRateById,
} from '../../../api/masters/operationsInterestRateMasterApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import './OperationsInterestRate.css';

export function OperationsInterestRateForm({ isOpen, onClose, onSuccess, initialData }) {
  const [interestRateName, setInterestRateName] = useState('');
  const [interestRateCode, setInterestRateCode] = useState('');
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
          if (!initialData.operationsInterestRateId) {
            throw new Error('Missing operationsInterestRateId on selected record');
          }
          const response = await getOperationsInterestRateById(initialData.operationsInterestRateId);
          const record = response.value || response.data || response;
          if (isMounted) {
            setInterestRateName(record.interestRateName || '');
            setInterestRateCode(record.interestRateCode || '');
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
        setInterestRateName('');
        setInterestRateCode('');
        setIsActive(true);
      }
      setError(null);
    };

    loadData();
    return () => { isMounted = false; };
  }, [isOpen, initialData, onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = interestRateName.trim();
    const trimmedCode = interestRateCode.trim();
    if (!trimmedName) {
      setError('Interest Rate Name is required');
      return;
    }
    if (!trimmedCode) {
      setError('Interest Rate Code is required');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      if (isEdit) {
        const updateOutcome = await requestUpdate(
          () => updateOperationsInterestRate(initialData.operationsInterestRateId, {
          operationsInterestRateId: initialData.operationsInterestRateId,
          interestRateName: trimmedName,
          interestRateCode: trimmedCode,
          modifiedBy: getCurrentUserId(),
          isActive,
        }),
          "Operations Interest Rate"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('Updated successfully');
      } else {
        await createOperationsInterestRate({
          interestRateName: trimmedName,
          interestRateCode: trimmedCode,
          createdBy: getCurrentUserId(),
          isActive,
        });
        toast.success('Created successfully');
      }
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Ops interest rate form submission failed:', err);
      if (err.response?.status === 409) {
        const backendMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : null);
        const errorText = backendMsg || 'Interest rate code or name already exists.';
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
    <MasterModal isOpen={isOpen} onClose={onClose} title={isEdit ? 'Edit Ops Interest Rate' : 'Add Ops Interest Rate'}>
      <form onSubmit={handleSubmit} className="masters-form">
        <div className="form-group">
          <label htmlFor="interestRateName" className="form-label">
            Interest Rate Name <span className="text-danger">*</span>
          </label>
          <input
            id="interestRateName"
            type="text"
            className={`form-input ${error && /name/i.test(error) ? 'form-input-error' : ''}`}
            value={interestRateName}
            onChange={(e) => { setInterestRateName(e.target.value); if (error) setError(null); }}
            placeholder="e.g. Standard Rate"
            disabled={isSubmitting}
          />
        </div>

        <div className="form-group">
          <label htmlFor="interestRateCode" className="form-label">
            Interest Rate Code <span className="text-danger">*</span>
          </label>
          <input
            id="interestRateCode"
            type="text"
            className={`form-input ${error && /code/i.test(error) ? 'form-input-error' : ''}`}
            value={interestRateCode}
            onChange={(e) => { setInterestRateCode(e.target.value); if (error) setError(null); }}
            placeholder="e.g. ROI_STD"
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
