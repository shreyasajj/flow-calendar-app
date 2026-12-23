// On Android, an OIDC-only server is signed in to through the system browser.
import { it, expect, vi } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const native = vi.hoisted(() => ({ startAppLogin: vi.fn(), openExternal: vi.fn(), forgetPlan: vi.fn() }));
vi.mock('../../src/native.js', () => ({ isNative: true, forgetPlan: native.forgetPlan }));
vi.mock('../../src/updates.js', () => ({ openExternal: native.openExternal }));
vi.mock('../../src/oidc.js', async (importOriginal) => ({ ...(await importOriginal()), startAppLogin: native.startAppLogin }));
const { default: ConnectScreen } = await import('../../src/ConnectScreen.jsx');

const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

it('starts Authelia sign-in in the browser instead of offering the web app', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url) => json(String(url).endsWith('/health')
    ? { app: 'flow-calendar', authRequired: true }
    : { required: true, oidc: true, password: false })));
  native.startAppLogin.mockResolvedValue();
  render(<ConnectScreen />);
  const input = screen.getByRole('textbox', { name: 'Server address' });
  await userEvent.clear(input);
  await userEvent.type(input, 'flow.example.com');
  await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
  expect(native.startAppLogin).toHaveBeenCalledWith('https://flow.example.com', native.openExternal);
  expect(screen.queryByRole('link', { name: 'Open Flow with Authelia' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled();
  expect(localStorage.getItem('flow_server_url')).toBeNull(); // saved only once signed in
});

it('connecting to another server empties the widget and cancels reminders first; reconnecting to the same one does not', async () => {
  vi.stubGlobal('location', { ...window.location, reload: vi.fn() });
  vi.stubGlobal('fetch', vi.fn(async () => json({ app: 'flow-calendar', authRequired: false })));
  const seen = [];
  native.forgetPlan.mockImplementation(async () => { seen.push(localStorage.getItem('flow_snapshot')); });
  const connect = async (address) => {
    render(<ConnectScreen />);
    const input = screen.getByRole('textbox', { name: 'Server address' });
    await userEvent.clear(input);
    await userEvent.type(input, address);
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    cleanup();
  };
  localStorage.setItem('flow_server_url', 'https://flow.example.com');
  localStorage.setItem('flow_snapshot', '{"tasks":[]}');
  await connect('flow.example.com');
  expect(native.forgetPlan).not.toHaveBeenCalled();
  await connect('other.example.com');
  expect(seen).toEqual(['{"tasks":[]}']); // before the old server's plan was forgotten
  expect(localStorage.getItem('flow_snapshot')).toBeNull();
  vi.unstubAllGlobals();
});
