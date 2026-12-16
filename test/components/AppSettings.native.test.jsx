// The Reminders section, as rendered inside the Android app.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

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
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: LN }));
const native = vi.hoisted(() => ({ isNative: true, forgetPlan: vi.fn() }));
vi.mock('../../src/native.js', () => native);

const { default: AppSettings } = await import('../../src/AppSettings.jsx');
const { getReminderPrefs, setReminderPrefs } = await import('../../src/reminders.js');

const snapshot = {
  tasks: [{ id: 'a', title: 'Deep work', status: 'todo' }],
  schedule: { blocks: [{ task_id: 'a', start_ts: Date.now() + 3600e3, end_ts: Date.now() + 7200e3 }] },
  events: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  LN.checkPermissions.mockResolvedValue({ display: 'granted' });
  LN.requestPermissions.mockResolvedValue({ display: 'granted' });
  LN.getPending.mockResolvedValue({ notifications: [] });
  for (const fn of [LN.cancel, LN.schedule, LN.createChannel, LN.registerActionTypes]) fn.mockResolvedValue();
  localStorage.setItem('flow_reminders_asked', '1');
});

const setup = () => {
  const notify = vi.fn();
  render(<AppSettings notify={notify} />);
  return { notify };
};

describe('<AppSettings> reminders on Android — happy paths', () => {
  it('shows the reminder settings with their defaults', () => {
    setup();
    expect(screen.getByRole('heading', { name: '🔔 Reminders' })).toBeInTheDocument();
    expect(screen.getByLabelText('Remind me before blocks')).toBeChecked();
    expect(screen.getByLabelText('Also before calendar events')).toBeChecked();
    expect(screen.getByLabelText('Minutes before')).toHaveValue('5');
  });

  it('changing the lead time saves it and re-plans reminders from the last data', async () => {
    localStorage.setItem('flow_snapshot', JSON.stringify(snapshot));
    const { notify } = setup();
    await userEvent.selectOptions(screen.getByLabelText('Minutes before'), '15');
    expect(getReminderPrefs().minutes).toBe(15);
    expect(notify).toHaveBeenCalledWith('Reminders updated');
    await waitFor(() => expect(LN.schedule).toHaveBeenCalled());
    const [n] = LN.schedule.mock.calls[0][0].notifications;
    expect(snapshot.schedule.blocks[0].start_ts - n.schedule.at.getTime()).toBe(15 * 60 * 1000);
  });

  it('turning off event reminders saves it', async () => {
    const { notify } = setup();
    await userEvent.click(screen.getByLabelText('Also before calendar events'));
    expect(getReminderPrefs().events).toBe(false);
    expect(notify).toHaveBeenCalledWith('Reminders updated');
  });

  it('turning reminders off disables the other options', async () => {
    const { notify } = setup();
    await userEvent.click(screen.getByLabelText('Remind me before blocks'));
    expect(getReminderPrefs().enabled).toBe(false);
    expect(notify).toHaveBeenCalledWith('Reminders off');
    expect(screen.getByLabelText('Minutes before')).toBeDisabled();
    expect(screen.getByLabelText('Also before calendar events')).toBeDisabled();
  });

  it('sends a test notification', async () => {
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Send test notification' }));
    await waitFor(() => expect(LN.schedule).toHaveBeenCalled());
    expect(LN.schedule.mock.calls[0][0].notifications[0]).toMatchObject({ id: 1, title: 'Flow reminders are on' });
  });
});

describe('<AppSettings> reminders on Android — unhappy paths', () => {
  it('turning reminders on with notifications blocked explains and stays off', async () => {
    setReminderPrefs({ enabled: false, minutes: 5, events: true });
    LN.checkPermissions.mockResolvedValue({ display: 'denied' });
    const { notify } = setup();
    await userEvent.click(screen.getByLabelText('Remind me before blocks'));
    expect(notify).toHaveBeenCalledWith('Notifications are blocked — allow them in Android settings');
    expect(getReminderPrefs().enabled).toBe(false);
    expect(screen.getByLabelText('Remind me before blocks')).not.toBeChecked();
  });

  it('the test notification is not sent when notifications are blocked', async () => {
    LN.checkPermissions.mockResolvedValue({ display: 'denied' });
    const { notify } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Send test notification' }));
    expect(notify).toHaveBeenCalledWith('Notifications are blocked — allow them in Android settings');
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('a broken notification plugin is treated as blocked, not a crash', async () => {
    setReminderPrefs({ enabled: false, minutes: 5, events: true });
    LN.checkPermissions.mockRejectedValue(new Error('Not implemented on this device'));
    const { notify } = setup();
    await userEvent.click(screen.getByLabelText('Remind me before blocks'));
    expect(notify).toHaveBeenCalledWith('Notifications are blocked — allow them in Android settings');
    await userEvent.click(screen.getByRole('button', { name: 'Send test notification' }));
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it('a failed test notification says why', async () => {
    LN.schedule.mockRejectedValue(new Error('Exact alarms are not allowed'));
    const { notify } = setup();
    await userEvent.click(screen.getByRole('button', { name: 'Send test notification' }));
    await waitFor(() => expect(notify).toHaveBeenCalledWith("Couldn't send a test notification: Exact alarms are not allowed"));
  });
});

describe('<AppSettings> leaving the server on Android', () => {
  it('switch server / sign out empties the widget and cancels reminders before forgetting the server', async () => {
    localStorage.setItem('flow_server_url', 'https://flow.example.com');
    localStorage.setItem('flow_snapshot', JSON.stringify(snapshot));
    vi.stubGlobal('location', { ...window.location, replace: vi.fn() });
    vi.stubGlobal('fetch', vi.fn());
    const seen = [];
    native.forgetPlan.mockImplementation(async () => { seen.push(localStorage.getItem('flow_server_url')); });
    setup();
    await userEvent.click(screen.getByRole('button', { name: 'Switch server / sign out' }));
    await waitFor(() => expect(window.location.replace).toHaveBeenCalledWith('/'));
    expect(seen).toEqual(['https://flow.example.com']);
    expect(localStorage.getItem('flow_server_url')).toBeNull();
    vi.unstubAllGlobals();
  });
});

// A1 (7a): on a server with nudges the server says when (its lead, handed over once by the sync):
// the phone's "minutes before" is shown only against an older server.
describe('<AppSettings> reminders against a server with nudges', () => {
  it('minutes before is shown only against an older server', () => {
    localStorage.setItem('flow_snapshot', JSON.stringify({ ...snapshot, today: { can: { nudges: true } } }));
    const { unmount } = render(<AppSettings notify={vi.fn()} />);
    expect(screen.queryByLabelText('Minutes before')).toBeNull();
    expect(screen.getByText(/when Flow has something worth saying/)).toBeInTheDocument();
    expect(screen.getByLabelText('Also before calendar events')).toBeInTheDocument();
    unmount();
    localStorage.setItem('flow_snapshot', JSON.stringify({ ...snapshot, today: { can: { focus: true } } }));
    const { unmount: again } = render(<AppSettings notify={vi.fn()} />);
    expect(screen.getByLabelText('Minutes before')).toHaveValue('5');
    again();
    // A saved load that cannot be read is no newer server.
    localStorage.setItem('flow_snapshot', '{broken');
    render(<AppSettings notify={vi.fn()} />);
    expect(screen.getByLabelText('Minutes before')).toBeInTheDocument();
  });
});

// A4 (7b): while Home Assistant delivers (the last load's `nudges.alarms` is false) the phone sets no
// alarm of its own, and says so in one line.
describe('<AppSettings> while Home Assistant delivers', () => {
  it('one line says so; with the phone\'s own alarms, or an older server, there is none', () => {
    const line = "Home Assistant delivers Flow's reminders on this phone.";
    localStorage.setItem('flow_snapshot', JSON.stringify({ ...snapshot, today: { can: { nudges: true } }, nudges: { alarms: false, nudges: [] } }));
    const { unmount } = render(<AppSettings notify={vi.fn()} />);
    expect(screen.getByText(line)).toBeInTheDocument();
    unmount();
    for (const snap of [{ ...snapshot, today: { can: { nudges: true } }, nudges: { alarms: true, nudges: [] } }, { ...snapshot, today: { can: { nudges: true } }, nudges: null }, snapshot]) {
      localStorage.setItem('flow_snapshot', JSON.stringify(snap));
      const { unmount: done } = render(<AppSettings notify={vi.fn()} />);
      expect(screen.queryByText(line)).toBeNull();
      done();
    }
  });
});
