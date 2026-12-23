---
'@utilize/json-schema': patch
---

`Meta.additionalPropertiesFromUnevaluated` is `true` on a node whose `additionalProperties` the parser copied from `unevaluatedProperties`. A generator can then tell that copy, which also allows the keys a neighbouring applicator evaluates, from an `additionalProperties` the schema sets itself.
