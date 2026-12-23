import { describe, it, expect } from 'vitest';
import { buildReminders, getReminderPrefs, setReminderPrefs } from '../../src/reminders.js';
import { fmtWhen } from '@flow/utils.js';

const H = 60 * 60 * 1000;
const MIN = 60 * 1000;
const NOW = Date.UTC(2030, 0, 7, 8);

const data = {
  tasks: [{ id: 'a', title: 'Deep work', status: 'todo' }],
  schedule: { blocks: [
    { task_id: 'a', start_ts: NOW + H, end_ts: NOW + 2 * H },
    { task_id: 'a', start_ts: NOW + 3 * MIN, end_ts: NOW + 30 * MIN }, // too soon to remind
    { task_id: 'a', start_ts: NOW + 72 * H, end_ts: NOW + 73 * H }, // beyond 48h
  ] },
  events: [{ id: 'e', title: 'Dentist', start_ts: NOW + 3 * H, end_ts: NOW + 4 * H, all_day: 0 }],
};

describe('buildReminders', () => {
  it('schedules a reminder N minutes before each upcoming block and event', () => {
    const out = buildReminders(data, { enabled: true, minutes: 10, events: true }, NOW);
    expect(out.map((n) => [n.title, n.schedule.at.getTime()])).toEqual([
      ['Up next: Deep work', NOW + H - 10 * MIN],
      ['Dentist', NOW + 3 * H - 10 * MIN],
    ]);
  });

  it('task reminders get Done/Snooze actions and carry the task id', () => {
    const [taskN, eventN] = buildReminders(data, { enabled: true, minutes: 5, events: true }, NOW);
    expect(taskN.actionTypeId).toBe('FLOW_BLOCK');
    expect(taskN.extra).toMatchObject({ flow: true, kind: 'task', taskId: 'a' });
    expect(eventN.actionTypeId).toBeUndefined();
    expect(taskN.body).toMatch(/60 min focus block/);
  });

  it('can skip events', () => {
    const out = buildReminders(data, { enabled: true, minutes: 5, events: false }, NOW);
    expect(out.map((n) => n.title)).toEqual(['Up next: Deep work']);
  });

  it('ids are stable across rebuilds so re-scheduling replaces, not duplicates', () => {
    const a = buildReminders(data, { enabled: true, minutes: 5, events: true }, NOW).map((n) => n.id);
    const b = buildReminders(data, { enabled: true, minutes: 5, events: true }, NOW + MIN).map((n) => n.id);
    expect(a).toEqual(b);
  });
});

describe('buildReminders with breaks (a server from P4 on)', () => {
  const prefs = { enabled: true, minutes: 5, events: true };
  const shaped = {
    tasks: [{ id: 'a', title: 'Deep work', status: 'todo' }, { id: 'b', title: 'Email', status: 'todo' }],
    schedule: {
      blocks: [
        { task_id: 'a', start_ts: NOW + H, end_ts: NOW + 3.5 * H },
        { task_id: 'b', start_ts: NOW + 4.25 * H, end_ts: NOW + 4.75 * H },
      ],
      shape: [{ kind: 'recovery', start_ts: NOW + 3.5 * H, end_ts: NOW + 4.25 * H, task_id: 'a' }],
    },
    events: [],
  };

  it('no reminder is set for a break', () => {
    const out = buildReminders(shaped, prefs, NOW);
    expect(out.map((n) => n.title)).toEqual(['Up next: Deep work', 'Up next: Email']);
    expect(out.some((n) => n.extra.kind === 'break')).toBe(false);
  });

  it('the block after a break is announced as before', () => {
    const [, after] = buildReminders(shaped, prefs, NOW);
    expect(after.schedule.at.getTime()).toBe(NOW + 4.25 * H - 5 * MIN);
    expect(after.actionTypeId).toBe('FLOW_BLOCK');
    expect(after.extra).toMatchObject({ kind: 'task', taskId: 'b' });
  });

  it('a short block is not called a focus block', () => {
    const [long, short] = buildReminders(shaped, prefs, NOW);
    expect(long.body).toMatch(/150 min focus block$/);
    expect(short.body).toMatch(/· 30 min$/);
  });
});

describe('reminder prefs', () => {
  it('defaults, persists and survives corrupt storage', () => {
    expect(getReminderPrefs()).toEqual({ enabled: true, minutes: 5, events: true });
    setReminderPrefs({ enabled: false, minutes: 15, events: false });
    expect(getReminderPrefs()).toEqual({ enabled: false, minutes: 15, events: false });
    localStorage.setItem('flow_reminders', '{not json');
    expect(getReminderPrefs().minutes).toBe(5);
  });
});

describe('buildReminders and the dates owed (a server from P5 on)', () => {
  const prefs = { enabled: true, minutes: 5, events: true };
  const ob = (over) => ({ type: 'task', id: 'a', title: 'Deep work', deadline_ts: NOW + 26 * H, deadline_kind: 'hard', state: 'protected', ...over });
  const at = (ts) => fmtWhen(ts, NOW + H);
  const body = (obligations) => buildReminders({ ...data, today: { obligations } }, prefs, NOW)[0].body;

  it('a task with a hard date says by when it must be done; a soft one only when it is due', () => {
    expect(body([ob()])).toMatch(new RegExp(`focus block · must be done by ${at(NOW + 26 * H)}$`));
    expect(body([ob({ deadline_kind: 'soft' })])).toMatch(new RegExp(`focus block · due ${at(NOW + 26 * H)}$`));
  });

  it('a notification set for later never says "start now": the state it would rest on is the one read now', () => {
    for (const state of ['due_to_start', 'at_risk', 'behind', 'protected', 'later']) {
      expect(body([ob({ state })])).not.toMatch(/start now/);
      expect(body([ob({ state })])).toMatch(new RegExp(`must be done by ${at(NOW + 26 * H)}$`));
    }
  });

  it('a date that has passed when the notification shows is not said', () => {
    // Shown at NOW + H - 5 min (five minutes before the block).
    for (const deadline of [NOW - H, NOW + H - 6 * MIN, NOW + H - 5 * MIN]) expect(body([ob({ deadline_ts: deadline, state: 'behind' })])).toMatch(/focus block$/);
    expect(body([ob({ deadline_ts: NOW + H - 4 * MIN })])).toMatch(/must be done by/);
  });

  it('property: no scheduled body says "start now" or names a date at or before the moment it shows', () => {
    const states = ['protected', 'due_to_start', 'at_risk', 'behind', 'later', undefined];
    for (let d = -48; d <= 96; d += 1) {
      for (const [i, state] of states.entries()) {
        const deadline = NOW + d * H + (i - 2) * 7 * MIN;
        const [n] = buildReminders({ ...data, today: { obligations: [ob({ deadline_ts: deadline, state, deadline_kind: i % 2 ? 'soft' : 'hard' })] } }, prefs, NOW);
        expect(n.body).not.toMatch(/start now/);
        if (/must be done by|due /.test(n.body)) expect(deadline).toBeGreaterThan(n.schedule.at.getTime());
        else expect(deadline).toBeLessThanOrEqual(n.schedule.at.getTime());
      }
    }
  });

  it('events, tasks without a date, and an older server are as before', () => {
    const [task, event] = buildReminders({ ...data, today: { obligations: [ob({ id: 'other' }), ob({ deadline_ts: null })] } }, prefs, NOW);
    expect(task.body).toMatch(/focus block$/);
    expect(event.body).not.toMatch(/must|due/);
    expect(buildReminders({ ...data, today: { obligations: [ob({ id: 'e' })] } }, prefs, NOW)[1].body).not.toMatch(/must|due/);
    expect(buildReminders({ ...data, today: null }, prefs, NOW)[0].body).toMatch(/focus block$/);
  });
});

describe('buildReminders and a focus session (a server from 6b on)', () => {
  const can = { undo: true, reset: true, take: true, focus: true };
  const withSession = (session, over = {}) => ({
    ...data,
    tasks: [...data.tasks, { id: 'b', title: 'Expenses', status: 'todo' }],
    schedule: { blocks: [
      { task_id: 'b', start_ts: NOW + 30 * MIN, end_ts: NOW + 90 * MIN }, // starts inside the session
      { task_id: 'a', start_ts: NOW + 5 * H, end_ts: NOW + 6 * H }, // the session's own task, later
      { task_id: 'b', start_ts: NOW + 7 * H, end_ts: NOW + 8 * H }, // after it
    ] },
    events: [{ id: 'e', title: 'Dentist', start_ts: NOW + H, end_ts: NOW + 2 * H, all_day: 0 }], // inside: still announced
    today: { now: NOW, can, session, ...over },
  });
  const running = { id: 's1', task_id: 'a', title: 'Deep work', state: 'running', until: NOW + 2 * H };
  const titles = (d) => buildReminders(d, { enabled: true, minutes: 5, events: true }, NOW).map((n) => [n.title, n.schedule.at.getTime() + 5 * MIN]);

  it('no up-next reminder fires inside the time a session holds; its own task later still has one, and an event still does', () => {
    const after = [['Dentist', NOW + H], ['Up next: Deep work', NOW + 5 * H], ['Up next: Expenses', NOW + 7 * H]];
    expect(titles(withSession(running))).toEqual(after);
    expect(titles(withSession({ ...running, state: 'paused', pause_kind: 'pause' }))).toEqual(after);
  });

  it('without a session, with a session that holds no time, or on an older server every reminder is as before', () => {
    const all = [['Up next: Expenses', NOW + 30 * MIN], ['Dentist', NOW + H], ['Up next: Deep work', NOW + 5 * H], ['Up next: Expenses', NOW + 7 * H]];
    expect(titles(withSession(null))).toEqual(all);
    expect(titles(withSession({ ...running, state: 'paused', pause_kind: 'interruption', until: null }))).toEqual(all);
    expect(titles(withSession(running, { can: { undo: true } }))).toEqual(all);
  });

  it('a task reminder offers Start, Mark done and Snooze on a server with sessions, and the two it had on an older one', () => {
    const [first] = buildReminders(withSession(null), { enabled: true, minutes: 5, events: true }, NOW);
    expect(first.actionTypeId).toBe('FLOW_BLOCK_START');
    const [older] = buildReminders(withSession(null, { can: { undo: true } }), { enabled: true, minutes: 5, events: true }, NOW);
    expect(older.actionTypeId).toBe('FLOW_BLOCK');
  });
});
