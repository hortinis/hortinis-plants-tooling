import { readFile, readdir } from "node:fs/promises";
import { resolve } from "node:path";
import { parseJsonStrict } from "../serialization/canonical-json.js";
import { validate } from "../schema/validation-api.js";
import {
  assertSchema,
  containedPath,
  digest,
  field,
  object,
  records,
  same,
  strings,
  type RecordValue,
} from "./curation-artifacts.js";

const packetRoot = "data/curation/plant-review-packets";
export const pilotPath = "data/curation/discovery-pilot";
export const frozenPath = "data/releases/reviewed-catalog/inventory.json";
export type Pin = { path: string; sha256: string };

export async function readPinned(root: string, path: string) {
  const bytes = await readFile(await containedPath(root, path));
  return {
    pin: { path, sha256: digest(bytes) },
    value: parseJsonStrict(bytes),
  };
}

export function distinctIds(rows: RecordValue[]) {
  const index = new Map(rows.map((row) => [field(row, "id"), row]));
  if (index.size !== rows.length) throw new Error("Duplicate record ID");
  return index;
}

export async function readDiscoveryApproval(root: string, directory: string) {
  const [packetFile, discoveryFile, contentFile, photoFile] = await Promise.all(
    ["packet", "discovery", "approval", "photo-approval"].map((name) =>
      readPinned(root, `${directory}/${name}.json`),
    ),
  );
  const packet = object(packetFile!.value);
  const discovery = object(discoveryFile!.value);
  const content = object(contentFile!.value);
  const photo = object(photoFile!.value);
  const packetId = field(packet, "id");
  const revision = packet.revision;
  assertSchema(
    { validate },
    "urn:hortinis:plants:schema:curation:v1:plant-review-proposal",
    packet,
  );
  if (
    directory !== `${packetRoot}/${packetId}/r${String(revision)}` ||
    discovery.packetId !== packetId ||
    discovery.revision !== revision ||
    [content, photo].some(
      (receipt) =>
        receipt.status !== "validated" ||
        receipt.packetId !== packetId ||
        receipt.revision !== revision ||
        receipt.packetSha256 !== packetFile!.pin.sha256 ||
        receipt.discoverySha256 !== discoveryFile!.pin.sha256,
    )
  )
    throw new Error(
      "Discovery receipt has stale revision or digest: " + directory,
    );

  const scopes = distinctIds(records(packet.scopes));
  const evidence = distinctIds(records(packet.evidence));
  const selected = records(packet.claims).filter(
    ({ recommendation }) => recommendation === "select",
  );
  distinctIds(records(packet.claims));
  const memberships = records(discovery.browseMemberships);
  const images = records(discovery.imageCandidates);
  distinctIds(memberships);
  distinctIds(images);
  const verifyIds = (
    approved: unknown,
    allowed: RecordValue[],
    requireAll = false,
  ) => {
    const ids = strings(approved);
    const eligible = new Set(allowed.map((row) => field(row, "id")));
    if (
      ids.length !== new Set(ids).size ||
      ids.some((id) => !eligible.has(id)) ||
      (requireAll && ids.length !== eligible.size)
    )
      throw new Error(
        "Receipt IDs differ from discovery proposal: " + directory,
      );
    return allowed.filter((row) => ids.includes(field(row, "id")));
  };
  const claims = verifyIds(content.approvedClaimIds, selected);
  const browse = verifyIds(
    content.approvedBrowseMembershipIds,
    memberships,
    true,
  );
  const photos = verifyIds(
    photo.approvedImageCandidateIds,
    images.filter((row) => row.primary === true),
    true,
  );
  for (const scope of scopes.values())
    if (scope.parentScopeId && !scopes.has(field(scope, "parentScopeId")))
      throw new Error("Unknown parent scope: " + field(scope, "id"));
  for (const item of [...browse, ...photos]) {
    const id = field(item, "scopeId");
    if (
      !scopes.has(id) ||
      (item.picturedScopeId && !scopes.has(field(item, "picturedScopeId")))
    )
      throw new Error("Unknown discovery scope: " + id);
  }
  for (const row of [...browse, ...claims]) {
    for (const id of strings(row.scopeIds ?? [row.scopeId]))
      if (!scopes.has(id)) throw new Error("Unknown approved scope: " + id);
    for (const id of strings(row.evidenceIds))
      if (!evidence.has(id))
        throw new Error("Unknown approved evidence: " + id);
  }

  return {
    packet,
    content,
    photo,
    pins: {
      packet: packetFile!.pin,
      discovery: discoveryFile!.pin,
      content: contentFile!.pin,
      photo: photoFile!.pin,
    },
    scopes,
    evidence,
    claims,
    browse,
    photos,
  };
}

export async function discoveryDirectories(root: string) {
  const result: string[] = [];
  const absolute = await containedPath(root, packetRoot);
  for (const packetId of (await readdir(absolute)).sort()) {
    for (const revision of (
      await readdir(resolve(absolute, packetId))
    ).sort()) {
      if (!/^r[1-9][0-9]*$/.test(revision)) continue;
      const directory = `${packetRoot}/${packetId}/${revision}`;
      const files = await readdir(resolve(root, directory));
      if (files.includes("discovery.json") && files.includes("approval.json"))
        result.push(directory);
    }
  }
  return result;
}

export async function frozenDiscoveryScope(root: string) {
  const file = await readPinned(root, frozenPath);
  const checksum = await readFile(
    await containedPath(root, frozenPath.replace(/\.json$/, ".sha256")),
    "utf8",
  );
  if (checksum !== `${file.pin.sha256}  inventory.json\n`)
    throw new Error("Invalid frozen inventory checksum");
  const inventory = object(file.value);
  const definition = await readPinned(
    root,
    frozenPath.replace("inventory.json", "profile.json"),
  );
  if (object(definition.value).inventorySha256 !== file.pin.sha256)
    throw new Error("Frozen profile differs from inventory");
  const scopes = new Map<string, RecordValue>();
  for (const row of records(inventory.scopes)) {
    const key = `${field(row, "packetId")}:${field(row, "scopeId")}`;
    if (scopes.has(key)) throw new Error("Duplicate frozen scope: " + key);
    scopes.set(key, row);
  }
  return { inventory, pin: file.pin, scopes };
}

export async function checkPins(root: string, pins: Iterable<Pin>) {
  for (const { path, sha256 } of pins)
    if (digest(await readFile(await containedPath(root, path))) !== sha256)
      throw new Error("Changed discovery input: " + path);
}

export function requireSame(left: unknown, right: unknown, message: string) {
  if (!same(left, right)) throw new Error(message);
}
