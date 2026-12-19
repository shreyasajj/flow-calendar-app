// setupNative() and the native speech bridge, with every Capacitor plugin faked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { NOW } from '../clock.js';

const cap = vi.hoisted(() => ({
  native: true,
  FlowIntent: { getPending: vi.fn(), addListener: vi.fn() },
  FlowWidget: { update: vi.fn() },
  App: { addListener: vi.fn(), minimizeApp: vi.fn(), getLaunchUrl: vi.fn() },
  FlowUpdater: { openUrl: vi.fn() },
  oidc: { startAppLogin: vi.fn(), finishAppLogin: vi.fn() },
  Speech: {
    available: vi.fn(), checkPermissions: vi.fn(), requestPermissions: vi.fn(),
    removeAllListeners: vi.fn(), addListener: vi.fn(), start: vi.fn(), stop: vi.fn(),
  },
  reminders: { syncReminders: vi.fn(), listenForReminderActions: vi.fn(), cancelReminders: vi.fn() },
  setPlatform: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => cap.native },
  registerPlugin: (name) => cap[name],
}));
vi.mock('@capacitor/app', () => ({ App: cap.App }));
vi.mock('@capacitor-community/speech-recognition', () => ({ SpeechRecognition: cap.Speech }));
vi.mock('@flow/platform.js', () => ({ setPlatform: cap.setPlatform }));
vi.mock('../../src/reminders.js', () => cap.reminders);
vi.mock('../../src/oidc.js', () => cap.oidc);

const H = 60 * 60 * 1000;
const S = cap.Speech;

/** Import a fresh native.js (isNative is read at import time) and run setupNative(). */
async function start({ native = true } = {}) {
  cap.native = native;
  vi.resetModules();
  const mod = await import('../../src/native.js');
  await mod.setupNative();
  return mod;
}
const hooks = () => cap.setPlatform.mock.calls.at(-1)[0];
const listener = (mock, event) => mock.mock.calls.find(([name]) => name === event)[1];
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  // Every test starts at a pinned Monday 9:00 (test/clock.js), whatever the hour of the run.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  cap.FlowIntent.getPending.mockResolvedValue(null);
  cap.FlowIntent.addListener.mockResolvedValue({ remove: vi.fn() });
  cap.FlowWidget.update.mockResolvedValue();
  cap.App.addListener.mockResolvedValue({ remove: vi.fn() });
  cap.App.getLaunchUrl.mockResolvedValue(undefined);
  cap.oidc.finishAppLogin.mockResolvedValue(false);
  cap.reminders.listenForReminderActions.mockResolvedValue();
  cap.reminders.cancelReminders.mockResolvedValue();
  S.available.mockResolvedValue({ available: true });
  S.checkPermissions.mockResolvedValue({ speechRecognition: 'granted' });
  S.requestPermissions.mockResolvedValue({ speechRecognition: 'granted' });
  S.removeAllListeners.mockResolvedValue();
  S.addListener.mockResolvedValue({ remove: vi.fn() });
  S.start.mockReturnValue(new Promise(() => {})); // listening until the test says otherwise
  S.stop.mockResolvedValue();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
  document.body.innerHTML = '';
});

describe('setupNative', () => {
  it('does nothing in the browser', async () => {
    const { isNative } = await start({ native: false });
    expect(isNative).toBe(false);
    expect(cap.setPlatform).not.toHaveBeenCalled();
    expect(cap.FlowIntent.getPending).not.toHaveBeenCalled();
    expect(cap.App.addListener).not.toHaveBeenCalled();
  });

  it('in the shell the page is told it can navigate (12a: Navigate on Today hands a place to the maps app)', async () => {
    await start();
    expect(hooks().navigate).toBe(true);
  });

  it('in the shell the page is told it is the shell (14: Settings draws no Download my data, a file the WebView has no way to save)', async () => {
    await start();
    expect(hooks().shell).toBe(true);
  });

  it('in a desktop browser the page is not told it is the shell', async () => {
    await start({ native: false });
    expect(cap.setPlatform.mock.calls.some(([patch]) => 'shell' in patch)).toBe(false);
  });

  it('in a desktop browser it is not: the app sets nothing, and the shared page decides from its browser', async () => {
    await start({ native: false });
    expect(cap.setPlatform.mock.calls.some(([patch]) => 'navigate' in patch)).toBe(false);
  });

  it('Authelia sign-in opens the connected server in the browser', async () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    cap.oidc.startAppLogin.mockImplementation((server, open) => open(`${server}/login`));
    await start();
    await hooks().oidcLogin();
    expect(cap.oidc.startAppLogin.mock.calls[0][0]).toBe('https://flow.example.com');
    expect(cap.FlowUpdater.openUrl).toHaveBeenCalledWith({ url: 'https://flow.example.com/login' });
  });

  it('a sign-in link while running reloads signed in, explains failures, and ignores other links', async () => {
    const reload = vi.fn();
    const alert = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    vi.stubGlobal('alert', alert);
    await start();
    const open = listener(cap.App.addListener, 'appUrlOpen');
    cap.oidc.finishAppLogin.mockResolvedValueOnce(true);
    await open({ url: 'com.flowcalendar.app://auth?code=c' });
    expect(cap.oidc.finishAppLogin).toHaveBeenCalledWith('com.flowcalendar.app://auth?code=c');
    expect(reload).toHaveBeenCalledTimes(1);
    await open({ url: 'https://example.com' });
    expect(reload).toHaveBeenCalledTimes(1);
    cap.oidc.finishAppLogin.mockRejectedValueOnce(new Error('Sign-in expired. Try again.'));
    await open({ url: 'com.flowcalendar.app://auth?code=old' });
    expect(alert).toHaveBeenCalledWith('Sign-in expired. Try again.');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('finishes a sign-in that launched the app, and starts fine without a launch link', async () => {
    const reload = vi.fn();
    vi.stubGlobal('location', { ...window.location, reload });
    cap.App.getLaunchUrl.mockResolvedValueOnce({ url: 'com.flowcalendar.app://auth?code=c' });
    cap.oidc.finishAppLogin.mockResolvedValueOnce(true);
    await start();
    expect(reload).toHaveBeenCalled();
    cap.App.getLaunchUrl.mockRejectedValueOnce(new Error('not implemented'));
    await start();
    cap.App.getLaunchUrl.mockResolvedValueOnce({});
    await start();
    expect(cap.oidc.finishAppLogin).toHaveBeenCalledTimes(1);
  });

  it('pushes the next 48h to the widget on each refresh (max 20, only title/start/end/kind)', async () => {
    await start();
    const now = Date.now();
    const tasks = Array.from({ length: 25 }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, status: 'todo', priority: 'high' }));
    const blocks = tasks.map((t, i) => ({ id: `b${i}`, task_id: t.id, start_ts: now + (i + 1) * H, end_ts: now + (i + 1) * H + 30 * 60 * 1000 }));
    const data = {
      tasks,
      schedule: { blocks },
      events: [{ id: 'far', title: 'In three days', start_ts: now + 72 * H, end_ts: now + 73 * H, all_day: 0 }],
    };
    hooks().onData(data);
    expect(cap.reminders.syncReminders).toHaveBeenCalledWith(data);
    const { items, day } = cap.FlowWidget.update.mock.calls[0][0];
    expect(day).toEqual({ can_start: false });
    expect(items).toHaveLength(20);
    expect(items[0]).toEqual({ title: 'Task 0', start: blocks[0].start_ts, end: blocks[0].end_ts, kind: 'task' });
    expect(items.every((it) => Object.keys(it).join() === 'title,start,end,kind')).toBe(true);
  });

  it('the widget is told whether the day can be started and whether it has been', async () => {
    await start();
    const now = Date.now();
    const today = { day: '2030-01-07', from: now - 4 * H, to: now + 20 * H, started_at: null };
    const tomorrow = { day: '2030-01-08', from: now + 20 * H, to: now + 44 * H, started_at: null };
    const dayInfo = (on, started_at = null) => ({ today: '2030-01-07', shape: { on, offer: false }, days: [{ ...today, started_at }, tomorrow] });
    const data = (day) => ({ tasks: [], schedule: { blocks: [] }, events: [], day });

    hooks().onData(data(dayInfo(true)));
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].day).toEqual({ can_start: true, started: false, day: '2030-01-07', until: today.to });
    hooks().onData(data(dayInfo(true, now - H)));
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].day).toEqual({ can_start: true, started: true, day: '2030-01-07', until: today.to });
    hooks().onData(data(dayInfo(false)));
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].day).toEqual({ can_start: false, started: false, day: '2030-01-07', until: today.to });
  });

  it('the widget is given the glance of Today (a server from P5 on), and null from an older server', async () => {
    await start();
    const now = Date.now();
    const today = {
      now, day: '2030-01-07', status: 'confirmed', unknowns: [], current: null,
      next_action: { kind: 'task', task_id: 't1', title: 'Write report', until: now + H, minutes: 60, reason: [], alternatives: [] },
      freedom: { free: false, context: 'work_hours', until: null, because: { kind: 'work_hours', at: now + 2 * H, firm: true }, caution: [], open_minutes_today: 0, flexible_minutes_today: 0 },
      next_transition: null, next_commitment: null, obligations: [], overload: null, firm_until: now + 2 * H,
    };
    hooks().onData({ tasks: [], schedule: { blocks: [] }, events: [], today });
    const sent = cap.FlowWidget.update.mock.calls.at(-1)[0];
    expect(Object.keys(sent)).toEqual(['items', 'day', 'today']);
    expect(sent.today).toMatchObject({ as_of: now, valid_until: now + H, estimated: false, next: { kind: 'task', line: 'Write report', why: null }, commitment: null });
    // A thought saved on the phone and not sent yet: the server cannot know of it.
    localStorage.setItem('flow_capture_queue', JSON.stringify([{ key: 'k1', text: 'call mum', source: 'voice' }]));
    hooks().onData({ tasks: [], schedule: { blocks: [] }, events: [], today });
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].today.estimated).toBe(true);
    localStorage.removeItem('flow_capture_queue');
    hooks().onData({ tasks: [], schedule: { blocks: [] }, events: [], today: null });
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].today).toBeNull();
  });

  it('the widget is given both fields of Phase 10: the home line in free time, and a tired day as a flag', async () => {
    await start();
    const now = Date.now();
    const today = {
      now, day: '2030-01-07', status: 'confirmed', unknowns: [], current: null,
      next_action: { kind: 'free', title: null, until: now + H, minutes: null, reason: [{ term: 'time_is_yours', until: now + H }], alternatives: [] },
      freedom: { free: true, context: 'own_time', until: now + H, because: null, caution: [], open_minutes_today: 60, flexible_minutes_today: 0 },
      next_transition: null, next_commitment: null, obligations: [], overload: null, firm_until: now,
      upkeep: { budget_minutes: 25, done_minutes: 0, session: [{ id: 'u1', name: 'Kitchen', minutes: 10 }], session_minutes: 10, past: [], more_due: 0, done_today: [] },
      energy: { low: true, since: now - H, until: now + 10 * H },
    };
    hooks().onData({ tasks: [], schedule: { blocks: [] }, events: [], today });
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].today).toMatchObject({ home: { line: 'At home: kitchen · 10 min' }, easy: true });
  });

  it('an older server tells it the day cannot be started', async () => {
    await start();
    hooks().onData({ tasks: [], schedule: { blocks: [] }, events: [], day: null });
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].day).toEqual({ can_start: false });
    hooks().onData({ tasks: [], schedule: { blocks: [] }, events: [] });
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].day).toEqual({ can_start: false });
    // A day list without today (it should not happen) cannot be started either.
    hooks().onData({ tasks: [], schedule: { blocks: [] }, events: [], day: { today: '2030-01-07', shape: { on: true }, days: [] } });
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].day).toEqual({ can_start: false });
  });

  it('widget errors are swallowed', async () => {
    await start();
    cap.FlowWidget.update.mockRejectedValue(new Error('No widget placed'));
    expect(() => hooks().onData({ tasks: [], schedule: { blocks: [] }, events: [] })).not.toThrow();
    await flush();
    expect(cap.FlowWidget.update).toHaveBeenCalledOnce();
  });

  it('reminder action errors at startup are swallowed', async () => {
    cap.reminders.listenForReminderActions.mockRejectedValue(new Error('not implemented'));
    await start();
    await flush();
    expect(cap.App.addListener).toHaveBeenCalledWith('backButton', expect.any(Function));
  });

  it('a share launch opens voice with the text', async () => {
    cap.FlowIntent.getPending.mockResolvedValue({ modal: 'voice', text: 'buy milk & eggs' });
    await start();
    expect(window.location.search).toBe('?share=buy%20milk%20%26%20eggs');
  });

  it('a voice launch without text (widget mic, quick-settings tile) opens voice empty', async () => {
    cap.FlowIntent.getPending.mockResolvedValue({ modal: 'voice' });
    await start();
    expect(window.location.search).toBe('?share=');
  });

  it('a shortcut launch opens a new task', async () => {
    cap.FlowIntent.getPending.mockResolvedValue({ modal: 'task' });
    await start();
    expect(window.location.search).toBe('?new=task');
  });

  it('a start-day launch becomes the start-day action, marked as the app\'s own launch', async () => {
    cap.FlowIntent.getPending.mockResolvedValue({ modal: 'start-day' });
    await start();
    expect(window.location.search).toBe('?action=start-day');
    expect(cap.setPlatform).toHaveBeenCalledWith({ launch: 'start-day' });
  });

  it('in the browser, the PWA shortcut to start the day is the app\'s own launch; nothing else is', async () => {
    window.history.replaceState(null, '', '/?action=start-day');
    await start({ native: false });
    expect(cap.setPlatform).toHaveBeenCalledWith({ launch: 'start-day' });
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/?new=task');
    await start({ native: false });
    expect(cap.setPlatform).not.toHaveBeenCalled();
  });

  it('a reset launch marks itself for the page, as start-day does (6a)', async () => {
    cap.FlowIntent.getPending.mockResolvedValue({ modal: 'reset-day' });
    await start();
    expect(window.location.search).toBe('?action=reset-day');
    expect(cap.setPlatform).toHaveBeenCalledWith({ launch: 'reset-day' });
  });

  it('the PWA "Reset my day" shortcut marks itself the same way; an unknown launch is still ignored', async () => {
    const manifest = JSON.parse(fs.readFileSync(path.resolve('public/manifest.webmanifest'), 'utf8'));
    const shortcut = manifest.shortcuts.find((s) => s.name === 'Reset my day');
    expect(shortcut.url).toBe('/?action=reset-day');
    window.history.replaceState(null, '', shortcut.url);
    await start({ native: false });
    expect(cap.setPlatform).toHaveBeenCalledWith({ launch: 'reset-day' });
    vi.clearAllMocks();
    window.history.replaceState(null, '', '/?action=wipe-everything');
    await start({ native: false });
    expect(cap.setPlatform).not.toHaveBeenCalled();
    cap.FlowIntent.getPending.mockResolvedValue({ modal: 'wipe-everything' });
    window.history.replaceState(null, '', '/');
    await start();
    expect(window.location.search).toBe('');
    expect(cap.setPlatform).not.toHaveBeenCalledWith({ launch: 'wipe-everything' });
  });

  it('a reset request while running reaches the page as flow:open', async () => {
    await start();
    const onOpen = listener(cap.FlowIntent.addListener, 'open');
    const seen = [];
    const record = (e) => seen.push(e.detail);
    window.addEventListener('flow:open', record);
    onOpen({ modal: 'reset-day' });
    window.removeEventListener('flow:open', record);
    expect(seen).toEqual([{ modal: 'reset-day' }]);
  });

  it('a start-day request while running reaches the page as flow:open', async () => {
    await start();
    const onOpen = listener(cap.FlowIntent.addListener, 'open');
    const seen = [];
    const record = (e) => seen.push(e.detail);
    window.addEventListener('flow:open', record);
    onOpen({ modal: 'start-day' });
    window.removeEventListener('flow:open', record);
    expect(seen).toEqual([{ modal: 'start-day' }]);
  });

  it('a "What now?" launch opens Today; while running it reaches the page as a view, not a dialog', async () => {
    cap.FlowIntent.getPending.mockResolvedValue({ modal: 'today' });
    await start();
    expect(window.location.search).toBe('?view=today');
    expect(cap.setPlatform).not.toHaveBeenCalledWith({ launch: 'today' });
    const onOpen = listener(cap.FlowIntent.addListener, 'open');
    const seen = [];
    const record = (e) => seen.push(e.detail);
    window.addEventListener('flow:open', record);
    onOpen({ modal: 'today' });
    onOpen({ modal: 'task' });
    onOpen({});
    window.removeEventListener('flow:open', record);
    expect(seen).toEqual([{ view: 'today' }, { modal: 'task' }]);
    window.history.replaceState(null, '', '/');
  });

  it('a request to remember opens the page\'s remember link at launch, and reaches the running page as flow:open (9a)', async () => {
    cap.FlowIntent.getPending.mockResolvedValue({ modal: 'remember' });
    await start();
    // The page opens Remembered against a server with memory, and the dialog against an older one.
    expect(window.location.search).toBe('?do=remember');
    expect(cap.setPlatform).not.toHaveBeenCalledWith({ launch: 'remember' });
    const onOpen = listener(cap.FlowIntent.addListener, 'open');
    const seen = [];
    const record = (e) => seen.push(e.detail);
    window.addEventListener('flow:open', record);
    onOpen({ modal: 'remember' });
    window.removeEventListener('flow:open', record);
    expect(seen).toEqual([{ modal: 'remember' }]);
    window.history.replaceState(null, '', '/');
  });

  it('a launch naming week opens the page\'s week link, and reaches the running page as flow:open (Phase 11)', async () => {
    cap.FlowIntent.getPending.mockResolvedValue({ modal: 'week' });
    await start();
    // The page opens Today with the last seven days read on a server with can.week, and Flow as it would open on an older one.
    expect(window.location.search).toBe('?do=week');
    expect(cap.setPlatform).not.toHaveBeenCalledWith({ launch: 'week' });
    const onOpen = listener(cap.FlowIntent.addListener, 'open');
    const seen = [];
    const record = (e) => seen.push(e.detail);
    window.addEventListener('flow:open', record);
    onOpen({ modal: 'week' });
    window.removeEventListener('flow:open', record);
    expect(seen).toEqual([{ modal: 'week' }]);
    window.history.replaceState(null, '', '/');
  });

  it('a shared text still arrives held for the dialog, where Remember this is beside Save for later', async () => {
    cap.FlowIntent.getPending.mockResolvedValue({ modal: 'voice', text: 'remember that the tide is at 6' });
    await start();
    expect(window.location.search).toBe('?share=remember%20that%20the%20tide%20is%20at%206');
    window.history.replaceState(null, '', '/');
  });

  it('an unknown launch request changes nothing', async () => {
    for (const pending of [{ modal: 'calendar' }, {}, null]) {
      cap.FlowIntent.getPending.mockResolvedValue(pending);
      await start();
      expect(window.location.search).toBe('');
    }
  });

  it("a missing FlowIntent plugin doesn't break startup", async () => {
    cap.FlowIntent.getPending.mockRejectedValue(new Error('"FlowIntent" plugin is not implemented on android'));
    cap.FlowIntent.addListener.mockRejectedValue(new Error('"FlowIntent" plugin is not implemented on android'));
    await start();
    await flush();
    expect(window.location.search).toBe('');
    expect(cap.App.addListener).toHaveBeenCalledWith('backButton', expect.any(Function));
  });

  it('an open request while running dispatches flow:open', async () => {
    await start();
    const onOpen = listener(cap.FlowIntent.addListener, 'open');
    const seen = [];
    const record = (e) => seen.push(e.detail);
    window.addEventListener('flow:open', record);
    onOpen({ modal: 'task' });
    onOpen({});
    onOpen(null);
    window.removeEventListener('flow:open', record);
    expect(seen).toEqual([{ modal: 'task' }]);
  });

  it('back closes the top modal, else minimises the app', async () => {
    await start();
    const back = listener(cap.App.addListener, 'backButton');
    document.body.innerHTML = `
      <div class="modal-backdrop"><div class="modal-header"><button class="icon-btn" id="under">✕</button></div></div>
      <div class="modal-backdrop"><div class="modal-header"><button class="icon-btn" id="top">✕</button></div></div>`;
    const clicked = [];
    for (const id of ['under', 'top']) document.getElementById(id).addEventListener('click', () => clicked.push(id));
    back();
    expect(clicked).toEqual(['top']);
    expect(cap.App.minimizeApp).not.toHaveBeenCalled();

    document.body.innerHTML = '<div class="modal-backdrop"><p>No close button</p></div>';
    back();
    expect(cap.App.minimizeApp).not.toHaveBeenCalled();

    document.body.innerHTML = '';
    back();
    expect(cap.App.minimizeApp).toHaveBeenCalledOnce();
  });
});

describe('native speech', () => {
  const speech = async () => { await start(); return hooks().speech; };
  /** Start listening and wait until the recognizer has been started. */
  async function listening(opts = {}) {
    const s = await speech();
    const result = s.listen(opts);
    await vi.waitFor(() => expect(S.start).toHaveBeenCalled());
    return {
      result,
      partial: (matches) => listener(S.addListener, 'partialResults')({ matches }),
      state: (status) => listener(S.addListener, 'listeningState')({ status }),
    };
  }

  it('available() reports the plugin, and is false when the plugin throws', async () => {
    const s = await speech();
    expect(await s.available()).toBe(true);
    S.available.mockRejectedValue(new Error('not implemented'));
    expect(await s.available()).toBe(false);
  });

  it('asks for permission and rejects when denied', async () => {
    S.checkPermissions.mockResolvedValue({ speechRecognition: 'prompt' });
    S.requestPermissions.mockResolvedValue({ speechRecognition: 'denied' });
    const s = await speech();
    await expect(s.listen({})).rejects.toThrow('Microphone permission was denied.');
    expect(S.requestPermissions).toHaveBeenCalledOnce();
    expect(S.start).not.toHaveBeenCalled();
  });

  it('listens once permission is granted on asking', async () => {
    S.checkPermissions.mockResolvedValue({ speechRecognition: 'prompt' });
    await listening();
    expect(S.requestPermissions).toHaveBeenCalledOnce();
    expect(S.start).toHaveBeenCalledWith({ language: navigator.language, maxResults: 1, partialResults: true, popup: false });
  });

  it('returns the last partial result when listening stops', async () => {
    const onPartial = vi.fn();
    const { result, partial, state } = await listening({ onPartial });
    partial(['buy']);
    partial(['buy milk']);
    partial([]);
    partial(undefined);
    state('started');
    expect(onPartial.mock.calls).toEqual([['buy'], ['buy milk']]);
    state('stopped');
    await expect(result).resolves.toBe('buy milk');
    expect(S.removeAllListeners).toHaveBeenCalledTimes(2); // before starting, and when done
  });

  it('without a phone language it listens in US English', async () => {
    Object.defineProperty(navigator, 'language', { value: '', configurable: true });
    try {
      await listening();
      expect(S.start.mock.calls[0][0].language).toBe('en-US');
    } finally {
      delete navigator.language;
    }
  });

  it('"no match" resolves with what was heard', async () => {
    let fail;
    S.start.mockReturnValue(new Promise((_, reject) => { fail = reject; }));
    const { result, partial } = await listening();
    partial(['hello']);
    fail(new Error('No match'));
    await expect(result).resolves.toBe('hello');
  });

  it('other errors are explained', async () => {
    S.start.mockRejectedValueOnce(new Error('Network error'));
    const s = await speech();
    await expect(s.listen({})).rejects.toThrow(/needs a network connection/);
    S.start.mockRejectedValueOnce({});
    await expect(s.listen({})).rejects.toThrow('Speech recognition failed');
  });

  it('stop() swallows errors', async () => {
    const s = await speech();
    S.stop.mockRejectedValue(new Error('Not listening'));
    await expect(s.stop()).resolves.toBeUndefined();
    expect(S.stop).toHaveBeenCalledOnce();
  });
});

describe('nothing of a plan stays on the phone after signing out', () => {
  const forgotten = () => cap.FlowWidget.update.mock.calls.some(([arg]) => arg?.items?.length === 0) && cap.reminders.cancelReminders.mock.calls.length > 0;

  it('with no saved plan at start, the widget is emptied and reminders are cancelled', async () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    await start();
    expect(cap.FlowWidget.update).toHaveBeenCalledWith({ items: [] });
    expect(cap.reminders.cancelReminders).toHaveBeenCalledOnce();
  });

  it('leaving the app after signing out in the shared UI clears them', async () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    localStorage.setItem('flow_snapshot', '{}');
    await start();
    const pause = listener(cap.App.addListener, 'pause');
    pause();
    expect(forgotten()).toBe(false);
    localStorage.removeItem('flow_snapshot'); // what the shared UI's Sign out does
    pause();
    expect(cap.FlowWidget.update).toHaveBeenCalledWith({ items: [] });
    expect(cap.reminders.cancelReminders).toHaveBeenCalledOnce();
  });

  it('a saved plan is left alone, so an expired session keeps its reminders', async () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    localStorage.setItem('flow_snapshot', '{}');
    await start();
    expect(forgotten()).toBe(false);
  });

  it('an app plugin that cannot report leaving does not break start', async () => {
    cap.App.addListener.mockImplementation(async (name) => {
      if (name === 'pause') throw new Error('not implemented');
      return { remove: vi.fn() };
    });
    await start();
    await flush();
    expect(cap.App.addListener).toHaveBeenCalledWith('backButton', expect.any(Function));
  });

  it('before any server is connected there is nothing to forget', async () => {
    await start();
    expect(cap.FlowWidget.update).not.toHaveBeenCalled();
    expect(cap.reminders.cancelReminders).not.toHaveBeenCalled();
  });

  it('a phone without the widget still cancels reminders', async () => {
    cap.FlowWidget.update.mockRejectedValue(new Error('No widget placed'));
    const { forgetPlan } = await start();
    await expect(forgetPlan()).resolves.toBeUndefined();
    expect(cap.reminders.cancelReminders).toHaveBeenCalled();
  });

  it('the widget is told the session with the rest (a server from 6b on); an older server sends no key', async () => {
    await start();
    const now = Date.now();
    const session = { id: 's1', task_id: 't1', title: 'Write report', state: 'running', pause_kind: null, started_at: now - H, until: now + H, paused_at: null, active_minutes: 60, step_minutes: 30, held: true };
    const base = { tasks: [], schedule: { blocks: [] }, events: [] };
    hooks().onData({ ...base, today: { now, can: { focus: true }, session } });
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].session).toEqual({
      id: 's1', title: 'Write report', state: 'running', pause_kind: null, started_at: now - H, until: now + H, paused_at: null, active_minutes: 60, step_minutes: 30, held: true, as_of: now,
    });
    hooks().onData({ ...base, today: { now, can: { focus: true }, session: null } });
    expect(cap.FlowWidget.update.mock.calls.at(-1)[0].session).toBeNull();
    hooks().onData({ ...base, today: { now, can: { undo: true }, session } });
    expect('session' in cap.FlowWidget.update.mock.calls.at(-1)[0]).toBe(false);
  });

  it('signing out sends no session', async () => {
    const { forgetPlan } = await start();
    await forgetPlan();
    expect(cap.FlowWidget.update).toHaveBeenLastCalledWith({ items: [] });
  });

  it('in the browser forgetPlan does nothing', async () => {
    const { forgetPlan } = await start({ native: false });
    await forgetPlan();
    expect(cap.FlowWidget.update).not.toHaveBeenCalled();
    expect(cap.reminders.cancelReminders).not.toHaveBeenCalled();
  });
});
