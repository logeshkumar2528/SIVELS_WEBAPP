import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import { createProperty, updateProperty, getPropertyById } from '../../../api/masters/propertyApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import './Property.css'; // Shared CSS

export function PropertyForm({ isOpen, onClose, onSuccess, initialData }) {
  const [propertyName, setPropertyName] = useState('');
  const [propertyCode, setPropertyCode] = useState('');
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
          if (!initialData.propertyId) {
            throw new Error('Missing propertyId on selected record');
          }
          // Fetch latest record before editing
          const response = await getPropertyById(initialData.propertyId);
          const record = response.value || response.data || response;
          if (isMounted) {
            setPropertyName(record.propertyName || '');
            setPropertyCode(record.propertyCode || '');
            const activeVal = record.isActive;
            setIsActive(activeVal === true || activeVal === 1 || activeVal === '1');
          }
        } catch (err) {
          if (isMounted) {
            const errorMessage = getErrorMessage(err, 'Failed to load latest record data.');
            toast.error(errorMessage);
            onClose();
          }
        } finally {
          if (isMounted) setIsLoading(false);
        }
      } else {
        setPropertyName('');
        setPropertyCode('');
        setIsActive(true);
      }
      setError(null);
    };

    loadData();

    return () => {
      isMounted = false;
    };
  }, [isOpen, initialData, onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();

    const trimmedName = propertyName.trim();
    const trimmedCode = propertyCode.trim();

    if (!trimmedName) {
      setError('Property Name is required');
      return;
    }
    if (!trimmedCode) {
      setError('Property Code is required');
      return;
    }

    setError(null);
    setIsSubmitting(true);

    try {
      if (isEdit) {
        const payload = {
          propertyId: initialData.propertyId,
          propertyName: trimmedName,
          propertyCode: trimmedCode,
          modifiedBy: getCurrentUserId(),
          isActive,
        };
        const updateOutcome = await requestUpdate(
          () => updateProperty(initialData.propertyId, payload),
          "Property"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('Updated successfully');
      } else {
        const payload = {
          propertyName: trimmedName,
          propertyCode: trimmedCode,
          createdBy: getCurrentUserId(),
          isActive,
        };
        await createProperty(payload);
        toast.success('Created successfully');
      }
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Form submission failed:', err);

      if (err.response?.status === 409) {
        const backendMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : null);
        const errorText = backendMsg || 'Property code or property name already exists.';
        setError(errorText);
        toast.error(errorText);
      } else if (err.response?.status === 400 && err.response?.data?.ModelState) {
        setError('Validation failed. Please check your input.');
      } else {
        const errorMessage = getErrorMessage(err, 'Request failed');
        toast.error(errorMessage);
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
      title={isEdit ? 'Edit Property' : 'Add Property'}
    >
      <form onSubmit={handleSubmit} className="masters-form">
        <div className="form-group">
          <label htmlFor="propertyName" className="form-label">
            Property Name <span className="text-danger">*</span>
          </label>
          <input
            id="propertyName"
            type="text"
            className={`form-input ${error && error.includes('Name') ? 'form-input-error' : ''}`}
            value={propertyName}
            onChange={(e) => {
              setPropertyName(e.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. Residential"
            disabled={isSubmitting}
          />
          {error && error.includes('Name') && <span className="form-error-msg">{error}</span>}
        </div>

        <div className="form-group">
          <label htmlFor="propertyCode" className="form-label">
            Property Code <span className="text-danger">*</span>
          </label>
          <input
            id="propertyCode"
            type="text"
            className={`form-input ${error && error.includes('Code') ? 'form-input-error' : ''}`}
            value={propertyCode}
            onChange={(e) => {
              setPropertyCode(e.target.value);
              if (error) setError(null);
            }}
            placeholder="e.g. RESIDENTIAL"
            disabled={isSubmitting}
          />
          {error && error.includes('Code') && <span className="form-error-msg">{error}</span>}
        </div>

        <MasterStatusCheckbox
          isActive={isActive}
          onChange={setIsActive}
          disabled={isSubmitting}
        />

        <div className="form-actions">
          <button
            type="button"
            className="masters-btn-secondary"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="masters-btn-primary"
            disabled={isSubmitting}
          >
            {isSubmitting ? (isEdit ? 'Updating...' : 'Saving...') : (isEdit ? 'Update' : 'Save')}
          </button>
        </div>
      {updateConfirmation}
      </form>
    </MasterModal>
  );
}
