/** Restrict external sign-in links to web URLs before rendering them. */
export function browserLoginUrl(value) {
  const url = new URL(value);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Browser sign-in requires an HTTP or HTTPS server address.');
  }
  return url.href;
}
