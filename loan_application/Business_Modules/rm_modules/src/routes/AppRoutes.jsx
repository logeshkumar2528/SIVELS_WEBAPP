import { lazy, Suspense, useEffect, useState } from 'react';
import { Routes, Route, Navigate, Outlet, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import ErrorBoundary from '../components/ErrorBoundary/ErrorBoundary';
import MainLayout, { MainLayoutMetadataContext } from '../layouts/MainLayout/MainLayout';
import { ROUTES, buildApplicationRoute, buildFieldVerificationRoute } from '../config/routeConfig';
import { logout } from '../../../../Core/src/auth/session';
import { LOGIN_PATH, navigation } from '../../../../Core/src/auth/authEvents';

import Dashboard from '../pages/Dashboard/Dashboard';
import { ApplicationDraftProvider } from '../state/ApplicationDraftContext';
import RmWorkflowGuard from '../components/RmWorkflowGuard/RmWorkflowGuard';
import { ApplicationWizardProvider, useApplicationWizard } from '../state/ApplicationWizardContext';

const NewApplications = lazy(() => import('../pages/NewApplications/NewApplications'));
const ApplicationDetails = lazy(() => import('../pages/ApplicationDetails/ApplicationDetails'));
const CustomerRegistration = lazy(() => import('../pages/CustomerRegistration/CustomerRegistration'));
const AddressDetails = lazy(() => import('../pages/AddressDetails/AddressDetails'));
const KycDocuments = lazy(() => import('../pages/KycDocuments/KycDocuments'));
const GuarantorPage = lazy(() => import('../pages/Guarantor/GuarantorPage'));
const EmploymentIncome = lazy(() => import('../pages/EmploymentIncome/EmploymentIncome'));
const BankExistingLoans = lazy(() => import('../pages/BankExistingLoans/BankExistingLoans'));
const CollateralDetails = lazy(() => import('../pages/CollateralDetails/CollateralDetails'));
const ReferenceDetails = lazy(() => import('../pages/ReferenceDetails/ReferenceDetails'));
const ScheduleOfCharges = lazy(() => import('../pages/ScheduleOfCharges/ScheduleOfCharges'));
const DocumentChecklist = lazy(() => import('../pages/DocumentChecklist/DocumentChecklist'));
const Declaration = lazy(() => import('../pages/Declaration/Declaration'));
const MyAgents = lazy(() => import('../pages/MyAgents/MyAgents'));
const RmProfile = lazy(() => import('../pages/RmProfile/RmProfile'));
const AddCustomer = lazy(() => import('../pages/AddCustomer/AddCustomer'));
const CustomerSubmissionHistory = lazy(() => import('../pages/CustomerSubmissionHistory/CustomerSubmissionHistory'));
const SubmissionHistory = lazy(() => import('../pages/SubmissionHistory/SubmissionHistory'));
const PdfView = lazy(() => import('../pages/PdfView/PdfView'));
const FieldVerification = lazy(() => import('../pages/FieldVerification/FieldVerification'));
const FieldVerificationApplications = lazy(() => import('../pages/FieldVerification/FieldVerificationApplications'));
const PageLoading = () => <div role="status" aria-live="polite">Loading…</div>;

function LayoutWrapper({ children, title, subtitle }) {
  const navigate = useNavigate();
  const wizard = useApplicationWizard();
  const resolvedSubtitle = subtitle?.startsWith('Step ') && wizard.isApplicationWizard
    ? `Step ${wizard.activeStep} of ${wizard.steps.length}`
    : subtitle;
  return (
    <MainLayout
      title={title}
      subtitle={resolvedSubtitle}
      onUserMenuClick={() => navigate(ROUTES.PROFILE)}
      onNotificationsClick={() => {}}
    >
      <Suspense fallback={<PageLoading />}>
        {children}
      </Suspense>
    </MainLayout>
  );
}

function PersistentRmLayout() {
  const [metadata, setMetadata] = useState({ title: '', subtitle: '', headerContent: null });
  const navigate = useNavigate();

  return (
    <MainLayout
      title={metadata.title}
      subtitle={metadata.subtitle}
      headerContent={metadata.headerContent}
      onUserMenuClick={() => navigate(ROUTES.PROFILE)}
      onNotificationsClick={() => {}}
    >
      <MainLayoutMetadataContext.Provider value={setMetadata}>
        <ApplicationWizardProvider>
          <Outlet />
        </ApplicationWizardProvider>
      </MainLayoutMetadataContext.Provider>
    </MainLayout>
  );
}

function LoginRedirect() {
  useEffect(() => {
    navigation.replace(LOGIN_PATH);
  }, []);
  return null;
}

function LogoutRoute() {
  useEffect(() => {
    logout();
  }, []);
  return null;
}

function RmWizardRoute({ children }) {
  return <RmWorkflowGuard>{children}</RmWorkflowGuard>;
}

function RmGuarantorViewRoute() {
  const { applicationId } = useParams();
  const [searchParams] = useSearchParams();
  const productId = searchParams.get('applicationProductDetailsId') || '';

  if (searchParams.get('mode') !== 'view') {
    return (
      <Navigate
        to={buildApplicationRoute(ROUTES.KYC_DOCUMENTS, applicationId, productId)}
        replace
      />
    );
  }

  return (
    <LayoutWrapper title="Guarantor Details" subtitle="">
      <RmWizardRoute><GuarantorPage /></RmWizardRoute>
    </LayoutWrapper>
  );
}

function LegacyFieldVerificationStep2Redirect() {
  const { applicationId: routeApplicationId } = useParams();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const applicationId = String(
    routeApplicationId || searchParams.get('applicationId') || location.state?.applicationId || '',
  ).trim();
  const applicationProductDetailsId = String(
    searchParams.get('applicationProductDetailsId') || location.state?.applicationProductDetailsId || '',
  ).trim();
  const isValidApplicationId = /^\d+$/.test(applicationId) && Number(applicationId) > 0;
  const isValidProductId = /^\d+$/.test(applicationProductDetailsId) && Number(applicationProductDetailsId) > 0;

  if (!isValidApplicationId || !isValidProductId) {
    return (
      <Navigate
        to={ROUTES.FIELD_VERIFICATION}
        replace
        state={{
          ...(location.state || {}),
          workflowGuardMessage: 'Select a valid application and confirmed loan product for Field Verification.',
        }}
      />
    );
  }

  return (
    <Navigate
      to={buildFieldVerificationRoute(applicationId, applicationProductDetailsId, {
        mode: searchParams.get('mode') || '',
        flow: searchParams.get('flow') || '',
      })}
      replace
      state={location.state}
    />
  );
}

export default function AppRoutes() {
  return (
    <ApplicationDraftProvider>
      <ErrorBoundary>
        <Routes>
        <Route path="/" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
        <Route path={ROUTES.LOGIN} element={<LoginRedirect />} />

        <Route element={<PersistentRmLayout />}>
        <Route
          path={ROUTES.DASHBOARD}
          element={
            <LayoutWrapper title="RM Dashboard" subtitle="Overview & Operations">
              <Dashboard />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.NEW_APPLICATIONS}
          element={
            <LayoutWrapper title="New Applications" subtitle="Application Drafts and RM Intake">
              <NewApplications initialFilter="New" />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.PENDING_APPLICATIONS}
          element={
            <LayoutWrapper title="Pending Applications" subtitle="Applications pending verification">
              <NewApplications initialFilter="Pending" />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.APPROVED_APPLICATIONS}
          element={
            <LayoutWrapper title="Logged to HO Applications" subtitle="Fully processed and logged to HO applications">
              <NewApplications initialFilter="Logged to HO" />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.RETURNED_APPLICATIONS}
          element={
            <LayoutWrapper title="Returned Applications" subtitle="Applications returned for correction">
              <NewApplications initialFilter="Returned" />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.ADD_CUSTOMER}
          element={
            <LayoutWrapper title="Add Customer" subtitle="Direct RM Customer Intake">
              <AddCustomer />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.CUSTOMER_SUBMISSION_HISTORY}
          element={
            <LayoutWrapper title="RM's Customer Submission History" subtitle="Customers Created & Submitted by RM">
              <CustomerSubmissionHistory />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.SUBMISSION_HISTORY}
          element={
            <LayoutWrapper title="Submission History" subtitle="View all your submitted applications">
              <SubmissionHistory />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.APPLICATION_PDF_VIEW}
          element={
            <LayoutWrapper title="Application PDF View" subtitle="View and download application PDF">
              <PdfView />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.FIELD_VERIFICATION}
          element={
            <LayoutWrapper title="Field Verification" subtitle="Select an eligible application to continue">
              <FieldVerificationApplications />
            </LayoutWrapper>
          }
        />
        <Route
          path={ROUTES.FIELD_VERIFICATION_FOR_APPLICATION}
          element={
            <LayoutWrapper title="Field Verification" subtitle="GPS photo verification">
              <RmWorkflowGuard allowDownstreamReadOnly><FieldVerification /></RmWorkflowGuard>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.FIELD_VERIFICATION_STEP2}
          element={
            <LayoutWrapper title="Field Verification" subtitle="GPS photo verification">
              <LegacyFieldVerificationStep2Redirect />
            </LayoutWrapper>
          }
        />
        <Route
          path={ROUTES.FIELD_VERIFICATION_STEP2_FOR_APPLICATION}
          element={
            <LayoutWrapper title="Field Verification" subtitle="GPS photo verification">
              <LegacyFieldVerificationStep2Redirect />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.APPLICATION_DETAILS}
          element={
              <LayoutWrapper title="Application & Product Details" subtitle="Step 1 of 12">
              <RmWizardRoute><ApplicationDetails /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.PERSONAL_INFORMATION}
          element={
              <LayoutWrapper title="Personal Information" subtitle="Step 3 of 12">
              <RmWizardRoute><CustomerRegistration /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.ADDRESS_DETAILS}
          element={
              <LayoutWrapper title="Address Details" subtitle="Step 4 of 12">
              <RmWizardRoute><AddressDetails /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.KYC_DOCUMENTS}
          element={
              <LayoutWrapper title="KYC Documents" subtitle="Step 2 of 12">
              <RmWizardRoute><KycDocuments /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.GUARANTOR}
          element={<RmGuarantorViewRoute />}
        />

        <Route
          path={ROUTES.EMPLOYMENT_INCOME}
          element={
              <LayoutWrapper title="Employment & Income Details" subtitle="Step 5 of 12">
              <RmWizardRoute><EmploymentIncome /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.BANK_EXISTING_LOANS}
          element={
              <LayoutWrapper title="Bank / Existing Loan Details" subtitle="Step 6 of 12">
              <RmWizardRoute><BankExistingLoans /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.REFERENCES}
          element={
              <LayoutWrapper title="Reference Details" subtitle="Step 7 of 12">
              <RmWizardRoute><ReferenceDetails /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.COLLATERAL}
          element={
              <LayoutWrapper title="Collateral Details" subtitle="Step 8 of 12">
              <RmWizardRoute><CollateralDetails /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.SCHEDULE_CHARGES}
          element={
              <LayoutWrapper title="Schedule of Charges" subtitle="Step 10 of 12">
              <RmWizardRoute><ScheduleOfCharges /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.DOCUMENT_CHECKLIST}
          element={
              <LayoutWrapper title="Document Checklist" subtitle="Step 11 of 12">
              <RmWizardRoute><DocumentChecklist /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.DECLARATION}
          element={
              <LayoutWrapper title="Declaration" subtitle="Step 12 of 12">
              <RmWizardRoute><Declaration /></RmWizardRoute>
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.MY_AGENTS}
          element={
            <LayoutWrapper title="My Field Agents" subtitle="Agent Performance & Assignment">
              <MyAgents />
            </LayoutWrapper>
          }
        />

        <Route
          path={ROUTES.PROFILE}
          element={
            <LayoutWrapper title="My RM Profile" subtitle="Branch Info & Targets">
              <RmProfile />
            </LayoutWrapper>
          }
        />

        </Route>

        <Route path={ROUTES.LOGOUT} element={<LogoutRoute />} />

        <Route path="*" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
        </Routes>
      </ErrorBoundary>
    </ApplicationDraftProvider>
  );
}
