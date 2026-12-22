import { describe, expect, it } from "vitest";
import { projectCatalog } from "../../src/domain/catalog-projection.js";
import {
  validateValidationDataset,
  type DatasetRecord,
  type ValidationDataset,
} from "../../src/curation/validation-dataset.js";
import { validate } from "../../src/schema/validation-api.js";

const assertionSchema = "urn:hortinis:plants:schema:authoring:v1:assertion";
const factSchema = "urn:hortinis:plants:schema:v1:plant-fact";

function assertion(
  predicate: string,
  value: unknown,
  subject: { type: string; id: string } = {
    type: "plant-concept",
    id: "plant-test",
  },
  id = `assertion-${predicate}`,
) {
  return {
    id,
    subject,
    predicate,
    value,
    contextId: "context-test",
    evidenceReferenceIds: ["evidence-test"],
    reviewId: "review-content-test",
  };
}

function valid(predicate: string, value: unknown, subjectType?: string) {
  const record = assertion(
    predicate,
    value,
    subjectType ? { type: subjectType, id: "subject-test" } : undefined,
  );
  const authoring = validate(assertionSchema, record);
  const fact = validate(factSchema, { ...record, status: "active" });
  return authoring.valid && fact.valid;
}

const bilingual = {
  en: "A short hot pepper used green or allowed to ripen red.",
  fr: "Un piment fort et court, utilisé vert ou laissé à mûrir jusqu’au rouge.",
};

describe("display descriptions", () => {
  it("accepts one bounded English and French summary on concepts and cultivar groups", () => {
    expect(valid("display_description", { description: bilingual })).toBe(true);
    expect(
      valid(
        "display_description",
        { description: bilingual },
        "cultivar-group",
      ),
    ).toBe(true);
  });

  it.each([
    ["a cultivar subject", { description: bilingual }, "cultivar"],
    ["English only", { description: bilingual.en }, undefined],
    ["a missing translation", { description: { en: bilingual.en } }, undefined],
    [
      "more than 240 characters",
      { description: { ...bilingual, fr: "x".repeat(241) } },
      undefined,
    ],
    ["extra properties", { description: bilingual, note: "x" }, undefined],
  ])("rejects %s", (_label, value, subjectType) => {
    expect(valid("display_description", value, subjectType)).toBe(false);
  });
});

describe("variety traits", () => {
  const traits = {
    traits: [
      { trait: "stature", stature: "compact", part: "plant" },
      {
        trait: "length",
        part: "fruit",
        quantity: { minimum: 10, maximum: 14, unit: "cm" },
        qualifier: "typical",
      },
      {
        trait: "fruit-colour",
        part: "fruit",
        text: { en: "Red when ripe", fr: "Rouge à maturité" },
      },
      {
        trait: "size-class",
        part: "tuber",
        rating: {
          label: "Moyenne",
          score: 5,
          scheme: "SEMAE/FN3PT ordinal calibration reference",
        },
      },
      {
        trait: "bolting",
        comparedWith: "Santo",
        quantity: { amount: 3, unit: "wk" },
        text: { en: "Bolts later", fr: "Monte plus tard" },
      },
      {
        trait: "vine-length",
        part: "plant",
        quantity: { maximum: 3, unit: "m" },
        qualifier: "up-to",
      },
      {
        trait: "other",
        label: { en: "Drying use", fr: "Usage pour le séchage" },
        text: { en: "Used for drying", fr: "Utilisé pour le séchage" },
      },
    ],
  };

  it("accepts stature codes, measured traits, ratings and comparisons on cultivars and plant concepts", () => {
    expect(valid("variety_traits", traits, "cultivar")).toBe(true);
    expect(valid("variety_traits", traits, "plant-concept")).toBe(true);
    for (const stature of ["compact", "dwarf", "miniature", "standard", "tall"])
      expect(
        valid("variety_traits", { traits: [{ trait: "stature", stature }] }),
      ).toBe(true);
  });

  it.each([
    ["a cultivar-group subject", traits.traits[0], "cultivar-group"],
    ["stature without a code", { trait: "stature" }, "cultivar"],
    [
      "a stature code on another trait",
      { trait: "habit", stature: "compact", text: bilingual },
      "cultivar",
    ],
    ["an unknown stature", { trait: "stature", stature: "patio" }, "cultivar"],
    [
      "an inch length",
      { trait: "length", quantity: { amount: 6, unit: "[in_i]" } },
      "cultivar",
    ],
    [
      "a mass in metres",
      { trait: "mass", quantity: { amount: 2, unit: "m" } },
      "cultivar",
    ],
    [
      "an amount with a range",
      { trait: "length", quantity: { amount: 6, minimum: 5, unit: "cm" } },
      "cultivar",
    ],
    ["a trait without a value", { trait: "habit" }, "cultivar"],
    ["English-only text", { trait: "habit", text: "Bushy" }, "cultivar"],
    [
      "an unlabelled other trait",
      { trait: "other", text: bilingual },
      "cultivar",
    ],
    [
      "a qualifier without a quantity",
      { trait: "habit", text: bilingual, qualifier: "typical" },
      "cultivar",
    ],
  ])("rejects %s", (_label, trait, subjectType) => {
    expect(valid("variety_traits", { traits: [trait] }, subjectType)).toBe(
      false,
    );
  });
});

describe("eating quality", () => {
  it("accepts an attributed description with source taste words, a culinary class and a fry-colour rating", () => {
    expect(
      valid(
        "eating_quality",
        {
          description: {
            en: "Gurney’s describes the roots as sweet and mild.",
            fr: "Gurney’s décrit les racines comme douces et sucrées.",
          },
          attributedTo: "Gurney’s",
          part: "root",
          tasteTags: ["sweet", "mild"],
        },
        "cultivar",
      ),
    ).toBe(true);
    expect(
      valid(
        "eating_quality",
        {
          description: {
            en: "Suited to frying with a light fry colour.",
            fr: "Adaptée à la friture, avec une couleur de friture claire.",
          },
          attributedTo: "ARVALIS",
          culinaryClass: { scheme: "French potato cooking group", label: "B" },
          ratings: [
            {
              attribute: "fry-colour",
              rating: { label: "light", score: 7, scheme: "ARVALIS" },
            },
          ],
        },
        "cultivar",
      ),
    ).toBe(true);
  });

  it.each([
    ["no attribution", { description: bilingual }],
    [
      "an unknown taste tag",
      { description: bilingual, attributedTo: "x", tasteTags: ["umami"] },
    ],
    ["English-only text", { description: bilingual.en, attributedTo: "x" }],
  ])("rejects %s", (_label, value) => {
    expect(valid("eating_quality", value, "cultivar")).toBe(false);
  });
});

describe("closed guidance gaps", () => {
  const nutrition = (actions: unknown[], relationship = "independent") => ({
    evaluation: "source-guidance-only",
    relationship,
    actions,
  });

  it("keeps the existing nutrition action shapes and adds source feeding guidance", () => {
    expect(
      valid(
        "nutrition_guidance",
        nutrition([
          {
            action: "base-fertilization-on-soil-test",
            prerequisites: ["soil-test"],
          },
        ]),
      ),
    ).toBe(true);
    expect(
      valid(
        "nutrition_guidance",
        nutrition([
          {
            action: "feed",
            strength: "recommended",
            setting: "container",
            product: "Organic high-potassium liquid fertiliser",
            interval: { amount: 14, unit: "d" },
            dose: "product-label",
            allOfTiming: [{ kind: "before", anchor: "figs start ripening" }],
          },
        ]),
      ),
    ).toBe(true);
    expect(
      valid(
        "nutrition_guidance",
        nutrition([
          {
            action: "limit-nutrient-input",
            strength: "required",
            nutrient: "N",
            limit: {
              relation: "maximum",
              quantity: { amount: 90, unit: "kg/ha" },
              period: "year",
            },
          },
          {
            action: "test-soil",
            strength: "required",
            interval: { amount: 8, unit: "a" },
            intervalLimit: "maximum",
          },
          {
            action: "restrict-inputs",
            strength: "required",
            excludedInputs: ["Sewage sludge", "Urban compost"],
          },
          {
            action: "avoid-excess-nutrient",
            strength: "prohibited",
            nutrient: "N",
            risk: "Spindly stems and fewer flowers",
          },
          {
            action: "maintain-soil-fertility",
            strength: "recommended",
            fertilityLevel: "moderate",
          },
        ]),
      ),
    ).toBe(true);
  });

  it.each([
    ["a feed without strength", [{ action: "feed", product: "Feed" }]],
    [
      "a nitrogen caution without a nutrient",
      [{ action: "avoid-excess-nutrient", strength: "prohibited" }],
    ],
    [
      "a limit on a feed",
      [
        {
          action: "feed",
          strength: "recommended",
          limit: {
            relation: "maximum",
            quantity: { amount: 1, unit: "kg/ha" },
            period: "year",
          },
        },
      ],
    ],
    [
      "an input restriction without inputs",
      [{ action: "restrict-inputs", strength: "required" }],
    ],
    [
      "an interval in kilograms per hectare",
      [
        {
          action: "feed",
          strength: "recommended",
          interval: { amount: 14, unit: "kg/ha" },
        },
      ],
    ],
  ])("rejects %s", (_label, actions) => {
    expect(valid("nutrition_guidance", nutrition(actions))).toBe(false);
  });

  it("requires two nutrition alternatives", () => {
    const feed = { action: "feed", strength: "optional", product: "Feed" };
    expect(valid("nutrition_guidance", nutrition([feed], "alternatives"))).toBe(
      false,
    );
    expect(
      valid(
        "nutrition_guidance",
        nutrition(
          [feed, { ...feed, product: "Granular feed" }],
          "alternatives",
        ),
      ),
    ).toBe(true);
  });

  it("adds care actions, durations, method ratings and observations without an action", () => {
    expect(
      valid("care_guidance", {
        evaluation: "observation-dependent",
        groups: [
          {
            relationship: "alternatives",
            actions: [
              {
                action: "terminate",
                target: "Cover crop",
                method: "Plough",
                rating: { label: "Very well suited" },
              },
              {
                action: "terminate",
                target: "Cover crop",
                method: "Frost",
                rating: { label: "Poorly suited" },
                dimensions: [
                  {
                    measure: "temperature",
                    unit: "Cel",
                    value: -13,
                    relation: "minimum",
                  },
                  {
                    measure: "temperature",
                    unit: "Cel",
                    value: -5,
                    relation: "maximum",
                  },
                ],
              },
            ],
          },
          {
            relationship: "independent",
            actions: [
              {
                action: "blanch",
                strength: "recommended",
                target: "Leaf stalks",
                duration: { minimum: 4, maximum: 5, unit: "wk" },
              },
              {
                action: "remove-cover",
                strength: "recommended",
                target: "Row cover",
              },
            ],
          },
        ],
      }),
    ).toBe(true);
    expect(
      valid("care_guidance", {
        evaluation: "observation-dependent",
        observations: [
          {
            kind: "risk",
            text: "Long stems can hamper tine cultivators.",
            target: "Field equipment",
          },
        ],
      }),
    ).toBe(true);
    expect(
      valid("care_guidance", {
        evaluation: "observation-dependent",
        groups: [
          {
            relationship: "independent",
            actions: [{ action: "blanch", target: "Leaf stalks" }],
          },
        ],
      }),
    ).toBe(false);
    expect(
      valid("care_guidance", { evaluation: "observation-dependent" }),
    ).toBe(false);
  });

  const pollination = (extra: Record<string, unknown>) => ({
    evidenceBasis: "horticultural-advice",
    sourceSetting: "Home garden",
    limitations: ["No cultivar list."],
    ...extra,
  });
  const handRule = {
    effect: "allow-pollen-transfer",
    mechanism: "hand-pollination",
    outcome: "adequate-pollination",
    recipientQualifier: "Flowers",
    when: ["Insects are scarce"],
  };
  const crossRule = {
    effect: "improves-production",
    mechanism: "cross-pollination",
    outcome: "fruit-set",
    recipientQualifier: "Tested selections",
    when: ["Flowering"],
  };

  it("adds self-fertility, hand pollination and named or described pollen donors", () => {
    expect(
      valid(
        "pollination_guidance",
        pollination({ fertility: { status: "self-fertile" } }),
      ),
    ).toBe(true);
    expect(
      valid(
        "pollination_guidance",
        pollination({
          fertility: {
            status: "varies-by-cultivar",
            guidance: "Check fertility.",
          },
          rules: [
            handRule,
            {
              ...crossRule,
              pollenDonor: {
                cultivarName: "Afourer",
                qualifier: "Afourer pollen",
              },
            },
            {
              ...crossRule,
              effect: "risk-to-quality",
              outcome: "seediness",
              pollenDonor: {
                description: "A compatible cultivar",
                qualifier: "Overlapping bloom",
              },
            },
          ],
        }),
      ),
    ).toBe(true);
  });

  it.each([
    ["neither rules nor fertility", {}],
    [
      "a hand rule with a donor",
      {
        rules: [
          {
            ...handRule,
            pollenDonor: { cultivarName: "Afourer", qualifier: "x" },
          },
        ],
      },
    ],
    [
      "a donor with both a subject and a name",
      {
        rules: [
          {
            ...crossRule,
            pollenDonor: {
              subject: { type: "cultivar", id: "cultivar-test" },
              cultivarName: "Afourer",
              qualifier: "x",
            },
          },
        ],
      },
    ],
    ["a cross rule without a donor", { rules: [crossRule] }],
  ])("rejects pollination with %s", (_label, extra) => {
    expect(valid("pollination_guidance", pollination(extra))).toBe(false);
  });

  const establishment = (dimensions: unknown[]) => ({
    evaluation: "observation-dependent",
    series: [
      {
        steps: [
          {
            action: "direct-sow",
            material: "seed",
            layout: "block",
            dimensions,
          },
        ],
      },
    ],
  });

  it("adds seed rates, seed mass, seed density and rows per block with paired units", () => {
    expect(
      valid(
        "establishment_guidance",
        establishment([
          {
            role: "seed-rate",
            quantity: { minimum: 22, maximum: 35, unit: "kg/ha" },
          },
          {
            role: "thousand-seed-mass",
            quantity: { minimum: 25, maximum: 40, unit: "g" },
          },
          {
            role: "target-seed-density",
            quantity: { amount: 90, unit: "seed/m2" },
          },
          {
            role: "rows-per-block",
            quantity: { amount: 4, unit: "row" },
            limit: "minimum",
          },
        ]),
      ),
    ).toBe(true);
    expect(
      valid(
        "establishment_guidance",
        establishment([
          { role: "seed-rate", quantity: { amount: 22, unit: "cm" } },
        ]),
      ),
    ).toBe(false);
    expect(
      valid(
        "establishment_guidance",
        establishment([
          { role: "within-row", quantity: { amount: 22, unit: "kg/ha" } },
        ]),
      ),
    ).toBe(false);
  });

  it("adds shoots, harvest periods, planting anchors and harvest dimensions", () => {
    expect(
      valid("harvest_guidance", {
        operation: "harvest-timing",
        part: "shoot",
        guidance: "Do not pick for two years after planting.",
        timing: [
          {
            role: "time-to-harvest",
            start: "planting",
            end: "harvest",
            duration: { unit: "a", minimum: 2 },
          },
          {
            role: "harvest-period",
            start: "harvest",
            end: "end-of-harvest",
            duration: { unit: "wk", maximum: 8 },
            condition: "Established crowns",
          },
        ],
        dimensions: [
          { measure: "height", unit: "cm", value: 18, relation: "maximum" },
        ],
      }),
    ).toBe(true);
    expect(
      valid("harvest_guidance", {
        operation: "harvest-timing",
        part: "shoot",
        guidance: "x",
        timing: [
          {
            role: "harvest-period",
            start: "planting",
            end: "harvest",
            duration: { unit: "wk", maximum: 8 },
          },
        ],
      }),
    ).toBe(false);
  });

  it("adds a clay content range and calcareous material to site options", () => {
    expect(
      valid("site_guidance", {
        options: [
          {
            role: "needed",
            texture: "clay",
            material: "calcareous",
            clayContent: { unit: "%", minimum: 30 },
          },
        ],
      }),
    ).toBe(true);
    expect(
      valid("site_guidance", {
        options: [{ role: "needed", clayContent: { unit: "%" } }],
      }),
    ).toBe(false);
  });
});

describe("dataset checks for the new predicates", () => {
  function dataset(assertions: DatasetRecord[]): ValidationDataset {
    return {
      taxa: [],
      plantConcepts: [
        { id: "concept-generic", status: "active", kind: "generic" },
        {
          id: "concept-accession",
          status: "active",
          kind: "supplier-accession",
        },
      ],
      cultivars: [],
      facts: [],
      rules: [],
      contexts: [],
      assertions,
      reviews: [],
      evidence: [],
    };
  }
  const messages = (rows: DatasetRecord[]) =>
    validateValidationDataset(dataset(rows))
      .filter((issue) =>
        ["INVALID_SCOPE", "INVALID_VALUE_RANGE"].includes(issue.code),
      )
      .map((issue) => issue.message);
  const traits = {
    traits: [
      { trait: "length", quantity: { minimum: 5, maximum: 4, unit: "cm" } },
    ],
  };

  it("limits variety traits to cultivars, growing types and supplier accessions and checks ranges", () => {
    expect(
      messages([
        assertion("variety_traits", traits, {
          type: "plant-concept",
          id: "concept-generic",
        }),
      ]),
    ).toEqual([
      "A variety trait quantity has reversed bounds.",
      "Variety traits require a cultivar, growing type or supplier accession, not a generic plant concept",
    ]);
    expect(
      messages([
        assertion(
          "variety_traits",
          { traits: [{ trait: "stature", stature: "dwarf" }] },
          { type: "plant-concept", id: "concept-accession" },
        ),
      ]),
    ).toEqual([]);
  });

  it("allows one active display description per subject", () => {
    const subject = { type: "plant-concept", id: "concept-generic" };
    const value = { description: bilingual };
    expect(
      messages([
        assertion("display_description", value, subject, "description-1"),
        assertion("display_description", value, subject, "description-2"),
      ]),
    ).toEqual([
      "Subject plant-concept/concept-generic already has active display description description-1",
    ]);
  });

  it("accepts a pollen donor named outside the catalog", () => {
    expect(
      messages([
        assertion("pollination_guidance", {
          evidenceBasis: "trial-result",
          sourceSetting: "Citrus collection",
          limitations: ["Trial selections only."],
          rules: [
            {
              effect: "improves-production",
              mechanism: "cross-pollination",
              outcome: "fruit-set",
              recipientQualifier: "Tested selections",
              when: ["Flowering"],
              pollenDonor: {
                cultivarName: "Afourer",
                qualifier: "Afourer pollen",
              },
            },
          ],
        }),
      ]),
    ).toEqual([]);
  });

  it("projects the new predicates as consumer plant facts with their bilingual text", () => {
    const rows = [
      assertion("display_description", { description: bilingual }),
      assertion(
        "variety_traits",
        { traits: [{ trait: "stature", stature: "compact" }] },
        { type: "plant-concept", id: "concept-accession" },
      ),
    ];
    const projected = projectCatalog(
      {
        ...dataset(rows),
        reviews: [
          { id: "review-content-test", purpose: "content", status: "accepted" },
        ],
      },
      "authoring",
    )["plant-fact"];
    expect(projected).toEqual(
      rows.map((row) => ({ ...row, status: "active" })),
    );
  });
});
