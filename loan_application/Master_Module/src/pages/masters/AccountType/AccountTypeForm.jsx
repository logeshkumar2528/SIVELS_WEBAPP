import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import { createAccountType, updateAccountType, getAccountTypeById } from '../../../api/masters/accountTypeMasterApi';
import { getCurrentUserId } from '../../../utils/authHelper';
import { getErrorMessage } from '../../../utils/errorHelper';
import { MasterStatusCheckbox } from '../../../components/masters/MasterStatusCheckbox/MasterStatusCheckbox';
import './AccountType.css';

export function AccountTypeForm({ isOpen, onClose, onSuccess, initialData }) {
  const [accountTypeName, setAccountTypeName] = useState('');
  const [accountTypeCode, setAccountTypeCode] = useState('');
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
          if (!initialData.accountTypeId) throw new Error('Missing accountTypeId on selected record');
          const response = await getAccountTypeById(initialData.accountTypeId);
          const record = response.value || response.data || response;
          if (isMounted) {
            setAccountTypeName(record.accountTypeName || '');
            setAccountTypeCode(record.accountTypeCode || '');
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
        setAccountTypeName('');
        setAccountTypeCode('');
        setIsActive(true);
      }
      setError(null);
    };

    loadData();
    return () => { isMounted = false; };
  }, [isOpen, initialData, onClose]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const trimmedName = accountTypeName.trim();
    const trimmedCode = accountTypeCode.trim();
    if (!trimmedName) {
      setError('Account Type Name is required');
      return;
    }
    if (!trimmedCode) {
      setError('Account Type Code is required');
      return;
    }

    setError(null);
    setIsSubmitting(true);
    try {
      if (isEdit) {
        const updateOutcome = await requestUpdate(
          () => updateAccountType(initialData.accountTypeId, {
          accountTypeId: initialData.accountTypeId,
          accountTypeName: trimmedName,
          accountTypeCode: trimmedCode,
          modifiedBy: getCurrentUserId(),
          isActive,
        }),
          "Account Type"
        );
        if (!updateOutcome.confirmed) return;
        toast.success('Updated successfully');
      } else {
        await createAccountType({
          accountTypeName: trimmedName,
          accountTypeCode: trimmedCode,
          createdBy: getCurrentUserId(),
          isActive,
        });
        toast.success('Created successfully');
      }
      onSuccess();
      onClose();
    } catch (err) {
      console.error('Account type form submission failed:', err);
      if (err.response?.status === 409) {
        const backendMsg = err.response?.data?.message || (typeof err.response?.data === 'string' ? err.response.data : null);
        const errorText = backendMsg || 'Account type code or name already exists.';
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
    <MasterModal isOpen={isOpen} onClose={onClose} title={isEdit ? 'Edit Account Type' : 'Add Account Type'}>
      <form onSubmit={handleSubmit} className="masters-form">
        <div className="form-group">
          <label htmlFor="accountTypeName" className="form-label">
            Account Type Name <span className="text-danger">*</span>
          </label>
          <input
            id="accountTypeName"
            type="text"
            className={`form-input ${error && /name/i.test(error) ? 'form-input-error' : ''}`}
            value={accountTypeName}
            onChange={(e) => { setAccountTypeName(e.target.value); if (error) setError(null); }}
            placeholder="e.g. Savings Account"
            disabled={isSubmitting}
          />
        </div>

        <div className="form-group">
          <label htmlFor="accountTypeCode" className="form-label">
            Account Type Code <span className="text-danger">*</span>
          </label>
          <input
            id="accountTypeCode"
            type="text"
            className={`form-input ${error && /code/i.test(error) ? 'form-input-error' : ''}`}
            value={accountTypeCode}
            onChange={(e) => { setAccountTypeCode(e.target.value); if (error) setError(null); }}
            placeholder="e.g. SAVINGS"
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
