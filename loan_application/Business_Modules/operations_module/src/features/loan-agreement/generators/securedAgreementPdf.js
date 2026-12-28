import { buildSecuredAgreementPages, SECURED_CONTENT_ENTRIES } from '../templates/securedAgreementContent';
import { renderAgreementDocument } from './agreementPdfShared';

export async function generateSecuredAgreementPdf(resolverResult, options = {}) {
  const fields = resolverResult?.fields || {};
  const account = fields.loanAccountNumber || 'draft';
  return renderAgreementDocument({
    buildPages: buildSecuredAgreementPages,
    resolverResult,
    expectedKind: 'secured',
    lenderIdentity: options.lenderIdentity,
    allowDraft: options.allowDraft !== false,
    fileName: options.fileName || `Secured_Loan_Agreement_${account}.pdf`,
    title: 'Secured Loan Against Immovable Property',
    subtitle: 'Loan Against Property / Home Loan / Housing Loan / Mortgage Loan',
    contents: SECURED_CONTENT_ENTRIES,
  });
}

export default generateSecuredAgreementPdf;
