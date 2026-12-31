import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import { createEmiDay, updateEmiDay, getEmiDayById } from '../../../api/masters/emiDayMasterApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import './EmiDay.css';

function defaultDisplayName(dayOfMonth) {
  const day = Number(dayOfMonth);
  if (!Number.isInteger(day) || day < 1 || day > 28) return '';
  if (day % 10 === 1 && day !== 11) return `${day}st`;
  if (day % 10 === 2 && day !== 12) return `${day}nd`;
  if (day % 10 === 3 && day !== 13) return `${day}rd`;
  return `${day}th`;
}

export function EmiDayForm({ isOpen, onClose, onSuccess, initialData }) {
  const [dayOfMonth, setDayOfMonth] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState(null);
  const [displayNameTouched, setDisplayNameTouched] = useState(false);
  const isEdit = Boolean(initialData);
  const { requestUpdate, updateConfirmation } = useMasterUpdateConfirmation();

  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;

    const loadData = async () => {
      if (initialData) {
        setIsLoading(true);
        try {
          if (!initialData.emiDayMasterId) throw new Error('Missing emiDayMasterId on selected record');
          const response = await getEmiDayById(initialData.emiDayMasterId);
          const record = response.value || response.data || response;
          if (isMounted) {
            setDayOfMonth(record.dayOfMonth != null ? String(record.dayOfMonth) : '');
            setDisplayName(record.displayName || '');
            setDisplayNameTouched(true);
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
        setDayOfMonth('');
        setDisplayName('');
        setDisplayNameTouched(false);
        setIsActive(true);
      }
      setError(null);
    };

    loadData();
    return () => { isMounted = false; };
  }, [isOpen, initialData, onClose]);

  const handleDayChange = (value) => {
    setDayOfMonth(value);
    if (error) setError(null);
    if (!displayNameTouched) {
      setDisplayName(defaultDisplayName(value));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const day = Number(String(dayOfMonth).trim());
    const trimmedName = displayName.trim();

    if (!Number.isInteger(day) || day < 1 || day > 28) {
      setError('Day of Month must be an integer between 1 and 28.');
      return;
    }
    if (!trimmedName) {
      setError('Display Name is required');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      if (isEdit) {
        const updateOutcome = await requestUpdate(
          () => updateEmiDay(initialData.emiDayMasterId, {
          emiDayMasterId: initialData.emiDayMasterId,
          dayOfMonth: day,
          displayName: trimmedName,
          modifiedBy: getCurrentUserId(),
          isActive,
        }),
          "Emi Day"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('Updated successfully');
      } else {
        await createEmiDay({
          emiDayMasterId: 0,
          dayOfMonth: day,
          displayName: trimmedName,
          createdBy: getCurrentUserId(),
          isActive,
        });
        toast.success('Created successfully');
      }
      onSuccess();
      onClose();
    } catch (err) {
      console.error('EMI day form submission failed:', err);
      if (err.response?.status === 409) {
        const backendMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : null);
        const errorText = backendMsg || 'Day of month already exists.';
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
    <MasterModal isOpen={isOpen} onClose={onClose} title={isEdit ? 'Edit EMI Day' : 'Add EMI Day'}>
      <form onSubmit={handleSubmit} className="masters-form">
        <div className="form-group">
          <label htmlFor="dayOfMonth" className="form-label">
            Day of Month <span className="text-danger">*</span>
          </label>
          <input
            id="dayOfMonth"
            type="number"
            min={1}
            max={28}
            className={`form-input ${error && /day/i.test(error) ? 'form-input-error' : ''}`}
            value={dayOfMonth}
            onChange={(e) => handleDayChange(e.target.value)}
            placeholder="e.g. 5"
            disabled={isSubmitting}
          />
        </div>

        <div className="form-group">
          <label htmlFor="displayName" className="form-label">
            Display Name <span className="text-danger">*</span>
          </label>
          <input
            id="displayName"
            type="text"
            className={`form-input ${error && /name/i.test(error) ? 'form-input-error' : ''}`}
            value={displayName}
            onChange={(e) => {
              setDisplayName(e.target.value);
              setDisplayNameTouched(true);
              if (error) setError(null);
            }}
            placeholder="e.g. 5th"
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
