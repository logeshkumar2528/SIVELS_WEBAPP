const OBJECT_TYPES = new Set(['object']);

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readValue(record, ...keys) {
  if (!record || typeof record !== 'object') return undefined;
  for (const key of keys) {
    if (record[key] !== undefined) return record[key];
  }
  return undefined;
}

function sameIdentifier(left, right) {
  if (left === undefined || left === null || right === undefined || right === null) return false;
  return String(left).trim() === String(right).trim();
}

const PREVIEWABLE_REQUEST_STATUSES = new Set([
  'DRAFT',
  'PREVIEWED',
  'SUBMITTED',
  'CHECKER_IN_PROGRESS',
  'RETURNED',
  'APPROVED',
]);

const PREVIEW_ROW_FIELDS = [
  ['emiDate', 'EmiDate'],
  ['openingBalance', 'OpeningBalance'],
  ['emiAmount', 'EmiAmount'],
  ['interestAmount', 'InterestAmount'],
  ['principalAmount', 'PrincipalAmount'],
  ['closingBalance', 'ClosingBalance'],
];

const PREVIEW_SUMMARY_FIELDS = [
  ['outstandingPrincipalAfter', 'OutstandingPrincipalAfter'],
  ['resultMonthlyEmi', 'ResultMonthlyEmi'],
  ['remainingEmiCount', 'RemainingEmiCount'],
  ['appliedFromEmiDate', 'AppliedFromEmiDate'],
  ['maturityDate', 'MaturityDate'],
];

export function getRequestParts(response) {
  const source = response && typeof response === 'object' ? response : {};
  const hasEnvelope = ['baseline', 'Baseline', 'draft', 'Draft', 'preview', 'Preview']
    .some((key) => Object.prototype.hasOwnProperty.call(source, key));
  return {
    baseline: source.baseline ?? source.Baseline ?? null,
    draft: source.draft ?? source.Draft ?? (hasEnvelope ? null : response),
    request: source.request ?? source.Request ?? null,
    preview: source.preview ?? source.Preview ?? null,
  };
}

function previewRows(value) {
  return Array.isArray(value) ? value : [];
}

function validatePreviewRows(rows, label) {
  if (!Array.isArray(rows)) return `${label} must be an array.`;
  if (rows.some((row) => (
    !isObject(row)
    || PREVIEW_ROW_FIELDS.some(([key, alternateKey]) => {
      const value = readValue(row, key, alternateKey);
      return value === undefined || value === null;
    })
  ))) {
    return `${label} contains invalid installment details.`;
  }
  return '';
}

export function validateFurtherDisbursementPreview(
  response,
  { agentCustomerId, applicationProductDetailsId, requestId } = {},
) {
  if (agentCustomerId == null || applicationProductDetailsId == null || requestId == null) {
    return { valid: false, error: 'The further disbursement request context is incomplete.' };
  }
  const { request, preview } = getRequestParts(response);
  if (!isObject(request) || !isObject(preview)) {
    return { valid: false, error: 'The further disbursement preview response is incomplete.' };
  }

  const responseRequestId = readValue(
    request,
    'operationsFurtherDisbursementRequestId',
    'OperationsFurtherDisbursementRequestId',
    'requestId',
    'RequestId',
    'id',
    'Id',
  );
  if (responseRequestId != null && requestId != null && !sameIdentifier(responseRequestId, requestId)) {
    return { valid: false, error: 'The further disbursement preview does not match the selected request.' };
  }

  const responseCustomerId = readValue(request, 'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId');
  if (responseCustomerId != null && agentCustomerId != null && !sameIdentifier(responseCustomerId, agentCustomerId)) {
    return { valid: false, error: 'The further disbursement preview does not match the selected customer.' };
  }

  const responseProductId = readValue(request, 'applicationProductDetailsId', 'ApplicationProductDetailsId');
  if (responseProductId != null && applicationProductDetailsId != null && !sameIdentifier(responseProductId, applicationProductDetailsId)) {
    return { valid: false, error: 'The further disbursement preview does not match the selected application product.' };
  }

  const requestStatus = String(readValue(request, 'requestStatus', 'RequestStatus', 'status', 'Status') || '').trim().toUpperCase();
  if (!PREVIEWABLE_REQUEST_STATUSES.has(requestStatus)) {
    return { valid: false, error: 'The further disbursement request is not in a previewable state.' };
  }

  const requestPreviewInvalid = readValue(request, 'previewInvalid', 'PreviewInvalid');
  const responsePreviewInvalid = readValue(response, 'previewInvalid', 'PreviewInvalid');
  if (requestPreviewInvalid === true || responsePreviewInvalid === true) {
    return { valid: false, error: 'The further disbursement request preview is marked invalid.' };
  }
  if (readValue(request, 'hasPreview', 'HasPreview') !== true) {
    return { valid: false, error: 'No stored further disbursement preview is available.' };
  }

  const combinedDetails = readValue(preview, 'combinedDetails', 'CombinedDetails');
  const frozenDetails = readValue(preview, 'frozenDetails', 'FrozenDetails');
  const futureDetails = readValue(preview, 'futureDetails', 'FutureDetails');
  if (PREVIEW_SUMMARY_FIELDS.some(([key, alternateKey]) => {
    const value = readValue(preview, key, alternateKey);
    return value === undefined || value === null;
  })) {
    return { valid: false, error: 'The further disbursement preview summary is incomplete.' };
  }
  const combinedError = validatePreviewRows(combinedDetails, 'The combined preview schedule');
  if (combinedError) return { valid: false, error: combinedError };
  if (frozenDetails !== undefined) {
    const frozenError = validatePreviewRows(frozenDetails, 'The frozen preview schedule');
    if (frozenError) return { valid: false, error: frozenError };
  }
  if (futureDetails !== undefined) {
    const futureError = validatePreviewRows(futureDetails, 'The future preview schedule');
    if (futureError) return { valid: false, error: futureError };
  }

  return {
    valid: true,
    value: {
      request,
      preview,
      combinedDetails: previewRows(combinedDetails),
      frozenDetails: previewRows(frozenDetails),
      futureDetails: previewRows(futureDetails),
    },
  };
}

export function mapFurtherDisbursementPreview(value) {
  const request = value?.request || null;
  const preview = value?.preview || null;
  const combinedDetails = previewRows(value?.combinedDetails ?? readValue(preview, 'combinedDetails', 'CombinedDetails'));
  const frozenDetails = previewRows(value?.frozenDetails ?? readValue(preview, 'frozenDetails', 'FrozenDetails'));
  const futureDetails = previewRows(value?.futureDetails ?? readValue(preview, 'futureDetails', 'FutureDetails'));
  const rowIdentityKeys = (row) => [
    ['id', readValue(row, 'operationsRepaymentScheduleDetailId', 'OperationsRepaymentScheduleDetailId', 'id', 'Id')],
    ['emi', readValue(row, 'emiNo', 'EmiNo')],
    ['date', readValue(row, 'emiDate', 'EmiDate')],
  ]
    .filter(([, item]) => item !== undefined && item !== null && String(item).trim() !== '')
    .map(([label, item]) => `${label}:${String(item)}`);
  const frozenKeys = new Set(frozenDetails.flatMap(rowIdentityKeys));
  const combinedRows = combinedDetails.map((row) => {
    const matchesFrozen = rowIdentityKeys(row).some((key) => frozenKeys.has(key));
    if (!matchesFrozen) return row;
    const frozenRow = frozenDetails.find((candidate) => rowIdentityKeys(candidate).some((key) => rowIdentityKeys(row).includes(key)));
    const nextRow = { ...row };
    if (readValue(row, 'isFrozen', 'IsFrozen', 'frozen', 'Frozen') === undefined) nextRow.isFrozen = true;
    ['isPaid', 'paidAmount', 'paymentStatus'].forEach((field) => {
      if (readValue(row, field, field[0].toUpperCase() + field.slice(1)) === undefined) {
        const valueFromFrozen = readValue(frozenRow, field, field[0].toUpperCase() + field.slice(1));
        if (valueFromFrozen !== undefined) nextRow[field] = valueFromFrozen;
      }
    });
    return nextRow;
  });

  return {
    request,
    preview,
    combinedDetails: combinedRows,
    frozenDetails,
    futureDetails,
    summary: {
      principal: readValue(preview, 'outstandingPrincipalAfter', 'OutstandingPrincipalAfter'),
      interestRatePercent: readValue(request, 'proposedInterestRatePercent', 'ProposedInterestRatePercent'),
      remainingInstallments: readValue(preview, 'remainingEmiCount', 'RemainingEmiCount'),
      installmentAmount: readValue(preview, 'resultMonthlyEmi', 'ResultMonthlyEmi'),
      effectiveEmiDate: readValue(preview, 'appliedFromEmiDate', 'AppliedFromEmiDate'),
      maturityDate: readValue(preview, 'maturityDate', 'MaturityDate'),
      disbursementDate: readValue(request, 'disbursementDate', 'DisbursementDate')
        ?? readValue(preview, 'disbursementDate', 'DisbursementDate'),
      sourceScheduleId: readValue(request, 'sourceScheduleId', 'SourceScheduleId'),
      sourceScheduleVersion: readValue(request, 'sourceScheduleVersion', 'SourceScheduleVersion'),
    },
  };
}

// Loan Basic request values may be returned in the request metadata, at the
// top level, or in a draft. Return them separately so callers can map only
// request fields without treating baseline data as editable loan data.
export function getRequestLoanBasicSources(response) {
  const { request, draft } = getRequestParts(response);
  return [request, response, draft].filter((value) => isObject(value));
}

export function hasData(value) {
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === 'string') return value.trim() !== '';
  if (!isObject(value)) return value !== undefined && value !== null;
  return Object.keys(value).length > 0;
}

export function mergeDefined(base, override) {
  if (!isObject(base) || !isObject(override)) return hasData(override) ? override : base;

  return Object.keys(override).reduce((result, key) => {
    const value = override[key];
    if (value === undefined || value === null) return result;
    if (OBJECT_TYPES.has(typeof value) && isObject(result[key])) {
      return { ...result, [key]: mergeDefined(result[key], value) };
    }
    return { ...result, [key]: value };
  }, { ...base });
}

export function getCollection(value, keys) {
  if (Array.isArray(value)) return value;
  if (!isObject(value)) return [];
  for (const key of keys) {
    if (Array.isArray(value[key])) return value[key];
  }
  return [];
}

export function mergeCollections(baseline, draft, getKey) {
  const baselineRows = Array.isArray(baseline) ? baseline : [];
  const draftRows = Array.isArray(draft) ? draft : [];
  const merged = new Map(baselineRows.map((row, index) => [getKey(row) || `baseline-${index}`, row]));

  draftRows.forEach((row, index) => {
    const key = getKey(row) || `draft-${index}`;
    const removal = row?.isDeleted === true || row?.IsDeleted === true
      || row?.removed === true || row?.Removed === true
      || row?.isRemoved === true || row?.IsRemoved === true;
    if (removal) {
      merged.delete(key);
      return;
    }
    merged.set(key, mergeDefined(merged.get(key), row));
  });

  return Array.from(merged.values());
}

