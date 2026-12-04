import {
  CheckCircle2,
  Clock3,
  FileText,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useOperationsApplication } from '../context/OperationsApplicationContext';
import { ROUTES } from '../config/routeConfig';
import { getDashboardErrorMessage } from './operationsDashboardUtils';

function countValue(counts, key, fallback = 0) {
  const value = counts?.[key] ?? counts?.[key[0].toUpperCase() + key.slice(1)];
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : fallback;
}

function MetricItem({ icon: Icon, label, value, tone }) {
  return (
    <div className={`operations-maker-dashboard-kpi-card operations-maker-dashboard-kpi-card--${tone}`}>
      <div className="operations-maker-dashboard-kpi-icon" aria-hidden="true"><Icon size={18} /></div>
      <div className="operations-maker-dashboard-kpi-copy">
        <span>{label}</span>
        <strong>{value}</strong>
      </div>
    </div>
  );
}

function WorkspaceCard({ icon: Icon, title, count, onClick }) {
  return (
    <button type="button" className="operations-maker-dashboard-workspace-card" onClick={onClick}>
      <span className="operations-maker-dashboard-workspace-icon" aria-hidden="true"><Icon size={18} /></span>
      <span className="operations-maker-dashboard-workspace-copy">
        <span className="operations-maker-dashboard-workspace-title">{title}</span>
        <strong>{count}</strong>
      </span>
    </button>
  );
}

export default function OperationsCheckerDashboard({ profile, profileLoading, profileError, displayName }) {
  const navigate = useNavigate();
  const {
    checkerNewApplications,
    checkerPendingApplications,
    checkerReturnedApplications,
    checkerApprovedApplications,
    checkerNewApplicationCount,
    checkerPendingApplicationCount,
    checkerReturnedApplicationCount,
    checkerApprovedApplicationCount,
    checkerQueueStatus,
    checkerQueueError,
    dashboardCounts,
    dashboardStatus,
    dashboardError,
    refreshCheckerQueue,
  } = useOperationsApplication();

  const hasBackendCounts = dashboardStatus === 'ready' && dashboardCounts;
  const newCount = checkerNewApplicationCount ?? (hasBackendCounts
    ? countValue(dashboardCounts, 'submittedToChecker', 0) + countValue(dashboardCounts, 'resubmittedToChecker', 0)
    : checkerNewApplications.length);
  const pendingCount = checkerPendingApplicationCount ?? (hasBackendCounts
    ? countValue(dashboardCounts, 'checkerInProgress', 0)
    : checkerPendingApplications.length);
  const returnedCount = checkerReturnedApplicationCount ?? (hasBackendCounts
    ? countValue(dashboardCounts, 'returnedToMaker', 0)
    : checkerReturnedApplications.length);
  const approvedCount = checkerApprovedApplicationCount ?? (hasBackendCounts
    ? Math.max(countValue(dashboardCounts, 'approved', 0), countValue(dashboardCounts, 'activated', 0))
    : checkerApprovedApplications.length);
  const loading = checkerQueueStatus === 'idle' || checkerQueueStatus === 'loading';

  return (
    <div className="operations-maker-dashboard">
      {profileError && <div className="operations-maker-dashboard-profile-alert" role="alert">The Operations profile could not be loaded right now.</div>}
      {dashboardStatus === 'error' && <div className="operations-maker-dashboard-profile-alert" role="alert">{getDashboardErrorMessage(dashboardError)}</div>}
      {checkerQueueStatus === 'error' ? (
        <section className="operations-maker-dashboard-state operations-maker-dashboard-state--error" role="alert">
          <div>
            <h2>Checker queues unavailable</h2>
            <p>{getDashboardErrorMessage(checkerQueueError)}</p>
            <button type="button" onClick={() => refreshCheckerQueue()} disabled={loading}>Retry</button>
          </div>
        </section>
      ) : loading ? (
        <div className="operations-maker-dashboard-loading" role="status">Loading Checker queues…</div>
      ) : (
        <>
          <section className="operations-maker-dashboard-welcome" aria-labelledby="operations-checker-welcome-title">
            <div className="operations-maker-dashboard-welcome-top">
              <div>
                <p className="operations-maker-dashboard-overline">Welcome back</p>
                <h2 id="operations-checker-welcome-title">{profileLoading ? 'Checker' : displayName}</h2>
                <p className="operations-maker-dashboard-employee">Employee code: {profile?.employeeCode || profile?.staffCode || '—'}</p>
              </div>
              <div className="operations-maker-dashboard-role" aria-label="Current role: Checker"><ShieldCheck size={17} aria-hidden="true" />Checker</div>
            </div>
          </section>

          <section className="operations-maker-dashboard-kpis" aria-label="Checker application metrics">
            <MetricItem icon={Send} label="New Applications" value={newCount} tone="new" />
            <MetricItem icon={Clock3} label="Pending Applications" value={pendingCount} tone="pending" />
            <MetricItem icon={RefreshCw} label="Returned Applications" value={returnedCount} tone="new" />
            <MetricItem icon={CheckCircle2} label="Approved Applications" value={approvedCount} tone="active" />
          </section>

          <section className="operations-maker-dashboard-workspace" aria-labelledby="operations-checker-workspace-title">
            <div className="operations-maker-dashboard-card-heading">
              <div>
                <h2 id="operations-checker-workspace-title">Checker Workspace</h2>
                <p>Review applications assigned to the Checker queues.</p>
              </div>
              <FileText size={20} aria-hidden="true" />
            </div>
            <div className="operations-maker-dashboard-workspace-list">
              <WorkspaceCard icon={Send} title="New Applications" count={newCount} onClick={() => navigate(ROUTES.CHECKER_NEW_APPLICATIONS)} />
              <WorkspaceCard icon={Clock3} title="Pending Applications" count={pendingCount} onClick={() => navigate(ROUTES.CHECKER_PENDING_APPLICATIONS)} />
              <WorkspaceCard icon={RefreshCw} title="Returned Applications" count={returnedCount} onClick={() => navigate(ROUTES.CHECKER_RETURNED_APPLICATIONS)} />
              <WorkspaceCard icon={CheckCircle2} title="Approved Applications" count={approvedCount} onClick={() => navigate(ROUTES.CHECKER_APPROVED_APPLICATIONS)} />
            </div>
          </section>
        </>
      )}
    </div>
  );
}
