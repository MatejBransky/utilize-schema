---
'@utilize/zod': minor
---

Add an `unknownFormats` option (`--unknown-formats` in the CLI) that drops the formats JSON Schema does not define. schemars writes a `format` for every number (`double`, `uint`, `int32`, `uint8`, …); none of them validates anything, but each one added a `.meta({ format })`. With `unknownFormats: 'drop'`, `{ "type": "number", "format": "double" }` becomes plain `z.number()`. A format is kept when it is a JSON Schema format, a Zod string format that `formatMode: 'assert'` validates (`url`, `base64`, `cuid`, …) or a key of `formatMap`. The default, `'annotate'`, keeps every format as before.
