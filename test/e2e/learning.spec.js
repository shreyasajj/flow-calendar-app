// What is learned about how long work takes, and the last seven days (server Phase 11), end to end:
// the built PWA against a real server on a fresh database of its own per test, with no model
// listening. Five finished tasks of one project that each took 1.6 times their estimate are written
// into the database as a focus session of this version leaves them (the estimate the task had when
// work began, nothing done before it), finished before the start of the server's day. The day's
// working-out runs at the first tick of an owner's day; rather than wait for a morning, a test forgets
// that today was worked out (kv learning_day) and the next tick (every second here, TICK_MS) works it
// out again from the same tasks, finished before today, as the next morning's first tick would. Every
// step is checked to move no planned block. The last case runs the same build against a server from
// Phase 10 (E2E_OLD_SERVER_DIR): none of it shows and none of the new routes is asked for.
//
// The server and the browser run in a zone where it is now between noon and 1 PM. What day it is and
// when, the file reads from the server (GET /today), never from this process's clock. The harness
// cannot start a server at a pinned instant, so the dated task is made to hold whatever the day and
// the hour (review M5): with the server's clock moved, by hand, to a Friday at 4:30 PM and to a
// Saturday, every case here passed; at the Friday the case as it was failed.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { askFlow, connectAndSignIn, openSettings, openToday, startServer, zoneAtNoon } from './helpers.js';

const ZONE = zoneAtNoon();
test.use({ timezoneId: ZONE, locale: 'en-US' });
const H = 60 * 60 * 1000;
const MIN = 60 * 1000;

/** The zone's offset from UTC in hours (zoneAtNoon names 'UTC' or 'Etc/GMT∓n', whose sign is reversed). */
const OFFSET = ZONE === 'UTC' ? 0 : -Number(ZONE.slice('Etc/GMT'.length));
/** The server's now and day (`day`: YYYY-MM-DD, the owner's day). */
const serverToday = async (server) => {
  const { now, day } = await server.api('/today');
  return { now, day };
};
/** Work hours are open on a weekday, personal hours on a weekend (the defaults): by the server's day. */
const categoryOn = (day) => ([0, 6].includes(new Date(`${day}T12:00:00Z`).getUTCDay()) ? 'personal' : 'work');
/** When the server's day began: the default rollover, 04:00, on that day in the zone. */
const dayStart = (day) => Date.parse(`${day}T04:00:00Z`) - OFFSET * H;
/** "Monday 14 December", as the server and the page say a day, on the zone's clock. */
const dayWords = (ts) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: ZONE }).formatToParts(ts).map((p) => [p.type, p.value]));
  return `${parts.weekday} ${parts.day} ${parts.month}`;
};

/** A fresh server in that zone ticking every second, its day started, with none of the sample tasks or projects a fresh install makes. */
async function fresh(request, options = {}) {
  const server = await startServer(request, { tz: ZONE, env: { TICK_MS: '1000' }, ...options });
  for (const t of await server.api('/tasks')) await server.api(`/tasks/${t.id}`, { method: 'DELETE' });
  for (const p of await server.api('/projects')) await server.api(`/projects/${p.id}`, { method: 'DELETE' });
  if ((await server.api('/day')).shape.on) await server.api('/day/start', { method: 'POST', data: { source: 'button' } });
  return server;
}
const newProject = (server, name) => server.api('/projects', { method: 'POST', data: { name, status: 'active' } });
const newTask = async (server, title, over = {}) => {
  const { day } = await serverToday(server);
  return (await server.api('/tasks', { method: 'POST', data: { title, duration_minutes: 60, category: categoryOn(day), ...over } })).task;
};
/** The planned blocks: id, task, start and end. */
const blocksOf = async (server) => (await server.api('/schedule')).blocks.map((b) => [b.id, b.task_id, b.start_ts, b.end_ts]);
/** The obligation row of a task (GET /obligations). */
const rowOf = async (server, id) => (await server.api('/obligations')).obligations.find((o) => o.id === id);

/**
 * Five tasks of `project`, each estimated at 60 minutes and run for 96 in one focus session begun on
 * this version, finished in the hours before the server's day began.
 */
async function overran(server, project, count = 5) {
  const { day } = await serverToday(server);
  const before = dayStart(day);
  server.write((db) => {
    for (let i = 0; i < count; i++) {
      const done = before - (count - i) * H;
      const started = done - 96 * MIN;
      db.prepare(`INSERT INTO tasks (id, title, project_id, duration_minutes, category, status, completed_at, done_at, created_at, done_minutes, updated_at)
        VALUES (?, ?, ?, 60, 'work', 'done', ?, ?, ?, 96, ?)`).run(`fix${i}`, `Fix the hinge ${i + 1}`, project.id, done, done, started - H, done);
      db.prepare(`INSERT INTO focus_sessions (id, task_id, state, ended_how, started_at, planned_end, ended_at, settled_at, active_ms, counted_minutes, created_at, estimate_minutes, done_before_minutes)
        VALUES (?, ?, 'ended', 'done', ?, ?, ?, ?, ?, 96, ?, 60, 0)`).run(`fs${i}`, `fix${i}`, started, started + 60 * MIN, done, done, 96 * MIN, started);
    }
  });
}

/** The next morning's working-out, without waiting for a morning: today's is forgotten and the next tick does it again. */
async function workOut(server) {
  server.write((db) => db.prepare("DELETE FROM kv WHERE key = 'learning_day'").run());
  await expect.poll(async () => (await server.api('/learning')).values.map((v) => [v.name, v.percent]), { timeout: 15000 }).toEqual([['Shed repairs', 50]]);
}

/**
 * A project with five overruns and a dated task of it: two hours of personal time (open every day,
 * evenings on weekdays and most of a weekend day), due three days after the server's now. Both the
 * stated margin and the learned one fit before the date whatever the day and the hour (review M5: a
 * date tomorrow in work hours did not, on a Friday afternoon), so the learned one moves the start.
 */
async function learnedProject(server) {
  const project = await newProject(server, 'Shed repairs');
  await overran(server, project);
  const { now } = await serverToday(server);
  const task = await newTask(server, 'Fit the shed door', { project_id: project.id, duration_minutes: 120, category: 'personal', deadline_ts: now + 72 * H, deadline_kind: 'hard' });
  return { project, task };
}

/** Every path of the API the page asked for, with its query, in order. */
function requestsOf(page, server) {
  const seen = [];
  page.on('request', (r) => {
    if (r.url().startsWith(`${server.url}/api/`)) {
      const url = new URL(r.url());
      seen.push(`${r.method()} ${url.pathname.replace(/^\/api/, '')}${url.search}`);
    }
  });
  return seen;
}

/** Settings → "What Flow does by itself", opened, and the row of what Flow learns. */
async function learningRow(page) {
  await openSettings(page);
  await page.getByText('What Flow does by itself', { exact: true }).click();
  return page.locator('.autonomy-row', { hasText: 'Allows more time before a date' });
}

/** Today's brief opened, and the last seven days opened at its foot. */
async function openWeek(page) {
  await openToday(page);
  const today = page.locator('section.today');
  await today.getByRole('button', { name: /^(Today in brief|The day in review)$/ }).click();
  await today.getByRole('button', { name: 'The last seven days' }).click();
  const week = today.getByRole('region', { name: 'The last seven days' });
  await expect(week).toBeVisible();
  return week;
}

test.describe('What is learned and the last seven days, against a server from Phase 11 on', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('five tasks of one project finished over their estimates: the next morning a dated task of it says an earlier start, with why; no block moved (S-08)', async ({ page, request }) => {
    server = await fresh(request);
    const { task } = await learnedProject(server);
    const before = await rowOf(server, task.id);
    expect([before.margin_percent, before.margin_learned]).toEqual([25, undefined]);
    const blocks = await blocksOf(server);
    await workOut(server);
    const after = await rowOf(server, task.id);
    expect(after.margin_percent).toBe(50);
    expect(after.recommended_start).toBeLessThan(before.recommended_start);
    expect(after.latest_start).toBe(before.latest_start);
    expect(after.margin_learned.said).toMatch(/^Flow allows 50% more time here: when this was set on .+, the last 5 finished tasks in ‘Shed repairs’ had taken about 1\.6 times their estimates\.$/);
    expect(await blocksOf(server)).toEqual(blocks);
    await connectAndSignIn(page, server.url);
    await openToday(page);
    const today = page.locator('section.today');
    await today.getByText('Deadlines', { exact: true }).click();
    const row = today.locator('.today-deadlines li', { hasText: 'Fit the shed door' });
    // Under the row, the short form (review H2); the whole sentence is "why"'s and Settings'.
    expect(after.margin_learned.short).toBe('Earlier because work in ‘Shed repairs’ has run about 1.6 times over.');
    await expect(row.locator('.today-why')).toHaveText(after.margin_learned.short);
    expect(await blocksOf(server)).toEqual(blocks);
  });

  test('Clear in Settings puts the start back; Undo brings the earlier start back', async ({ page, request }) => {
    server = await fresh(request);
    const { task } = await learnedProject(server);
    const stated = await rowOf(server, task.id);
    const blocks = await blocksOf(server);
    await workOut(server);
    const learned = await rowOf(server, task.id);
    const { changed_at: changedAt } = (await server.api('/learning')).values[0];
    await connectAndSignIn(page, server.url);
    const row = await learningRow(page);
    const line = row.locator('.learned-line');
    await expect(line).toHaveCount(1);
    await expect(line.locator('span')).toHaveText(`‘Shed repairs’ · 50% more time before a date · since ${dayWords(changedAt)}`);
    await row.getByRole('button', { name: 'Clear ‘Shed repairs’' }).click();
    await expect(page.locator('.undo-bar')).toContainText('Cleared what was learned for ‘Shed repairs’.');
    await expect(line).toHaveCount(0);
    const cleared = await rowOf(server, task.id);
    expect([cleared.margin_percent, cleared.margin_learned, cleared.recommended_start]).toEqual([25, undefined, stated.recommended_start]);
    await page.locator('.undo-bar').getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.undo-bar')).toHaveText('Taken back');
    await expect(line).toHaveCount(1);
    const back = await rowOf(server, task.id);
    expect([back.margin_percent, back.recommended_start]).toEqual([50, learned.recommended_start]);
    expect(await blocksOf(server)).toEqual(blocks);
  });

  test('switched off, the start is the stated one and the list says "not used"', async ({ page, request }) => {
    server = await fresh(request);
    const { task } = await learnedProject(server);
    const stated = await rowOf(server, task.id);
    const blocks = await blocksOf(server);
    await workOut(server);
    await connectAndSignIn(page, server.url);
    const row = await learningRow(page);
    await expect(row.locator('.learned-line')).toHaveCount(1);
    await row.getByRole('checkbox', { name: 'Let Flow do this by itself' }).click();
    await expect(page.locator('.toast')).toHaveText('Flow goes by your own margin before a date.');
    await expect(row.locator('.learned-line span')).toHaveText(/ · not used: switched off$/);
    const off = await rowOf(server, task.id);
    expect([off.margin_percent, off.margin_learned, off.recommended_start]).toEqual([25, undefined, stated.recommended_start]);
    expect(await blocksOf(server)).toEqual(blocks);
  });

  test('the last seven days, opened from the brief: what was done, and Pause it pauses with Undo', async ({ page, request }) => {
    server = await fresh(request);
    const shed = await newProject(server, 'Shed repairs');
    await overran(server, shed);
    // A project untouched for a month, with its one task planned this week.
    const garden = await newProject(server, 'Garden plan');
    await newTask(server, 'Sketch the beds', { project_id: garden.id });
    const { now } = await serverToday(server);
    server.write((db) => db.prepare('UPDATE projects SET created_at = ?, status_at = NULL WHERE id = ?').run(now - 30 * 24 * H, garden.id));
    const read = await server.api('/briefing?kind=week');
    expect(read.suggestion).toMatchObject({ term: 'suggest_pause', project_id: garden.id });
    const blocks = await blocksOf(server);
    await connectAndSignIn(page, server.url);
    const week = await openWeek(page);
    await expect(week).toContainText('In the last seven days: 5 tasks done, 5 of them in ‘Shed repairs’.');
    await expect(week).toContainText('‘Garden plan’ has not been touched for 4 weeks. You could pause it.');
    await week.getByRole('button', { name: 'Pause it' }).click();
    await expect(week.getByText('Paused.')).toBeVisible();
    await expect.poll(async () => (await server.api('/projects')).find((p) => p.id === garden.id).status).toBe('paused');
    await page.locator('.undo-bar').getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.undo-bar')).toHaveText('Taken back');
    await expect.poll(async () => (await server.api('/projects')).find((p) => p.id === garden.id).status).toBe('active');
    expect(await blocksOf(server)).toEqual(blocks);
  });

  test('"how did my week go" in the dialog is answered and changes nothing', async ({ page, request }) => {
    server = await fresh(request);
    await overran(server, await newProject(server, 'Shed repairs'));
    const blocks = await blocksOf(server);
    const tasks = await server.api('/tasks');
    const { revision } = await server.api('/revision');
    await connectAndSignIn(page, server.url);
    const asked = requestsOf(page, server);
    const dialog = await askFlow(page, 'how did my week go');
    await expect(dialog.locator('.chat-msg.assistant').first()).toContainText('In the last seven days: 5 tasks done, 5 of them in ‘Shed repairs’.');
    expect(asked.some((r) => r.startsWith('POST /ai/assist'))).toBe(false);
    expect(await server.api('/tasks')).toEqual(tasks);
    expect(await blocksOf(server)).toEqual(blocks);
    expect((await server.api('/revision')).revision).toBe(revision);
    expect((await server.api('/captures')).captures).toEqual([]);
  });

  test('/?do=week opens Today with the week read, and the address is cleaned', async ({ page, request }) => {
    server = await fresh(request);
    await overran(server, await newProject(server, 'Shed repairs'));
    await connectAndSignIn(page, server.url);
    await page.goto('/?do=week');
    const week = page.locator('section.today').getByRole('region', { name: 'The last seven days' });
    await expect(week).toContainText('In the last seven days: 5 tasks done, 5 of them in ‘Shed repairs’.');
    expect(new URL(page.url()).search).toBe('');
  });
});

// New app, previous server: a copy of the server at Phase 10 (4209f26) with its dependencies, named by
// E2E_OLD_SERVER_DIR.
test.describe('Against a server from Phase 10', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from Phase 10 to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no learned sentence, no link to the last seven days, no row in What Flow does by itself, and no request to /api/learning or kind=week', async ({ page, request }) => {
    server = await fresh(request, { serverDir: path.resolve(oldDir) });
    const today = await server.api('/today');
    test.skip(today.can?.upkeep !== true || today.can?.learning !== undefined, 'E2E_OLD_SERVER_DIR is not a server from Phase 10');
    expect([today.can.learning, today.can.week]).toEqual([undefined, undefined]);
    expect((await server.fetch('/learning')).status()).toBe(404);
    const project = await newProject(server, 'Shed repairs');
    await newTask(server, 'Fit the shed door', { project_id: project.id, duration_minutes: 120, deadline_ts: today.now + 26 * H, deadline_kind: 'hard' });
    await connectAndSignIn(page, server.url);
    const asked = requestsOf(page, server);
    await page.goto('/?do=week');
    await openToday(page);
    const section = page.locator('section.today');
    await section.getByText('Deadlines', { exact: true }).click();
    await expect(section.locator('.today-deadlines li', { hasText: 'Fit the shed door' })).toBeVisible();
    await expect(section.locator('.today-deadlines .today-why')).toHaveCount(0);
    await section.getByRole('button', { name: /^(Today in brief|The day in review)$/ }).click();
    await expect(section.locator('.today-brief').getByRole('status')).toBeVisible();
    await expect(section.getByRole('button', { name: 'The last seven days' })).toHaveCount(0);
    expect(new URL(page.url()).search).toBe('');
    await openSettings(page);
    await page.getByText('What Flow does by itself', { exact: true }).click();
    await expect(page.locator('.autonomy-row').first()).toBeVisible();
    await expect(page.locator('.autonomy-row', { hasText: 'Allows more time before a date' })).toHaveCount(0);
    expect(asked.filter((r) => r.includes('/learning') || r.includes('kind=week'))).toEqual([]);
  });
});
