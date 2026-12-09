const BUSINESS_TIME_ZONE = 'Asia/Kolkata';

function readValue(record, ...keys) {
  for (const key of keys) {
    if (record?.[key] !== undefined && record?.[key] !== null && record?.[key] !== '') return record[key];
  }
  return null;
}

function readWorkflow(record) {
  return record?.workflow || record?.Workflow || {};
}

function toDate(value) {
  if (value instanceof Date) {
    return Number.isFinite(value.getTime()) ? value : null;
  }
  if (value === undefined || value === null || String(value).trim() === '') return null;

  const stringValue = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(stringValue)) {
    const dateOnlyValue = new Date(`${stringValue}T00:00:00+05:30`);
    return Number.isFinite(dateOnlyValue.getTime()) ? dateOnlyValue : null;
  }
  if (/^\d{10,13}$/.test(stringValue)) {
    const numericValue = Number(stringValue);
    const milliseconds = stringValue.length === 10 ? numericValue * 1000 : numericValue;
    const numericDate = new Date(milliseconds);
    return Number.isFinite(numericDate.getTime()) ? numericDate : null;
  }

  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed : null;
}

function getBusinessDateParts(value) {
  const date = toDate(value);
  if (!date) return null;

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value: partValue }) => [type, partValue]));
  if (!values.year || !values.month || !values.day) return null;
  return {
    year: values.year,
    month: values.month,
    day: values.day,
    key: `${values.year}-${values.month}-${values.day}`,
  };
}

export function getResolvedOperationsDate(application, queueType = 'generic') {
  const workflow = readWorkflow(application);
  const receivedDate = readValue(workflow, 'operationsReceivedAt', 'OperationsReceivedAt');

  // Operations Received is the only established queue-specific date. Other
  // queues use the response's status transition timestamp without inventing a
  // workflow date that is not supplied by the API.
  if (queueType === 'new' && getBusinessDateParts(receivedDate)) return receivedDate;
  return readValue(application, 'statusChangedAt', 'StatusChangedAt');
}

export function getOperationsDateInfo(value) {
  const parts = getBusinessDateParts(value);
  const date = toDate(value);
  return parts && date ? { value, timestamp: date.getTime(), ...parts } : null;
}

export function getOperationsListingDateInfo(application, queueType = 'generic') {
  return getOperationsDateInfo(getResolvedOperationsDate(application, queueType));
}

export function getLatestOperationsListingDateInfo(applications, queueType = 'generic') {
  return (applications || [])
    .map((application) => getOperationsListingDateInfo(application, queueType))
    .filter(Boolean)
    .sort((left, right) => right.timestamp - left.timestamp)[0] || null;
}

export function formatOperationsDate(value) {
  const info = getOperationsDateInfo(value);
  return info ? `${info.day}/${info.month}/${info.year}` : '—';
}

export function matchesOperationsDateRange(application, { fromDate = '', toDate = '', queueType = 'generic' } = {}) {
  if (!fromDate && !toDate) return true;
  const info = getOperationsListingDateInfo(application, queueType);
  if (!info) return false;
  return (!fromDate || info.key >= fromDate) && (!toDate || info.key <= toDate);
}

export function matchesOperationsDateInfoRange(info, { fromDate = '', toDate = '' } = {}) {
  if (!fromDate && !toDate) return true;
  if (!info) return false;
  return (!fromDate || info.key >= fromDate) && (!toDate || info.key <= toDate);
}

export { BUSINESS_TIME_ZONE };
