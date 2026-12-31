import { useState, useEffect } from 'react';
import { MasterModal, useMasterUpdateConfirmation } from '../../../components/masters/MasterModal/MasterModal';
import {
  createVerificationSection,
  updateVerificationSection,
  getVerificationSectionById,
} from '../../../api/masters/verificationSectionApi';

const RESERVED_IDS = new Set([3, 4, 5, 6, 7, 24, 25]);
const SECTION_TYPES = [
  { value: 'DOCUMENT_UPLOAD', label: 'DOCUMENT_UPLOAD (Generic Upload Card)' },
  { value: 'FI_FORM', label: 'FI_FORM (Field Investigation Form)' },
  { value: 'FORM', label: 'FORM (Dedicated Screen)' },
];

export function VerificationSectionForm({
  isOpen,
  onClose,
  onSuccess,
  initialData = null,
  loanTypes = [],
}) {
  const isEdit = Boolean(initialData?.verificationSectionId);
  const { requestUpdate, updateConfirmation } = useMasterUpdateConfirmation();

  const [verificationSectionId, setVerificationSectionId] = useState('');
  const [sectionCode, setSectionCode] = useState('');
  const [sectionName, setSectionName] = useState('');
  const [stepNo, setStepNo] = useState('3');
  const [displayOrder, setDisplayOrder] = useState('1');
  const [sectionType, setSectionType] = useState('DOCUMENT_UPLOAD');
  const [documentTypeCode, setDocumentTypeCode] = useState('');
  const [isMandatory, setIsMandatory] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [loanTypeIds, setLoanTypeIds] = useState([]);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLoadingDetails, setIsLoadingDetails] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    const load = async () => {
      if (!isOpen) return;
      setError(null);
      if (initialData?.verificationSectionId) {
        setIsLoadingDetails(true);
        try {
          const res = await getVerificationSectionById(initialData.verificationSectionId);
          const rec = res?.data ?? res?.value ?? res ?? initialData;
          setVerificationSectionId(String(rec.verificationSectionId ?? initialData.verificationSectionId));
          setSectionCode(rec.sectionCode || '');
          setSectionName(rec.sectionName || '');
          setStepNo(String(rec.stepNo ?? 3));
          setDisplayOrder(String(rec.displayOrder ?? 1));
          setSectionType(rec.sectionType || 'DOCUMENT_UPLOAD');
          setDocumentTypeCode(rec.documentTypeCode || '');
          setIsMandatory(Boolean(rec.isMandatory));
          setIsActive(rec.isActive !== false);
          setLoanTypeIds(Array.isArray(rec.loanTypeIds) ? rec.loanTypeIds.map(Number) : []);
        } catch (err) {
          console.error('Failed to fetch verification section details:', err);
          setError('Failed to load section details.');
        } finally {
          setIsLoadingDetails(false);
        }
      } else {
        setVerificationSectionId('');
        setSectionCode('');
        setSectionName('');
        setStepNo('3');
        setDisplayOrder('1');
        setSectionType('DOCUMENT_UPLOAD');
        setDocumentTypeCode('');
        setIsMandatory(false);
        setIsActive(true);
        setLoanTypeIds([]);
      }
    };
    load();
  }, [isOpen, initialData]);

  const toggleLoanType = (id) => {
    const numId = Number(id);
    setLoanTypeIds((prev) =>
      prev.includes(numId) ? prev.filter((item) => item !== numId) : [...prev, numId]
    );
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError(null);

    const parsedId = Number(verificationSectionId);
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      setError('Verification Section ID must be a positive integer.');
      return;
    }
    if (!isEdit && RESERVED_IDS.has(parsedId)) {
      setError('IDs 3–7, 24, and 25 are reserved and cannot be used.');
      return;
    }
    if (!sectionCode.trim()) {
      setError('Section Code is required.');
      return;
    }
    if (!sectionName.trim()) {
      setError('Section Name is required.');
      return;
    }
    if (sectionType === 'DOCUMENT_UPLOAD' && !documentTypeCode.trim()) {
      setError('Document Type Code is required for DOCUMENT_UPLOAD sections.');
      return;
    }

    setIsSubmitting(true);
    try {
      const payload = {
        verificationSectionId: parsedId,
        sectionCode: sectionCode.trim().toUpperCase(),
        sectionName: sectionName.trim(),
        stepNo: Number(stepNo) || 1,
        displayOrder: Number(displayOrder) || 1,
        sectionType,
        documentTypeCode: documentTypeCode.trim() ? documentTypeCode.trim().toUpperCase() : null,
        isMandatory,
        isActive,
        loanTypeIds,
      };

      if (isEdit) {
        const updateOutcome = await requestUpdate(
          () => updateVerificationSection(parsedId, payload),
          "Verification Section"
        );
        if (!updateOutcome.confirmed) return;
      } else {
        await createVerificationSection(payload);
      }

      onSuccess();
      onClose();
    } catch (err) {
      console.error('Failed to save verification section:', err);
      const backendMsg =
        err?.response?.data?.message ||
        err?.response?.data?.error ||
        (typeof err?.response?.data === 'string' ? err.response.data : null);
      setError(backendMsg || 'Failed to save verification section.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <MasterModal
      isOpen={isOpen}
      onClose={onClose}
      title={isEdit ? 'Edit Verification Section' : 'Add Verification Section'}
      className="verification-section-modal"
    >
      {isLoadingDetails ? (
        <div style={{ padding: '24px', textAlign: 'center' }}>Loading...</div>
      ) : (
        <form onSubmit={handleSubmit} className="masters-form">
          {error && (
            <div className="form-error-msg" role="alert" style={{ marginBottom: '12px' }}>
              {error}
            </div>
          )}

          <div className="form-group">
            <label htmlFor="verificationSectionId" className="form-label">
              Verification Section ID <span className="text-danger">*</span>
            </label>
            <input
              id="verificationSectionId"
              type="number"
              className="form-input"
              value={verificationSectionId}
              onChange={(e) => setVerificationSectionId(e.target.value)}
              disabled={isEdit || isSubmitting}
              placeholder="e.g., 26 (IDs 3–7, 24, 25 are reserved)"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="sectionCode" className="form-label">
              Section Code <span className="text-danger">*</span>
            </label>
            <input
              id="sectionCode"
              type="text"
              className="form-input"
              value={sectionCode}
              onChange={(e) => setSectionCode(e.target.value.toUpperCase())}
              disabled={isSubmitting}
              placeholder="e.g., LEGAL_OPINION"
              required
            />
          </div>

          <div className="form-group">
            <label htmlFor="sectionName" className="form-label">
              Section Name <span className="text-danger">*</span>
            </label>
            <input
              id="sectionName"
              type="text"
              className="form-input"
              value={sectionName}
              onChange={(e) => setSectionName(e.target.value)}
              disabled={isSubmitting}
              placeholder="e.g., Legal Report"
              required
            />
          </div>

          <div className="verification-section-form-grid">
            <div className="form-group">
              <label htmlFor="stepNo" className="form-label">
                Step No <span className="text-danger">*</span>
              </label>
              <input
                id="stepNo"
                type="number"
                className="form-input"
                value={stepNo}
                onChange={(e) => setStepNo(e.target.value)}
                disabled={isSubmitting}
                min={1}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="displayOrder" className="form-label">
                Display Order <span className="text-danger">*</span>
              </label>
              <input
                id="displayOrder"
                type="number"
                className="form-input"
                value={displayOrder}
                onChange={(e) => setDisplayOrder(e.target.value)}
                disabled={isSubmitting}
                min={1}
                required
              />
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="sectionType" className="form-label">
              Section Type <span className="text-danger">*</span>
            </label>
            <select
              id="sectionType"
              className="form-input"
              value={sectionType}
              onChange={(e) => setSectionType(e.target.value)}
              disabled={isSubmitting}
            >
              {SECTION_TYPES.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="form-group">
            <label htmlFor="documentTypeCode" className="form-label">
              Document Type Code{' '}
              {sectionType === 'DOCUMENT_UPLOAD' ? <span className="text-danger">*</span> : '(Optional)'}
            </label>
            <input
              id="documentTypeCode"
              type="text"
              className="form-input"
              value={documentTypeCode}
              onChange={(e) => setDocumentTypeCode(e.target.value.toUpperCase())}
              disabled={isSubmitting}
              placeholder="e.g., LEGAL_OPINION, TECHNICAL_VALUATION"
              required={sectionType === 'DOCUMENT_UPLOAD'}
            />
          </div>

          <div className="form-group">
            <label className="form-label">Applicable Loan Types</label>
            <div className="verification-section-loan-types-options">
              {loanTypes.map((lt) => {
                const id = Number(lt.loanTypeId ?? lt.LoanTypeId ?? lt.id);
                const label = lt.loanTypeName ?? lt.LoanTypeName ?? lt.loanTypeCode ?? `Loan Type #${id}`;
                return (
                  <label key={id} className="verification-section-loan-type-option">
                    <input
                      type="checkbox"
                      checked={loanTypeIds.includes(id)}
                      onChange={() => toggleLoanType(id)}
                      disabled={isSubmitting}
                    />
                    <span>{label}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="verification-section-checkbox-row">
            <label className="verification-section-checkbox-option">
              <input
                type="checkbox"
                checked={isMandatory}
                onChange={(e) => setIsMandatory(e.target.checked)}
                disabled={isSubmitting}
              />
              <span>Mandatory</span>
            </label>
            <label className="verification-section-checkbox-option">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                disabled={isSubmitting}
              />
              <span>Active</span>
            </label>
          </div>

          <div className="form-actions verification-section-form-actions">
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
              {isSubmitting ? 'Saving...' : isEdit ? 'Update' : 'Create'}
            </button>
          </div>
        {updateConfirmation}
        </form>
      )}
    </MasterModal>
  );
}
