import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Image as ImageIcon,
  MapPin,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import Button from '../../components/Button/Button';
import Modal from '../../components/Modal/Modal';
import Select from '../../components/Select/Select';
import AuthImage from '../../../../../Core/src/auth/AuthImage';
import { formatDateTime } from '../../utils/dateHelper';
import fieldVerificationService, {
  isFieldVerificationNotFound,
} from '../../services/fieldVerificationService';
import { APPLICATION_LOCKED_CODE } from '../../../../../Core/src/auth/authEvents';
import { getStoredUser } from '../../../../../Core/src/auth/session';
import { isApplicationEditAllowed, getApplicationEditDeniedMessage } from '../../state/ApplicationDraftContext';
import { generateFieldVerificationPdf } from './generateFieldVerificationPdf';
import { resolveCustomerCode } from '../applicationWizard/flowUtils';
import { resolveFieldVerificationSectionCode } from '../../../../../Core/src/services/applicationApplicabilityService';
import './GpsPhotoVerification.css';

const MAX_IMAGES = 10;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_REMARKS_LENGTH = 500;
const IMAGE_TYPES = ['Property', 'Signboard', 'Interior', 'Selfie', 'Other'];
const FI_STATUS_OPTIONS = ['Positive', 'Negative'];
const LONG_TEXT_FIELD_PATTERN = /address|neighbour|neighbor|feedback|remark|stock|detail/i;
const STAMP_FIELDS = [
  'stampCityLine',
  'stampAddress',
  'stampLatitude',
  'stampLongitude',
  'stampDateTimeText',
  'stampNote',
];

function isApplicationLockedError(error) {
  return error?.data?.code === APPLICATION_LOCKED_CODE
    || error?.response?.data?.code === APPLICATION_LOCKED_CODE;
}

const FIELD_LABELS = {
  stampCityLine: 'City Line',
  stampAddress: 'Address',
  stampLatitude: 'Latitude',
  stampLongitude: 'Longitude',
  stampDateTimeText: 'Captured Date and Time',
  stampNote: 'Note',
};

function firstValue(source, names, fallback = '') {
  for (const name of names) {
    const value = source?.[name];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return fallback;
}

function unwrapPayload(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return {};
  return payload.data || payload.value || payload.result || payload;
}

function unwrapCollection(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const candidate = payload.data || payload.value || payload.result || payload.items;
  return Array.isArray(candidate) ? candidate : [];
}

function toText(value) {
  return value === null || value === undefined ? '' : String(value);
}

function toNumberOrNull(value) {
  if (value === null || value === undefined || value === '') return null;
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function normalizeVerificationTypes(payload) {
  return unwrapCollection(payload)
    .map((record) => ({
      id: toNumberOrNull(firstValue(record, ['fieldVerificationTypeId', 'FieldVerificationTypeId'], null)),
      code: toText(firstValue(record, ['fieldVerificationTypeCode', 'FieldVerificationTypeCode'], '')),
      name: toText(firstValue(record, ['fieldVerificationTypeName', 'FieldVerificationTypeName'], '')).trim(),
      isActive: firstValue(record, ['isActive', 'IsActive'], false) === true,
    }))
    .filter((record) => record.id !== null && record.id > 0 && record.name && record.isActive);
}

function normalizePhotoTypes(payload) {
  return unwrapCollection(payload)
    .map((record) => ({
      id: toNumberOrNull(firstValue(record, ['fieldVerificationPhotoTypeId', 'FieldVerificationPhotoTypeId'], null)),
      fieldVerificationTypeId: toNumberOrNull(firstValue(record, ['fieldVerificationTypeId', 'FieldVerificationTypeId'], null)),
      code: toText(firstValue(record, ['photoTypeCode', 'PhotoTypeCode'], '')),
      name: toText(firstValue(record, ['photoTypeName', 'PhotoTypeName'], '')).trim(),
      isActive: firstValue(record, ['isActive', 'IsActive'], true) !== false,
    }))
    .filter((record) => record.id !== null && record.id > 0 && record.name && record.isActive);
}

function parseOptionsJson(raw) {
  if (Array.isArray(raw)) return raw.map((item) => String(item).trim()).filter(Boolean);
  if (!raw || typeof raw !== 'string') return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map((item) => String(item).trim()).filter(Boolean);
  } catch {
    return raw.split(',').map((item) => item.trim()).filter(Boolean);
  }
  return [];
}

function normalizeDynamicFields(payload) {
  return unwrapCollection(payload)
    .map((record) => {
      const inputType = toText(firstValue(record, ['inputType', 'InputType'], 'TEXT')).trim().toUpperCase();
      const optionsJson = toText(firstValue(record, ['optionsJson', 'OptionsJson'], ''));
      return {
        id: toNumberOrNull(firstValue(record, ['fieldVerificationFieldId', 'FieldVerificationFieldId'], null)),
        fieldVerificationTypeId: toNumberOrNull(firstValue(record, ['fieldVerificationTypeId', 'FieldVerificationTypeId'], null)),
        code: toText(firstValue(record, ['fieldCode', 'FieldCode'], '')),
        label: toText(firstValue(record, ['fieldLabel', 'FieldLabel'], '')).trim(),
        inputType: ['TEXT', 'RADIO', 'YES_NO'].includes(inputType) ? inputType : 'TEXT',
        optionsJson,
        options: parseOptionsJson(optionsJson),
        isActive: firstValue(record, ['isActive', 'IsActive'], true) !== false,
      };
    })
    .filter((record) => record.id !== null && record.id > 0 && record.label && record.isActive);
}

function normalizeFieldValues(items) {
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => ({
      fieldVerificationFieldId: toNumberOrNull(firstValue(item, ['fieldVerificationFieldId', 'FieldVerificationFieldId'], null)),
      fieldCode: toText(firstValue(item, ['fieldCode', 'FieldCode'], '')),
      fieldLabel: toText(firstValue(item, ['fieldLabel', 'FieldLabel'], '')),
      inputType: toText(firstValue(item, ['inputType', 'InputType'], 'TEXT')).trim().toUpperCase(),
      fieldValue: toText(firstValue(item, ['fieldValue', 'FieldValue'], '')),
    }))
    .filter((item) => item.fieldVerificationFieldId !== null && item.fieldVerificationFieldId > 0);
}

function isLongTextField(field) {
  const haystack = `${field?.label || ''} ${field?.code || ''}`;
  return LONG_TEXT_FIELD_PATTERN.test(haystack);
}

function parseYesNoValue(rawValue) {
  const text = String(rawValue || '').trim();
  if (!text) return { choice: '', detail: '' };
  if (/^Yes\s*:/i.test(text)) {
    return { choice: 'Yes', detail: text.replace(/^Yes\s*:\s*/i, '') };
  }
  if (/^Yes$/i.test(text)) return { choice: 'Yes', detail: '' };
  if (/^No$/i.test(text)) return { choice: 'No', detail: '' };
  if (/^NA$/i.test(text)) return { choice: 'NA', detail: '' };
  return { choice: '', detail: '' };
}

function formatYesNoValue(choice, detail) {
  if (choice !== 'Yes') return choice;
  const trimmedDetail = String(detail || '').trim();
  return trimmedDetail ? `Yes: ${trimmedDetail}` : 'Yes';
}

function optionalBoolean(source, names, fallback = null) {
  const value = firstValue(source, names, undefined);
  if (value === undefined) return fallback;
  if (typeof value === 'boolean') return value;
  if (value === 0 || value === 1) return Boolean(value);
  return fallback;
}

function makeLocalId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `fv-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function normalizeWarnings(source) {
  const warnings = firstValue(source, ['warnings', 'Warnings'], []);
  if (Array.isArray(warnings)) {
    return warnings.map((warning) => (
      typeof warning === 'string'
        ? warning
        : warning?.message || warning?.Message || JSON.stringify(warning)
    )).filter(Boolean);
  }
  if (warnings && typeof warnings === 'object') return Object.values(warnings).map(String).filter(Boolean);
  return warnings ? [String(warnings)] : [];
}

function normalizeParsedFlags(source) {
  const container = firstValue(source, ['parsedFlags', 'ParsedFlags', 'parseFlags', 'ParseFlags'], {}) || {};
  const aliases = {
    stampCityLine: ['stampCityLineParsed', 'StampCityLineParsed', 'stampCityLineIsParsed', 'StampCityLineIsParsed', 'isStampCityLineParsed', 'IsStampCityLineParsed', 'cityLineParsed', 'CityLineParsed', 'cityLineIsParsed', 'CityLineIsParsed', 'stampCityLine'],
    stampAddress: ['stampAddressParsed', 'StampAddressParsed', 'stampAddressIsParsed', 'StampAddressIsParsed', 'isStampAddressParsed', 'IsStampAddressParsed', 'addressParsed', 'AddressParsed', 'addressIsParsed', 'AddressIsParsed', 'stampAddress'],
    stampLatitude: ['stampLatitudeParsed', 'StampLatitudeParsed', 'stampLatitudeIsParsed', 'StampLatitudeIsParsed', 'isStampLatitudeParsed', 'IsStampLatitudeParsed', 'latitudeParsed', 'LatitudeParsed', 'latitudeIsParsed', 'LatitudeIsParsed', 'stampLatitude'],
    stampLongitude: ['stampLongitudeParsed', 'StampLongitudeParsed', 'stampLongitudeIsParsed', 'StampLongitudeIsParsed', 'isStampLongitudeParsed', 'IsStampLongitudeParsed', 'longitudeParsed', 'LongitudeParsed', 'longitudeIsParsed', 'LongitudeIsParsed', 'stampLongitude'],
    stampDateTimeText: ['stampDateTimeTextParsed', 'StampDateTimeTextParsed', 'stampDateTimeTextIsParsed', 'StampDateTimeTextIsParsed', 'isStampDateTimeTextParsed', 'IsStampDateTimeTextParsed', 'dateTimeParsed', 'DateTimeParsed', 'dateTimeTextParsed', 'DateTimeTextParsed', 'dateTimeTextIsParsed', 'DateTimeTextIsParsed', 'stampDateTimeText'],
    stampNote: ['stampNoteParsed', 'StampNoteParsed', 'stampNoteIsParsed', 'StampNoteIsParsed', 'isStampNoteParsed', 'IsStampNoteParsed', 'noteParsed', 'NoteParsed', 'noteIsParsed', 'NoteIsParsed', 'stampNote'],
  };

  return Object.keys(aliases).reduce((result, field) => {
    const direct = firstValue(source, aliases[field], undefined);
    const nested = firstValue(container, aliases[field], undefined);
    result[field] = typeof direct === 'boolean'
      ? direct
      : (typeof nested === 'boolean' ? nested : true);
    return result;
  }, {});
}

function normalizeImage(source, fallback = {}) {
  const unwrapped = unwrapPayload(source);
  const image = unwrapped?.image || unwrapped?.Image || unwrapped || {};
  const stampDateTimeText = toText(firstValue(
    image,
    ['stampDateTimeText', 'StampDateTimeText'],
    fallback.stampDateTimeText || fallback.stampCapturedOn || '',
  ));
  const stampCapturedOn = toText(firstValue(image, ['stampCapturedOn', 'StampCapturedOn'], stampDateTimeText));
  const fileId = firstValue(image, ['fieldVerificationImageId', 'FieldVerificationImageId', 'id', 'Id'], fallback.fieldVerificationImageId || '');
  const tempId = toText(firstValue(image, ['tempId', 'TempId'], fallback.tempId || ''));

  return {
    localId: fallback.localId || tempId || String(fileId || makeLocalId()),
    fieldVerificationImageId: fileId || '',
    tempId,
    originalFileName: toText(firstValue(image, ['originalFileName', 'OriginalFileName', 'fileName', 'FileName'], fallback.originalFileName || '')),
    fileSizeBytes: firstValue(image, ['fileSizeBytes', 'FileSizeBytes'], fallback.fileSizeBytes || null),
    fileHash: toText(firstValue(image, ['fileHash', 'FileHash'], fallback.fileHash || '')),
    imageType: IMAGE_TYPES.includes(firstValue(image, ['imageType', 'ImageType'], fallback.imageType || 'Other'))
      ? firstValue(image, ['imageType', 'ImageType'], fallback.imageType || 'Other')
      : 'Other',
    fieldVerificationPhotoTypeId: toNumberOrNull(
      firstValue(image, ['fieldVerificationPhotoTypeId', 'FieldVerificationPhotoTypeId'], fallback.fieldVerificationPhotoTypeId ?? null),
    ),
    photoTypeName: toText(firstValue(image, ['photoTypeName', 'PhotoTypeName'], fallback.photoTypeName || '')),
    stampCityLine: toText(firstValue(image, ['stampCityLine', 'StampCityLine'], fallback.stampCityLine || '')),
    stampAddress: toText(firstValue(image, ['stampAddress', 'StampAddress'], fallback.stampAddress || '')),
    stampLatitude: toText(firstValue(image, ['stampLatitude', 'StampLatitude'], fallback.stampLatitude || '')),
    stampLongitude: toText(firstValue(image, ['stampLongitude', 'StampLongitude'], fallback.stampLongitude || '')),
    stampDateTimeText,
    stampCapturedOn,
    stampNote: toText(firstValue(image, ['stampNote', 'StampNote'], fallback.stampNote || '')),
    rawOcrText: toText(firstValue(image, ['rawOcrText', 'RawOcrText'], fallback.rawOcrText || '')),
    exifLatitude: firstValue(image, ['exifLatitude', 'ExifLatitude'], fallback.exifLatitude ?? null),
    exifLongitude: firstValue(image, ['exifLongitude', 'ExifLongitude'], fallback.exifLongitude ?? null),
    exifDateTime: toText(firstValue(image, ['exifDateTime', 'ExifDateTime'], fallback.exifDateTime || '')),
    uploadLatitude: firstValue(image, ['uploadLatitude', 'UploadLatitude'], fallback.uploadLatitude ?? null),
    uploadLongitude: firstValue(image, ['uploadLongitude', 'UploadLongitude'], fallback.uploadLongitude ?? null),
    uploadedOn: firstValue(image, ['uploadedOn', 'UploadedOn'], fallback.uploadedOn ?? null),
    distanceMeters: toNumberOrNull(firstValue(image, ['distanceMeters', 'DistanceMeters'], fallback.distanceMeters ?? null)),
    isLocationMismatch: optionalBoolean(image, ['isLocationMismatch', 'IsLocationMismatch'], fallback.isLocationMismatch ?? null),
    mapUrl: toText(firstValue(image, ['mapUrl', 'MapUrl'], fallback.mapUrl || '')),
    parsedFlags: normalizeParsedFlags(image),
    warnings: normalizeWarnings(image),
    isManuallyEdited: optionalBoolean(image, ['isManuallyEdited', 'IsManuallyEdited'], fallback.isManuallyEdited ?? null),
    fieldVerificationId: firstValue(image, ['fieldVerificationId', 'FieldVerificationId'], fallback.fieldVerificationId || ''),
    previewUrl: fallback.previewUrl || '',
    file: fallback.file || null,
    status: fallback.status || 'ready',
    extractError: fallback.extractError || '',
    gpsStatus: fallback.gpsStatus || (fallback.uploadLatitude != null ? 'captured' : 'unavailable'),
    gpsMessage: fallback.gpsMessage || '',
    ocrSnapshot: fallback.ocrSnapshot || null,
  };
}

function normalizeVerificationRecord(root, applicationProductDetailsId) {
  if (!root || typeof root !== 'object' || Array.isArray(root)) {
    throw new Error('The saved Field Verification response contained an invalid record.');
  }
  const images = firstValue(root, ['images', 'Images', 'fieldVerificationImages', 'FieldVerificationImages'], []);
  if (!Array.isArray(images)) {
    throw new Error('The saved Field Verification response contained an invalid image collection.');
  }
  const imageList = Array.isArray(images) ? images : [];
  const returnedProductId = firstValue(root, [
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
  ], '');

  return {
    fieldVerificationId: firstValue(root, ['fieldVerificationId', 'FieldVerificationId'], ''),
    applicationProductDetailsId: returnedProductId ? toNumberOrNull(returnedProductId) : null,
    returnedApplicationProductDetailsId: returnedProductId,
    agentCustomerId: firstValue(root, ['agentCustomerId', 'AgentCustomerId'], null),
    fieldVerificationTypeId: toNumberOrNull(firstValue(root, ['fieldVerificationTypeId', 'FieldVerificationTypeId'], null)),
    fieldVerificationTypeCode: toText(firstValue(root, ['fieldVerificationTypeCode', 'FieldVerificationTypeCode'], '')),
    fieldVerificationTypeName: toText(firstValue(root, ['fieldVerificationTypeName', 'FieldVerificationTypeName'], '')),
    status: toText(firstValue(root, ['status', 'Status'], '')),
    fiStatus: toText(firstValue(root, ['fiStatus', 'FiStatus'], '')),
    verifiedBy: firstValue(root, ['verifiedBy', 'VerifiedBy'], null),
    verifiedOn: firstValue(root, ['verifiedOn', 'VerifiedOn'], null),
    remarks: toText(firstValue(root, ['remarks', 'Remarks'], '')),
    fieldValues: normalizeFieldValues(firstValue(root, ['fieldValues', 'FieldValues'], [])),
    createdBy: firstValue(root, ['createdBy', 'CreatedBy'], null),
    createdAt: firstValue(root, ['createdAt', 'CreatedAt'], null),
    modifiedBy: firstValue(root, ['modifiedBy', 'ModifiedBy'], null),
    modifiedAt: firstValue(root, ['modifiedAt', 'ModifiedAt'], null),
    warnings: normalizeWarnings(root),
    images: imageList
      .filter((image) => image && image.isActive !== false && image.IsActive !== false)
      .map((image) => normalizeImage(image)),
    selectedApplicationProductDetailsId: Number(applicationProductDetailsId),
  };
}

function normalizeVerificationRecords(payload, applicationProductDetailsId) {
  const payloadValue = unwrapPayload(payload);
  const unwrapped = Array.isArray(payloadValue)
    ? payloadValue
    : (Array.isArray(payloadValue?.items)
      ? payloadValue.items
      : (Array.isArray(payloadValue?.verifications) ? payloadValue.verifications : payloadValue));
  if (unwrapped === null || unwrapped === undefined || unwrapped === '') return [];
  if (Array.isArray(unwrapped)) {
    return unwrapped.map((record) => normalizeVerificationRecord(record, applicationProductDetailsId));
  }
  if (typeof unwrapped !== 'object') {
    throw new Error('The saved Field Verification response had an unexpected format.');
  }
  if (Object.keys(unwrapped).length === 0) return [];
  const hasRecordField = [
    'fieldVerificationId',
    'FieldVerificationId',
    'applicationProductDetailsId',
    'ApplicationProductDetailsId',
    'fieldVerificationTypeId',
    'FieldVerificationTypeId',
    'images',
    'Images',
    'fieldVerificationImages',
    'FieldVerificationImages',
  ].some((field) => Object.prototype.hasOwnProperty.call(unwrapped, field));
  if (!hasRecordField) throw new Error('The saved Field Verification response contained an unexpected record.');
  return [normalizeVerificationRecord(unwrapped, applicationProductDetailsId)];
}

function positiveIdentity(value) {
  const id = Number(value);
  return value !== null && value !== '' && Number.isInteger(id) && id > 0 ? id : null;
}

function hasReturnedValue(value) {
  return value !== null && value !== undefined && value !== '';
}

// A saved record is owned by the application when it was retrieved for that product and any
// identity it carries itself agrees with the authorized customer and product.
function isVerificationOwnedBy(verification, customerId, productId) {
  if (!verification || customerId === null || productId === null) return false;
  if (positiveIdentity(verification.selectedApplicationProductDetailsId) !== productId) return false;
  if (hasReturnedValue(verification.returnedApplicationProductDetailsId)
    && positiveIdentity(verification.returnedApplicationProductDetailsId) !== productId) return false;
  if (hasReturnedValue(verification.agentCustomerId)
    && positiveIdentity(verification.agentCustomerId) !== customerId) return false;
  return true;
}

function assertVerificationProduct(verification, applicationProductDetailsId, message) {
  const returnedId = verification?.returnedApplicationProductDetailsId;
  if (
    returnedId !== null &&
    returnedId !== undefined &&
    returnedId !== '' &&
    (!verification.applicationProductDetailsId || Number(verification.applicationProductDetailsId) !== Number(applicationProductDetailsId))
  ) {
    throw new Error(message);
  }
}

function formatBytes(value) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function captureBrowserLocation() {
  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return Promise.resolve({ status: 'unavailable', message: 'Browser location is not supported.' });
  }

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({
        status: 'captured',
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        message: '',
      }),
      (error) => {
        const message = error?.code === 1
          ? 'Location permission was denied.'
          : error?.code === 2
            ? 'The browser could not determine your location.'
            : error?.code === 3
              ? 'Location capture timed out. Retry from the upload control.'
              : 'Browser location is unavailable.';
        resolve({
          status: error?.code === 1 ? 'permission-denied' : (error?.code === 3 ? 'timeout' : 'unavailable'),
          message,
        });
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  });
}

function coordinateError(value, min, max, label) {
  if (value === null || value === undefined || String(value).trim() === '') return '';
  const numeric = Number(value);
  if (!Number.isFinite(numeric) || numeric < min || numeric > max) {
    return `${label} must be between ${min} and ${max}.`;
  }
  return '';
}

function formatDisplayValue(value, fallback = 'Not available') {
  if (value === null || value === undefined || String(value).trim() === '') return fallback;
  return String(value);
}

function hasExplicitTimezone(value) {
  return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(String(value || '').trim());
}

function formatTimezoneLessTimestamp(value) {
  const text = String(value || '').trim();
  const match = text.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (!match) return '';

  const [, year, month, day, rawHour = '', minute = ''] = match;
  const numericHour = rawHour === '' ? null : Number(rawHour);
  const numericMinute = minute === '' ? null : Number(minute);
  if (
    Number(month) < 1 || Number(month) > 12
    || Number(day) < 1 || Number(day) > 31
    || (numericHour !== null && (numericHour < 0 || numericHour > 23))
    || (numericMinute !== null && (numericMinute < 0 || numericMinute > 59))
  ) return '';

  const datePart = `${String(day).padStart(2, '0')}-${String(month).padStart(2, '0')}-${year}`;
  if (numericHour === null) return datePart;

  const period = numericHour >= 12 ? 'PM' : 'AM';
  const displayHour = numericHour % 12 || 12;
  return `${datePart}, ${String(displayHour).padStart(2, '0')}:${String(numericMinute).padStart(2, '0')} ${period}`;
}

function formatVerificationTimestamp(value) {
  const text = String(value || '').trim();
  if (!text) return '';
  if (hasExplicitTimezone(text)) {
    return formatDateTime(text, text).replace(/\b(am|pm)\b/i, (period) => period.toUpperCase());
  }
  return formatTimezoneLessTimestamp(text) || text;
}

function formatCapturedTimestamp(image) {
  if (String(image?.stampDateTimeText || '').trim()) return image.stampDateTimeText;
  return formatVerificationTimestamp(image?.stampCapturedOn);
}

function formatActor(value) {
  if (value && typeof value === 'object') {
    const displayName = firstValue(value, ['displayName', 'DisplayName', 'name', 'Name', 'fullName', 'FullName'], '');
    return formatActor(displayName);
  }
  const text = String(value ?? '').trim();
  if (!text || /^\d+$/.test(text)) return 'Not available';
  return text;
}

function formatBoolean(value, trueLabel, falseLabel) {
  if (value === true) return trueLabel;
  if (value === false) return falseLabel;
  return 'Not available';
}

function getTrustedMapUrl(image) {
  const raw = String(image?.mapUrl || '').trim();
  if (raw) {
    try {
      const url = new URL(raw);
      const hostname = url.hostname.toLowerCase();
      const trustedHost = hostname === 'maps.google.com'
        || hostname === 'maps.app.goo.gl'
        || ((hostname === 'google.com' || hostname === 'www.google.com') && url.pathname.startsWith('/maps'));
      if (url.protocol === 'https:' && trustedHost) return url.toString();
    } catch {
      // Ignore malformed backend URLs and fall back to validated saved coordinates.
    }
  }

  const latitude = toNumberOrNull(image?.stampLatitude);
  const longitude = toNumberOrNull(image?.stampLongitude);
  if (
    latitude === null || longitude === null
    || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180
  ) return '';

  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${latitude},${longitude}`)}`;
}

function SavedDetail({ label, value, wide = false, tone = '' }) {
  return (
    <div className={`fv-gps-detail${wide ? ' fv-gps-detail--wide' : ''}${tone ? ` fv-gps-detail--${tone}` : ''}`}>
      <span>{label}</span>
      <strong>{formatDisplayValue(value)}</strong>
    </div>
  );
}

function EditableStampField({ field, value, parsed, onChange, disabled, multiline = false, className = '' }) {
  const needsReview = parsed === false;
  return (
    <label className={`fv-gps-field ${className} ${needsReview ? 'fv-gps-field--needs-review' : ''}`}>
      <span>{FIELD_LABELS[field]}{needsReview ? ' · Review required' : ''}</span>
      {multiline ? (
        <textarea
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          rows={2}
        />
      ) : (
        <input
          value={value}
          onChange={(event) => onChange(event.target.value)}
          disabled={disabled}
          inputMode={field.includes('Latitude') || field.includes('Longitude') ? 'decimal' : undefined}
        />
      )}
    </label>
  );
}

function buildIndividualImagePayload(photo) {
  return {
    tempId: photo.tempId,
    imageType: 'Other',
    ...(toNumberOrNull(photo.fieldVerificationPhotoTypeId) !== null
      ? { fieldVerificationPhotoTypeId: toNumberOrNull(photo.fieldVerificationPhotoTypeId) }
      : {}),
    stampCityLine: photo.stampCityLine || null,
    stampAddress: photo.stampAddress || null,
    stampLatitude: photo.stampLatitude || null,
    stampLongitude: photo.stampLongitude || null,
    stampDateTimeText: photo.stampDateTimeText || null,
    stampCapturedOn: photo.stampCapturedOn || photo.stampDateTimeText || null,
    stampNote: photo.stampNote || null,
    rawOcrText: photo.rawOcrText || null,
    uploadLatitude: toNumberOrNull(photo.uploadLatitude),
    uploadLongitude: toNumberOrNull(photo.uploadLongitude),
    isManuallyEdited: Boolean(photo.isManuallyEdited),
  };
}

function VisitDetailsCard({ verificationType, appData, loanTypeName = '', loanProductName = '' }) {
  if (!verificationType && !appData) return null;
  const typeKey = `${verificationType?.code || ''} ${verificationType?.name || ''}`.toLowerCase();
  const isResidence = /res|residence/.test(typeKey);
  const isProperty = /prop|property/.test(typeKey);

  const applicationNumber = firstValue(appData, ['applicationNumber', 'ApplicationNumber', 'applicationId', 'ApplicationId'], '');
  const applicantName = firstValue(appData, ['applicantName', 'ApplicantName', 'customerName', 'CustomerName', 'fullName', 'FullName'], '');
  const resolvedClassificationLabel = [loanTypeName, loanProductName]
    .map((value) => String(value || '').trim())
    .filter(Boolean)
    .join(' / ');
  const loanType = resolvedClassificationLabel || firstValue(appData, ['loanTypeName', 'LoanTypeName', 'productName', 'ProductName', 'loanProductName', 'LoanProductName'], '');
  const loanAmount = firstValue(appData, ['loanAmount', 'LoanAmount', 'requestedLoanAmount', 'RequestedLoanAmount'], '');
  const propertyOwner = firstValue(appData, ['propertyOwner', 'PropertyOwner', 'ownerName', 'OwnerName', 'applicantName', 'ApplicantName', 'customerName'], '');
  const personMet = firstValue(appData, ['personMet', 'PersonMet', 'contactPerson', 'ContactPerson'], '');

  return (
    <div className="fv-gps-visit-details">
      <div className="fv-gps-visit-details__title">
        Visit Details{verificationType?.name ? ` — ${verificationType.name}` : ''}
      </div>
      <div className="fv-gps-visit-details__grid">
        <SavedDetail label="Application No." value={applicationNumber} />
        <SavedDetail label="Applicant Name" value={applicantName} />
        {isResidence && (
          <>
            <SavedDetail label="Loan Type / Product" value={loanType} />
            <SavedDetail label="Loan Amount" value={loanAmount ? `₹ ${Number(loanAmount).toLocaleString('en-IN')}` : ''} />
          </>
        )}
        {isProperty && (
          <>
            <SavedDetail label="Property Owner" value={propertyOwner} />
            <SavedDetail label="Person Met" value={personMet} />
          </>
        )}
        {!isResidence && !isProperty && (
          <SavedDetail label="Loan Type / Product" value={loanType} />
        )}
      </div>
    </div>
  );
}

function DynamicFieldInput({ field, value, onChange, disabled, groupPrefix }) {
  const inputType = field.inputType || 'TEXT';

  if (inputType === 'RADIO') {
    const options = field.options.some((opt) => opt.toUpperCase() === 'NA')
      ? field.options
      : [...field.options, 'NA'];
    return (
      <div className="fv-gps-question-item">
        <span className="fv-gps-question-label">{field.label}</span>
        <div className="fv-gps-radio-group" role="radiogroup" aria-label={field.label}>
          {options.map((option) => (
            <label key={option} className={`fv-gps-radio-pill ${value === option ? 'is-selected' : ''}`}>
              <input
                type="radio"
                name={`${groupPrefix}-field-${field.id}`}
                value={option}
                checked={value === option}
                onChange={() => onChange(option)}
                disabled={disabled}
              />
              <span>{option}</span>
            </label>
          ))}
        </div>
      </div>
    );
  }

  if (inputType === 'YES_NO') {
    const { choice, detail } = parseYesNoValue(value);
    return (
      <div className="fv-gps-question-item">
        <span className="fv-gps-question-label">{field.label}</span>
        <div className="fv-gps-radio-group" role="radiogroup" aria-label={field.label}>
          {['Yes', 'No', 'NA'].map((option) => (
            <label key={option} className={`fv-gps-radio-pill ${choice === option ? 'is-selected' : ''}`}>
              <input
                type="radio"
                name={`${groupPrefix}-field-${field.id}`}
                value={option}
                checked={choice === option}
                onChange={() => onChange(formatYesNoValue(option, option === 'Yes' ? detail : ''))}
                disabled={disabled}
              />
              <span>{option}</span>
            </label>
          ))}
        </div>
        {choice === 'Yes' && (
          <input
            type="text"
            className="fv-gps-question-input fv-gps-question-input--detail"
            value={detail}
            onChange={(event) => onChange(formatYesNoValue('Yes', event.target.value))}
            placeholder="Enter details (optional)"
            disabled={disabled}
          />
        )}
      </div>
    );
  }

  const multiline = isLongTextField(field);
  return (
    <label className={`fv-gps-question-item ${multiline ? 'fv-gps-question-item--wide' : ''}`}>
      <span className="fv-gps-question-label">{field.label}</span>
      {multiline ? (
        <textarea
          className="fv-gps-question-textarea"
          rows={3}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Enter details or NA if not applicable"
          disabled={disabled}
        />
      ) : (
        <input
          type="text"
          className="fv-gps-question-input"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Enter value or NA if not applicable"
          disabled={disabled}
        />
      )}
    </label>
  );
}

function CorrectionDraft({ draft, onFileChange, onChange, onSave, onCancel, isBusy, error }) {
  const photo = draft.photo;
  const slotLabel = draft.photoTypeName ? ` — ${draft.photoTypeName}` : '';
  return (
    <div className="fv-gps-correction-draft">
      <div className="fv-gps-correction-draft__header">
        <strong>{draft.action === 'replace' ? `Replace Photo${slotLabel}` : `Add Photo${slotLabel}`}</strong>
        <Button variant="secondary" size="sm" onClick={onCancel} disabled={isBusy}>Cancel</Button>
      </div>
      {!photo ? (
        <label className="fv-gps-upload-button">
          <Upload size={15} /> Select Photo
          <input type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" onChange={onFileChange} disabled={isBusy} />
        </label>
      ) : (
        <>
          <div className="fv-gps-correction-draft__topline">
            <div className="fv-gps-thumbnail-wrap">
              <img src={photo.previewUrl} alt={photo.originalFileName || 'Correction photo'} className="fv-gps-thumbnail" />
            </div>
            <div className="fv-gps-photo-heading">
              <strong>{photo.originalFileName}</strong>
              <span>{formatBytes(photo.fileSizeBytes)}</span>
              {photo.status === 'extracting' && <span className="fv-gps-status fv-gps-status--loading"><RefreshCw size={13} className="fv-gps-spin" /> Extracting OCR...</span>}
              {photo.status === 'ready' && <span className="fv-gps-status fv-gps-status--ready"><CheckCircle2 size={13} /> OCR ready</span>}
              {photo.status === 'error' && <span className="fv-gps-status fv-gps-status--error"><AlertTriangle size={13} /> Extraction needs attention</span>}
            </div>
          </div>
          {photo.extractError && <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{photo.extractError}</div>}
          <div className="fv-gps-edit-grid">
            <EditableStampField className="fv-gps-field--city-line" field="stampCityLine" value={photo.stampCityLine} parsed={photo.parsedFlags.stampCityLine} onChange={(value) => onChange('stampCityLine', value)} disabled={photo.status === 'extracting' || isBusy} />
            <EditableStampField className="fv-gps-field--address" field="stampAddress" value={photo.stampAddress} parsed={photo.parsedFlags.stampAddress} onChange={(value) => onChange('stampAddress', value)} disabled={photo.status === 'extracting' || isBusy} multiline />
            <EditableStampField className="fv-gps-field--latitude" field="stampLatitude" value={photo.stampLatitude} parsed={photo.parsedFlags.stampLatitude} onChange={(value) => onChange('stampLatitude', value)} disabled={photo.status === 'extracting' || isBusy} />
            <EditableStampField className="fv-gps-field--longitude" field="stampLongitude" value={photo.stampLongitude} parsed={photo.parsedFlags.stampLongitude} onChange={(value) => onChange('stampLongitude', value)} disabled={photo.status === 'extracting' || isBusy} />
            <EditableStampField className="fv-gps-field--captured" field="stampDateTimeText" value={photo.stampDateTimeText || photo.stampCapturedOn} parsed={photo.parsedFlags.stampDateTimeText} onChange={(value) => onChange('stampDateTimeText', value)} disabled={photo.status === 'extracting' || isBusy} />
            <EditableStampField className="fv-gps-field--note" field="stampNote" value={photo.stampNote} parsed={photo.parsedFlags.stampNote} onChange={(value) => onChange('stampNote', value)} disabled={photo.status === 'extracting' || isBusy} multiline />
          </div>
          <div className="fv-gps-correction-draft__actions">
            <Button variant="primary" size="sm" onClick={onSave} disabled={isBusy || photo.status !== 'ready'}>{isBusy ? 'Saving...' : (draft.action === 'replace' ? 'Replace Photo' : 'Save Photo')}</Button>
          </div>
        </>
      )}
      {error && <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{error}</div>}
    </div>
  );
}

function SavedVerification({
  verification,
  applicationProductDetailsId,
  agentCustomerId,
  appData,
  loanTypeName = '',
  loanProductName = '',
  photoTypesForType = [],
  fieldsForType = [],
  onSaveFields,
  unavailableImages,
  onImageError,
  readOnly,
  correctionDraft,
  onAddPhoto,
  onReplacePhoto,
  onDeletePhoto,
  onCancelCorrection,
  onCorrectionFileChange,
  onCorrectionChange,
  onSaveCorrection,
  correctionBusy,
  correctionLocked,
  correctionError,
}) {
  const [selectedImage, setSelectedImage] = useState(null);
  const [isEditingFields, setIsEditingFields] = useState(false);
  const [editFieldValues, setEditFieldValues] = useState({});
  const [editFiStatus, setEditFiStatus] = useState('');
  const [editRemarks, setEditRemarks] = useState('');
  const [fieldsSaving, setFieldsSaving] = useState(false);
  const [fieldsError, setFieldsError] = useState('');
  const [fieldsSuccess, setFieldsSuccess] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isSavingPdf, setIsSavingPdf] = useState(false);
  const [fiReportDoc, setFiReportDoc] = useState(null);
  const [pdfFeedback, setPdfFeedback] = useState({ type: '', message: '' });
  const [isDetailsExpanded, setIsDetailsExpanded] = useState(false);
  const [pdfPreview, setPdfPreview] = useState({ open: false, status: 'idle', url: '', error: '' });
  const reportRequestRef = useRef(0);
  const pdfPreviewRequestRef = useRef(0);
  const pdfPreviewUrlRef = useRef(null);

  const resolvedAppProdId = verification.applicationProductDetailsId || applicationProductDetailsId;
  const resolvedAgentCustomerId = verification.agentCustomerId || agentCustomerId || firstValue(appData, ['agentCustomerId', 'AgentCustomerId', 'fieldVerificationAgentCustomerId'], '');
  const resolvedCustomerCode = resolveCustomerCode(appData);
  const verificationImageRevision = useMemo(
    () => (verification.images || [])
      .map((image) => [
        image.fieldVerificationImageId || image.localId || '',
        image.modifiedAt || image.ModifiedAt || '',
        image.fileHash || image.FileHash || '',
        image.originalFileName || image.OriginalFileName || '',
        image.stampDateTimeText || image.StampDateTimeText || '',
      ].join(':'))
      .join('|'),
    [verification.images],
  );
  const verificationFieldRevision = useMemo(
    () => (verification.fieldValues || [])
      .map((field) => `${field.fieldVerificationFieldId}:${field.fieldValue}`)
      .join('|'),
    [verification.fieldValues],
  );

  const releasePdfPreviewUrl = useCallback(() => {
    if (pdfPreviewUrlRef.current) {
      URL.revokeObjectURL(pdfPreviewUrlRef.current);
      pdfPreviewUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    const requestId = ++reportRequestRef.current;
    let active = true;
    releasePdfPreviewUrl();
    setPdfPreview({ open: false, status: 'idle', url: '', error: '' });
    setFiReportDoc(null);
    if (!resolvedAppProdId || !verification.fieldVerificationId) return undefined;
    fieldVerificationService.getFiReportDocument(resolvedAppProdId, verification.fieldVerificationId)
      .then((res) => {
        if (!active || requestId !== reportRequestRef.current) return;
        const doc = res ? unwrapPayload(res) : null;
        const documentId = doc?.documentId ?? doc?.DocumentId;
        const returnedProductId = doc?.applicationProductDetailsId ?? doc?.ApplicationProductDetailsId;
        const returnedVerificationId = doc?.fieldVerificationId ?? doc?.FieldVerificationId;
        if (returnedProductId != null && Number(returnedProductId) !== Number(resolvedAppProdId)) {
          setFiReportDoc(null);
          return;
        }
        if (returnedVerificationId != null && String(returnedVerificationId) !== String(verification.fieldVerificationId)) {
          setFiReportDoc(null);
          return;
        }
        setFiReportDoc(documentId ? {
          documentId,
          fileName: doc.fileName ?? doc.FileName ?? 'FI_Report.pdf',
          fiReportRequiresRefresh: Boolean(doc.fiReportRequiresRefresh ?? doc.FiReportRequiresRefresh),
          uploadedAt: doc.uploadedAt ?? doc.UploadedAt ?? null,
          modifiedAt: doc.modifiedAt ?? doc.ModifiedAt ?? null,
          applicationProductDetailsId: returnedProductId ?? resolvedAppProdId,
          fieldVerificationId: returnedVerificationId ?? verification.fieldVerificationId,
        } : null);
      })
      .catch(() => {
        if (active && requestId === reportRequestRef.current) setFiReportDoc(null);
      });
    return () => {
      active = false;
      releasePdfPreviewUrl();
      setPdfPreview({ open: false, status: 'idle', url: '', error: '' });
    };
  }, [releasePdfPreviewUrl, resolvedAppProdId, verification.fieldVerificationId, verification.modifiedAt, verificationImageRevision, verificationFieldRevision, verification.fiStatus, verification.remarks]);

  useEffect(() => () => {
    reportRequestRef.current += 1;
    pdfPreviewRequestRef.current += 1;
    releasePdfPreviewUrl();
  }, [releasePdfPreviewUrl]);

  const handleSaveOrRegeneratePdf = async () => {
    if (isSavingPdf) return;
    if (!resolvedCustomerCode) {
      setPdfFeedback({
        type: 'error',
        message: 'The customer code for this application could not be confirmed. Reload the application before saving the FI Report PDF.',
      });
      return;
    }
    reportRequestRef.current += 1;
    pdfPreviewRequestRef.current += 1;
    releasePdfPreviewUrl();
    setPdfPreview({ open: false, status: 'idle', url: '', error: '' });
    setIsSavingPdf(true);
    setPdfFeedback({ type: '', message: '' });
    try {
      const generated = await generateFieldVerificationPdf({
        verification,
        appData,
        photoTypesForType,
        fieldsForType,
        autoDownload: false,
      });
      if (!generated?.blob) throw new Error('Unable to generate FI Report PDF.');

      const authenticatedRm = getStoredUser(['RM']);
      const uploadedBy = authenticatedRm?.userId
        ?? authenticatedRm?.UserId
        ?? authenticatedRm?.rmId
        ?? authenticatedRm?.RMId
        ?? '';
      const pdfFile = new File([generated.blob], generated.fileName, { type: 'application/pdf' });
      const formData = new FormData();
      formData.append('file', pdfFile);
      formData.append('applicationProductDetailsId', String(resolvedAppProdId));
      if (resolvedAgentCustomerId) formData.append('agentCustomerId', String(resolvedAgentCustomerId));
      if (resolvedCustomerCode) formData.append('customerCode', String(resolvedCustomerCode));
      formData.append('documentType', 'FI_REPORT');
      formData.append('fieldVerificationId', String(verification.fieldVerificationId));
      if (uploadedBy) formData.append('uploadedBy', String(uploadedBy));

      const response = fiReportDoc?.documentId
        ? await fieldVerificationService.replaceFiReportPdf(fiReportDoc.documentId, formData)
        : await fieldVerificationService.uploadFiReportPdf(formData);

      const saved = unwrapPayload(response);
      setFiReportDoc({
        documentId: saved?.documentId ?? saved?.DocumentId ?? fiReportDoc?.documentId,
        fileName: saved?.fileName ?? saved?.FileName ?? generated.fileName,
        fiReportRequiresRefresh: Boolean(saved?.fiReportRequiresRefresh ?? saved?.FiReportRequiresRefresh ?? false),
        uploadedAt: saved?.uploadedAt ?? saved?.UploadedAt ?? null,
        modifiedAt: saved?.modifiedAt ?? saved?.ModifiedAt ?? null,
        applicationProductDetailsId: saved?.applicationProductDetailsId ?? saved?.ApplicationProductDetailsId ?? resolvedAppProdId,
        fieldVerificationId: saved?.fieldVerificationId ?? saved?.FieldVerificationId ?? verification.fieldVerificationId,
      });
      setPdfFeedback({
        type: 'success',
        message: fiReportDoc?.documentId ? 'FI Report PDF regenerated and saved.' : 'FI Report PDF saved successfully.',
      });
    } catch (error) {
      setPdfFeedback({ type: 'error', message: error.message || 'Unable to save FI Report PDF.' });
    } finally {
      setIsSavingPdf(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (isDownloadingPdf) return;
    setIsDownloadingPdf(true);
    setPdfFeedback({ type: '', message: '' });
    try {
      if (fiReportDoc?.documentId) {
        await fieldVerificationService.downloadFiReportPdf(fiReportDoc.documentId, fiReportDoc.fileName || 'FI_Report.pdf');
      } else {
        await generateFieldVerificationPdf({
          verification,
          appData,
          photoTypesForType,
          fieldsForType,
          autoDownload: true,
        });
      }
    } catch (error) {
      setPdfFeedback({ type: 'error', message: error.message || 'Unable to download FI Report PDF.' });
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const handleClosePdfPreview = useCallback(() => {
    pdfPreviewRequestRef.current += 1;
    releasePdfPreviewUrl();
    setPdfPreview({ open: false, status: 'idle', url: '', error: '' });
  }, [releasePdfPreviewUrl]);

  const handleViewPdf = useCallback(async () => {
    const documentId = fiReportDoc?.documentId;
    if (!documentId) {
      setPdfPreview({ open: true, status: 'unavailable', url: '', error: 'Save FI Report PDF first to view the stored report.' });
      return;
    }
    if (fiReportDoc.applicationProductDetailsId != null
      && Number(fiReportDoc.applicationProductDetailsId) !== Number(resolvedAppProdId)) {
      setPdfPreview({ open: true, status: 'error', url: '', error: 'The stored FI Report does not belong to this application product.' });
      return;
    }
    if (fiReportDoc.fieldVerificationId != null
      && String(fiReportDoc.fieldVerificationId) !== String(verification.fieldVerificationId)) {
      setPdfPreview({ open: true, status: 'error', url: '', error: 'The stored FI Report does not belong to this verification.' });
      return;
    }
    if (fiReportDoc.fiReportRequiresRefresh) {
      setPdfPreview({ open: true, status: 'unavailable', url: '', error: 'This FI Report is out of date. Regenerate and save the report before viewing it.' });
      return;
    }

    const requestId = ++pdfPreviewRequestRef.current;
    releasePdfPreviewUrl();
    setPdfPreview({ open: true, status: 'loading', url: '', error: '' });
    try {
      const { blob, contentType } = await fieldVerificationService.getFiReportPdfBlob(documentId);
      if (requestId !== pdfPreviewRequestRef.current) return;
      const type = String(contentType || blob.type || '').toLowerCase();
      if (type && !type.includes('pdf')) throw new Error('The stored FI Report is not a PDF document.');
      const url = URL.createObjectURL(blob);
      pdfPreviewUrlRef.current = url;
      setPdfPreview({ open: true, status: 'ready', url, error: '' });
    } catch (error) {
      if (requestId !== pdfPreviewRequestRef.current) return;
      releasePdfPreviewUrl();
      setPdfPreview({ open: true, status: 'error', url: '', error: error.message || 'Unable to load the stored FI Report PDF.' });
    }
  }, [fiReportDoc, releasePdfPreviewUrl, resolvedAppProdId, verification.fieldVerificationId]);

  const hasCorrection = correctionDraft?.fieldVerificationId === String(verification.fieldVerificationId);
  const canDelete = verification.images.length > 1;
  const maxAllowedPhotos = Math.max(MAX_IMAGES, photoTypesForType.length);

  useEffect(() => {
    if (isEditingFields || hasCorrection) setIsDetailsExpanded(true);
  }, [hasCorrection, isEditingFields]);

  const filledPhotoTypeIds = useMemo(() => new Set(
    verification.images
      .map((img) => img.fieldVerificationPhotoTypeId)
      .filter((id) => id !== null && id > 0),
  ), [verification.images]);

  const remainingPhotoSlots = useMemo(
    () => photoTypesForType.filter((pt) => !filledPhotoTypeIds.has(pt.id)),
    [filledPhotoTypeIds, photoTypesForType],
  );

  const startEditingFields = () => {
    const initialValues = {};
    (verification.fieldValues || []).forEach((fv) => {
      initialValues[fv.fieldVerificationFieldId] = fv.fieldValue || '';
    });
    setEditFieldValues(initialValues);
    setEditFiStatus(verification.fiStatus || '');
    setEditRemarks(verification.remarks || '');
    setFieldsError('');
    setFieldsSuccess(false);
    setIsEditingFields(true);
  };

  const handleSaveFieldsClick = async () => {
    if (!onSaveFields || fieldsSaving) return;
    if (editRemarks.length > MAX_REMARKS_LENGTH) {
      setFieldsError(`Remarks must be ${MAX_REMARKS_LENGTH} characters or fewer.`);
      return;
    }
    if (!FI_STATUS_OPTIONS.includes(editFiStatus)) {
      setFieldsError('Select Positive or Negative before saving the Field Verification result.');
      return;
    }
    setFieldsSaving(true);
    setFieldsError('');
    setFieldsSuccess(false);
    try {
      const fieldValuesPayload = fieldsForType
        .filter((f) => String(editFieldValues[f.id] ?? '').trim() !== '')
        .map((f) => ({
          fieldVerificationFieldId: f.id,
          fieldValue: String(editFieldValues[f.id]).trim(),
        }));
      await onSaveFields(verification.fieldVerificationId, {
        fieldValues: fieldValuesPayload,
        fiStatus: editFiStatus,
        remarks: editRemarks.trim() || null,
      });
      setIsEditingFields(false);
      setFieldsSuccess(true);
    } catch (error) {
      setFieldsError(error.message || 'Unable to update verification details.');
    } finally {
      setFieldsSaving(false);
    }
  };

  const verificationTypeMeta = {
    code: verification.fieldVerificationTypeCode,
    name: verification.fieldVerificationTypeName,
  };

  return (
    <div className="fv-gps-saved">
      <div className="fv-gps-saved-summary">
        <div><span>Verified On</span><strong>{formatDisplayValue(formatVerificationTimestamp(verification.verifiedOn))}</strong></div>
        <div><span>Verified By</span><strong>{formatActor(verification.verifiedBy)}</strong></div>
        <div><span>Verification Type</span><strong>{formatDisplayValue(verification.fieldVerificationTypeName, 'Verification Type Not Available')}</strong></div>
        <div><span>Active Photos</span><strong>{verification.images.length}{photoTypesForType.length > 0 ? `/${photoTypesForType.length}` : `/${MAX_IMAGES}`}</strong></div>
        <div>
          <span>FI Result</span>
          <strong className={verification.fiStatus === 'Negative' ? 'fv-gps-result--negative' : (verification.fiStatus === 'Positive' ? 'fv-gps-result--positive' : '')}>
            {formatDisplayValue(verification.fiStatus, 'Not set')}
          </strong>
        </div>
        <div><span>Status</span><strong>{formatDisplayValue(verification.status, 'Saved')} <CheckCircle2 size={13} aria-hidden="true" /></strong></div>
      </div>

      {!readOnly && !hasCorrection && (
        <div className="fv-gps-saved-actions">
          {photoTypesForType.length > 0 ? (
            remainingPhotoSlots.length > 0 ? (
              <div className="fv-gps-remaining-slots">
                <div className="fv-gps-remaining-slots__buttons">
                  {remainingPhotoSlots.map((slot) => (
                    <Button
                      key={slot.id}
                      variant="outline"
                      size="sm"
                      onClick={() => onAddPhoto(verification, slot)}
                      disabled={correctionLocked}
                    >
                      <Upload size={13} /> {slot.name}
                    </Button>
                  ))}
                </div>
              </div>
            ) : null
          ) : (
            <Button variant="primary" size="sm" onClick={() => onAddPhoto(verification, null)} disabled={correctionLocked || verification.images.length >= maxAllowedPhotos}><Upload size={14} /> Add Photo</Button>
          )}
        </div>
      )}
      {hasCorrection && (
        <CorrectionDraft
          draft={correctionDraft}
          onFileChange={onCorrectionFileChange}
          onChange={onCorrectionChange}
          onSave={onSaveCorrection}
          onCancel={onCancelCorrection}
          isBusy={correctionBusy}
          error={correctionError}
        />
      )}

      <div className="fv-gps-pdf-actions">
        <div className="fv-gps-pdf-actions__row">
          {!readOnly && (
            <Button
              variant={fiReportDoc?.fiReportRequiresRefresh ? 'primary' : 'outline'}
              size="sm"
              icon={<RefreshCw size={14} className={isSavingPdf ? 'fv-gps-spin' : ''} />}
              onClick={handleSaveOrRegeneratePdf}
              disabled={isSavingPdf || isDownloadingPdf}
            >
              {isSavingPdf
                ? 'Saving PDF...'
                : (fiReportDoc?.documentId
                  ? (fiReportDoc.fiReportRequiresRefresh ? 'Regenerate & Save PDF' : 'Regenerate PDF')
                  : 'Save FI Report PDF')}
            </Button>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={handleViewPdf}
            disabled={isDownloadingPdf || isSavingPdf}
          >
            View PDF
          </Button>
          <Button
            variant="outline"
            size="sm"
            icon={<Download size={14} />}
            onClick={handleDownloadPdf}
            disabled={isDownloadingPdf || isSavingPdf}
          >
            {isDownloadingPdf ? 'Downloading...' : (fiReportDoc?.documentId ? 'Download Saved PDF' : 'Download FI Report PDF')}
          </Button>
          {!readOnly && !isEditingFields && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => { setIsDetailsExpanded(true); startEditingFields(); }}
              disabled={correctionLocked}
            >
              Edit Questions &amp; Result
            </Button>
          )}
        </div>

        {fiReportDoc?.fiReportRequiresRefresh && (
          <div className="aw-inline-alert aw-inline-alert--amber">
            <AlertTriangle size={14} /> FI details or photos were updated after the PDF was saved. Click &ldquo;Regenerate &amp; Save PDF&rdquo; to update the stored document.
          </div>
        )}
        {pdfFeedback.message && (
          <div className={`fv-gps-feedback fv-gps-feedback--${pdfFeedback.type === 'error' ? 'error' : 'success'}`}>
            {pdfFeedback.type === 'error' ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
            {pdfFeedback.message}
          </div>
        )}

        {fieldsSuccess && (
          <div className="fv-gps-feedback fv-gps-feedback--success"><CheckCircle2 size={14} />Verification questions and result updated.</div>
        )}
      </div>

      <div className="fv-gps-details-toggle-row">
        <button
          type="button"
          className="fv-gps-details-toggle"
          onClick={() => setIsDetailsExpanded((expanded) => !expanded)}
          aria-expanded={isDetailsExpanded}
        >
          <span aria-hidden="true">{isDetailsExpanded ? '▾' : '▸'}</span>
          <span>Verification Details</span>
        </button>
      </div>

      {isDetailsExpanded && (
        <div className="fv-gps-details-panel">
          <VisitDetailsCard
            verificationType={verificationTypeMeta}
            appData={appData}
            loanTypeName={loanTypeName}
            loanProductName={loanProductName}
          />

          <div className="fv-gps-saved-questions">
            <div className="fv-gps-saved-questions__header">
              <strong>Verification Questions &amp; Result</strong>
            </div>

            {isEditingFields ? (
          <div className="fv-gps-questions-edit-box">
            {fieldsForType.length > 0 && (
              <div className="fv-gps-questions-grid">
                {fieldsForType.map((field) => (
                  <DynamicFieldInput
                    key={field.id}
                    field={field}
                    value={editFieldValues[field.id] ?? ''}
                    onChange={(nextVal) => setEditFieldValues((prev) => ({ ...prev, [field.id]: nextVal }))}
                    disabled={fieldsSaving}
                    groupPrefix={`saved-${verification.fieldVerificationId}`}
                  />
                ))}
              </div>
            )}

            <div className="fv-gps-result-section">
              <div className="fv-gps-question-item">
                <span className="fv-gps-question-label">FI Result (Status)</span>
                <div className="fv-gps-radio-group" role="radiogroup" aria-label="FI Result">
                  {FI_STATUS_OPTIONS.map((opt) => (
                    <label key={opt} className={`fv-gps-radio-pill ${editFiStatus === opt ? 'is-selected' : ''} ${opt === 'Negative' ? 'is-negative' : ''}`}>
                      <input
                        type="radio"
                        name={`saved-fi-status-${verification.fieldVerificationId}`}
                        value={opt}
                        checked={editFiStatus === opt}
                        onChange={() => setEditFiStatus(opt)}
                        disabled={fieldsSaving}
                      />
                      <span>{opt}</span>
                    </label>
                  ))}
                </div>
              </div>

              <label className="fv-gps-remarks-field">
                <span>Verification Remarks <small>({editRemarks.length}/{MAX_REMARKS_LENGTH})</small></span>
                <textarea
                  value={editRemarks}
                  onChange={(event) => setEditRemarks(event.target.value.slice(0, MAX_REMARKS_LENGTH))}
                  maxLength={MAX_REMARKS_LENGTH}
                  rows={3}
                  placeholder="Add remarks for this verification (max 500 characters)"
                  disabled={fieldsSaving}
                />
              </label>
            </div>

            {fieldsError && <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{fieldsError}</div>}

            <div className="fv-gps-correction-draft__actions">
              <Button variant="secondary" size="sm" onClick={() => { setIsEditingFields(false); setFieldsError(''); }} disabled={fieldsSaving}>
                Cancel
              </Button>
              <Button variant="primary" size="sm" onClick={handleSaveFieldsClick} disabled={fieldsSaving}>
                {fieldsSaving ? 'Saving...' : 'Save Questions & Result'}
              </Button>
            </div>
          </div>
            ) : (
              <>
            {(verification.fieldValues || []).length > 0 && (
              <div className="fv-gps-saved-field-values">
                {verification.fieldValues.map((fv) => (
                  <SavedDetail
                    key={fv.fieldVerificationFieldId}
                    label={fv.fieldLabel || fv.fieldCode || `Field #${fv.fieldVerificationFieldId}`}
                    value={fv.fieldValue}
                  />
                ))}
              </div>
            )}
            <div className="fv-gps-remarks-readonly">
              <strong>Verification Remarks</strong>
              <span>{formatDisplayValue(verification.remarks)}</span>
            </div>
              </>
            )}
          </div>

          {verification.warnings.length > 0 && (
            <div className="fv-gps-warning-list fv-gps-saved-warnings">
              <AlertTriangle size={14} />
              <div>{verification.warnings.map((warning, index) => <span key={`${warning}-${index}`}>{warning}</span>)}</div>
            </div>
          )}

          <div className="fv-gps-saved-grid">
        {verification.images.map((image, index) => {
          const imageId = String(image.fieldVerificationImageId || image.localId || index);
          const missing = unavailableImages.has(imageId);
          const imageUrl = !missing && image.fieldVerificationImageId
            ? fieldVerificationService.getImageFileUrl(image.fieldVerificationImageId)
            : '';
          const mapUrl = getTrustedMapUrl(image);
          const displayPhotoLabel = image.photoTypeName || image.imageType || 'Other';
          return (
            <article className="fv-gps-saved-card" key={imageId}>
              <div className="fv-gps-saved-preview-wrap">
                {imageUrl ? (
                  <button
                    type="button"
                    className="fv-gps-image-button"
                    onClick={() => setSelectedImage({ ...image, imageUrl, index, displayPhotoLabel })}
                    aria-label={`View saved verification photo ${index + 1}`}
                  >
                    <AuthImage
                      src={imageUrl}
                      alt={displayPhotoLabel}
                      onError={() => onImageError(imageId)}
                    />
                  </button>
                ) : (
                  <div className="fv-gps-saved-preview"><div className="fv-gps-missing-image"><ImageIcon size={22} /><span>Image file unavailable</span></div></div>
                )}
                {imageUrl && <span className="fv-gps-image-hint">Click to enlarge</span>}
              </div>
              <div className="fv-gps-saved-details">
                <div className="fv-gps-saved-card-heading">
                  <strong>{displayPhotoLabel}</strong>
                  <div className="fv-gps-saved-card-heading__actions">
                    <span className="fv-gps-status fv-gps-status--saved">Photo {index + 1}</span>
                    {!readOnly && <>
                      <Button variant="outline" size="sm" onClick={() => onReplacePhoto(verification, image)} disabled={correctionLocked}>Replace</Button>
                      <Button variant="secondary" size="sm" onClick={() => onDeletePhoto(verification, image)} disabled={correctionLocked || !canDelete}>Delete</Button>
                    </>}
                  </div>
                </div>
                <SavedDetail label="City Line" value={image.stampCityLine} />
                <SavedDetail label="Stamp Address" value={image.stampAddress} wide />
                <SavedDetail label="Stamp Latitude" value={image.stampLatitude} />
                <SavedDetail label="Stamp Longitude" value={image.stampLongitude} />
                <SavedDetail label="Captured Date and Time" value={formatCapturedTimestamp(image)} />
                <SavedDetail label="Stamp Note" value={image.stampNote} wide />
                <SavedDetail label="Upload Latitude" value={image.uploadLatitude} />
                <SavedDetail label="Upload Longitude" value={image.uploadLongitude} />
                <SavedDetail label="Uploaded On" value={formatVerificationTimestamp(image.uploadedOn)} />
                <SavedDetail label="Distance" value={image.distanceMeters === null ? null : `${image.distanceMeters} m`} />
                <SavedDetail
                  label="Location Status"
                  value={formatBoolean(image.isLocationMismatch, 'Mismatch', 'No mismatch')}
                  tone={image.isLocationMismatch === true ? 'warning' : ''}
                />
                <SavedDetail label="Edit Status" value={formatBoolean(image.isManuallyEdited, 'Manually edited', 'Not manually edited')} />
                {mapUrl && (
                  <div className="fv-gps-detail fv-gps-detail--wide">
                    <span>Location</span>
                    <a href={mapUrl} target="_blank" rel="noopener noreferrer">View on Map</a>
                  </div>
                )}
                {image.warnings.length > 0 && (
                  <div className="fv-gps-saved-inline-warning fv-gps-detail--wide">
                    <span>Backend Warnings</span>
                    <div>{image.warnings.map((warning, warningIndex) => <span key={`${warning}-${warningIndex}`}>{warning}</span>)}</div>
                  </div>
                )}
              </div>
            </article>
          );
        })}
          </div>

          {verification.images.length === 0 && (
            <div className="fv-gps-empty">The saved verification has no active images.</div>
          )}
        </div>
      )}

      <Modal
        show={Boolean(selectedImage)}
        onHide={() => setSelectedImage(null)}
        title={selectedImage ? (selectedImage.displayPhotoLabel || `Saved Verification Photo ${selectedImage.index + 1}`) : ''}
        size="lg"
      >
        {selectedImage && (
          <div className="fv-gps-image-modal">
            <AuthImage src={selectedImage.imageUrl} alt={selectedImage.displayPhotoLabel || `Saved verification photo ${selectedImage.index + 1}`} />
          </div>
        )}
      </Modal>

      <Modal
        show={pdfPreview.open}
        onHide={handleClosePdfPreview}
        title={`${verification.fieldVerificationTypeName || 'Field Verification'} PDF`}
        size="lg"
        footer={(
          <>
            <Button
              variant="outline"
              size="sm"
              icon={<Download size={14} />}
              onClick={handleDownloadPdf}
              disabled={pdfPreview.status !== 'ready' || isDownloadingPdf || isSavingPdf}
            >
              {isDownloadingPdf ? 'Downloading...' : 'Download PDF'}
            </Button>
            <Button variant="secondary" size="sm" onClick={handleClosePdfPreview}>
              Close
            </Button>
          </>
        )}
      >
        {pdfPreview.status === 'loading' && (
          <div className="fv-gps-pdf-preview-state" role="status">Loading stored FI Report PDF...</div>
        )}
        {pdfPreview.status === 'unavailable' && (
          <div className="fv-gps-pdf-preview-state fv-gps-pdf-preview-state--warning">{pdfPreview.error}</div>
        )}
        {pdfPreview.status === 'error' && (
          <div className="fv-gps-pdf-preview-state fv-gps-pdf-preview-state--error">{pdfPreview.error}</div>
        )}
        {pdfPreview.status === 'ready' && pdfPreview.url && (
          <iframe
            className="fv-gps-pdf-preview-frame"
            src={pdfPreview.url}
            title={`${verification.fieldVerificationTypeName || 'Field Verification'} PDF preview`}
          />
        )}
      </Modal>
    </div>
  );
}

export default function GpsPhotoVerification({
  applicationProductDetailsId,
  agentCustomerId,
  appData = null,
  loanTypeName = '',
  loanProductName = '',
  applicableFiSections = [],
  applicabilityResolved = false,
  readOnly = false,
  editState,
  onUnsavedChange,
  onLoadStateChange,
}) {
  const hasMandatoryFiSection = (Array.isArray(applicableFiSections) ? applicableFiSections : []).some((section) => (
    section?.isMandatory === true || section?.IsMandatory === true
  ));
  // Field verification images are application data, not KYC documents covered by
  // documentReplacementScope, so every write requires confirmed canEditApplication.
  // The write target (customer from the application record, selected product) must be the
  // exact application the edit-state authorized.
  const targetCustomerId = positiveIdentity(agentCustomerId);
  const targetProductId = positiveIdentity(applicationProductDetailsId);
  const identityConfirmed = targetCustomerId !== null
    && targetProductId !== null
    && targetCustomerId === positiveIdentity(editState?.agentCustomerId)
    && targetProductId === positiveIdentity(editState?.applicationProductDetailsId);
  const mutationAllowedRef = useRef(false);
  mutationAllowedRef.current = !readOnly && identityConfirmed && isApplicationEditAllowed(editState);
  const mutationDeniedMessage = identityConfirmed
    ? getApplicationEditDeniedMessage(editState)
    : 'The Field Verification customer or application product could not be confirmed for the authorized application. Reload the page before making changes.';
  const [photos, setPhotos] = useState([]);
  const [remarks, setRemarks] = useState('');
  const [draftFiStatus, setDraftFiStatus] = useState('');
  const [draftFieldValues, setDraftFieldValues] = useState({});
  const [photoTypesByTypeId, setPhotoTypesByTypeId] = useState({});
  const [fieldsByTypeId, setFieldsByTypeId] = useState({});
  const [isLoadingTypeConfig, setIsLoadingTypeConfig] = useState(false);
  const [typeConfigError, setTypeConfigError] = useState('');
  const [savedVerifications, setSavedVerifications] = useState([]);
  const [isAddingVerification, setIsAddingVerification] = useState(false);
  const [isLoadingSaved, setIsLoadingSaved] = useState(true);
  const [savedError, setSavedError] = useState('');
  const [refreshError, setRefreshError] = useState('');
  const [isRefreshingSaved, setIsRefreshingSaved] = useState(false);
  const [awaitingRefresh, setAwaitingRefresh] = useState(false);
  const [draftSaveBlocked, setDraftSaveBlocked] = useState(false);
  const [verificationTypes, setVerificationTypes] = useState([]);
  const [selectedVerificationTypeId, setSelectedVerificationTypeId] = useState('');
  const [isLoadingVerificationTypes, setIsLoadingVerificationTypes] = useState(true);
  const [verificationTypeError, setVerificationTypeError] = useState('');
  const [selectionError, setSelectionError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [photoErrors, setPhotoErrors] = useState({});
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [unavailableImages, setUnavailableImages] = useState(() => new Set());
  const [correctionDraft, setCorrectionDraft] = useState(null);
  const [correctionBusy, setCorrectionBusy] = useState(false);
  const [correctionError, setCorrectionError] = useState('');
  const [correctionRefreshPending, setCorrectionRefreshPending] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [removingPhotoIds, setRemovingPhotoIds] = useState(() => new Set());

  const mountedRef = useRef(true);
  const contextVersionRef = useRef(0);
  const extractingRef = useRef(new Set());
  const photosRef = useRef([]);
  const dirtyRef = useRef(false);
  const correctionActionRef = useRef(false);
  const correctionDraftRef = useRef(null);
  const tempCleanupRef = useRef(new Set());
  const promotedTempIdsRef = useRef(new Set());

  useEffect(() => {
    onLoadStateChange?.({
      loading: isLoadingSaved || isLoadingVerificationTypes,
      error: savedError || verificationTypeError,
    });
  }, [isLoadingSaved, isLoadingVerificationTypes, onLoadStateChange, savedError, verificationTypeError]);

  useEffect(() => {
    correctionDraftRef.current = correctionDraft;
  }, [correctionDraft]);

  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);

  const revokePhotoUrls = useCallback((items = photosRef.current) => {
    items.forEach((photo) => {
      if (photo.previewUrl) URL.revokeObjectURL(photo.previewUrl);
    });
  }, []);

  const cleanupTemporaryImage = useCallback(async (tempId) => {
    const normalizedTempId = String(tempId || '').trim();
    if (!normalizedTempId || promotedTempIdsRef.current.has(normalizedTempId)) return true;
    if (tempCleanupRef.current.has(normalizedTempId)) return true;
    tempCleanupRef.current.add(normalizedTempId);
    try {
      await fieldVerificationService.deleteTemporaryImage(normalizedTempId);
      return true;
    } catch (error) {
      const message = error?.data?.message || error?.data?.Message || error?.message || '';
      if (Number(error?.status || error?.response?.status) === 404 && /temporary image not found/i.test(message)) return true;
      throw error;
    } finally {
      tempCleanupRef.current.delete(normalizedTempId);
    }
  }, []);

  const clearDraftState = useCallback((closeDraftForm = false) => {
    const currentPhotos = photosRef.current;
    currentPhotos.forEach((photo) => {
      if (photo.tempId) cleanupTemporaryImage(photo.tempId).catch(() => {});
    });
    setPhotos((current) => {
      revokePhotoUrls(current);
      return [];
    });
    setPhotoErrors({});
    setRemarks('');
    setDraftFiStatus('');
    setDraftFieldValues({});
    setTypeConfigError('');
    setSelectedVerificationTypeId('');
    setSelectionError('');
    setSaveError('');
    setSaveSuccess(false);
    setAwaitingRefresh(false);
    setDraftSaveBlocked(false);
    if (closeDraftForm) setIsAddingVerification(false);
  }, [cleanupTemporaryImage, revokePhotoUrls]);

  const fetchSavedVerifications = useCallback(async () => {
    const response = await fieldVerificationService.getVerification(applicationProductDetailsId);
    const records = normalizeVerificationRecords(response, applicationProductDetailsId);
    records.forEach((record) => assertVerificationProduct(
      record,
      applicationProductDetailsId,
      'The saved GPS verification belongs to a different application product.',
    ));
    return records;
  }, [applicationProductDetailsId]);

  const refreshSavedVerifications = useCallback(async ({ resetDraft = false } = {}) => {
    const requestContextVersion = contextVersionRef.current;
    setIsRefreshingSaved(true);
    setRefreshError('');
    try {
      let records = [];
      try {
        records = await fetchSavedVerifications();
      } catch (error) {
        if (!isFieldVerificationNotFound(error)) throw error;
      }
      if (requestContextVersion !== contextVersionRef.current) return null;
      setSavedVerifications(records);
      setSavedError('');
      setAwaitingRefresh(false);
      if (resetDraft) clearDraftState(true);
      return records;
    } catch (error) {
      if (requestContextVersion !== contextVersionRef.current) return null;
      const message = error.message || 'Unable to refresh saved GPS verifications.';
      setRefreshError(message);
      throw error;
    } finally {
      setIsRefreshingSaved(false);
    }
  }, [clearDraftState, fetchSavedVerifications]);

  useEffect(() => {
    let active = true;
    setIsLoadingVerificationTypes(true);
    setVerificationTypeError('');

    fieldVerificationService.getVerificationTypes()
      .then((response) => {
        if (!active) return;
        setVerificationTypes(normalizeVerificationTypes(response));
      })
      .catch((error) => {
        if (!active) return;
        setVerificationTypes([]);
        setVerificationTypeError(error.message || 'Unable to load Field Verification Types.');
      })
      .finally(() => {
        if (active) setIsLoadingVerificationTypes(false);
      });

    return () => {
      active = false;
    };
  }, []);

  const loadedTypeIdsRef = useRef(new Set());

  const loadTypeConfig = useCallback(async (typeId, { showLoading = false } = {}) => {
    const numericId = toNumberOrNull(typeId);
    if (numericId === null || numericId <= 0) return;
    if (loadedTypeIdsRef.current.has(numericId)) return;
    loadedTypeIdsRef.current.add(numericId);
    if (showLoading) {
      setIsLoadingTypeConfig(true);
      setTypeConfigError('');
    }
    try {
      const [photoTypesRes, fieldsRes] = await Promise.all([
        fieldVerificationService.getPhotoTypes(numericId),
        fieldVerificationService.getFields(numericId),
      ]);
      if (!mountedRef.current) return;
      setPhotoTypesByTypeId((prev) => ({ ...prev, [numericId]: normalizePhotoTypes(photoTypesRes) }));
      setFieldsByTypeId((prev) => ({ ...prev, [numericId]: normalizeDynamicFields(fieldsRes) }));
    } catch (error) {
      loadedTypeIdsRef.current.delete(numericId);
      if (mountedRef.current && showLoading) {
        setTypeConfigError(error.message || 'Unable to load photo types and questions for this verification type.');
      }
    } finally {
      if (mountedRef.current && showLoading) setIsLoadingTypeConfig(false);
    }
  }, []);

  useEffect(() => {
    const selectedId = toNumberOrNull(selectedVerificationTypeId);
    if (selectedId !== null && selectedId > 0) {
      loadTypeConfig(selectedId, { showLoading: true });
    } else {
      setTypeConfigError('');
      setIsLoadingTypeConfig(false);
    }
  }, [loadTypeConfig, selectedVerificationTypeId]);

  useEffect(() => {
    savedVerifications.forEach((v) => {
      if (v.fieldVerificationTypeId) loadTypeConfig(v.fieldVerificationTypeId);
    });
  }, [loadTypeConfig, savedVerifications]);

  useEffect(() => {
    const hasFieldValues = Object.values(draftFieldValues).some((v) => String(v || '').trim() !== '');
    dirtyRef.current = !readOnly && (photos.length > 0 || remarks.trim() !== '' || draftFiStatus !== '' || hasFieldValues);
    onUnsavedChange?.(dirtyRef.current);
  }, [draftFieldValues, draftFiStatus, onUnsavedChange, photos.length, readOnly, remarks]);

  useEffect(() => {
    const beforeUnload = (event) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', beforeUnload);
    return () => window.removeEventListener('beforeunload', beforeUnload);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    const contextVersion = ++contextVersionRef.current;
    correctionActionRef.current = false;
    revokePhotoUrls();
    photosRef.current = [];
    setPhotos([]);
    setRemarks('');
    setDraftFiStatus('');
    setDraftFieldValues({});
    setTypeConfigError('');
    setSavedVerifications([]);
    setIsAddingVerification(false);
    setSelectedVerificationTypeId('');
    setSavedError('');
    setRefreshError('');
    setSaveError('');
    setSaveSuccess(false);
    setAwaitingRefresh(false);
    setDraftSaveBlocked(false);
    setCorrectionDraft(null);
    setCorrectionBusy(false);
    setCorrectionError('');
    setCorrectionRefreshPending(false);
    setDeleteTarget(null);
    setUnavailableImages(new Set());
    setIsLoadingSaved(true);

    let active = true;
    async function loadSavedVerification() {
      try {
        const records = await fetchSavedVerifications();
        if (!active || contextVersion !== contextVersionRef.current) return;
        setSavedVerifications(records);
      } catch (error) {
        if (!active || contextVersion !== contextVersionRef.current) return;
        if (!isFieldVerificationNotFound(error)) {
          setSavedVerifications([]);
          setSavedError(error.message || 'Unable to load saved GPS verification.');
        }
      } finally {
        if (active && contextVersion === contextVersionRef.current) setIsLoadingSaved(false);
      }
    }

    if (applicationProductDetailsId) loadSavedVerification();
    else setIsLoadingSaved(false);

    return () => {
      active = false;
      mountedRef.current = false;
      revokePhotoUrls();
      photosRef.current.forEach((photo) => {
        if (photo.tempId) cleanupTemporaryImage(photo.tempId).catch(() => {});
      });
      if (correctionDraftRef.current?.photo?.previewUrl) URL.revokeObjectURL(correctionDraftRef.current.photo.previewUrl);
      if (correctionDraftRef.current?.photo?.tempId) cleanupTemporaryImage(correctionDraftRef.current.photo.tempId).catch(() => {});
    };
  }, [applicationProductDetailsId, cleanupTemporaryImage, fetchSavedVerifications, revokePhotoUrls]);

  const updatePhoto = useCallback((localId, updater) => {
    setPhotos((current) => current.map((photo) => (
      photo.localId === localId ? updater(photo) : photo
    )));
  }, []);

  const runExtraction = useCallback(async (photo, locationPromise, contextVersion) => {
    if (!photo?.file || extractingRef.current.has(photo.localId)) return;
    extractingRef.current.add(photo.localId);
    updatePhoto(photo.localId, (current) => ({ ...current, status: 'extracting', extractError: '' }));

    const [extractResult, gpsResult] = await Promise.allSettled([
      fieldVerificationService.extractImage(photo.file),
      locationPromise,
    ]);

    if (!mountedRef.current || contextVersion !== contextVersionRef.current) {
      extractingRef.current.delete(photo.localId);
      return;
    }

    const gps = gpsResult.status === 'fulfilled'
      ? gpsResult.value
      : { status: 'unavailable', message: 'Browser location is unavailable.' };
    const gpsFields = {
      uploadLatitude: gps.status === 'captured' ? gps.latitude : null,
      uploadLongitude: gps.status === 'captured' ? gps.longitude : null,
      gpsStatus: gps.status,
      gpsMessage: gps.message || '',
    };

    if (extractResult.status === 'rejected') {
      updatePhoto(photo.localId, (current) => ({
        ...current,
        ...gpsFields,
        status: 'error',
        extractError: extractResult.reason?.message || 'OCR extraction failed. Retry the photo.',
      }));
      extractingRef.current.delete(photo.localId);
      return;
    }

    const normalized = normalizeImage(extractResult.value, {
      ...photo,
      ...gpsFields,
      ocrSnapshot: null,
    });
    const next = {
      ...photo,
      ...normalized,
      ...gpsFields,
      status: normalized.tempId ? 'ready' : 'error',
      extractError: normalized.tempId ? '' : 'OCR response did not contain a valid tempId.',
      ocrSnapshot: {
        stampCityLine: normalized.stampCityLine,
        stampAddress: normalized.stampAddress,
        stampLatitude: normalized.stampLatitude,
        stampLongitude: normalized.stampLongitude,
        stampDateTimeText: normalized.stampDateTimeText,
        stampNote: normalized.stampNote,
      },
      isManuallyEdited: false,
    };
    updatePhoto(photo.localId, () => next);
    extractingRef.current.delete(photo.localId);
  }, [updatePhoto]);

  const runCorrectionExtraction = useCallback(async (photo, locationPromise, contextVersion) => {
    const [extractResult, gpsResult] = await Promise.allSettled([
      fieldVerificationService.extractImage(photo.file),
      locationPromise,
    ]);
    if (!mountedRef.current || contextVersion !== contextVersionRef.current) return;
    const gps = gpsResult.status === 'fulfilled'
      ? gpsResult.value
      : { status: 'unavailable', message: 'Browser location is unavailable.' };
    const gpsFields = {
      uploadLatitude: gps.status === 'captured' ? gps.latitude : null,
      uploadLongitude: gps.status === 'captured' ? gps.longitude : null,
      gpsStatus: gps.status,
      gpsMessage: gps.message || '',
    };
    if (extractResult.status === 'rejected') {
      setCorrectionDraft((current) => current?.photo?.localId === photo.localId
        ? { ...current, photo: { ...current.photo, ...gpsFields, status: 'error', extractError: extractResult.reason?.message || 'OCR extraction failed. Retry the photo.' } }
        : current);
      return;
    }
    const normalized = normalizeImage(extractResult.value, { ...photo, ...gpsFields });
    setCorrectionDraft((current) => current?.photo?.localId === photo.localId
      ? {
          ...current,
          photo: {
            ...current.photo,
            ...normalized,
            ...gpsFields,
            status: normalized.tempId ? 'ready' : 'error',
            extractError: normalized.tempId ? '' : 'OCR response did not contain a valid tempId.',
            isManuallyEdited: false,
          },
        }
      : current);
  }, []);

  const makeCorrectionPhoto = useCallback((file, photoTypeId = null, photoTypeName = '') => ({
    localId: makeLocalId(),
    file,
    previewUrl: URL.createObjectURL(file),
    originalFileName: file.name,
    fileSizeBytes: file.size,
    imageType: 'Other',
    fieldVerificationPhotoTypeId: photoTypeId,
    photoTypeName: photoTypeName || '',
    status: 'extracting',
    gpsStatus: 'capturing',
    gpsMessage: '',
    tempId: '',
    parsedFlags: {},
    warnings: [],
    isManuallyEdited: false,
    extractError: '',
    rawOcrText: '',
    stampCityLine: '',
    stampAddress: '',
    stampLatitude: '',
    stampLongitude: '',
    stampDateTimeText: '',
    stampCapturedOn: '',
    stampNote: '',
    uploadLatitude: null,
    uploadLongitude: null,
  }), []);

  const startCorrection = useCallback((action, verification, image = null, photoType = null) => {
    if (readOnly || correctionActionRef.current || correctionRefreshPending || correctionDraft) return;
    if (!verification?.fieldVerificationId || (action === 'replace' && !image?.fieldVerificationImageId)) {
      setCorrectionError('The saved photo identity is unavailable. Refresh the saved records before correcting it.');
      return;
    }
    const configuredPhotoTypes = photoTypesByTypeId[verification.fieldVerificationTypeId] || [];
    const maxAllowed = Math.max(MAX_IMAGES, configuredPhotoTypes.length);
    if (action === 'add' && verification.images.length >= maxAllowed) return;
    setCorrectionError('');
    setCorrectionDraft({
      action,
      fieldVerificationId: String(verification.fieldVerificationId),
      fieldVerificationImageId: image ? String(image.fieldVerificationImageId) : '',
      fieldVerificationPhotoTypeId: action === 'replace'
        ? (image?.fieldVerificationPhotoTypeId ?? null)
        : (photoType?.id ?? null),
      photoTypeName: action === 'replace'
        ? (image?.photoTypeName || image?.imageType || '')
        : (photoType?.name || ''),
      photo: null,
    });
  }, [correctionDraft, correctionRefreshPending, photoTypesByTypeId, readOnly]);

  const handleCorrectionFileChange = useCallback((event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !correctionDraft || correctionBusy) return;
    if (!mutationAllowedRef.current) {
      setCorrectionError(mutationDeniedMessage);
      return;
    }
    const isImage = ['image/jpeg', 'image/png'].includes(file.type) || /\.(jpe?g|png)$/i.test(file.name);
    if (!isImage) {
      setCorrectionError('Only JPG, JPEG and PNG files are allowed.');
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setCorrectionError('Maximum file size is 10 MB.');
      return;
    }
    const photo = makeCorrectionPhoto(file, correctionDraft.fieldVerificationPhotoTypeId ?? null, correctionDraft.photoTypeName || '');
    setCorrectionError('');
    setCorrectionDraft((current) => ({ ...current, photo }));
    runCorrectionExtraction(photo, captureBrowserLocation(), contextVersionRef.current);
  }, [correctionBusy, correctionDraft, makeCorrectionPhoto, mutationDeniedMessage, runCorrectionExtraction]);

  const handleCorrectionChange = useCallback((field, value) => {
    setCorrectionDraft((current) => {
      if (!current?.photo) return current;
      const photo = { ...current.photo, [field]: value };
      if (field === 'stampDateTimeText') photo.stampCapturedOn = value;
      if (STAMP_FIELDS.includes(field)) photo.isManuallyEdited = true;
      return { ...current, photo };
    });
  }, []);

  const cancelCorrection = useCallback(async () => {
    if (correctionBusy) return;
    const draft = correctionDraft;
    if (!draft) return;
    if (draft.photo && typeof window !== 'undefined' && !window.confirm('Discard this photo correction?')) return;
    if (draft.photo?.tempId) {
      try {
        await cleanupTemporaryImage(draft.photo.tempId);
      } catch (error) {
        setCorrectionError(error.message || 'Unable to clean up the temporary image. Try again.');
        return;
      }
    }
    if (draft.photo?.previewUrl) URL.revokeObjectURL(draft.photo.previewUrl);
    setCorrectionDraft(null);
    setCorrectionError('');
  }, [cleanupTemporaryImage, correctionBusy, correctionDraft]);

  const handleFiles = useCallback((event) => {
    if (
      readOnly
      || correctionActionRef.current
      || correctionDraft
      || correctionRefreshPending
      || (savedVerifications.length > 0 && !isAddingVerification)
      || draftSaveBlocked
      || awaitingRefresh
    ) return;
    if (!mutationAllowedRef.current) {
      event.target.value = '';
      setSelectionError(mutationDeniedMessage);
      return;
    }
    const selectedTypeId = toNumberOrNull(selectedVerificationTypeId);
    if (selectedTypeId === null || selectedTypeId <= 0) {
      setSelectionError('Select a Field Verification Type before adding photos.');
      return;
    }
    const selectedFiles = Array.from(event.target.files || []);
    event.target.value = '';
    if (selectedFiles.length === 0) return;

    const availableSlots = MAX_IMAGES - photosRef.current.length;
    const nextFiles = [];
    const errors = [];

    selectedFiles.forEach((file) => {
      const isImage = ['image/jpeg', 'image/png'].includes(file.type)
        || /\.(jpe?g|png)$/i.test(file.name);
      if (!isImage) {
        errors.push(`${file.name}: only JPG, JPEG and PNG files are allowed.`);
      } else if (file.size > MAX_FILE_SIZE) {
        errors.push(`${file.name}: maximum size is 10 MB.`);
      } else if (nextFiles.length < availableSlots) {
        nextFiles.push(file);
      }
    });

    if (selectedFiles.length > availableSlots) errors.push(`You can add a maximum of ${MAX_IMAGES} photos.`);
    setSelectionError(errors.join(' '));
    if (nextFiles.length === 0) return;

    const contextVersion = contextVersionRef.current;
    const locationPromise = captureBrowserLocation();
    const drafts = nextFiles.map((file) => ({
      localId: makeLocalId(),
      file,
      previewUrl: URL.createObjectURL(file),
      originalFileName: file.name,
      fileSizeBytes: file.size,
      imageType: 'Other',
      status: 'extracting',
      gpsStatus: 'capturing',
      gpsMessage: '',
      tempId: '',
      parsedFlags: {},
      warnings: [],
      isManuallyEdited: false,
      extractError: '',
      rawOcrText: '',
      stampCityLine: '',
      stampAddress: '',
      stampLatitude: '',
      stampLongitude: '',
      stampDateTimeText: '',
      stampCapturedOn: '',
      stampNote: '',
      uploadLatitude: null,
      uploadLongitude: null,
    }));

    setPhotos((current) => [...current, ...drafts]);
    drafts.forEach((photo) => runExtraction(photo, locationPromise, contextVersion));
  }, [awaitingRefresh, correctionDraft, correctionRefreshPending, draftSaveBlocked, isAddingVerification, mutationDeniedMessage, readOnly, runExtraction, savedVerifications.length, selectedVerificationTypeId]);

  const handleSlotFile = useCallback((photoType, event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (
      readOnly
      || correctionActionRef.current
      || correctionDraft
      || correctionRefreshPending
      || (savedVerifications.length > 0 && !isAddingVerification)
      || draftSaveBlocked
      || awaitingRefresh
    ) return;
    if (!mutationAllowedRef.current) {
      setSelectionError(mutationDeniedMessage);
      return;
    }
    const isImage = ['image/jpeg', 'image/png'].includes(file.type)
      || /\.(jpe?g|png)$/i.test(file.name);
    if (!isImage) {
      setSelectionError(`${file.name}: only JPG, JPEG and PNG files are allowed.`);
      return;
    }
    if (file.size > MAX_FILE_SIZE) {
      setSelectionError(`${file.name}: maximum size is 10 MB.`);
      return;
    }
    setSelectionError('');
    const existing = photosRef.current.find((p) => p.fieldVerificationPhotoTypeId === photoType.id);
    if (existing) {
      if (existing.tempId) cleanupTemporaryImage(existing.tempId).catch(() => {});
      if (existing.previewUrl) URL.revokeObjectURL(existing.previewUrl);
    }
    const contextVersion = contextVersionRef.current;
    const locationPromise = captureBrowserLocation();
    const draft = {
      localId: makeLocalId(),
      file,
      previewUrl: URL.createObjectURL(file),
      originalFileName: file.name,
      fileSizeBytes: file.size,
      imageType: 'Other',
      fieldVerificationPhotoTypeId: photoType.id,
      photoTypeName: photoType.name,
      status: 'extracting',
      gpsStatus: 'capturing',
      gpsMessage: '',
      tempId: '',
      parsedFlags: {},
      warnings: [],
      isManuallyEdited: false,
      extractError: '',
      rawOcrText: '',
      stampCityLine: '',
      stampAddress: '',
      stampLatitude: '',
      stampLongitude: '',
      stampDateTimeText: '',
      stampCapturedOn: '',
      stampNote: '',
      uploadLatitude: null,
      uploadLongitude: null,
    };
    setPhotos((current) => [
      ...current.filter((p) => p.fieldVerificationPhotoTypeId !== photoType.id),
      draft,
    ]);
    runExtraction(draft, locationPromise, contextVersion);
  }, [awaitingRefresh, cleanupTemporaryImage, correctionDraft, correctionRefreshPending, draftSaveBlocked, isAddingVerification, mutationDeniedMessage, readOnly, runExtraction, savedVerifications.length]);

  const removePhoto = useCallback(async (localId) => {
    if (removingPhotoIds.has(localId) || isSaving || awaitingRefresh) return;
    const photo = photosRef.current.find((item) => item.localId === localId);
    if (!photo) return;
    if (photo.tempId) {
      setRemovingPhotoIds((current) => new Set([...current, localId]));
      try {
        await cleanupTemporaryImage(photo.tempId);
      } catch (error) {
        if (mountedRef.current) setSelectionError(error.message || 'Unable to clean up the temporary image. Try again.');
        setRemovingPhotoIds((current) => {
          const next = new Set(current);
          next.delete(localId);
          return next;
        });
        return;
      }
    }
    if (photo.previewUrl) URL.revokeObjectURL(photo.previewUrl);
    const nextPhotos = photosRef.current.filter((item) => item.localId !== localId);
    photosRef.current = nextPhotos;
    setPhotos(nextPhotos);
    if (nextPhotos.length === 0 && !awaitingRefresh) {
      setDraftSaveBlocked(false);
      setSaveError('');
    }
    setPhotoErrors((current) => {
      const next = { ...current };
      delete next[localId];
      return next;
    });
    setRemovingPhotoIds((current) => {
      const next = new Set(current);
      next.delete(localId);
      return next;
    });
  }, [awaitingRefresh, cleanupTemporaryImage, isSaving, removingPhotoIds]);

  const retryPhoto = useCallback((localId) => {
    const photo = photosRef.current.find((item) => item.localId === localId);
    if (!photo?.file || extractingRef.current.has(localId)) return;
    const locationPromise = photo.uploadLatitude != null && photo.uploadLongitude != null
      ? Promise.resolve({
          status: 'captured',
          latitude: photo.uploadLatitude,
          longitude: photo.uploadLongitude,
          message: '',
        })
      : captureBrowserLocation();
    if (photo.tempId) cleanupTemporaryImage(photo.tempId).catch(() => {});
    runExtraction({ ...photo, tempId: '' }, locationPromise, contextVersionRef.current);
  }, [cleanupTemporaryImage, runExtraction]);

  const handleStampChange = useCallback((localId, field, value) => {
    updatePhoto(localId, (photo) => {
      const next = { ...photo, [field]: value };
      if (field === 'stampDateTimeText') next.stampCapturedOn = value;
      if (STAMP_FIELDS.includes(field)) next.isManuallyEdited = true;
      return next;
    });
  }, [updatePhoto]);

  const handleImageTypeChange = useCallback((localId, value) => {
    updatePhoto(localId, (photo) => ({ ...photo, imageType: value }));
  }, [updatePhoto]);

  const handleVerificationTypeChange = useCallback((value) => {
    if (photosRef.current.length > 0) {
      setSelectionError('Remove all uploaded draft photos before changing the Field Verification Type.');
      return;
    }
    setSelectedVerificationTypeId(value === '' ? '' : String(value));
    setDraftFieldValues({});
    setDraftFiStatus('');
    setSelectionError('');
  }, []);

  const savedVerificationTypeIds = useMemo(() => new Set(
    savedVerifications
      .map((verification) => verification.fieldVerificationTypeId)
      .filter((id) => id !== null && id > 0),
  ), [savedVerifications]);

  const applicableFiSectionByCode = useMemo(() => {
    const sections = Array.isArray(applicableFiSections) ? applicableFiSections : [];
    return new Map(
      sections
        .filter((section) => section && section.isActive !== false && section.IsActive !== false)
        .map((section) => [
          String(section.sectionCode ?? section.SectionCode ?? '').trim().toUpperCase(),
          section,
        ])
        .filter(([sectionCode]) => Boolean(sectionCode)),
    );
  }, [applicableFiSections]);

  const applicableVerificationTypes = useMemo(() => {
    if (!applicabilityResolved) return [];
    return verificationTypes
      .map((type) => ({
        ...type,
        sectionCode: resolveFieldVerificationSectionCode(type),
      }))
      .filter((type) => type.sectionCode && applicableFiSectionByCode.has(type.sectionCode));
  }, [applicabilityResolved, applicableFiSectionByCode, verificationTypes]);

  const availableVerificationTypes = useMemo(
    () => applicableVerificationTypes.filter((type) => !savedVerificationTypeIds.has(type.id)),
    [applicableVerificationTypes, savedVerificationTypeIds],
  );

  const selectedVerificationType = useMemo(() => {
    const selectedId = toNumberOrNull(selectedVerificationTypeId);
    return applicableVerificationTypes.find((type) => type.id === selectedId) || null;
  }, [applicableVerificationTypes, selectedVerificationTypeId]);

  const draftVerificationTypeOptions = useMemo(() => {
    if (!selectedVerificationType || availableVerificationTypes.some((type) => type.id === selectedVerificationType.id)) {
      return availableVerificationTypes;
    }
    // Keep a duplicate draft's selected option visible while the backend response is reconciled.
    return [selectedVerificationType, ...availableVerificationTypes];
  }, [availableVerificationTypes, selectedVerificationType]);

  const handleAddVerification = useCallback(() => {
    if (availableVerificationTypes.length === 0 || correctionActionRef.current || correctionDraft || correctionRefreshPending) return;
    clearDraftState(false);
    setIsAddingVerification(true);
  }, [availableVerificationTypes.length, clearDraftState, correctionDraft, correctionRefreshPending]);

  useEffect(() => {
    if (!selectedVerificationTypeId) return;
    const selectedId = toNumberOrNull(selectedVerificationTypeId);
    if (applicableVerificationTypes.some((type) => type.id === selectedId)) return;
    setSelectedVerificationTypeId('');
    setDraftFieldValues({});
    setDraftFiStatus('');
    setSelectionError('');
  }, [applicableVerificationTypes, selectedVerificationTypeId]);

  const handleCancelDraft = useCallback(() => {
    const hasDraft = photosRef.current.length > 0 || remarks.trim() !== '';
    if (
      hasDraft
      && typeof window !== 'undefined'
      && !window.confirm('GPS verification changes are not saved. Discard this draft?')
    ) return;

    clearDraftState(true);
  }, [clearDraftState, remarks]);

  const handleSaveCorrection = useCallback(async () => {
    const draft = correctionDraft;
    const photo = draft?.photo;
    if (!draft || !photo || readOnly || correctionActionRef.current || correctionRefreshPending) return;
    if (photo.status !== 'ready' || !photo.tempId) {
      setCorrectionError('Complete image extraction before saving this photo.');
      return;
    }
    const latitudeError = coordinateError(photo.stampLatitude, -90, 90, 'Stamp latitude');
    const longitudeError = coordinateError(photo.stampLongitude, -180, 180, 'Stamp longitude');
    if (latitudeError || longitudeError) {
      setCorrectionError([latitudeError, longitudeError].filter(Boolean).join(' '));
      return;
    }
    const verification = savedVerifications.find((item) => String(item.fieldVerificationId) === draft.fieldVerificationId);
    if (!verification) {
      setCorrectionError('The selected Field Verification record is no longer available. Refresh the saved records.');
      return;
    }
    const configuredPhotoTypes = photoTypesByTypeId[verification.fieldVerificationTypeId] || [];
    const maxAllowed = Math.max(MAX_IMAGES, configuredPhotoTypes.length);
    if (draft.action === 'add' && verification.images.length >= maxAllowed) {
      setCorrectionError(`A maximum of ${maxAllowed} active photos is allowed for this verification.`);
      return;
    }
    if (!mutationAllowedRef.current) {
      setCorrectionError(mutationDeniedMessage);
      return;
    }
    if (
      !isVerificationOwnedBy(verification, targetCustomerId, targetProductId)
      || (draft.action === 'replace' && !verification.images.some((item) => String(item.fieldVerificationImageId) === draft.fieldVerificationImageId))
    ) {
      setCorrectionError('This Field Verification record could not be confirmed for the selected application. Refresh the saved records.');
      return;
    }
    correctionActionRef.current = true;
    setCorrectionBusy(true);
    setCorrectionError('');
    try {
      const payload = buildIndividualImagePayload(photo);
      if (draft.action === 'replace') {
        await fieldVerificationService.replaceImage(draft.fieldVerificationImageId, payload);
      } else {
        await fieldVerificationService.addImage(draft.fieldVerificationId, payload);
      }
      promotedTempIdsRef.current.add(String(photo.tempId));
      try {
        const refreshed = await refreshSavedVerifications();
        if (!refreshed) throw new Error('Saved records could not be refreshed.');
        if (photo.previewUrl) URL.revokeObjectURL(photo.previewUrl);
        setCorrectionDraft(null);
        setCorrectionError('');
      } catch (refreshErrorValue) {
        setCorrectionRefreshPending(true);
        setCorrectionError(`Photo correction succeeded, but saved records could not be refreshed. ${refreshErrorValue.message || 'Retry retrieval.'}`);
      }
    } catch (error) {
      if (isApplicationLockedError(error)) return;
      if (Number(error?.status || error?.response?.status) === 404 || Number(error?.status || error?.response?.status) === 409) {
        try {
          await refreshSavedVerifications();
        } catch {
          // Preserve the original backend message; the refresh failure is shown by the shared refresh state.
        }
      }
      if (mountedRef.current) setCorrectionError(error.message || 'Unable to save the photo correction.');
    } finally {
      correctionActionRef.current = false;
      if (mountedRef.current) setCorrectionBusy(false);
    }
  }, [correctionDraft, correctionRefreshPending, mutationDeniedMessage, readOnly, refreshSavedVerifications, savedVerifications, targetCustomerId, targetProductId]);

  const requestDeletePhoto = useCallback((verification, image) => {
    if (readOnly || correctionActionRef.current || correctionRefreshPending || verification.images.length <= 1) return;
    if (!verification?.fieldVerificationId || !image?.fieldVerificationImageId) {
      setCorrectionError('The saved photo identity is unavailable. Refresh the saved records before removing it.');
      return;
    }
    setDeleteTarget({ verificationId: String(verification.fieldVerificationId), imageId: String(image.fieldVerificationImageId) });
    setCorrectionError('');
  }, [correctionRefreshPending, readOnly]);

  const confirmDeletePhoto = useCallback(async () => {
    if (!deleteTarget || correctionActionRef.current || readOnly || correctionRefreshPending) return;
    if (!mutationAllowedRef.current) {
      setCorrectionError(mutationDeniedMessage);
      setDeleteTarget(null);
      return;
    }
    const targetVerification = savedVerifications.find((item) => String(item.fieldVerificationId) === deleteTarget.verificationId);
    if (
      !isVerificationOwnedBy(targetVerification, targetCustomerId, targetProductId)
      || !targetVerification.images.some((item) => String(item.fieldVerificationImageId) === deleteTarget.imageId)
    ) {
      setCorrectionError('This photo could not be confirmed for the selected application. Refresh the saved records.');
      setDeleteTarget(null);
      return;
    }
    correctionActionRef.current = true;
    setCorrectionBusy(true);
    setCorrectionError('');
    try {
      await fieldVerificationService.deleteImage(deleteTarget.imageId);
      try {
        const refreshed = await refreshSavedVerifications();
        if (!refreshed) throw new Error('Saved records could not be refreshed.');
        setDeleteTarget(null);
      } catch (refreshErrorValue) {
        setCorrectionRefreshPending(true);
        setCorrectionError(`Photo removal succeeded, but saved records could not be refreshed. ${refreshErrorValue.message || 'Retry retrieval.'}`);
      }
    } catch (error) {
      if (isApplicationLockedError(error)) return;
      if (Number(error?.status || error?.response?.status) === 404 || Number(error?.status || error?.response?.status) === 409) {
        try {
          await refreshSavedVerifications();
        } catch {
          // The authoritative refresh can be retried separately.
        }
      }
      if (mountedRef.current) setCorrectionError(error.message || 'Unable to remove the saved photo.');
    } finally {
      correctionActionRef.current = false;
      if (mountedRef.current) setCorrectionBusy(false);
    }
  }, [correctionRefreshPending, deleteTarget, mutationDeniedMessage, readOnly, refreshSavedVerifications, savedVerifications, targetCustomerId, targetProductId]);

  const handleRetryCorrectionRefresh = useCallback(async () => {
    if (correctionBusy) return;
    setCorrectionBusy(true);
    setCorrectionError('');
    try {
      const refreshed = await refreshSavedVerifications();
      if (!refreshed) throw new Error('Saved records could not be refreshed.');
      const promotedTempId = correctionDraft?.photo?.tempId;
      if (promotedTempId) promotedTempIdsRef.current.delete(String(promotedTempId));
      if (correctionDraft?.photo?.previewUrl) URL.revokeObjectURL(correctionDraft.photo.previewUrl);
      setCorrectionDraft(null);
      setDeleteTarget(null);
      setCorrectionRefreshPending(false);
    } catch (error) {
      setCorrectionError(`Saved records could not be refreshed. ${error.message || 'Retry retrieval.'}`);
    } finally {
      if (mountedRef.current) setCorrectionBusy(false);
    }
  }, [correctionBusy, correctionDraft, refreshSavedVerifications]);

  const validatePhotos = useCallback(() => {
    const errors = {};
    const selectedTypeId = toNumberOrNull(selectedVerificationTypeId);
    if (selectedTypeId === null || selectedTypeId <= 0) {
      return { formError: 'Select a Field Verification Type before saving.', errors };
    }
    const selectedType = verificationTypes.find((type) => type.id === selectedTypeId);
    const selectedSectionCode = resolveFieldVerificationSectionCode(selectedType);
    const selectedSection = selectedSectionCode ? applicableFiSectionByCode.get(selectedSectionCode) : null;
    if (!applicabilityResolved || !selectedSection) {
      return { formError: 'Select an applicable Field Verification Type before saving.', errors };
    }
    if (photos.length < 1) return { formError: 'Add at least one GPS photo before saving.', errors };
    if (!FI_STATUS_OPTIONS.includes(draftFiStatus)) {
      return { formError: 'Select Positive or Negative before saving the Field Verification result.', errors };
    }

    photos.forEach((photo) => {
      const photoErrors = [];
      if (photo.status === 'extracting') photoErrors.push('OCR extraction is still in progress.');
      if (!photo.tempId) photoErrors.push('A valid extraction tempId is required. Retry this photo.');
      const latitudeError = coordinateError(photo.stampLatitude, -90, 90, 'Stamp latitude');
      const longitudeError = coordinateError(photo.stampLongitude, -180, 180, 'Stamp longitude');
      if (latitudeError) photoErrors.push(latitudeError);
      if (longitudeError) photoErrors.push(longitudeError);
      if (photoErrors.length > 0) errors[photo.localId] = photoErrors.join(' ');
    });

    return { formError: '', errors };
  }, [applicabilityResolved, applicableFiSectionByCode, draftFiStatus, photos, selectedVerificationTypeId, verificationTypes]);

  const handleSaveFields = useCallback(async (fieldVerificationId, payload) => {
    if (!mutationAllowedRef.current) {
      throw new Error(mutationDeniedMessage);
    }
    await fieldVerificationService.updateFields(fieldVerificationId, payload);
    await refreshSavedVerifications();
  }, [mutationDeniedMessage, refreshSavedVerifications]);

  const handleSave = useCallback(async () => {
    const draftFormOpen = savedVerifications.length === 0 || isAddingVerification;
    if (isSaving || readOnly || correctionActionRef.current || correctionDraft || correctionRefreshPending || !draftFormOpen || awaitingRefresh || draftSaveBlocked) return;
    setSaveError('');
    setSaveSuccess(false);
    const validation = validatePhotos();
    setPhotoErrors(validation.errors);
    if (validation.formError || Object.keys(validation.errors).length > 0) {
      setSaveError(validation.formError || 'Review the highlighted GPS photos before saving.');
      return;
    }
    if (remarks.length > MAX_REMARKS_LENGTH) {
      setSaveError(`Verification remarks must be ${MAX_REMARKS_LENGTH} characters or fewer.`);
      return;
    }

    if (!mutationAllowedRef.current) {
      setSaveError(mutationDeniedMessage);
      return;
    }

    const fieldVerificationTypeId = toNumberOrNull(selectedVerificationTypeId);
    const currentFields = fieldsByTypeId[fieldVerificationTypeId] || [];
    const fieldValuesPayload = currentFields
      .filter((f) => String(draftFieldValues[f.id] ?? '').trim() !== '')
      .map((f) => ({
        fieldVerificationFieldId: f.id,
        fieldValue: String(draftFieldValues[f.id]).trim(),
      }));

    const firstBatch = photos.slice(0, MAX_IMAGES);
    const overflowBatch = photos.slice(MAX_IMAGES);

    const payload = {
      applicationProductDetailsId: Number(applicationProductDetailsId),
      ...(toNumberOrNull(agentCustomerId) !== null ? { agentCustomerId: toNumberOrNull(agentCustomerId) } : {}),
      fieldVerificationTypeId,
      fiStatus: draftFiStatus,
      remarks: remarks.trim() || null,
      fieldValues: fieldValuesPayload,
      images: firstBatch.map((photo) => buildIndividualImagePayload(photo)),
    };

    setIsSaving(true);
    try {
      const createResponse = await fieldVerificationService.createVerification(payload);
      firstBatch.forEach((photo) => {
        if (photo.tempId) promotedTempIdsRef.current.add(String(photo.tempId));
      });

      if (overflowBatch.length > 0) {
        const unwrappedCreate = unwrapPayload(createResponse);
        const createdId = firstValue(unwrappedCreate, ['fieldVerificationId', 'FieldVerificationId', 'id', 'Id'], '');
        if (createdId) {
          for (const extraPhoto of overflowBatch) {
            await fieldVerificationService.addImage(createdId, buildIndividualImagePayload(extraPhoto));
            if (extraPhoto.tempId) promotedTempIdsRef.current.add(String(extraPhoto.tempId));
          }
        }
      }

      setAwaitingRefresh(true);
      try {
        const refreshedRecords = await refreshSavedVerifications({ resetDraft: true });
        if (refreshedRecords === null) return;
        photos.forEach((photo) => {
          if (photo.tempId) promotedTempIdsRef.current.delete(String(photo.tempId));
        });
        if (mountedRef.current) setSaveSuccess(true);
      } catch (refreshErrorValue) {
        if (mountedRef.current) {
          setSaveError(`Verification was saved, but the saved records could not be refreshed. ${refreshErrorValue.message || 'Retry retrieval.'}`);
        }
      }
    } catch (error) {
      if (!mountedRef.current) return;
      if (isApplicationLockedError(error)) return;
      if (Number(error?.status || error?.response?.status) === 409) {
        const duplicateMessage = error?.data?.message || error?.data?.Message || error.message || 'A Field Verification record already exists for this application and verification type.';
        setDraftSaveBlocked(true);
        setSaveError(duplicateMessage);
        try {
          await refreshSavedVerifications();
        } catch {
          // The duplicate response is still shown; the refresh error is shown separately.
        }
      } else {
        setSaveError(error.message || 'Unable to save GPS verification.');
      }
    } finally {
      if (mountedRef.current) setIsSaving(false);
    }
  }, [agentCustomerId, applicationProductDetailsId, awaitingRefresh, correctionDraft, correctionRefreshPending, draftFieldValues, draftFiStatus, draftSaveBlocked, fieldsByTypeId, isAddingVerification, isSaving, mutationDeniedMessage, photos, readOnly, refreshSavedVerifications, remarks, savedVerifications.length, selectedVerificationTypeId, validatePhotos]);

  const handleRetrySavedRefresh = useCallback(async () => {
    setSaveError('');
    try {
      const refreshedRecords = await refreshSavedVerifications({ resetDraft: true });
      if (refreshedRecords === null) return;
      photosRef.current.forEach((photo) => {
        if (photo.tempId) promotedTempIdsRef.current.delete(String(photo.tempId));
      });
      if (mountedRef.current) setSaveSuccess(true);
    } catch (error) {
      if (mountedRef.current) setSaveError(`Verification was saved, but the saved records could not be refreshed. ${error.message || 'Retry retrieval.'}`);
    }
  }, [refreshSavedVerifications]);

  const markImageUnavailable = useCallback((imageId) => {
    setUnavailableImages((current) => new Set([...current, imageId]));
  }, []);

  const remainingSlots = MAX_IMAGES - photos.length;
  const extractionPending = photos.some((photo) => photo.status === 'extracting');
  const selectedVerificationTypeIdNumber = toNumberOrNull(selectedVerificationTypeId);
  const hasSelectedVerificationType = selectedVerificationTypeIdNumber !== null && selectedVerificationTypeIdNumber > 0;
  const draftPhotoTypes = hasSelectedVerificationType ? (photoTypesByTypeId[selectedVerificationTypeIdNumber] || []) : [];
  const draftFields = hasSelectedVerificationType ? (fieldsByTypeId[selectedVerificationTypeIdNumber] || []) : [];
  const draftFormOpen = savedVerifications.length === 0 || isAddingVerification;
  const canUpload = !readOnly && draftFormOpen && !draftSaveBlocked && !awaitingRefresh && (draftPhotoTypes.length > 0 || remainingSlots > 0) && hasSelectedVerificationType;
  const saveButtonLabel = awaitingRefresh
    ? 'Refreshing Saved Records...'
    : (isSaving ? 'Saving Verification...' : 'Save Verification');

  const renderDraftPhotoCard = (photo, slotLabel = '') => (
    <article className="fv-gps-photo-card" key={photo.localId}>
      <div className="fv-gps-photo-topline">
        <div className="fv-gps-thumbnail-wrap">
          <img src={photo.previewUrl} alt={slotLabel || photo.originalFileName || 'Selected verification photo'} className="fv-gps-thumbnail" />
        </div>
        <div className="fv-gps-photo-heading">
          {slotLabel && <span className="fv-gps-slot-badge">{slotLabel}</span>}
          <strong>{photo.originalFileName}</strong>
          <span>{formatBytes(photo.fileSizeBytes)}</span>
          {photo.status === 'extracting' && <span className="fv-gps-status fv-gps-status--loading"><RefreshCw size={13} className="fv-gps-spin" /> Extracting OCR...</span>}
          {photo.status === 'ready' && <span className="fv-gps-status fv-gps-status--ready"><CheckCircle2 size={13} /> OCR ready</span>}
          {photo.status === 'error' && <span className="fv-gps-status fv-gps-status--error"><AlertTriangle size={13} /> Extraction needs attention</span>}
        </div>
        <Button variant="secondary" size="sm" className="fv-gps-remove" onClick={() => removePhoto(photo.localId)} disabled={isSaving || awaitingRefresh || photo.status === 'extracting' || removingPhotoIds.has(photo.localId)} aria-label={`Remove ${photo.originalFileName}`}>
          <X size={15} />
        </Button>
      </div>

      <div className="fv-gps-photo-meta-row">
        <span className={`fv-gps-gps-state fv-gps-gps-state--${photo.gpsStatus}`}>
          <MapPin size={13} />
          {photo.gpsStatus === 'captured'
            ? `Browser GPS: ${photo.uploadLatitude}, ${photo.uploadLongitude}`
            : photo.gpsStatus === 'capturing' ? 'Capturing browser GPS...' : `Browser GPS unavailable: ${photo.gpsMessage}`}
        </span>
        {photo.tempId && <span className="fv-gps-temp-id">Extraction ID available</span>}
      </div>

      {photo.extractError && (
        <div className="fv-gps-feedback fv-gps-feedback--error">
          <AlertTriangle size={14} />
          <span>{photo.extractError}</span>
          <Button variant="outline" size="sm" onClick={() => retryPhoto(photo.localId)} disabled={extractingRef.current.has(photo.localId)}>
            <RefreshCw size={13} /> Retry
          </Button>
        </div>
      )}

      <div className="fv-gps-edit-grid">
        <EditableStampField className="fv-gps-field--city-line" field="stampCityLine" value={photo.stampCityLine} parsed={photo.parsedFlags.stampCityLine} onChange={(value) => handleStampChange(photo.localId, 'stampCityLine', value)} disabled={photo.status === 'extracting'} />
        <EditableStampField className="fv-gps-field--address" field="stampAddress" value={photo.stampAddress} parsed={photo.parsedFlags.stampAddress} onChange={(value) => handleStampChange(photo.localId, 'stampAddress', value)} disabled={photo.status === 'extracting'} multiline />
        <EditableStampField className="fv-gps-field--latitude" field="stampLatitude" value={photo.stampLatitude} parsed={photo.parsedFlags.stampLatitude} onChange={(value) => handleStampChange(photo.localId, 'stampLatitude', value)} disabled={photo.status === 'extracting'} />
        <EditableStampField className="fv-gps-field--longitude" field="stampLongitude" value={photo.stampLongitude} parsed={photo.parsedFlags.stampLongitude} onChange={(value) => handleStampChange(photo.localId, 'stampLongitude', value)} disabled={photo.status === 'extracting'} />
        <EditableStampField className="fv-gps-field--captured" field="stampDateTimeText" value={photo.stampDateTimeText || photo.stampCapturedOn} parsed={photo.parsedFlags.stampDateTimeText} onChange={(value) => handleStampChange(photo.localId, 'stampDateTimeText', value)} disabled={photo.status === 'extracting'} />
        <EditableStampField className="fv-gps-field--note" field="stampNote" value={photo.stampNote} parsed={photo.parsedFlags.stampNote} onChange={(value) => handleStampChange(photo.localId, 'stampNote', value)} disabled={photo.status === 'extracting'} multiline />
      </div>

      {photo.warnings.length > 0 && (
        <div className="fv-gps-warning-list">
          <AlertTriangle size={14} />
          <div>{photo.warnings.map((warning) => <span key={warning}>{warning}</span>)}</div>
        </div>
      )}

      {photoErrors[photo.localId] && <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{photoErrors[photo.localId]}</div>}
      {photo.isManuallyEdited && <div className="fv-gps-manual-note">Stamp details manually reviewed</div>}
    </article>
  );

  return (
    <section className="aw-mini-card fv-gps-card">
      <div className="aw-mini-card__header fv-gps-card__header">
        <div>
          <div className="aw-mini-card__title">GPS Photo Verification</div>
        </div>
        {savedVerifications.length > 0 && <span className="fv-gps-saved-count">Saved ({savedVerifications.length})</span>}
      </div>

      <div className="aw-mini-card__body fv-gps-card__body">
        {isLoadingSaved && <div className="aw-inline-alert aw-inline-alert--amber">Loading saved GPS verification...</div>}
        {savedError && <div className="aw-inline-alert aw-inline-alert--red"><AlertTriangle size={14} />{savedError}</div>}

        {!isLoadingSaved && !savedError && savedVerifications.map((verification, index) => (
          <SavedVerification
            key={String(verification.fieldVerificationId || `${verification.applicationProductDetailsId}-${verification.fieldVerificationTypeId ?? 'legacy'}-${index}`)}
            verification={verification}
            applicationProductDetailsId={applicationProductDetailsId}
            agentCustomerId={agentCustomerId}
            appData={appData}
            loanTypeName={loanTypeName}
            loanProductName={loanProductName}
            photoTypesForType={photoTypesByTypeId[verification.fieldVerificationTypeId] || []}
            fieldsForType={fieldsByTypeId[verification.fieldVerificationTypeId] || []}
            onSaveFields={handleSaveFields}
            unavailableImages={unavailableImages}
            onImageError={markImageUnavailable}
            readOnly={readOnly || correctionRefreshPending}
            correctionDraft={correctionDraft}
            onAddPhoto={(targetVerification, slot) => startCorrection('add', targetVerification, null, slot)}
            onReplacePhoto={(targetVerification, image) => startCorrection('replace', targetVerification, image)}
            onDeletePhoto={requestDeletePhoto}
            onCancelCorrection={cancelCorrection}
            onCorrectionFileChange={handleCorrectionFileChange}
            onCorrectionChange={handleCorrectionChange}
            onSaveCorrection={handleSaveCorrection}
            correctionBusy={correctionBusy}
            correctionLocked={correctionBusy || Boolean(correctionDraft) || correctionRefreshPending}
            correctionError={correctionError}
          />
        ))}

        {!isLoadingSaved && !savedError && !readOnly && !correctionRefreshPending && !correctionDraft && savedVerifications.length > 0 && !isAddingVerification && availableVerificationTypes.length > 0 && (
          <div className="fv-gps-verification-actions">
            <Button variant="primary" size="sm" onClick={handleAddVerification}>
              + Add Verification
            </Button>
          </div>
        )}

        {correctionRefreshPending && (
          <div className="fv-gps-feedback fv-gps-feedback--error">
            <AlertTriangle size={14} />
            <span>{correctionError || 'A photo correction completed, but saved records need to be refreshed before another action.'}</span>
            <Button variant="outline" size="sm" onClick={handleRetryCorrectionRefresh} disabled={correctionBusy}>
              {correctionBusy ? 'Refreshing...' : 'Retry Saved Records'}
            </Button>
          </div>
        )}

        {!isLoadingSaved && !savedError && !readOnly && savedVerifications.length > 0 && !isAddingVerification && verificationTypeError && (
          <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{verificationTypeError}</div>
        )}

        {!isLoadingSaved && !savedError && !readOnly && (savedVerifications.length === 0 || isAddingVerification) && (
          <>
            <label className="fv-gps-field fv-gps-verification-type-field">
              <span>Field Verification Type {hasMandatoryFiSection && <em>Required</em>}</span>
              <Select
                value={selectedVerificationTypeId}
                onChange={handleVerificationTypeChange}
                options={draftVerificationTypeOptions.map((type) => ({
                  value: String(type.id),
                  label: `${type.name}${applicableFiSectionByCode.get(type.sectionCode)?.isMandatory === true ? ' *' : ''}`,
                }))}
                placeholder={isLoadingVerificationTypes ? 'Loading verification types...' : 'Select a verification type'}
                disabled={!applicabilityResolved || isLoadingVerificationTypes || draftVerificationTypeOptions.length === 0 || photos.length > 0 || isSaving}
                error={!hasSelectedVerificationType && Boolean(saveError)}
              />
            </label>

            {verificationTypeError && <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{verificationTypeError}</div>}
            {!isLoadingVerificationTypes && !verificationTypeError && !applicabilityResolved && (
              <div className="aw-inline-alert aw-inline-alert--amber">Applicable Field Verification sections are not confirmed yet.</div>
            )}
            {!isLoadingVerificationTypes && !verificationTypeError && applicabilityResolved && applicableVerificationTypes.length === 0 && (
              <div className="aw-inline-alert aw-inline-alert--amber">No applicable Field Verification Types are available.</div>
            )}

            {hasSelectedVerificationType && (
              <VisitDetailsCard
                verificationType={selectedVerificationType}
                appData={appData}
                loanTypeName={loanTypeName}
                loanProductName={loanProductName}
              />
            )}

            {isLoadingTypeConfig && (
              <div className="aw-inline-alert aw-inline-alert--amber">Loading photo slots and verification questions...</div>
            )}
            {typeConfigError && (
              <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{typeConfigError}</div>
            )}

            {hasSelectedVerificationType && !isLoadingTypeConfig && draftPhotoTypes.length > 0 ? (
              <div className="fv-gps-slots-section">
                <div className="fv-gps-section-heading">
                  <strong>Photo Slots ({photos.length}/{draftPhotoTypes.length})</strong>
                </div>

                {selectionError && <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{selectionError}</div>}

                <div className="fv-gps-slots-list">
                  {draftPhotoTypes.map((slot) => {
                    const slotPhoto = photos.find((p) => p.fieldVerificationPhotoTypeId === slot.id);
                    if (slotPhoto) {
                      return renderDraftPhotoCard(slotPhoto, slot.name);
                    }
                    return (
                      <div className="fv-gps-slot-empty" key={slot.id}>
                        <div className="fv-gps-slot-empty__info">
                          <strong>{slot.name}</strong>
                        </div>
                        <label className={`fv-gps-upload-button ${!canUpload ? 'is-disabled' : ''}`}>
                          <Upload size={14} />
                          Upload Photo
                          <input
                            type="file"
                            accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                            disabled={!canUpload}
                            onChange={(event) => handleSlotFile(slot, event)}
                          />
                        </label>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <>
                <div className="fv-gps-upload-bar">
                  <div>
                    <strong>Photos</strong>
                  </div>
                  <label className={`fv-gps-upload-button ${!canUpload ? 'is-disabled' : ''}`}>
                    <Upload size={15} />
                    Add Photos
                    <input
                      type="file"
                      accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                      multiple
                      disabled={!canUpload}
                      onChange={handleFiles}
                    />
                  </label>
                </div>

                {selectionError && <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{selectionError}</div>}

                {photos.map((photo) => renderDraftPhotoCard(photo, photo.photoTypeName))}
              </>
            )}

            {hasSelectedVerificationType && !isLoadingTypeConfig && draftFields.length > 0 && (
              <div className="fv-gps-questions-section">
                <div className="fv-gps-section-heading">
                  <strong>Verification Questions</strong>
                </div>
                <div className="fv-gps-questions-grid">
                  {draftFields.map((field) => (
                    <DynamicFieldInput
                      key={field.id}
                      field={field}
                      value={draftFieldValues[field.id] ?? ''}
                      onChange={(nextVal) => setDraftFieldValues((prev) => ({ ...prev, [field.id]: nextVal }))}
                      disabled={isSaving}
                      groupPrefix="draft"
                    />
                  ))}
                </div>
              </div>
            )}

            <div className="fv-gps-result-section">
              <div className="fv-gps-question-item">
                <span className="fv-gps-question-label">FI Result (Status)</span>
                <div className="fv-gps-radio-group" role="radiogroup" aria-label="FI Result">
                  {FI_STATUS_OPTIONS.map((opt) => (
                    <label key={opt} className={`fv-gps-radio-pill ${draftFiStatus === opt ? 'is-selected' : ''} ${opt === 'Negative' ? 'is-negative' : ''}`}>
                      <input
                        type="radio"
                        name="draft-fi-status"
                        value={opt}
                        checked={draftFiStatus === opt}
                        onChange={() => setDraftFiStatus(opt)}
                        disabled={isSaving}
                      />
                      <span>{opt}</span>
                    </label>
                  ))}
                </div>
              </div>

              <label className="fv-gps-remarks-field">
                <span>Verification Remarks <small>({remarks.length}/{MAX_REMARKS_LENGTH})</small></span>
                <textarea
                  value={remarks}
                  onChange={(event) => setRemarks(event.target.value.slice(0, MAX_REMARKS_LENGTH))}
                  maxLength={MAX_REMARKS_LENGTH}
                  rows={3}
                  placeholder="Add optional remarks for this verification (max 500 characters)"
                  disabled={isSaving}
                />
              </label>
            </div>

            {saveError && <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{saveError}</div>}
            {refreshError && (
              <div className="fv-gps-feedback fv-gps-feedback--error">
                <AlertTriangle size={14} />
                <span>Saved verification retrieval failed. Retry before starting another verification.</span>
                <Button variant="outline" size="sm" onClick={handleRetrySavedRefresh} disabled={isRefreshingSaved || isSaving}>
                  {isRefreshingSaved ? 'Retrying...' : 'Retry Saved Records'}
                </Button>
              </div>
            )}
            {saveSuccess && <div className="fv-gps-feedback fv-gps-feedback--success"><CheckCircle2 size={14} />Verification saved and confirmed by the backend.</div>}

            <div className="fv-gps-actions">
              <div className="fv-gps-action-buttons">
                {isAddingVerification && (
                  <Button variant="secondary" size="sm" onClick={handleCancelDraft} disabled={isSaving || awaitingRefresh}>
                    Cancel
                  </Button>
                )}
                <Button variant="primary" size="sm" onClick={handleSave} disabled={isSaving || awaitingRefresh || draftSaveBlocked || extractionPending || photos.length === 0}>
                  {saveButtonLabel}
                </Button>
              </div>
            </div>
          </>
        )}

        <Modal
          show={Boolean(deleteTarget)}
          onHide={() => !correctionBusy && setDeleteTarget(null)}
          title="Remove Photo"
          size="sm"
        >
          <div className="fv-gps-delete-confirmation">
            <p>Are you sure you want to remove this photo? Other verification photos will remain unchanged.</p>
            {correctionError && <div className="fv-gps-feedback fv-gps-feedback--error"><AlertTriangle size={14} />{correctionError}</div>}
            <div className="fv-gps-correction-draft__actions">
              <Button variant="secondary" size="sm" onClick={() => setDeleteTarget(null)} disabled={correctionBusy}>Cancel</Button>
              <Button variant="secondary" size="sm" onClick={confirmDeletePhoto} disabled={correctionBusy}>{correctionBusy ? 'Removing...' : 'Remove Photo'}</Button>
            </div>
          </div>
        </Modal>

        {!isLoadingSaved && !savedError && savedVerifications.length === 0 && readOnly && (
          <div className="aw-inline-alert aw-inline-alert--amber">No saved GPS verification is available for this application product.</div>
        )}
      </div>
    </section>
  );
}
