---
'@utilize/zod': minor
---

Generate records as plain `z.record(z.string(), …)` again by default. Since 0.13.0 every record and every `additionalProperties` catchall was wrapped in `z.any().superRefine(…).pipe(…)` to check an own `__proto__` key of the input. That added about 20 lines per record and made its input type `any`, without making the result safer: Zod leaves `__proto__` out of the parsed value anyway. The check is now behind a new `protoKeys` option (`--proto-keys` in the CLI). `'ignore'`, the default, leaves the key to Zod, so `{ "__proto__": "text", "a": 1 }` parses to `{ a: 1 }`. `'validate'` keeps the 0.13.0 output and rejects that value when `__proto__` does not match `additionalProperties` or a matching `patternProperties` schema. Pass `protoKeys: 'validate'` to keep the old behaviour. A `__proto__` that the schema names in `properties`, `required`, `const` or `enum` is still checked in both modes.
