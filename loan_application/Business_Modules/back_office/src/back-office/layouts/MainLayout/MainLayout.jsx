/**
 * MainLayout
 * --------------------
 * Purpose:
 *   The structural backbone of the entire Back Office module.
 *   Every page renders inside this layout — never standalone.
 *
 * Responsibilities:
 *   - Render Sidebar, Header, and the page content area.
 *   - Own and control sidebar open/close state (layout state only).
 *   - Derive the active route from the router and pass it to Sidebar.
 *   - Compute today's date string and pass it to Header.
 *   - Handle navigation callback and pass it down to Sidebar.
 *   - Prevent body scroll when the mobile sidebar overlay is open.
 *   - Memoised callbacks prevent unnecessary child re-renders.
 *
 * Props:
 *   title             {string}   — Page heading passed to Header
 *   subtitle          {string}   — Page subheading passed to Header
 *   badgeCounts       {Object}   — Nav badge counts passed to Sidebar
 *   user              {Object}   — { name, role, avatarUrl } passed to Header
 *   notificationCount {number}   — Bell badge count passed to Header
 *   onNotificationsClick {Function} — Notification bell click handler
 *   onUserMenuClick      {Function} — User dropdown click handler
 *   children          {ReactNode} — Page content rendered inside <main>
 *
 * Architecture rules:
 *   - No business state — only sidebarOpen.
 *   - Dashboard must NOT know Sidebar or Header exist.
 *   - Pages render only their own content as `children`.
 *   - useNavigate and useLocation are used here (layout infrastructure only).
 */

import { createContext, useState, useCallback, useContext, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

import Sidebar from '../../components/Sidebar/Sidebar';
import Header  from '../../components/Header/Header';
import { NAV_ITEMS } from '../../config/navConfig';
import { useCustomerQueue } from '../../hooks/useCustomerQueue';
import { useCreditReturns } from '../../hooks/useCreditReturns';
import { removeBackOfficeAuth } from '../../auth/authStorage';
import { usePermissions } from '../../../../../../Core/src/auth/permissions';
import './MainLayout.css';

export const MainLayoutMetadataContext = createContext(null);

/* ==========================================
   DATE HELPER
   Formats today's date for the Header display.
   e.g. "05 Jun 2025"
========================================== */
function formatHeaderDate(date) {
  return date.toLocaleDateString('en-IN', {
    day:   '2-digit',
    month: 'short',
    year:  'numeric',
  });
}

/* ==========================================
   MAINLAYOUT
========================================== */
function EmbeddedMainLayout({ title, subtitle, children, setMetadata }) {
  useEffect(() => {
    setMetadata({ title, subtitle });
  }, [setMetadata, subtitle, title]);

  return children;
}

function MainLayout(props) {
  const setMetadata = useContext(MainLayoutMetadataContext);
  if (setMetadata) return <EmbeddedMainLayout {...props} setMetadata={setMetadata} />;
  return <MainLayoutFrame {...props} />;
}

function MainLayoutFrame({
  title                = '',
  subtitle             = '',
  badgeCounts          = {},
  user                 = { name: '', role: '' },
  notificationCount    = 0,
  onNotificationsClick,
  onUserMenuClick,
  children,
}) {
  /* ------------------------------------------
     Layout state — ONLY sidebarOpen lives here
  ------------------------------------------ */
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const { roleName, filterNav } = usePermissions();

  /* ------------------------------------------
     Router hooks — layout infrastructure
  ------------------------------------------ */
  const navigate    = useNavigate();
  const { pathname } = useLocation();

  /* ------------------------------------------
     Prevent body scroll when overlay is open
  ------------------------------------------ */
  useEffect(() => {
    document.body.classList.toggle('body--no-scroll', sidebarOpen);
    return () => document.body.classList.remove('body--no-scroll');
  }, [sidebarOpen]);

  /* ------------------------------------------
     Close sidebar on route change (mobile UX)
  ------------------------------------------ */
  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  /* ------------------------------------------
     Memoised callbacks
     Prevent re-renders of memoised children
     (Sidebar, Header) when layout re-renders.
  ------------------------------------------ */
  const handleMenuToggle = useCallback(() => {
    setSidebarOpen((prev) => !prev);
  }, []);

  const handleSidebarClose = useCallback(() => {
    setSidebarOpen(false);
  }, []);

  const handleNavigate = useCallback((route) => {
    navigate(route);
  }, [navigate]);

  const getCurrentUser = useCallback(() => {
    try {
      // 1. Priority 1: Back Office account data
      const boDataRaw = localStorage.getItem('backOfficeData');
      if (boDataRaw) {
        const bo = JSON.parse(boDataRaw);
        if (bo && typeof bo === 'object') {
          const boId = bo.backOfficeId || bo.id || bo.userId || localStorage.getItem('backOfficeId') || null;
          return {
            id: boId,
            backOfficeId: boId,
            name: bo.fullName || bo.name || 'Back Office Executive',
            role: bo.role || 'Operations Team',
            employeeCode: bo.employeeCode || bo.backOfficeCode || '',
            avatarUrl: bo.avatarUrl || bo.profileImageUrl || null,
          };
        }
      }

      // 2. Priority 2: Back Office auth session
      const authRaw = localStorage.getItem('backOfficeAuth');
      if (authRaw) {
        const auth = JSON.parse(authRaw);
        if (auth && typeof auth === 'object') {
          const boId = auth.id || auth.backOfficeId || localStorage.getItem('backOfficeId') || null;
          return {
            id: boId,
            backOfficeId: boId,
            name: auth.name || auth.fullName || 'Back Office Executive',
            role: auth.role || 'Operations Team',
            avatarUrl: auth.avatarUrl || null,
          };
        }
      }

      // 3. Priority 3: sivels_currentUser ONLY if role === "BackOffice" / "Operations"
      const userRaw = localStorage.getItem('sivels_currentUser');
      if (userRaw) {
        const parsed = JSON.parse(userRaw);
        if (parsed && typeof parsed === 'object') {
          const roleStr = String(parsed.role || '').toLowerCase();
          const isBackOffice =
            roleStr.includes('backoffice') ||
            roleStr.includes('back_office') ||
            roleStr.includes('back office') ||
            roleStr.includes('operations');

          if (isBackOffice) {
            const boId = parsed.backOfficeId || parsed.id || parsed.userId || localStorage.getItem('backOfficeId') || null;
            return {
              id: boId,
              backOfficeId: boId,
              name: parsed.fullName || parsed.name || 'Back Office Executive',
              role: parsed.role || 'Operations Team',
              avatarUrl: parsed.avatarUrl || parsed.profileImageUrl || null,
            };
          }
        }
      }

      // 4. Default Fallback
      const boId = localStorage.getItem('backOfficeId') || null;
      return {
        id: boId,
        backOfficeId: boId,
        name: 'Back Office Executive',
        role: 'Operations Team',
        avatarUrl: null,
      };
    } catch {
      const boId = localStorage.getItem('backOfficeId') || null;
      return {
        id: boId,
        backOfficeId: boId,
        name: 'Back Office Executive',
        role: 'Operations Team',
        avatarUrl: null,
      };
    }
  }, []);

  /* ------------------------------------------
     Computed values
  ------------------------------------------ */
  const { customers, rmsCount, agentsCount, districtsCount } = useCustomerQueue();
  const { returnedApplications } = useCreditReturns(customers);
  const liveBadgeCounts = useMemo(() => {
    const customerMonitoring = customers.length;
    const submitToCredit = customers.filter((c) => Boolean(c.isCreditReady || c.isUnderwritingReady)).length;
    return {
      districtOverview: districtsCount,
      rmMonitoring: rmsCount,
      agentMonitoring: agentsCount,
      customerMonitoring,
      submitToCredit,
      returnedByCredit: returnedApplications.length,
      ...badgeCounts,
    };
  }, [customers, rmsCount, agentsCount, districtsCount, returnedApplications.length, badgeCounts]);

  const todayDate = formatHeaderDate(new Date());
  const fallbackUser = getCurrentUser();
  const resolvedUser = {
    ...fallbackUser,
    ...(user?.name ? user : {}),
    id: user?.id || user?.backOfficeId || fallbackUser.id,
    name: user?.name || fallbackUser.name,
    role: user?.role || roleName || fallbackUser.role,
    avatarUrl: user?.avatarUrl || fallbackUser.avatarUrl,
  };

  return (
    <div className={['layout', sidebarOpen ? 'layout--sidebar-open' : ''].join(' ').trim()}>

      {/* ========== SIDEBAR ========== */}
      <Sidebar
        menu={filterNav(NAV_ITEMS)}
        activeRoute={pathname}
        badgeCounts={liveBadgeCounts}
        isOpen={sidebarOpen}
        onNavigate={handleNavigate}
        onClose={handleSidebarClose}
        onLogout={removeBackOfficeAuth}
      />

      {/* ========== BODY (Header + Content) ========== */}
      <div className="layout-body">

        {/* ---- Sticky Header ---- */}
        <Header
          title={title}
          subtitle={subtitle}
          date={todayDate}
          notificationCount={notificationCount}
          user={resolvedUser}
          onMenuToggle={handleMenuToggle}
          onNotificationsClick={onNotificationsClick}
          onUserMenuClick={onUserMenuClick}
        />

        {/* ---- Scrollable Page Content ---- */}
        <main
          className="layout-content"
          id="main-content"
          aria-label="Page content"
        >
          {children}
        </main>

      </div>

    </div>
  );
}

export default MainLayout;
