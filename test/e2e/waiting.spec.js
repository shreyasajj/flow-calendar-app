// Waiting, the question and a project's marks (server 8b) end to end: the built PWA against a real
// server. A task marked as waiting says why on its row and leaves the plan; It's here plans it, and
// the undo line makes it wait again; a task after another is released when that one is marked done;
// "Am I forgetting anything?" with a thought the extractor has not sorted says it cannot be sure; an
// active project with no open task says "No next step."; the form's three fields survive a reload.
// Each test runs a server of its own on a fresh database, at the real time, so each asserts what
// holds at any hour (a block is asserted only where the horizon must hold one). The last pair runs
// the same build against a server from 8a (E2E_OLD_SERVER_DIR): none of it shows.
//
// The server and the browser start at a pinned Monday 12:15 PM UTC (below).
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { connectAndSignIn, openProjects, openTaskForm, openTasks, openToday, pinPage, pinnable, startServer, taskRow } from './helpers.js';

// Server and page start at a pinned Monday 12:15 PM in this zone (Phase 14, AA4), the hour this file
// chose a zone for, whatever the hour of the run; a server too old to be pinned (before Phase 13)
// runs on the real clock, and so does its page.
const ZONE = 'UTC';
const AT = Date.UTC(2030, 0, 7, 12, 15);
test.use({ timezoneId: ZONE, locale: 'en-US' });

const DAY = 24 * 60 * 60 * 1000;
/** Work hours are open now on a weekday, personal hours on a weekend (the defaults). */
const weekend = () => ['Sat', 'Sun'].includes(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short' }).format(AT));
const category = () => (weekend() ? 'personal' : 'work');

/** A fresh server in that zone, its day started, with none of the sample tasks or projects a fresh install makes. */
async function fresh(request, options = {}) {
  const pinned = pinnable(options.serverDir);
  const server = await startServer(request, { tz: ZONE, ...(pinned ? { now: AT } : {}), ...options });
  server.pinned = pinned;
  for (const t of await server.api('/tasks')) await server.api(`/tasks/${t.id}`, { method: 'DELETE' });
  for (const p of await server.api('/projects')) await server.api(`/projects/${p.id}`, { method: 'DELETE' });
  if ((await server.api('/day')).shape.on) await server.api('/day/start', { method: 'POST', data: { source: 'button' } });
  return server;
}
/** Sign in with the page's clock at the server's pinned instant (when it is pinned). */
const signIn = async (page, server) => {
  if (server.pinned) await pinPage(page, AT);
  await connectAndSignIn(page, server.url);
};
const newTask = async (server, title, over = {}) => (await server.api('/tasks', { method: 'POST', data: { title, duration_minutes: 60, category: category(), ...over } })).task;
const taskOf = async (server, id) => (await server.api('/tasks')).find((t) => t.id === id);
const blocksOf = async (server, taskId) => (await server.api('/schedule')).blocks.filter((b) => b.task_id === taskId);
/** `ts` as a datetime-local field holds it in the test's zone. */
const localInput = (ts) => new Intl.DateTimeFormat('sv-SE', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).format(ts).replace(' ', 'T');

test.describe('Waiting and the question, against a server from 8b on', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('mark a task as waiting: its row says why and the server says not planned; It\'s here: the reason is gone; undo: it waits again', async ({ page, request }) => {
    server = await fresh(request);
    const task = await newTask(server, 'Send the invoice');
    await signIn(page, server);
    const shownOnToday = (await page.locator('section.today').textContent()).includes('Send the invoice');
    const form = await openTaskForm(page, 'Send the invoice');
    await form.getByText('More', { exact: true }).click();
    await form.getByLabel('Waiting on').fill('Sam');
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);
    const row = taskRow(page, 'Send the invoice');
    await expect(row.locator('.waiting-hint')).toHaveText(/^Waits on Sam since /);
    await expect(row).toContainText('Not planned while it waits.');
    await expect.poll(async () => (await taskOf(server, task.id)).not_planned).toEqual({ reason: 'waiting' });
    expect((await taskOf(server, task.id)).waiting).toMatchObject({ on: 'Sam', after: null, planned: false, circular: false });
    expect(await blocksOf(server, task.id)).toEqual([]);
    // It's here: one tap, and the reason is gone.
    await row.getByRole('button', { name: "It's here" }).click();
    await expect(row.locator('.waiting-hint')).toHaveCount(0);
    await expect(row).not.toContainText('Not planned while it waits.');
    const released = await taskOf(server, task.id);
    expect([released.waiting_on, released.waiting, released.not_planned]).toEqual([null, undefined, undefined]);
    expect((await blocksOf(server, task.id)).length).toBeGreaterThan(0);
    if (shownOnToday) {
      await openToday(page);
      await expect(page.locator('section.today')).toContainText('Send the invoice');
      await openTasks(page);
    }
    // The undo line takes It's here back: it waits again.
    const line = page.locator('.undo-bar');
    await expect(line).toContainText('no longer waits');
    await line.getByRole('button', { name: 'Undo' }).click();
    await expect(line).toHaveText('Taken back');
    await expect.poll(async () => (await taskOf(server, task.id)).waiting_on).toBe('Sam');
    expect((await taskOf(server, task.id)).not_planned).toEqual({ reason: 'waiting' });
    expect(await blocksOf(server, task.id)).toEqual([]);
    await expect(row.locator('.waiting-hint')).toHaveText(/^Waits on Sam since /);
  });

  test('a task after another is released when that one is marked done', async ({ page, request }) => {
    server = await fresh(request);
    const draft = await newTask(server, 'Draft the letter');
    const review = await newTask(server, 'Review the letter', { after_task_id: draft.id });
    expect((await taskOf(server, review.id)).waiting).toMatchObject({ on: null, after: { id: draft.id, title: 'Draft the letter' } });
    expect(await blocksOf(server, review.id)).toEqual([]);
    await signIn(page, server);
    await openTasks(page);
    const row = taskRow(page, 'Review the letter');
    await expect(row.locator('.waiting-hint')).toHaveText('After “Draft the letter”');
    await expect(row.getByRole('button', { name: "It's here" })).toHaveCount(0);
    await taskRow(page, 'Draft the letter').getByTitle('Complete').click();
    await expect(row.locator('.waiting-hint')).toHaveCount(0);
    const after = await taskOf(server, review.id);
    expect([after.after_task_id, after.waiting, after.not_planned]).toEqual([draft.id, undefined, undefined]);
    // Released in the act that closed the other: planned within the horizon.
    expect((await blocksOf(server, review.id)).length).toBeGreaterThan(0);
  });

  test('"Am I forgetting anything?" with a thought the extractor has not sorted says it cannot be sure', async ({ page, request }) => {
    server = await fresh(request);
    const now = AT;
    // As a capture waiting for the extractor is kept: stored, not processed.
    server.write((db) => db.prepare("INSERT INTO captures (id, text, source, status, next_attempt_at, created_at) VALUES ('c1', ?, 'api', 'pending', ?, ?)")
      .run('call the plumber about the boiler', now + DAY, now));
    const answer = await server.api('/open-loops');
    expect(answer.complete).toBe(false);
    expect(answer.unknowns).toContainEqual({ type: 'captures_pending', count: 1 });
    expect(answer.said).toMatch(/^I cannot be sure: 1 thought is not sorted/);
    await signIn(page, server);
    const today = page.locator('section.today');
    const link = today.getByRole('button', { name: 'Am I forgetting anything?' });
    await link.click();
    await expect(today.locator('.loops-answer .loops-doubt')).toHaveText(/^Flow cannot be sure: 1 thing you said is not sorted/);
    await expect(today.locator('.loops-answer')).not.toContainText('Nothing I know of is open');
    // A second press closes it.
    await link.click();
    await expect(today.locator('.loops-answer')).toHaveCount(0);
  });

  test('an active project with no open task says "No next step."', async ({ page, request }) => {
    server = await fresh(request);
    const project = await server.api('/projects', { method: 'POST', data: { name: 'Garden shed' } });
    expect((await server.api('/projects')).find((p) => p.id === project.id).marks.map((m) => m.said)).toEqual(['No next step.']);
    await signIn(page, server);
    await openProjects(page);
    const row = page.getByRole('region', { name: 'Active' }).locator('.project-item', { hasText: 'Garden shed' });
    await expect(row.locator('.project-marks')).toHaveText('No next step.');
  });

  test('the task form\'s three fields survive a reload', async ({ page, request }) => {
    server = await fresh(request);
    const draft = await newTask(server, 'Draft the letter');
    const task = await newTask(server, 'Post the letter');
    const ask = localInput(AT + 3 * DAY).replace(/T.*$/, 'T10:00');
    await signIn(page, server);
    let form = await openTaskForm(page, 'Post the letter');
    await form.getByText('More', { exact: true }).click();
    await form.getByLabel('Waiting on').fill('The printer');
    await form.getByLabel('Ask me on').fill(ask);
    await form.getByLabel('After', { exact: true }).selectOption({ label: 'Draft the letter' });
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);
    const saved = await taskOf(server, task.id);
    expect([saved.waiting_on, localInput(saved.follow_up_ts), saved.after_task_id]).toEqual(['The printer', ask, draft.id]);
    await page.reload();
    await expect(page.locator('.app')).toBeVisible();
    form = await openTaskForm(page, 'Post the letter');
    // A waiting task opens with More open and its fields as they are.
    await expect(form.getByLabel('Waiting on')).toBeVisible();
    await expect(form.getByLabel('Waiting on')).toHaveValue('The printer');
    await expect(form.getByLabel('Ask me on')).toHaveValue(ask);
    await expect(form.getByLabel('After', { exact: true })).toHaveValue(draft.id);
  });
});

// New app, previous server: a copy of the server at 8a (feat/projects, 4ba6fc0) with its
// dependencies, named by E2E_OLD_SERVER_DIR.
test.describe('Against a server from 8a', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from 8a to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no waiting fields, no hint, no question on Today, and the Projects tab as 8a drew it', async ({ page, request }) => {
    server = await fresh(request, { serverDir: path.resolve(oldDir) });
    const today = await server.api('/today');
    test.skip(today.can?.projects !== true || today.can?.waiting === true, 'E2E_OLD_SERVER_DIR is not a server from 8a');
    expect([today.can.waiting, today.can.loops]).toEqual([undefined, undefined]);
    expect((await server.fetch('/open-loops')).status()).toBe(404);
    await server.api('/projects', { method: 'POST', data: { name: 'Garden shed' } });
    const task = await newTask(server, 'Plain old task');
    await signIn(page, server);
    const todayView = page.locator('section.today');
    await expect(todayView).toContainText('Plain old task');
    await expect(todayView.getByRole('button', { name: 'Am I forgetting anything?' })).toHaveCount(0);
    await expect(todayView.locator('.waiting-hint')).toHaveCount(0);
    const form = await openTaskForm(page, 'Plain old task');
    await form.getByText('More', { exact: true }).click();
    await expect(form.getByLabel('Waiting on')).toHaveCount(0);
    await expect(form.getByLabel('Ask me on')).toHaveCount(0);
    await expect(form.getByLabel('After', { exact: true })).toHaveCount(0);
    await form.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(form).toHaveCount(0);
    const row = taskRow(page, 'Plain old task');
    await expect(row.locator('.waiting-hint')).toHaveCount(0);
    await expect(row.getByRole('button', { name: "It's here" })).toHaveCount(0);
    expect((await server.api('/tasks')).find((t) => t.id === task.id).waiting_on).toBeUndefined();
    await openProjects(page);
    const active = page.getByRole('region', { name: 'Active' });
    await expect(active.locator('.project-count')).toHaveText('1 active · limit 3');
    await expect(active.locator('.project-item', { hasText: 'Garden shed' })).toBeVisible();
    await expect(page.locator('.projects-view .project-marks')).toHaveCount(0);
    await expect(page.locator('.projects-view')).not.toContainText('No next step.');
  });
});
