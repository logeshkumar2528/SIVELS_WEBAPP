import { createPortal } from 'react-dom';
import { useEffect, useMemo, useRef, useState } from 'react';
import jsPDF from 'jspdf';
import { Download, X } from 'lucide-react';
import approvalDocumentService from '../../../../../../Core/src/features/approval-documents/services/approvalDocumentService';
import { BRAND_NAME, LogoImage } from '../../../../../back_office/src/back-office/components/CamReport/camShared';
import {
  OPERATIONS_DOCUMENT_TYPES,
  operationsApplicationService,
} from '../../../services/operationsApplicationService';
import { getCreatedByUserId, getLodApiErrorMessage } from '../../../services/operationsLodDetailsService';
import './LodPdf.css';

const PAGE = Object.freeze({
  width: 210,
  height: 297,
  margin: 16,
  contentWidth: 178,
  footerHeight: 8,
});

const COLORS = Object.freeze({
  green: [31, 138, 76],
  darkGreen: [31, 61, 47],
  mutedGreen: [82, 121, 100],
  text: [37, 53, 44],
  border: [201, 215, 206],
  headerFill: [239, 247, 241],
  mutedFill: [248, 251, 249],
});

const TABLE = Object.freeze({
  sno: 16,
  date: 36,
  description: PAGE.contentWidth - 16 - 36,
  headerHeight: 10,
  minimumRowHeight: 10,
  rowPadding: 3,
});

function formatDisplayDate(value) {
  if (!value) return '—';
  const raw = String(value).trim();
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) return `${match[3]}-${match[2]}-${match[1]}`;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return raw;
  return [
    String(parsed.getDate()).padStart(2, '0'),
    String(parsed.getMonth() + 1).padStart(2, '0'),
    parsed.getFullYear(),
  ].join('-');
}

function readDocumentId(document) {
  const id = document?.documentId ?? document?.DocumentId ?? document?.id ?? document?.Id;
  const numeric = Number(id);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function formatValue(value) {
  const text = String(value ?? '').trim();
  return text || 'Not available';
}

function setText(pdf, color) {
  pdf.setTextColor(color[0], color[1], color[2]);
}

function setDraw(pdf, color) {
  pdf.setDrawColor(color[0], color[1], color[2]);
}

function setFill(pdf, color) {
  pdf.setFillColor(color[0], color[1], color[2]);
}

function drawText(pdf, value, x, y, { size = 10, style = 'normal', color = COLORS.text, align = 'left' } = {}) {
  pdf.setFont('helvetica', style);
  pdf.setFontSize(size);
  setText(pdf, color);
  pdf.text(String(value ?? ''), x, y, { align });
}

function drawWrappedText(pdf, value, x, y, maxWidth, { size = 10, lineHeight = 5, style = 'normal', color = COLORS.text } = {}) {
  pdf.setFont('helvetica', style);
  pdf.setFontSize(size);
  const lines = pdf.splitTextToSize(String(value ?? ''), maxWidth);
  lines.forEach((line, index) => drawText(pdf, line, x, y + (index * lineHeight), { size, style, color }));
  return { lines, height: Math.max(0, lines.length * lineHeight) };
}

function drawBulletList(pdf, items, x, y, maxWidth, {
  size = 10,
  lineHeight = 5,
  itemGap = 2,
  bulletIndent = 5,
  color = COLORS.text,
} = {}) {
  let cursorY = y;
  const textX = x + bulletIndent;
  const textWidth = maxWidth - bulletIndent;

  items.forEach((item, index) => {
    const lines = pdf.splitTextToSize(String(item ?? ''), textWidth);
    drawText(pdf, '•', x, cursorY, { size, color });
    lines.forEach((line, lineIndex) => {
      drawText(pdf, line, textX, cursorY + (lineIndex * lineHeight), { size, color });
    });
    cursorY += lines.length * lineHeight + (index < items.length - 1 ? itemGap : 0);
  });

  return { height: Math.max(0, cursorY - y) };
}

async function loadLogoImage() {
  if (typeof Image === 'undefined') return null;
  const image = new Image();
  image.crossOrigin = 'anonymous';
  image.src = LogoImage;
  await new Promise((resolve) => {
    if (image.complete) {
      resolve();
      return;
    }
    image.addEventListener('load', resolve, { once: true });
    image.addEventListener('error', resolve, { once: true });
  });
  if (typeof image.decode === 'function') await image.decode().catch(() => undefined);
  return image.naturalWidth && image.naturalHeight ? image : null;
}

function drawLogoAndHeading(pdf, logo, continuation = false) {
  const top = PAGE.margin;
  const logoHeight = 16;
  const logoWidth = logo ? logoHeight * (logo.naturalWidth / logo.naturalHeight) : 0;
  if (logo) pdf.addImage(logo, 'JPEG', PAGE.margin, top, logoWidth, logoHeight);

  const headingX = PAGE.margin + (logo ? logoWidth + 6 : 0);
  drawText(pdf, BRAND_NAME, headingX, top + 7, { size: 16, style: 'bold', color: COLORS.darkGreen });
  drawText(pdf, continuation ? 'LIST OF DOCUMENTS (LOD) - CONTINUED' : 'LIST OF DOCUMENTS (LOD)', headingX, top + 13, { size: 11, style: 'bold', color: COLORS.green });

  setDraw(pdf, COLORS.green);
  pdf.setLineWidth(0.45);
  pdf.line(PAGE.margin, top + logoHeight + 4, PAGE.width - PAGE.margin, top + logoHeight + 4);
  return top + logoHeight + 12;
}

function drawInfoGrid(pdf, top, fields) {
  const gap = 4;
  const width = (PAGE.contentWidth - gap) / 2;
  const height = 16;
  fields.forEach(([label, value], index) => {
    const row = Math.floor(index / 2);
    const column = index % 2;
    const spansLastOddCard = fields.length % 2 === 1 && index === fields.length - 1;
    const cardWidth = spansLastOddCard ? PAGE.contentWidth : width;
    const x = spansLastOddCard ? PAGE.margin : PAGE.margin + column * (width + gap);
    const y = top + row * (height + gap);
    setFill(pdf, COLORS.mutedFill);
    setDraw(pdf, COLORS.border);
    pdf.setLineWidth(0.25);
    pdf.roundedRect(x, y, cardWidth, height, 1.2, 1.2, 'FD');
    drawText(pdf, label, x + 3, y + 5, { size: 8, style: 'bold', color: COLORS.mutedGreen });
    drawText(pdf, formatValue(value), x + 3, y + 11, { size: 9.5, color: COLORS.text });
  });
  return top + Math.ceil(fields.length / 2) * height + (Math.ceil(fields.length / 2) - 1) * gap;
}

function drawTableHeader(pdf, top) {
  const x = PAGE.margin;
  setFill(pdf, COLORS.headerFill);
  setDraw(pdf, COLORS.border);
  pdf.setLineWidth(0.3);
  pdf.rect(x, top, PAGE.contentWidth, TABLE.headerHeight, 'FD');
  pdf.line(x + TABLE.sno, top, x + TABLE.sno, top + TABLE.headerHeight);
  pdf.line(x + TABLE.sno + TABLE.date, top, x + TABLE.sno + TABLE.date, top + TABLE.headerHeight);
  drawText(pdf, 'S.No', x + (TABLE.sno / 2), top + 6.5, { size: 9, style: 'bold', color: COLORS.darkGreen, align: 'center' });
  drawText(pdf, 'Collected Date', x + TABLE.sno + (TABLE.date / 2), top + 6.5, { size: 9, style: 'bold', color: COLORS.darkGreen, align: 'center' });
  drawText(pdf, 'Description of Original Documents Received', x + TABLE.sno + TABLE.date + 3, top + 6.5, { size: 9, style: 'bold', color: COLORS.darkGreen });
  return top + TABLE.headerHeight;
}

function drawDocumentRow(pdf, top, point, index) {
  const description = String(point?.description || '').trim() || '—';
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(9.5);
  const descriptionLines = pdf.splitTextToSize(description, TABLE.description - (TABLE.rowPadding * 2));
  const rowHeight = Math.max(TABLE.minimumRowHeight, (descriptionLines.length * 5) + (TABLE.rowPadding * 2));
  const x = PAGE.margin;

  setDraw(pdf, COLORS.border);
  pdf.setLineWidth(0.22);
  pdf.rect(x, top, PAGE.contentWidth, rowHeight);
  pdf.line(x + TABLE.sno, top, x + TABLE.sno, top + rowHeight);
  pdf.line(x + TABLE.sno + TABLE.date, top, x + TABLE.sno + TABLE.date, top + rowHeight);

  const baseline = top + TABLE.rowPadding + 4;
  drawText(pdf, String(index + 1), x + (TABLE.sno / 2), baseline, { size: 9.5, align: 'center' });
  drawText(pdf, formatDisplayDate(point?.lodDate), x + TABLE.sno + (TABLE.date / 2), baseline, { size: 9.5, align: 'center' });
  descriptionLines.forEach((line, lineIndex) => {
    drawText(pdf, line, x + TABLE.sno + TABLE.date + TABLE.rowPadding, baseline + (lineIndex * 5), { size: 9.5 });
  });
  return rowHeight;
}

function drawFooter(pdf, pageNumber, pageCount) {
  const y = PAGE.height - PAGE.margin + 2;
  setDraw(pdf, COLORS.border);
  pdf.setLineWidth(0.22);
  pdf.line(PAGE.margin, y - 5, PAGE.width - PAGE.margin, y - 5);
  drawText(pdf, 'This is a system-generated document acknowledgement.', PAGE.margin, y, { size: 7.5, color: COLORS.mutedGreen });
  drawText(pdf, `Page ${pageNumber} of ${pageCount}`, PAGE.width - PAGE.margin, y, { size: 7.5, color: COLORS.mutedGreen, align: 'right' });
}

async function buildLodPdf({ points, customerName, loanAccountNumber, loanProduct }) {
  const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const logo = await loadLogoImage();
  pdf.setProperties({
    title: 'List of Documents (LOD)',
    subject: 'Original Document Acknowledgement',
    author: BRAND_NAME,
  });

  const safeCustomerName = String(customerName || '').trim();
  const acknowledgementDate = formatDisplayDate(new Date());
  const rows = Array.isArray(points) ? points.filter(Boolean) : [];
  let y = drawLogoAndHeading(pdf, logo);

  drawText(pdf, 'Original Document Acknowledgement', PAGE.margin, y, { size: 13.5, style: 'bold', color: COLORS.darkGreen });
  y += 8;
  y = drawInfoGrid(pdf, y, [
    ['Customer Name', safeCustomerName],
    ['Loan Account Number', loanAccountNumber],
    ['Loan Product', loanProduct],
    ['Acknowledgement Date', acknowledgementDate],
  ]);
  y += 8;

  const customerReference = safeCustomerName || 'the customer';
  const acknowledgementBlock = drawBulletList(pdf, [
    `This is to acknowledge that ${BRAND_NAME} has received the original documents listed below from ${customerReference} in connection with the above-mentioned loan application.`,
    'The original documents shall be returned to the borrower upon full repayment of the loan, including applicable interest, charges and other lawful outstanding dues, and completion of the loan closure formalities, within the applicable regulatory timelines.',
    'The borrower is requested to retain this acknowledgement for future reference.',
  ], PAGE.margin, y, PAGE.contentWidth, { size: 10, lineHeight: 5, itemGap: 2, bulletIndent: 5, color: COLORS.text });
  y += acknowledgementBlock.height + 5;
  const explanationBlock = drawWrappedText(pdf, 'The details of the original documents received are listed below.', PAGE.margin, y, PAGE.contentWidth, { size: 10, lineHeight: 5, color: COLORS.text });
  y += explanationBlock.height + 7;

  if (y + TABLE.headerHeight + TABLE.minimumRowHeight > PAGE.height - PAGE.margin - PAGE.footerHeight) {
    pdf.addPage('a4', 'portrait');
    y = drawLogoAndHeading(pdf, logo, true);
  }
  y = drawTableHeader(pdf, y);
  rows.forEach((point, index) => {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(9.5);
    const descriptionLines = pdf.splitTextToSize(String(point?.description || '').trim() || '—', TABLE.description - (TABLE.rowPadding * 2));
    const rowHeight = Math.max(TABLE.minimumRowHeight, (descriptionLines.length * 5) + (TABLE.rowPadding * 2));
    if (y + rowHeight > PAGE.height - PAGE.margin - PAGE.footerHeight) {
      pdf.addPage('a4', 'portrait');
      y = drawLogoAndHeading(pdf, logo, true);
      y = drawTableHeader(pdf, y);
    }
    y += drawDocumentRow(pdf, y, point, index);
  });

  const closing = 'The above-listed documents have been received in connection with the loan application. This acknowledgement confirms receipt of the listed documents only and does not constitute loan approval or disbursement confirmation.';
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(10);
  const closingLines = pdf.splitTextToSize(closing, PAGE.contentWidth);
  const closingHeight = (closingLines.length * 5) + 10;
  const signatureHeight = 38;
  if (y + closingHeight + signatureHeight > PAGE.height - PAGE.margin - PAGE.footerHeight) {
    pdf.addPage('a4', 'portrait');
    y = drawLogoAndHeading(pdf, logo, true);
  }

  y += 7;
  drawWrappedText(pdf, closing, PAGE.margin, y, PAGE.contentWidth, { size: 10, lineHeight: 5, color: COLORS.text });
  y += closingLines.length * 5 + 11;
  const signatureY = y + 16;
  setDraw(pdf, COLORS.darkGreen);
  pdf.setLineWidth(0.3);
  pdf.line(PAGE.margin, signatureY, PAGE.margin + 55, signatureY);
  pdf.line(PAGE.width - PAGE.margin - 65, signatureY, PAGE.width - PAGE.margin, signatureY);
  drawText(pdf, 'Customer Signature', PAGE.margin, signatureY + 6, { size: 9, color: COLORS.mutedGreen });
  drawText(pdf, 'Authorized Signatory', PAGE.width - PAGE.margin, signatureY + 6, { size: 9, color: COLORS.mutedGreen, align: 'right' });
  drawText(pdf, BRAND_NAME, PAGE.width - PAGE.margin, signatureY + 11, { size: 9, style: 'bold', color: COLORS.darkGreen, align: 'right' });

  const pageCount = pdf.getNumberOfPages();
  for (let pageNumber = 1; pageNumber <= pageCount; pageNumber += 1) {
    pdf.setPage(pageNumber);
    drawFooter(pdf, pageNumber, pageCount);
  }
  return pdf;
}

function responseToPdfBlob(response) {
  return response?.data instanceof Blob
    ? response.data
    : new Blob([response?.data], { type: 'application/pdf' });
}

export function LodPdf({
  points = [],
  customerName = '',
  agentCustomerId = '',
  applicationProductDetailsId = '',
  customerCode = '',
  loanAccountNumber = '',
  loanProduct = '',
  existingDocument = null,
  documentStale = false,
  documentFreshnessUnknown = false,
  canEdit = false,
  onDocumentSaved = null,
  generateButton = null,
}) {
  const viewerUrlRef = useRef(null);
  const [viewerUrl, setViewerUrl] = useState(null);
  const [viewBusy, setViewBusy] = useState(false);
  const [shareBusy, setShareBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportAction, setExportAction] = useState(null);
  const [viewError, setViewError] = useState('');
  const [exportError, setExportError] = useState('');
  const [exportSuccess, setExportSuccess] = useState('');
  const fileStem = customerCode || agentCustomerId || 'Customer';
  const fileName = `LOD_${fileStem}.pdf`;
  const sortedPoints = useMemo(() => (Array.isArray(points) ? points.filter(Boolean) : []), [points]);
  const hasStoredPdf = Boolean(readDocumentId(existingDocument));
  const busy = viewBusy || shareBusy || exportBusy;

  useEffect(() => () => {
    if (viewerUrlRef.current) {
      URL.revokeObjectURL(viewerUrlRef.current);
      viewerUrlRef.current = null;
    }
  }, []);

  const closeViewer = () => {
    if (viewerUrlRef.current) URL.revokeObjectURL(viewerUrlRef.current);
    viewerUrlRef.current = null;
    setViewerUrl(null);
    setViewError('');
  };

  const openBlobInViewer = (blob) => {
    const nextUrl = URL.createObjectURL(blob);
    if (viewerUrlRef.current) URL.revokeObjectURL(viewerUrlRef.current);
    viewerUrlRef.current = nextUrl;
    setViewerUrl(nextUrl);
  };

  const saveLodPdf = async (pdf) => {
    const productId = Number(applicationProductDetailsId);
    const customerId = Number(agentCustomerId);
    const code = String(customerCode || '').trim();
    const uploadedBy = getCreatedByUserId();
    if (!productId || !customerId || !code || !uploadedBy) {
      throw new Error('Application, customer code, or signed-in user is missing for LOD PDF save.');
    }
    const result = await approvalDocumentService.uploadApplicationDocument({
      pdf,
      fileName,
      applicationProductDetailsId: productId,
      agentCustomerId: customerId,
      customerCode: code,
      documentType: OPERATIONS_DOCUMENT_TYPES.LOD,
      uploadedBy,
    });
    if (typeof onDocumentSaved === 'function') await onDocumentSaved(result);
    return result;
  };

  const buildCurrentPdf = () => buildLodPdf({
    points: sortedPoints,
    customerName,
    loanAccountNumber,
    loanProduct,
  });

  const handleGenerateAndSave = async () => {
    if (busy || !canEdit || !sortedPoints.length || !applicationProductDetailsId || !customerCode) return;
    setExportBusy(true);
    setExportAction('save');
    setExportError('');
    setExportSuccess('');
    try {
      const pdf = await buildCurrentPdf();
      await saveLodPdf(pdf);
      setExportSuccess('LOD PDF saved successfully.');
    } catch (error) {
      setExportError(getLodApiErrorMessage(error, 'Failed to save LOD PDF.'));
    } finally {
      setExportBusy(false);
      setExportAction(null);
    }
  };

  const getSavedPdfBlob = async () => {
    const documentId = readDocumentId(existingDocument);
    if (!documentId) throw new Error('Generate and save the LOD PDF before viewing, downloading, or sharing it.');
    const response = await operationsApplicationService.downloadExistingApplicationDocument(documentId);
    return responseToPdfBlob(response);
  };

  const handleView = async () => {
    if (busy) return;
    setViewBusy(true);
    setViewError('');
    try {
      openBlobInViewer(await getSavedPdfBlob());
    } catch (error) {
      setViewError(getLodApiErrorMessage(error, 'Failed to open saved LOD PDF.'));
    } finally {
      setViewBusy(false);
    }
  };

  const handleShare = async () => {
    if (busy) return;
    setShareBusy(true);
    setViewError('');
    try {
      const pdfFile = new File([await getSavedPdfBlob()], fileName, { type: 'application/pdf' });
      const canShareFiles = typeof navigator !== 'undefined'
        && typeof navigator.share === 'function'
        && typeof navigator.canShare === 'function'
        && navigator.canShare({ files: [pdfFile] });
      if (canShareFiles) {
        await navigator.share({
          title: 'List of Documents (LOD)',
          text: customerName ? `LOD for ${customerName}` : 'List of Documents (LOD)',
          files: [pdfFile],
        });
        return;
      }
      const fallbackUrl = URL.createObjectURL(pdfFile);
      const link = document.createElement('a');
      link.href = fallbackUrl;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(fallbackUrl);
      setViewError('File sharing is not supported in this browser. The saved LOD PDF was downloaded instead.');
    } catch (error) {
      if (error?.name !== 'AbortError') setViewError(getLodApiErrorMessage(error, 'Failed to share saved LOD PDF.'));
    } finally {
      setShareBusy(false);
    }
  };

  const statusError = viewError || exportError;
  const statusSuccess = exportSuccess;
  const viewerContent = (
    <div className="operations-lod-pdf-modal-overlay" role="presentation">
      <div className="operations-lod-pdf-viewer" role="dialog" aria-modal="true" aria-labelledby="operations-lod-view-title">
        <div className="operations-lod-pdf-viewer-header">
          <h2 id="operations-lod-view-title">View LOD</h2>
          <button type="button" className="operations-lod-icon-btn" onClick={closeViewer} aria-label="Close LOD viewer">
            <X size={15} aria-hidden="true" />
          </button>
        </div>
        {(documentStale || documentFreshnessUnknown) && (
          <div className="operations-lod-toast is-error" role="status">
            {documentStale
              ? 'Saved LOD PDF may not include the latest document table changes. Use Replace LOD after saving the latest records.'
              : 'Saved LOD PDF freshness could not be verified after reload. Review the records and replace it before sharing.'}
          </div>
        )}
        {statusError && <div className="operations-lod-toast is-error" role="alert">{statusError}</div>}
        <iframe title="LOD PDF preview" className="operations-lod-pdf-frame" src={viewerUrl} />
        <div className="operations-lod-pdf-viewer-actions">
          <button type="button" className="operations-lod-button operations-lod-button--secondary" onClick={closeViewer}>Close</button>
          <a className="operations-lod-button operations-lod-button--primary" href={viewerUrl} download={fileName}>
            <Download size={15} aria-hidden="true" />
            Download
          </a>
        </div>
      </div>
    </div>
  );

  return (
    <div className="operations-lod-pdf-report">
      {generateButton ? (
        <div className="operations-lod-pdf-actions">
          {generateButton({
            onGenerate: handleGenerateAndSave,
            onView: handleView,
            onShare: handleShare,
            isExporting: busy,
            exportAction,
            exportError: statusError,
            exportSuccess: statusSuccess,
            disabled: busy,
            canGenerate: canEdit && sortedPoints.length > 0 && Boolean(applicationProductDetailsId) && Boolean(customerCode),
            hasStoredPdf,
            documentStale,
            documentFreshnessUnknown,
          })}
        </div>
      ) : null}

      {(statusError || statusSuccess) && !viewerUrl && (
        <div className={['operations-lod-toast', statusError ? 'is-error' : 'is-success'].join(' ')} role="status">
          {statusError || statusSuccess}
        </div>
      )}

      {viewerUrl && typeof document !== 'undefined' ? createPortal(viewerContent, document.body) : null}
    </div>
  );
}

export default LodPdf;
