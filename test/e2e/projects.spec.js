// Projects with a state, and notes on where work was left (server 8a) end to end: the built PWA
// against a real server. Pausing a project takes its blocks out of Today and the undo line brings
// them back; a fourth active project asks first and can be kept as an idea; a session stopped, a
// line left, and the next start says where it was left (S-16); an idea in the inbox kept as a project
// plans nothing; a meeting the owner declined holds no time; on the phone's notification, Note on a
// paused session keeps the words. Each test runs a server of its own on a fresh database. The last
// pair runs the same build against a server from 7b (E2E_OLD_SERVER_DIR): none of it shows, and the
// rest is as before.
//
// The server and the browser start at a pinned Monday 12:15 PM UTC (below), so today's hours are open whatever the hour of the run.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { connectAndSignIn, openProjects, openTasks, openToday, pinPage, pinnable, startServer } from './helpers.js';
import { installNativeShell, alarms, tap } from './native-shell.js';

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
/**
 * The session's notification as last shown on the phone (session.js SESSION_ID 3): the last one
 * handed over without a time. The stand-in keeps one notification per id, and a running session's
 * is followed by the one set for its end under the same id, so it is read from the calls made.
 */
const shownSession = (page) => page.evaluate(() => window.__native.log
  .filter((c) => c.plugin === 'LocalNotifications' && c.method === 'schedule')
  .flatMap((c) => c.options.notifications)
  .filter((n) => n.id === 3 && !n.schedule)
  .at(-1) ?? null);

/**
 * A fresh server in that zone, its day started, with none of the sample tasks a fresh install makes
 * and (`clear`) none of its projects. `shape: false` turns day shape off.
 */
async function fresh(request, { shape = true, clear = true, ...options } = {}) {
  const pinned = pinnable(options.serverDir);
  const server = await startServer(request, { tz: ZONE, ...(pinned ? { now: AT } : {}), ...options });
  server.pinned = pinned;
  for (const t of await server.api('/tasks')) await server.api(`/tasks/${t.id}`, { method: 'DELETE' });
  if (clear) for (const p of await server.api('/projects')) await server.api(`/projects/${p.id}`, { method: 'DELETE' });
  if (!shape) await server.api('/profile', { method: 'PUT', data: { values: { day_shape: false } } });
  if ((await server.api('/day')).shape.on) await server.api('/day/start', { method: 'POST', data: { source: 'button' } });
  return server;
}
/** Sign in with the page's clock at the server's pinned instant (when it is pinned). */
const signIn = async (page, server) => {
  if (server.pinned) await pinPage(page, AT);
  await connectAndSignIn(page, server.url);
};

/** A fresh server with one active project, "Garden shed", and one task of it. */
async function withProject(request, options = {}) {
  const server = await fresh(request, options);
  const project = await server.api('/projects', { method: 'POST', data: { name: 'Garden shed' } });
  const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Paint the shed', duration_minutes: 90, category: category(), project_id: project.id } });
  return { server, project, task };
}
const blocksOf = async (server, taskId) => (await server.api('/schedule')).blocks.filter((b) => b.task_id === taskId);
const projectOf = async (server, id) => (await server.api('/projects')).find((p) => p.id === id);

test.describe('Projects and notes, against a server from 8a on', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('pause a project: its block is gone from Today, undo brings it back', async ({ page, request }) => {
    let project;
    let task;
    ({ server, project, task } = await withProject(request));
    const before = (await blocksOf(server, task.id)).map((b) => [b.start_ts, b.end_ts]);
    expect(before.length).toBeGreaterThan(0);
    await signIn(page, server);
    await expect(page.locator('section.today')).toContainText('Paint the shed');
    await openProjects(page);
    const active = page.getByRole('region', { name: 'Active' });
    await expect(active.locator('.project-count')).toHaveText('1 active · limit 3');
    const row = active.locator('.project-item', { hasText: 'Garden shed' });
    await row.getByText('More').click();
    await row.getByRole('button', { name: 'Pause' }).click();
    await expect(page.locator('.projects-view').getByRole('status')).toHaveText('1 task left the plan.');
    await expect(page.getByRole('region', { name: 'Paused' })).toContainText('Garden shed');
    expect((await projectOf(server, project.id)).status).toBe('paused');
    expect(await blocksOf(server, task.id)).toEqual([]);
    const line = page.locator('.undo-bar');
    await expect(line).toContainText(/^‘Garden shed’ paused · Undo$/);
    await openToday(page);
    await expect(page.locator('section.today')).not.toContainText('Paint the shed');
    await line.getByRole('button', { name: 'Undo' }).click();
    await expect(line).toHaveText('Taken back');
    expect((await projectOf(server, project.id)).status).toBe('active');
    expect((await blocksOf(server, task.id)).map((b) => [b.start_ts, b.end_ts])).toEqual(before);
    await expect(page.locator('section.today')).toContainText('Paint the shed');
  });

  test('a fourth project asks, and is kept as an idea', async ({ page, request }) => {
    server = await fresh(request);
    for (const name of ['Garden shed', 'Tax return', 'Choir']) await server.api('/projects', { method: 'POST', data: { name } });
    const plan = (await server.api('/schedule')).blocks;
    await signIn(page, server);
    await openProjects(page);
    await expect(page.getByRole('region', { name: 'Active' }).locator('.project-count')).toHaveText('3 active · limit 3');
    await page.locator('.projects-view').getByRole('button', { name: 'New project' }).click();
    await page.locator('.project-new').getByLabel('Name').fill('Learn Welsh');
    await page.locator('.project-new').getByRole('button', { name: 'Create' }).click();
    const question = page.getByRole('dialog', { name: 'Over the limit' });
    await expect(question).toBeVisible();
    await expect(question.locator('.limit-active li')).toHaveCount(3);
    // Keeping it as an idea is the first way on, and has the focus.
    const keep = question.getByRole('button', { name: 'Keep as an idea' });
    await expect(keep).toBeFocused();
    await keep.click();
    await expect(question).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Ideas' })).toContainText('Learn Welsh');
    await expect(page.getByRole('region', { name: 'Active' }).locator('.project-count')).toHaveText('3 active · limit 3');
    const projects = await server.api('/projects');
    expect(projects.filter((p) => p.name === 'Learn Welsh').map((p) => p.status)).toEqual(['idea']);
    expect(projects.filter((p) => p.status === 'active')).toHaveLength(3);
    expect((await server.api('/schedule')).blocks).toEqual(plan);
  });

  test('stop a session, leave a line, start again: the line is on Today and in the session', async ({ page, request }) => {
    let task;
    ({ server, task } = await withProject(request));
    const words = 'Sanded the north wall. The primer is in the van.';
    await signIn(page, server);
    const today = page.locator('section.today');
    await today.getByRole('button', { name: 'Start Paint the shed' }).click();
    const box = today.locator('.session');
    await expect(box).toContainText('Paint the shed');
    await box.getByText('More').click();
    await box.getByRole('button', { name: 'Stop for now' }).click();
    await expect(today.locator('.session')).toHaveCount(0);
    const field = today.getByLabel('Where did you leave “Paint the shed”? (optional)');
    await field.fill(words);
    await today.getByRole('button', { name: 'Keep' }).click();
    await expect(field).toHaveCount(0);
    const { checkpoints } = await server.api(`/checkpoints?task_id=${task.id}`);
    expect(checkpoints.map((c) => [c.text, c.source])).toEqual([[words, 'typed']]);
    // The project shows its last note; Start there starts the task again.
    await openProjects(page);
    const row = page.getByRole('region', { name: 'Active' }).locator('.project-item', { hasText: 'Garden shed' });
    await expect(row.locator('.project-note')).toContainText('Sanded the north wall.');
    await row.getByRole('button', { name: 'Start Paint the shed' }).click();
    await expect(today.locator('.session')).toContainText('Paint the shed');
    const resume = today.locator('.session .today-resume');
    await expect(resume.locator('summary')).toHaveText(/^Last time, .+: /);
    await expect(resume.locator('p')).toHaveText(words);
    expect((await server.api('/today')).session.resume.text).toBe(words);
  });

  test('an idea in the inbox is kept as a project and nothing is planned', async ({ page, request }) => {
    server = await fresh(request);
    const now = AT;
    server.write((db) => {
      db.prepare("INSERT INTO captures (id, text, source, status, next_attempt_at, created_at, processed_at) VALUES ('c1', ?, 'api', 'processed', ?, ?, ?)")
        .run('A podcast about old maps', now, now, now);
      db.prepare("INSERT INTO capture_items (id, capture_id, position, kind, title, created_at) VALUES ('i1', 'c1', 0, 'idea', 'A podcast about old maps', ?)").run(now);
    });
    const plan = (await server.api('/schedule')).blocks;
    await signIn(page, server);
    await openTasks(page);
    await page.locator('.tasks-view').getByRole('button', { name: /^Inbox · \d+$/ }).click();
    const item = page.locator('.inbox-panel .inbox-item', { hasText: 'A podcast about old maps' });
    await item.getByRole('button', { name: 'Keep as project idea' }).click();
    await expect(item).toContainText('✓ Kept as a project idea');
    const projects = (await server.api('/projects')).filter((p) => p.name === 'A podcast about old maps');
    expect(projects.map((p) => p.status)).toEqual(['idea']);
    expect((await server.api('/schedule')).blocks).toEqual(plan);
    // Open shows the project's form, where its notes are.
    await item.getByRole('button', { name: 'Open' }).click();
    await expect(page.getByRole('heading', { name: 'Edit project' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Project name' })).toHaveValue('A podcast about old maps');
  });

  test('a declined meeting holds no time', async ({ page, request }) => {
    server = await fresh(request, { shape: false });
    const now = AT;
    const meeting = { start_ts: now - 60 * MIN, end_ts: now + 3 * 60 * MIN };
    // As a calendar sync would have kept it: the owner's own answer is DECLINED.
    server.write((db) => db.prepare("INSERT INTO events (id, title, start_ts, end_ts, created_at, own_partstat) VALUES ('e1', 'Budget review', ?, ?, ?, 'DECLINED')")
      .run(meeting.start_ts, meeting.end_ts, now));
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Write the report', duration_minutes: 60, category: category() } });
    const blocks = await blocksOf(server, task.id);
    expect(blocks.some((b) => b.start_ts < meeting.end_ts && b.end_ts > meeting.start_ts)).toBe(true);
    expect((await server.api('/status')).plan.events_not_held).toBe(1);
    await signIn(page, server);
    await expect(page.locator('section.today')).toContainText('Write the report');
  });

  test('the phone: Note on a paused session keeps the words, and the next session says where it was left', async ({ page, request, isMobile }) => {
    test.skip(isMobile, 'desktop only: the phone here is the native stand-in');
    let task;
    ({ server, task } = await withProject(request));
    await installNativeShell(page);
    await server.api('/focus/start', { method: 'POST', data: { task_id: task.id } });
    await signIn(page, server);
    const session = () => shownSession(page);
    await expect.poll(async () => [(await session())?.actionTypeId, (await session())?.body]).toEqual(['FLOW_SESSION', 'Focus session']);
    const box = page.locator('section.today .session');
    await box.getByRole('button', { name: 'Pause' }).click();
    await expect.poll(async () => (await session())?.actionTypeId).toBe('FLOW_SESSION_PAUSED_NOTE');
    await tap(page, 'session_note', await session(), 'Primer is in the van');
    await expect.poll(async () => (await server.api(`/checkpoints?task_id=${task.id}`)).checkpoints.map((c) => [c.text, c.source])).toEqual([['Primer is in the van', 'phone']]);
    await expect.poll(async () => (await alarms(page)).map((n) => n.body)).toContain('Kept for ‘Paint the shed’.');
    await box.getByRole('button', { name: 'Resume' }).click();
    await expect.poll(async () => [(await session())?.actionTypeId, (await session())?.body]).toEqual(['FLOW_SESSION', 'Last time: Primer is in the van']);
  });
});

// New app, previous server: a copy of the server at 7b (feat/channels, c240bc7) with its
// dependencies, named by E2E_OLD_SERVER_DIR.
test.describe('Against a server from 7b', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from 7b to run against');
  test.skip(({ isMobile }) => isMobile, 'desktop only: the sidebar and the native stand-in');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no Projects tab, the sidebar list as before, no note field, the session notification as before', async ({ page, request }) => {
    await installNativeShell(page);
    server = await fresh(request, { serverDir: path.resolve(oldDir), clear: false });
    const today = await server.api('/today');
    test.skip(today.can?.brief !== true || today.can?.projects === true, 'E2E_OLD_SERVER_DIR is not a server from 7b');
    expect(today.can.projects).toBeUndefined();
    expect(today.projects).toBeUndefined();
    const [project] = await server.api('/projects');
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Plain old task', duration_minutes: 60, category: category(), project_id: project.id } });
    await signIn(page, server);
    const todayView = page.locator('section.today');
    await expect(todayView).toContainText('Plain old task');
    // The sidebar lists the projects, and a row opens its form, as before.
    const sidebar = page.locator('.sidebar');
    await expect(sidebar.locator('.sidebar-heading')).toContainText('Projects');
    await expect(sidebar.locator('.sidebar-heading').getByRole('button', { name: 'Projects' })).toHaveCount(0);
    await sidebar.locator('.project-row', { hasText: project.name }).click();
    const form = page.locator('.modal', { has: page.getByRole('heading', { name: 'Edit project' }) });
    await expect(form).toBeVisible();
    await expect(form.getByText('Done when (optional)')).toHaveCount(0);
    await expect(form.getByText('Leave a note')).toHaveCount(0);
    await form.getByRole('button', { name: 'Close dialog' }).click();
    await openTasks(page);
    await expect(page.getByRole('tab')).toHaveCount(0);
    await expect(page.locator('.projects-view')).toHaveCount(0);
    // A session: the notification as before (two actions when paused, no "Last time"), and no note field after a stop.
    await openToday(page);
    await todayView.getByRole('button', { name: 'Start Plain old task' }).click();
    const session = () => shownSession(page);
    await expect.poll(async () => [(await session())?.actionTypeId, (await session())?.body]).toEqual(['FLOW_SESSION', 'Focus session']);
    const box = todayView.locator('.session');
    await box.getByRole('button', { name: 'Pause' }).click();
    await expect.poll(async () => (await session())?.actionTypeId).toBe('FLOW_SESSION_PAUSED');
    await box.getByText('More').click();
    await box.getByRole('button', { name: 'Stop for now' }).click();
    await expect(todayView.locator('.session')).toHaveCount(0);
    expect((await server.api('/today')).session).toBeNull();
    await expect(page.getByText(/^Where did you leave/)).toHaveCount(0);
    expect((await server.fetch(`/checkpoints?task_id=${task.id}`)).status()).toBe(404);
  });
});
