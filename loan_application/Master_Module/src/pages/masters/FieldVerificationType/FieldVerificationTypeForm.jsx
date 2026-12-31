import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Save, ShieldCheck } from 'lucide-react';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import {
  createFieldVerificationType,
  getFieldVerificationTypeById,
  updateFieldVerificationType,
} from '../../../api/masters/fieldVerificationTypeApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';

function responseRecord(response) {
  return response?.data || response?.value || response?.result || response;
}

function isDuplicateError(error, message) {
  return error?.response?.status === 409 || /duplicate|already exists|unique/i.test(message);
}

export function FieldVerificationTypeForm({ isOpen, onClose, onSuccess, initialData }) {
  const [fieldVerificationTypeCode, setFieldVerificationTypeCode] = useState('');
  const [fieldVerificationTypeName, setFieldVerificationTypeName] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const isEdit = Boolean(initialData);
  const { requestUpdate, updateConfirmation } = useMasterUpdateConfirmation();

  useEffect(() => {
    if (!isOpen) return undefined;

    let isMounted = true;
    const loadData = async () => {
      setError('');
      if (!initialData) {
        setFieldVerificationTypeCode('');
        setFieldVerificationTypeName('');
        setIsActive(true);
        return;
      }

      setIsLoading(true);
      try {
        if (!initialData.fieldVerificationTypeId) {
          throw new Error('Missing fieldVerificationTypeId on selected record');
        }
        const response = await getFieldVerificationTypeById(initialData.fieldVerificationTypeId);
        const record = responseRecord(response);
        if (isMounted) {
          setFieldVerificationTypeCode(record?.fieldVerificationTypeCode || '');
          setFieldVerificationTypeName(record?.fieldVerificationTypeName || '');
          setIsActive(record?.isActive !== false);
        }
      } catch (loadError) {
        if (isMounted) {
          toast.error(getErrorMessage(loadError, 'Failed to load latest record data.'));
          onClose();
        }
      } finally {
        if (isMounted) setIsLoading(false);
      }
    };

    loadData();
    return () => {
      isMounted = false;
    };
  }, [isOpen, initialData, onClose]);

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;

    const trimmedCode = fieldVerificationTypeCode.trim();
    const trimmedName = fieldVerificationTypeName.trim();
    if (!trimmedCode) {
      setError('Field Verification Type Code is required.');
      return;
    }
    if (!trimmedName) {
      setError('Field Verification Type Name is required.');
      return;
    }

    setError('');
    setIsSubmitting(true);
    try {
      const actorId = getCurrentUserId();
      if (isEdit) {
        const payload = {
          fieldVerificationTypeId: initialData.fieldVerificationTypeId,
          fieldVerificationTypeCode: trimmedCode,
          fieldVerificationTypeName: trimmedName,
          isActive,
          ...(actorId !== null ? { modifiedBy: actorId } : {}),
        };
        const updateOutcome = await requestUpdate(
          () => updateFieldVerificationType(initialData.fieldVerificationTypeId, payload),
          "Field Verification Type"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('Field Verification Type updated successfully.');
      } else {
        const payload = {
          fieldVerificationTypeCode: trimmedCode,
          fieldVerificationTypeName: trimmedName,
          isActive,
          ...(actorId !== null ? { createdBy: actorId } : {}),
        };
        await createFieldVerificationType(payload);
        toast.success('Field Verification Type created successfully.');
      }
      await onSuccess();
      onClose();
    } catch (submitError) {
      const backendMessage = getErrorMessage(submitError, '');
      const message = isDuplicateError(submitError, backendMessage)
        ? (backendMessage || 'A Field Verification Type with this code or name already exists.')
        : (backendMessage || 'Request failed. Please try again.');
      setError(message);
      toast.error(message);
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
      title={isEdit ? 'Edit Field Verification Type' : 'Add Field Verification Type'}
      icon={<ShieldCheck size={24} />}
    >
      <form onSubmit={handleSubmit} className="field-verification-type-form">
        {error && <div className="form-error-msg field-verification-type-form-error" role="alert">{error}</div>}

        <div className="form-group">
          <label htmlFor="fieldVerificationTypeCode" className="form-label">
            Field Verification Type Code <span className="text-danger">*</span>
          </label>
          <input
            id="fieldVerificationTypeCode"
            type="text"
            className={`form-input ${error.includes('Code') ? 'form-input-error' : ''}`}
            value={fieldVerificationTypeCode}
            onChange={(event) => {
              setFieldVerificationTypeCode(event.target.value);
              if (error) setError('');
            }}
            disabled={isSubmitting}
          />
        </div>

        <div className="form-group">
          <label htmlFor="fieldVerificationTypeName" className="form-label">
            Field Verification Type Name <span className="text-danger">*</span>
          </label>
          <input
            id="fieldVerificationTypeName"
            type="text"
            className={`form-input ${error.includes('Name') ? 'form-input-error' : ''}`}
            value={fieldVerificationTypeName}
            onChange={(event) => {
              setFieldVerificationTypeName(event.target.value);
              if (error) setError('');
            }}
            disabled={isSubmitting}
          />
        </div>

        <MasterStatusCheckbox isActive={isActive} onChange={setIsActive} disabled={isSubmitting} />

        <div className="form-actions">
          <button type="button" className="masters-btn-secondary" onClick={onClose} disabled={isSubmitting}>
            Cancel
          </button>
          <button type="submit" className="masters-btn-primary" disabled={isSubmitting}>
            <Save size={18} />
            {isSubmitting ? (isEdit ? 'Updating...' : 'Saving...') : (isEdit ? 'Update' : 'Save')}
          </button>
        </div>
      {updateConfirmation}
      </form>
    </MasterModal>
  );
}
