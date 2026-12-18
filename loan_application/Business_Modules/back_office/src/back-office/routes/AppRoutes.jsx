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
import { Routes, Route, Navigate, Outlet, useNavigate } from 'react-router-dom';
import ErrorBoundary from '../components/ErrorBoundary/ErrorBoundary';
import MainLayout, { MainLayoutMetadataContext } from '../layouts/MainLayout/MainLayout';
import ProtectedRoute from '../auth/ProtectedRoute';
import { logout } from '../../../../../Core/src/auth/session';
import { ROUTES } from '../config/routeConfig';

// Global Monitoring Pages
import Dashboard from '../pages/Dashboard/Dashboard';

// Hierarchical Drill-Down Detail Pages
const DistrictOverview = lazy(() => import('../pages/DistrictOverview/DistrictOverview'));
const RMMonitoring = lazy(() => import('../pages/RMMonitoring/RMMonitoring'));
const AgentMonitoring = lazy(() => import('../pages/AgentMonitoring/AgentMonitoring'));
const CustomerMonitoring = lazy(() => import('../pages/CustomerMonitoring/CustomerMonitoring'));
const CustomerVerification = lazy(() => import('../pages/CustomerVerification/CustomerVerification'));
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
                subtitle="Real-time monitoring of Tamil Nadu district branches, RM allocations, and loan disbursals."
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
                subtitle="Supervise active Relationship Managers, assigned field agents, and performance metrics."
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
                subtitle="Track ground-level loan sourcing agents, active applications, and conversion rates."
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
                subtitle="Track customer loan applications, verification statuses, and operational workflows."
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
                subtitle="Review completed applications and prepare documents for Credit Manager submission."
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
                subtitle="Applications the Credit Manager sent back for correction, with the remarks on what to fix."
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
