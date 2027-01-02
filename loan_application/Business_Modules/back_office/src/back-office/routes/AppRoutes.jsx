/**
 * AppRoutes.jsx
 * --------------------
 * Purpose:
 *   Centralised route declarations for the Back Office module.
 *
 * Responsibilities:
 *   - Map every path constant to its page component.
 *   - Guard private operational routes using ProtectedRoute.
 *   - Render Login view for unauthenticated users.
 *   - Wrap authenticated routes inside MainLayout via LayoutWrapper.
 *   - Provide clean top-level title and subtitle metadata to Header.
 *   - Redirect root and fallback paths smoothly.
 */

import React, { lazy, Suspense } from 'react';
import { Routes, Route, Navigate, Outlet, useNavigate, useLocation, useParams, useSearchParams } from 'react-router-dom';
import ErrorBoundary from '../components/ErrorBoundary/ErrorBoundary';
import MainLayout, { MainLayoutMetadataContext } from '../layouts/MainLayout/MainLayout';
import ProtectedRoute from '../auth/ProtectedRoute';
import { logout } from '../../../../../Core/src/auth/session';
import { ROUTES, buildRoute } from '../config/routeConfig';

// Global Monitoring Pages
import Dashboard from '../pages/Dashboard/Dashboard';

// Hierarchical Drill-Down Detail Pages
const DistrictOverview = lazy(() => import('../pages/DistrictOverview/DistrictOverview'));
const RMMonitoring = lazy(() => import('../pages/RMMonitoring/RMMonitoring'));
const AgentMonitoring = lazy(() => import('../pages/AgentMonitoring/AgentMonitoring'));
const CustomerMonitoring = lazy(() => import('../pages/CustomerMonitoring/CustomerMonitoring'));
const CustomerVerification = lazy(() => import('../pages/CustomerVerification/CustomerVerification'));
const GuarantorDetailsPage = lazy(() => import('../pages/GuarantorDetails/GuarantorDetailsPage'));
const GuarantorWizard = lazy(() => import('../pages/Guarantor/GuarantorWizard'));
const SubmitToCredit = lazy(() => import('../pages/SubmitToCredit/SubmitToCredit'));
const SubmitToCreditDetail = lazy(() => import('../pages/SubmitToCredit/SubmitToCreditDetail'));
const ReturnedByCredit = lazy(() => import('../pages/ReturnedByCredit/ReturnedByCredit'));
const Profile = lazy(() => import('../pages/Profile/Profile'));
const PdfView = lazy(() => import('../../../../rm_modules/src/pages/PdfView/PdfView'));
const ApplicationDraftProvider = lazy(() => import('../../../../rm_modules/src/state/ApplicationDraftContext').then((module) => ({ default: module.ApplicationDraftProvider })));
const DistrictDetail = lazy(() => import('../pages/DistrictDetail/DistrictDetail'));
const RMDetail = lazy(() => import('../pages/RMDetail/RMDetail'));
const AgentDetail = lazy(() => import('../pages/AgentDetail/AgentDetail'));
const PageLoading = () => <div role="status" aria-live="polite">Loading…</div>;

function GuarantorWizardRoute() {
  const navigate = useNavigate();
  const location = useLocation();
  const { customerId } = useParams();
  const [searchParams] = useSearchParams();
  const productId = searchParams.get('applicationProductDetailsId');
  const readOnly = searchParams.get('mode') === 'view';
  const returnTo = location.state?.returnTo;
  const hasUntrustedGuarantorId = searchParams.has('guarantorId');
  React.useEffect(() => {
    if (hasUntrustedGuarantorId) {
      const wizardRoute = buildRoute.guarantorWizard(customerId, productId);
      const safeRoute = readOnly ? `${wizardRoute}${wizardRoute.includes('?') ? '&' : '?'}mode=view` : wizardRoute;
      navigate(safeRoute, { replace: true, state: { returnTo } });
    }
  }, [customerId, hasUntrustedGuarantorId, navigate, productId, readOnly, returnTo]);
  if (hasUntrustedGuarantorId) return <PageLoading />;
  return (
    <GuarantorWizard
      agentCustomerId={customerId}
      applicationProductDetailsId={productId}
      readOnly={readOnly}
      onBack={() => navigate(returnTo || buildRoute.customerVerification(customerId, productId), { replace: true, state: { guarantorVerificationChanged: true } })}
    />
  );
}

/**
 * LayoutWrapper
 * Uniformly wraps authenticated page components inside MainLayout and connects navigation callbacks.
 */
function LayoutWrapper({ children, title, subtitle }) {
  const navigate = useNavigate();
  return (
    <MainLayout
      title={title}
      subtitle={subtitle}
      onUserMenuClick={() => navigate(ROUTES.PROFILE)}
      onNotificationsClick={() => {}}
    >
      <Suspense fallback={<PageLoading />}>
        {children}
      </Suspense>
    </MainLayout>
  );
}

function PersistentBackOfficeLayout() {
  const [metadata, setMetadata] = React.useState({ title: '', subtitle: '' });
  const navigate = useNavigate();

  return (
    <MainLayout
      title={metadata.title}
      subtitle={metadata.subtitle}
      onUserMenuClick={() => navigate(ROUTES.PROFILE)}
      onNotificationsClick={() => {}}
    >
      <MainLayoutMetadataContext.Provider value={setMetadata}>
        <Outlet />
      </MainLayoutMetadataContext.Provider>
    </MainLayout>
  );
}

/**
 * LogoutHandler
 * Revokes the session, clears all login keys and redirects to /login.
 */
function LogoutHandler() {
  React.useEffect(() => {
    logout();
  }, []);

  return null;
}

export default function AppRoutes() {
  return (
    <ErrorBoundary>
      <Routes>
        {/* ---- Root & Base Redirects ---- */}
        <Route path="/" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
        <Route path="/backoffice" element={<Navigate to={ROUTES.DASHBOARD} replace />} />

        <Route
          element={(
            <ProtectedRoute>
              <PersistentBackOfficeLayout />
            </ProtectedRoute>
          )}
        >
        {/* ---- Back Office Dashboard (Protected) ---- */}
        <Route
          path={ROUTES.DASHBOARD}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="Back Office Dashboard"
                subtitle="Monitor district operations, relationship managers, agents, and customer portfolios."
              >
                <Dashboard />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        {/* ---- District Overview (Global - Protected) ---- */}
        <Route
          path={ROUTES.DISTRICTS}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="District Overview"
              >
                <DistrictOverview />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        {/* ---- District Detail (Hierarchy Flow - Protected) ---- */}
        <Route
          path={ROUTES.DISTRICT_DETAIL}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="District Operations"
                subtitle="District branch metrics, Relationship Manager allocations, and portfolio performance."
              >
                <DistrictDetail />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        {/* ---- RM Monitoring (Global - Protected) ---- */}
        <Route
          path={ROUTES.RMS}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="RM Monitoring"
              >
                <RMMonitoring />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        {/* ---- RM Detail (Hierarchy Flow - Protected) ---- */}
        <Route
          path={ROUTES.RM_DETAIL}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="Relationship Manager Details"
                subtitle="RM branch supervision, assigned field agents network, and target metrics."
              >
                <RMDetail />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        {/* ---- Agent Monitoring (Global - Protected) ---- */}
        <Route
          path={ROUTES.AGENTS}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="Agent Monitoring"
              >
                <AgentMonitoring />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        {/* ---- Agent Detail (Hierarchy Flow - Protected) ---- */}
        <Route
          path={ROUTES.AGENT_DETAIL}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="Field Agent Operations"
                subtitle="Field agent portfolio, sourced customer applications, and KYC verification queue."
              >
                <AgentDetail />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        {/* ---- Customer Monitoring (Global Queue - Protected) ---- */}
        <Route
          path={ROUTES.CUSTOMERS}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="Customer Monitoring"
              >
                <CustomerMonitoring />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        </Route>

        {/* ---- Customer Verification Workspace (Dedicated Full-Page Layout - Protected) ---- */}
        <Route
          path={ROUTES.CUSTOMER_VERIFICATION}
          element={
            <ProtectedRoute>
              <Suspense fallback={<PageLoading />}>
                <CustomerVerification />
              </Suspense>
            </ProtectedRoute>
          }
        />

        <Route
          path={ROUTES.GUARANTOR_DETAILS}
          element={
            <ProtectedRoute>
              <Suspense fallback={<PageLoading />}>
                <GuarantorDetailsPage viewerRole="BackOffice" />
              </Suspense>
            </ProtectedRoute>
          }
        />

        <Route
          path={ROUTES.GUARANTOR_WIZARD}
          element={
            <ProtectedRoute>
              <Suspense fallback={<PageLoading />}>
                <GuarantorWizardRoute />
              </Suspense>
            </ProtectedRoute>
          }
        />

        {/* ---- Completed Application View Form (Read-Only - Protected) ---- */}
        <Route
          path={ROUTES.CUSTOMER_VIEW_FORM}
          element={
            <ProtectedRoute>
              <Suspense fallback={<PageLoading />}>
                <ApplicationDraftProvider>
                  <PdfView />
                </ApplicationDraftProvider>
              </Suspense>
            </ProtectedRoute>
          }
        />

        <Route
          element={(
            <ProtectedRoute>
              <PersistentBackOfficeLayout />
            </ProtectedRoute>
          )}
        >

        {/* ---- Submit to Credit Manager (Queue - Protected) ---- */}
        <Route
          path={ROUTES.SUBMIT_TO_CREDIT}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="Submit to Credit Manager"
              >
                <SubmitToCredit />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        {/* ---- Submit to Credit Manager Detail (Review & Documents - Protected) ---- */}
        <Route
          path={ROUTES.SUBMIT_TO_CREDIT_DETAIL}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="Application Review & Documents"
                subtitle="Review submitted loan application form and Back Office verification report before submission."
              >
                <SubmitToCreditDetail />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        {/* ---- Returned by Credit Manager (Queue - Protected) ---- */}
        <Route
          path={ROUTES.RETURNED_BY_CREDIT}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="Returned by Credit Manager"
              >
                <ReturnedByCredit />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        {/* ---- Profile & System Account (Protected) ---- */}
        <Route
          path={ROUTES.PROFILE}
          element={
            <ProtectedRoute>
              <LayoutWrapper
                title="Back Office Profile"
                subtitle="Operational credentials, assigned regional permissions, and system settings."
              >
                <Profile />
              </LayoutWrapper>
            </ProtectedRoute>
          }
        />

        </Route>

        {/* ---- Logout Handler Route ---- */}
        <Route
          path={ROUTES.LOGOUT}
          element={
            <LogoutHandler />
          }
        />

        {/* ---- Catch-all Fallback ---- */}
        <Route path="*" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
      </Routes>
    </ErrorBoundary>
  );
}
