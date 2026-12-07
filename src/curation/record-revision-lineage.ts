import { contentDigest } from "./curation-artifacts.js";

type DatasetRecord = Readonly<Record<string, unknown>>;

/**
 * Reviewed record revisions as digest transitions per record ID. Frozen snapshots
 * (admission records, digest links, supersession pins) stay unchanged as history;
 * a snapshot still describes a live record when accepted revisions lead from the
 * snapshot's digest to the live record's digest.
 */
export interface RecordRevisionLineage {
  /** True if the live value equals the snapshot or descends from it through accepted revisions. */
  readonly matchesValue: (live: unknown, snapshot: unknown) => boolean;
  /** As `matchesValue`, for a snapshot pinned only by its canonical content digest. */
  readonly matchesDigest: (live: unknown, snapshotSha256: unknown) => boolean;
}

export function recordRevisionLineage(
  reviews: readonly DatasetRecord[],
): RecordRevisionLineage {
  const transitions = new Map<string, Map<string, Set<string>>>();
  for (const review of reviews) {
    if (review.purpose !== "content" || review.status !== "accepted") continue;
    const history = review.recordRevisions as DatasetRecord | undefined;
    if (history === undefined || !Array.isArray(history.records)) continue;
    for (const value of history.records as unknown[]) {
      const entry = value as DatasetRecord;
      if (
        typeof entry.id !== "string" ||
        typeof entry.previousValueSha256 !== "string" ||
        typeof entry.valueSha256 !== "string" ||
        contentDigest(entry.previousValue) !== entry.previousValueSha256
      )
        continue;
      const byDigest =
        transitions.get(entry.id) ?? new Map<string, Set<string>>();
      transitions.set(entry.id, byDigest);
      const next = byDigest.get(entry.previousValueSha256) ?? new Set<string>();
      byDigest.set(entry.previousValueSha256, next);
      next.add(entry.valueSha256);
    }
  }
  const descends = (id: unknown, from: string, to: string): boolean => {
    if (from === to) return true;
    if (typeof id !== "string") return false;
    const byDigest = transitions.get(id);
    if (byDigest === undefined) return false;
    const seen = new Set([from]);
    const queue = [from];
    while (queue.length > 0)
      for (const next of byDigest.get(queue.shift()!) ?? []) {
        if (next === to) return true;
        if (!seen.has(next)) {
          seen.add(next);
          queue.push(next);
        }
      }
    return false;
  };
  const idOf = (value: unknown) =>
    value !== null && typeof value === "object"
      ? (value as DatasetRecord).id
      : undefined;
  return {
    matchesValue: (live, snapshot) =>
      live !== undefined &&
      snapshot !== undefined &&
      idOf(live) === idOf(snapshot) &&
      descends(idOf(live), contentDigest(snapshot), contentDigest(live)),
    matchesDigest: (live, snapshotSha256) =>
      live !== undefined &&
      typeof snapshotSha256 === "string" &&
      descends(idOf(live), snapshotSha256, contentDigest(live)),
  };
}
