import { expect } from '@playwright/test';
import { E2E } from '../../playwright.config.js';

export { E2E };

/** Real API call straight to the server (to verify what the UI did). */
export async function api(request, p, { method = 'GET', data } = {}) {
  const res = await request.fetch(`${E2E.serverUrl}/api${p}`, {
    method,
    headers: { 'x-auth-token': E2E.password },
    data,
  });
  expect(res.ok(), `${method} ${p} → ${res.status()}`).toBeTruthy();
  return res.json();
}

/** Go through the real connect + sign-in flow. */
export async function connectAndSignIn(page) {
  await page.goto('/');
  await page.getByLabel('Server address').fill(E2E.serverUrl);
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByText('This instance is password protected.')).toBeVisible();
  await page.getByPlaceholder('Password').fill(E2E.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.app')).toBeVisible();
}
