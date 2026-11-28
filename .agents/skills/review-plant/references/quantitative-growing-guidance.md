# Quantitative growing guidance

Start with admitted records, exact earlier approvals and pinned sources. Mark
what already exists, what needs a new proposal and what remains unsupported.
Search targeted primary horticulture guidance and trials using the crop or
cultivar, stage, growing system and quantity. Prefer sources that state the
measurement method and growing context. Keep experiments, commercial field
guides and garden guidance in their recorded scopes.

| Stage or route                            | Search for                                                                                                                                                          | Catalog record                                                                            |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| Direct sow, sow for transplant, germinate | Windows and anchors, depth, spacing, medium, minimum and optimum temperatures, paired days to emergence                                                             | `establishment_guidance`, `germination_profile`; `cultivation-rule` for supported windows |
| Harden, transplant, plant out             | Hardening duration, seedling height or age, planting depth and final spacing, independent soil and air criteria, measurement depth, local or frost-relative windows | `establishment_guidance`; `cultivation-rule` for separately reviewed supported timing     |
| Grow, flower, set fruit, overwinter       | Day and night preferences, heat or frost injury or survival, stage and part, exposure, protection, endpoint and mitigation trigger                                  | `growing_temperature`, `temperature_guidance`, `care_guidance`                            |
| Water, feed, harvest, store               | Stage-specific amounts and intervals, dose basis, anchored time to harvest, curing and storage conditions                                                           | `watering_guidance`, `nutrition_guidance`, `harvest_guidance`, `days_to_first_harvest`    |

For each thermal quantity preserve its source unit, comparison, medium, time
basis, duration and measurement depth when stated. Keep the endpoint explicit:
germination delay, injury, survival and fruit set support different uses. Keep
an optimum or a hardiness class in its source role. An omitted duration,
measurement or stage stays unknown.

Keep source-backed conditions that must hold together in the same step. Use
`allOfTemperatureConditions` for numeric conjunctions, a step `duration` for
time spent in an operation, and a timing interval for distance from an anchor.
Keep the paired germination temperature and duration in the same observation.
Keep different sources and alternative routes traceable. Validate proposed
values against the pinned schema and report unsupported representations as gaps.
The catalog domain docs describe the [establishment fields](../../../../docs/domain/establishment-guidance.md)
and [temperature fields](../../../../docs/domain/temperature-guidance.md).

In the single curator summary, identify by route and stage the proposed values,
existing coverage and material missing evidence. After explicit approval, map
the exact approved claims and source locators to their catalog records, run the
authorized admission workflow, and check the authoring and consumer projections
for preservation of units, conditions, scope and provenance. An observation
can support display or a manually checked recommendation. Automated timing
requires a separately reviewed rule and matching local inputs. Apply claim-level
rights independently before commercial projection.
