import React, { Suspense } from 'react';
import { Outlet } from 'react-router-dom';
import CustomerSidebar from './CustomerSidebar';
import CustomerHeader from './CustomerHeader';
import './CustomerLayout.css';

export default function CustomerLayout() {
  return (
    <div className="customer-layout-container">
      <CustomerSidebar />
      <div className="customer-main-area">
        <CustomerHeader />
        <div className="customer-content">
          <Suspense fallback={<div role="status" aria-live="polite">Loading…</div>}>
            <Outlet />
          </Suspense>
        </div>
      </div>
    </div>
  );
}
