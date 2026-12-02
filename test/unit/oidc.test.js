import { describe, it, expect } from 'vitest';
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
