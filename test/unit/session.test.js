// The running focus session on the phone (a server from 6b on): what the page tells the native
// side, the one notification, and its buttons, with the Capacitor plugin and the API faked.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fmtWhen } from '@flow/utils.js';

const LN = vi.hoisted(() => ({ schedule: vi.fn(), cancel: vi.fn(), removeDeliveredNotificationsById: vi.fn() }));
const api = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock('@capacitor/local-notifications', () => ({ LocalNotifications: LN }));
vi.mock('@flow/api.js', () => api);

const { sessionPayload, sessionNotification, syncSession, sessionAction, dropSession, SESSION_ID, SESSION_TYPES } = await import('../../src/session.js');

const CASES = JSON.parse(fs.readFileSync(path.resolve('test/fixtures/session-cases.json'), 'utf8')).cases;
const NOW = new Date(2030, 0, 7, 14, 0).getTime(); // Monday 14:00, local
const at = (h, m = 0) => new Date(2030, 0, 7, h, m).getTime();
const session = (over = {}) => ({
  id: 'f1', task_id: 't1', title: 'Write report', state: 'running', pause_kind: null, ended_how: null, started_at: at(13), planned_end: at(16),
  until: at(16), paused_at: null, ended_at: null, active_minutes: 60, extended_minutes: 0, continued_minutes: 0, planned: true, step_minutes: 30, held: true, rest_until: null, ...over,
});
const today = (over = {}) => ({ now: NOW, can: { undo: true, reset: true, take: true, focus: true }, session: session(), session_ended: null, ...over });
const deps = () => ({ ready: vi.fn().mockResolvedValue(), channelId: 'flow-quiet', offerUndo: vi.fn().mockResolvedValue() });
const refresh = () => { const seen = vi.fn(); window.addEventListener('flow:refresh', seen, { once: true }); return seen; };

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of [LN.schedule, LN.cancel, LN.removeDeliveredNotificationsById]) fn.mockResolvedValue();
});

describe('what the page tells the phone of a session', () => {
  it('the fields are the ones the README promises', () => {
    expect(sessionPayload(today())).toEqual({
      id: 'f1', title: 'Write report', state: 'running', pause_kind: null, started_at: at(13), until: at(16), paused_at: null,
      active_minutes: 60, step_minutes: 30, held: true, as_of: NOW,
    });
    const readme = fs.readFileSync(path.resolve('README.md'), 'utf8');
    for (const key of Object.keys(sessionPayload(today()))) expect(readme).toContain(`"${key}"`);
  });

  it('no session, a session that ended, or a server without sessions: nothing', () => {
    expect(sessionPayload(today({ session: null }))).toBeNull();
    expect(sessionPayload(today({ session: session({ state: 'ended' }) }))).toBeNull();
    expect(sessionPayload({ now: NOW, can: { undo: true }, session: session() })).toBeNull();
    expect(sessionPayload(null)).toBeNull();
    expect(sessionPayload(today({ session: session({ pause_kind: undefined, paused_at: undefined, until: undefined, held: undefined }) }))).toMatchObject({ pause_kind: null, paused_at: null, until: null, held: false });
  });
});

describe('the session notification', () => {
  it('a running session is one silent ongoing notification with three buttons', () => {
    const n = sessionNotification(sessionPayload(today()), { channelId: 'flow-quiet' });
    expect(n).toMatchObject({ id: SESSION_ID, channelId: 'flow-quiet', ongoing: true, autoCancel: false, title: `Write report · until ${fmtWhen(at(16), NOW)}`, actionTypeId: 'FLOW_SESSION' });
    expect(SESSION_TYPES.find((t) => t.id === 'FLOW_SESSION').actions.map((a) => a.title)).toEqual(['Done', '+30 min', 'Pause']);
  });

  it('paused, it offers Resume and Done', () => {
    const n = sessionNotification(sessionPayload(today({ session: session({ state: 'paused', pause_kind: 'pause', paused_at: at(13, 30) }) })));
    expect(n.actionTypeId).toBe('FLOW_SESSION_PAUSED');
    expect(SESSION_TYPES.find((t) => t.id === 'FLOW_SESSION_PAUSED').actions.map((a) => a.title)).toEqual(['Resume', 'Done']);
  });

  it('every case of the shared fixture draws the same lines (A7 reads it too)', () => {
    for (const c of CASES) {
      const words = (text) => text.replace(/\{(\w+)\}/g, (_, k) => fmtWhen(k === 'stop' ? c.refusal.stop.at : c.session[k], c.session.as_of));
      const n = sessionNotification(c.session, { refusal: c.refusal });
      expect({ title: n.title, body: n.body, actionTypeId: n.actionTypeId, ongoing: n.ongoing, autoCancel: n.autoCancel }, c.name)
        .toEqual({ ...c.notification, title: words(c.notification.title), body: words(c.notification.body) });
    }
  });

  it('no session, no notification, and an old one is cancelled', async () => {
    expect(sessionNotification(null)).toBeNull();
    await syncSession(today({ session: null }), deps());
    expect(LN.cancel).toHaveBeenCalledWith({ notifications: [{ id: SESSION_ID }] });
    expect(LN.removeDeliveredNotificationsById).toHaveBeenCalledWith({ ids: [SESSION_ID] });
    expect(LN.schedule).not.toHaveBeenCalled();
  });

  it('a running session also leaves a replacement of the same id at until, so a lapse never leaves it stale', async () => {
    await syncSession(today(), deps());
    const [shownNow, atUntil] = LN.schedule.mock.calls.map((c) => c[0].notifications[0]);
    expect(shownNow.schedule).toBeUndefined();
    expect(atUntil).toMatchObject({ id: SESSION_ID, ongoing: false, autoCancel: true, title: `Write report · was due to end at ${fmtWhen(at(16), NOW)}`, body: 'Open Flow to see whether it went on.' });
    expect(atUntil.schedule.at.getTime()).toBe(at(16));
    expect(atUntil.extra).toMatchObject({ kind: 'session', sessionId: 'f1', stale: true });
    LN.schedule.mockClear();
    await syncSession(today({ session: session({ state: 'paused', pause_kind: 'pause' }) }), deps());
    expect(LN.schedule).toHaveBeenCalledTimes(1);
  });

  it('after every load a running session is posted (and so replaced); a plugin failure is contained', async () => {
    const d = deps();
    await syncSession(today(), d);
    expect(d.ready).toHaveBeenCalled();
    expect(LN.schedule.mock.calls[0][0].notifications[0]).toMatchObject({ id: SESSION_ID, channelId: 'flow-quiet' });
    LN.schedule.mockRejectedValueOnce(new Error('no plugin'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await syncSession(today(), d);
    expect(warn).toHaveBeenCalled();
    LN.cancel.mockRejectedValueOnce(new Error('x'));
    LN.removeDeliveredNotificationsById.mockRejectedValueOnce(new Error('x'));
    await dropSession();
  });
});

describe('the buttons of the session notification', () => {
  const shown = (over = {}) => sessionNotification(sessionPayload(today(over)), { channelId: 'flow-quiet' });

  it('Done, Pause, Resume and +30 min post the session they name; the page reads the plan again', async () => {
    api.post.mockResolvedValue({ ok: true, journal: { id: 'j1', summary: 'Marked done', undoable: true } });
    for (const [action, path, body] of [
      ['session_done', '/focus/complete', { session_id: 'f1' }],
      ['session_pause', '/focus/pause', { session_id: 'f1' }],
      ['session_resume', '/focus/resume', { session_id: 'f1' }],
      ['session_extend', '/focus/extend', { session_id: 'f1', until: at(16) }],
    ]) {
      const seen = refresh();
      expect(await sessionAction(action, shown(), deps())).toBe(true);
      expect(api.post).toHaveBeenLastCalledWith(path, body);
      expect(seen).toHaveBeenCalled();
    }
  });

  it('after Done the app offers undo as after Mark done; after the others it does not', async () => {
    api.post.mockResolvedValue({ journal: { id: 'j1', summary: 'Marked “Write report” done', undoable: true } });
    const d = deps();
    await sessionAction('session_done', shown(), d);
    expect(d.offerUndo).toHaveBeenCalledWith({ id: 'j1', summary: 'Marked “Write report” done', undoable: true });
    await sessionAction('session_pause', shown(), d);
    expect(d.offerUndo).toHaveBeenCalledTimes(1);
  });

  it('a refusal is said in it, with what fits, and taking what fits sends those minutes', async () => {
    api.post.mockResolvedValueOnce({ ok: false, code: 'not_feasible', stop: { at: at(16, 15), kind: 'event', title: 'Dentist' }, late: [], largest: { minutes: 15 } });
    const d = deps();
    const seen = refresh();
    await sessionAction('session_extend', shown(), d);
    const n = LN.schedule.mock.calls[0][0].notifications[0];
    expect(n).toMatchObject({ id: SESSION_ID, actionTypeId: 'FLOW_SESSION_FITS', body: `Not now: “Dentist” needs you from ${fmtWhen(at(16, 15), NOW)}. 15 min would fit.` });
    expect(seen).not.toHaveBeenCalled();
    api.post.mockResolvedValueOnce({ ok: true });
    await sessionAction('session_fits', n, d);
    expect(api.post).toHaveBeenLastCalledWith('/focus/extend', { session_id: 'f1', until: at(16), minutes: 15 });
  });

  it('a refused +30 stays said after the reload it causes, until the session changes', async () => {
    const reply = { ok: false, code: 'not_feasible', stop: { at: at(16, 15), kind: 'event', title: 'Dentist' }, late: [], largest: { minutes: 15 } };
    api.post.mockResolvedValueOnce(reply);
    await sessionAction('session_extend', shown(), deps());
    LN.schedule.mockClear();
    await syncSession(today(), deps());
    expect(LN.schedule.mock.calls[0][0].notifications[0]).toMatchObject({ actionTypeId: 'FLOW_SESSION_FITS', body: expect.stringContaining('Dentist') });
    LN.schedule.mockClear();
    await syncSession(today({ session: session({ until: at(16, 30) }) }), deps());
    expect(LN.schedule.mock.calls[0][0].notifications[0]).toMatchObject({ actionTypeId: 'FLOW_SESSION', body: 'Focus session' });
  });

  it('Done on a notification whose session had already ended says nothing was marked done', async () => {
    api.post.mockRejectedValueOnce(Object.assign(new Error('Nothing is running'), { status: 409, code: 'no_session' }));
    await sessionAction('session_done', shown(), deps());
    const n = LN.schedule.mock.calls[0][0].notifications[0];
    expect(n.id).not.toBe(SESSION_ID);
    expect(n).toMatchObject({ title: 'Write report', body: 'That session had already ended, so nothing was marked done.', autoCancel: true });
  });

  it('a session changed elsewhere reads the plan again; offline says so in the notification', async () => {
    api.post.mockRejectedValueOnce(Object.assign(new Error('changed'), { status: 409, code: 'not_current' }));
    const seen = refresh();
    await sessionAction('session_pause', shown(), deps());
    expect(seen).toHaveBeenCalled();
    expect(LN.schedule).not.toHaveBeenCalled();
    api.post.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await sessionAction('session_pause', shown(), deps());
    expect(LN.schedule.mock.calls[0][0].notifications[0]).toMatchObject({ id: SESSION_ID, body: 'Flow could not reach your server. Nothing was changed.' });
  });

  it('an action that is not the session\'s is left to the reminders', async () => {
    expect(await sessionAction('done', shown(), deps())).toBe(false);
    expect(await sessionAction('session_done', { extra: { kind: 'undo' } }, deps())).toBe(false);
    expect(await sessionAction('session_done', {}, deps())).toBe(false);
    expect(api.post).not.toHaveBeenCalled();
  });
});
