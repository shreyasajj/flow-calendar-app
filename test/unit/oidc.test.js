import { describe, it, expect, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { browserLoginUrl } from '../../src/oidc.js';

describe('browserLoginUrl', () => {
  it('permits HTTP and HTTPS server web apps', () => {
    expect(browserLoginUrl('https://flow.example.com')).toBe('https://flow.example.com/');
    expect(browserLoginUrl('http://127.0.0.1:3000')).toBe('http://127.0.0.1:3000/');
  });
  it('rejects active content and non-web protocols', () => {
    for (const value of ['javascript:alert(1)', 'data:text/html,hello', 'file:///etc/passwd', 'ftp://example.com']) {
      expect(() => browserLoginUrl(value)).toThrow('Browser sign-in requires an HTTP or HTTPS server address.');
    }
    expect(() => browserLoginUrl('not a URL')).toThrow();
  });
});

describe('native app sign-in', async () => {
  const { challengeFor, startAppLogin, finishAppLogin } = await import('../../src/oidc.js');
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const pending = (server = 'https://flow.example.com') =>
    localStorage.setItem('flow_oidc_pending', JSON.stringify({ server, verifier: 'the-verifier' }));
  const link = 'com.flowcalendar.app://auth?code=one-time';

  it('derives the challenge exactly as the server checks it (base64url SHA-256)', async () => {
    for (const verifier of ['dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gXFrLHXv-M', 'a', '~'.repeat(64)]) {
      expect(await challengeFor(verifier)).toBe(createHash('sha256').update(verifier).digest('base64url'));
    }
  });

  it('opens the server login with the challenge of a fresh verifier it remembers', async () => {
    const openUrl = vi.fn();
    await startAppLogin('https://flow.example.com', openUrl);
    const { server, verifier } = JSON.parse(localStorage.getItem('flow_oidc_pending'));
    expect(server).toBe('https://flow.example.com');
    expect(verifier).toMatch(/^[\w-]{43}$/);
    expect(openUrl).toHaveBeenCalledWith(`https://flow.example.com/api/auth/oidc/login?app_challenge=${await challengeFor(verifier)}`);
    await startAppLogin('https://flow.example.com', openUrl);
    expect(JSON.parse(localStorage.getItem('flow_oidc_pending')).verifier).not.toBe(verifier);
  });

  it('refuses non-web servers', async () => {
    await expect(startAppLogin('javascript:alert(1)//', vi.fn())).rejects.toThrow('HTTP or HTTPS');
    expect(localStorage.getItem('flow_oidc_pending')).toBeNull();
  });

  it('ignores links that are not a sign-in it started', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(await finishAppLogin(link)).toBe(false); // nothing pending (e.g. a reused launch link)
    pending();
    for (const other of ['not a url', 'https://evil.example/auth?code=x', 'com.flowcalendar.app://other?code=x']) {
      expect(await finishAppLogin(other)).toBe(false);
    }
    expect(localStorage.getItem('flow_oidc_pending')).not.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('trades the code and verifier for a token and connects to that server', async () => {
    pending();
    localStorage.setItem('flow_server_url', 'https://previous.example.com');
    localStorage.setItem('flow_snapshot', '{}');
    const fetchMock = vi.fn(async () => json({ token: 'session' }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await finishAppLogin(link)).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://flow.example.com/api/auth/oidc/token');
    expect(JSON.parse(init.body)).toEqual({ code: 'one-time', verifier: 'the-verifier' });
    expect(localStorage.getItem('flow_token')).toBe('session');
    expect(localStorage.getItem('flow_server_url')).toBe('https://flow.example.com');
    expect(localStorage.getItem('flow_snapshot')).toBeNull();
    expect(localStorage.getItem('flow_oidc_pending')).toBeNull();
  });

  it('keeps the offline snapshot when signing in again to the same server', async () => {
    pending();
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    localStorage.setItem('flow_snapshot', '{}');
    vi.stubGlobal('fetch', vi.fn(async () => json({ token: 'session' })));
    expect(await finishAppLogin(link)).toBe(true);
    expect(localStorage.getItem('flow_snapshot')).toBe('{}');
  });

  it('reports failures and never keeps a used verifier', async () => {
    const cases = [
      ['com.flowcalendar.app://auth', null, 'did not complete'],
      [link, json({ error: 'Sign-in expired. Try again.' }, 400), 'Sign-in expired. Try again.'],
      [link, new Response('bad gateway', { status: 502 }), 'Sign-in failed (502).'],
      [link, json({}), 'Sign-in failed (200).'],
    ];
    for (const [url, response, message] of cases) {
      pending();
      vi.stubGlobal('fetch', vi.fn(async () => response));
      await expect(finishAppLogin(url)).rejects.toThrow(message);
      expect(localStorage.getItem('flow_oidc_pending')).toBeNull();
      expect(localStorage.getItem('flow_token')).toBeNull();
    }
  });
});
