import { describe, it, expect } from 'vitest';
import { snapshotsToDrop, MAX_SNAPSHOTS } from './snapshots';

const H = 3600_000, D = 24 * H;

describe('snapshot thinning policy', () => {
  it('keeps everything from the last hour', () => {
    const now = 10 * D;
    const snaps = Array.from({ length: 12 }, (_, i) => ({ id: 's' + i, at: now - i * 5 * 60_000 }));
    expect(snapshotsToDrop(snaps, now)).toEqual([]);
  });

  it('keeps one per hour for the last day and one per day beyond', () => {
    const now = 40 * D + 1234;
    const snaps = Array.from({ length: 300 }, (_, i) => ({ id: 's' + i, at: now - i * 20 * 60_000 })); // every 20 min for ~100 h
    const drop = new Set(snapshotsToDrop(snaps, now));
    const kept = snaps.filter((s) => !drop.has(s.id));
    expect(kept[0].id).toBe('s0'); // newest always kept
    const lastHour = kept.filter((s) => now - s.at < H).length;
    expect(lastHour).toBe(3);
    const lastDay = kept.filter((s) => now - s.at >= H && now - s.at < D);
    expect(new Set(lastDay.map((s) => Math.floor(s.at / H))).size).toBe(lastDay.length); // one per hour bucket
    const older = kept.filter((s) => now - s.at >= D);
    expect(new Set(older.map((s) => Math.floor(s.at / D))).size).toBe(older.length); // one per day bucket
    expect(kept.length).toBeLessThan(40);
  });

  it('caps the total', () => {
    const now = 1000 * D;
    const snaps = Array.from({ length: 400 }, (_, i) => ({ id: 's' + i, at: now - D - i * D }));
    const drop = snapshotsToDrop(snaps, now);
    expect(snaps.length - drop.length).toBe(MAX_SNAPSHOTS);
  });
});
