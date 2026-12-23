// Authelia (OIDC) sign-in. The Android app can't use the server's browser
// cookie, so it signs in through the system browser and gets a token back:
//   1. startAppLogin() keeps a random verifier and opens the server's login
//      with app_challenge = SHA-256(verifier).
//   2. After Authelia, the server sends the browser to
//      com.flowcalendar.app://auth?code=… (a one-time code, ~60s).
//   3. finishAppLogin() trades code + verifier for a session token, sent as x-auth-token.
import { getServerUrl, setServerUrl } from '@flow/api.js';

const PENDING_KEY = 'flow_oidc_pending';
const APP_SCHEME = 'com.flowcalendar.app:';

/** Restrict external sign-in links to web URLs before rendering them. */
export function browserLoginUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Browser sign-in requires an HTTP or HTTPS server address.');
  }
  return url.href;
}

const base64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)))
  .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/** SHA-256 of the verifier, base64url-encoded (43 characters). */
export async function challengeFor(verifier) {
  return base64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
}

/** Open `server`'s Authelia sign-in in the browser via `openUrl`, remembering how to finish it. */
export async function startAppLogin(server, openUrl) {
  const loginUrl = browserLoginUrl(`${server}/api/auth/oidc/login`);
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  localStorage.setItem(PENDING_KEY, JSON.stringify({ server, verifier }));
  await openUrl(`${loginUrl}?app_challenge=${await challengeFor(verifier)}`);
}

/**
 * Handle a deep link. Returns false if it isn't a sign-in we started (other links,
 * or one already used); true once signed in; throws when the server refuses.
 */
export async function finishAppLogin(link) {
  let url;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
  if (url.protocol !== APP_SCHEME || url.host !== 'auth' || !pending) return false;
  localStorage.removeItem(PENDING_KEY);
  const code = url.searchParams.get('code');
  if (!code) throw new Error('Authelia sign-in did not complete. Try again.');
  const res = await fetch(`${pending.server}/api/auth/oidc/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code, verifier: pending.verifier }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.token) throw new Error(data.error || `Sign-in failed (${res.status}).`);
  if (pending.server !== getServerUrl()) localStorage.removeItem('flow_snapshot');
  setServerUrl(pending.server);
  localStorage.setItem('flow_token', data.token);
  return true;
}
