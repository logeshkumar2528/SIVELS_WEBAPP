import React, { lazy, Suspense } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { ROUTES } from './config/routeConfig';
import CustomerLayout from './layouts/CustomerLayout/CustomerLayout';
import Dashboard from './pages/Dashboard/Dashboard';
import './index.css';

const PendingApproval = lazy(() => import('./pages/PendingApproval/PendingApproval'));
const MyLoan = lazy(() => import('./pages/MyLoan/MyLoan'));
const EMIHistory = lazy(() => import('./pages/EMIHistory/EMIHistory'));
const Profile = lazy(() => import('./pages/Profile/Profile'));

const PageLoading = () => <div role="status" aria-live="polite">Loading…</div>;

function App() {
  return (
    <Suspense fallback={<PageLoading />}>
      <Routes>
      <Route path={ROUTES.HOME} element={<Navigate to="/login" replace />} />

      <Route element={<CustomerLayout />}>
        <Route path={ROUTES.PENDING_APPROVAL} element={<PendingApproval />} />
        <Route path={ROUTES.DASHBOARD} element={<Dashboard />} />
        <Route path={ROUTES.MY_LOAN} element={<MyLoan />} />
        <Route path={ROUTES.EMI_HISTORY} element={<EMIHistory />} />
        <Route path={ROUTES.PROFILE} element={<Profile />} />
      </Route>
      <Route path="*" element={<Navigate to={ROUTES.HOME} replace />} />
      </Routes>
    </Suspense>
  );
}

export default App;
