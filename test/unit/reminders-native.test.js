// syncReminders / reminder actions with the Capacitor plugin and the API faked.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const LN = vi.hoisted(() => ({
  checkPermissions: vi.fn(),
  requestPermissions: vi.fn(),
  getPending: vi.fn(),
  cancel: vi.fn(),
  schedule: vi.fn(),
  createChannel: vi.fn(),
  registerActionTypes: vi.fn(),
  addListener: vi.fn(),
}));
const api = vi.hoisted(() => ({ patch: vi.fn() }));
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
  vi.clearAllMocks();
  LN.checkPermissions.mockResolvedValue({ display: 'granted' });
  LN.requestPermissions.mockResolvedValue({ display: 'granted' });
  LN.getPending.mockResolvedValue({ notifications: [] });
  for (const fn of [LN.cancel, LN.schedule, LN.createChannel, LN.registerActionTypes]) fn.mockResolvedValue();
});

/** Registers the action listener and returns a function that simulates tapping an action. */
function tapAction() {
  listenForReminderActions();
  const handler = LN.addListener.mock.calls.at(-1)[1];
  return (actionId, notification) => handler({ actionId, notification });
}

describe('syncReminders — happy paths', () => {
  it('replaces old reminders with new ones, keeping snoozes and the test notification', async () => {
    LN.getPending.mockResolvedValue({ notifications: [{ id: 11 }, { id: 12, extra: { snoozed: true } }, { id: 1 }] });
    await syncReminders(data());
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: 11 }] });
    const scheduled = LN.schedule.mock.calls[0][0].notifications;
    expect(scheduled.map((n) => n.title)).toEqual(['Up next: Deep work', 'Dentist']);
    expect(scheduled[0].actionTypeId).toBe('FLOW_BLOCK');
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
    expect(LN.createChannel).toHaveBeenCalledOnce();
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
