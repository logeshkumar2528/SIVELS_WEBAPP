import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import Header from '../../../back_office/src/back-office/components/Header/Header';
import { API_BASE_URL } from '../../../../Core/src/api/apiConfig';
import { getStoredRoleCode, getStoredUser, logout } from '../../../../Core/src/auth/session';
import { usePermissions } from '../../../../Core/src/auth/permissions';
import { NAV_ITEMS } from '../config/navConfig';
import { ROUTES } from '../config/routeConfig';
import OperationsSidebar from '../components/OperationsSidebar';
import { useOperationsApplication } from '../context/OperationsApplicationContext';
import './OperationsLayout.css';

export const OperationsLayoutMetadataContext = createContext(null);

function displayName(user) {
  return user?.fullName || user?.name || user?.displayName || 'Operations User';
}

function displayRole(user, roleCode) {
  if (roleCode === 'MAKER') return 'Maker';
  if (roleCode === 'CHECKER') return 'Checker';
  return String(user?.roleName || user?.role || '').replace(/^Operations\s+/i, '') || 'Operations';
}

function getEmployeeCode(user, storedUser) {
  return user?.employeeCode
    || user?.EmployeeCode
    || user?.staffCode
    || user?.StaffCode
    || storedUser?.employeeCode
    || storedUser?.EmployeeCode
    || storedUser?.staffCode
    || storedUser?.StaffCode
    || '';
}

function getOperationsUserId(profile, storedUser) {
  return profile?.operationsUserId
    || profile?.OperationsUserId
    || profile?.id
    || profile?.Id
    || storedUser?.operationsUserId
    || storedUser?.OperationsUserId
    || storedUser?.legacyId
    || storedUser?.LegacyId
    || null;
}

function EmbeddedOperationsLayout({ title, subtitle, children, profile = null, setMetadata }) {
  useEffect(() => {
    setMetadata({ title, subtitle, profile });
  }, [profile, setMetadata, subtitle, title]);

  return children;
}

export default function OperationsLayout(props) {
  const setMetadata = useContext(OperationsLayoutMetadataContext);
  if (setMetadata) return <EmbeddedOperationsLayout {...props} setMetadata={setMetadata} />;
  return <OperationsLayoutFrame {...props} />;
}

function OperationsLayoutFrame({ title, subtitle, children, profile = null }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [imageVersion, setImageVersion] = useState(null);
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { filterNav } = usePermissions();
  const {
    profile: sharedProfile,
    newApplicationCount,
    pendingApplicationCount,
    returnedApplicationCount,
    submittedToCheckerApplicationCount,
    checkerNewApplicationCount,
    checkerPendingApplicationCount,
    checkerReturnedApplicationCount,
    checkerApprovedApplicationCount,
    checkerQueueStatus,
    makerCountStatus,
    foreclosureApplicationCount,
    checkerForeclosureQueueStatus,
    checkerForeclosureApplicationCount,
  } = useOperationsApplication();
  const roleCode = getStoredRoleCode(['MAKER', 'CHECKER']);
  const storedUser = getStoredUser(['MAKER', 'CHECKER']);
  const resolvedProfile = sharedProfile && Object.keys(sharedProfile).length > 0
    ? sharedProfile
    : profile && Object.keys(profile).length > 0
      ? profile
      : storedUser;
  const employeeCode = getEmployeeCode(resolvedProfile, storedUser);
  const operationsUserId = getOperationsUserId(resolvedProfile, storedUser);
  const resolvedSubtitle = roleCode === 'CHECKER' && String(subtitle || '').toLowerCase().includes('maker')
    ? 'Operations Checker review'
    : subtitle;
  const visibleNav = filterNav(NAV_ITEMS).filter((item) => (
    (!item.makerOnly || roleCode === 'MAKER')
    && (!item.checkerOnly || roleCode === 'CHECKER')
  ));

  useEffect(() => {
    document.body.classList.toggle('body--no-scroll', sidebarOpen);
    return () => document.body.classList.remove('body--no-scroll');
  }, [sidebarOpen]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    const handleProfileImageUpdate = (event) => {
      const updatedRole = String(event.detail?.role || '').toLowerCase();
      if (!updatedRole || updatedRole.includes('operation') || updatedRole.includes('backoffice')) {
        setImageVersion(event.detail?.timestamp || Date.now());
      }
    };

    window.addEventListener('profile-image-updated', handleProfileImageUpdate);
    return () => window.removeEventListener('profile-image-updated', handleProfileImageUpdate);
  }, []);

  const handleNavigate = useCallback((route) => {
    const workflowRoutes = [
      ROUTES.MAKER_LOAN_BASIC_DETAILS,
      ROUTES.MAKER_FEES,
      ROUTES.MAKER_REPAYMENT_SCHEDULE,
      ROUTES.MAKER_COVENANTS,
      ROUTES.MAKER_MANDATE_DETAILS,
      ROUTES.MAKER_CHEQUE_DETAILS,
    ];
    navigate(search && workflowRoutes.includes(route) ? `${route}${search}` : route);
  }, [navigate, search]);

  const user = useMemo(() => ({
    id: operationsUserId,
    name: displayName(resolvedProfile),
    role: [displayRole(resolvedProfile, roleCode), employeeCode ? `Employee Code : ${employeeCode}` : ''].filter(Boolean).join('\n'),
    employeeCode,
    avatarUrl: API_BASE_URL && operationsUserId
      ? `${API_BASE_URL}/OperationsUsers/${encodeURIComponent(String(operationsUserId))}/profile-image${imageVersion ? `?v=${encodeURIComponent(String(imageVersion))}` : ''}`
      : null,
    imageRole: 'Operations',
  }), [employeeCode, imageVersion, operationsUserId, resolvedProfile, roleCode, storedUser]);

  return (
    <div className={[
      'layout',
      'operations-layout',
      roleCode === 'MAKER' ? 'operations-layout--maker' : '',
      sidebarOpen ? 'layout--sidebar-open' : '',
    ].join(' ').trim()}>
      <OperationsSidebar
        menu={visibleNav}
        activeRoute={
          pathname === ROUTES.PROFILE
            || pathname === ROUTES.MAKER_NEW_APPLICATIONS
            || pathname === ROUTES.MAKER_PENDING_APPLICATIONS
            || pathname === ROUTES.MAKER_SUBMITTED_TO_CHECKER
            || pathname === ROUTES.MAKER_RETURNED_APPLICATIONS
            || pathname === ROUTES.MAKER_FORECLOSURE
            || pathname === ROUTES.MAKER_FORECLOSURE_CALCULATION
            || pathname === ROUTES.MAKER_LOAN_BASIC_DETAILS
            || pathname === ROUTES.MAKER_FEES
            || pathname === ROUTES.MAKER_REPAYMENT_SCHEDULE
            || pathname === ROUTES.MAKER_COVENANTS
            || pathname === ROUTES.MAKER_MANDATE_DETAILS
            || pathname === ROUTES.MAKER_CHEQUE_DETAILS
            || pathname === ROUTES.CHECKER_DASHBOARD
            || pathname === ROUTES.CHECKER_NEW_APPLICATIONS
            || pathname === ROUTES.CHECKER_PENDING_APPLICATIONS
            || pathname === ROUTES.CHECKER_RETURNED_APPLICATIONS
            || pathname === ROUTES.CHECKER_APPROVED_APPLICATIONS
            || pathname === ROUTES.CHECKER_FORECLOSURE
            || pathname === ROUTES.CHECKER_LOAN_BASIC_DETAILS
            || pathname === ROUTES.CHECKER_FEES
            || pathname === ROUTES.CHECKER_REPAYMENT_SCHEDULE
            || pathname === ROUTES.CHECKER_COVENANTS
            || pathname === ROUTES.CHECKER_MANDATE_DETAILS
            || pathname === ROUTES.CHECKER_CHEQUE_DETAILS
            ? pathname
            : ROUTES.ROOT
        }
        badgeCounts={roleCode === 'MAKER'
          ? {
            newApplications: makerCountStatus === 'ready' ? newApplicationCount : null,
            pendingApplications: makerCountStatus === 'ready' ? pendingApplicationCount : null,
            submittedToCheckerApplications: makerCountStatus === 'ready' ? submittedToCheckerApplicationCount : null,
            returnedApplications: makerCountStatus === 'ready' ? returnedApplicationCount : null,
            foreclosureApplications: foreclosureApplicationCount,
          }
          : roleCode === 'CHECKER'
            ? {
              checkerNewApplications: checkerQueueStatus === 'ready' ? checkerNewApplicationCount : null,
              checkerPendingApplications: checkerQueueStatus === 'ready' ? checkerPendingApplicationCount : null,
              checkerReturnedApplications: checkerQueueStatus === 'ready' ? checkerReturnedApplicationCount : null,
              checkerApprovedApplications: checkerQueueStatus === 'ready' ? checkerApprovedApplicationCount : null,
              checkerForeclosureApplications: checkerForeclosureQueueStatus === 'ready' ? checkerForeclosureApplicationCount : null,
            }
            : {}}
        isOpen={sidebarOpen}
        onNavigate={handleNavigate}
        onClose={() => setSidebarOpen(false)}
        onLogout={() => logout()}
      />

      <div className="layout-body">
        <Header
          title={title}
          subtitle={resolvedSubtitle}
          date=""
          notificationCount={0}
          user={user}
          onMenuToggle={() => setSidebarOpen((open) => !open)}
          onNotificationsClick={() => {}}
          onUserMenuClick={() => navigate('/operations/profile')}
        />

        <main
          className={[
            'layout-content',
            'operations-content',
            pathname === ROUTES.MAKER_DASHBOARD ? 'operations-content--maker-dashboard' : '',
          ].join(' ').trim()}
          id="main-content"
          aria-label="Operations page content"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
