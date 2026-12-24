import { RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getActiveApplicationGuarantor,
  getGuarantorDocuments,
} from '../../../../../../Core/src/services/guarantorService';
import './GuarantorReadOnlyCard.css';

function firstValue(source, ...keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

export default function GuarantorReadOnlyCard({
  agentCustomerId,
  applicationProductDetailsId,
  onViewDetails,
}) {
  const [state, setState] = useState({ status: 'loading', guarantor: null, docs: [], error: '' });
  const requestRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestRef.current;
    const customerId = Number(agentCustomerId);
    const productId = Number(applicationProductDetailsId);
    if (!Number.isInteger(customerId) || customerId <= 0 || !Number.isInteger(productId) || productId <= 0) {
      setState({ status: 'loading', guarantor: null, docs: [], error: '' });
      return;
    }

    setState({ status: 'loading', guarantor: null, docs: [], error: '' });
    try {
      const result = await getActiveApplicationGuarantor({
        agentCustomerId: customerId,
        applicationProductDetailsId: productId,
      });
      if (requestRef.current !== requestId) return;
      if (result.state === 'absent') {
        setState({ status: 'absent', guarantor: null, docs: [], error: '' });
        return;
      }

      const guarantor = result.guarantor;
      const docs = await getGuarantorDocuments({
        guarantorId: guarantor.guarantorId,
        agentCustomerId: customerId,
        applicationProductDetailsId: productId,
      });
      if (requestRef.current !== requestId) return;
      setState({ status: 'available', guarantor, docs, error: '' });
    } catch (error) {
      if (requestRef.current !== requestId) return;
      setState({
        status: 'error',
        guarantor: null,
        docs: [],
        error: error?.message || 'Unable to load Guarantor details.',
      });
    }
  }, [agentCustomerId, applicationProductDetailsId]);

  useEffect(() => {
    load();
    return () => {
      requestRef.current += 1;
    };
  }, [load]);

  if (state.status === 'absent') return null;

  if (state.status === 'error') {
    return (
      <div className="bo-guarantor-entry bo-guarantor-entry--error" role="alert">
        <div className="bo-guarantor-entry-message">{state.error}</div>
        <button type="button" className="bo-guarantor-entry-retry" onClick={load}>
          <RefreshCw size={14} /> Retry
        </button>
      </div>
    );
  }

  if (state.status === 'loading' || !state.guarantor) {
    return (
      <div className="bo-guarantor-entry bo-guarantor-entry--loading" role="status" aria-live="polite">
        <RefreshCw size={15} className="bo-guarantor-entry-spin" /> Loading Guarantor details…
      </div>
    );
  }

  const guarantorName = firstValue(state.guarantor, 'fullName', 'FullName') || 'Name unavailable';
  const relationship = firstValue(
    state.guarantor,
    'relationshipToApplicant',
    'RelationshipToApplicant',
    'relationship',
    'Relationship',
  ) || 'Relationship unavailable';

  return (
    <div className="bo-guarantor-entry">
      <div className="bo-guarantor-entry-icon" aria-hidden="true">
        <ShieldCheck size={18} />
      </div>
      <div className="bo-guarantor-entry-copy">
        <div className="bo-guarantor-entry-title">Guarantor Details</div>
        <div className="bo-guarantor-entry-meta">
          <strong>{guarantorName}</strong>
          <span>{relationship}</span>
          <span>{state.docs.length} uploaded document{state.docs.length === 1 ? '' : 's'}</span>
        </div>
      </div>
      <button
        type="button"
        className="bo-btn bo-btn--outline bo-guarantor-entry-action"
        onClick={onViewDetails}
        disabled={typeof onViewDetails !== 'function'}
      >
        View Details
      </button>
    </div>
  );
}
