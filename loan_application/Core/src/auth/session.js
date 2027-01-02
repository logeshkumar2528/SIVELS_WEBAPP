import axiosInstance from '../api/axiosInstance';
import { resolveApiUrl } from '../api/apiConfig';
import { LOGIN_PATH, navigation } from './authEvents';
import { PERMISSIONS_CHANGED_EVENT } from './permissions';
import {
  clearSession,
  getAccessToken,
  getRefreshToken,
  getTabRole,
  setTabRole,
  TAB_ROLE_KEY,
  TAB_USER_KEY,
} from './tokenStore';
import {
  AGENT_DASHBOARD,
  AMS_DASHBOARD,
  BACKOFFICE_DASHBOARD,
  CREDIT_MANAGER_DASHBOARD,
  CUSTOMER_DASHBOARD,
  MASTER_DASHBOARD,
  RM_DASHBOARD,
} from '../services/moduleDetectionService';

export const CURRENT_USER_KEY = 'sivels_currentUser';

/**
 * roleCode → legacy role name (what the modules already check in sivels_currentUser.role),
 * default landing page and the verify-otp response property that holds the account record.
 */
export const ROLE_CONFIG = {
  MASTER_ADMIN: { legacyRole: 'Master', landingPath: MASTER_DASHBOARD, accountKey: 'staff' },
  AMS: { legacyRole: 'AMS', landingPath: AMS_DASHBOARD, accountKey: 'ams' },
  RM: { legacyRole: 'RM', landingPath: RM_DASHBOARD, accountKey: 'rm' },
  AGENT: { legacyRole: 'Agent', landingPath: AGENT_DASHBOARD, accountKey: 'agent' },
  BACK_OFFICE: { legacyRole: 'BackOffice', landingPath: BACKOFFICE_DASHBOARD, accountKey: 'backOffice' },
  CREDIT_MANAGER: { legacyRole: 'CreditManager', landingPath: CREDIT_MANAGER_DASHBOARD, accountKey: 'creditManager' },
  // Credit Head uses the Credit Manager module.
  CREDIT_HEAD: { legacyRole: 'CreditManager', landingPath: CREDIT_MANAGER_DASHBOARD, accountKey: 'creditHead' },
  MAKER: { legacyRole: 'OperationsMaker', landingPath: '/operations/maker-dashboard', accountKey: 'staff' },
  // Checker landing is supplied by the backend; do not invent a default path.
  CHECKER: { legacyRole: 'OperationsChecker', landingPath: null, accountKey: 'staff' },
  INVESTOR: { legacyRole: 'Investor', landingPath: '/investors', accountKey: 'investor' },
  CUSTOMER: { legacyRole: 'Customer', landingPath: CUSTOMER_DASHBOARD, accountKey: 'customer' },
};

const ROLE_NAME_TO_CODE = {
  masteradmin: 'MASTER_ADMIN',
  master: 'MASTER_ADMIN',
  ams: 'AMS',
  rm: 'RM',
  agent: 'AGENT',
  backoffice: 'BACK_OFFICE',
  creditmanager: 'CREDIT_MANAGER',
  credithead: 'CREDIT_HEAD',
  maker: 'MAKER',
  operationsmaker: 'MAKER',
  checker: 'CHECKER',
  operationschecker: 'CHECKER',
  investor: 'INVESTOR',
  customer: 'CUSTOMER',
};

// URL prefixes served by a module (see vite.config.js / worker.js).
const SERVED_PATH_PREFIXES = [
  '/Agent', '/backoffice', '/investors', '/rm', '/client', '/dashboard', '/my-loan',
  '/emi-history', '/profile', '/credit', '/company', '/master',
  '/operations',
];

export function normalizeRoleCode(roleCode, roleName) {
  const code = String(roleCode || '').trim().toUpperCase();
  if (ROLE_CONFIG[code]) return code;
  const key = String(roleName || '').replace(/[\s_-]/g, '').toLowerCase();
  return ROLE_NAME_TO_CODE[key] || null;
}

function isServedPath(path) {
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//')) return false;
  return SERVED_PATH_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`)
  );
}

export function resolveLandingPath(roleCode, landingPath) {
  if (isServedPath(landingPath)) return landingPath;
  return ROLE_CONFIG[roleCode]?.landingPath || LOGIN_PATH;
}

// Authentication storage is an identity cache, not an account-response cache.
// Keep the aliases consumed by the modules, but never carry nested account data,
// documents, images or customer collections into localStorage/sessionStorage.
const SESSION_IDENTITY_FIELDS = [
  'id', 'Id', 'userId', 'UserId', 'staffId', 'StaffId', 'staffCode', 'StaffCode',
  'employeeCode', 'EmployeeCode', 'agentId', 'AgentId', 'AgentID', 'agentID',
  'agentCode', 'AgentCode', 'rmId', 'RMId', 'RmId', 'rmid', 'rmID', 'rmCode',
  'amsId', 'AmsId', 'amsCode', 'AmsCode', 'backOfficeId', 'BackOfficeId', 'backOfficeCode',
  'creditManagerId',
  'CreditManagerId', 'creditHeadId', 'CreditHeadId', 'operationsUserId',
  'OperationsUserId', 'operationsUserCode', 'OperationsUserCode', 'makerId', 'checkerId',
  'makerCode', 'checkerCode', 'creditManagerCode', 'CreditManagerCode',
  'creditHeadCode', 'CreditHeadCode', 'investorCode', 'InvestorCode',
  'customerCode', 'CustomerCode', 'customerId', 'CustomerId', 'agentCustomerId',
  'AgentCustomerId', 'investorId', 'InvestorId', 'fullName', 'FullName', 'name',
  'Name', 'role', 'Role', 'roleCode', 'roleName', 'roleId', 'RoleId', 'userRole',
  'legacyId', 'legacyType', 'mobileNumber', 'MobileNumber', 'mobile', 'Mobile',
  'phone', 'Phone', 'phoneNumber', 'email', 'Email', 'emailAddress',
  'EmailAddress', 'branch', 'Branch', 'branchName', 'BranchName', 'branchId',
  'department', 'Department', 'departmentCode', 'dashboardType', 'landingPath',
  'code', 'Code', 'address', 'Address', 'dateJoined', 'DateJoined', 'joinedDate',
  'JoinedDate', 'createdAt', 'dateOfBirth', 'DateOfBirth', 'dob', 'DOB',
  'gender', 'Gender', 'genderId', 'GenderId', 'genderName', 'GenderName',
  'isActive', 'IsActive', 'status', 'Status', 'isAuthenticated', 'loginTimestamp',
  'rmType', 'userType', 'country', 'Country', 'countryId', 'CountryId', 'state', 'State',
  'stateId', 'StateId', 'district', 'District', 'districtId', 'DistrictId', 'city', 'City',
  'cityId', 'CityId', 'pincode', 'Pincode', 'pinCode', 'PinCode', 'postalCode',
  'PostalCode', 'bankAccountNumber', 'ifscCode',
];

function copyScalarFields(...sources) {
  const identity = {};
  for (const source of sources) {
    if (!source || typeof source !== 'object') continue;
    SESSION_IDENTITY_FIELDS.forEach((field) => {
      const value = source[field];
      if (
        value !== undefined
        && value !== null
        && (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
      ) {
        identity[field] = value;
      }
    });
  }
  const permissions = sources.find((source) => Array.isArray(source?.permissions))?.permissions;
  if (Array.isArray(permissions)) {
    identity.permissions = permissions.filter(
      (permission) => typeof permission === 'string' || typeof permission === 'number'
    );
  }
  return identity;
}

function compactRoleIdentity(roleCode, ...sources) {
  return copyScalarFields(...sources, ROLE_CONFIG[roleCode] || {});
}

export function compactSessionIdentity(userData = {}) {
  const roleCode = normalizeRoleCode(userData.roleCode, userData.role);
  if (!roleCode) return copyScalarFields(userData);
  return {
    ...compactRoleIdentity(roleCode, userData),
    ...(userData.role ? { role: userData.role } : {}),
    roleCode,
    ...(userData.landingPath ? { landingPath: resolveLandingPath(roleCode, userData.landingPath) } : {}),
  };
}

export function getStoredUser(allowedRoles = []) {
  const normAllowed = Array.isArray(allowedRoles)
    ? allowedRoles.map((r) => String(r).trim().toUpperCase()).filter(Boolean)
    : [];

  // Priority 1: Current tab sessionStorage
  try {
    if (typeof sessionStorage !== 'undefined') {
      const tabRaw = sessionStorage.getItem(TAB_USER_KEY);
      if (tabRaw) {
        const parsedTab = JSON.parse(tabRaw);
        if (parsedTab && typeof parsedTab === 'object') {
          const roleCode = normalizeRoleCode(parsedTab.roleCode, parsedTab.role);
          if (normAllowed.length === 0 || (roleCode && normAllowed.includes(roleCode))) {
            return compactRoleIdentity(roleCode || normalizeRoleCode(parsedTab.roleCode, parsedTab.role), parsedTab);
          }
        }
      }
    }
  } catch {}

  // Priority 2: Role-scoped localStorage for allowed roles
  if (normAllowed.length > 0) {
    for (const r of normAllowed) {
      try {
        const roleRaw = localStorage.getItem(`sivels_session_${r}`);
        if (roleRaw) {
          const parsed = JSON.parse(roleRaw);
          if (parsed && typeof parsed === 'object') {
            // Hydrate current tab sessionStorage
            if (typeof sessionStorage !== 'undefined') {
              sessionStorage.setItem(TAB_USER_KEY, JSON.stringify(parsed));
              sessionStorage.setItem(TAB_ROLE_KEY, r);
            }
            const roleCode = normalizeRoleCode(parsed.roleCode, parsed.role) || r;
            return compactRoleIdentity(roleCode, parsed);
          }
        }
      } catch {}
    }

    // Role-specific legacy caches fallback
    for (const r of normAllowed) {
      try {
        if (r === 'AGENT') {
          const raw = localStorage.getItem('agentData');
          if (raw) {
            const agent = JSON.parse(raw);
            if (agent && typeof agent === 'object') {
              return compactRoleIdentity('AGENT', agent, { role: 'Agent', roleCode: 'AGENT', landingPath: AGENT_DASHBOARD });
            }
          }
        } else if (r === 'RM') {
          const raw = localStorage.getItem('rmData');
          if (raw) {
            const rm = JSON.parse(raw);
            if (rm && typeof rm === 'object') {
              return compactRoleIdentity('RM', rm, { role: 'RM', roleCode: 'RM', landingPath: RM_DASHBOARD });
            }
          }
        } else if (r === 'BACK_OFFICE') {
          const raw = localStorage.getItem('backOfficeData') || localStorage.getItem('backOfficeAuth');
          if (raw) {
            const bo = JSON.parse(raw);
            if (bo && typeof bo === 'object') {
              return compactRoleIdentity('BACK_OFFICE', bo, { role: 'BackOffice', roleCode: 'BACK_OFFICE', landingPath: BACKOFFICE_DASHBOARD });
            }
          }
        } else if (r === 'MASTER_ADMIN' || r === 'AMS') {
          const raw = localStorage.getItem('masterData') || (r === 'AMS' ? localStorage.getItem('amsData') : null);
          if (raw) {
            const m = JSON.parse(raw);
            if (m && typeof m === 'object') {
              return compactRoleIdentity(r, m, {
                role: r === 'AMS' ? 'AMS' : 'Master',
                roleCode: r,
                landingPath: r === 'AMS' ? AMS_DASHBOARD : MASTER_DASHBOARD,
              });
            }
          }
        } else if (r === 'CUSTOMER') {
          const raw = localStorage.getItem('customerData');
          if (raw) {
            const c = JSON.parse(raw);
            if (c && typeof c === 'object') {
              return compactRoleIdentity('CUSTOMER', c, { role: 'Customer', roleCode: 'CUSTOMER', landingPath: CUSTOMER_DASHBOARD });
            }
          }
        } else if (r === 'CREDIT_MANAGER' || r === 'CREDIT_HEAD') {
          const raw = localStorage.getItem('creditManagerData') || localStorage.getItem('creditManagerAuth');
          if (raw) {
            const cm = JSON.parse(raw);
            if (cm && typeof cm === 'object') {
              return compactRoleIdentity(r, cm, {
                role: cm.role || 'CreditManager',
                roleCode: cm.roleCode || r,
                roleName: cm.roleName || cm.role || 'CreditManager',
                landingPath: CREDIT_MANAGER_DASHBOARD,
              });
            }
          }
        }
      } catch {}
    }
  }

  // Priority 3: Fallback to global sivels_currentUser ONLY if it matches allowedRoles (or no allowedRoles filter)
  try {
    const raw = localStorage.getItem(CURRENT_USER_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object') {
      const roleCode = normalizeRoleCode(parsed.roleCode, parsed.role);
      if (normAllowed.length === 0 || (roleCode && normAllowed.includes(roleCode))) {
        const roleCode = normalizeRoleCode(parsed.roleCode, parsed.role);
        return roleCode ? compactRoleIdentity(roleCode, parsed) : parsed;
      }
    }
    return null;
  } catch {
    return null;
  }
}

export function getStoredRoleCode(allowedRoles = []) {
  // 1. Check tab role
  const tabRole = getTabRole();
  const normTabRole = tabRole ? String(tabRole).trim().toUpperCase() : null;
  const normAllowed = Array.isArray(allowedRoles)
    ? allowedRoles.map((r) => String(r).trim().toUpperCase()).filter(Boolean)
    : [];

  if (normTabRole && (normAllowed.length === 0 || normAllowed.includes(normTabRole))) {
    return normTabRole;
  }

  // 2. Derive from getStoredUser(allowedRoles)
  const user = getStoredUser(allowedRoles);
  return user ? normalizeRoleCode(user.roleCode, user.role) : null;
}

export function getStoredLandingPath(allowedRoles = []) {
  const user = getStoredUser(allowedRoles);
  const roleCode = user ? normalizeRoleCode(user.roleCode, user.role) : null;
  return roleCode ? resolveLandingPath(roleCode, user.landingPath) : LOGIN_PATH;
}

function setItem(key, value) {
  localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
}

function trySetItem(key, value) {
  try {
    setItem(key, value);
    return true;
  } catch (error) {
    console.warn(`Unable to persist optional session value: ${key}`, error);
    return false;
  }
}

function compactRmIdentity(account = {}, userData = {}) {
  const identity = copyScalarFields(account, userData);

  const resolvedRmId = account.rmId ?? account.RMId ?? account.RmId ?? account.id ?? userData.rmId ?? userData.id;
  if (resolvedRmId !== undefined && resolvedRmId !== null && resolvedRmId !== '') {
    identity.rmId = resolvedRmId;
  }

  const permissions = account.permissions ?? userData.permissions;
  if (Array.isArray(permissions)) {
    identity.permissions = permissions.filter(
      (permission) => typeof permission === 'string' || typeof permission === 'number'
    );
  }

  return identity;
}

function toPositiveNumber(value) {
  const num = Number(value);
  return value !== null && value !== undefined && value !== '' && Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Builds the sivels_currentUser object for a successful verify-otp response.
 * Returns null when the response does not carry a recognised role.
 */
export function buildLoginUser(result, mobileNumber) {
  const roleCode = normalizeRoleCode(result?.roleCode, result?.role);
  if (!roleCode) return null;
  const config = ROLE_CONFIG[roleCode];
  const account = result[config.accountKey] || result.staff || {};
  const backendRole = result?.role || config.legacyRole;
  const fullName = result?.fullName || result?.name || account.fullName || account.name;

  const accountFields = compactRoleIdentity(roleCode, account, result);

  return {
    ...accountFields,
    mobileNumber,
    ...(fullName ? { fullName } : {}),
    role: backendRole,
    roleCode,
    ...roleDetails(result),
    staffId: result.staffId ?? null,
    staffCode: result.staffCode ?? account.staffCode ?? account.employeeCode ?? null,
    userId: result.userId ?? account.userId ?? null,
    landingPath: resolveLandingPath(roleCode, result.landingPath),
  };
}

// roleCode stays the base (system) role used for routing; roleId/roleName name the actual role.
function roleDetails(result) {
  return {
    ...(result?.roleId != null ? { roleId: result.roleId } : {}),
    ...(result?.roleName ? { roleName: result.roleName } : {}),
    ...(result?.staffCode ? { staffCode: result.staffCode } : {}),
    ...(result?.departmentCode ? { departmentCode: result.departmentCode } : {}),
    ...(result?.dashboardType ? { dashboardType: result.dashboardType } : {}),
    ...(result?.legacyType ? { legacyType: result.legacyType } : {}),
    ...(result?.legacyId != null ? { legacyId: result.legacyId } : {}),
    ...(Array.isArray(result?.permissions)
      ? { permissions: result.permissions.filter((permission) => typeof permission === 'string' || typeof permission === 'number') }
      : {}),
  };
}

/**
 * Writes the per-role localStorage keys each module reads (agentData, rmId, backOfficeAuth, …)
 * in the same shape the modules have always used. Returns the page to redirect to.
 */
export function persistRoleSession(result, userData) {
  const persistedUser = compactSessionIdentity(userData);
  const { roleCode, mobileNumber } = persistedUser;
  const config = ROLE_CONFIG[roleCode];
  const rawAccount = result[config.accountKey] || result.staff || {};
  const account = compactRoleIdentity(roleCode, rawAccount, result, persistedUser);

  const touchedKeys = [
    TAB_USER_KEY, TAB_ROLE_KEY, `sivels_session_${roleCode}`, CURRENT_USER_KEY,
    'agentData', 'agentId', 'rmData', 'rmId', 'amsData', 'amsId', 'customerData',
    'customerId', 'masterData', 'backOfficeData', 'backOfficeId', 'backOfficeAuth',
    'creditManagerData', 'creditManagerId', 'creditManagerAuth',
  ];
  const previous = new Map();
  touchedKeys.forEach((key) => {
    try {
      previous.set(`local:${key}`, localStorage.getItem(key));
      if (typeof sessionStorage !== 'undefined') previous.set(`session:${key}`, sessionStorage.getItem(key));
    } catch {}
  });
  const rollback = () => {
    touchedKeys.forEach((key) => {
      try {
        const localValue = previous.get(`local:${key}`);
        if (localValue === null) localStorage.removeItem(key);
        else if (localValue !== undefined) localStorage.setItem(key, localValue);
        if (typeof sessionStorage !== 'undefined') {
          const sessionValue = previous.get(`session:${key}`);
          if (sessionValue === null) sessionStorage.removeItem(key);
          else if (sessionValue !== undefined) sessionStorage.setItem(key, sessionValue);
        }
      } catch {}
    });
  };

  // Tab-scoped persistence
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(TAB_USER_KEY, JSON.stringify(persistedUser));
      sessionStorage.setItem(TAB_ROLE_KEY, roleCode);
    }
  } catch {}

  // Role-scoped persistent storage. RM identity is already projected above, so
  // these keys never receive document/image/customer-list payloads.
  try {
    if (!trySetItem(`sivels_session_${roleCode}`, persistedUser)) {
      throw new Error('Unable to establish the authenticated session. Please try again.');
    }
    if (!trySetItem(CURRENT_USER_KEY, persistedUser)) {
      throw new Error('Unable to establish the authenticated session. Please try again.');
    }

  switch (roleCode) {
    case 'AGENT': {
      trySetItem('agentData', account);
      const agentId = account.agentId ?? account.AgentId ?? account.id;
      if (agentId) trySetItem('agentId', String(agentId));
      break;
    }
    case 'RM': {
      // rmData is a compatibility key used by RM identity fallbacks. It is
      // intentionally nonessential once the authenticated session keys exist.
      trySetItem('rmData', account);
      const rmId = account.rmId ?? account.RMId ?? account.id;
      if (rmId) trySetItem('rmId', String(rmId));
      break;
    }
    case 'AMS': {
      trySetItem('amsData', account);
      const amsId = account.amsId ?? account.AmsId ?? account.id;
      if (amsId) trySetItem('amsId', String(amsId));
      break;
    }
    case 'CUSTOMER': {
      trySetItem('customerData', account);
      const customerId = account.agentCustomerId ?? account.customerId ?? account.id;
      if (customerId) trySetItem('customerId', String(customerId));
      break;
    }
    case 'MASTER_ADMIN': {
      trySetItem('masterData', account);
      break;
    }
    case 'BACK_OFFICE': {
      const boId = account.backOfficeId ?? account.BackOfficeId ?? account.id ?? result.userId;
      trySetItem('backOfficeData', account);
      if (boId) trySetItem('backOfficeId', String(boId));
      trySetItem('backOfficeAuth', {
        isAuthenticated: true,
        backOfficeId: boId ? Number(boId) : null,
        id: boId ? Number(boId) : null,
        name: account.fullName || account.name || '',
        role: account.role || 'BackOffice',
        mobile: mobileNumber,
        loginTimestamp: new Date().toISOString(),
      });
      break;
    }
    case 'CREDIT_MANAGER':
    case 'CREDIT_HEAD': {
      const cmId =
        account.creditManagerId ?? account.CreditManagerId ?? account.creditHeadId ?? result.legacyId ?? account.id ?? result.staffId;
      const uId = toPositiveNumber(result.userId ?? account.userId);
      const creditManagerData = {
        ...compactRoleIdentity(roleCode, account, persistedUser),
        ...(cmId && account.creditManagerId == null ? { creditManagerId: cmId } : {}),
        ...(uId ? { userId: uId } : {}),
      };

      trySetItem('creditManagerData', compactRoleIdentity(roleCode, creditManagerData));
      if (cmId) trySetItem('creditManagerId', String(cmId));
      trySetItem('creditManagerAuth', {
        isAuthenticated: true,
        creditManagerId: cmId ? Number(cmId) : null,
        userId: uId,
        staffId: persistedUser.staffId ?? null,
        staffCode: persistedUser.staffCode || '',
        role: persistedUser.role || result.role || config.legacyRole,
        roleCode,
        roleId: persistedUser.roleId ?? null,
        roleName: persistedUser.roleName || result.roleName || persistedUser.role || result.role || config.legacyRole,
        departmentCode: persistedUser.departmentCode || '',
        legacyType: persistedUser.legacyType || result.legacyType || '',
        legacyId: persistedUser.legacyId ?? result.legacyId ?? null,
        creditManagerCode: persistedUser.staffCode || account.creditManagerCode || account.code || '',
        fullName: account.fullName || account.name || persistedUser.fullName || result.fullName || result.name || 'Credit Manager',
        mobileNumber,
        emailAddress: account.emailAddress || account.email || '',
        branch: account.branch || '',
        permissions: persistedUser.permissions,
        loginTimestamp: new Date().toISOString(),
      });
      trySetItem(CURRENT_USER_KEY, compactRoleIdentity(roleCode, {
        ...creditManagerData,
        userId: uId,
        role: persistedUser.role || result.role || config.legacyRole,
        roleCode,
        roleName: persistedUser.roleName || result.roleName || persistedUser.role || result.role || config.legacyRole,
        ...roleDetails(persistedUser),
        staffId: persistedUser.staffId ?? result.staffId ?? null,
        landingPath: persistedUser.landingPath,
        mobileNumber,
      }));
      break;
    }
    default:
      break;
    }
  } catch (error) {
    rollback();
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT));
    }
    throw error;
  }

  window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT));
  return persistedUser.landingPath;
}

/**
 * GET /auth/me and refresh the stored identity. Resolves to the normalised roleCode,
 * or null when the backend did not return a recognised role.
 */
export async function restoreSession(allowedRoles = []) {
  const normalizedAllowedRoles = Array.isArray(allowedRoles)
    ? allowedRoles.map((role) => String(role).trim().toUpperCase()).filter(Boolean)
    : [];
  const requestAccessToken = getAccessToken();
  const requestRefreshToken = getRefreshToken();
  const requestTabRole = getTabRole();
  const response = await axiosInstance.get('/auth/me');
  const me = response?.data || {};
  const roleCode = normalizeRoleCode(me.roleCode, me.role);
  const currentAccessToken = getAccessToken();
  const currentRefreshToken = getRefreshToken();
  const currentTabRole = getTabRole();

  // Do not let a late /auth/me response overwrite a newer login, refresh or role switch.
  if (
    currentAccessToken !== requestAccessToken
    || currentRefreshToken !== requestRefreshToken
    || currentTabRole !== requestTabRole
  ) {
    return getStoredRoleCode(normalizedAllowedRoles);
  }

  if (!roleCode) {
    clearSession();
    return null;
  }

  // Validate the route role before writing any tab or global authenticated identity.
  if (normalizedAllowedRoles.length > 0 && !normalizedAllowedRoles.includes(roleCode)) {
    clearSession();
    return null;
  }

  const existing = getStoredUser(allowedRoles) || {};
  const backendRole = me.role || ROLE_CONFIG[roleCode].legacyRole;
  const merged = compactRoleIdentity(roleCode, existing, me, {
    role: backendRole,
    roleCode,
    ...roleDetails(me),
    mobileNumber: me.mobileNumber ?? existing.mobileNumber,
  });
  if (me.staffId != null) merged.staffId = me.staffId;
  if (me.staffCode != null) merged.staffCode = me.staffCode;
  if (me.fullName || me.name) merged.fullName = me.fullName || me.name;
  if (me.legacyId != null) merged.legacyId = me.legacyId;
  if ((roleCode === 'CREDIT_MANAGER' || roleCode === 'CREDIT_HEAD') && (me.legacyId != null || me.creditManagerId != null || me.creditHeadId != null)) {
    merged.creditManagerId = me.legacyId ?? me.creditManagerId ?? me.creditHeadId;
  }
  if (me.roleName) merged.roleName = me.roleName;
  else if (!merged.roleName) merged.roleName = backendRole;
  if (me.landingPath) merged.landingPath = resolveLandingPath(roleCode, me.landingPath);

  const persistedIdentity = {
    ...compactSessionIdentity(merged),
    role: backendRole,
    roleCode,
    roleName: merged.roleName,
    mobileNumber: merged.mobileNumber,
    landingPath: merged.landingPath,
    ...(Array.isArray(merged.permissions) ? { permissions: merged.permissions } : {}),
  };

  const restoreKeys = [TAB_USER_KEY, TAB_ROLE_KEY, `sivels_session_${roleCode}`, CURRENT_USER_KEY];
  const restorePrevious = new Map();
  restoreKeys.forEach((key) => {
    try {
      restorePrevious.set(`local:${key}`, localStorage.getItem(key));
      if (typeof sessionStorage !== 'undefined') restorePrevious.set(`session:${key}`, sessionStorage.getItem(key));
    } catch {}
  });
  try {
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(TAB_USER_KEY, JSON.stringify(persistedIdentity));
      sessionStorage.setItem(TAB_ROLE_KEY, roleCode);
    }
    if (!trySetItem(`sivels_session_${roleCode}`, persistedIdentity)) {
      throw new Error('Unable to restore the authenticated session. Please try again.');
    }
    if (!trySetItem(CURRENT_USER_KEY, persistedIdentity)) {
      throw new Error('Unable to restore the authenticated session. Please try again.');
    }
  } catch (error) {
    restoreKeys.forEach((key) => {
      try {
        const localValue = restorePrevious.get(`local:${key}`);
        if (localValue === null) localStorage.removeItem(key);
        else if (localValue !== undefined) localStorage.setItem(key, localValue);
        if (typeof sessionStorage !== 'undefined') {
          const sessionValue = restorePrevious.get(`session:${key}`);
          if (sessionValue === null) sessionStorage.removeItem(key);
          else if (sessionValue !== undefined) sessionStorage.setItem(key, sessionValue);
        }
      } catch {}
    });
    throw error;
  }
  if (roleCode === 'RM') {
    // Preserve the existing RM compatibility fallback, but keep it projected.
    trySetItem('rmData', compactRoleIdentity('RM', me, persistedIdentity));
  }
  window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT));
  return roleCode;
}

let logoutPromise = null;

/** Revokes the refresh token on the server (errors ignored), clears the session and opens /login. */
export function logout(options) {
  if (!logoutPromise) {
    logoutPromise = performLogout(options).finally(() => {
      logoutPromise = null;
    });
  }
  return logoutPromise;
}

async function performLogout({ allDevices = false } = {}) {
  const refreshToken = getRefreshToken();
  const accessToken = getAccessToken();
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 5000) : null;

  try {
    await fetch(resolveApiUrl('/auth/logout'), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(allDevices ? { refreshToken, allDevices: true } : { refreshToken }),
      signal: controller?.signal,
    });
  } catch {
    // Logout must always complete locally.
  } finally {
    if (timer) clearTimeout(timer);
  }

  clearSession();
  window.dispatchEvent(new CustomEvent(PERMISSIONS_CHANGED_EVENT));
  navigation.replace(LOGIN_PATH);
}
