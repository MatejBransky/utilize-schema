---
'@utilize/json-schema': minor
'@utilize/zod': minor
'@utilize/effect': minor
'@utilize/typescript': minor
---

Add draft-03 support. The parser now recognizes `http://json-schema.org/draft-03/schema#`, resolves `id` as the base URI, and normalizes the draft-03 spellings before generation: boolean `required` on a property, `divisibleBy`, `extends`, `disallow`, boolean exclusive bounds and `type` entries that are schemas. The legacy formats `ip-address`, `host-name` and `time` map to their validators, and `color` keeps the draft-03 CSS rules.

All three generators pass the official suite's draft-03 cases: Zod and Effect Schema 179/179 cases (947 assertions), TypeScript 120/169 at the type level. Draft-03 documents cannot be checked with the built-in Ajv validator, because Ajv 8 has no draft-03 meta-schema; pass another validator to `--validate`.
