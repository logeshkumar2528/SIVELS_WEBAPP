import axiosInstance from '../../../../Core/src/api/axiosInstance';

const unwrapList = (payload) => {
  if (Array.isArray(payload)) return payload;
  if (Array.isArray(payload?.value)) return payload.value;
  if (Array.isArray(payload?.data)) return payload.data;
  if (Array.isArray(payload?.result)) return payload.result;
  return [];
};

const isActive = (row) => row?.isActive !== false && row?.IsActive !== false;

const toOptions = (rows, getId, getLabel) =>
  rows
    .filter(isActive)
    .map((row) => {
      const value = getId(row);
      const label = getLabel(row);
      if (value == null || value === '' || !label) return null;
      return { value: String(value), label: String(label) };
    })
    .filter(Boolean);

export function resolveFrequencyPeriodMonths(option) {
  if (!option || typeof option !== 'object') return null;

  const periodValue = option.periodMonths
    ?? option.PeriodMonths
    ?? option.frequencyPeriodMonths
    ?? option.FrequencyPeriodMonths
    ?? option.monthsPerInstallment
    ?? option.MonthsPerInstallment
    ?? null;
  const periodMonths = periodValue == null || String(periodValue).trim() === ''
    ? null
    : Number(periodValue);
  if (Number.isInteger(periodMonths) && [1, 3, 6, 12].includes(periodMonths)) return periodMonths;

  const normalizedName = String(
    option.frequencyName
      ?? option.FrequencyName
      ?? option.label
      ?? option.name
      ?? option.Name
      ?? ''
  )
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, '');
  if (normalizedName === 'monthly') return 1;
  if (normalizedName === 'quarterly') return 3;
  if (['halferly', 'halfyearly'].includes(normalizedName)) return 6;
  if (normalizedName === 'yearly') return 12;

  const normalizedCode = String(
    option.frequencyCode
      ?? option.FrequencyCode
      ?? option.code
      ?? option.Code
      ?? ''
  )
    .trim()
    .toLowerCase()
    .replace(/[\s_-]/g, '');
  return normalizedCode === 'mnt' ? 1 : null;
}

export const mastersLookupService = {
  async getDivisions() {
    const response = await axiosInstance.get('/DivisionMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.divisionId ?? row.DivisionId ?? row.id,
      (row) => row.divisionName ?? row.DivisionName ?? row.divisionCode ?? row.DivisionCode
    );
  },

  async getPaymentMethods() {
    const response = await axiosInstance.get('/PaymentMethodMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.paymentMethodId ?? row.PaymentMethodId ?? row.id,
      (row) =>
        row.paymentMethodName ?? row.PaymentMethodName ?? row.paymentMethodCode ?? row.PaymentMethodCode
    );
  },

  async getFrequencies() {
    const response = await axiosInstance.get('/FrequencyMaster');
    return unwrapList(response.data)
      .filter(isActive)
      .map((row) => {
        const value = row.frequencyId ?? row.FrequencyId ?? row.id;
        const frequencyCode = row.frequencyCode ?? row.FrequencyCode ?? null;
        const frequencyName = row.frequencyName ?? row.FrequencyName ?? null;
        const periodValue = row.periodMonths
          ?? row.PeriodMonths
          ?? row.frequencyPeriodMonths
          ?? row.FrequencyPeriodMonths
          ?? row.monthsPerInstallment
          ?? row.MonthsPerInstallment
          ?? null;
        const periodMonths = periodValue == null || String(periodValue).trim() === ''
          ? null
          : Number(periodValue);
        const label = frequencyName || frequencyCode;
        if (value == null || value === '' || !label) return null;
        return {
          value: String(value),
          label: String(label),
          frequencyCode: frequencyCode == null ? '' : String(frequencyCode),
          frequencyName: frequencyName == null ? '' : String(frequencyName),
          periodMonths: Number.isInteger(periodMonths) && periodMonths > 0 ? periodMonths : null,
        };
      })
      .filter(Boolean);
  },

  async getEmiDays() {
    const response = await axiosInstance.get('/EmiDayMaster', { params: { activeOnly: true } });
    return unwrapList(response.data)
      .filter(isActive)
      .map((row) => {
        const value = row.emiDayMasterId ?? row.EmiDayMasterId ?? row.id;
        const dayValue = row.dayOfMonth ?? row.DayOfMonth;
        const dayOfMonth = dayValue == null || String(dayValue).trim() === '' ? null : Number(dayValue);
        if (value == null || value === '' || !Number.isInteger(dayOfMonth) || dayOfMonth < 1 || dayOfMonth > 31) {
          return null;
        }
        const displayName = row.displayName ?? row.DisplayName;
        return {
          value: String(value),
          label: String(displayName || `${dayOfMonth}${dayOfMonth % 10 === 1 && dayOfMonth !== 11 ? 'st' : dayOfMonth % 10 === 2 && dayOfMonth !== 12 ? 'nd' : dayOfMonth % 10 === 3 && dayOfMonth !== 13 ? 'rd' : 'th'}`),
          emiDayMasterId: String(value),
          dayOfMonth,
          displayName: displayName == null ? '' : String(displayName),
        };
      })
      .filter(Boolean);
  },

  async getLoanFlags() {
    const response = await axiosInstance.get('/LoanFlagMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.loanFlagId ?? row.LoanFlagId ?? row.id,
      (row) => row.loanFlagName ?? row.LoanFlagName ?? row.loanFlagCode ?? row.LoanFlagCode
    );
  },

  async getCurrencies() {
    const response = await axiosInstance.get('/CurrencyMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.currencyId ?? row.CurrencyId ?? row.id,
      (row) => {
        const name = row.currencyName ?? row.CurrencyName ?? '';
        const code = row.currencyCode ?? row.CurrencyCode ?? '';
        const symbol = row.symbol ?? row.Symbol ?? '';
        if (name && code) return symbol ? `${code} - ${name} (${symbol})` : `${code} - ${name}`;
        return name || code || symbol;
      }
    );
  },

  async getDayBases() {
    const response = await axiosInstance.get('/DayBasisMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.dayBasisId ?? row.DayBasisId ?? row.id,
      (row) => row.dayBasisName ?? row.DayBasisName ?? row.dayBasisCode ?? row.DayBasisCode
    );
  },

  async getScheduleMethods() {
    const response = await axiosInstance.get('/ScheduleMethodMaster');
    const supportedCodes = new Set(['SIM', 'PRI+INT']);
    return unwrapList(response.data)
      .filter((row) => row?.isActive === true)
      .map((row) => {
        const value = row.scheduleMethodId ?? row.ScheduleMethodId ?? row.id;
        const label = row.scheduleMethodName ?? row.ScheduleMethodName;
        const code = row.scheduleMethodCode ?? row.ScheduleMethodCode;
        if (value == null || value === '' || !label || !supportedCodes.has(String(code || '').trim().toUpperCase())) {
          return null;
        }
        return {
          value: String(value),
          label: String(label),
          scheduleMethodCode: String(code).trim(),
        };
      })
      .filter(Boolean);
  },

  async getBPITreatments() {
    const response = await axiosInstance.get('/BPITreatmentMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.bpiTreatmentId ?? row.BPITreatmentId ?? row.id,
      (row) =>
        row.bpiTreatmentName ?? row.BPITreatmentName ?? row.bpiTreatmentCode ?? row.BPITreatmentCode
    );
  },

  async getLoanBranches() {
    const response = await axiosInstance.get('/LoanBranchMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.loanBranchId ?? row.LoanBranchId ?? row.id,
      (row) => row.loanBranchName ?? row.LoanBranchName ?? row.loanBranchCode ?? row.LoanBranchCode
    );
  },

  async getInterestTypes() {
    const response = await axiosInstance.get('/InterestTypeMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.interestTypeId ?? row.InterestTypeId ?? row.id,
      (row) =>
        row.interestTypeName ?? row.InterestTypeName ?? row.interestTypeCode ?? row.InterestTypeCode
    );
  },

  async getOperationsInterestRates() {
    const response = await axiosInstance.get('/OperationsInterestRateMaster', {
      params: { activeOnly: true },
    });
    return toOptions(
      unwrapList(response.data),
      (row) => row.operationsInterestRateId ?? row.OperationsInterestRateId ?? row.id,
      (row) =>
        row.interestRateName ?? row.InterestRateName ?? row.interestRateCode ?? row.InterestRateCode
    );
  },

  async getChequeTypes() {
    const response = await axiosInstance.get('/ChequeTypeMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.chequeTypeId ?? row.ChequeTypeId ?? row.id,
      (row) =>
        row.chequeTypeName ?? row.ChequeTypeName ?? row.chequeTypeCode ?? row.ChequeTypeCode
    );
  },

  async getAccountTypes() {
    const response = await axiosInstance.get('/AccountTypeMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.accountTypeId ?? row.AccountTypeId ?? row.id,
      (row) =>
        row.accountTypeName ?? row.AccountTypeName ?? row.accountTypeCode ?? row.AccountTypeCode
    );
  },

  async getChequeStatuses() {
    const response = await axiosInstance.get('/ChequeStatusMaster');
    return toOptions(
      unwrapList(response.data),
      (row) => row.chequeStatusId ?? row.ChequeStatusId ?? row.id,
      (row) =>
        row.chequeStatusName ?? row.ChequeStatusName ?? row.chequeStatusCode ?? row.ChequeStatusCode
    );
  },

  async getChargeTypes() {
    const response = await axiosInstance.get('/ChargeTypeMaster', {
      params: { activeOnly: true },
    });
    return unwrapList(response.data)
      .filter(isActive)
      .map((row) => {
        const value = row.chargeTypeId ?? row.ChargeTypeId ?? row.id;
        const name = row.chargeTypeName ?? row.ChargeTypeName;
        const code = row.chargeTypeCode ?? row.ChargeTypeCode ?? '';
        if (value == null || value === '' || !(name || code)) return null;
        return {
          value: String(value),
          label: String(name || code),
          code: String(code),
          chargeTypeCode: String(code),
        };
      })
      .filter(Boolean);
  },

  async getChargeCalculatedOnOptions() {
    const response = await axiosInstance.get('/ChargeCalculatedOnMaster', {
      params: { activeOnly: true },
    });
    return toOptions(
      unwrapList(response.data),
      (row) => row.chargeCalculatedOnId ?? row.ChargeCalculatedOnId ?? row.id,
      (row) =>
        row.chargeCalculatedOnName
        ?? row.ChargeCalculatedOnName
        ?? row.chargeCalculatedOnCode
        ?? row.ChargeCalculatedOnCode
    );
  },
};

export default mastersLookupService;
