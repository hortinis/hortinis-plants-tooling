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
- Propose yield in the packet's `harvest` domain. Capture the part harvested,
  source amount and unit, plant/area/row denominator, harvest period and
  growing conditions. Preserve meaningful total/marketable, fresh/dry and
  area-basis distinctions, and perennial age, rootstock or training where
  reported. Distinguish measured trials from planning estimates and derived
  results. Convert bases only with matching density or row geometry and a
  documented area definition. While the pinned tooling lacks a compatible
  yield predicate, set `implementation.predicate` to `null` and
  `implementation.status` to `planned`. Explain the needed representation.
- Propose spacing in the `planting` domain. Use `establishment_guidance` when
  the pinned contract preserves the claim. Preserve final in-row and
  between-row distances together when reported together, along with layout,
  growing system and plant density where supplied. Keep final spacing,
  sowing intervals and thinning specifications distinct.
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
packet links, material gaps and claims awaiting representation. Report group
progress separately from packet completion. Follow the plan and existing
admission workflow for any later approval, admission and internal delivery.
