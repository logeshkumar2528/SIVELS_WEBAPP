import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, BriefcaseBusiness, Building2, Coins, Landmark, Settings2, ShieldCheck, Users } from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { getAllAgents } from '../../api/agentApi';
import { getAllRelationshipManagers } from '../../api/rmApi';
import { getAllAMS } from '../../api/amsApi';
import { getAllBackOffice } from '../../api/backOfficeApi';
import { getAllCreditManagers } from '../../api/creditManagerApi';
import { getAllCreditHeads } from '../../api/creditHeadApi';
import { getAllOperationsUsers } from '../../api/operationsUserApi';
import { getInvestors } from '../../api/investorApi';
import './DepartmentDirectoryPage.css';

const unwrap = (response) => {
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.data)) return response.data;
  if (Array.isArray(response?.value)) return response.value;
  return [];
};

const DEPARTMENT_CONFIG = {
  sales: {
    title: 'Sales',
    roles: [
      { key: 'rm', label: 'Relationship Managers', path: '/relationship-managers', icon: Users, load: () => getAllRelationshipManagers() },
      { key: 'ams', label: 'ASM', path: '/ams', icon: ShieldCheck, load: () => getAllAMS() },
    ],
  },
  credit: {
    title: 'Credit',
    roles: [
      { key: 'backOffice', label: 'Back Office', path: '/back-office', icon: Building2, load: () => getAllBackOffice() },
      { key: 'creditManager', label: 'Credit Managers', path: '/credit-managers', icon: Landmark, load: () => getAllCreditManagers() },
      { key: 'creditHead', label: 'Credit Heads', path: '/credit-heads', icon: Landmark, load: () => getAllCreditHeads() },
    ],
  },
  operations: {
    title: 'Operations',
    roles: [
      { key: 'maker', label: 'Maker', path: '/operations-users?roleCode=MAKER', icon: Settings2, load: () => getAllOperationsUsers({ roleCode: 'MAKER' }) },
      { key: 'checker', label: 'Checker', path: '/operations-users?roleCode=CHECKER', icon: Settings2, load: () => getAllOperationsUsers({ roleCode: 'CHECKER' }) },
    ],
  },
  collection: {
    title: 'Collection',
    roles: [
      { key: 'investors', label: 'Investors', path: '/investors', icon: Coins, load: () => getInvestors() },
    ],
  },
  agents: {
    title: 'Agents',
    roles: [
      { key: 'agents', label: 'Agents', path: '/agents', icon: BriefcaseBusiness, load: () => getAllAgents() },
    ],
  },
};

export default function DepartmentDirectoryPage() {
  const { departmentKey } = useParams();
  const navigate = useNavigate();
  const config = DEPARTMENT_CONFIG[departmentKey];
  const [results, setResults] = useState({});
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    if (!config || config.roles.length === 0) {
      setResults({});
      setLoading(false);
      return () => { active = false; };
    }

    setLoading(true);
    Promise.allSettled(config.roles.map((role) => role.load())).then((responses) => {
      if (!active) return;
      setResults(Object.fromEntries(responses.map((response, index) => [
        config.roles[index].key,
        response.status === 'fulfilled'
          ? { status: 'ready', count: unwrap(response.value).length }
          : { status: 'unavailable', count: null },
      ])));
      setLoading(false);
    });

    return () => { active = false; };
  }, [config]);

  const cards = useMemo(() => config?.roles || [], [config]);

  if (!config) {
    return (
      <div className="department-directory-page sivels-page">
        <div className="department-directory-empty">This department directory is unavailable.</div>
      </div>
    );
  }

  return (
    <main className="department-directory-page sivels-page">
      <section className="department-directory-shell">
        <div className="department-directory-heading">
          <div>
            <h1>{config.title}</h1>
          </div>
          {loading && <span className="department-directory-loading">Loading counts…</span>}
        </div>

        {cards.length === 0 ? (
          <div className="department-directory-empty">
            <strong>Collection is not configured yet.</strong>
            <span>No roles or users are available for this department.</span>
          </div>
        ) : (
          <div className="department-directory-card-grid">
            {cards.map((role) => {
              const Icon = role.icon;
              const result = results[role.key];
              return (
                <button type="button" className="department-directory-card" key={role.key} onClick={() => navigate(role.path)}>
                  <span className="department-directory-icon"><Icon size={21} /></span>
                  <span className="department-directory-card-info">
                    <strong>{role.label}</strong>
                  </span>
                  <span className="department-directory-card-metric">
                    <b>{result?.status === 'ready' ? result.count : '—'}</b>
                    <ArrowUpRight size={16} />
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </section>
    </main>
  );
}
