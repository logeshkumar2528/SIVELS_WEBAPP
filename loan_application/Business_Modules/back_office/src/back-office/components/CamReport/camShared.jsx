/**
 * Shared helpers for the A4 credit documents (CAM, KFS): value formatting,
 * page / table primitives and Print + Download PDF export.
 */
import React, { useCallback, useState } from 'react';
import html2canvas from 'html2canvas';
import jsPDF from 'jspdf';
import axiosInstance from '../../../../../../Core/src/api/axiosInstance';
import { apiFetch } from '../../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../../Core/src/api/apiConfig';
import { getAccessToken } from '../../../../../../Core/src/auth/tokenStore';
import { unwrapResponse } from '../../api/backOfficeService';
import LogoImage from '../../../../../../Core/src/assets/branding/SivelsFinanceLogo.jpg';
import './CamReport.css';

export const BRAND_NAME = 'Sivels Finance';
export { LogoImage };

/* ── Values ────────────────────────────────────────────────────────── */

export const toList = (res) => {
  if (Array.isArray(res)) return res;
  const inner = res?.value ?? res?.data ?? res?.items ?? res?.assets;
  return Array.isArray(inner) ? inner : [];
};

export const settledValue = (result) => (result?.status === 'fulfilled' ? result.value : null);

export const getMaster = async (path) => unwrapResponse(await axiosInstance.get(path));

export const firstRecord = (v) => (Array.isArray(v) ? v[0] : v) || null;

export const nameById = (list, idKey, nameKey, id) => {
  if (id == null || id === '') return null;
  const row = (list || []).find((item) => String(item?.[idKey]) === String(id));
  return row ? row[nameKey] : null;
};

export const isBlank = (v) =>
  v == null ||
  (typeof v === 'string' && ['', 'not available', 'n/a', '—'].includes(v.trim().toLowerCase()));

export const pick = (obj, keys) => {
  if (!obj) return null;
  for (const key of keys) {
    if (!isBlank(obj[key])) return obj[key];
  }
  return null;
};

export const dash = (v) => (isBlank(v) ? '' : v);

export const toNumber = (v) => {
  if (isBlank(v)) return null;
  const n = Number(String(v).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

export const fmtINR = (v) => {
  const n = toNumber(v);
  return n == null ? '' : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

export const fmtNum = (v, digits = 2) => {
  const n = toNumber(v);
  return n == null ? '' : n.toFixed(digits);
};

export const fmtPercent = (v) => {
  const n = toNumber(v);
  return n == null ? '' : `${n.toFixed(2)}%`;
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const fmtDate = (v) => {
  if (isBlank(v)) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return `${String(d.getDate()).padStart(2, '0')}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;
};

export const fmtDateTime = (v) => {
  if (isBlank(v)) return '';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  const time = [d.getHours(), d.getMinutes(), d.getSeconds()].map((p) => String(p).padStart(2, '0')).join(':');
  return `${fmtDate(v)} ${time}`;
};

/* ── Layout primitives ─────────────────────────────────────────────── */

export function CamPage({ number, footer, children, className = '', label = 'Credit Approval Memorandum' }) {
  return (
    <section className={`cam-page ${className}`}>
      <span className="cam-page-label">{label}</span>
      <img className="cam-page-brand" src={LogoImage} alt={BRAND_NAME} />
      <div className="cam-page-body">{children}</div>
      <footer className="cam-page-footer">
        <span>{footer}</span>
        <span>Page {number}</span>
      </footer>
    </section>
  );
}

export function KvTable({ rows }) {
  return (
    <table className="cam-table cam-kv">
      <tbody>
        {rows.map((row, idx) => (
          <tr key={idx}>
            {row.length === 2 ? (
              <>
                <th>{row[0]}</th>
                <td colSpan={3}>{dash(row[1])}</td>
              </>
            ) : (
              <>
                <th>{row[0]}</th>
                <td>{dash(row[1])}</td>
                <th>{row[2]}</th>
                <td>{dash(row[3])}</td>
              </>
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function GridTable({ headers, rows, emptyRows = 1, footerRow = null, className = '' }) {
  const body = rows.length > 0 ? rows : Array.from({ length: emptyRows }, () => headers.map(() => ''));
  return (
    <table className={`cam-table cam-grid ${className}`}>
      <thead>
        <tr>{headers.map((h) => <th key={h}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {body.map((row, idx) => (
          <tr key={idx}>{row.map((cell, cIdx) => <td key={cIdx}>{dash(cell)}</td>)}</tr>
        ))}
        {footerRow && (
          <tr className="cam-total-row">{footerRow.map((cell, cIdx) => <td key={cIdx}>{dash(cell)}</td>)}</tr>
        )}
      </tbody>
    </table>
  );
}

export function SectionTitle({ children }) {
  return <h3 className="cam-section-title">{children}</h3>;
}

export function TextBlock({ value }) {
  return <div className="cam-text-block">{dash(value)}</div>;
}

/* ── Export ────────────────────────────────────────────────────────── */

const A4_WIDTH_MM = 210;
const A4_HEIGHT_MM = 297;

const FLOW_MARGIN_MM = 12;

function getFlowTableHeader(root, start, rootRect, scale) {
  const tables = Array.from(root.querySelectorAll('table'));
  for (const table of tables) {
    const header = table.tHead;
    if (!header) continue;
    const tableRect = table.getBoundingClientRect();
    const headerRect = header.getBoundingClientRect();
    const tableBottom = (tableRect.bottom - rootRect.top) * scale;
    const headerBottom = (headerRect.bottom - rootRect.top) * scale;
    if (start > headerBottom + 1 && start < tableBottom - 1) {
      return {
        left: (tableRect.left - rootRect.left) * scale,
        top: (headerRect.top - rootRect.top) * scale,
        width: headerRect.width * scale,
        height: headerRect.height * scale,
      };
    }
  }
  return null;
}

function buildFlowPdfCanvas(canvas, root) {
  const rootRect = root.getBoundingClientRect();
  const pageHeightPx = Math.round(canvas.width * (A4_HEIGHT_MM / A4_WIDTH_MM));
  const marginPx = Math.round(canvas.width * (FLOW_MARGIN_MM / A4_WIDTH_MM));
  const contentPageHeightPx = pageHeightPx - (marginPx * 2);
  const scale = rootRect.width > 0 ? canvas.width / rootRect.width : 1;
  const safeCuts = Array.from(root.querySelectorAll('tr, p, .rs-sub-heading, .rs-flow-section, .rs-flow-cover'))
    .map((node) => {
      const rect = node.getBoundingClientRect();
      const edge = node.matches('.rs-sub-heading') ? rect.top : rect.bottom;
      return (edge - rootRect.top) * scale;
    })
    .filter((value) => Number.isFinite(value) && value > 0 && value < canvas.height)
    .sort((a, b) => a - b);

  const pages = [];
  const cover = root.querySelector('.rs-flow-cover');
  const coverEnd = cover
    ? (cover.getBoundingClientRect().bottom - rootRect.top) * scale
    : 0;
  let start = 0;
  if (coverEnd > 0) {
    pages.push({ start: 0, height: Math.min(coverEnd, pageHeightPx), cover: true });
    start = Math.min(coverEnd, canvas.height);
  }

  while (start < canvas.height - 1) {
    const repeatedHeader = getFlowTableHeader(root, start, rootRect, scale);
    const availableHeight = Math.max(1, contentPageHeightPx - (repeatedHeader?.height || 0));
    const idealEnd = Math.min(start + availableHeight, canvas.height);
    if (idealEnd >= canvas.height - 1) {
      pages.push({ start, height: canvas.height - start, repeatedHeader });
      break;
    }

    let safeEnd = 0;
    for (const value of safeCuts) {
      if (value > idealEnd) break;
      if (value > start + 8) safeEnd = value;
    }
    const end = safeEnd || idealEnd;
    pages.push({ start, height: end - start, repeatedHeader });
    start = end;
  }
  return pages;
}

function loadImage(src) {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

async function buildFlowPages(root, brandSrc = null) {
  const flowRoot = root.querySelector('[data-rs-flow-root]') || root;
  const canvas = await html2canvas(flowRoot, {
    scale: 2,
    useCORS: true,
    logging: false,
    backgroundColor: '#ffffff',
  });
  const slices = buildFlowPdfCanvas(canvas, flowRoot);
  const brand = await loadImage(brandSrc);
  const pageHeightPx = Math.round(canvas.width * (A4_HEIGHT_MM / A4_WIDTH_MM));
  const marginPx = Math.round(canvas.width * (FLOW_MARGIN_MM / A4_WIDTH_MM));
  const contentWidthPx = canvas.width - (marginPx * 2);

  return slices.map(({ start, height, cover, repeatedHeader }) => {
    const pageCanvas = document.createElement('canvas');
    pageCanvas.width = canvas.width;
    pageCanvas.height = pageHeightPx;
    const context = pageCanvas.getContext('2d');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, pageCanvas.width, pageCanvas.height);

    if (cover) {
      context.drawImage(canvas, 0, start, canvas.width, height, 0, 0, canvas.width, height);
    } else {
      const contentTop = marginPx + (repeatedHeader?.height || 0);
      context.drawImage(
        canvas,
        marginPx,
        start,
        contentWidthPx,
        height,
        marginPx,
        contentTop,
        contentWidthPx,
        height
      );

      if (repeatedHeader) {
        const destinationLeft = marginPx + Math.max(0, repeatedHeader.left - marginPx);
        context.drawImage(
          canvas,
          repeatedHeader.left,
          repeatedHeader.top,
          repeatedHeader.width,
          repeatedHeader.height,
          destinationLeft,
          marginPx,
          repeatedHeader.width,
          repeatedHeader.height
        );
      }

      if (brand) {
        const brandHeight = Math.min(Math.round(marginPx * 0.55), 56);
        const brandWidth = brandHeight * (brand.naturalWidth / Math.max(1, brand.naturalHeight));
        context.drawImage(
          brand,
          pageCanvas.width - marginPx - brandWidth,
          Math.max(0, Math.round((marginPx - brandHeight) / 2)),
          brandWidth,
          brandHeight
        );
      }
    }
    return pageCanvas;
  });
}

async function buildFlowPdf(root, brandSrc) {
  const pages = await buildFlowPages(root, brandSrc);
  let pdf = null;
  pages.forEach((pageCanvas) => {
    if (!pdf) {
      pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    } else {
      pdf.addPage('a4', 'portrait');
    }
    pdf.addImage(pageCanvas.toDataURL('image/jpeg', 0.95), 'JPEG', 0, 0, A4_WIDTH_MM, A4_HEIGHT_MM, undefined, 'FAST');
  });
  return pdf;
}

async function printFlowDocument(root, title, brandSrc) {
  const pages = await buildFlowPages(root, brandSrc);
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  const images = pages
    .map((page) => `<img src="${page.toDataURL('image/jpeg', 0.95)}" alt="" />`)
    .join('');
  doc.open();
  doc.write(`<!doctype html><html><head><title>${title}</title><style>@page{size:A4;margin:0}html,body{margin:0;padding:0;background:#fff}img{display:block;width:210mm;height:297mm;page-break-after:always}img:last-child{page-break-after:auto}</style></head><body>${images}</body></html>`);
  doc.close();
  setTimeout(() => {
    iframe.contentWindow.focus();
    iframe.contentWindow.print();
    setTimeout(() => iframe.remove(), 500);
  }, 400);
}

export function usePrintAndPdf(ref, { title, fileName, onPdfGenerated, paginateFlow = false, flowBrandSrc = null, printFlow = false }) {
  const [isExporting, setIsExporting] = useState(false);
  const [exportAction, setExportAction] = useState(null);
  const [exportError, setExportError] = useState(null);
  const [exportSuccess, setExportSuccess] = useState(null);

  const handlePrint = useCallback(() => {
    const root = ref.current;
    if (!root) return;
    if (printFlow) {
      printFlowDocument(root, title, flowBrandSrc).catch((err) => {
        console.error(`[${title}] Failed to prepare print document:`, err);
      });
      return;
    }
    const iframe = document.createElement('iframe');
    iframe.setAttribute('aria-hidden', 'true');
    Object.assign(iframe.style, { position: 'fixed', right: '0', bottom: '0', width: '0', height: '0', border: '0' });
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument;
    const styles = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'))
      .map((node) => node.outerHTML)
      .join('\n');
    doc.open();
    doc.write(`<!doctype html><html><head><title>${title}</title>${styles}</head><body style="margin:0;background:#fff">${root.outerHTML}</body></html>`);
    doc.close();

    setTimeout(() => {
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
      setTimeout(() => iframe.remove(), 500);
    }, 400);
  }, [flowBrandSrc, printFlow, ref, title]);

  const buildPdf = useCallback(async () => {
    const root = ref.current;
    if (!root) return null;
    if (paginateFlow) return buildFlowPdf(root, flowBrandSrc);
    const pages = Array.from(root.querySelectorAll('.cam-page'));
    let pdf = null;
    for (const page of pages) {
      const canvas = await html2canvas(page, { scale: 2, useCORS: true, logging: false, backgroundColor: '#ffffff' });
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
  }, [flowBrandSrc, paginateFlow, ref]);

  const runExport = useCallback(async (action) => {
    setIsExporting(true);
    setExportAction(action);
    setExportError(null);
    setExportSuccess(null);
    try {
      const pdf = await buildPdf();
      if (!pdf) return;
      if (action === 'save') {
        if (!onPdfGenerated) throw new Error('Save is not configured for this document.');
        await onPdfGenerated(pdf, fileName);
        setExportSuccess('PDF saved successfully.');
        return;
      }
      pdf.save(fileName);
    } catch (err) {
      console.error(`[${title}] Failed to ${action === 'save' ? 'save' : 'generate'} PDF:`, err);
      const backendMessage = err?.response?.data?.message || err?.response?.data?.Message;
      setExportError(backendMessage || err?.message || `Failed to ${action === 'save' ? 'save' : 'generate'} PDF. Please try again.`);
    } finally {
      setIsExporting(false);
      setExportAction(null);
    }
  }, [buildPdf, fileName, onPdfGenerated, title]);

  const handleDownloadPdf = useCallback(async () => runExport('download'), [runExport]);
  const handleSavePdf = useCallback(async () => runExport('save'), [runExport]);

  return {
    handlePrint,
    handleDownloadPdf,
    handleSavePdf,
    isExporting,
    exportAction,
    exportError,
    exportSuccess,
  };
}
