// What is kept up at home and a tired day (server Phase 10) end to end: the built PWA against a real
// server on a fresh database of its own per test, with no model listening, as in every run of this
// suite. Every step that writes upkeep or energy is checked to move no planned block. The last case
// runs the same build against a server from 9a (E2E_OLD_SERVER_DIR): none of it shows and none of
// the new routes is asked for.
//
// The server and the browser start at a pinned Monday 9:00 UTC (below). What day it is
// and when, the file reads from the server (GET /today), never from this process's clock (review L9).
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { askFlow, connectAndSignIn, openHome, openTasks, openToday, pinPage, pinnable, startServer } from './helpers.js';

// Server and page start at a pinned Monday 9:00 in this zone, whatever the hour of the run (Phase 14,
// AA4); a server too old to be pinned (before Phase 13) runs on the real clock, and so does its page.
const ZONE = 'UTC';
const AT = Date.UTC(2030, 0, 7, 9, 0);
test.use({ timezoneId: ZONE, locale: 'en-US' });
const H = 60 * 60 * 1000;

/** The zone's offset from UTC in hours ('UTC', or an 'Etc/GMT∓n' zone, whose sign is reversed). */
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
const newTask = async (server, title, over = {}) => {
  const { day } = await serverToday(server);
  return (await server.api('/tasks', { method: 'POST', data: { title, duration_minutes: 60, category: categoryOn(day), ...over } })).task;
};
/** Things kept up at home, added through the route (one act). */
const keep = (server, items) => server.api('/upkeep', { method: 'POST', data: { items } });
const itemOf = async (server, name) => (await server.api('/upkeep')).items.find((x) => x.name === name);
/** The planned blocks: id, task, start and end. */
const blocksOf = async (server) => (await server.api('/schedule')).blocks.map((b) => [b.id, b.task_id, b.start_ts, b.end_ts]);

/** Every path of the API the page asked for, in order. */
function requestsOf(page, server) {
  const seen = [];
  page.on('request', (r) => {
    if (r.url().startsWith(`${server.url}/api/`)) seen.push(`${r.method()} ${new URL(r.url()).pathname.replace(/^\/api/, '')}`);
  });
  return seen;
}

const TRASH = { name: 'Trash', every_days: 3, minutes: 5 };
const DISHES = { name: 'Dishes', every_days: 1, minutes: 5 };
const KITCHEN = { name: 'Kitchen', every_days: 3, minutes: 10 };
const LAUNDRY = { name: 'Laundry', every_days: 7, minutes: 20 };

test.describe('At home and a tired day, against a server from Phase 10 on', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('the starter list is confirmed once and Today shows the first few', async ({ page, request }) => {
    server = await fresh(request);
    await signIn(page, server);
    // Nothing about home on Today until an item exists.
    await openToday(page);
    await expect(page.locator('section.today')).not.toContainText('At home');
    const home = await openHome(page);
    await expect(home.getByRole('checkbox')).toHaveCount(10);
    await home.getByRole('button', { name: 'Add these' }).click();
    await expect(page.locator('.undo-bar')).toContainText('10 things to keep up at home added');
    await expect(home.getByRole('button', { name: 'Done' }).first()).toBeVisible();
    expect((await server.api('/upkeep')).items).toHaveLength(10);
    const session = (await server.api('/today')).upkeep.session.map((x) => `${x.name} · ${x.minutes} min`);
    expect(session.length).toBeGreaterThan(0);
    await openToday(page);
    const line = page.getByRole('group', { name: 'At home' });
    await expect(line.locator('label')).toHaveText(session);
  });

  test('a tick on Today removes the chore, leaves the others, and Undo brings it back (S-11)', async ({ page, request }) => {
    server = await fresh(request);
    await newTask(server, 'Write the report');
    await keep(server, [TRASH, DISHES, KITCHEN]);
    const blocks = await blocksOf(server);
    await signIn(page, server);
    const line = page.getByRole('group', { name: 'At home' });
    const before = (await server.api('/today')).upkeep.session.map((x) => `${x.name} · ${x.minutes} min`);
    await expect(line.locator('label')).toHaveText(before);
    await line.getByRole('checkbox', { name: 'Trash · 5 min' }).click();
    await expect(line.locator('label')).toHaveText(before.filter((x) => !x.startsWith('Trash')));
    expect((await itemOf(server, 'Trash')).state).toBe('done_today');
    await page.locator('.undo-bar').getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.undo-bar')).toHaveText('Taken back');
    await expect(line.locator('label')).toHaveText(before);
    expect((await itemOf(server, 'Trash')).last_done_at).toBeNull();
    expect(await blocksOf(server)).toEqual(blocks);
  });

  // "undo that" reaches only what was said aloud (server SPOKEN_SOURCES; the server's say-acts test says
  // two chores and takes both back by voice): typed into the dialog, the Undo beside the answer does.
  test('"I cleaned the kitchen and did the laundry" in the dialog records both; its Undo takes both back', async ({ page, request }) => {
    server = await fresh(request);
    await keep(server, [KITCHEN, LAUNDRY]);
    await signIn(page, server);
    const asked = requestsOf(page, server);
    const dialog = await askFlow(page, 'I cleaned the kitchen and did the laundry');
    await expect(dialog.locator('.chat-msg.assistant').first()).toContainText('Kitchen and laundry done.');
    expect([(await itemOf(server, 'Kitchen')).state, (await itemOf(server, 'Laundry')).state]).toEqual(['done_today', 'done_today']);
    expect(asked).not.toContain('POST /ai/assist');
    await dialog.locator('.chat-msg.assistant').first().getByRole('button', { name: 'Undo' }).click();
    await expect(dialog.locator('.chat-msg.assistant').first()).toContainText('Taken back');
    await expect.poll(async () => [(await itemOf(server, 'Kitchen')).last_done_at, (await itemOf(server, 'Laundry')).last_done_at]).toEqual([null, null]);
  });

  test('a chore said while the server was out of reach is recorded at the time it was said', async ({ page, request }) => {
    server = await fresh(request);
    await keep(server, [DISHES]);
    await signIn(page, server);
    const down = (route) => route.abort('internetdisconnected');
    for (const p of ['say', 'ai/assist', 'capture']) await page.route(`${server.url}/api/${p}`, down);
    await askFlow(page, 'the dishes are done');
    await expect(page.locator('.toast')).toHaveText('Saved on this device. Flow sends it the next time it is open and can reach the server.');
    expect((await itemOf(server, 'Dishes')).last_done_at).toBeNull();
    // Said earlier today, by the server's clock: halfway between the start of its day and its now.
    const { now, day } = await serverToday(server);
    const said = Math.floor((dayStart(day) + now) / 2);
    await page.evaluate((at) => {
      const queue = JSON.parse(localStorage.getItem('flow_capture_queue'));
      localStorage.setItem('flow_capture_queue', JSON.stringify(queue.map((q) => ({ ...q, queued_at: at }))));
    }, said);
    for (const p of ['say', 'ai/assist', 'capture']) await page.unroute(`${server.url}/api/${p}`, down);
    await page.reload();
    await expect(page.locator('.toast')).toContainText('Dishes done.');
    await expect.poll(async () => (await itemOf(server, 'Dishes')).last_done_at).toBe(said);
    // A chore, not a thought: the inbox holds nothing from it.
    expect((await server.api('/captures')).captures).toEqual([]);
  });

  test('"I\'m tired" changes what Today recommends; the report due today stays first; Back to normal restores it', async ({ page, request }) => {
    server = await fresh(request);
    await newTask(server, 'Sort the archive', { duration_minutes: 180, priority: 'high' });
    await newTask(server, 'Pay the invoice', { duration_minutes: 15, priority: 'low' });
    await signIn(page, server);
    const today = page.locator('section.today');
    const next = today.locator('.today-next .today-action').first();
    const usual = (await server.api('/today')).next_action;
    expect(usual.reason.map((r) => r.term)).not.toContain('easy_now');
    let blocks = await blocksOf(server);
    // Tired, with only undated work: the easy task first, said why; the plan one tap below.
    await today.locator('.today-next').getByRole('button', { name: 'Something easier' }).click();
    await expect(today.getByText('Taking it easy today')).toBeVisible();
    await expect(next).toContainText('Pay the invoice');
    await expect(today.locator('.today-why').first()).toContainText('It is easy, for a tired day');
    if (usual.kind === 'task') await expect(today.locator('.today-alts')).toContainText(usual.title);
    expect(await blocksOf(server)).toEqual(blocks);
    await today.getByRole('button', { name: 'Back to normal' }).click();
    await expect(today.getByText('Taking it easy today')).toHaveCount(0);
    expect((await server.api('/today')).next_action.reason.map((r) => r.term)).not.toContain('easy_now');
    expect(await blocksOf(server)).toEqual(blocks);
    // A report due today: first before and after "I'm tired", where it was.
    await newTask(server, 'Write the report', { duration_minutes: 60, priority: 'high', deadline_ts: (await serverToday(server)).now + 3 * H, deadline_kind: 'hard' });
    await page.reload();
    expect((await server.api('/today')).next_action.title).toBe('Write the report');
    await expect(next).toContainText('Write the report');
    blocks = await blocksOf(server);
    await askFlow(page, 'I\'m tired');
    await expect(page.locator('.voice-modal .chat-msg.assistant').first()).toContainText('Taking it easy today.');
    await page.locator('.voice-modal').getByRole('button', { name: 'Cancel' }).click();
    expect((await server.api('/today')).energy.low).toBe(true);
    await expect(today.getByText('Taking it easy today')).toBeVisible();
    await expect(next).toContainText('Write the report');
    expect((await server.api('/today')).next_action.title).toBe('Write the report');
    expect(await blocksOf(server)).toEqual(blocks);
  });

  test('no block moved: the calendar before and after every step of home and a tired day is the same', async ({ page, request }) => {
    server = await fresh(request);
    await newTask(server, 'Write the report', { deadline_ts: (await serverToday(server)).now + 26 * H, deadline_kind: 'hard' });
    await newTask(server, 'Sort the archive', { duration_minutes: 120 });
    const blocks = await blocksOf(server);
    expect(blocks.length).toBeGreaterThan(0);
    await signIn(page, server);
    const steps = [];
    const same = async (step) => {
      steps.push([step, await blocksOf(server)]);
    };
    const home = await openHome(page);
    await home.getByRole('button', { name: 'Add these' }).click();
    await expect(home.getByRole('button', { name: 'Done' }).first()).toBeVisible();
    await same('starter added');
    await home.getByRole('button', { name: 'Done' }).first().click();
    await expect(page.locator('.undo-bar')).toContainText('done');
    await same('done on Home');
    await page.locator('.undo-bar').getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.undo-bar')).toHaveText('Taken back');
    await same('done undone');
    await openToday(page);
    const today = page.locator('section.today');
    await today.getByRole('button', { name: 'Something easier' }).click();
    await expect(today.getByText('Taking it easy today')).toBeVisible();
    await same('tired');
    await today.getByRole('button', { name: 'Back to normal' }).click();
    await expect(today.getByText('Taking it easy today')).toHaveCount(0);
    await same('back to normal');
    await openTasks(page);
    for (const [step, after] of steps) expect(after, step).toEqual(blocks);
  });
});

// New app, previous server: a copy of the server at 9a (a6b22ff) with its dependencies, named by
// E2E_OLD_SERVER_DIR.
test.describe('Against a server from 9a', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from 9a to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no Home tab, no line at home, no Something easier, and no request to /api/upkeep or /api/day/energy', async ({ page, request }) => {
    server = await fresh(request, { serverDir: path.resolve(oldDir) });
    const today = await server.api('/today');
    test.skip(today.can?.memory !== true || today.can?.upkeep !== undefined, 'E2E_OLD_SERVER_DIR is not a server from 9a');
    expect([today.can.upkeep, today.can.energy, today.upkeep, today.energy]).toEqual([undefined, undefined, undefined, undefined]);
    expect((await server.fetch('/upkeep')).status()).toBe(404);
    await signIn(page, server);
    const asked = requestsOf(page, server);
    await openToday(page);
    const section = page.locator('section.today');
    await expect(section).not.toContainText('At home');
    await expect(section.getByText('Taking it easy today')).toHaveCount(0);
    await section.getByText('Could I take time off?').click();
    await expect(section.getByRole('button', { name: 'The next hour' })).toBeVisible();
    await expect(section.getByRole('button', { name: 'Something easier' })).toHaveCount(0);
    await openTasks(page);
    await expect(page.getByRole('tab', { name: 'Projects' })).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Home' })).toHaveCount(0);
    expect(asked.filter((r) => r.includes('/upkeep') || r.includes('/day/energy'))).toEqual([]);
  });
});
