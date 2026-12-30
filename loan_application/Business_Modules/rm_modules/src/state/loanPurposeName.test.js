import { describe, expect, it } from 'vitest';
import { mapBackendToApplication } from './ApplicationDraftContext';

const CUSTOMER = { agentCustomerId: 115, fullName: 'Test Customer', createdByRole: 'RM', rmId: 7 };

function mapProduct(productDetails, draft = {}) {
  return mapBackendToApplication(
    {
      customer: CUSTOMER,
      productDetails: { agentCustomerId: 115, applicationProductDetailsId: 121, ...productDetails },
    },
    draft,
    '121'
  );
}

describe('loan purpose in the application draft', () => {
  it('uses loanPurposeName from the API when loanPurposeId is null', () => {
    const app = mapProduct({ loanProductId: 3, loanPurposeId: null, loanPurposeName: 'House renovation' });
    expect(app.loanPurposeName).toBe('House renovation');
    expect(app.purposeOfLoan).toBe('House renovation');
  });

  it('never shows an old purpose ID from the API or a saved draft', () => {
    const app = mapProduct({ loanProductId: 3, loanPurposeId: 5, loanPurposeName: null }, { purposeOfLoan: 5 });
    expect(app.loanPurposeName).toBe('');
    expect(app.purposeOfLoan).toBe('');
  });

  it('does not choose a loan product or loan type from the purpose text', () => {
    const app = mapProduct({ loanPurposeName: 'Home renovation' });
    expect(app.loanProduct).toBe('');
    expect(app.loanType).toBe('');
  });
});
