import { createContext, useState, useCallback, useContext, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';

import Sidebar from '../../components/Sidebar/Sidebar';
import Header from '../../components/Header/Header';
import { NAV_ITEMS } from '../../config/navConfig';
import { useRmDashboardData } from '../../hooks/useRmDashboardData';
import { PERMISSIONS_CHANGED_EVENT, usePermissions } from '../../../../../Core/src/auth/permissions';
import { getAccessToken } from '../../../../../Core/src/auth/tokenStore';
import { resolveCurrentRmProfileWithStatus } from '../../services/rmSharedDataService';
import '../../styles/variables.css';
import '../../styles/listingPages.css';
import './MainLayout.css';

export const MainLayoutMetadataContext = createContext(null);
export const RmDashboardDataContext = createContext(null);

function firstUsableId(...values) {
  return values.find((value) => {
    const normalized = String(value ?? '').trim().toLowerCase();
    return normalized && !['0', 'null', 'undefined', 'nan'].includes(normalized);
  }) || null;
}

function resolveRmId(record, fallbackId = null) {
  return firstUsableId(
    record?.rmId,
    record?.RMId,
    record?.RmId,
    record?.rmid,
    record?.rmID,
    fallbackId,
  );
}

function getRmSessionSignature(record) {
  const rawRole = String(record?.roleCode || record?.role || '').trim().toLowerCase();
  const normalizedRole = rawRole.includes('relationship') || rawRole === 'rm' ? 'rm' : rawRole;
  return [
    normalizedRole,
    resolveRmId(record, typeof localStorage !== 'undefined' ? localStorage.getItem('rmId') : null),
  ].map((value) => String(value ?? '').trim().toLowerCase()).join(':');
}

function isRmSessionStorageEvent(event) {
  if (!event || event.type !== 'storage') return true;
  return (
    event.key === null ||
    event.key === 'sivels_currentUser' ||
    event.key === 'sivels_logout_event' ||
    event.key?.startsWith('sivels_session_') ||
    event.key === 'rmData' ||
    event.key === 'rmId'
  );
}

const MAX_IDENTITY_RECOVERY_RETRIES = 2;

function formatHeaderDate(date) {
  return date.toLocaleDateString('en-IN', {
    day:   '2-digit',
    month: 'short',
    year:  'numeric',
  });
}

function EmbeddedMainLayout({ title, subtitle, children, setMetadata }) {
  useEffect(() => {
    setMetadata((current) => ({
      ...(current || {}),
      title,
      subtitle,
    }));
  }, [setMetadata, subtitle, title]);

  return children;
}

function MainLayout(props) {
  const setMetadata = useContext(MainLayoutMetadataContext);
  if (setMetadata) return <EmbeddedMainLayout {...props} setMetadata={setMetadata} />;
  return <MainLayoutFrame {...props} />;
}

function MainLayoutFrame({
  title = '',
  subtitle = '',
  headerContent = null,
  user = { name: 'Rajesh Kumar', role: 'Relationship Manager' },
  notificationCount = 3,
  onNotificationsClick,
  onUserMenuClick,
  children,
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const getCurrentUser = useCallback(() => {
    try {
      // 1. Priority 1: rmData
      const rmDataRaw = localStorage.getItem('rmData');
      if (rmDataRaw) {
        const rm = JSON.parse(rmDataRaw);
        if (rm && typeof rm === 'object') {
          const rmId = resolveRmId(rm, localStorage.getItem('rmId'));
          return {
            id: rmId,
            rmId: rmId,
            name: rm.fullName || rm.name || 'Relationship Manager',
            role: rm.role || 'Relationship Manager',
            avatarUrl: null,
          };
        }
      }

      // 2. Priority 2: sivels_currentUser ONLY if role === 'RM' / Relationship Manager
      const raw = localStorage.getItem('sivels_currentUser');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const roleStr = String(parsed.role || '').toLowerCase();
          if (roleStr.includes('rm') || roleStr.includes('relationship')) {
            const rmId = resolveRmId(parsed, localStorage.getItem('rmId'));
            return {
              id: rmId,
              rmId: rmId,
              name: parsed.fullName || parsed.name || 'Relationship Manager',
              role: parsed.role || 'Relationship Manager',
              avatarUrl: null,
            };
          }
        }
      }

      // 3. Fallback
      const rmId = localStorage.getItem('rmId') || null;
      return {
        id: rmId,
        rmId: rmId,
        name: 'Relationship Manager',
        role: 'Relationship Manager',
        avatarUrl: null,
      };
    } catch {
      const rmId = localStorage.getItem('rmId') || null;
      return {
        id: rmId,
        rmId: rmId,
        name: 'Relationship Manager',
        role: 'Relationship Manager',
        avatarUrl: null,
      };
    }
  }, []);
  const [currentUser, setCurrentUser] = useState(() => getCurrentUser());
  const [rmIdentity, setRmIdentity] = useState(null);
  // The persistent RM frame owns the single dashboard data lifecycle. Pages
  // consume this context so the sidebar and dashboard never maintain separate
  // loading states or refresh listeners.
  const dashboardData = useRmDashboardData();
  const { badgeCounts } = dashboardData;
  const { roleName, filterNav } = usePermissions();
  const menu = filterNav(NAV_ITEMS);

  useEffect(() => {
    document.body.classList.toggle('body--no-scroll', sidebarOpen);
    return () => document.body.classList.remove('body--no-scroll');
  }, [sidebarOpen]);

  useEffect(() => {
    setSidebarOpen(false);
  }, [pathname]);

  useEffect(() => {
    const handleSessionChange = (event) => {
      if (!isRmSessionStorageEvent(event)) return;

      const nextUser = getCurrentUser();
      const sessionChanged = getRmSessionSignature(currentUser) !== getRmSessionSignature(nextUser);
      if (sessionChanged) setRmIdentity(null);
      setCurrentUser(nextUser);
    };
    window.addEventListener('storage', handleSessionChange);
    window.addEventListener(PERMISSIONS_CHANGED_EVENT, handleSessionChange);
    return () => {
      window.removeEventListener('storage', handleSessionChange);
      window.removeEventListener(PERMISSIONS_CHANGED_EVENT, handleSessionChange);
    };
  }, [currentUser, getCurrentUser]);

  useEffect(() => {
    let active = true;
    let retryTimer = null;
    let retryCount = 0;
    const sessionSignature = getRmSessionSignature(currentUser);

    const isCurrentSession = () => (
      active &&
      getRmSessionSignature(getCurrentUser()) === sessionSignature
    );

    const resolveIdentity = () => {
      if (!active) return;

      resolveCurrentRmProfileWithStatus().then((result) => {
        if (!isCurrentSession()) return;

        if (result?.identity) {
          setRmIdentity(result.identity);
          return;
        }

        const canRecover = Boolean(result?.retryable) && Boolean(getAccessToken());
        if (canRecover && retryCount < MAX_IDENTITY_RECOVERY_RETRIES) {
          const delay = 250 * (retryCount + 1);
          retryCount += 1;
          retryTimer = window.setTimeout(resolveIdentity, delay);
          return;
        }

        // A transient failure is allowed to leave the last validated identity
        // visible. An authoritative unmatched/failed identity clears it.
        if (!result?.retryable) setRmIdentity(null);
      });
    };

    resolveIdentity();
    return () => {
      active = false;
      if (retryTimer) window.clearTimeout(retryTimer);
    };
  }, [currentUser, getCurrentUser]);

  const handleMenuToggle = useCallback(() => {
    setSidebarOpen((prev) => !prev);
  }, []);

  const handleSidebarClose = useCallback(() => {
    setSidebarOpen(false);
  }, []);

  const handleNavigate = useCallback((route) => {
    navigate(route);
  }, [navigate]);

  const todayDate = formatHeaderDate(new Date());
  const fallbackUser = getCurrentUser();
  const resolvedRmId = rmIdentity?.rmId || resolveRmId(user, resolveRmId(currentUser, fallbackUser?.rmId));
  const resolvedUser = {
    ...fallbackUser,
    ...(currentUser || {}),
    ...(user?.name && user.name !== 'Rajesh Kumar' ? user : {}),
    id: resolvedRmId,
    rmId: resolvedRmId,
    name: (user?.name && user.name !== 'Rajesh Kumar' ? user.name : null) || currentUser?.name || fallbackUser?.name,
    role: (user?.role && user.role !== 'Relationship Manager' ? user.role : null) || roleName || currentUser?.role || fallbackUser?.role,
    avatarUrl: null,
  };

  return (
    <RmDashboardDataContext.Provider value={dashboardData}>
    <div className={['layout', sidebarOpen ? 'layout--sidebar-open' : ''].join(' ').trim()}>
      <Sidebar
        menu={menu}
        activeRoute={pathname}
        badgeCounts={badgeCounts}
        isOpen={sidebarOpen}
        onNavigate={handleNavigate}
        onClose={handleSidebarClose}
      />

      <div className="layout-body">
        <Header
          title={title}
          subtitle={subtitle}
          headerContent={headerContent}
          date={todayDate}
          notificationCount={notificationCount}
          user={resolvedUser}
          onMenuToggle={handleMenuToggle}
          onNotificationsClick={onNotificationsClick}
          onUserMenuClick={onUserMenuClick}
        />

        <main className="layout-content" id="main-content" aria-label="Page content">
          {children}
        </main>
      </div>
    </div>
    </RmDashboardDataContext.Provider>
  );
}

export default MainLayout;
