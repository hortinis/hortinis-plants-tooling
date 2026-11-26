import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { dataRoot } from "../repository-paths.js";
import { validate } from "../schema/validation-api.js";
import {
  parseJsonStrict,
  serializeCanonicalJson,
} from "../serialization/canonical-json.js";
import {
  buildCatalogCandidate,
  ingestCatalogCandidate,
} from "./catalog-candidate.js";
import {
  releaseReferences,
  selectReviewedCatalog,
} from "./reviewed-catalog.js";
import { planDiscoveryAdmission } from "../curation/discovery-admission.js";
import {
  checkPins,
  distinctIds,
  frozenDiscoveryScope,
  pilotPath,
  readPinned,
  requireSame,
} from "../curation/discovery-approvals.js";
import { validateAuthoring } from "../curation/reviewed-licensing-acceptance.js";
import {
  assertSchema,
  contentDigest,
  digest,
  field,
  object,
  records,
  same,
  strings,
  type RecordValue,
} from "../curation/curation-artifacts.js";

const schema = "urn:hortinis:plants:schema:v1:";
const canonical = (value: unknown) =>
  Buffer.from(serializeCanonicalJson(value));
const idOrder = (a: RecordValue, b: RecordValue) =>
  field(a, "id").localeCompare(field(b, "id"), "en");

async function immutableFile(path: string, bytes: Buffer, freeze: boolean) {
  if (freeze) {
    try {
      await writeFile(path, bytes, { flag: "wx" });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  if (!(await readFile(path)).equals(bytes))
    throw new Error("Current inputs disagree with frozen release: " + path);
}

/** Build a local content rehearsal with a separate, pinned delivery index. */
export async function buildInternalDiscoveryCatalog(options: {
  root: string;
  bilingualDirectory: string;
  assetDirectory: string;
  releaseDirectory: string;
  output: string;
  freeze: boolean;
}) {
  const {
    root,
    bilingualDirectory,
    assetDirectory,
    releaseDirectory,
    output,
    freeze,
  } = options;
  const profilePath = join(releaseDirectory, "profile.json");
  const profile = object(parseJsonStrict(await readFile(profilePath)));
  if (profile.mode !== "content-rehearsal" || profile.publishable !== false)
    throw new Error("An internal content rehearsal profile is required");
  const version = field(profile, "version");
  const plan = await planDiscoveryAdmission(root, assetDirectory);
  if (
    plan.toolingRevision !== profile.toolingRevision ||
    plan.baseDatasetSha256 !== profile.datasetSha256
  )
    throw new Error("Profile pins differ from active authoring inputs");
  const { inventory: baseline } = await frozenDiscoveryScope(root);
  const { dataset, manifest } = await validateAuthoring(root, plan.directory);
  const reviews = distinctIds([...dataset.reviews]);
  const admissions = plan.accepted.map((expected) => {
    const current = reviews.get(field(expected, "id"));
    if (!current)
      throw new Error(
        "Discovery record has not been admitted: " + String(expected.id),
      );
    const { discoveryTransaction, ...receipt } = current;
    const admission = object(receipt.discoveryAdmission);
    if (admission.toolingRevision !== profile.admissionToolingRevision)
      throw new Error("Unexpected discovery admission tooling revision");
    requireSame(
      {
        ...receipt,
        discoveryAdmission: {
          ...admission,
          toolingRevision: plan.toolingRevision,
        },
      },
      expected,
      "Discovery decision differs from current pinned inputs",
    );
    if (!discoveryTransaction)
      throw new Error("Missing discovery authoring transaction");
    return current;
  });
  const actual = dataset.reviews.filter((row) => row.discoveryAdmission);
  if (actual.length !== admissions.length)
    throw new Error(
      "Admitted discovery inventory has missing inputs or assets",
    );
  const baseManifestBytes = await readFile(
    join(bilingualDirectory, "manifest.json"),
  );
  if (digest(baseManifestBytes) !== profile.bilingualManifestSha256)
    throw new Error("Different approved bilingual rehearsal manifest");
  const { families: bilingual } =
    await ingestCatalogCandidate(bilingualDirectory);
  const schemas = parseJsonStrict(
    await readFile(join(bilingualDirectory, "schemas.json")),
  );
  const localization = object(
    parseJsonStrict(
      await readFile(join(bilingualDirectory, "candidate-scope.json")),
    ),
  );
  if (
    localization.inventorySha256 !== profile.baseInventorySha256 ||
    object(localization.localizationProposal).sha256 !==
      profile.localizationProposalSha256
  )
    throw new Error("Different approved localization input");
  const families = selectReviewedCatalog(
    dataset,
    [...plan.subjects.keys()],
    "authoring",
  );
  const frozenFamilies = object(baseline.recordSelection);
  for (const [kind, items] of Object.entries(families)) {
    const approved = distinctIds(bilingual[kind] ?? []);
    const frozen = distinctIds(records(frozenFamilies[kind] ?? []));
    families[kind] = items.map((row) => {
      const id = field(row, "id");
      const translation = approved.get(id);
      return translation && frozen.get(id)?.sha256 === contentDigest(row)
        ? translation
        : row;
    });
    if (kind === "localized-name")
      families[kind].push(
        ...[...approved.values()].filter(
          (row) =>
            !items.some((item) => item.id === row.id) &&
            plan.subjects.has(field(object(row.subject), "id")),
        ),
      );
  }
  // Include the content decisions that bind the browse and photo sidecar records.
  families.review!.push(...admissions);
  const live = distinctIds(Object.values(families).flat());
  for (const row of live.values()) {
    const missing = releaseReferences(row).find((id) => !live.has(id));
    if (missing)
      throw new Error("Dangling internal catalog reference: " + missing);
  }
  const sourceIds = new Set(families.source!.map((row) => row.id));
  const sourceKey = (row: RecordValue) =>
    row.sourceRecordKey ? object(object(row.sourceRecordKey).source) : row;
  const evidenceManifests = new Set(
    families["evidence-reference"]!.map(
      (row) => sourceKey(row).sourceManifestId,
    ),
  );
  const dependencies = manifest.dependencies.filter(
    (row) => row.role === "source-manifest" && evidenceManifests.has(row.id),
  );
  const sourceManifests = [];
  for (const dep of dependencies) {
    const input = await readPinned(root, dep.path);
    requireSame(input.pin.sha256, dep.sha256, "Source manifest SHA changed");
    const value = object(input.value);
    assertSchema({ validate }, schema + "source-manifest", value);
    sourceManifests.push(value);
  }
  const sourceReleases = distinctIds(sourceManifests);
  for (const reference of families["evidence-reference"]!) {
    const key = sourceKey(reference);
    const source = sourceReleases.get(field(key, "sourceManifestId"));
    if (
      !source ||
      !sourceIds.has(key.sourceId) ||
      object(source.release).identifier !== key.sourceReleaseId
    )
      throw new Error("Unresolved source release for " + String(reference.id));
  }

  const categories = distinctIds(plan.categories);
  for (const category of categories.values())
    assertSchema({ validate }, schema + "browse-category", category);
  for (const membership of plan.memberships) {
    const subject = object(membership.subject);
    requireSame(
      subject,
      plan.subjects.get(field(subject, "id")),
      "Invalid browse subject",
    );
    if (
      !categories.has(field(membership, "categoryId")) ||
      !strings(membership.approvals).every(
        (id) => reviews.has(id) || id === pilotPath + "/approval.json",
      )
    )
      throw new Error("Unbound browse membership: " + String(membership.id));
  }
  const placements = new Map<string, RecordValue>();
  for (const review of admissions) {
    for (const row of records(object(review.discoveryAdmission).photos)) {
      const id = field(row, "id");
      const binding = object(row.binding);
      const subject = object(binding.subject);
      requireSame(
        subject,
        plan.subjects.get(field(subject, "id")),
        "Invalid photo placement subject",
      );
      const pictured = row.pictured ? object(row.pictured) : null;
      const picturedSubject =
        pictured?.subject ?? (row.use === "exact-subject" ? subject : null);
      if (picturedSubject)
        requireSame(
          picturedSubject,
          plan.subjects.get(field(object(picturedSubject), "id")),
          "Invalid pictured subject",
        );
      const previous = placements.get(id);
      if (previous) {
        strings(previous.approvals).push(field(review, "id"));
        continue;
      }
      placements.set(id, {
        id,
        subject,
        picturedSubject,
        picturedScope: pictured
          ? {
              id: pictured.scopeId,
              label: pictured.label,
              kind: pictured.scopeKind,
            }
          : null,
        use: row.use,
        label: row.label,
        sourceSubjectLabel: row.sourceSubjectLabel,
        kind: "photo",
        sourceUrl: row.sourceUrl,
        fileUrl: row.fileUrl,
        sourceRevision: row.sourceRevision,
        licence: row.licence,
        credit: row.credit,
        rightsUrl: row.rightsUrl,
        rightsStatus: row.rightsStatus,
        rightsNotes: row.rightsNotes,
        byteSize: row.byteSize,
        sha256: row.sha256,
        approvals: [review.id],
      });
    }
  }
  for (const row of plan.packPilots) {
    const subject = object(row.subject);
    const observed = object(row.observedFile);
    const id = "pilot-photo-" + field(subject, "id");
    placements.set(id, {
      id,
      subject,
      picturedSubject: subject,
      picturedScope: null,
      use: "exact-subject",
      label: row.subjectLabel,
      kind: row.kind,
      sourceUrl: row.sourceUrl,
      fileUrl: row.imageUrl,
      licence: row.publishedLicence,
      credit: row.publishedCredit,
      byteSize: observed.bytes,
      sha256: observed.sha256,
      approvals: [pilotPath + "/photo-approval.json"],
    });
  }
  const assets: (RecordValue & { path: string })[] = [...placements.values()]
    .sort(idOrder)
    .map((row) => ({
      ...row,
      mediaType: "image/jpeg",
      path: "images/" + field(row, "sha256") + ".jpg",
    }));
  const index = { formatVersion: 1, catalogVersion: version, assets };
  const sidecar = {
    formatVersion: 1,
    catalogVersion: version,
    categories: [...categories.values()].sort(idOrder),
    memberships: plan.memberships.sort(idOrder),
    photoPlacements: assets.map((row) => ({ ...row })),
    missingPilotAssets: plan.pilotSelection
      .filter((row) => !plan.packPilots.includes(row))
      .map((row) => ({
        subject: row.subject,
        sha256: object(row.observedFile).sha256,
      })),
  };

  const claimAuditPath = field(profile, "claimReconciliation");
  const claimAuditBytes = await readFile(
    join(releaseDirectory, claimAuditPath),
  );
  if (digest(claimAuditBytes) !== profile.claimReconciliationSha256)
    throw new Error("Claim reconciliation differs from its pinned input");
  const claimKey = (row: RecordValue) =>
    [row.packetId, row.revision, row.id].join(":");
  const claimAudit = claimAuditBytes
    .toString("utf8")
    .trimEnd()
    .split("\n")
    .map((line) => object(parseJsonStrict(Buffer.from(line))));
  const auditedKeys = claimAudit.map(claimKey);
  const expectedKeys = [
    ...plan.claimEntries.map(claimKey),
    ...plan.pilotClaims.flatMap((row) =>
      row.claims.map((id) => claimKey({ ...row, id })),
    ),
  ];
  requireSame(
    auditedKeys.sort(),
    expectedKeys.sort(),
    "Claim reconciliation omits or repeats an approved claim",
  );
  for (const row of claimAudit)
    for (const id of strings(row.activeRecordIds))
      if (!live.has(id))
        throw new Error("Missing reconciled active claim record: " + id);
  const evidencePins = [...plan.pins.values()].sort((a, b) =>
    a.path.localeCompare(b.path, "en"),
  );
  const frozen = {
    version,
    mode: "content-rehearsal",
    publishable: false,
    profileSha256: contentDigest(profile),
    toolingRevision: plan.toolingRevision,
    datasetSha256: plan.baseDatasetSha256,
    subjectIds: [...plan.subjects.keys()].sort(),
    evidencePins,
    claimsAndIdentity: Object.fromEntries(
      Object.entries(families).map(([kind, rows]) => [
        kind,
        [...rows]
          .sort(idOrder)
          .map((row) => ({ id: row.id, sha256: contentDigest(row) })),
      ]),
    ),
    browse: sidecar.memberships.map((row) => ({
      id: row.id,
      sha256: contentDigest(row),
    })),
    photoPlacements: assets.map((row) => ({
      id: field(row, "id"),
      sha256: field(row, "sha256"),
      placementSha256: contentDigest(row),
    })),
    claimReconciliation: {
      path: claimAuditPath,
      sha256: profile.claimReconciliationSha256,
      approvedEntries: claimAudit.length,
      pendingEntries: claimAudit.filter((row) => row.disposition === "pending")
        .length,
    },
    pendingDiscovery: plan.pending.map((row) => ({
      packetId: row.packetId,
      revision: row.revision,
      kind: row.kind,
      id: row.id,
      blockers: row.reasons ?? [row.reason],
    })),
  };
  const inventoryBytes = Buffer.from(JSON.stringify(frozen, null, 2) + "\n");
  const inventorySha256 = digest(inventoryBytes);
  await checkPins(root, evidencePins);
  await immutableFile(
    join(releaseDirectory, "inventory.json"),
    inventoryBytes,
    freeze,
  );
  await immutableFile(
    join(releaseDirectory, "inventory.sha256"),
    Buffer.from(inventorySha256 + "  inventory.json\n"),
    freeze,
  );

  await mkdir(output);
  const core = join(output, "catalog");
  const pack = join(output, "image-pack");
  const release = await buildCatalogCandidate(
    core,
    families,
    {
      "schemas.json": schemas,
      "source-manifests.json": sourceManifests.sort(idOrder),
      "candidate-scope.json": {
        mode: "content-rehearsal",
        publishable: false,
        inventorySha256,
        datasetSha256: plan.baseDatasetSha256,
      },
      "discovery.json": sidecar,
    },
    { catalogVersion: version, generatedAt: field(profile, "generatedAt") },
  );
  const indexBytes = canonical(index);
  const imagesDirectory = join(pack, "images");
  await mkdir(imagesDirectory, { recursive: true });
  for (const [sha256, asset] of plan.assets) {
    const path = join(imagesDirectory, sha256 + ".jpg");
    await writeFile(path, asset.bytes);
  }
  for (const row of assets) {
    const bytes = await readFile(join(pack, row.path));
    if (bytes.length !== row.byteSize || digest(bytes) !== row.sha256)
      throw new Error("Photo pack asset differs from approved bytes");
  }
  await writeFile(join(pack, "image-pack.json"), indexBytes);
  const optionalArtifacts = [
    {
      path: "image-pack.json",
      kind: "json-document",
      mediaType: "application/json",
      role: "other",
      byteSize: indexBytes.length,
      sha256: digest(indexBytes),
    },
  ];
  const internal = { ...release, optionalArtifacts };
  assertSchema({ validate }, schema + "release-manifest", internal);
  const manifestBytes = canonical(internal);
  await writeFile(join(core, "manifest.json"), manifestBytes);
  const roundTrip = await ingestCatalogCandidate(core);
  for (const [kind, rows] of Object.entries(families))
    requireSame(
      roundTrip.families[kind] ?? [],
      [...rows].sort(idOrder),
      "Rehearsal round trip changed " + kind,
    );
  if (!same(object(roundTrip.manifest).optionalArtifacts, optionalArtifacts))
    throw new Error("Optional image index missing from round trip");
  return {
    version,
    inventorySha256,
    manifestSha256: digest(manifestBytes),
    imageIndexSha256: digest(indexBytes),
    datasetSha256: plan.baseDatasetSha256,
    subjectCount: plan.subjects.size,
    records: Object.fromEntries(
      Object.entries(families).map(([kind, rows]) => [kind, rows.length]),
    ),
    categories: plan.categories.length,
    memberships: plan.memberships.length,
    photoPlacements: assets.length,
    fallbacks: assets.filter((row) => row.use === "crop-fallback").length,
    assetCount: plan.assets.size,
    pending: frozen.pendingDiscovery.length,
  };
}

if (process.argv[1] === import.meta.filename) {
  try {
    const [mode, releaseDirectory, bilingualDirectory, assetDirectory, output] =
      process.argv.slice(2);
    if (
      !releaseDirectory ||
      !bilingualDirectory ||
      !assetDirectory ||
      !output ||
      (mode !== "--freeze" && mode !== "--build")
    )
      throw new Error(
        "Use --freeze or --build, followed by RELEASE_METADATA BILINGUAL_BASE LOCAL_ASSETS OUTPUT",
      );
    console.log(
      JSON.stringify(
        await buildInternalDiscoveryCatalog({
          root: dataRoot(),
          bilingualDirectory,
          assetDirectory,
          releaseDirectory,
          output,
          freeze: mode === "--freeze",
        }),
      ),
    );
  } catch (error) {
    console.error(error);
    process.exitCode = 1;
  }
}
