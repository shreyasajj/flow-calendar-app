// What Flow says (server 7a) end to end: the built PWA against a real server. The tick says a meeting's
// "leave" by itself, it waits on Today, "Why?" says why, OK answers it and a second window sees it
// gone; with the switch off, nothing more is said. Then, on a server whose clock passes once at
// start-up (so a row written beside it stays as written, as the server's own component tests do),
// each answer: Start, Done, Not now and the sentence it answers with, Let it slip on a last call; a
// held nudge's "Why?"; Flow's list with unread, read and Clear; Quiet on and off. On the phone (a
// stand-in for the Android shell, test/e2e/native-shell.js): the alarms set from what the server
// will say, and a tap on one that no longer applies. The last pair runs the same build against a
// server from 6b (E2E_OLD_SERVER_DIR): none of it shows, and the reminders are as before.
//
// The server and the browser start at a pinned Monday 12:15 PM UTC (below), so no night holds what
// the tick says, whatever the hour of the run.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';
import { connectAndSignIn, openSettings, pinPage, pinnable, startServer } from './helpers.js';
import { installNativeShell, alarms, tap } from './native-shell.js';

// Server and page start at a pinned Monday 12:15 PM UTC (Phase 14, AA4), the hour this file chose a
// zone for, whatever the hour of the run. The server's clock runs on from there at the real pace, and
// serverNow() is that clock read here: the pin plus the time passed since the server was asked to
// start, so ahead of the server's by its start-up time.
const ZONE = 'UTC';
const NOON = Date.UTC(2030, 0, 7, 12, 15);
let origin = performance.now();
const serverNow = () => NOON + Math.round(performance.now() - origin);
test.use({ timezoneId: ZONE, locale: 'en-US' });

const MIN = 60 * 1000;
const H = 60 * MIN;
const weekend = () => ['Sat', 'Sun'].includes(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short' }).format(serverNow()));
const category = () => (weekend() ? 'personal' : 'work');

/** A fresh server in that zone, without the sample tasks a fresh install makes. `tick`: how often its clock passes. */
async function fresh(request, { tick = '300', ...options } = {}) {
  const pinned = pinnable(options.serverDir);
  origin = performance.now();
  const server = await startServer(request, { tz: ZONE, env: { TICK_MS: tick }, ...(pinned ? { now: NOON } : {}), ...options });
  server.pinned = pinned;
  for (const t of await server.api('/tasks')) await server.api(`/tasks/${t.id}`, { method: 'DELETE' });
  return server;
}
/** Sign in with the page's clock at the server's (when it is pinned). */
const signIn = async (page, server) => {
  if (server.pinned) await pinPage(page, serverNow());
  await connectAndSignIn(page, server.url);
};
const armed = (server) => expect.poll(() => server.write((db) => db.prepare("SELECT value FROM kv WHERE key = 'nudges_armed_at'").get()?.value ?? null), { timeout: 15000 }).not.toBeNull();
const row = (server, id) => server.write((db) => db.prepare('SELECT * FROM nudges WHERE id = ?').get(id));

/** A nudge written beside the server, as a pass would have written it (said unless `status` says otherwise). */
function nudge(server, id, fields) {
  const now = serverNow();
  return server.write((db) => {
    const r = {
      id, key: `e2e:${id}`, kind: 'start', subject_type: 'task', subject_id: null, fact: null, level: 1, estimated: 0,
      due_at: now - MIN, expires_at: now + 2 * H, title: 'A good time to start', body: 'Something with a date is best started now.', detail: 'Start.',
      reason: '[]', status: 'sent', why: null, held_until: null, held: null, quiet: 0, sent_at: now - MIN, created_at: now - MIN, updated_at: now - MIN, ...fields,
    };
    db.prepare(`INSERT INTO nudges (${Object.keys(r).join(', ')}) VALUES (${Object.keys(r).map((k) => `@${k}`).join(', ')})`).run(r);
    if (r.sent_at != null) db.prepare("INSERT INTO nudge_deliveries (nudge_id, channel, status, attempts, sent_at) VALUES (?, 'in_app', 'sent', 1, ?)").run(id, r.sent_at);
  });
}
/** A task with a fixed date, and the terms its nudges carry. */
async function dated(server, title, { hours = 30, minutes = 60 } = {}) {
  const deadline = serverNow() + hours * H;
  const { task } = await server.api('/tasks', { method: 'POST', data: { title, duration_minutes: minutes, category: category(), deadline_ts: deadline, deadline_kind: 'hard' } });
  return { task, deadline, terms: (first) => JSON.stringify([first, { term: 'deadline', deadline_ts: deadline, deadline_kind: 'hard' }]) };
}

const line = (page) => page.getByRole('region', { name: 'Flow says' });
const toast = (page) => page.locator('.toast');
const isPhone = (page) => (page.viewportSize()?.width ?? 1000) < 700;
const openAlerts = (page) => (isPhone(page) ? page.locator('.bottom-nav').getByRole('button', { name: /Alerts/ }) : page.locator('.sidebar').getByRole('button', { name: /Alerts/ })).click();

test.describe('What Flow says, against a server from 7a', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('the tick says when to leave; it waits on Today with Why; OK answers it, and a second window sees it gone', async ({ page, browser, request }) => {
    server = await fresh(request);
    await server.api('/profile', { method: 'PUT', data: { values: { 'nudge.lead_minutes': 10 } } });
    await armed(server);
    const start = serverNow() + 10 * MIN + 3000;
    const { event } = await server.api('/events', { method: 'POST', data: { title: 'Standup', start_ts: start, end_ts: start + 15 * MIN } });
    await expect.poll(async () => (await server.api('/nudges')).nudges.filter((n) => n.subject?.id === event.id).map((n) => [n.kind, n.status]), { timeout: 20000 }).toEqual([['leave', 'sent']]);
    await signIn(page, server);
    await expect(line(page)).toContainText('‘Standup’ at');
    await line(page).getByRole('button', { name: 'Why?' }).click();
    await expect(line(page).getByRole('status')).toContainText('‘Standup’ starts at');
    await expect(line(page).getByRole('status')).toContainText('Shown in Flow at');
    const other = await browser.newContext({ timezoneId: ZONE, locale: 'en-US' });
    const second = await other.newPage();
    if (server.pinned) await pinPage(second, serverNow());
    await connectAndSignIn(second, server.url);
    await expect(line(second)).toContainText('‘Standup’ at');
    await line(page).getByRole('button', { name: 'OK' }).click();
    await expect(toast(page)).toHaveText('OK.');
    await expect(line(page)).toHaveCount(0);
    const answered = (await server.api('/nudges')).nudges.find((n) => n.subject?.id === event.id);
    expect([answered.status, answered.answer, answered.answered_via]).toEqual(['answered', 'ack', 'page']);
    await second.reload();
    await expect(second.locator('section.today')).toBeVisible();
    await expect(line(second)).toHaveCount(0);
    await other.close();
  });

  test('with the switch off in "What Flow does by itself", nothing is said', async ({ page, request }) => {
    server = await fresh(request);
    await server.api('/profile', { method: 'PUT', data: { values: { 'nudge.lead_minutes': 10 } } });
    await armed(server);
    await signIn(page, server);
    await openSettings(page);
    await page.getByText('What Flow does by itself').click();
    const row_ = page.locator('.autonomy-row', { hasText: 'Speaks up when something needs you' });
    // The switch follows the server: it turns when the change is saved.
    await row_.getByRole('checkbox').click();
    await expect(toast(page)).toHaveText('Flow stays silent until asked');
    await expect(row_.getByRole('checkbox')).not.toBeChecked();
    expect((await server.api('/autonomy')).classes.find((c) => c.class === 'nudge.send').level).toBe('confirm');
    const start = serverNow() + 10 * MIN + 2000;
    const { event } = await server.api('/events', { method: 'POST', data: { title: 'Standup', start_ts: start, end_ts: start + 15 * MIN } });
    // Long enough for the tick to have said it a few times over, had it been on.
    await page.waitForTimeout(5000);
    expect((await server.api('/nudges')).nudges.filter((n) => n.subject?.id === event.id)).toEqual([]);
    expect((await server.api('/nudges/pending')).nudges).toEqual([]);
    expect(server.write((db) => db.prepare('SELECT COUNT(*) AS n FROM nudges WHERE subject_id = ?').get(event.id).n)).toBe(0);
  });

  test.describe('answers, on a server whose clock passed once', () => {
    test.beforeEach(async ({ request }) => {
      server = await fresh(request, { tick: String(24 * H) });
      await armed(server);
      // What the first pass recorded about the sample tasks of a fresh install (deleted since; the next
      // pass, a day away, would withdraw it) is taken out, so each test meets only the rows it writes.
      server.write((db) => db.prepare('DELETE FROM nudges').run());
    });

    test('Start on the nudge starts the session and the line is gone', async ({ page }) => {
      const { task, terms } = await dated(server, 'Write the report');
      nudge(server, 'n1', { subject_id: task.id, detail: '‘Write the report’ is due tomorrow. Starting now leaves room to spare.', reason: terms({ term: 'past_recommended_start', at: serverNow() - MIN, margin_minutes: 30 }) });
      await signIn(page, server);
      await expect(line(page)).toContainText('Starting now leaves room to spare.');
      await expect(line(page).getByRole('button', { name: 'Start' })).toHaveClass(/primary/);
      await line(page).getByRole('button', { name: 'Start' }).click();
      await expect(page.locator('section.today .session')).toContainText('Write the report');
      await expect(line(page)).toHaveCount(0);
      expect((await server.api('/today')).session.task_id).toBe(task.id);
      expect(row(server, 'n1').answer).toBe('start');
    });

    test('Not now says when Flow will speak again, and the line is gone, also in a second window', async ({ page, browser }) => {
      const { task, terms } = await dated(server, 'Write the report');
      nudge(server, 'n1', { subject_id: task.id, detail: '‘Write the report’ is due tomorrow. Starting now leaves room to spare.', reason: terms({ term: 'past_recommended_start', at: serverNow() - MIN, margin_minutes: 30 }) });
      nudge(server, 'lc', { kind: 'last_call', subject_id: task.id, status: 'pending', sent_at: null, due_at: serverNow() + 5 * H, expires_at: serverNow() + 5 * H + 15 * MIN, reason: terms({ term: 'latest_start', at: serverNow() + 5 * H + 15 * MIN }) });
      await signIn(page, server);
      const other = await browser.newContext({ timezoneId: ZONE, locale: 'en-US' });
      const second = await other.newPage();
      if (server.pinned) await pinPage(second, serverNow());
    await connectAndSignIn(second, server.url);
      await expect(line(second)).toContainText('Starting now leaves room to spare.');
      await line(page).getByRole('button', { name: 'Not now' }).click();
      await expect(toast(page)).toHaveText(/^OK\. I'll say it once more at \d{1,2}(:\d\d)? (AM|PM), the last moment that keeps .+\.$/);
      await expect(line(page)).toHaveCount(0);
      await second.reload();
      await expect(second.locator('section.today')).toBeVisible();
      await expect(line(second)).toHaveCount(0);
      await other.close();
      expect([row(server, 'n1').answer, row(server, 'n1').silenced_until]).toEqual(['not_now', row(server, 'lc').due_at]);
    });

    test('Done marks the task done, with the undo line; Let it slip on a last call leaves one line and the line goes', async ({ page }) => {
      const { task, terms } = await dated(server, 'Write the report');
      nudge(server, 'n1', { subject_id: task.id, detail: '‘Write the report’ is due tomorrow. Starting now leaves room to spare.', reason: terms({ term: 'past_recommended_start', at: serverNow() - MIN, margin_minutes: 30 }) });
      await signIn(page, server);
      await line(page).getByRole('button', { name: 'Done' }).click();
      await expect(toast(page)).toHaveText('‘Write the report’ is done.');
      await expect(page.locator('.undo-bar')).toContainText(/marked done · Undo$/);
      expect((await server.api('/tasks')).find((t) => t.id === task.id).status).toBe('done');
      const call = await dated(server, 'File the taxes', { hours: 6 });
      nudge(server, 'c1', {
        kind: 'last_call', level: 3, subject_id: call.task.id, fact: String(call.deadline), title: 'The last moment to start',
        detail: 'Starting ‘File the taxes’ by 3:40 PM keeps today. After that it does not fit.', reason: call.terms({ term: 'latest_start', at: serverNow() + 15 * MIN }),
      });
      await page.reload();
      await expect(line(page)).toContainText('Starting ‘File the taxes’ by');
      await expect(line(page).getByRole('button')).toHaveText(['Start', 'Let it slip', 'Why?']);
      await line(page).getByRole('button', { name: 'Let it slip' }).click();
      await expect(toast(page)).toHaveText('OK. Nothing more about ‘File the taxes’ unless its date changes.');
      await expect(line(page)).toHaveCount(0);
      const lines = (await server.api('/journal?limit=20')).entries.filter((l) => l.verb === 'nudge.let_slip');
      // Undoable since the 7a fixes.
    expect(lines.map((l) => [l.summary.startsWith('Let ‘File the taxes’ slip past'), l.undoable])).toEqual([[true, true]]);
    });

    test('Why on a nudge that was held says where and until when', async ({ page }) => {
      const { task, terms } = await dated(server, 'Write the report');
      const until = serverNow() - 10 * MIN;
      nudge(server, 'h1', {
        subject_id: task.id, detail: '‘Write the report’ is due tomorrow. Starting now leaves room to spare.', reason: terms({ term: 'past_recommended_start', at: serverNow() - H, margin_minutes: 30 }),
        held: JSON.stringify([{ why: 'session', from: serverNow() - H, until }]),
      });
      await signIn(page, server);
      await line(page).getByRole('button', { name: 'Why?' }).click();
      const why = line(page).getByRole('status');
      await expect(why).toContainText('‘Write the report’ is due');
      await expect(why).toContainText(/Held while you were in a session, until \d{1,2}:\d\d (AM|PM)\./);
    });

    test('Flow\'s list: unread, read once opened, its buttons, and Clear', async ({ page }) => {
      const { task, terms } = await dated(server, 'Write the report');
      nudge(server, 'l1', { subject_id: task.id, detail: '‘Write the report’ is due tomorrow. Starting now leaves room to spare.', reason: terms({ term: 'past_recommended_start', at: serverNow() - MIN, margin_minutes: 30 }), sent_at: serverNow() - 2 * MIN });
      nudge(server, 'l2', { subject_id: task.id, detail: 'Answered before.', status: 'answered', answer: 'not_now', sent_at: serverNow() - 3 * MIN, read_at: serverNow() });
      await signIn(page, server);
      expect((await server.api('/nudges')).unread).toBe(1);
      await openAlerts(page);
      const panel = page.locator('.notif-panel');
      await expect(panel.locator('.nudge-row')).toHaveCount(2);
      await expect(panel.locator('.nudge-row').first()).toContainText('Starting now leaves room to spare.');
      await expect(panel.locator('.nudge-row').first().getByRole('button')).toHaveText(['Start', 'Not now', 'Done']);
      await expect(panel.locator('.nudge-row').nth(1).getByRole('button')).toHaveCount(0);
      await expect.poll(async () => (await server.api('/nudges')).unread).toBe(0);
      await panel.getByRole('button', { name: 'Clear all' }).click();
      await expect(panel).toHaveCount(0);
      expect((await server.api('/nudges')).nudges).toEqual([]);
      expect(row(server, 'l1').cleared_at).not.toBeNull();
    });

    test('Quiet until tonight, and end', async ({ page }) => {
      await signIn(page, server);
      await openAlerts(page);
      const panel = page.locator('.notif-panel');
      await panel.getByRole('button', { name: 'Quiet until tonight' }).click();
      await expect(toast(page)).toHaveText(/^Quiet until .+, except when it is time to leave or a fixed date is at stake\.$/);
      await expect(panel).toContainText(/Quiet until .+ · end/);
      expect((await server.api('/nudges')).quiet_until).toBeGreaterThan(serverNow());
      await panel.getByRole('button', { name: 'Close dialog' }).click();
      await expect(line(page)).toContainText(/Quiet until .+ · end/);
      await line(page).getByRole('button', { name: 'end' }).click();
      await expect(toast(page)).toHaveText("I'll speak up when something needs you.");
      await expect(line(page)).toHaveCount(0);
      expect((await server.api('/nudges')).quiet_until).toBeNull();
    });

    test('on the phone: one alarm per nudge from what the server will say, none of the page\'s own; a tap on one that no longer applies says so and changes nothing', async ({ page }) => {
      await installNativeShell(page);
      const { task, terms } = await dated(server, 'Write the report');
      const due = serverNow() + 30 * MIN;
      // Each expires well after any night, so the server predicts an alarm for each whatever the hour.
      const late = due + 15 * H;
      nudge(server, 'p1', { kind: 'up_next', subject_id: task.id, status: 'pending', sent_at: null, due_at: due, expires_at: late, title: 'Up next', reason: terms({ term: 'planned_next', start_ts: due + 5 * MIN, end_ts: due + 65 * MIN }) });
      nudge(server, 'p2', { kind: 'last_call', level: 3, subject_id: task.id, status: 'pending', sent_at: null, due_at: due + H, expires_at: late, title: 'The last moment to start', reason: terms({ term: 'latest_start', at: due + H + 15 * MIN }) });
      nudge(server, 'p3', { kind: 'up_next', subject_id: task.id, status: 'held', why: 'quiet', held_until: due + 2 * H, sent_at: null, due_at: serverNow() - MIN, expires_at: late, title: 'Up next', reason: terms({ term: 'planned_next', start_ts: serverNow() + 4 * MIN, end_ts: serverNow() + H }) });
      const predicted = Object.fromEntries((await server.api('/nudges/pending')).nudges.map((n) => [n.id, n]));
      await signIn(page, server);
      await expect.poll(async () => (await alarms(page)).filter((a) => a.extra?.kind === 'nudge').length).toBe(3);
      const set = await alarms(page);
      const byNudge = Object.fromEntries(set.filter((a) => a.extra?.kind === 'nudge').map((a) => [a.extra.nudgeId, a]));
      // At the time the server predicts (its time, or after the night), with the server's words made when read.
      expect([byNudge.p1.at, byNudge.p1.channelId, byNudge.p1.actionTypeId, byNudge.p1.title, byNudge.p1.body])
        .toEqual([predicted.p1.alarm.at, predicted.p1.alarm.sound ? 'flow-reminders' : 'flow-quiet', 'FLOW_NUDGE_TASK', 'Up next', predicted.p1.detail]);
      expect(byNudge.p1.body).toMatch(/^‘Write the report’ \d/);
      expect([byNudge.p2.at, byNudge.p2.channelId, byNudge.p2.actionTypeId]).toEqual([predicted.p2.alarm.at, 'flow-urgent', 'FLOW_NUDGE_CALL']);
      expect(byNudge.p3.at).toBe(predicted.p3.alarm.at); // held: rings when it is released (quiet's end, or after the night)
      expect(predicted.p3.alarm.at).toBeGreaterThanOrEqual(due + 2 * H);
      // The page's own reminders are not set beside them: nothing rings twice.
      expect(set.filter((a) => a.title?.startsWith('Up next:'))).toEqual([]);
      // Withdrawn on the server since the page last ran (a block moved): the alarm still rings.
      server.write((db) => db.prepare("UPDATE nudges SET status = 'withdrawn', why = 'not_wanted' WHERE id = 'p1'").run());
      await tap(page, 'not_now', byNudge.p1);
      await expect.poll(async () => (await alarms(page)).find((a) => a.id === 4)?.body).toBe('That one no longer applies.');
      expect([row(server, 'p1').status, row(server, 'p1').answer]).toEqual(['withdrawn', null]);
      // Gone from the server altogether: the same, and nothing was changed.
      server.write((db) => db.prepare("DELETE FROM nudges WHERE id = 'p3'").run());
      await tap(page, 'not_now', byNudge.p3);
      await expect.poll(async () => (await alarms(page)).find((a) => a.id === 4)?.body).toBe('That one no longer applies. Nothing was changed.');
      // At the next load the withdrawn one has no alarm.
      await page.reload();
      await expect.poll(async () => (await alarms(page)).filter((a) => a.extra?.kind === 'nudge').map((a) => a.extra.nudgeId)).toEqual(['p2']);
    });
  });
});

// Phase 13 (server L3): a last call for the planner's own moment, made by the server's own pass. The
// server and the page are pinned to Monday 7 January 2030, 9:15:30 AM UTC, its hours open all day; an
// hour due 11:30 AM and an hour due 12:30 PM, made through the routes. The plan puts the first at
// 9:30 AM and the second after it: alone the first could start at 10:30 AM (the quick latest start),
// but with the second kept where it is it fits only from 9:30 AM. Its planned start is within 45
// minutes, so the server asks the planner and says the last call at once, at level 3.
test.describe('A last call for the planner\'s moment (server from Phase 13)', () => {
  test.use({ timezoneId: 'UTC' });
  const AT = Date.UTC(2030, 0, 7, 9, 15, 30);
  const WEEK = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  const open = Object.fromEntries(WEEK.map((d) => [d, { enabled: true, start: '00:00', end: '24:00' }]));
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });
  /** A pinned server with the two dates. → the first task */
  async function twoDates(request, options = {}) {
    server = await startServer(request, { now: AT, env: { TICK_MS: '300' }, ...options });
    for (const t of await server.api('/tasks')) await server.api(`/tasks/${t.id}`, { method: 'DELETE' });
    await server.api('/settings', { method: 'PUT', data: { workHours: open, personalHours: open } });
    const make = async (title, due) => (await server.api('/tasks', { method: 'POST', data: { title, duration_minutes: 60, category: 'work', deadline_ts: due, deadline_kind: 'hard' } })).task;
    const first = await make('Report', Date.UTC(2030, 0, 7, 11, 30));
    await make('Slides', Date.UTC(2030, 0, 7, 12, 30));
    return first;
  }
  const callsOf = (id) => server.write((db) => db.prepare("SELECT * FROM nudges WHERE kind = 'last_call' AND subject_id = ?").all(id));

  test('a fixed date with no room left rings its last call for the planner\'s moment: the bell list shows it with Start, and Start begins a session and the row goes', async ({ page, request }) => {
    const first = await twoDates(request);
    await expect.poll(() => callsOf(first.id).filter((n) => n.status === 'sent').length, { timeout: 20000 }).toBe(1);
    const [call] = callsOf(first.id);
    expect([call.level, call.estimated, call.expires_at]).toEqual([3, 0, Date.UTC(2030, 0, 7, 9, 30)]);
    await pinPage(page, AT);
    await connectAndSignIn(page, server.url);
    await openAlerts(page);
    const panel = page.locator('.notif-panel');
    const said = panel.locator('.nudge-row', { hasText: 'Report' });
    await expect(said).toHaveCount(1);
    await expect(said.getByRole('button').first()).toHaveText('Start');
    await said.getByRole('button', { name: 'Start' }).click();
    await expect.poll(async () => (await server.api('/today')).session?.task_id ?? null).toBe(first.id);
    await expect(panel.locator('.nudge-row', { hasText: 'Report' }).getByRole('button')).toHaveCount(0);
    expect(callsOf(first.id).map((n) => n.answer)).toEqual(['start']);
  });

  test('the same against the older server: no such call before the quick latest start is near, and the page asks for nothing it lacks', async ({ page, request }) => {
    const oldDir = process.env.E2E_OLD_SERVER_DIR;
    test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no older server to run against');
    // A server from Phase 13 on says this last call too (its nudges.js asks the planner once a task's
    // planned start is SOON_AHEAD_MS away): this pair is for a server from before it, as 12b's 944651f.
    test.skip(fs.readFileSync(path.join(path.resolve(oldDir), 'server/src/nudges.js'), 'utf8').includes('SOON_AHEAD_MS'), 'E2E_OLD_SERVER_DIR is a server from Phase 13 on: it says this last call too');
    const failed = [];
    page.on('response', (r) => { if (r.url().includes('/api/') && r.status() === 404) failed.push(r.url()); });
    const first = await twoDates(request, { serverDir: path.resolve(oldDir) });
    const today = await server.api('/today');
    test.skip(today.can?.nudges !== true, 'E2E_OLD_SERVER_DIR is not a server that says nudges');
    // Several of its passes (a tick every 300 ms); its own last call waits for the quick latest start.
    await page.waitForTimeout(3000);
    expect(callsOf(first.id).filter((n) => n.status === 'sent')).toEqual([]);
    await pinPage(page, AT);
    await connectAndSignIn(page, server.url);
    await expect(page.locator('section.today')).toContainText('Report');
    await expect(line(page).filter({ hasText: 'Report' })).toHaveCount(0);
    expect(failed).toEqual([]);
  });
});

// New app, previous server: a copy of the server at 6b (feat/focus) with its dependencies, named by
// E2E_OLD_SERVER_DIR.
test.describe('Against a server from 6b', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from 6b to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no line, no buttons, no Why, the old list; on the phone the reminders are as before', async ({ page, request }) => {
    await installNativeShell(page);
    server = await fresh(request, { serverDir: path.resolve(oldDir) });
    const today = await server.api('/today');
    test.skip(today.can?.focus !== true || today.can?.nudges === true, 'E2E_OLD_SERVER_DIR is not a server from 6b');
    expect(today.can.nudges).toBeUndefined();
    expect((await server.fetch('/nudges')).status()).toBe(404);
    await server.api('/tasks', { method: 'POST', data: { title: 'Plain old task', duration_minutes: 60, category: category() } });
    const start = serverNow() + 2 * H;
    await server.api('/events', { method: 'POST', data: { title: 'Dentist', start_ts: start, end_ts: start + H } });
    await signIn(page, server);
    await expect(page.locator('section.today')).toContainText('Plain old task');
    await expect(line(page)).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Why?' })).toHaveCount(0);
    await openAlerts(page);
    const panel = page.locator('.notif-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByRole('button', { name: 'Quiet until tonight' })).toHaveCount(0);
    await expect(panel.locator('.nudge-row')).toHaveCount(0);
    await panel.getByRole('button', { name: 'Close dialog' }).click();
    // The phone: the page's own reminders, as before, and none of the nudges' kind.
    await expect.poll(async () => (await alarms(page)).filter((a) => a.title === 'Dentist').map((a) => a.at)).toEqual([start - 5 * MIN]);
    expect((await alarms(page)).filter((a) => a.extra?.kind === 'nudge')).toEqual([]);
    await openSettings(page);
    await expect(page.getByLabel('Minutes before')).toBeVisible();
    await page.getByText('What Flow does by itself').click();
    await expect(page.getByText('Speaks up when something needs you')).toHaveCount(0);
  });
});
