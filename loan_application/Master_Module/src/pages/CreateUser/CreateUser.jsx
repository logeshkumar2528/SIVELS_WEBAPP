import { useMemo, useState } from 'react';
import { BriefcaseBusiness, Building2, Landmark, ShieldCheck, Users } from 'lucide-react';
import { useSearchParams } from 'react-router-dom';
import AgentCreate from '../Agent/AgentCreate';
import RelationshipManagerCreate from '../RelationshipManager/RelationshipManagerCreate';
import AMSCreate from '../AMS/AMSCreate';
import BackOfficeCreate from '../BackOffice/BackOfficeCreate';
import CreditManagerCreate from '../CreditManager/CreditManagerCreate';
import CreditHeadCreate from '../CreditHead/CreditHeadCreate';
import InvestorCreate from '../Investor/InvestorCreate';
import OperationsUserCreate from '../Operations/OperationsUserCreate';
import './CreateUser.css';

const USER_TYPES = {
  agent: {
    title: 'Create Agent',
    icon: BriefcaseBusiness,
  },
  rm: {
    title: 'Create Relationship Manager',
    icon: Users,
  },
  ams: {
    title: 'Create Area Manager',
    icon: ShieldCheck,
  },
  backOffice: {
    title: 'Create Back Office',
    icon: Building2,
  },
  creditManager: {
    title: 'Create Credit Manager',
    icon: Landmark,
  },
  creditHead: {
    title: 'Create Credit Head',
    icon: Landmark,
  },
  investor: {
    title: 'Create Investor',
    icon: Landmark,
  },
  operationsMaker: {
    title: 'Create Maker',
    icon: ShieldCheck,
  },
  operationsChecker: {
    title: 'Create Checker',
    icon: ShieldCheck,
  },
};

const TYPE_GROUPS = {
  operationsMaker: ['operationsMaker', 'operationsChecker'],
  operationsChecker: ['operationsMaker', 'operationsChecker'],
};

const DEPARTMENT_OPTIONS = [
  { value: 'sales', label: 'Sales', types: ['rm', 'ams'] },
  { value: 'credit', label: 'Credit', types: ['backOffice', 'creditManager', 'creditHead'] },
  { value: 'operations', label: 'Operations', types: ['operationsMaker', 'operationsChecker'] },
  { value: 'agents', label: 'Agents', types: ['agent'] },
  { value: 'collection', label: 'Collection', types: ['investor'] },
];

const TYPE_TO_DEPARTMENT = Object.fromEntries(
  DEPARTMENT_OPTIONS.flatMap((department) => department.types.map((type) => [type, department.value])),
);

const getAllowedTypes = (requestedType) => {
  if (!requestedType || !USER_TYPES[requestedType]) return Object.keys(USER_TYPES);
  return TYPE_GROUPS[requestedType] || [requestedType];
};

export default function CreateUser() {
  const [searchParams] = useSearchParams();
  const requestedType = searchParams.get('type') || '';
  const requestedInvestorId = searchParams.get('investorId') || '';
  const allowedTypes = useMemo(() => getAllowedTypes(requestedType), [requestedType]);
  const isScopedFromDirectory = Boolean(requestedType && USER_TYPES[requestedType]);
  const [department, setDepartment] = useState(() => TYPE_TO_DEPARTMENT[requestedType] || '');
  const [userType, setUserType] = useState(
    requestedType && USER_TYPES[requestedType] ? requestedType : ''
  );

  const selectableTypes = useMemo(
    () => {
      if (isScopedFromDirectory) return allowedTypes.filter((key) => USER_TYPES[key]);
      const departmentTypes = DEPARTMENT_OPTIONS.find((item) => item.value === department)?.types || [];
      return departmentTypes.filter((key) => USER_TYPES[key]);
    },
    [allowedTypes, department, isScopedFromDirectory]
  );

  const renderContent = () => {
    if (!userType) {
      if (department === 'collection') {
        return (
          <div className="create-user-empty">
            <p className="create-user-empty-title">Collection user creation is not configured</p>
            <p className="create-user-empty-copy">No supported Collection roles are available yet.</p>
          </div>
        );
      }
      return (
        <div className="create-user-empty">
          {!department && (
            <p className="create-user-empty-title">Select a department to get started.</p>
          )}
          {department && (
            <div className="create-user-options">
              {selectableTypes.map((key) => {
                const option = USER_TYPES[key];
                const Icon = option.icon;
                return (
                  <button key={key} type="button" onClick={() => setUserType(key)}>
                    <Icon size={20} />
                    <span>
                      <strong>{option.title}</strong>
                    </span>
                    <b>→</b>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    if (userType === 'agent') return <AgentCreate onSuccessRedirect="/agents" />;
    if (userType === 'rm') return <RelationshipManagerCreate />;
    if (userType === 'ams') return <AMSCreate />;
    if (userType === 'backOffice') return <BackOfficeCreate />;
    if (userType === 'creditManager') return <CreditManagerCreate />;
    if (userType === 'creditHead') return <CreditHeadCreate onSuccessRedirect="/credit-heads" />;
    if (userType === 'investor') {
      return (
        <InvestorCreate
          investorId={requestedInvestorId || null}
          onSuccessRedirect="/investors"
        />
      );
    }
    if (userType === 'operationsMaker') return <OperationsUserCreate initialRoleCode="MAKER" />;
    if (userType === 'operationsChecker') return <OperationsUserCreate initialRoleCode="CHECKER" />;
    return null;
  };

  return (
    <main className="create-user-page">
      <header className="create-user-header">
        <div className="create-user-header-main">
          <div className="create-user-icon"><Users size={24} /></div>
          <div>
            <h1>{isScopedFromDirectory ? USER_TYPES[userType]?.title : 'Create User'}</h1>
          </div>
        </div>
        {!isScopedFromDirectory && (
          <div className="create-user-selector">
            <label className="create-user-selector-field department-selector-field" htmlFor="user-department">
              <span>Department</span>
              <select
                id="user-department"
                value={department}
                onChange={(event) => {
                  setDepartment(event.target.value);
                  setUserType('');
                }}
              >
                <option value="">Select department</option>
                {DEPARTMENT_OPTIONS.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            {department && department !== 'collection' && (
              <label className="create-user-selector-field user-type-selector-field" htmlFor="user-type">
                <span>User type</span>
                <select
                  id="user-type"
                  value={userType}
                  onChange={(event) => setUserType(event.target.value)}
                >
                  <option value="">Select user type</option>
                  {selectableTypes.map((key) => (
                    <option key={key} value={key}>
                      {USER_TYPES[key].title.replace(/^Create\s+/, '')}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </div>
        )}
      </header>

      {!userType && renderContent()}
      {userType && <div className="create-user-form">{renderContent()}</div>}
    </main>
  );
}
