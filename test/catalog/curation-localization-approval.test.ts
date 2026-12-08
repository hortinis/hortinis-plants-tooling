import { cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { dataRoot } from "../../src/repository-paths.js";
import {
  createIntegratedApplyFixture,
  fixtureRecord,
} from "../support/integrated-curation-fixture.js";
import { authoringFingerprint } from "../../src/curation/decision-transaction.js";
import { applyCurationDecision } from "../../src/curation/curation-apply.js";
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
  approveLocalizedNames,
  type LocalizationApprovalInput,
} from "../../src/curation/localization-approval.js";
import { reviseCurationRecords } from "../../src/curation/record-revision.js";
import { validate } from "../../src/schema/validation-api.js";

const roots: string[] = [];
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

const concept = {
  id: "concept-squash",
  status: "active",
  evidenceReferenceIds: ["evidence-squash-name"],
};
const french = {
  id: "name-squash-fr",
  subject: { type: "plant-concept", id: concept.id },
  languageTag: "fr",
  value: "Courge",
  kind: "common",
  preferred: true,
  evidenceReferenceIds: ["evidence-squash-name"],
};
const alias = {
  ...french,
  id: "name-squash-fr-alias",
  value: "Potiron",
  kind: "alias",
  preferred: false,
};

async function append(directory: string, file: string, rows: unknown[]) {
  const path = join(directory, file);
  const existing = (await readFile(path, "utf8")).trim();
  await writeFile(
    path,
    [existing, ...rows.map((row) => JSON.stringify(row))]
      .filter((line) => line.length > 0)
      .join("\n") + "\n",
  );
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

async function fingerprint(directory: string) {
  const manifest = object(
    JSON.parse(
      await readFile(join(directory, "dataset-manifest.json"), "utf8"),
    ),
  );
  return authoringFingerprint(
    directory,
    records(manifest.collections).map((row) => ({ path: field(row, "path") })),
  );
}

/** A dataset with a plant concept, two French names and their evidence; no decision pins them. */
async function localizationFixture() {
  const value = await createIntegratedApplyFixture();
  roots.push(value.root);
  // The first transaction declares packet-decisions in the manifest.
  await applyCurationDecision(value.input, value.options);
  for (const kind of ["grow", "wfo", "cropgraph", "taxref"]) {
    await mkdir(join(value.root, "data/sources", kind), { recursive: true });
    for (const file of ["source-manifest.json", "source.json", "licence.json"])
      await cp(
        join(dataRoot(), "data/sources", kind, file),
        join(value.root, "data/sources", kind, file),
      );
  }
  const evidence = await fixtureRecord("catalog-evidence-reference-valid.json");
  evidence.id = "evidence-squash-name";
  evidence.sourceRecordKey = {
    source: {
      sourceId: "source_world_flora_online_plant_list",
      sourceManifestId: "source_manifest_wfo_plant_list_2026_06",
      sourceReleaseId: "2026-06",
    },
    recordId: "wfo-0000000010",
  };
  evidence.rights = {
    licenceId: "licence_cc0_1_0",
    decision: "eligible",
    reason: "Fixture rights review",
    reviewId: "review-squash-rights",
  };
  await append(value.dataset, "evidence-references.jsonl", [evidence]);
  await append(value.dataset, "reviews.jsonl", [
    {
      id: "review-squash-rights",
      purpose: "rights",
      status: "accepted",
      reviewedAt: "2026-12-01T00:00:00Z",
      reviewerId: "curator-fixture",
    },
  ]);
  await append(value.dataset, "plant-concepts.jsonl", [concept]);
  await append(value.dataset, "localized-names.jsonl", [french, alias]);
  await mkdir(join(value.root, "approvals"));
  const approvalBytes = Buffer.from(
    JSON.stringify({ curator: "curator-fixture", approved: [french.value] }) +
      "\n",
  );
  await writeFile(
    join(value.root, "approvals/localization.json"),
    approvalBytes,
  );
  const options = { ...value.options, repositoryRoot: value.root };
  const seeded = await validateCurationDataset(options);
  expect(seeded.structural.issues).toEqual([]);
  return {
    ...value,
    options,
    approval: {
      path: "approvals/localization.json",
      sha256: digest(approvalBytes),
    },
  };
}

type Fixture = Awaited<ReturnType<typeof localizationFixture>>;

async function approvalInput(
  value: Fixture,
  localizedNameIds: readonly string[] = [french.id],
  transactionId = "localization-approval-fixture",
): Promise<LocalizationApprovalInput> {
  return {
    schemaVersion: "1.0.0",
    transactionId,
    baseDatasetSha256: await fingerprint(value.dataset),
    review: {
      id: `review-${transactionId}`,
      purpose: "content",
      status: "accepted",
      reviewedAt: "2026-12-08T00:00:00Z",
      reviewerId: "curator-fixture",
      notes: "Curator approved the preferred French name.",
    },
    approval: value.approval,
    reason: "Curator-approved preferred French name",
    localizedNameIds,
  };
}

describe("curator-approved localization", () => {
  it("records one accepted localization decision that pins the approval and the current names", async () => {
    const value = await localizationFixture();
    const before = await rows(value.dataset, "localized-names.jsonl");
    const input = await approvalInput(value);
    const dry = await approveLocalizedNames(input, {
      ...value.options,
      dryRun: true,
    });
    expect(dry).toMatchObject({ dryRun: true, localizedNames: 1 });
    expect(await fingerprint(value.dataset)).toBe(input.baseDatasetSha256);

    const result = await approveLocalizedNames(input, value.options);
    expect(result).toMatchObject({
      dryRun: false,
      reviewId: input.review.id,
      localizedNames: 1,
      baseDatasetSha256: input.baseDatasetSha256,
      datasetSha256: dry.datasetSha256,
    });
    expect(await rows(value.dataset, "localized-names.jsonl")).toEqual(before);
    const decision = (await rows(value.dataset, "packet-decisions.jsonl")).find(
      (row) => row.id === result.decisionId,
    )!;
    expect(decision).toEqual({
      id: result.decisionId,
      transactionId: input.transactionId,
      kind: "localization",
      approval: value.approval,
      reviewId: input.review.id,
      disposition: "accept",
      reason: input.reason,
      records: [
        { collection: "localized-names", id: french.id, value: french },
      ],
    });
    expect(
      (await rows(value.dataset, "reviews.jsonl")).find(
        (row) => row.id === input.review.id,
      ),
    ).toEqual(input.review);
    expect(await fingerprint(value.dataset)).toBe(result.datasetSha256);

    // No frozen packet backs the decision; the deep audit accepts it after regeneration.
    await generateIntegratedReviewPackets({
      ...value.generatorOptions,
      repositoryRoot: value.root,
    });
    const deep = await validateCurationDataset({
      ...value.options,
      deep: true,
    });
    expect(deep.structural.issues).toEqual([]);
    expect(deep.sourceAudit.issues).toEqual([]);
  });

  it("keeps the approval through a reviewed revision of an approved name", async () => {
    const value = await localizationFixture();
    const approved = await approveLocalizedNames(
      await approvalInput(value),
      value.options,
    );
    // Without a successor decision a direct edit no longer matches the pinned value.
    const edited = { ...french, preferred: false };
    const directory = join(value.root, "direct-edit");
    await cp(value.dataset, directory, { recursive: true });
    await writeFile(
      join(directory, "localized-names.jsonl"),
      [edited, alias].map((row) => JSON.stringify(row)).join("\n") + "\n",
    );
    const direct = await validateCurationDataset({
      ...value.options,
      datasetDirectory: directory,
    });
    expect(direct.structural.issues.map((row) => row.message)).toContain(
      `Current packet history differs from authored record ${french.id}`,
    );

    const revision = await reviseCurationRecords(
      {
        schemaVersion: "1.0.0",
        transactionId: "localization-revision-fixture",
        baseDatasetSha256: await fingerprint(value.dataset),
        review: {
          id: "review-localization-revision",
          purpose: "content",
          status: "accepted",
          reviewedAt: "2026-12-08T00:00:00Z",
          reviewerId: "curator-fixture",
        },
        approval: value.approval,
        reason: "Prefer another name",
        revisions: [
          {
            collection: "localized-names",
            id: french.id,
            previousValueSha256: contentDigest(french),
            value: edited,
            reason: "Not preferred",
          },
        ],
      },
      value.options,
    );
    expect(revision.decisions).toHaveLength(1);
    expect(revision.decisions[0]!.supersedesDecisionId).toBe(
      approved.decisionId,
    );
    const successor = (
      await rows(value.dataset, "packet-decisions.jsonl")
    ).find((row) => row.supersedesDecisionId === approved.decisionId)!;
    expect(successor).toMatchObject({
      kind: "localization",
      approval: value.approval,
      disposition: "accept",
      records: [
        {
          collection: "localized-names",
          id: french.id,
          value: edited,
          previousValue: french,
        },
      ],
    });
    const validation = await validateCurationDataset(value.options);
    expect(validation.structural.issues).toEqual([]);
  });

  it("rejects stale, missing, already pinned, replayed and unapproved input without changing bytes", async () => {
    const value = await localizationFixture();
    const before = await bytes(value.dataset);
    const input = await approvalInput(value);
    const cases: [LocalizationApprovalInput, string][] = [
      [
        { ...input, baseDatasetSha256: contentDigest("other") },
        "stale authoring dataset",
      ],
      [
        await approvalInput(value, ["name-absent"]),
        "Missing localized-names record name-absent",
      ],
      [
        {
          ...input,
          approval: { ...value.approval, sha256: contentDigest("other") },
        },
        "Approval record digest differs",
      ],
      [
        {
          ...input,
          approval: {
            path: "approvals/absent.json",
            sha256: contentDigest("x"),
          },
        },
        "Approval record is unavailable",
      ],
    ];
    for (const [candidate, message] of cases)
      await expect(
        approveLocalizedNames(candidate, value.options),
      ).rejects.toThrow(message);
    expect(await bytes(value.dataset)).toEqual(before);

    await approveLocalizedNames(input, value.options);
    const applied = await bytes(value.dataset);
    await expect(
      approveLocalizedNames(
        {
          ...(await approvalInput(value, [alias.id])),
          transactionId: input.transactionId,
        },
        value.options,
      ),
    ).rejects.toThrow("Transaction already applied");
    await expect(
      approveLocalizedNames(
        await approvalInput(value, [french.id], "second-approval"),
        value.options,
      ),
    ).rejects.toThrow(
      `Localized name ${french.id} already has a current localization decision`,
    );
    expect(await bytes(value.dataset)).toEqual(applied);
  });

  it("fails structural validation when the pinned approval changes", async () => {
    const value = await localizationFixture();
    await approveLocalizedNames(await approvalInput(value), value.options);
    await writeFile(
      join(value.root, value.approval.path),
      JSON.stringify({ curator: "someone else" }) + "\n",
    );
    const result = await validateCurationDataset(value.options);
    expect(result.structural.issues.map((row) => row.code)).toContain(
      "APPROVAL_CHECKSUM_MISMATCH",
    );
    await rm(join(value.root, value.approval.path));
    const missing = await validateCurationDataset(value.options);
    expect(missing.structural.issues).toContainEqual(
      expect.objectContaining({
        code: "MISSING_FILE",
        path: join(value.root, value.approval.path),
      }),
    );
  });

  it("keeps packet decisions and approval decisions distinct in the schema", () => {
    const id = "urn:hortinis:plants:schema:authoring:v1:packet-decision";
    const decision = {
      id: "decision",
      transactionId: "transaction",
      kind: "localization",
      approval: {
        path: "approvals/localization.json",
        sha256: contentDigest("a"),
      },
      reviewId: "review",
      disposition: "accept",
      reason: "Approved",
      records: [
        { collection: "localized-names", id: french.id, value: french },
      ],
    };
    expect(validate(id, decision).valid).toBe(true);
    for (const invalid of [
      { ...decision, kind: "assertion" },
      { ...decision, disposition: "reject" },
      { ...decision, records: [] },
      {
        ...decision,
        records: [{ collection: "assertions", id: "a", value: { id: "a" } }],
      },
      { ...decision, draftManifestSha256: contentDigest("draft") },
      {
        ...decision,
        source: {
          packetId: "p",
          packetSha256: contentDigest("p"),
          sourceRecordKey: {},
        },
      },
    ])
      expect(validate(id, invalid).valid).toBe(false);
    const withoutApproval = Object.fromEntries(
      Object.entries(decision).filter(([key]) => key !== "approval"),
    );
    expect(validate(id, withoutApproval).valid).toBe(false);
  });
});
