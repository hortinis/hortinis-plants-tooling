# Display descriptions, variety traits and eating quality

- Status: validated

Three plant-fact predicates hold descriptive claims that the guidance predicates do not. Each is an
assertion on one exact subject with its own context, evidence and review, and projects unchanged as a
consumer `plant-fact`. No value is inherited by a parent, child, comparison or cultivar. Gardener-facing
text is a required English and French pair (`englishFrenchText`); a legacy single-language string is not
accepted. Codes, units, cultivar denominations, scheme names and source labels keep their canonical
form.

| Predicate             | Subject types                                                              | Localizable text paths                          |
| --------------------- | -------------------------------------------------------------------------- | ----------------------------------------------- |
| `display_description` | `plant-concept` (any kind), `cultivar-group`                               | `/value/description`                            |
| `variety_traits`      | `cultivar`; `plant-concept` of kind `growing-type` or `supplier-accession` | `/value/traits/*/text`, `/value/traits/*/label` |
| `eating_quality`      | `cultivar`, `plant-concept`                                                | `/value/description`                            |

## `display_description`

A short editorial summary of a crop, growing type, crop-use group, production scope, supplier
accession or cultivar group for its picker or browse card. Exact cultivars keep
`cultivar_description`.

```json
{
  "description": {
    "en": "An upright bean grown mainly for the large seeds inside its pods.",
    "fr": "Une légumineuse à port dressé, cultivée surtout pour les grosses graines de ses gousses."
  }
}
```

Both languages are required, each at most 240 characters, with no other property. A subject has at
most one active display description: dataset validation rejects a second one unless an accepted
assertion supersession retires the earlier record.

## `variety_traits`

Source-attributed traits that tell varieties of one crop apart, shown as label and value rows on a
variety card. The value is `{ "traits": [ … ] }` with at least one trait. Each trait has:

- `trait`: one of `fruit-colour`, `skin-colour`, `flesh-colour`, `colour`, `shape`, `size-class`,
  `length`, `width`, `diameter`, `height`, `mass`, `seed-count`, `count`, `texture`, `seed-type`,
  `flowering-type`, `fruiting-type`, `bearing`, `earliness`, `season`, `budbreak`, `bolting`,
  `day-length-group`, `habit`, `stature`, `vigour`, `plant-height`, `spread`, `vine-length`,
  `foliage`, `flower-form`, `productivity`, `pungency`, `keeping-class`, `horticultural-group`,
  `use` or `other`. An `other` trait requires a bilingual `label` for its row.
- `part`, optional: the [harvest guidance](harvest-guidance.md) part codes plus `plant`, `seed`,
  `clove`, `stem`, `shank` and `cane`.
- At least one value: bilingual `text`, a `quantity`, a source `rating` or a `stature` code.
- `quantity`: `amount`, both `minimum` and `maximum`, or a single bound, with a UCUM `unit` of `mm`,
  `cm`, `m`, `g`, `kg`, `1`, `d`, `wk` or `a`. Dimension traits take a length unit, `mass` a mass
  unit and counts `1`. `qualifier` (`approximate`, `up-to`, `at-least`, `typical` or `mean`) needs a
  quantity. A converted inch or pound value records a `unit-conversion` interpretation in its review;
  the original value stays in evidence.
- `rating`: `{ "label", "score"?, "scheme" }` keeps a source scale such as an ordinal calibration
  class or a supplier heat score verbatim.
- `comparedWith`: the denomination of the cultivar a relative trait is stated against.

`stature` takes exactly one of `compact`, `dwarf`, `miniature`, `standard` or `tall`, each only as
stated by the source. The code exists only on the `stature` trait; `growth_habit` has no `compact`
code. A trailing vine length is a `vine-length` trait, not a mature height or spread.

```json
{
  "traits": [
    { "trait": "stature", "stature": "compact", "part": "plant" },
    {
      "trait": "length",
      "part": "fruit",
      "quantity": { "minimum": 10, "maximum": 14, "unit": "cm" }
    },
    {
      "trait": "bolting",
      "comparedWith": "Santo",
      "quantity": { "amount": 3, "unit": "wk" },
      "text": { "en": "Bolts later", "fr": "Monte plus tard" }
    }
  ]
}
```

Dataset validation rejects reversed bounds and a plant concept that is not a growing type or supplier
accession.

## `eating_quality`

The taste, texture or cooking quality of a harvested part, attributed to its source.

```json
{
  "description": {
    "en": "Gurney’s describes the roots as sweet and mild.",
    "fr": "Gurney’s décrit les racines comme douces et sucrées."
  },
  "attributedTo": "Gurney’s",
  "part": "root",
  "tasteTags": ["sweet", "mild"]
}
```

`attributedTo` names the describing source. `tasteTags` takes `sweet`, `fruity`, `mild`, `aromatic`,
`peppery`, `pungent`, `acidic` or `bitter`, only when the source uses the word. `culinaryClass`
(`{ "scheme", "label" }`) keeps a source scheme such as the French potato cooking groups, and
`ratings` keeps a scored attribute such as a fry colour with its scale. Display the attribution with
the text; a consumer filter on taste reads only the tags.
