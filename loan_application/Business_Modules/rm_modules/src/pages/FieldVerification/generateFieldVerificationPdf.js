import jsPDF from 'jspdf';
import html2canvas from 'html2canvas';
import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import fieldVerificationService from '../../services/fieldVerificationService';

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function firstNonEmpty(source, keys, fallback = '') {
  for (const key of keys) {
    const val = source?.[key];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return String(val).trim();
    }
  }
  return fallback;
}

function firstNonEmptyAcross(sources, keys, fallback = '') {
  for (const source of sources) {
    const value = firstNonEmpty(source, keys, '');
    if (value) return value;
  }
  return fallback;
}

function nonNumericIdentityCode(value) {
  const text = String(value ?? '').trim();
  return text && !/^\d+$/.test(text) ? text : '';
}

function nonNumericIdentityName(value) {
  const text = String(value ?? '').trim();
  return text && !/^\d+$/.test(text) ? text : '';
}

const PERSON_NAME_KEYS = [
  'displayName', 'DisplayName', 'fullName', 'FullName', 'name', 'Name',
  'userName', 'UserName', 'employeeName', 'EmployeeName', 'rmName', 'RMName',
];

const PERSON_CODE_KEYS = [
  'rmCode', 'RMCode', 'employeeCode', 'EmployeeCode', 'employeeId', 'EmployeeId',
  'code', 'Code',
];

function resolvePersonIdentity(value) {
  if (!value) return { name: '', code: '' };
  if (typeof value === 'string' || typeof value === 'number') {
    const text = String(value).trim();
    return /^\d+$/.test(text) ? { name: '', code: '' } : { name: text, code: '' };
  }
  if (typeof value !== 'object') return { name: '', code: '' };

  const nested = [value.user, value.User, value.rm, value.RM, value.employee, value.Employee];
  return {
    name: nonNumericIdentityName(firstNonEmptyAcross([value, ...nested], PERSON_NAME_KEYS, '')),
    code: nonNumericIdentityCode(firstNonEmptyAcross([value, ...nested], PERSON_CODE_KEYS, '')),
  };
}

function resolveCustomerCode(appData) {
  return firstNonEmptyAcross(
    [appData, appData?.customer, appData?.Customer, appData?.raw?.customer, appData?.raw?.Customer],
    ['customerCode', 'CustomerCode', 'applicantCode', 'ApplicantCode'],
    '',
  );
}

function resolveRmIdentity(verification, appData) {
  const recordedVerifier = resolvePersonIdentity(verification?.verifiedBy);
  const explicitRecordedVerifier = {
    name: nonNumericIdentityName(firstNonEmpty(verification, ['verifiedByName', 'VerifiedByName', 'verifierName', 'VerifierName'], '')),
    code: nonNumericIdentityCode(firstNonEmpty(verification, ['verifiedByCode', 'VerifiedByCode', 'verifierCode', 'VerifierCode'], '')),
  };
  const assignedRm = resolvePersonIdentity(
    appData?.assignedRm
      || appData?.AssignedRm
      || appData?.relationshipManager
      || appData?.RelationshipManager,
  );
  const assignedRmFromApplication = {
    name: nonNumericIdentityName(firstNonEmptyAcross(
      [appData, appData?.customer, appData?.Customer, appData?.raw?.customer, appData?.raw?.Customer],
      ['rmName', 'RmName', 'RMName'],
      '',
    )),
    code: nonNumericIdentityCode(firstNonEmptyAcross(
      [appData, appData?.customer, appData?.Customer, appData?.raw?.customer, appData?.raw?.Customer],
      ['rmCode', 'RmCode', 'RMCode', 'employeeCode', 'EmployeeCode'],
      '',
    )),
  };

  const recordedName = recordedVerifier.name || explicitRecordedVerifier.name;
  const recordedCode = recordedVerifier.code || explicitRecordedVerifier.code;
  const name = recordedName || assignedRm.name || assignedRmFromApplication.name;
  const code = recordedCode || assignedRm.code || assignedRmFromApplication.code;
  return [name, code].filter(Boolean).join(' / ') || 'NA';
}

function formatDateDisplay(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

async function fetchImageAsDataUrl(imageId) {
  if (!imageId) return '';
  try {
    const url = fieldVerificationService.getImageFileUrl(imageId);
    const response = await apiFetch(url);
    if (!response.ok) return '';
    const blob = await response.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => resolve('');
      reader.readAsDataURL(blob);
    });
  } catch {
    return '';
  }
}

function formatFieldAnswerHtml(field, rawValue) {
  const value = String(rawValue ?? '').trim();
  if (!value) return 'NA';

  const inputType = String(field?.inputType || 'TEXT').toUpperCase();
  let parsedArray = null;
  if (value.startsWith('[') && value.endsWith(']')) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) parsedArray = parsed;
    } catch {
      parsedArray = null;
    }
  }
  const isMultiSelect = /MULTI|CHECKBOX/.test(inputType) || Array.isArray(parsedArray);
  if (isMultiSelect) {
    let selectedValues = Array.isArray(parsedArray)
      ? parsedArray
      : value.split(',').map((item) => item.trim()).filter(Boolean);
    if (selectedValues.length === 0) selectedValues = [value];
    const options = Array.isArray(field?.options) ? field.options : [];
    const labels = selectedValues.map((selected) => {
      const match = options.find((option) => String(option).trim().toLowerCase() === String(selected).trim().toLowerCase());
      return match || selected;
    });
    return escapeHtml(labels.join(', '));
  }

  if (Array.isArray(field?.options) && field.options.length > 0) {
    const match = field.options.find((option) => String(option).trim().toLowerCase() === value.toLowerCase());
    return escapeHtml(match || value);
  }

  return escapeHtml(value);
}

function buildReportTitle(verification) {
  const name = String(verification?.fieldVerificationTypeName || 'Field Verification').trim();
  return /report$/i.test(name) ? name : `${name} Report`;
}

function buildVisitDetailRows(verification, appData) {
  const typeKey = `${verification?.fieldVerificationTypeCode || ''} ${verification?.fieldVerificationTypeName || ''}`.toLowerCase();
  const isResidence = /res|residence/.test(typeKey);
  const isProperty = /prop|property/.test(typeKey);

  const appNo = resolveCustomerCode(appData) || 'NA';
  const applicantName = firstNonEmpty(appData, ['applicantName', 'ApplicantName', 'customerName', 'CustomerName', 'fullName', 'FullName'], '');
  const mobile = firstNonEmpty(appData, ['mobileNumber', 'MobileNumber', 'mobile', 'Mobile', 'phone', 'Phone'], '');
  const applicantAndMobile = [applicantName, mobile].filter(Boolean).join(' / ') || 'NA';

  const loanType = firstNonEmpty(appData, ['loanTypeName', 'LoanTypeName', 'productName', 'ProductName', 'loanProductName', 'LoanProductName'], '');
  const loanAmountRaw = firstNonEmpty(appData, ['loanAmount', 'LoanAmount', 'requestedLoanAmount', 'RequestedLoanAmount'], '');
  const loanAmount = loanAmountRaw && Number.isFinite(Number(loanAmountRaw))
    ? `Rs. ${Number(loanAmountRaw).toLocaleString('en-IN')}`
    : loanAmountRaw;
  const loanTypeAndAmount = [loanType, loanAmount].filter(Boolean).join(' — ') || 'NA';

  const propertyOwner = firstNonEmpty(appData, ['propertyOwner', 'PropertyOwner', 'ownerName', 'OwnerName'], '');
  const applicantAndOwner = [applicantName, propertyOwner && propertyOwner !== applicantName ? propertyOwner : ''].filter(Boolean).join(' / ') || 'NA';
  const personMet = firstNonEmpty(appData, ['personMet', 'PersonMet', 'contactPerson', 'ContactPerson'], 'NA');

  const firstImage = (verification?.images || [])[0] || null;
  const visitDateTime = formatDateDisplay(verification?.verifiedOn)
    || firstImage?.stampDateTimeText
    || formatDateDisplay(firstImage?.uploadedOn)
    || 'NA';

  const lat = firstImage?.stampLatitude || firstImage?.uploadLatitude;
  const lng = firstImage?.stampLongitude || firstImage?.uploadLongitude;
  const gpsLocation = lat && lng ? `${lat}, ${lng}` : 'NA';

  if (isResidence) {
    return [
      ['Application / Lead No.', appNo],
      ['Applicant name and mobile', applicantAndMobile],
      ['Loan type and amount', loanTypeAndAmount],
      ['Visit date and time', visitDateTime],
      ['GPS location (lat, long)', gpsLocation],
    ];
  }

  if (isProperty) {
    return [
      ['Application / Lead No.', appNo],
      ['Applicant and property owner name', applicantAndOwner],
      ['Person met, relationship, mobile', personMet],
      ['Visit date and time', visitDateTime],
      ['GPS location (lat, long)', gpsLocation],
    ];
  }

  return [
    ['Application / Lead No.', appNo],
    ['Applicant name and mobile', applicantAndMobile],
    ['Visit date and time', visitDateTime],
    ['GPS location (lat, long)', gpsLocation],
  ];
}

function renderKeyValueTable(sectionTitle, rows) {
  const rowsHtml = rows
    .map(([label, htmlValue]) => `
      <tr>
        <td style="width:42%;padding:5px 8px;border:1px solid #E4EDE7;background:#F4F7F5;font-weight:600;color:#1A2320;vertical-align:top;">${escapeHtml(label)}</td>
        <td style="width:58%;padding:5px 8px;border:1px solid #E4EDE7;color:#1A2320;vertical-align:top;word-break:break-word;">${htmlValue}</td>
      </tr>
    `)
    .join('');

  return `
    <div style="margin-bottom:12px;">
      <div style="font-size:12px;font-weight:700;color:#FFFFFF;background:#0F7A4C;padding:5px 8px;border:1px solid #E4EDE7;border-bottom:none;">
        ${escapeHtml(sectionTitle)}
      </div>
      <table style="width:100%;border-collapse:collapse;font-size:11px;line-height:1.4;">
        <tbody>${rowsHtml}</tbody>
      </table>
    </div>
  `;
}

export async function generateFieldVerificationPdf({
  verification,
  appData = null,
  photoTypesForType = [],
  fieldsForType = [],
  autoDownload = true,
}) {
  if (!verification) return;

  const title = buildReportTitle(verification);
  const typeKey = `${verification?.fieldVerificationTypeCode || ''} ${verification?.fieldVerificationTypeName || ''}`.toLowerCase();
  const isProperty = /prop|property/.test(typeKey);
  const subtitle = isProperty
    ? 'All points are mandatory. Write NA if not applicable. This visit does not replace legal and technical valuation.'
    : 'All points are mandatory. Write NA if not applicable.';

  const appNo = resolveCustomerCode(appData) || 'NA';

  // Fetch all image data URLs in parallel
  const images = verification.images || [];
  const dataUrlEntries = await Promise.all(
    images.map(async (img) => [String(img.fieldVerificationImageId || img.localId), await fetchImageAsDataUrl(img.fieldVerificationImageId)]),
  );
  const imageDataUrlMap = Object.fromEntries(dataUrlEntries);

  // Build Visit Details rows
  const visitRows = buildVisitDetailRows(verification, appData).map(([label, val]) => [label, escapeHtml(val)]);

  // Build Verification Question rows
  const savedValueMap = new Map();
  (verification.fieldValues || []).forEach((fv) => {
    savedValueMap.set(Number(fv.fieldVerificationFieldId), fv.fieldValue);
  });

  const questionRows = fieldsForType.length > 0
    ? fieldsForType.map((field) => [
        field.label,
        formatFieldAnswerHtml(field, savedValueMap.get(Number(field.id)) ?? ''),
      ])
    : (verification.fieldValues || []).map((fv) => [
        fv.fieldLabel || fv.fieldCode || `Field #${fv.fieldVerificationFieldId}`,
        formatFieldAnswerHtml(fv, fv.fieldValue),
      ]);

  // Build Result rows
  const rmName = resolveRmIdentity(verification, appData);
  const signedDate = formatDateDisplay(verification.verifiedOn) || '';
  const resultRows = [
    ['FI status', escapeHtml(verification.fiStatus || 'NA')],
    ['RM remarks and reason', escapeHtml(verification.remarks || 'NA')],
    ['RM name and employee ID', escapeHtml(rmName)],
    ['RM signature and date', signedDate ? `_________________________ &nbsp; (${escapeHtml(signedDate)})` : '_________________________'],
  ];

  // Build Photo Slots for Page 2
  const matchedImageIds = new Set();
  const photoCells = [];

  photoTypesForType.forEach((slot) => {
    const img = images.find((item) => Number(item.fieldVerificationPhotoTypeId) === Number(slot.id));
    if (img) matchedImageIds.add(String(img.fieldVerificationImageId || img.localId));
    const dataUrl = img ? imageDataUrlMap[String(img.fieldVerificationImageId || img.localId)] : '';
    photoCells.push({
      label: slot.name,
      dataUrl,
      caption: img ? [img.stampCityLine, img.stampDateTimeText].filter(Boolean).join(' · ') : '',
    });
  });

  images.forEach((img, idx) => {
    const key = String(img.fieldVerificationImageId || img.localId);
    if (matchedImageIds.has(key)) return;
    photoCells.push({
      label: img.photoTypeName || img.imageType || `Photo ${idx + 1}`,
      dataUrl: imageDataUrlMap[key] || '',
      caption: [img.stampCityLine, img.stampDateTimeText].filter(Boolean).join(' · '),
    });
  });

  const photoGridHtml = photoCells
    .map((cell) => `
      <div style="border:1px solid #E4EDE7;border-radius:4px;overflow:hidden;display:flex;flex-direction:column;background:#ffffff;">
        <div style="background:#EAF5EE;padding:5px 8px;font-size:11px;font-weight:700;color:#1A2320;border-bottom:1px solid #E4EDE7;">
          ${escapeHtml(cell.label)}
        </div>
          <div style="height:225px;display:flex;align-items:center;justify-content:center;background:#FFFFFF;padding:4px;">
          ${cell.dataUrl
            ? `<img src="${cell.dataUrl}" alt="${escapeHtml(cell.label)}" style="max-width:100%;max-height:100%;object-fit:contain;display:block;" />`
            : `<span style="font-size:11px;color:#1A2320;">No photo uploaded</span>`}
        </div>
        ${cell.caption ? `<div style="padding:3px 6px;font-size:9px;color:#1A2320;border-top:1px solid #E4EDE7;background:#FFFFFF;">${escapeHtml(cell.caption)}</div>` : ''}
      </div>
    `)
    .join('');

  // Create off-screen container
  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-10000px';
  host.style.top = '0';
  host.style.width = '794px';
  host.style.background = '#ffffff';
  host.style.fontFamily = 'Arial, Helvetica, sans-serif';
  host.style.color = '#1A2320';

  const page1 = document.createElement('div');
  page1.style.width = '794px';
  page1.style.minHeight = '1122px';
  page1.style.padding = '28px 32px';
  page1.style.boxSizing = 'border-box';
  page1.style.background = '#ffffff';
  page1.style.display = 'flex';
  page1.style.flexDirection = 'column';
  page1.style.justifyContent = 'space-between';
  page1.innerHTML = `
    <div>
      <div style="border-bottom:2px solid #0f7a4c;padding-bottom:8px;margin-bottom:12px;">
        <div style="font-size:18px;font-weight:700;color:#1A2320;">${escapeHtml(title)}</div>
        <div style="font-size:10px;color:#1A2320;margin-top:3px;">${escapeHtml(subtitle)}</div>
      </div>
      ${renderKeyValueTable('Visit details', visitRows)}
      ${questionRows.length > 0 ? renderKeyValueTable('Verification', questionRows) : ''}
      ${renderKeyValueTable('Result', resultRows)}
    </div>
    <div style="text-align:center;font-size:10px;color:#64748b;padding-top:10px;">-- 1 of 2 --</div>
  `;

  const page2 = document.createElement('div');
  page2.style.width = '794px';
  page2.style.minHeight = '1122px';
  page2.style.padding = '28px 32px';
  page2.style.boxSizing = 'border-box';
  page2.style.background = '#ffffff';
  page2.style.display = 'flex';
  page2.style.flexDirection = 'column';
  page2.style.justifyContent = 'space-between';
  page2.innerHTML = `
    <div>
      <div style="border-bottom:2px solid #0f7a4c;padding-bottom:8px;margin-bottom:12px;">
        <div style="font-size:16px;font-weight:700;color:#1A2320;">${escapeHtml(title)}: Photos (date and GPS stamped)</div>
        <div style="font-size:11px;color:#1A2320;margin-top:4px;"><strong>Application / Lead No.:</strong> ${escapeHtml(appNo)}</div>
      </div>
      <div style="display:grid;grid-template-columns:repeat(2, minmax(0, 1fr));gap:12px;">
        ${photoGridHtml || '<div style="font-size:11px;color:#64748b;">No photos available.</div>'}
      </div>
    </div>
    <div style="text-align:center;font-size:10px;color:#64748b;padding-top:10px;">-- 2 of 2 --</div>
  `;

  host.appendChild(page1);
  host.appendChild(page2);
  document.body.appendChild(host);

  try {
    const captureOpts = { scale: 2, useCORS: true, backgroundColor: '#ffffff', logging: false };
    const [canvas1, canvas2] = await Promise.all([
      html2canvas(page1, captureOpts),
      html2canvas(page2, captureOpts),
    ]);

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();

    const addCanvasPage = (canvas, isFirst) => {
      if (!isFirst) pdf.addPage();
      const imgData = canvas.toDataURL('image/jpeg', 0.92);
      const ratio = Math.min(pageWidth / canvas.width, pageHeight / canvas.height);
      const renderWidth = canvas.width * ratio;
      const renderHeight = canvas.height * ratio;
      const x = (pageWidth - renderWidth) / 2;
      pdf.addImage(imgData, 'JPEG', x, 0, renderWidth, renderHeight);
    };

    addCanvasPage(canvas1, true);
    addCanvasPage(canvas2, false);

    const safeType = String(verification.fieldVerificationTypeName || 'FI').replace(/[^a-zA-Z0-9]+/g, '_');
    const safeApp = String(appNo || 'App').replace(/[^a-zA-Z0-9]+/g, '_');
    const fileName = `${safeType}_Report_${safeApp}.pdf`;
    const blob = pdf.output('blob');
    if (autoDownload) {
      pdf.save(fileName);
    }
    return { blob, fileName };
  } finally {
    document.body.removeChild(host);
  }
}
