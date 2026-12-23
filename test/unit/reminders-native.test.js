// syncReminders / reminder actions with the Capacitor plugin and the API faked.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NOW } from '../clock.js';

const LN = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getPending: vi.fn(),
  cancel: vi.fn(),
  schedule: vi.fn(),
  createChannel: vi.fn(),
  registerActionTypes: vi.fn(),
  addListener: vi.fn(),
  removeDeliveredNotificationsById: vi.fn(),
}));
const api = vi.hoisted(() => ({ patch: vi.fn(), post: vi.fn(), put: vi.fn() }));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: LN }));
vi.mock('@flow/api.js', () => api);

const { syncReminders, listenForReminderActions, setReminderPrefs, sendTestReminder, cancelReminders } = await import('../../src/reminders.js');

const H = 60 * 60 * 1000;
const data = () => ({
  tasks: [{ id: 'a', title: 'Deep work', status: 'todo' }],
  schedule: { blocks: [{ task_id: 'a', start_ts: Date.now() + H, end_ts: Date.now() + 2 * H }] },
  events: [{ id: 'e', title: 'Dentist', start_ts: Date.now() + 3 * H, end_ts: Date.now() + 4 * H, all_day: 0 }],
});

beforeEach(() => {
  // Every test starts at a pinned Monday 9:00 (test/clock.js), whatever the hour of the run.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.clearAllMocks();
  LN.checkPermissions.mockResolvedValue({ display: 'granted' });
  LN.requestPermissions.mockResolvedValue({ display: 'granted' });
  LN.getPending.mockResolvedValue({ notifications: [] });
  for (const fn of [LN.cancel, LN.schedule, LN.createChannel, LN.registerActionTypes, LN.removeDeliveredNotificationsById]) fn.mockResolvedValue();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Registers the action listener and returns a function that simulates tapping an action. */
function tapAction() {
  listenForReminderActions();
  const handler = LN.addListener.mock.calls.at(-1)[1];
  return (actionId, notification, inputValue) => handler({ actionId, notification, inputValue });
}

describe('syncReminders — happy paths', () => {
  it('replaces old reminders with new ones, keeping snoozes, the test notification and an offer to undo', async () => {
    LN.getPending.mockResolvedValue({ notifications: [{ id: 11 }, { id: 12, extra: { snoozed: true } }, { id: 1 }, { id: 2, extra: { flow: true, kind: 'undo' } }] });
    await syncReminders(data());
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: 11 }] });
    const scheduled = LN.schedule.mock.calls[0][0].notifications;
    expect(scheduled.map((n) => n.title)).toEqual(['Up next: Deep work', 'Dentist']);
    expect(scheduled[0].actionTypeId).toBe('FLOW_BLOCK');
  });

  it('a sync that changes nothing cancels and sets nothing again; only an alarm whose time or words changed is set anew', async () => {
    const d = data();
    await syncReminders(d);
    const set = LN.schedule.mock.calls[0][0].notifications;
    expect(set.every((n) => typeof n.extra.sig === 'string')).toBe(true);
    vi.clearAllMocks();
    LN.checkPermissions.mockResolvedValue({ display: 'granted' });
    LN.getPending.mockResolvedValue({ notifications: set });
    await syncReminders(d);
    expect(LN.cancel).not.toHaveBeenCalled();
    expect(LN.schedule).not.toHaveBeenCalled();
    // The event moved by an hour: its alarm alone is cancelled and set again.
    await syncReminders({ ...d, events: [{ ...d.events[0], start_ts: d.events[0].start_ts + H, end_ts: d.events[0].end_ts + H }] });
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: set[1].id }] });
    expect(LN.schedule.mock.calls[0][0].notifications.map((n) => n.title)).toEqual(['Dentist']);
  });

  it('an alarm about to ring (in the next thirty seconds) that is still true is kept, not cancelled', async () => {
    const soon = { ...data(), schedule: { blocks: [{ task_id: 'a', start_ts: Date.now() + 5 * 60 * 1000 + 20 * 1000, end_ts: Date.now() + H }] }, events: [] };
    // Set a minute earlier, when it was not yet that close.
    vi.useFakeTimers({ now: Date.now() - 60 * 1000, toFake: ['Date'] });
    await syncReminders(soon);
    vi.setSystemTime(NOW);
    const set = LN.schedule.mock.calls[0][0].notifications;
    vi.clearAllMocks();
    LN.checkPermissions.mockResolvedValue({ display: 'granted' });
    LN.getPending.mockResolvedValue({ notifications: set });
    await syncReminders(soon);
    expect(LN.cancel).not.toHaveBeenCalled();
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('asks for notification permission once, the first time there is a plan', async () => {
    LN.checkPermissions.mockResolvedValueOnce({ display: 'prompt' });
    await syncReminders(data());
    await syncReminders(data());
    expect(LN.requestPermissions).toHaveBeenCalledTimes(1);
    expect(LN.schedule).toHaveBeenCalledTimes(2);
  });
});

describe('syncReminders — unhappy paths', () => {
  it('with notifications blocked, old reminders are cleared and none are scheduled', async () => {
    localStorage.setItem('flow_reminders_asked', '1');
    LN.checkPermissions.mockResolvedValue({ display: 'denied' });
    LN.getPending.mockResolvedValue({ notifications: [{ id: 11 }] });
    await syncReminders(data());
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: 11 }] });
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('with reminders turned off, nothing is scheduled and permission is never requested', async () => {
    setReminderPrefs({ enabled: false, minutes: 5, events: true });
    await syncReminders(data());
    expect(LN.requestPermissions).not.toHaveBeenCalled();
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('a plugin failure is contained and the next sync still works', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    LN.getPending.mockRejectedValueOnce(new Error('plugin not implemented'));
    await expect(syncReminders(data())).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('Flow reminders:', expect.any(Error));
    await syncReminders(data());
    expect(LN.schedule).toHaveBeenCalledTimes(1);
  });

  it('a plan with nothing coming up schedules nothing', async () => {
    await syncReminders({ tasks: [], schedule: { blocks: [] }, events: [] });
    expect(LN.schedule).not.toHaveBeenCalled();
  });
});

describe('syncReminders — limited phones', () => {
  it('without notification channels or action buttons, reminders are still scheduled', async () => {
    vi.resetModules(); // a fresh module, so the channel is set up again
    const fresh = await import('../../src/reminders.js');
    LN.createChannel.mockRejectedValue(new Error('not supported before Android 8'));
    LN.registerActionTypes.mockRejectedValue(new Error('not implemented'));
    await fresh.syncReminders(data());
    expect(LN.createChannel).toHaveBeenCalledTimes(2); // reminders, and the quiet one for undo (6a)
    expect(LN.schedule).toHaveBeenCalledOnce();
  });

  it('a permission prompt that fails does not stop the sync', async () => {
    LN.checkPermissions.mockResolvedValueOnce({ display: 'prompt' });
    LN.requestPermissions.mockRejectedValue(new Error('activity not ready'));
    await syncReminders(data());
    expect(LN.requestPermissions).toHaveBeenCalledOnce();
    expect(localStorage.getItem('flow_reminders_asked')).toBe('1');
    expect(LN.schedule).toHaveBeenCalledOnce();
  });
});

describe('reminder actions', () => {
  const taskNotification = { id: 42, title: 'Up next: Deep work', extra: { flow: true, kind: 'task', taskId: 'a', title: 'Deep work' } };

  it('"Mark done" completes the task on the server and refreshes', async () => {
    api.patch.mockResolvedValue({});
    const refreshed = vi.fn();
    window.addEventListener('flow:refresh', refreshed, { once: true });
    await tapAction()('done', taskNotification);
    expect(api.patch).toHaveBeenCalledWith('/tasks/a', { status: 'done' });
    expect(refreshed).toHaveBeenCalled();
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('"Snooze" brings the same reminder back in 10 minutes', async () => {
    const before = Date.now();
    await tapAction()('snooze', taskNotification);
    const [n] = LN.schedule.mock.calls[0][0].notifications;
    expect(n.title).toBe('Up next: Deep work');
    expect(n.id).not.toBe(42);
    expect(n.extra).toMatchObject({ taskId: 'a', snoozed: true });
    expect(n.schedule.at.getTime() - before).toBeGreaterThanOrEqual(10 * 60 * 1000 - 50);
  });

  it('"Mark done" while offline tells the user instead of failing silently', async () => {
    api.patch.mockRejectedValue(new TypeError('Failed to fetch'));
    const refreshed = vi.fn();
    window.addEventListener('flow:refresh', refreshed, { once: true });
    await expect(tapAction()('done', taskNotification)).resolves.toBeUndefined();
    const [n] = LN.schedule.mock.calls[0][0].notifications;
    expect(n.title).toBe('Couldn\'t mark “Deep work” done');
    expect(n.body).toMatch(/could not reach your server/);
    expect(refreshed).toHaveBeenCalled();
  });

  it('"Mark done" on an event reminder (no task) does nothing', async () => {
    await tapAction()('done', { id: 7, extra: { flow: true, kind: 'event', taskId: null } });
    expect(api.patch).not.toHaveBeenCalled();
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('an action on a notification Flow did not create does nothing', async () => {
    await tapAction()('done', { id: 9 });
    expect(api.patch).not.toHaveBeenCalled();
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('"Mark done" offline on a reminder without a title still names a task', async () => {
    api.patch.mockRejectedValue(new TypeError('Failed to fetch'));
    await tapAction()('done', { id: 5, extra: { flow: true, kind: 'task', taskId: 'a' } });
    expect(LN.schedule.mock.calls[0][0].notifications[0].title).toBe('Couldn\'t mark “task” done');
  });

  it('if even the failure notice cannot be shown, Flow still refreshes', async () => {
    api.patch.mockRejectedValue(new TypeError('Failed to fetch'));
    LN.schedule.mockRejectedValue(new Error('notifications blocked'));
    const refreshed = vi.fn();
    window.addEventListener('flow:refresh', refreshed, { once: true });
    await expect(tapAction()('done', taskNotification)).resolves.toBeUndefined();
    expect(refreshed).toHaveBeenCalled();
  });

  it('tapping the notification body (no action) does nothing', async () => {
    await tapAction()('tap', taskNotification);
    expect(api.patch).not.toHaveBeenCalled();
    expect(LN.schedule).not.toHaveBeenCalled();
  });
});

describe('test reminder', () => {
  it('"Send a test" shows a reminder on the Flow channel two seconds later', async () => {
    const before = Date.now();
    await sendTestReminder();
    const [n] = LN.schedule.mock.calls[0][0].notifications;
    expect(n).toMatchObject({ id: 1, channelId: 'flow-reminders', title: 'Flow reminders are on' });
    expect(n.schedule.at.getTime()).toBeGreaterThanOrEqual(before + 2000);
  });
});

describe('cancelReminders (signing out, switching server)', () => {
  it('cancels everything pending, snoozes included', async () => {
    LN.getPending.mockResolvedValue({ notifications: [{ id: 11 }, { id: 12, extra: { snoozed: true } }, { id: 1 }] });
    await cancelReminders();
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: 11 }, { id: 12 }, { id: 1 }] });
  });

  it('does nothing when nothing is pending', async () => {
    await cancelReminders();
    expect(LN.cancel).not.toHaveBeenCalled();
  });

  it('swallows a plugin error', async () => {
    LN.getPending.mockRejectedValue(new Error('not implemented'));
    await expect(cancelReminders()).resolves.toBeUndefined();
  });

  it('waits for a refresh in progress, so nothing it sets survives', async () => {
    let release;
    LN.checkPermissions.mockReturnValueOnce(new Promise((resolve) => { release = resolve; }));
    const sync = syncReminders(data());
    const cancel = cancelReminders();
    release({ display: 'granted' });
    await sync;
    await cancel;
    expect(LN.schedule.mock.invocationCallOrder[0]).toBeLessThan(LN.getPending.mock.invocationCallOrder.at(-1));
  });
});

// A1 (6a): a task marked done from its reminder can be taken back there, for two minutes.
describe('undo after "Mark done" (a server from 6a on)', () => {
  const taskNotification = { id: 42, title: 'Up next: Deep work', extra: { flow: true, kind: 'task', taskId: 'a', title: 'Deep work' } };
  const journal = { id: 'j1', summary: '‘Deep work’ marked done', undoable: true };
  const undoNotification = { id: 2, title: journal.summary, extra: { flow: true, kind: 'undo', journalId: 'j1' } };

  it('marking done from a reminder offers undo for two minutes, quietly, in one notification that replaces itself', async () => {
    vi.useFakeTimers();
    api.patch.mockResolvedValue({ task: {}, journal });
    await tapAction()('done', taskNotification);
    const [n] = LN.schedule.mock.calls.at(-1)[0].notifications;
    expect(n).toMatchObject({ id: 2, channelId: 'flow-quiet', title: '‘Deep work’ marked done', actionTypeId: 'FLOW_UNDO', extra: { flow: true, kind: 'undo', journalId: 'j1' } });
    expect(n.schedule).toBeUndefined(); // shown now
    // A second mark done replaces it: one notification, and only the newest one's two minutes count.
    vi.advanceTimersByTime(60 * 1000);
    await tapAction()('done', taskNotification);
    vi.advanceTimersByTime(90 * 1000);
    expect(LN.removeDeliveredNotificationsById).not.toHaveBeenCalled();
    vi.advanceTimersByTime(30 * 1000);
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: 2 }] });
    expect(LN.removeDeliveredNotificationsById).toHaveBeenCalledWith({ ids: [2] });
    vi.useRealTimers();
  });

  it('the offer has a quiet channel of its own, and Undo is its one action', async () => {
    vi.resetModules(); // a fresh module, so the channels are set up again
    const fresh = await import('../../src/reminders.js');
    await fresh.syncReminders(data());
    expect(LN.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: 'flow-quiet', importance: 2 }));
    expect(LN.registerActionTypes.mock.calls[0][0].types).toContainEqual({ id: 'FLOW_UNDO', actions: [{ id: 'undo', title: 'Undo' }] });
  });

  it('undo takes it back, the notification goes and the page reloads', async () => {
    api.post.mockResolvedValue({ ok: true, journal: { id: 'j2', undoable: false }, undone: { id: 'j1' }, notes: [], schedule: {} });
    const refreshed = vi.fn();
    window.addEventListener('flow:refresh', refreshed, { once: true });
    await tapAction()('undo', undoNotification);
    expect(api.post).toHaveBeenCalledWith('/journal/j1/undo');
    expect(LN.removeDeliveredNotificationsById).toHaveBeenCalledWith({ ids: [2] });
    expect(LN.schedule).not.toHaveBeenCalled();
    expect(refreshed).toHaveBeenCalled();
  });

  it('a refusal is said in the same notification, in the server\'s words, with nothing more to tap', async () => {
    const error = 'Not taken back: ‘Deep work’ was changed after it. Nothing was changed.';
    api.post.mockRejectedValue(Object.assign(new Error(error), { status: 409, code: 'moved_on' }));
    await tapAction()('undo', undoNotification);
    const [n] = LN.schedule.mock.calls.at(-1)[0].notifications;
    expect(n).toMatchObject({ id: 2, channelId: 'flow-quiet', title: '‘Deep work’ marked done', body: error });
    expect(n.actionTypeId).toBeUndefined();
  });

  it('offline says so, as before, and Undo stays to try again', async () => {
    api.post.mockRejectedValue(new TypeError('Failed to fetch'));
    await tapAction()('undo', undoNotification);
    const [n] = LN.schedule.mock.calls.at(-1)[0].notifications;
    expect(n).toMatchObject({ id: 2, body: 'Flow could not reach your server. Nothing was changed.', actionTypeId: 'FLOW_UNDO', extra: undoNotification.extra });
  });

  it('an older server (no journal in the reply) posts nothing more; a change that cannot be undone neither', async () => {
    api.patch.mockResolvedValue({ task: {} });
    await tapAction()('done', taskNotification);
    api.patch.mockResolvedValue({ task: {}, journal: { ...journal, undoable: false } });
    await tapAction()('done', taskNotification);
    api.patch.mockResolvedValue(undefined);
    await tapAction()('done', taskNotification);
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('if the offer cannot be shown, the task is still done and the page still reloads', async () => {
    api.patch.mockResolvedValue({ task: {}, journal });
    LN.schedule.mockRejectedValue(new Error('notifications blocked'));
    const refreshed = vi.fn();
    window.addEventListener('flow:refresh', refreshed, { once: true });
    await expect(tapAction()('done', taskNotification)).resolves.toBeUndefined();
    expect(refreshed).toHaveBeenCalled();
  });

  it('an offer that cannot be taken off the phone, or a refusal that cannot be shown, does not break the undo', async () => {
    api.post.mockResolvedValueOnce({ ok: true });
    LN.cancel.mockRejectedValue(new Error('no plugin'));
    LN.removeDeliveredNotificationsById.mockRejectedValue(new Error('no plugin'));
    const refreshed = vi.fn();
    window.addEventListener('flow:refresh', refreshed, { once: true });
    await expect(tapAction()('undo', undoNotification)).resolves.toBeUndefined();
    expect(refreshed).toHaveBeenCalled();
    api.post.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    LN.schedule.mockRejectedValue(new Error('notifications blocked'));
    await expect(tapAction()('undo', undoNotification)).resolves.toBeUndefined();
    expect(LN.schedule).toHaveBeenCalledOnce();
  });

  it('undo on a notification without its line does nothing', async () => {
    await tapAction()('undo', { id: 2, extra: { flow: true, kind: 'undo' } });
    expect(api.post).not.toHaveBeenCalled();
  });
});

describe('Start from a reminder, and the session notification (a server from 6b on)', () => {
  const taskNotification = { id: 42, title: 'Up next: Deep work', extra: { flow: true, kind: 'task', taskId: 'a', title: 'Deep work' } };
  const can = { undo: true, reset: true, take: true, focus: true };
  // Made when the file loads, before a test pins the clock: so at the pinned instant itself.
  const session = { id: 's1', task_id: 'a', title: 'Deep work', state: 'running', pause_kind: null, started_at: NOW, until: NOW + H, paused_at: null, active_minutes: 0, step_minutes: 30, held: true };

  it('Start starts that task and the page reads the plan again; no offer to undo follows', async () => {
    api.post.mockResolvedValue({ session, journal: { id: 'j1', summary: 'Started', undoable: true } });
    const refreshed = vi.fn();
    window.addEventListener('flow:refresh', refreshed, { once: true });
    await tapAction()('start', taskNotification);
    expect(api.post).toHaveBeenCalledWith('/focus/start', { task_id: 'a' });
    expect(refreshed).toHaveBeenCalled();
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('Start while another session runs says what it stopped, in a notification of its own', async () => {
    api.post.mockResolvedValue({ session, ended: { id: 's0', title: 'Email', ended_how: 'switched', active_minutes: 25 }, journal: { id: 'j1', summary: 'Started', undoable: true } });
    await tapAction()('start', taskNotification);
    const n = LN.schedule.mock.calls[0][0].notifications[0];
    expect(n).toMatchObject({ title: 'Started “Deep work”', body: 'Stopped “Email” after 25 min.', autoCancel: true });
    expect(n.id).not.toBe(3);
  });

  it('a switch from a reminder without a title still names a task; when it cannot be shown, the page still reads the plan again', async () => {
    api.post.mockResolvedValue({ session, ended: { id: 's0', title: 'Email', ended_how: 'switched', active_minutes: 25 } });
    LN.schedule.mockRejectedValueOnce(new Error('notifications blocked'));
    const refreshed = vi.fn();
    window.addEventListener('flow:refresh', refreshed, { once: true });
    await expect(tapAction()('start', { id: 43, extra: { flow: true, kind: 'task', taskId: 'a' } })).resolves.toBeUndefined();
    expect(LN.schedule.mock.calls[0][0].notifications[0].title).toBe('Started “task”');
    expect(refreshed).toHaveBeenCalled();
  });

  it('offline says so; a refusal says the server\'s words; a reminder without a title still names a task', async () => {
    api.post.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await tapAction()('start', taskNotification);
    expect(LN.schedule.mock.calls[0][0].notifications[0]).toMatchObject({ title: 'Couldn\'t start “Deep work”', body: 'Flow could not reach your server. Open Flow to try again.' });
    api.post.mockRejectedValueOnce(Object.assign(new Error('That task is done'), { status: 409 }));
    await tapAction()('start', { id: 43, extra: { flow: true, kind: 'task', taskId: 'a' } });
    expect(LN.schedule.mock.calls[1][0].notifications[0]).toMatchObject({ title: 'Couldn\'t start “task”', body: 'That task is done' });
    LN.schedule.mockRejectedValueOnce(new Error('no plugin'));
    api.post.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await tapAction()('start', taskNotification);
  });

  it('a sync on a server with sessions posts the session notification, keeps it from being cancelled, and registers its buttons', async () => {
    LN.getPending.mockResolvedValue({ notifications: [{ id: 3, extra: { flow: true, kind: 'session' } }, { id: 11 }] });
    await syncReminders({ ...data(), today: { now: Date.now(), can, session } });
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: 11 }] });
    const posted = LN.schedule.mock.calls.flatMap((c) => c[0].notifications);
    expect(posted.find((n) => n.id === 3)).toMatchObject({ channelId: 'flow-quiet', ongoing: true, actionTypeId: 'FLOW_SESSION' });
  });

  it('the session notification follows the titles switch of the settings: off, no "Last time" words', async () => {
    const noted = { ...session, resume: { checkpoint_id: 'c1', at: Date.now(), text: 'Halfway.', next: null, said: '…' } };
    const today = { now: Date.now(), can: { ...can, projects: true }, session: noted };
    await syncReminders({ ...data(), settings: { notify: { homeAssistant: { titles: false } } }, today });
    expect(LN.schedule.mock.calls.flatMap((c) => c[0].notifications).find((n) => n.id === 3).body).toBe('Focus session');
    LN.schedule.mockClear();
    await syncReminders({ ...data(), today });
    expect(LN.schedule.mock.calls.flatMap((c) => c[0].notifications).find((n) => n.id === 3).body).toBe('Last time: Halfway.');
  });

  it('the buttons of Start and of the session are registered with the others', async () => {
    vi.resetModules(); // a fresh module, so the action types are registered again
    const fresh = await import('../../src/reminders.js');
    await fresh.syncReminders(data());
    const types = LN.registerActionTypes.mock.calls[0][0].types;
    expect(types.map((t) => t.id)).toEqual(['FLOW_BLOCK', 'FLOW_BLOCK_START', 'FLOW_UNDO', 'FLOW_SESSION', 'FLOW_SESSION_PAUSED', 'FLOW_SESSION_PAUSED_NOTE', 'FLOW_SESSION_FITS']);
    expect(types[1].actions.map((a) => a.title)).toEqual(['Start', '✓ Mark done', 'Snooze 10 min']);
  });

  it('with reminders turned off the session notification is still posted; without permission it is not', async () => {
    setReminderPrefs({ enabled: false, minutes: 5, events: true });
    await syncReminders({ ...data(), today: { now: Date.now(), can, session } });
    // The session's notification, and its replacement set for until.
    expect(LN.schedule.mock.calls.flatMap((c) => c[0].notifications).map((n) => [n.id, Boolean(n.schedule)])).toEqual([[3, false], [3, true]]);
    vi.clearAllMocks();
    LN.getPending.mockResolvedValue({ notifications: [] });
    LN.checkPermissions.mockResolvedValue({ display: 'denied' });
    await syncReminders({ ...data(), today: { now: Date.now(), can, session } });
    expect(LN.schedule).not.toHaveBeenCalled();
    setReminderPrefs({ enabled: true, minutes: 5, events: true });
  });

  it('Done on the session notification marks it done and offers undo as Mark done does', async () => {
    api.post.mockResolvedValue({ journal: { id: 'j9', summary: 'Marked “Deep work” done after 40 min', undoable: true } });
    await tapAction()('session_done', { id: 3, title: 'Deep work · until 16:00', extra: { flow: true, kind: 'session', sessionId: 's1', until: Date.now() + H, session } });
    expect(api.post).toHaveBeenCalledWith('/focus/complete', { session_id: 's1' });
    expect(LN.schedule.mock.calls.at(-1)[0].notifications[0]).toMatchObject({ id: 2, title: 'Marked “Deep work” done after 40 min', actionTypeId: 'FLOW_UNDO' });
  });

  it('Note on the paused session notification hands on what was typed there (8a)', async () => {
    api.post.mockResolvedValue({ id: 'c1', journal: null });
    await tapAction()('session_note', { id: 3, title: 'Deep work · paused since 15:00', extra: { flow: true, kind: 'session', sessionId: 's1', until: Date.now() + H, session } }, 'Halfway through.');
    expect(api.post).toHaveBeenCalledWith('/checkpoints', { id: expect.stringMatching(/^[0-9a-f]{32}$/), session_id: 's1', text: 'Halfway through.', source: 'phone' });
  });
});

// A1 (7a): on a server with nudges the alarms are what Flow will say (GET /nudges/pending), with its
// buttons; the page's own calculation is the fallback for an older server only.
describe('alarms from what Flow will say (a server from 7a on)', () => {
  const can = { undo: true, reset: true, take: true, focus: true, nudges: true };
  const nudge = (id, over = {}) => ({
    id, kind: 'start', level: 1, status: 'pending', subject: { type: 'task', id: 'a', title: 'Deep work' }, title: 'A good time to start',
    body: 'Something with a date is best started now.', detail: '‘Deep work’ is due Friday 12 PM. Starting now leaves room to spare.',
    actions: [{ verb: 'start', title: 'Start' }, { verb: 'not_now', title: 'Not now' }, { verb: 'done', title: 'Done' }],
    due_at: Date.now() + H, expires_at: Date.now() + 4 * H, reason: [], ...over,
  });
  const newer = (nudges) => ({ ...data(), today: { now: Date.now(), can, session: null }, nudges });
  const pending = (list) => ({ now: Date.now(), alarms: true, lead_minutes: 5, nudges: list });
  const alarm = { id: 77, title: 'A good time to start', extra: { flow: true, kind: 'nudge', nudgeId: 'n1', verbs: ['start', 'not_now', 'done'], title: 'A good time to start' } };
  const reply = (over = {}) => ({ ok: true, already: false, said: 'OK.', nudge: { ...nudge('n1'), status: 'answered', actions: [] }, journal: null, ...over });
  const shown = () => LN.schedule.mock.calls.flatMap((c) => c[0].notifications);

  it('with the server\'s list, the page\'s own calculation is not used, and old snoozes go', async () => {
    LN.getPending.mockResolvedValue({ notifications: [{ id: 11 }, { id: 12, extra: { snoozed: true } }, { id: 1 }] });
    await syncReminders(newer(pending([nudge('n1'), nudge('n2', { kind: 'last_call', level: 3, title: 'The last moment to start', actions: [{ verb: 'start', title: 'Start' }, { verb: 'let_slip', title: 'Let it slip' }], due_at: Date.now() + 2 * H })])));
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: 11 }, { id: 12 }] });
    expect(shown().map((n) => [n.title, n.channelId, n.actionTypeId])).toEqual([
      ['A good time to start', 'flow-reminders', 'FLOW_NUDGE_TASK'],
      ['The last moment to start', 'flow-urgent', 'FLOW_NUDGE_CALL'],
    ]);
    expect(shown().some((n) => n.title.startsWith('Up next:'))).toBe(false);
  });

  it('review L1: the titles switch of the settings applies to the nudge alarms: off, the body that names nothing', async () => {
    await syncReminders({ ...newer(pending([nudge('n1')])), settings: { notify: { homeAssistant: { titles: false } } } });
    expect(shown().map((n) => n.body)).toEqual(['Something with a date is best started now.']);
    LN.schedule.mockClear();
    await syncReminders(newer(pending([nudge('n1')])));
    expect(shown().map((n) => n.body)).toEqual(['‘Deep work’ is due Friday 12 PM. Starting now leaves room to spare.']);
  });

  it('without it (an older server), the page\'s own calculation, unchanged', async () => {
    await syncReminders({ ...data(), today: { now: Date.now(), can: { ...can, nudges: undefined }, session: null }, nudges: pending([nudge('n1')]) });
    expect(shown().map((n) => n.title)).toEqual(['Up next: Deep work', 'Dentist']);
  });

  it('a newer server whose list could not be read keeps the alarms it set and adds none of the page\'s own', async () => {
    LN.getPending.mockResolvedValue({ notifications: [{ id: 11 }, { id: 70, extra: { flow: true, kind: 'nudge', nudgeId: 'n1' } }] });
    await syncReminders(newer(null));
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: 11 }] });
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('Fixed dates is a channel of its own, and the nudge buttons are registered with the others', async () => {
    vi.resetModules();
    const fresh = await import('../../src/reminders.js');
    await fresh.syncReminders(newer(pending([nudge('n1')])));
    expect(LN.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: 'flow-urgent', name: 'Fixed dates', importance: 5 }));
    const types = LN.registerActionTypes.mock.calls.at(-1)[0].types.map((t) => t.id);
    expect(types).toEqual(['FLOW_BLOCK', 'FLOW_BLOCK_START', 'FLOW_UNDO', 'FLOW_SESSION', 'FLOW_SESSION_PAUSED', 'FLOW_SESSION_PAUSED_NOTE', 'FLOW_SESSION_FITS', 'FLOW_NUDGE_TASK', 'FLOW_NUDGE_ACK', 'FLOW_NUDGE_CALL', 'FLOW_NUDGE_RISK', 'FLOW_NUDGE_WAIT']);
    await fresh.syncReminders(newer(pending([nudge('n1')])));
    expect(LN.registerActionTypes).toHaveBeenCalledTimes(2); // once each, not on every sync
  });

  it('Not now posts the answer and shows what Flow said in one quiet notification that replaces itself', async () => {
    const said = "OK. I'll say it once more at 3:25 PM, the last moment that keeps Friday.";
    api.post.mockResolvedValue(reply({ said }));
    const refreshed = vi.fn();
    window.addEventListener('flow:refresh', refreshed, { once: true });
    await tapAction()('not_now', alarm);
    expect(api.post).toHaveBeenCalledWith('/nudges/answer', { id: 'n1', verb: 'not_now', via: 'phone' });
    expect(shown()).toEqual([expect.objectContaining({ id: 4, channelId: 'flow-quiet', title: 'A good time to start', body: said, autoCancel: true })]);
    expect(refreshed).toHaveBeenCalled();
    await tapAction()('let_slip', { ...alarm, extra: { ...alarm.extra, verbs: ['start', 'let_slip'] } });
    expect(shown().map((n) => n.id)).toEqual([4, 4]);
  });

  it('It\'s here on a follow-up (8b) posts the nudge\'s id and the verb, once, and shows what Flow said; Ask in a week the same', async () => {
    const followUp = { id: 78, title: 'A follow-up you asked for', extra: { flow: true, kind: 'nudge', nudgeId: 'f1', verbs: ['arrived', 'later'], title: 'A follow-up you asked for' } };
    api.post.mockResolvedValue(reply({ said: 'OK. ‘Report’ no longer waits.', journal: { id: 'j2', summary: '‘Report’ no longer waits', undoable: true } }));
    await tapAction()('arrived', followUp);
    expect(api.post.mock.calls).toEqual([['/nudges/answer', { id: 'f1', verb: 'arrived', via: 'phone' }]]);
    expect(shown()).toEqual([expect.objectContaining({ id: 4, channelId: 'flow-quiet', title: 'A follow-up you asked for', body: 'OK. ‘Report’ no longer waits.' })]);
    vi.clearAllMocks();
    api.post.mockResolvedValue(reply({ said: "OK. I'll ask on Wednesday 23 December." }));
    await tapAction()('later', followUp);
    expect(api.post.mock.calls).toEqual([['/nudges/answer', { id: 'f1', verb: 'later', via: 'phone' }]]);
    expect(shown().map((n) => n.body)).toEqual(["OK. I'll ask on Wednesday 23 December."]);
  });

  it('Start from a nudge starts the session and the session\'s notification takes over: nothing more is shown', async () => {
    api.post.mockResolvedValue(reply({ said: 'Started ‘Deep work’.', session: { id: 's1' }, journal: { id: 'j1', summary: 'Started', undoable: true } }));
    await tapAction()('start', alarm);
    expect(api.post).toHaveBeenCalledWith('/nudges/answer', { id: 'n1', verb: 'start', via: 'phone' });
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('Done offers undo; OK shows nothing more', async () => {
    api.post.mockResolvedValue(reply({ said: '‘Deep work’ is done.', journal: { id: 'j1', summary: '‘Deep work’ marked done', undoable: true } }));
    await tapAction()('done', alarm);
    expect(shown()).toEqual([expect.objectContaining({ id: 2, title: '‘Deep work’ marked done', actionTypeId: 'FLOW_UNDO' })]);
    vi.clearAllMocks();
    api.post.mockResolvedValue(reply());
    await tapAction()('ack', { ...alarm, extra: { ...alarm.extra, verbs: ['ack'] } });
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('Done whose offer to undo cannot be shown is still answered; an alarm that names no buttons posts nothing', async () => {
    api.post.mockResolvedValue(reply({ journal: { id: 'j1', summary: '‘Deep work’ marked done', undoable: true } }));
    LN.schedule.mockRejectedValue(new Error('notifications blocked'));
    await expect(tapAction()('done', alarm)).resolves.toBeUndefined();
    expect(api.post).toHaveBeenCalledOnce();
    await tapAction()('done', { ...alarm, extra: { flow: true, kind: 'nudge', nudgeId: 'n1' } });
    expect(api.post).toHaveBeenCalledOnce();
  });

  it('without channels or action buttons, the alarms are still set', async () => {
    vi.resetModules(); // a fresh module, so the channels are set up again
    const fresh = await import('../../src/reminders.js');
    LN.createChannel.mockRejectedValue(new Error('not supported before Android 8'));
    LN.registerActionTypes.mockRejectedValue(new Error('not implemented'));
    await fresh.syncReminders(newer(pending([nudge('n1')])));
    expect(LN.createChannel).toHaveBeenCalledWith(expect.objectContaining({ id: 'flow-urgent' }));
    expect(shown().map((n) => n.title)).toEqual(['A good time to start']);
  });

  it('an alarm for a nudge that no longer applies says so plainly and changes nothing', async () => {
    api.post.mockResolvedValue(reply({ said: 'That one no longer applies.', nudge: { ...nudge('n1'), status: 'withdrawn', actions: [] } }));
    await tapAction()('not_now', alarm);
    expect(shown()).toEqual([expect.objectContaining({ id: 4, body: 'That one no longer applies.' })]);
    vi.clearAllMocks();
    // Gone from the server altogether (pruned), or its task closed since: the same sentence, and nothing was changed.
    api.post.mockRejectedValueOnce(Object.assign(new Error('Nudge not found'), { status: 404, code: 'not_found' }));
    await tapAction()('not_now', alarm);
    api.post.mockRejectedValueOnce(Object.assign(new Error('That task is done'), { status: 409, code: 'task_closed' }));
    await tapAction()('done', alarm);
    expect(shown().map((n) => n.body)).toEqual(['That one no longer applies. Nothing was changed.', 'That one no longer applies. Nothing was changed.']);
  });

  it('offline says so and changes nothing; another refusal is said in the server\'s words', async () => {
    api.post.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const refreshed = vi.fn();
    window.addEventListener('flow:refresh', refreshed, { once: true });
    await tapAction()('not_now', alarm);
    api.post.mockRejectedValueOnce(Object.assign(new Error('A session is already running'), { status: 409, code: 'invalid_transition' }));
    await tapAction()('start', alarm);
    expect(shown().map((n) => [n.id, n.body])).toEqual([[4, 'Flow could not reach your server. Nothing was changed.'], [4, 'A session is already running']]);
    expect(refreshed).toHaveBeenCalled();
  });

  it('tapping the alarm itself, or a button it does not offer, posts nothing; a notice that cannot be shown is let go', async () => {
    await tapAction()('tap', alarm);
    await tapAction()('let_slip', alarm);
    expect(api.post).not.toHaveBeenCalled();
    api.post.mockResolvedValue(reply({ said: 'OK. Nothing more about this today.' }));
    LN.schedule.mockRejectedValue(new Error('blocked'));
    await expect(tapAction()('not_now', alarm)).resolves.toBeUndefined();
  });

  it('a minutes-before that was not five is handed to the server once; five, or an older server, sends nothing', async () => {
    setReminderPrefs({ enabled: true, minutes: 10, events: true });
    api.put.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await syncReminders(newer(pending([])));
    await syncReminders(newer(pending([])));
    await syncReminders(newer(pending([])));
    expect(api.put.mock.calls).toEqual([['/profile', { values: { 'nudge.lead_minutes': 10 } }], ['/profile', { values: { 'nudge.lead_minutes': 10 } }]]);
    localStorage.removeItem('flow_lead_handed');
    api.put.mockRejectedValueOnce(Object.assign(new Error('Invalid'), { status: 400 }));
    await syncReminders(newer(pending([])));
    await syncReminders(newer(pending([])));
    expect(api.put).toHaveBeenCalledTimes(3);
    localStorage.removeItem('flow_lead_handed');
    await syncReminders(data());
    setReminderPrefs({ enabled: true, minutes: 5, events: true });
    await syncReminders(newer(pending([])));
    expect(api.put).toHaveBeenCalledTimes(3);
  });
});

describe('the phone says which alarms it holds (a server from 7b on)', () => {
  const can = { undo: true, reset: true, take: true, focus: true, nudges: true };
  const nudge = (id, over = {}) => ({
    id, kind: 'start', level: 1, status: 'pending', subject: { type: 'task', id: 'a', title: 'Deep work' }, title: 'A good time to start',
    body: 'b', detail: 'd', actions: [{ verb: 'start', title: 'Start' }, { verb: 'not_now', title: 'Not now' }, { verb: 'done', title: 'Done' }],
    due_at: Date.now() + H, expires_at: Date.now() + 4 * H, reason: [], ...over,
  });
  const newer = (nudges) => ({ ...data(), today: { now: Date.now(), can, session: null }, nudges });
  const pending = (list, alarms = true) => ({ now: Date.now(), alarms, lead_minutes: 5, nudges: list });
  const reports = () => api.post.mock.calls.filter(([path]) => path === '/nudges/alarms');

  it('the set is posted when it changed and not otherwise', async () => {
    api.post.mockResolvedValue({ ok: true, drop: [] });
    await syncReminders(newer(pending([nudge('n2'), nudge('n1', { due_at: Date.now() + 2 * H })])));
    expect(reports()).toHaveLength(1);
    const [, { device, ids }] = reports()[0];
    expect(device).toMatch(/^[a-z0-9]{8,32}$/);
    expect(ids).toEqual(['n1', 'n2']);
    await syncReminders(newer(pending([nudge('n1', { due_at: Date.now() + 2 * H }), nudge('n2')])));
    expect(reports()).toHaveLength(1);
    await syncReminders(newer(pending([nudge('n1')])));
    expect(reports().map(([, body]) => body)).toEqual([{ device, ids: ['n1', 'n2'] }, { device, ids: ['n1'] }]);
    // The device id is made once and kept.
    expect(localStorage.getItem('flow_device')).toBe(device);
  });

  it('alarms false: every nudge alarm is cancelled and an empty set is posted once', async () => {
    api.post.mockResolvedValue({ ok: true, drop: [] });
    await syncReminders(newer(pending([nudge('n1')])));
    LN.getPending.mockResolvedValue({ notifications: [{ id: 70, extra: { flow: true, kind: 'nudge', nudgeId: 'n1', sig: 'x' } }] });
    await syncReminders(newer(pending([nudge('n1')], false)));
    await syncReminders(newer(pending([nudge('n1')], false)));
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: 70 }] });
    expect(reports().map(([, body]) => body.ids)).toEqual([['n1'], []]);
  });

  it('the channel off again (alarms true): the alarms come back at the next sync and the set is told', async () => {
    api.post.mockResolvedValue({ ok: true, drop: [] });
    await syncReminders(newer(pending([nudge('n1')], false)));
    expect(LN.schedule).not.toHaveBeenCalled();
    await syncReminders(newer(pending([nudge('n1')])));
    expect(LN.schedule.mock.calls.flatMap((c) => c[0].notifications).map((n) => n.extra.nudgeId)).toEqual(['n1']);
    expect(reports().map(([, body]) => body.ids)).toEqual([[], ['n1']]);
  });

  it('drop cancels', async () => {
    api.post.mockResolvedValue({ ok: true, drop: ['n2'] });
    await syncReminders(newer(pending([nudge('n1'), nudge('n2', { due_at: Date.now() + 2 * H })])));
    const n2 = LN.schedule.mock.calls.flatMap((c) => c[0].notifications).find((n) => n.extra.nudgeId === 'n2').id;
    expect(LN.cancel).toHaveBeenLastCalledWith({ notifications: [{ id: n2 }] });
    // What it holds now is what it reported, less the dropped: the same list again posts nothing more.
    api.post.mockResolvedValue({ ok: true, drop: [] });
    await syncReminders(newer(pending([nudge('n1')])));
    expect(reports()).toHaveLength(1);
  });

  it('no connection: posted at the next sync; an older server (404) is not asked again until the set changes', async () => {
    api.post.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await syncReminders(newer(pending([nudge('n1')])));
    api.post.mockResolvedValue({ ok: true, drop: [] });
    await syncReminders(newer(pending([nudge('n1')])));
    expect(reports()).toHaveLength(2);
    localStorage.removeItem('flow_alarms_reported');
    api.post.mockRejectedValue(Object.assign(new Error('Not found'), { status: 404 }));
    await syncReminders(newer(pending([nudge('n1')])));
    await syncReminders(newer(pending([nudge('n1')])));
    expect(reports()).toHaveLength(3);
  });

  it('nothing is reported to an older server without nudges, nor when the list could not be read; reminders off or no permission: none held', async () => {
    api.post.mockResolvedValue({ ok: true, drop: [] });
    await syncReminders(data());
    await syncReminders(newer(null));
    expect(reports()).toHaveLength(0);
    setReminderPrefs({ enabled: false, minutes: 5, events: true });
    await syncReminders({ ...newer(pending([nudge('n1')])), today: { now: Date.now(), can: { ...can, focus: false }, session: null } });
    expect(reports().map(([, body]) => body.ids)).toEqual([[]]);
    setReminderPrefs({ enabled: true, minutes: 5, events: true });
    localStorage.removeItem('flow_alarms_reported');
    LN.checkPermissions.mockResolvedValue({ display: 'denied' });
    await syncReminders(newer(pending([nudge('n1')])));
    expect(reports().map(([, body]) => body.ids)).toEqual([[], []]);
  });
});
