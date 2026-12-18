import { lazy, Suspense, useEffect, useState } from 'react';
import { Routes, Route, Navigate, Outlet } from 'react-router-dom';
import ErrorBoundary from '../components/ErrorBoundary/ErrorBoundary';
import MainLayout, { MainLayoutMetadataContext } from '../layouts/MainLayout/MainLayout';
import { ROUTES } from '../config/routeConfig';
import Dashboard from '../pages/Dashboard/Dashboard';
import { logout } from '../../../../../Core/src/auth/session';

const NewInvestment = lazy(() => import('../pages/NewInvestment/NewInvestment'));
const CustomerAllocations = lazy(() => import('../pages/CustomerAllocations/CustomerAllocations'));
const Profile = lazy(() => import('../pages/Profile/Profile'));
const PageLoading = () => <div role="status" aria-live="polite">Loading…</div>;

function LogoutRoute() {
  useEffect(() => {
    logout();
  }, []);
  return null;
}

function PersistentInvestorLayout() {
  const [metadata, setMetadata] = useState({ title: '', subtitle: '' });

  return (
    <MainLayout title={metadata.title} subtitle={metadata.subtitle}>
      <MainLayoutMetadataContext.Provider value={setMetadata}>
        <Suspense fallback={<PageLoading />}>
          <Outlet />
        </Suspense>
      </MainLayoutMetadataContext.Provider>
    </MainLayout>
  );
}

export default function AppRoutes() {
  return (
    <ErrorBoundary>
      <Routes>
        {/* Root redirects directly to Dashboard */}
        <Route path="/" element={<Navigate to={ROUTES.DASHBOARD} replace />} />

        <Route element={<PersistentInvestorLayout />}>
        <Route
          path={ROUTES.DASHBOARD}
          element={
            <MainLayout title="Investor Dashboard" subtitle="Overview of your investments and earnings">
              <Dashboard />
            </MainLayout>
          }
        />

        <Route
          path={ROUTES.NEW_INVESTMENT}
          element={
            <MainLayout title="New Investment" subtitle="Configure and allocate funds across loan categories">
              <NewInvestment />
            </MainLayout>
          }
        />

        <Route
          path={ROUTES.CUSTOMER_ALLOCATION}
          element={
            <MainLayout title="Customer Allocation" subtitle="View and manage allocated customer loans">
              <CustomerAllocations />
            </MainLayout>
          }
        />

        <Route
          path={ROUTES.PROFILE}
          element={
            <MainLayout title="Investor Profile" subtitle="Account details, security settings, and activity">
              <Profile />
            </MainLayout>
          }
        />

        </Route>

        <Route path={ROUTES.LOGOUT} element={<LogoutRoute />} />

        {/* Fallback 404 -> Dashboard */}
        <Route path="*" element={<Navigate to={ROUTES.DASHBOARD} replace />} />
      </Routes>
    </ErrorBoundary>
  );
}
