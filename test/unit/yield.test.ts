import { describe, expect, it } from "vitest";
import { projectCatalog } from "../../src/domain/catalog-projection.js";
import { projectYield } from "../../src/domain/yield-projection.js";
import { validate } from "../../src/schema/validation-api.js";
import {
  validateValidationDataset,
  type ValidationDataset,
} from "../../src/curation/validation-dataset.js";

const value = {
  unit: "kg/m2",
  minimum: 3.1,
  maximum: 5,
  harvestedPart: { en: "fresh pepper fruit", fr: "fruits frais de poivron" },
  timeBasis: "crop-cycle",
  massBasis: "total-fresh-before-grading",
  areaBasis: "planted-area",
};

const assertion = {
  id: "assertion-yield-test",
  subject: { type: "plant-concept", id: "plant-test" },
  predicate: "yield",
  value,
  contextId: "context-test",
  evidenceReferenceIds: ["evidence-test"],
  reviewId: "review-content-test",
};

const dataset: ValidationDataset = {
  taxa: [],
  taxonomicNames: [],
  plantConcepts: [],
  cultivarGroups: [],
  cultivars: [],
  localizedNames: [],
  facts: [],
  rules: [],
  contexts: [
    {
      id: "context-test",
      geographicScope: {
        type: "specified",
        geographicContextIds: ["area-test"],
      },
      growingSystem: "outdoor",
      propagation: "unknown",
      lifeStage: "growing_plant",
      productionSetting: "home-garden",
    },
  ],
  geographicContexts: [
    {
      id: "area-test",
      status: "active",
      kind: "source-location",
      name: "Olsztyn, Poland",
      evidenceReferenceIds: ["evidence-test"],
    },
  ],
  assertions: [assertion],
  reviews: [
    { id: "review-content-test", purpose: "content", status: "accepted" },
    { id: "review-rights-test", purpose: "rights", status: "accepted" },
  ],
  evidence: [
    {
      id: "evidence-test",
      sourceRecordKey: {
        recordId: "trial-table-2",
        source: {
          sourceId: "source-test",
          sourceReleaseId: "release-test",
          sourceManifestId: "manifest-test",
        },
      },
      locator: "Table 2 / Total fresh yield",
      rights: {
        licenceId: "licence-test",
        reviewId: "review-rights-test",
        decision: "pending-review",
      },
    },
  ],
  licences: [{ id: "licence-test", commercialUse: "allowed" }],
};

describe("yield", () => {
  it("validates an authored yield and projects it with its context and source lineage", () => {
    expect(
      validate("urn:hortinis:plants:schema:authoring:v1:assertion", assertion)
        .valid,
    ).toBe(true);
    const facts = projectYield(dataset, "authoring");
    expect(facts).toEqual([{ ...assertion, status: "active" }]);
    expect(projectCatalog(dataset, "authoring")["plant-fact"]).toEqual(facts);
    expect(
      dataset.evidence.find(
        (record) => record.id === assertion.evidenceReferenceIds[0],
      ),
    ).toMatchObject({ locator: "Table 2 / Total fresh yield" });
  });

  it("keeps yields with pending rights out of the commercial profile", () => {
    expect(projectYield(dataset, "commercial")).toEqual([]);
  });

  it("rejects authored yields that break the comparable measurement basis", () => {
    const schema = "urn:hortinis:plants:schema:authoring:v1:assertion";
    for (const invalid of [
      { ...value, unit: "t/ha" },
      { ...value, massBasis: "marketable" },
      { ...value, areaBasis: "row-length" },
      { ...value, timeBasis: "week" },
      { ...value, harvestedPart: "fresh pepper fruit" },
      { ...value, minimum: undefined },
      { ...value, amount: 4 },
      { ...value, minimum: 0 },
    ]) {
      expect(
        validate(schema, {
          ...assertion,
          value: JSON.parse(JSON.stringify(invalid)) as unknown,
        }).valid,
      ).toBe(false);
    }
  });

  it("accepts a fresh yield whose mass basis the source does not state", () => {
    expect(
      validate("urn:hortinis:plants:schema:authoring:v1:assertion", {
        ...assertion,
        value: { ...value, massBasis: "not-stated" },
      }).valid,
    ).toBe(true);
  });

  it("reports reversed yield bounds", () => {
    const issues = validateValidationDataset({
      ...dataset,
      assertions: [{ ...assertion, value: { ...value, minimum: 6 } }],
    });
    expect(issues).toContainEqual(
      expect.objectContaining({
        code: "INVALID_VALUE_RANGE",
        recordId: assertion.id,
      }),
    );
  });
});
