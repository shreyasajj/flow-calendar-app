// The app entry point: connect screen vs Flow, host hooks, and the service worker.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, act } from '@testing-library/react';

const state = vi.hoisted(() => ({ native: false, startUpdateChecks: null }));
vi.mock('../../src/updates.js', () => ({ startUpdateChecks: (...a) => state.startUpdateChecks(...a) }));
vi.mock('../../src/native.js', () => ({
  get isNative() { return state.native; },
  setupNative: () => Promise.resolve(),
}));

/**
 * Boot src/main.jsx into a fresh #root, as index.html does. Returns `load()`,
 * which runs only this boot's page-load handler (earlier boots left theirs).
 */
async function boot({ native = false } = {}) {
  state.native = native;
  document.getElementById('root')?.remove();
  document.body.append(Object.assign(document.createElement('div'), { id: 'root' }));
  vi.resetModules();
  const listen = vi.spyOn(window, 'addEventListener');
  await act(async () => { await import('../../src/main.jsx'); });
  const onLoad = listen.mock.calls.filter(([type]) => type === 'load').map(([, fn]) => fn);
  listen.mockRestore();
  return { load: () => onLoad.forEach((fn) => fn(new Event('load'))) };
}

const withServiceWorker = (register) =>
  Object.defineProperty(navigator, 'serviceWorker', { value: { register }, configurable: true });

beforeEach(() => {
  state.startUpdateChecks = vi.fn();
  document.getElementById('update-root')?.remove();
  // A password-protected server: enough to see that Flow itself rendered.
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ required: true }), { status: 200 })));
});
afterEach(() => {
  delete navigator.serviceWorker;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('main.jsx', () => {
  it('shows the connect screen when no server is saved', async () => {
    await boot();
    expect(await screen.findByText('Connect to your Flow Calendar server.')).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('shows Flow when a server is saved', async () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    await boot();
    expect(await screen.findByText('This instance is password protected.')).toBeInTheDocument();
    expect(fetch.mock.calls[0][0]).toBe('https://flow.example.com/api/auth');
  });

  it('on Android, it keeps itself up to date: update checks run and the update dialog is mounted', async () => {
    await boot({ native: true });
    expect(state.startUpdateChecks).toHaveBeenCalledOnce();
    expect(document.getElementById('update-root')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new CustomEvent('flow:update', { detail: { update: { build: 9, name: 'Flow 1.0.9' }, reason: 'manual' } }));
    });
    expect(screen.getByRole('dialog', { name: 'Update available' })).toBeInTheDocument();
  });

  it('in the browser there are no update checks', async () => {
    await boot();
    expect(state.startUpdateChecks).not.toHaveBeenCalled();
    expect(document.getElementById('update-root')).toBeNull();
  });

  it('plugs the app settings and sign-out into the shared UI', async () => {
    await boot();
    const { platform } = await import('@flow/platform.js');
    const { default: AppSettings, signOut } = await import('../../src/AppSettings.jsx');
    expect(platform.SettingsExtra).toBe(AppSettings);
    expect(platform.onSignOut).toBe(signOut);
  });

  it('registers the service worker in the browser only', async () => {
    vi.stubEnv('DEV', false);
    const register = vi.fn().mockResolvedValue({});
    withServiceWorker(register);
    (await boot({ native: true })).load();
    expect(register).not.toHaveBeenCalled();
    (await boot()).load();
    expect(register).toHaveBeenCalledWith('/sw.js');
  });

  it('a service worker that fails to register does not break the app', async () => {
    vi.stubEnv('DEV', false);
    const register = vi.fn().mockRejectedValue(new Error('SecurityError: insecure origin'));
    withServiceWorker(register);
    (await boot()).load();
    await Promise.resolve();
    expect(register).toHaveBeenCalledOnce();
    expect(screen.getByText('Connect to your Flow Calendar server.')).toBeInTheDocument();
  });

  it('the dev server and browsers without service workers never register one', async () => {
    const register = vi.fn().mockResolvedValue({});
    withServiceWorker(register);
    vi.stubEnv('DEV', true);
    (await boot()).load();
    delete navigator.serviceWorker;
    vi.stubEnv('DEV', false);
    (await boot()).load();
    expect(register).not.toHaveBeenCalled();
  });
});
