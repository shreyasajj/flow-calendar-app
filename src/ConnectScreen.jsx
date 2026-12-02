import { useState } from 'react';
import { getServerUrl, setServerUrl } from '@flow/api.js';

export function normalize(input) {
  let url = input.trim().replace(/\/+$/, '');
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
  return url.replace(/\/api$/, '');
}

async function probe(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`${url}/api/health`, { signal: ctrl.signal });
    if (res.ok) {
      const data = await res.json().catch(() => ({}));
      if (data.app === 'flow-calendar') return;
      throw new Error('That address answered, but it is not a Flow Calendar server.');
    }
    // Older servers have no /api/health — fall back to the auth probe.
    const auth = await fetch(`${url}/api/auth`, { signal: ctrl.signal });
    if (auth.ok && 'required' in (await auth.json().catch(() => ({})))) return;
    throw new Error(`Server responded with ${res.status}.`);
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Timed out — is the server running and reachable from this device?', { cause: e });
    if (e instanceof TypeError) {
      throw new Error(
        'Could not connect. Check the address, that this device can reach it, and that the server allows this app (CORS_ORIGINS).',
        { cause: e },
      );
    }
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

export default function ConnectScreen() {
  const [url, setUrl] = useState(getServerUrl() || (import.meta.env.DEV ? window.location.origin : ''));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const connect = async (e) => {
    e.preventDefault();
    const target = normalize(url);
    if (!target) return;
    setBusy(true);
    setError('');
    try {
      await probe(target);
      if (target !== getServerUrl()) {
        localStorage.removeItem('flow_token');
        localStorage.removeItem('flow_snapshot');
      }
      setServerUrl(target);
      window.location.reload();
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };

  return (
    <div className="login-screen">
      {/* noValidate + type="text": browsers reject "flow.example.com" or "192.168.1.20:3000" as URLs;
          normalize() adds the scheme instead. */}
      <form className="login-card connect-card" onSubmit={connect} noValidate>
        <div className="logo big">◆ Flow</div>
        <p>Connect to your Flow Calendar server.</p>
        <input
          type="text"
          inputMode="url"
          aria-label="Server address"
          autoCapitalize="off"
          autoCorrect="off"
          placeholder="https://flow.example.com"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          autoFocus
        />
        {error && <div className="error">{error}</div>}
        <button type="submit" className="btn primary" disabled={busy || !url.trim()}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
        <p className="hint connect-hint">
          The address you open Flow at in a browser, e.g. <code>https://flow.example.com</code>,{' '}
          <code>http://192.168.1.20:3000</code> or your Tailscale name.
        </p>
      </form>
    </div>
  );
}
