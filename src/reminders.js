// Native reminders: a local notification shortly before each scheduled block
// and event, with "Mark done" / "Snooze" actions. The plan holds still until
// something changes; the app reloads it when the server says it changed (and at
// least hourly), and on every such load we cancel what we set last time and
// schedule the next 48h again, so a block that moved is never announced at its
// old time. On a server with nudges (7a, `today.can.nudges`) the alarms are what
// the server will say instead (nudges.js), and the page's own calculation is not
// used: one set or the other, never both.
import { LocalNotifications } from '@capacitor/local-notifications';
import { patch, post } from '@flow/api.js';
import { fmtWhen, fmtMinutes } from '@flow/utils.js';
import { upcomingItems, stableId } from './upcoming.js';
import { SESSION_ID, SESSION_TYPES, syncSession, sessionAction } from './session.js';
import { buildNudgeAlarms, handOverLead, reportHeld, NUDGE_TYPES, URGENT_CHANNEL } from './nudges.js';

const PREFS_KEY = 'flow_reminders';
const CHANNEL = 'flow-reminders';
const ACTION_TYPE = 'FLOW_BLOCK';
// A task's reminder on a server with focus sessions (6b): Start comes first.
const START_TYPE = 'FLOW_BLOCK_START';
const HORIZON_MS = 48 * 60 * 60 * 1000;
const MAX_PENDING = 60; // Android caps alarms per app; stay well below it.
const SNOOZE_MS = 10 * 60 * 1000;
const TEST_ID = 1;
// After "Mark done" on a reminder (a server from 6a on): one quiet notification with Undo, for two
// minutes, that replaces itself. Its own channel is low importance: no sound, no pop-up.
const UNDO_ID = 2;
const QUIET_CHANNEL = 'flow-quiet';
const UNDO_TYPE = 'FLOW_UNDO';
const UNDO_MS = 2 * 60 * 1000;
const UNDO_OFFLINE = 'Flow could not reach your server. Nothing was changed.';
// What Flow said back to a button of a nudge (7a): one quiet notification that replaces itself.
const SAID_ID = 4;
const NO_LONGER = 'That one no longer applies. Nothing was changed.';

const DEFAULT_PREFS = { enabled: true, minutes: 5, events: true };

export function getReminderPrefs() {
  try {
    return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function setReminderPrefs(prefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

export async function ensureReminderPermission() {
  let { display } = await LocalNotifications.checkPermissions();
  if (display === 'prompt' || display === 'prompt-with-rationale') {
    ({ display } = await LocalNotifications.requestPermissions());
  }
  return display === 'granted';
}

let channelReady = false;
let nudgesReady = false;
/** The action types of every Flow notification before 7a. */
const BASE_TYPES = [{
  id: ACTION_TYPE,
  actions: [
    { id: 'done', title: '✓ Mark done' },
    { id: 'snooze', title: 'Snooze 10 min' },
  ],
}, {
  id: START_TYPE,
  actions: [
    { id: 'start', title: 'Start' },
    { id: 'done', title: '✓ Mark done' },
    { id: 'snooze', title: 'Snooze 10 min' },
  ],
}, {
  id: UNDO_TYPE,
  actions: [{ id: 'undo', title: 'Undo' }],
}, ...SESSION_TYPES];

/**
 * The channels and buttons, set up once. On a server with nudges (`nudges`), once more: the channel
 * of a fixed date at stake ("Fixed dates", the loudest, so the owner can tell it apart in Android's
 * settings) and the buttons of a nudge, registered with the others (Android keeps the last list).
 */
async function ensureChannel({ nudges = false } = {}) {
  await ensureBase();
  if (!nudges || nudgesReady) return;
  await LocalNotifications.createChannel({
    id: URGENT_CHANNEL,
    name: 'Fixed dates',
    description: 'The last moment to start something with a fixed date, and a fixed date that no longer fits',
    importance: 5,
  }).catch(() => {});
  await LocalNotifications.registerActionTypes({ types: [...BASE_TYPES, ...NUDGE_TYPES] }).catch(() => {});
  nudgesReady = true;
}

async function ensureBase() {
  if (channelReady) return;
  await LocalNotifications.createChannel({
    id: CHANNEL,
    name: 'Schedule reminders',
    description: 'Heads-up before each auto-scheduled block or event',
    importance: 4,
  }).catch(() => {});
  await LocalNotifications.createChannel({
    id: QUIET_CHANNEL,
    name: 'Undo after a change',
    description: 'A quiet line to take back what was just done from a reminder',
    importance: 2,
  }).catch(() => {});
  await LocalNotifications.registerActionTypes({ types: BASE_TYPES }).catch(() => {});
  channelReady = true;
}

const fmtTime = (ts) => new Date(ts).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

/** Only a block this long is called a focus block. */
const FOCUS_MINUTES = 60;

/**
 * What a task's reminder adds about its date (a server from P5 on: `today.obligations`, the first
 * three dated tasks): " · must be done by Fri 12:00" for a hard date, " · due Fri 12:00" for a soft
 * one. Nothing when the date has passed by the time the notification shows (`shows`), and never
 * "start now": the notification is set for later, and the state read now may not hold then.
 */
function owedWords(obligation, at, shows) {
  if (!obligation?.deadline_ts || obligation.deadline_ts <= shows) return '';
  const when = fmtWhen(obligation.deadline_ts, at);
  return obligation.deadline_kind === 'hard' ? ` · must be done by ${when}` : ` · due ${when}`;
}

/**
 * Whether a task's block starts inside the time a focus session holds (a server from 6b on): its
 * "Up next" would be true to the plan and wrong for the owner, who is still working. A block after
 * `until`, of the session's task too, is announced; so are events.
 */
function insideSession(it, today) {
  const s = today?.can?.focus === true ? today.session : null;
  if (!s || it.kind !== 'task' || s.until == null) return false;
  return it.start < s.until;
}

/**
 * Pure: notifications to schedule for the given data. A break is never announced, nor a task's
 * block inside a running focus session. On a server with sessions a task's reminder offers Start
 * first. Exported for tests.
 */
export function buildReminders(data, prefs, now = Date.now(), { soonMs = 30 * 1000 } = {}) {
  const lead = prefs.minutes * 60 * 1000;
  const owed = new Map((data.today?.obligations ?? []).map((o) => [o.id, o]));
  const taskType = data.today?.can?.focus === true ? START_TYPE : ACTION_TYPE;
  return upcomingItems(data, { now, until: now + HORIZON_MS, includeEvents: prefs.events })
    .filter((it) => it.kind !== 'break' && it.start - lead > now + soonMs && !insideSession(it, data.today))
    .slice(0, MAX_PENDING)
    .map((it) => {
      const mins = Math.round((it.end - it.start) / 60000);
      const isTask = it.kind === 'task';
      return {
        id: stableId(it.key),
        channelId: CHANNEL,
        title: isTask ? `Up next: ${it.title}` : it.title,
        body: `${fmtTime(it.start)}–${fmtTime(it.end)} · ${mins} min${isTask && mins >= FOCUS_MINUTES ? ' focus block' : ''}${isTask ? owedWords(owed.get(it.taskId), it.start, it.start - lead) : ''}`,
        schedule: { at: new Date(it.start - lead), allowWhileIdle: true },
        ...(isTask ? { actionTypeId: taskType } : {}),
        extra: { flow: true, kind: it.kind, taskId: it.taskId ?? null, title: it.title },
      };
    });
}

const ASKED_KEY = 'flow_reminders_asked';

/**
 * Reminders are on by default, but Android 13+ needs a runtime permission.
 * Ask once, the first time there's a plan to remind about.
 */
export async function askForPermissionOnce() {
  if (!getReminderPrefs().enabled || localStorage.getItem(ASKED_KEY)) return;
  localStorage.setItem(ASKED_KEY, '1');
  await ensureReminderPermission().catch(() => false);
}

/** A notification with its signature (time, channel, words, buttons) in `extra.sig`: the same signature, nothing to set again. */
const signed = (n) => ({ ...n, extra: { ...n.extra, sig: JSON.stringify([n.schedule.at.getTime(), n.channelId, n.title, n.body, n.actionTypeId ?? null]) } });

let queue = Promise.resolve();

/**
 * Replace all pending Flow reminders with ones for the given data, and (a server with focus
 * sessions) post, replace or take away the session's notification: a control, so it follows the
 * permission and not the reminder setting. Serialized.
 */
export function syncReminders(data) {
  queue = queue
    .then(async () => {
      await askForPermissionOnce();
      const prefs = getReminderPrefs();
      // A server with nudges (7a): its list, or, when it could not be read, the alarms already set.
      const nudges = data.today?.can?.nudges === true;
      const keep = nudges && !data.nudges;
      await handOverLead(data, prefs);
      const pending = await LocalNotifications.getPending();
      // What should be set, each signed by its time, channel and words. An alarm already set with the
      // same signature is left alone (one about to ring included); only what changed is set anew.
      // The switch that hides titles from the phone (Home Assistant's `titles`) holds for its alarms and its session too.
      const titles = data.settings?.notify?.homeAssistant?.titles !== false;
      const build = (opts) => (!prefs.enabled || keep ? [] : nudges ? buildNudgeAlarms(data.nudges, prefs, Date.now(), { ...opts, titles }) : buildReminders(data, prefs, Date.now(), opts));
      const wanted = build().map(signed);
      const still = new Set(build({ soonMs: 0 }).map(signed).map((n) => `${n.id}|${n.extra.sig}`));
      const unchanged = new Set(pending.notifications.filter((n) => n.extra?.sig && still.has(`${n.id}|${n.extra.sig}`)).map((n) => n.id));
      // Keep the test notification, an offer to undo, what Flow said back and the session; snoozes
      // (of the page's own reminders, before 7a) and, when the list could not be read, the nudges'
      // own alarms. Everything else that changed is rebuilt.
      const stale = pending.notifications.filter((n) => ![TEST_ID, UNDO_ID, SESSION_ID, SAID_ID].includes(n.id)
        && !(n.extra?.snoozed && !nudges) && !(keep && n.extra?.kind === 'nudge') && !unchanged.has(n.id));
      if (stale.length) await LocalNotifications.cancel({ notifications: stale.map((n) => ({ id: n.id })) });
      // On a server with nudges whose list was read: which alarms this phone holds now, told to the
      // server (7b), and what it says to drop, cancelled. Reminders off or no permission: none.
      const report = async (held) => {
        if (!nudges || keep) return;
        const drop = await reportHeld(held.map((n) => n.extra.nudgeId));
        if (drop.length) await LocalNotifications.cancel({ notifications: drop.map((id) => ({ id: stableId(`nudge:${id}`) })) });
      };
      const focus = data.today?.can?.focus === true;
      if (!prefs.enabled && !focus) return report([]);
      const { display } = await LocalNotifications.checkPermissions();
      if (display !== 'granted') return report([]);
      await ensureChannel({ nudges });
      if (focus) await syncSession(data.today, { ready: ensureChannel, channelId: QUIET_CHANNEL, titles });
      const notifications = wanted.filter((n) => !unchanged.has(n.id));
      if (notifications.length) await LocalNotifications.schedule({ notifications });
      await report(wanted);
    })
    .catch((e) => console.warn('Flow reminders:', e));
  return queue;
}

/**
 * Cancel every pending Flow notification, snoozes included: the plan they announce is gone
 * (signed out, or another server). After any refresh still in progress. Errors are swallowed.
 */
export function cancelReminders() {
  queue = queue
    .then(async () => {
      const { notifications } = await LocalNotifications.getPending();
      if (notifications.length) await LocalNotifications.cancel({ notifications: notifications.map((n) => ({ id: n.id })) });
    })
    .catch(() => {});
  return queue;
}

let undoTimer = null;
/** Take the offer to undo off the phone, pending or shown. */
function dropUndo() {
  clearTimeout(undoTimer);
  return Promise.all([
    LocalNotifications.cancel({ notifications: [{ id: UNDO_ID }] }).catch(() => {}),
    LocalNotifications.removeDeliveredNotificationsById({ ids: [UNDO_ID] }).catch(() => {}),
  ]);
}

/** The offer to undo, or what became of it: `body` alone (a refusal) has nothing left to tap. */
function showUndo(title, extra, { body = 'Undo takes it back.', action = true } = {}) {
  return LocalNotifications.schedule({
    notifications: [{
      id: UNDO_ID, channelId: QUIET_CHANNEL, title, body, autoCancel: true, extra,
      ...(action ? { actionTypeId: UNDO_TYPE } : {}),
    }],
  });
}

/**
 * A change made from a reminder that the server can take back (`journal.undoable`, a server from 6a
 * on): offered for two minutes in one quiet notification that replaces the last. An older server
 * sends no journal, and nothing more is posted.
 */
export async function offerUndo(journal) {
  if (!journal?.undoable) return;
  await ensureChannel();
  await showUndo(journal.summary, { flow: true, kind: 'undo', journalId: journal.id });
  clearTimeout(undoTimer);
  undoTimer = setTimeout(dropUndo, UNDO_MS);
}

/** Undo on that notification: taken back, it goes and the page reloads; refused, the server's words replace its text. */
async function undoFromNotification(notification) {
  const extra = notification.extra;
  try {
    await post(`/journal/${extra.journalId}/undo`);
    await dropUndo();
    window.dispatchEvent(new Event('flow:refresh'));
  } catch (e) {
    const offline = e instanceof TypeError;
    await showUndo(notification.title, extra, { body: offline ? UNDO_OFFLINE : e.message, action: offline }).catch(() => {});
  }
}

/** What Flow said back, or why nothing was done, in one quiet notification that replaces itself. */
async function sayBack(notification, body) {
  await ensureChannel();
  await LocalNotifications.schedule({
    notifications: [{ id: SAID_ID, channelId: QUIET_CHANNEL, title: notification.title, body, autoCancel: true, extra: { flow: true, kind: 'said' } }],
  }).catch(() => {});
}

/** The answers whose reply is shown as Flow said it. */
const SAID_BACK = new Set(['not_now', 'let_slip', 'arrived', 'later']);

/**
 * A button of a nudge's alarm (7a): the answer is posted (POST /nudges/answer, via the phone) and the
 * page reads again. Start hands over to the session's notification; Done offers undo as Mark done
 * does; Not now, Let it slip, It's here and Ask in a week (8b) say what Flow said back. An alarm for a nudge that no longer applies
 * (withdrawn since the page last ran, or gone) says so plainly; offline says nothing was changed.
 */
async function answerFromPhone(actionId, notification) {
  const { nudgeId } = notification.extra;
  let reply;
  try {
    reply = await post('/nudges/answer', { id: nudgeId, verb: actionId, via: 'phone' });
  } catch (e) {
    const gone = e.status === 404 || e.code === 'task_closed';
    await sayBack(notification, e instanceof TypeError ? UNDO_OFFLINE : gone ? NO_LONGER : e.message);
    return;
  } finally {
    window.dispatchEvent(new Event('flow:refresh'));
  }
  if (reply.nudge?.status !== 'answered') await sayBack(notification, reply.said);
  else if (actionId === 'done') await offerUndo(reply.journal).catch(() => {});
  else if (SAID_BACK.has(actionId)) await sayBack(notification, reply.said);
}

/** Handles taps on the notification's action buttons. */
export function listenForReminderActions() {
  return LocalNotifications.addListener('localNotificationActionPerformed', async ({ actionId, notification, inputValue }) => {
    const extra = notification.extra || {};
    if (extra.kind === 'nudge') {
      if ((extra.verbs ?? []).includes(actionId)) await answerFromPhone(actionId, notification);
      return;
    }
    if (await sessionAction(actionId, notification, { ready: ensureChannel, channelId: QUIET_CHANNEL, offerUndo, inputValue })) return;
    if (actionId === 'undo' && extra.journalId) {
      await undoFromNotification(notification);
    } else if (actionId === 'start' && extra.taskId) {
      // Start (6b): the session's own notification takes over once the page has read the plan
      // again; no offer to undo (the session's notification is the control).
      try {
        const reply = await post('/focus/start', { task_id: extra.taskId });
        // Another session was running: what it stopped is said, as on the page and by voice.
        if (reply?.ended?.ended_how === 'switched') {
          await ensureChannel();
          await LocalNotifications.schedule({
            notifications: [{
              id: stableId(`switched:${reply.ended.id}`), channelId: QUIET_CHANNEL, autoCancel: true,
              title: `Started “${extra.title || 'task'}”`, body: `Stopped “${reply.ended.title}” after ${fmtMinutes(reply.ended.active_minutes)}.`,
            }],
          }).catch(() => {});
        }
      } catch (e) {
        await ensureChannel();
        await LocalNotifications.schedule({
          notifications: [{
            id: stableId(`start-failed:${extra.taskId}:${Date.now()}`),
            channelId: CHANNEL,
            title: `Couldn't start “${extra.title || 'task'}”`,
            body: e instanceof TypeError ? 'Flow could not reach your server. Open Flow to try again.' : e.message,
            schedule: { at: new Date(Date.now() + 1000) },
          }],
        }).catch(() => {});
      } finally {
        window.dispatchEvent(new Event('flow:refresh'));
      }
    } else if (actionId === 'done' && extra.taskId) {
      let reply;
      try {
        reply = await patch(`/tasks/${extra.taskId}`, { status: 'done' });
      } catch {
        // Offline or signed out: say so instead of silently doing nothing.
        await ensureChannel();
        await LocalNotifications.schedule({
          notifications: [{
            id: stableId(`done-failed:${extra.taskId}:${Date.now()}`),
            channelId: CHANNEL,
            title: `Couldn't mark “${extra.title || 'task'}” done`,
            body: 'Flow could not reach your server. Open Flow to try again.',
            schedule: { at: new Date(Date.now() + 1000) },
          }],
        }).catch(() => {});
      } finally {
        window.dispatchEvent(new Event('flow:refresh'));
      }
      await offerUndo(reply?.journal).catch(() => {});
    } else if (actionId === 'snooze') {
      await ensureChannel();
      await LocalNotifications.schedule({
        notifications: [{
          ...notification,
          id: stableId(`snooze:${notification.id}:${Date.now()}`),
          channelId: CHANNEL,
          schedule: { at: new Date(Date.now() + SNOOZE_MS), allowWhileIdle: true },
          extra: { ...extra, snoozed: true },
        }],
      });
    }
  });
}

export async function sendTestReminder() {
  await ensureChannel();
  await LocalNotifications.schedule({
    notifications: [{
      id: TEST_ID,
      channelId: CHANNEL,
      title: 'Flow reminders are on',
      body: 'You\'ll get a heads-up like this before each block.',
      schedule: { at: new Date(Date.now() + 2000) },
    }],
  });
}
