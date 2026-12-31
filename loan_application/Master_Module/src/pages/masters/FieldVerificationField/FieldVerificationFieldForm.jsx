import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { ListChecks, Save } from 'lucide-react';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import {
  createFieldVerificationField,
  getFieldVerificationFieldById,
  updateFieldVerificationField,
} from '../../../api/masters/fieldVerificationFieldApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';

const INPUT_TYPES = [
  { value: 'TEXT', label: 'TEXT (Text Input / Textarea)' },
  { value: 'RADIO', label: 'RADIO (Multiple Choice)' },
  { value: 'YES_NO', label: 'YES_NO (Yes / No)' },
];

function responseRecord(response) {
  return response?.data || response?.value || response?.result || response;
}

function optionsJsonToText(optionsJson) {
  if (!optionsJson) return '';
  try {
    const parsed = JSON.parse(optionsJson);
    if (Array.isArray(parsed)) return parsed.join(', ');
  } catch {
    // fallback
  }
  return String(optionsJson);
}

function textToOptionsJson(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('[')) {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      throw new Error('Options must be a non-empty list of choices.');
    }
    const cleaned = parsed.map((item) => String(item).trim()).filter(Boolean);
    if (cleaned.length === 0) throw new Error('Options must contain at least one choice.');
    return JSON.stringify(cleaned);
  }
  const items = trimmed
    .split(/[\n,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (items.length === 0) throw new Error('Enter at least one option for RADIO input.');
  return JSON.stringify(items);
}

export function FieldVerificationFieldForm({ isOpen, onClose, onSuccess, initialData, fiTypes = [] }) {
  const [fieldVerificationTypeId, setFieldVerificationTypeId] = useState('');
  const [fieldCode, setFieldCode] = useState('');
  const [fieldLabel, setFieldLabel] = useState('');
  const [inputType, setInputType] = useState('TEXT');
  const [optionsText, setOptionsText] = useState('');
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
        setFieldCode('');
        setFieldLabel('');
        setInputType('TEXT');
        setOptionsText('');
        setIsActive(true);
        return;
      }

      setIsLoading(true);
      try {
        const res = await getFieldVerificationFieldById(initialData.fieldVerificationFieldId);
        const rec = responseRecord(res);
        if (mounted) {
          setFieldVerificationTypeId(String(rec?.fieldVerificationTypeId ?? ''));
          setFieldCode(rec?.fieldCode || '');
          setFieldLabel(rec?.fieldLabel || '');
          setInputType(rec?.inputType || 'TEXT');
          setOptionsText(optionsJsonToText(rec?.optionsJson));
          setIsActive(rec?.isActive !== false);
        }
      } catch (err) {
        if (mounted) {
          toast.error(getErrorMessage(err, 'Failed to load FI question.'));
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
    const code = fieldCode.trim().toUpperCase();
    const label = fieldLabel.trim();

    if (!typeId) {
      setError('Please select a Field Verification Type.');
      return;
    }
    if (!code || code.length > 50 || !/^[A-Z0-9_]+$/.test(code)) {
      setError('Field Code must contain only A-Z, 0-9, and _ (max 50 characters).');
      return;
    }
    if (!label || label.length > 200) {
      setError('Question Label is required (max 200 characters).');
      return;
    }

    let optionsJson = null;
    if (inputType === 'RADIO') {
      try {
        optionsJson = textToOptionsJson(optionsText);
      } catch (parseErr) {
        setError(parseErr.message || 'Invalid options format.');
        return;
      }
      if (!optionsJson || optionsJson.length > 500) {
        setError('Options JSON is required for RADIO and must be at most 500 characters.');
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const userId = getCurrentUserId();
      if (isEdit) {
        const updateOutcome = await requestUpdate(
          () => updateFieldVerificationField(initialData.fieldVerificationFieldId, {
          fieldVerificationFieldId: initialData.fieldVerificationFieldId,
          fieldVerificationTypeId: typeId,
          fieldCode: code,
          fieldLabel: label,
          inputType,
          optionsJson,
          isActive,
          modifiedBy: userId,
        }),
          "Field Verification Field"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('FI question updated successfully.');
      } else {
        await createFieldVerificationField({
          fieldVerificationTypeId: typeId,
          fieldCode: code,
          fieldLabel: label,
          inputType,
          optionsJson,
          isActive,
          createdBy: userId,
        });
        toast.success('FI question created successfully.');
      }
      onSuccess();
      onClose();
    } catch (err) {
      const msg = getErrorMessage(err, 'Failed to save FI question.');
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
      title={isEdit ? 'Edit FI Question' : 'Add FI Question'}
      icon={<ListChecks size={24} />}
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
              Field Code <span className="text-danger">*</span>
            </label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. RESIDENCE_OWNERSHIP"
              maxLength={50}
              value={fieldCode}
              onChange={(e) => setFieldCode(e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, ''))}
              disabled={isSubmitting}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label">
              Question Label <span className="text-danger">*</span>
            </label>
            <input
              type="text"
              className="form-input"
              placeholder="e.g. Ownership Status"
              maxLength={200}
              value={fieldLabel}
              onChange={(e) => setFieldLabel(e.target.value)}
              disabled={isSubmitting}
              required
            />
          </div>

          <div className="form-group">
            <label className="form-label">
              Input Type <span className="text-danger">*</span>
            </label>
            <select
              className="form-input"
              value={inputType}
              onChange={(e) => setInputType(e.target.value)}
              disabled={isSubmitting}
              required
            >
              {INPUT_TYPES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {inputType === 'RADIO' && (
            <div className="form-group">
              <label className="form-label">
                Options (comma-separated) <span className="text-danger">*</span>
              </label>
              <input
                type="text"
                className="form-input"
                placeholder="e.g. Own, Rented, Shared"
                value={optionsText}
                onChange={(e) => setOptionsText(e.target.value)}
                disabled={isSubmitting}
                required
              />
              <small style={{ color: '#64748b' }}>
                Saved as a JSON array (max 500 characters).
              </small>
            </div>
          )}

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
