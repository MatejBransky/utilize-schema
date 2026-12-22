---
'@utilize/json-schema': minor
'@utilize/zod': minor
'@utilize/effect': minor
'@utilize/typescript': minor
---

Add draft-02 support. The parser recognizes `http://json-schema.org/draft-02/schema#` and `.../hyper-schema#`, and the normalizer rewrites the draft-02 spellings: a property is required unless `optional` is true, `requires` becomes a property dependency, `minimumCanEqual` / `maximumCanEqual` become numeric exclusive bounds, and `divisibleBy` becomes `multipleOf`. `extends`, `disallow`, `id`, schema-valued `type` and the `ip-address`, `time` and `color` formats behave as in draft-03.

Draft-02 and draft-03 schemas report every standard keyword their dialect does not define, such as `allOf` or `multipleOf`, and ignore it when the dialect is declared. Draft-04 and newer are unchanged: annotations such as `deprecated` and `readOnly` still reach the generated code.

Draft-02 predates the official test suite, so it has no conformance baseline; the parser, all three generators and the playlist behaviour are covered by unit tests. Draft-02 documents cannot be checked with the built-in Ajv validator, because Ajv 8 has no draft-02 meta-schema.
