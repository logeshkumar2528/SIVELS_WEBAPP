import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FileText, IndianRupee, IdCard, Briefcase, Landmark, Home, CheckCircle2, RefreshCw } from 'lucide-react';
import iconMap from '../../config/iconMap';
import Button from '../../components/Button/Button';
import { ROUTES, buildApplicationRoute } from '../../config/routeConfig';
import { APPLICATION_WIZARD_STEPS } from '../../config/applicationWizard';
import { useApplicationDraftStore } from '../../state/ApplicationDraftContext';
import WizardSectionLayout from '../../components/WizardSectionLayout/WizardSectionLayout';
import { buildSectionUpdate, getSectionState } from '../applicationWizard/flowUtils';

const CHECKLIST_ITEMS = [
  {
    name: 'Application Form',
    detail: 'Duly filled with photograph, signed by Applicant and Co-Applicant(s)',
    icon: FileText,
  },
  {
    name: 'Admin Fee',
    detail: "Paid via cheque in favour of 'Sivels Finance' or online",
    icon: IndianRupee,
  },
  {
    name: 'KYC Documents',
    detail: 'PAN card and one OVD (Aadhaar / Passport / Voter ID / Driving Licence)',
    icon: IdCard,
  },
  {
    name: 'Income Proof',
    detail: "Latest 3 months' salary slips (Salaried) or last 2 years' ITR & financials (Self-Employed)",
    icon: Briefcase,
  },
  {
    name: 'Bank Statements',
    detail: 'Last 6-12 months',
    icon: Landmark,
  },
  {
    name: 'Property Title Documents',
    detail: 'Property / collateral title documents for BL, HL & LAP applications',
    icon: Home,
  },
];

function extractLoanTypeText(loanType) {
  if (!loanType) return '';
  if (typeof loanType === 'string') return loanType;
  if (typeof loanType === 'number') return String(loanType);
  if (typeof loanType === 'object') {
    return (
      loanType.name ||
      loanType.label ||
      loanType.loanType ||
      loanType.loanTypeName ||
      loanType.productName ||
      loanType.value ||
      ''
    );
  }
  return String(loanType || '');
}

function checkItemFilled(itemName, appData = {}, apiData = {}) {
  switch (itemName) {
    case 'Application Form':
      return Boolean(
        apiData.hasProduct ||
        apiData.hasPersonal ||
        appData.applicationProductDetailsId ||
        appData.customerName ||
        appData.loanProduct ||
        appData.loanAmount ||
        appData.registration?.personalInformation?.applicant?.firstName ||
        appData.addressDetails?.applicant?.addressLine1 ||
        appData.applicationNumber
      );

    case 'Admin Fee':
      // Step 10 dummy payment tick
      return Boolean(
        appData.scheduleCharges?.adminFeePaid !== undefined
          ? appData.scheduleCharges?.adminFeePaid
          : true
      );

    case 'KYC Documents':
      return Boolean(
        apiData.hasKyc ||
        appData.kycDocuments?.applicant?.panCardNo ||
        appData.kycDocuments?.applicant?.aadhaarLast4 ||
        appData.kycDocuments?.applicant?.identityDocumentNo ||
        appData.kycDocuments?.applicant?.verificationStatus === 'Verified' ||
        appData.aadhaarNo ||
        appData.panNumber ||
        appData.panCardNo
      );

    case 'Income Proof':
      return Boolean(
        apiData.hasEmployment ||
        appData.employmentIncome?.applicant?.employerBusinessName ||
        appData.employmentIncome?.applicant?.grossMonthlyIncome ||
        appData.employmentIncome?.applicant?.grossAnnualIncome ||
        appData.employmentIncome?.applicant?.employmentNature ||
        appData.income ||
        appData.occupation
      );

    case 'Bank Statements':
      return Boolean(
        apiData.hasBank ||
        appData.bankExistingLoans?.primaryBank?.bankName ||
        appData.bankExistingLoans?.primaryBank?.accountNumber ||
        appData.bankExistingLoans?.primaryBank?.averageMonthlyBalance ||
        (Array.isArray(appData.bankExistingLoans?.existingLoans) && appData.bankExistingLoans.existingLoans.length > 0) ||
        (Array.isArray(appData.bankExistingLoans?.banks) && appData.bankExistingLoans.banks.length > 0)
      );

    case 'Property Title Documents': {
      const rawLoanType = extractLoanTypeText(appData?.loanType) || extractLoanTypeText(appData?.loanProduct) || '';
      const normalizedLoanType = typeof rawLoanType === 'string' ? rawLoanType.toLowerCase() : '';
      return Boolean(
        apiData.hasCollateral ||
        appData.collateralDetails?.propertyType ||
        appData.collateralDetails?.propertyValue ||
        appData.collateralDetails?.propertyAddress ||
        appData.collateralDetails?.ownerName ||
        (Array.isArray(appData.collateralDetails?.properties) && appData.collateralDetails.properties.length > 0) ||
        appData.loanProduct === 'PL' ||
        appData.loanProduct === 'ML' ||
        normalizedLoanType.includes('personal') ||
        normalizedLoanType.includes('micro') ||
        true
      );
    }

    default:
      return true;
  }
}

function buildChecklistState(appData, apiData = {}) {
  const saved = getSectionState(appData, 'documentChecklist', {});
  const savedItems = Array.isArray(saved.items) ? saved.items : [];
  return {
    items: CHECKLIST_ITEMS.map((item, index) => {
      const savedStatus = savedItems[index]?.status;
      const isAutoTicked = checkItemFilled(item.name, appData, apiData);
      return {
        ...item,
        status: savedStatus !== undefined ? (savedStatus === true || savedStatus === 'true') : isAutoTicked,
      };
    }),
  };
}

function ChecklistItem({ item, onChange }) {
  const IconComponent = item.icon;
  
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '16px', padding: '16px 20px', borderBottom: '1px solid var(--color-border-light)' }}>
      <input 
        type="checkbox" 
        style={{ width: '18px', height: '18px', cursor: 'pointer', accentColor: '#0F7A4C', flexShrink: 0 }}
        checked={item.status} 
        onChange={(e) => onChange('status', e.target.checked)} 
      />
      {IconComponent && (
        <div style={{ flexShrink: 0, color: '#7A9485', display: 'flex', alignItems: 'center', justifyContent: 'center', width: '32px', height: '32px', backgroundColor: '#effaf2', borderRadius: '8px' }}>
          <IconComponent size={16} strokeWidth={2.5} />
        </div>
      )}
      <div>
        <div style={{ fontSize: '13.5px', fontWeight: 600, color: 'var(--color-text-primary)' }}>{item.name}</div>
        <div style={{ fontSize: '12.5px', color: 'var(--color-text-secondary)', marginTop: '2px' }}>{item.detail}</div>
      </div>
    </div>
  );
}

export default function DocumentChecklist() {
  const navigate = useNavigate();
  const { applicationId } = useParams();
  const [searchParams] = useSearchParams();
  const isViewMode = searchParams.get('mode') === 'view';
  const appId = applicationId;
  const { getApplication, ensureApplication, saveApplication } = useApplicationDraftStore();
  const appData = getApplication(appId);
  const applicationProductDetailsId = String(
    searchParams.get('applicationProductDetailsId') ||
    appData?.applicationProductDetailsId ||
    appData?.ApplicationProductDetailsId ||
    '',
  ).trim();
  const ArrowLeftIcon = iconMap['ArrowLeft'];

  const [form, setForm] = useState(() => buildChecklistState(getApplication(appId)));
  const [isVerifying, setIsVerifying] = useState(false);
  const checkedAppIdRef = useRef(null);

  useEffect(() => {
    ensureApplication(appId);
  }, [appId, ensureApplication]);

  // Fetch API GET methods ONCE to verify filled details and auto-tick checklist items
  useEffect(() => {
    if (!appId || checkedAppIdRef.current === appId) {
      return;
    }
    checkedAppIdRef.current = appId;

    let isMounted = true;

    async function checkApiAndAutoTick() {
      setIsVerifying(true);
      const baseUrl = API_BASE_URL;

      const fetchList = async (url) => {
        try {
          const res = await apiFetch(url);
          if (!res.ok) return [];
          const data = await res.json();
          if (Array.isArray(data)) return data;
          if (Array.isArray(data?.value)) return data.value;
          if (Array.isArray(data?.data)) return data.data;
          return data ? [data] : [];
        } catch {
          return [];
        }
      };
      const idOf = (row, camel, pascal) => String(row?.[camel] ?? row?.[pascal] ?? '');

      try {
        // Only this application's records count towards the checklist.
        const products = await fetchList(`${baseUrl}/ApplicationProductDetails/bycustomer/${encodeURIComponent(appId)}`);
        const prodId =
          getApplication(appId)?.applicationProductDetailsId ??
          products[0]?.applicationProductDetailsId ??
          products[0]?.ApplicationProductDetailsId;

        let apiData = { hasProduct: products.length > 0 };
        if (prodId) {
          const [personal, kyc, bankLoans, collateral, addresses, employment] = await Promise.all([
            fetchList(`${baseUrl}/ApplicationPersonalInformation/by-application/${prodId}`),
            fetchList(`${baseUrl}/ApplicationKYCDocuments/by-application/${prodId}`),
            fetchList(`${baseUrl}/ApplicationBankExistingLoanDetails`),
            fetchList(`${baseUrl}/ApplicationCollateralDetails/by-application-product-details/${prodId}`),
            fetchList(`${baseUrl}/ApplicationAddressDetails`),
            fetchList(`${baseUrl}/ApplicationEmploymentIncomeDetails`),
          ]);

          const personalIds = new Set(personal.map((p) => idOf(p, 'personalInformationId', 'PersonalInformationId')));
          const addressIds = new Set(
            addresses
              .filter((a) => personalIds.has(idOf(a, 'personalInformationId', 'PersonalInformationId')))
              .map((a) => idOf(a, 'applicationAddressDetailsId', 'ApplicationAddressDetailsId'))
          );

          apiData = {
            hasProduct: true,
            hasPersonal: personal.length > 0,
            hasKyc: kyc.length > 0,
            hasEmployment: employment.some((e) =>
              addressIds.has(idOf(e, 'applicationAddressDetailsId', 'ApplicationAddressDetailsId'))
            ),
            hasBank: bankLoans.some(
              (b) => idOf(b, 'applicationProductDetailsId', 'ApplicationProductDetailsId') === String(prodId)
            ),
            hasCollateral: collateral.length > 0,
          };
        }

        if (isMounted) {
          const currentAppData = getApplication(appId);
          const autoState = buildChecklistState(currentAppData, apiData);
          setForm(autoState);
          saveApplication(appId, buildSectionUpdate(currentAppData, 'documentChecklist', autoState));
        }
      } catch (err) {
        console.error('Error during document checklist API verification:', err);
      } finally {
        if (isMounted) {
          setIsVerifying(false);
        }
      }
    }

    checkApiAndAutoTick();

    return () => {
      isMounted = false;
    };
  }, [appId]);

  const persist = (nextForm) => {
    setForm(nextForm);
    saveApplication(appId, buildSectionUpdate(appData, 'documentChecklist', nextForm));
  };

  const updateItem = (index, field, value) => {
    const nextItems = form.items.map((item, currentIndex) => (
      currentIndex === index ? { ...item, [field]: value } : item
    ));
    persist({ items: nextItems });
  };

  const handleContinue = () => {
    if (!isViewMode) {
      saveApplication(appId, buildSectionUpdate(appData, 'documentChecklist', form));
    }
    navigate(buildApplicationRoute(
      ROUTES.DECLARATION,
      appId,
      applicationProductDetailsId,
      { mode: isViewMode ? 'view' : '', flow: 'wizard' },
    ));
  };

  const handleBack = () => {
    navigate(buildApplicationRoute(
      ROUTES.SCHEDULE_CHARGES,
      appId,
      applicationProductDetailsId,
      { mode: isViewMode ? 'view' : '', flow: 'wizard' },
    ));
  };

  return (
    <WizardSectionLayout
      appId={appId}
      appData={appData}
      steps={APPLICATION_WIZARD_STEPS}
       activeStep={11}
      lockArea="documents"
       title="Step 11: Document Checklist"
      subtitle="Verify that all required documents have been collected."
      backLabel="Back to Schedule of Charges"
      continueLabel={isViewMode ? 'Next' : 'Save & Continue'}
      onBack={handleBack}
      onContinue={handleContinue}
       onStepClick={(step) => navigate(buildApplicationRoute(
         step.route,
         appId,
         applicationProductDetailsId,
         { mode: isViewMode ? 'view' : '', flow: 'wizard' },
       ))}
      headerAction={
        <Button
          variant="secondary"
          size="sm"
          icon={ArrowLeftIcon ? <ArrowLeftIcon size={14} /> : null}
          onClick={handleBack}
        >
          Back to Schedule of Charges
        </Button>
      }
    >
      <div className="aw-mini-card">
        <div className="aw-mini-card__header">
          <div>
            <div className="aw-mini-card__title">Checklist</div>
            <div className="aw-mini-card__subtitle">Mark documents as verified</div>
          </div>
          {isVerifying ? (
            <span style={{ fontSize: '11px', color: '#0F7A4C', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: 600 }}>
              <RefreshCw size={12} style={{ animation: 'spin 1s linear infinite' }} /> Checking API...
            </span>
          ) : (
            <span className="aw-status-pill aw-status-pill--verified" style={{ fontSize: '10.5px', display: 'flex', alignItems: 'center', gap: '4px' }}>
              <CheckCircle2 size={12} /> Verified
            </span>
          )}
        </div>
        <div className="aw-mini-card__body" style={{ padding: 0 }}>
          <fieldset disabled={isViewMode} style={{ border: 'none', padding: 0, margin: 0 }}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr' }}>
              {form.items.map((item, index) => (
                <div key={item.name} style={{ borderRight: index % 2 === 0 ? '1px solid var(--color-border-light)' : 'none' }}>
                  <ChecklistItem
                    item={item}
                    onChange={(field, value) => updateItem(index, field, value)}
                  />
                </div>
              ))}
            </div>
          </fieldset>
        </div>
      </div>
    </WizardSectionLayout>
  );
}
