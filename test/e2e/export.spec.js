// Settings → Your data → Download my data (Phase 14, AA3), the built PWA against a real server: the
// file the browser saves parses, holds the task just made, and holds none of a made-up calendar
// password stored for a source, the secret of a Home Assistant token made before it, or the session
// the page signed in with. In the Android shell (the stand-in of test/e2e/native-shell.js) the
// button is not drawn; the sentences stay. Against the older server (E2E_OLD_SERVER_DIR, Phase 13)
// Settings has no "Your data" and asks for nothing it lacks. Server and page start at a pinned Monday 9:00 (UTC).
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { connectAndSignIn, openSettings, pinPage, startServer } from './helpers.js';
import { installNativeShell } from './native-shell.js';

test.use({ timezoneId: 'UTC', locale: 'en-US' });

const AT = Date.UTC(2030, 0, 7, 9, 0);
const PASSWORD = 'made-up-calendar-password-7f3a';

let server;
test.afterEach(async () => {
  await server?.stop();
  server = null;
});

test('Download my data saves a file that parses, holds the task just made and none of the made-up calendar password stored for a source, a token\'s secret or the session', async ({ page, request }) => {
  server = await startServer(request, { now: AT });
  const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Renew the passport', duration_minutes: 30, category: 'personal' } });
  server.write((db) => db.prepare(`INSERT INTO calendar_sources (id, name, type, url, username, password, push_enabled, created_at)
    VALUES ('src-e2e', 'Work calendar', 'caldav', 'http://127.0.0.1:9/calendars/me', 'me', ?, 0, ?)`).run(PASSWORD, AT));
  // A Home Assistant token: the export may name it, never carry the secret shown once.
  const made = await server.api('/tokens', { method: 'POST', data: { name: 'Kitchen speaker', scopes: ['say'] } });
  expect(made.token).toMatch(/^flow_/);
  await pinPage(page, AT);
  await connectAndSignIn(page, server.url);
  const session = await page.evaluate(() => localStorage.getItem('flow_token'));
  expect(session?.length).toBeGreaterThan(16);
  await openSettings(page);
  const block = page.getByRole('region', { name: 'Your data' });
  await expect(block).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent('download'), block.getByRole('button', { name: 'Download my data' }).click()]);
  const text = fs.readFileSync(await download.path(), 'utf8');
  const file = JSON.parse(text);
  expect(file.tables.tasks.map((t) => [t.id, t.title])).toContainEqual([task.id, 'Renew the passport']);
  expect(file.tables.calendar_sources.map((s) => s.name)).toEqual(['Work calendar']);
  expect(text).not.toContain(PASSWORD);
  expect(text).not.toContain(made.token);
  expect(text).not.toContain(session);
});

test('in the app\'s shell the button is not there; the sentences stay', async ({ page, request }) => {
  server = await startServer(request, { now: AT });
  await installNativeShell(page);
  await pinPage(page, AT);
  await connectAndSignIn(page, server.url);
  await openSettings(page);
  const block = page.getByRole('region', { name: 'Your data' });
  await expect(block).toContainText('Flow keeps a copy of its database every day for a week');
  await expect(block.getByRole('button', { name: 'Download my data' })).toHaveCount(0);
});

test('against the older server Settings has no "Your data" and no request answers 404', async ({ page, request }) => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no older server to run against');
  server = await startServer(request, { now: AT, serverDir: path.resolve(oldDir) });
  test.skip((await server.api('/today')).can?.export === true, 'E2E_OLD_SERVER_DIR is a server that exports');
  const failed = [];
  page.on('response', (r) => { if (r.url().includes('/api/') && r.status() === 404) failed.push(r.url()); });
  await pinPage(page, AT);
  await connectAndSignIn(page, server.url);
  await openSettings(page);
  await expect(page.getByRole('heading', { name: 'Time zone' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Your data' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Download my data' })).toHaveCount(0);
  expect(failed).toEqual([]);
});
