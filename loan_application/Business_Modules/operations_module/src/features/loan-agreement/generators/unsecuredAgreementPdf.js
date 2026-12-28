import { renderAgreementTemplate } from './agreementPdfShared';
import unsecuredTemplateUrl from '../templates/unsecured-agreement.pdf?url';
import { UNSECURED_FIELD_MAPPING, UNSECURED_TEMPLATE_PAGE_COUNT } from '../mappings/unsecuredFieldMapping';

export async function generateUnsecuredAgreementPdf(resolverResult, options = {}) {
  const fields = resolverResult?.fields || {};
  const account = fields.loanAccountNumber || 'draft';
  return renderAgreementTemplate({
    templateUrl: unsecuredTemplateUrl,
    expectedPageCount: UNSECURED_TEMPLATE_PAGE_COUNT,
    mappings: UNSECURED_FIELD_MAPPING,
    resolverResult,
    expectedKind: 'unsecured',
    lenderIdentity: options.lenderIdentity,
    allowDraft: options.allowDraft !== false,
    fileName: options.fileName || `Unsecured_Loan_Agreement_${account}.pdf`,
  });
}

export default generateUnsecuredAgreementPdf;
