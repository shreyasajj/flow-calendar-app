import { expect } from '@playwright/test';
import { E2E } from '../../playwright.config.js';

export { E2E };

let session = null;

/**
 * A session token for checking the server directly, signed in once per run. Works against servers
 * from before and after session tokens: older ones return the password as the token.
 */
export async function sessionToken(request) {
  if (!session) {
    const res = await request.post(`${E2E.serverUrl}/api/auth/login`, { data: { password: E2E.password } });
    expect(res.ok(), `POST /auth/login → ${res.status()}`).toBeTruthy();
    session = (await res.json()).token;
  }
  return session;
}

/** Real API call straight to the server (to verify what the UI did). */
export async function api(request, p, { method = 'GET', data } = {}) {
  const res = await request.fetch(`${E2E.serverUrl}/api${p}`, {
    method,
    headers: { 'x-auth-token': await sessionToken(request) },
    data,
  });
  expect(res.ok(), `${method} ${p} → ${res.status()}`).toBeTruthy();
  return res.json();
}

/** Open Settings, from the sidebar on a desktop or the bottom navigation on a phone. */
export async function openSettings(page) {
  const isPhone = (page.viewportSize()?.width ?? 1000) < 700;
  await (isPhone ? page.locator('.bottom-nav').getByText('Setup') : page.locator('.sidebar').getByText('Settings')).click();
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

const isPhone = (page) => (page.viewportSize()?.width ?? 1000) < 700;

/** Open the task list, from the sidebar on a desktop or the bottom navigation on a phone. */
export async function openTasks(page) {
  await (isPhone(page) ? page.locator('.bottom-nav').getByText('Tasks') : page.locator('.sidebar').getByText('Tasks')).click();
}

/** The planned block of the task titled `title` on the calendar, paging forward until it shows. */
export async function findBlock(page, title) {
  const block = page.locator('.cal-item.block', { has: page.locator('.item-title', { hasText: title }) }).first();
  for (let page_ = 0; page_ < 21 && !(await block.count()); page_ += 1) {
    await page.getByRole('button', { name: '›' }).click();
  }
  await expect(block).toBeVisible();
  return block;
}
