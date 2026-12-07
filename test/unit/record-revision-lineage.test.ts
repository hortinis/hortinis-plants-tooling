import { describe, expect, it } from "vitest";
import { contentDigest } from "../../src/curation/curation-artifacts.js";
import { recordRevisionLineage } from "../../src/curation/record-revision-lineage.js";

const a = { id: "record", value: "a" };
const b = { id: "record", value: "b" };
const c = { id: "record", value: "c" };

function review(
  id: string,
  from: Record<string, unknown>,
  to: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) {
  return {
    id,
    purpose: "content",
    status: "accepted",
    recordRevisions: {
      records: [
        {
          collection: "taxa",
          id: from.id,
          previousValue: from,
          previousValueSha256: contentDigest(from),
          valueSha256: contentDigest(to),
        },
      ],
    },
    ...extra,
  };
}

describe("record revision lineage", () => {
  it("accepts a snapshot that reviewed revisions lead to the live value", () => {
    const lineage = recordRevisionLineage([
      review("first", a, b),
      review("second", b, c),
    ]);
    for (const snapshot of [a, b, c]) {
      expect(lineage.matchesValue(c, snapshot)).toBe(true);
      expect(lineage.matchesDigest(c, contentDigest(snapshot))).toBe(true);
    }
    expect(lineage.matchesValue(b, c)).toBe(false);
    expect(lineage.matchesValue(c, { id: "record", value: "other" })).toBe(
      false,
    );
    expect(lineage.matchesValue(c, { ...a, id: "another" })).toBe(false);
    expect(lineage.matchesValue(undefined, a)).toBe(false);
  });

  it("ignores unaccepted reviews and inconsistent history", () => {
    const lineage = recordRevisionLineage([
      review("pending", a, b, { status: "unreviewed" }),
      {
        ...review("forged", b, c),
        recordRevisions: {
          records: [
            {
              id: "record",
              previousValue: a,
              previousValueSha256: contentDigest(b),
              valueSha256: contentDigest(c),
            },
          ],
        },
      },
    ]);
    expect(lineage.matchesValue(b, a)).toBe(false);
    expect(lineage.matchesValue(c, b)).toBe(false);
    expect(lineage.matchesValue(a, a)).toBe(true);
  });
});
