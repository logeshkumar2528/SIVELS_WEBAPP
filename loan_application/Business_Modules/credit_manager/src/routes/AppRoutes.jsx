/**
 * AppRoutes.jsx
 * --------------------
 * Centralised route declarations for the Credit Manager module.
 * Mirrors the Back Office AppRoutes: protected routes wrapped in MainLayout,
 * a dedicated logout route, and root/fallback redirects.
 */

import React, { lazy, Suspense } from 'react';
import { Routes, Route, Navigate, Outlet, useNavigate } from 'react-router-dom';
import ErrorBoundary from '../../../back_office/src/back-office/components/ErrorBoundary/ErrorBoundary';
import MainLayout, { MainLayoutMetadataContext } from '../layouts/MainLayout';
import ProtectedRoute from '../auth/ProtectedRoute';
import { logout } from '../../../../Core/src/auth/session';
import { ROUTES } from '../config/routeConfig';
const GuarantorDetailsPage = lazy(() => import('../../../back_office/src/back-office/pages/GuarantorDetails/GuarantorDetailsPage'));

import Dashboard from '../pages/Dashboard';
const ReceivedApplications = lazy(() => import('../pages/ReceivedApplications'));
const PendingReview = lazy(() => import('../pages/PendingReview'));
const EscalatedApplications = lazy(() => import('../pages/EscalatedApplications'));
const WaitingApplications = lazy(() => import('../pages/WaitingApplications'));
const ApprovedApplications = lazy(() => import('../pages/ApprovedApplications'));
const RejectedApplications = lazy(() => import('../pages/RejectedApplications'));
const Reports = lazy(() => import('../pages/Reports'));
const ApplicationReview = lazy(() => import('../pages/ApplicationReview'));
const MyProfile = lazy(() => import('../pages/MyProfile'));
const PageLoading = () => <div role="status" aria-live="polite">Loading…</div>;

function LayoutWrapper({ children, title, subtitle }) {
  return (
    <MainLayout title={title} subtitle={subtitle}>
      <Suspense fallback={<PageLoading />}>
        {children}
      </Suspense>
    </MainLayout>
  );
}

function PersistentCreditManagerLayout() {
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

const PAGES = [
  {
    path: ROUTES.DASHBOARD,
    title: 'Credit Manager Dashboard',
    subtitle: 'Overview of loan applications received from the Back Office for credit review.',
    element: <Dashboard />,
  },
  {
    path: ROUTES.RECEIVED,
    title: 'Received Applications',
    subtitle: 'All applications submitted to the Credit Manager by the Back Office.',
    element: <ReceivedApplications />,
  },
  {
    path: ROUTES.PENDING,
    title: 'Pending Review',
    subtitle: 'Applications awaiting Credit Manager review and decision.',
    element: <PendingReview />,
  },
  {
    path: ROUTES.ESCALATED,
    title: 'Forwarded to Me',
    subtitle: 'Applications another role forwarded to your role for a decision.',
    element: <EscalatedApplications />,
  },
  {
    path: ROUTES.WAITING,
    title: 'Waiting for Another Role',
    subtitle: 'Applications you forwarded that are waiting for the approving authority.',
    element: <WaitingApplications />,
  },
  {
    path: ROUTES.APPROVED,
    title: 'Approved Applications',
    subtitle: 'Applications approved by the Credit Manager.',
    element: <ApprovedApplications />,
  },
  {
    path: ROUTES.REJECTED,
    title: 'Rejected Applications',
    subtitle: 'Applications rejected during credit review.',
    element: <RejectedApplications />,
  },
  {
    path: ROUTES.REPORTS,
    title: 'Reports',
    subtitle: 'Credit review summary across all received applications.',
    element: <Reports />,
  },
  {
    path: ROUTES.PROFILE,
    title: 'Credit Manager Profile',
    subtitle: 'Account credentials and access details.',
    element: <MyProfile />,
  },
];

export default function AppRoutes() {
  return (
    <ErrorBoundary>
      <Routes>
        <Route path="/" element={<Navigate to={ROUTES.DASHBOARD} replace />} />

        <Route element={<ProtectedRoute><PersistentCreditManagerLayout /></ProtectedRoute>}>
          {PAGES.map(({ path, title, subtitle, element }) => (
            <Route
              key={path}
              path={path}
              element={
                <ProtectedRoute>
                  <LayoutWrapper title={title} subtitle={subtitle}>
                    {element}
                  </LayoutWrapper>
                </ProtectedRoute>
              }
            />
          ))}
        </Route>

        {/* Full-screen workspace, same as the Back Office Customer Verification route */}
        <Route
          path={ROUTES.APPLICATION_REVIEW}
          element={
            <ProtectedRoute>
              <ApplicationReview />
            </ProtectedRoute>
          }
        />

        <Route
          path={ROUTES.GUARANTOR_DETAILS}
          element={
            <ProtectedRoute>
              <Suspense fallback={<PageLoading />}>
                <GuarantorDetailsPage viewerRole="CreditManager" />
              </Suspense>
            </ProtectedRoute>
          }
        />

        <Route path={ROUTES.LOGOUT} element={<LogoutHandler />} />

        <Route path="*" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
      </Routes>
    </ErrorBoundary>
  );
}
