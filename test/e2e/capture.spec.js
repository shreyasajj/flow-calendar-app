import { test, expect } from '@playwright/test';
import { api, connectAndSignIn, openSettings, openTasks, E2E } from './helpers.js';

const isPhone = (page) => (page.viewportSize()?.width ?? 1000) < 700;

/** Every capture on the server with exactly this text. */
async function capturesOf(request, text) {
  const { captures } = await api(request, '/captures?limit=200');
  return captures.filter((c) => c.text === text);
}

/** Open the voice dialog, from the sidebar on a desktop or the microphone button on a phone. */
async function openVoice(page) {
  await (isPhone(page) ? page.locator('.bottom-nav .mic-fab') : page.locator('.sidebar').getByRole('button', { name: '🎤 Voice add' })).click();
}

test.describe('Thoughts handed to Flow are kept', () => {
  test('text shared while signed out is in the inbox exactly once after signing in', async ({ page, request }, testInfo) => {
    const text = `Shared while signed out ${testInfo.project.name} ${Date.now()}`;
    await connectAndSignIn(page);
    await openSettings(page);
    await page.locator('main').getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByText('This instance is password protected.')).toBeVisible();

    // The share arrives while signed out: the sign-in screen is shown, and signing in reloads.
    await page.goto(`/?text=${encodeURIComponent(text)}`);
    await page.getByPlaceholder('Password').fill(E2E.password);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await expect(page.getByPlaceholder(/type it here/)).toHaveValue(text);
    expect(await capturesOf(request, text)).toEqual([]); // nothing sent while the user decides
    await page.getByRole('button', { name: 'Save for later' }).click();
    await expect(page.locator('.toast')).toContainText('Saved');
    await expect.poll(async () => (await capturesOf(request, text)).length).toBe(1);
    expect((await capturesOf(request, text))[0].source).toBe('share');

    // Reloading again offers nothing more and sends nothing more.
    await page.reload();
    await expect(page.locator('.app')).toBeVisible();
    await expect(page.getByText('Ask Flow AI')).toHaveCount(0);
    expect(await capturesOf(request, text)).toHaveLength(1);
  });

  test('closing the dialog with shared text keeps it in the inbox', async ({ page, request }, testInfo) => {
    const text = `Shared then closed ${testInfo.project.name} ${Date.now()}`;
    await connectAndSignIn(page);
    await page.goto(`/?text=${encodeURIComponent(text)}`);
    await expect(page.getByPlaceholder(/type it here/)).toHaveValue(text);
    await page.locator('.voice-modal').getByRole('button', { name: 'Close dialog' }).click();
    await expect(page.locator('.toast')).toContainText('Saved');
    await expect.poll(async () => (await capturesOf(request, text)).length).toBe(1);
  });

  test('a thought saved while the server cannot be reached is shown as waiting, then sent once', async ({ page, request }, testInfo) => {
    const text = `Said offline ${testInfo.project.name} ${Date.now()}`;
    await connectAndSignIn(page);
    await page.route(`${E2E.serverUrl}/api/capture`, (route) => route.abort('internetdisconnected'));
    await openVoice(page);
    await page.getByPlaceholder(/type it here/).fill(text);
    await page.getByRole('button', { name: 'Save for later' }).click();
    await expect(page.locator('.toast')).toHaveText('Saved on this device. Flow sends it the next time it is open and can reach the server.');

    await openTasks(page);
    await page.locator('.tasks-view').getByRole('button', { name: /^Inbox · \d+$/ }).click();
    await expect(page.getByRole('heading', { name: 'Waiting on this device (1)' })).toBeVisible();
    await expect(page.locator('.inbox-panel').getByText(text)).toBeVisible();
    expect(await capturesOf(request, text)).toEqual([]);

    // Reachable again: the next start sends it, once, and it no longer waits.
    await page.unroute(`${E2E.serverUrl}/api/capture`);
    await page.reload();
    await expect.poll(async () => (await capturesOf(request, text)).length).toBe(1);
    await openTasks(page);
    await page.locator('.tasks-view').getByRole('button', { name: /^Inbox · \d+$/ }).click();
    await expect(page.getByRole('heading', { name: /Waiting on this device/ })).toHaveCount(0);
  });
});
