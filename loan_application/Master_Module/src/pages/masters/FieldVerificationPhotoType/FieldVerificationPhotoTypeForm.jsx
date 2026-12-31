import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Camera, Save } from 'lucide-react';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import {
  createFieldVerificationPhotoType,
  getFieldVerificationPhotoTypeById,
  updateFieldVerificationPhotoType,
} from '../../../api/masters/fieldVerificationPhotoTypeApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';

function responseRecord(response) {
  return response?.data || response?.value || response?.result || response;
}

export function FieldVerificationPhotoTypeForm({ isOpen, onClose, onSuccess, initialData, fiTypes = [] }) {
  const [fieldVerificationTypeId, setFieldVerificationTypeId] = useState('');
  const [photoTypeCode, setPhotoTypeCode] = useState('');
  const [photoTypeName, setPhotoTypeName] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  const isEdit = Boolean(initialData);
  const { requestUpdate, updateConfirmation } = useMasterUpdateConfirmation();

  useEffect(() => {
    if (!isOpen) return undefined;
    let mounted = true;
    const load = async () => {
      setError('');
      if (!initialData) {
        setFieldVerificationTypeId(fiTypes[0]?.fieldVerificationTypeId ? String(fiTypes[0].fieldVerificationTypeId) : '');
        setPhotoTypeCode('');
        setPhotoTypeName('');
        setIsActive(true);
        return;
      }

      setIsLoading(true);
      try {
        const res = await getFieldVerificationPhotoTypeById(initialData.fieldVerificationPhotoTypeId);
        const rec = responseRecord(res);
        if (mounted) {
          setFieldVerificationTypeId(String(rec?.fieldVerificationTypeId ?? ''));
          setPhotoTypeCode(rec?.photoTypeCode || '');
          setPhotoTypeName(rec?.photoTypeName || '');
          setIsActive(rec?.isActive !== false);
        }
      } catch (err) {
        if (mounted) {
          toast.error(getErrorMessage(err, 'Failed to load FI photo type.'));
          onClose();
        }
      } finally {
        if (mounted) setIsLoading(false);
      }
    };
    load();
    return () => { mounted = false; };
  }, [isOpen, initialData, fiTypes, onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const typeId = Number(fieldVerificationTypeId);
    const code = photoTypeCode.trim().toUpperCase();
    const name = photoTypeName.trim();

    if (!typeId) {
      setError('Please select a Field Verification Type.');
      return;
    }
    if (!code || code.length > 50 || !/^[A-Z0-9_]+$/.test(code)) {
      setError('Photo Type Code must contain only A-Z, 0-9, and _ (max 50 characters).');
      return;
    }
    if (!name || name.length > 200) {
      setError('Photo Type Name is required (max 200 characters).');
      return;
    }

    setIsSubmitting(true);
    try {
      const userId = getCurrentUserId();
      if (isEdit) {
        const updateOutcome = await requestUpdate(
          () => updateFieldVerificationPhotoType(initialData.fieldVerificationPhotoTypeId, {
          fieldVerificationPhotoTypeId: initialData.fieldVerificationPhotoTypeId,
          fieldVerificationTypeId: typeId,
          photoTypeCode: code,
          photoTypeName: name,
          isActive,
          modifiedBy: userId,
        }),
          "Field Verification Photo Type"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('FI photo type updated successfully.');
      } else {
        await createFieldVerificationPhotoType({
          fieldVerificationTypeId: typeId,
          photoTypeCode: code,
          photoTypeName: name,
          isActive,
          createdBy: userId,
        });
        toast.success('FI photo type created successfully.');
      }
      onSuccess();
      onClose();
    } catch (err) {
      const msg = getErrorMessage(err, 'Failed to save FI photo type.');
      setError(msg);
      toast.error(msg);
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
      title={isEdit ? 'Edit FI Photo Type' : 'Add FI Photo Type'}
      icon={<Camera size={24} />}
    >
        <form onSubmit={handleSubmit} className="field-verification-type-form">
          {error && <div className="form-error-msg field-verification-type-form-error" role="alert">{error}</div>}

          <div className="form-group">
            <label className="form-label">
              Field Verification Type <span className="text-danger">*</span>
            </label>
            <select
              className="form-input"
              value={fieldVerificationTypeId}
              onChange={(e) => setFieldVerificationTypeId(e.target.value)}
              disabled={isEdit || isSubmitting}
              required
            >
              <option value="">Select FI Type</option>
              {fiTypes.map((t) => (
                <option key={t.fieldVerificationTypeId} value={t.fieldVerificationTypeId}>
                  {t.fieldVerificationTypeCode} - {t.fieldVerificationTypeName}
                </option>
              ))}
            </select>
            {isEdit && (
              <small style={{ color: '#64748b' }}>
                FI Type cannot be changed after creation.
              </small>
            )}
          </div>

          <div className="form-group">
            <label className="form-label">
              Photo Type Code <span className="text-danger">*</span>
            </label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. RES_FRONT_VIEW"
              maxLength={50}
              value={photoTypeCode}
              onChange={(e) => setPhotoTypeCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))}
              disabled={isSubmitting}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label">
              Photo Type Name <span className="text-danger">*</span>
            </label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. Residence Front View"
              maxLength={200}
              value={photoTypeName}
              onChange={(e) => setPhotoTypeName(e.target.value)}
              disabled={isSubmitting}
              required
            />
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
              <Save size={16} />
              <span>{isSubmitting ? 'Saving...' : isEdit ? 'Update' : 'Create'}</span>
            </button>
          </div>
        {updateConfirmation}
        </form>
    </MasterModal>
  );
}
