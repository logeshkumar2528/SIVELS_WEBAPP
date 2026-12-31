import { lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { LoadingProvider } from '../../Core/src/context/LoadingContext';
import RequireAuth from '../../Core/src/auth/RequireAuth';
import { AppLayout } from './components/layout/AppLayout';
import { Dashboard } from './pages/Dashboard/Dashboard';
import { MasterEditAccess } from './components/masters/MasterEditAccess';

const lazyNamed = (loader, exportName) => lazy(() => loader().then((module) => ({ default: module[exportName] })));

const InterestTypePage = lazyNamed(() => import('./pages/masters/InterestTypePage/InterestTypePage'), 'InterestTypePage');
const Title = lazyNamed(() => import('./pages/masters/Title/Title'), 'Title');
const Relationship = lazyNamed(() => import('./pages/masters/Relationship/Relationship'), 'Relationship');
const SourcingChannel = lazyNamed(() => import('./pages/masters/SourcingChannel/SourcingChannel'), 'SourcingChannel');
const DocumentType = lazyNamed(() => import('./pages/masters/DocumentType/DocumentType'), 'DocumentType');
const CustomerDocumentType = lazyNamed(() => import('./pages/masters/CustomerDocumentType/CustomerDocumentType'), 'CustomerDocumentType');
const StatusRole = lazyNamed(() => import('./pages/masters/StatusRole/StatusRole'), 'StatusRole');
const Status = lazyNamed(() => import('./pages/masters/Status/Status'), 'Status');
const LoanType = lazyNamed(() => import('./pages/masters/LoanType/LoanType'), 'LoanType');
const LoanProduct = lazyNamed(() => import('./pages/masters/LoanProduct/LoanProduct'), 'LoanProduct');
const LoanPurpose = lazyNamed(() => import('./pages/masters/LoanPurpose/LoanPurpose'), 'LoanPurpose');
const LoanTransactionType = lazyNamed(() => import('./pages/masters/LoanTransactionType/LoanTransactionType'), 'LoanTransactionType');
const Gender = lazyNamed(() => import('./pages/masters/Gender/Gender'), 'Gender');
const MaritalStatus = lazyNamed(() => import('./pages/masters/MaritalStatus/MaritalStatus'), 'MaritalStatus');
const BankBranch = lazyNamed(() => import('./pages/masters/BankBranch/BankBranch'), 'BankBranch');
const State = lazyNamed(() => import('./pages/masters/State/State'), 'State');
const City = lazyNamed(() => import('./pages/masters/City/City'), 'City');
const EmploymentType = lazyNamed(() => import('./pages/masters/EmploymentType/EmploymentType'), 'EmploymentType');
const Bank = lazyNamed(() => import('./pages/masters/Bank/Bank'), 'Bank');
const ChequeType = lazyNamed(() => import('./pages/masters/ChequeType/ChequeType'), 'ChequeType');
const ChequeStatus = lazyNamed(() => import('./pages/masters/ChequeStatus/ChequeStatus'), 'ChequeStatus');
const AccountType = lazyNamed(() => import('./pages/masters/AccountType/AccountType'), 'AccountType');
const EmiDay = lazyNamed(() => import('./pages/masters/EmiDay/EmiDay'), 'EmiDay');
const OperationsInterestRate = lazyNamed(() => import('./pages/masters/OperationsInterestRate/OperationsInterestRate'), 'OperationsInterestRate');
const ChargeType = lazyNamed(() => import('./pages/masters/ChargeType/ChargeType'), 'ChargeType');
const ChargeCalculatedOn = lazyNamed(() => import('./pages/masters/ChargeCalculatedOn/ChargeCalculatedOn'), 'ChargeCalculatedOn');
const Country = lazyNamed(() => import('./pages/masters/Country/Country'), 'Country');
const District = lazyNamed(() => import('./pages/masters/District/District'), 'District');
const EmploymentTypeDocumentMapping = lazyNamed(() => import('./pages/masters/EmploymentTypeDocumentMapping/EmploymentTypeDocumentMapping'), 'EmploymentTypeDocumentMapping');
const LoanProductVariation = lazyNamed(() => import('./pages/masters/LoanProductVariation/LoanProductVariation'), 'LoanProductVariation');
const Verification = lazyNamed(() => import('./pages/masters/Verification/Verification'), 'Verification');
const VerificationSection = lazyNamed(() => import('./pages/masters/VerificationSection/VerificationSection'), 'VerificationSection');
const Property = lazyNamed(() => import('./pages/masters/Property/Property'), 'Property');
const PropertyUsage = lazyNamed(() => import('./pages/masters/PropertyUsage/PropertyUsage'), 'PropertyUsage');
const Education = lazyNamed(() => import('./pages/masters/Education/Education'), 'Education');
const Religion = lazyNamed(() => import('./pages/masters/Religion/Religion'), 'Religion');
const Caste = lazyNamed(() => import('./pages/masters/Caste/Caste'), 'Caste');
const LoanProductCollateral = lazyNamed(() => import('./pages/masters/LoanProductCollateral/LoanProductCollateral'), 'LoanProductCollateral');
const RateOfInterest = lazyNamed(() => import('./pages/masters/RateOfInterest/RateOfInterest'), 'RateOfInterest');
const FOIR = lazyNamed(() => import('./pages/masters/FOIR/FOIR'), 'FOIR');
const IndustryType = lazyNamed(() => import('./pages/masters/IndustryType/IndustryType'), 'IndustryType');
const LoanProductTenure = lazyNamed(() => import('./pages/masters/LoanProductTenure/LoanProductTenure'), 'LoanProductTenure');
const AssessmentMethod = lazyNamed(() => import('./pages/masters/AssessmentMethod/AssessmentMethod'), 'AssessmentMethod');
const PDVerificationType = lazyNamed(() => import('./pages/masters/PDVerificationType/PDVerificationType'), 'PDVerificationType');
const FieldVerificationType = lazyNamed(() => import('./pages/masters/FieldVerificationType/FieldVerificationType'), 'FieldVerificationType');
const FieldVerificationField = lazyNamed(() => import('./pages/masters/FieldVerificationField/FieldVerificationField'), 'FieldVerificationField');
const FieldVerificationPhotoType = lazyNamed(() => import('./pages/masters/FieldVerificationPhotoType/FieldVerificationPhotoType'), 'FieldVerificationPhotoType');
const RTRNormMaster = lazyNamed(() => import('./pages/masters/RTRNormMaster/RTRNormMaster'), 'RTRNormMaster');
const RTRLoanStatus = lazyNamed(() => import('./pages/masters/RTRLoanStatus/RTRLoanStatus'), 'RTRLoanStatus');
const HealthCheckType = lazyNamed(() => import('./pages/masters/HealthCheckType/HealthCheckType'), 'HealthCheckType');
const ProofMaster = lazyNamed(() => import('./pages/masters/ProofMaster/ProofMaster'), 'ProofMaster');
const MortgageStatus = lazyNamed(() => import('./pages/masters/MortgageStatus/MortgageStatus'), 'MortgageStatus');
const PaymentMethod = lazyNamed(() => import('./pages/masters/PaymentMethod/PaymentMethod'), 'PaymentMethod');
const FeeMaster = lazyNamed(() => import('./pages/masters/FeeMaster/FeeMaster'), 'FeeMaster');
const Currency = lazyNamed(() => import('./pages/masters/Currency/Currency'), 'Currency');
const DayBasis = lazyNamed(() => import('./pages/masters/DayBasis/DayBasis'), 'DayBasis');
const ScheduleMethod = lazyNamed(() => import('./pages/masters/ScheduleMethod/ScheduleMethod'), 'ScheduleMethod');
const BPITreatment = lazyNamed(() => import('./pages/masters/BPITreatment/BPITreatment'), 'BPITreatment');
const LoanBranch = lazyNamed(() => import('./pages/masters/LoanBranch/LoanBranch'), 'LoanBranch');
const LoanFlag = lazyNamed(() => import('./pages/masters/LoanFlag/LoanFlag'), 'LoanFlag');
const Division = lazyNamed(() => import('./pages/masters/Division/Division'), 'Division');
const Frequency = lazyNamed(() => import('./pages/masters/Frequency/Frequency'), 'Frequency');
const CompanyConfiguration = lazyNamed(() => import('./features/company/CompanyConfiguration'), 'CompanyConfiguration');
const AgentCreate = lazy(() => import('./pages/Agent/AgentCreate'));
const RelationshipManagerCreate = lazy(() => import('./pages/RelationshipManager/RelationshipManagerCreate'));
const AMSCreate = lazy(() => import('./pages/AMS/AMSCreate'));
const BackOfficeCreate = lazy(() => import('./pages/BackOffice/BackOfficeCreate'));
const CreditManagerCreate = lazy(() => import('./pages/CreditManager/CreditManagerCreate'));
const CreditHeadCreate = lazy(() => import('./pages/CreditHead/CreditHeadCreate'));
const CustomerEdit = lazy(() => import('./pages/Customer/CustomerEdit'));
const CreateUser = lazy(() => import('./pages/CreateUser/CreateUser'));
const InvestorDirectory = lazy(() => import('./pages/Investor/InvestorDirectory'));
const AMSDashboard = lazy(() => import('./pages/AMSDashboard/AMSDashboard'));
const Application360 = lazyNamed(() => import('./pages/Application360/Application360'), 'Application360');
const PeopleDirectoryPage = lazyNamed(() => import('./pages/PeopleDirectory/PeopleDirectoryPage'), 'PeopleDirectoryPage');
const OperationsUserCreate = lazy(() => import('./pages/Operations/OperationsUserCreate'));
const OperationsUsersPage = lazy(() => import('./pages/Operations/OperationsUsersPage'));
const DepartmentDirectoryPage = lazy(() => import('./pages/DepartmentDirectory/DepartmentDirectoryPage'));
const RolesPage = lazyNamed(() => import('./pages/AccessControl/RolesPage'), 'RolesPage');
const RoleEditorPage = lazyNamed(() => import('./pages/AccessControl/RoleEditorPage'), 'RoleEditorPage');
const StaffRolesPage = lazyNamed(() => import('./pages/AccessControl/StaffRolesPage'), 'StaffRolesPage');
const GeneralDeviationMaster = lazyNamed(() => import('./pages/masters/DeviationMaster/DeviationMaster'), 'GeneralDeviationMaster');
const CIRDeviationMaster = lazyNamed(() => import('./pages/masters/DeviationMaster/DeviationMaster'), 'CIRDeviationMaster');
const NegativeFIDeviationMaster = lazyNamed(() => import('./pages/masters/DeviationMaster/DeviationMaster'), 'NegativeFIDeviationMaster');
const PageLoading = () => <div role="status" aria-live="polite">Loading…</div>;

const routerBasename = (() => {
  const configuredBase = import.meta.env.BASE_URL?.replace(/\/$/, '') || '/';
  if (configuredBase !== '/') {
    return configuredBase;
  }

  const pathname = window.location.pathname;
  if (pathname.startsWith('/Master_Module')) {
    return '/Master_Module';
  }

  if (pathname.startsWith('/master')) {
    return '/master';
  }

  return '/';
})();

// AMS users share this module but may only open their own dashboard.
const isMasterRouteAllowed = (roleCode, pathname) =>
  roleCode === 'MASTER_ADMIN' || (roleCode === 'AMS' && /(^|\/)ams-dashboard\/?$/.test(pathname));

function MasterAccessGuard({ children }) {
  const location = useLocation();
  return (
    <RequireAuth isAllowed={isMasterRouteAllowed} pathname={location.pathname}>
      {children}
    </RequireAuth>
  );
}

function App() {
  return (
    <LoadingProvider>
      <BrowserRouter basename={routerBasename}>
        <Toaster position="top-right" />
        <MasterAccessGuard>
          <Routes>
            <Route path="/" element={<AppLayout />}>
              <Route index element={<Navigate to="dashboard" replace />} />
              <Route path="dashboard" element={<Dashboard />} />
              <Route path="departments/:departmentKey" element={<DepartmentDirectoryPage />} />
              <Route path="agents" element={<PeopleDirectoryPage roleKey="agent" />} />
              <Route path="relationship-managers" element={<PeopleDirectoryPage roleKey="rm" />} />
              <Route path="back-office" element={<PeopleDirectoryPage roleKey="backOffice" />} />
              <Route path="ams" element={<PeopleDirectoryPage roleKey="ams" />} />
              <Route path="credit-managers" element={<PeopleDirectoryPage roleKey="creditManager" />} />
              <Route path="credit-heads" element={<PeopleDirectoryPage roleKey="creditHead" />} />
              <Route path="customers" element={<PeopleDirectoryPage roleKey="customer" />} />
              <Route path="operations-users" element={<OperationsUsersPage />} />
              <Route path="investors" element={<InvestorDirectory />} />
              <Route path="application-360" element={<Application360 />} />
              <Route path="ams-dashboard" element={<AMSDashboard />} />
              <Route path="create-user" element={<CreateUser />} />
              <Route path="create-operations-user" element={<OperationsUserCreate />} />
              <Route path="edit-operations-user/:operationsUserId" element={<OperationsUserCreate />} />
              <Route path="add-agent" element={<AgentCreate onSuccessRedirect="/dashboard" />} />
              <Route path="edit-agent/:agentId" element={<AgentCreate onSuccessRedirect="/dashboard" />} />
              <Route path="create-relationship-manager" element={<RelationshipManagerCreate />} />
              <Route path="edit-relationship-manager/:rmId" element={<RelationshipManagerCreate />} />
              <Route path="create-credit-manager" element={<CreditManagerCreate />} />
              <Route path="edit-credit-manager/:cmId" element={<CreditManagerCreate />} />
              <Route path="edit-credit-head/:chId" element={<CreditHeadCreate onSuccessRedirect="/dashboard" />} />
              <Route path="edit-customer/:customerId" element={<CustomerEdit />} />
              <Route path="edit-ams/:amsId" element={<AMSCreate />} />
              <Route path="edit-back-office/:backOfficeId" element={<BackOfficeCreate />} />
              <Route path="company" element={<MasterEditAccess />}>
                <Route index element={<CompanyConfiguration />} />
              </Route>
              <Route path="roles" element={<RolesPage />} />
              <Route path="roles/new" element={<RoleEditorPage />} />
              <Route path="roles/:roleId" element={<RoleEditorPage />} />
              <Route path="staff-roles" element={<StaffRolesPage />} />
            
              <Route path="masters" element={<MasterEditAccess />}>
                <Route index element={<Navigate to="interest-type" replace />} />
                <Route path="interest-type" element={<InterestTypePage />} />
                <Route path="title" element={<Title />} />
                <Route path="relationship" element={<Relationship />} />
                <Route path="sourcing-channel" element={<SourcingChannel />} />
                <Route path="document-type" element={<DocumentType />} />
                <Route path="customer-document-type" element={<CustomerDocumentType />} />
                <Route path="status-role" element={<StatusRole />} />
                <Route path="status" element={<Status />} />
                <Route path="loan-type" element={<LoanType />} />
                <Route path="loan-product" element={<LoanProduct />} />
                <Route path="loan-purpose" element={<LoanPurpose />} />
                <Route path="loan-transaction-type" element={<LoanTransactionType />} />
                <Route path="gender" element={<Gender />} />
                <Route path="marital-status" element={<MaritalStatus />} />
                <Route path="bank-branch" element={<BankBranch />} />
                <Route path="state" element={<State />} />
                <Route path="city" element={<City />} />
                <Route path="employment-type" element={<EmploymentType />} />
                <Route path="bank" element={<Bank />} />
                <Route path="cheque-type" element={<ChequeType />} />
                <Route path="cheque-status" element={<ChequeStatus />} />
                <Route path="account-type" element={<AccountType />} />
                <Route path="country" element={<Country />} />
                <Route path="district" element={<District />} />
                <Route path="employment-type-document-mapping" element={<EmploymentTypeDocumentMapping />} />
                <Route path="loan-product-variation" element={<LoanProductVariation />} />
                <Route path="verification" element={<Verification />} />
                <Route path="verification-section" element={<VerificationSection />} />
                <Route path="property" element={<Property />} />
                <Route path="property-usage" element={<PropertyUsage />} />
                <Route path="education" element={<Education />} />
                <Route path="religion" element={<Religion />} />
                <Route path="caste" element={<Caste />} />
                <Route path="loan-product-collateral" element={<LoanProductCollateral />} />
                <Route path="rate-of-interest" element={<RateOfInterest />} />
                <Route path="foir" element={<FOIR />} />
                <Route path="industry-type" element={<IndustryType />} />
                <Route path="loan-product-tenure" element={<LoanProductTenure />} />
                <Route path="assessment-method" element={<AssessmentMethod />} />
                <Route path="pd-verification-type" element={<PDVerificationType />} />
                <Route path="field-verification-type" element={<FieldVerificationType />} />
                <Route path="field-verification-field" element={<FieldVerificationField />} />
                <Route path="field-verification-photo-type" element={<FieldVerificationPhotoType />} />
                <Route path="rtr-norm-master" element={<RTRNormMaster />} />
                <Route path="rtr-loan-status" element={<RTRLoanStatus />} />
                <Route path="health-check-type" element={<HealthCheckType />} />
                <Route path="proof-master" element={<ProofMaster />} />
                <Route path="mortgage-status" element={<MortgageStatus />} />
                <Route path="payment-method" element={<PaymentMethod />} />
                <Route path="fee-master" element={<FeeMaster />} />
                <Route path="currency" element={<Currency />} />
                <Route path="day-basis" element={<DayBasis />} />
                <Route path="emi-day" element={<EmiDay />} />
                <Route path="operations-interest-rate" element={<OperationsInterestRate />} />
                <Route path="charge-type" element={<ChargeType />} />
                <Route path="charge-calculated-on" element={<ChargeCalculatedOn />} />
                <Route path="schedule-method" element={<ScheduleMethod />} />
                <Route path="bpi-treatment" element={<BPITreatment />} />
                <Route path="loan-branch" element={<LoanBranch />} />
                <Route path="loan-flag" element={<LoanFlag />} />
                <Route path="division" element={<Division />} />
                <Route path="frequency" element={<Frequency />} />
                <Route path="deviation-list" element={<GeneralDeviationMaster />} />
                <Route path="cir-deviations" element={<CIRDeviationMaster />} />
                <Route path="negative-fi-deviations" element={<NegativeFIDeviationMaster />} />
              </Route>
            </Route>
          </Routes>
        </MasterAccessGuard>
      </BrowserRouter>
    </LoadingProvider>
  );
}

export default App;
