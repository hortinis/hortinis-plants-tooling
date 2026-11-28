# Yield and spacing group reviews

Read `docs/development/yield-and-spacing-plan.md` in the data checkout. Use
the requested group from its queue and resolve its entries to exact catalog
IDs. Keep work within that group. The queue excludes flowers, other
ornamentals and cover crops.

## Research and proposals

- Review in plant-sized units, including each plant's assigned growing types
  and cultivars. Treat exact supplier accessions, aggregates and PDO/PGI
  scopes independently where they occur. Use a focused revision for an
  existing review. Preserve earlier revisions, dispositions and unrelated
  approved claims. Resolve ambiguous bindings before proposing catalog
  application.
- Account for both fields on every assigned subject. For each field, report
  direct evidence, a qualified crop-level estimate for display, an evidence
  gap or inapplicability. Keep a crop-level claim on its approved subject
  and name that subject when citing it for a variety. Keep conflicting
  observations traceable to their own evidence and context.
- Propose yield in the packet's `harvest` domain as total fresh mass of the
  named edible part before grading, per square metre of planted growing area
  over one complete crop cycle. Include internal row spacing and exclude
  external paths and headlands from the area. Use one full production year
  for a bearing perennial. The unit is `kg/m2`. Use a JSON number in `amount` or an ordered
  pair of JSON numbers in `minimum` and `maximum`. Keep the unit, harvest
  basis, growing conditions and source references outside the numerical
  fields. Compare only matching harvested parts, time bases and systems.
- Convert source mass or denominator only when the original measurement
  supports the same harvest definition and period. Use density or row
  geometry and area from the same observation. Keep fruit counts, dry mass,
  partial harvests, marketable-only results and ambiguous area or grade
  definitions as evidence. Leave the comparable yield missing if the source
  cannot support it. Set `implementation.predicate` to `yield` and shape the
  value to `schemas/catalog/v1/yield.schema.json`: `unit` `kg/m2`, `amount` or
  both `minimum` and `maximum`, `timeBasis` `crop-cycle` or
  `production-year`, `massBasis` `total-fresh-before-grading`, `areaBasis`
  `planted-area`, and `harvestedPart` as English and French text. Keep the
  source wording in evidence.
- Propose spacing in the `planting` domain with `establishment_guidance` when
  the pinned contract preserves it. Use `cm` for final plant-to-plant and
  between-row distances, with numeric amounts or ordered numeric ranges.
  Preserve paired distances, the layout and setting. Retain a usable single
  axis with the other axis missing. Keep density, sowing intervals and
  thinning specifications outside the comparable spacing fields.
- Preserve the source release, source record, exact locator, original value,
  geography, available licence information and review state. Prefer relevant
  metropolitan-France evidence, including Corsica, and retain the original
  geography and growing system of other sources. Commercial validation is
  deferred for this work queue. Use the existing packet rights fields to
  record available evidence and uncertainty. Claim-level rights clearance
  applies when preparing a commercial release.

## Handoff

Validate each packet against the schema at the locked tooling revision. Save
one packet revision and one curator approval summary per plant. List each
subject and its yield and spacing dispositions in the group handoff, with
packet links, numeric values in fixed-unit columns, material gaps and claims
awaiting representation. Report group
progress separately from packet completion. Follow the plan and existing
admission workflow for any later approval, admission and internal delivery.
