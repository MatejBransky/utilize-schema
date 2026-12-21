import type { JSONSchema } from '@utilize/json-schema';
import { describe, expect, test } from 'vitest';

import { compileToZod } from './test-utils';

/** Keys that match the pattern hold numbers, every other key holds a string. */
const patternWithAdditionalSchema: JSONSchema = {
	type: 'object',
	patternProperties: { '^x_': { type: 'number' } },
	additionalProperties: { type: 'string' },
};

describe('patternProperties next to an additionalProperties schema', () => {
	test('validates matching keys against the pattern, not additionalProperties', async () => {
		const Root = await compileToZod(patternWithAdditionalSchema);

		expect(Root.safeParse({ x_a: 1, other: 'a' }).success).toBe(true);
		expect(Root.safeParse({ x_a: 'a' }).success).toBe(false);
		expect(Root.safeParse({ other: 1 }).success).toBe(false);
	});

	test('applies to objects only when the schema has no type', async () => {
		const { type: _, ...untyped } = patternWithAdditionalSchema;
		const Root = await compileToZod(untyped);

		expect(Root.safeParse({ x_a: 1, other: 'a' }).success).toBe(true);
		expect(Root.safeParse({ x_a: 'a' }).success).toBe(false);
		expect(Root.safeParse('text').success).toBe(true);
	});

	test("checks an own __proto__ key against additionalProperties with protoKeys: 'validate'", async () => {
		const Root = await compileToZod(patternWithAdditionalSchema, { protoKeys: 'validate' });

		expect(Root.safeParse(JSON.parse('{ "__proto__": "text", "x_a": 1 }')).success).toBe(true);
		expect(Root.safeParse(JSON.parse('{ "__proto__": 1 }')).success).toBe(false);
	});
});
