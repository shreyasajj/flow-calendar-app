import { test, expect } from '@playwright/test';
import { api, connectAndSignIn, openSettings, E2E } from './helpers.js';

// Happy paths only: real server, real browser, real HTTP/CORS. Failure handling
// (wrong password, not a Flow server, offline) is covered by component tests.
test.describe('Flow app against a real server', () => {
  test('first launch: connect to the server, sign in, see the plan', async ({ page }) => {
    await connectAndSignIn(page);
    // The seed data's tasks are scheduled by the real server.
    await page.goto('/');
    await expect(page.getByText('Could not reach the Flow Calendar server.')).toHaveCount(0);
    const isPhone = (page.viewportSize()?.width ?? 1000) < 700;
    await (isPhone ? page.locator('.bottom-nav').getByText('Tasks') : page.locator('.sidebar').getByText('Tasks')).click();
    await expect(page.getByText('Explore Flow Calendar')).toBeVisible();
  });

  test('creating a task in the UI schedules it on the server', async ({ page, request }, testInfo) => {
    const title = `E2E task ${testInfo.project.name} ${Date.now()}`;
    await connectAndSignIn(page);
    const isPhone = (page.viewportSize()?.width ?? 1000) < 700;
    if (isPhone) {
      await page.locator('.bottom-nav').getByText('Tasks').click();
      await page.locator('.tasks-view').getByRole('button', { name: '+ New task' }).click();
    } else {
      await page.locator('.sidebar').getByRole('button', { name: '+ New task' }).click();
    }
    await page.getByPlaceholder('Task name').fill(title);
    await page.getByLabel('Duration').selectOption('60');
    await page.getByRole('button', { name: 'Add & schedule' }).click();
    await expect(page.getByText('Schedule updated')).toBeVisible();

    const tasks = await api(request, '/tasks');
    const created = tasks.find((t) => t.title === title);
    expect(created).toBeTruthy();
    expect(created.duration_minutes).toBe(60);
    const schedule = await api(request, '/schedule');
    expect(schedule.blocks.some((b) => b.task_id === created.id)).toBe(true);
  });

  test('completing a task from the list updates the server', async ({ page, request }) => {
    const { task } = await api(request, '/tasks', { method: 'POST', data: { title: `Complete me ${Date.now()}`, duration_minutes: 30 } });
    await connectAndSignIn(page);
    const isPhone = (page.viewportSize()?.width ?? 1000) < 700;
    await (isPhone ? page.locator('.bottom-nav').getByText('Tasks') : page.locator('.sidebar').getByText('Tasks')).click();
    await page.locator('.task-row', { hasText: task.title }).getByTitle('Complete').click();
    await expect(page.getByText('Task completed 🎉')).toBeVisible();
    const after = (await api(request, '/tasks')).find((t) => t.id === task.id);
    expect(after.status).toBe('done');
  });

  test('shared text opens AI capture prefilled (PWA share target)', async ({ page }) => {
    await connectAndSignIn(page);
    await page.goto('/?title=Dentist&text=book%20a%20cleaning%20next%20week');
    await expect(page.getByText('Ask Flow AI')).toBeVisible();
    await expect(page.getByPlaceholder(/type it here/)).toHaveValue('Dentist book a cleaning next week');
  });

  test('a repeating event from the server shows on the plan and opens with its repeat settings', async ({ page, request }) => {
    const title = `E2E gym ${Date.now()}`;
    // Started yesterday at this time, so today's occurrence is now, whatever the time zones.
    const start = Date.now() - 24 * 60 * 60 * 1000;
    const { event } = await api(request, '/events', {
      method: 'POST',
      data: { title, start_ts: start, end_ts: start + 60 * 60 * 1000, repeat: { freq: 'daily' }, fixed: true },
    });
    await connectAndSignIn(page);
    const item = page.getByTitle(title).first();
    await expect(item).toContainText(`↻ ${title}`);
    await item.click();
    await expect(page.getByLabel('Apply to')).toHaveValue('this');
    await page.getByLabel('Apply to').selectOption('series');
    await expect(page.getByRole('combobox', { name: /^Repeat/ })).toHaveValue('daily');
    await expect(page.getByLabel(/Fixed time/)).toBeChecked();
    await api(request, `/events/${event.id}?scope=series`, { method: 'DELETE' });
  });

  test('settings show the connected server and can switch servers', async ({ page }) => {
    await connectAndSignIn(page);
    const isPhone = (page.viewportSize()?.width ?? 1000) < 700;
    await (isPhone ? page.locator('.bottom-nav').getByText('Setup') : page.locator('.sidebar').getByText('Settings')).click();
    await expect(page.getByText(E2E.serverUrl)).toBeVisible();
    await page.getByRole('button', { name: /switch server/i }).click();
    await expect(page.getByLabel('Server address')).toBeVisible();
  });

  test('sign out returns to the sign-in screen and the old session is refused', async ({ page, request }) => {
    await connectAndSignIn(page);
    const token = await page.evaluate(() => localStorage.getItem('flow_token'));
    expect(token).toBeTruthy();
    expect(token).not.toBe(E2E.password);
    await openSettings(page);
    await page.locator('main').getByRole('button', { name: 'Sign out', exact: true }).click();
    await expect(page.getByText('This instance is password protected.')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('flow_token'))).toBeNull();
    const after = await request.get(`${E2E.serverUrl}/api/tasks`, { headers: { 'x-auth-token': token } });
    expect(after.status()).toBe(401);
  });

  test('a token created in Settings is accepted by the server and refused on settings', async ({ page, request }) => {
    await connectAndSignIn(page);
    await openSettings(page);
    const section = page.locator('section', { has: page.getByRole('heading', { name: 'Home Assistant and other voice devices' }) });
    await section.getByRole('button', { name: 'Create token' }).click();
    const token = await section.getByLabel('Token').inputValue();
    expect(token).toMatch(/^flow_/);
    const bearer = { authorization: `Bearer ${token}` };

    const capture = await request.post(`${E2E.serverUrl}/api/capture`, { headers: bearer, data: { text: `E2E token check ${Date.now()}`, source: 'api', wait_ms: 0 } });
    expect(capture.status()).toBe(201);
    const settings = await request.get(`${E2E.serverUrl}/api/settings`, { headers: bearer });
    expect(settings.status()).toBe(403);

    // Done hides the token; revoking it (after the question) stops it working.
    await section.getByRole('button', { name: 'Done' }).click();
    await expect(section.getByLabel('Token')).toHaveCount(0);
    page.once('dialog', (dialog) => dialog.accept());
    await section.locator('.list-row', { hasText: 'Home Assistant' }).first().getByRole('button', { name: 'Revoke' }).click();
    await expect.poll(async () => (await request.post(`${E2E.serverUrl}/api/capture`, { headers: bearer, data: { text: 'after revoke', source: 'api', wait_ms: 0 } })).status()).toBe(401);
  });
});
