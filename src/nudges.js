// The phone's alarms from what Flow will say (a server from 7a on): GET /api/nudges/pending lists
// what the server will say in the next 48 hours; each becomes one alarm at its time, with the
// server's words and buttons. Pure, but for the one-time hand-over of the old "minutes before".
//
// Honest limit: these are the alarms known when the page last ran. A nudge decided since does not
// ring, and one withdrawn since still rings until the page runs again (a tap then says it no longer
// applies). A background refresh and buttons that answer without opening Flow need native code
// (AJ1, AJ2; not built).
import { put, post } from '@flow/api.js';
import { stableId } from './upcoming.js';

const MAX_PENDING = 60; // Android caps alarms per app; stay well below it.
const SOON_MS = 30 * 1000;
/** The channel of a level: 0 quiet (shown, no sound), 1 and 2 the reminders the owner already set, 3 "Fixed dates". */
export const URGENT_CHANNEL = 'flow-urgent';
const CHANNELS = { 0: 'flow-quiet', 1: 'flow-reminders', 2: 'flow-reminders', 3: URGENT_CHANNEL };

/**
 * The buttons of a nudge, by the verbs the server offers (docs/API.md §4e.1), titled as the server
 * titles them. Android needs them registered ahead, so a set this build does not know rings without
 * buttons (a tap opens Flow, where the server's own buttons are).
 */
export const NUDGE_TYPES = [
  { id: 'FLOW_NUDGE_TASK', actions: [{ id: 'start', title: 'Start' }, { id: 'not_now', title: 'Not now' }, { id: 'done', title: 'Done' }] },
  { id: 'FLOW_NUDGE_ACK', actions: [{ id: 'ack', title: 'OK' }] },
  { id: 'FLOW_NUDGE_CALL', actions: [{ id: 'start', title: 'Start' }, { id: 'let_slip', title: 'Let it slip' }] },
  { id: 'FLOW_NUDGE_RISK', actions: [{ id: 'ack', title: 'OK' }, { id: 'let_slip', title: 'Let it slip' }] },
  // 8b: a follow-up the owner asked for.
  { id: 'FLOW_NUDGE_WAIT', actions: [{ id: 'arrived', title: "It's here" }, { id: 'later', title: 'Ask in a week' }] },
];
/** The action type of a list of verbs, or undefined. */
export const actionTypeOf = (verbs) => NUDGE_TYPES.find((t) => t.actions.map((a) => a.id).join() === verbs.join())?.id;

/**
 * When a waiting nudge rings, and whether it sounds: the server's prediction (`alarm`, from the 7a
 * fixes: null, not said before it expires); from a server without it, at its time or, held, when it
 * is released (null: held with no end known), sounding by its level.
 */
const ringOf = (n) => {
  if (n.alarm !== undefined) return n.alarm;
  const at = n.status === 'held' ? n.held?.until ?? null : n.due_at;
  return at === null ? null : { at, sound: true };
};

/**
 * Pure: the alarms for `pending` (GET /nudges/pending), at most sixty, soonest first. None when the
 * server says another channel delivers them (`alarms: false`) or reminders are off; with event
 * reminders off, leaving for an event is left out. Nothing in the next thirty seconds, and nothing
 * that would ring once it no longer applies (`expires_at`). With `titles` false (the settings hide titles
 * from the phone, `notify.homeAssistant.titles`; a locked screen shows an alarm) its text is the server's
 * `body`, which names nothing (else its title); otherwise `detail`.
 */
export function buildNudgeAlarms(pending, prefs, now = Date.now(), { soonMs = SOON_MS, titles = true } = {}) {
  if (!pending?.alarms || !Array.isArray(pending.nudges) || !prefs.enabled) return [];
  return pending.nudges
    .filter((n) => prefs.events !== false || !(n.kind === 'leave' && n.subject?.type === 'event'))
    .map((n) => [n, ringOf(n)])
    .filter(([n, ring]) => ring !== null && ring.at > now + soonMs && ring.at < n.expires_at)
    .sort(([, a], [, b]) => a.at - b.at)
    .slice(0, MAX_PENDING)
    .map(([n, { at, sound }]) => {
      const verbs = (n.actions ?? []).map((a) => a.verb);
      const type = actionTypeOf(verbs);
      return {
        id: stableId(`nudge:${n.id}`),
        channelId: sound ? CHANNELS[n.level] ?? CHANNELS[1] : CHANNELS[0],
        title: n.title,
        body: titles ? n.detail : n.body ?? n.title,
        schedule: { at: new Date(at), allowWhileIdle: true },
        ...(type ? { actionTypeId: type } : {}),
        extra: { flow: true, kind: 'nudge', nudgeId: n.id, verbs, title: n.title },
      };
    });
}

const DEVICE_KEY = 'flow_device';
const REPORTED_KEY = 'flow_alarms_reported';

/** This phone's id for the server (POST /api/nudges/alarms): 16 of [a-z0-9], made once and kept. */
export function deviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!/^[a-z0-9]{8,32}$/.test(id ?? '')) {
    id = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => (b % 36).toString(36)).join('');
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

/**
 * Tell the server which nudges this phone holds an alarm for (a server from 7b on), when the set
 * differs from the one last reported. → the ids the server says to cancel now (`drop`). What is kept
 * as reported is the set less what is dropped. No connection, or another failure: nothing is kept, so
 * the next sync tries again. An older server (404) is not asked again until the set changes.
 */
export async function reportHeld(ids) {
  const set = [...new Set(ids)].sort();
  if (localStorage.getItem(REPORTED_KEY) === JSON.stringify(set)) return [];
  let reply;
  try {
    reply = await post('/nudges/alarms', { device: deviceId(), ids: set });
  } catch (e) {
    if (e?.status === 404) localStorage.setItem(REPORTED_KEY, JSON.stringify(set));
    return [];
  }
  const drop = Array.isArray(reply?.drop) ? reply.drop : [];
  localStorage.setItem(REPORTED_KEY, JSON.stringify(set.filter((id) => !drop.includes(id))));
  return drop;
}

const HANDED_KEY = 'flow_lead_handed';
const SERVER_LEAD = 5;

/**
 * Decision 17: the phone's "minutes before" goes away on a server with nudges, which keeps one lead
 * for every device. A value the owner had set (not five) is handed to the server once. A refusal
 * also ends it (the server keeps its own); no connection tries again at the next load.
 */
export async function handOverLead(data, prefs) {
  if (data.today?.can?.nudges !== true || prefs.minutes === SERVER_LEAD || localStorage.getItem(HANDED_KEY)) return;
  try {
    await put('/profile', { values: { 'nudge.lead_minutes': prefs.minutes } });
  } catch (e) {
    if (e instanceof TypeError) return;
  }
  localStorage.setItem(HANDED_KEY, '1');
}
