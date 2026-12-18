import { lazy, Suspense } from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import AgentLayout from './agent/layouts/AgentLayout'
import Dashboard from './agent/pages/Dashboard/Dashboard'
import './index.css'

const AddCustomer = lazy(() => import('./agent/pages/AddCustomer/AddCustomer'))
const SubmissionHistory = lazy(() => import('./agent/pages/SubmissionHistory/SubmissionHistory'))
const Profile = lazy(() => import('./agent/pages/Profile/Profile'))

const PageLoading = () => <div role="status" aria-live="polite">Loading…</div>

function App() {
  return (
    <Suspense fallback={<PageLoading />}>
      <Routes>
      <Route path="/" element={<Navigate to="/Agent/dashboard" replace />} />
      <Route path="/Agent" element={<Navigate to="/Agent/dashboard" replace />} />

      {/* Standalone mode routes */}
      <Route path="/Agent" element={<AgentLayout />}>
        <Route path="dashboard" element={<Dashboard />} />
        <Route path="add-customer" element={<AddCustomer />} />
        <Route path="submission-history" element={<SubmissionHistory />} />
        <Route path="profile" element={<Profile />} />
        <Route path="customers/new" element={<Navigate to="/Agent/add-customer" replace />} />
      </Route>

      {/* Fallback wildcard redirect */}
      <Route path="*" element={<Navigate to="/Agent/dashboard" replace />} />
      </Routes>
    </Suspense>
  )
}

export default App
