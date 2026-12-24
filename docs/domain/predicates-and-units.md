# Predicate and unit registry

The authoring contract uses a fixed predicate registry. Consumer `plant-fact` records use the fact
predicates and typed values below; cultivation timing is projected into `cultivation-rule`, not treated as
an untyped plant fact.

```text
life_cycle
cultivar_description
tomato_fruit_type
plant_form_description
display_description
variety_traits
eating_quality
horticultural_classification
regulated_seed_eligibility
botanical_scope
taxonomic_source_usage
growth_habit
mature_height
mature_spread
sun_requirement
soil_texture
site_guidance
rotation_classification
harvest_guidance
care_guidance
nutrition_guidance
pollination_guidance
watering_guidance
establishment_guidance
temperature_guidance
soil_ph_range
drainage_requirement
water_requirement
frost_sensitivity
minimum_germination_temperature
germination_profile
growing_temperature
germination_days
days_to_first_harvest
spacing
yield
default_spacing
```

Authored timing predicates are `sowing_window`, `transplant_window`, `harvest_window` and
`growing_degree_days`; they use the same timing structures as cultivation rules. They remain authoring
claims until the source and context support one explicit catalog action. In particular, do not infer
`start_indoors` versus `direct_sow` from an unspecified sowing window. Numeric values always carry explicit
units. Qualitative values remain qualitative when conversion is not defensible. Never infer a range from a
category or fill a missing bound.

Action-bearing `cultivation_window` assertions use the catalog action vocabulary and may retain the source
action, source timing and mapping method alongside the typed value. `identity` mappings must preserve the
source action; a combined sowing-or-transplant claim may only map to `establish_outdoors`. Dynamic
`plant_now`, ambiguous actions and unanchored timing remain deferred decisions.

[Harvest guidance](harvest-guidance.md) uses elapsed intervals with explicit source units,
anchors and endpoints. Its curing and storage quantities retain their source temperature units.

[Planting and establishment guidance](establishment-guidance.md) keeps source timing, preparation,
dimensions and thermal observations on the relevant action. Field seed rates use `kg/ha`, target
seed densities `seed/m2`, thousand-seed mass `g` and block layouts a `row` count; each unit is
paired with its dimension role.

[Display descriptions, variety traits and eating quality](descriptions-and-variety-traits.md) hold
card text, cultivar-distinguishing traits and attributed taste. Their gardener-facing text is an
English and French pair, and trait quantities use the UCUM units `mm`, `cm`, `m`, `g`, `kg`, `1`,
`d`, `wk` and `a`.

## Yield

`yield` records a comparable fresh yield for the exact subject and its cultivation context. The value is
total fresh mass of the named edible part before grading, per square metre of planted growing area,
including internal row spacing and excluding external paths and headlands. The time basis is one complete
crop cycle or, for a bearing perennial, one production year.

```json
{
  "unit": "kg/m2",
  "minimum": 3.1,
  "maximum": 5,
  "harvestedPart": {
    "en": "fresh pepper fruit",
    "fr": "fruits frais de poivron"
  },
  "timeBasis": "crop-cycle",
  "massBasis": "total-fresh-before-grading",
  "areaBasis": "planted-area"
}
```

Use `amount` for a single reported value, or both `minimum` and `maximum` for a supported range; the two
forms are exclusive and the minimum must not exceed the maximum. Compare yields only within matching
harvested parts, time bases and growing systems. Keep the source value, geography and growing system in
evidence and context rather than in the value. Final spacing belongs to establishment guidance in `cm`.

Use `massBasis` `not-stated` when a source, such as a seed catalog, gives a fresh yield per area without
saying whether it was measured before grading. Do not claim a basis the source does not state.

## Default spacing

`default_spacing` is the one final spacing to start from for a crop grown by one method: `sown` in its
final place, after thinning, or `planted` as seedlings, sets, cloves or tubers. Use one record per method.

```json
{
  "method": "planted",
  "withinRow": { "amount": 60, "unit": "cm" },
  "betweenRow": { "amount": 60, "unit": "cm" }
}
```

It is a catalog choice among recorded spacings. Its evidence cites the sources compared and its review
gives the reason. All source spacings stay in establishment guidance.

## Calculated frost-relative windows

Prefer a window that a source states relative to frost. Without one, a `cultivation_window` may be
calculated from a source's calendar window and the average last spring frost of the same place. It uses
`mappingMethod` `calculated-from-calendar` and keeps the window, reference date and location in
`sourceTiming`. The projected cultivation rule carries `basis` `calculated`. Rules without `basis` are
stated by their source.

## Temperature profiles

Cultivation temperature profiles use Celsius (`Cel`) and include only source-supported members:

```json
{ "unit": "Cel", "minimum": 10, "maximum": 30, "optimum": 24 }
```

`minimum`, `maximum` and `optimum` are independently optional; the profile is invalid if all are absent.
When both bounds and an optimum are supplied, the optimum must lie within the bounds. GROW's optimum
germination field may be a scalar optimum or a source-labelled optimum band. The ideal growing-temperature
range is the reported ideal band, not an absolute survival range. GROW temperatures are normalized to
Celsius under a reviewed source-specific mapping and retain the exact original source value in provenance.

Germination duration is conditional on the reported germination temperature. Store the available
components together in a `germination_profile` or, when the source describes a specific action and
its conditions, in one step of `establishment_guidance`. Durations use the UCUM day unit `d`.
Do not publish an unqualified duration when its source specifies an optimum temperature.

Growing-degree-day thresholds use `Cel.d`, an explicit base temperature, the fixed `daily-mean` method and
an explicit accumulation anchor. Soil-temperature thresholds use `Cel` and may carry source-supported
measurement details. A missing anchor, method or unit is not inferred.

[Watering guidance](watering-guidance.md) preserves source depth or volume, rainfall accounting, application or period semantics, and qualitative conditions.

[Temperature and frost guidance](temperature-guidance.md) uses `temperature_guidance`
for source-specific roles, stage, medium, time basis, exposure and protection. Existing simple
frost and temperature predicates remain available for their reviewed records.

[Nutrition and feeding guidance](nutrition-guidance.md) keeps source application quantities,
their product or nutrient basis, original units, denominators, formulation and local-input
prerequisites together.
