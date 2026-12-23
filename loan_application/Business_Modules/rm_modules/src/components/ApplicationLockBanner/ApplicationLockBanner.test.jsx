import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ApplicationLockBanner from './ApplicationLockBanner';
import { clearLockForcedView, markLockForcedView, wasLockForcedView } from '../../utils/lockForcedView';

const BASE_STATE = {
  agentCustomerId: 42,
  applicationProductDetailsId: 7,
  rejectedDocuments: [],
  error: null,
  applicable: true,
  retry: () => {},
};
const LOCKED = {
  ...BASE_STATE,
  canEditApplication: false,
  canReplaceDocuments: false,
  documentReplacementScope: 'NONE',
  applicationReason: 'Back Office has started verification.',
  documentsReason: 'Back Office has started verification.',
  reason: 'Back Office has started verification.',
  enforced: true,
  loading: false,
};
const EDITABLE = {
  ...BASE_STATE,
  canEditApplication: true,
  canReplaceDocuments: true,
  documentReplacementScope: 'ALL',
  applicationReason: '',
  documentsReason: '',
  reason: '',
  enforced: true,
  loading: false,
};
const REJECTED_ONLY = {
  ...LOCKED,
  canReplaceDocuments: true,
  documentReplacementScope: 'REJECTED_ONLY',
  documentsReason: 'Only the rejected documents can be replaced.',
};
const LOADING = { ...EDITABLE, canEditApplication: false, canReplaceDocuments: false, documentReplacementScope: 'NONE', enforced: false, loading: true };

function CurrentSearch() {
  const location = useLocation();
  return <output data-testid="search">{location.search}</output>;
}

function renderBanner({ url, area, editState }) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <ApplicationLockBanner appId="42" applicationProductDetailsId="7" area={area} editState={editState} />
      <CurrentSearch />
    </MemoryRouter>
  );
}

const search = () => screen.getByTestId('search').textContent;

describe('ApplicationLockBanner', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('switches a locked page to view mode and remembers that the lock did it', async () => {
    renderBanner({ url: '/app/42/details', editState: LOCKED });

    expect(screen.getByText('This application is read-only.')).toBeTruthy();
    await waitFor(() => expect(search()).toBe('?mode=view'));
    expect(wasLockForcedView('42')).toBe(true);
  });

  it('fails closed when no edit state is provided', async () => {
    renderBanner({ url: '/app/42/kyc', area: 'documents' });

    expect(screen.getByText('Edit permissions could not be confirmed.')).toBeTruthy();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(search()).toBe('');
    expect(wasLockForcedView('42')).toBe(false);
  });

  it('lifts lock-forced view mode on a documents page when documents are editable', async () => {
    markLockForcedView('42');
    renderBanner({ url: '/app/42/kyc?mode=view', area: 'documents', editState: EDITABLE });

    await waitFor(() => expect(search()).toBe(''));
    expect(screen.queryByText('This application is read-only.')).toBeNull();
  });

  it('tells the RM that only rejected documents may be corrected', async () => {
    markLockForcedView('42');
    renderBanner({ url: '/app/42/kyc?mode=view', area: 'documents', editState: REJECTED_ONLY });

    expect(screen.getByText('Only rejected documents may be corrected.')).toBeTruthy();
    expect(screen.getByText('Only the rejected documents can be replaced.')).toBeTruthy();
    await waitFor(() => expect(search()).toBe(''));
  });

  it('keeps view mode the RM chose', async () => {
    renderBanner({ url: '/app/42/kyc?mode=view', area: 'documents', editState: EDITABLE });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(search()).toBe('?mode=view');
  });

  it('keeps view mode while the documents lookup is still loading', async () => {
    markLockForcedView('42');
    renderBanner({ url: '/app/42/kyc?mode=view', area: 'documents', editState: LOADING });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(search()).toBe('?mode=view');
  });

  it('keeps documents pages read-only when documents are locked too', async () => {
    markLockForcedView('42');
    renderBanner({ url: '/app/42/kyc?mode=view', area: 'documents', editState: LOCKED });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(search()).toBe('?mode=view');
    expect(screen.getByText('This application is read-only.')).toBeTruthy();
  });

  it('does not lift view mode on pages outside the documents area', async () => {
    markLockForcedView('42');
    renderBanner({ url: '/app/42/address?mode=view', editState: EDITABLE });

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(search()).toBe('?mode=view');
  });
});

describe('lockForcedView', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it('tracks each application separately and can be cleared', () => {
    markLockForcedView(42);
    expect(wasLockForcedView('42')).toBe(true);
    expect(wasLockForcedView('43')).toBe(false);

    clearLockForcedView('42');
    expect(wasLockForcedView(42)).toBe(false);
  });

  it('ignores missing ids', () => {
    markLockForcedView(undefined);
    expect(wasLockForcedView(undefined)).toBe(false);
    expect(sessionStorage.length).toBe(0);
  });
});
