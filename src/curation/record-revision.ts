import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { validate } from "../schema/validation-api.js";
import {
  assertSchema,
  contentDigest,
  digest,
  field,
  records,
  same,
  type RecordValue,
} from "./curation-artifacts.js";
import { rejectSymlinks } from "./curation-apply.js";
import {
  currentRecords,
  curationPaths,
  type CurationOptions,
} from "./curation-validation.js";
import {
  acquireDatasetLock,
  authoringFingerprint,
  readCollections,
  runDecisionTransaction,
  type TransactionPhase,
} from "./decision-transaction.js";
import { mintStableId } from "./grow-wfo-apply.js";
import { validateGrowWfoDataset } from "./grow-wfo-validation.js";

export interface RecordRevision {
  readonly collection: string;
  readonly id: string;
  readonly previousValueSha256: string;
  readonly value: RecordValue;
  readonly reason: string | RecordValue;
}

export interface RecordRevisionInput {
  readonly schemaVersion: "1.0.0";
  readonly transactionId: string;
  readonly baseDatasetSha256: string;
  readonly review: RecordValue;
  readonly approval: { readonly path: string; readonly sha256: string };
  readonly reason: string | RecordValue;
  readonly revisions: readonly RecordRevision[];
}

export interface RecordRevisionOptions extends CurationOptions {
  /** Validate and fingerprint a staged copy without publishing it. */
  readonly dryRun?: boolean;
  /** Failure injection at the transaction boundary; not exposed by the CLI. */
  readonly onPhase?: (phase: TransactionPhase) => Promise<void>;
}

/**
 * Fields that identify a record beyond its ID. A localized name is its text in one
 * language for one subject: a different name needs a new record, not a revision.
 */
export const revisionIdentityFields: Readonly<
  Record<string, readonly string[]>
> = {
  "localized-names": ["subject", "languageTag", "value"],
};

/**
 * Applies reviewed corrections to existing authored records of any collection in one
 * atomic transaction. IDs never change. Every packet decision that currently pins a
 * revised record is superseded by a successor carrying its frozen evidence, the
 * current record values, and each previous value with its digest.
 */
export async function reviseCurationRecords(
  input: RecordRevisionInput,
  options: RecordRevisionOptions = {},
) {
  const paths = curationPaths(options);
  const api = options.validationApi ?? { validate };
  assertSchema(
    api,
    "urn:hortinis:plants:schema:curation:v1:record-revision-input",
    input,
  );
  await rejectSymlinks(paths.dataset);
  const release = await acquireDatasetLock(paths.dataset);
  try {
    const current = await validateGrowWfoDataset({
      repositoryRoot: paths.root,
      datasetDirectory: paths.dataset,
      validationApi: api,
    });
    if (!current.valid || current.loaded === undefined)
      throw new Error(
        `Current dataset is invalid: ${current.issues.map((row) => row.message).join("; ")}`,
      );
    const descriptors = current.loaded.manifest.collections;
    const before = await authoringFingerprint(paths.dataset, descriptors);
    if (before !== input.baseDatasetSha256)
      throw new Error(
        "Revision input references a stale authoring dataset (including manifest)",
      );
    const original = await readCollections(paths.dataset, descriptors);
    const collections = new Map(
      [...original].map(([key, rows]) => [key, [...rows]]),
    );
    const reviews = collections.get("reviews");
    const decisions = collections.get("packet-decisions") ?? [];
    if (reviews === undefined)
      throw new Error("Dataset does not declare a reviews collection");
    if (
      decisions.some((row) => row.transactionId === input.transactionId) ||
      reviews.some(
        (row) =>
          (row.recordRevisions as RecordValue | undefined)?.transactionId ===
          input.transactionId,
      )
    )
      throw new Error(
        "Transaction already applied; replay or transaction ID reuse is rejected",
      );
    const reviewId = field(input.review, "id");
    if (reviews.some((row) => row.id === reviewId))
      throw new Error(`Revision review ${reviewId} already exists`);
    const approvalVerified = await verifyApproval(
      paths.root,
      input.approval,
      options.dryRun === true,
    );

    const history: RecordValue[] = [];
    const revised = new Map<string, RecordValue>();
    for (const revision of input.revisions) {
      const descriptor = descriptors.find(
        (row) => row.role === revision.collection,
      );
      if (
        descriptor === undefined ||
        revision.collection === "packet-decisions"
      )
        throw new Error(
          `Undeclared or reserved collection ${revision.collection}`,
        );
      const key = `${revision.collection}:${revision.id}`;
      if (revised.has(key))
        throw new Error(`Duplicate revision of ${revision.id}`);
      const rows = collections.get(revision.collection)!;
      const index = rows.findIndex((row) => row.id === revision.id);
      const existing = rows[index];
      if (existing === undefined)
        throw new Error(
          `Cannot revise missing ${revision.collection} record ${revision.id}`,
        );
      if (contentDigest(existing) !== revision.previousValueSha256)
        throw new Error(`Stale revision precondition for ${revision.id}`);
      if (revision.value.id !== revision.id)
        throw new Error(`Revision cannot change record ID ${revision.id}`);
      if (same(existing, revision.value))
        throw new Error(`Revision does not change ${revision.id}`);
      for (const name of revisionIdentityFields[revision.collection] ?? [])
        if (!same(existing[name] ?? null, revision.value[name] ?? null))
          throw new Error(
            `Revision cannot change ${revision.collection} ${name}; a different record needs a new ID`,
          );
      assertSchema(api, descriptor.schemaId, revision.value);
      rows[index] = revision.value;
      revised.set(key, existing);
      history.push({
        collection: revision.collection,
        id: revision.id,
        previousValueSha256: revision.previousValueSha256,
        previousValue: existing,
        valueSha256: contentDigest(revision.value),
        reason: revision.reason,
      });
    }

    const review: RecordValue = {
      ...input.review,
      recordRevisions: {
        transactionId: input.transactionId,
        approval: input.approval,
        reason: input.reason,
        records: history,
      },
    };
    assertSchema(api, "urn:hortinis:plants:schema:v1:review", review);
    reviews.push(review);

    const successors: RecordValue[] = [];
    for (const decision of currentRecords(decisions)) {
      const entries = records(decision.records);
      if (
        !entries.some((row) =>
          revised.has(`${field(row, "collection")}:${field(row, "id")}`),
        )
      )
        continue;
      const successor: RecordValue = {
        ...decision,
        id: mintStableId(
          input.transactionId,
          "packet-decisions",
          `revision:${field(decision, "id")}`,
        ),
        transactionId: input.transactionId,
        records: entries.map((row) => {
          const collection = field(row, "collection");
          const id = field(row, "id");
          const value = collections
            .get(collection)
            ?.find((item) => item.id === id);
          if (value === undefined)
            throw new Error(`Packet history references missing record ${id}`);
          const previous = revised.get(`${collection}:${id}`);
          return previous === undefined
            ? { collection, id, value }
            : {
                collection,
                id,
                value,
                previousValue: row.value,
                previousValueSha256: contentDigest(row.value),
              };
        }),
        supersedesDecisionId: field(decision, "id"),
        revision: {
          reviewId,
          approval: input.approval,
          reason: input.reason,
        },
      };
      assertSchema(
        api,
        "urn:hortinis:plants:schema:authoring:v1:packet-decision",
        successor,
      );
      successors.push(successor);
    }
    if (successors.length > 0) {
      if (!collections.has("packet-decisions"))
        throw new Error("Dataset does not declare packet-decisions");
      collections.get("packet-decisions")!.push(...successors);
    }

    const { datasetSha256, retainedBackup } = await runDecisionTransaction({
      directory: paths.dataset,
      collections,
      descriptors,
      original,
      dryRun: options.dryRun === true,
      ...(options.onPhase === undefined ? {} : { onPhase: options.onPhase }),
      fingerprint: (directory) => authoringFingerprint(directory, descriptors),
      validateStage: async (stage) => {
        const prospective = await validateGrowWfoDataset({
          repositoryRoot: paths.root,
          datasetDirectory: stage,
          validationApi: api,
        });
        if (!prospective.valid)
          throw new Error(
            `Revision would produce an invalid dataset: ${prospective.issues.map((row) => row.message).join("; ")}`,
          );
      },
      beforePublish: async () => {
        if (
          (await authoringFingerprint(paths.dataset, descriptors)) !== before ||
          !(await verifyApproval(paths.root, input.approval, false))
        )
          throw new Error(
            "Dataset or approval changed while the revision was staged",
          );
      },
    });
    return {
      transactionId: input.transactionId,
      dryRun: options.dryRun === true,
      reviewId,
      approvalVerified,
      revised: history.length,
      revisedRecords: history.map((row) => ({
        collection: row.collection,
        id: row.id,
        previousValueSha256: row.previousValueSha256,
        valueSha256: row.valueSha256,
      })),
      decisions: successors.map((row) => ({
        id: field(row, "id"),
        supersedesDecisionId: field(row, "supersedesDecisionId"),
      })),
      baseDatasetSha256: before,
      datasetSha256,
      ...(retainedBackup === undefined ? {} : { retainedBackup }),
    };
  } finally {
    await release();
  }
}

/** The approval record must exist with the pinned bytes; a dry run may precede it. */
async function verifyApproval(
  root: string,
  approval: RecordRevisionInput["approval"],
  allowMissing: boolean,
): Promise<boolean> {
  let bytes: Buffer;
  try {
    bytes = await readFile(resolve(root, approval.path));
  } catch (error) {
    if (allowMissing && (error as NodeJS.ErrnoException).code === "ENOENT")
      return false;
    throw new Error(`Approval record is unavailable: ${approval.path}`, {
      cause: error,
    });
  }
  if (digest(bytes) !== approval.sha256)
    throw new Error(`Approval record digest differs: ${approval.path}`);
  return true;
}
