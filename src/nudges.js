// The phone's alarms from what Flow will say (a server from 7a on): GET /api/nudges/pending lists
// what the server will say in the next 48 hours; each becomes one alarm at its time, with the
// server's words and buttons. Pure, but for the one-time hand-over of the old "minutes before".
//
// Honest limit: these are the alarms known when the page last ran. A nudge decided since does not
// ring, and one withdrawn since still rings until the page runs again (a tap then says it no longer
// applies). A background refresh and buttons that answer without opening Flow need native code
// (AJ1, AJ2; not built).
import { put } from '@flow/api.js';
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
 * that would ring once it no longer applies (`expires_at`).
 */
export function buildNudgeAlarms(pending, prefs, now = Date.now(), { soonMs = SOON_MS } = {}) {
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
        body: n.detail,
        schedule: { at: new Date(at), allowWhileIdle: true },
        ...(type ? { actionTypeId: type } : {}),
        extra: { flow: true, kind: 'nudge', nudgeId: n.id, verbs, title: n.title },
      };
    });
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
