import { useState, useRef, useEffect } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { 
  ChevronDown, Menu, X, Search, Check, Database,
  Percent, Type, Users, Network, FileText,
  CreditCard, Package, Target, Repeat, User, Heart, Building, 
  Map, Building2, Briefcase, Landmark, Globe, MapPin, Link, 
  Layers, ShieldCheck, Home, Key, GraduationCap, Star, Contact, Shield, TrendingUp, LogOut, ArrowLeft,
  Factory, Clock, Calculator, UserCheck, FileSpreadsheet, Activity, FileCheck, ShieldAlert,
  Wallet, Flag, Receipt, Coins, CalendarDays
} from 'lucide-react';
import { MasterModal } from '../masters/MasterModal/MasterModal';
import { logout } from '../../../../Core/src/auth/session';
import { usePermissions } from '../../../../Core/src/auth/permissions';
import './Navbar.css';

const MASTERS_MENU = [
  { label: 'Interest Type', path: '/masters/interest-type', icon: Percent },
  { label: 'Title', path: '/masters/title', icon: Type },
  { label: 'Relationship', path: '/masters/relationship', icon: Users },
  { label: 'Sourcing Channel', path: '/masters/sourcing-channel', icon: Network },
  { label: 'Document Type', path: '/masters/document-type', icon: FileText },
  { label: 'Customer Document Type', path: '/masters/customer-document-type', icon: FileCheck },
  { label: 'Loan Type', path: '/masters/loan-type', icon: CreditCard },
  { label: 'Loan Product', path: '/masters/loan-product', icon: Package },
  { label: 'Loan Transaction Type', path: '/masters/loan-transaction-type', icon: Repeat },
  { label: 'Gender', path: '/masters/gender', icon: User },
  { label: 'Marital Status', path: '/masters/marital-status', icon: Heart },
  { label: 'State', path: '/masters/state', icon: Map },
  { label: 'City', path: '/masters/city', icon: Building2 },
  { label: 'Employment Type', path: '/masters/employment-type', icon: Briefcase },
  { label: 'Bank', path: '/masters/bank', icon: Landmark },
  { label: 'Cheque Type', path: '/masters/cheque-type', icon: FileText },
  { label: 'Cheque Status', path: '/masters/cheque-status', icon: FileCheck },
  { label: 'Account Type', path: '/masters/account-type', icon: Landmark },
  { label: 'Country', path: '/masters/country', icon: Globe },
  { label: 'District', path: '/masters/district', icon: MapPin },
  { label: 'Employment Doc Mapping', path: '/masters/employment-type-document-mapping', icon: Link },
  { label: 'Loan Product Variation', path: '/masters/loan-product-variation', icon: Layers },
  { label: 'Verification', path: '/masters/verification', icon: ShieldCheck },
  { label: 'Verification Sections', path: '/masters/verification-section', icon: ShieldCheck },
  { label: 'Property', path: '/masters/property', icon: Home },
  { label: 'Property Usage', path: '/masters/property-usage', icon: Key },
  { label: 'Education', path: '/masters/education', icon: GraduationCap },
  { label: 'Religion', path: '/masters/religion', icon: Star },
  { label: 'Caste', path: '/masters/caste', icon: Contact },
  { label: 'Loan Product Collateral', path: '/masters/loan-product-collateral', icon: Shield },
  { label: 'Rate Of Interest', path: '/masters/rate-of-interest', icon: TrendingUp },
  { label: 'FOIR', path: '/masters/foir', icon: Percent },
  { label: 'Industry Type', path: '/masters/industry-type', icon: Factory },
  { label: 'Loan Product Tenure', path: '/masters/loan-product-tenure', icon: Clock },
  { label: 'Assessment Method', path: '/masters/assessment-method', icon: Calculator },
  { label: 'PD Verification Type', path: '/masters/pd-verification-type', icon: UserCheck },
  { label: 'Field Verification Type', path: '/masters/field-verification-type', icon: ShieldCheck },
  { label: 'FI Question Master', path: '/masters/field-verification-field', icon: FileText },
  { label: 'FI Photo Type Master', path: '/masters/field-verification-photo-type', icon: FileCheck },
  { label: 'RTR Norm Master', path: '/masters/rtr-norm-master', icon: FileSpreadsheet },
  { label: 'RTR Loan Status', path: '/masters/rtr-loan-status', icon: FileSpreadsheet },
  { label: 'Health Check Type', path: '/masters/health-check-type', icon: Activity },
  { label: 'Proof Master', path: '/masters/proof-master', icon: FileCheck },
  { label: 'Mortgage Status', path: '/masters/mortgage-status', icon: ShieldCheck },
  { label: 'Payment Method', path: '/masters/payment-method', icon: Wallet },
  { label: 'Fee Master', path: '/masters/fee-master', icon: Receipt },
  { label: 'Currency', path: '/masters/currency', icon: Coins },
  { label: 'Day Basis', path: '/masters/day-basis', icon: CalendarDays },
  { label: 'EMI Day', path: '/masters/emi-day', icon: CalendarDays },
  { label: 'Ops Interest Rate', path: '/masters/operations-interest-rate', icon: Percent },
  { label: 'Charge Type', path: '/masters/charge-type', icon: Percent },
  { label: 'Charge Calculated On', path: '/masters/charge-calculated-on', icon: Calculator },
  { label: 'Schedule Method', path: '/masters/schedule-method', icon: Layers },
  { label: 'BPI Treatment', path: '/masters/bpi-treatment', icon: Percent },
  { label: 'Loan Branch', path: '/masters/loan-branch', icon: Building2 },
  { label: 'Loan Flag', path: '/masters/loan-flag', icon: Flag },
  { label: 'Division', path: '/masters/division', icon: Building2 },
  { label: 'Frequency', path: '/masters/frequency', icon: Repeat },
  { label: 'Deviation List', path: '/masters/deviation-list', icon: ShieldCheck },
  { label: 'CIR Deviations', path: '/masters/cir-deviations', icon: Activity },
  { label: 'Negative FI Deviations', path: '/masters/negative-fi-deviations', icon: ShieldAlert },
  { label: 'Company Configuration', path: '/company', icon: Building2 }
];

const MASTERS_BY_PATH = MASTERS_MENU.reduce((acc, item) => {
  acc[item.path] = item;
  return acc;
}, {});

const MASTER_CATEGORIES = [
  {
    title: 'DOCUMENTS',
    items: [
      MASTERS_BY_PATH['/masters/document-type'],
      MASTERS_BY_PATH['/masters/customer-document-type'],
      MASTERS_BY_PATH['/masters/proof-master'],
      MASTERS_BY_PATH['/masters/employment-type-document-mapping'],
    ].filter(Boolean),
  },
  {
    title: 'LOANS & FINANCE',
    items: [
      MASTERS_BY_PATH['/masters/loan-type'],
      MASTERS_BY_PATH['/masters/loan-product'],
      MASTERS_BY_PATH['/masters/loan-transaction-type'],
      MASTERS_BY_PATH['/masters/loan-product-variation'],
      MASTERS_BY_PATH['/masters/loan-product-tenure'],
      MASTERS_BY_PATH['/masters/loan-product-collateral'],
      MASTERS_BY_PATH['/masters/interest-type'],
      MASTERS_BY_PATH['/masters/rate-of-interest'],
      MASTERS_BY_PATH['/masters/foir'],
      MASTERS_BY_PATH['/masters/rtr-norm-master'],
      MASTERS_BY_PATH['/masters/rtr-loan-status'],
      MASTERS_BY_PATH['/masters/payment-method'],
      MASTERS_BY_PATH['/masters/fee-master'],
      MASTERS_BY_PATH['/masters/currency'],
      MASTERS_BY_PATH['/masters/day-basis'],
      MASTERS_BY_PATH['/masters/emi-day'],
      MASTERS_BY_PATH['/masters/operations-interest-rate'],
      MASTERS_BY_PATH['/masters/charge-type'],
      MASTERS_BY_PATH['/masters/charge-calculated-on'],
      MASTERS_BY_PATH['/masters/schedule-method'],
      MASTERS_BY_PATH['/masters/bpi-treatment'],
      MASTERS_BY_PATH['/masters/loan-branch'],
      MASTERS_BY_PATH['/masters/loan-flag'],
      MASTERS_BY_PATH['/masters/frequency'],
    ].filter(Boolean),
  },
  {
    title: 'CUSTOMER DETAILS',
    items: [
      MASTERS_BY_PATH['/masters/title'],
      MASTERS_BY_PATH['/masters/gender'],
      MASTERS_BY_PATH['/masters/marital-status'],
      MASTERS_BY_PATH['/masters/relationship'],
      MASTERS_BY_PATH['/masters/education'],
      MASTERS_BY_PATH['/masters/religion'],
      MASTERS_BY_PATH['/masters/caste'],
    ].filter(Boolean),
  },
  {
    title: 'BANKING & LOCATION',
    items: [
      MASTERS_BY_PATH['/masters/bank'],
      MASTERS_BY_PATH['/masters/cheque-type'],
      MASTERS_BY_PATH['/masters/cheque-status'],
      MASTERS_BY_PATH['/masters/account-type'],
      MASTERS_BY_PATH['/masters/country'],
      MASTERS_BY_PATH['/masters/state'],
      MASTERS_BY_PATH['/masters/district'],
      MASTERS_BY_PATH['/masters/city'],
      MASTERS_BY_PATH['/masters/property'],
      MASTERS_BY_PATH['/masters/property-usage'],
    ].filter(Boolean),
  },
  {
    title: 'VERIFICATION',
    items: [
      MASTERS_BY_PATH['/masters/verification'],
      MASTERS_BY_PATH['/masters/verification-section'],
      MASTERS_BY_PATH['/masters/pd-verification-type'],
      MASTERS_BY_PATH['/masters/field-verification-type'],
      MASTERS_BY_PATH['/masters/field-verification-field'],
      MASTERS_BY_PATH['/masters/field-verification-photo-type'],
      MASTERS_BY_PATH['/masters/health-check-type'],
      MASTERS_BY_PATH['/masters/mortgage-status'],
      MASTERS_BY_PATH['/masters/deviation-list'],
      MASTERS_BY_PATH['/masters/cir-deviations'],
      MASTERS_BY_PATH['/masters/negative-fi-deviations'],
    ].filter(Boolean),
  },
  {
    title: 'OTHER MASTERS',
    items: [
      MASTERS_BY_PATH['/masters/sourcing-channel'],
      MASTERS_BY_PATH['/masters/employment-type'],
      MASTERS_BY_PATH['/masters/industry-type'],
      MASTERS_BY_PATH['/masters/assessment-method'],
      MASTERS_BY_PATH['/masters/division'],
    ].filter(Boolean),
  },
];

const COMPANY_CONFIG_ITEM = MASTERS_BY_PATH['/company'];

export function Navbar() {
  const [isMastersOpen, setIsMastersOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const dropdownRef = useRef(null);
  const location = useLocation();
  const navigate = useNavigate();
  const currentUser = (() => {
    try {
      return JSON.parse(localStorage.getItem('sivels_currentUser') || 'null');
    } catch {
      return null;
    }
  })();
  const isAmsUser = currentUser?.role === 'AMS';
  const { can } = usePermissions();
  const handleLogout = () => {
    logout();
  };

  const isMastersActive = location.pathname.startsWith('/masters');
  const activeMaster = MASTERS_MENU.find(m => location.pathname.includes(m.path));

  useEffect(() => {
    const handleOutsideClick = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsMastersOpen(false);
        setSearchTerm(''); // Reset search on close
      }
    };

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setIsMastersOpen(false);
        setSearchTerm('');
      }
    };

    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleEscape);

    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const closeMenus = () => {
    setIsMastersOpen(false);
    setIsMobileMenuOpen(false);
    setSearchTerm('');
  };

  const normalizedSearch = searchTerm.trim().toLowerCase();

  const canViewMasters = can('MASTERS.VIEW');
  // Company configuration is part of the MASTERS permission module.
  const canViewCompany = canViewMasters;

  const matchingCategories = (canViewMasters ? MASTER_CATEGORIES : []).map((category) => ({
    ...category,
    items: category.items.filter((item) =>
      item.label.toLowerCase().includes(normalizedSearch)
    ),
  })).filter((category) => category.items.length > 0);

  const isCompanyMatching =
    canViewCompany &&
    COMPANY_CONFIG_ITEM &&
    (!normalizedSearch || COMPANY_CONFIG_ITEM.label.toLowerCase().includes(normalizedSearch));

  const totalMatchingCount =
    matchingCategories.reduce((sum, cat) => sum + cat.items.length, 0) +
    (isCompanyMatching ? 1 : 0);

  const normalizedPath = location.pathname.replace(/\/+$/, '') || '/';
  const directoryBackTarget = (() => {
    if (/\/departments\/[^/]+$/.test(normalizedPath)) return '/dashboard';
    if (normalizedPath.endsWith('/agents') || normalizedPath.endsWith('/customers') || normalizedPath.endsWith('/investors')) return '/dashboard';
    if (normalizedPath.endsWith('/relationship-managers') || normalizedPath.endsWith('/ams')) return '/departments/sales';
    if (normalizedPath.endsWith('/back-office') || normalizedPath.endsWith('/credit-managers') || normalizedPath.endsWith('/credit-heads')) return '/departments/credit';
    if (normalizedPath.endsWith('/operations-users')) return '/departments/operations';
    return null;
  })();

  const goBack = () => {
    if (directoryBackTarget) {
      navigate(directoryBackTarget);
      return;
    }
    window.history.length > 1 ? navigate(-1) : navigate('/dashboard');
  };

  const isAmsDashboard = location.pathname.includes('ams-dashboard');

  const showNavBack = location.pathname !== '/dashboard' && !location.pathname.endsWith('/dashboard');

  return (
    <nav className="top-navbar">
      <div className="navbar-container">
        {!isAmsDashboard && (
          <div className="navbar-left">
            <div className="navbar-brand">
              Sivels Finance
            </div>
            {showNavBack && (
              <button className="nav-back" onClick={goBack}>
                <ArrowLeft size={16} /> Back
              </button>
            )}
          </div>
        )}

        {!isAmsDashboard && (
          <button 
            className="mobile-menu-toggle"
            onClick={() => setIsMobileMenuOpen(!isMobileMenuOpen)}
            aria-label="Toggle navigation menu"
          >
            {isMobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        )}

        {!isAmsDashboard && (
          <div className={`navbar-navigation ${isMobileMenuOpen ? 'mobile-open' : ''}`}>
            <NavLink
              to="/dashboard"
              className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
              onClick={closeMenus}
            >
              Dashboard
            </NavLink>

            {can('APPLICATIONS.VIEW') && (
              <NavLink
                to="/application-360"
                className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                onClick={closeMenus}
              >
                Application 360
              </NavLink>
            )}

            {!isAmsUser && can('ROLES.VIEW') && (
              <>
                <NavLink
                  to="/roles"
                  className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                  onClick={closeMenus}
                >
                  Roles
                </NavLink>
                <NavLink
                  to="/staff-roles"
                  className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}
                  onClick={closeMenus}
                >
                  Staff Roles
                </NavLink>
              </>
            )}

            {(canViewMasters || canViewCompany) && (
            <div className="nav-dropdown-container" ref={dropdownRef}>
              <button 
                className={`nav-link dropdown-toggle master-dropdown-trigger ${isMastersActive || isMastersOpen ? 'active' : ''}`}
                onClick={() => setIsMastersOpen(!isMastersOpen)}
                aria-expanded={isMastersOpen}
              >
                <div className="master-trigger-content">
                  <Database size={18} className="master-trigger-icon" />
                  <span>Masters</span>
                </div>
                <ChevronDown size={16} />
              </button>
              
              {isMastersOpen && (
                <div className="nav-dropdown-menu master-mega-menu">
                  <div className="master-search-container">
                    <Search size={16} className="master-search-icon" />
                    <input 
                      type="text" 
                      className="master-search-input"
                      placeholder="Search master data..."
                      value={searchTerm}
                      onChange={(e) => setSearchTerm(e.target.value)}
                      autoFocus
                    />
                  </div>
                  <div className="master-list-content">
                    {matchingCategories.map((category) => (
                      <div key={category.title} className="master-category-section">
                        <div className="master-category-header">{category.title}</div>
                        <div className="master-category-grid">
                          {category.items.map((item) => {
                            const Icon = item.icon;
                            const isActive = location.pathname.includes(item.path);
                            return (
                              <NavLink
                                key={item.path}
                                to={item.path}
                                className={`dropdown-item ${isActive ? 'active' : ''}`}
                                onClick={closeMenus}
                              >
                                <div className="dropdown-item-left">
                                  {Icon && <Icon size={16} className="dropdown-item-icon" />}
                                  <span>{item.label}</span>
                                </div>
                                {isActive && <Check size={16} className="dropdown-item-check" />}
                              </NavLink>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                    {isCompanyMatching && COMPANY_CONFIG_ITEM && (
                      <div className="master-company-section">
                        <div className="master-category-header">COMPANY CONFIGURATION</div>
                        <div className="master-category-grid">
                          {(() => {
                            const Icon = COMPANY_CONFIG_ITEM.icon;
                            const isActive = location.pathname.includes(COMPANY_CONFIG_ITEM.path);
                            return (
                              <NavLink
                                to={COMPANY_CONFIG_ITEM.path}
                                className={`dropdown-item ${isActive ? 'active' : ''}`}
                                onClick={closeMenus}
                              >
                                <div className="dropdown-item-left">
                                  {Icon && <Icon size={16} className="dropdown-item-icon" />}
                                  <span>{COMPANY_CONFIG_ITEM.label}</span>
                                </div>
                                {isActive && <Check size={16} className="dropdown-item-check" />}
                              </NavLink>
                            );
                          })()}
                        </div>
                      </div>
                    )}

                    {totalMatchingCount === 0 && (
                      <div className="master-no-results">No masters found matching your search.</div>
                    )}
                  </div>
                </div>
              )}
            </div>
            )}
          </div>
        )}
        <button className="navbar-logout" onClick={() => setShowLogoutModal(true)}><LogOut size={17} /> <span>Logout</span></button>
      </div>

      {showLogoutModal && (
        <MasterModal
          isOpen={showLogoutModal}
          onClose={() => setShowLogoutModal(false)}
          title="Confirm Logout"
        >
          <div style={{ padding: 'var(--spacing-md, 1rem) 0' }}>
            <p style={{ marginBottom: 'var(--spacing-md, 1rem)', color: '#1e293b', fontSize: '0.95rem' }}>
              Are you sure you want to logout?
            </p>
          </div>
          <div className="form-actions" style={{ marginTop: 'var(--spacing-xl, 1.5rem)', display: 'flex', justifyContent: 'flex-end', gap: '0.75rem' }}>
            <button
              type="button"
              className="masters-btn-secondary"
              onClick={() => setShowLogoutModal(false)}
            >
              Cancel
            </button>
            <button
              type="button"
              className="masters-btn-primary"
              style={{ backgroundColor: 'var(--color-danger, #dc2626)', borderColor: 'var(--color-danger, #dc2626)' }}
              onClick={handleLogout}
            >
              Yes, Logout
            </button>
          </div>
        </MasterModal>
      )}
    </nav>
  );
}
