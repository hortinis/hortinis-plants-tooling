import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";
import {
  findSupplementalPackage,
  supplementalPackagePrefixes,
} from "../../src/curation/prepare-plant-integration.js";
import { readDiscoveryApproval } from "../../src/curation/discovery-approvals.js";
import { catalogFile } from "../support/catalog-file.js";

it("resolves an earlier and a revised supplemental package independently", async () => {
  const root = await mkdtemp(join(tmpdir(), "discovery-provenance-"));
  try {
    const packetId = "packet";
    const evidenceId = "evidence";
    const previous = "1".repeat(64);
    const revised = "2".repeat(64);
    const [, legacyPath] = supplementalPackagePrefixes(
      packetId,
      1,
      previous,
      evidenceId,
    );
    const [revisionPath] = supplementalPackagePrefixes(
      packetId,
      2,
      revised,
      evidenceId,
    );
    const write = async (
      prefix: string,
      packetRevision: number,
      packetSha256: string,
    ) => {
      const path = join(root, prefix, "provenance.json");
      const bytes = JSON.stringify({
        packetId,
        packetRevision,
        packetSha256,
        evidenceId,
      });
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes);
      return bytes;
    };
    const legacy = await write(legacyPath!, 1, previous);
    const dependencies = [{ path: legacyPath + "source.json" }];
    expect(
      await findSupplementalPackage(
        root,
        dependencies,
        packetId,
        2,
        revised,
        evidenceId,
      ),
    ).toBeUndefined();
    const current = await write(revisionPath!, 2, revised);
    dependencies.push({ path: revisionPath + "source.json" });
    expect(
      (
        await findSupplementalPackage(
          root,
          dependencies,
          packetId,
          2,
          revised,
          evidenceId,
        )
      )?.bytes.toString(),
    ).toBe(current);
    expect(
      (
        await findSupplementalPackage(
          root,
          dependencies,
          packetId,
          1,
          previous,
          evidenceId,
        )
      )?.bytes.toString(),
    ).toBe(legacy);
    await write(revisionPath!, 1, previous);
    await expect(
      findSupplementalPackage(
        root,
        dependencies,
        packetId,
        2,
        revised,
        evidenceId,
      ),
    ).rejects.toThrow("Changed revision-qualified");
    expect(
      await readFile(join(root, legacyPath!, "provenance.json"), "utf8"),
    ).toBe(legacy);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

it("rejects a discovery receipt with foreign approved IDs", async () => {
  const root = await mkdtemp(join(tmpdir(), "discovery-receipt-"));
  try {
    const directory =
      "data/curation/plant-review-packets/pr_ce775d05-e4f6-4ae9-b13a-56cb3e15949c/r2";
    await mkdir(join(root, directory), { recursive: true });
    for (const name of ["packet", "discovery", "approval", "photo-approval"]) {
      const path = directory + "/" + name + ".json";
      await writeFile(join(root, path), await readFile(catalogFile(path)));
    }
    const batch = await readDiscoveryApproval(root, directory);
    expect(batch.browse).toHaveLength(1);
    const path = join(root, directory, "approval.json");
    await writeFile(
      path,
      JSON.stringify({
        ...batch.content,
        approvedBrowseMembershipIds: ["other"],
      }),
    );
    await expect(readDiscoveryApproval(root, directory)).rejects.toThrow(
      "Receipt IDs differ",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
