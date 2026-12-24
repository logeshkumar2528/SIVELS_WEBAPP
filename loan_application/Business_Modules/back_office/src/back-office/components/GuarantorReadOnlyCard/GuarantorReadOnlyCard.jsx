import { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '../../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../../Core/src/api/apiConfig';

const API_BASE = API_BASE_URL;

function extractList(payload) {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.value)) return payload.value;
  if (Array.isArray(payload?.items)) return payload.items;
  return [];
}

function formatAddress(addr) {
  if (!addr) return '—';
  const parts = [
    addr.addressLine1,
    addr.addressLine2,
    addr.landmark,
    addr.city,
    addr.state,
    addr.pincode,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(', ') : '—';
}

export default function GuarantorReadOnlyCard({
  applicationProductDetailsId,
  canVerifyDocuments = false,
}) {
  const appProdId = Number(applicationProductDetailsId) || 0;
  const [guarantor, setGuarantor] = useState(null);
  const [docs, setDocs] = useState([]);
  const [verifyingId, setVerifyingId] = useState(null);

  const loadDocuments = useCallback(async (guarantorId) => {
    if (!guarantorId) return;
    try {
      const res = await apiFetch(
        `${API_BASE}/customerdocumentproof?guarantorId=${encodeURIComponent(guarantorId)}`
      );
      if (res.ok) {
        const json = await res.json();
        setDocs(extractList(json));
      }
    } catch {
      setDocs([]);
    }
  }, []);

  useEffect(() => {
    if (!appProdId) return;
    let active = true;
    (async () => {
      try {
        const res = await apiFetch(
          `${API_BASE}/ApplicationGuarantor/by-application/${encodeURIComponent(appProdId)}`
        );
        if (!active) return;
        if (res.status === 404 || !res.ok) {
          setGuarantor(null);
          return;
        }
        const dto = await res.json();
        if (!active) return;
        setGuarantor(dto);
        if (dto?.guarantorId) {
          loadDocuments(dto.guarantorId);
        }
      } catch {
        if (active) setGuarantor(null);
      }
    })();
    return () => {
      active = false;
    };
  }, [appProdId, loadDocuments]);

  const handleViewDoc = async (doc) => {
    const id = doc.customerDocumentProofId ?? doc.id;
    if (!id) return;
    try {
      const res = await apiFetch(`${API_BASE}/customerdocumentproof/${encodeURIComponent(id)}/download`);
      if (!res.ok) return;
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      window.open(url, '_blank', 'noopener,noreferrer');
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch {
      // ignore
    }
  };

  const handleVerifyDoc = async (doc) => {
    const id = doc.customerDocumentProofId ?? doc.id;
    if (!id || !canVerifyDocuments) return;
    setVerifyingId(id);
    try {
      const res = await apiFetch(`${API_BASE}/customerdocumentproof/${encodeURIComponent(id)}/verify`, {
        method: 'PUT',
      });
      if (res.ok && guarantor?.guarantorId) {
        await loadDocuments(guarantor.guarantorId);
      }
    } finally {
      setVerifyingId(null);
    }
  };

  if (!guarantor) return null;

  return (
    <div
      style={{
        marginTop: '18px',
        background: '#ffffff',
        border: '1px solid #e2e8f0',
        borderRadius: '10px',
        padding: '16px 20px',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '10px',
          marginBottom: '12px',
          flexWrap: 'wrap',
        }}
      >
        <h4 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 700, color: '#0f172a' }}>
          Guarantor Details (Read-Only)
        </h4>
        <span
          style={{
            padding: '2px 10px',
            borderRadius: '999px',
            fontSize: '0.75rem',
            fontWeight: 600,
            background: guarantor.aadhaarVerified ? '#dcfce7' : '#fef3c7',
            color: guarantor.aadhaarVerified ? '#166534' : '#92400e',
          }}
        >
          {guarantor.aadhaarVerified ? 'Aadhaar Verified' : 'Aadhaar Pending'}
        </span>
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: '10px 16px',
          fontSize: '0.84rem',
          marginBottom: '14px',
        }}
      >
        <div><strong>Full Name:</strong> {guarantor.fullName || '—'}</div>
        <div><strong>DOB:</strong> {guarantor.dateOfBirth || '—'}</div>
        <div><strong>Gender:</strong> {guarantor.gender || '—'}</div>
        <div><strong>Masked Aadhaar:</strong> {guarantor.maskedAadhaar || '—'}</div>
        <div><strong>PAN:</strong> {guarantor.panCardNo || '—'}</div>
        <div><strong>Mobile:</strong> {guarantor.mobileNumber || '—'}</div>
        <div><strong>Email:</strong> {guarantor.email || '—'}</div>
        <div><strong>Relationship:</strong> {guarantor.relationshipToApplicant || '—'}</div>
      </div>

      <div style={{ display: 'grid', gap: '6px', fontSize: '0.84rem', marginBottom: '14px' }}>
        <div><strong>Aadhaar Address:</strong> {formatAddress(guarantor.aadhaarAddress)}</div>
        <div>
          <strong>Current / Mailing Address:</strong>{' '}
          {guarantor.mailingAsCurrent
            ? 'Same as Aadhaar Address'
            : formatAddress(guarantor.currentAddress)}
        </div>
      </div>

      <div>
        <strong style={{ fontSize: '0.84rem', color: '#1e293b' }}>Guarantor Documents</strong>
        {docs.length === 0 ? (
          <p style={{ margin: '6px 0 0', fontSize: '0.82rem', color: '#64748b' }}>
            No guarantor documents uploaded.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '8px' }}>
            {docs.map((doc) => {
              const id = doc.customerDocumentProofId ?? doc.id;
              return (
                <div
                  key={id}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px',
                    padding: '8px 12px',
                    background: '#f8fafc',
                    border: '1px solid #e2e8f0',
                    borderRadius: '8px',
                    fontSize: '0.82rem',
                    flexWrap: 'wrap',
                  }}
                >
                  <div>
                    <strong>{doc.documentTypeName || doc.proofName || `Document #${id}`}</strong>
                    {doc.proofName ? ` • ${doc.proofName}` : ''}
                    {doc.fileName || doc.originalFileName ? ` (${doc.fileName || doc.originalFileName})` : ''}
                    {doc.isVerified && (
                      <span style={{ marginLeft: '8px', color: '#166534', fontWeight: 600 }}>
                        ✓ Verified
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                      type="button"
                      className="bo-btn bo-btn--outline"
                      style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                      onClick={() => handleViewDoc(doc)}
                    >
                      View
                    </button>
                    {canVerifyDocuments && !doc.isVerified && (
                      <button
                        type="button"
                        className="bo-btn bo-btn--primary"
                        style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                        disabled={verifyingId === id}
                        onClick={() => handleVerifyDoc(doc)}
                      >
                        {verifyingId === id ? 'Verifying...' : 'Verify'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
