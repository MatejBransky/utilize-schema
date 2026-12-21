---
'@utilize/json-schema': minor
'@utilize/zod': minor
'@utilize/effect': minor
'@utilize/typescript': minor
---

Leave `/* eslint-disable */` out of the default banner of generated files. Files written by `compile()` and the CLIs now start with the "do not edit" comment only, because how generated code is linted is up to the project: most linters ignore an ESLint directive, and with `reportUnusedDisableDirectives` ESLint reports it or removes it with `--fix`. `generatedFileBanner()` and each generator's `DEFAULT_BANNER` change the same way. To keep the old comment, pass your own banner, which replaces the default one: `bannerComment: '/* eslint-disable */\n/* Generated, do not edit. */\n\n'`. Ignoring the generated files in the linter config (for example `*.generated.ts`) works for the CLIs too, which have no option for a custom banner.
