---
'@utilize/zod': patch
---

Fix the `discriminator` keyword of a `oneOf`, which generated a `z.discriminatedUnion()` that Zod rejected when the module loaded, or code that did not compile, whenever the branches were not plain objects with distinct tag values: for example when two branches shared a tag value, a branch had no tag or a `minProperties`, the property name contained a quote, or the keyword was an OpenAPI `{ "propertyName": "kind" }` object. The keyword now only picks the tag of the discriminated union that a `oneOf` gets when its branches are safe to discriminate; otherwise the `oneOf` is generated like one without the keyword.
