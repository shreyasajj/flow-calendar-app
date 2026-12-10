import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AppSettings, { signOut } from '../../src/AppSettings.jsx';

describe('<AppSettings> (browser/PWA)', () => {
  it('shows the connected server and signs out cleanly', async () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    localStorage.setItem('flow_token', 'tok');
    localStorage.setItem('flow_snapshot', '{}');
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, replace });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}')));
    render(<AppSettings notify={vi.fn()} />);
    expect(screen.getByText('https://flow.example.com')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /switch server/i }));
    await waitFor(() => expect(replace).toHaveBeenCalled());
    expect(localStorage.getItem('flow_server_url')).toBeNull();
    expect(localStorage.getItem('flow_token')).toBeNull();
    expect(localStorage.getItem('flow_snapshot')).toBeNull();
    expect(replace).toHaveBeenCalledWith('/');
  });

  it('hides phone-only reminder settings in the browser', () => {
    render(<AppSettings notify={vi.fn()} />);
    expect(screen.queryByText(/Reminders/)).toBeNull();
  });
});

describe('signing out', () => {
  const signedIn = () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    localStorage.setItem('flow_token', 'session-1');
    localStorage.setItem('flow_snapshot', '{}');
    const replace = vi.fn();
    vi.stubGlobal('location', { ...window.location, replace });
    return replace;
  };
  const forgotten = () => ['flow_server_url', 'flow_token', 'flow_snapshot'].every((k) => localStorage.getItem(k) === null);

  it('signing out tells the server to end the session, then forgets it', async () => {
    const replace = signedIn();
    const fetchMock = vi.fn(async () => {
      expect(localStorage.getItem('flow_token')).toBe('session-1'); // still held while the server is told
      return new Response('{"ok":true}');
    });
    vi.stubGlobal('fetch', fetchMock);
    await signOut();
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://flow.example.com/api/auth/logout');
    expect(init.method).toBe('POST');
    expect(init.headers['x-auth-token']).toBe('session-1');
    expect(forgotten()).toBe(true);
    expect(replace).toHaveBeenCalledWith('/');
  });

  it('signing out works when the server cannot be reached', async () => {
    const replace = signedIn();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await signOut();
    expect(forgotten()).toBe(true);
    expect(replace).toHaveBeenCalledWith('/');
  });

  it('a server that does not answer holds signing out for three seconds at most', async () => {
    vi.useFakeTimers();
    try {
      const replace = signedIn();
      vi.stubGlobal('fetch', vi.fn((url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
      })));
      const done = signOut();
      await act(async () => { await vi.advanceTimersByTimeAsync(2900); });
      expect(replace).not.toHaveBeenCalled();
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      await done;
      expect(forgotten()).toBe(true);
      expect(replace).toHaveBeenCalledWith('/');
    } finally {
      vi.useRealTimers();
    }
  });

  it('signing out of an older server still forgets the token', async () => {
    const replace = signedIn();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"not found"}', { status: 404 })));
    await signOut();
    expect(forgotten()).toBe(true);
    expect(replace).toHaveBeenCalledWith('/');
  });

  it('nothing is sent when no token is held', async () => {
    const replace = signedIn();
    localStorage.removeItem('flow_token');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await signOut();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(forgotten()).toBe(true);
    expect(replace).toHaveBeenCalledWith('/');
  });
});
