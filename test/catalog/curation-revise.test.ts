import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dataRoot } from "../../src/repository-paths.js";
import {
  authorReviewedIdentity,
  createIntegratedApplyFixture,
} from "../support/integrated-curation-fixture.js";
import { applyCurationDecision } from "../../src/curation/curation-apply.js";
import { authoringFingerprint } from "../../src/curation/decision-transaction.js";
import {
  contentDigest,
  digest,
  field,
  object,
  records,
} from "../../src/curation/curation-artifacts.js";
import { generateIntegratedReviewPackets } from "../../src/curation/integrated-review-packets.js";
import { validateCurationDataset } from "../../src/curation/curation-validation.js";
import {
  getCurationStatus,
  showCurationRecord,
} from "../../src/curation/curation-inspection.js";
import {
  reviseCurationRecords,
  type RecordRevision,
  type RecordRevisionInput,
} from "../../src/curation/record-revision.js";

type Fixture = Awaited<ReturnType<typeof createIntegratedApplyFixture>>;

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

/** Revision reads tracked source metadata and the approval from its own data root. */
async function isolate(value: Fixture) {
  for (const kind of ["grow", "wfo", "cropgraph", "taxref"]) {
    await mkdir(join(value.root, "data/sources", kind), { recursive: true });
    for (const file of ["source-manifest.json", "source.json", "licence.json"])
      await cp(
        join(dataRoot(), "data/sources", kind, file),
        join(value.root, "data/sources", kind, file),
      );
  }
  await mkdir(join(value.root, "data/curation"), { recursive: true });
  await cp(
    join(dataRoot(), "data/curation/delivery-targets.json"),
    join(value.root, "data/curation/delivery-targets.json"),
  );
  await mkdir(join(value.root, "approvals"));
  const approvalBytes = Buffer.from(
    JSON.stringify({ curator: "curator-fixture", decision: "approve" }) + "\n",
  );
  await writeFile(join(value.root, "approvals/revision.json"), approvalBytes);
  return {
    options: { ...value.options, repositoryRoot: value.root },
    approval: {
      path: "approvals/revision.json",
      sha256: digest(approvalBytes),
    },
  };
}

/** A packet decision pins a review and an individual assertion disposition. */
async function revisionFixture() {
  const value = await createIntegratedApplyFixture();
  roots.push(value.root);
  const candidate = records(value.packet.cultivationCandidates)[0]!;
  const assertionDecision = {
    id: "assertion-rejection",
    sourceCandidateId: candidate.id,
    draftManifestSha256: value.draft.manifestSha256,
    decision: "reject",
    reason: "Original reviewed exclusion",
    reviewId: value.review.id,
  };
  await applyCurationDecision(
    {
      ...value.input,
      operations: [
        {
          ...value.operation,
          kind: "assertion",
          disposition: "reject",
          source: { ...value.operation.source, candidateIds: [candidate.id] },
          records: [
            { collection: "reviews", value: value.review },
            {
              collection: "source-assertion-decisions",
              value: assertionDecision,
            },
          ],
        },
      ],
    },
    value.options,
  );
  return { ...value, ...(await isolate(value)), assertionDecision };
}

async function revisionInput(
  value: Fixture & { approval: RecordRevisionInput["approval"] },
  revisions: readonly RecordRevision[],
  transactionId = "revision-fixture",
): Promise<RecordRevisionInput> {
  const manifest = object(
    JSON.parse(
      await readFile(join(value.dataset, "dataset-manifest.json"), "utf8"),
    ),
  );
  return {
    schemaVersion: "1.0.0",
    transactionId,
    baseDatasetSha256: await authoringFingerprint(
      value.dataset,
      records(manifest.collections).map((row) => ({
        path: field(row, "path"),
      })),
    ),
    review: {
      id: `review-${transactionId}`,
      purpose: "content",
      status: "accepted",
      reviewedAt: "2026-12-07T00:00:00Z",
      reviewerId: "curator-fixture",
      notes: "Curator approved the record correction.",
    },
    approval: value.approval,
    reason: "Complete the record from its pinned source",
    revisions,
  };
}

async function rows(directory: string, file: string) {
  return (await readFile(join(directory, file), "utf8"))
    .trim()
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => object(JSON.parse(line)));
}

async function bytes(directory: string): Promise<Record<string, string>> {
  return Object.fromEntries(
    await Promise.all(
      (await readdir(directory))
        .sort()
        .map(async (path) => [
          path,
          (await readFile(join(directory, path))).toString("base64"),
        ]),
    ),
  ) as Record<string, string>;
}

function reasonRevision(
  previous: Record<string, unknown>,
  value: Record<string, unknown>,
): RecordRevision {
  return {
    collection: "source-assertion-decisions",
    id: String(previous.id),
    previousValueSha256: contentDigest(previous),
    value,
    reason: "Clarify the recorded exclusion",
  };
}

describe("reviewed record revision", () => {
  it("revises a record pinned by a frozen packet decision through a successor decision", async () => {
    const value = await revisionFixture();
    const old = value.assertionDecision;
    const decisionLines = (
      await readFile(join(value.dataset, "packet-decisions.jsonl"), "utf8")
    )
      .trim()
      .split("\n");
    expect(decisionLines).toHaveLength(1);
    const original = object(JSON.parse(decisionLines[0]!));
    // The guard that made frozen records immutable still applies to direct edits.
    const edited = { ...old, reason: "Edited outside a reviewed revision" };
    const directory = join(value.root, "direct-edit");
    await cp(value.dataset, directory, { recursive: true });
    await writeFile(
      join(directory, "source-assertion-decisions.jsonl"),
      JSON.stringify(edited) + "\n",
    );
    const direct = await validateCurationDataset({
      ...value.options,
      datasetDirectory: directory,
    });
    expect(direct.structural.issues.map((row) => row.message)).toContain(
      "Current packet history differs from authored record assertion-rejection",
    );

    const revised = { ...old, reason: "Reviewed exclusion, clarified" };
    const input = await revisionInput(value, [reasonRevision(old, revised)]);
    const result = await reviseCurationRecords(input, value.options);
    expect(result).toMatchObject({
      dryRun: false,
      approvalVerified: true,
      revised: 1,
      decisions: [{ supersedesDecisionId: original.id }],
      baseDatasetSha256: input.baseDatasetSha256,
    });
    expect(result.datasetSha256).not.toBe(input.baseDatasetSha256);

    const lines = (
      await readFile(join(value.dataset, "packet-decisions.jsonl"), "utf8")
    )
      .trim()
      .split("\n");
    expect(lines).toContain(decisionLines[0]);
    const successor = object(
      JSON.parse(lines.find((line) => line !== decisionLines[0])!),
    );
    expect(successor).toMatchObject({
      transactionId: input.transactionId,
      supersedesDecisionId: original.id,
      reviewId: original.reviewId,
      disposition: original.disposition,
      revision: {
        reviewId: input.review.id,
        approval: value.approval,
        reason: input.reason,
      },
    });
    for (const key of [
      "source",
      "candidateSnapshots",
      "sourceRecordSnapshot",
      "dependencies",
      "rightsEvidence",
      "draftManifestSha256",
    ])
      expect(successor[key]).toEqual(original[key]);
    const [reviewEntry, assertionEntry] = records(successor.records);
    expect(reviewEntry).toEqual(records(original.records)[0]);
    expect(assertionEntry).toEqual({
      collection: "source-assertion-decisions",
      id: old.id,
      value: revised,
      previousValue: old,
      previousValueSha256: contentDigest(old),
    });

    expect(
      await rows(value.dataset, "source-assertion-decisions.jsonl"),
    ).toEqual([revised]);
    const review = (await rows(value.dataset, "reviews.jsonl")).find(
      (row) => row.id === input.review.id,
    )!;
    expect(review.recordRevisions).toEqual({
      transactionId: input.transactionId,
      approval: value.approval,
      reason: input.reason,
      records: [
        {
          collection: "source-assertion-decisions",
          id: old.id,
          previousValueSha256: contentDigest(old),
          previousValue: old,
          valueSha256: contentDigest(revised),
          reason: "Clarify the recorded exclusion",
        },
      ],
    });
    const validation = await validateCurationDataset(value.options);
    expect(validation.structural.issues).toEqual([]);
    const manifest = object(
      JSON.parse(
        await readFile(join(value.dataset, "dataset-manifest.json"), "utf8"),
      ),
    );
    expect(
      await authoringFingerprint(
        value.dataset,
        records(manifest.collections).map((row) => ({
          path: field(row, "path"),
        })),
      ),
    ).toBe(result.datasetSha256);
  });

  it("keeps superseded history readable and auditable after regeneration", async () => {
    const value = await revisionFixture();
    const old = value.assertionDecision;
    const first = { ...old, reason: "First correction" };
    await reviseCurationRecords(
      await revisionInput(value, [reasonRevision(old, first)], "revision-a"),
      value.options,
    );
    const second = { ...first, reason: "Second correction" };
    await reviseCurationRecords(
      await revisionInput(value, [reasonRevision(first, second)], "revision-b"),
      value.options,
    );
    const history = await rows(value.dataset, "packet-decisions.jsonl");
    expect(history).toHaveLength(3);
    const values = history.map(
      (row) => object(records(row.records)[1]!.value).reason,
    );
    expect(values.sort()).toEqual(
      [old.reason, first.reason, second.reason].sort(),
    );
    const shown = await showCurationRecord(
      { packetId: field(value.packet, "id") },
      value.options,
    );
    expect(shown.decisions.packet).toHaveLength(3);
    expect(
      shown.decisions.packet.filter(
        (row) => row.supersedesDecisionId === undefined,
      ),
    ).toHaveLength(1);
    expect(shown.decisions.assertion).toEqual([second]);

    await generateIntegratedReviewPackets(value.generatorOptions);
    const deep = await validateCurationDataset({
      ...value.options,
      deep: true,
    });
    expect(deep.structural.issues).toEqual([]);
    expect(deep.sourceAudit.issues).toEqual([]);
    const status = await getCurationStatus({ ...value.options, deep: true });
    expect(
      status.coverage.cohorts.grow.candidates.cultivationCandidates,
    ).toMatchObject({ total: 1, rejected: 1, pending: 0 });
  });

  it("rejects a stale previous digest without changing bytes", async () => {
    const value = await revisionFixture();
    const old = value.assertionDecision;
    const before = await bytes(value.dataset);
    const stale = {
      ...reasonRevision(old, { ...old, reason: "Correction" }),
      previousValueSha256: contentDigest({ ...old, reason: "Earlier" }),
    };
    await expect(
      reviseCurationRecords(await revisionInput(value, [stale]), value.options),
    ).rejects.toThrow("Stale revision precondition for assertion-rejection");
    const changed = await revisionInput(value, [
      reasonRevision(old, { ...old, reason: "Correction" }),
    ]);
    await expect(
      reviseCurationRecords(
        { ...changed, baseDatasetSha256: contentDigest("other") },
        value.options,
      ),
    ).rejects.toThrow("stale authoring dataset");
    expect(await bytes(value.dataset)).toEqual(before);
  });

  it("rejects missing records, ID changes, no-op and reserved collections", async () => {
    const value = await revisionFixture();
    const old = value.assertionDecision;
    const before = await bytes(value.dataset);
    const cases: [RecordRevision, string][] = [
      [
        { ...reasonRevision(old, { ...old, id: "absent" }), id: "absent" },
        "Cannot revise missing source-assertion-decisions record absent",
      ],
      [
        reasonRevision(old, { ...old, id: "renamed", reason: "Renamed" }),
        "Revision cannot change record ID assertion-rejection",
      ],
      [reasonRevision(old, { ...old }), "Revision does not change"],
      [
        {
          ...reasonRevision(old, { ...old, reason: "Changed" }),
          collection: "packet-decisions",
        },
        "Undeclared or reserved collection packet-decisions",
      ],
    ];
    for (const [revision, message] of cases)
      await expect(
        reviseCurationRecords(
          await revisionInput(value, [revision]),
          value.options,
        ),
      ).rejects.toThrow(message);
    expect(await bytes(value.dataset)).toEqual(before);
  });

  it("rejects schema-invalid and dataset-invalid revisions atomically", async () => {
    const value = await revisionFixture();
    const old = value.assertionDecision;
    const issue = (await rows(value.dataset, "reviews.jsonl")).find(
      (row) => row.id === value.review.id,
    )!;
    const before = await bytes(value.dataset);
    const valid = {
      collection: "reviews",
      id: value.review.id,
      previousValueSha256: contentDigest(issue),
      value: { ...issue, notes: "A valid correction in the same transaction" },
      reason: "Valid member of a failing transaction",
    };
    await expect(
      reviseCurationRecords(
        await revisionInput(value, [
          valid,
          reasonRevision(old, { ...old, decision: "bogus" }),
        ]),
        value.options,
      ),
    ).rejects.toThrow("urn:hortinis:plants:schema:authoring:v1:");
    await expect(
      reviseCurationRecords(
        await revisionInput(value, [
          valid,
          reasonRevision(old, { ...old, reviewId: "review-missing" }),
        ]),
        value.options,
      ),
    ).rejects.toThrow("Revision would produce an invalid dataset");
    expect(await bytes(value.dataset)).toEqual(before);
  });

  it("requires the pinned approval, supports a dry run and rejects replay", async () => {
    const value = await revisionFixture();
    const old = value.assertionDecision;
    const before = await bytes(value.dataset);
    const input = await revisionInput(value, [
      reasonRevision(old, { ...old, reason: "Approved correction" }),
    ]);
    const missing = {
      ...input,
      approval: { ...input.approval, path: "approvals/pending.json" },
    };
    const dryRun = await reviseCurationRecords(missing, {
      ...value.options,
      dryRun: true,
    });
    expect(dryRun).toMatchObject({ dryRun: true, approvalVerified: false });
    expect(dryRun.datasetSha256).not.toBe(input.baseDatasetSha256);
    expect(await bytes(value.dataset)).toEqual(before);
    await expect(reviseCurationRecords(missing, value.options)).rejects.toThrow(
      "Approval record is unavailable",
    );
    await expect(
      reviseCurationRecords(
        {
          ...input,
          approval: { ...input.approval, sha256: contentDigest("other") },
        },
        value.options,
      ),
    ).rejects.toThrow("Approval record digest differs");
    expect(await bytes(value.dataset)).toEqual(before);
    const staged = await reviseCurationRecords(input, {
      ...value.options,
      dryRun: true,
    });
    expect(staged.approvalVerified).toBe(true);
    expect(await bytes(value.dataset)).toEqual(before);
    const applied = await reviseCurationRecords(input, value.options);
    expect(applied.datasetSha256).toBe(staged.datasetSha256);
    await expect(
      reviseCurationRecords(
        { ...input, baseDatasetSha256: applied.datasetSha256 },
        value.options,
      ),
    ).rejects.toThrow("replay or transaction ID reuse is rejected");
  });

  it("detects a tampered successor decision", async () => {
    const value = await revisionFixture();
    const old = value.assertionDecision;
    await reviseCurationRecords(
      await revisionInput(value, [
        reasonRevision(old, { ...old, reason: "Approved correction" }),
      ]),
      value.options,
    );
    const path = join(value.dataset, "packet-decisions.jsonl");
    const history = await rows(value.dataset, "packet-decisions.jsonl");
    const tampered = history.map((row) =>
      row.revision === undefined
        ? row
        : {
            ...row,
            records: records(row.records).map((entry) =>
              entry.previousValue === undefined
                ? entry
                : {
                    ...entry,
                    previousValue: { ...old, reason: "Rewritten history" },
                  },
            ),
          },
    );
    await writeFile(
      path,
      tampered.map((row) => JSON.stringify(row)).join("\n") + "\n",
    );
    const messages = (
      await validateCurationDataset(value.options)
    ).structural.issues.map((row) => row.message);
    expect(messages.join("\n")).toContain(
      "previous value of assertion-rejection differs from the superseded decision",
    );
  });

  it("revises records frozen in admission snapshots and widens localized names to non-identity fields", async () => {
    const value = await createIntegratedApplyFixture();
    roots.push(value.root);
    const crosswalk = await authorReviewedIdentity(value);
    const name = {
      id: "localized-tomato-en",
      subject: { type: "taxon", id: crosswalk.taxonId },
      languageTag: "en",
      value: "Tomato",
      kind: "common",
      preferred: true,
      evidenceReferenceIds: ["evidence-wfo-tomato"],
    };
    await writeFile(
      join(value.dataset, "localized-names.jsonl"),
      JSON.stringify(name) + "\n",
    );
    const isolated = { ...value, ...(await isolate(value)) };
    const evidence = (
      await rows(value.dataset, "evidence-references.jsonl")
    )[0]!;
    const normalized = {
      ...evidence,
      normalization: {
        method: "Exact reviewed source snapshot.",
        originalValue: { scientificName: "Solanum lycopersicum" },
      },
    };
    // A later admission froze the evidence in its review, as reviewed batches do.
    const admission = {
      id: "review-supplemental",
      purpose: "content",
      status: "accepted",
      reviewedAt: "2026-11-01T00:00:00Z",
      reviewerId: "curator-fixture",
      supplementalAdmission: {
        records: [{ collection: "evidence-references", value: evidence }],
      },
    };
    const reviews = await rows(value.dataset, "reviews.jsonl");
    await writeFile(
      join(value.dataset, "reviews.jsonl"),
      [...reviews, admission].map((row) => JSON.stringify(row)).join("\n") +
        "\n",
    );
    expect(
      (await validateCurationDataset(isolated.options)).structural.issues,
    ).toEqual([]);
    const direct = join(value.root, "direct-edit");
    await cp(value.dataset, direct, { recursive: true });
    await writeFile(
      join(direct, "evidence-references.jsonl"),
      JSON.stringify(normalized) + "\n",
    );
    expect(
      (
        await validateCurationDataset({
          ...isolated.options,
          datasetDirectory: direct,
        })
      ).structural.issues.map((row) => row.message),
    ).toContain(
      "Supplemental admission snapshot differs from current authored record",
    );
    await rm(direct, { recursive: true });
    const before = await bytes(value.dataset);
    for (const changed of [
      { value: "Tomatoes" },
      { languageTag: "fr" },
      { subject: { type: "taxon", id: "taxon-other" } },
    ])
      await expect(
        reviseCurationRecords(
          await revisionInput(isolated, [
            {
              collection: "localized-names",
              id: name.id,
              previousValueSha256: contentDigest(name),
              value: { ...name, ...changed },
              reason: "Change the name itself",
            },
          ]),
          isolated.options,
        ),
      ).rejects.toThrow("a different record needs a new ID");
    expect(await bytes(value.dataset)).toEqual(before);
    const result = await reviseCurationRecords(
      await revisionInput(isolated, [
        {
          collection: "localized-names",
          id: name.id,
          previousValueSha256: contentDigest(name),
          value: { ...name, kind: "alias", preferred: false },
          reason: "Reclassify the name",
        },
        {
          collection: "evidence-references",
          id: field(evidence, "id"),
          previousValueSha256: contentDigest(evidence),
          value: normalized,
          reason: "Record the original value",
        },
      ]),
      isolated.options,
    );
    expect(result).toMatchObject({ revised: 2, decisions: [] });
    expect(await rows(value.dataset, "evidence-references.jsonl")).toEqual([
      normalized,
    ]);
    // Records that cite the revised evidence keep their references, and the
    // frozen admission snapshot keeps the earlier value as history.
    expect(
      (await rows(value.dataset, "taxa.jsonl"))[0]!.evidenceReferenceIds,
    ).toEqual([evidence.id]);
    expect(
      (await rows(value.dataset, "reviews.jsonl")).find(
        (row) => row.id === admission.id,
      ),
    ).toEqual(admission);
    expect(
      (await validateCurationDataset(isolated.options)).structural.issues,
    ).toEqual([]);
  });
});
