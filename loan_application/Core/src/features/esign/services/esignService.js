import axiosInstance from '../../../api/axiosInstance';
import approvalDocumentService, { unwrapResponse } from '../../approval-documents/services/approvalDocumentService';

export const ESIGN_DOCUMENT_TYPES = {
  APPLICATION_PDF: 'APPLICATION_PDF',
  SANCTION_LETTER: 'SANCTION_LETTER',
};

export const SIGNED_DOCUMENT_TYPES = {
  APPLICATION_PDF: 'SIGNED_APPLICATION_PDF',
  SANCTION_LETTER: 'SIGNED_SANCTION_LETTER',
};

export const ESIGN_MODE_EMSIGNER = 3;

export function triggerBlobDownload(blob, fileName) {
  if (!blob) return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName || 'Signed_Document.pdf';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const esignService = {
  /**
   * POST /api/esign/initiate
   */
  initiateEsign: async ({
    agentCustomerId,
    applicationProductDetailsId,
    documentType = ESIGN_DOCUMENT_TYPES.APPLICATION_PDF,
    modeOfSignature = ESIGN_MODE_EMSIGNER,
    sendSms = false,
    signers = [],
  }) => {
    const payload = {
      agentCustomerId: Number(agentCustomerId),
      applicationProductDetailsId: Number(applicationProductDetailsId),
      documentType,
      modeOfSignature,
      sendSms: Boolean(sendSms),
      signers: Array.isArray(signers) ? signers : [],
    };
    const response = await axiosInstance.post('/esign/initiate', payload);
    return unwrapResponse(response);
  },

  /**
   * GET /api/esign/{agentCustomerId}/status
   */
  getEsignStatus: async (agentCustomerId, params) => {
    const response = await axiosInstance.get(
      `/esign/${encodeURIComponent(agentCustomerId)}/status`,
      params ? { params } : undefined
    );
    return unwrapResponse(response);
  },

  /**
   * POST /api/esign/{loanEsignRequestId}/resend-sms
   */
  resendEsignSms: async (loanEsignRequestId) => {
    const response = await axiosInstance.post(
      `/esign/${encodeURIComponent(loanEsignRequestId)}/resend-sms`
    );
    return unwrapResponse(response);
  },

  /**
   * POST /api/esign/{agentCustomerId}/download -> PDF blob
   */
  downloadSignedPdf: async (agentCustomerId) => {
    const response = await axiosInstance.post(
      `/esign/${encodeURIComponent(agentCustomerId)}/download`,
      null,
      { responseType: 'blob' }
    );
    return response.data;
  },

  /**
   * POST /api/esign/{agentCustomerId}/cancel?applicationProductDetailsId={id}
   */
  cancelEsign: async (agentCustomerId, applicationProductDetailsId) => {
    const response = await axiosInstance.post(
      `/esign/${encodeURIComponent(agentCustomerId)}/cancel`,
      null,
      {
        params: applicationProductDetailsId
          ? { applicationProductDetailsId: Number(applicationProductDetailsId) }
          : undefined,
      }
    );
    return unwrapResponse(response);
  },

  /**
   * Fetch previously saved SIGNED_APPLICATION_PDF / SIGNED_SANCTION_LETTER
   */
  downloadSavedSignedDocument: async (
    applicationProductDetailsId,
    documentType = ESIGN_DOCUMENT_TYPES.APPLICATION_PDF
  ) => {
    const signedType = SIGNED_DOCUMENT_TYPES[documentType] || 'SIGNED_APPLICATION_PDF';
    const doc = await approvalDocumentService.getApplicationDocument(
      applicationProductDetailsId,
      signedType
    );
    const documentId =
      doc?.documentId ??
      doc?.DocumentId ??
      doc?.applicationDocumentId ??
      doc?.ApplicationDocumentId;
    if (!documentId) return null;
    const response = await axiosInstance.get(
      `/ApplicationDocuments/${encodeURIComponent(documentId)}/download`,
      { responseType: 'blob' }
    );
    return response.data;
  },
};

export default esignService;
