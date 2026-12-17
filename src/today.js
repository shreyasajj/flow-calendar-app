// What the home-screen widget shows of Today (GET /api/today, a server from P5 on): the same words
// as the page's Today screen, worked out when the page loads and pushed to the native side.
import { describeAction, describeReason, describeBoundary, describeCommitment, homeLine } from '@flow/utils.js';

/** The kinds of the next action in which the home line may be shown: nothing else asks for the time. */
const FREE_KINDS = new Set(['free', 'idle']);

/**
 * The glance of Today for the widget, or null without one (an older server, or nothing loaded):
 * { as_of, valid_until, estimated, next: { kind, line, why } | null, until: { at, line, firm },
 *   commitment: { line } | null }. Times are epoch ms.
 * - `next`: the one thing to do, in the Today view's words, with its first reason (`null` when this
 *   build does not know the kind).
 * - `until`: the next necessary transition (`next_transition`): when, what ("then leave for
 *   “Dentist”"), and whether it is firm; `{ at: null, line: null, firm: false }` when nothing comes.
 * - `valid_until`: the first of the recommendation's end, that transition and the start of the next
 *   planned block (`next_block`, a newer server); after it the glance is no longer true and must
 *   not be shown. `null` when nothing ends it.
 * - `estimated`: the server says so, or `queued` thoughts wait on this device (the server cannot know them).
 * - `home` (a server from Phase 10 on): `{ line }`, the Today line of what is due at home ("At home:
 *   trash, dishes · 10 min"), only while the time is free or nothing is planned (`free`, `idle`) and
 *   today's session holds something; else `null`. `easy`: the owner said today is a tired day. An
 *   older server: `home: null`, `easy: false`.
 * See the README, "What the page tells the native side".
 */
export function glanceOf(today, { queued = 0 } = {}) {
  if (!today?.next_action || !today.freedom) return null;
  const now = today.now;
  const action = describeAction(today.next_action, now);
  const why = (today.next_action.reason ?? []).map((r) => describeReason(r, now)).find(Boolean) ?? null;
  const transition = today.next_transition ?? null;
  const ends = [today.next_action.until, transition?.at, today.next_block?.start_ts].filter(Number.isFinite);
  const commitment = describeCommitment(today.next_commitment, now);
  const home = FREE_KINDS.has(today.next_action.kind) ? homeLine(today.upkeep) : null;
  return {
    as_of: now,
    valid_until: ends.length ? Math.min(...ends) : null,
    estimated: today.status !== 'confirmed' || queued > 0,
    next: action && { kind: today.next_action.kind, line: action.line, why },
    until: {
      at: transition?.at ?? null,
      line: (transition && describeBoundary(transition)) ?? null,
      firm: Boolean(transition?.firm),
    },
    commitment: commitment && { line: commitment },
    home: home && { line: home },
    easy: today.energy?.low === true,
  };
}
