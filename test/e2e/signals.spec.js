// A few signals (server Phase 12b), end to end, page side: the built PWA against a real server on a
// fresh database of its own per test, day shape on. Readings are posted by the test with a token of
// the scope `signals`, as the documented Home Assistant automation would send them (the automation
// itself is not run here: that Home Assistant sends them so is not shown by this file). Every server
// starts at a pinned instant (helpers.js startServer `now`) and the page is pinned to it (pinPage):
// Monday 7 January 2030, 7:30 AM UTC, inside the waking hours. The token's name is made up. The last
// case runs the same build against a server from 12a (E2E_OLD_SERVER_DIR): none of it shows and
// /api/signals is never asked for. The older page against this server is the server's own
// signals-compat.test.js.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { connectAndSignIn, openSettings, openToday, pinPage, startServer } from './helpers.js';

test.use({ timezoneId: 'UTC', locale: 'en-US' });
const MIN = 60 * 1000;
const H = 60 * MIN;
/** Monday 7 January 2030, 7:30 AM UTC: the servers here start then (one case at 7:42 and 9:10). */
const AT = Date.UTC(2030, 0, 7, 7, 30);

/** A server of its own at `now`, day shape on, the sample tasks and projects gone, and a sensor's token. */
async function fresh(request, { now = AT, ...options } = {}) {
  const server = await startServer(request, { tz: 'UTC', now, ...options });
  for (const t of await server.api('/tasks')) await server.api(`/tasks/${t.id}`, { method: 'DELETE' });
  for (const p of await server.api('/projects')) await server.api(`/projects/${p.id}`, { method: 'DELETE' });
  return server;
}
/** A token with only the scope `signals`, as the owner makes one for Home Assistant. */
const sensorToken = async (server) => (await server.api('/tokens', { method: 'POST', data: { name: 'Bedroom sensors', scopes: ['signals'] } })).token;
/** POST /api/signals as that token: `entries` are [key, value, observed_at]. → the reply */
async function postSignals(request, server, token, entries) {
  const res = await request.post(`${server.url}/api/signals`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { signals: entries.map(([key, value, observed_at]) => ({ key, value, observed_at })) },
  });
  expect(res.ok(), `POST /signals → ${res.status()}`).toBeTruthy();
  return res.json();
}
/** All night, every device as it was, six hours before `at`: first readings, so none is a change. */
const night = (request, server, token, at) => postSignals(request, server, token,
  [['bed.occupied', 'on'], ['phone.charging', 'on'], ['phone.active', 'off'], ['computer.active', 'off']].map(([k, v]) => [k, v, at - 6 * H]));
/** Today's entry of GET /api/day. */
const todayOf = async (server) => {
  const info = await server.api('/day');
  return info.days.find((d) => d.day === info.today);
};
/** Nudges that went out (delivered, answered or failed: anything but waiting). */
const sounded = (server) => server.write((db) => db.prepare("SELECT COUNT(*) AS n FROM nudge_deliveries WHERE status <> 'pending'").get().n);

/** The page pinned to the server's now, then connected and signed in; Today is shown. */
async function openAt(page, server) {
  await pinPage(page, (await server.api('/today')).now);
  await connectAndSignIn(page, server.url);
  await expect(page.locator('section.today')).toBeVisible();
}
const line = (page) => page.locator('section.today .today-started');
const startButton = (page) => page.getByRole('button', { name: 'Start my day' });
const knows = (page) => page.getByRole('group', { name: 'What Flow knows right now' });
/** Every request the page made to the server: "METHOD /path", in order. */
function requestsOf(page, server) {
  const seen = [];
  page.on('request', (r) => {
    if (r.url().startsWith(`${server.url}/api/`)) seen.push(`${r.method()} ${new URL(r.url()).pathname.replace(/^\/api/, '')}`);
  });
  return seen;
}

test.describe('A day started by two signals (a server from 12b on)', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('bed and computer within minutes: the day is started with nothing tapped; Today says so, once, with Undo; nothing sounded', async ({ page, request }) => {
    // A pass every 300 ms, and something for it to say: a task with a fixed date, planned from 10:30, and
    // an event at 11:30 (nothing of either is due at 7:30, whoever starts the day).
    server = await fresh(request, { env: { TICK_MS: '300' } });
    await server.api('/tasks', { method: 'POST', data: { title: 'Quarterly numbers', duration_minutes: 60, category: 'work', deadline_ts: AT + 48 * H, deadline_kind: 'hard', earliest_start_ts: AT + 3 * H } });
    await server.api('/events', { method: 'POST', data: { title: 'Planning review', start_ts: AT + 4 * H, end_ts: AT + 5 * H } });
    const passAt = () => server.write((db) => db.prepare("SELECT value FROM kv WHERE key = 'nudges_at'").get()?.value ?? null);
    const waiting = () => server.write((db) => db.prepare("SELECT COUNT(*) AS n FROM nudges WHERE status = 'pending'").get().n);
    await expect.poll(waiting, { timeout: 15000 }).toBeGreaterThan(0);
    const token = await sensorToken(server);
    await night(request, server, token, AT);
    const before = sounded(server);
    expect(await postSignals(request, server, token, [['bed.occupied', 'off', AT - 6 * MIN]])).toEqual({ ok: true, accepted: 1, ignored: 0 });
    expect(await postSignals(request, server, token, [['computer.active', 'on', AT]])).toEqual({ ok: true, accepted: 1, ignored: 0 });
    const today = await todayOf(server);
    expect([today.started_at, today.start_source, typeof today.start_undo]).toEqual([AT, 'signals', 'string']);
    // A pass after the start has run, and still has something to say; nothing sounded.
    const started = passAt();
    await expect.poll(passAt, { timeout: 15000 }).not.toBe(started);
    expect(waiting()).toBeGreaterThan(0);
    await openAt(page, server);
    await expect(line(page)).toHaveCount(1);
    await expect(line(page)).toContainText(/^Day started at 7:30\sAM, from two signals · Undo$/);
    // The sentence alone is the live region; Undo is beside it, outside it.
    await expect(line(page).getByRole('status')).toHaveText(/^Day started at 7:30\sAM, from two signals$/);
    await expect(line(page)).not.toHaveAttribute('role', /.+/);
    await expect(line(page).getByRole('status').getByRole('button')).toHaveCount(0);
    await expect(line(page).getByRole('button', { name: 'Undo' })).toBeVisible();
    await expect(startButton(page)).toHaveCount(0);
    expect(sounded(server)).toBe(before);
  });

  test('Undo: Start my day is back, and the same two signals again start nothing', async ({ page, request }) => {
    server = await fresh(request);
    const token = await sensorToken(server);
    await night(request, server, token, AT);
    const up = [['bed.occupied', 'off', AT - 6 * MIN], ['computer.active', 'on', AT - MIN]];
    await postSignals(request, server, token, up);
    expect((await todayOf(server)).start_source).toBe('signals');
    await openAt(page, server);
    await line(page).getByRole('button', { name: 'Undo' }).click();
    await expect(startButton(page)).toBeVisible();
    await expect(line(page)).toHaveCount(0);
    const undone = await todayOf(server);
    expect([undone.started_at, undone.start_source, 'start_undo' in undone]).toEqual([null, null, false]);
    // The same two devices again, each a real change (back to bed and the computer off, then up, newer
    // than anything stored): the day is not started a second time.
    expect(await postSignals(request, server, token, [['bed.occupied', 'on', AT - 50 * 1000], ['computer.active', 'off', AT - 50 * 1000]])).toEqual({ ok: true, accepted: 2, ignored: 0 });
    expect(await postSignals(request, server, token, [['bed.occupied', 'off', AT - 40 * 1000], ['computer.active', 'on', AT - 40 * 1000]])).toEqual({ ok: true, accepted: 2, ignored: 0 });
    const readings = (await server.api('/signals')).readings.filter((r) => ['bed.occupied', 'computer.active'].includes(r.key));
    expect(readings.map((r) => [r.key, r.value, r.since, r.fresh])).toEqual([['bed.occupied', 'off', AT - 40 * 1000, true], ['computer.active', 'on', AT - 40 * 1000, true]]);
    expect((await todayOf(server)).started_at).toBeNull();
    await page.reload();
    await expect(page.locator('section.today')).toBeVisible();
    await expect(startButton(page)).toBeVisible();
    await expect(line(page)).toHaveCount(0);
  });

  test('the phone alone, both its keys: Start my day is still offered', async ({ page, request }) => {
    server = await fresh(request);
    const token = await sensorToken(server);
    await night(request, server, token, AT);
    expect(await postSignals(request, server, token, [['phone.charging', 'off', AT - 3 * MIN], ['phone.active', 'on', AT]])).toEqual({ ok: true, accepted: 2, ignored: 0 });
    expect((await todayOf(server)).started_at).toBeNull();
    await openAt(page, server);
    await expect(startButton(page)).toBeVisible();
    await expect(line(page)).toHaveCount(0);
  });

  test('started by signals at 7:42, the shortcut to start the day at 9:10 makes it the owner\'s; the line is gone', async ({ page, request }) => {
    const at742 = Date.UTC(2030, 0, 7, 7, 42);
    const at910 = Date.UTC(2030, 0, 7, 9, 10);
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flow-e2e-signals-'));
    try {
      const first = await fresh(request, { now: at742, dataDir });
      try {
        const token = await sensorToken(first);
        await night(request, first, token, at742);
        await postSignals(request, first, token, [['bed.occupied', 'off', at742 - 4 * MIN], ['phone.active', 'on', at742]]);
        expect((await todayOf(first)).start_source).toBe('signals');
      } finally {
        await first.stop({ keep: true });
      }
      // The same database, the clock at 9:10 the same morning.
      server = await startServer(request, { tz: 'UTC', now: at910, dataDir });
      await openAt(page, server);
      await expect(line(page)).toContainText(/Day started at 7:42\sAM, from two signals/);
      await page.goto('/?action=start-day');
      await expect(page.locator('.toast')).toContainText('Good morning — today is planned from now');
      await expect(line(page)).toHaveCount(0);
      await expect(startButton(page)).toHaveCount(0);
      const owners = await todayOf(server);
      expect(owners.start_source).not.toBe('signals');
      expect(owners.started_at).toBeGreaterThanOrEqual(at910);
      expect('start_undo' in owners).toBe(false);
    } finally {
      await server?.stop({ keep: true });
      server = null;
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('Settings shows what Flow knows; That\'s wrong marks the line; Clear empties the list and the block goes', async ({ page, request }) => {
    server = await fresh(request);
    const token = await sensorToken(server);
    await postSignals(request, server, token, [['bed.occupied', 'off', AT - 10 * MIN], ['presence.home', 'home', AT - 2 * MIN]]);
    expect((await todayOf(server)).started_at).toBeNull();
    await openAt(page, server);
    await openSettings(page);
    const block = knows(page);
    await expect(block).toBeVisible();
    const items = block.getByRole('listitem');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText(/^Home since 7:28\sAM · from ‘Bedroom sensors’/);
    await expect(items.nth(1)).toContainText(/^Out of bed since 7:20\sAM · from ‘Bedroom sensors’/);
    await block.getByRole('button', { name: /^That's wrong: Out of bed since 7:20\sAM$/ }).click();
    await expect(items.nth(1)).toContainText('you said this is wrong; Flow goes by nothing until it changes');
    await expect(items.nth(1).getByRole('button', { name: /^That's wrong/ })).toHaveCount(0);
    const doubted = (await server.api('/signals')).readings.find((r) => r.key === 'bed.occupied');
    expect([doubted.doubted, doubted.fresh]).toEqual([true, false]);
    let asked = null;
    page.once('dialog', (dialog) => {
      asked = dialog.message();
      dialog.accept();
    });
    await block.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(knows(page)).toHaveCount(0);
    expect(asked).toBe('This removes what your sensors told Flow. Flow follows each one from its next change.');
    expect((await server.api('/signals')).readings).toEqual([]);
  });

  test('no reading: Settings shows nothing new', async ({ page, request }) => {
    server = await fresh(request);
    const asked = requestsOf(page, server);
    await openAt(page, server);
    await expect(startButton(page)).toBeVisible();
    await expect(line(page)).toHaveCount(0);
    await openSettings(page);
    await expect(page.getByRole('heading', { name: 'Home Assistant and other voice devices' })).toBeVisible();
    await expect.poll(() => asked.filter((r) => r === 'GET /signals').length).toBeGreaterThan(0);
    await expect(page.getByRole('heading', { name: 'What Flow knows right now' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^That's wrong/ })).toHaveCount(0);
  });
});

// New page, previous server: a copy of the server at 12a (1e06939) with its dependencies, named by
// E2E_OLD_SERVER_DIR.
test.describe('Against a server from 12a', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from 12a to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no list, no line, and no request to /api/signals', async ({ page, request }) => {
    server = await fresh(request, { serverDir: path.resolve(oldDir) });
    const today = await server.api('/today');
    test.skip(today.can?.places !== true || today.can?.signals !== undefined, 'E2E_OLD_SERVER_DIR is not a server from 12a');
    expect((await server.fetch('/signals')).status()).toBe(404);
    const day = await todayOf(server);
    expect('start_undo' in day).toBe(false);
    const asked = requestsOf(page, server);
    await openAt(page, server);
    await expect(startButton(page)).toBeVisible();
    await expect(line(page)).toHaveCount(0);
    await openSettings(page);
    await expect(page.getByRole('heading', { name: 'Home Assistant and other voice devices' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'What Flow knows right now' })).toHaveCount(0);
    // Today again, and the day started by the button as before.
    await openToday(page);
    await startButton(page).click();
    await expect(page.locator('.toast')).toContainText('Good morning — today is planned from now');
    await expect(line(page)).toHaveCount(0);
    expect(asked.filter((r) => r.includes('/signals'))).toEqual([]);
  });
});
