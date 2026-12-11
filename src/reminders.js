// Native reminders: a local notification shortly before each scheduled block
// and event, with "Mark done" / "Snooze" actions. The plan holds still until
// something changes; the app reloads it when the server says it changed (and at
// least hourly), and on every such load we cancel what we set last time and
// schedule the next 48h again, so a block that moved is never announced at its
// old time.
import { LocalNotifications } from '@capacitor/local-notifications';
import { patch } from '@flow/api.js';
import { fmtWhen } from '@flow/utils.js';
import { upcomingItems, stableId } from './upcoming.js';

const PREFS_KEY = 'flow_reminders';
const CHANNEL = 'flow-reminders';
const ACTION_TYPE = 'FLOW_BLOCK';
const HORIZON_MS = 48 * 60 * 60 * 1000;
const MAX_PENDING = 60; // Android caps alarms per app; stay well below it.
const SNOOZE_MS = 10 * 60 * 1000;
const TEST_ID = 1;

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
async function ensureChannel() {
  if (channelReady) return;
  await LocalNotifications.createChannel({
    id: CHANNEL,
    name: 'Schedule reminders',
    description: 'Heads-up before each auto-scheduled block or event',
    importance: 4,
  }).catch(() => {});
  await LocalNotifications.registerActionTypes({
    types: [{
      id: ACTION_TYPE,
      actions: [
        { id: 'done', title: '✓ Mark done' },
        { id: 'snooze', title: 'Snooze 10 min' },
      ],
    }],
  }).catch(() => {});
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

/** Pure: notifications to schedule for the given data. A break is never announced. Exported for tests. */
export function buildReminders(data, prefs, now = Date.now()) {
  const lead = prefs.minutes * 60 * 1000;
  const owed = new Map((data.today?.obligations ?? []).map((o) => [o.id, o]));
  return upcomingItems(data, { now, until: now + HORIZON_MS, includeEvents: prefs.events })
    .filter((it) => it.kind !== 'break' && it.start - lead > now + 30 * 1000)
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
        ...(isTask ? { actionTypeId: ACTION_TYPE } : {}),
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

let queue = Promise.resolve();

/** Replace all pending Flow reminders with ones for the given data. Serialized. */
export function syncReminders(data) {
  queue = queue
    .then(async () => {
      await askForPermissionOnce();
      const pending = await LocalNotifications.getPending();
      // Keep snoozes and the test notification; everything else is rebuilt.
      const stale = pending.notifications.filter((n) => !n.extra?.snoozed && n.id !== TEST_ID);
      if (stale.length) await LocalNotifications.cancel({ notifications: stale.map((n) => ({ id: n.id })) });
      const prefs = getReminderPrefs();
      if (!prefs.enabled) return;
      const { display } = await LocalNotifications.checkPermissions();
      if (display !== 'granted') return;
      await ensureChannel();
      const notifications = buildReminders(data, prefs);
      if (notifications.length) await LocalNotifications.schedule({ notifications });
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

/** Handles taps on the notification's action buttons. */
export function listenForReminderActions() {
  return LocalNotifications.addListener('localNotificationActionPerformed', async ({ actionId, notification }) => {
    const extra = notification.extra || {};
    if (actionId === 'done' && extra.taskId) {
      try {
        await patch(`/tasks/${extra.taskId}`, { status: 'done' });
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
