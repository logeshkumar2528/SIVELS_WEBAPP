import { useEffect, useMemo, useRef, useState } from 'react';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import { X } from 'lucide-react';
import approvalDocumentService from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import {
  BRAND_NAME,
  LogoImage,
  usePrintAndPdf,
} from '../../../../../back_office/src/back-office/components/CamReport/camShared';
import {
  OPERATIONS_DOCUMENT_TYPES,
  operationsApplicationService,
} from '../../../services/operationsApplicationService';
import { getCreatedByUserId, getLodApiErrorMessage } from '../../../services/operationsLodDetailsService';
import '../../../../../back_office/src/back-office/components/CamReport/CamReport.css';
import './LodPdf.css';

function formatDisplayDate(value) {
  if (!value) return '—';
  const text = String(value);
  const iso = /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '';
  const parsed = iso ? new Date(`${iso}T00:00:00`) : new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  return parsed.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatGeneratedAt(value = new Date()) {
  return value.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).toUpperCase();
}

function readDocumentId(document) {
  const id = document?.documentId ?? document?.DocumentId ?? document?.id ?? document?.Id;
  const numeric = Number(id);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

async function buildPdfFromRoot(root) {
  if (!root) return null;
  const pages = Array.from(root.querySelectorAll('.cam-page'));
  let pdf = null;
  for (const page of pages) {
    const canvas = await html2canvas(page, {
      scale: 2,
      useCORS: true,
      logging: false,
      backgroundColor: '#ffffff',
    });
    const width = 210;
    const imgHeight = (canvas.height * width) / canvas.width;
    const height = Math.max(297, imgHeight);
    if (!pdf) {
      pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [width, height], compress: true });
    } else {
      pdf.addPage([width, height], 'portrait');
    }
    pdf.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, width, imgHeight, undefined, 'FAST');
  }
  return pdf;
}

async function withMetricsFix(action) {
  const metricsFix = document.createElement('style');
  metricsFix.textContent =
    'body > div[style*="visibility: hidden"][style*="white-space: nowrap"] > img { display: inline !important; }';
  document.head.appendChild(metricsFix);
  try {
    return await action();
  } finally {
    metricsFix.remove();
  }
}

/**
 * Printable LOD PDF layout (Recommendation Sheet–style).
 * Generate → upload/replace ApplicationDocuments documentType=LOD.
 * View prefers stored PDF; falls back to local preview.
 */
export function LodPdf({
  points = [],
  customerName = '',
  agentCustomerId = '',
  applicationProductDetailsId = '',
  customerCode = '',
  existingDocument = null,
  onDocumentSaved = null,
  showPreview = true,
  generateButton = null,
}) {
  const reportRef = useRef(null);
  const viewerUrlRef = useRef(null);
  const [viewerUrl, setViewerUrl] = useState(null);
  const [viewBusy, setViewBusy] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [viewError, setViewError] = useState('');
  const fileStem = customerCode || agentCustomerId || 'Customer';
  const fileName = `LOD_${fileStem}.pdf`;

  const saveLodPdf = async (pdf, name) => {
    const productId = Number(applicationProductDetailsId);
    const customerId = Number(agentCustomerId);
    const code = String(customerCode || '').trim();
    const uploadedBy = getCreatedByUserId();
    if (!productId || !customerId || !code || !uploadedBy) {
      throw new Error('Application, customer code, or signed-in user is missing for LOD PDF save.');
    }
    const result = await approvalDocumentService.uploadApplicationDocument({
      pdf,
      fileName: name || fileName,
      applicationProductDetailsId: productId,
      agentCustomerId: customerId,
      customerCode: code,
      documentType: OPERATIONS_DOCUMENT_TYPES.LOD,
      uploadedBy,
    });
    if (typeof onDocumentSaved === 'function') {
      await onDocumentSaved(result);
    }
    return result;
  };

  const {
    handleDownloadPdf,
    handleSavePdf,
    isExporting,
    exportAction,
    exportError,
    exportSuccess,
  } = usePrintAndPdf(reportRef, {
    title: 'List of Documents (LOD)',
    fileName,
    onPdfGenerated: saveLodPdf,
  });

  const sortedPoints = useMemo(
    () => (Array.isArray(points) ? points.filter(Boolean) : []),
    [points]
  );

  useEffect(() => () => {
    if (viewerUrlRef.current) {
      URL.revokeObjectURL(viewerUrlRef.current);
      viewerUrlRef.current = null;
    }
  }, []);

  const closeViewer = () => {
    if (viewerUrlRef.current) {
      URL.revokeObjectURL(viewerUrlRef.current);
      viewerUrlRef.current = null;
    }
    setViewerUrl(null);
    setViewError('');
  };

  const openBlobInViewer = (blob) => {
    const nextUrl = URL.createObjectURL(blob);
    if (viewerUrlRef.current) URL.revokeObjectURL(viewerUrlRef.current);
    viewerUrlRef.current = nextUrl;
    setViewerUrl(nextUrl);
  };

  const handleGenerateAndSave = async () => withMetricsFix(handleSavePdf);

  const handleLocalDownload = async () => withMetricsFix(handleDownloadPdf);

  const handleShare = async () => {
    if (shareBusy || isExporting) return;
    setShareBusy(true);
    setViewError('');
    try {
      const documentId = readDocumentId(existingDocument);
      let blob;

      if (documentId) {
        const response = await operationsApplicationService.downloadExistingApplicationDocument(documentId);
        blob = response?.data instanceof Blob
          ? response.data
          : new Blob([response?.data], { type: 'application/pdf' });
      } else {
        const pdf = await withMetricsFix(() => buildPdfFromRoot(reportRef.current));
        if (!pdf) {
          setViewError('Unable to build LOD PDF for sharing.');
          return;
        }
        blob = pdf.output('blob');
      }

      const pdfFile = new File([blob], fileName, { type: 'application/pdf' });
      const canShareFiles =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [pdfFile] });

      if (canShareFiles) {
        await navigator.share({
          title: 'List of Documents (LOD)',
          text: customerName ? `LOD for ${customerName}` : 'List of Documents (LOD)',
          files: [pdfFile],
        });
      } else {
        const fallbackUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = fallbackUrl;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(fallbackUrl);
        setViewError('File sharing is not supported in this browser. The LOD PDF was downloaded instead.');
      }
    } catch (error) {
      if (error?.name !== 'AbortError') {
        console.error('[LOD] Failed to share PDF:', error);
        setViewError(getLodApiErrorMessage(error, 'Failed to share LOD PDF.'));
      }
    } finally {
      setShareBusy(false);
    }
  };

  const handleView = async () => {
    if (viewBusy || isExporting) return;
    setViewBusy(true);
    setViewError('');
    try {
      const documentId = readDocumentId(existingDocument);
      if (documentId) {
        const response = await operationsApplicationService.downloadExistingApplicationDocument(documentId);
        const blob = response?.data instanceof Blob
          ? response.data
          : new Blob([response?.data], { type: 'application/pdf' });
        openBlobInViewer(blob);
        return;
      }

      if (!sortedPoints.length) {
        setViewError('Save at least one LOD point, then generate the LOD PDF.');
        return;
      }
      const pdf = await withMetricsFix(() => buildPdfFromRoot(reportRef.current));
      if (!pdf) {
        setViewError('Unable to build LOD PDF for viewing.');
        return;
      }
      openBlobInViewer(pdf.output('blob'));
    } catch (error) {
      console.error('[LOD] Failed to view PDF:', error);
      setViewError(getLodApiErrorMessage(error, 'Failed to open LOD PDF.'));
    } finally {
      setViewBusy(false);
    }
  };

  const busy = isExporting || viewBusy || shareBusy;
  const statusError = viewError || exportError;
  const statusSuccess = exportSuccess;
  const hasStoredPdf = Boolean(readDocumentId(existingDocument));

  return (
    <div className="operations-lod-pdf-report">
      {generateButton ? (
        <div className="operations-lod-pdf-actions">
          {generateButton({
            onGenerate: handleGenerateAndSave,
            onDownload: handleLocalDownload,
            onView: handleView,
            onShare: handleShare,
            isExporting: busy,
            exportAction,
            exportError: statusError,
            exportSuccess: statusSuccess,
            disabled: busy,
            canGenerate: sortedPoints.length > 0 && Boolean(applicationProductDetailsId) && Boolean(customerCode),
            hasStoredPdf,
          })}
        </div>
      ) : null}

      {(statusError || statusSuccess) && !viewerUrl && (
        <div
          className={['operations-lod-toast', statusError ? 'is-error' : 'is-success'].join(' ')}
          role="status"
        >
          {statusError || statusSuccess}
        </div>
      )}

      <div className={showPreview ? 'lod-pdf-preview-wrap' : 'lod-pdf-offscreen'}>
        <div
          className="cam-print-root"
          ref={reportRef}
          aria-hidden={showPreview ? undefined : true}
        >
          <section className="cam-page lod-page">
            <div className="lod-page-header">
              <img src={LogoImage} alt={BRAND_NAME} className="lod-header-logo" />
            </div>
            <div className="lod-page-body">
              <h1 className="lod-doc-title">List of Documents (LOD)</h1>

              <table className="lod-meta-table">
                <tbody>
                  <tr>
                    <th>Customer Name</th>
                    <td>{customerName || '—'}</td>
                  </tr>
                  {customerCode ? (
                    <tr>
                      <th>Customer Code</th>
                      <td>{customerCode}</td>
                    </tr>
                  ) : null}
                  <tr>
                    <th>Generated On</th>
                    <td>{formatGeneratedAt()}</td>
                  </tr>
                </tbody>
              </table>

              <h2 className="lod-section-title">LOD Points</h2>

              {sortedPoints.length === 0 ? (
                <p className="lod-empty-note">No LOD points available.</p>
              ) : (
                <table className="lod-points-table">
                  <thead>
                    <tr>
                      <th className="lod-points-col-sno">S.No</th>
                      <th className="lod-points-col-date">Date</th>
                      <th className="lod-points-col-description">Description</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sortedPoints.map((point, index) => (
                      <tr key={point.operationsLodDetailsId || point.localKey || index}>
                        <td className="lod-points-col-sno">{index + 1}</td>
                        <td className="lod-points-col-date">{formatDisplayDate(point.lodDate)}</td>
                        <td className="lod-points-col-description">
                          {String(point.description || '').trim() || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

            </div>
          </section>
        </div>
      </div>

      {viewerUrl && (
        <div className="operations-lod-modal-overlay" role="presentation">
          <div
            className="operations-lod-pdf-viewer"
            role="dialog"
            aria-modal="true"
            aria-labelledby="operations-lod-view-title"
          >
            <div className="operations-lod-pdf-viewer-header">
              <h2 id="operations-lod-view-title">View LOD</h2>
              <button
                type="button"
                className="operations-lod-icon-btn"
                onClick={closeViewer}
                aria-label="Close LOD viewer"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>
            {statusError && (
              <div className="operations-lod-toast is-error" role="alert">{statusError}</div>
            )}
            <iframe
              title="LOD PDF preview"
              className="operations-lod-pdf-frame"
              src={viewerUrl}
            />
            <div className="operations-lod-pdf-viewer-actions">
              <button
                type="button"
                className="operations-lod-button operations-lod-button--secondary"
                onClick={closeViewer}
              >
                Close
              </button>
              <a
                className="operations-lod-button operations-lod-button--primary"
                href={viewerUrl}
                download={fileName}
              >
                Download
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default LodPdf;
