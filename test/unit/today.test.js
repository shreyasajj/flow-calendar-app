// The glance of Today the page pushes to the widget: the page's own words, worked out from the
// answer of GET /api/today. Local dates, so this passes in any time zone.
import { describe, it, expect } from 'vitest';
import { glanceOf } from '../../src/today.js';
import { fmtTime } from '@flow/utils.js';

const H = 60 * 60 * 1000;
const NOW = new Date(2030, 0, 7, 14, 0).getTime();

/** GET /api/today as a server from P5 on answers it (docs/API.md §4b.1 of the server). */
const today = (over = {}) => ({
  now: NOW, day: '2030-01-07', status: 'confirmed', unknowns: [],
  current: null,
  next_action: {
    kind: 'task', task_id: 't1', title: 'Write report', until: NOW + H, minutes: 60,
    reason: [{ term: 'past_recommended_start', at: NOW - H }, { term: 'deadline', deadline_ts: NOW + 22 * H, deadline_kind: 'hard' }], alternatives: [],
  },
  freedom: { free: false, context: 'own_time', until: null, because: { kind: 'obligation', id: 't1', title: 'Write report', at: NOW - H, firm: true }, caution: [], open_minutes_today: 0, flexible_minutes_today: 0 },
  next_transition: { at: NOW + 3 * H, kind: 'event', id: 'e1', title: 'Dentist', firm: true, leave: true },
  next_commitment: { type: 'event', id: 'e1', title: 'Dentist', start_ts: NOW + 4 * H, leave_at: NOW + 3 * H },
  obligations: [], overload: null, firm_until: NOW + 2 * H,
  ...over,
});

describe('glanceOf', () => {
  it('the glance is the view\'s own words: the one thing to do and its first reason, the next change, the next commitment', () => {
    expect(glanceOf(today())).toEqual({
      as_of: NOW,
      valid_until: NOW + H,
      estimated: false,
      next: { kind: 'task', line: 'Write report', why: `It should have been started by ${fmtTime(NOW - H)}.` },
      until: { at: NOW + 3 * H, line: 'then leave for “Dentist”', firm: true },
      commitment: { line: `Dentist ${fmtTime(NOW + 4 * H)} · leave by ${fmtTime(NOW + 3 * H)}` },
      home: null,
      easy: false,
    });
  });

  it('a glance is valid only until its own next change', () => {
    expect(glanceOf(today({ next_action: { ...today().next_action, until: NOW + 5 * H } })).valid_until).toBe(NOW + 3 * H);
    expect(glanceOf(today({ next_transition: null })).valid_until).toBe(NOW + H);
    // The next planned block ends it too: "nothing until 11:00" is not true after 11:00.
    const free = { kind: 'free', title: null, until: NOW + 5 * H, reason: [{ term: 'time_is_yours', until: NOW + 5 * H }], alternatives: [] };
    expect(glanceOf(today({ next_action: free, next_transition: null, next_block: { block_id: 'b', task_id: 't9', title: 'Review', start_ts: NOW + 2 * H, end_ts: NOW + 3 * H } })).valid_until).toBe(NOW + 2 * H);
    // An older server sends no next_block.
    expect(glanceOf(today({ next_action: free, next_transition: null })).valid_until).toBe(NOW + 5 * H);
  });

  it('free time reads as free until; with no transition coming there is no countdown', () => {
    const glance = glanceOf(today({
      next_action: { kind: 'free', title: null, until: NOW + 3 * H, reason: [{ term: 'time_is_yours', until: NOW + 3 * H }], alternatives: [] },
      freedom: { free: true, context: 'own_time', until: NOW + 3 * H, because: { kind: 'event', title: 'Dentist', at: NOW + 3 * H, firm: true, leave: true }, caution: [], open_minutes_today: 180, flexible_minutes_today: 0 },
      next_commitment: null, firm_until: null, next_transition: null,
    }));
    expect(glance.next).toEqual({ kind: 'free', line: `This time is yours until ${fmtTime(NOW + 3 * H)}.`, why: `Nothing needs you until ${fmtTime(NOW + 3 * H)}.` });
    expect(glance.until).toEqual({ at: null, line: null, firm: false });
    expect(glance.commitment).toBeNull();
    expect(glance.valid_until).toBe(NOW + 3 * H);
  });

  it('free for the rest of the day: nothing comes and nothing ends the answer', () => {
    const glance = glanceOf(today({
      next_action: { kind: 'free', title: null, until: null, reason: [], alternatives: [] },
      freedom: { free: true, context: 'own_time', until: null, because: null, caution: [], open_minutes_today: 0, flexible_minutes_today: 0 },
      next_transition: null, firm_until: null,
    }));
    expect(glance.next.line).toBe('This time is yours for the rest of the day.');
    expect(glance.until).toEqual({ at: null, line: null, firm: false });
    expect(glance.valid_until).toBeNull();
  });

  it('a soft transition is not firm; one this build does not know has no words', () => {
    const soft = glanceOf(today({ next_transition: { at: NOW + 2 * H, kind: 'obligation', id: 't2', title: 'Paint', firm: false, leave: false } }));
    expect(soft.until).toEqual({ at: NOW + 2 * H, line: 'then start “Paint” to keep it on track', firm: false });
    expect(glanceOf(today({ next_transition: { at: NOW + 2 * H, kind: 'a_newer_kind', firm: true, title: null, leave: false } })).until)
      .toEqual({ at: NOW + 2 * H, line: null, firm: true });
  });

  it('working hours with nothing planned are never called free', () => {
    const glance = glanceOf(today({
      next_action: { kind: 'idle', title: null, until: NOW + 3 * H, reason: [{ term: 'work_hours', end_ts: NOW + 3 * H }], alternatives: [] },
      freedom: { free: false, context: 'work_hours', until: null, because: { kind: 'work_hours', at: NOW + 3 * H, firm: true }, caution: [], open_minutes_today: 0, flexible_minutes_today: 0 },
    }));
    expect(glance.next.line).toBe(`Working hours until ${fmtTime(NOW + 3 * H)}. Nothing is planned.`);
    expect(JSON.stringify(glance)).not.toMatch(/free|yours/i);
  });

  it('an estimate from the server, or captures waiting on this device, make it an estimate', () => {
    expect(glanceOf(today({ status: 'estimated', unknowns: [{ type: 'inbox_open', count: 1 }] })).estimated).toBe(true);
    expect(glanceOf(today(), { queued: 2 }).estimated).toBe(true);
    expect(glanceOf(today(), { queued: 0 }).estimated).toBe(false);
  });

  it('what this build does not know is null rather than wrong', () => {
    const glance = glanceOf(today({
      next_action: { kind: 'a_newer_kind', until: null, reason: [] },
      freedom: { free: false, context: 'a_newer_context', until: null, because: null },
    }));
    expect(glance.next).toBeNull();
    const reasonless = { ...today().next_action, reason: undefined };
    expect(glanceOf(today({ next_action: reasonless })).next).toEqual({ kind: 'task', line: 'Write report', why: null });
    const unknownReason = { ...today().next_action, reason: [{ term: 'a_newer_term' }] };
    expect(glanceOf(today({ next_action: unknownReason })).next.why).toBeNull();
  });

  it('without Today (an older server, or nothing loaded) there is no glance', () => {
    expect(glanceOf(null)).toBeNull();
    expect(glanceOf(undefined)).toBeNull();
    expect(glanceOf({ error: 'not found' })).toBeNull();
  });
});

describe('glanceOf: home and a tired day (a server from Phase 10 on)', () => {
  const upkeep = (over = {}) => ({
    budget_minutes: 25, done_minutes: 0, session: [{ id: 'u1', name: 'Trash', minutes: 5 }, { id: 'u2', name: 'Dishes', minutes: 5 }], session_minutes: 10,
    past: [], more_due: 0, done_today: [], ...over,
  });
  const free = { kind: 'free', title: null, until: NOW + 3 * H, minutes: null, reason: [{ term: 'time_is_yours', until: NOW + 3 * H }], alternatives: [] };
  const idle = { kind: 'idle', title: null, until: NOW + H, minutes: null, reason: [{ term: 'work_hours', end_ts: NOW + 3 * H }], alternatives: [] };

  it('the glance carries the home line only in free time', () => {
    expect(glanceOf(today({ next_action: free, upkeep: upkeep() })).home).toEqual({ line: 'At home: trash, dishes · 10 min' });
    expect(glanceOf(today({ next_action: idle, upkeep: upkeep() })).home).toEqual({ line: 'At home: trash, dishes · 10 min' });
    // Something to do now comes first: no home line beside it.
    expect(glanceOf(today({ upkeep: upkeep() })).home).toBeNull();
    // Nothing in today's session (done, or nothing due): no line.
    expect(glanceOf(today({ next_action: free, upkeep: upkeep({ session: [], session_minutes: 0, done_today: [{ id: 'u1', name: 'Trash', minutes: 5 }] }) })).home).toBeNull();
    expect(glanceOf(today({ next_action: free, upkeep: null })).home).toBeNull();
  });

  it('tired is passed as a flag', () => {
    expect(glanceOf(today({ energy: { low: true, since: NOW - H, until: NOW + 14 * H } })).easy).toBe(true);
    expect(glanceOf(today({ energy: { low: false, since: null, until: null } })).easy).toBe(false);
  });

  it('an older server: neither', () => {
    const glance = glanceOf(today({ next_action: free }));
    expect([glance.home, glance.easy]).toEqual([null, false]);
  });
});
