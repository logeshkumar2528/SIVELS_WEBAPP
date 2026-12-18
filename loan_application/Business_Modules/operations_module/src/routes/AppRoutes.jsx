import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import ErrorBoundary from '../../../back_office/src/back-office/components/ErrorBoundary/ErrorBoundary';
import { getStoredLandingPath, getStoredRoleCode } from '../../../../Core/src/auth/session';
import OperationsDashboard from '../components/OperationsDashboard';
import OperationsGuard from '../auth/OperationsGuard';
import CheckerApplications from '../pages/Checker/CheckerApplications/CheckerApplications';
import CheckerForeclosure from '../pages/Checker/Foreclosure/CheckerForeclosure';
import NewApplications from '../pages/Maker/NewApplications/NewApplications';
import PendingApplications from '../pages/Maker/PendingApplications/PendingApplications';
import SubmittedToCheckerApplications from '../pages/Maker/SubmittedToCheckerApplications/SubmittedToCheckerApplications';
import ReturnedApplications from '../pages/Maker/ReturnedApplications/ReturnedApplications';
import Foreclosure from '../pages/Maker/Foreclosure/Foreclosure';
import ForeclosureCalculation from '../pages/Maker/Foreclosure/ForeclosureCalculation';
import LoanBasicDetails from '../pages/Maker/LoanBasicDetails/LoanBasicDetails';
import LodDetails from '../pages/Maker/LodDetails/LodDetails';
import RepaymentSchedule from '../pages/Maker/RepaymentSchedule/RepaymentSchedule';
import Fees from '../pages/Maker/Fees/Fees';
import Covenants from '../pages/Maker/Covenants/Covenants';
import MandateDetails from '../pages/Maker/MandateDetails/MandateDetails';
import ChequeDetails from '../pages/Maker/ChequeDetails/ChequeDetails';
import Profile from '../pages/Profile/Profile';
import { ROUTES } from '../config/routeConfig';
import { OperationsApplicationProvider } from '../context/OperationsApplicationContext';
import OperationsApplicationGate from '../components/OperationsApplicationGate';

function OperationsRoot() {
  const roleCode = getStoredRoleCode(['MAKER', 'CHECKER']);
  if (roleCode === 'MAKER') return <Navigate to={ROUTES.MAKER_DASHBOARD} replace />;
  if (roleCode === 'CHECKER') {
    const landingPath = getStoredLandingPath(['CHECKER']);
    const safeLandingPath = String(landingPath || '');
    return <Navigate to={safeLandingPath.startsWith('/operations/checker/') ? safeLandingPath : ROUTES.CHECKER_DASHBOARD} replace />;
  }
  return <Navigate to="/login" replace />;
}

function CheckerLanding() {
  const location = useLocation();
  const landingPath = getStoredLandingPath(['CHECKER']);
  const safeLandingPath = String(landingPath || '');
  if (location.pathname === ROUTES.CHECKER_DASHBOARD || safeLandingPath === location.pathname) {
    return <OperationsDashboard roleCode="CHECKER" />;
  }
  return <Navigate to={safeLandingPath.startsWith('/operations/checker/') ? safeLandingPath : ROUTES.CHECKER_DASHBOARD} replace />;
}

export default function AppRoutes() {
  return (
    <ErrorBoundary>
      <OperationsApplicationProvider>
        <Routes>
        <Route
          path={ROUTES.ROOT}
          element={
            <OperationsGuard allowedRoles={['MAKER', 'CHECKER']}>
              <OperationsRoot />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_DASHBOARD}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <OperationsDashboard roleCode="MAKER" />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.PROFILE}
          element={
            <OperationsGuard allowedRoles={['MAKER', 'CHECKER']}>
              <Profile />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_NEW_APPLICATIONS}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <NewApplications />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_PENDING_APPLICATIONS}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <PendingApplications />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_SUBMITTED_TO_CHECKER}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <SubmittedToCheckerApplications />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_RETURNED_APPLICATIONS}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <ReturnedApplications />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_FORECLOSURE}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <Foreclosure />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_FORECLOSURE_CALCULATION}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <ForeclosureCalculation />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_LOAN_BASIC_DETAILS}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <OperationsApplicationGate title="Loan Basic Details">
                <LoanBasicDetails />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_LOD_DETAILS}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <OperationsApplicationGate title="LOD Details">
                <LodDetails />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_FEES}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <OperationsApplicationGate title="Fees">
                <Fees />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_REPAYMENT_SCHEDULE}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <OperationsApplicationGate title="Repayment Schedule">
                <RepaymentSchedule />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_COVENANTS}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <OperationsApplicationGate title="Covenants">
                <Covenants />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_MANDATE_DETAILS}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <OperationsApplicationGate title="Mandate Details">
                <MandateDetails />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.MAKER_CHEQUE_DETAILS}
          element={
            <OperationsGuard allowedRoles={['MAKER']}>
              <OperationsApplicationGate title="Cheque Details">
                <ChequeDetails />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_DASHBOARD}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <OperationsDashboard roleCode="CHECKER" />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_NEW_APPLICATIONS}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <CheckerApplications queueKey="new" title="New Applications" />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_PENDING_APPLICATIONS}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <CheckerApplications queueKey="pending" title="Pending Applications" />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_RETURNED_APPLICATIONS}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <CheckerApplications queueKey="returned" title="Returned Applications" />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_APPROVED_APPLICATIONS}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <CheckerApplications queueKey="approved" title="Approved Applications" />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_FORECLOSURE}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <CheckerForeclosure />
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_LOAN_BASIC_DETAILS}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <OperationsApplicationGate title="Loan Basic Details">
                <LoanBasicDetails />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_LOD_DETAILS}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <OperationsApplicationGate title="LOD Details">
                <LodDetails />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_FEES}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <OperationsApplicationGate title="Fees">
                <Fees />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_REPAYMENT_SCHEDULE}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <OperationsApplicationGate title="Repayment Schedule">
                <RepaymentSchedule />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_COVENANTS}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <OperationsApplicationGate title="Covenants">
                <Covenants />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_MANDATE_DETAILS}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <OperationsApplicationGate title="Mandate Details">
                <MandateDetails />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path={ROUTES.CHECKER_CHEQUE_DETAILS}
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <OperationsApplicationGate title="Cheque Details">
                <ChequeDetails />
              </OperationsApplicationGate>
            </OperationsGuard>
          }
        />
        <Route
          path="/operations/*"
          element={
            <OperationsGuard allowedRoles={['CHECKER']}>
              <CheckerLanding />
            </OperationsGuard>
          }
        />
        <Route path="*" element={<Navigate to={ROUTES.ROOT} replace />} />
        </Routes>
      </OperationsApplicationProvider>
    </ErrorBoundary>
  );
}
