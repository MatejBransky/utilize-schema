---
'@utilize/zod': patch
---

Put the `format` of a type array on the union only. `{ "type": ["integer", "null"], "format": "uint" }` generated `z.union([z.int().meta({ format: 'uint' }), z.null().meta({ format: 'uint' })]).meta({ format: 'uint' })`, so even `z.null()` carried a number format. It now generates `z.union([z.int(), z.null()]).meta({ format: 'uint' })`, like `description` and the other annotations already did. The same goes for a `format` next to a `$ref`, `allOf`, `anyOf`, `oneOf`, `const` or `enum`, which was repeated on the intersected copy of the schema, and for a `format` on a schema without a `type`, which was repeated inside its string check. With `formatMode: 'assert'` the string branch of `{ "type": ["string", "null"], "format": "email" }` still validates the email.
