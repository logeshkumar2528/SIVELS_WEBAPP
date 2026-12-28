export { default as buildLoanAgreementPayload } from './services/loanAgreementData';
export { resolveLoanAgreementClassification } from './services/loanAgreementData';
export { LOAN_AGREEMENT_RESOLVER_STATES } from './services/loanAgreementData';
export { default as generateSecuredAgreementPdf } from './generators/securedAgreementPdf';
export { default as generateUnsecuredAgreementPdf } from './generators/unsecuredAgreementPdf';
import generateSecuredAgreementPdf from './generators/securedAgreementPdf';
import generateUnsecuredAgreementPdf from './generators/unsecuredAgreementPdf';

export async function generateLoanAgreementPdf(resolverResult, options = {}) {
  if (resolverResult?.kind === 'secured') return generateSecuredAgreementPdf(resolverResult, options);
  if (resolverResult?.kind === 'unsecured') return generateUnsecuredAgreementPdf(resolverResult, options);
  return {
    pdfBlob: null,
    fileName: null,
    validation: {
      state: 'blocked',
      productionReady: false,
      draft: false,
      canGenerate: false,
      blockers: ['Unsupported or unresolved loan agreement classification.'],
    },
  };
}
