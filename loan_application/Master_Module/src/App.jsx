import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { LoadingProvider } from '../../Core/src/context/LoadingContext';
import RequireAuth from '../../Core/src/auth/RequireAuth';
import { AppLayout } from './components/layout/AppLayout';
import { Dashboard } from './pages/Dashboard/Dashboard';
import { InterestTypePage } from './pages/masters/InterestTypePage/InterestTypePage';

// Placeholder imports
import { Title } from './pages/masters/Title/Title';
import { Relationship } from './pages/masters/Relationship/Relationship';
import { SourcingChannel } from './pages/masters/SourcingChannel/SourcingChannel';
import { DocumentType } from './pages/masters/DocumentType/DocumentType';
import { CustomerDocumentType } from './pages/masters/CustomerDocumentType/CustomerDocumentType';
import { StatusRole } from './pages/masters/StatusRole/StatusRole';
import { Status } from './pages/masters/Status/Status';
import { LoanType } from './pages/masters/LoanType/LoanType';
import { LoanProduct } from './pages/masters/LoanProduct/LoanProduct';
import { LoanPurpose } from './pages/masters/LoanPurpose/LoanPurpose';
import { LoanTransactionType } from './pages/masters/LoanTransactionType/LoanTransactionType';
import { Gender } from './pages/masters/Gender/Gender';
import { MaritalStatus } from './pages/masters/MaritalStatus/MaritalStatus';
import { BankBranch } from './pages/masters/BankBranch/BankBranch';
import { State } from './pages/masters/State/State';
import { City } from './pages/masters/City/City';
import { EmploymentType } from './pages/masters/EmploymentType/EmploymentType';
import { Bank } from './pages/masters/Bank/Bank';
import { ChequeType } from './pages/masters/ChequeType/ChequeType';
import { ChequeStatus } from './pages/masters/ChequeStatus/ChequeStatus';
import { AccountType } from './pages/masters/AccountType/AccountType';
import { EmiDay } from './pages/masters/EmiDay/EmiDay';
import { OperationsInterestRate } from './pages/masters/OperationsInterestRate/OperationsInterestRate';
import { ChargeType } from './pages/masters/ChargeType/ChargeType';
import { ChargeCalculatedOn } from './pages/masters/ChargeCalculatedOn/ChargeCalculatedOn';
import { Country } from './pages/masters/Country/Country';
import { District } from './pages/masters/District/District';
import { EmploymentTypeDocumentMapping } from './pages/masters/EmploymentTypeDocumentMapping/EmploymentTypeDocumentMapping';
import { LoanProductVariation } from './pages/masters/LoanProductVariation/LoanProductVariation';
import { Verification } from './pages/masters/Verification/Verification';
import { Property } from './pages/masters/Property/Property';
import { PropertyUsage } from './pages/masters/PropertyUsage/PropertyUsage';
import { Education } from './pages/masters/Education/Education';
import { Religion } from './pages/masters/Religion/Religion';
import { Caste } from './pages/masters/Caste/Caste';
import { LoanProductCollateral } from './pages/masters/LoanProductCollateral/LoanProductCollateral';
import { RateOfInterest } from './pages/masters/RateOfInterest/RateOfInterest';
import { FOIR } from './pages/masters/FOIR/FOIR';
import { IndustryType } from './pages/masters/IndustryType/IndustryType';
import { LoanProductTenure } from './pages/masters/LoanProductTenure/LoanProductTenure';
import { AssessmentMethod } from './pages/masters/AssessmentMethod/AssessmentMethod';
import { PDVerificationType } from './pages/masters/PDVerificationType/PDVerificationType';
import { FieldVerificationType } from './pages/masters/FieldVerificationType/FieldVerificationType';
import { RTRNormMaster } from './pages/masters/RTRNormMaster/RTRNormMaster';
import { RTRLoanStatus } from './pages/masters/RTRLoanStatus/RTRLoanStatus';
import { HealthCheckType } from './pages/masters/HealthCheckType/HealthCheckType';
import { ProofMaster } from './pages/masters/ProofMaster/ProofMaster';
import { MortgageStatus } from './pages/masters/MortgageStatus/MortgageStatus';
import { PaymentMethod } from './pages/masters/PaymentMethod/PaymentMethod';
import { FeeMaster } from './pages/masters/FeeMaster/FeeMaster';
import { Currency } from './pages/masters/Currency/Currency';
import { DayBasis } from './pages/masters/DayBasis/DayBasis';
import { ScheduleMethod } from './pages/masters/ScheduleMethod/ScheduleMethod';
import { BPITreatment } from './pages/masters/BPITreatment/BPITreatment';
import { LoanBranch } from './pages/masters/LoanBranch/LoanBranch';
import { LoanFlag } from './pages/masters/LoanFlag/LoanFlag';
import { Division } from './pages/masters/Division/Division';
import { Frequency } from './pages/masters/Frequency/Frequency';
import { CompanyConfiguration } from './features/company/CompanyConfiguration';
import AgentCreate from './pages/Agent/AgentCreate';
import RelationshipManagerCreate from './pages/RelationshipManager/RelationshipManagerCreate';
import AMSCreate from './pages/AMS/AMSCreate';
import BackOfficeCreate from './pages/BackOffice/BackOfficeCreate';
import CreditManagerCreate from './pages/CreditManager/CreditManagerCreate';
import CreditHeadCreate from './pages/CreditHead/CreditHeadCreate';
import CustomerEdit from './pages/Customer/CustomerEdit';
import CreateUser from './pages/CreateUser/CreateUser';
import InvestorDirectory from './pages/Investor/InvestorDirectory';
import AMSDashboard from './pages/AMSDashboard/AMSDashboard';
import { Application360 } from './pages/Application360/Application360';
import { PeopleDirectoryPage } from './pages/PeopleDirectory/PeopleDirectoryPage';
import OperationsUserCreate from './pages/Operations/OperationsUserCreate';
import OperationsUsersPage from './pages/Operations/OperationsUsersPage';
import { RolesPage } from './pages/AccessControl/RolesPage';
import { RoleEditorPage } from './pages/AccessControl/RoleEditorPage';
import { StaffRolesPage } from './pages/AccessControl/StaffRolesPage';
import { MasterEditAccess } from './components/masters/MasterEditAccess';
import {
  GeneralDeviationMaster,
  CIRDeviationMaster,
  NegativeFIDeviationMaster,
} from './pages/masters/DeviationMaster/DeviationMaster';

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
