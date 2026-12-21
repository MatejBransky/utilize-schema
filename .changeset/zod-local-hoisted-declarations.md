---
'@utilize/zod': minor
---

Keep the declarations of repeated inline subschemas local to the generated module. Such a subschema is still declared once and referenced wherever it appears, but as a plain `const` without `export` and without an exported type, because its name only comes from the first place it appears (e.g. `northing_range: EastingRange`) and is an internal deduplication detail. Code that imported one of these hoisted schemas or types can reach it through the schema that contains it, e.g. `BboxFilter.shape.easting_range` and `BboxFilter['easting_range']`, or move the subschema into `$defs` or `definitions` to get a named export. `typeName` no longer applies to them; `schemaName` and `customNameResolver` still do.

A `$ref` wrapped only to keep its annotations, `{ "description": "…", "allOf": [{ "$ref": "#/definitions/Shape" }] }` as schemars writes it for draft-07, is generated inline as `Shape.meta({ … })` again, as in 0.11.0, instead of being hoisted into a second export such as `Shape1` when it appears twice.
