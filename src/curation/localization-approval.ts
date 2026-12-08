import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { validate } from "../schema/validation-api.js";
import {
  assertSchema,
  digest,
  field,
  records,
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

export interface LocalizationApprovalInput {
  readonly schemaVersion: "1.0.0";
  readonly transactionId: string;
  readonly baseDatasetSha256: string;
  readonly review: RecordValue;
  readonly approval: { readonly path: string; readonly sha256: string };
  readonly reason: string;
  readonly localizedNameIds: readonly string[];
}

export interface LocalizationApprovalOptions extends CurationOptions {
  /** Validate and fingerprint a staged copy without publishing it. */
  readonly dryRun?: boolean;
  /** Failure injection at the transaction boundary; not exposed by the CLI. */
  readonly onPhase?: (phase: TransactionPhase) => Promise<void>;
}

/**
 * Records one accepted localization decision for existing localized names that a curator
 * approved outside a frozen TAXREF proposal. The decision pins the approval bytes and the
 * current name values, in one atomic transaction. It changes no localized name.
 */
export async function approveLocalizedNames(
  input: LocalizationApprovalInput,
  options: LocalizationApprovalOptions = {},
) {
  const paths = curationPaths(options);
  const api = options.validationApi ?? { validate };
  assertSchema(
    api,
    "urn:hortinis:plants:schema:curation:v1:localization-approval-input",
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
        "Localization approval references a stale authoring dataset (including manifest)",
      );
    const original = await readCollections(paths.dataset, descriptors);
    const collections = new Map(
      [...original].map(([key, rows]) => [key, [...rows]]),
    );
    const reviews = collections.get("reviews");
    const decisions = collections.get("packet-decisions");
    const names = collections.get("localized-names");
    if (reviews === undefined || decisions === undefined || names === undefined)
      throw new Error(
        "Dataset must declare reviews, packet-decisions and localized-names",
      );
    if (decisions.some((row) => row.transactionId === input.transactionId))
      throw new Error(
        "Transaction already applied; replay or transaction ID reuse is rejected",
      );
    const reviewId = field(input.review, "id");
    if (reviews.some((row) => row.id === reviewId))
      throw new Error(`Review ${reviewId} already exists`);
    // Structural validation reads the pinned approval, so even a dry run needs it.
    await verifyApproval(paths.root, input.approval);

    // A name already pinned by a current localization decision keeps that decision.
    const pinned = new Set(
      currentRecords(decisions)
        .filter((row) => row.kind === "localization")
        .flatMap((row) => records(row.records).map((entry) => entry.id)),
    );
    const entries = input.localizedNameIds.map((id) => {
      const value = names.find((row) => row.id === id);
      if (value === undefined)
        throw new Error(`Missing localized-names record ${id}`);
      if (pinned.has(id))
        throw new Error(
          `Localized name ${id} already has a current localization decision`,
        );
      return { collection: "localized-names", id, value };
    });

    reviews.push(input.review);
    const decision: RecordValue = {
      id: mintStableId(
        input.transactionId,
        "packet-decisions",
        "localization-approval",
      ),
      transactionId: input.transactionId,
      kind: "localization",
      approval: input.approval,
      reviewId,
      disposition: "accept",
      reason: input.reason,
      records: entries,
    };
    assertSchema(
      api,
      "urn:hortinis:plants:schema:authoring:v1:packet-decision",
      decision,
    );
    decisions.push(decision);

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
            `Localization approval would produce an invalid dataset: ${prospective.issues.map((row) => row.message).join("; ")}`,
          );
      },
      beforePublish: async () => {
        if (
          (await authoringFingerprint(paths.dataset, descriptors)) !== before ||
          !(await verifyApproval(paths.root, input.approval))
        )
          throw new Error(
            "Dataset or approval changed while the localization was staged",
          );
      },
    });
    return {
      transactionId: input.transactionId,
      dryRun: options.dryRun === true,
      decisionId: field(decision, "id"),
      reviewId,
      localizedNames: entries.length,
      baseDatasetSha256: before,
      datasetSha256,
      ...(retainedBackup === undefined ? {} : { retainedBackup }),
    };
  } finally {
    await release();
  }
}

/** The approval record must exist with the pinned bytes. */
async function verifyApproval(
  root: string,
  approval: LocalizationApprovalInput["approval"],
): Promise<boolean> {
  let bytes: Buffer;
  try {
    bytes = await readFile(resolve(root, approval.path));
  } catch (error) {
    throw new Error(`Approval record is unavailable: ${approval.path}`, {
      cause: error,
    });
  }
  if (digest(bytes) !== approval.sha256)
    throw new Error(`Approval record digest differs: ${approval.path}`);
  return true;
}
