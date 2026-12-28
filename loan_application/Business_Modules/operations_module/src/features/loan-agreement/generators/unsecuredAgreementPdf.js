import { buildUnsecuredAgreementPages, UNSECURED_CONTENT_ENTRIES } from '../templates/unsecuredAgreementContent';
import { renderAgreementDocument } from './agreementPdfShared';

export async function generateUnsecuredAgreementPdf(resolverResult, options = {}) {
  const fields = resolverResult?.fields || {};
  const account = fields.loanAccountNumber || 'draft';
  return renderAgreementDocument({
    buildPages: buildUnsecuredAgreementPages,
    resolverResult,
    expectedKind: 'unsecured',
    lenderIdentity: options.lenderIdentity,
    allowDraft: options.allowDraft !== false,
    fileName: options.fileName || `Unsecured_Loan_Agreement_${account}.pdf`,
    title: 'Unsecured Loan',
    subtitle: 'Personal Loan / Micro Loan – No Property Offered as Security',
    contents: UNSECURED_CONTENT_ENTRIES,
  });
}

export default generateUnsecuredAgreementPdf;
