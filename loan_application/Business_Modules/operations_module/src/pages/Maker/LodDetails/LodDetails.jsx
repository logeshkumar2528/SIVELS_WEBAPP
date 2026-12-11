import { ArrowLeft, ArrowRight, Eye, FileDown, Plus, Save, Share2, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { buildOperationsRoute, getOperationsWorkflowRoute, ROUTES } from '../../../config/routeConfig';
import { getIstTodayDateString } from '../../../../../../Core/src/utils/dateHelper';
import { useOperationsApplication } from '../../../context/OperationsApplicationContext';
import OperationsLayout from '../../../layouts/OperationsLayout';
import OperationsWorkflowSteps from '../../../components/OperationsWorkflowSteps';
import {
  OPERATIONS_DOCUMENT_TYPES,
  operationsApplicationService,
} from '../../../services/operationsApplicationService';
import {
  getCreatedByUserId,
  getLodApiErrorMessage,
  operationsLodDetailsService,
} from '../../../services/operationsLodDetailsService';
import { LodPdf } from './LodPdf';
import './LodDetails.css';

const DESCRIPTION_MAX = 500;

function toDateInputValue(value) {
  if (!value) return '';
  const text = String(value);
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) return text.slice(0, 10);
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return '';
  return [
    parsed.getFullYear(),
    String(parsed.getMonth() + 1).padStart(2, '0'),
    String(parsed.getDate()).padStart(2, '0'),
  ].join('-');
}

function createDraftPoint(seed = {}) {
  return {
    localKey: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    operationsLodDetailsId: null,
    lodDate: seed.lodDate || getIstTodayDateString(),
    description: seed.description || '',
    createdAt: null,
    dirty: true,
    editing: true,
    error: '',
  };
}

function isStrictDateInput(value) {
  const text = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const [year, month, day] = text.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() + 1 === month
    && date.getUTCDate() === day;
}

function mapApiPoint(record) {
  if (!record || typeof record !== 'object') return null;
  const id = record.operationsLodDetailsId ?? record.OperationsLodDetailsId;
  return {
    localKey: `saved-${id}`,
    operationsLodDetailsId: id == null ? null : Number(id),
    lodDate: toDateInputValue(record.lodDate ?? record.LodDate),
    description: String(record.description ?? record.Description ?? ''),
    createdAt: record.createdAt ?? record.CreatedAt ?? null,
    dirty: false,
    editing: false,
    error: '',
  };
}

function validatePoint(point) {
  if (!point.lodDate) return 'LOD Date is required.';
  if (!isStrictDateInput(point.lodDate)) return 'LOD Date must be a valid calendar date.';
  if (point.lodDate > getIstTodayDateString()) return 'LOD Date cannot be in the future.';
  if (!String(point.description || '').trim()) return 'Document description is required.';
  if (String(point.description || '').length > DESCRIPTION_MAX) {
    return `Description must be ${DESCRIPTION_MAX} characters or less.`;
  }
  return '';
}

function clonePoint(point) {
  return {
    ...point,
    description: String(point.description || ''),
    error: '',
  };
}

function samePointValues(left, right) {
  return toDateInputValue(left?.lodDate) === toDateInputValue(right?.lodDate)
    && String(left?.description || '').trim() === String(right?.description || '').trim();
}

function readPointId(record) {
  const id = record?.operationsLodDetailsId ?? record?.OperationsLodDetailsId;
  const numeric = Number(id);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function formatDateDisplay(value) {
  const dateValue = toDateInputValue(value);
  if (!dateValue) return '—';
  const [year, month, day] = dateValue.split('-');
  return `${day}-${month}-${year}`;
}

export function InitialLodDetails() {
  const navigate = useNavigate();
  const {
    applicationId,
    applicationProductDetailsId,
    application,
    makerCanEdit,
    checkerCanEdit,
    roleCode,
    mode,
    requestId,
    isFurtherDisbursement,
  } = useOperationsApplication();

  const agentCustomerId = application?.agentCustomerId
    || application?.AgentCustomerId
    || applicationId;
  const customerName = String(
    application?.fullName
    || application?.FullName
    || application?.customerName
    || application?.CustomerName
    || application?.customerFullName
    || application?.CustomerFullName
    || ''
  ).trim();
  const customerCode = String(
    application?.customerCode
    || application?.CustomerCode
    || ''
  ).trim();
  const isChecker = String(roleCode || '').trim().toUpperCase() === 'CHECKER';
  const canEdit = !isFurtherDisbursement && (isChecker ? Boolean(checkerCanEdit) : Boolean(makerCanEdit));

  const [points, setPoints] = useState([]);
  const [loadState, setLoadState] = useState({ status: 'loading', error: '' });
  const [toast, setToast] = useState(null);
  const [saving, setSaving] = useState(false);
  const [saveRecoveryRequired, setSaveRecoveryRequired] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [draftPoints, setDraftPoints] = useState([]);
  const [stagedDeleteIds, setStagedDeleteIds] = useState(() => new Set());
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState('');
  const saveInProgressRef = useRef(false);
  const [lodDocument, setLodDocument] = useState(null);
  const [lodDocumentStale, setLodDocumentStale] = useState(false);
  const [lodDocumentFreshnessUnknown, setLodDocumentFreshnessUnknown] = useState(false);

  const workflowRoute = (route) => getOperationsWorkflowRoute(route, roleCode);
  const buildContextRoute = (route) => buildOperationsRoute(route, {
    applicationId: agentCustomerId,
    applicationProductDetailsId,
    ...(isFurtherDisbursement ? { mode, requestId } : {}),
  });
  const loanBasicRoute = buildContextRoute(workflowRoute(ROUTES.MAKER_LOAN_BASIC_DETAILS));
  const covenantsRoute = buildContextRoute(workflowRoute(ROUTES.MAKER_COVENANTS));
  const mandateRoute = buildContextRoute(workflowRoute(ROUTES.MAKER_MANDATE_DETAILS));

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadPoints = useCallback(async ({ preserveOnError = false } = {}) => {
    if (!agentCustomerId) {
      setLoadState({ status: 'error', error: 'Customer context is missing.' });
      if (!preserveOnError) setPoints([]);
      return null;
    }
    setLoadState({ status: 'loading', error: '' });
    try {
      const rows = await operationsLodDetailsService.getByCustomer(agentCustomerId);
      const mapped = rows.map(mapApiPoint).filter(Boolean);
      setPoints(mapped);
      setLoadState({ status: 'ready', error: '' });
      return mapped;
    } catch (error) {
      if (!preserveOnError) setPoints([]);
      setLoadState(preserveOnError
        ? { status: 'ready', error: '' }
        : {
          status: 'error',
          error: getLodApiErrorMessage(error, 'Unable to load LOD details.'),
        });
      return null;
    }
  }, [agentCustomerId]);

  useEffect(() => {
    loadPoints();
  }, [loadPoints]);

  const loadLodDocument = useCallback(async () => {
    if (!applicationProductDetailsId) {
      setLodDocument(null);
      setLodDocumentStale(false);
      setLodDocumentFreshnessUnknown(false);
      return;
    }
    try {
      const document = await operationsApplicationService.getExistingApplicationDocument(
        applicationProductDetailsId,
        OPERATIONS_DOCUMENT_TYPES.LOD
      );
      setLodDocument(document);
      setLodDocumentStale(false);
      setLodDocumentFreshnessUnknown(Boolean(document));
    } catch (error) {
      console.error('Failed to load LOD PDF document:', error);
      setLodDocument(null);
      setLodDocumentFreshnessUnknown(false);
    }
  }, [applicationProductDetailsId]);

  useEffect(() => {
    loadLodDocument();
  }, [loadLodDocument]);

  const handleLodDocumentSaved = useCallback(async () => {
    await loadLodDocument();
  }, [loadLodDocument]);

  const startEditMode = () => {
    if (!canEdit || saving || loadState.status !== 'ready') return;
    setSaveRecoveryRequired(false);
    setDraftPoints(points.map(clonePoint));
    setStagedDeleteIds(new Set());
    setDeleteTarget(null);
    setToast(null);
    setIsEditMode(true);
  };

  const handleAddPoint = () => {
    if (!canEdit || !isEditMode || saving) return;
    setDraftPoints((current) => [...current, createDraftPoint()]);
  };

  const startWithNewDocument = () => {
    if (!canEdit || saving || loadState.status !== 'ready') return;
    setSaveRecoveryRequired(false);
    setDraftPoints([...points.map(clonePoint), createDraftPoint()]);
    setStagedDeleteIds(new Set());
    setDeleteTarget(null);
    setToast(null);
    setIsEditMode(true);
  };

  const updateDraftPoint = (localKey, patch) => {
    setDraftPoints((current) => current.map((point) => (
      point.localKey === localKey
        ? { ...point, ...patch, error: '' }
        : point
    )));
  };

  const hasDraftChanges = useMemo(() => {
    if (!isEditMode) return false;
    if (stagedDeleteIds.size || draftPoints.length !== points.length) return true;
    const savedById = new Map(points.map((point) => [readPointId(point), point]));
    return draftPoints.some((point) => {
      const id = readPointId(point);
      return !id || !savedById.has(id) || !samePointValues(point, savedById.get(id));
    });
  }, [draftPoints, isEditMode, points, stagedDeleteIds]);

  const requestDeletePoint = (point) => {
    if (!canEdit || !isEditMode || saving) return;
    if (readPointId(point)) {
      setDeleteTarget(point);
      return;
    }
    setDraftPoints((current) => current.filter((row) => row.localKey !== point.localKey));
  };

  const handleConfirmDelete = () => {
    if (!deleteTarget || saving) return;
    const id = readPointId(deleteTarget);
    if (id) setStagedDeleteIds((current) => new Set([...current, id]));
    setDraftPoints((current) => current.filter((row) => row.localKey !== deleteTarget.localKey));
    setDeleteTarget(null);
  };

  const discardDraftChanges = () => {
    const targetRoute = pendingNavigation;
    setDraftPoints([]);
    setStagedDeleteIds(new Set());
    setDeleteTarget(null);
    setDiscardConfirmOpen(false);
    setPendingNavigation('');
    setIsEditMode(false);
    setSaveRecoveryRequired(false);
    setToast(null);
    if (targetRoute) navigate(targetRoute);
  };

  const handleCancelEdit = () => {
    if (saving) return;
    if (hasDraftChanges) {
      setDiscardConfirmOpen(true);
      return;
    }
    discardDraftChanges();
  };

  const navigateWithDraftGuard = (targetRoute) => {
    if (saving) return;
    if (isEditMode && hasDraftChanges) {
      setPendingNavigation(targetRoute);
      setDiscardConfirmOpen(true);
      return;
    }
    navigate(targetRoute);
  };

  const handleWorkflowStepNavigation = (route) => {
    navigateWithDraftGuard(buildContextRoute(route));
  };

  const handleBack = () => {
    navigateWithDraftGuard(isFurtherDisbursement ? loanBasicRoute : covenantsRoute);
  };

  const handleSkipAndContinue = () => {
    if (isFurtherDisbursement) return;
    navigateWithDraftGuard(mandateRoute);
  };

  const handleSaveChanges = async () => {
    if (!canEdit || saving || saveInProgressRef.current || !isEditMode) return false;
    if (saveRecoveryRequired) {
      showToast('error', 'Reload the saved LOD records before retrying these changes.');
      return false;
    }
    if (!agentCustomerId) {
      showToast('error', 'Customer context is missing.');
      return false;
    }
    const userId = getCreatedByUserId();
    if (!userId) {
      showToast('error', 'Signed-in user could not be resolved.');
      return false;
    }

    const validationErrors = draftPoints.map(validatePoint);
    if (validationErrors.some(Boolean)) {
      setDraftPoints((current) => current.map((point, index) => ({
        ...point,
        error: validationErrors[index] || '',
      })));
      showToast('error', 'Fix the highlighted documents before saving.');
      return false;
    }

    const savedById = new Map(points.map((point) => [readPointId(point), point]));
    const draftById = new Map(draftPoints.filter((point) => readPointId(point)).map((point) => [readPointId(point), point]));
    const additions = draftPoints.filter((point) => !readPointId(point));
    const updates = draftPoints.filter((point) => {
      const id = readPointId(point);
      return id && savedById.has(id) && !samePointValues(point, savedById.get(id));
    });
    const deletions = points.filter((point) => {
      const id = readPointId(point);
      return id && (stagedDeleteIds.has(id) || !draftById.has(id));
    });

    if (!additions.length && !updates.length && !deletions.length) {
      discardDraftChanges();
      showToast('success', 'No changes to save.');
      return true;
    }

    saveInProgressRef.current = true;
    setSaving(true);
    const failures = [];
    let persistedChangeSucceeded = false;
    try {
      for (const point of additions) {
        try {
          await operationsLodDetailsService.create({
            agentCustomerId: Number(agentCustomerId),
            lodDate: point.lodDate,
            description: String(point.description || '').trim(),
            createdBy: userId,
          });
          persistedChangeSucceeded = true;
        } catch (error) {
          failures.push({ action: 'add', point, message: getLodApiErrorMessage(error, 'Add failed.') });
        }
      }

      for (const point of updates) {
        const id = readPointId(point);
        try {
          await operationsLodDetailsService.update(id, {
            operationsLodDetailsId: id,
            lodDate: point.lodDate,
            description: String(point.description || '').trim(),
            modifiedBy: userId,
          });
          persistedChangeSucceeded = true;
        } catch (error) {
          failures.push({ action: 'update', point, message: getLodApiErrorMessage(error, 'Update failed.') });
        }
      }

      for (const point of deletions) {
        const id = readPointId(point);
        try {
          await operationsLodDetailsService.delete(id);
          persistedChangeSucceeded = true;
        } catch (error) {
          failures.push({ action: 'delete', point, message: getLodApiErrorMessage(error, 'Delete failed.') });
        }
      }

      const refreshedPoints = await loadPoints({ preserveOnError: true });
      if (Array.isArray(refreshedPoints)) {
        if (failures.length) {
          const nextDraft = refreshedPoints.map(clonePoint);
          const failedUpdates = failures.filter((failure) => failure.action === 'update');
          const failedDeletes = failures.filter((failure) => failure.action === 'delete');
          const failedAdds = failures.filter((failure) => failure.action === 'add');
          setStagedDeleteIds(new Set(failedDeletes.map(({ point }) => readPointId(point)).filter(Boolean)));

          failedUpdates.forEach(({ point }) => {
            const id = readPointId(point);
            const index = nextDraft.findIndex((row) => readPointId(row) === id);
            if (index >= 0) nextDraft[index] = { ...clonePoint(point), error: 'Update failed. Retry Save Changes.' };
            else nextDraft.push({ ...clonePoint(point), error: 'Update failed. Retry Save Changes.' });
          });
          failedDeletes.forEach(({ point }) => {
            const id = readPointId(point);
            const index = nextDraft.findIndex((row) => readPointId(row) === id);
            if (index >= 0) nextDraft[index] = { ...nextDraft[index], error: 'Delete failed. Retry Save Changes.' };
            else nextDraft.push({ ...clonePoint(point), error: 'Delete failed. Retry Save Changes.' });
          });
          failedAdds.forEach(({ point }) => {
            const alreadyPersisted = refreshedPoints.some((row) => samePointValues(row, point));
            if (!alreadyPersisted) nextDraft.push({ ...clonePoint(point), error: 'Add failed. Retry Save Changes.' });
          });
          setDraftPoints(nextDraft);
          setIsEditMode(true);
          if (lodDocument && persistedChangeSucceeded) setLodDocumentStale(true);
          if (lodDocument && persistedChangeSucceeded) setLodDocumentFreshnessUnknown(false);
          const summary = failures.map((failure) => `${failure.action} “${String(failure.point.description || '').trim() || 'document'}”: ${failure.message}`).join(' ');
          showToast('error', `Some changes were not saved. ${summary}`);
          return false;
        } else {
          setDraftPoints([]);
          setStagedDeleteIds(new Set());
          setIsEditMode(false);
          setSaveRecoveryRequired(false);
          setDeleteTarget(null);
          if (lodDocument && persistedChangeSucceeded) setLodDocumentStale(true);
          if (lodDocument && persistedChangeSucceeded) setLodDocumentFreshnessUnknown(false);
          showToast('success', 'LOD changes saved successfully.');
          return true;
        }
      } else {
        setIsEditMode(true);
        setSaveRecoveryRequired(true);
        setDraftPoints((current) => current.map((point) => ({
          ...point,
          error: point.error || 'Reload required before retrying these changes.',
        })));
        if (lodDocument && persistedChangeSucceeded) setLodDocumentStale(true);
        if (lodDocument && persistedChangeSucceeded) setLodDocumentFreshnessUnknown(false);
        showToast('error', 'Changes were submitted, but the saved records could not be reloaded. Review and retry carefully.');
        return false;
      }
    } finally {
      saveInProgressRef.current = false;
      setSaving(false);
    }
  };

  const handleSaveAndContinue = async () => {
    if (!canEdit || saving || saveInProgressRef.current || !isEditMode) return;
    const saved = await handleSaveChanges();
    if (saved) navigate(mandateRoute);
  };

  const visiblePoints = isEditMode
    ? draftPoints.filter((point) => !stagedDeleteIds.has(readPointId(point)))
    : points;
  const isLoadedWithoutDocuments = !isEditMode && loadState.status === 'ready' && points.length === 0;
  const hasLoadedDocuments = !isEditMode && loadState.status === 'ready' && points.length > 0;
  const emptyMessage = useMemo(() => {
    if (loadState.status === 'loading') return 'Loading LOD points…';
    if (loadState.status === 'error') return loadState.error;
    if (!visiblePoints.length) return 'No documents added yet. Click Add Document to get started.';
    return '';
  }, [loadState, visiblePoints.length]);

  return (
    <OperationsLayout title="List of Documents (LOD)" subtitle="Operations LOD manual entry">
      <div className="operations-lod-page">
        <OperationsWorkflowSteps
          activeStepId={isFurtherDisbursement ? '' : 'lod-details'}
          applicationId={agentCustomerId}
          roleCode={roleCode}
          onNavigate={handleWorkflowStepNavigation}
        />

        <section className="operations-lod-panel" aria-labelledby="operations-lod-points-title">
          <div className="operations-lod-panel-heading">
            <h2 id="operations-lod-points-title">
              Documents Received
              {!isFurtherDisbursement && (
                <span
                  aria-label="Optional workflow step"
                  style={{ marginLeft: '8px', color: '#66816e', fontSize: '0.72em', fontWeight: 600 }}
                >
                  Optional
                </span>
              )}
            </h2>
            <div className="operations-lod-panel-actions">
              {isEditMode ? (
                <button
                  type="button"
                  className="operations-lod-button operations-lod-button--secondary"
                  onClick={handleAddPoint}
                  disabled={saving}
                >
                  <Plus size={15} aria-hidden="true" />
                  Add Document
                </button>
              ) : (
                <>
                  {isLoadedWithoutDocuments && canEdit && (
                    <button
                      type="button"
                      className="operations-lod-button operations-lod-button--primary"
                      onClick={startWithNewDocument}
                      disabled={saving}
                    >
                      <Plus size={15} aria-hidden="true" />
                      Add Document
                    </button>
                  )}
                  <LodPdf
                  points={points}
                  customerName={customerName}
                  agentCustomerId={agentCustomerId}
                  applicationProductDetailsId={applicationProductDetailsId}
                  customerCode={customerCode}
                  loanAccountNumber={application?.loanAccountNumber || application?.LoanAccountNumber}
                  loanProduct={application?.loanProductName || application?.LoanProductName}
                  existingDocument={lodDocument}
                  documentStale={lodDocumentStale}
                  documentFreshnessUnknown={lodDocumentFreshnessUnknown}
                  canEdit={canEdit}
                  onDocumentSaved={handleLodDocumentSaved}
                  generateButton={(pdfActions) => {
                    const {
                      onGenerate,
                      onView,
                      onShare,
                      isExporting,
                      exportAction,
                      disabled,
                      canGenerate,
                      hasStoredPdf,
                      documentStale,
                      documentFreshnessUnknown,
                    } = pdfActions;
                    return (
                      <>
                        {canEdit && hasLoadedDocuments && (
                          <button
                            type="button"
                            className="operations-lod-button operations-lod-button--secondary"
                            onClick={startEditMode}
                            disabled={disabled || saving || loadState.status === 'loading'}
                          >
                            Edit
                          </button>
                        )}
                        {hasStoredPdf && (
                          <button
                            type="button"
                            className="operations-lod-button operations-lod-button--secondary"
                            onClick={onView}
                            disabled={disabled || saving || loadState.status === 'loading'}
                            title="View saved LOD PDF"
                          >
                            <Eye size={15} aria-hidden="true" />
                            {isExporting && exportAction !== 'save' ? 'Opening…' : 'View LOD'}
                          </button>
                        )}
                        {canEdit && hasLoadedDocuments && (!hasStoredPdf || documentStale || documentFreshnessUnknown) && canGenerate && (
                          <button
                            type="button"
                            className="operations-lod-button operations-lod-button--primary"
                            onClick={onGenerate}
                            disabled={disabled || saving || loadState.status === 'loading'}
                            title={hasStoredPdf ? 'Replace the saved LOD PDF after freshness review' : 'Generate and save LOD PDF'}
                          >
                            <FileDown size={15} aria-hidden="true" />
                            {isExporting && exportAction === 'save'
                              ? 'Saving…'
                              : hasStoredPdf
                                ? 'Replace LOD'
                                : 'Generate LOD'}
                          </button>
                        )}
                        {hasStoredPdf && !documentStale && !documentFreshnessUnknown && (
                          <button
                            type="button"
                            className="operations-lod-button operations-lod-button--secondary"
                            onClick={onShare}
                            disabled={disabled || saving || loadState.status === 'loading'}
                            title="Share the saved LOD PDF"
                          >
                            <Share2 size={15} aria-hidden="true" />
                            {isExporting ? 'Sharing…' : 'Share LOD'}
                          </button>
                        )}
                        {(documentStale || documentFreshnessUnknown) && hasStoredPdf && (
                          <span className="operations-lod-stale-note" role="status">
                            {documentStale
                              ? 'Saved PDF may be outdated'
                              : 'Saved PDF freshness could not be verified'}
                          </span>
                        )}
                      </>
                    );
                  }}
                  />
                </>
              )}
            </div>
          </div>

          {toast && (
            <div
              className={['operations-lod-toast', toast.type === 'error' ? 'is-error' : 'is-success'].join(' ')}
              role="status"
            >
              {toast.message}
            </div>
          )}

          <div className="operations-lod-condition-group">
            {emptyMessage ? (
              <div className="operations-lod-state" role="status">{emptyMessage}</div>
            ) : (
              <div className="operations-lod-table-wrap">
                <table className={['operations-lod-table', isEditMode ? 'operations-lod-table--edit' : ''].join(' ').trim()}>
                  <thead>
                    <tr>
                      <th scope="col" className="operations-lod-table__sno">S.No</th>
                      <th scope="col" className="operations-lod-table__date">Collected Date</th>
                      <th scope="col">Document Description</th>
                      {isEditMode && <th scope="col" className="operations-lod-table__action">Action</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {visiblePoints.map((point, index) => (
                      <tr key={point.localKey}>
                        <td className="operations-lod-table__sno">{index + 1}</td>
                        <td className="operations-lod-table__date">
                          {isEditMode ? (
                            <input
                              type="date"
                              className={['operations-lod-table-control', point.error && !point.lodDate ? 'is-error' : ''].join(' ').trim()}
                              value={point.lodDate || ''}
                              max={getIstTodayDateString()}
                              disabled={saving}
                              onChange={(event) => updateDraftPoint(point.localKey, { lodDate: event.target.value })}
                              aria-label={`Collected date for document ${index + 1}`}
                            />
                          ) : formatDateDisplay(point.lodDate)}
                        </td>
                        <td className="operations-lod-table__description">
                          {isEditMode ? (
                            <>
                              <textarea
                                className={['operations-lod-table-control', 'operations-lod-table-control--textarea', point.error && (!String(point.description || '').trim() || String(point.description || '').length > DESCRIPTION_MAX) ? 'is-error' : ''].join(' ').trim()}
                                rows={2}
                                maxLength={DESCRIPTION_MAX}
                                value={point.description}
                                disabled={saving}
                                onChange={(event) => updateDraftPoint(point.localKey, { description: event.target.value })}
                                aria-label={`Document description for row ${index + 1}`}
                              />
                              {point.error && <span className="operations-lod-field-error" role="alert">{point.error}</span>}
                            </>
                          ) : String(point.description || '').trim() || '—'}
                        </td>
                        {isEditMode && (
                          <td className="operations-lod-table__action">
                            <div className="operations-lod-row-actions">
                              <button
                                type="button"
                                className="operations-lod-icon-btn operations-lod-icon-btn--danger"
                                title="Remove document from changes"
                                aria-label={`Remove document ${index + 1}`}
                                disabled={saving}
                                onClick={() => requestDeletePoint(point)}
                              >
                                <Trash2 size={15} aria-hidden="true" />
                              </button>
                            </div>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {isEditMode && (
            <div className="operations-lod-card-footer">
              <button
                type="button"
                className="operations-lod-button operations-lod-button--secondary"
                onClick={handleCancelEdit}
                disabled={saving}
              >
                Cancel
              </button>
              <button
                type="button"
                className="operations-lod-button operations-lod-button--primary"
                onClick={handleSaveChanges}
                disabled={saving || saveRecoveryRequired}
                title={saveRecoveryRequired ? 'Reload the saved LOD records before retrying' : 'Save all LOD changes'}
              >
                <Save size={15} aria-hidden="true" />
                {saving ? 'Saving Changes…' : 'Save Changes'}
              </button>
            </div>
          )}
        </section>

        {!isFurtherDisbursement && (
          <div className="operations-lod-card-footer">
            <button
              type="button"
              className="operations-lod-button operations-lod-button--secondary operations-lod-back-button"
              onClick={handleBack}
              disabled={saving}
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Back
            </button>
            <button
              type="button"
              className="operations-lod-button operations-lod-button--secondary"
              onClick={handleSkipAndContinue}
              disabled={saving}
            >
              Skip &amp; Continue
              <ArrowRight size={15} aria-hidden="true" />
            </button>
            {canEdit && isEditMode && (
              <button
                type="button"
                className="operations-lod-button operations-lod-button--primary"
                onClick={handleSaveAndContinue}
                disabled={saving || saveRecoveryRequired}
                title={saveRecoveryRequired ? 'Reload the saved LOD records before retrying' : 'Save LOD changes and continue'}
              >
                <Save size={15} aria-hidden="true" />
                {saving ? 'Saving…' : 'Save & Continue'}
              </button>
            )}
          </div>
        )}
        {isFurtherDisbursement && (
          <button
            type="button"
            className="operations-lod-button operations-lod-button--secondary operations-lod-back-button"
            onClick={handleBack}
            disabled={saving}
          >
            <ArrowLeft size={15} aria-hidden="true" />
            Back to Loan Basic
          </button>
        )}

        {deleteTarget && (
          <div className="operations-lod-modal-overlay" role="presentation">
            <div
              className="operations-lod-confirmation"
              role="dialog"
              aria-modal="true"
              aria-labelledby="operations-lod-delete-title"
            >
              <div className="operations-lod-confirmation-header">
                <h2 id="operations-lod-delete-title">
                  Delete Document?
                </h2>
                <button
                  type="button"
                  className="operations-lod-icon-btn"
                  onClick={() => setDeleteTarget(null)}
                  disabled={saving}
                  aria-label="Close"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
              <p>
                This document will be removed from the draft and deleted only when Save Changes is clicked.
              </p>
              {deleteTarget.description && (
                <p><strong>{deleteTarget.description}</strong></p>
              )}
              <div className="operations-lod-confirmation-actions">
                <button
                  type="button"
                  className="operations-lod-button operations-lod-button--secondary"
                  onClick={() => setDeleteTarget(null)}
                  disabled={saving}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="operations-lod-button operations-lod-button--danger"
                  onClick={handleConfirmDelete}
                  disabled={saving}
                >
                  Remove from Changes
                </button>
              </div>
            </div>
          </div>
        )}

        {discardConfirmOpen && (
          <div className="operations-lod-modal-overlay" role="presentation">
            <div
              className="operations-lod-confirmation"
              role="dialog"
              aria-modal="true"
              aria-labelledby="operations-lod-discard-title"
            >
              <div className="operations-lod-confirmation-header">
                <h2 id="operations-lod-discard-title">Discard unsaved changes?</h2>
                <button
                  type="button"
                  className="operations-lod-icon-btn"
                  onClick={() => { setDiscardConfirmOpen(false); setPendingNavigation(''); }}
                  disabled={saving}
                  aria-label="Close"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
              <p>Unsaved additions, edits and staged deletions will be discarded. No mutation request will be sent.</p>
              <div className="operations-lod-confirmation-actions">
                <button
                  type="button"
                  className="operations-lod-button operations-lod-button--secondary"
                  onClick={() => { setDiscardConfirmOpen(false); setPendingNavigation(''); }}
                  disabled={saving}
                >
                  Keep Editing
                </button>
                <button
                  type="button"
                  className="operations-lod-button operations-lod-button--danger"
                  onClick={discardDraftChanges}
                  disabled={saving}
                >
                  Discard Changes
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </OperationsLayout>
  );
}

export default function LodDetails() {
  return <InitialLodDetails />;
}
