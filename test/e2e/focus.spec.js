// Focus sessions (server 6b) end to end: the built PWA against a real server. Start on Today, +30
// min, a refused extension and "Extend anyway", Pause and Resume, Done and its undo, Stop for now
// (the task is not offered again at once), the undo of a start, an extension the page asks for with
// an until that has changed, "give me another hour" said to Flow, and a reset during a session. Each
// test runs a server of its own on a fresh database. The last pair runs the same build against a
// server from 6a (E2E_OLD_SERVER_DIR): none of it shows, and the rest still works.
//
// The server and the browser start at a pinned Monday 12:15 PM UTC (below), so today's hours are open and bedtime is far whatever the hour of the run.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { connectAndSignIn, openSettings, openTasks, pinPage, pinnable, startServer } from './helpers.js';

// Server and page start at a pinned Monday 12:15 PM in this zone (Phase 14, AA4), the hour this file
// chose a zone for, whatever the hour of the run; a server too old to be pinned (before Phase 13)
// runs on the real clock, and so does its page.
const ZONE = 'UTC';
const AT = Date.UTC(2030, 0, 7, 12, 15);
test.use({ timezoneId: ZONE, locale: 'en-US' });

const MIN = 60 * 1000;
/** Work hours are open now on a weekday, personal hours on a weekend (the defaults). */
const weekend = () => ['Sat', 'Sun'].includes(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short' }).format(AT));
const category = () => (weekend() ? 'personal' : 'work');

/** A fresh server in that zone, its day started, without the sample tasks a fresh install makes, and one task. */
async function withTask(request, title = 'Write the report', { shape = true, minutes = 90, ...options } = {}) {
  const pinned = pinnable(options.serverDir);
  const server = await startServer(request, { tz: ZONE, ...(pinned ? { now: AT } : {}), ...options });
  server.pinned = pinned;
  for (const t of await server.api('/tasks')) await server.api(`/tasks/${t.id}`, { method: 'DELETE' });
  if (!shape) await server.api('/profile', { method: 'PUT', data: { values: { day_shape: false } } });
  if ((await server.api('/day')).shape.on) await server.api('/day/start', { method: 'POST', data: { source: 'button' } });
  const { task } = await server.api('/tasks', { method: 'POST', data: { title, duration_minutes: minutes, category: category() } });
  return { server, task };
}
/** Sign in with the page's clock at the server's pinned instant (when it is pinned). */
const signIn = async (page, server) => {
  if (server.pinned) await pinPage(page, AT);
  await connectAndSignIn(page, server.url);
};
const sessionOf = async (server) => (await server.api('/today')).session;

test.describe('Focus sessions, against a server from 6b on', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('start the recommended task on Today, add thirty minutes, finish it, and take the finish back', async ({ page, request }) => {
    let task;
    ({ server, task } = await withTask(request));
    await signIn(page, server);
    const today = page.locator('section.today');
    await today.getByRole('button', { name: 'Start Write the report' }).click();
    const session = today.locator('.session');
    await expect(session).toContainText(/Write the report · (just started|\d+ min) · until /);
    await expect(page.locator('.undo-bar')).toContainText(/^Started ‘Write the report’ until .+ · Undo$/);
    const started = await sessionOf(server);
    expect(started.task_id).toBe(task.id);
    // The only control of the view now is the session's: no Start for anything else.
    await expect(today.getByRole('button', { name: /^Start / })).toHaveCount(0);
    await session.getByRole('button', { name: '+30 min' }).click();
    await expect.poll(async () => (await sessionOf(server)).until).toBe(started.until + 30 * MIN);
    await expect(page.locator('.undo-bar')).toContainText(/until .+ · Undo$/);
    await session.getByRole('button', { name: 'Done' }).click();
    await expect.poll(async () => (await server.api('/tasks')).find((t) => t.id === task.id).status).toBe('done');
    await expect(today.locator('.session')).toHaveCount(0);
    const line = page.locator('.undo-bar');
    await expect(line).toContainText(/^Marked ‘Write the report’ done after .+ · Undo$/);
    await line.getByRole('button', { name: 'Undo' }).click();
    await expect(line).toHaveText('Taken back');
    expect((await server.api('/tasks')).find((t) => t.id === task.id).status).not.toBe('done');
  });

  test('an extension that would cost a hard date is refused with its reason; Extend anyway is a second, quiet step', async ({ page, request }) => {
    let task;
    // Day shape off: no break after the session; and the session covers the whole task, so no rest of
    // it is kept in the firm hours after the session, ahead of what comes next.
    ({ server, task } = await withTask(request, 'Write the report', { shape: false, minutes: 30 }));
    const { session } = await server.api('/focus/start', { method: 'POST', data: { task_id: task.id, minutes: 30 } });
    // Half an hour of work that may start only once the session ends and is due 45 minutes after:
    // it fits (from the next quarter hour), and thirty more minutes of the session would make it late.
    await server.api('/tasks', { method: 'POST', data: {
      title: 'Pay the invoice', duration_minutes: 30, category: category(), earliest_start_ts: session.until, deadline_ts: session.until + 45 * MIN, deadline_kind: 'hard',
    } });
    await signIn(page, server);
    const box = page.locator('section.today .session');
    await box.getByRole('button', { name: '+30 min' }).click();
    const refusal = box.locator('.session-refusal');
    await expect(refusal).toContainText(/^Not now: “Pay the invoice” would miss .+ by \d+ (min|h)/);
    expect((await sessionOf(server)).until).toBe(session.until);
    const anyway = refusal.getByRole('button', { name: 'Extend anyway' });
    await expect(anyway).toHaveClass(/link-btn/);
    await anyway.click();
    await expect.poll(async () => (await sessionOf(server)).until).toBe(session.until + 30 * MIN);
    const lines = (await server.api('/journal?limit=50')).entries.filter((l) => l.verb === 'focus.extend');
    expect(lines.map((l) => [l.kind, l.undoable])).toEqual([['action', true], ['failure', false]]);
  });

  test('pause and resume, and Stop for now: the task is not offered again at once', async ({ page, request }) => {
    let task;
    ({ server, task } = await withTask(request));
    await server.api('/focus/start', { method: 'POST', data: { task_id: task.id } });
    await signIn(page, server);
    const today = page.locator('section.today');
    const box = today.locator('.session');
    await box.getByRole('button', { name: 'Pause' }).click();
    await expect(box).toContainText(/paused since .+ · held until /);
    expect((await sessionOf(server)).state).toBe('paused');
    // A pause is a record of time worked: no undo line.
    await expect(page.locator('.undo-bar')).toHaveCount(0);
    await box.getByRole('button', { name: 'Resume' }).click();
    await expect(box).toContainText(/ · until /);
    expect((await sessionOf(server)).state).toBe('running');
    await box.getByText('More').click();
    await box.getByRole('button', { name: 'Stop for now' }).click();
    await expect(today.locator('.session')).toHaveCount(0);
    const after = await server.api('/today');
    expect(after.session).toBeNull();
    expect(after.next_action.task_id).not.toBe(task.id);
    await expect(today.getByRole('button', { name: 'Start Write the report' })).toHaveCount(0);
  });

  test('a start taken back from the undo line leaves no session, and the plan it was', async ({ page, request }) => {
    let task;
    ({ server, task } = await withTask(request));
    const before = (await server.api('/schedule')).blocks.map((b) => [b.id, b.task_id, b.start_ts, b.end_ts]);
    await signIn(page, server);
    await page.locator('section.today').getByRole('button', { name: 'Start Write the report' }).click();
    const line = page.locator('.undo-bar');
    await expect(line).toContainText(/^Started/);
    expect((await sessionOf(server)).task_id).toBe(task.id);
    await line.getByRole('button', { name: 'Undo' }).click();
    await expect(line).toHaveText('Taken back');
    expect(await sessionOf(server)).toBeNull();
    expect((await server.api('/schedule')).blocks.map((b) => [b.id, b.task_id, b.start_ts, b.end_ts])).toEqual(before);
    await expect(page.locator('section.today .session')).toHaveCount(0);
  });

  test('+30 min asked with an until that has changed elsewhere extends nothing more and says so', async ({ page, request }) => {
    let task;
    ({ server, task } = await withTask(request));
    const { session } = await server.api('/focus/start', { method: 'POST', data: { task_id: task.id } });
    await signIn(page, server);
    const box = page.locator('section.today .session');
    await expect(box).toBeVisible();
    // Another device asks for thirty minutes first; this page still shows the until before.
    await server.api('/focus/extend', { method: 'POST', data: { session_id: session.id, until: session.until } });
    await box.getByRole('button', { name: '+30 min' }).click();
    await expect(page.locator('section.today')).toContainText('That session had already changed.');
    expect((await sessionOf(server)).until).toBe(session.until + 30 * MIN);
  });

  test('"give me another hour" said to Flow extends a running session; a reset keeps the session', async ({ page, request }) => {
    let task;
    ({ server, task } = await withTask(request));
    const { session } = await server.api('/focus/start', { method: 'POST', data: { task_id: task.id } });
    const said = await server.api('/say', { method: 'POST', data: { text: 'give me another hour' } });
    expect(said.spoken).toMatch(/^Done\. You have until /);
    expect((await sessionOf(server)).until).toBe(session.until + 60 * MIN);
    await signIn(page, server);
    const today = page.locator('section.today');
    await expect(today.locator('.session')).toBeVisible();
    await server.api('/day/reset', { method: 'POST', data: {} });
    expect((await sessionOf(server)).id).toBe(session.id);
    await page.reload();
    await expect(page.locator('section.today .session')).toContainText('Write the report');
  });
});

// New app, previous server: a copy of the server at 6a (feat/undo) with its dependencies, named by
// E2E_OLD_SERVER_DIR.
test.describe('Against a server from 6a', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from 6a to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no Start, no session, no Start now and no session switch; the rest still works', async ({ page, request }) => {
    let task;
    ({ server, task } = await withTask(request, 'Plain old task', { serverDir: path.resolve(oldDir) }));
    // Really a 6a server: it can take things back, and has no sessions.
    test.skip((await server.fetch('/autonomy')).status() === 404, 'E2E_OLD_SERVER_DIR is a server from before 6a');
    // E2E_OLD_SERVER_DIR may name a later server (6b, for the pair of 7a): then this pair has nothing to check.
    test.skip((await server.api('/today')).can?.focus === true, 'E2E_OLD_SERVER_DIR is a server from 6b on');
    expect((await server.api('/today')).can.focus).toBeUndefined();
    expect((await server.fetch('/focus/start', { method: 'POST', data: { task_id: task.id } })).status()).toBe(404);
    await signIn(page, server);
    const today = page.locator('section.today');
    await expect(today.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(today.getByText('Plain old task')).toBeVisible();
    await expect(page.getByRole('button', { name: /^Start / })).toHaveCount(0);
    await expect(today.locator('.session')).toHaveCount(0);
    await openTasks(page);
    await page.locator('.task-row', { hasText: 'Plain old task' }).click();
    await expect(page.getByRole('button', { name: 'Start now' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Cancel' }).click();
    // Marking done still works, with its undo line (6a).
    await page.locator('.task-row', { hasText: 'Plain old task' }).getByTitle('Complete').click();
    await expect.poll(async () => (await server.api('/tasks')).find((t) => t.id === task.id).status).toBe('done');
    await expect(page.locator('.undo-bar')).toContainText('Undo');
    await openSettings(page);
    await page.getByText('What Flow does by itself').click();
    await expect(page.getByText('Lets a running session go on')).toHaveCount(0);
    await expect(page.locator('.autonomy-switch')).toHaveCount(1);
  });
});
