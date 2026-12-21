---
'@utilize/zod': patch
---

Keep the value type of an object whose keys all have to match one pattern. `{ "type": "object", "patternProperties": { "^-?\\d+$": { "type": "string" } }, "additionalProperties": false }` generated `z.looseObject({}).superRefine(…)`, which infers `{ [k: string]: unknown }`. It now generates `z.record(z.string(), z.string()).superRefine(…)`, which infers `Record<string, string>` and still rejects every key that the pattern does not match with an `Unrecognized key.` issue at that key. The keys are checked by the refinement and not by a regex key schema, because `z.intersection()` drops a record's `invalid_key` issue when the other side accepts the key, so an `allOf` would accept keys that the pattern forbids. Objects with several patterns, with `properties` or `required`, or with `additionalProperties` other than `false` are generated as before.

An object with `patternProperties` next to an `additionalProperties` schema and no `properties`, such as `{ "patternProperties": { "^x_": { "type": "number" } }, "additionalProperties": { "type": "string" } }`, was generated as `z.record(z.string(), z.string())`, which checked every key against `additionalProperties` and rejected `{ "x_a": 1 }`. It is now validated like any other object with patterns.
