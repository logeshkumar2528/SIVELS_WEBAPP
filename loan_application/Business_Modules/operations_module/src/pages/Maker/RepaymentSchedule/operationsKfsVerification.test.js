import { describe, expect, it } from 'vitest';
import {
  buildInitialKfsVerificationFingerprint,
  matchesInitialKfsVerification,
} from './operationsKfsVerification';

const context = {
  agentCustomerId: 102,
  applicationProductDetailsId: 108,
  loanBasic: {
    scheduleMethodId: 1,
    scheduleMethodCode: 'REDUCING',
    loanAmount: 100000,
    firstDisbursementAmount: 100000,
    totalDisbursements: 100000,
    tenureMonths: 24,
    paymentFrequencyId: 1,
    emiDayOfMonth: 5,
    loanStartDate: '2026-12-01',
    interestRatePercent: 13.05,
  },
  scheduleMethods: [{ value: 1, scheduleMethodCode: 'REDUCING' }],
  feesSignature: 'fees-v1',
  schedule: {
    agentCustomerId: 102,
    applicationProductDetailsId: 108,
    operationsRepaymentScheduleId: 501,
    scheduleVersion: 2,
    loanAmount: 100000,
    interestRatePa: 0.1305,
    tenureMonths: 24,
  },
};

describe('initial KFS verification fingerprint', () => {
  it('preserves verification only for the same application and schedule basis', () => {
    const snapshot = {
      fingerprint: buildInitialKfsVerificationFingerprint(context),
    };

    expect(matchesInitialKfsVerification(snapshot, context)).toBe(true);
    expect(matchesInitialKfsVerification(snapshot, {
      ...context,
      applicationProductDetailsId: 109,
    })).toBe(false);
    expect(matchesInitialKfsVerification(snapshot, {
      ...context,
      schedule: { ...context.schedule, scheduleVersion: 3 },
    })).toBe(false);
    expect(matchesInitialKfsVerification(snapshot, {
      ...context,
      loanBasic: { ...context.loanBasic, interestRatePercent: 14.05 },
    })).toBe(false);
    expect(matchesInitialKfsVerification(snapshot, {
      ...context,
      feesSignature: 'fees-v2',
    })).toBe(false);
    expect(matchesInitialKfsVerification(snapshot, {
      ...context,
      schedule: { ...context.schedule, operationsRepaymentScheduleId: '501', scheduleVersion: '2' },
    })).toBe(true);
  });

  it('does not restore a missing or cleared verification snapshot', () => {
    expect(matchesInitialKfsVerification(null, context)).toBe(false);
    expect(matchesInitialKfsVerification({ fingerprint: null }, context)).toBe(false);
  });
});
