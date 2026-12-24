import { describe, expect, it } from "vitest";
import { validate } from "../../src/schema/validation-api.js";
import { projectCultivationRules } from "../../src/domain/cultivation-rule-projection.js";
import type { ValidationDataset } from "../../src/curation/validation-dataset.js";

const authoring = "urn:hortinis:plants:schema:authoring:v1:assertion";
const consumer = "urn:hortinis:plants:schema:v1:plant-fact";
const base = {
  id: "assertion-test",
  subject: { type: "plant-concept", id: "plant-test" },
  contextId: "context-test",
  evidenceReferenceIds: ["evidence-test"],
  reviewId: "review-content-test",
};
const spacing = {
  method: "planted",
  withinRow: { amount: 60, unit: "cm" },
  betweenRow: { amount: 60, unit: "cm" },
};
const calculated = {
  action: "transplant",
  timing: {
    type: "relative-day-window",
    anchor: "last_spring_frost",
    startOffsetDays: 30,
    endOffsetDays: 60,
  },
  sourceAction: "transplant",
  sourceTiming: {
    window: {
      type: "calendar-date-window",
      start: { month: 5, day: 1 },
      end: { month: 5, day: 31 },
    },
    referenceDate: { month: 4, day: 1 },
    referenceLocation: "Bordeaux",
  },
  mappingMethod: "calculated-from-calendar",
};
const window = (value: unknown) => ({
  ...base,
  predicate: "cultivation_window",
  value,
});

describe("default spacing", () => {
  it("accepts one distance on each axis for a method", () => {
    const fact = { ...base, predicate: "default_spacing", value: spacing };
    expect(validate(authoring, fact).valid).toBe(true);
    expect(validate(consumer, { ...fact, status: "active" }).valid).toBe(true);
  });

  it("rejects ranges, missing axes, other units and unknown methods", () => {
    for (const value of [
      { ...spacing, withinRow: { minimum: 50, maximum: 60, unit: "cm" } },
      { method: "planted", withinRow: spacing.withinRow },
      { ...spacing, betweenRow: { amount: 0.6, unit: "m" } },
      { ...spacing, method: "transplanted" },
    ]) {
      const fact = { ...base, predicate: "default_spacing", value };
      expect(validate(authoring, fact).valid).toBe(false);
      expect(validate(consumer, { ...fact, status: "active" }).valid).toBe(
        false,
      );
    }
  });
});

describe("calculated frost-relative windows", () => {
  const dataset = (value: unknown) =>
    ({
      taxa: [],
      plantConcepts: [],
      cultivars: [],
      facts: [],
      rules: [],
      contexts: [],
      assertions: [window(value)],
      reviews: [
        { id: "review-content-test", purpose: "content", status: "accepted" },
        { id: "review-rights-test", purpose: "rights", status: "accepted" },
      ],
      evidence: [
        {
          id: "evidence-test",
          rights: {
            licenceId: "licence-test",
            reviewId: "review-rights-test",
            decision: "pending-review",
          },
        },
      ],
      licences: [{ id: "licence-test", commercialUse: "allowed" }],
    }) as unknown as ValidationDataset;

  it("keeps the source calendar and marks the projected rule", () => {
    expect(validate(authoring, window(calculated)).valid).toBe(true);
    expect(projectCultivationRules(dataset(calculated), "authoring")).toEqual([
      expect.objectContaining({
        basis: "calculated",
        timing: calculated.timing,
      }),
    ]);
  });

  it("does not mark a window that the source states", () => {
    const stated = { ...calculated, mappingMethod: "identity" };
    expect(
      projectCultivationRules(dataset(stated), "authoring")[0],
    ).not.toHaveProperty("basis");
  });

  it("requires the source window and the reference frost date", () => {
    for (const value of [
      { ...calculated, sourceTiming: calculated.sourceTiming.window },
      { ...calculated, timing: calculated.sourceTiming.window },
    ])
      expect(validate(authoring, window(value)).valid).toBe(false);
  });
});
