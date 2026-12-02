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
});
