import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import { createChargeType, updateChargeType, getChargeTypeById } from '../../../api/masters/chargeTypeMasterApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import './ChargeType.css';

export function ChargeTypeForm({ isOpen, onClose, onSuccess, initialData }) {
  const [chargeTypeName, setChargeTypeName] = useState('');
  const [chargeTypeCode, setChargeTypeCode] = useState('');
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
          if (!initialData.chargeTypeId) throw new Error('Missing chargeTypeId on selected record');
          const response = await getChargeTypeById(initialData.chargeTypeId);
          const record = response.value || response.data || response;
          if (isMounted) {
            setChargeTypeName(record.chargeTypeName || '');
            setChargeTypeCode(record.chargeTypeCode || '');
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
        setChargeTypeName('');
        setChargeTypeCode('');
        setIsActive(true);
      }
      setError(null);
    };

    loadData();
    return () => { isMounted = false; };
  }, [isOpen, initialData, onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = chargeTypeName.trim();
    const trimmedCode = chargeTypeCode.trim();
    if (!trimmedName) {
      setError('Charge Type Name is required');
      return;
    }
    if (!trimmedCode) {
      setError('Charge Type Code is required');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      if (isEdit) {
        const updateOutcome = await requestUpdate(
          () => updateChargeType(initialData.chargeTypeId, {
          chargeTypeId: initialData.chargeTypeId,
          chargeTypeName: trimmedName,
          chargeTypeCode: trimmedCode,
          modifiedBy: getCurrentUserId(),
          isActive,
        }),
          "Charge Type"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('Updated successfully');
      } else {
        await createChargeType({
          chargeTypeName: trimmedName,
          chargeTypeCode: trimmedCode,
          createdBy: getCurrentUserId(),
          isActive,
        });
        toast.success('Created successfully');
      }
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Charge type form submission failed:', err);
      if (err.response?.status === 409) {
        const backendMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : null);
        const errorText = backendMsg || 'Charge type code or name already exists.';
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
    <MasterModal isOpen={isOpen} onClose={onClose} title={isEdit ? 'Edit Charge Type' : 'Add Charge Type'}>
      <form onSubmit={handleSubmit} className="masters-form">
        <div className="form-group">
          <label htmlFor="chargeTypeName" className="form-label">
            Charge Type Name <span className="text-danger">*</span>
          </label>
          <input
            id="chargeTypeName"
            type="text"
            className={`form-input ${error && /name/i.test(error) ? 'form-input-error' : ''}`}
            value={chargeTypeName}
            onChange={(e) => { setChargeTypeName(e.target.value); if (error) setError(null); }}
            placeholder="e.g. Percentage on due days (penalty Accrual)"
            disabled={isSubmitting}
          />
        </div>

        <div className="form-group">
          <label htmlFor="chargeTypeCode" className="form-label">
            Charge Type Code <span className="text-danger">*</span>
          </label>
          <input
            id="chargeTypeCode"
            type="text"
            className={`form-input ${error && /code/i.test(error) ? 'form-input-error' : ''}`}
            value={chargeTypeCode}
            onChange={(e) => { setChargeTypeCode(e.target.value); if (error) setError(null); }}
            placeholder="e.g. PERCENTAGE_ON_DUE_DAYS"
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
