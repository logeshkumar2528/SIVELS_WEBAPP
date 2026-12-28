import { AlertTriangle, ArrowLeft, Save } from 'lucide-react';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApplicationDraftStore, useApplicationEditState } from '../../state/ApplicationDraftContext';
import { MainLayoutMetadataContext } from '../../layouts/MainLayout/MainLayout';
import { ROUTES } from '../../config/routeConfig';
import GuarantorSection from '../KycDocuments/GuarantorSection';
import { resolveApplicantName } from '../applicationWizard/flowUtils';
import Button from '../../components/Button/Button';
import Modal from '../../components/Modal/Modal';
import rmCustomerService from '../../services/rmCustomerService';
import './GuarantorPage.css';

function firstValue(source, ...keys) {
  for (const key of keys) {
    const value = source?.[key];
    if (value !== undefined && value !== null && value !== '') return value;
  }
  return null;
}

export default function GuarantorPage() {
  const { applicationId } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const setMetadata = useContext(MainLayoutMetadataContext);
  const { getApplication } = useApplicationDraftStore();
  const [documentTypeOptions, setDocumentTypeOptions] = useState([]);
  const [mutationBusy, setMutationBusy] = useState(false);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [discardModalOpen, setDiscardModalOpen] = useState(false);
  const guarantorSectionRef = useRef(null);
  const appData = getApplication(applicationId);
  const isViewMode = searchParams.get('mode') === 'view';
  const productDetailsId = Number(
    searchParams.get('applicationProductDetailsId')
      || firstValue(
        appData,
        'applicationProductDetailsId',
        'ApplicationProductDetailsId',
      )
      || firstValue(appData?.sections?.productDetails, 'applicationProductDetailsId', 'ApplicationProductDetailsId')
  ) || 0;
  const editState = useApplicationEditState(applicationId, productDetailsId, 'documents');
  const applicationFieldsReadOnly = isViewMode || (
    editState.applicable && editState.canEditApplication !== true
  );
  const canReplaceDocuments = !isViewMode && (
    !editState.applicable || editState.canReplaceDocuments === true
  );
  const resolvedApplicantName = resolveApplicantName(appData);
  const customerName = resolvedApplicantName && resolvedApplicantName !== 'Applicant'
    ? resolvedApplicantName
    : firstValue(
    appData,
    'customerName',
    'CustomerName',
    'fullName',
    'FullName',
    'applicantName',
    'ApplicantName',
  ) || firstValue(appData?.customer, 'customerName', 'CustomerName', 'fullName', 'FullName') || 'Name unavailable';
  const customerCode = firstValue(
    appData,
    'customerCode',
    'CustomerCode',
    'applicantCode',
    'ApplicantCode',
  ) || firstValue(appData?.customer, 'customerCode', 'CustomerCode')
    || firstValue(appData?.raw?.customer, 'customerCode', 'CustomerCode')
    || 'Code unavailable';

  useEffect(() => {
    let active = true;
    rmCustomerService.getProofCategories()
      .then((rows) => {
        if (active) setDocumentTypeOptions(Array.isArray(rows) ? rows : []);
      })
      .catch(() => {
        if (active) setDocumentTypeOptions([]);
      });
    return () => {
      active = false;
    };
  }, []);
  const returnToKyc = useCallback(() => {
    const path = ROUTES.KYC_DOCUMENTS.replace(':applicationId', encodeURIComponent(applicationId));
    const params = new URLSearchParams();
    if (productDetailsId) params.set('applicationProductDetailsId', String(productDetailsId));
    const returnMode = searchParams.get('returnMode');
    const mode = returnMode === 'view'
      ? 'view'
      : returnMode === 'edit'
      ? ''
      : searchParams.get('mode');
    const flow = searchParams.get('flow');
    if (mode) params.set('mode', mode);
    if (flow) params.set('flow', flow);
    const query = params.toString();
    navigate(`${path}${query ? `?${query}` : ''}`);
  }, [applicationId, navigate, productDetailsId, searchParams]);

  const handleCancel = useCallback(() => {
    if (applicationFieldsReadOnly || !hasUnsavedChanges) {
      returnToKyc();
      return;
    }
    setDiscardModalOpen(true);
  }, [applicationFieldsReadOnly, hasUnsavedChanges, returnToKyc]);

  const handleDiscardChanges = useCallback(() => {
    setDiscardModalOpen(false);
    returnToKyc();
  }, [returnToKyc]);

  const handleSaveAndReturn = useCallback(async () => {
    if (mutationBusy || applicationFieldsReadOnly) return;
    const saved = await guarantorSectionRef.current?.saveAndReturn?.();
    if (saved) returnToKyc();
  }, [applicationFieldsReadOnly, mutationBusy, returnToKyc]);

  useEffect(() => {
    if (!discardModalOpen) return undefined;
    const handleEscape = (event) => {
      if (event.key === 'Escape') setDiscardModalOpen(false);
    };
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [discardModalOpen]);

  useEffect(() => {
    if (applicationFieldsReadOnly || !hasUnsavedChanges) return undefined;
    const handleBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [applicationFieldsReadOnly, hasUnsavedChanges]);

  const headerContent = useMemo(() => (
    <div className="rm-guarantor-main-header-content">
      <button
        type="button"
        className="rm-guarantor-main-header-back"
        onClick={handleCancel}
        aria-label="Back to KYC Documents"
        title="Back to KYC Documents"
      >
        <ArrowLeft size={17} />
      </button>
      <span className="rm-guarantor-main-header-title">Guarantor Details</span>
      <span className="rm-guarantor-main-header-separator" aria-hidden="true" />
      <span className="rm-guarantor-main-header-customer" title={customerName}>{customerName}</span>
      <span className="rm-guarantor-main-header-code">{customerCode}</span>
    </div>
  ), [customerCode, customerName, handleCancel]);

  useEffect(() => {
    if (!setMetadata) return undefined;
    setMetadata((current) => ({ ...current, headerContent }));
    return () => {
      setMetadata((current) => ({ ...current, headerContent: null }));
    };
  }, [headerContent, setMetadata]);

  return (
    <div className="rm-guarantor-page">
      <GuarantorSection
        ref={guarantorSectionRef}
        applicationProductDetailsId={productDetailsId}
        agentCustomerId={appData?.agentCustomerId || appData?.AgentCustomerId || applicationId}
        canEditApplication={!applicationFieldsReadOnly}
        canReplaceDocuments={canReplaceDocuments}
        documentTypeOptions={documentTypeOptions}
        readOnly={isViewMode}
        forceForm={!isViewMode}
        dedicatedPage
        onMutationStateChange={setMutationBusy}
        onDirtyStateChange={setHasUnsavedChanges}
      />

      <div className="rm-guarantor-page-footer">
        <Button type="button" variant="outline" disabled={mutationBusy} onClick={handleCancel}>
          Cancel
        </Button>
        {!isViewMode && (
          <Button type="button" variant="primary" disabled={mutationBusy} icon={<Save size={14} />} onClick={handleSaveAndReturn}>
            Save &amp; Return
          </Button>
        )}
      </div>

      <Modal
        show={discardModalOpen}
        onHide={() => setDiscardModalOpen(false)}
        title="Discard unsaved changes?"
        size="sm"
        className="rm-guarantor-discard-modal"
        footer={(
          <div className="rm-guarantor-discard-actions">
            <Button type="button" variant="outline" onClick={() => setDiscardModalOpen(false)}>
              Continue Editing
            </Button>
            <Button type="button" variant="danger" onClick={handleDiscardChanges}>
              Discard Changes
            </Button>
          </div>
        )}
      >
        <div className="rm-guarantor-discard-content">
          <div className="rm-guarantor-discard-icon" aria-hidden="true">
            <AlertTriangle size={20} />
          </div>
          <p>
            You have unsaved changes to the guarantor details. If you leave this page, your unsaved changes will be lost.
          </p>
        </div>
      </Modal>
    </div>
  );
}
