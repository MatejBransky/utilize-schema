---
'@utilize/json-schema': minor
'@utilize/zod': minor
'@utilize/effect': minor
'@utilize/typescript': minor
---

Add draft-01 support. The parser recognizes `http://json-schema.org/draft-01/schema#` and `.../hyper-schema#`; properties are required unless `optional` is true, `requires` adds a property dependency, `minimumCanEqual` / `maximumCanEqual` become numeric exclusive bounds, and `extends`, `disallow`, `id`, schema-valued `type` and the `ip-address`, `time` and `color` formats behave as in draft-02.

Draft-01 has no `uniqueItems`, which draft-02 added, so a draft-01 schema reports it as a foreign keyword and the generators ignore it.

`maxDecimal` is the one draft-01 keyword with no equivalent in any generator. The parser rejects it with `UnsupportedSchemaFeatureError` instead of ignoring it, because ignoring it would generate a validator looser than the schema.

Draft-01 predates the official test suite, so it has no conformance baseline; unit tests cover the normalization and the generators.
