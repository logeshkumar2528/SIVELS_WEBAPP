import { Download, Eye, FileText, RefreshCw, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  buildLoanAgreementPayload,
  generateLoanAgreementPdf,
} from '../index';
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

function blockerText(validation) {
  return (validation?.blockers || []).filter(Boolean).join(' ');
}

function displayKind(kind) {
  return kind === 'secured' ? 'Secured' : kind === 'unsecured' ? 'Unsecured' : 'Unresolved';
}

export default function LoanAgreementActions({
  application,
  agentCustomerId,
  applicationProductDetailsId,
  schedule,
  kfsStatus,
  kfsDocument,
  dependencyKey,
  canGenerate,
}) {
  const [state, setState] = useState({
    status: 'idle',
    error: '',
    validation: null,
    blob: null,
    previewUrl: '',
    fileName: '',
    modalOpen: false,
  });
  const requestRef = useRef(0);
  const objectUrlRef = useRef(null);

  const customerCode = String(readValue(application, 'customerCode', 'CustomerCode', 'agentCustomerCode', 'AgentCustomerCode') || '')
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, '_');
  const scheduleKey = scheduleIdentity(schedule);
  const identityKey = useMemo(() => [
    agentCustomerId || '',
    applicationProductDetailsId || '',
    scheduleKey.id || '',
    scheduleKey.version || '',
    dependencyKey || '',
  ].join('|'), [agentCustomerId, applicationProductDetailsId, dependencyKey, scheduleKey.id, scheduleKey.version]);

  const revokePreview = () => {
    if (objectUrlRef.current) {
      URL.revokeObjectURL(objectUrlRef.current);
      objectUrlRef.current = null;
    }
  };

  useEffect(() => {
    requestRef.current += 1;
    revokePreview();
    setState({ status: 'idle', error: '', validation: null, blob: null, previewUrl: '', fileName: '', modalOpen: false });
    return () => {
      requestRef.current += 1;
      revokePreview();
    };
  }, [identityKey]);

  const handleGenerate = async () => {
    if (!canGenerate || state.status === 'loading') return;
    const requestId = ++requestRef.current;
    revokePreview();
    setState({ status: 'loading', error: '', validation: null, blob: null, previewUrl: '', fileName: '', modalOpen: false });
    try {
      const resolverResult = await buildLoanAgreementPayload({
        application,
        agentCustomerId,
        applicationProductDetailsId,
        schedule,
        kfsStatus,
        kfsDocument,
      });
      if (requestId !== requestRef.current) return;
      const kind = resolverResult?.kind;
      const fileName = `${displayKind(kind)}_Loan_Agreement_${customerCode || 'UNKNOWN_CUSTOMER'}_DRAFT.pdf`;
      const generated = await generateLoanAgreementPdf(resolverResult, { fileName, allowDraft: true });
      if (requestId !== requestRef.current) return;
      if (!generated?.pdfBlob || !generated?.validation?.canGenerate) {
        setState({
          status: 'error',
          error: blockerText(generated?.validation) || 'The Loan Agreement could not be generated from the current authoritative data.',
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
        status: 'ready',
        error: '',
        validation: generated.validation,
        blob: generated.pdfBlob,
        previewUrl,
        fileName: generated.fileName || fileName,
        modalOpen: false,
      });
    } catch (error) {
      if (requestId !== requestRef.current) return;
      setState({
        status: 'error',
        error: error?.message || 'Unable to generate the Loan Agreement draft.',
        validation: null,
        blob: null,
        previewUrl: '',
        fileName: '',
        modalOpen: false,
      });
    }
  };

  const handleDownload = () => {
    if (!state.blob || !state.previewUrl || state.status !== 'ready') return;
    const link = document.createElement('a');
    link.href = state.previewUrl;
    link.download = state.fileName;
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  return (
    <>
      <section className="operations-loan-agreement-actions" aria-labelledby="operations-loan-agreement-title">
        <div className="operations-loan-agreement-actions__heading">
          <div>
            <h3 id="operations-loan-agreement-title">Loan Agreement</h3>
            <p>Generate a local draft from the current master-driven application data. No document is saved.</p>
          </div>
          {state.validation?.draft && <span className="operations-loan-agreement-actions__draft-badge">Draft only</span>}
        </div>
        <div className="operations-loan-agreement-actions__buttons">
          <button type="button" className="operations-repayment-button operations-repayment-button--primary" onClick={handleGenerate} disabled={!canGenerate || state.status === 'loading'}>
            <FileText size={15} aria-hidden="true" />
            {state.status === 'loading' ? 'Generating…' : 'Generate Agreement'}
          </button>
          <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={() => setState((current) => ({ ...current, modalOpen: true }))} disabled={state.status !== 'ready'}>
            <Eye size={15} aria-hidden="true" /> View
          </button>
          <button type="button" className="operations-repayment-button operations-repayment-button--secondary" onClick={handleDownload} disabled={state.status !== 'ready'}>
            <Download size={15} aria-hidden="true" /> Download
          </button>
        </div>
        {state.status === 'error' && (
          <div className="operations-loan-agreement-actions__message operations-loan-agreement-actions__message--error" role="alert">
            <span>{state.error}</span>
            <button type="button" onClick={handleGenerate} disabled={!canGenerate || state.status === 'loading'}>
              <RefreshCw size={14} aria-hidden="true" /> Retry
            </button>
          </div>
        )}
        {state.validation?.draft && state.status === 'ready' && (
          <div className="operations-loan-agreement-actions__message operations-loan-agreement-actions__message--warning" role="status">
            DRAFT - NOT FOR EXECUTION. {blockerText(state.validation) || 'Production prerequisites remain unresolved.'}
          </div>
        )}
      </section>

      {state.modalOpen && state.previewUrl && (
        <div className="operations-loan-agreement-preview" role="dialog" aria-modal="true" aria-labelledby="operations-loan-agreement-preview-title">
          <div className="operations-loan-agreement-preview__window">
            <header className="operations-loan-agreement-preview__header">
              <div>
                <h2 id="operations-loan-agreement-preview-title">{displayKind(state.validation?.kind)} Loan Agreement</h2>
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
