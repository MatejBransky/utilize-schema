# Dialects

JSON Schema is a family of dialects. The same keyword can mean different
things, or not exist at all, depending on the dialect a schema declares in
`$schema`. This project resolves the dialect for every schema resource and
checks every keyword against that dialect instead of guessing from keyword
shapes.

## Supported dialects

`draft-01`, `draft-02`, `draft-03`, `draft-04`, `draft-06`, `draft-07`,
`2019-09` and `2020-12`.

The dialect is read per **resource**: the document root and every subschema
that declares a non-fragment `$id` (`id` in draft-01 through draft-04) or its
own `$schema`. An
embedded resource without `$schema` inherits the dialect of its parent. A
schema without `$schema` falls back to `draft-07` unless `fallbackDialect` says
otherwise.

## Keywords by dialect

| Behavior                                     | draft-03                      | draft-04             | draft-06       | draft-07       | 2019-09      | 2020-12                 |
| -------------------------------------------- | ----------------------------- | -------------------- | -------------- | -------------- | ------------ | ----------------------- |
| `$ref` siblings                              | ignored                       | ignored              | ignored        | ignored        | applied      | applied                 |
| Identifier keyword                           | `id`                          | `id`                 | `$id`          | `$id`          | `$id`        | `$id`                   |
| Definitions container                        | not defined                   | `definitions`        | `definitions`  | `definitions`  | `$defs`      | `$defs`                 |
| `required` shape                             | boolean on the property       | array                | array          | array          | array        | array                   |
| `divisibleBy`                                | defined                       | renamed `multipleOf` | `multipleOf`   | `multipleOf`   | `multipleOf` | `multipleOf`            |
| `extends`                                    | defined                       | replaced by `allOf`  | `allOf`        | `allOf`        | `allOf`      | `allOf`                 |
| `disallow`                                   | defined                       | replaced by `not`    | `not`          | `not`          | `not`        | `not`                   |
| Tuple form                                   | `items[]` + `additionalItems` | same                 | same           | same           | same         | `prefixItems` + `items` |
| Exclusive bounds                             | boolean                       | boolean              | number         | number         | number       | number                  |
| Dependencies                                 | `dependencies`                | `dependencies`       | `dependencies` | `dependencies` | `dependent*` | `dependent*`            |
| `const`                                      | not defined                   | not defined          | defined        | defined        | defined      | defined                 |
| `contains`                                   | not defined                   | not defined          | defined        | defined        | defined      | defined                 |
| `minContains` / `maxContains`                | not defined                   | not defined          | not defined    | not defined    | defined      | defined                 |
| `propertyNames`                              | not defined                   | not defined          | defined        | defined        | defined      | defined                 |
| `if` / `then` / `else`                       | not defined                   | not defined          | not defined    | defined        | defined      | defined                 |
| `unevaluatedProperties` / `unevaluatedItems` | not defined                   | not defined          | not defined    | not defined    | defined      | defined                 |
| Boolean schemas                              | not allowed                   | not allowed          | allowed        | allowed        | allowed      | allowed                 |
| `format` default                             | annotation                    | annotation           | annotation     | annotation     | annotation   | annotation              |

`definitions` and `$defs` are accepted as aliases of each other, and `id` /
`$id` only affect naming, so they never fail strict validation. Every other
keyword above is treated as belonging to the dialects marked "defined".

## Draft-03 spellings

Draft-03 is not a subset of draft-06: the keywords were renamed, not dropped.
The normalizer rewrites each one before the generators read it, so a draft-03
document does not need a separate code path:

| Draft-03                                        | Normalized to                           |
| ----------------------------------------------- | --------------------------------------- |
| `required: true` on a property                  | the parent's `required` array           |
| `divisibleBy`                                   | `multipleOf`                            |
| `extends` (schema or array)                     | `allOf`                                 |
| `disallow` (type names, schemas)                | `not`                                   |
| boolean `exclusiveMinimum` / `exclusiveMaximum` | numeric bounds                          |
| `type` entries that are schemas                 | `anyOf`                                 |
| `dependencies` with a string                    | `dependencies` with a one-element array |

The `id` keyword and the legacy format names are resolved in place: `id` is
used for base URIs, `ip-address` maps to `ipv4`, `host-name` to the legacy
hostname rules, `time` to `hh:mm:ss` without an offset, and `color` is the
draft-03 CSS color format. Parse errors and warnings report the draft-03
spellings, not the normalized ones.

## Draft-01 and draft-02 spellings

Draft-01 and draft-02 predate the official test suite, so they are covered by
the repository's own tests instead of a baseline. They use keywords draft-03
replaced:

| Draft-01 / draft-02                                 | Normalized to                                    |
| --------------------------------------------------- | ------------------------------------------------ |
| property without `optional: true`                   | the parent's `required` array (required default) |
| `requires: "name"`                                  | `dependencies: { name: ["name"] }`               |
| `requires: {schema}`                                | `dependencies: { name: schema }`                 |
| `minimumCanEqual: false` / `maximumCanEqual: false` | numeric `exclusiveMinimum` / `exclusiveMaximum`  |
| `divisibleBy` (draft-02 only)                       | `multipleOf`                                     |

The `extends`, `disallow`, `id` and schema-valued `type` spellings behave as in
draft-03, and so do the `ip-address`, `time` and `color` formats. Neither draft
has a `host-name` format; draft-03 added it.
Draft-01 has a `maxDecimal` keyword with no equivalent in any generator, so the
parser rejects it instead of ignoring it and generating a looser validator.

Ajv has no draft-01 or draft-02 meta-schema, so `--validate` needs another
validator for these documents.

## Keyword policy

Generating code that applies a keyword the dialect does not define makes the
output stricter or looser than the standard, so the parser reports foreign
keywords and invalid keyword shapes. Reporting is a warning by default, and
compilation continues:

```ts
await compile({
  input: './schema.json',
  // draft-07 declares `prefixItems`, which 2020-12 replaced `items[]` with
  output: './schema.generated.ts',
});
// warning: "prefixItems" is not part of draft-07. (schema.json/prefixItems)
```

`DialectOptions` on `parse()` and `compile()` controls this:

```ts
await compile({
  input: './schema.json',
  output: './schema.generated.ts',
  keywordPolicy: 'warn', // default
});
```

- `keywordPolicy: 'warn'` (default) reports through `onDialectIssue`, and
  `parse()` also returns the issues as `issues`. The core library never writes
  to the console; the CLIs and the zod/effect `compile()` functions print the
  warnings when no `onDialectIssue` is given.
- `keywordPolicy: 'error'` fails validation instead, which is useful in CI to
  keep generated code faithful to the declared dialect.
- `keywordPolicy: 'ignore'` does not report foreign keywords.

The policy only decides how foreign keywords are reported, not what happens to
them. That depends on the dialect:

- **draft-04 and newer** keep foreign keywords in the schema, and the generators
  skip the ones that would change validation (see [Generation](#generation)).
  Annotations such as `deprecated`, `readOnly` and `examples` are neither
  reported nor skipped, so they work in every one of these dialects.
- **draft-01, draft-02 and draft-03** report every standard keyword the dialect
  does not define. When the dialect was declared or forced, the keyword is also
  removed before generation; as the fallback dialect it is kept best effort.

Valid keywords that no generator supports yet (`$dynamicRef`, `$recursiveRef`)
always fail, whatever the policy.

The other options:

- `dialect`: `'auto'` (default) reads `$schema` per resource; any `DialectId`
  forces one dialect for the whole document.
- `fallbackDialect`: used when a schema omits `$schema`. Default `draft-07`.
- `unknownDialect`: `'fallback'` (default) uses `fallbackDialect` for an
  unrecognized `$schema`; `'error'` rejects it.

The CLIs expose the same options:

```sh
utilize-zod --keyword-policy error --dialect 2020-12 schema.json
utilize-effect --fallback-dialect draft-06 schema.yaml
```

`$ref` siblings are not an error in dialects that ignore them — the
specification only says they are ignored. They are reported as
`ignored-ref-siblings` with the default `keywordPolicy: 'warn'`.

## Schema validation

The parser checks keywords against the dialect, but it does not reject a schema
whose values have the wrong shape: `{"type": "nonsense"}` generates a permissive
schema instead (`z.unknown()` for Zod). Validation is an opt-in step that checks
every resolved document against its dialect's meta-schema:

```sh
pnpm add -D ajv
utilize-zod --validate schema.json
```

```text
schema.json is not a valid draft-07 JSON Schema:
  /type must be equal to one of the allowed values
  /type must be array
```

`--validate` uses Ajv and dispatches to the draft the parser resolved:
draft-04, draft-06, draft-07, 2019-09 or 2020-12. Ajv has no draft-03
meta-schema, so a draft-03 document needs another validator (`--validator` or
`validateSchema`). A document without `$schema`
is validated with the root's dialect, and `--dialect` / `--fallback-dialect`
apply exactly as they do to generation. Every resolved document is checked,
including `$ref` targets, and all findings are reported before anything is
generated. A directory or glob run writes no output when any file fails,
because every input is compiled before the first write.

Ajv is an optional peer dependency of `@utilize/json-schema`, so only the
built-in validator needs it.

> Draft-04 is the one dialect Ajv 8 dropped, so validating a draft-04 schema
> also needs the `ajv-draft-04` package (`pnpm add -D ajv-draft-04`). It is
> imported only when a draft-04 document is validated.

### In code

Pass any validator with `validateSchema`; the callback gets the resolved
dialect, so an adapter can dispatch the same way:

```ts
import { compile } from '@utilize/zod';

await compile({
  input: './schema.json',
  validateSchema: (schema, { dialect }) => myValidator(schema, dialect),
});
```

Return every `SchemaValidationFinding` (`pointer`, `message`, optional
`keyword`). A non-empty result throws `SchemaValidationError` with one report
per document. The built-in adapter is exported too:

```ts
import { ajvValidator } from '@utilize/json-schema/validate/ajv';
```

A document that embeds resources of another dialect is checked as a whole
against the document's dialect; the parser still tracks each embedded resource
for generation.

### Another validator

`--validator <module>` implies `--validate` and replaces Ajv. The module can be
a path relative to `--cwd` or a package specifier, and must export the function
as its default export or as `validateSchema`:

```js
// validator.mjs
export default (schema, { dialect, filePath }) => [];
```

## Generation

Generators read the dialect from each node instead of guessing it from the
keywords:

- **`$ref` siblings** — draft-03/04/06/07 emit only the reference and ignore
  everything next to it. 2019-09/2020-12 intersect the reference with its
  sibling constraints.
- **Tuples** — `items[]` + `additionalItems` before 2020-12, `prefixItems` +
  `items` in 2020-12. The other shape is rejected by `keywordPolicy: 'error'`
  and ignored by `'warn'` / `'ignore'`.
- **Keyword applicability** — `const`, `contains`, `propertyNames`,
  `if`/`then`/`else`, `dependent*`, `minContains`, `maxContains`,
  `unevaluated*` and `$defs` only take effect in dialects that define them.
  With `'warn'` or `'ignore'` a foreign keyword is dropped, so the generated
  schema matches the standard instead of being stricter.
  Draft-01, draft-02 and draft-03 are stricter: every standard keyword they do
  not define is removed before generation.

## Metadata

Every linked node carries the resolved dialect:

```ts
import { dialectOf, Meta, parse } from '@utilize/json-schema';

const { root, issues } = await parse(schema, { cwd, fileName });
const meta = root[Meta];

meta.dialect; // '2020-12'
meta.dialectSource; // 'declared' | 'inherited' | 'fallback' | 'forced'

dialectOf(root); // the full Dialect definition
issues; // DialectIssue[] reported with keywordPolicy: 'warn'
```

A node the parser does not treat as a subschema (for example the `properties`
object itself) carries the dialect of its parent. A referenced file without
`$schema` inherits the dialect of the root document and is marked
`inherited`.
