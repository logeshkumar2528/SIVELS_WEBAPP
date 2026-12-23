import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import iconMap from '../../config/iconMap';
import { markLockForcedView, wasLockForcedView } from '../../utils/lockForcedView';
import './ApplicationLockBanner.css';

/**
 * Read-only notice for wizard pages. When the server locks the application for this user
 * (and locks are enforced), the page is switched to view mode, which disables the form and
 * turns "Save & Continue" into "Next".
 *
 * With area="documents" the page follows the server's documents rule instead. If view mode was
 * only carried over from a locked step and the server says documents are editable, it is lifted.
 */
export default function ApplicationLockBanner({ appId, applicationProductDetailsId, area, editState: providedEditState }) {
  const editState = providedEditState || {
    canEditApplication: false,
    canReplaceDocuments: false,
    documentReplacementScope: 'NONE',
    applicationReason: 'Edit permissions were not provided for this application.',
    documentsReason: 'Document replacement permissions were not provided for this application.',
    reason: 'Edit permissions were not provided for this application.',
    enforced: true,
    loading: false,
    error: 'Edit permissions were not provided for this application.',
    applicable: true,
    retry: () => {},
  };
  const {
    canEditApplication,
    canReplaceDocuments,
    documentReplacementScope,
    applicationReason,
    documentsReason,
    reason,
    enforced,
    loading,
    error,
    applicable,
    retry,
  } = editState;
  const [searchParams, setSearchParams] = useSearchParams();
  const documentEditingAllowed = area === 'documents'
    && enforced
    && !loading
    && !error
    && canReplaceDocuments
    && ['ALL', 'REJECTED_ONLY'].includes(String(documentReplacementScope || '').toUpperCase());
  const locked = applicable
    && !loading
    && !error
    && enforced
    && !canEditApplication
    && !documentEditingAllowed;
  const permissionCheckFailed = applicable && !loading && Boolean(error);
  const documentOnlyCorrection = area === 'documents'
    && documentEditingAllowed
    && documentReplacementScope === 'REJECTED_ONLY';
  const isViewMode = searchParams.get('mode') === 'view';
  const LockIcon = iconMap['Lock'] || iconMap['AlertTriangle'];

  useEffect(() => {
    if (locked && !isViewMode) {
      markLockForcedView(appId);
      const next = new URLSearchParams(searchParams);
      next.set('mode', 'view');
      setSearchParams(next, { replace: true });
      return;
    }

    if (area === 'documents' && documentEditingAllowed && isViewMode && wasLockForcedView(appId)) {
      const next = new URLSearchParams(searchParams);
      next.delete('mode');
      setSearchParams(next, { replace: true });
    }
  }, [locked, documentEditingAllowed, area, appId, isViewMode, searchParams, setSearchParams]);

  // Keep the authoritative lock and forced-view behavior above, but do not render the
  // generic read-only information banner. Permission failures and document-only
  // correction notices remain visible because they require user action.
  if (!applicable || locked || (!permissionCheckFailed && !documentOnlyCorrection)) return null;

  return (
    <div className="app-lock-banner" role="status">
      {LockIcon && <LockIcon size={16} />}
      <div>
        <strong>{permissionCheckFailed ? 'Edit permissions could not be confirmed.' : documentOnlyCorrection ? 'Only rejected documents may be corrected.' : 'This application is read-only.'}</strong>
        <span>{permissionCheckFailed ? error : (area === 'documents' ? (documentsReason || reason || 'Document replacement is restricted.') : (applicationReason || reason || 'It is locked at its current stage.'))}</span>
        {permissionCheckFailed && (
          <button type="button" onClick={retry} style={{ marginTop: '6px' }}>
            Retry permission check
          </button>
        )}
      </div>
    </div>
  );
}
