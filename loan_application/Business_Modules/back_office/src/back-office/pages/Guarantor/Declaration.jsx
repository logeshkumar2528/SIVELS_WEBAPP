import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  completeGuarantorDeclaration,
  getGuarantorDeclaration,
} from '../../../../../../Core/src/services/guarantorService';

function value(source, ...keys) {
  for (const key of keys) {
    if (source?.[key] !== undefined && source?.[key] !== null) return source[key];
  }
  return '';
}

function declarationRow(payload) {
  return payload?.data || payload?.value || payload?.result || payload || {};
}

function displayName(guarantor) {
  return value(guarantor, 'fullName', 'FullName', 'guarantorName', 'GuarantorName', 'name', 'Name')
    || [
      value(guarantor, 'firstName', 'FirstName'),
      value(guarantor, 'middleName', 'MiddleName'),
      value(guarantor, 'lastName', 'LastName'),
    ].filter(Boolean).join(' ');
}

const Declaration = forwardRef(function Declaration({ context, guarantor, onSaved, onBack, onDirtyChange, readOnly = false }, ref) {
  const guarantorId = value(guarantor, 'guarantorId', 'GuarantorId', 'GuarantorID');
  const [completed, setCompleted] = useState(false);
  const [otp, setOtp] = useState('');
  const [sent, setSent] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const completionInFlightRef = useRef(false);
  const initialRef = useRef(JSON.stringify({ accepted: false, otp: '', sent: false }));

  useEffect(() => {
    let active = true;
    if (!guarantorId) return undefined;

    setMessage('');
    getGuarantorDeclaration(guarantorId, context)
      .then((payload) => {
        if (!active) return;
        const row = declarationRow(payload);
        const isCompleted = row.declarationCompleted === true || row.DeclarationCompleted === true;
        setCompleted(isCompleted);
        if (isCompleted) {
          setAccepted(false);
          setSent(false);
          setOtp('');
          setMessage('');
          onDirtyChange?.(false);
        }
      })
      .catch((error) => {
        if (active) setMessage(error?.message || 'Unable to load Guarantor declaration.');
      });

    return () => {
      active = false;
    };
  }, [context, guarantorId]);

  useEffect(() => {
    onDirtyChange?.(!completed && JSON.stringify({ accepted, otp, sent }) !== initialRef.current);
  }, [accepted, otp, sent, completed, onDirtyChange]);

  const complete = async () => {
    if (readOnly) return false;
    if (completionInFlightRef.current) return false;
    if (!accepted || !sent || !/^\d{6}$/.test(otp)) {
      setMessage('Accept the declaration and enter the 6-digit OTP.');
      return false;
    }
    if (!guarantorId) {
      setMessage('A saved Guarantor is required before completing the declaration.');
      return false;
    }

    completionInFlightRef.current = true;
    setBusy(true);
    setMessage('');
    try {
      const payload = await completeGuarantorDeclaration(guarantorId, context);
      const row = declarationRow(payload);
      const isCompleted = row.declarationCompleted === true || row.DeclarationCompleted === true;
      if (!isCompleted) {
        setMessage('Declaration completion was not confirmed by the backend.');
        return false;
      }
      setCompleted(true);
      setSent(false);
      setOtp('');
      setAccepted(false);
      setMessage('');
      onDirtyChange?.(false);
      await onSaved?.();
      onBack?.();
      return true;
    } catch (error) {
      setMessage(error?.message || 'Unable to complete Guarantor declaration.');
      return false;
    } finally {
      completionInFlightRef.current = false;
      setBusy(false);
    }
  };

  useImperativeHandle(ref, () => ({
    saveAndContinue: async () => readOnly || completed || complete(),
  }), [completed, accepted, sent, otp, guarantorId, context, readOnly]);

  const name = displayName(guarantor) || 'Not available';
  const mobile = value(guarantor, 'mobileNumber', 'MobileNumber', 'mobile', 'Mobile', 'phoneNumber', 'PhoneNumber') || 'Not available';
  const otpReady = sent && /^\d{6}$/.test(otp);

  return (
    <div className="bo-guarantor-declaration">
      <div className="bo-guarantor-wizard__section-head">
        <h2>Declaration</h2>
        <span className="bo-guarantor-wizard__muted">{completed ? 'Submitted' : 'Pending'}</span>
      </div>

      {message && <div className="bo-guarantor-wizard__banner" role="alert">{message}</div>}

      {completed ? (
        <div className="bo-guarantor-wizard__banner bo-guarantor-wizard__banner--success">
          The Guarantor declaration is completed and stored by the backend.
        </div>
      ) : readOnly ? (
        <div className="bo-guarantor-wizard__banner">Declaration is not completed.</div>
      ) : (
        <>
          <div className="bo-guarantor-declaration__identity">
            <div className="bo-guarantor-declaration__readonly-field">
              <span>Guarantor Name</span>
              <strong>{name}</strong>
            </div>
            <div className="bo-guarantor-declaration__readonly-field">
              <span>Mobile Number</span>
              <strong>{mobile}</strong>
            </div>
          </div>

          <label className="bo-guarantor-declaration__confirmation">
            <input
              type="checkbox"
              checked={accepted}
              disabled={busy}
              onChange={(event) => setAccepted(event.target.checked)}
            />
            <span>I confirm the Guarantor declaration details are correct.</span>
          </label>

          <div className="bo-guarantor-declaration__otp-row">
            <div className="bo-guarantor-declaration__otp-group">
              {!sent ? (
                <button
                  type="button"
                  className="bo-guarantor-wizard__button bo-guarantor-wizard__button--outline"
                  disabled={busy || !guarantorId || mobile === 'Not available'}
                  onClick={() => {
                    setSent(true);
                    setMessage('OTP sent.');
                  }}
                >
                  Send OTP
                </button>
              ) : (
                <>
                  <input
                    aria-label="Declaration OTP"
                    inputMode="numeric"
                    maxLength={6}
                    value={otp}
                    disabled={busy}
                    placeholder="Enter 6-digit OTP"
                    onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  />
                  <button
                    type="button"
                    className="bo-guarantor-wizard__button bo-guarantor-wizard__button--outline"
                    disabled={busy}
                    onClick={() => {
                      setOtp('');
                      setMessage('OTP sent.');
                    }}
                  >
                    Resend OTP
                  </button>
                </>
              )}
            </div>
            {sent && <span className="bo-guarantor-declaration__otp-hint">OTP sent to {mobile}</span>}
          </div>

          <div className="bo-guarantor-declaration__submit-row">
            <button
              type="button"
              className="bo-guarantor-wizard__button bo-guarantor-wizard__button--primary"
              disabled={busy || !accepted || !otpReady}
              onClick={complete}
            >
              {busy ? 'Submitting…' : 'Submit'}
            </button>
          </div>
        </>
      )}
    </div>
  );
});

export default Declaration;
