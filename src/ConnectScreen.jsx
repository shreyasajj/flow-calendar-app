import { useState } from 'react';
import { getServerUrl, setServerUrl } from '@flow/api.js';
import { browserLoginUrl, startAppLogin } from './oidc.js';
import { isNative, forgetPlan } from './native.js';
import { openExternal } from './updates.js';
import { endSession } from './AppSettings.jsx';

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
      if (data.app === 'flow-calendar') {
        if (!data.authRequired) return {};
        const auth = await fetch(`${url}/api/auth`, { signal: ctrl.signal });
        if (!auth.ok) throw new Error(`Sign-in check responded with ${auth.status}.`);
        return auth.json();
      }
      throw new Error('That address answered, but it is not a Flow Calendar server.');
    }
    // Older servers have no /api/health — fall back to the auth probe.
    const auth = await fetch(`${url}/api/auth`, { signal: ctrl.signal });
    const info = auth.ok ? await auth.json().catch(() => ({})) : {};
    if ('required' in info) return info;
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
  const [oidcUrl, setOidcUrl] = useState('');

  const connect = async (e) => {
    e.preventDefault();
    const target = normalize(url);
    if (!target) return;
    setBusy(true);
    setError('');
    setOidcUrl('');
    try {
      const auth = await probe(target);
      if (auth.oidc && !auth.password) {
        // The Android app signs in through the browser and is handed a token back.
        if (isNative) await startAppLogin(target, openExternal);
        else setOidcUrl(browserLoginUrl(target));
        setBusy(false);
        return;
      }
      if (target !== getServerUrl()) {
        // Another server: clear the old plan off the phone and end the session on the old one
        // first, as signing out does.
        await forgetPlan();
        await endSession();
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
    <main className="login-screen">
      {/* noValidate + type="text": browsers reject "flow.example.com" or "192.168.1.20:3000" as URLs;
          normalize() adds the scheme instead. */}
      <form className="login-card connect-card" onSubmit={connect} noValidate>
        <h1 className="logo big">◆ Flow</h1>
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
        {oidcUrl && <div role="status" className="oidc-choice">
          <p>This server uses Authelia. Open its web app to sign in with your browser.</p>
          <a className="btn primary" href={oidcUrl} target="_blank" rel="noopener noreferrer">Open Flow with Authelia</a>
          <p className="hint">To use this app instead, install the Android app or ask your server administrator to also enable APP_PASSWORD.</p>
        </div>}
        {error && <div className="error" role="alert">{error}</div>}
        <button type="submit" className="btn primary" disabled={busy || !url.trim()}>
          {busy ? 'Connecting…' : 'Connect'}
        </button>
        <p className="hint connect-hint">
          The address you open Flow at in a browser, e.g. <code>https://flow.example.com</code>,{' '}
          <code>http://192.168.1.20:3000</code> or your Tailscale name.
        </p>
      </form>
    </main>
  );
}
