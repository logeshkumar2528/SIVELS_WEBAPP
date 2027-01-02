import React, { createContext, useContext, useEffect, useState } from "react";
import { clearSession } from "../auth/tokenStore";
import { compactSessionIdentity, getStoredUser } from "../auth/session";
import { PERMISSIONS_CHANGED_EVENT } from "../auth/permissions";

const AuthContext = createContext(null);

function readStoredUser() {
  try {
    return getStoredUser() || null;
  } catch {
    return null;
  }
}

function sameStoredUser(previous, next) {
  if (previous === next) return true;
  try {
    return JSON.stringify(previous || null) === JSON.stringify(next || null);
  } catch {
    return false;
  }
}

function persistLocalValue(key, value, { required = false } = {}) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (error) {
    if (required) {
      throw new Error('Unable to establish the authenticated session. Please try again.');
    }
    console.warn(`Unable to persist optional authentication value: ${key}`, error);
    return false;
  }
}

export const AuthProvider = ({ children }) => {
  // Initialize state using tab-aware and route-aware session resolution
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      return getStoredUser();
    } catch {
      return null;
    }
  });

  const [permissions, setPermissions] = useState(() => {
    try {
      const saved = localStorage.getItem('sivels_permissions');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  const [roles, setRoles] = useState(() => {
    try {
      const saved = localStorage.getItem('sivels_roles');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  useEffect(() => {
    const syncFromSession = () => {
      const nextUser = readStoredUser();
      setCurrentUser((previousUser) => (
        sameStoredUser(previousUser, nextUser) ? previousUser : nextUser
      ));
    };

    const handleStorage = (event) => {
      if (
        event.key === null
        || event.key === 'sivels_currentUser'
        || event.key === 'sivels_logout_event'
        || event.key?.startsWith('sivels_session_')
      ) {
        syncFromSession();
      }
    };

    window.addEventListener(PERMISSIONS_CHANGED_EVENT, syncFromSession);
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener(PERMISSIONS_CHANGED_EVENT, syncFromSession);
      window.removeEventListener('storage', handleStorage);
    };
  }, []);

  const login = (userData, backendResponse) => {
    const compactUser = compactSessionIdentity(userData);
    setCurrentUser(compactUser);

    let generatedPermissions = [];
    let userRoles = [];

    if (backendResponse) {
      if (Array.isArray(backendResponse.roles)) {
        userRoles = backendResponse.roles;
      }
      
      const menus = backendResponse.menus || [];
      menus.forEach(menu => {
        if (Array.isArray(menu.permissions)) {
          menu.permissions.forEach(perm => {
            if (menu.menuName && perm.actionType) {
              const cleanedMenuName = menu.menuName.trim();
              const cleanedActionType = perm.actionType.trim();
              generatedPermissions.push(`${cleanedMenuName}_${cleanedActionType}`);
            }
          });
        }
      });
    }

    setPermissions(generatedPermissions);
    setRoles(userRoles);
    persistLocalValue('sivels_permissions', generatedPermissions);
    persistLocalValue('sivels_roles', userRoles);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT));
    }
  };

  const logout = () => {
    setCurrentUser(null);
    setPermissions([]);
    setRoles([]);
    clearSession();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT));
    }
  };

  const hasPermission = (permission) => {
    if (!permission) return true;
    const hasAccess = permissions.includes(permission);
    return hasAccess;
  };

  const getAvailableMenus = () => {
    const menus = new Set();
    permissions.forEach(p => {
      const menuName = p.split('_')[0];
      if (menuName) menus.add(menuName);
    });
    return Array.from(menus);
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        setCurrentUser,
        permissions,
        roles,
        login,
        logout,
        hasPermission,
        getAvailableMenus
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error("useAuth must be used inside AuthProvider");
  }

  return context;
};
