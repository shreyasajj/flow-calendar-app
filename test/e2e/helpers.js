import { expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { E2E } from '../../playwright.config.js';

export { E2E };

let session = null;

/**
 * A session token for checking the server directly, signed in once per run. Works against servers
 * from before and after session tokens: older ones return the password as the token.
 */
export async function sessionToken(request) {
  if (!session) {
    const res = await request.post(`${E2E.serverUrl}/api/auth/login`, { data: { password: E2E.password } });
    expect(res.ok(), `POST /auth/login → ${res.status()}`).toBeTruthy();
    session = (await res.json()).token;
  }
  return session;
}

/** Real API call straight to the server (to verify what the UI did). */
export async function api(request, p, { method = 'GET', data } = {}) {
  const res = await request.fetch(`${E2E.serverUrl}/api${p}`, {
    method,
    headers: { 'x-auth-token': await sessionToken(request) },
    data,
  });
  expect(res.ok(), `${method} ${p} → ${res.status()}`).toBeTruthy();
  return res.json();
}

/** Open Settings, from the sidebar on a desktop or the bottom navigation on a phone. */
export async function openSettings(page) {
  const isPhone = (page.viewportSize()?.width ?? 1000) < 700;
  await (isPhone ? page.locator('.bottom-nav').getByText('Setup') : page.locator('.sidebar').getByText('Settings')).click();
}

/** Go through the real connect + sign-in flow (to the suite's server, or the one at `serverUrl`). */
export async function connectAndSignIn(page, serverUrl = E2E.serverUrl) {
  await page.goto('/');
  await page.getByLabel('Server address').fill(serverUrl);
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByText('This instance is password protected.')).toBeVisible();
  await page.getByPlaceholder('Password').fill(E2E.password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.locator('.app')).toBeVisible();
}

const isPhone = (page) => (page.viewportSize()?.width ?? 1000) < 700;

/** Open the task list, from the sidebar on a desktop or the bottom navigation on a phone. */
export async function openTasks(page) {
  await (isPhone(page) ? page.locator('.bottom-nav').getByText('Tasks') : page.locator('.sidebar').getByText('Tasks')).click();
}

/** Open Today, from the sidebar on a desktop or the bottom navigation on a phone (a server from P5 on). */
export async function openToday(page) {
  await (isPhone(page) ? page.locator('.bottom-nav').getByText('Today') : page.locator('.sidebar').getByText('☀ Today')).click();
  await expect(page.locator('section.today')).toBeVisible();
}

/** Open the Projects tab of Tasks (a server from 8a on, `can.projects`), the same way on a desktop and a phone. */
export async function openProjects(page) {
  await openTasks(page);
  await page.getByRole('tab', { name: 'Projects' }).click();
  await expect(page.locator('.projects-view')).toBeVisible();
}

/** The row of the task titled exactly `title` in the task list (another row may name it in a hint). */
export const taskRow = (page, title) => page.locator('.task-row', { has: page.locator('.task-title', { hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) }) });

/** The form of the task titled `title`, opened from the task list (its row). */
export async function openTaskForm(page, title) {
  await openTasks(page);
  await taskRow(page, title).click();
  const form = page.locator('.modal', { has: page.getByRole('heading', { name: 'Edit task' }) });
  await expect(form).toBeVisible();
  return form;
}

/** An Etc/GMT zone in which the hour now is 12 (offsets run from -12 to +14 hours). */
export function zoneAtNoon(now = Date.now()) {
  let offset = 12 - new Date(now).getUTCHours();
  if (offset < -12) offset += 24;
  if (offset > 14) offset -= 24;
  return offset === 0 ? 'UTC' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
}

/**
 * Open the calendar, from the sidebar on a desktop or the bottom navigation on a phone. A server from
 * P5 on opens on Today; an older one on the calendar.
 */
export async function openCalendar(page) {
  await (isPhone(page) ? page.locator('.bottom-nav').getByText('Plan') : page.locator('.sidebar').getByText('Calendar')).click();
  await expect(page.locator('.calendar')).toBeVisible();
}

/** The planned block of the task titled `title` on the calendar, paging forward until it shows. */
export async function findBlock(page, title) {
  if (await page.locator('section.today').count()) await openCalendar(page);
  const block = page.locator('.cal-item.block', { has: page.locator('.item-title', { hasText: title }) }).first();
  for (let page_ = 0; page_ < 21 && !(await block.count()); page_ += 1) {
    await page.getByRole('button', { name: 'Later', exact: true }).click();
  }
  await expect(block).toBeVisible();
  return block;
}

// Each worker of a parallel run has ports of its own: two workers counting from the same port would
// find each other's server answering, and share it.
let nextPort = 3990 + 200 * Number(process.env.TEST_PARALLEL_INDEX ?? 0);
// Ports Chrome refuses to open (net::ERR_UNSAFE_PORT) in the range the counter walks: a server there
// answers the suite's own requests, but the page says "Could not connect".
const UNSAFE_PORTS = new Set([4045, 4190, 4369, 5060, 5061]);
function takePort() {
  while (UNSAFE_PORTS.has(nextPort)) nextPort += 1;
  return nextPort++;
}

/**
 * A Flow server of its own for one test, on a fresh database: for what can happen once per server
 * (a day is started once). `serverDir` is a checkout of flow_calendar_server (default: the one the
 * suite runs against). `upgraded`: the database is one from before P4 (schema 6, with settings
 * saved), so this version's migration treats it as an existing one: day shape off, the offer made.
 * `tz`: the zone the server runs and plans in (default UTC); the browser's `timezoneId` should match.
 * `env`: more of the server's environment (e.g. TICK_MS, how often its clock passes).
 * `now`: the instant (ms) the server's clock starts at, running on from there at the real pace: the
 * server is started with its own test preload (server/test/support/pinned-clock.mjs, FLOW_TEST_NOW),
 * so what it plans and says does not depend on when the suite runs. Pin the page with pinPage.
 * `dataDir`: start on this directory (one a server was stopped on with stop({ keep: true })), not a
 * fresh one; an `upgraded` database is only made in a fresh one.
 * Returns { url, dataDir, api(path, { method, data }) → JSON of a success, fetch(path, …) → the
 * response, write(fn) → fn(db) on the server's own database, opened beside it and closed after,
 * stop({ keep }) }; call stop() when done (with `keep`, the directory is left for the next start).
 */
export async function startServer(request, { serverDir = E2E.serverDir, upgraded = false, tz = 'UTC', env = {}, now, dataDir: kept } = {}) {
  const dataDir = kept ?? fs.mkdtempSync(path.join(os.tmpdir(), 'flow-e2e-own-'));
  const { default: Database } = await import(pathToFileURL(createRequire(path.join(serverDir, 'server/package.json')).resolve('better-sqlite3')).href);
  if (upgraded && !kept) {
    const { migrate } = await import(pathToFileURL(path.join(serverDir, 'server/src/migrate.js')).href);
    const { MIGRATIONS } = await import(pathToFileURL(path.join(serverDir, 'server/src/migrations/index.js')).href);
    const db = new Database(path.join(dataDir, 'flow.db'));
    migrate(db, MIGRATIONS.slice(0, 6));
    db.prepare("INSERT INTO settings (key, value) VALUES ('app', ?)").run(JSON.stringify({ timeZone: 'UTC' }));
    db.prepare("INSERT INTO settings (key, value) VALUES ('seeded', '1')").run(); // no sample tasks, as on a real one
    db.close();
  }
  const port = takePort();
  const url = `http://127.0.0.1:${port}`;
  // A pinned clock: the server's own preload, given before the entry point (no change to its src).
  const pinned = now === undefined ? [] : [`--import=${pathToFileURL(path.join(serverDir, 'server/test/support/pinned-clock.mjs')).href}`];
  const child = spawn(process.execPath, [...pinned, path.join(serverDir, 'server/src/index.js')], {
    env: {
      ...process.env, DATA_DIR: dataDir, HOST: '127.0.0.1', PORT: String(port), APP_PASSWORD: E2E.password,
      CORS_ORIGINS: E2E.appOrigin, TZ: tz, RATE_LIMIT_PER_MINUTE: '10000', ...(now === undefined ? {} : { FLOW_TEST_NOW: String(now) }), ...env,
    },
    stdio: 'ignore',
  });
  const exited = new Promise((resolve) => child.on('exit', resolve));
  const stop = async ({ keep = false } = {}) => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    await exited;
    if (!keep) fs.rmSync(dataDir, { recursive: true, force: true });
  };
  try {
    await expect.poll(async () => (await request.get(`${url}/api/health`).catch(() => null))?.ok() ?? false, { timeout: 15000 }).toBe(true);
    // Answered by this server, not by one already on the port (it would have exited, unable to bind).
    expect(child.exitCode, `the server on port ${port} exited`).toBeNull();
  } catch (e) {
    await stop();
    throw e;
  }
  let token = null;
  const fetchApi = async (p, { method = 'GET', data } = {}) => {
    if (!token) token = (await (await request.post(`${url}/api/auth/login`, { data: { password: E2E.password } })).json()).token;
    return request.fetch(`${url}/api${p}`, { method, headers: { 'x-auth-token': token }, data });
  };
  const call = async (p, options = {}) => {
    const res = await fetchApi(p, options);
    expect(res.ok(), `${options.method ?? 'GET'} ${p} → ${res.status()}`).toBeTruthy();
    return res.json();
  };
  const write = (fn) => {
    const db = new Database(path.join(dataDir, 'flow.db'));
    try {
      return fn(db);
    } finally {
      db.close();
    }
  };
  return { url, dataDir, api: call, fetch: fetchApi, write, stop };
}

/**
 * The page's clock at `now` (ms), running on from there, installed before the first navigation: a
 * page pinned to the instant its server was started at (startServer's `now`) shows the same day.
 */
export async function pinPage(page, now) {
  await page.clock.install({ time: now });
}

/** Open the dialog (the sidebar's Voice add on a desktop, the microphone on a phone), unless it is open. */
export async function openDialog(page) {
  if (await page.locator('.voice-modal').count()) return;
  await (isPhone(page) ? page.locator('.bottom-nav .mic-fab') : page.locator('.sidebar').getByRole('button', { name: '🎤 Voice add' })).click();
  await expect(page.locator('.voice-modal')).toBeVisible();
}

/** Type `words` in the dialog and send them (its first button, or Reply once a thread is shown). */
export async function askFlow(page, words) {
  await openDialog(page);
  const dialog = page.locator('.voice-modal');
  await dialog.getByRole('textbox').fill(words);
  await dialog.getByRole('button', { name: /Create with AI|^Reply$/ }).click();
  return dialog;
}

/** Open the Inbox's Remembered tab (a server from 9a on, `can.memory`), the same way on a desktop and a phone. */
export async function openRemembered(page) {
  await openTasks(page);
  await page.locator('.tasks-view').getByRole('button', { name: /^Inbox/ }).click();
  await page.getByRole('tab', { name: 'Remembered' }).click();
  await expect(page.locator('.remembered')).toBeVisible();
  return page.locator('.inbox-panel');
}

/** Open the Home tab of Tasks (a server from Phase 10 on, `can.upkeep`), the same way on a desktop and a phone. */
export async function openHome(page) {
  await openTasks(page);
  await page.getByRole('tab', { name: 'Home' }).click();
  await expect(page.locator('.home')).toBeVisible();
  return page.locator('.home');
}
