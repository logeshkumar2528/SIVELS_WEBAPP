import { ArrowLeft, Eye, FileDown, Minus, PencilLine, Plus, Save, Share2, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { buildOperationsRoute, getOperationsWorkflowRoute, ROUTES } from '../../../config/routeConfig';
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

function todayDateInput() {
  const now = new Date();
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, '0'),
    String(now.getDate()).padStart(2, '0'),
  ].join('-');
}

function formatDateTime(value) {
  if (!value) return '';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleString();
}

function createDraftPoint(seed = {}) {
  return {
    localKey: `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    operationsLodDetailsId: null,
    lodDate: seed.lodDate || todayDateInput(),
    description: seed.description || '',
    createdAt: null,
    dirty: true,
    editing: true,
    error: '',
  };
}

function mapApiPoint(record) {
  if (!record || typeof record !== 'object') return null;
  const id = record.operationsLodDetailsId ?? record.OperationsLodDetailsId;
  return {
    localKey: `saved-${id}`,
    operationsLodDetailsId: id == null ? null : Number(id),
    lodDate: toDateInputValue(record.lodDate ?? record.LodDate) || todayDateInput(),
    description: String(record.description ?? record.Description ?? ''),
    createdAt: record.createdAt ?? record.CreatedAt ?? null,
    dirty: false,
    editing: false,
    error: '',
  };
}

function validatePoint(point) {
  if (!point.lodDate) return 'LOD Date is required.';
  if (String(point.description || '').length > DESCRIPTION_MAX) {
    return `Description must be ${DESCRIPTION_MAX} characters or less.`;
  }
  return '';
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
  const canEdit = isChecker ? Boolean(checkerCanEdit) : Boolean(makerCanEdit);

  const [points, setPoints] = useState([]);
  const [loadState, setLoadState] = useState({ status: 'loading', error: '' });
  const [toast, setToast] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const [lodDocument, setLodDocument] = useState(null);
  const [lodDocumentStatus, setLodDocumentStatus] = useState('idle');

  const workflowRoute = (route) => getOperationsWorkflowRoute(route, roleCode);
  const loanBasicRoute = buildOperationsRoute(workflowRoute(ROUTES.MAKER_LOAN_BASIC_DETAILS), {
    applicationId: agentCustomerId,
    applicationProductDetailsId,
  });

  const showToast = useCallback((type, message) => {
    setToast({ type, message });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 4000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadPoints = useCallback(async () => {
    if (!agentCustomerId) {
      setLoadState({ status: 'error', error: 'Customer context is missing.' });
      setPoints([]);
      return;
    }
    setLoadState({ status: 'loading', error: '' });
    try {
      const rows = await operationsLodDetailsService.getByCustomer(agentCustomerId);
      const mapped = rows.map(mapApiPoint).filter(Boolean);
      setPoints(mapped);
      setLoadState({ status: 'ready', error: '' });
    } catch (error) {
      setPoints([]);
      setLoadState({
        status: 'error',
        error: getLodApiErrorMessage(error, 'Unable to load LOD details.'),
      });
    }
  }, [agentCustomerId]);

  useEffect(() => {
    loadPoints();
  }, [loadPoints]);

  const loadLodDocument = useCallback(async () => {
    if (!applicationProductDetailsId) {
      setLodDocument(null);
      setLodDocumentStatus('idle');
      return;
    }
    setLodDocumentStatus('loading');
    try {
      const document = await operationsApplicationService.getExistingApplicationDocument(
        applicationProductDetailsId,
        OPERATIONS_DOCUMENT_TYPES.LOD
      );
      setLodDocument(document);
      setLodDocumentStatus('ready');
    } catch (error) {
      console.error('Failed to load LOD PDF document:', error);
      setLodDocument(null);
      setLodDocumentStatus('error');
    }
  }, [applicationProductDetailsId]);

  useEffect(() => {
    loadLodDocument();
  }, [loadLodDocument]);

  const handleLodDocumentSaved = useCallback(async () => {
    await loadLodDocument();
    showToast('success', 'LOD PDF saved successfully.');
  }, [loadLodDocument, showToast]);

  const updatePoint = (localKey, patch) => {
    setPoints((current) => current.map((point) => (
      point.localKey === localKey
        ? { ...point, ...patch, dirty: true, error: '' }
        : point
    )));
  };

  const handleStartEditPoint = (localKey) => {
    setPoints((current) => current.map((point) => (
      point.localKey === localKey
        ? { ...point, editing: true }
        : point
    )));
  };

  const handleAddPoint = () => {
    setPoints((current) => [...current, createDraftPoint()]);
  };

  const handleSaveAll = async () => {
    if (!canEdit || saving) return;
    if (!points.length) {
      showToast('error', 'Add at least one LOD point before saving.');
      return;
    }
    if (!agentCustomerId) {
      showToast('error', 'Customer context is missing.');
      return;
    }
    const userId = getCreatedByUserId();
    if (!userId) {
      showToast('error', 'Signed-in user could not be resolved.');
      return;
    }

    const validated = points.map((point) => ({
      ...point,
      error: validatePoint(point),
    }));
    const hasError = validated.some((point) => point.error);
    if (hasError) {
      setPoints(validated);
      showToast('error', 'Fix the highlighted LOD points before saving.');
      return;
    }

    const toPersist = validated.filter((point) => !point.operationsLodDetailsId || point.dirty);
    if (!toPersist.length) {
      showToast('success', 'No changes to save.');
      return;
    }

    setSaving(true);
    try {
      for (const point of toPersist) {
        const lodDate = point.lodDate || todayDateInput();
        const description = String(point.description || '').trim();
        if (point.operationsLodDetailsId) {
          await operationsLodDetailsService.update(point.operationsLodDetailsId, {
            operationsLodDetailsId: point.operationsLodDetailsId,
            lodDate,
            description,
            modifiedBy: userId,
          });
        } else {
          await operationsLodDetailsService.create({
            agentCustomerId: Number(agentCustomerId),
            lodDate,
            description,
            createdBy: userId,
          });
        }
      }
      showToast('success', 'LOD points saved.');
      await loadPoints();
    } catch (error) {
      showToast('error', getLodApiErrorMessage(error, 'Unable to save LOD points.'));
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      if (deleteTarget.operationsLodDetailsId) {
        await operationsLodDetailsService.delete(deleteTarget.operationsLodDetailsId);
        showToast('success', 'LOD point deleted.');
        await loadPoints();
      } else {
        setPoints((current) => current.filter((row) => row.localKey !== deleteTarget.localKey));
        showToast('success', 'Draft LOD point removed.');
      }
      setDeleteTarget(null);
    } catch (error) {
      showToast('error', getLodApiErrorMessage(error, 'Unable to delete LOD point.'));
    } finally {
      setDeleting(false);
    }
  };

  const hasPendingChanges = useMemo(
    () => points.some((point) => !point.operationsLodDetailsId || point.dirty),
    [points]
  );

  const savedPoints = useMemo(
    () => points.filter((point) => point.operationsLodDetailsId && !point.dirty),
    [points]
  );

  const emptyMessage = useMemo(() => {
    if (loadState.status === 'loading') return 'Loading LOD points…';
    if (loadState.status === 'error') return loadState.error;
    if (!points.length) return 'No LOD points yet. Click Add LOD Point to create one.';
    return '';
  }, [loadState, points.length]);

  return (
    <OperationsLayout title="LOD Details" subtitle="Operations LOD manual entry">
      <div className="operations-lod-page">
        <OperationsWorkflowSteps
          activeStepId="loan-basic-details"
          applicationId={agentCustomerId}
          roleCode={roleCode}
        />

        <div className="operations-lod-header">
          <h1>LOD Details</h1>
          <div className="operations-lod-header-actions">
            <button
              type="button"
              className="operations-lod-button operations-lod-button--secondary"
              onClick={() => navigate(loanBasicRoute)}
            >
              <ArrowLeft size={15} aria-hidden="true" />
              Back to Loan Basic
            </button>
            {canEdit && (
              <button
                type="button"
                className="operations-lod-button operations-lod-button--secondary"
                onClick={handleAddPoint}
                disabled={loadState.status === 'loading' || saving}
              >
                <Plus size={15} aria-hidden="true" />
                Add LOD Point
              </button>
            )}
            <LodPdf
              points={savedPoints}
              customerName={customerName}
              agentCustomerId={agentCustomerId}
              applicationProductDetailsId={applicationProductDetailsId}
              customerCode={customerCode}
              existingDocument={lodDocument}
              onDocumentSaved={handleLodDocumentSaved}
              showPreview={false}
              generateButton={({
                onGenerate,
                onView,
                onShare,
                isExporting,
                exportAction,
                disabled,
                canGenerate,
                hasStoredPdf,
              }) => {
                const guardPoints = () => {
                  if (hasPendingChanges) {
                    showToast('error', 'Save LOD points before generating the PDF.');
                    return false;
                  }
                  if (!savedPoints.length) {
                    showToast('error', 'Save at least one LOD point before generating the PDF.');
                    return false;
                  }
                  return true;
                };
                const guardGenerate = () => {
                  if (!guardPoints()) return false;
                  if (!applicationProductDetailsId) {
                    showToast('error', 'Application product is required to save the LOD PDF.');
                    return false;
                  }
                  if (!customerCode) {
                    showToast('error', 'Customer code is required to save the LOD PDF.');
                    return false;
                  }
                  return true;
                };
                return (
                  <>
                    <button
                      type="button"
                      className="operations-lod-button operations-lod-button--secondary"
                      onClick={() => {
                        if (!hasStoredPdf && !guardPoints()) return;
                        onView();
                      }}
                      disabled={disabled || saving || loadState.status === 'loading'}
                      title={hasStoredPdf ? 'View saved LOD PDF' : 'Preview LOD PDF from saved points'}
                    >
                      <Eye size={15} aria-hidden="true" />
                      {isExporting && exportAction !== 'save' ? 'Opening…' : 'View LOD'}
                    </button>
                    <button
                      type="button"
                      className="operations-lod-button operations-lod-button--primary"
                      onClick={() => {
                        if (!guardGenerate()) return;
                        onGenerate();
                      }}
                      disabled={
                        disabled
                        || saving
                        || loadState.status === 'loading'
                        || !canGenerate
                      }
                      title={hasStoredPdf ? 'Regenerate and replace saved LOD PDF' : 'Generate and save LOD PDF'}
                    >
                      <FileDown size={15} aria-hidden="true" />
                      {isExporting && exportAction === 'save'
                        ? 'Saving…'
                        : hasStoredPdf
                          ? 'Replace LOD'
                          : 'Generate LOD'}
                    </button>
                    <button
                      type="button"
                      className="operations-lod-button operations-lod-button--secondary"
                      onClick={() => {
                        if (!hasStoredPdf && !guardPoints()) return;
                        onShare();
                      }}
                      disabled={
                        disabled
                        || saving
                        || loadState.status === 'loading'
                        || (!hasStoredPdf && !savedPoints.length)
                      }
                      title="Share the LOD PDF"
                    >
                      <Share2 size={15} aria-hidden="true" />
                      {isExporting ? 'Sharing…' : 'Share LOD'}
                    </button>
                  </>
                );
              }}
            />
          </div>
        </div>

        {lodDocumentStatus === 'ready' && lodDocument && (
          <div className="operations-lod-toast is-success" role="status">
            Saved LOD PDF is available. Use View LOD to open it, or Replace LOD to upload a new version.
          </div>
        )}

        {toast && (
          <div
            className={['operations-lod-toast', toast.type === 'error' ? 'is-error' : 'is-success'].join(' ')}
            role="status"
          >
            {toast.message}
          </div>
        )}

        <section className="operations-lod-panel" aria-labelledby="operations-lod-points-title">
          <div className="operations-lod-panel-heading">
            <h2 id="operations-lod-points-title">LOD Points</h2>
          </div>

          <div className="operations-lod-condition-group">
            {emptyMessage ? (
              <div className="operations-lod-state" role="status">{emptyMessage}</div>
            ) : (
              <div className="operations-lod-list">
                {points.map((point, index) => {
                  const isRowEditable = canEdit && (point.editing || !point.operationsLodDetailsId);
                  return (
                  <div className="operations-lod-row" key={point.localKey}>
                    <span className="operations-lod-number" aria-hidden="true">{index + 1}</span>

                    <label className="operations-lod-field operations-lod-field--date">
                      <span className="operations-lod-field-label">
                        LOD Date <span className="operations-lod-required">*</span>
                      </span>
                      <input
                        type="date"
                        className={['operations-lod-control', point.error && !point.lodDate ? 'is-error' : ''].join(' ').trim()}
                        value={point.lodDate || todayDateInput()}
                        disabled={!isRowEditable || saving}
                        onChange={(event) => updatePoint(point.localKey, { lodDate: event.target.value })}
                      />
                    </label>

                    <label className="operations-lod-field operations-lod-field--description">
                      <span className="operations-lod-field-label">
                        Description
                        <span style={{ fontWeight: 500, marginLeft: 6 }}>
                          ({String(point.description || '').length}/{DESCRIPTION_MAX})
                        </span>
                      </span>
                      <textarea
                        className={[
                          'operations-lod-control',
                          'operations-lod-control--textarea',
                          point.error && String(point.description || '').length > DESCRIPTION_MAX ? 'is-error' : '',
                        ].join(' ').trim()}
                        rows={3}
                        maxLength={DESCRIPTION_MAX}
                        placeholder={`Enter LOD point ${index + 1}`}
                        value={point.description}
                        disabled={!isRowEditable || saving}
                        onChange={(event) => updatePoint(point.localKey, { description: event.target.value })}
                      />
                      {point.error && <span className="operations-lod-field-error">{point.error}</span>}
                      {point.createdAt && (
                        <span className="operations-lod-meta">Created: {formatDateTime(point.createdAt)}</span>
                      )}
                    </label>

                    {canEdit && (
                      <div className="operations-lod-row-actions">
                        {point.operationsLodDetailsId && !point.editing && (
                          <button
                            type="button"
                            className="operations-lod-icon-btn"
                            title="Edit LOD point"
                            aria-label="Edit LOD point"
                            disabled={saving || deleting}
                            onClick={() => handleStartEditPoint(point.localKey)}
                          >
                            <PencilLine size={15} aria-hidden="true" />
                          </button>
                        )}
                        <button
                          type="button"
                          className="operations-lod-icon-btn operations-lod-icon-btn--danger"
                          title={point.operationsLodDetailsId ? 'Delete LOD point' : 'Remove draft'}
                          aria-label={point.operationsLodDetailsId ? 'Delete LOD point' : 'Remove draft'}
                          disabled={saving || deleting}
                          onClick={() => setDeleteTarget(point)}
                        >
                          {point.operationsLodDetailsId
                            ? <Trash2 size={15} aria-hidden="true" />
                            : <Minus size={15} aria-hidden="true" />}
                        </button>
                      </div>
                    )}
                  </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>

        {canEdit && (
          <div className="operations-lod-footer">
            <button
              type="button"
              className="operations-lod-button operations-lod-button--primary"
              onClick={handleSaveAll}
              disabled={loadState.status === 'loading' || saving || !points.length || !hasPendingChanges}
            >
              <Save size={15} aria-hidden="true" />
              {saving ? 'Saving…' : 'Save'}
            </button>
          </div>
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
                  {deleteTarget.operationsLodDetailsId ? 'Delete LOD Point?' : 'Remove Draft Point?'}
                </h2>
                <button
                  type="button"
                  className="operations-lod-icon-btn"
                  onClick={() => setDeleteTarget(null)}
                  disabled={deleting}
                  aria-label="Close"
                >
                  <X size={15} aria-hidden="true" />
                </button>
              </div>
              <p>
                {deleteTarget.operationsLodDetailsId
                  ? 'This permanently deletes the LOD point from the server. This cannot be undone.'
                  : 'This removes the unsaved draft point from the list.'}
              </p>
              {deleteTarget.description && (
                <p><strong>{deleteTarget.description}</strong></p>
              )}
              <div className="operations-lod-confirmation-actions">
                <button
                  type="button"
                  className="operations-lod-button operations-lod-button--secondary"
                  onClick={() => setDeleteTarget(null)}
                  disabled={deleting}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="operations-lod-button operations-lod-button--danger"
                  onClick={handleConfirmDelete}
                  disabled={deleting}
                >
                  {deleting
                    ? 'Deleting…'
                    : deleteTarget.operationsLodDetailsId
                      ? 'Delete'
                      : 'Remove'}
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
