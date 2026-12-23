// Day shape, day start and day types (server P4) end to end: the built PWA against a real server.
// A day is started once per server, so each test runs a server of its own on a fresh database.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { connectAndSignIn, findBlock, openSettings, pinPage, pinnable, startServer } from './helpers.js';

// The servers run in UTC; so does the browser, so that "today" is the same day on both.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

// Server and page start at a pinned Monday 12:15 PM UTC (Phase 14, AA4), whatever the hour of the run;
// a server too old to be pinned (before Phase 13) runs on the real clock, and so does its page.
const AT = Date.UTC(2030, 0, 7, 12, 15);
/** A server of its own, at AT when it can be pinned. */
async function start(request, options = {}) {
  const pinned = pinnable(options.serverDir);
  const server = await startServer(request, { ...(pinned ? { now: AT } : {}), ...options });
  server.pinned = pinned;
  return server;
}
/** Sign in with the page's clock at the server's pinned instant (when it is pinned). */
const signIn = async (page, server) => {
  if (server.pinned) await pinPage(page, AT);
  await connectAndSignIn(page, server.url);
};

const MIN = 60 * 1000;
const H = 60 * MIN;
const DAY = 24 * H;
const isPhone = (page) => (page.viewportSize()?.width ?? 1000) < 700;

/** Midnight (UTC) of the first Monday to Friday at least two days from now: a work day whose hours are all ahead. */
function workDayAhead() {
  let d = new Date(AT + 2 * DAY);
  d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d = new Date(d.getTime() + DAY);
  return d.getTime();
}
const dateOf = (ts) => new Date(ts).toISOString().slice(0, 10);
/** The calendar's name for a date, as the day header's button says it. */
const longDate = (ts) => {
  const d = new Date(ts);
  const o = { timeZone: 'UTC' };
  return `${d.toLocaleDateString('en-US', { ...o, weekday: 'long' })} ${d.getUTCDate()} ${d.toLocaleDateString('en-US', { ...o, month: 'long' })}`;
};
const overlaps = (b, from, to) => b.start_ts < to && b.end_ts > from;
const todayOf = async (server) => {
  const info = await server.api('/day');
  return info.days.find((d) => d.day === info.today);
};

/** Open the voice dialog, from the sidebar on a desktop or the microphone button on a phone. */
async function openVoice(page) {
  await (isPhone(page) ? page.locator('.bottom-nav .mic-fab') : page.locator('.sidebar').getByRole('button', { name: '🎤 Voice add' })).click();
}

const clock = (ts) => new Date(ts).toLocaleTimeString('en-US', { timeZone: 'UTC', hour: 'numeric', minute: '2-digit' });
/** The break drawn on the calendar that starts at `start`, paging forward until it shows. */
async function findBreak(page, start) {
  const brk = page.getByRole('img', { name: new RegExp(`^Break, ${clock(start).replace(/\s/g, '\\s')}`) }).first();
  for (let i = 0; i < 21 && !(await brk.count()); i += 1) await page.getByRole('button', { name: 'Later', exact: true }).click();
  await expect(brk).toBeVisible();
  return brk;
}

test.describe('Day shape against a server from P4 on', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('start my day from the calendar', async ({ page, request }) => {
    server = await start(request);
    await signIn(page, server);
    const button = page.getByRole('button', { name: 'Start my day' });
    await expect(button).toBeVisible();
    await button.click();
    await expect(page.locator('.toast')).toContainText('Good morning — today is planned from now');
    await expect(button).toHaveCount(0);
    const today = await todayOf(server);
    expect(today.start_source).toBe('button');
    expect(today.started_at).toBeGreaterThan(AT - 5 * MIN);
    // Reloading offers nothing more: the day is started once.
    await page.reload();
    await expect(page.locator('.app')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start my day' })).toHaveCount(0);
  });

  test('the PWA shortcut starts the day', async ({ page, request }) => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve('public/manifest.webmanifest'), 'utf8'));
    const shortcut = manifest.shortcuts.find((s) => s.name === 'Start my day');
    expect(shortcut.url).toBe('/?action=start-day');
    server = await start(request);
    await signIn(page, server);
    await page.goto(shortcut.url);
    await expect(page.locator('.toast')).toContainText('Good morning — today is planned from now');
    await expect(page.getByRole('button', { name: 'Start my day' })).toHaveCount(0);
    expect((await todayOf(server)).started_at).not.toBeNull();
  });

  test('turn on day shape from the offer and see breaks appear', async ({ page, request }) => {
    server = await start(request, { upgraded: true });
    const from = workDayAhead();
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Write the long report', duration_minutes: 300, earliest_start_ts: from } });
    expect((await server.api('/schedule')).shape).toEqual([]);
    await signIn(page, server);

    const offer = page.locator('.offer-card');
    await expect(offer).toContainText('Flow can shape your day');
    await expect(page.getByRole('button', { name: 'Start my day' })).toHaveCount(0); // off: nothing else asks
    await offer.getByRole('button', { name: 'Turn on' }).click();
    await expect(page.locator('.toast')).toContainText('Day shape is on — plan rebuilt');
    await expect(offer).toHaveCount(0);
    expect((await server.api('/profile')).values.day_shape.value).toBe(true);

    const { shape } = await server.api('/schedule');
    const brk = shape.find((r) => r.kind === 'recovery' && r.task_id === task.id);
    expect(brk).toBeTruthy();
    await findBlock(page, 'Write the long report');
    await findBreak(page, brk.start_ts);
    // Answered once: the offer does not come back.
    await page.reload();
    await expect(page.locator('.app')).toBeVisible();
    await expect(page.locator('.offer-card')).toHaveCount(0);
  });

  test('with day shape on, the calendar shows a session and its break', async ({ page, request }) => {
    server = await start(request);
    const from = workDayAhead();
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Deep work on the parser', duration_minutes: 300, earliest_start_ts: from } });
    const { blocks, shape } = await server.api('/schedule');
    const mine = blocks.filter((b) => b.task_id === task.id);
    const breaks = shape.filter((r) => r.kind === 'recovery' && r.task_id === task.id);
    expect(breaks.length).toBeGreaterThan(0);
    expect(mine.some((b) => b.end_ts === breaks[0].start_ts)).toBe(true); // the break follows the session
    expect(mine.every((b) => !overlaps(b, breaks[0].start_ts, breaks[0].end_ts))).toBe(true);

    await signIn(page, server);
    await findBlock(page, 'Deep work on the parser');
    const brk = await findBreak(page, breaks[0].start_ts);
    const words = (ts) => clock(ts).replace(/\s/g, '\\s');
    await expect(brk).toHaveAttribute('aria-label', new RegExp(`^Break, ${words(breaks[0].start_ts)} to ${words(breaks[0].end_ts)}$`));
  });

  test('mark tomorrow as a day off and see work move', async ({ page, request }) => {
    server = await start(request);
    const day = workDayAhead();
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Quarterly numbers', duration_minutes: 120, earliest_start_ts: day } });
    const onDay = (list) => list.filter((b) => b.task_id === task.id && overlaps(b, day, day + DAY));
    expect(onDay((await server.api('/schedule')).blocks).length).toBeGreaterThan(0);

    await signIn(page, server);
    await findBlock(page, 'Quarterly numbers');
    await page.getByRole('button', { name: `Day type for ${longDate(day)}: Usual` }).click();
    await page.getByRole('menuitemradio', { name: 'Day off' }).click();
    const weekday = new Date(day).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long' });
    await expect(page.locator('.toast')).toContainText(`${weekday} is now a day off — plan updated`);
    await expect(page.getByRole('button', { name: `Day type for ${longDate(day)}: Day off` })).toBeVisible();

    const { blocks } = await server.api('/schedule');
    expect(onDay(blocks)).toEqual([]);
    expect(blocks.filter((b) => b.task_id === task.id).every((b) => b.start_ts >= day + DAY)).toBe(true);
    expect((await server.api('/day-profiles')).overrides[dateOf(day)]).toBe('day_off');
  });

  test('give a meeting travel time and see the plan keep clear of it', async ({ page, request }) => {
    server = await start(request);
    const day = workDayAhead();
    const meeting = { start: day + 11 * H, end: day + 12 * H };
    const { event } = await server.api('/events', { method: 'POST', data: { title: 'Meeting across town', start_ts: meeting.start, end_ts: meeting.end } });
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Fill the day', duration_minutes: 480, earliest_start_ts: day } });
    const mine = (list) => list.filter((b) => b.task_id === task.id);
    expect(mine((await server.api('/schedule')).blocks).some((b) => overlaps(b, meeting.start - H, meeting.start))).toBe(true);

    await signIn(page, server);
    await findBlock(page, 'Fill the day');
    await page.locator('.cal-item.event', { hasText: 'Meeting across town' }).first().click();
    await page.getByText('More', { exact: true }).click();
    await page.getByLabel('Travel before (minutes)').fill('60');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.locator('.cal-item.event', { hasText: 'Meeting across town' }).first()).toHaveAttribute('title', /\+60 min before/);

    const { blocks, shape } = await server.api('/schedule');
    expect(mine(blocks).every((b) => !overlaps(b, meeting.start - H, meeting.end))).toBe(true);
    expect(shape).toContainEqual(expect.objectContaining({ kind: 'travel', event_id: event.id, start_ts: meeting.start - H, end_ts: meeting.start }));
  });

  test('"good morning" through the voice dialog\'s Save for later starts the day', async ({ page, request }) => {
    server = await start(request);
    await signIn(page, server);
    // Since the 9a review (Decision 2) "Save for later" asks the rule first: a command is carried out,
    // and said in the notice where a kept thought is said.
    await openVoice(page);
    await page.getByPlaceholder(/type it here/).fill('good morning');
    await page.getByRole('button', { name: 'Save for later' }).click();
    await expect(page.locator('.toast')).toContainText(/Good morning\. Your day started at /);
    expect((await todayOf(server)).started_at).not.toBeNull();
    await page.reload();
    await expect(page.locator('.app')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start my day' })).toHaveCount(0);
  });
});

// New app, previous server: a checkout of the server from before P4 (for example the P3 commit
// 2b206a4), with its dependencies installed, named by E2E_OLD_SERVER_DIR.
test.describe('Day shape against a server from before P4', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from before P4 to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('on a server without day shape the app shows the plan, no offer, no start button, no day menu, and Settings saves hours as before', async ({ page, request }) => {
    server = await start(request, { serverDir: path.resolve(oldDir) });
    // E2E_OLD_SERVER_DIR may name a later server (the P4 one, for the pair of P5): then this pair has nothing to check.
    test.skip((await server.fetch('/day')).status() !== 404, 'E2E_OLD_SERVER_DIR is a server from P4 on');
    await server.api('/tasks', { method: 'POST', data: { title: 'Plain old task', duration_minutes: 60 } });
    await signIn(page, server);
    await findBlock(page, 'Plain old task');
    await expect(page.locator('.offer-card')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Start my day' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /^Day type for / })).toHaveCount(0);
    await expect(page.getByRole('img', { name: /^Break, / })).toHaveCount(0);

    await openSettings(page);
    await expect(page.getByRole('heading', { name: 'Day shape' })).toHaveCount(0);
    const monday = page.locator('section', { has: page.getByRole('heading', { name: '💼 Work hours' }) }).locator('.workday-row').first();
    await monday.locator('input[type="time"]').nth(1).fill('16:00');
    await page.getByRole('button', { name: 'Save & replan' }).click();
    await expect.poll(async () => (await server.api('/settings')).workHours.mon).toMatchObject({ enabled: true, start: '09:00', end: '16:00' });
    expect((await server.api('/schedule')).blocks.length).toBeGreaterThan(0);
  });
});
