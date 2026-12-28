import { renderAgreementTemplate } from './agreementPdfShared';
import securedTemplateUrl from '../templates/secured-agreement.pdf?url';
import { SECURED_FIELD_MAPPING, SECURED_TEMPLATE_PAGE_COUNT } from '../mappings/securedFieldMapping';

export async function generateSecuredAgreementPdf(resolverResult, options = {}) {
  const fields = resolverResult?.fields || {};
  const account = fields.loanAccountNumber || 'draft';
  return renderAgreementTemplate({
    templateUrl: securedTemplateUrl,
    expectedPageCount: SECURED_TEMPLATE_PAGE_COUNT,
    mappings: SECURED_FIELD_MAPPING,
    resolverResult,
    expectedKind: 'secured',
    lenderIdentity: options.lenderIdentity,
    allowDraft: options.allowDraft !== false,
    fileName: options.fileName || `Secured_Loan_Agreement_${account}.pdf`,
  });
}

export default generateSecuredAgreementPdf;
