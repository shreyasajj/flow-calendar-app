// When Flow is closed (server 7b) end to end: the built PWA against a real Flow server and the server
// repository's own fake Home Assistant (server/test/support/fakes.js `fakeHomeAssistant`, which
// behaves as Flow assumes Home Assistant does and so proves Flow, never Home Assistant). Set up from
// empty to working: the address, a token, the phone found, a test whose button comes back through a
// notify token as Home Assistant's automation would relay it; a refused token; an address that does
// not answer; a nudge delivered once and cleared when answered in the page; the phone holding no
// alarm while the channel is on, and getting them back when it is switched off; the day in brief on
// Today. Then the same build against a server from 7a (E2E_OLD_SERVER_DIR): no fold, no brief, and
// the rest as before.
//
// The server and the browser start at a pinned Monday 12:15 PM UTC (below), so no night holds what
// the tick says, whatever the hour of the run. Desktop only: nothing here differs on a phone's
// screen, and the phone's alarms are the native stand-in's.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { E2E, connectAndSignIn, openSettings, pinPage, pinnable, startServer } from './helpers.js';
import { installNativeShell, alarms } from './native-shell.js';

// Server and page start at a pinned Monday 12:15 PM UTC (Phase 14, AA4), the hour this file chose a
// zone for, whatever the hour of the run. The server's clock runs on from there at the real pace, and
// serverNow() is that clock read here: the pin plus the time passed since the server was asked to
// start, so ahead of the server's by its start-up time.
const ZONE = 'UTC';
const NOON = Date.UTC(2030, 0, 7, 12, 15);
let origin = performance.now();
const serverNow = () => NOON + Math.round(performance.now() - origin);
test.use({ timezoneId: ZONE, locale: 'en-US' });
test.skip(({ isMobile }) => isMobile, 'desktop only');

const MIN = 60 * 1000;
const H = 60 * MIN;
const HA_TOKEN = 'test-token';
/** The server repository's fake Home Assistant, from the checkout the suite runs against. */
const fakeHomeAssistant = async (options) => (await import(pathToFileURL(path.join(E2E.serverDir, 'server/test/support/fakes.js')).href)).fakeHomeAssistant(options);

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
const fold = (page) => page.locator('section', { has: page.getByRole('heading', { name: 'When Flow is closed' }) });
const line = (page) => page.getByRole('region', { name: 'Flow says' });
const toast = (page) => page.locator('.toast');

/** The channel set up through the routes the fold uses, switched on once a test was accepted. */
async function connected(server, ha) {
  await server.api('/nudges/channel-token', { method: 'PUT', data: { token: HA_TOKEN } });
  await server.api('/settings', { method: 'PUT', data: { notify: { homeAssistant: { url: ha.url, service: 'mobile_app_pixel_9' } } } });
  expect(await server.api('/nudges/test', { method: 'POST', data: {} })).toEqual({ ok: true });
  await server.api('/settings', { method: 'PUT', data: { notify: { homeAssistant: { enabled: true } } } });
}

test.describe('When Flow is closed, against a server from 7b', () => {
  let server;
  let ha;
  test.afterEach(async () => {
    await server?.stop();
    await ha?.stop();
    server = null;
    ha = null;
  });

  test('from empty to working: the address and a token, the phone found, a test whose button comes back, then the switch', async ({ page, request }) => {
    server = await fresh(request);
    ha = await fakeHomeAssistant({ token: HA_TOKEN });
    await signIn(page, server);
    await openSettings(page);
    const f = fold(page);
    await expect(f.getByRole('status').first()).toHaveText('Home Assistant: Not set up.');
    await expect(f.getByLabel("Send Flow's reminders through Home Assistant")).toBeDisabled();
    await f.getByLabel("Home Assistant's address").fill(ha.url);
    await f.getByLabel(/^Token/).fill(HA_TOKEN);
    await f.getByRole('button', { name: 'Find my phone' }).click();
    await expect(f.getByLabel('Your phone')).toHaveValue('mobile_app_pixel_9');
    await expect(f.getByLabel(/^Token/)).toHaveValue('');
    await expect(f.getByText('Token (set)')).toBeVisible();
    // The token is never read back: not in the page, not in what the fold reads.
    expect(JSON.stringify(await server.api('/nudges/channel'))).not.toContain(HA_TOKEN);
    await f.getByRole('button', { name: 'Send a test' }).click();
    await expect(f.getByText('Sent. Check your phone.')).toBeVisible();
    expect(ha.shown.get('flow-test').data.actions).toEqual([{ action: 'FLOW_TEST_OK', title: 'It arrived' }]);
    // Until the button came back: the YAML with this server's address, and a token that can only press buttons.
    await expect(f.getByLabel('The YAML for Home Assistant')).toContainText(`url: "${server.url}/api/nudges/answer"`);
    await f.getByRole('button', { name: 'Make a token for the buttons' }).click();
    const shown = f.locator('pre.secret-line', { hasText: 'Bearer' });
    await expect(shown).toBeVisible();
    const secret = (await shown.textContent()).match(/Bearer (\S+)"/)[1];
    await f.getByRole('button', { name: 'Done' }).click();
    // It arrived, pressed on the phone and relayed by Home Assistant's automation with that token.
    const pressed = await request.post(`${server.url}/api/nudges/answer`, { headers: { Authorization: `Bearer ${secret}` }, data: { action: 'FLOW_TEST_OK' } });
    expect(await pressed.json()).toEqual({ ok: true, already: false, said: 'Flow heard that.' });
    await expect(f.getByText('The buttons work.')).toBeVisible({ timeout: 15000 });
    await f.getByLabel("Send Flow's reminders through Home Assistant").click();
    await expect(f.getByRole('status').first()).toHaveText("Home Assistant: Home Assistant accepts Flow's messages.");
    const channel = await server.api('/nudges/channel');
    expect([channel.home_assistant.enabled, channel.home_assistant.state, channel.home_assistant.relay_ok_at > 0]).toEqual([true, 'ok', true]);
    expect((await server.api('/nudges/pending')).alarms).toBe(false);
  });

  test('a refused token and an address that does not answer are said in words', async ({ page, request }) => {
    server = await fresh(request);
    ha = await fakeHomeAssistant({ token: HA_TOKEN });
    await signIn(page, server);
    await openSettings(page);
    const f = fold(page);
    await f.getByLabel("Home Assistant's address").fill(ha.url);
    await f.getByLabel(/^Token/).fill('wrong-test-token');
    await f.getByRole('button', { name: 'Find my phone' }).click();
    await expect(f.getByText('Home Assistant refused the token.')).toBeVisible();
    await expect(f.getByLabel('Notify service')).toHaveCount(0);
    await f.getByLabel("Home Assistant's address").fill('http://127.0.0.1:9');
    await f.getByRole('button', { name: 'Find my phone' }).click();
    // A token given for one address is never sent to another (review H1): it is asked for again.
    await expect(f.getByText('Paste the token again for the new address.')).toBeVisible();
    await f.getByLabel(/^Token/).fill('test-token');
    await f.getByRole('button', { name: 'Find my phone' }).click();
    await expect(f.getByText('Flow could not reach that address.')).toBeVisible();
    // Only when the list cannot be read is the service typed in; then the test says the same.
    await f.getByLabel('Notify service').fill('mobile_app_pixel_9');
    await f.getByRole('button', { name: 'Save', exact: true }).click();
    await f.getByRole('button', { name: 'Send a test' }).click();
    await expect(f.locator('.inline-row .hint', { hasText: 'Flow could not reach that address.' })).toBeVisible();
    await expect(f.getByLabel("Send Flow's reminders through Home Assistant")).toBeDisabled();
  });

  test('a nudge is delivered once, and cleared on Home Assistant when it is answered in the page', async ({ page, request }) => {
    server = await fresh(request);
    ha = await fakeHomeAssistant({ token: HA_TOKEN });
    await server.api('/profile', { method: 'PUT', data: { values: { 'nudge.lead_minutes': 10 } } });
    await connected(server, ha);
    const start = serverNow() + 6 * MIN;
    const { event } = await server.api('/events', { method: 'POST', data: { title: 'Standup', start_ts: start, end_ts: start + 15 * MIN } });
    const sent = (tag) => ha.notifications.filter((n) => n.data?.tag === tag);
    let tag;
    await expect.poll(() => {
      tag = [...ha.shown.keys()].find((t) => t !== 'flow-test');
      return tag ?? null;
    }, { timeout: 20000 }).not.toBeNull();
    expect(ha.shown.get(tag).message).toContain('Standup');
    await signIn(page, server);
    await expect(line(page)).toContainText('‘Standup’');
    await line(page).getByRole('button', { name: 'OK' }).click();
    await expect(toast(page)).toHaveText('OK.');
    await expect.poll(() => ha.shown.has(tag), { timeout: 15000 }).toBe(false);
    await page.waitForTimeout(1500); // a few ticks: nothing is sent again
    expect([sent(tag).length, ha.clears.filter((t) => t === tag).length]).toEqual([1, 1]);
    const answered = (await server.api('/nudges')).nudges.find((n) => n.subject?.id === event.id);
    expect([answered.answer, answered.answered_via]).toEqual(['ack', 'page']);
  });

  test('on the phone: no alarm while the channel is on, and it says so; switched off in the fold, the alarms come back', async ({ page, request }) => {
    server = await fresh(request, { tick: String(24 * H) });
    ha = await fakeHomeAssistant({ token: HA_TOKEN });
    await expect.poll(() => server.write((db) => db.prepare("SELECT value FROM kv WHERE key = 'nudges_armed_at'").get()?.value ?? null), { timeout: 15000 }).not.toBeNull();
    server.write((db) => db.prepare('DELETE FROM nudges').run());
    const { task } = await server.api('/tasks', { method: 'POST', data: { title: 'Write the report', duration_minutes: 60, deadline_ts: serverNow() + 30 * H, deadline_kind: 'hard' } });
    const due = serverNow() + 30 * MIN;
    server.write((db) => db.prepare(`INSERT INTO nudges (id, key, kind, subject_type, subject_id, level, due_at, expires_at, title, body, detail, reason, status, quiet, created_at, updated_at)
      VALUES ('p1', 'e2e:p1', 'last_call', 'task', ?, 3, ?, ?, 'The last moment to start', 'b', 'd', ?, 'pending', 0, 1, 1)`)
      .run(task.id, due, due + 15 * H, JSON.stringify([{ term: 'latest_start', at: due + 15 * MIN }, { term: 'deadline', deadline_ts: serverNow() + 30 * H, deadline_kind: 'hard' }])));
    await connected(server, ha);
    await installNativeShell(page);
    await signIn(page, server);
    // The page read alarms: false: it sets none and tells the server it holds none.
    await expect.poll(async () => (await server.api('/nudges/channel')).phones.reporting, { timeout: 15000 }).toBe(1);
    expect((await alarms(page)).filter((a) => a.extra?.kind === 'nudge')).toEqual([]);
    expect((await server.api('/nudges/channel')).phones.armed).toBe(0);
    await openSettings(page);
    await expect(page.getByText("Home Assistant delivers Flow's reminders on this phone.")).toBeVisible();
    await fold(page).getByLabel("Send Flow's reminders through Home Assistant").click();
    await expect(fold(page).getByRole('status').first()).toHaveText('Home Assistant: Off.');
    expect((await server.api('/nudges/pending')).alarms).toBe(true);
    await page.reload();
    await expect.poll(async () => (await alarms(page)).filter((a) => a.extra?.kind === 'nudge').map((a) => a.extra.nudgeId), { timeout: 15000 }).toEqual(['p1']);
    await expect.poll(async () => (await server.api('/nudges/channel')).phones.armed, { timeout: 15000 }).toBe(1);
  });

  test('the day in brief on Today: the server\'s words, read when asked', async ({ page, request }) => {
    server = await fresh(request);
    const start = serverNow() + 3 * H;
    await server.api('/events', { method: 'POST', data: { title: 'Dentist', start_ts: start, end_ts: start + H } });
    await signIn(page, server);
    const link = page.locator('section.today').getByRole('button', { name: /^(Today in brief|The day in review)$/ });
    await expect(link).toBeVisible();
    const kind = (await link.textContent()) === 'Today in brief' ? 'morning' : 'evening';
    await link.click();
    const { spoken } = await server.api(`/briefing?kind=${kind}`);
    await expect(page.locator('section.today .today-brief').getByRole('status')).toHaveText(spoken);
    await link.click();
    await expect(page.locator('section.today .today-brief').getByRole('status')).toHaveCount(0);
  });
});

// New app, previous server: a copy of the server at 7a (feat/nudges) with its dependencies, named by
// E2E_OLD_SERVER_DIR.
test.describe('Against a server from 7a', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from 7a to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no fold and no brief; Today, Settings and the list of what waits as before', async ({ page, request }) => {
    await installNativeShell(page);
    server = await fresh(request, { serverDir: path.resolve(oldDir) });
    const today = await server.api('/today');
    test.skip(today.can?.nudges !== true || (await server.fetch('/nudges/channel')).status() !== 404, 'E2E_OLD_SERVER_DIR is not a server from 7a');
    expect(today.can.brief).toBeUndefined();
    await server.api('/tasks', { method: 'POST', data: { title: 'Plain old task', duration_minutes: 60 } });
    await signIn(page, server);
    await expect(page.locator('section.today')).toContainText('Plain old task');
    await expect(page.getByRole('button', { name: /^(Today in brief|The day in review)$/ })).toHaveCount(0);
    await openSettings(page);
    await expect(page.getByRole('heading', { name: 'Home Assistant and other voice devices' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'When Flow is closed' })).toHaveCount(0);
    await expect(page.getByText("Home Assistant delivers Flow's reminders on this phone.")).toHaveCount(0);
    expect((await server.fetch('/nudges/pending')).status()).toBe(200);
  });
});
