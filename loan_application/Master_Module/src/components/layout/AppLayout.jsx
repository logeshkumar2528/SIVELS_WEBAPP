import { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import { Navbar } from '../navbar/Navbar';
import '../../styles/masters-page.css';
import './AppLayout.css';

export function AppLayout() {
  return (
    <div className="app-layout">
      <Navbar />
      <main className="app-main">
        <Suspense fallback={<div role="status" aria-live="polite">Loading…</div>}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
