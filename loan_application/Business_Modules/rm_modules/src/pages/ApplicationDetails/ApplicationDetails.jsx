import { apiFetch } from '../../../../../Core/src/api/apiFetch';
import { API_BASE_URL } from '../../../../../Core/src/api/apiConfig';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Briefcase,
  Calendar,
  FileText,
  GitBranch,
  IndianRupee,
  Landmark,
  MapPin,
  Percent,
  RefreshCw,
  Target,
  TrendingUp,
  User,
  UserCheck,
  Users,
} from 'lucide-react';
import Button from '../../components/Button/Button';
import Select from '../../components/Select/Select';
import StatusBadge from '../../components/StatusBadge/StatusBadge';
import ErrorPopup from '../../components/ErrorPopup/ErrorPopup';
import { ROUTES } from '../../config/routeConfig';
import { APPLICATION_WIZARD_STEPS, getWizardActiveStepByPath } from '../../config/applicationWizard';
import {
  invalidateInitialProductEditState,
  isInitialProductCreationAllowed,
  revalidateApplicationEditState,
  revalidateInitialProductEditState,
  useApplicationDraftStore,
  useApplicationEditState,
  useInitialProductEditState,
} from '../../state/ApplicationDraftContext';
import { useApplicationWizard } from '../../state/ApplicationWizardContext';
import { usePermissions } from '../../../../../Core/src/auth/permissions';
import { APPLICATION_LOCKED_CODE } from '../../../../../Core/src/auth/authEvents';
import { formatDateTimeSeconds as formatDateTime } from '../../utils/dateHelper';
import { buildValidationPopup, parseApiErrorBody } from '../../utils/formatUserFacingError';
import { buildApplicationDisplayId, resolveApplicantName } from '../applicationWizard/flowUtils';
import { resolveApplicationOwnership } from '../../utils/ownershipHelper';
import { extractWorkflowStatus } from '../../../../../Core/src/utils/applicationWorkflowStatus';
import ApplicationTopSummary from '../../components/ApplicationTopSummary/ApplicationTopSummary';
import ApplicationLockBanner from '../../components/ApplicationLockBanner/ApplicationLockBanner';
import { formatIndianAmount, getRawAmount, parseAmountToNumber } from '../../../../../Core/src/utils/amountHelper';
import './ApplicationDetails.css';

function isEmptyValue(value) {
  return value === '' || value === null || value === undefined;
}

function formatRupeeValue(value) {
  if (value === '' || value === null || value === undefined) {
    return '';
  }

  const digits = String(value).replace(/[^\d]/g, '');
  if (!digits) {
    return String(value);
  }

  return formatIndianAmount(digits);
}

function getCustomerInitials(name = '') {
  return String(name)
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');
}

function isFieldAgentChannel(option) {
  const raw = option?.raw || {};
  const code = String(
    raw.sourcingChannelCode || raw.SourcingChannelCode || ''
  ).trim().toLowerCase().replace(/[\s_-]/g, '');
  const name = String(option?.label || '').trim().toLowerCase();
  const normalizedName = name.replace(/[\s_-]/g, '');

  return code === 'fa' || code === 'fieldagent' ||
    name.includes('field agent') || normalizedName.includes('fieldagent');
}

function validateApplication(record = {}, requiresVariation = false, isRmSourced = false, selectedLoanTypeId = '', loanProductOptions = []) {
  const errors = {};

  if (!isRmSourced && (record.sourcingChannel === '' || record.sourcingChannel === null || record.sourcingChannel === undefined)) {
    errors.sourcingChannel = 'Sourcing channel is required';
  }

  if (!selectedLoanTypeId || String(selectedLoanTypeId).trim() === '') {
    errors.loanType = 'Loan type is required';
  }

  if (!record.loanProduct || String(record.loanProduct).trim() === '') {
    errors.loanProduct = 'Loan product is required';
  } else if (selectedLoanTypeId && loanProductOptions.length > 0) {
    const selectedProd = loanProductOptions.find(
      (p) => String(p.value) === String(record.loanProduct) || Number(p.value) === Number(record.loanProduct)
    );
    const prodTypeId = selectedProd?.raw?.loanTypeId ?? selectedProd?.raw?.LoanTypeId;
    if (!selectedProd || String(prodTypeId) !== String(selectedLoanTypeId)) {
      errors.loanProduct = 'Selected Loan Product is not valid for the chosen Loan Type';
    }
  }

  if (!record.loanTransactionType || String(record.loanTransactionType).trim() === '') {
    errors.loanTransactionType = 'Loan transaction type is required';
  }

  if (!record.purposeOfLoan || String(record.purposeOfLoan).trim() === '') {
    errors.purposeOfLoan = 'Purpose of loan is required';
  }

  const parsedAmount = parseAmountToNumber(record.loanAmount);
  if (record.loanAmount === '' || record.loanAmount === null || record.loanAmount === undefined || isNaN(parsedAmount) || parsedAmount <= 0) {
    errors.loanAmount = 'Loan amount must be greater than 0';
  }

  if (record.loanTenureMonths === '' || record.loanTenureMonths === null || record.loanTenureMonths === undefined || Number(record.loanTenureMonths) <= 0) {
    errors.loanTenureMonths = 'Loan tenure is required';
  }

  if (!record.interestType || String(record.interestType).trim() === '') {
    errors.interestType = 'Rate of interest is required';
  }

  if (record.roi === '' || record.roi === null || record.roi === undefined) {
    errors.roi = 'ROI (%) is required';
  }

  if (record.coApplicantsCount !== '' && record.coApplicantsCount !== null && record.coApplicantsCount !== undefined && Number(record.coApplicantsCount) < 0) {
    errors.coApplicantsCount = 'Number of co-applicants cannot be negative';
  }

  if (record.distanceFromBranchKm === '' || record.distanceFromBranchKm === null || record.distanceFromBranchKm === undefined || Number(record.distanceFromBranchKm) < 0) {
    errors.distanceFromBranchKm = 'Distance from branch is required';
  }

  if (requiresVariation && (!record.loanVariation || String(record.loanVariation).trim() === '')) {
    errors.loanVariation = 'HL / LAP variation is required';
  }

  return errors;
}

export default function ApplicationDetails() {
  const { applicationId: routeAppId } = useParams();
  const wizard = useApplicationWizard();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const isViewMode = searchParams.get('mode') === 'view';
  const appId = routeAppId || location.state?.applicationId || '';

  const {
    draft,
    getApplication,
    ensureApplication,
    saveApplication,
    loadApplicationFromBackend,
    hydratedFromBackend,
  } = useApplicationDraftStore();

  const appData = getApplication(appId);
  const requestedProductDetailsId = searchParams.get('applicationProductDetailsId') || '';
  const resolvedProductDetailsId = requestedProductDetailsId
    || appData?.applicationProductDetailsId
    || appData?.ApplicationProductDetailsId
    || '';
  const { can } = usePermissions();
  const [productHydrationSettled, setProductHydrationSettled] = useState(false);
  const [hydrationNonce, setHydrationNonce] = useState(0);
  const [confirmedNoProduct, setConfirmedNoProduct] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const saveInFlightRef = useRef(false);
  const initialProductCreatedRef = useRef(false);
  const isPersistedCustomer = /^\d+$/.test(String(appId)) && Number(appId) > 0;
  // A persisted customer may use the customer-level permission only after this page's own
  // hydration has confirmed that no application product exists and the identity is unambiguous.
  const preProductMode = Boolean(
    isPersistedCustomer
    && !resolvedProductDetailsId
    && productHydrationSettled
    && confirmedNoProduct
    && appData?.productIdentityAmbiguous !== true
  );
  const serverEditState = useApplicationEditState(appId, resolvedProductDetailsId);
  const initialProductEditState = useInitialProductEditState(appId, preProductMode);
  const withReason = (state, message, overrides = {}) => ({ ...state, reason: message, applicationReason: message, ...overrides });
  let applicationEditState;
  if (!serverEditState.applicable || resolvedProductDetailsId) {
    applicationEditState = serverEditState;
  } else if (!productHydrationSettled) {
    applicationEditState = withReason(serverEditState, 'Application details are still loading. Please wait.', { loading: true, error: null });
  } else if (appData?.productIdentityAmbiguous === true) {
    const message = 'This customer has more than one application product, so the product for this application cannot be determined. Open the application from the applications list after its product has been identified.';
    applicationEditState = withReason(serverEditState, message, { loading: false, error: message });
  } else if (preProductMode) {
    if (initialProductEditState.loading) {
      applicationEditState = withReason(initialProductEditState, 'Edit permissions are still being verified. Please wait.');
    } else if (initialProductEditState.error) {
      applicationEditState = initialProductEditState;
    } else if (!can('APPLICATIONS.EDIT')) {
      applicationEditState = withReason(initialProductEditState, 'You do not have permission to create application details.', { canEdit: false, canEditApplication: false });
    } else if (initialProductEditState.canEditApplication !== true) {
      applicationEditState = withReason(
        initialProductEditState,
        initialProductEditState.applicationReason || 'Application editing has not been enabled for this customer. Start RM verification from the applications list before entering application details.'
      );
    } else {
      applicationEditState = initialProductEditState;
    }
  } else {
    const message = 'The application product for this customer could not be confirmed, so editing stays disabled. Retry to reload the application.';
    applicationEditState = withReason(serverEditState, message, {
      loading: false,
      error: message,
      retry: () => setHydrationNonce((value) => value + 1),
    });
  }

  const [errors, setErrors] = useState({});
  const [isLoadingApplication, setIsLoadingApplication] = useState(false);
  const [errorPopup, setErrorPopup] = useState(null);
  const [displayRecord, setDisplayRecord] = useState(null);
  const [sourcingChannels, setSourcingChannels] = useState([]);
  const [sourcingChannel, setSourcingChannel] = useState('');
  const [selectedAgentId, setSelectedAgentId] = useState('');
  const [agentOptions, setAgentOptions] = useState([]);
  const [agentBranch, setAgentBranch] = useState('');
  const [agentInfo, setAgentInfo] = useState({ name: '', code: '' });
  const [sourcingInfo, setSourcingInfo] = useState({
    isRmSourced: false,
    channel: '',
    name: '',
    code: '',
    agentId: null,
    rmId: null,
    rmCustomerId: null,
  });

  const [loanProducts, setLoanProducts] = useState([]);
  const [loanVariations, setLoanVariations] = useState([]);
  const [rateOfInterests, setRateOfInterests] = useState([]);
  const [loanTenures, setLoanTenures] = useState([]);

  const [loanTypeOptions, setLoanTypeOptions] = useState([]);
  const [selectedLoanTypeId, setSelectedLoanTypeId] = useState(appData.selectedLoanTypeId || '');
  const [coApplicantsDraftValue, setCoApplicantsDraftValue] = useState(null);
  const [sourcingChannelOptions, setSourcingChannelOptions] = useState([]);
  const [loanProductOptions, setLoanProductOptions] = useState([]);
  const [loanTransactionTypeOptions, setLoanTransactionTypeOptions] = useState([]);
  const [interestTypeOptions, setInterestTypeOptions] = useState([]);
  const [loanPurposeOptions, setLoanPurposeOptions] = useState([]);
  const [loanVariationMaster, setLoanVariationMaster] = useState([]);
  const [rateOfInterestMaster, setRateOfInterestMaster] = useState([]);
  const [loanTenureOptions, setLoanTenureOptions] = useState([]);
  const [isLoadingTenures, setIsLoadingTenures] = useState(false);
  const [isLoadingMasters, setIsLoadingMasters] = useState(false);

  useEffect(() => {
    ensureApplication(appId);
  }, [appId, ensureApplication]);

  useEffect(() => {
    let active = true;

    async function loadApplicationFromApi() {
      const baseUrl = API_BASE_URL;
      setIsLoadingApplication(true);
      setProductHydrationSettled(false);
      setConfirmedNoProduct(false);
      const hydrationStartedAt = Date.now();

      try {
        const fullApp = await loadApplicationFromBackend(appId, true, requestedProductDetailsId || null);
        const record = fullApp || {};
        // A cached draft returned after a failed hydration never confirms that no product exists.
        if (active) {
          setConfirmedNoProduct(Boolean(
            !requestedProductDetailsId
            && fullApp?._hydratedAt >= hydrationStartedAt
            && fullApp.productAbsenceConfirmed === true
            && !fullApp.applicationProductDetailsId
            && !initialProductCreatedRef.current
          ));
        }

        if (active && record) {
          setDisplayRecord(record);
          setAgentBranch('');

          const customer = record.raw?.customer || record.customer || record;
          const createdByRole = String(
            customer.createdByRole ??
            customer.CreatedByRole ??
            record.createdByRole ??
            record.CreatedByRole ??
            ''
          ).trim().toUpperCase();

          const isAgentOwned = createdByRole === 'AGENT';
          const isRmOwned = createdByRole === 'RM';

          const ownership = resolveApplicationOwnership(record);
          let agentId = isAgentOwned
            ? (customer.agentId ?? customer.AgentId ?? record.agentId ?? record.AgentId ?? customer.createdByUserId ?? null)
            : (isRmOwned ? null : ownership.agentId);
          if (agentId) agentId = Number(agentId);

          let rmId = isRmOwned
            ? (customer.rmId ?? customer.RmId ?? customer.RMId ?? record.rmId ?? record.RMId ?? null)
            : (isAgentOwned ? null : ownership.rmId);
          if (rmId) rmId = Number(rmId);

          let rmCustomerId = isRmOwned
            ? (customer.rmCustomerId ?? customer.RmCustomerId ?? customer.RMCustomerId ?? record.rmCustomerId ?? record.RmCustomerId ?? record.RMCustomerId ?? null)
            : null;
          if (rmCustomerId) rmCustomerId = Number(rmCustomerId);

          if (ownership.isAgentCreated && agentId) {
            // 1. Agent-sourced application
            try {
              const agentResponse = await apiFetch(`${baseUrl}/AgentMaster/${agentId}`);
              if (agentResponse.ok) {
                const agentData = await agentResponse.json();
                const agentRecord = Array.isArray(agentData)
                  ? agentData[0]
                  : (agentData?.value ? agentData.value[0] : agentData);
                const branch = agentRecord?.branch || agentRecord?.Branch || '';
                const name = agentRecord?.fullName || agentRecord?.FullName || agentRecord?.agentName || agentRecord?.AgentName || agentRecord?.name || agentRecord?.Name || record.agentName || record.AgentName || '';
                const code = agentRecord?.agentCode || agentRecord?.AgentCode || agentRecord?.agentId || agentRecord?.AgentId || record.agentCode || record.AgentCode || agentId;
                if (active) {
                  setAgentBranch(branch);
                  setAgentInfo({ name, code: String(code || '') });
                  setSourcingInfo({
                    isRmSourced: false,
                    channel: 'Agent',
                    name,
                    code: String(code || ''),
                    agentId,
                    rmId: null,
                    rmCustomerId: null,
                  });
                  saveApplication(appId, {
                    branch,
                    agentName: name,
                    agentCode: String(code || ''),
                    sourcingChannelDisplay: 'Agent',
                    isAgentSourced: true,
                    isRmSourced: false,
                    agentId,
                  });
                }
              } else if (active) {
                const name = record.agentName || record.AgentName || ownership.agentName || '';
                const code = record.agentCode || record.AgentCode || agentId;
                setAgentInfo({ name, code: String(code || '') });
                setSourcingInfo({
                  isRmSourced: false,
                  channel: 'Agent',
                  name,
                  code: String(code || ''),
                  agentId,
                  rmId: null,
                  rmCustomerId: null,
                });
                saveApplication(appId, {
                  agentName: name,
                  agentCode: String(code || ''),
                  sourcingChannelDisplay: 'Agent',
                  isAgentSourced: true,
                  isRmSourced: false,
                  agentId,
                });
              }
            } catch (agentError) {
              console.error('Failed to load agent details from AgentMaster:', agentError);
              if (active) {
                const name = record.agentName || record.AgentName || ownership.agentName || '';
                const code = record.agentCode || record.AgentCode || agentId;
                setAgentInfo({ name, code: String(code || '') });
                setSourcingInfo({
                  isRmSourced: false,
                  channel: 'Agent',
                  name,
                  code: String(code || ''),
                  agentId,
                  rmId: null,
                  rmCustomerId: null,
                });
              }
            }
          } else if (ownership.isDirectRm && rmId) {
            // 2. Direct RM-sourced application
            try {
              const rmResponse = await apiFetch(`${baseUrl}/RMMaster/${rmId}`);
              if (rmResponse.ok) {
                const rmData = await rmResponse.json();
                const rmRecord = Array.isArray(rmData)
                  ? rmData[0]
                  : (rmData?.value ? rmData.value[0] : rmData);
                const branch = rmRecord?.branch || rmRecord?.Branch || '';
                const name = rmRecord?.fullName || rmRecord?.FullName || rmRecord?.rmName || rmRecord?.RMName || '';
                const code = rmRecord?.rmCode || rmRecord?.RMCode || rmRecord?.rmId || rmId;
                if (active) {
                  setAgentBranch(branch);
                  setAgentInfo({ name, code: String(code || '') });
                  setSourcingInfo({
                    isRmSourced: true,
                    channel: 'Direct RM',
                    name,
                    code: String(code || ''),
                    agentId: null,
                    rmId,
                    rmCustomerId,
                  });
                  saveApplication(appId, {
                    branch,
                    agentName: name,
                    agentCode: String(code || ''),
                    sourcingChannelDisplay: 'Direct RM',
                    isAgentSourced: false,
                    isRmSourced: true,
                    agentId: null,
                    rmId,
                    rmCustomerId,
                  });
                }
              }
            } catch (rmError) {
              console.error('Failed to load RM details from RMMaster:', rmError);
            }
          }
        }
      } catch (error) {
        console.error('Failed to load application in ApplicationDetails:', error);
        if (active) {
          setErrorPopup({ title: 'Application Load Error', message: 'Unable to load live application data. Please try again.' });
        }
      } finally {
        if (active) {
          setIsLoadingApplication(false);
          setProductHydrationSettled(true);
        }
      }
    }

    loadApplicationFromApi();

    return () => {
      active = false;
    };
  }, [appId, requestedProductDetailsId, hydrationNonce]);

  // Customers created by a field agent must always use the Field Agent
  // sourcing channel. Resolve the ID from the master table instead of
  // hard-coding a database identity.
  useEffect(() => {
    if (isLoadingApplication || !displayRecord) {
      return;
    }

    const ownership = resolveApplicationOwnership(displayRecord || appData);
    if (ownership.isDirectRm) {
      return;
    }

    const agentId = displayRecord?.agentId || displayRecord?.AgentId || appData.agentId;
    if (!agentId || sourcingChannelOptions.length === 0) {
      return;
    }

    const fieldAgentChannel = sourcingChannelOptions.find(isFieldAgentChannel);
    if (!fieldAgentChannel) {
      console.warn('Field Agent sourcing channel was not found in the master data.');
      return;
    }

    if (String(appData.sourcingChannel) !== String(fieldAgentChannel.value)) {
      saveApplication(appId, {
        sourcingChannel: fieldAgentChannel.value,
        sourcingChannelDisplay: fieldAgentChannel.label,
        isAgentSourced: true,
      });
    }
  }, [appId, appData.agentId, appData.rmId, appData.createdBy, appData.sourcingChannel, displayRecord, isLoadingApplication, saveApplication, sourcingChannelOptions, sourcingInfo.isRmSourced]);

  useEffect(() => {
    async function fetchMasterData(endpoint, idField, nameField, setOptionsState) {
      try {
        const baseUrl = API_BASE_URL;
        const response = await apiFetch(`${baseUrl}/${endpoint}`);
        if (response.ok) {
          const data = await response.json();
          const options = data.map(item => ({
            value: item[idField],
            label: item[nameField],
            raw: item
          }));
          setOptionsState(options);
        }
      } catch (error) {
        console.error(`Error fetching ${endpoint}:`, error);
      }
    }

    async function loadAllMasters() {
      setIsLoadingMasters(true);
      await Promise.allSettled([
        fetchMasterData('LoanTypeMaster', 'loanTypeId', 'typeName', setLoanTypeOptions),
        fetchMasterData('SourcingChannelMaster', 'sourcingChannelId', 'sourcingChannelName', setSourcingChannelOptions),
        fetchMasterData('LoanProductMaster', 'loanProductId', 'productName', setLoanProductOptions),
        fetchMasterData('LoanTransactionTypeMaster', 'loanTransactionTypeId', 'transactionTypeName', setLoanTransactionTypeOptions),
        fetchMasterData('InterestTypeMaster', 'interestTypeId', 'interestTypeName', setInterestTypeOptions),
        fetchMasterData('LoanPurposeMaster', 'loanPurposeId', 'purposeName', setLoanPurposeOptions),
        fetchMasterData('LoanProductVariationMaster', 'loanProductVariationId', 'variationName', setLoanVariationMaster),
        fetchMasterData('RateOfInterestMaster', 'rateOfInterestId', 'interestCode', setRateOfInterestMaster),
      ]);
      setIsLoadingMasters(false);
    }
    
    loadAllMasters();
  }, []);

  // Auto-resolve Loan Product from Loan Purpose Master relation
  useEffect(() => {
    if (loanPurposeOptions.length === 0 || !appData.purposeOfLoan) {
      return;
    }

    const matchedPurpose = loanPurposeOptions.find(
      (option) => String(option.value) === String(appData.purposeOfLoan) || Number(option.value) === Number(appData.purposeOfLoan)
    );

    const relatedLoanProductId =
      matchedPurpose?.raw?.loanProductId ??
      matchedPurpose?.raw?.LoanProductId;

    if (
      relatedLoanProductId &&
      !appData.loanProduct
    ) {
      saveApplication(appId, {
        loanProduct: Number(relatedLoanProductId) || relatedLoanProductId
      });
    }
  }, [appId, appData.purposeOfLoan, appData.loanProduct, loanPurposeOptions, saveApplication]);

  // Track active application ID to handle route changes across applications without remount
  const currentAppIdRef = useRef(appId);

  useEffect(() => {
    if (currentAppIdRef.current !== appId) {
      currentAppIdRef.current = appId;
      setDisplayRecord(null);
      setSelectedLoanTypeId(appData.selectedLoanTypeId || '');
      setCoApplicantsDraftValue(null);
    }
  }, [appId, appData.selectedLoanTypeId]);

  // Auto-derive Loan Type from preloaded or saved loanProduct
  useEffect(() => {
    if (loanProductOptions.length === 0) {
      return;
    }

    // Ensure displayRecord matches current appId to prevent old application leakage
    const recordAppId = displayRecord?.id || displayRecord?.applicationId || displayRecord?.agentCustomerId;
    const isRecordForCurrentApp = !displayRecord || !recordAppId || String(recordAppId) === String(appId);

    // Only fallback to displayRecord if appData.loanProduct has not yet been initialized (undefined/null),
    // NEVER when appData.loanProduct has been explicitly cleared to '' by user or type change.
    const isDraftInitialized = appData.loanProduct !== undefined && appData.loanProduct !== null;
    const currentProductId = isDraftInitialized
      ? appData.loanProduct
      : (isRecordForCurrentApp ? (displayRecord?.loanProductId || displayRecord?.customer?.loanProductId || '') : '');

    if (!currentProductId) {
      return;
    }

    const matchedProduct = loanProductOptions.find(
      (p) => String(p.value) === String(currentProductId) || Number(p.value) === Number(currentProductId)
    );

    const derivedTypeId = matchedProduct?.raw?.loanTypeId ?? matchedProduct?.raw?.LoanTypeId;

    if (derivedTypeId) {
      const derivedStr = String(derivedTypeId);
      if (selectedLoanTypeId !== derivedStr) {
        setSelectedLoanTypeId(derivedStr);
      }
    }
  }, [appId, appData.loanProduct, displayRecord, loanProductOptions, selectedLoanTypeId]);

  const effectiveLoanTypeOptions = useMemo(() => {
    const activeTypes = loanTypeOptions.filter((opt) => opt.raw?.isActive !== false);

    if (selectedLoanTypeId) {
      const isAlreadyIncluded = activeTypes.some(
        (opt) => String(opt.value) === String(selectedLoanTypeId)
      );
      if (!isAlreadyIncluded) {
        const fullMatch = loanTypeOptions.find(
          (opt) => String(opt.value) === String(selectedLoanTypeId)
        );
        if (fullMatch) {
          activeTypes.unshift({
            ...fullMatch,
            label: `${fullMatch.label}${fullMatch.raw?.isActive === false ? ' (Inactive)' : ''}`
          });
        }
      }
    }

    return activeTypes;
  }, [loanTypeOptions, selectedLoanTypeId]);

  const effectiveLoanProductOptions = useMemo(() => {
    if (!selectedLoanTypeId) {
      return [];
    }

    const filtered = loanProductOptions.filter((opt) => {
      const raw = opt.raw;
      if (!raw || raw.isActive === false) return false;
      const typeId = raw.loanTypeId ?? raw.LoanTypeId;
      return String(typeId) === String(selectedLoanTypeId);
    });

    if (appData.loanProduct !== '' && appData.loanProduct !== null && appData.loanProduct !== undefined) {
      const hasMatch = filtered.some(
        (p) => String(p.value) === String(appData.loanProduct) || Number(p.value) === Number(appData.loanProduct)
      );

      if (!hasMatch) {
        const fullMatch = loanProductOptions.find(
          (p) => String(p.value) === String(appData.loanProduct) || Number(p.value) === Number(appData.loanProduct)
        );

        if (fullMatch) {
          const matchTypeId = fullMatch.raw?.loanTypeId ?? fullMatch.raw?.LoanTypeId;
          if (String(matchTypeId) === String(selectedLoanTypeId)) {
            filtered.unshift({
              ...fullMatch,
              label: `${fullMatch.label}${fullMatch.raw?.isActive === false ? ' (Inactive)' : ''}`
            });
          }
        } else if (displayRecord?.loanProductName || displayRecord?.productName || displayRecord?.loanProductDisplay) {
          // Preserve historical unverified product for view mode without fabricating loanTypeId mapping
          filtered.unshift({
            value: Number(appData.loanProduct) || appData.loanProduct,
            label: `${displayRecord.loanProductName || displayRecord.productName || displayRecord.loanProductDisplay} (Unverified)`,
            raw: {
              loanProductId: appData.loanProduct,
              isUnverified: true,
              loanTypeId: displayRecord?.loanTypeId || displayRecord?.customer?.loanTypeId || null,
            }
          });
        }
      }
    }

    return filtered;
  }, [loanProductOptions, selectedLoanTypeId, appData.loanProduct, displayRecord]);

  const effectiveLoanTransactionTypeOptions = useMemo(() => {
    const options = [...loanTransactionTypeOptions];
    if (appData.loanTransactionType !== '' && appData.loanTransactionType !== null && appData.loanTransactionType !== undefined) {
      const match = options.find((o) => String(o.value) === String(appData.loanTransactionType) || Number(o.value) === Number(appData.loanTransactionType));
      if (!match) {
        options.unshift({
          value: Number(appData.loanTransactionType) || appData.loanTransactionType,
          label: displayRecord?.loanTransactionTypeName || displayRecord?.transactionTypeName || String(appData.loanTransactionType),
          raw: { loanTransactionTypeId: appData.loanTransactionType }
        });
      }
    }
    return options;
  }, [loanTransactionTypeOptions, appData.loanTransactionType, displayRecord]);

  const effectiveInterestTypeOptions = useMemo(() => {
    const options = [...interestTypeOptions];
    if (appData.interestType !== '' && appData.interestType !== null && appData.interestType !== undefined) {
      const match = options.find((o) => String(o.value) === String(appData.interestType) || Number(o.value) === Number(appData.interestType));
      if (!match) {
        options.unshift({
          value: Number(appData.interestType) || appData.interestType,
          label: displayRecord?.interestTypeName || String(appData.interestType),
          raw: { interestTypeId: appData.interestType }
        });
      }
    }
    return options;
  }, [interestTypeOptions, appData.interestType, displayRecord]);

  const filteredLoanPurposeOptions = useMemo(() => {
    if (!appData.loanProduct) {
      return [];
    }

    const filtered = loanPurposeOptions.filter((option) => {
      const raw = option.raw;

      if (!raw || raw.isActive === false) {
        return false;
      }

      const relatedProductId =
        raw.loanProductId ??
        raw.LoanProductId;

      return String(relatedProductId) === String(appData.loanProduct) || Number(relatedProductId) === Number(appData.loanProduct);
    });

    if (appData.purposeOfLoan !== '' && appData.purposeOfLoan !== null && appData.purposeOfLoan !== undefined) {
      const hasMatch = filtered.some((opt) => String(opt.value) === String(appData.purposeOfLoan) || Number(opt.value) === Number(appData.purposeOfLoan));
      if (!hasMatch) {
        const fullMatch = loanPurposeOptions.find((opt) => String(opt.value) === String(appData.purposeOfLoan) || Number(opt.value) === Number(appData.purposeOfLoan));
        if (fullMatch) {
          filtered.unshift(fullMatch);
        } else if (displayRecord?.purposeOfLoanName || displayRecord?.loanPurposeName || displayRecord?.loanPurpose) {
          filtered.unshift({
            value: Number(appData.purposeOfLoan) || appData.purposeOfLoan,
            label: displayRecord.purposeOfLoanName || displayRecord.loanPurposeName || displayRecord.loanPurpose,
            raw: { loanPurposeId: appData.purposeOfLoan }
          });
        }
      }
    }

    return filtered;
  }, [loanPurposeOptions, appData.loanProduct, appData.purposeOfLoan, displayRecord]);

  const selectedProduct = effectiveLoanProductOptions.find(p => p.value === appData.loanProduct || (appData.loanProduct !== '' && appData.loanProduct !== null && appData.loanProduct !== undefined && (String(p.value) === String(appData.loanProduct) || Number(p.value) === Number(appData.loanProduct))));
  const requiresVariation = selectedProduct?.raw?.productCode === 'HL' || selectedProduct?.raw?.productCode === 'LAP';
  const variationOptions = useMemo(() => {
    const filtered = loanVariationMaster.filter(opt =>
      !opt.raw?.loanProductId ||
      String(opt.raw?.loanProductId) === String(appData.loanProduct) ||
      Number(opt.raw?.loanProductId) === Number(appData.loanProduct)
    );

    if (appData.loanVariation !== '' && appData.loanVariation !== null && appData.loanVariation !== undefined) {
      const match = filtered.find(o => String(o.value) === String(appData.loanVariation) || Number(o.value) === Number(appData.loanVariation));
      if (!match) {
        const fullMatch = loanVariationMaster.find(o => String(o.value) === String(appData.loanVariation) || Number(o.value) === Number(appData.loanVariation));
        if (fullMatch) {
          filtered.unshift(fullMatch);
        } else if (displayRecord?.variationName || displayRecord?.loanVariationName) {
          filtered.unshift({
            value: Number(appData.loanVariation) || appData.loanVariation,
            label: displayRecord.variationName || displayRecord.loanVariationName,
            raw: { loanProductVariationId: appData.loanVariation }
          });
        }
      }
    }
    return filtered;
  }, [loanVariationMaster, appData.loanProduct, appData.loanVariation, displayRecord]);

  const roiOptions = useMemo(() => {
    if (!appData.loanProduct) return [];
    const options = rateOfInterestMaster
      .filter((opt) => {
        const raw = opt.raw;
        if (!raw || raw.isActive === false) return false;
        return String(raw.loanProductId) === String(appData.loanProduct) || Number(raw.loanProductId) === Number(appData.loanProduct);
      })
      .map((opt) => {
        const rateNum = Number(opt.raw.interestRate);
        return {
          value: rateNum,
          label: opt.raw.interestCode ? `${opt.raw.interestCode} (${rateNum.toFixed(2)}%)` : `${rateNum.toFixed(2)}%`,
          raw: opt.raw,
        };
      });

    if (
      appData.roi !== null &&
      appData.roi !== undefined &&
      appData.roi !== ''
    ) {
      const savedRoiNum = Number(appData.roi);
      if (!isNaN(savedRoiNum)) {
        const exists = options.some((o) => Number(o.value) === savedRoiNum);
        if (!exists) {
          options.unshift({
            value: savedRoiNum,
            label: `${savedRoiNum.toFixed(2)}%`,
            raw: { interestRate: savedRoiNum },
          });
        }
      }
    }

    return options;
  }, [rateOfInterestMaster, appData.loanProduct, appData.roi]);

  const effectiveLoanTenureOptions = useMemo(() => {
    const options = [...loanTenureOptions];
    const savedTenure = appData.loanTenureMonths;
    if (savedTenure !== '' && savedTenure !== null && savedTenure !== undefined) {
      const numSaved = Number(savedTenure);
      if (!isNaN(numSaved) && numSaved > 0) {
        const exists = options.some((opt) => Number(opt.value) === numSaved || String(opt.value) === String(savedTenure));
        if (!exists) {
          options.unshift({
            value: numSaved,
            label: `${numSaved} Months`,
            raw: { tenureValue: numSaved, tenureUnit: 'Months' },
          });
        }
      }
    }
    return options;
  }, [loanTenureOptions, appData.loanTenureMonths]);

  useEffect(() => {
    const productId = appData.loanProduct;
    if (!productId) {
      setLoanTenureOptions([]);
      setIsLoadingTenures(false);
      return;
    }

    let isMounted = true;
    async function fetchTenuresForProduct() {
      setIsLoadingTenures(true);
      try {
        const baseUrl = API_BASE_URL;
        const response = await apiFetch(`${baseUrl}/masters/LoanProductTenureMaster/product/${encodeURIComponent(productId)}`);
        if (response.ok) {
          const data = await response.json();
          const records = Array.isArray(data) ? data : (data?.data || data?.value || data?.result || (data ? [data] : []));
          const activeTenures = records.filter(item => item.isActive !== false);
          const options = activeTenures.map(item => {
            const val = Number(item.tenureValue !== undefined && item.tenureValue !== null ? item.tenureValue : item.TenureValue);
            const unit = item.tenureUnit || item.TenureUnit || 'Months';
            return {
              value: val,
              label: `${val} ${unit}`,
              raw: item
            };
          });
          if (isMounted) {
            setLoanTenureOptions(options);
          }
        } else {
          if (isMounted) setLoanTenureOptions([]);
        }
      } catch (err) {
        console.error('Failed to fetch loan product tenures:', err);
        if (isMounted) setLoanTenureOptions([]);
      } finally {
        if (isMounted) setIsLoadingTenures(false);
      }
    }

    fetchTenuresForProduct();
    return () => { isMounted = false; };
  }, [appData.loanProduct]);

  const staticActiveStep = useMemo(() => getWizardActiveStepByPath(location.pathname, APPLICATION_WIZARD_STEPS), [location.pathname]);
  const activeStep = wizard.isApplicationWizard ? wizard.activeStep : staticActiveStep;
  const kycWizardStep = wizard.getStep('kyc-documents')
    || APPLICATION_WIZARD_STEPS.find((step) => step.id === 'kyc-documents');
  const applicationDetailsWizardStep = wizard.getStep('application-details')
    || APPLICATION_WIZARD_STEPS.find((step) => step.id === 'application-details');

  const handleLoanTypeChange = (newLoanTypeId) => {
    const finalTypeId = newLoanTypeId !== null && newLoanTypeId !== undefined ? String(newLoanTypeId) : '';
    setSelectedLoanTypeId(finalTypeId);
    saveApplication(appId, { selectedLoanTypeId: finalTypeId });

    setErrors((prev) => {
      const next = { ...prev };
      delete next.loanType;
      return next;
    });

    // Check compatibility of existing loanProduct
    const currentProdId = appData.loanProduct;
    if (currentProdId !== '' && currentProdId !== null && currentProdId !== undefined) {
      const currentProduct = loanProductOptions.find(
        (p) => String(p.value) === String(currentProdId) || Number(p.value) === Number(currentProdId)
      );
      const productLoanTypeId = currentProduct?.raw?.loanTypeId ?? currentProduct?.raw?.LoanTypeId;

      if (!finalTypeId || !currentProduct || String(productLoanTypeId) !== finalTypeId) {
        updateField('loanProduct', '');
      }
    }
  };

  const updateField = (field, rawValue) => {
    let nextValue = rawValue;
    if (field === 'loanAmount') {
      nextValue = formatIndianAmount(rawValue);
    } else if (['loanTenureMonths', 'coApplicantsCount', 'roi'].includes(field)) {
      nextValue = rawValue === '' ? '' : Number(rawValue);
    } else if (field === 'distanceFromBranchKm') {
      nextValue = rawValue === '' ? '' : (String(rawValue).endsWith('.') ? rawValue : (isNaN(Number(rawValue)) ? rawValue : Number(rawValue)));
    }

    const updates = { [field]: nextValue };

    if (field === 'purposeOfLoan') {
      const matched = loanPurposeOptions.find((option) => String(option.value) === String(rawValue) || Number(option.value) === Number(rawValue));
      const relatedLoanProductId = matched?.raw?.loanProductId ?? matched?.raw?.LoanProductId;
      if (relatedLoanProductId && String(relatedLoanProductId) !== String(appData.loanProduct) && Number(relatedLoanProductId) !== Number(appData.loanProduct)) {
        updates.loanProduct = Number(relatedLoanProductId) || relatedLoanProductId;
        const selectedProd = loanProductOptions.find((p) => String(p.value) === String(relatedLoanProductId) || Number(p.value) === Number(relatedLoanProductId));
        const isVariationRequired = selectedProd?.raw?.productCode === 'HL' || selectedProd?.raw?.productCode === 'LAP';
        if (!isVariationRequired) {
          updates.loanVariation = '';
        }
        updates.roi = '';
        updates.loanTenureMonths = '';
      }
    }

    if (field === 'loanProduct') {
      const isActualChange = String(rawValue) !== String(appData.loanProduct) && Number(rawValue) !== Number(appData.loanProduct);
      if (isActualChange) {
        const selected = loanProductOptions.find((product) => String(product.value) === String(rawValue) || Number(product.value) === Number(rawValue));
        const isVariationRequired = selected?.raw?.productCode === 'HL' || selected?.raw?.productCode === 'LAP';
        if (!isVariationRequired) {
          updates.loanVariation = '';
        }
        updates.roi = '';
        updates.loanTenureMonths = '';

        if (appData.purposeOfLoan) {
          const currentPurpose = loanPurposeOptions.find(
            (option) =>
              String(option.value) === String(appData.purposeOfLoan) ||
              Number(option.value) === Number(appData.purposeOfLoan)
          );
          const currentPurposeProductId =
            currentPurpose?.raw?.loanProductId ??
            currentPurpose?.raw?.LoanProductId;

          if (!rawValue || (String(currentPurposeProductId) !== String(rawValue) && Number(currentPurposeProductId) !== Number(rawValue))) {
            updates.purposeOfLoan = '';
          }
        }
      }
    }

    saveApplication(appId, updates);
    setErrors((current) => {
      const nextErrors = { ...current };
      delete nextErrors[field];
      if (field === 'loanProduct' || (field === 'purposeOfLoan' && updates.loanProduct)) {
        delete nextErrors.loanProduct;
        delete nextErrors.loanVariation;
        delete nextErrors.roi;
        delete nextErrors.loanTenureMonths;
      }
      return nextErrors;
    });
  };

  const handleProceed = async () => {
    if (isViewMode) {
          navigate(wizard.buildStepPath(kycWizardStep, { productId: resolvedProductDetailsId, mode: 'view' }), {
        state: location.state,
      });
      return;
    }
    if (saveInFlightRef.current) return;
    saveInFlightRef.current = true;
    setIsSaving(true);
    try {
      await saveApplicationDetails();
    } finally {
      saveInFlightRef.current = false;
      setIsSaving(false);
    }
  };

  const saveApplicationDetails = async () => {
    if (applicationEditState.applicable && (
      applicationEditState.loading
      || applicationEditState.error
      || applicationEditState.canEditApplication !== true
    )) {
      setErrorPopup({
        title: 'Application editing is not available',
        message: applicationEditState.applicationReason || applicationEditState.reason || applicationEditState.error || 'Edit permissions could not be confirmed for this application.',
        variant: 'error',
      });
      return;
    }

    const isRmSourced = Boolean(sourcingInfo.isRmSourced || displayRecord?.isRmSourced || appData.isRmSourced);
    const validationErrors = validateApplication(appData, requiresVariation, isRmSourced, selectedLoanTypeId, loanProductOptions);
    setErrors(validationErrors);

    if (Object.keys(validationErrors).length > 0) {
      setErrorPopup(buildValidationPopup(
        validationErrors,
        'The application cannot continue until the highlighted fields are corrected.'
      ));
      return;
    }

    // An update targets exactly the product whose edit-state was verified; creation is allowed
    // only through the confirmed customer-level pre-product permission.
    const targetProductId = String(resolvedProductDetailsId || '').trim();
    const isUpdate = Boolean(targetProductId);
    const isInitialProductCreation = !isUpdate && applicationEditState.applicable !== false;
    if (isUpdate && applicationEditState.applicable && (
      applicationEditState.initialProductOnly
      || Number(applicationEditState.applicationProductDetailsId) !== Number(targetProductId)
    )) {
      setErrorPopup({
        title: 'Application editing is not available',
        message: 'Edit permissions could not be confirmed for this application product.',
        variant: 'error',
      });
      return;
    }
    if (isInitialProductCreation && (!preProductMode || initialProductCreatedRef.current)) {
      setErrorPopup({
        title: 'Application editing is not available',
        message: initialProductCreatedRef.current
          ? 'The application product has already been created. Reopen the application from the applications list to continue.'
          : 'The application product for this customer could not be confirmed, so it cannot be created here.',
        variant: 'error',
      });
      return;
    }

    try {
      const baseUrl = API_BASE_URL;
      const url = isUpdate 
        ? `${baseUrl}/ApplicationProductDetails/${targetProductId}` 
        : `${baseUrl}/ApplicationProductDetails`;
      
      const customerRecord = displayRecord?.raw?.customer || displayRecord?.customer || displayRecord || {};
      const createdByRole = String(
        customerRecord.createdByRole ??
        customerRecord.CreatedByRole ??
        displayRecord?.createdByRole ??
        displayRecord?.CreatedByRole ??
        ''
      ).trim().toUpperCase();

      const isAgentOwned = createdByRole === 'AGENT';
      const isRmOwned = createdByRole === 'RM';
      const ownership = resolveApplicationOwnership(displayRecord || appData);

      // 1. Validate required master selections
      if (!selectedLoanTypeId) {
        setErrors((current) => ({ ...current, loanType: 'Loan type is required' }));
        setErrorPopup({
          title: 'Validation Error',
          message: 'Please select a valid Loan Type.',
          variant: 'warning',
        });
        return;
      }

      const loanProductId = Number(appData.loanProduct);
      if (!loanProductId || loanProductId <= 0) {
        setErrors((current) => ({ ...current, loanProduct: 'Loan product is required' }));
        setErrorPopup({
          title: 'Validation Error',
          message: 'Please select a valid Loan Product.',
          variant: 'warning',
        });
        return;
      }

      const selectedProdRecord = loanProductOptions.find(
        (p) => String(p.value) === String(loanProductId) || Number(p.value) === loanProductId
      );
      const prodTypeId = selectedProdRecord?.raw?.loanTypeId ?? selectedProdRecord?.raw?.LoanTypeId;
      if (!selectedProdRecord || String(prodTypeId) !== String(selectedLoanTypeId)) {
        setErrors((current) => ({ ...current, loanProduct: 'Selected Loan Product is not valid for the chosen Loan Type' }));
        setErrorPopup({
          title: 'Validation Error',
          message: 'Selected Loan Product is not valid for the chosen Loan Type.',
          variant: 'warning',
        });
        return;
      }

      const loanProductVariationId = appData.loanVariation ? Number(appData.loanVariation) : null;
      if (requiresVariation && (!loanProductVariationId || loanProductVariationId <= 0)) {
        setErrors((current) => ({ ...current, loanVariation: 'HL / LAP variation is required' }));
        setErrorPopup({
          title: 'Validation Error',
          message: 'Please select a valid Loan Product Variation.',
          variant: 'warning',
        });
        return;
      }

      const loanTransactionTypeId = Number(appData.loanTransactionType);
      if (!loanTransactionTypeId || loanTransactionTypeId <= 0) {
        setErrors((current) => ({ ...current, loanTransactionType: 'Loan transaction type is required' }));
        setErrorPopup({
          title: 'Validation Error',
          message: 'Please select a valid Loan Transaction Type.',
          variant: 'warning',
        });
        return;
      }

      const loanPurposeId = Number(appData.purposeOfLoan);
      if (!loanPurposeId || loanPurposeId <= 0) {
        setErrors((current) => ({ ...current, purposeOfLoan: 'Purpose of loan is required' }));
        setErrorPopup({
          title: 'Validation Error',
          message: 'Please select a valid Purpose of Loan.',
          variant: 'warning',
        });
        return;
      }

      const interestTypeId = Number(appData.interestType);
      if (!interestTypeId || interestTypeId <= 0) {
        setErrors((current) => ({ ...current, interestType: 'Rate of interest is required' }));
        setErrorPopup({
          title: 'Validation Error',
          message: 'Please select a valid Interest Type.',
          variant: 'warning',
        });
        return;
      }

      // 2. Resolve SourcingChannelId dynamically from selection / master options
      let candidateChannelId = null;
      if (appData.sourcingChannel !== '' && appData.sourcingChannel !== null && appData.sourcingChannel !== undefined && Number(appData.sourcingChannel) > 0) {
        candidateChannelId = Number(appData.sourcingChannel);
      } else if (displayRecord?.sourcingChannelId || displayRecord?.SourcingChannelId) {
        candidateChannelId = Number(displayRecord.sourcingChannelId || displayRecord.SourcingChannelId);
      } else if (sourcingInfo.sourcingChannelId) {
        candidateChannelId = Number(sourcingInfo.sourcingChannelId);
      }

      let resolvedSourcingChannelId = null;
      if (candidateChannelId && (sourcingChannelOptions.length === 0 || sourcingChannelOptions.some(opt => Number(opt.value) === candidateChannelId))) {
        resolvedSourcingChannelId = candidateChannelId;
      } else if (!candidateChannelId && sourcingChannelOptions.length > 0) {
        if (isRmOwned || (!isAgentOwned && ownership.isDirectRm)) {
          const directOpt = sourcingChannelOptions.find(opt => /rm|direct/i.test(opt.label || opt.raw?.sourcingChannelCode || opt.raw?.sourcingChannelName));
          if (directOpt) {
            resolvedSourcingChannelId = Number(directOpt.value);
          } else if (sourcingChannelOptions[0]?.value) {
            resolvedSourcingChannelId = Number(sourcingChannelOptions[0].value);
          }
        } else {
          const agentOpt = sourcingChannelOptions.find(isFieldAgentChannel);
          if (agentOpt) {
            resolvedSourcingChannelId = Number(agentOpt.value);
          }
        }
      }

      if (!resolvedSourcingChannelId || resolvedSourcingChannelId <= 0) {
        setErrors((current) => ({ ...current, sourcingChannel: 'Sourcing channel is required' }));
        setErrorPopup({
          title: 'Validation Error',
          message: 'Unable to resolve Sourcing Channel from master data. Please select a valid sourcing channel.',
          variant: 'warning',
        });
        return;
      }

      let payload;
      if (isRmOwned || (!isAgentOwned && ownership.isDirectRm)) {
        // RM-OWNED APPLICATION CONTRACT (Common Customer Model):
        // - AgentCustomerId: <real AgentAddCustomer.agentCustomerId>
        // - AgentId: null
        // - RmId: <real RMId from customer ownership>
        // - RmCustomerId: null
        const rawRmId =
          customerRecord.rmId ??
          customerRecord.RmId ??
          customerRecord.RMId ??
          displayRecord?.rmId ??
          displayRecord?.RmId ??
          displayRecord?.RMId ??
          null;
        const rmId = (rawRmId !== null && rawRmId !== undefined && rawRmId !== '') ? Number(rawRmId) : null;

        if (!rmId || rmId <= 0) {
          setErrorPopup({
            title: 'RM Identity Error',
            message: 'Unable to resolve authoritative RMId from customer record for this RM-owned application.',
            variant: 'error',
          });
          return;
        }

        // Resolve realCustomerAgentCustomerId ONLY from the actual loaded AgentAddCustomer record
        const rawAgentCustomerId =
          customerRecord.agentCustomerId ??
          customerRecord.AgentCustomerId ??
          displayRecord?.agentCustomerId ??
          displayRecord?.AgentCustomerId ??
          null;
        const agentCustomerId = (rawAgentCustomerId !== null && rawAgentCustomerId !== undefined && rawAgentCustomerId !== '')
          ? Number(rawAgentCustomerId)
          : (Number(appId) > 0 ? Number(appId) : null);

        if (!agentCustomerId || agentCustomerId <= 0) {
          setErrorPopup({
            title: 'Missing AgentCustomerId',
            message: 'Authoritative customer record does not contain "agentCustomerId" required for RM-owned applications.',
            variant: 'error',
          });
          return;
        }

        const createdByUserId =
          customerRecord.createdByUserId ??
          customerRecord.CreatedByUserId ??
          customerRecord.createdBy ??
          customerRecord.CreatedBy ??
          displayRecord?.createdByUserId ??
          displayRecord?.createdBy ??
          rmId;

        payload = {
          AgentCustomerId: agentCustomerId,
          AgentId: null,
          RmId: rmId,
          RmCustomerId: null,
          SourcingChannelId: resolvedSourcingChannelId,
          LoanProductId: loanProductId,
          LoanProductVariationId: loanProductVariationId,
          LoanTransactionTypeId: loanTransactionTypeId,
          LoanPurposeId: loanPurposeId,
          LoanAmount: parseAmountToNumber(appData.loanAmount),
          LoanTenure: Number(appData.loanTenureMonths),
          InterestTypeId: interestTypeId,
          ROI: appData.roi !== null && appData.roi !== '' ? Number(appData.roi) : null,
          DistanceFromBranch: appData.distanceFromBranchKm !== null && appData.distanceFromBranchKm !== '' ? Number(appData.distanceFromBranchKm) : null,
          NoOfCoApplicants: appData.coApplicantsCount !== null && appData.coApplicantsCount !== '' ? Number(appData.coApplicantsCount) : 0,
          CreatedBy: Number(createdByUserId || rmId)
        };

        if (isUpdate) {
          payload.ApplicationProductDetailsId = Number(targetProductId);
        }
      } else if (isAgentOwned || (!isRmOwned && ownership.isAgentCreated)) {
        // AGENT-OWNED APPLICATION CONTRACT:
        // - resolve agentCustomerId only from customer.agentCustomerId / AgentCustomerId / authoritative customer PK field confirmed by API
        // - resolve agentId only from customer.agentId / AgentId / createdByUserId if backend record explicitly represents Agent ownership
        // - rmId = null
        // - rmCustomerId = null
        const rawAgentCustomerId =
          customerRecord.agentCustomerId ??
          customerRecord.AgentCustomerId ??
          displayRecord?.agentCustomerId ??
          displayRecord?.AgentCustomerId ??
          null;
        const agentCustomerId = (rawAgentCustomerId !== null && rawAgentCustomerId !== undefined && rawAgentCustomerId !== '') ? Number(rawAgentCustomerId) : null;

        if (!agentCustomerId || agentCustomerId <= 0) {
          setErrorPopup({
            title: 'Missing AgentCustomerId',
            message: 'Authoritative customer record does not contain "agentCustomerId" required for Agent-owned applications.',
            variant: 'error',
          });
          return;
        }

        const rawAgentId =
          customerRecord.agentId ??
          customerRecord.AgentId ??
          displayRecord?.agentId ??
          displayRecord?.AgentId ??
          (isAgentOwned ? (customerRecord.createdByUserId ?? customerRecord.CreatedByUserId ?? displayRecord?.createdByUserId ?? displayRecord?.CreatedByUserId) : ownership.agentId);
        const agentId = (rawAgentId !== null && rawAgentId !== undefined && rawAgentId !== '') ? Number(rawAgentId) : null;

        if (!agentId || agentId <= 0) {
          setErrorPopup({
            title: 'Missing AgentId',
            message: 'Authoritative customer record does not contain "agentId" required for Agent-owned applications.',
            variant: 'error',
          });
          return;
        }

        const createdByUserId =
          customerRecord.createdByUserId ??
          customerRecord.CreatedByUserId ??
          customerRecord.createdBy ??
          customerRecord.CreatedBy ??
          displayRecord?.createdByUserId ??
          displayRecord?.createdBy ??
          agentId;

        payload = {
          AgentCustomerId: agentCustomerId,
          AgentId: agentId,
          RmId: null,
          RmCustomerId: null,
          SourcingChannelId: resolvedSourcingChannelId,
          LoanProductId: loanProductId,
          LoanProductVariationId: loanProductVariationId,
          LoanTransactionTypeId: loanTransactionTypeId,
          LoanPurposeId: loanPurposeId,
          LoanAmount: parseAmountToNumber(appData.loanAmount),
          LoanTenure: Number(appData.loanTenureMonths),
          InterestTypeId: interestTypeId,
          ROI: appData.roi !== null && appData.roi !== '' ? Number(appData.roi) : null,
          DistanceFromBranch: appData.distanceFromBranchKm !== null && appData.distanceFromBranchKm !== '' ? Number(appData.distanceFromBranchKm) : null,
          NoOfCoApplicants: appData.coApplicantsCount !== null && appData.coApplicantsCount !== '' ? Number(appData.coApplicantsCount) : 0,
          CreatedBy: Number(createdByUserId || agentId)
        };

        if (isUpdate) {
          payload.ApplicationProductDetailsId = Number(targetProductId);
        }
      } else {
        setErrorPopup({
          title: 'Application Ownership Resolution Error',
          message: 'Unable to resolve application ownership role from customer record. Neither Agent nor RM ownership could be verified.',
          variant: 'error',
        });
        return;
      }

      if (isInitialProductCreation) {
        const freshState = await revalidateInitialProductEditState(appId);
        if (!isInitialProductCreationAllowed(freshState, appId) || !can('APPLICATIONS.EDIT')) {
          setErrorPopup({
            title: 'Application editing is not available',
            message: !can('APPLICATIONS.EDIT')
              ? 'You do not have permission to create application details.'
              : (freshState.error || freshState.applicationReason || 'Application editing has not been enabled for this customer.'),
            variant: 'error',
          });
          return;
        }
      }

      console.log('Sending payload to backend:', payload);

      const response = await apiFetch(url, {
        method: isUpdate ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        // apiFetch already shows the lock notice and invalidates edit permissions; the
        // entered values stay in the draft and the write is not retried.
        if (response.status === 409 && errorData?.code === APPLICATION_LOCKED_CODE) return;
        console.error('Failed to save to database:', errorData);
        const parsed = parseApiErrorBody(errorData, 'Unable to save application details. Please check the form and try again.');
        if (errorData?.errors && typeof errorData.errors === 'object') {
          const fieldMap = {};
          Object.entries(errorData.errors).forEach(([key, value]) => {
            const camelKey = key.charAt(0).toLowerCase() + key.slice(1);
            fieldMap[camelKey] = Array.isArray(value) ? value[0] : value;
          });
          setErrors((current) => ({ ...current, ...fieldMap }));
        }
        setErrorPopup({
          title: 'Could not save application',
          message: parsed.message,
          details: parsed.items,
          variant: parsed.variant,
        });
        return;
      }

      let savedData = {};
      if (response.status !== 204) {
        const text = await response.text();
        if (text) {
          try {
            savedData = JSON.parse(text);
          } catch (e) {
            console.error('Failed to parse successful response:', e);
          }
        }
      }

      if (isInitialProductCreation) {
        // The customer-level permission ends with this creation; from here on only the new
        // product's own edit-state may authorize writes, and no second POST is issued.
        initialProductCreatedRef.current = true;
        setConfirmedNoProduct(false);
        invalidateInitialProductEditState(appId);
        const rawCreatedId = String(savedData.applicationProductDetailsId ?? savedData.ApplicationProductDetailsId ?? '').trim();
        const createdProductId = /^\d+$/.test(rawCreatedId) && Number(rawCreatedId) > 0 ? String(Number(rawCreatedId)) : '';
        if (!createdProductId) {
          setErrorPopup({
            title: 'Application product could not be confirmed',
            message: 'The application details were sent, but the server did not return a valid application product. Reopen the application from the applications list before continuing.',
            variant: 'error',
          });
          return;
        }
        saveApplication(appId, { applicationProductDetailsId: Number(createdProductId), productAbsenceConfirmed: false });
        const productEditState = await revalidateApplicationEditState(appId, createdProductId);
        if (productEditState.loading || productEditState.error) {
          navigate(wizard.buildStepPath(applicationDetailsWizardStep, { productId: createdProductId }), {
            replace: true,
            state: location.state,
          });
          setErrorPopup({
            title: 'Application product created',
            message: 'The application product was created, but its edit permissions could not be confirmed. Use "Retry permission check" before continuing.',
            variant: 'warning',
          });
          return;
        }
        navigate(wizard.buildStepPath(kycWizardStep, { productId: createdProductId }), {
          state: location.state,
        });
        return;
      }

      const savedProductDetailsId = savedData.applicationProductDetailsId || savedData.ApplicationProductDetailsId || targetProductId || appData.applicationProductDetailsId;
      saveApplication(appId, { 
        applicationProductDetailsId: savedProductDetailsId
      });
      navigate(wizard.buildStepPath(kycWizardStep, { productId: savedProductDetailsId || '' }), {
        state: location.state,
      });
    } catch (error) {
      console.error('Error saving application:', error);
      // The outcome of an interrupted creation is unknown; product absence must be confirmed
      // again by reloading before another creation can be attempted.
      if (isInitialProductCreation) setConfirmedNoProduct(false);
      setErrorPopup({
        title: 'Connection error',
        message: 'Network error while saving application. Please try again.',
        variant: 'error',
      });
    }
  };

  const handleBack = () => {
    navigate(isViewMode ? ROUTES.APPROVED_APPLICATIONS : (location.state?.returnTo || ROUTES.NEW_APPLICATIONS));
  };

  const applicantName = resolveApplicantName({
    ...appData,
    customerName: appData.customerName || displayRecord?.fullName || displayRecord?.customerName || '',
  });
  const branchName = agentBranch || appData.branch || displayRecord?.branch || 'Chennai Main Branch';
  const submittedTime = formatDateTime(appData.createdDate || displayRecord?.createdAt || displayRecord?.createdDate || '');
  const applicationDisplayId = buildApplicationDisplayId(displayRecord || appData, appId) || appId;
  const workflowStatus = extractWorkflowStatus(displayRecord || appData);
  const ownership = resolveApplicationOwnership(displayRecord || appData);
  const isRmSourced = Boolean(ownership.isDirectRm);
  const sourcingDisplayName = isRmSourced
    ? (sourcingInfo.name || appData.agentName || displayRecord?.rmName || displayRecord?.RMName || ownership.rmName || '')
    : (sourcingInfo.name || agentInfo.name || appData.agentName || displayRecord?.agentName || displayRecord?.AgentName || ownership.agentName || '');
  const sourcingDisplayCode = isRmSourced
    ? (sourcingInfo.code || appData.agentCode || displayRecord?.rmCode || displayRecord?.RMCode || (ownership.rmId ? String(ownership.rmId) : '') || (appData.rmId ? String(appData.rmId) : ''))
    : (sourcingInfo.code || agentInfo.code || appData.agentCode || displayRecord?.agentCode || displayRecord?.AgentCode || (ownership.agentId ? String(ownership.agentId) : '') || (appData.agentId ? String(appData.agentId) : ''));
  const selectedProductOption = effectiveLoanProductOptions.find(
    (p) => String(p.value) === String(appData.loanProduct) || Number(p.value) === Number(appData.loanProduct)
  );
  const selectedTransactionTypeOption = effectiveLoanTransactionTypeOptions.find(
    (o) => String(o.value) === String(appData.loanTransactionType) || Number(o.value) === Number(appData.loanTransactionType)
  );
  const selectedPurposeOption = filteredLoanPurposeOptions.find(
    (o) => String(o.value) === String(appData.purposeOfLoan) || Number(o.value) === Number(appData.purposeOfLoan)
  );
  const selectedTenureOption = effectiveLoanTenureOptions.find(
    (o) => Number(o.value) === Number(appData.loanTenureMonths) || String(o.value) === String(appData.loanTenureMonths)
  );
  const selectedInterestTypeOption = effectiveInterestTypeOptions.find(
    (o) => String(o.value) === String(appData.interestType) || Number(o.value) === Number(appData.interestType)
  );
  const selectedRoiOption = roiOptions.find(
    (o) => Number(o.value) === Number(appData.roi) || String(o.value) === String(appData.roi)
  );
  const selectedVariationOption = variationOptions.find(
    (o) => String(o.value) === String(appData.loanVariation) || Number(o.value) === Number(appData.loanVariation)
  );

  return (
    <div className="page-container ad-page-root compact-mode">
      <div className="ad-shell compact">
        <ErrorPopup
          show={!!errorPopup}
          title={errorPopup?.title}
          message={errorPopup?.message}
          details={errorPopup?.details}
          variant={errorPopup?.variant}
          onClose={() => setErrorPopup(null)}
        />
        <header className="ad-premium-header">
          <div className="ad-premium-header-top">
            <div className="ad-title-group">
              <div className="ad-icon-wrapper">
                <FileText size={20} strokeWidth={2.5} />
              </div>
              <div>
                <div className="ad-title-row">
                  <h1 className="ad-page-title">Application & Product Details</h1>
                <span className="ad-step-badge">Step {activeStep} of {wizard.steps.length}</span>
                </div>
              </div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              {workflowStatus?.hasDetailedWorkflowStatus && (
                <StatusBadge workflowStatus={workflowStatus} />
              )}
              <Button
                variant="secondary"
                size="sm"
                icon={<ArrowLeft size={14} />}
                onClick={handleBack}
                className="ad-back-button"
              >
                Back to Applications
              </Button>
            </div>
          </div>

          <div className="ad-premium-header-bottom">
            <ApplicationTopSummary
              appData={displayRecord || appData}
              appId={appId}
              isHydrating={isLoadingApplication}
            />
          </div>
        </header>

        <section className="ad-workspace-compact" aria-label="Loan application workspace">
          <div className="panel ad-main-panel compact-panel">
            <div className="compact-panel-content">
              <ApplicationLockBanner
                appId={appId}
                applicationProductDetailsId={
                  appData?.applicationProductDetailsId
                  || appData?.ApplicationProductDetailsId
                  || appData?.sections?.productDetails?.applicationProductDetailsId
                }
                editState={applicationEditState}
              />
              <fieldset
                disabled={isViewMode || (applicationEditState.applicable && applicationEditState.canEditApplication !== true)}
                style={{ border: 0, padding: 0, margin: 0, minWidth: 0, display: 'flex', flexDirection: 'column', gap: '10px' }}
              >
              <div className="compact-section-title">Application Information</div>
              <div className="compact-form-row sourcing-details-row">
                <div className="compact-field sourcing-field">
                  <label className="compact-label">Sourcing Channel{!isRmSourced && <span className="rm-required-star">*</span>}</label>
                  <div className="compact-input-wrapper">
                    {isRmSourced ? (
                      <input
                        className="compact-input"
                        value="Direct RM"
                        readOnly
                        aria-readonly="true"
                        style={{ fontWeight: 600, color: '#1A7A3C' }}
                      />
                    ) : (
                      <Select
                        error={!!errors.sourcingChannel}
                        value={appData.sourcingChannel || ''}
                        onChange={(val) => updateField('sourcingChannel', val)}
                        placeholder={isLoadingMasters ? "Loading..." : "Select sourcing channel"}
                        options={sourcingChannelOptions}
                        icon={<UserCheck size={16} />}
                        disabled={isLoadingMasters || Boolean(ownership.isAgentCreated || displayRecord?.agentId || displayRecord?.AgentId || appData.isAgentSourced)}
                      />
                    )}
                  </div>
                  {errors.sourcingChannel && <span className="ad-field-error">{errors.sourcingChannel}</span>}
                </div>
                <div className="compact-field sourcing-field">
                  <label className="compact-label">Sourcing Name</label>
                  <div className="compact-input-wrapper">
                    <input
                      className="compact-input"
                      value={sourcingDisplayName}
                      readOnly
                      aria-readonly="true"
                      placeholder={isRmSourced ? "RM name" : "Agent name"}
                    />
                  </div>
                </div>
                <div className="compact-field sourcing-field">
                  <label className="compact-label">Sourcing Code</label>
                  <div className="compact-input-wrapper">
                    <input
                      className="compact-input"
                      value={sourcingDisplayCode}
                      readOnly
                      aria-readonly="true"
                      placeholder={isRmSourced ? "RM code" : "Agent code"}
                    />
                  </div>
                </div>
              </div>

              <div className="compact-divider" />

              <div className="compact-section-title">Loan Information</div>
              <div className="compact-grid">
                {/* Loan Type */}
                <div className="compact-field">
                  <label className="compact-label">Loan Type <span className="rm-required-star">*</span></label>
                  <div className="compact-input-wrapper">
                    <Select
                      error={!!errors.loanType}
                      value={selectedLoanTypeId || ''}
                      onChange={(val) => handleLoanTypeChange(val)}
                      placeholder={isLoadingMasters && effectiveLoanTypeOptions.length === 0 ? "Loading..." : "Select loan type"}
                      options={effectiveLoanTypeOptions}
                      icon={<Landmark size={16} />}
                      disabled={isLoadingMasters && effectiveLoanTypeOptions.length === 0}
                    />
                  </div>
                  {errors.loanType && <span className="ad-field-error">{errors.loanType}</span>}
                </div>

                {/* Loan Product */}
                <div className="compact-field">
                  <label className="compact-label">Loan Product <span className="rm-required-star">*</span></label>
                  <div className="compact-input-wrapper">
                    <Select
                      error={!!errors.loanProduct}
                      value={selectedProductOption ? selectedProductOption.value : (appData.loanProduct || '')}
                      onChange={(val) => updateField('loanProduct', val)}
                      placeholder={
                        isLoadingMasters && effectiveLoanProductOptions.length === 0
                          ? "Loading..."
                          : !selectedLoanTypeId
                          ? "Select Loan Type first"
                          : effectiveLoanProductOptions.length === 0
                          ? "No loan products mapped to this loan type"
                          : "Select loan product"
                      }
                      options={effectiveLoanProductOptions}
                      icon={<Briefcase size={16} />}
                      disabled={!selectedLoanTypeId || (isLoadingMasters && effectiveLoanProductOptions.length === 0)}
                    />
                  </div>
                  {errors.loanProduct && <span className="ad-field-error">{errors.loanProduct}</span>}
                </div>

                <div className="compact-field">
                  <label className="compact-label">Loan Transaction Type <span className="rm-required-star">*</span></label>
                  <div className="compact-input-wrapper">
                    <Select
                      error={!!errors.loanTransactionType}
                      value={selectedTransactionTypeOption ? selectedTransactionTypeOption.value : (appData.loanTransactionType || '')}
                      onChange={(val) => updateField('loanTransactionType', val)}
                      placeholder={isLoadingMasters && effectiveLoanTransactionTypeOptions.length === 0 ? "Loading..." : "Select transaction type"}
                      options={effectiveLoanTransactionTypeOptions}
                      icon={<RefreshCw size={16} />}
                      disabled={isLoadingMasters && effectiveLoanTransactionTypeOptions.length === 0}
                    />
                  </div>
                  {errors.loanTransactionType && <span className="ad-field-error">{errors.loanTransactionType}</span>}
                </div>

                <div className="compact-field">
                  <label className="compact-label">Purpose of Loan <span className="rm-required-star">*</span></label>
                  <div className="compact-input-wrapper">
                    <Select
                      error={!!errors.purposeOfLoan}
                      value={selectedPurposeOption ? selectedPurposeOption.value : (appData.purposeOfLoan || '')}
                      onChange={(val) => updateField('purposeOfLoan', val)}
                      placeholder={
                        isLoadingMasters && filteredLoanPurposeOptions.length === 0
                          ? "Loading..."
                          : !appData.loanProduct
                          ? "Select loan product first"
                          : filteredLoanPurposeOptions.length === 0
                          ? "No purpose configured for this loan product"
                          : "Select loan purpose"
                      }
                      options={filteredLoanPurposeOptions}
                      icon={<Target size={16} />}
                      disabled={!appData.loanProduct || (isLoadingMasters && filteredLoanPurposeOptions.length === 0)}
                    />
                  </div>
                  {errors.purposeOfLoan && <span className="ad-field-error">{errors.purposeOfLoan}</span>}
                </div>

                <div className="compact-field">
                  <label className="compact-label">Loan Amount (Rs.) <span className="rm-required-star">*</span></label>
                  <div className="compact-input-wrapper">
                    <span className="compact-input-icon">
                      <IndianRupee size={16} />
                    </span>
                    <input
                      className={`form-input compact-input compact-input--with-icon ${errors.loanAmount ? 'ad-input--invalid' : ''}`}
                      type="text"
                      inputMode="numeric"
                      value={formatIndianAmount(appData.loanAmount ?? '')}
                      onChange={(event) => updateField('loanAmount', event.target.value)}
                      placeholder="0"
                    />
                  </div>
                  {errors.loanAmount && <span className="ad-field-error">{errors.loanAmount}</span>}
                </div>

                <div className="compact-field">
                  <label className="compact-label">Loan Tenure (Months) <span className="rm-required-star">*</span></label>
                  <div className="compact-input-wrapper">
                    <Select
                      error={!!errors.loanTenureMonths}
                      value={selectedTenureOption ? selectedTenureOption.value : (appData.loanTenureMonths !== null && appData.loanTenureMonths !== undefined && appData.loanTenureMonths !== '' ? appData.loanTenureMonths : '')}
                      onChange={(val) => updateField('loanTenureMonths', val)}
                      placeholder={
                        !appData.loanProduct
                          ? "Select loan product first"
                          : isLoadingTenures && effectiveLoanTenureOptions.length === 0
                          ? "Loading tenures..."
                          : effectiveLoanTenureOptions.length === 0
                          ? "No tenure configured for this loan product"
                          : "Select loan tenure"
                      }
                      options={effectiveLoanTenureOptions}
                      icon={<Calendar size={16} />}
                      disabled={!appData.loanProduct || (isLoadingTenures && effectiveLoanTenureOptions.length === 0)}
                    />
                  </div>
                  {errors.loanTenureMonths && <span className="ad-field-error">{errors.loanTenureMonths}</span>}
                </div>

                <div className="compact-field">
                  <label className="compact-label">Rate of Interest <span className="rm-required-star">*</span></label>
                  <div className="compact-input-wrapper">
                    <Select
                      error={!!errors.interestType}
                      value={selectedInterestTypeOption ? selectedInterestTypeOption.value : (appData.interestType || '')}
                      onChange={(val) => updateField('interestType', val)}
                      placeholder={isLoadingMasters && effectiveInterestTypeOptions.length === 0 ? "Loading..." : "Select interest type"}
                      options={effectiveInterestTypeOptions}
                      icon={<TrendingUp size={16} />}
                      disabled={isLoadingMasters && effectiveInterestTypeOptions.length === 0}
                    />
                  </div>
                  {errors.interestType && <span className="ad-field-error">{errors.interestType}</span>}
                </div>

                <div className="compact-field">
                  <label className="compact-label">ROI (%) <span className="rm-required-star">*</span></label>
                  <div className="compact-input-wrapper">
                    <Select
                      error={!!errors.roi}
                      value={selectedRoiOption ? selectedRoiOption.value : (appData.roi !== null && appData.roi !== undefined && appData.roi !== '' ? appData.roi : '')}
                      onChange={(val) => updateField('roi', val)}
                      placeholder={
                        !appData.loanProduct
                          ? "Select loan product first"
                          : isLoadingMasters && roiOptions.length === 0
                          ? "Loading..."
                          : roiOptions.length === 0
                          ? "No ROI configured for this loan product"
                          : "Select ROI"
                      }
                      options={roiOptions}
                      icon={<Percent size={16} />}
                      disabled={!appData.loanProduct || (isLoadingMasters && roiOptions.length === 0)}
                    />
                  </div>
                  {errors.roi && <span className="ad-field-error">{errors.roi}</span>}
                </div>

                <div className="compact-field">
                  <label className="compact-label">No. of Co-Applicants</label>
                  <div className="compact-input-wrapper">
                    <span className="compact-input-icon">
                      <Users size={16} />
                    </span>
                    <input
                      className={`form-input compact-input compact-input--with-icon ${errors.coApplicantsCount ? 'ad-input--invalid' : ''}`}
                      type="number"
                      min="0"
                      step="1"
                      inputMode="numeric"
                      value={coApplicantsDraftValue !== null ? coApplicantsDraftValue : (appData.coApplicantsCount ?? 0)}
                      onFocus={(event) => {
                        event.target.select();
                      }}
                      onChange={(event) => {
                        let rawVal = event.target.value;
                        if (rawVal.length > 1 && rawVal.startsWith('0')) {
                          rawVal = rawVal.replace(/^0+/, '') || '0';
                        }
                        setCoApplicantsDraftValue(rawVal);
                        updateField('coApplicantsCount', rawVal === '' ? '' : Math.max(0, parseInt(rawVal, 10) || 0));
                      }}
                      onBlur={() => {
                        if (coApplicantsDraftValue === '' || coApplicantsDraftValue === null || isNaN(Number(coApplicantsDraftValue)) || Number(coApplicantsDraftValue) < 0) {
                          updateField('coApplicantsCount', 0);
                        }
                        setCoApplicantsDraftValue(null);
                      }}
                      placeholder="0"
                    />
                  </div>
                  {errors.coApplicantsCount && <span className="ad-field-error">{errors.coApplicantsCount}</span>}
                </div>

                <div className="compact-field">
                  <label className="compact-label">Distance from Branch (Km) <span className="rm-required-star">*</span></label>
                  <div className="compact-input-wrapper">
                    <span className="compact-input-icon">
                      <MapPin size={16} />
                    </span>
                    <input
                      className={`form-input compact-input compact-input--with-icon ${errors.distanceFromBranchKm ? 'ad-input--invalid' : ''}`}
                      type="number"
                      min="0"
                      step="0.1"
                      inputMode="decimal"
                      value={appData.distanceFromBranchKm ?? ''}
                      onChange={(event) => updateField('distanceFromBranchKm', event.target.value)}
                      placeholder="0.0"
                    />
                  </div>
                  {errors.distanceFromBranchKm && <span className="ad-field-error">{errors.distanceFromBranchKm}</span>}
                </div>

                {requiresVariation && (
                  <div className="compact-field">
                    <label className="compact-label">HL / LAP Variation <span className="rm-required-star">*</span></label>
                    <div className="compact-input-wrapper">
                      <Select
                        error={!!errors.loanVariation}
                        value={selectedVariationOption ? selectedVariationOption.value : (appData.loanVariation || '')}
                        onChange={(val) => updateField('loanVariation', val)}
                        placeholder={isLoadingMasters && variationOptions.length === 0 ? "Loading..." : "Select variation"}
                        options={variationOptions}
                        icon={<GitBranch size={16} />}
                        disabled={isLoadingMasters && variationOptions.length === 0}
                      />
                    </div>
                    {errors.loanVariation && <span className="ad-field-error">{errors.loanVariation}</span>}
                  </div>
                )}
              </div>
              </fieldset>
            </div>

            <footer className="compact-action-bar" aria-label="Page actions">
              <div className="compact-footer-left">
                <Button
                  variant="secondary"
                  size="sm"
                  icon={<ArrowLeft size={14} />}
                  onClick={handleBack}
                  style={{ backgroundColor: '#ffffff', color: '#0f172a', border: '1px solid #e2e8f0' }}
                >
                  Back
                </Button>
              </div>

              <div className="compact-footer-right">
                <Button
                  variant="primary"
                  size="sm"
                  icon={<ArrowRight size={14} />}
                  iconPosition="right"
                  onClick={handleProceed}
                  disabled={Boolean(
                    !isViewMode
                    && (isSaving || (applicationEditState.applicable
                    && (applicationEditState.loading || applicationEditState.error || applicationEditState.canEditApplication !== true)))
                  )}
                >
                  {isViewMode ? 'Next' : 'Save & Continue'}
                </Button>
              </div>
            </footer>
          </div>
        </section>
      </div>
    </div>
  );
}
