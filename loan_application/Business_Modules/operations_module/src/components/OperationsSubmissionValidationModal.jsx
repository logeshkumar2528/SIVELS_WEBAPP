import './OperationsSubmissionValidationModal.css';

export default function OperationsSubmissionValidationModal({ validation, onClose }) {
  if (!validation) return null;

  return (
    <div className="operations-submission-validation-modal-overlay" role="presentation">
      <div
        className="operations-submission-validation-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="operations-submission-validation-title"
      >
        <div className="operations-submission-validation-modal__header">
          <h2 id="operations-submission-validation-title">{validation.title}</h2>
        </div>
        <p>{validation.message}</p>
        <div className="operations-submission-validation-modal__footer">
          <button type="button" className="operations-submission-validation-modal__button" onClick={onClose}>
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
