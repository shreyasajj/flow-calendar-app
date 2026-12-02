import { describe, it, expect } from 'vitest';
import { upcomingItems, stableId } from '../../src/upcoming.js';

const H = 60 * 60 * 1000;
const NOW = Date.UTC(2030, 0, 7, 8);
const task = (id, title, status = 'todo') => ({ id, title, status });

describe('upcomingItems', () => {
  const data = {
    tasks: [task('a', 'Write report'), task('b', 'Gym'), task('c', 'Done thing', 'done')],
    schedule: {
      blocks: [
        { task_id: 'a', start_ts: NOW + H, end_ts: NOW + 2 * H },
        { task_id: 'a', start_ts: NOW + 2 * H, end_ts: NOW + 3 * H }, // back-to-back chunk
        { task_id: 'b', start_ts: NOW + 5 * H, end_ts: NOW + 6 * H },
        { task_id: 'c', start_ts: NOW + 7 * H, end_ts: NOW + 8 * H },
        { task_id: 'a', start_ts: NOW - 3 * H, end_ts: NOW - 2 * H }, // already over
      ],
    },
    events: [
      { id: 'e1', title: 'Standup', start_ts: NOW + 4 * H, end_ts: NOW + 4.5 * H, all_day: 0 },
      { id: 'e2', title: 'Holiday', start_ts: NOW, end_ts: NOW + 24 * H, all_day: 1 },
    ],
  };

  it('merges back-to-back chunks, skips done tasks, past blocks and all-day events, sorted by start', () => {
    const items = upcomingItems(data, { now: NOW });
    expect(items.map((i) => [i.title, i.start, i.end])).toEqual([
      ['Write report', NOW + H, NOW + 3 * H],
      ['Standup', NOW + 4 * H, NOW + 4.5 * H],
      ['Gym', NOW + 5 * H, NOW + 6 * H],
    ]);
    expect(items[0]).toMatchObject({ kind: 'task', taskId: 'a' });
    expect(items[1]).toMatchObject({ kind: 'event' });
  });

  it('keeps an item that is in progress', () => {
    const items = upcomingItems(data, { now: NOW + 2.5 * H });
    expect(items[0].title).toBe('Write report');
  });

  it('respects the horizon and can leave out events', () => {
    expect(upcomingItems(data, { now: NOW, until: NOW + 4.5 * H, includeEvents: false }).map((i) => i.title)).toEqual(['Write report']);
  });

  it('copes with missing data', () => {
    expect(upcomingItems({}, { now: NOW })).toEqual([]);
    expect(upcomingItems(undefined, { now: NOW })).toEqual([]);
  });
});

describe('stableId', () => {
  it('is deterministic, positive and 31-bit', () => {
    expect(stableId('t:a:1')).toBe(stableId('t:a:1'));
    expect(stableId('t:a:1')).not.toBe(stableId('t:a:2'));
    for (const k of ['', 'x', 'a much longer key with unicode ✓']) {
      const id = stableId(k);
      expect(Number.isInteger(id) && id >= 0 && id <= 0x7fffffff).toBe(true);
    }
  });
});
