// A running focus session on the phone (a server from 6b on, `today.can.focus`): what the page
// tells the native side about it, and the one notification that shows it while Flow has run lately.
// Without A7 (the Java side) a button on the notification hands its tap to the page, so Flow opens
// for a moment, and the notification is only as fresh as the last time the page ran.
import { LocalNotifications } from '@capacitor/local-notifications';
import { post } from '@flow/api.js';
import { fmtWhen, describeRefusal } from '@flow/utils.js';
import { stableId } from './upcoming.js';

/** The session's notification: one fixed id, replaced in place. */
export const SESSION_ID = 3;
/** Its action types: running, paused, and after a refusal when a shorter extension fits. */
export const SESSION_TYPES = [
  { id: 'FLOW_SESSION', actions: [{ id: 'session_done', title: 'Done' }, { id: 'session_extend', title: '+30 min' }, { id: 'session_pause', title: 'Pause' }] },
  { id: 'FLOW_SESSION_PAUSED', actions: [{ id: 'session_resume', title: 'Resume' }, { id: 'session_done', title: 'Done' }] },
  { id: 'FLOW_SESSION_FITS', actions: [{ id: 'session_fits', title: 'What fits' }, { id: 'session_done', title: 'Done' }] },
];
const OFFLINE = 'Flow could not reach your server. Nothing was changed.';

/**
 * What the widget is told of the session (`FlowWidget.update({ …, session })`), or null: none
 * running, or a server without sessions (then the key is left out). Times are epoch ms; `as_of` is
 * when Today was read, so the native side can count on from `active_minutes`. See the README.
 */
export function sessionPayload(today) {
  const s = today?.can?.focus === true ? today.session : null;
  if (!s || !['running', 'paused'].includes(s.state)) return null;
  return {
    id: s.id, title: s.title, state: s.state, pause_kind: s.pause_kind ?? null, started_at: s.started_at, until: s.until ?? null,
    paused_at: s.paused_at ?? null, active_minutes: s.active_minutes, step_minutes: s.step_minutes, held: Boolean(s.held), as_of: today.now,
  };
}

/**
 * Pure: the notification of a session (a payload of sessionPayload), or null for none. Ongoing and
 * silent (the quiet channel), never swiped away by a tap. Running: "Write report · until 16:00" with
 * Done, +30 min, Pause; paused: "Write report · paused since 14:30" with Resume and Done. A refused
 * extension (`refusal`, the reply of POST /focus/extend) is said in the body, and when a shorter one
 * fits its first button takes that.
 */
export function sessionNotification(session, { refusal = null, channelId } = {}) {
  if (!session) return null;
  const at = (ts) => fmtWhen(ts, session.as_of);
  const paused = session.state === 'paused';
  const why = refusal && describeRefusal(refusal, session.as_of);
  let body = paused ? (session.held && session.until ? `Held until ${at(session.until)}` : 'Its time is free again') : 'Focus session';
  if (why) body = why.fits ? `${why.said} ${why.fits} min would fit.` : why.said;
  let actionTypeId = paused ? 'FLOW_SESSION_PAUSED' : 'FLOW_SESSION';
  if (!paused && why?.fits) actionTypeId = 'FLOW_SESSION_FITS';
  return {
    id: SESSION_ID, channelId, ongoing: true, autoCancel: false,
    title: paused ? `${session.title} · paused since ${at(session.paused_at)}` : `${session.title} · until ${at(session.until)}`,
    body, actionTypeId,
    extra: { flow: true, kind: 'session', sessionId: session.id, until: session.until, fits: why?.fits ?? null, session },
  };
}

/**
 * Pure: what replaces the session's notification at its `until` (same id, set for then), so that a
 * session the server ends there never leaves an ongoing notification that still says "until 16:00"
 * with buttons that mark nothing: "Write report · was due to end at 16:00", open Flow. Null when
 * the session holds no time ahead.
 */
export function staleNotification(session, { channelId } = {}) {
  if (!session || session.state !== 'running' || !(session.until > session.as_of)) return null;
  return {
    id: SESSION_ID, channelId, ongoing: false, autoCancel: true,
    title: `${session.title} · was due to end at ${fmtWhen(session.until, session.as_of)}`, body: 'Open Flow to see whether it went on.',
    schedule: { at: new Date(session.until), allowWhileIdle: true },
    extra: { flow: true, kind: 'session', sessionId: session.id, until: session.until, stale: true },
  };
}

/** The last refused extension (POST /focus/extend `ok: false`), kept while the session and its until are the ones it was for. */
let refused = null;

/** Take the session's notification off the phone, pending or shown. */
export function dropSession() {
  return Promise.all([
    LocalNotifications.cancel({ notifications: [{ id: SESSION_ID }] }).catch(() => {}),
    LocalNotifications.removeDeliveredNotificationsById({ ids: [SESSION_ID] }).catch(() => {}),
  ]);
}

/**
 * After every load: post the session's notification, replace it, or take it away, and set its
 * replacement for `until` (staleNotification). A refused extension stays said for the session and
 * until it was refused for. `ready()` makes sure the channel and the action types exist
 * (reminders.js). Errors are swallowed.
 */
export async function syncSession(today, { ready, channelId }) {
  try {
    const payload = sessionPayload(today);
    // A refusal said on the notification stays said after the reload it causes, for that session and until.
    const refusal = refused && payload && refused.sessionId === payload.id && refused.until === payload.until ? refused.reply : null;
    if (!refusal) refused = null;
    const notification = sessionNotification(payload, { refusal, channelId });
    if (!notification) return await dropSession();
    await ready();
    await LocalNotifications.schedule({ notifications: [notification] });
    const later = staleNotification(payload, { channelId });
    if (later) await LocalNotifications.schedule({ notifications: [later] });
  } catch (e) {
    console.warn('Flow session:', e);
  }
}

const PATHS = { session_done: '/focus/complete', session_pause: '/focus/pause', session_resume: '/focus/resume', session_extend: '/focus/extend', session_fits: '/focus/extend' };

/**
 * A tap on one of the session's buttons: the matching POST /focus/… naming the session (an
 * extension also the until it showed). Done offers undo as "Mark done" does (`offerUndo`). A refused
 * extension rewrites the notification with why and what fits; a session changed elsewhere, or any
 * success, reads the plan again (the page re-posts the notification). Offline says so in it.
 * → whether the action was the session's
 */
export async function sessionAction(actionId, notification, { ready, channelId, offerUndo }) {
  const extra = notification.extra ?? {};
  const path = PATHS[actionId];
  if (!path || extra.kind !== 'session' || !extra.sessionId) return false;
  const body = { session_id: extra.sessionId };
  if (actionId === 'session_extend') body.until = extra.until;
  if (actionId === 'session_fits') Object.assign(body, { until: extra.until, minutes: extra.fits });
  let reply;
  try {
    reply = await post(path, body);
  } catch (e) {
    if (e instanceof TypeError) {
      await ready();
      await LocalNotifications.schedule({ notifications: [{ ...notification, body: OFFLINE }] }).catch(() => {});
      return true;
    }
    // Done on a notification whose session had already ended (or changed): said, so nobody thinks the task is done.
    if (actionId === 'session_done' && ['no_session', 'not_current', 'invalid_transition'].includes(e.code)) {
      await ready();
      await LocalNotifications.schedule({ notifications: [{
        id: stableId(`session-note:${extra.sessionId}`), channelId, title: extra.session?.title ?? 'Flow', body: 'That session had already ended, so nothing was marked done.', autoCancel: true, extra: { flow: true, kind: 'note' },
      }] }).catch(() => {});
    }
    window.dispatchEvent(new Event('flow:refresh'));
    return true;
  }
  if (reply.ok === false) {
    refused = { sessionId: extra.sessionId, until: extra.until, reply };
    await ready();
    await LocalNotifications.schedule({ notifications: [sessionNotification(extra.session, { refusal: reply, channelId })] }).catch(() => {});
    return true;
  }
  window.dispatchEvent(new Event('flow:refresh'));
  if (actionId === 'session_done') await offerUndo(reply.journal).catch(() => {});
  return true;
}
