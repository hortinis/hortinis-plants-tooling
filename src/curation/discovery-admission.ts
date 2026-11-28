import { readFile, readdir } from "node:fs/promises";
import { dataRoot } from "../repository-paths.js";
import { validate } from "../schema/validation-api.js";
import {
  type CollectionDescriptor,
  acquireDatasetLock,
  authoringFingerprint,
  readCollections,
  runDecisionTransaction,
} from "./decision-transaction.js";
import {
  catalogPath,
  validateAuthoring,
} from "./reviewed-licensing-acceptance.js";
import {
  assertSchema,
  contentDigest,
  digest,
  field,
  object,
  records,
  same,
  strings,
  containedPath,
  type RecordValue,
} from "./curation-artifacts.js";
import {
  checkPins,
  discoveryDirectories,
  distinctIds,
  frozenDiscoveryScope,
  pilotPath,
  readDiscoveryApproval,
  readPinned,
  requireSame,
  type Pin,
} from "./discovery-approvals.js";
import { mintStableId } from "./grow-wfo-apply.js";
import { findSupplementalPackage } from "./prepare-plant-integration.js";

const mint = (role: string, key: string) =>
  mintStableId("discovery-admission-v1", role, key);
const runSchema = "urn:hortinis:plants:schema:v1:";
const pilotAssets = pilotPath + "/image-selection.json";

export async function planDiscoveryAdmission(
  root: string,
  assetDirectory?: string,
) {
  const directory = await containedPath(root, catalogPath);
  const { dataset, manifest } = await validateAuthoring(root, directory);
  const descriptors: readonly CollectionDescriptor[] = manifest.collections;
  const baseDatasetSha256 = await authoringFingerprint(
    directory,
    manifest.collections,
  );
  const {
    inventory,
    pin: inventoryPin,
    scopes: frozenScopes,
  } = await frozenDiscoveryScope(root);
  const locked = await readPinned(root, "tooling-lock.json");
  const toolingRevision = field(object(locked.value), "revision");
  const pins = new Map<string, Pin>();
  const pin = (row: Pin) => {
    const prior = pins.get(row.path);
    if (prior && prior.sha256 !== row.sha256)
      throw new Error("Conflicting discovery input: " + row.path);
    pins.set(row.path, row);
  };
  pin(inventoryPin);
  pin(locked.pin);
  const subjects = new Map<string, { type: string; id: string }>();
  const rows = new Map<unknown, { row: RecordValue; type: string }>([
    ...dataset.plantConcepts.map(
      (row) => [row.id, { row, type: "plant-concept" }] as const,
    ),
    ...dataset.cultivars.map(
      (row) => [row.id, { row, type: "cultivar" }] as const,
    ),
    ...(dataset.cultivarGroups ?? []).map(
      (row) => [row.id, { row, type: "cultivar-group" }] as const,
    ),
  ]);
  for (const subject of records(inventory.subjects)) {
    const id = field(subject, "id");
    const match = rows.get(id);
    if (
      match?.row.status !== "active" ||
      contentDigest(match.row) !== subject.sha256
    )
      throw new Error("Frozen subject differs from the active catalog: " + id);
    subjects.set(id, { id, type: match.type });
  }

  const pilotContentFile = await readPinned(root, pilotPath + "/approval.json");
  const pilotPhotoFile = await readPinned(
    root,
    pilotPath + "/photo-approval.json",
  );
  const pilotSelection = await readPinned(root, pilotAssets);
  const pilotContent = object(pilotContentFile.value);
  const pilotPhoto = object(pilotPhotoFile.value);
  if (
    pilotContent.status !== "validated" ||
    pilotPhoto.status !== "validated" ||
    pilotPhoto.selectionPath !== pilotAssets ||
    pilotPhoto.selectionSha256 !== pilotSelection.pin.sha256
  )
    throw new Error("Invalid pilot approval");
  const initialPhotos = records(object(pilotSelection.value).assets);
  requireSame(
    initialPhotos.map((row) => ({
      subject: row.subject,
      imageUrl: row.imageUrl,
      imageSha256: object(row.observedFile).sha256,
    })),
    pilotPhoto.approvedAssets,
    "Pilot photo tuples differ from approval",
  );
  for (const asset of initialPhotos) {
    const subject = object(asset.subject);
    requireSame(
      subject,
      subjects.get(field(subject, "id")),
      "Invalid pilot photo subject",
    );
  }
  for (const file of [pilotContentFile, pilotPhotoFile, pilotSelection])
    pin(file.pin);
  const pilotClaims = [];
  for (const item of records(pilotContent.packetApprovals)) {
    const file = await readPinned(
      root,
      `data/curation/plant-review-packets/${field(item, "packetId")}/r${String(item.revision)}/packet.json`,
    );
    const packet = object(file.value);
    const selected = distinctIds(
      records(packet.claims).filter((row) => row.recommendation === "select"),
    );
    const approved = strings(item.approvedClaimIds);
    if (
      packet.id !== item.packetId ||
      packet.revision !== item.revision ||
      file.pin.sha256 !== item.sha256 ||
      approved.length !== new Set(approved).size ||
      approved.some((id) => !selected.has(id))
    )
      throw new Error("Invalid pilot packet approval: " + file.pin.path);
    pin(file.pin);
    pilotClaims.push({
      packet: file.pin,
      packetId: packet.id,
      revision: packet.revision,
      claims: approved,
    });
  }
  const pilotBrowsePins = records(pilotContent.browseCategoryInputs).map(
    (row) => ({ path: field(row, "path"), sha256: field(row, "sha256") }),
  );
  await checkPins(root, pilotBrowsePins);
  for (const file of pilotBrowsePins) pin(file);
  const categoryFile = await readPinned(
    root,
    pilotPath + "/browse-categories.json",
  );
  const membershipFile = await readPinned(
    root,
    pilotPath + "/crop-memberships.json",
  );
  for (const file of [categoryFile, membershipFile])
    requireSame(
      file.pin,
      pins.get(file.pin.path),
      "Unapproved pilot browse input",
    );
  const categories = distinctIds(records(categoryFile.value));
  const byLabel = new Map(
    [...categories.values()].map((row) => [contentDigest(row.label), row]),
  );
  const memberships = new Map<string, RecordValue>();
  const membership = (
    subject: { id: string; type: string },
    categoryId: string,
  ) => {
    const id = mint("browse-memberships", subject.id + ":" + categoryId);
    const existing = memberships.get(id);
    if (existing) return existing;
    const row = { id, subject, categoryId, approvals: [] as string[] };
    memberships.set(id, row);
    return row;
  };
  for (const [subjectId, categoryIds] of Object.entries(
    object(membershipFile.value),
  )) {
    const subject = subjects.get(subjectId);
    if (!subject) throw new Error("Unresolved pilot browse subject");
    for (const id of strings(categoryIds)) {
      if (!categories.has(id)) throw new Error("Unknown pilot category");
      strings(membership(subject, id).approvals).push(
        pilotContentFile.pin.path,
      );
    }
  }

  const assets = new Map<string, { path: string; bytes: Buffer }>();
  async function jpeg(path: string, sha256: string, size: unknown) {
    try {
      const bytes = await readFile(await containedPath(root, path));
      if (
        bytes.length === size &&
        digest(bytes) === sha256 &&
        bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
      ) {
        assets.set(sha256, { path, bytes });
        return true;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    return false;
  }
  const packPilots = [];
  if (assetDirectory) {
    // Match optional cached alternate locations by digest, never by a filename or subject label.
    for (const entry of (
      await readdir(await containedPath(root, assetDirectory))
    ).sort()) {
      const path = assetDirectory + "/" + entry;
      const bytes = await readFile(await containedPath(root, path));
      if (bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255])))
        assets.set(digest(bytes), { path, bytes });
    }
  }
  for (const asset of initialPhotos) {
    const observed = object(asset.observedFile);
    const sha256 = field(observed, "sha256");
    if (assets.get(sha256)?.bytes.length === observed.bytes)
      packPilots.push(asset);
  }
  const accepted: RecordValue[] = [];
  const pending: RecordValue[] = [];
  const claimEntries: RecordValue[] = [];
  const photoPlacements = new Map<string, RecordValue>();
  const captureChecks = new Map<string, string>();
  for (const revision of await discoveryDirectories(root)) {
    const batch = await readDiscoveryApproval(root, revision);
    for (const file of Object.values(batch.pins)) pin(file);
    const packetId = field(batch.packet, "id");
    const packetSha256 = batch.pins.packet.sha256;
    const revisionNumber = Number(batch.packet.revision);
    const rootKey = packetId + ":r" + revisionNumber + ":" + packetSha256;
    const itemReviewId = (kind: string, entry: RecordValue) =>
      mint("reviews", rootKey + ":" + kind + ":" + field(entry, "id"));
    const bind = (id: string) => {
      const scope = batch.scopes.get(id)!;
      const frozen = frozenScopes.get(packetId + ":" + id);
      const exact = object(frozen?.exactCatalogSubject ?? {});
      const declared = scope.catalogSubjectId;
      if (declared && exact.id && declared !== exact.id)
        throw new Error("Conflicting exact subject for scope " + id);
      const subject = subjects.get(String(declared ?? exact.id)) ?? null;
      if ((declared || exact.id) && !subject)
        throw new Error("Scope is outside the active frozen cohort: " + id);
      if (exact.id)
        requireSame(subject, exact, "Frozen mapping has an invalid type");
      return {
        id: frozen?.id ?? mint("scope-mappings", packetId + ":" + id),
        scopeId: id,
        scopeKind: scope.kind,
        label: scope.label,
        parentScopeId: scope.parentScopeId,
        subject,
        ...(exact.id
          ? { frozenMapping: { inventory: inventoryPin, id: frozen?.id } }
          : {}),
        packetSha256,
        revision: revisionNumber,
      };
    };
    const validateEvidence = async (ids: string[]) => {
      const result = [];
      for (const id of ids) {
        const value = batch.evidence.get(id)!;
        const capture = object(value.capture);
        if (capture.kind !== "reference-only") {
          const path = field(capture, "path");
          if (!captureChecks.has(path))
            captureChecks.set(
              path,
              digest(await readFile(await containedPath(root, path))),
            );
          if (captureChecks.get(path) !== capture.sha256)
            throw new Error("Changed approved capture: " + path);
          pin({ path, sha256: field(capture, "sha256") });
        }
        result.push({ evidenceId: id, evidenceSha256: contentDigest(value) });
      }
      return result;
    };
    for (const claim of batch.claims)
      claimEntries.push({
        packetId,
        revision: revisionNumber,
        id: claim.id,
        bindings: strings(claim.scopeIds).map(bind),
        evidence: await validateEvidence(strings(claim.evidenceIds)),
      });
    const browse = [];
    for (const entry of batch.browse) {
      const binding = bind(field(entry, "scopeId"));
      if (
        entry.catalogSubjectId &&
        entry.catalogSubjectId !== binding.subject?.id
      )
        throw new Error(
          "Browse scope differs from packet: " + field(entry, "id"),
        );
      const evidenceIds = strings(entry.evidenceIds);
      const evidence = await validateEvidence(evidenceIds);
      if (!binding.subject || !evidence.length) {
        pending.push({
          packetId,
          revision: revisionNumber,
          kind: "browse",
          id: entry.id,
          binding,
          reason: !binding.subject
            ? "exact-catalog-scope"
            : "missing-source-evidence",
        });
        continue;
      }
      const sources = [];
      for (const evidenceId of evidenceIds) {
        const found = await findSupplementalPackage(
          root,
          manifest.dependencies,
          packetId,
          revisionNumber,
          packetSha256,
          evidenceId,
        );
        if (found) {
          const sourcePin = { path: found.path, sha256: digest(found.bytes) };
          pin(sourcePin);
          sources.push(sourcePin);
        }
      }
      const labelKey = contentDigest(entry.label);
      const category = entry.categoryId
        ? categories.get(field(entry, "categoryId"))
        : byLabel.get(labelKey);
      if (entry.categoryId && !category)
        throw new Error("Unknown approved browse category");
      if (category && !same(category.label, entry.label))
        throw new Error("Approved browse label differs from category");
      const selected = category ?? {
        id: mint("browse-categories", labelKey),
        label: entry.label,
      };
      assertSchema({ validate }, runSchema + "browse-category", selected);
      categories.set(field(selected, "id"), selected);
      byLabel.set(labelKey, selected);
      const current = membership(binding.subject, field(selected, "id"));
      strings(current.approvals).push(itemReviewId("browse", entry));
      browse.push({
        id: current.id,
        proposalId: entry.id,
        binding,
        category: selected,
        evidence,
        sourcePackages: sources,
      });
    }
    const photos = [];
    for (const photo of batch.photos) {
      const proposalId = field(photo, "id");
      const binding = bind(field(photo, "scopeId"));
      const pictured = photo.picturedScopeId
        ? bind(field(photo, "picturedScopeId"))
        : null;
      if (
        photo.catalogSubjectId &&
        photo.catalogSubjectId !== binding.subject?.id
      )
        throw new Error("Photo scope differs from packet: " + proposalId);
      if (photo.use !== "exact-subject" && photo.use !== "crop-fallback")
        throw new Error("Unknown approved photo placement type: " + proposalId);
      const sha256 = field(photo, "sha256");
      const licence = photo.publishedLicence;
      // Use existing reported public terms for unmodified, local rehearsal JPEGs.
      const publicTerms =
        photo.rightsStatus !== "blocked" &&
        typeof licence === "string" &&
        /^(CC (BY|BY-SA) (?:[234]\.0|2\.5)(?:\b|$)|CC0(?:\b|$)|Public domain(?:\b|$))/.test(
          licence,
        ) &&
        typeof photo.publishedCredit === "string" &&
        photo.publishedCredit.trim().length > 0;
      const cached =
        assets.get(sha256)?.bytes.length === photo.byteLength ||
        (typeof photo.cachePath === "string" &&
          (await jpeg(photo.cachePath, sha256, photo.byteLength)));
      const reasons = [
        ...(!binding.subject ? ["exact-catalog-scope"] : []),
        ...(!publicTerms ? ["file-level-reuse-decision"] : []),
        ...(!cached ? ["exact-supported-jpeg-unavailable"] : []),
        ...(photo.use === "exact-subject" &&
        pictured &&
        pictured.subject?.id !== binding.subject?.id
          ? ["pictured-subject-conflict"]
          : []),
      ];
      if (reasons.length) {
        pending.push({
          packetId,
          revision: revisionNumber,
          kind: "photo",
          id: proposalId,
          binding,
          pictured,
          reasons,
        });
        continue;
      }
      const id = mint(
        "photo-placements",
        proposalId + ":" + binding.subject!.id,
      );
      const item = {
        id,
        proposalId,
        binding,
        pictured,
        use: photo.use,
        sha256,
        byteSize: photo.byteLength,
        label: photo.label,
        sourceSubjectLabel: photo.sourceSubjectLabel,
        sourceUrl: photo.sourceUrl,
        fileUrl: photo.fileUrl,
        sourceRevision: photo.sourceRevision,
        observedAt: photo.observedAt,
        licence,
        credit: photo.publishedCredit,
        rightsUrl: photo.rightsUrl,
        rightsStatus: photo.rightsStatus,
        rightsNotes: photo.rightsNotes,
      };
      const existing = photoPlacements.get(id);
      if (
        existing &&
        !same(
          { ...existing, binding: undefined, pictured: undefined },
          { ...item, binding: undefined, pictured: undefined },
        )
      )
        throw new Error("Conflicting reuse of photo placement ID: " + id);
      photoPlacements.set(id, item);
      photos.push(item);
    }
    for (const [kind, entries] of [
      ["browse", browse],
      ["photo", photos],
    ] as const)
      for (const entry of entries) {
        const approval = kind === "browse" ? batch.content : batch.photo;
        const receipt = {
          id: itemReviewId(kind, { id: entry.proposalId }),
          purpose: "content",
          status: "accepted",
          reviewedAt: field(approval, "approvedOn") + "T00:00:00Z",
          reviewerId: "catalog-curator",
          discoveryAdmission: {
            packetId,
            revision: revisionNumber,
            toolingRevision,
            scope: inventoryPin,
            inputs: batch.pins,
            browse: kind === "browse" ? [entry] : [],
            photos: kind === "photo" ? [entry] : [],
          },
        };
        assertSchema({ validate }, runSchema + "review", receipt);
        accepted.push(receipt);
      }
  }
  // Asset paths are local input hints. The frozen receipt binds bytes by content digest.
  const delivered = new Set(
    [...photoPlacements.values()].map((row) => field(row, "sha256")),
  );
  for (const asset of packPilots)
    delivered.add(field(object(asset.observedFile), "sha256"));
  return {
    baseDatasetSha256,
    toolingRevision,
    directory,
    descriptors,
    subjects,
    pins,
    accepted,
    pending,
    claimEntries,
    pilotClaims,
    pilotSelection: initialPhotos,
    packPilots,
    assets: new Map([...assets].filter(([hash]) => delivered.has(hash))),
    categories: [...categories.values()],
    memberships: [...memberships.values()],
  };
}

export async function applyDiscoveryAdmission(
  root: string,
  expected: string,
  assetDirectory?: string,
) {
  const directory = await containedPath(root, catalogPath);
  const unlock = await acquireDatasetLock(directory);
  try {
    const plan = await planDiscoveryAdmission(root, assetDirectory);
    if (plan.baseDatasetSha256 !== expected)
      throw new Error("Stale authoring fingerprint");
    const descriptors = plan.descriptors;
    const original = await readCollections(directory, descriptors);
    const existing = distinctIds(original.get("reviews")!);
    const added = plan.accepted.filter((entry) => {
      const prior = existing.get(field(entry, "id"));
      if (prior) {
        const recorded = { ...prior };
        const previous = { ...object(recorded.discoveryAdmission) };
        const current = { ...object(entry.discoveryAdmission) };
        delete recorded.discoveryTransaction;
        delete previous.toolingRevision;
        delete current.toolingRevision;
        requireSame(
          { ...recorded, discoveryAdmission: previous },
          { ...entry, discoveryAdmission: current },
          "Existing discovery review differs from exact inputs",
        );
      }
      return !prior;
    });
    if (!added.length)
      return { datasetSha256: expected, reviewIds: [], transactionId: null };
    const transactionId = mint(
      "transactions",
      contentDigest({ expected, added }),
    );
    const committed = added.map((row) => ({
      ...row,
      discoveryTransaction: {
        id: transactionId,
        baseDatasetSha256: expected,
      },
    }));
    const collections = new Map(original);
    collections.set("reviews", [...original.get("reviews")!, ...committed]);
    const result = await runDecisionTransaction({
      directory,
      collections,
      original,
      descriptors,
      fingerprint: (stage) => authoringFingerprint(stage, descriptors),
      validateStage: async (stage) => {
        await validateAuthoring(root, stage);
        const staged = distinctIds(
          (await readCollections(stage, descriptors)).get("reviews")!,
        );
        for (const receipt of committed)
          requireSame(
            staged.get(field(receipt, "id")),
            receipt,
            "Discovery admission receipt drift",
          );
      },
      beforePublish: async () => {
        if ((await authoringFingerprint(directory, descriptors)) !== expected)
          throw new Error(
            "Authoring catalog changed during discovery admission",
          );
        await checkPins(root, plan.pins.values());
        await checkPins(
          root,
          [...plan.assets].map(([sha256, asset]) => ({
            path: asset.path,
            sha256,
          })),
        );
        await validateAuthoring(root, directory);
      },
    });
    return { ...result, transactionId, reviewIds: added.map((row) => row.id) };
  } finally {
    await unlock();
  }
}

export async function discoveryCommand(root: string, args: string[]) {
  const [mode, fingerprint, assets, ...extra] = args;
  if (
    extra.length ||
    (mode !== "--plan" && mode !== "--apply") ||
    (mode === "--apply" && !fingerprint)
  )
    throw new Error(
      "Use --plan [asset-directory] or --apply <authoring-sha256> [asset-directory]",
    );
  if (mode === "--apply")
    return applyDiscoveryAdmission(root, fingerprint!, assets);
  if (assets) throw new Error("Unexpected discovery argument");
  const plan = await planDiscoveryAdmission(root, fingerprint);
  return {
    ...plan,
    pins: [...plan.pins.values()],
    subjects: [...plan.subjects.values()],
    assets: [...plan.assets].map(([sha256, asset]) => ({
      sha256,
      path: asset.path,
    })),
  };
}

if (process.argv[1] === import.meta.filename)
  try {
    console.log(
      JSON.stringify(await discoveryCommand(dataRoot(), process.argv.slice(2))),
    );
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
