import { buildSecuredAgreementPages, SECURED_CONTENT_ENTRIES } from '../templates/securedAgreementContent';
import { renderAgreementDocument } from './agreementPdfShared';

export async function generateSecuredAgreementPdf(resolverResult, options = {}) {
  const fields = resolverResult?.fields || {};
  const account = fields.loanAccountNumber || 'draft';
  return renderAgreementDocument({
    buildPages: buildSecuredAgreementPages,
    resolverResult,
    expectedKind: 'secured',
    lenderIdentity: options.lenderIdentity || resolverResult?.lenderIdentity || null,
    allowDraft: options.allowDraft !== false,
    fileName: options.fileName || `Secured_Loan_Agreement_${account}.pdf`,
    title: 'LOAN AGREEMENT – SECURED LOAN AGAINST IMMOVABLE PROPERTY',
    subtitle: 'Loan Against Property / Home Loan / Housing Loan / Mortgage Loan',
    headerText: 'Lighthouse Financial Services Private Limited – Secured Loan (Against Property) Agreement | Ver 1 – Nov 2026',
    contents: SECURED_CONTENT_ENTRIES,
  });
}

export default generateSecuredAgreementPdf;
