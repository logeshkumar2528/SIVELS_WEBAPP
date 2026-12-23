import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useApplicationEditState } from './ApplicationDraftContext';

function jsonResponse(body) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

function editStateBody(overrides = {}) {
  return {
    agentCustomerId: 42,
    applicationProductDetailsId: 7,
    canEditApplication: true,
    applicationReason: '',
    canReplaceDocuments: true,
    documentsReason: '',
    documentReplacementScope: 'ALL',
    rejectedDocuments: [],
    enforced: true,
    ...overrides,
  };
}

describe('useApplicationEditState', () => {
  let fetchMock;

  beforeEach(() => {
    localStorage.clear();
    fetchMock = vi.fn(async (input) => {
      const url = new URL(String(input?.url ?? input), 'http://localhost');
      return jsonResponse(editStateBody({
        applicationProductDetailsId: Number(url.searchParams.get('applicationProductDetailsId')),
      }));
    });
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const requestedUrl = () => String(fetchMock.mock.calls[0][0]?.url ?? fetchMock.mock.calls[0][0]);

  it('asks for the edit state of the selected application product', async () => {
    const { result } = renderHook(() => useApplicationEditState(42, 7));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(requestedUrl()).toMatch(/\/ApplicationWorkflow\/42\/edit-state\?applicationProductDetailsId=7$/);
    expect(result.current).toMatchObject({
      agentCustomerId: 42,
      applicationProductDetailsId: 7,
      canEditApplication: true,
      canReplaceDocuments: true,
      documentReplacementScope: 'ALL',
      enforced: true,
      error: null,
      applicable: true,
    });
  });

  it('uses the same product-specific lookup for the documents area', async () => {
    const { result } = renderHook(() => useApplicationEditState(42, 8, 'documents'));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(requestedUrl()).toMatch(/\/ApplicationWorkflow\/42\/edit-state\?applicationProductDetailsId=8$/);
    expect(result.current).toMatchObject({ area: 'documents', canReplaceDocuments: true, enforced: true });
  });

  it('does not grant editing to a persisted application without a product', async () => {
    const { result } = renderHook(() => useApplicationEditState(42, 'documents'));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.canEditApplication).toBe(false);
    expect(result.current.canReplaceDocuments).toBe(false);
    expect(result.current.error).toBeTruthy();
  });

  it('fails closed when the response is for a different product', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(editStateBody({ applicationProductDetailsId: 999 })));
    const { result } = renderHook(() => useApplicationEditState(42, 9));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.canEditApplication).toBe(false);
    expect(result.current.canReplaceDocuments).toBe(false);
    expect(result.current.error).toBeTruthy();
  });

  it('fails closed when the response is not enforced', async () => {
    fetchMock.mockImplementation(async () => jsonResponse(editStateBody({ applicationProductDetailsId: 10, enforced: false })));
    const { result } = renderHook(() => useApplicationEditState(42, 10));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.canEditApplication).toBe(false);
    expect(result.current.error).toBeTruthy();
  });

  it('treats a pre-product draft as editable without asking the server', async () => {
    const { result } = renderHook(() => useApplicationEditState('APP-123', ''));

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ canEditApplication: true, applicable: false });
  });
});
