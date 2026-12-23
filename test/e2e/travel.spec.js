// The way there, remembered for a place (server Phase 12a), end to end: the built PWA against a real
// server on a fresh database of its own per test, with no model listening and no calendar feed. An
// imported event is written into the server's database as a sync leaves it (its calendar's location
// text, nothing typed); the harness has no feed. Every server starts at a pinned instant (helpers.js
// startServer `now`, the server's own test preload) and the page is pinned to it (pinPage): Monday
// 7 January 2030, 8 AM UTC, before work hours, so nothing here reads this process's clock. Places and
// addresses are made up. The last case runs the same build against a server from Phase 11
// (E2E_OLD_SERVER_DIR): none of it shows and /api/places is never asked for.
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { connectAndSignIn, openCalendar, openSettings, openToday, pinPage, startServer } from './helpers.js';

test.use({ timezoneId: 'UTC', locale: 'en-US' });
const MIN = 60 * 1000;
const H = 60 * MIN;
const DAY = 24 * H;
/** Monday 7 January 2030, 8 AM UTC: every server here starts then. */
const AT = Date.UTC(2030, 0, 7, 8);
const DENTAL = 'Greenway Dental, 4 Mill Lane, Anytown';
const PHYSIO = 'Riverside Physio, 12 Quay Street, Anytown';
const HARBOUR = 'Harbour Offices, Room 2';
/** Today at 11 AM and tomorrow at 3 PM. */
const TODAY_11 = AT + 3 * H;
const TOMORROW_3 = AT + DAY + 7 * H;

/** A fresh server at the pinned instant, its day started when day shape asks for it, with none of the sample tasks or projects. */
async function fresh(request, options = {}) {
  const server = await startServer(request, { tz: 'UTC', now: AT, ...options });
  for (const t of await server.api('/tasks')) await server.api(`/tasks/${t.id}`, { method: 'DELETE' });
  for (const p of await server.api('/projects')) await server.api(`/projects/${p.id}`, { method: 'DELETE' });
  if ((await server.api('/day')).shape.on) await server.api('/day/start', { method: 'POST', data: { source: 'button' } });
  return server;
}

let n = 0;
/** An imported event, as a sync leaves it: the calendar's title, times and location, nothing typed. → its id */
function imported(server, title, start, location) {
  const id = `imp${++n}`;
  server.write((db) => {
    db.prepare("INSERT OR IGNORE INTO calendar_sources (id, name, type, url, created_at) VALUES ('cal', 'Mine', 'ics', 'http://127.0.0.1:9/feed.ics', 1)").run();
    db.prepare(`INSERT INTO events (id, title, start_ts, end_ts, color, created_at, source_id, external_uid, location)
      VALUES (?, ?, ?, ?, '#636e72', 1, 'cal', ?, ?)`).run(id, title, start, start + H, `${id}@e2e`, location);
  });
  return id;
}
/** The event as GET /events lists it. */
const eventOf = async (server, id) => (await server.api('/events')).find((e) => e.id === id);
/** The ways remembered: [label, before, after]. */
const waysOf = async (server) => (await server.api('/places')).places.map((p) => [p.label, p.before_minutes, p.after_minutes]);
/** The planned blocks that overlap any of `spans` ([start, end]). */
const blocksIn = async (server, spans) => (await server.api('/schedule')).blocks.filter((b) => spans.some(([s, e]) => b.start_ts < e && b.end_ts > s));
/** A place taught through the API: the owner gives `id` its travel. */
const teach = (server, id, before, after) => server.api(`/events/${id}`, { method: 'PATCH', data: { travel_before_minutes: before, travel_after_minutes: after } });

/** The page pinned to the server's now, then connected and signed in; Today is shown. */
async function openAt(page, server) {
  await pinPage(page, (await server.api('/today')).now);
  await connectAndSignIn(page, server.url);
  await expect(page.locator('section.today')).toBeVisible();
}
const commitment = (page) => page.locator('section.today .today-commitment');
/** The form of today's event titled `title`, opened from the calendar (an imported event's is titled by it, Flow's own "Edit event"). */
async function openEventForm(page, title) {
  await openCalendar(page);
  await page.locator('.cal-item.event', { hasText: title }).first().click();
  const form = page.locator('.modal');
  await expect(form).toBeVisible();
  return form;
}
/** Every request the page made to the server: "METHOD /path" and its body, in order. */
function requestsOf(page, server) {
  const seen = [];
  page.on('request', (r) => {
    if (r.url().startsWith(`${server.url}/api/`)) seen.push({ at: `${r.method()} ${new URL(r.url()).pathname.replace(/^\/api/, '')}`, body: r.postDataJSON() });
  });
  return seen;
}

test.describe('The way there, remembered (a server from 12a on)', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  // What this proves is the page and the teaching: the two appointments are placed in the database as a
  // sync leaves them, not brought by a calendar feed (a feed and a sync are the server's sources.test.js
  // and plan-travel.test.js).
  test('S-04, the page and the teaching (imported events placed in the database): give an appointment at a place 40 and 30 once, and the next one there has them with nothing typed; nothing is planned inside; the calendar draws the way', async ({ page, request }) => {
    server = await fresh(request);
    await server.api('/tasks', { method: 'POST', data: { title: 'Write the report', duration_minutes: 600, category: 'work', deadline_ts: AT + 3 * DAY, deadline_kind: 'soft' } });
    const first = imported(server, 'Dentist', TODAY_11, DENTAL);
    const next = imported(server, 'Dentist', TOMORROW_3, 'greenway dental, 4 mill lane, anytown');
    await openAt(page, server);
    await commitment(page).getByRole('button', { name: 'Add the way there' }).click();
    const form = page.locator('.modal', { has: page.getByRole('heading', { name: 'Dentist' }) });
    await expect(form.getByText(DENTAL, { exact: true })).toBeVisible();
    await form.getByLabel('Travel before (minutes)').fill('40');
    await form.getByLabel('Travel after (minutes)').fill('30');
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form.getByText(`Flow will allow 40 minutes to get to ‘${DENTAL}’ from now on. One other event now has it.`)).toBeVisible();
    await form.getByRole('button', { name: 'Done' }).click();
    await expect(form).toHaveCount(0);
    // The next one there goes by the place, with nothing typed on it.
    const later = await eventOf(server, next);
    expect([later.travel_before_minutes, later.travel_after_minutes, later.travel_set]).toEqual([0, 0, 0]);
    expect(later.way).toEqual({ before_minutes: 40, after_minutes: 30, from: 'place', label: DENTAL, known: true });
    expect((await eventOf(server, first)).way.from).toBe('own');
    // Nothing is planned inside either way.
    const ways = [[TODAY_11 - 40 * MIN, TODAY_11], [TODAY_11 + H, TODAY_11 + H + 30 * MIN], [TOMORROW_3 - 40 * MIN, TOMORROW_3], [TOMORROW_3 + H, TOMORROW_3 + H + 30 * MIN]];
    expect((await server.api('/schedule')).blocks.length).toBeGreaterThan(0);
    expect(await blocksIn(server, ways)).toEqual([]);
    // The calendar draws the next one with its way, said as last time.
    await openCalendar(page);
    const drawn = page.locator('.cal-item.event[title*="as last time"]');
    for (let i = 0; i < 7 && !(await drawn.count()); i++) await page.getByRole('button', { name: 'Later', exact: true }).click();
    await expect(drawn).toHaveAttribute('title', 'Dentist · +40 min before · +30 min after (as last time)');
  });

  test('Today says leave by, 40 min, as last time; on the phone Navigate is a geo link; on the desktop there is none', async ({ page, request }, testInfo) => {
    server = await fresh(request);
    await teach(server, imported(server, 'Dentist', AT + 2 * DAY + 7 * H, DENTAL), 40, 30);
    imported(server, 'Dentist', TODAY_11, `${DENTAL}.`);
    await openAt(page, server);
    await expect(commitment(page)).toContainText(/Dentist 11:00\sAM · leave by 10:20\sAM \(40 min, as last time\)/);
    await expect(commitment(page).getByRole('button', { name: 'Add the way there' })).toHaveCount(0);
    const navigate = commitment(page).getByRole('link', { name: 'Navigate' });
    if (testInfo.project.name === 'phone') {
      await expect(navigate).toHaveAttribute('href', `geo:0,0?q=${encodeURIComponent(`${DENTAL}.`)}`);
    } else {
      await expect(navigate).toHaveCount(0);
    }
  });

  test('an appointment at a new place (placed in the database) shows Add the way there; answered with None needed, it is not shown for the next one there', async ({ page, request }) => {
    server = await fresh(request);
    const first = imported(server, 'Physio', TODAY_11, PHYSIO);
    imported(server, 'Physio', TOMORROW_3, PHYSIO);
    await openAt(page, server);
    await commitment(page).getByRole('button', { name: 'Add the way there' }).click();
    const form = page.locator('.modal', { has: page.getByRole('heading', { name: 'Physio' }) });
    await form.getByRole('button', { name: 'None needed' }).click();
    await form.getByRole('button', { name: 'Save' }).click();
    await form.getByRole('button', { name: 'Done' }).click();
    expect(await waysOf(server)).toEqual([[PHYSIO, 0, 0]]);
    // The first one gone, the next one there is the next commitment: no link.
    server.write((db) => db.prepare('DELETE FROM events WHERE id = ?').run(first));
    await page.reload();
    await openToday(page);
    await expect(commitment(page)).toContainText(/Physio Tue 3:00\sPM/);
    await expect(commitment(page).getByRole('button', { name: 'Add the way there' })).toHaveCount(0);
  });

  test('a different number on one event stays there; Use for every event changes the place, and Undo puts it back', async ({ page, request }) => {
    server = await fresh(request);
    await teach(server, imported(server, 'Dentist', AT + 2 * DAY + 7 * H, DENTAL), 40, 30);
    const today = imported(server, 'Dentist', TODAY_11, DENTAL);
    await openAt(page, server);
    const form = await openEventForm(page, 'Dentist');
    await expect(form.getByText(`As last time for ‘${DENTAL}’. Type a number to use another for this event.`)).toBeVisible();
    await expect(form.getByLabel('Travel before (minutes)')).toHaveAttribute('placeholder', '40');
    await form.getByLabel('Travel before (minutes)').fill('45');
    await form.getByRole('button', { name: 'Save' }).click();
    // The event keeps its own; the place is untouched until asked.
    await expect(form.getByRole('button', { name: `Use 45 minutes for every event at ‘${DENTAL}’` })).toBeVisible();
    expect(await waysOf(server)).toEqual([[DENTAL, 40, 30]]);
    const own = await eventOf(server, today);
    expect([own.travel_before_minutes, own.travel_after_minutes, own.travel_set]).toEqual([45, 30, 1]);
    await form.getByRole('button', { name: `Use 45 minutes for every event at ‘${DENTAL}’` }).click();
    await expect.poll(() => waysOf(server)).toEqual([[DENTAL, 45, 30]]);
    const undo = page.locator('.undo-bar');
    await expect(undo).toContainText('A remembered way there changed');
    await undo.getByRole('button', { name: 'Undo' }).click();
    await expect(undo).toContainText('Taken back');
    expect(await waysOf(server)).toEqual([[DENTAL, 40, 30]]);
  });

  test('Clear in Settings takes the way off both events; the switch off removes the location from the event\'s form', async ({ page, request }) => {
    server = await fresh(request);
    await teach(server, imported(server, 'Dentist', AT + 3 * DAY + 7 * H, DENTAL), 40, 30);
    const both = [imported(server, 'Dentist', TODAY_11, DENTAL), imported(server, 'Dentist', TOMORROW_3, DENTAL)];
    for (const id of both) expect((await eventOf(server, id)).way.from).toBe('place');
    await openAt(page, server);
    await openSettings(page);
    const section = page.locator('section', { has: page.getByRole('heading', { name: 'Ways there' }) });
    await expect(section.getByText(DENTAL, { exact: true })).toBeVisible();
    await section.getByRole('button', { name: 'Clear', exact: true }).click();
    await expect(section.getByText(/None so far/)).toBeVisible();
    for (const id of both) expect((await eventOf(server, id)).way).toEqual({ before_minutes: 0, after_minutes: 0, from: null, label: null, known: false });
    // The switch off asks once, then clears where every event is.
    page.once('dialog', (dialog) => dialog.accept());
    // The box follows the server: it is unticked once the clear is done and the list read again.
    await section.getByLabel('Keep where my events are').click();
    await expect(section.getByLabel('Keep where my events are')).not.toBeChecked();
    expect((await server.api('/events')).map((e) => e.location)).toEqual([null, null, null]);
    expect((await server.api('/status')).places).toEqual({ enabled: false, known: 0 });
    const form = await openEventForm(page, 'Dentist');
    await expect(form.locator('.event-where')).toHaveCount(0);
    await expect(form.getByText(DENTAL)).toHaveCount(0);
  });

  test('an event made in Flow with Where and travel teaches the place; Undo takes both back', async ({ page, request }) => {
    server = await fresh(request);
    await openAt(page, server);
    await openCalendar(page);
    // A click on the first day shown at 6:45 PM opens a new event there.
    await page.locator('.cal-col').first().evaluate((col) => {
      const top = col.getBoundingClientRect().top;
      col.dispatchEvent(new MouseEvent('click', { bubbles: true, clientY: top + 18.75 * 48 }));
    });
    const form = page.locator('.modal', { has: page.getByRole('heading', { name: 'New event' }) });
    await form.getByPlaceholder(/Event name/).fill('Quarterly review');
    await form.getByText('More', { exact: true }).click();
    await form.getByLabel('Where').fill(HARBOUR);
    await form.getByLabel('Travel before (minutes)').fill('25');
    await form.getByRole('button', { name: 'Add event' }).click();
    // The form gives way to what the save said, under the event's own title.
    const said = page.locator('.modal', { has: page.getByRole('heading', { name: 'Quarterly review' }) });
    await expect(said.getByText(`Flow will allow 25 minutes to get to ‘${HARBOUR}’ from now on.`)).toBeVisible();
    await said.getByRole('button', { name: 'Done' }).click();
    const made = (await server.api('/events')).find((e) => e.title === 'Quarterly review');
    expect([made.location, made.travel_before_minutes, made.travel_set]).toEqual([HARBOUR, 25, 1]);
    expect(await waysOf(server)).toEqual([[HARBOUR, 25, 0]]);
    const undo = page.locator('.undo-bar');
    await expect(undo).toContainText('‘Quarterly review’ added');
    await undo.getByRole('button', { name: 'Undo' }).click();
    await expect(undo).toContainText('Taken back');
    expect((await server.api('/events')).filter((e) => e.title === 'Quarterly review')).toEqual([]);
    expect(await waysOf(server)).toEqual([]);
  });
});

// New page, previous server: a copy of the server at Phase 11 (8abd3f5) with its dependencies, named by
// E2E_OLD_SERVER_DIR.
test.describe('Against a server from Phase 11', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from Phase 11 to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no Where, no "as last time", no Navigate, no Ways there, and no request to /api/places', async ({ page, request }) => {
    server = await fresh(request, { serverDir: path.resolve(oldDir) });
    const today = await server.api('/today');
    test.skip(today.can?.learning !== true || today.can?.places !== undefined, 'E2E_OLD_SERVER_DIR is not a server from Phase 11');
    expect((await server.fetch('/places')).status()).toBe(404);
    await server.api('/events', { method: 'POST', data: { title: 'Dentist', start_ts: TODAY_11, end_ts: TODAY_11 + H, travel_before_minutes: 40, travel_after_minutes: 30 } });
    await openAt(page, server);
    const asked = requestsOf(page, server);
    await expect(commitment(page)).toContainText(/Dentist 11:00\sAM · leave by 10:20\sAM$/);
    await expect(commitment(page).getByRole('button', { name: 'Add the way there' })).toHaveCount(0);
    await expect(commitment(page).getByRole('link', { name: 'Navigate' })).toHaveCount(0);
    // The event's form: the two fields as before, no Where, and saved untouched it sends what it sent.
    const form = await openEventForm(page, 'Dentist');
    await expect(form.getByLabel('Travel before (minutes)')).toHaveValue('40');
    await expect(form.getByLabel('Where')).toHaveCount(0);
    await expect(form.getByText('None needed')).toHaveCount(0);
    await form.getByRole('button', { name: 'Save' }).click();
    await expect(form).toHaveCount(0);
    const saved = asked.find((r) => r.at.startsWith('PATCH /events/'));
    expect(saved.body).toMatchObject({ travel_before_minutes: 40, travel_after_minutes: 30 });
    expect(Object.keys(saved.body)).not.toContain('travel_set');
    expect(Object.keys(saved.body)).not.toContain('location');
    await openSettings(page);
    await expect(page.getByRole('heading', { name: 'Work hours', exact: false }).first()).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ways there' })).toHaveCount(0);
    expect(asked.filter((r) => r.at.includes('/places'))).toEqual([]);
  });
});
