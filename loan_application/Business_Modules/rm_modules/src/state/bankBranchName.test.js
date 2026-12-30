import { describe, expect, it } from 'vitest';
import { normalizeBankBackendRow } from './ApplicationDraftContext';

describe('bank branch in the application draft', () => {
  it('uses bankBranchName from the API when bankBranchId is null', () => {
    const row = normalizeBankBackendRow({ bankId: 4, bankBranchId: null, bankBranchName: ' Madhapur ' });
    expect(row.bankBranchName).toBe('Madhapur');
    expect(row.bankId).toBe(4);
  });

  it('reads bankBranchName from a nested bankLoan row', () => {
    const row = normalizeBankBackendRow({ bankLoan: { bankId: 4, bankBranchName: 'Madhapur' } });
    expect(row.bankBranchName).toBe('Madhapur');
  });

  it('never uses an old branch ID as the branch name', () => {
    const row = normalizeBankBackendRow({ bankId: 4, bankBranchId: 12, bankBranchName: null });
    expect(row.bankBranchName).toBe('');
  });
});
