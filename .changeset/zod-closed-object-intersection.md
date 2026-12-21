---
'@utilize/zod': patch
---

Reject keys that an object with `additionalProperties: false` does not declare when it is combined with other schemas. `{ "allOf": [{ "type": "object", "properties": { "a": { "type": "string" } }, "additionalProperties": false }, { "type": "object" }] }` generated `z.intersection(z.strictObject({ a: … }), z.object({}))`, and `z.intersection()` drops the `unrecognized_keys` issue of one side when the other side accepts the key, so `{ "a": "x", "b": 1 }` was valid. The same happened through a `$ref` to such an object, a nested `allOf`, two closed members, a closed object next to `allOf`, and a 2019-09 or 2020-12 `$ref` with sibling keywords. Such an intersection is now wrapped in `z.any().superRefine(…).pipe(…)`, which reports an `Unrecognized key.` issue at every key that a closed member does not declare. The inferred output type does not change.

The 2019-09 and 2020-12 suite results drop by two cases each, to 375/417 and 374/431, the same as `@utilize/effect`. The three cases that now fail only passed because of this bug: `unevaluatedProperties` is mapped to `additionalProperties`, which cannot see the properties that an `allOf` member evaluates. `unevaluatedProperties with boolean schemas` now passes.
