import { test, expect } from '@playwright/test';
import { api, connectAndSignIn, E2E } from './helpers.js';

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

  test('a wrong password is rejected', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Server address').fill(E2E.serverUrl);
    await page.getByRole('button', { name: 'Connect' }).click();
    await page.getByPlaceholder('Password').fill('not-it');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText('Wrong password')).toBeVisible();
  });

  test('connecting to something that is not a Flow server fails clearly', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Server address').fill('http://127.0.0.1:9');
    await page.getByRole('button', { name: 'Connect' }).click();
    await expect(page.getByText(/Could not connect/)).toBeVisible();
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
    await expect(page.getByText('Add task by voice')).toBeVisible();
    await expect(page.getByPlaceholder(/type it here/)).toHaveValue('Dentist book a cleaning next week');
  });

  test('offline: the last synced plan is shown, then recovers', async ({ page }) => {
    await connectAndSignIn(page);
    await page.route(`${E2E.serverUrl}/**`, (route) => route.abort('internetdisconnected'));
    await page.reload();
    await expect(page.getByText(/Offline — showing your plan from/)).toBeVisible();
    await page.unroute(`${E2E.serverUrl}/**`);
    await page.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByText(/Offline — showing your plan/)).toHaveCount(0);
  });

  test('settings show the connected server and can switch servers', async ({ page }) => {
    await connectAndSignIn(page);
    const isPhone = (page.viewportSize()?.width ?? 1000) < 700;
    await (isPhone ? page.locator('.bottom-nav').getByText('Setup') : page.locator('.sidebar').getByText('Settings')).click();
    await expect(page.getByText(E2E.serverUrl)).toBeVisible();
    await page.getByRole('button', { name: /switch server/i }).click();
    await expect(page.getByLabel('Server address')).toBeVisible();
  });
});
