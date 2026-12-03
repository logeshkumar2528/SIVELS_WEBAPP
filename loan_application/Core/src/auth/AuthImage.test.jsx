import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AuthImage from './AuthImage';
import { clearAuthedObjectUrlCache, needsAuthedFetch } from './useAuthedObjectUrl';
import { API_BASE_URL } from '../api/apiConfig';
import { navigation, resetAuthEventsForTests } from './authEvents';
import { resetRefreshStateForTests } from './refreshSession';
import { saveTokens } from './tokenStore';

const future = (ms) => new Date(Date.now() + ms).toISOString();

describe('needsAuthedFetch', () => {
  it('only matches absolute URLs under the API base', () => {
    expect(needsAuthedFetch(`${API_BASE_URL}/RMMaster/1/profile-image`)).toBe(true);
    expect(needsAuthedFetch('https://fusiontecsoftware.com/sivels/api/AgentMaster/2/pan')).toBe(true);
    expect(needsAuthedFetch('/assets/logo.png')).toBe(false);
    expect(needsAuthedFetch('blob:http://localhost/abc')).toBe(false);
    expect(needsAuthedFetch('data:image/png;base64,AAAA')).toBe(false);
    expect(needsAuthedFetch('https://cdn.example.com/a.png')).toBe(false);
    expect(needsAuthedFetch(null)).toBe(false);
  });
});

describe('AuthImage', () => {
  let fetchMock;

  beforeEach(() => {
    localStorage.clear();
    resetAuthEventsForTests();
    resetRefreshStateForTests();
    saveTokens({ token: 'access-1', expiresAt: future(30 * 60_000), refreshToken: 'refresh-1' });
    vi.spyOn(navigation, 'replace').mockImplementation(() => {});
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    URL.createObjectURL = vi.fn(() => 'blob:authed-image');
    URL.revokeObjectURL = vi.fn();
  });

  afterEach(() => {
    clearAuthedObjectUrlCache({ notify: false });
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('loads API images with the Bearer token and renders an object URL', async () => {
    const src = `${API_BASE_URL}/RMMaster/7/profile-image`;
    fetchMock.mockResolvedValueOnce(new Response('img', { status: 200, headers: { 'Content-Type': 'image/png' } }));

    render(<AuthImage src={src} alt="avatar" />);

    await waitFor(() => expect(screen.getByAltText('avatar').getAttribute('src')).toBe('blob:authed-image'));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(src);
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer access-1');
  });

  it('reports protected fetch failure without exposing the unauthenticated URL', async () => {
    const src = `${API_BASE_URL}/AgentMaster/9/profile-image`;
    fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }));
    const onError = vi.fn();

    render(<AuthImage src={src} alt="avatar" onError={onError} />);

    await waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    const image = screen.getByAltText('avatar');
    expect(image.getAttribute('src')).not.toBe(src);
    expect(image.getAttribute('src')).toMatch(/^data:image\/gif/);
    expect(onError.mock.calls[0][0]).toMatchObject({
      authenticatedFetchFailed: true,
      currentTarget: image,
    });
  });

  it('reloads a protected image after the authenticated image cache is cleared', async () => {
    const src = `${API_BASE_URL}/RMMaster/8/profile-image`;
    const imageResponse = () => new Response('img', {
      status: 200,
      headers: { 'Content-Type': 'image/png' },
    });
    fetchMock.mockResolvedValueOnce(imageResponse()).mockResolvedValueOnce(imageResponse());

    render(<AuthImage src={src} alt="avatar" />);

    await waitFor(() => expect(screen.getByAltText('avatar').getAttribute('src')).toBe('blob:authed-image'));
    clearAuthedObjectUrlCache();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
  });

  it('passes non-API sources straight through without fetching', () => {
    render(<AuthImage src="/assets/logo.png" alt="logo" />);

    expect(screen.getByAltText('logo').getAttribute('src')).toBe('/assets/logo.png');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
