import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import {
  createChargeCalculatedOn,
  updateChargeCalculatedOn,
  getChargeCalculatedOnById,
} from '../../../api/masters/chargeCalculatedOnMasterApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import './ChargeCalculatedOn.css';

export function ChargeCalculatedOnForm({ isOpen, onClose, onSuccess, initialData }) {
  const [chargeCalculatedOnName, setChargeCalculatedOnName] = useState('');
  const [chargeCalculatedOnCode, setChargeCalculatedOnCode] = useState('');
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
          if (!initialData.chargeCalculatedOnId) {
            throw new Error('Missing chargeCalculatedOnId on selected record');
          }
          const response = await getChargeCalculatedOnById(initialData.chargeCalculatedOnId);
          const record = response.value || response.data || response;
          if (isMounted) {
            setChargeCalculatedOnName(record.chargeCalculatedOnName || '');
            setChargeCalculatedOnCode(record.chargeCalculatedOnCode || '');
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
        setChargeCalculatedOnName('');
        setChargeCalculatedOnCode('');
        setIsActive(true);
      }
      setError(null);
    };

    loadData();
    return () => { isMounted = false; };
  }, [isOpen, initialData, onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = chargeCalculatedOnName.trim();
    const trimmedCode = chargeCalculatedOnCode.trim();
    if (!trimmedName) {
      setError('Charge Calculated On Name is required');
      return;
    }
    if (!trimmedCode) {
      setError('Charge Calculated On Code is required');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      if (isEdit) {
        const updateOutcome = await requestUpdate(
          () => updateChargeCalculatedOn(initialData.chargeCalculatedOnId, {
          chargeCalculatedOnId: initialData.chargeCalculatedOnId,
          chargeCalculatedOnName: trimmedName,
          chargeCalculatedOnCode: trimmedCode,
          modifiedBy: getCurrentUserId(),
          isActive,
        }),
          "Charge Calculated On"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('Updated successfully');
      } else {
        await createChargeCalculatedOn({
          chargeCalculatedOnName: trimmedName,
          chargeCalculatedOnCode: trimmedCode,
          createdBy: getCurrentUserId(),
          isActive,
        });
        toast.success('Created successfully');
      }
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Charge calculated on form submission failed:', err);
      if (err.response?.status === 409) {
        const backendMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : null);
        const errorText = backendMsg || 'Charge calculated on code or name already exists.';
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
    <MasterModal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? 'Edit Charge Calculated On' : 'Add Charge Calculated On'}
    >
      <form onSubmit={handleSubmit} className="masters-form">
        <div className="form-group">
          <label htmlFor="chargeCalculatedOnName" className="form-label">
            Name <span className="text-danger">*</span>
          </label>
          <input
            id="chargeCalculatedOnName"
            type="text"
            className={`form-input ${error && /name/i.test(error) ? 'form-input-error' : ''}`}
            value={chargeCalculatedOnName}
            onChange={(e) => { setChargeCalculatedOnName(e.target.value); if (error) setError(null); }}
            placeholder="e.g. Overdue Principal"
            disabled={isSubmitting}
          />
        </div>

        <div className="form-group">
          <label htmlFor="chargeCalculatedOnCode" className="form-label">
            Code <span className="text-danger">*</span>
          </label>
          <input
            id="chargeCalculatedOnCode"
            type="text"
            className={`form-input ${error && /code/i.test(error) ? 'form-input-error' : ''}`}
            value={chargeCalculatedOnCode}
            onChange={(e) => { setChargeCalculatedOnCode(e.target.value); if (error) setError(null); }}
            placeholder="e.g. OVERDUE_PRINCIPAL"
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
