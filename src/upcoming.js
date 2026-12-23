// Pure helpers shared by reminders and the home-screen widget.

/**
 * Upcoming items (task blocks, breaks and timed events) ordered by start.
 * Back-to-back chunks of the same task are merged into one item.
 * A break is a `recovery` row of the plan's shape (a server from P4 on); other rows (transitions,
 * travel) are not listed, and a plan without a shape gives what it always did.
 * Includes items in progress (end > now) that start before `until`.
 */
export function upcomingItems({ schedule, tasks, events } = {}, { now = Date.now(), until = Infinity, includeEvents = true } = {}) {
  const taskMap = Object.fromEntries((tasks || []).map((t) => [t.id, t]));
  const items = [];

  const blocks = [...(schedule?.blocks || [])].sort((a, b) => a.start_ts - b.start_ts);
  let prev = null;
  for (const b of blocks) {
    if (prev && prev.taskId === b.task_id && prev.end === b.start_ts) {
      prev.end = b.end_ts;
      continue;
    }
    const task = taskMap[b.task_id];
    if (!task || task.status === 'done') {
      prev = null;
      continue;
    }
    prev = { kind: 'task', key: `t:${b.task_id}:${b.start_ts}`, taskId: b.task_id, title: task.title, start: b.start_ts, end: b.end_ts };
    items.push(prev);
  }

  for (const row of schedule?.shape || []) {
    if (row.kind !== 'recovery') continue;
    items.push({ kind: 'break', key: `k:${row.start_ts}`, title: 'Break', start: row.start_ts, end: row.end_ts });
  }

  if (includeEvents) {
    for (const e of events || []) {
      if (e.all_day) continue;
      items.push({ kind: 'event', key: `e:${e.id}:${e.start_ts}`, title: e.title, start: e.start_ts, end: e.end_ts });
    }
  }

  return items
    .filter((it) => it.end > now && it.start < until)
    .sort((a, b) => a.start - b.start);
}

/** Stable 31-bit id from a string, so the same block keeps the same notification id. */
export function stableId(key) {
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return (h >>> 0) & 0x7fffffff;
}
