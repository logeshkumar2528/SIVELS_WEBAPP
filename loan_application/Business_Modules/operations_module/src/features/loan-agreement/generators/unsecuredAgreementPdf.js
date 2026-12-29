import { buildUnsecuredAgreementPages, UNSECURED_CONTENT_ENTRIES } from '../templates/unsecuredAgreementContent';
import { renderAgreementDocument } from './agreementPdfShared';

export async function generateUnsecuredAgreementPdf(resolverResult, options = {}) {
  const fields = resolverResult?.fields || {};
  const account = fields.loanAccountNumber || 'draft';
  return renderAgreementDocument({
    buildPages: buildUnsecuredAgreementPages,
    resolverResult,
    expectedKind: 'unsecured',
    lenderIdentity: options.lenderIdentity || resolverResult?.lenderIdentity || null,
    allowDraft: options.allowDraft !== false,
    fileName: options.fileName || `Unsecured_Loan_Agreement_${account}.pdf`,
    title: 'LOAN AGREEMENT – UNSECURED LOAN',
    subtitle: 'Personal Loan / Micro Loan – No Property Offered as Security',
    headerText: 'Lighthouse Financial Services Private Limited – Unsecured Loan (Personal / Micro) Agreement | Ver 1 – Nov 2026',
    contents: UNSECURED_CONTENT_ENTRIES,
  });
}

export default generateUnsecuredAgreementPdf;
