import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import esignService, { triggerBlobDownload } from '../services/esignService';

export default function EsignCompletePage() {
  const [searchParams] = useSearchParams();
  const agentCustomerId =
    searchParams.get('agentCustomerId') ||
    searchParams.get('loanApplicationId') ||
    searchParams.get('id');

  const [statusData, setStatusData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (!agentCustomerId) {
      setError('Missing application reference in URL.');
      setLoading(false);
      return undefined;
    }

    esignService
      .getEsignStatus(agentCustomerId)
      .then((res) => {
        if (active) setStatusData(res);
      })
      .catch((err) => {
        if (active) {
          setError(err?.response?.data?.message || err?.message || 'Unable to load e-Sign status.');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [agentCustomerId]);

  const isCompleted = /^completed$/i.test(String(statusData?.status || ''));

  const handleDownload = async () => {
    if (!agentCustomerId) return;
    setDownloading(true);
    setError('');
    try {
      const blob = await esignService.downloadSignedPdf(agentCustomerId);
      triggerBlobDownload(blob, `Signed_Application_${agentCustomerId}.pdf`);
    } catch (err) {
      setError(err?.response?.data?.message || err?.message || 'Failed to download signed copy.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div style={{ maxWidth: 560, margin: '48px auto', padding: '24px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: 10 }}>
      <h2 style={{ marginTop: 0, marginBottom: 8 }}>e-Sign Status</h2>
      {loading ? (
        <p>Checking e-Sign status…</p>
      ) : error ? (
        <p style={{ color: '#b91c1c' }}>{error}</p>
      ) : (
        <>
          <p style={{ fontSize: 15 }}>
            Current status: <strong>{statusData?.status || 'Unknown'}</strong>
          </p>
          {statusData?.completedAt && (
            <p style={{ fontSize: 13, color: '#475569' }}>
              Completed at: {new Date(statusData.completedAt).toLocaleString()}
            </p>
          )}
          {isCompleted && (
            <button
              type="button"
              onClick={handleDownload}
              disabled={downloading}
              style={{
                marginTop: 12,
                padding: '8px 16px',
                background: '#0f7a4c',
                color: '#fff',
                border: 'none',
                borderRadius: 6,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {downloading ? 'Downloading…' : 'Download Signed Copy'}
            </button>
          )}
        </>
      )}
    </div>
  );
}
