import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import iconMap from '../../config/iconMap';
import backOfficeService from '../../api/backOfficeService';
import { getBackOfficeAuth } from '../../auth/authStorage';
import AppDatePicker from '../../../../../../Core/src/components/AppDatePicker/AppDatePicker';
import './RtrCommonSheet.css';

const PlusIcon = iconMap['Plus'] || iconMap['FilePlus'];
const Trash2Icon = iconMap['Trash2'] || iconMap['X'];
const SaveIcon = iconMap['Save'] || iconMap['Check'];

const normalizeLatestMonth = (value) => {
  const text = String(value || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text.slice(0, 7)}-01` : text;
};

const createBlankRow = () => ({
  id: `rtr-row-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
  applicationLoanObligationDetailsId: null,
  borrowerName: '',
  bankName: '',
  emiAccount: '',
  product: '',
  rtrLoanStatusId: '',
  statusCode: '',
  statusName: '',
  loanAmount: '',
  emi: '',
  pos: '',
  reflectedInCibil: '',
  startDate: '',
  endDate: '',
  tenor: '',
  paidTenor: '',
  outstandingTenor: '',
  bounceCount: '',
  forValue: '',
  emiDueDay: null,
  monthlyLatestMonth: '',
  monthlyMonths: [],
  monthlyValues: Array(12).fill(''),
  dpd: '',
  rtrComment: '',
});

/**
 * Check if a row is completely blank (untouched) across all meaningful business fields.
 */
const isRowBlank = (row) => {
  return (
    !String(row.borrowerName || '').trim() &&
    !String(row.bankName || '').trim() &&
    !String(row.emiAccount || '').trim() &&
    !String(row.product || '').trim() &&
    !row.rtrLoanStatusId &&
    (row.loanAmount === '' || row.loanAmount == null) &&
    (row.emi === '' || row.emi == null) &&
    (row.pos === '' || row.pos == null) &&
    !row.reflectedInCibil &&
    !row.startDate &&
    !row.endDate &&
    (row.tenor === '' || row.tenor == null) &&
    (row.paidTenor === '' || row.paidTenor == null) &&
    (row.outstandingTenor === '' || row.outstandingTenor == null) &&
    (row.bounceCount === '' || row.bounceCount == null) &&
    !row.forValue &&
    !String(row.dpd || '').trim() &&
    !String(row.rtrComment || '').trim() &&
    !row.monthlyLatestMonth &&
    !(row.monthlyValues || []).some((value) => value !== '' && value != null)
  );
};

const normalizeMonthlyResponse = (response) => {
  const data = response?.data || response?.value || response || {};
  const isRecordList = Array.isArray(data);
  const values = isRecordList ? data.map((item) => item?.value ?? item?.monthlyValue ?? item?.amount ?? '') : (data.monthlyValues || data.values || []);
  const months = isRecordList
    ? data.map((item) => item?.month || item?.monthYear || item?.monthDate || item?.label || '')
    : (data.months || data.monthLabels || data.monthlyMonths || []);
  const uniqueMonths = [];
  const seenMonths = new Set();
  months.forEach((month) => {
    if (!month) return;
    const parsed = new Date(month);
    const key = Number.isNaN(parsed.getTime())
      ? String(month).trim().toLowerCase()
      : `${parsed.getFullYear()}-${parsed.getMonth()}`;
    if (seenMonths.has(key)) return;
    seenMonths.add(key);
    uniqueMonths.push(month);
  });

  return {
    latestMonth: data.latestMonth || data.latest_month || months[0] || '',
    months: uniqueMonths.slice(0, 12),
    values: values.map((value) => {
      if (value == null) return '';
      if (typeof value === 'object') return String(value.value ?? value.monthlyValue ?? value.amount ?? '');
      return String(value);
    }).slice(0, 12),
  };
};

/**
 * RTR Common Sheet (Step 10 Component)
 * Follows Excel-style RTR obligations worksheet layout.
 * Integrates CRUD with /api/calculation/loan-obligations.
 */
export default function RtrCommonSheet({
  applicationProductDetailsId = 0,
  applicantSequence = 0,
  currentUserId: propUserId,
  actionsSlot = null,
  readOnly = false,
  onCompletionChanged = null,
}) {
  // Top Summary Section Groups (Local UI State only, empty strings initially)
  const [summary, setSummary] = useState({
    // 1. Total Obligations - Live Loans
    totalObligationsLivePos: '',
    totalObligationsLiveEmi: '',

    // 2. Closure within 12 months & Proposed BT & Proposed to be closed from Sivels Finance
    closureWithin12MonthsPos: '',
    closureWithin12MonthsEmi: '',

    // 3. Details of Proposed Loan
    proposedLoanAmount: '',
    proposedLoanTenor: '',
    proposedLoanRoi: '',
    proposedLoanEmi: '',

    // 4. Total Obligations including Sivels Finance
    totalObligationsWithSivelsPos: '',
    totalObligationsWithSivelsEmi: '',

    // 5. Personal Obligation not considered
    personalObligationNotConsideredPos: '',
    personalObligationNotConsideredEmi: '',
  });

  // Obligation Table Rows (Starts with 1 blank row by default)
  const [rows, setRows] = useState(() => [createBlankRow()]);

  // Master RTR Loan Status State
  const [rtrLoanStatuses, setRtrLoanStatuses] = useState([]);
  const [statusLoading, setStatusLoading] = useState(false);
  const [statusError, setStatusError] = useState(null);

  // Backend RTR Summary State
  const [backendSummary, setBackendSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);

  // CRUD Operation States
  const [obligationsLoading, setObligationsLoading] = useState(false);
  const [obligationsSaving, setObligationsSaving] = useState(false);
  const [obligationsError, setObligationsError] = useState(null);
  const [saveSuccessMessage, setSaveSuccessMessage] = useState(null);
  const monthlySaveSignaturesRef = useRef(new Map());

  // Delete Confirmation State
  const [deleteConfirmRow, setDeleteConfirmRow] = useState(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Current authenticated user ID resolution
  const resolveCurrentUserId = useCallback(() => {
    if (propUserId != null && !isNaN(Number(propUserId)) && Number(propUserId) > 0) {
      return Number(propUserId);
    }
    const boAuth = getBackOfficeAuth();
    const directId = boAuth?.backOfficeId ?? boAuth?.id;
    if (directId != null && !isNaN(Number(directId)) && Number(directId) > 0) {
      return Number(directId);
    }
    const storedBoId = localStorage.getItem('backOfficeId');
    if (storedBoId != null && !isNaN(Number(storedBoId)) && Number(storedBoId) > 0) {
      return Number(storedBoId);
    }
    const storedUserId = localStorage.getItem('userId');
    if (storedUserId != null && !isNaN(Number(storedUserId)) && Number(storedUserId) > 0) {
      return Number(storedUserId);
    }
    return null;
  }, [propUserId]);

  // Fetch status master once on mount
  useEffect(() => {
    let isMounted = true;

    async function fetchStatusMaster() {
      setStatusLoading(true);
      setStatusError(null);
      try {
        const res = await backOfficeService.getRtrLoanStatusMaster();
        if (!isMounted) return;
        const list = Array.isArray(res) ? res : (res?.data || res?.value || []);
        setRtrLoanStatuses(list);
      } catch (err) {
        if (!isMounted) return;
        console.error('Failed to load RTR loan status master:', err);
        setStatusError('Statuses unavailable');
      } finally {
        if (isMounted) {
          setStatusLoading(false);
        }
      }
    }

    fetchStatusMaster();

    return () => {
      isMounted = false;
    };
  }, []);

  // Strict active filtering: item.isActive === true
  const activeStatuses = useMemo(() => {
    return (rtrLoanStatuses || []).filter((item) => item && item.isActive === true);
  }, [rtrLoanStatuses]);

  // Summary cards 1, 2 and 5 are derived from the saved/draft obligation rows.
  // The grouping comes from the dynamic status master, never from status IDs or labels.
  const obligationSummary = useMemo(() => {
    const statusBuckets = new Map(
      (rtrLoanStatuses || []).map((status) => [Number(status.rtrLoanStatusId), status.summaryBucket])
    );
    const totals = {
      LIVE: { pos: 0, emi: 0 },
      CLOSURE: { pos: 0, emi: 0 },
      EXCLUDED: { pos: 0, emi: 0 },
    };

    rows.forEach((row) => {
      const bucket = statusBuckets.get(Number(row.rtrLoanStatusId));
      if (!totals[bucket]) return;
      totals[bucket].pos += Number(row.pos) || 0;
      totals[bucket].emi += Number(row.emi) || 0;
    });

    const proposedPos = Number(summary.proposedLoanAmount) || 0;
    const proposedEmi = Number(summary.proposedLoanEmi) || 0;

    return {
      live: totals.LIVE,
      closure: totals.CLOSURE,
      excluded: totals.EXCLUDED,
      // Card 4 represents the complete obligation position, including live loans,
      // closure/BT facilities, and the proposed Sivels facility.
      withSivels: {
        pos: totals.LIVE.pos + totals.CLOSURE.pos + proposedPos,
        emi: totals.LIVE.emi + totals.CLOSURE.emi + proposedEmi,
      },
    };
  }, [rows, rtrLoanStatuses, summary.proposedLoanAmount, summary.proposedLoanEmi]);

  const formatSummaryValue = (value) => (value ? String(value) : '0');

  const formatMonthlyHeader = (value, index) => {
    if (!value) return `Month ${index + 1}`;
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return `${date.toLocaleString('en-US', { month: 'short' })}-${String(date.getFullYear()).slice(-2)}`;
  };

  const monthlyHeaders = rows[0]?.monthlyMonths?.length
    ? rows[0].monthlyMonths.slice(0, 12)
    : Array(12).fill(null);

  // Re-resolve status names and codes whenever status master is loaded
  useEffect(() => {
    if (activeStatuses.length > 0) {
      setRows((prev) =>
        prev.map((r) => {
          if (r.rtrLoanStatusId !== '' && r.rtrLoanStatusId != null) {
            const matched = activeStatuses.find(
              (s) => Number(s.rtrLoanStatusId) === Number(r.rtrLoanStatusId)
            );
            if (matched) {
              return {
                ...r,
                statusCode: matched.statusCode || '',
                statusName: matched.statusName || '',
              };
            }
          }
          return r;
        })
      );
    }
  }, [activeStatuses]);

  // Format server date to YYYY-MM-DD for HTML date input
  const formatToDateInput = (val) => {
    if (!val) return '';
    try {
      const str = String(val);
      if (str.length >= 10 && str.includes('-')) {
        return str.slice(0, 10);
      }
      const d = new Date(val);
      if (isNaN(d.getTime())) return '';
      return d.toISOString().slice(0, 10);
    } catch {
      return '';
    }
  };

  // GET hydration: fetch existing saved obligations
  const fetchObligations = useCallback(async () => {
    if (!applicationProductDetailsId || Number(applicationProductDetailsId) <= 0) {
      return;
    }
    setObligationsLoading(true);
    setObligationsError(null);
    try {
      const res = await backOfficeService.getLoanObligations(
        Number(applicationProductDetailsId),
        Number(applicantSequence || 0)
      );
      const list = Array.isArray(res) ? res : (res?.data || res?.value || []);

      if (list && list.length > 0) {
        const mapped = await Promise.all(list.map(async (item) => {
          const statusId =
            item.rtrLoanStatusId != null && item.rtrLoanStatusId !== ''
              ? Number(item.rtrLoanStatusId)
              : '';
          const matched = (activeStatuses || []).find(
            (s) => Number(s.rtrLoanStatusId) === statusId
          );

          const baseRow = {
            id: `rtr-row-saved-${item.applicationLoanObligationDetailsId}`,
            applicationLoanObligationDetailsId: item.applicationLoanObligationDetailsId,
            borrowerName: item.borrowerName ?? '',
            bankName: item.lenderName ?? '',
            emiAccount: item.emiSource ?? '',
            product: item.product ?? '',
            rtrLoanStatusId: statusId,
            statusCode: matched?.statusCode || item.statusCode || '',
            statusName: matched?.statusName || item.statusName || '',
            loanAmount: item.loanAmount ?? '',
            emi: item.emiAmount ?? '',
            pos: item.currentPOS ?? '',
            reflectedInCibil:
              item.reflectedInCIBIL === true || item.reflectedInCIBIL === 'Yes'
                ? 'Yes'
                : (item.reflectedInCIBIL === false || item.reflectedInCIBIL === 'No' ? 'No' : ''),
            startDate: formatToDateInput(item.emiStartDate),
            endDate: formatToDateInput(item.loanEndDate),
            tenor: item.tenureMonths ?? '',
            paidTenor: item.paidTenureMonths ?? '',
            outstandingTenor: item.outstandingTenureMonths ?? '',
            bounceCount: item.bounceCount ?? '',
            forValue:
              item.isFoirApplicable === true || item.isFoirApplicable === 'Yes'
                ? 'Yes'
                : (item.isFoirApplicable === false || item.isFoirApplicable === 'No' ? 'No' : ''),
            emiDueDay: item.emiDueDay ?? null,
            dpd: item.dpdDetails ?? '',
            rtrComment: item.rtrComments ?? '',
            monthlyLatestMonth: '',
            monthlyMonths: [],
            monthlyValues: Array(12).fill(''),
          };
          try {
            const monthly = normalizeMonthlyResponse(await backOfficeService.getLoanObligationMonthly(item.applicationLoanObligationDetailsId));
            baseRow.monthlyLatestMonth = formatToDateInput(monthly.latestMonth);
            baseRow.monthlyMonths = monthly.months;
            baseRow.monthlyValues = [...monthly.values, ...Array(12).fill('')].slice(0, 12);
          } catch (monthlyError) {
            if (monthlyError?.response?.status !== 404) {
              console.warn('Failed to load monthly RTR values:', monthlyError);
            }
          }
          return baseRow;
        }));
        setRows(mapped);
      } else {
        setRows([createBlankRow()]);
      }
    } catch (err) {
      console.error('Failed to load loan obligations:', err);
      if (err?.response?.status === 404) {
        setRows([createBlankRow()]);
      } else {
        setObligationsError('Failed to load loan obligations.');
      }
    } finally {
      setObligationsLoading(false);
    }
  }, [applicationProductDetailsId, applicantSequence, activeStatuses]);

  // GET hydration: fetch authoritative RTR loan obligations summary & proposed loan
  const fetchSummary = useCallback(async () => {
    if (!applicationProductDetailsId || Number(applicationProductDetailsId) <= 0) {
      return;
    }
    setSummaryLoading(true);
    try {
      const res = await backOfficeService.getLoanObligationsSummary(
        Number(applicationProductDetailsId),
        Number(applicantSequence || 0)
      );
      const summaryData = (res && typeof res === 'object') ? res : null;
      if (summaryData) {
        setBackendSummary(summaryData);
        setSummary((prev) => ({
          ...prev,
          proposedLoanAmount:
            summaryData.proposedLoanAmount != null
              ? String(summaryData.proposedLoanAmount)
              : prev.proposedLoanAmount,
          proposedLoanTenor:
            summaryData.proposedTenureMonths != null
              ? String(summaryData.proposedTenureMonths)
              : prev.proposedLoanTenor,
          proposedLoanRoi:
            summaryData.proposedROI != null
              ? String(summaryData.proposedROI)
              : prev.proposedLoanRoi,
          proposedLoanEmi:
            summaryData.proposedEMI != null
              ? String(summaryData.proposedEMI)
              : prev.proposedLoanEmi,
        }));
      }
    } catch (err) {
      // 404 is expected when proposed loan has not been created yet; treat as normal empty state
      if (err?.response?.status === 404) {
        setBackendSummary(null);
      } else {
        console.error('Failed to load RTR loan obligations summary:', err);
      }
    } finally {
      setSummaryLoading(false);
    }
  }, [applicationProductDetailsId, applicantSequence]);

  // Trigger hydration on mount and when applicationProductDetailsId / applicantSequence changes
  useEffect(() => {
    fetchObligations();
    fetchSummary();
  }, [fetchObligations, fetchSummary]);

  // Update Summary field
  const handleSummaryChange = (field, value) => {
    if (readOnly) return;
    setSummary((prev) => ({ ...prev, [field]: value }));
  };

  useEffect(() => {
    const amount = Number(summary.proposedLoanAmount);
    const tenor = Number(summary.proposedLoanTenor);
    const roi = Number(summary.proposedLoanRoi);
    const nextEmi = !amount || amount <= 0 || !tenor || tenor <= 0 || !roi || roi <= 0
      ? ''
      : (() => {
          const monthlyRate = roi / 1200;
          return (amount * monthlyRate * ((1 + monthlyRate) ** tenor)) / (((1 + monthlyRate) ** tenor) - 1);
        })();

    setSummary((prev) => {
      const formattedEmi = nextEmi === '' ? '' : nextEmi.toFixed(2);
      return prev.proposedLoanEmi === formattedEmi
        ? prev
        : { ...prev, proposedLoanEmi: formattedEmi };
    });
  }, [summary.proposedLoanAmount, summary.proposedLoanTenor, summary.proposedLoanRoi]);

  // Add a new blank row
  const handleAddRow = () => {
    if (readOnly) return;
    setRows((prev) => [...prev, createBlankRow()]);
  };

  // Remove row handler (local only for unsaved; confirmation + DELETE for saved)
  const handleRemoveRow = (row) => {
    if (readOnly) return;
    if (!row.applicationLoanObligationDetailsId) {
      setRows((prev) => {
        if (prev.length <= 1) {
          return [createBlankRow()];
        }
        return prev.filter((r) => r.id !== row.id);
      });
      return;
    }
    setDeleteConfirmRow(row);
  };

  // Confirmed delete execution for saved row
  const handleConfirmDelete = async () => {
    if (readOnly || !deleteConfirmRow || !deleteConfirmRow.applicationLoanObligationDetailsId) return;
    setIsDeleting(true);
    setObligationsError(null);
    setSaveSuccessMessage(null);
    try {
      const currentUserId = resolveCurrentUserId();
      if (!currentUserId) {
        setObligationsError('Unable to identify authenticated Back Office user. Please log in again.');
        return;
      }
      await backOfficeService.deleteLoanObligation(
        deleteConfirmRow.applicationLoanObligationDetailsId,
        currentUserId
      );
      setDeleteConfirmRow(null);
      setSaveSuccessMessage('Obligation record deleted successfully.');
      await Promise.all([fetchObligations(), fetchSummary()]);
      onCompletionChanged?.();
    } catch (err) {
      console.error('Failed to delete obligation record:', err);
      const errMsg =
        err?.response?.data?.message ||
        err?.message ||
        'Failed to delete obligation record.';
      setObligationsError(errMsg);
    } finally {
      setIsDeleting(false);
    }
  };

  // Update a regular table cell
  const handleRowChange = (rowId, field, value) => {
    if (readOnly) return;
    setRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const next = { ...r, [field]: value };
        if (field === 'tenor' || field === 'paidTenor') {
          next.outstandingTenor = next.tenor === '' || next.paidTenor === ''
            ? ''
            : Math.max(0, Number(next.tenor) - Number(next.paidTenor));
        }
        return next;
      })
    );
  };

  const handleMonthlyChange = (rowId, index, value) => {
    if (readOnly) return;
    setRows((prev) => prev.map((row) => {
      if (row.id !== rowId) return row;
      const monthlyValues = [...(row.monthlyValues || Array(12).fill(''))];
      monthlyValues[index] = value;
      return { ...row, monthlyValues };
    }));
  };

  const handleLatestMonthChange = async (value) => {
    if (readOnly) return;
    setRows((prev) => prev.map((row) => ({ ...row, monthlyLatestMonth: value })));
    if (!value || obligationsSaving) return;

    const persistedRows = rows.filter((row) => row.applicationLoanObligationDetailsId);
    if (persistedRows.length === 0) return;

    try {
      const currentUserId = resolveCurrentUserId();
      await Promise.all(persistedRows.map(async (row) => {
        const nextRow = { ...row, monthlyLatestMonth: value };
        await saveMonthlyValues(row.applicationLoanObligationDetailsId, nextRow, currentUserId);
        monthlySaveSignaturesRef.current.set(
          row.applicationLoanObligationDetailsId,
          monthlySignature(nextRow)
        );
      }));
      await fetchObligations();
      onCompletionChanged?.();
    } catch (err) {
      setObligationsError(err?.response?.data?.message || err?.message || 'Failed to refresh RTR months.');
    }
  };

  const calculatedOutstandingTenor = (row) => (
    row.tenor === '' || row.paidTenor === ''
      ? ''
      : Math.max(0, Number(row.tenor) - Number(row.paidTenor))
  );

  // Handle dynamic master status selection
  const handleStatusChange = (rowId, selectedIdStr) => {
    const numericId = selectedIdStr === '' ? '' : Number(selectedIdStr);
    const matched = activeStatuses.find(
      (item) => Number(item.rtrLoanStatusId) === numericId
    );

    setRows((prev) =>
      prev.map((r) =>
        r.id === rowId
          ? {
              ...r,
              rtrLoanStatusId: numericId,
              statusCode: matched?.statusCode || '',
              statusName: matched?.statusName || '',
            }
          : r
      )
    );
  };

  // Payload mapper
  const toPayload = (row, isEdit) => {
    const currentUserId = resolveCurrentUserId();

    const parseNumOrNull = (v) => {
      if (v === '' || v == null) return null;
      const n = Number(v);
      return isNaN(n) ? null : n;
    };

    const parseBoolOrNull = (v) => {
      if (v === 'Yes' || v === true) return true;
      if (v === 'No' || v === false) return false;
      return null;
    };

    const parseDateOrNull = (v) => {
      if (!v) return null;
      const trimmed = String(v).trim();
      return trimmed || null;
    };

    const payload = {
      applicationProductDetailsId: Number(applicationProductDetailsId),
      applicantSequence: Number(applicantSequence || 0),
      borrowerName: String(row.borrowerName || '').trim() || null,
      lenderName: String(row.bankName || '').trim() || null,
      emiSource: String(row.emiAccount || '').trim() || null,
      product: String(row.product || '').trim() || null,
      loanAmount: parseNumOrNull(row.loanAmount),
      emiAmount: parseNumOrNull(row.emi),
      currentPOS: parseNumOrNull(row.pos),
      reflectedInCIBIL: parseBoolOrNull(row.reflectedInCibil),
      emiStartDate: parseDateOrNull(row.startDate),
      loanEndDate: parseDateOrNull(row.endDate),
      tenureMonths: parseNumOrNull(row.tenor),
      paidTenureMonths: parseNumOrNull(row.paidTenor),
      outstandingTenureMonths: parseNumOrNull(calculatedOutstandingTenor(row)),
      bounceCount: parseNumOrNull(row.bounceCount),
      isFoirApplicable: parseBoolOrNull(row.forValue),
      emiDueDay: row.emiDueDay != null ? Number(row.emiDueDay) : null,
      rtrLoanStatusId: row.rtrLoanStatusId ? Number(row.rtrLoanStatusId) : null,
      dpdDetails: String(row.dpd || '').trim() || null,
      rtrComments: String(row.rtrComment || '').trim() || null,
    };

    if (isEdit) {
      payload.modifiedBy = currentUserId;
    } else {
      payload.createdBy = currentUserId;
    }

    return payload;
  };

  const saveMonthlyValues = async (obligationId, row, modifiedBy) => {
    if (!obligationId || !row.monthlyLatestMonth) return;
    await backOfficeService.saveLoanObligationMonthly(obligationId, {
      latestMonth: normalizeLatestMonth(row.monthlyLatestMonth),
      monthlyValues: [...(row.monthlyValues || []), ...Array(12).fill('')]
        .slice(0, 12)
        .map((value) => value === '' || value == null ? null : Number(value)),
      modifiedBy,
    });
  };

  const monthlySignature = (row) => JSON.stringify({
    latestMonth: normalizeLatestMonth(row.monthlyLatestMonth),
    monthlyValues: [...(row.monthlyValues || []), ...Array(12).fill('')].slice(0, 12),
  });

  // Section-level Save Obligations Handler
  const handleSaveObligations = async () => {
    if (readOnly) return;
    if (!applicationProductDetailsId || Number(applicationProductDetailsId) <= 0) {
      setObligationsError('Application Product ID not found. Unable to save obligations.');
      return;
    }

    const meaningfulRows = rows.filter((r) => !isRowBlank(r));
    const hasProposedData =
      (summary.proposedLoanAmount !== '' && summary.proposedLoanAmount != null) ||
      (summary.proposedLoanTenor !== '' && summary.proposedLoanTenor != null) ||
      (summary.proposedLoanRoi !== '' && summary.proposedLoanRoi != null);

    if (meaningfulRows.length === 0 && !hasProposedData) {
      setObligationsError('No obligation or proposed loan details to save. Please enter details.');
      return;
    }

    // Validation: ensure status is selected for non-empty rows
    for (let i = 0; i < meaningfulRows.length; i++) {
      const r = meaningfulRows[i];
      if (!r.rtrLoanStatusId) {
        setObligationsError(`Please select Status (Live / Closed) for Row ${i + 1}.`);
        return;
      }
    }

    const currentUserId = resolveCurrentUserId();
    if (!currentUserId) {
      setObligationsError('Unable to identify authenticated Back Office user. Please log in again.');
      return;
    }

    setObligationsSaving(true);
    setObligationsError(null);
    setSaveSuccessMessage(null);

    let createdCount = 0;
    let updatedCount = 0;
    let proposedSaved = false;

    try {
      // 1. Save meaningful obligation facility rows
      for (const row of meaningfulRows) {
        let savedObligationId = row.applicationLoanObligationDetailsId;
        if (!row.applicationLoanObligationDetailsId) {
          const payload = toPayload(row, false);
          const created = await backOfficeService.createLoanObligation(payload);
          savedObligationId = created?.applicationLoanObligationDetailsId || created?.id || created?.data?.applicationLoanObligationDetailsId;
          createdCount++;
        } else {
          const payload = toPayload(row, true);
          await backOfficeService.updateLoanObligation(
            row.applicationLoanObligationDetailsId,
            payload
          );
          updatedCount++;
        }
        if (savedObligationId && row.monthlyLatestMonth) {
          const signature = monthlySignature(row);
          if (monthlySaveSignaturesRef.current.get(savedObligationId) !== signature) {
            await saveMonthlyValues(savedObligationId, row, currentUserId);
            monthlySaveSignaturesRef.current.set(savedObligationId, signature);
          }
        }
      }

      // 2. Save proposed loan parameters if entered
      if (hasProposedData) {
        const parseNumOrZero = (v) => {
          if (v === '' || v == null) return 0;
          const n = Number(v);
          return isNaN(n) ? 0 : n;
        };

        const proposedPayload = {
          applicationProductDetailsId: Number(applicationProductDetailsId),
          applicantSequence: Number(applicantSequence || 0),
          proposedLoanAmount: parseNumOrZero(summary.proposedLoanAmount),
          proposedROI: parseNumOrZero(summary.proposedLoanRoi),
          proposedTenureMonths: parseNumOrZero(summary.proposedLoanTenor),
          createdBy: currentUserId,
        };
        await backOfficeService.saveProposedLoan(proposedPayload);
        proposedSaved = true;
      }

      const messageParts = [];
      if (createdCount > 0 || updatedCount > 0) {
        messageParts.push(`Obligations saved (${createdCount} created, ${updatedCount} updated)`);
      }
      if (proposedSaved) {
        messageParts.push('Proposed loan details saved');
      }
      setSaveSuccessMessage(`${messageParts.join(', ')} successfully.`);

      // 3. Refresh obligations and summary
      await Promise.all([fetchObligations(), fetchSummary()]);
      onCompletionChanged?.();
    } catch (err) {
      console.error('Failed to save obligations:', err);
      const errMsg =
        err?.response?.data?.message ||
        err?.message ||
        'Failed to save one or more obligation records.';
      setObligationsError(errMsg);
    } finally {
      setObligationsSaving(false);
    }
  };

  return (
    <div className="bo-cv-step-panel bo-rtr-panel">
      {/* Panel Header */}
      <div className="bo-cv-step-panel-header">
        <div className="bo-cv-step-header-left">
          <div className="bo-cv-step-badge-num">08</div>
          <div>
            <h2 className="bo-cv-step-panel-title">RTR Common Sheet</h2>
          </div>
        </div>
        <div className="bo-cv-step-header-right">
          {actionsSlot}
          <span className="bo-cv-step-tag-pill">Step 08 of 13</span>
        </div>
      </div>

      <div className="bo-rtr-container">
        {/* Top Summary Section */}
        <section className="bo-rtr-summary-deck" aria-label="RTR Obligation Summary">
          <div className="bo-rtr-summary-grid">
            {/* 1. Total Obligations - Live Loans */}
            <article className="bo-rtr-summary-card">
              <header className="bo-rtr-summary-card-header">
                <span className="bo-rtr-group-number">1</span>
                <h4 className="bo-rtr-summary-title">Total Obligations - Live Loans</h4>
              </header>
              <div className="bo-rtr-compact-stat-row">
                <div className="bo-rtr-compact-stat">
                  <span className="bo-rtr-compact-stat-label">POS (In Rs.)</span>
                  <span className="bo-rtr-compact-stat-value">
                    {formatSummaryValue(obligationSummary.live.pos)}
                  </span>
                </div>
                <div className="bo-rtr-compact-stat">
                  <span className="bo-rtr-compact-stat-label">EMI (In Rs.)</span>
                  <span className="bo-rtr-compact-stat-value">
                    {formatSummaryValue(obligationSummary.live.emi)}
                  </span>
                </div>
              </div>
            </article>

            {/* 2. Closure within 12 months & Proposed BT & Proposed to be closed from Sivels Finance */}
            <article className="bo-rtr-summary-card">
              <header className="bo-rtr-summary-card-header">
                <span className="bo-rtr-group-number">2</span>
                <h4 className="bo-rtr-summary-title">
                  Closure within 12 months &amp; Proposed BT &amp; Proposed to be closed from Sivels Finance
                </h4>
              </header>
              <div className="bo-rtr-compact-stat-row">
                <div className="bo-rtr-compact-stat">
                  <span className="bo-rtr-compact-stat-label">POS (In Rs.)</span>
                  <span className="bo-rtr-compact-stat-value">
                    {formatSummaryValue(obligationSummary.closure.pos)}
                  </span>
                </div>
                <div className="bo-rtr-compact-stat">
                  <span className="bo-rtr-compact-stat-label">EMI (In Rs.)</span>
                  <span className="bo-rtr-compact-stat-value">
                    {formatSummaryValue(obligationSummary.closure.emi)}
                  </span>
                </div>
              </div>
            </article>

            {/* 3. Total Obligations including Sivels Finance */}
            <article className="bo-rtr-summary-card">
              <header className="bo-rtr-summary-card-header">
                <span className="bo-rtr-group-number">3</span>
                <h4 className="bo-rtr-summary-title">Total Obligations including Sivels Finance</h4>
              </header>
              <div className="bo-rtr-compact-stat-row">
                <div className="bo-rtr-compact-stat">
                  <span className="bo-rtr-compact-stat-label">POS (In Rs.)</span>
                  <span className="bo-rtr-compact-stat-value">
                    {formatSummaryValue(obligationSummary.withSivels.pos)}
                  </span>
                </div>
                <div className="bo-rtr-compact-stat">
                  <span className="bo-rtr-compact-stat-label">EMI (In Rs.)</span>
                  <span className="bo-rtr-compact-stat-value">
                    {formatSummaryValue(obligationSummary.withSivels.emi)}
                  </span>
                </div>
              </div>
            </article>

            {/* 4. Personal Obligation not considered */}
            <article className="bo-rtr-summary-card">
              <header className="bo-rtr-summary-card-header">
                <span className="bo-rtr-group-number">4</span>
                <h4 className="bo-rtr-summary-title">Personal Obligation not considered</h4>
              </header>
              <div className="bo-rtr-compact-stat-row">
                <div className="bo-rtr-compact-stat">
                  <span className="bo-rtr-compact-stat-label">POS (In Rs.)</span>
                  <span className="bo-rtr-compact-stat-value">
                    {formatSummaryValue(obligationSummary.excluded.pos)}
                  </span>
                </div>
                <div className="bo-rtr-compact-stat">
                  <span className="bo-rtr-compact-stat-label">EMI (In Rs.)</span>
                  <span className="bo-rtr-compact-stat-value">
                    {formatSummaryValue(obligationSummary.excluded.emi)}
                  </span>
                </div>
              </div>
            </article>

            {/* 5. Details of Proposed Loan */}
            <article className="bo-rtr-summary-card bo-rtr-summary-card--wide">
              <header className="bo-rtr-summary-card-header">
                <span className="bo-rtr-group-number">5</span>
                <h4 className="bo-rtr-summary-title">Details of Proposed Loan</h4>
              </header>
              <div className="bo-rtr-proposed-grid">
                <label className="bo-rtr-compact-field">
                  <span className="bo-rtr-compact-label">Loan Amount (In Rs.)</span>
                  <input
                    type="number"
                    placeholder="Enter loan amount"
                    className="bo-rtr-input bo-rtr-input--compact"
                    value={summary.proposedLoanAmount}
                    onChange={(e) => handleSummaryChange('proposedLoanAmount', e.target.value)}
                    disabled={readOnly || obligationsSaving}
                  />
                </label>
                <label className="bo-rtr-compact-field">
                  <span className="bo-rtr-compact-label">Tenor</span>
                  <input
                    type="number"
                    placeholder="Months"
                    className="bo-rtr-input bo-rtr-input--compact"
                    value={summary.proposedLoanTenor}
                    onChange={(e) => handleSummaryChange('proposedLoanTenor', e.target.value)}
                    disabled={readOnly || obligationsSaving}
                  />
                </label>
                <label className="bo-rtr-compact-field">
                  <span className="bo-rtr-compact-label">ROI (%)</span>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="e.g. 10.5"
                    className="bo-rtr-input bo-rtr-input--compact"
                    value={summary.proposedLoanRoi}
                    onChange={(e) => handleSummaryChange('proposedLoanRoi', e.target.value)}
                    disabled={readOnly || obligationsSaving}
                  />
                </label>
                <label className="bo-rtr-compact-field">
                  <span className="bo-rtr-compact-label">EMI (In Rs.)</span>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="Auto-calculated"
                    className="bo-rtr-input bo-rtr-input--compact"
                    value={summary.proposedLoanEmi}
                    readOnly
                  />
                </label>
              </div>
            </article>
          </div>
        </section>

        {/* Obligation Facilities Section (Horizontal Table) */}
        <section className="bo-rtr-facilities-section" aria-label="RTR Obligation Facilities">
          {/* Status Banners */}
          {saveSuccessMessage && (
            <div className="bo-rtr-banner bo-rtr-banner--success" role="status">
              <span>{saveSuccessMessage}</span>
              <button
                type="button"
                className="bo-rtr-banner-close"
                onClick={() => setSaveSuccessMessage(null)}
                aria-label="Dismiss success message"
              >
                ×
              </button>
            </div>
          )}
          {obligationsError && (
            <div className="bo-rtr-banner bo-rtr-banner--error" role="alert">
              <span>{obligationsError}</span>
              <button
                type="button"
                className="bo-rtr-banner-close"
                onClick={() => setObligationsError(null)}
                aria-label="Dismiss error message"
              >
                ×
              </button>
            </div>
          )}

          {/* Section Toolbar */}
          <div className="bo-rtr-facilities-toolbar">
            <div className="bo-rtr-facilities-title-wrap">
              <h3 className="bo-rtr-section-title">Obligation Details</h3>
            </div>
            {!readOnly && (
              <div className="bo-rtr-facilities-toolbar-actions">
                <button
                  type="button"
                  className="bo-rtr-add-row-btn"
                  onClick={handleAddRow}
                  disabled={readOnly || obligationsSaving}
                  aria-label="Add Facility"
                >
                  {PlusIcon ? <PlusIcon size={14} /> : <span>+</span>}
                  <span>Add Facility</span>
                </button>
                <button
                  type="button"
                  className="bo-rtr-save-btn"
                  onClick={handleSaveObligations}
                  disabled={obligationsSaving || obligationsLoading}
                  aria-label="Save Obligations"
                >
                  {SaveIcon ? <SaveIcon size={14} /> : null}
                  <span>{obligationsSaving ? 'Saving...' : 'Save Obligations'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Horizontal Responsive Table */}
          <div className="bo-rtr-table-responsive">
            <table className="bo-rtr-table">
              <thead>
                <tr>
                  <th className="bo-rtr-th bo-rtr-th--actions">Actions</th>
                  <th className="bo-rtr-th bo-rtr-th--status">S.No</th>
                  <th className="bo-rtr-th bo-rtr-th--borrower">Borrower Name</th>
                  <th className="bo-rtr-th bo-rtr-th--bank">Bank / FI Name</th>
                  <th className="bo-rtr-th bo-rtr-th--account">Account from where EMI served</th>
                  <th className="bo-rtr-th bo-rtr-th--product">Product</th>
                  <th className="bo-rtr-th bo-rtr-th--status-sel">
                    Status (Live / Closed) <span className="bo-rtr-req">*</span>
                  </th>
                  <th className="bo-rtr-th bo-rtr-th--num">Loan Amount (₹)</th>
                  <th className="bo-rtr-th bo-rtr-th--num">EMI (₹)</th>
                  <th className="bo-rtr-th bo-rtr-th--num">POS (₹)</th>
                  <th className="bo-rtr-th bo-rtr-th--date">Start Date</th>
                  <th className="bo-rtr-th bo-rtr-th--date">End Date</th>
                  <th className="bo-rtr-th bo-rtr-th--num-sm">Tenor (Mo)</th>
                  <th className="bo-rtr-th bo-rtr-th--num-sm">Paid Tenor</th>
                  <th className="bo-rtr-th bo-rtr-th--num-sm">O/s Tenor</th>
                  <th className="bo-rtr-th bo-rtr-th--cibil">Reflected in CIBIL</th>
                  <th className="bo-rtr-th bo-rtr-th--foir">FOR (Y/N)</th>
                  <th className="bo-rtr-th bo-rtr-th--bounce">Bounce (12m)</th>
                  <th className="bo-rtr-th bo-rtr-th--dpd">DPD in CIBIL</th>
                  <th className="bo-rtr-th bo-rtr-th--comment">Comment on RTR</th>
                  <th className="bo-rtr-th bo-rtr-th--date">EMI Due Day</th>
                  {monthlyHeaders.map((month, index) => (
                    <th className={`bo-rtr-th bo-rtr-th--monthly${index === 0 ? ' bo-rtr-th--month-start' : ''}`} key={`monthly-head-${index}`}>
                      {index === 0 ? (
                        <label className="bo-rtr-month-header-control">
                          <AppDatePicker
                            className="app-date-picker--compact"
                            value={rows[0]?.monthlyLatestMonth || ''}
                            onChange={handleLatestMonthChange}
                            disabled={readOnly || obligationsSaving}
                            ariaLabel="Select latest month"
                          />
                          <strong>{formatMonthlyHeader(month, index)}</strong>
                        </label>
                      ) : formatMonthlyHeader(month, index)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, idx) => (
                  <tr key={row.id} className="bo-rtr-tr">
                    {/* Actions */}
                    <td className="bo-rtr-td bo-rtr-td--actions">
                      {!readOnly ? (
                        <button
                          type="button"
                          className="bo-rtr-row-delete-btn"
                          onClick={() => handleRemoveRow(row)}
                          title={row.applicationLoanObligationDetailsId ? 'Delete saved obligation' : 'Remove unsaved row'}
                          aria-label={`Delete facility ${idx + 1}`}
                          disabled={readOnly || obligationsSaving}
                        >
                          {Trash2Icon ? <Trash2Icon size={14} /> : <span>×</span>}
                          <span>Delete</span>
                        </button>
                      ) : (
                        <span style={{ color: '#94a3b8' }}>—</span>
                      )}
                    </td>

                    {/* 1. S.No */}
                    <td className="bo-rtr-td bo-rtr-td--status">
                      <div className="bo-rtr-cell-status-wrap">
                        <span className="bo-rtr-row-num">{String(idx + 1).padStart(2, '0')}</span>
                        {row.applicationLoanObligationDetailsId && (
                          <span className="bo-rtr-status-pill is-saved">Saved ✓</span>
                        )}
                      </div>
                    </td>

                    {/* 2. Borrower Name */}
                    <td className="bo-rtr-td bo-rtr-td--borrower">
                      <input
                        type="text"
                        placeholder="Borrower name"
                        className="bo-rtr-input"
                        value={row.borrowerName}
                        onChange={(e) => handleRowChange(row.id, 'borrowerName', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 3. Bank / FI Name */}
                    <td className="bo-rtr-td bo-rtr-td--bank">
                      <input
                        type="text"
                        placeholder="Bank / FI name"
                        className="bo-rtr-input"
                        value={row.bankName}
                        onChange={(e) => handleRowChange(row.id, 'bankName', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 4. EMI Account */}
                    <td className="bo-rtr-td bo-rtr-td--account">
                      <input
                        type="text"
                        placeholder="Account number"
                        className="bo-rtr-input"
                        value={row.emiAccount}
                        onChange={(e) => handleRowChange(row.id, 'emiAccount', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 5. Product */}
                    <td className="bo-rtr-td bo-rtr-td--product">
                      <input
                        type="text"
                        placeholder="Product type"
                        className="bo-rtr-input"
                        value={row.product}
                        onChange={(e) => handleRowChange(row.id, 'product', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 6. Status (Live / Closed) * */}
                    <td className="bo-rtr-td bo-rtr-td--status-sel">
                      <select
                        className="bo-rtr-select"
                        value={row.rtrLoanStatusId !== null && row.rtrLoanStatusId !== undefined ? row.rtrLoanStatusId : ''}
                        onChange={(e) => handleStatusChange(row.id, e.target.value)}
                        disabled={statusLoading || Boolean(statusError) || activeStatuses.length === 0 || obligationsSaving}
                      >
                        {statusLoading ? (
                          <option value="">Loading statuses...</option>
                        ) : statusError ? (
                          <option value="">Statuses unavailable</option>
                        ) : activeStatuses.length === 0 ? (
                          <option value="">No statuses available</option>
                        ) : (
                          <>
                            <option value="">Select</option>
                            {activeStatuses.map((item) => (
                              <option key={item.rtrLoanStatusId} value={item.rtrLoanStatusId}>
                                {item.statusName}
                              </option>
                            ))}
                            {row.rtrLoanStatusId !== '' &&
                              row.rtrLoanStatusId != null &&
                              !activeStatuses.some(
                                (item) => Number(item.rtrLoanStatusId) === Number(row.rtrLoanStatusId)
                              ) && (
                                <option value={row.rtrLoanStatusId} disabled>
                                  {row.statusName || 'Status unavailable'}
                                </option>
                              )}
                          </>
                        )}
                      </select>
                    </td>

                    {/* 7. Loan Amount (₹) */}
                    <td className="bo-rtr-td bo-rtr-td--num">
                      <input
                        type="number"
                        placeholder="0"
                        className="bo-rtr-input bo-rtr-input-num"
                        value={row.loanAmount}
                        onChange={(e) => handleRowChange(row.id, 'loanAmount', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 8. EMI (₹) */}
                    <td className="bo-rtr-td bo-rtr-td--num">
                      <input
                        type="number"
                        placeholder="0"
                        className="bo-rtr-input bo-rtr-input-num"
                        value={row.emi}
                        onChange={(e) => handleRowChange(row.id, 'emi', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 9. POS (₹) */}
                    <td className="bo-rtr-td bo-rtr-td--num">
                      <input
                        type="number"
                        placeholder="0"
                        className="bo-rtr-input bo-rtr-input-num"
                        value={row.pos}
                        onChange={(e) => handleRowChange(row.id, 'pos', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 10. Start Date */}
                    <td className="bo-rtr-td bo-rtr-td--date">
                      <AppDatePicker
                        className="app-date-picker--compact"
                        value={row.startDate}
                        onChange={(nextDate) => handleRowChange(row.id, 'startDate', nextDate)}
                        disabled={readOnly || obligationsSaving}
                        ariaLabel="Start date"
                      />
                    </td>

                    {/* 11. End Date */}
                    <td className="bo-rtr-td bo-rtr-td--date">
                      <AppDatePicker
                        className="app-date-picker--compact"
                        value={row.endDate}
                        onChange={(nextDate) => handleRowChange(row.id, 'endDate', nextDate)}
                        disabled={readOnly || obligationsSaving}
                        ariaLabel="End date"
                      />
                    </td>

                    {/* 12. Tenor (Mo) */}
                    <td className="bo-rtr-td bo-rtr-td--num-sm">
                      <input
                        type="number"
                        placeholder="0"
                        className="bo-rtr-input bo-rtr-input-num"
                        value={row.tenor}
                        onChange={(e) => handleRowChange(row.id, 'tenor', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 13. Paid Tenor */}
                    <td className="bo-rtr-td bo-rtr-td--num-sm">
                      <input
                        type="number"
                        placeholder="0"
                        className="bo-rtr-input bo-rtr-input-num"
                        value={row.paidTenor}
                        onChange={(e) => handleRowChange(row.id, 'paidTenor', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 14. O/s Tenor */}
                    <td className="bo-rtr-td bo-rtr-td--num-sm">
                      <input
                        type="number"
                        placeholder="0"
                        className="bo-rtr-input bo-rtr-input-num"
                        value={calculatedOutstandingTenor(row)}
                        readOnly
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 15. Reflected in CIBIL */}
                    <td className="bo-rtr-td bo-rtr-td--cibil">
                      <select
                        className="bo-rtr-select"
                        value={row.reflectedInCibil}
                        onChange={(e) => handleRowChange(row.id, 'reflectedInCibil', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      >
                        <option value="">Select</option>
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </select>
                    </td>

                    {/* 16. FOR (Y/N) */}
                    <td className="bo-rtr-td bo-rtr-td--foir">
                      <select
                        className="bo-rtr-select"
                        value={row.forValue}
                        onChange={(e) => handleRowChange(row.id, 'forValue', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      >
                        <option value="">Select</option>
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </select>
                    </td>

                    {/* 17. Bounce (12m) */}
                    <td className="bo-rtr-td bo-rtr-td--bounce">
                      <input
                        type="number"
                        placeholder="0"
                        className="bo-rtr-input bo-rtr-input-num"
                        value={row.bounceCount}
                        onChange={(e) => handleRowChange(row.id, 'bounceCount', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 18. DPD in CIBIL */}
                    <td className="bo-rtr-td bo-rtr-td--dpd">
                      <input
                        type="text"
                        placeholder="DPD details"
                        className="bo-rtr-input"
                        value={row.dpd}
                        onChange={(e) => handleRowChange(row.id, 'dpd', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* 19. Comment on RTR (Preserved Textarea Control) */}
                    <td className="bo-rtr-td bo-rtr-td--comment">
                      <textarea
                        rows={1}
                        placeholder="Remarks / comments on RTR..."
                        className="bo-rtr-textarea bo-rtr-table-textarea"
                        value={row.rtrComment}
                        onChange={(e) => handleRowChange(row.id, 'rtrComment', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {/* EMI Due Day */}
                    <td className="bo-rtr-td bo-rtr-td--date">
                      <input
                        type="number"
                        min="1"
                        max="31"
                        placeholder="Day"
                        className="bo-rtr-input bo-rtr-input-num"
                        value={row.emiDueDay ?? ''}
                        onChange={(e) => handleRowChange(row.id, 'emiDueDay', e.target.value)}
                        disabled={readOnly || obligationsSaving}
                      />
                    </td>

                    {monthlyHeaders.map((month, monthIndex) => (
                      <td className={`bo-rtr-td bo-rtr-td--monthly${monthIndex === 0 ? ' bo-rtr-td--month-start' : ''}`} key={`monthly-value-${row.id}-${monthIndex}`}>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="0"
                          className="bo-rtr-input bo-rtr-input-num"
                          value={row.monthlyValues?.[monthIndex] ?? ''}
                          onChange={(e) => handleMonthlyChange(row.id, monthIndex, e.target.value)}
                          disabled={readOnly || obligationsSaving}
                          aria-label={`${formatMonthlyHeader(month, monthIndex)} value`}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Section Footer / Bottom Action Bar */}
          <div className="bo-rtr-facilities-footer">
            {!readOnly && (
              <div className="bo-rtr-footer-actions">
                <button
                  type="button"
                  className="bo-rtr-add-row-btn bo-rtr-add-row-btn--bottom"
                  onClick={handleAddRow}
                  disabled={readOnly || obligationsSaving}
                >
                  {PlusIcon ? <PlusIcon size={14} /> : <span>+</span>}
                  <span>Add Facility</span>
                </button>
                <button
                  type="button"
                  className="bo-rtr-save-btn"
                  onClick={handleSaveObligations}
                  disabled={obligationsSaving || obligationsLoading}
                  aria-label="Save Obligations"
                >
                  {SaveIcon ? <SaveIcon size={14} /> : null}
                  <span>{obligationsSaving ? 'Saving...' : 'Save Obligations'}</span>
                </button>
              </div>
            )}
            <span className="bo-rtr-rows-counter">
              Total facilities: <strong>{rows.length}</strong>
            </span>
          </div>
        </section>
      </div>

      {/* Delete Confirmation Modal for Saved Rows */}
      {deleteConfirmRow && (
        <div className="bo-rtr-modal-overlay" role="dialog" aria-modal="true">
          <div className="bo-rtr-modal-card">
            <h4 className="bo-rtr-modal-title">Delete Obligation Record?</h4>
            <p className="bo-rtr-modal-desc">
              Are you sure you want to delete the loan obligation facility for{' '}
              <strong>
                "{deleteConfirmRow.borrowerName || deleteConfirmRow.bankName || `Record #${deleteConfirmRow.applicationLoanObligationDetailsId}`}"
              </strong>?
              This action will remove the record from the database.
            </p>
            <div className="bo-rtr-modal-actions">
              <button
                type="button"
                className="bo-rtr-btn-secondary"
                onClick={() => setDeleteConfirmRow(null)}
                disabled={isDeleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="bo-rtr-btn-danger"
                onClick={handleConfirmDelete}
                disabled={isDeleting}
              >
                {isDeleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
