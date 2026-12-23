import { Meta } from '@utilize/json-schema';
import type { ParsedJSONSchema, ParsedJSONSchemaObject } from '@utilize/json-schema';

import { isRefNode, isSchemaObject, ts } from '../utils';

const UNRECOGNIZED_KEY_ISSUE = ts`ctx.addIssue({
      code: 'custom',
      message: 'Unrecognized key.',
      path: [key],
    });`;

/**
 * Wraps `z.intersection(...)` of `operands` in a check that rejects every key a
 * closed operand (`additionalProperties: false`) does not declare.
 *
 * `z.strictObject()` reports such a key as an `unrecognized_keys` issue, but an
 * intersection drops that issue when the other side accepts the key, so
 * `allOf: [{ properties: { a }, additionalProperties: false }, { type: 'object' }]`
 * would accept `{ a, b }`. The check runs on the raw input and reports a
 * `custom` issue, which no intersection drops.
 */
export function withClosedKeysCheck(expression: string, operands: ParsedJSONSchema[]): string {
	const keySets = closedKeySets(operands);

	if (keySets.length === 0) {
		return expression;
	}

	return ts`z.any().superRefine((value, ctx) => {
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        for (const key of Object.keys(value)) {
          ${rejectUndeclaredKey(keySets)}
        }
      }
    }).pipe(${expression})`;
}

/** The declared keys of each closed operand, without duplicate sets. */
function closedKeySets(operands: ParsedJSONSchema[]): string[][] {
	const unique = new Map<string, string[]>();

	for (const operand of operands) {
		const keys = closedKeysOf(operand);

		if (keys !== undefined) {
			unique.set(JSON.stringify(keys), keys);
		}
	}

	return [...unique.values()];
}

/**
 * The keys a closed object declares. A `$ref` and an `allOf`, `anyOf` or
 * `oneOf` with one member are followed, because each generates the schema it
 * leads to without a check of its own. `visited` ends a reference cycle.
 */
function closedKeysOf(
	schema: ParsedJSONSchema | undefined,
	visited = new Set<ParsedJSONSchemaObject>()
): string[] | undefined {
	if (!isSchemaObject<ParsedJSONSchemaObject>(schema) || visited.has(schema)) {
		return undefined;
	}

	visited.add(schema);

	if (isRefNode(schema)) {
		return closedKeysOf(schema[Meta].reference, visited);
	}

	if (isClosedObject(schema) && !standsForUnevaluated(schema)) {
		return Object.keys(schema.properties ?? {});
	}

	return closedKeysOf(onlyMember(schema), visited);
}

/** The member of an `allOf`, `anyOf` or `oneOf` that has exactly one. */
function onlyMember(schema: ParsedJSONSchemaObject): ParsedJSONSchema | undefined {
	const members = [schema.allOf, schema.anyOf, schema.oneOf].find((list) => list?.length === 1);

	return members?.[0];
}

/**
 * True when the parser copied `additionalProperties: false` from
 * `unevaluatedProperties`. Those keys also include the ones a neighbouring
 * `allOf` or `$ref` evaluates, which the other side of the intersection
 * declares, so the intersection alone is the closer match.
 */
function standsForUnevaluated(schema: ParsedJSONSchemaObject): boolean {
	return schema[Meta].additionalPropertiesFromUnevaluated === true;
}

/**
 * An object with `additionalProperties: false`. One with `patternProperties`
 * is left out: its generated refinement already reports a `custom` issue for
 * an unmatched key.
 */
function isClosedObject(schema: ParsedJSONSchemaObject): boolean {
	const hasPatterns = Object.keys(schema.patternProperties ?? {}).length > 0;

	return schema.additionalProperties === false && !hasPatterns;
}

function rejectUndeclaredKey(keySets: string[][]): string {
	// A closed object without properties rejects every key. An empty array
	// literal is typed `never[]`, so `[].includes(key)` would not type-check.
	if (keySets.some((keys) => keys.length === 0)) {
		return UNRECOGNIZED_KEY_ISSUE;
	}

	const undeclared = keySets.map((keys) => `!${JSON.stringify(keys)}.includes(key)`).join(' || ');

	return ts`if (${undeclared}) {
      ${UNRECOGNIZED_KEY_ISSUE}
    }`;
}
