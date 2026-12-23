// One way in, "that", a question asked, and what Flow remembers (server 9a) end to end: the built PWA
// against a real server whose model address answers nothing, as in every run of this suite, so each
// case is also "the model is down". Where a case needs a draft from the model (a task with a new
// project), the page's request to /api/ai/assist is answered by the test inside the browser, and
// says so: no model is called. Each test runs a server of its own on a fresh database. The last pair
// runs the same build against a server from 8b (E2E_OLD_SERVER_DIR): none of it shows.
//
// The server and the browser start at a pinned Monday 9:00 UTC (below).
import { test, expect } from '@playwright/test';
import path from 'node:path';
import { askFlow, connectAndSignIn, openRemembered, openTasks, pinPage, pinnable, startServer } from './helpers.js';

// Server and page start at a pinned Monday 9:00 in this zone, whatever the hour of the run (Phase 14,
// AA4); a server too old to be pinned (before Phase 13) runs on the real clock, and so does its page.
const ZONE = 'UTC';
const AT = Date.UTC(2030, 0, 7, 9, 0);
test.use({ timezoneId: ZONE, locale: 'en-US' });

/** Work hours are open now on a weekday, personal hours on a weekend (the defaults). */
const weekend = () => ['Sat', 'Sun'].includes(new Intl.DateTimeFormat('en-US', { timeZone: ZONE, weekday: 'short' }).format(AT));
const category = () => (weekend() ? 'personal' : 'work');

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
const newTask = async (server, title, over = {}) => (await server.api('/tasks', { method: 'POST', data: { title, duration_minutes: 60, category: category(), ...over } })).task;
const taskOf = async (server, id) => (await server.api('/tasks')).find((t) => t.id === id);

/** Every path of the API the page asked for, in order. */
function requestsOf(page, server) {
  const seen = [];
  page.on('request', (r) => {
    if (r.url().startsWith(`${server.url}/api/`)) seen.push(`${r.method()} ${new URL(r.url()).pathname.replace(/^\/api/, '')}`);
  });
  return seen;
}

/** The model's draft of a task under a new project, answered inside the browser in place of a model. */
const draftWithProject = (page, server, project) => page.route(`${server.url}/api/ai/assist`, (route) => route.fulfill({
  status: 200, contentType: 'application/json',
  body: JSON.stringify({ type: 'task', draft: { title: 'Sprint review', priority: 'medium', duration_minutes: 60, new_project: project }, spoken: '' }),
}));

/** Three active projects: the default limit, so a fourth would pass it. */
const atTheLimit = async (server) => {
  for (const name of ['Launch', 'Garden', 'Taxes']) await server.api('/projects', { method: 'POST', data: { name } });
};

test.describe('The dialog by rule, "that", a question, and Remembered, against a server from 9a on', () => {
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('"what should I do now" typed in the dialog is answered at once, and "move that to tomorrow" moves that task; Undo brings it back', async ({ page, request }) => {
    server = await fresh(request);
    const task = await newTask(server, 'Write the report');
    await signIn(page, server);
    const asked = requestsOf(page, server);
    const dialog = await askFlow(page, 'what should I do now');
    await expect(dialog.locator('.chat-msg.assistant').first()).toContainText('Write the report');
    await askFlow(page, 'move that to tomorrow');
    const moved = dialog.locator('.chat-msg.assistant').nth(1);
    await expect(moved).toContainText('‘Write the report’ will not be planned before');
    await expect.poll(async () => (await taskOf(server, task.id)).earliest_start_ts).not.toBeNull();
    expect(asked).not.toContain('POST /ai/assist');
    expect(asked.filter((r) => r === 'POST /say')).toHaveLength(2);
    await moved.getByRole('button', { name: 'Undo' }).click();
    await expect(moved).toContainText('Taken back');
    await expect.poll(async () => (await taskOf(server, task.id)).earliest_start_ts).toBeNull();
  });

  test('two tasks of one name: starting by name asks, and the second button starts the second', async ({ page, request }) => {
    server = await fresh(request);
    await newTask(server, 'Book flights');
    const second = await newTask(server, 'Book flights');
    await signIn(page, server);
    const dialog = await askFlow(page, 'start working on book flights');
    await expect(dialog.locator('.chat-msg.assistant').first()).toContainText('Which one: ‘Book flights’ (made first) or ‘Book flights’ (made second)?');
    expect((await server.api('/today')).session).toBeNull();
    const options = dialog.locator('.quick-asks').getByRole('button', { name: 'Book flights' });
    await expect(options).toHaveCount(2);
    await options.nth(1).click();
    await expect(dialog.locator('.chat-msg.assistant').nth(1)).toContainText('Started ‘Book flights’');
    await expect(dialog.getByRole('button', { name: 'Never mind' })).toHaveCount(0);
    expect((await server.api('/today')).session.task_id).toBe(second.id);
  });

  test('"remember that the stopcock is under the sink": it is in Remembered, found by "stopcock", deleted, undone, forgotten', async ({ page, request }) => {
    server = await fresh(request);
    await signIn(page, server);
    const dialog = await askFlow(page, 'remember that the stopcock is under the sink');
    await expect(dialog.locator('.chat-msg.assistant').first()).toHaveText(/^Remembered\./);
    await expect.poll(async () => (await server.api('/memories')).memories.map((m) => m.text)).toEqual(['the stopcock is under the sink']);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    // Something else remembered, which "stopcock" does not find.
    await server.api('/memories', { method: 'POST', data: { text: 'The boiler code is 4471.' } });
    const panel = await openRemembered(page);
    await expect(panel.locator('.memory-text')).toHaveText(['The boiler code is 4471.', 'the stopcock is under the sink']);
    await panel.getByRole('searchbox', { name: 'Find' }).fill('stopcock');
    await expect(panel.locator('.memory-text')).toHaveText(['the stopcock is under the sink']);
    const row = panel.locator('.memory-row', { hasText: 'stopcock' });
    await row.getByRole('button', { name: 'Delete' }).click();
    await expect(panel.locator('.memory-text')).toHaveCount(0);
    await expect(panel).toContainText('Nothing remembered matches that.');
    await page.locator('.undo-bar').getByRole('button', { name: 'Undo' }).click();
    await expect(page.locator('.undo-bar')).toHaveText('Taken back');
    await expect(panel.locator('.memory-text')).toHaveText(['the stopcock is under the sink']);
    await row.getByRole('button', { name: 'More' }).click();
    await row.getByRole('button', { name: 'Forget for good…' }).click();
    await expect(row).toContainText('It cannot be undone.');
    await row.getByRole('button', { name: 'Forget for good', exact: true }).click();
    await expect(panel.locator('.memory-text')).toHaveCount(0);
    expect((await server.api('/memories')).memories.map((m) => m.text)).toEqual(['The boiler code is 4471.']);
    expect((await server.api('/memories?q=stopcock')).count).toBe(0);
  });

  test('text shared into Flow is remembered in one tap', async ({ page, request }) => {
    server = await fresh(request);
    await signIn(page, server);
    const text = 'The tide tables are on page 4 of the harbour guide.';
    await page.goto(`/?text=${encodeURIComponent(text)}`);
    const dialog = page.locator('.voice-modal');
    await expect(dialog.getByRole('textbox')).toHaveValue(text);
    await dialog.getByRole('button', { name: 'Remember this' }).click();
    await expect(page.locator('.toast')).toHaveText('Remembered.');
    expect((await server.api('/memories')).memories.map((m) => [m.text, m.source])).toEqual([[text, 'share']]);
    // Nothing of it waits on the device, and it is not a thought in the inbox.
    expect(await page.evaluate(() => localStorage.getItem('flow_capture_queue'))).toBeNull();
    expect((await server.api('/captures')).captures).toEqual([]);
  });

  test('offline: "remember that …" is kept on the device and is a memory after the phone is back', async ({ page, request }) => {
    server = await fresh(request);
    await signIn(page, server);
    const down = (route) => route.abort('internetdisconnected');
    for (const p of ['say', 'ai/assist', 'capture']) await page.route(`${server.url}/api/${p}`, down);
    await askFlow(page, 'remember that the spare key is in the shed');
    await expect(page.locator('.toast')).toHaveText('Saved on this device. Flow sends it the next time it is open and can reach the server.');
    expect((await server.api('/memories')).count).toBe(0);
    for (const p of ['say', 'ai/assist', 'capture']) await page.unroute(`${server.url}/api/${p}`, down);
    await page.reload();
    await expect.poll(async () => (await server.api('/memories')).memories.map((m) => m.text)).toEqual(['the spare key is in the shed']);
    // A memory, not a thought: the inbox holds nothing from it.
    expect((await server.api('/captures')).captures).toEqual([]);
    const panel = await openRemembered(page);
    await expect(panel.locator('.memory-text')).toHaveText(['the spare key is in the shed']);
  });

  test('a new project from the task form at the limit asks, and is kept as an idea', async ({ page, request }) => {
    server = await fresh(request);
    await atTheLimit(server);
    await signIn(page, server);
    await draftWithProject(page, server, 'Q3 Sprint');
    await askFlow(page, 'sprint review for the third quarter');
    const form = page.locator('.modal', { has: page.getByRole('heading', { name: 'Review AI task' }) });
    await form.getByRole('button', { name: 'Add & schedule' }).click();
    const question = page.getByRole('dialog', { name: 'Over the limit' });
    await expect(question).toContainText('That would be 4 active projects');
    expect((await server.api('/projects')).map((p) => p.name).sort()).toEqual(['Garden', 'Launch', 'Taxes']);
    await question.getByRole('button', { name: 'Keep “Q3 Sprint” as an idea' }).click();
    await expect(page.locator('.toast')).toHaveText('“Sprint review” is saved under “Q3 Sprint”, an idea for now, so it is not planned.');
    const project = (await server.api('/projects')).find((p) => p.name === 'Q3 Sprint');
    expect(project.status).toBe('idea');
    const task = (await server.api('/tasks')).find((t) => t.title === 'Sprint review');
    expect([task.project_id, task.not_planned?.reason]).toEqual([project.id, expect.any(String)]);
  });
});

// New app, previous server: a copy of the server at 8b (c8a9db8) with its dependencies, named by
// E2E_OLD_SERVER_DIR.
test.describe('Against a server from 8b', () => {
  const oldDir = process.env.E2E_OLD_SERVER_DIR;
  test.skip(!oldDir, 'E2E_OLD_SERVER_DIR is not set: no server from 8b to run against');
  let server;
  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test('no Remembered tab, no Remember this, the dialog goes to the model path and makes no /say request, the task form saves a new project without asking', async ({ page, request }) => {
    server = await fresh(request, { serverDir: path.resolve(oldDir) });
    const today = await server.api('/today');
    test.skip(today.can?.loops !== true || today.can?.memory === true, 'E2E_OLD_SERVER_DIR is not a server from 8b');
    expect([today.can.assistant, today.can.memory]).toEqual([undefined, undefined]);
    expect((await server.fetch('/memories')).status()).toBe(404);
    await atTheLimit(server);
    await signIn(page, server);
    const asked = requestsOf(page, server);
    // The dialog: straight to the model path (no model answers here: the words are kept, as before).
    await askFlow(page, 'what should I do now');
    await expect(page.locator('.toast')).toContainText('Saved');
    expect(asked).toContain('POST /ai/assist');
    expect(asked).not.toContain('POST /say');
    // The inbox: one list, no tab, no Remember this.
    await openTasks(page);
    await page.locator('.tasks-view').getByRole('button', { name: /^Inbox/ }).click();
    await expect(page.locator('.inbox-panel')).toBeVisible();
    await expect(page.getByRole('tab', { name: 'Remembered' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remember this' })).toHaveCount(0);
    await page.locator('.inbox-panel').getByRole('button', { name: 'Close dialog' }).click();
    // Shared text: Save for later, no Remember this.
    await page.goto(`/?text=${encodeURIComponent('The tide tables are on page 4.')}`);
    const dialog = page.locator('.voice-modal');
    await expect(dialog.getByRole('button', { name: 'Save for later' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Remember this' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Discard' }).click();
    // The task form: a new project past the limit is made active, as before, with no question.
    await draftWithProject(page, server, 'Q3 Sprint');
    await askFlow(page, 'sprint review for the third quarter');
    const form = page.locator('.modal', { has: page.getByRole('heading', { name: 'Review AI task' }) });
    await form.getByRole('button', { name: 'Add & schedule' }).click();
    await expect(form).toHaveCount(0);
    await expect(page.getByRole('dialog', { name: 'Over the limit' })).toHaveCount(0);
    expect((await server.api('/projects')).find((p) => p.name === 'Q3 Sprint').status).toBe('active');
    expect(asked.filter((r) => r === 'POST /tasks')).toHaveLength(1);
  });
});

