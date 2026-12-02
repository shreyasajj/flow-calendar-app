import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ConnectScreen, { normalize } from '../../src/ConnectScreen.jsx';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('normalize', () => {
  it('adds https, strips slashes and a trailing /api', () => {
    expect(normalize('flow.example.com')).toBe('https://flow.example.com');
    expect(normalize(' http://192.168.1.20:3000/ ')).toBe('http://192.168.1.20:3000');
    expect(normalize('https://flow.example.com/api/')).toBe('https://flow.example.com');
    expect(normalize('   ')).toBe('');
  });
});

describe('<ConnectScreen>', () => {
  let reload;
  beforeEach(() => {
    reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload, origin: 'http://localhost' });
  });

  const connectTo = async (value) => {
    render(<ConnectScreen />);
    const input = screen.getByPlaceholderText('https://flow.example.com');
    await userEvent.clear(input);
    await userEvent.type(input, value);
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
  };

  it('verifies the server, stores it and reloads', async () => {
    const fetchMock = vi.fn(async () => json({ app: 'flow-calendar', ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    localStorage.setItem('flow_token', 'old-server-token');
    await connectTo('flow.example.com');
    expect(fetchMock.mock.calls[0][0]).toBe('https://flow.example.com/api/health');
    expect(localStorage.getItem('flow_server_url')).toBe('https://flow.example.com');
    expect(localStorage.getItem('flow_token')).toBeNull(); // new server → old token dropped
    expect(reload).toHaveBeenCalled();
  });

  it('accepts older servers without /api/health', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (String(url).endsWith('/health') ? json({}, 404) : json({ required: false }))));
    await connectTo('http://old.local:3000');
    expect(localStorage.getItem('flow_server_url')).toBe('http://old.local:3000');
  });

  it('refuses something that is not a Flow server', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ hello: 'world' })));
    await connectTo('example.com');
    expect(await screen.findByText(/not a Flow Calendar server/)).toBeInTheDocument();
    expect(localStorage.getItem('flow_server_url')).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('explains network / CORS failures', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await connectTo('unreachable.example');
    expect(await screen.findByText(/Could not connect.*CORS_ORIGINS/)).toBeInTheDocument();
  });

  it('reconnecting to the same server keeps the sign-in and offline snapshot', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ app: 'flow-calendar', ok: true })));
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    localStorage.setItem('flow_token', 'tok');
    localStorage.setItem('flow_snapshot', '{}');
    render(<ConnectScreen />);
    expect(screen.getByPlaceholderText('https://flow.example.com')).toHaveValue('https://flow.example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(localStorage.getItem('flow_token')).toBe('tok');
    expect(localStorage.getItem('flow_snapshot')).toBe('{}');
    expect(reload).toHaveBeenCalled();
  });
});

describe('<ConnectScreen> unhappy paths', () => {
  let reload;
  beforeEach(() => {
    reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload, origin: 'http://localhost' });
  });

  it('cannot connect to a blank address', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<ConnectScreen />);
    const input = screen.getByPlaceholderText('https://flow.example.com');
    await userEvent.clear(input);
    expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled();
    await userEvent.type(input, '   ');
    expect(screen.getByRole('button', { name: 'Connect' })).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a server that does not answer in time is reported as a timeout', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('The operation was aborted.', 'AbortError'); }));
    render(<ConnectScreen />);
    await userEvent.type(screen.getByPlaceholderText('https://flow.example.com'), 'slow.example');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText(/Timed out — is the server running/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled();
  });

  it('a server error is reported with its status, and nothing is saved', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ error: 'boom' }, 500)));
    render(<ConnectScreen />);
    await userEvent.type(screen.getByPlaceholderText('https://flow.example.com'), 'broken.example');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(await screen.findByText('Server responded with 500.')).toBeInTheDocument();
    expect(localStorage.getItem('flow_server_url')).toBeNull();
    expect(reload).not.toHaveBeenCalled();
  });

  it('a failed attempt keeps the current server and sign-in', async () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    localStorage.setItem('flow_token', 'tok');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    render(<ConnectScreen />);
    const input = screen.getByPlaceholderText('https://flow.example.com');
    await userEvent.clear(input);
    await userEvent.type(input, 'other.example');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    await screen.findByText(/Could not connect/);
    expect(localStorage.getItem('flow_server_url')).toBe('https://flow.example.com');
    expect(localStorage.getItem('flow_token')).toBe('tok');
  });
});
