import axiosInstance from '../../../../../Core/src/api/axiosInstance';

function unwrapList(response) {
  const raw = response?.data ?? response?.value ?? response?.result ?? response;
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.data)) return raw.data;
  if (Array.isArray(raw?.value)) return raw.value;
  if (Array.isArray(raw?.items)) return raw.items;
  if (Array.isArray(raw?.result)) return raw.result;
  if (Array.isArray(raw?.customers)) return raw.customers;
  if (Array.isArray(raw?.payouts)) return raw.payouts;
  if (Array.isArray(raw?.breakdown)) return raw.breakdown;
  return [];
}

function unwrapRecord(response) {
  const raw = response?.data ?? response?.value ?? response?.result ?? response;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.data && typeof raw.data === 'object' && !Array.isArray(raw.data)) return raw.data;
  return raw;
}

function toNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function pick(record, keys) {
  if (!record) return null;
  for (const key of keys) {
    if (record[key] !== undefined && record[key] !== null && String(record[key]).trim() !== '') {
      return record[key];
    }
  }
  return null;
}

function normalizeEmiRow(row) {
  if (!row || typeof row !== 'object') return null;
  const amount = toNumber(pick(row, [
    'amountEarned', 'AmountEarned', 'amount', 'Amount', 'payoutAmount', 'PayoutAmount',
    'commissionAmount', 'CommissionAmount', 'emiPayout', 'EmiPayout',
  ]));
  const monthLabel = pick(row, ['monthLabel', 'MonthLabel', 'monthYear', 'MonthYear', 'period', 'Period']);
  const month = pick(row, ['month', 'Month', 'emiMonth', 'EmiMonth']);
  const year = pick(row, ['year', 'Year', 'emiYear', 'EmiYear']);
  return {
    id: pick(row, ['id', 'Id', 'emiPayoutId', 'EmiPayoutId', 'agentEmiPayoutId', 'AgentEmiPayoutId']) ?? `${month}-${year}-${amount}`,
    monthLabel: monthLabel ? String(monthLabel) : null,
    month: month != null ? Number(month) : null,
    year: year != null ? Number(year) : null,
    amount: amount ?? 0,
    emiStatus: String(pick(row, ['emiStatus', 'EmiStatus', 'status', 'Status', 'paymentStatus', 'PaymentStatus']) || '—'),
    paidToAgent: Boolean(pick(row, ['paidToAgent', 'PaidToAgent', 'isPaidToAgent', 'IsPaidToAgent', 'isPaid', 'IsPaid'])),
  };
}

function normalizeCustomerRow(row) {
  if (!row || typeof row !== 'object') return null;
  const emiSource = pick(row, ['emiPayouts', 'EmiPayouts', 'monthlyPayouts', 'MonthlyPayouts', 'emiWise', 'EmiWise', 'details', 'Details']);
  const emiPayouts = (Array.isArray(emiSource) ? emiSource : [])
    .map(normalizeEmiRow)
    .filter(Boolean);

  const totalPayout = toNumber(pick(row, [
    'totalPayout', 'TotalPayout', 'totalCommission', 'TotalCommission',
    'commissionAmount', 'CommissionAmount', 'payoutAmount', 'PayoutAmount',
  ]));

  return {
    id: pick(row, [
      'agentCustomerId', 'AgentCustomerId', 'customerId', 'CustomerId',
      'applicationProductDetailsId', 'ApplicationProductDetailsId', 'id', 'Id',
    ]) ?? `${pick(row, ['customerName', 'CustomerName', 'fullName', 'FullName'])}-${pick(row, ['date', 'Date', 'disbursementDate', 'DisbursementDate'])}`,
    customerName: String(pick(row, ['customerName', 'CustomerName', 'fullName', 'FullName', 'name', 'Name']) || '—'),
    loanAmount: toNumber(pick(row, ['loanAmount', 'LoanAmount', 'sanctionedAmount', 'SanctionedAmount', 'amount', 'Amount'])) ?? 0,
    date: pick(row, ['date', 'Date', 'disbursementDate', 'DisbursementDate', 'loanStartDate', 'LoanStartDate', 'createdAt', 'CreatedAt']),
    totalPayout: totalPayout ?? emiPayouts.reduce((sum, item) => sum + (Number(item.amount) || 0), 0),
    emiPayouts,
  };
}

function emptyPayoutSummary() {
  return { totalCommission: 0, customers: [] };
}

/** Temporary sample rows until backend commission/payout APIs are live. */
function demoPayoutSummary() {
  const sharedEmi = [
    {
      id: 'emi-1',
      monthLabel: 'Jan 2026',
      month: 1,
      year: 2026,
      amount: 2500,
      emiStatus: 'Cleared On Time',
      paidToAgent: true,
    },
    {
      id: 'emi-2',
      monthLabel: 'Feb 2026',
      month: 2,
      year: 2026,
      amount: 2500,
      emiStatus: 'Cleared On Time',
      paidToAgent: true,
    },
    {
      id: 'emi-3',
      monthLabel: 'Mar 2026',
      month: 3,
      year: 2026,
      amount: 2500,
      emiStatus: 'Cleared On Time',
      paidToAgent: false,
    },
  ];

  const customers = [
    {
      id: 'demo-1',
      customerName: 'Ravi Kumar',
      loanAmount: 300000,
      date: '2026-01-10',
      totalPayout: 7500,
      emiPayouts: sharedEmi,
    },
    {
      id: 'demo-2',
      customerName: 'Ravi Kumar',
      loanAmount: 300000,
      date: '2026-01-10',
      totalPayout: 7500,
      emiPayouts: sharedEmi,
    },
    {
      id: 'demo-3',
      customerName: 'Priya Sharma',
      loanAmount: 250000,
      date: '2026-02-05',
      totalPayout: 6000,
      emiPayouts: [
        {
          id: 'emi-p1',
          monthLabel: 'Feb 2026',
          month: 2,
          year: 2026,
          amount: 2000,
          emiStatus: 'Cleared On Time',
          paidToAgent: true,
        },
        {
          id: 'emi-p2',
          monthLabel: 'Mar 2026',
          month: 3,
          year: 2026,
          amount: 2000,
          emiStatus: 'Cleared On Time',
          paidToAgent: true,
        },
        {
          id: 'emi-p3',
          monthLabel: 'Apr 2026',
          month: 4,
          year: 2026,
          amount: 2000,
          emiStatus: 'Pending',
          paidToAgent: false,
        },
      ],
    },
  ];

  return {
    totalCommission: customers.reduce((sum, row) => sum + row.totalPayout, 0),
    customers,
  };
}

function normalizePayoutSummary(payload) {
  const record = unwrapRecord(payload) || payload;
  const list = unwrapList(payload);
  const customersSource = Array.isArray(record?.customers)
    ? record.customers
    : Array.isArray(record?.payouts)
      ? record.payouts
      : Array.isArray(record?.breakdown)
        ? record.breakdown
        : list;

  const customers = customersSource.map(normalizeCustomerRow).filter(Boolean);
  const totalFromPayload = toNumber(pick(record || {}, [
    'totalCommission', 'TotalCommission', 'totalCommissionEarned', 'TotalCommissionEarned',
    'totalPayout', 'TotalPayout', 'grandTotal', 'GrandTotal',
  ]));

  return {
    totalCommission: totalFromPayload ?? customers.reduce((sum, row) => sum + (Number(row.totalPayout) || 0), 0),
    customers,
  };
}

const PAYOUT_ENDPOINTS = (agentId) => ([
  `/AgentCommission/agent/${encodeURIComponent(agentId)}`,
  `/AgentCommission/by-agent/${encodeURIComponent(agentId)}`,
  `/AgentPayout/agent/${encodeURIComponent(agentId)}`,
  `/AgentPayout/by-agent/${encodeURIComponent(agentId)}`,
  `/AgentMaster/${encodeURIComponent(agentId)}/commission`,
  `/AgentMaster/${encodeURIComponent(agentId)}/payouts`,
]);

/**
 * Loads agent commission / payout breakdown.
 * Tries known backend shapes; falls back to demo/duplicate sample rows for now.
 */
export async function getAgentPayoutSummary(agentId) {
  if (!agentId) return demoPayoutSummary();

  for (const path of PAYOUT_ENDPOINTS(agentId)) {
    try {
      const response = await axiosInstance.get(path);
      const normalized = normalizePayoutSummary(response.data);
      if (normalized.customers.length > 0 || normalized.totalCommission > 0) {
        return normalized;
      }
    } catch (err) {
      const status = err?.response?.status;
      if (status && status !== 404) {
        console.warn(`[agentPayoutService] ${path} failed:`, err?.message || err);
      }
    }
  }

  return demoPayoutSummary();
}

export function formatPayoutAmount(value) {
  const n = toNumber(value);
  if (n == null) return '—';
  return `₹${Math.round(n).toLocaleString('en-IN')}`;
}

export function formatPayoutDate(value) {
  if (!value) return '—';
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

export function formatEmiPeriod(row) {
  if (!row) return '—';
  if (row.monthLabel) return row.monthLabel;
  if (row.month && row.year) {
    const d = new Date(row.year, Number(row.month) - 1, 1);
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
    }
  }
  return '—';
}
