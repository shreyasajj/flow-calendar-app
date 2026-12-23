// Today (server P5) end to end: the built PWA against a real server. It opens on Today, says what to
// do now and whether this is free time in words true to the server's answer, asks "could I take
// time off?" without changing anything, explains a block, and takes and removes extra hours. Each
// test runs a server of its own on a fresh database. The last pair runs the same build against a
// server from before P5 (E2E_OLD_SERVER_DIR): it opens on the calendar with no control left dead.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { connectAndSignIn, findBlock, openCalendar, openTasks, pinPage, pinnable, startServer } from './helpers.js';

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
const todayTab = (page) => (isPhone(page) ? page.locator('.bottom-nav') : page.locator('.sidebar')).getByRole('button', { name: /Today/ });

/** Midnight (UTC) of the first Monday to Friday at least two days from now: a work day whose hours are all ahead. */
function workDayAhead() {
  let d = new Date(AT + 2 * DAY);
  d = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d = new Date(d.getTime() + DAY);
  return d.getTime();
}
const dateOf = (ts) => new Date(ts).toISOString().slice(0, 10);
const longDate = (ts) => {
  const d = new Date(ts);
  const o = { timeZone: 'UTC' };
  return `${d.toLocaleDateString('en-US', { ...o, weekday: 'long' })} ${d.getUTCDate()} ${d.toLocaleDateString('en-US', { ...o, month: 'long' })}`;
};

test.describe('Today against a server from P5 on', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('the app opens on Today, says what to do now and whether this is free time, as the server says', async ({ page, request }) => {
    server = await start(request);
    await server.api('/tasks', { method: 'POST', data: { title: 'Write the report', duration_minutes: 90 } });
    await signIn(page, server);
    const today = page.locator('section.today');
    await expect(today.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(todayTab(page)).toHaveClass(/active/);
    const answer = await server.api('/today');
    // Free only when the server says so; in fixed work hours never.
    const free = today.locator('.today-free');
    if (answer.freedom.free) await expect(free).toContainText(/^Free (until|for the rest of today)/);
    else await expect(free).not.toContainText(/^Free/);
    if (answer.freedom.context === 'work_hours') await expect(free).toContainText('Working hours until');
    // One primary action at most, and everything else behind a fold.
    expect(await today.locator('.btn.primary').count()).toBeLessThanOrEqual(1);
    await expect(today.locator('details.today-more').first()).not.toHaveAttribute('open', '');
    // The calendar is one tap away, and Today one tap back.
    await openCalendar(page);
    await todayTab(page).click();
    await expect(today.getByRole('heading', { name: 'Today' })).toBeVisible();
  });

  test('the "What now?" shortcut opens Today', async ({ page, request }) => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve('public/manifest.webmanifest'), 'utf8'));
    const shortcut = manifest.shortcuts.find((s) => s.name === 'What now?');
    expect(shortcut.url).toBe('/?view=today');
    server = await start(request);
    await signIn(page, server);
    await openCalendar(page);
    await page.goto(shortcut.url);
    await expect(page.locator('section.today').getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect.poll(() => new URL(page.url()).search).toBe('');
  });

  test('"Could I take time off?" answers and changes nothing', async ({ page, request }) => {
    server = await start(request);
    await server.api('/tasks', { method: 'POST', data: { title: 'Due tonight', duration_minutes: 60, deadline_ts: AT + 6 * H, deadline_kind: 'hard' } });
    await signIn(page, server);
    const before = { revision: (await server.api('/revision')).revision, schedule: await server.api('/schedule') };
    await page.getByText('Could I take time off?').click();
    await page.getByRole('button', { name: 'The next hour' }).click();
    const said = page.locator('.today-check');
    await expect(said).toContainText(/^The next hour, .*: (Yes|No)/);
    await expect(said).toContainText('Nothing has been changed or reserved.');
    expect((await server.api('/revision')).revision).toBe(before.revision);
    expect((await server.api('/schedule')).blocks).toEqual(before.schedule.blocks);
  });

  test('a thought waiting to be sorted makes the answer an estimate, and sorting it makes it confirmed', async ({ page, request }) => {
    server = await start(request);
    await signIn(page, server);
    const today = page.locator('section.today');
    await expect(today.getByText('Estimate', { exact: true })).toHaveCount(0);
    // No model is set up on this server: the thought stays unsorted.
    const { capture } = await server.api('/capture', { method: 'POST', data: { text: 'call the plumber about the boiler', source: 'app' } });
    expect((await server.api('/today')).status).toBe('estimated');
    await page.reload();
    await today.getByText('Estimate', { exact: true }).click();
    await expect(today.locator('.today-estimate')).toContainText('Flow is missing something: 1 thing you said is not sorted yet.');
    await server.api(`/captures/${capture.id}`, { method: 'DELETE' });
    expect((await server.api('/today')).status).toBe('confirmed');
    await page.reload();
    await expect(today.getByRole('heading', { name: 'Today' })).toBeVisible();
    await expect(today.getByText('Estimate', { exact: true })).toHaveCount(0);
  });

  test('"what should I do now" through /api/say names what Today shows', async ({ page, request }) => {
    server = await start(request);
    await server.api('/tasks', { method: 'POST', data: { title: 'Answer the auditor', duration_minutes: 60, priority: 'asap' } });
    await signIn(page, server);
    const answer = await server.api('/today');
    const reply = await server.api('/say', { method: 'POST', data: { text: 'what should I do now', source: 'home_assistant' } });
    const shown = page.locator('section.today .today-action');
    await expect(shown).toBeVisible();
    if (answer.next_action.kind === 'task') {
      // A server with focus sessions (6b on) puts Start beside a task's title: the line is the title, then Start.
      const title = answer.next_action.title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      await expect(shown).toHaveText(new RegExp(`^${title}( Start)?$`));
      expect(reply.spoken).toContain(answer.next_action.title);
    } else {
      expect(reply.spoken.length).toBeGreaterThan(0);
    }
  });

  test('next week\'s office day shows on the calendar', async ({ page, request }) => {
    server = await start(request);
    const day = workDayAhead() + 7 * DAY;
    await server.api(`/day/${dateOf(day)}/profile`, { method: 'PUT', data: { day_profile_id: 'office' } });
    await signIn(page, server);
    await openCalendar(page);
    // Page forward a week at a time; each shown week's days are read before its headers offer a menu.
    const shown = page.getByRole('button', { name: new RegExp(`^Day type for ${longDate(day)}:`) });
    for (let i = 0; i < 16 && !(await shown.count()); i += 1) {
      await page.getByRole('button', { name: 'Later', exact: true }).click();
      await expect(page.getByRole('button', { name: /^Day type for / }).last()).toBeVisible();
    }
    await expect(page.getByRole('button', { name: `Day type for ${longDate(day)}: Office day` })).toBeVisible();
  });

  test('a block past the next two hours may still move, and its form says why it is there', async ({ page, request }) => {
    server = await start(request);
    const from = workDayAhead();
    await server.api('/tasks', { method: 'POST', data: { title: 'Plan the offsite', duration_minutes: 60, earliest_start_ts: from } });
    await signIn(page, server);
    const block = await findBlock(page, 'Plan the offsite');
    await expect(block).toHaveClass(/tentative/);
    await expect(block).toHaveAttribute('title', /may still move$/);
    await block.locator('.item-title').click();
    await expect(page.locator('.why-here')).toContainText(/^Why here: .*it may still move: only the next two hours are fixed\.( Here since \d{1,2}(:\d\d)? [AP]M, after a task changed\.)?$/);
    // A server from 6a on adds when and why the block was placed; one from P5 does not.
  });

  test('extra hours taken from an option are added to the day, and removed from its menu', async ({ page, request }) => {
    server = await start(request);
    const day = workDayAhead();
    // A task that must be done by 20:00 that day and starts there: grow it until working longer helps.
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Ship the release', duration_minutes: 480, earliest_start_ts: day, deadline_ts: day + 20 * H, deadline_kind: 'hard' } });
    let option = null;
    for (let minutes = 480; minutes <= 720 && !option; minutes += 30) {
      const current = (await server.api('/tasks')).find((t) => t.id === task.id);
      await server.api(`/tasks/${task.id}`, { method: 'PATCH', data: { duration_minutes: minutes, version: current.version } });
      const issue = (await server.api('/schedule')).issues.find((i) => i.task_id === task.id);
      option = issue?.options.find((o) => o.action === 'add_window') ?? null;
    }
    expect(option, 'an add_window option').toBeTruthy();
    expect(option.day).toBe(dateOf(day));

    await signIn(page, server);
    await openTasks(page);
    await page.locator('.task-row', { hasText: 'Ship the release' }).click();
    const why = page.getByRole('region', { name: "Why it doesn't fit" });
    await why.getByRole('button', { name: /^Work until \d\d:\d\d on \w+ \(.+ more\)$/ }).click();
    await expect(page.getByText(/✓ Extra hours on \w+ until \d\d:\d\d — remove them from that day's menu/)).toBeVisible();
    const taken = (await server.api(`/day?day=${dateOf(day)}`)).days[0].extra_windows;
    expect(taken).toEqual([expect.objectContaining({ start_minute: option.start_minute, end_minute: option.end_minute, area: option.area, source: 'option' })]);

    await page.locator('.modal-backdrop .modal-header .icon-btn').click();
    await expect(page.locator('.modal-backdrop')).toHaveCount(0);
    await openCalendar(page);
    await findBlock(page, 'Ship the release');
    for (let i = 0; i < 4 && !(await page.getByRole('button', { name: new RegExp(`^Day type for ${longDate(day)}`) }).count()); i += 1) {
      await page.getByRole('button', { name: 'Later', exact: true }).click();
    }
    await page.getByRole('button', { name: new RegExp(`^Day type for ${longDate(day)}`) }).click();
    const menu = page.getByRole('menu');
    await expect(menu).toContainText(/Extra hours \d\d:\d\d–\d\d:\d\d/);
    await menu.getByRole('menuitem', { name: /^Remove the extra hours/ }).click();
    await expect(page.locator('.toast')).toContainText("extra hours are removed — plan updated");
    expect((await server.api(`/day?day=${dateOf(day)}`)).days[0].extra_windows).toEqual([]);
  });
});

// New app, previous server: a checkout of the server from before P5 (the P4 commit d032015), with its
// dependencies installed, named by E2E_OLD_SERVER_DIR.
test.describe('Today against a server from before P5', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from before P5 to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('it opens on the calendar with no Today tab, and no control of P5 is left dead', async ({ page, request }) => {
    server = await start(request, { serverDir: path.resolve(oldDir) });
    // E2E_OLD_SERVER_DIR may name a later server (the P5 one, for the pair of 6a): then this pair has nothing to check.
    test.skip((await server.fetch('/today')).status() !== 404, 'E2E_OLD_SERVER_DIR is a server from P5 on');
    await server.api('/tasks', { method: 'POST', data: { title: 'Plain old task', duration_minutes: 60, earliest_start_ts: workDayAhead() } });
    await signIn(page, server);
    await expect(page.locator('.calendar')).toBeVisible();
    await expect(page.locator('section.today')).toHaveCount(0);
    await expect(todayTab(page)).toHaveCount(0);
    const block = await findBlock(page, 'Plain old task');
    await expect(block).not.toHaveClass(/tentative/);
    await block.locator('.item-title').click();
    await expect(page.getByRole('heading', { name: 'Edit task' })).toBeVisible();
    await expect(page.locator('.why-here')).toHaveCount(0);
    await expect(page.getByText('Could I take time off?')).toHaveCount(0);
  });

  test('the "What now?" shortcut opens the calendar', async ({ page, request }) => {
    server = await start(request, { serverDir: path.resolve(oldDir) });
    test.skip((await server.fetch('/today')).status() !== 404, 'E2E_OLD_SERVER_DIR is a server from P5 on');
    await signIn(page, server);
    await page.goto('/?view=today');
    await expect(page.locator('.calendar')).toBeVisible();
    await expect(page.locator('section.today')).toHaveCount(0);
  });
});
