import { ArrowLeft, Save } from 'lucide-react';
import { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useApplicationDraftStore, useApplicationEditState } from '../../state/ApplicationDraftContext';
import { MainLayoutMetadataContext } from '../../layouts/MainLayout/MainLayout';
import { ROUTES } from '../../config/routeConfig';
import GuarantorSection from '../KycDocuments/GuarantorSection';
import { resolveApplicantName } from '../applicationWizard/flowUtils';
import Button from '../../components/Button/Button';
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
    const query = productDetailsId
      ? `?applicationProductDetailsId=${encodeURIComponent(productDetailsId)}`
      : '';
    navigate(`${path}${query}`);
  }, [applicationId, navigate, productDetailsId]);

  const handleCancel = useCallback(() => {
    if (!isViewMode && !window.confirm('Discard unsaved Guarantor changes?')) return;
    returnToKyc();
  }, [isViewMode, returnToKyc]);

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
        applicationProductDetailsId={productDetailsId}
        agentCustomerId={appData?.agentCustomerId || appData?.AgentCustomerId || applicationId}
        canEditApplication={!applicationFieldsReadOnly}
        canReplaceDocuments={canReplaceDocuments}
        documentTypeOptions={documentTypeOptions}
        readOnly={isViewMode}
        forceForm={!isViewMode}
        dedicatedPage
        onMutationStateChange={setMutationBusy}
      />

      <div className="rm-guarantor-page-footer">
        <Button type="button" variant="outline" disabled={mutationBusy} onClick={handleCancel}>
          Cancel
        </Button>
        {!isViewMode && (
          <Button type="button" variant="primary" disabled={mutationBusy} icon={<Save size={14} />} onClick={returnToKyc}>
            Save &amp; Return
          </Button>
        )}
      </div>
    </div>
  );
}
