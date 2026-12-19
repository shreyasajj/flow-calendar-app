// The page from the keyboard alone (Phase 14, AA3), the built PWA against a real server: Tab reaches
// Today's next action, Enter opens its form, Escape closes it and focus is back where it was; the voice
// dialog, opened by the keyboard, keeps Tab inside (moving among its controls) and closes with
// Escape; Settings' jump link to "Your data", reached with Tab, lands on its heading. Server and
// page start at a pinned Monday 9:00 (UTC), so the next action is the same whatever the hour of the run.
import { test, expect } from '@playwright/test';
import { connectAndSignIn, openSettings, pinPage, startServer } from './helpers.js';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const AT = Date.UTC(2030, 0, 7, 9, 0);

let server;
test.afterEach(async () => {
  await server?.stop();
  server = null;
});

/** A server at AT with one task to do and none of the sample ones, its day started; the page signed in at AT. */
async function open(page, request) {
  server = await startServer(request, { now: AT });
  for (const t of await server.api('/tasks')) await server.api(`/tasks/${t.id}`, { method: 'DELETE' });
  if ((await server.api('/day')).shape.on) await server.api('/day/start', { method: 'POST', data: { source: 'button' } });
  await server.api('/tasks', { method: 'POST', data: { title: 'Write the report', duration_minutes: 60, category: 'work' } });
  await pinPage(page, AT);
  await connectAndSignIn(page, server.url);
}

/** Press Tab until the focused element matches `test` (at most `limit` times). → whether it did */
async function tabTo(page, test_, limit = 80) {
  for (let i = 0; i < limit; i += 1) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(test_)) return true;
  }
  return false;
}

test('with the keyboard alone: Tab to the next action, Enter opens its form, Escape closes it and focus is back on the row', async ({ page, request }) => {
  await open(page, request);
  await expect(page.locator('section.today')).toContainText('Write the report');
  expect(await tabTo(page, () => document.activeElement?.tagName === 'BUTTON' && /Write the report/.test(document.activeElement.textContent))).toBe(true);
  await page.keyboard.press('Enter');
  const form = page.getByRole('dialog', { name: 'Edit task' });
  await expect(form).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
  expect(await page.evaluate(() => /Write the report/.test(document.activeElement?.textContent ?? ''))).toBe(true);
});

test('the voice dialog opens from its button by the keyboard, keeps Tab inside and closes with Escape', async ({ page, request }) => {
  await open(page, request);
  expect(await tabTo(page, () => /Voice add/.test(document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || ''))).toBe(true);
  await page.keyboard.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press('Tab');
    expect(await dialog.evaluate((d) => {
      (window.visited ??= new Set()).add(document.activeElement);
      return d.contains(document.activeElement);
    })).toBe(true);
  }
  // Tab moved among the dialog's controls, not stuck on one.
  expect(await page.evaluate(() => window.visited.size)).toBeGreaterThan(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
});

test('Settings\' jump link to "Your data" lands on its heading', async ({ page, request }) => {
  await open(page, request);
  await openSettings(page);
  expect(await tabTo(page, () => document.activeElement?.tagName === 'A' && document.activeElement.textContent === 'Your data'
    && document.activeElement.closest('nav')?.getAttribute('aria-label') === 'On this page')).toBe(true);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Your data' })).toBeFocused();
});
