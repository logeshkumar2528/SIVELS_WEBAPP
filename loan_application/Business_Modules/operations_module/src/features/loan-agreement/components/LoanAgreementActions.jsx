import { Download, Eye, FileText, RefreshCw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildLoanAgreementPayload,
  generateLoanAgreementPdf,
  resolveLoanAgreementClassification,
} from '../index';
import approvalDocumentService from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import operationsApplicationService from '../../../services/operationsApplicationService';
import './LoanAgreementActions.css';

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return null;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && String(record[key]).trim() !== '') return record[key];
  }
  return null;
}

function positiveId(value) {
  const number = Number(value);
  return Number.isInteger(number) && number > 0 ? number : null;
}

function scheduleIdentity(schedule) {
  return {
    id: positiveId(readValue(schedule, 'operationsRepaymentScheduleId', 'OperationsRepaymentScheduleId', 'repaymentScheduleId', 'RepaymentScheduleId', 'scheduleId', 'ScheduleId', 'id', 'Id')),
    version: positiveId(readValue(schedule, 'scheduleVersion', 'ScheduleVersion', 'version', 'Version')),
  };
}

function documentId(document) {
  return readValue(
    document,
    'documentId', 'DocumentId',
    'applicationDocumentId', 'ApplicationDocumentId',
    'id', 'Id',
  );
}

function savedAgreementValidation(document, { agentCustomerId, applicationProductDetailsId, schedule }) {
  if (!document) return 'No saved Loan Agreement was found for this application.';
  const returnedType = readValue(document, 'documentType', 'DocumentType', 'documentTypeCode', 'DocumentTypeCode');
  if (String(returnedType || '').trim().toUpperCase() !== 'LOAN_AGREEMENT') {
    return 'The saved document is not a Loan Agreement.';
  }
  const returnedCustomer = readValue(document, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  if (returnedCustomer != null && String(returnedCustomer) !== String(agentCustomerId)) {
    return 'The saved Loan Agreement belongs to another customer.';
  }
  const returnedProduct = readValue(document, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  if (returnedProduct == null || String(returnedProduct) !== String(applicationProductDetailsId)) {
    return 'The saved Loan Agreement does not belong to the selected application product.';
  }
  const active = readValue(document, 'isActive', 'IsActive');
  if (active != null && String(active).toLowerCase() !== 'true') {
    return 'The saved Loan Agreement is inactive.';
  }
  const currentSchedule = scheduleIdentity(schedule);
  const savedScheduleId = readValue(
    document,
    'operationsRepaymentScheduleId', 'OperationsRepaymentScheduleId',
    'repaymentScheduleId', 'RepaymentScheduleId',
  );
  const savedScheduleVersion = readValue(document, 'scheduleVersion', 'ScheduleVersion');
  if (savedScheduleId == null || savedScheduleVersion == null
    || String(savedScheduleId) !== String(currentSchedule.id)
    || String(savedScheduleVersion) !== String(currentSchedule.version)) {
    return 'The saved Loan Agreement is not linked to the current active repayment schedule.';
  }
  return '';
}

function uniqueMessages(values) {
  return [...new Set((values || []).filter(Boolean))];
}

function ValidationSummary({ validation, fallbackMessages = [] }) {
  const blocking = uniqueMessages(validation?.blockingBlockers || validation?.blockers || fallbackMessages);
  const authorization = uniqueMessages(validation?.authorizationBlockers);
  if (!blocking.length && !authorization.length) return null;

  return (
    <div className="operations-loan-agreement-actions__validation-summary">
      {blocking.length > 0 && (
        <div>
          <strong>Generation blockers</strong>
          <ul>{blocking.map((message) => <li key={`blocking-${message}`}>{message}</li>)}</ul>
        </div>
      )}
      {authorization.length > 0 && (
        <div>
          <strong>Authorization</strong>
          <ul>{authorization.map((message) => <li key={`authorization-${message}`}>{message}</li>)}</ul>
        </div>
      )}
    </div>
  );
}

function agreementTypeLabel(kind) {
  return kind === 'secured'
    ? 'Secured Loan Agreement'
    : kind === 'unsecured'
      ? 'Unsecured Loan Agreement'
      : 'Agreement type unavailable';
}

function savedAgreementKind(document) {
  const value = readValue(
    document,
    'agreementKind', 'AgreementKind',
    'loanAgreementKind', 'LoanAgreementKind',
    'agreementType', 'AgreementType',
  );
  const normalized = String(value || '').trim().toUpperCase().replace(/[\s_-]+/g, '');
  if (normalized === 'SEC' || normalized === 'SECHOUS' || normalized === 'SECURED' || normalized === 'SECUREDLOANAGREEMENT') {
    return 'secured';
  }
  if (normalized === 'UNSEC' || normalized === 'UNSECURED' || normalized === 'UNSECUREDLOANAGREEMENT') {
    return 'unsecured';
  }
  return null;
}

function agreementFileLabel(kind) {
  return kind === 'secured' ? 'Secured' : kind === 'unsecured' ? 'Unsecured' : 'Unresolved';
}

export default function LoanAgreementActions({
  application,
  agentCustomerId,
  applicationProductDetailsId,
  schedule,
  scheduleRevision,
  scheduleFreshnessContext,
  kfsStatus,
  kfsDocument,
  uploadedBy,
  dependencyKey,
  canGenerate,
  readOnly = false,
}) {
  const [state, setState] = useState({
    status: 'idle',
    error: '',
    validation: null,
    blob: null,
    previewUrl: '',
    fileName: '',
    modalOpen: false,
    blobSource: '',
    savedDocument: null,
    savedMetadataStatus: 'idle',
  });
  const [classificationState, setClassificationState] = useState({
    status: 'idle',
    kind: null,
    classification: null,
    snapshot: null,
    error: '',
    blockers: [],
  });
  const [classificationRetry, setClassificationRetry] = useState(0);
  const [metadataRetry, setMetadataRetry] = useState(0);
  const requestRef = useRef(0);
  const documentMetadataRequestRef = useRef(0);
  const classificationRequestRef = useRef(0);
  const classificationPromiseRef = useRef({ key: '', promise: null });
  const objectUrlRef = useRef(null);

  const customerCode = String(readValue(application, 'customerCode', 'CustomerCode', 'agentCustomerCode', 'AgentCustomerCode') || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_');
  const applicationLoanProductId = readValue(application, 'loanProductId', 'LoanProductId');
  const scheduleKey = scheduleIdentity(schedule);
  const identityKey = useMemo(() => [
    agentCustomerId || '',
    applicationProductDetailsId || '',
    scheduleKey.id || '',
    scheduleKey.version || '',
    dependencyKey || '',
  ].join('|'), [agentCustomerId, applicationProductDetailsId, dependencyKey, scheduleKey.id, scheduleKey.version]);
  const classificationKey = useMemo(() => [
    agentCustomerId || '',
    applicationProductDetailsId || '',
    applicationLoanProductId || '',
  ].join('|'), [agentCustomerId, applicationLoanProductId, applicationProductDetailsId]);

  const revokePreview = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  };

  useEffect(() => {
    requestRef.current += 1;
    const metadataRequestId = ++documentMetadataRequestRef.current;
    revokePreview();
    setState({
      status: 'idle', error: '', validation: null, blob: null, previewUrl: '', fileName: '', modalOpen: false,
      blobSource: '', savedDocument: null, savedMetadataStatus: 'loading',
    });
    if (!positiveId(agentCustomerId) || !positiveId(applicationProductDetailsId)) {
      setState((current) => ({ ...current, savedMetadataStatus: 'idle' }));
      return undefined;
    }
    approvalDocumentService.getApplicationDocument(applicationProductDetailsId, 'LOAN_AGREEMENT')
      .then((document) => {
        if (metadataRequestId !== documentMetadataRequestRef.current) return;
        if (!document) {
          setState((current) => ({ ...current, savedMetadataStatus: 'missing' }));
          return;
        }
        const metadataError = savedAgreementValidation(document, { agentCustomerId, applicationProductDetailsId, schedule });
        setState((current) => ({
          ...current,
          status: metadataError ? 'idle' : 'saved',
          error: metadataError || '',
          savedDocument: document,
          fileName: readValue(document, 'fileName', 'FileName', 'originalFileName', 'OriginalFileName') || 'Loan_Agreement_DRAFT.pdf',
          savedMetadataStatus: metadataError ? 'stale' : 'ready',
        }));
      })
      .catch((error) => {
        if (metadataRequestId !== documentMetadataRequestRef.current) return;
        setState((current) => ({
          ...current,
          savedMetadataStatus: 'error',
          error: error?.response?.status === 401 || error?.response?.status === 403
            ? 'Saved Loan Agreement access is unauthorized.'
            : 'Unable to load the saved Loan Agreement status.',
        }));
      });
    return () => {
      requestRef.current += 1;
      documentMetadataRequestRef.current += 1;
      revokePreview();
    };
  }, [agentCustomerId, applicationProductDetailsId, identityKey, metadataRetry]);

  useEffect(() => {
    const requestId = ++classificationRequestRef.current;
    let active = true;
    if (!canGenerate) {
      setClassificationState({
        status: 'idle',
        kind: null,
        classification: null,
        snapshot: null,
        error: '',
        blockers: [],
      });
      return () => {
        active = false;
      };
    }
    if (!agentCustomerId || !applicationProductDetailsId) {
      setClassificationState({
        status: 'unavailable',
        kind: null,
        classification: null,
        snapshot: null,
        error: 'Customer and application product identity are required to resolve the agreement type.',
        blockers: ['Customer and application product identity are required to resolve the agreement type.'],
      });
      return () => {
        active = false;
      };
    }

    setClassificationState((current) => ({ ...current, status: 'loading', error: '' }));
    const requestKey = `${classificationKey}|${classificationRetry}`;
    if (classificationPromiseRef.current.key !== requestKey || !classificationPromiseRef.current.promise) {
      classificationPromiseRef.current = {
        key: requestKey,
        promise: resolveLoanAgreementClassification({
          application,
          agentCustomerId,
          applicationProductDetailsId,
        }),
      };
    }
    classificationPromiseRef.current.promise.then((result) => {
      if (!active || requestId !== classificationRequestRef.current) return;
      setClassificationState({
        status: result?.status === 'ready' ? 'ready' : 'error',
        kind: result?.kind || null,
        classification: result?.classification || null,
        snapshot: result?.status === 'ready' ? result : null,
        error: 'The authoritative loan classification could not be resolved.',
        blockers: result?.blockers || [],
      });
    }).catch((error) => {
      if (!active || requestId !== classificationRequestRef.current) return;
      setClassificationState({
        status: 'error',
        kind: null,
        classification: null,
        snapshot: null,
        error: error?.message || 'The authoritative loan classification could not be resolved.',
        blockers: [error?.message || 'The authoritative loan classification could not be resolved.'],
      });
    });

    return () => {
      active = false;
      classificationRequestRef.current += 1;
    };
  }, [agentCustomerId, application, applicationProductDetailsId, canGenerate, classificationKey, classificationRetry]);

  const handleGenerate = async () => {
    if (readOnly || !canGenerate || state.status === 'loading' || state.status === 'saving') return;
    if (classificationState.status !== 'ready' || !classificationState.snapshot) {
      setState((current) => ({
        ...current,
        status: 'error',
        error: classificationState.error || 'The authoritative loan classification is not available.',
      }));
      return;
    }
    const requestId = ++requestRef.current;
    const existingDocument = state.savedDocument;
    revokePreview();
    setState((current) => ({
      ...current,
      status: 'loading', error: '', validation: null, blob: null, previewUrl: '', fileName: '', modalOpen: false,
      blobSource: '', savedDocument: existingDocument, savedMetadataStatus: current.savedMetadataStatus,
    }));
    try {
      const resolverResult = await buildLoanAgreementPayload({
        application,
        agentCustomerId,
        applicationProductDetailsId,
        schedule,
        scheduleRevision,
        scheduleFreshnessContext,
        kfsStatus,
        kfsDocument,
        classificationSnapshot: classificationState.snapshot,
      });
      if (requestId !== requestRef.current) return;
      const kind = resolverResult?.kind;
      const resolvedCustomerCode = String(resolverResult?.fields?.customerCode || customerCode || '').trim()
        .replace(/[^A-Za-z0-9_-]+/g, '_');
      const fileName = `${agreementFileLabel(kind)}_Loan_Agreement_${resolvedCustomerCode || 'CUSTOMER_CODE_UNAVAILABLE'}_DRAFT.pdf`;
      const generated = await generateLoanAgreementPdf(resolverResult, {
        fileName,
        allowDraft: true,
        lenderIdentity: resolverResult?.lenderIdentity || null,
      });
      if (requestId !== requestRef.current) return;
      if (!generated?.pdfBlob || !generated?.validation?.canGenerate) {
        setState({
          status: 'error',
          error: 'The Loan Agreement could not be generated from the current authoritative data.',
          validation: generated?.validation || resolverResult,
          blob: null,
          previewUrl: '',
          fileName: '',
          modalOpen: false,
        });
        return;
      }
      const previewUrl = URL.createObjectURL(generated.pdfBlob);
      objectUrlRef.current = previewUrl;
      setState({
        status: 'saving',
        error: '',
        validation: generated.validation,
        blob: generated.pdfBlob,
        previewUrl,
        fileName: generated.fileName || fileName,
        modalOpen: false,
        blobSource: 'local',
        savedDocument: existingDocument,
        savedMetadataStatus: existingDocument ? 'stale' : 'missing',
      });
      const persisted = await approvalDocumentService.uploadApplicationDocument({
        pdf: generated.pdfBlob,
        fileName: generated.fileName || fileName,
        applicationProductDetailsId,
        agentCustomerId,
        customerCode: resolvedCustomerCode,
        documentType: 'LOAN_AGREEMENT',
        uploadedBy,
        operationsRepaymentScheduleId: scheduleKey.id,
        scheduleVersion: scheduleKey.version,
        existingDocumentId: documentId(existingDocument),
      });
      const persistenceError = savedAgreementValidation(persisted, { agentCustomerId, applicationProductDetailsId, schedule });
      if (persistenceError) throw new Error(persistenceError);
      revokePreview();
      setState((current) => ({
        ...current,
        status: 'saved',
        error: '',
        blob: null,
        previewUrl: '',
        blobSource: 'saved',
        modalOpen: false,
        savedDocument: persisted,
        fileName: readValue(persisted, 'fileName', 'FileName', 'originalFileName', 'OriginalFileName') || generated.fileName || fileName,
        savedMetadataStatus: 'ready',
      }));
    } catch (error) {
      if (requestId !== requestRef.current) return;
      setState((current) => ({
        ...current,
        status: current.blob && current.blobSource === 'local' ? 'local-ready' : 'error',
        error: current.blob && current.blobSource === 'local'
          ? `Generated locally, but the Loan Agreement was not saved: ${error?.message || 'Persistence failed.'}`
          : (error?.message || 'Unable to generate the Loan Agreement draft.'),
      }));
    }
  };

  const loadSavedBlob = async (openPreview = false) => {
    const savedId = documentId(state.savedDocument);
    if (!savedId) return;
    const requestId = ++requestRef.current;
    try {
      const response = await operationsApplicationService.downloadExistingApplicationDocument(savedId);
      if (requestId !== requestRef.current) return;
      const blob = response?.data || response;
      if (!blob) throw new Error('The saved Loan Agreement file is unavailable.');
      revokePreview();
      const previewUrl = URL.createObjectURL(blob);
      objectUrlRef.current = previewUrl;
      setState((current) => ({ ...current, blob, previewUrl, blobSource: 'saved', modalOpen: openPreview, status: 'saved', error: '' }));
      return { blob, previewUrl };
    } catch (error) {
      if (requestId !== requestRef.current) return null;
      setState((current) => ({ ...current, error: error?.message || 'Unable to download the saved Loan Agreement.' }));
      return null;
    }
  };

  const handleView = async () => {
    if (state.blob && state.previewUrl && (state.status === 'saved' || state.status === 'local-ready')) {
      setState((current) => ({ ...current, modalOpen: true }));
      return;
    }
    if (state.status === 'saved') await loadSavedBlob(true);
  };

  const handleDownload = async () => {
    let preview = state.blob && state.previewUrl ? { blob: state.blob, previewUrl: state.previewUrl } : null;
    if (!preview && state.status === 'saved') preview = await loadSavedBlob(false);
    if (!preview) return;
    const link = document.createElement('a');
    link.href = preview.previewUrl;
    link.download = state.fileName || 'Loan_Agreement_DRAFT.pdf';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleRetry = () => {
    if (readOnly || state.savedMetadataStatus === 'error') {
      setMetadataRetry((value) => value + 1);
      return;
    }
    handleGenerate();
  };

  const canUsePdf = state.status === 'saved' || state.status === 'local-ready';
  const savedKind = state.savedMetadataStatus === 'ready' && state.savedDocument
    ? savedAgreementKind(state.savedDocument)
    : null;
  const agreementTypeText = state.savedMetadataStatus === 'ready' && state.savedDocument
    ? (savedKind ? agreementTypeLabel(savedKind) : 'Loan Agreement type unavailable')
    : classificationState.status === 'loading'
      ? 'Resolving…'
      : classificationState.status === 'idle'
        ? 'Awaiting prerequisites…'
        : agreementTypeLabel(classificationState.kind);
  const statusLabel = state.status === 'saving'
    ? 'Saving…'
    : state.status === 'saved'
      ? 'Saved'
      : state.status === 'local-ready'
        ? 'Generated locally - not saved'
        : '';

  return (
    <>
      <section className="operations-loan-agreement-actions" aria-labelledby="operations-loan-agreement-title">
        <div className="operations-loan-agreement-actions__top">
          <div className="operations-loan-agreement-actions__heading">
            <div>
              <h3 id="operations-loan-agreement-title">Loan Agreement</h3>
              <p className="operations-loan-agreement-actions__type" role="status">
                Agreement type:{' '}
                <strong>
                  {agreementTypeText}
                </strong>
              </p>
              {statusLabel && <p className="operations-loan-agreement-actions__status" role="status">{statusLabel}</p>}
            </div>
          </div>
          <div className="operations-loan-agreement-actions__buttons">
            {!readOnly && (
              <button type="button" className="operations-repayment-button operations-repayment-button--primary" onClick={handleGenerate} disabled={!canGenerate || state.status === 'loading' || state.status === 'saving' || classificationState.status !== 'ready'}>
                <FileText size={15} aria-hidden="true" />
                {state.status === 'loading' ? 'Generating…' : 'Generate Agreement'}
              </button>
            )}
            <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={handleView} disabled={!canUsePdf}>
              <Eye size={15} aria-hidden="true" /> View
            </button>
            <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={handleDownload} disabled={!canUsePdf}>
              <Download size={15} aria-hidden="true" /> Download
            </button>
          </div>
        </div>
        {classificationState.status === 'error' && (
          <div className="operations-loan-agreement-actions__message operations-loan-agreement-actions__message--error" role="alert">
            <span>{classificationState.error}</span>
            <button type="button" onClick={() => setClassificationRetry((value) => value + 1)} disabled={classificationState.status === 'loading'}>
              <RefreshCw size={14} aria-hidden="true" /> Retry
            </button>
          </div>
        )}
        {state.error && (
          <div className="operations-loan-agreement-actions__message operations-loan-agreement-actions__message--error" role="alert">
            <span>{state.error}</span>
              <button type="button" onClick={handleRetry} disabled={state.status === 'loading' || state.status === 'saving' || (!readOnly && (!canGenerate || classificationState.status !== 'ready'))}>
              <RefreshCw size={14} aria-hidden="true" /> Retry
            </button>
          </div>
        )}
        {classificationState.status === 'error' && (
          <ValidationSummary fallbackMessages={classificationState.blockers} />
        )}
        {state.status === 'error' && (
          <ValidationSummary validation={state.validation} />
        )}
        {state.validation?.draft && (state.status === 'saved' || state.status === 'local-ready') && (
          <ValidationSummary validation={state.validation} />
        )}
      </section>

      {state.modalOpen && state.previewUrl && (
        <div className="operations-loan-agreement-preview" role="dialog" aria-modal="true" aria-labelledby="operations-loan-agreement-preview-title">
          <div className="operations-loan-agreement-preview__window">
            <header className="operations-loan-agreement-preview__header">
              <div>
                <h2 id="operations-loan-agreement-preview-title">{agreementTypeLabel(state.validation?.kind || savedKind || classificationState.kind)}</h2>
                <p>{state.fileName}</p>
              </div>
              <button type="button" onClick={() => setState((current) => ({ ...current, modalOpen: false }))} aria-label="Close Loan Agreement preview">
                <X size={18} aria-hidden="true" />
              </button>
            </header>
            <div className="operations-loan-agreement-preview__body">
              <iframe title="Loan Agreement draft preview" src={state.previewUrl} />
            </div>
            <footer className="operations-loan-agreement-preview__footer">
              <button type="button" onClick={handleDownload}><Download size={14} aria-hidden="true" /> Download</button>
              <button type="button" onClick={() => setState((current) => ({ ...current, modalOpen: false }))}>Close</button>
            </footer>
          </div>
        </div>
      )}
    </>
  );
}
