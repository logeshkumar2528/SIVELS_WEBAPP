import { useCallback, useRef, useState } from 'react';
import { Check, X } from 'lucide-react';
import './MasterModal.css';

export function useMasterUpdateConfirmation() {
  const [pendingUpdate, setPendingUpdate] = useState(null);
  const pendingUpdateRef = useRef(null);
  const updateInProgressRef = useRef(false);

  const requestUpdate = useCallback((action, entityName = 'record') => (
    new Promise((resolve, reject) => {
      if (pendingUpdateRef.current || updateInProgressRef.current) {
        resolve({ confirmed: false });
        return;
      }
      const nextUpdate = { action, entityName, resolve, reject };
      pendingUpdateRef.current = nextUpdate;
      setPendingUpdate(nextUpdate);
    })
  ), []);

  const cancelUpdate = useCallback(() => {
    const currentUpdate = pendingUpdateRef.current;
    if (!currentUpdate) return;
    pendingUpdateRef.current = null;
    currentUpdate.resolve({ confirmed: false });
    setPendingUpdate(null);
  }, []);

  const confirmUpdate = useCallback(async () => {
    const currentUpdate = pendingUpdateRef.current;
    if (!currentUpdate) return;
    pendingUpdateRef.current = null;
    updateInProgressRef.current = true;
    setPendingUpdate(null);
    try {
      const result = await currentUpdate.action();
      currentUpdate.resolve({ confirmed: true, result });
    } catch (error) {
      currentUpdate.reject(error);
    } finally {
      updateInProgressRef.current = false;
    }
  }, [pendingUpdate]);

  return {
    requestUpdate,
    updateConfirmation: pendingUpdate ? (
      <MasterModal
        isOpen
        onClose={cancelUpdate}
        title="Confirm Update"
        icon={<Check size={20} />}
        className="master-update-confirmation-modal"
      >
        <p className="master-modal-confirmation-message">
          Are you sure you want to update this {pendingUpdate.entityName}?
        </p>
        <div className="form-actions">
          <button type="button" className="masters-btn-secondary" onClick={cancelUpdate}>Cancel</button>
          <button type="button" className="masters-btn-primary" onClick={confirmUpdate}>Update</button>
        </div>
      </MasterModal>
    ) : null,
  };
}

export function MasterModal({ isOpen, onClose, title, subtitle, icon, children, className = '' }) {
  if (!isOpen) return null;

  return (
    <div className="master-modal-overlay">
      <div className={`master-modal-content ${className}`.trim()} role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="master-modal-header">
          <div className="master-modal-header-left">
            {icon && <div className="master-modal-icon">{icon}</div>}
            <div className="master-modal-title-area">
              <h2 id="modal-title" className="master-modal-title">{title}</h2>
              {subtitle && <p className="master-modal-subtitle">{subtitle}</p>}
            </div>
          </div>
          <button 
            type="button" 
            className="master-modal-close" 
            onClick={onClose}
            aria-label="Close modal"
          >
            <X size={20} />
          </button>
        </div>
        <div className="master-modal-body">
          {children}
        </div>
      </div>
    </div>
  );
}
