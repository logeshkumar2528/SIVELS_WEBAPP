import { buildSecuredAgreementPages, SECURED_CONTENT_ENTRIES } from '../templates/securedAgreementContent';
import { renderAgreementDocument, SECURED_LAYOUT_PROFILE } from './agreementPdfShared';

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
    headerText: 'Lighthouse Financial Services Private Limited – Secured Loan (Against Property) Agreement | Ver 2 – Nov 2026',
    contents: SECURED_CONTENT_ENTRIES,
    layoutProfile: SECURED_LAYOUT_PROFILE,
  });
}

export default generateSecuredAgreementPdf;
