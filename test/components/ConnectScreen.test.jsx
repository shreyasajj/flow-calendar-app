import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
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

  it('switching server first ends the session on the old one', async () => {
    localStorage.setItem('flow_server_url', 'https://old.example.com');
    localStorage.setItem('flow_token', 'old-session');
    const fetchMock = vi.fn(async (url) => {
      if (String(url).endsWith('/auth/logout')) {
        expect(localStorage.getItem('flow_token')).toBe('old-session'); // still held while the old server is told
        return json({ ok: true });
      }
      return json({ app: 'flow-calendar', ok: true });
    });
    vi.stubGlobal('fetch', fetchMock);
    await connectTo('new.example.com');
    const logout = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/auth/logout'));
    expect(logout[0]).toBe('https://old.example.com/api/auth/logout');
    expect(logout[1].method).toBe('POST');
    expect(logout[1].headers['x-auth-token']).toBe('old-session');
    expect(localStorage.getItem('flow_token')).toBeNull();
    expect(localStorage.getItem('flow_server_url')).toBe('https://new.example.com');
    expect(reload).toHaveBeenCalled();
  });

  it('an old server that cannot be reached does not stop the switch', async () => {
    localStorage.setItem('flow_server_url', 'https://old.example.com');
    localStorage.setItem('flow_token', 'old-session');
    vi.stubGlobal('fetch', vi.fn(async (url) => {
      if (String(url).endsWith('/auth/logout')) throw new TypeError('Failed to fetch');
      return json({ app: 'flow-calendar', ok: true });
    }));
    await connectTo('new.example.com');
    expect(localStorage.getItem('flow_token')).toBeNull();
    expect(localStorage.getItem('flow_server_url')).toBe('https://new.example.com');
    expect(reload).toHaveBeenCalled();
  });

  it('reconnecting to the same server keeps the sign-in and offline snapshot', async () => {
    const fetchMock = vi.fn(async () => json({ app: 'flow-calendar', ok: true }));
    vi.stubGlobal('fetch', fetchMock);
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    localStorage.setItem('flow_token', 'tok');
    localStorage.setItem('flow_snapshot', '{}');
    render(<ConnectScreen />);
    expect(screen.getByPlaceholderText('https://flow.example.com')).toHaveValue('https://flow.example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
    expect(localStorage.getItem('flow_token')).toBe('tok');
    expect(localStorage.getItem('flow_snapshot')).toBe('{}');
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/auth/logout'))).toBe(false);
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

describe('<ConnectScreen> edge cases', () => {
  beforeEach(() => {
    vi.stubGlobal('location', { ...window.location, reload: vi.fn(), origin: 'http://localhost:5174' });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  const type = async (value, user = userEvent) => {
    const input = screen.getByPlaceholderText('https://flow.example.com');
    await user.clear(input);
    await user.type(input, value);
    await user.click(screen.getByRole('button', { name: 'Connect' }));
  };

  it('in development the address starts as this page; in a release it starts empty', () => {
    const { unmount } = render(<ConnectScreen />);
    expect(screen.getByPlaceholderText('https://flow.example.com')).toHaveValue('http://localhost:5174');
    unmount();
    vi.stubEnv('DEV', false);
    render(<ConnectScreen />);
    expect(screen.getByPlaceholderText('https://flow.example.com')).toHaveValue('');
  });

  it('an address of only slashes does nothing', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<ConnectScreen />);
    await type('//');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(document.querySelector('.error')).toBeNull();
  });

  it('a health check that is not JSON is not a Flow server', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>Welcome to nginx</html>', { status: 200 })));
    render(<ConnectScreen />);
    await type('nginx.example');
    expect(await screen.findByText('That address answered, but it is not a Flow Calendar server.')).toBeInTheDocument();
  });

  it('an older server whose sign-in check is not JSON is reported with its status', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => (String(url).endsWith('/api/health')
      ? new Response('Not found', { status: 404 })
      : new Response('<html>login</html>', { status: 200 }))));
    render(<ConnectScreen />);
    await type('old.example');
    expect(await screen.findByText('Server responded with 404.')).toBeInTheDocument();
  });

  it('a server that never answers times out after 8 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    vi.stubGlobal('fetch', vi.fn((url, { signal }) => new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
    })));
    render(<ConnectScreen />);
    await type('silent.example', user);
    expect(screen.getByRole('button', { name: 'Connecting…' })).toBeDisabled();
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(await screen.findByText(/Timed out — is the server running/)).toBeInTheDocument();
  });
});

describe('Authelia servers', () => {
  beforeEach(() => {
    vi.stubGlobal('location', { ...window.location, reload: vi.fn(), origin: 'http://localhost' });
  });
  const connect = async () => {
    render(<ConnectScreen />);
    const input = screen.getByRole('textbox', { name: 'Server address' });
    await userEvent.clear(input);
    await userEvent.type(input, 'https://flow.example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Connect' }));
  };

  it('offers the server browser app for OIDC-only login without replacing the current connection', async () => {
    localStorage.setItem('flow_server_url', 'https://previous.example.com');
    localStorage.setItem('flow_token', 'existing');
    localStorage.setItem('flow_snapshot', '{}');
    vi.stubGlobal('fetch', vi.fn(async (url) => json(String(url).endsWith('/health')
      ? { app: 'flow-calendar', authRequired: true }
      : { required: true, oidc: true, password: false })));
    await connect();
    expect(await screen.findByRole('link', { name: 'Open Flow with Authelia' })).toHaveAttribute('href', 'https://flow.example.com/');
    expect(screen.getByRole('link')).toHaveAttribute('rel', 'noopener noreferrer');
    expect(localStorage.getItem('flow_server_url')).toBe('https://previous.example.com');
    expect(localStorage.getItem('flow_token')).toBe('existing');
    expect(localStorage.getItem('flow_snapshot')).toBe('{}');
    expect(location.reload).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Connect' })).toBeEnabled();
  });

  it('connects normally when OIDC also permits password authentication', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => json(String(url).endsWith('/health')
      ? { app: 'flow-calendar', authRequired: true }
      : { required: true, oidc: true, password: true })));
    await connect();
    expect(localStorage.getItem('flow_server_url')).toBe('https://flow.example.com');
    expect(location.reload).toHaveBeenCalled();
  });

  it('reports a failed sign-in probe and preserves the connection', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url) => String(url).endsWith('/health')
      ? json({ app: 'flow-calendar', authRequired: true }) : json({}, 503)));
    await connect();
    expect(await screen.findByText('Sign-in check responded with 503.')).toBeInTheDocument();
    expect(location.reload).not.toHaveBeenCalled();
  });
});
