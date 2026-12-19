// Taking things back (server 6a) end to end: the built PWA against a real server. A change made on
// the page shows "… · Undo" and is taken back from there; Settings lists recent changes; Today plans
// the rest of the day again and takes that back; "Take it" holds tonight in its yes, yes-but and
// no-anyway forms; the "Reset my day" shortcut resets once; "undo that" said to Flow takes back what
// was said. Each test runs a server of its own on a fresh database. The last pair runs the same build
// against a server from before 6a (E2E_OLD_SERVER_DIR): none of this shows, and the rest still works.
//
// The server and the browser start at a pinned Monday 12:15 PM UTC (below), so "tonight" is ahead and today's hours are open whatever the hour of the run.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { connectAndSignIn, openSettings, openTasks, pinPage, pinnable, startServer } from './helpers.js';

// Server and page start at a pinned Monday 12:15 PM in this zone (Phase 14, AA4), the hour this file
// chose a zone for, whatever the hour of the run; a server too old to be pinned (before Phase 13)
// runs on the real clock, and so does its page.
const ZONE = 'UTC';
const AT = Date.UTC(2030, 0, 7, 12, 15);
test.use({ timezoneId: ZONE, locale: 'en-US' });

/** Work hours are open now on a weekday, personal hours on a weekend (the defaults: 9–17 and 9–19). */
const weekend = () => ['Sat', 'Sun'].includes(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short' }).format(AT));
const category = () => (weekend() ? 'personal' : 'work');

/** A fresh server in that zone, without the sample tasks a fresh install makes. */
async function freshServer(request, options = {}) {
  const pinned = pinnable(options.serverDir);
  const server = await startServer(request, { tz: ZONE, ...(pinned ? { now: AT } : {}), ...options });
  server.pinned = pinned;
  for (const t of await server.api('/tasks')) await server.api(`/tasks/${t.id}`, { method: 'DELETE' });
  return server;
}
/** Sign in with the page's clock at the server's pinned instant (when it is pinned). */
const signIn = async (page, server) => {
  if (server.pinned) await pinPage(page, AT);
  await connectAndSignIn(page, server.url);
};

/**
 * A day a reset changes: started (when day shape is on), then one task planned now and kept there by
 * the freeze window, then a task marked as soon as possible, which an ordinary replan puts after it
 * and a reset puts first.
 */
async function dayToReset(server) {
  if ((await server.api('/day')).shape.on) await server.api('/day/start', { method: 'POST', data: { source: 'button' } });
  await server.api('/tasks', { method: 'POST', data: { title: 'Sort the receipts', duration_minutes: 60, category: category() } });
  await server.api('/tasks', { method: 'POST', data: { title: 'Call the bank', duration_minutes: 60, category: category(), priority: 'asap' } });
  return (await server.api('/schedule')).blocks.map(({ id, task_id: taskId, start_ts: start, end_ts: end }) => ({ id, taskId, start, end }));
}
const blocksOf = async (server) => (await server.api('/schedule')).blocks.map(({ id, task_id: taskId, start_ts: start, end_ts: end }) => ({ id, taskId, start, end }));
const linesOf = async (server, verb) => (await server.api('/journal?limit=200')).entries.filter((l) => l.verb === verb);

test.describe('Taking things back, against a server from 6a on', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('delete a task, undo it from the line, and it is planned again', async ({ page, request }) => {
    server = await freshServer(request);
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Undo me', duration_minutes: 60 } });
    await signIn(page, server);
    await openTasks(page);
    await page.locator('.task-row', { hasText: 'Undo me' }).click();
    await page.getByRole('button', { name: 'Delete' }).click();
    const line = page.locator('.undo-bar');
    await expect(line).toHaveText('‘Undo me’ deleted · Undo');
    expect((await server.api('/tasks')).map((t) => t.id)).not.toContain(task.id);
    await line.getByRole('button', { name: 'Undo' }).click();
    await expect(line).toHaveText('Taken back');
    expect((await server.api('/tasks')).map((t) => t.id)).toContain(task.id);
    expect((await server.api('/schedule')).blocks.some((b) => b.task_id === task.id)).toBe(true);
    await expect(page.locator('.task-row', { hasText: 'Undo me' })).toBeVisible();
    await expect(line).toHaveCount(0, { timeout: 5000 }); // "Taken back" goes after three seconds
  });

  test('recent changes lists what was done, and takes one back from there', async ({ page, request }) => {
    server = await freshServer(request);
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Water the plants', duration_minutes: 30 } });
    await server.api(`/tasks/${task.id}`, { method: 'PATCH', data: { status: 'done' } });
    await signIn(page, server);
    await openSettings(page);
    await page.locator('summary', { hasText: /^Recent changes$/ }).click();
    const fold = page.locator('details', { has: page.locator('summary', { hasText: /^Recent changes$/ }) });
    const done = fold.locator('li', { hasText: '‘Water the plants’ marked done' });
    await expect(done).toBeVisible();
    await expect(fold.locator('li', { hasText: '‘Water the plants’ added' })).toBeVisible();
    await done.getByRole('button', { name: 'Undo' }).click();
    await expect(fold.locator('li.undone', { hasText: '‘Water the plants’ marked done' })).toContainText('Taken back');
    expect((await server.api('/tasks')).find((t) => t.id === task.id).status).not.toBe('done');
    // What Flow does by itself is listed beside it, in words.
    await page.getByText('What Flow does by itself', { exact: true }).click();
    await expect(page.locator('.autonomy-row').first()).toContainText(/ — (Does it|Does it and tells you|Never by itself)$/);
  });

  test('reset the day and undo it: the plan of before comes back', async ({ page, request }) => {
    server = await freshServer(request);
    const before = await dayToReset(server);
    await signIn(page, server);
    const today = page.locator('section.today');
    await today.getByRole('button', { name: 'Plan the rest of today again' }).click();
    // From 8a the sentence leaves out the time ("Planned the rest of today again."); before, "Planned again from 2 PM.".
    await expect(today.locator('.today-reset-said')).toContainText(/^(Planned again from .+|Planned the rest of today again)\. \d+ things? moved/);
    expect(await linesOf(server, 'day.reset')).toHaveLength(1);
    expect(await blocksOf(server)).not.toEqual(before);
    const line = page.locator('.undo-bar');
    await expect(line).toContainText(/^Planned the rest of today again from \d{1,2}(:\d\d)? PM · Undo$/);
    await line.getByRole('button', { name: 'Undo' }).click();
    await expect(line).toHaveText('Taken back');
    expect(await blocksOf(server)).toEqual(before);
  });

  test('the Reset my day shortcut resets once', async ({ page, request }) => {
    server = await freshServer(request);
    await dayToReset(server);
    await signIn(page, server);
    await page.goto('/?action=reset-day');
    await expect(page.locator('.today-reset-said')).toContainText(/^(Planned again from |Planned the rest of today again\.)/);
    await expect.poll(() => new URL(page.url()).search).toBe('');
    await page.reload();
    await expect(page.locator('section.today').getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(page.locator('section.today').getByRole('button', { name: 'Plan the rest of today again' })).toBeVisible();
    expect(await linesOf(server, 'day.reset')).toHaveLength(1);
  });

  test('"undo that" through /api/say takes back what was just said, and recent changes shows it', async ({ page, request }) => {
    server = await freshServer(request);
    const before = await dayToReset(server);
    const reset = await server.api('/say', { method: 'POST', data: { text: 'reset my day', source: 'home_assistant' } });
    expect(reset.spoken).toMatch(/^I planned the rest of today again from \d{1,2}(:\d\d)? PM\./);
    const back = await server.api('/say', { method: 'POST', data: { text: 'undo that', source: 'home_assistant' } });
    expect(back.spoken).toMatch(/^Took back: Planned the rest of today again from \d{1,2}(:\d\d)? PM\./);
    expect(await blocksOf(server)).toEqual(before);
    await signIn(page, server);
    await openSettings(page);
    await page.locator('summary', { hasText: /^Recent changes$/ }).click();
    await expect(page.locator('li.undone', { hasText: 'Planned the rest of today again' })).toContainText('Taken back');
  });

  /** Ask "Tonight" on Today and wait for the answer. */
  async function askTonight(page) {
    const today = page.locator('section.today');
    await today.getByText('Could I take time off?').click();
    await today.getByRole('button', { name: 'Tonight' }).click();
    return today.locator('.today-check');
  }
  /** A task that needs tonight: it may start when tonight does and is due when it ends. */
  async function needsTonight(kind) {
    const { span } = await server.api('/freedom/check?span=tonight');
    await server.api('/tasks', { method: 'POST', data: { title: 'Pack for the trip', duration_minutes: 60, category: 'personal', earliest_start_ts: span.from, deadline_ts: span.to, deadline_kind: kind } });
  }
  const timeOff = async () => (await server.api('/events')).filter((e) => e.title === 'Time off');

  test('take tonight off from Today when nothing needs it, and undo it', async ({ page, request }) => {
    server = await freshServer(request);
    await signIn(page, server);
    const said = await askTonight(page);
    await expect(said).toContainText(/^Yes, you can take tonight off \(.+\): nothing would be late\./);
    await said.getByRole('button', { name: 'Take it' }).click();
    await expect(page.locator('section.today')).toContainText(/Taken\. “Time off” is on your calendar, .+–.+\./);
    expect(await timeOff()).toHaveLength(1);
    const line = page.locator('.undo-bar');
    await expect(line).toContainText(/^Time off .+ · Undo$/);
    await line.getByRole('button', { name: 'Undo' }).click();
    await expect(line).toHaveText('Taken back');
    expect(await timeOff()).toHaveLength(0);
  });

  test('a yes-but is taken and what it costs is said', async ({ page, request }) => {
    server = await freshServer(request);
    await needsTonight('soft');
    await signIn(page, server);
    const said = await askTonight(page);
    await expect(said).toContainText(/^Yes, you can take tonight off \(.+\), but not everything stays on time\./);
    await said.getByRole('button', { name: 'Take it' }).click();
    const taken = page.locator('section.today .today-check', { hasText: 'Taken.' });
    await expect(taken).toContainText('“Pack for the trip” will be later than you meant');
    expect(await timeOff()).toHaveLength(1);
  });

  test('a no is never taken without "anyway"; anyway takes it and says what is short', async ({ page, request }) => {
    server = await freshServer(request);
    await needsTonight('hard');
    await signIn(page, server);
    const said = await askTonight(page);
    await expect(said).toContainText(/^No, not tonight/);
    await expect(said.getByRole('button', { name: 'Take it', exact: true })).toHaveCount(0);
    expect(await timeOff()).toHaveLength(0);
    await said.getByRole('button', { name: 'Take it anyway' }).click();
    const taken = page.locator('section.today .today-check', { hasText: 'Taken anyway.' });
    await expect(taken).toContainText(/“Pack for the trip” must be done by .+ and is now .+ short\./);
    expect(await timeOff()).toHaveLength(1);
    expect((await linesOf(server, 'time.off'))[0].undoable).toBe(true);
  });
});

// New app, previous server: a checkout of the server from before 6a (the P5 branch, feat/freedom),
// with its dependencies installed, named by E2E_OLD_SERVER_DIR.
test.describe('Against a server from before 6a', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from before 6a to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no undo line, no Changes in Settings, no reset link and no Take it; the rest still works', async ({ page, request }) => {
    server = await freshServer(request, { serverDir: path.resolve(oldDir) });
    // Really a server from before 6a (an older one still has Today: else the pairs of today.spec.js
    // apply). E2E_OLD_SERVER_DIR may name a later server (6a, for the pair of 6b): then this pair has nothing to check.
    test.skip((await server.fetch('/autonomy')).status() !== 404, 'E2E_OLD_SERVER_DIR is a server from 6a on');
    test.skip((await server.fetch('/today')).status() === 404, 'E2E_OLD_SERVER_DIR is a server from before P5');
    if ((await server.api('/day')).shape.on) await server.api('/day/start', { method: 'POST', data: { source: 'button' } });
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Plain old task', duration_minutes: 30 } });
    await signIn(page, server);
    const today = page.locator('section.today');
    await expect(today.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(today.getByRole('button', { name: 'Plan the rest of today again' })).toHaveCount(0);
    // The check still answers, and says it changed nothing; there is nothing to take.
    const said = await askTonightOld(page);
    await expect(said).toContainText('Nothing has been changed or reserved.');
    await expect(said.getByRole('button', { name: /Take it/ })).toHaveCount(0);
    // Marking done works, and no undo line follows.
    await openTasks(page);
    await page.locator('.task-row', { hasText: 'Plain old task' }).getByTitle('Complete').click();
    await expect.poll(async () => (await server.api('/tasks')).find((t) => t.id === task.id).status).toBe('done');
    await expect(page.locator('.undo-bar')).toHaveCount(0);
    await openSettings(page);
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.getByText('Recent changes')).toHaveCount(0);
    await expect(page.getByText('What Flow does by itself')).toHaveCount(0);
  });

  test('the Reset my day shortcut does nothing, and the address is tidied', async ({ page, request }) => {
    server = await freshServer(request, { serverDir: path.resolve(oldDir) });
    test.skip((await server.fetch('/autonomy')).status() !== 404, 'E2E_OLD_SERVER_DIR is a server from 6a on');
    await signIn(page, server);
    await page.goto('/?action=reset-day');
    await expect(page.locator('.app')).toBeVisible();
    await expect.poll(() => new URL(page.url()).search).toBe('');
    await expect(page.locator('.today-reset-said')).toHaveCount(0);
    expect((await server.fetch('/day/reset', { method: 'POST', data: {} })).status()).toBe(404);
  });

  async function askTonightOld(page) {
    const today = page.locator('section.today');
    await today.getByText('Could I take time off?').click();
    await today.getByRole('button', { name: 'The next hour' }).click();
    return today.locator('.today-check');
  }
});
