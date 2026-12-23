// The phone's alarms from what Flow will say (GET /api/nudges/pending, a server from 7a on): one
// alarm per nudge at its time, on the channel of its level, with the server's words and buttons.
import { describe, it, expect } from 'vitest';
import { buildNudgeAlarms, NUDGE_TYPES, actionTypeOf } from '../../src/nudges.js';
import { stableId } from '../../src/upcoming.js';

const MIN = 60 * 1000;
const H = 60 * MIN;
const NOW = Date.UTC(2030, 0, 7, 8);
const PREFS = { enabled: true, minutes: 5, events: true };
const ACTIONS = {
  task: [{ verb: 'start', title: 'Start' }, { verb: 'not_now', title: 'Not now' }, { verb: 'done', title: 'Done' }],
  call: [{ verb: 'start', title: 'Start' }, { verb: 'let_slip', title: 'Let it slip' }],
  risk: [{ verb: 'ack', title: 'OK' }, { verb: 'let_slip', title: 'Let it slip' }],
  leave: [{ verb: 'ack', title: 'OK' }],
  follow_up: [{ verb: 'arrived', title: "It's here" }, { verb: 'later', title: 'Ask in a week' }],
};
const nudge = (id, over = {}) => ({
  id, kind: 'up_next', level: 1, status: 'pending', quiet: false, subject: { type: 'task', id: 't1', title: 'Report' },
  title: 'Up next', body: 'Your next block starts at 2 PM.', detail: '‘Report’ 2 PM to 4 PM. Due Friday 12 PM.', reason: [], actions: ACTIONS.task,
  due_at: NOW + H, expires_at: NOW + 100 * H, sent_at: null, answered_at: null, answer: null, answered_via: null, read: false, estimated: false, ...over,
});
const pending = (nudges, over = {}) => ({ now: NOW, alarms: true, lead_minutes: 5, nudges, ...over });

describe('buildNudgeAlarms', () => {
  it('each nudge becomes one alarm at its time on the channel of its level, with the server\'s words', () => {
    const list = [
      nudge('n0', { level: 0, due_at: NOW + H }),
      nudge('n1', { level: 1, due_at: NOW + 2 * H }),
      nudge('n2', { kind: 'leave', level: 2, subject: { type: 'event', id: 'e1', title: 'Dentist' }, title: 'Time to leave', detail: '‘Dentist’ at 3 PM. Leave by 2:20 PM.', actions: ACTIONS.leave, due_at: NOW + 3 * H }),
      nudge('n3', { kind: 'last_call', level: 3, title: 'The last moment to start', detail: 'Starting ‘Report’ by 3:40 PM keeps Friday 12 PM.', actions: ACTIONS.call, due_at: NOW + 4 * H }),
    ];
    const out = buildNudgeAlarms(pending(list), PREFS, NOW);
    expect(out.map((a) => [a.channelId, a.schedule.at.getTime(), a.actionTypeId])).toEqual([
      ['flow-quiet', NOW + H, 'FLOW_NUDGE_TASK'],
      ['flow-reminders', NOW + 2 * H, 'FLOW_NUDGE_TASK'],
      ['flow-reminders', NOW + 3 * H, 'FLOW_NUDGE_ACK'],
      ['flow-urgent', NOW + 4 * H, 'FLOW_NUDGE_CALL'],
    ]);
    expect(out[2]).toMatchObject({ id: stableId('nudge:n2'), title: 'Time to leave', body: '‘Dentist’ at 3 PM. Leave by 2:20 PM.', schedule: { allowWhileIdle: true } });
    expect(out[3].extra).toEqual({ flow: true, kind: 'nudge', nudgeId: 'n3', verbs: ['start', 'let_slip'], title: 'The last moment to start' });
  });

  it('a held nudge rings when it is released; one held with no end, or released after it no longer applies, is not set', () => {
    const out = buildNudgeAlarms(pending([
      nudge('h1', { status: 'held', due_at: NOW - H, held: { why: 'night', until: NOW + 30 * MIN } }),
      nudge('h2', { status: 'held', due_at: NOW - H, held: { why: 'not_workable', until: null } }),
      nudge('h3', { status: 'held', due_at: NOW - H, held: { why: 'session', until: NOW + 3 * H }, expires_at: NOW + 2 * H }),
    ]), PREFS, NOW);
    expect(out.map((a) => [a.extra.nudgeId, a.schedule.at.getTime()])).toEqual([['h1', NOW + 30 * MIN]]);
  });

  it('a server that predicts the alarm (alarm: { at, sound }) is followed: rung then, on the quiet channel when it would not sound; alarm: null sets none', () => {
    const out = buildNudgeAlarms(pending([
      // Held by a session to 9 AM, then by the night past it: the server says when it is really said.
      nudge('p1', { status: 'held', held: { why: 'session', until: NOW + H }, alarm: { at: NOW + 3 * H, sound: true } }),
      // Said without a sound by the budget.
      nudge('p2', { level: 1, due_at: NOW + 2 * H, alarm: { at: NOW + 2 * H, sound: false } }),
      nudge('p3', { level: 3, kind: 'last_call', actions: ACTIONS.call, due_at: NOW + 4 * H, alarm: { at: NOW + 4 * H, sound: true } }),
      // Not said before it expires.
      nudge('p4', { due_at: NOW + 5 * H, alarm: null }),
      // Predicted past when it no longer applies, or in the next thirty seconds: not set.
      nudge('p5', { due_at: NOW + H, expires_at: NOW + 2 * H, alarm: { at: NOW + 2 * H, sound: true } }),
      nudge('p6', { due_at: NOW + H, alarm: { at: NOW + 10 * 1000, sound: true } }),
    ]), PREFS, NOW);
    expect(out.map((a) => [a.extra.nudgeId, a.channelId, a.schedule.at.getTime()])).toEqual([
      ['p2', 'flow-quiet', NOW + 2 * H],
      ['p1', 'flow-reminders', NOW + 3 * H],
      ['p3', 'flow-urgent', NOW + 4 * H],
    ]);
  });

  it('alarms false sets none; reminders off sets none; no list sets none', () => {
    expect(buildNudgeAlarms(pending([nudge('n1')], { alarms: false }), PREFS, NOW)).toEqual([]);
    expect(buildNudgeAlarms(pending([nudge('n1')]), { ...PREFS, enabled: false }, NOW)).toEqual([]);
    expect(buildNudgeAlarms(null, PREFS, NOW)).toEqual([]);
    expect(buildNudgeAlarms({ alarms: true }, PREFS, NOW)).toEqual([]);
  });

  it('event reminders off leaves out leaving for events and keeps the rest', () => {
    const out = buildNudgeAlarms(pending([
      nudge('e', { kind: 'leave', subject: { type: 'event', id: 'e1', title: 'Dentist' }, actions: ACTIONS.leave }),
      nudge('p', { kind: 'leave', subject: { type: 'task', id: 't1', title: 'Gym' }, actions: ACTIONS.leave }),
      nudge('n', { due_at: NOW + 2 * H }),
    ]), { ...PREFS, events: false }, NOW);
    expect(out.map((a) => a.extra.nudgeId)).toEqual(['p', 'n']);
  });

  it('at most sixty, soonest first; nothing in the next thirty seconds', () => {
    const many = Array.from({ length: 70 }, (_, i) => nudge(`m${i}`, { due_at: NOW + (70 - i) * MIN }));
    const out = buildNudgeAlarms(pending([...many, nudge('soon', { due_at: NOW + 20 * 1000 })]), PREFS, NOW);
    expect(out).toHaveLength(60);
    expect(out[0].extra.nudgeId).toBe('m69');
    expect(out.map((a) => a.schedule.at.getTime())).toEqual([...out.map((a) => a.schedule.at.getTime())].sort((a, b) => a - b));
    expect(out.some((a) => a.extra.nudgeId === 'soon')).toBe(false);
  });

  it('a follow-up (8b) becomes one alarm with the two buttons, at the server\'s time, on the reminders channel', () => {
    const followUp = nudge('f1', {
      kind: 'follow_up', level: 1, title: 'A follow-up you asked for', body: 'Something you are waiting for: has it come?',
      detail: '‘Report’ waits on Sam since Tuesday. Has it come?', reason: [{ term: 'waiting', on: 'Sam', since: NOW - 48 * H }],
      actions: ACTIONS.follow_up, due_at: NOW + 2 * H, expires_at: NOW + 26 * H, alarm: { at: NOW + 3 * H, sound: true },
    });
    const out = buildNudgeAlarms(pending([followUp]), PREFS, NOW);
    expect(out).toEqual([{
      id: stableId('nudge:f1'), channelId: 'flow-reminders', title: 'A follow-up you asked for', body: '‘Report’ waits on Sam since Tuesday. Has it come?',
      schedule: { at: new Date(NOW + 3 * H), allowWhileIdle: true }, actionTypeId: 'FLOW_NUDGE_WAIT',
      extra: { flow: true, kind: 'nudge', nudgeId: 'f1', verbs: ['arrived', 'later'], title: 'A follow-up you asked for' },
    }]);
    // Said quietly (over its budget, as the server predicts): the quiet channel, the same buttons.
    const [quiet] = buildNudgeAlarms(pending([{ ...followUp, alarm: { at: NOW + 3 * H, sound: false } }]), PREFS, NOW);
    expect([quiet.channelId, quiet.actionTypeId]).toEqual(['flow-quiet', 'FLOW_NUDGE_WAIT']);
  });

  it('a pending list with no follow-up (an 8a server) is set exactly as before', () => {
    const list = [
      nudge('a', { due_at: NOW + H }),
      nudge('b', { kind: 'at_risk', level: 2, title: 'A fixed date does not fit', actions: ACTIONS.risk, due_at: NOW + 2 * H }),
      nudge('c', { kind: 'leave', level: 1, subject: { type: 'event', id: 'e1', title: 'Gym' }, title: 'Time to leave', actions: ACTIONS.leave, due_at: NOW + 3 * H, alarm: { at: NOW + 3 * H, sound: false } }),
    ];
    expect(buildNudgeAlarms(pending(list), PREFS, NOW).map((a) => [a.extra.nudgeId, a.channelId, a.schedule.at.getTime(), a.actionTypeId, a.title, a.body])).toEqual([
      ['a', 'flow-reminders', NOW + H, 'FLOW_NUDGE_TASK', 'Up next', '‘Report’ 2 PM to 4 PM. Due Friday 12 PM.'],
      ['b', 'flow-reminders', NOW + 2 * H, 'FLOW_NUDGE_RISK', 'A fixed date does not fit', '‘Report’ 2 PM to 4 PM. Due Friday 12 PM.'],
      ['c', 'flow-quiet', NOW + 3 * H, 'FLOW_NUDGE_ACK', 'Time to leave', '‘Report’ 2 PM to 4 PM. Due Friday 12 PM.'],
    ]);
  });

  it('review L1: with titles hidden on the phone every alarm says the server\'s body, which names nothing; shown, or not said, its detail', () => {
    const list = [
      nudge('a'),
      nudge('f', { kind: 'follow_up', title: 'A follow-up you asked for', body: 'Something you are waiting for: has it come?', detail: '‘Report’ waits on Sam since Tuesday. Has it come?', actions: ACTIONS.follow_up, due_at: NOW + 2 * H }),
      nudge('n', { body: undefined, due_at: NOW + 3 * H }),
    ];
    expect(buildNudgeAlarms(pending(list), PREFS, NOW, { titles: false }).map((a) => a.body)).toEqual([
      'Your next block starts at 2 PM.', 'Something you are waiting for: has it come?', 'Up next',
    ]);
    expect(buildNudgeAlarms(pending(list), PREFS, NOW, { titles: true }).map((a) => a.body)).toEqual([
      '‘Report’ 2 PM to 4 PM. Due Friday 12 PM.', '‘Report’ waits on Sam since Tuesday. Has it come?', '‘Report’ 2 PM to 4 PM. Due Friday 12 PM.',
    ]);
    expect(buildNudgeAlarms(pending(list), PREFS, NOW).map((a) => a.body)).toEqual(buildNudgeAlarms(pending(list), PREFS, NOW, { titles: true }).map((a) => a.body));
  });

  it('a set of buttons this app does not know rings without buttons; a level it does not know rings as a reminder', () => {
    const [alarm] = buildNudgeAlarms(pending([nudge('x', { kind: 'later', level: 7, actions: [{ verb: 'later_verb', title: 'Later' }] })]), PREFS, NOW);
    expect(alarm.actionTypeId).toBeUndefined();
    expect(alarm.channelId).toBe('flow-reminders');
    expect(alarm.extra.verbs).toEqual(['later_verb']);
    // No list of buttons at all: the same, with none named.
    const [bare] = buildNudgeAlarms(pending([nudge('y', { actions: undefined })]), PREFS, NOW);
    expect(bare.actionTypeId).toBeUndefined();
    expect(bare.extra.verbs).toEqual([]);
  });
});

describe('the buttons on the phone', () => {
  it('five sets, in the server\'s words, each found by its verbs', () => {
    expect(NUDGE_TYPES.map((t) => [t.id, t.actions.map((a) => `${a.id}:${a.title}`)])).toEqual([
      ['FLOW_NUDGE_TASK', ['start:Start', 'not_now:Not now', 'done:Done']],
      ['FLOW_NUDGE_ACK', ['ack:OK']],
      ['FLOW_NUDGE_CALL', ['start:Start', 'let_slip:Let it slip']],
      ['FLOW_NUDGE_RISK', ['ack:OK', 'let_slip:Let it slip']],
      ['FLOW_NUDGE_WAIT', ["arrived:It's here", 'later:Ask in a week']],
    ]);
    expect(actionTypeOf(['arrived', 'later'])).toBe('FLOW_NUDGE_WAIT');
    expect(actionTypeOf(['ack', 'let_slip'])).toBe('FLOW_NUDGE_RISK');
    expect(actionTypeOf([])).toBeUndefined();
  });
});
