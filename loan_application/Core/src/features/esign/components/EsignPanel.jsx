import React, { useCallback, useEffect, useRef, useState } from 'react';
import esignService, {
  ESIGN_DOCUMENT_TYPES,
  ESIGN_MODE_EMSIGNER,
  triggerBlobDownload,
} from '../services/esignService';
import './EsignPanel.css';

const POLL_INTERVAL_MS = 20000;

function normalizeStatus(status) {
  if (!status) return '';
  const s = String(status).trim();
  if (/^completed$/i.test(s)) return 'Completed';
  if (/^cancelled$/i.test(s)) return 'Cancelled';
  if (/^signed$/i.test(s)) return 'Signed';
  if (/^initiated$/i.test(s)) return 'Initiated';
  return s;
}

function getStatusBadgeClass(status) {
  switch (normalizeStatus(status)) {
    case 'Completed':
      return 'esign-badge esign-badge--completed';
    case 'Signed':
      return 'esign-badge esign-badge--signed';
    case 'Initiated':
      return 'esign-badge esign-badge--initiated';
    case 'Cancelled':
      return 'esign-badge esign-badge--cancelled';
    default:
      return 'esign-badge esign-badge--idle';
  }
}

function extractErrorPayload(err) {
  const status = err?.response?.status;
  const data = err?.response?.data || {};
  const baseMessage =
    (typeof data === 'string' && data) ||
    data?.message ||
    data?.Message ||
    data?.title ||
    err?.message ||
    'Request failed. Please try again.';
  const traceId = data?.traceId || data?.TraceId;
  const message = traceId ? `${baseMessage} (Trace ID: ${traceId})` : baseMessage;
  return { status, data, message };
}

export default function EsignPanel({
  agentCustomerId,
  applicationProductDetailsId,
  defaultDocumentType = ESIGN_DOCUMENT_TYPES.APPLICATION_PDF,
  allowDocumentTypeSwitch = false,
  onEnsureSavedDocument,
  fileNamePrefix = 'Signed_Application',
  canMutate = true,
  beforeMutation,
}) {
  const [documentType, setDocumentType] = useState(defaultDocumentType);
  const [sendSms, setSendSms] = useState(false);
  const [statusData, setStatusData] = useState(null);
  const [signers, setSigners] = useState([]);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [busyAction, setBusyAction] = useState('');
  const [errorBanner, setErrorBanner] = useState('');
  const [infoBanner, setInfoBanner] = useState('');
  const [conflictActive, setConflictActive] = useState(false);
  const [missingSigners, setMissingSigners] = useState([]);

  const pollTimerRef = useRef(null);

  const normalizedStatus = normalizeStatus(statusData?.status);
  const isActiveStatus = normalizedStatus === 'Initiated' || normalizedStatus === 'Signed';
  const isCompleted = normalizedStatus === 'Completed';
  const loanEsignRequestId = statusData?.loanEsignRequestId ?? statusData?.LoanEsignRequestId;

  const ensureMutationAllowed = useCallback(async () => {
    if (canMutate !== true) {
      setErrorBanner('e-Sign changes are not authorized for this application.');
      return false;
    }
    try {
      if (typeof beforeMutation === 'function') await beforeMutation();
      return true;
    } catch (err) {
      setErrorBanner(err?.message || 'e-Sign changes are not authorized for this application.');
      return false;
    }
  }, [beforeMutation, canMutate]);

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  const fetchStatus = useCallback(
    async ({ silent = false } = {}) => {
      if (!agentCustomerId) return null;
      if (!silent) setLoadingStatus(true);
      try {
        const res = await esignService.getEsignStatus(agentCustomerId);
        if (res && typeof res === 'object') {
          setStatusData(res);
          if (Array.isArray(res.signers) && res.signers.length > 0) {
            setSigners(res.signers);
          }
          const st = normalizeStatus(res.status);
          if (st === 'Completed' || st === 'Cancelled') {
            stopPolling();
          }
        }
        return res;
      } catch (err) {
        const { status } = extractErrorPayload(err);
        if (status === 404) {
          setStatusData(null);
        } else if (!silent) {
          setErrorBanner(extractErrorPayload(err).message);
        }
        return null;
      } finally {
        if (!silent) setLoadingStatus(false);
      }
    },
    [agentCustomerId, stopPolling]
  );

  // Initial status fetch on mount / customer change
  useEffect(() => {
    if (!agentCustomerId) return;
    fetchStatus({ silent: true });
    return () => stopPolling();
  }, [agentCustomerId, fetchStatus, stopPolling]);

  // Poll every 20s while status is Initiated or Signed
  useEffect(() => {
    stopPolling();
    if (!agentCustomerId || !isActiveStatus) return undefined;

    pollTimerRef.current = setInterval(() => {
      fetchStatus({ silent: true });
    }, POLL_INTERVAL_MS);

    return () => stopPolling();
  }, [agentCustomerId, isActiveStatus, fetchStatus, stopPolling]);

  const handleInitiate = async (signerOverrides = []) => {
    if (!agentCustomerId || !applicationProductDetailsId) {
      setErrorBanner('Application details are incomplete for e-Sign.');
      return;
    }
    if (!await ensureMutationAllowed()) return;
    setBusyAction('initiate');
    setErrorBanner('');
    setInfoBanner('');
    setConflictActive(false);

    try {
      if (typeof onEnsureSavedDocument === 'function') {
        await onEnsureSavedDocument();
      }

      const result = await esignService.initiateEsign({
        agentCustomerId,
        applicationProductDetailsId,
        documentType,
        modeOfSignature: ESIGN_MODE_EMSIGNER,
        sendSms,
        signers: signerOverrides,
      });

      setMissingSigners([]);
      setStatusData({
        ...(result || {}),
        status: result?.status || 'Initiated',
      });
      if (Array.isArray(result?.signers)) {
        setSigners(result.signers);
      }
      setInfoBanner(
        'e-Sign initiated. EmSigner has emailed the signing link to the signer(s) in serial order.'
      );
    } catch (err) {
      const { status, data, message } = extractErrorPayload(err);

      if (status === 400 && Array.isArray(data?.missingSigners) && data.missingSigners.length > 0) {
        setMissingSigners(
          data.missingSigners.map((s) => {
            const seq = s.applicantSequence ?? s.ApplicantSequence ?? 0;
            const prev = signerOverrides.find((o) => Number(o.applicantSequence) === Number(seq)) || {};
            return {
              applicantSequence: seq,
              label:
                s.label ??
                s.Label ??
                s.signer ??
                s.Signer ??
                (seq === 0 ? 'Applicant' : `Co-Applicant ${seq}`),
              email: s.email ?? s.Email ?? prev.email ?? '',
              mobile: s.mobile ?? s.Mobile ?? prev.mobile ?? '',
              needsEmail: typeof s.hasEmail === 'boolean' ? !s.hasEmail : undefined,
              needsMobile: typeof s.hasMobile === 'boolean' ? !s.hasMobile : undefined,
            };
          })
        );
        setErrorBanner(
          'Some signers are missing email or mobile details. Fill them below and retry.'
        );
      } else if (status === 400 && (data?.hasEmail === false || data?.hasMobile === false)) {
        const existing = signerOverrides.find((s) => Number(s.applicantSequence) === 0) || {};
        setMissingSigners([
          {
            applicantSequence: 0,
            label: 'Applicant',
            email: existing.email || '',
            mobile: existing.mobile || '',
            needsEmail: data.hasEmail === false,
            needsMobile: data.hasMobile === false,
          },
        ]);
        const missingFields = [
          data.hasEmail === false ? 'email' : null,
          data.hasMobile === false ? 'mobile' : null,
        ].filter(Boolean).join(' and ');
        setErrorBanner(`Applicant ${missingFields} is missing. Enter it below and retry.`);
      } else if (status === 400 && (data?.duplicateEmails || /duplicate/i.test(message))) {
        setErrorBanner(
          'Duplicate email addresses found. Each signer must have a unique email address.'
        );
      } else if (status === 409) {
        setConflictActive(true);
        setErrorBanner(
          'An active e-Sign request already exists for this application. You can view its status or cancel and restart.'
        );
      } else {
        setErrorBanner(message);
      }
    } finally {
      setBusyAction('');
    }
  };

  const handleMissingSignerChange = (index, field, value) => {
    setMissingSigners((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
  };

  const handleRetryWithSigners = (e) => {
    e.preventDefault();
    const overrides = missingSigners.map((s) => {
      const override = { applicantSequence: Number(s.applicantSequence) };
      const email = String(s.email || '').trim();
      const mobile = String(s.mobile || '').trim();
      if (email) override.email = email;
      if (mobile) override.mobile = mobile;
      return override;
    });
    handleInitiate(overrides);
  };

  const handleResendSms = async () => {
    if (!loanEsignRequestId) return;
    if (!await ensureMutationAllowed()) return;
    setBusyAction('sms');
    setErrorBanner('');
    setInfoBanner('');
    try {
      await esignService.resendEsignSms(loanEsignRequestId);
      setInfoBanner('SMS short link resent to Applicant.');
    } catch (err) {
      setErrorBanner(extractErrorPayload(err).message);
    } finally {
      setBusyAction('');
    }
  };

  const handleCancel = async ({ restartAfter = false } = {}) => {
    if (!agentCustomerId) return;
    if (!await ensureMutationAllowed()) return;
    setBusyAction('cancel');
    setErrorBanner('');
    setInfoBanner('');
    try {
      await esignService.cancelEsign(agentCustomerId, applicationProductDetailsId);
      stopPolling();
      setConflictActive(false);
      setStatusData((prev) => (prev ? { ...prev, status: 'Cancelled' } : { status: 'Cancelled' }));
      if (restartAfter) {
        setBusyAction('');
        await handleInitiate([]);
        return;
      }
      setInfoBanner('Active e-Sign request cancelled.');
    } catch (err) {
      setErrorBanner(extractErrorPayload(err).message);
    } finally {
      setBusyAction('');
    }
  };

  const handleDownloadSigned = async () => {
    if (!agentCustomerId) return;
    setBusyAction('download');
    setErrorBanner('');
    try {
      let blob = null;
      try {
        blob = await esignService.downloadSignedPdf(agentCustomerId);
      } catch {
        blob = await esignService.downloadSavedSignedDocument(
          applicationProductDetailsId,
          documentType
        );
      }
      if (!blob) {
        throw new Error('Signed PDF is not available yet.');
      }
      triggerBlobDownload(blob, `${fileNamePrefix}_${agentCustomerId}_Signed.pdf`);
    } catch (err) {
      setErrorBanner(extractErrorPayload(err).message);
    } finally {
      setBusyAction('');
    }
  };

  if (!agentCustomerId || !applicationProductDetailsId) return null;

  return (
    <section className="esign-panel" data-cm-bypass-lock>
      <div className="esign-panel__header">
        <div className="esign-panel__title-group">
          <h3 className="esign-panel__title">e-Sign</h3>
          <span className={getStatusBadgeClass(normalizedStatus)}>
            {normalizedStatus || 'Not Initiated'}
          </span>
        </div>

        <div className="esign-panel__controls">
          {allowDocumentTypeSwitch && (
            <select
              className="esign-select"
              value={documentType}
              onChange={(e) => setDocumentType(e.target.value)}
              disabled={Boolean(busyAction) || isActiveStatus}
              aria-label="Document type for e-Sign"
            >
              <option value={ESIGN_DOCUMENT_TYPES.APPLICATION_PDF}>Application PDF</option>
              <option value={ESIGN_DOCUMENT_TYPES.SANCTION_LETTER}>Sanction Letter</option>
            </select>
          )}

          {canMutate === true && (
            <>
              <label className="esign-checkbox">
                <input
                  type="checkbox"
                  checked={sendSms}
                  onChange={(e) => setSendSms(e.target.checked)}
                  disabled={Boolean(busyAction) || isActiveStatus}
                />
                <span>Send SMS to Applicant</span>
              </label>

              <button
                type="button"
                className="esign-btn esign-btn--primary"
                onClick={() => handleInitiate([])}
                disabled={Boolean(busyAction) || isActiveStatus}
              >
                {busyAction === 'initiate' ? 'Initiating...' : 'Send for e-Sign'}
              </button>
            </>
          )}

          <button
            type="button"
            className="esign-btn esign-btn--secondary"
            onClick={() => fetchStatus()}
            disabled={loadingStatus || Boolean(busyAction)}
          >
            {loadingStatus ? 'Refreshing...' : 'Refresh Status'}
          </button>

          {canMutate === true && isActiveStatus && loanEsignRequestId && (
            <button
              type="button"
              className="esign-btn esign-btn--secondary"
              onClick={handleResendSms}
              disabled={Boolean(busyAction)}
            >
              {busyAction === 'sms' ? 'Sending SMS...' : 'Resend SMS'}
            </button>
          )}

          {canMutate === true && isActiveStatus && (
            <button
              type="button"
              className="esign-btn esign-btn--danger"
              onClick={() => handleCancel({ restartAfter: false })}
              disabled={Boolean(busyAction)}
            >
              {busyAction === 'cancel' ? 'Cancelling...' : 'Cancel'}
            </button>
          )}

          <button
            type="button"
            className="esign-btn esign-btn--success"
            onClick={handleDownloadSigned}
            disabled={!isCompleted || Boolean(busyAction)}
          >
            {busyAction === 'download' ? 'Downloading...' : 'Download Signed Copy'}
          </button>
        </div>
      </div>

      {errorBanner && (
        <div className="esign-alert esign-alert--error" role="alert">
          <span>{errorBanner}</span>
          {conflictActive && canMutate === true && (
            <div className="esign-alert__actions">
              <button
                type="button"
                className="esign-btn esign-btn--secondary"
                onClick={() => {
                  setConflictActive(false);
                  setErrorBanner('');
                  fetchStatus();
                }}
              >
                View Status
              </button>
              <button
                type="button"
                className="esign-btn esign-btn--danger"
                onClick={() => handleCancel({ restartAfter: true })}
                disabled={Boolean(busyAction)}
              >
                Cancel &amp; Restart
              </button>
            </div>
          )}
        </div>
      )}

      {infoBanner && (
        <div className="esign-alert esign-alert--info" role="status">
          {infoBanner}
        </div>
      )}

      {missingSigners.length > 0 && (
        <form className="esign-missing-form" onSubmit={handleRetryWithSigners}>
          <div className="esign-missing-form__title">
            Complete missing signer contact details
          </div>
          {missingSigners.map((signer, index) => (
            <div key={signer.applicantSequence} className="esign-missing-form__row">
              <span className="esign-missing-form__label">{signer.label}</span>
              <input
                type="email"
                required={signer.needsEmail !== false}
                placeholder={signer.needsEmail === false ? 'Email (on file)' : 'Email'}
                value={signer.email}
                onChange={(e) => handleMissingSignerChange(index, 'email', e.target.value)}
              />
              <input
                type="tel"
                required={signer.needsMobile !== false}
                pattern="[0-9]{10}"
                placeholder={signer.needsMobile === false ? 'Mobile (on file)' : 'Mobile'}
                value={signer.mobile}
                onChange={(e) => handleMissingSignerChange(index, 'mobile', e.target.value)}
              />
            </div>
          ))}
          <div className="esign-missing-form__actions">
            <button
              type="submit"
              className="esign-btn esign-btn--primary"
              disabled={busyAction === 'initiate'}
            >
              {busyAction === 'initiate' ? 'Retrying...' : 'Retry e-Sign'}
            </button>
            <button
              type="button"
              className="esign-btn esign-btn--secondary"
              onClick={() => setMissingSigners([])}
            >
              Dismiss
            </button>
          </div>
        </form>
      )}

      {signers.length > 0 && (
        <div className="esign-signers">
          <div className="esign-signers__title">Signing Order (Serial)</div>
          <ol className="esign-signers__list">
            {signers
              .slice()
              .sort((a, b) => (a.order ?? a.applicantSequence ?? 0) - (b.order ?? b.applicantSequence ?? 0))
              .map((s) => (
                <li key={s.applicantSequence ?? s.order} className="esign-signers__item">
                  <span className="esign-signers__order">#{s.order ?? (s.applicantSequence ?? 0) + 1}</span>
                  <span className="esign-signers__label">{s.label || `Signer ${s.applicantSequence}`}</span>
                  <span className="esign-signers__meta">{s.email || '—'}</span>
                  <span className="esign-signers__meta">{s.mobile || '—'}</span>
                </li>
              ))}
          </ol>
        </div>
      )}
    </section>
  );
}
