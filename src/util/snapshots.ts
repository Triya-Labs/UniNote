// History thinning policy (pure, testable). Keeps every snapshot from the last hour, one per hour for the
// last day, one per day beyond that, and never more than MAX_SNAPSHOTS per page.

export const MAX_SNAPSHOTS = 200;

export interface SnapLike { id: string; at: number }

/** Ids of the snapshots to delete. `snaps` need not be sorted. The newest snapshot is always kept. */
export function snapshotsToDrop<T extends SnapLike>(snaps: T[], now = Date.now()): string[] {
  const sorted = [...snaps].sort((a, b) => b.at - a.at); // newest first
  const keep = new Set<string>();
  const hourBuckets = new Set<number>();
  const dayBuckets = new Set<number>();
  for (const s of sorted) {
    const age = now - s.at;
    if (keep.size === 0) { keep.add(s.id); continue; } // newest
    if (age < 3600_000) { keep.add(s.id); continue; }
    if (age < 86_400_000) {
      const h = Math.floor(s.at / 3600_000);
      if (!hourBuckets.has(h)) { hourBuckets.add(h); keep.add(s.id); }
      continue;
    }
    const d = Math.floor(s.at / 86_400_000);
    if (!dayBuckets.has(d)) { dayBuckets.add(d); keep.add(s.id); }
  }
  // Hard cap: drop the oldest kept beyond MAX_SNAPSHOTS.
  const kept = sorted.filter((s) => keep.has(s.id));
  for (const s of kept.slice(MAX_SNAPSHOTS)) keep.delete(s.id);
  return sorted.filter((s) => !keep.has(s.id)).map((s) => s.id);
}
