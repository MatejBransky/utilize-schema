---
'@utilize/zod': patch
---

Reject keys that an object with `additionalProperties: false` does not declare when it is combined with other schemas. `{ "allOf": [{ "type": "object", "properties": { "a": { "type": "string" } }, "additionalProperties": false }, { "type": "object" }] }` generated `z.intersection(z.strictObject({ a: … }), z.object({}))`, and `z.intersection()` drops the `unrecognized_keys` issue of one side when the other side accepts the key, so `{ "a": "x", "b": 1 }` was valid. The same happened through a `$ref` to such an object, a nested `allOf`, a closed object as the only `allOf`, `anyOf` or `oneOf` member next to other keywords, two closed members, a closed object next to `allOf`, and a 2019-09 or 2020-12 `$ref` with sibling keywords. Such an intersection is now wrapped in `z.any().superRefine(…).pipe(…)`, which reports an `Unrecognized key.` issue at every key that a closed member does not declare. The inferred output type does not change, and a closed object that `customSchemaResolver` replaces is left to the custom expression.

An object closed only with `unevaluatedProperties: false` keeps the plain intersection, because the keys that a neighbouring `allOf` or `$ref` evaluates are allowed there too; one that also sets `additionalProperties: false` itself is checked. The suite results do not change.
