---
'@utilize/zod': patch
---

Put the `format` of a type array on the union only. `{ "type": ["integer", "null"], "format": "uint" }` generated `z.union([z.int().meta({ format: 'uint' }), z.null().meta({ format: 'uint' })]).meta({ format: 'uint' })`, so even `z.null()` carried a number format. It now generates `z.union([z.int(), z.null()]).meta({ format: 'uint' })`, like `description` and the other annotations already did. With `formatMode: 'assert'` the string branch of `{ "type": ["string", "null"], "format": "email" }` still validates the email.
