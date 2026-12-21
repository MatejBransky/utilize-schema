import type { JSONSchema } from '@utilize/json-schema';
import { describe, expect, test } from 'vitest';
import type { z } from 'zod';

import { compileToZod, generateCode, ts, typecheckModules } from './test-utils';

/** From issue #257: every key is a signed integer and every value a string. */
const integerKeysSchema: JSONSchema = {
	type: 'object',
	patternProperties: { '^-?\\d+$': { type: 'string' } },
	additionalProperties: false,
};

const refsSchema: JSONSchema = {
	type: 'object',
	properties: { subgeometryRefs: integerKeysSchema },
	required: ['subgeometryRefs'],
};

function issuesOf(schema: z.ZodType, value: unknown) {
	return schema.safeParse(value).error?.issues.map(({ code, path, message }) => ({
		code,
		path,
		message,
	}));
}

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

describe('a single pattern with additionalProperties: false', () => {
	test('generates a record whose keys are checked against the pattern', async () => {
		await expect(generateCode(refsSchema)).resolves.toMatchCode(ts`
      export const Root = z.object({
        subgeometryRefs: z.record(z.string(), z.string()).superRefine((value, ctx) => {
          for (const key of Object.keys(value)) {
            if (!/^-?\d+$/u.test(key)) {
              ctx.addIssue({ code: 'custom', message: 'Unrecognized key.', path: [key] });
            }
          }
        }),
      });
      export type Root = z.infer<typeof Root>;
    `);
	});

	test("checks an own __proto__ key before the record with protoKeys: 'validate'", async () => {
		await expect(generateCode(integerKeysSchema, { protoKeys: 'validate' })).resolves
			.toMatchCode(ts`
      export const Root = z
        .any()
        .superRefine((value, ctx) => {
          if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
            const descriptor = Object.getOwnPropertyDescriptor(value, '__proto__');

            if (descriptor !== undefined) {
              ctx.addIssue({ code: 'custom', message: 'Unrecognized key.', path: ['__proto__'] });
            }
          }
        })
        .pipe(
          z.record(z.string(), z.string()).superRefine((value, ctx) => {
            for (const key of Object.keys(value)) {
              if (!/^-?\d+$/u.test(key)) {
                ctx.addIssue({ code: 'custom', message: 'Unrecognized key.', path: [key] });
              }
            }
          })
        );
      export type Root = z.infer<typeof Root>;
    `);
	});

	test('accepts keys that match the pattern and rejects every other key', async () => {
		const Root = await compileToZod(integerKeysSchema);

		expect(Root.parse({ '12': 'a', '-3': 'b' })).toEqual({ '12': 'a', '-3': 'b' });
		expect(Root.safeParse({}).success).toBe(true);
		expect(issuesOf(Root, { x: 'a' })).toEqual([
			{ code: 'custom', path: ['x'], message: 'Unrecognized key.' },
		]);
		expect(issuesOf(Root, { '1': 5 })).toEqual([
			{
				code: 'invalid_type',
				path: ['1'],
				message: 'Invalid input: expected string, received number',
			},
		]);
		expect(Root.safeParse({ x: 5 }).success).toBe(false);
		expect(Root.safeParse([]).success).toBe(false);
		expect(Root.safeParse('12').success).toBe(false);
	});

	// Zod 4 drops an `invalid_key` issue of a record inside `z.intersection()`
	// when the other side accepts the key, so a regex key schema would let the
	// intersection accept keys that the pattern forbids.
	test('rejects a key that the pattern does not match inside an allOf', async () => {
		const Root = await compileToZod({
			allOf: [
				{ $ref: '#/$defs/Refs' },
				{ type: 'object', properties: { name: { type: 'string' } } },
			],
			$defs: { Refs: integerKeysSchema },
		});

		expect(Root.safeParse({ '1': 'a' }).success).toBe(true);
		expect(Root.safeParse({ name: 'x' }).success).toBe(false);
	});

	test('leaves an own __proto__ key to Zod by default', async () => {
		const Root = await compileToZod(integerKeysSchema);

		expect(Root.parse(JSON.parse('{ "__proto__": 5, "1": "a" }'))).toEqual({ '1': 'a' });
	});

	test("rejects an own __proto__ key with protoKeys: 'validate'", async () => {
		const Root = await compileToZod(integerKeysSchema, { protoKeys: 'validate' });

		expect(issuesOf(Root, JSON.parse('{ "__proto__": "a", "1": "a" }'))).toEqual([
			{ code: 'custom', path: ['__proto__'], message: 'Unrecognized key.' },
		]);
		expect(Root.parse({ '1': 'a' })).toEqual({ '1': 'a' });
	});

	test("validates an own __proto__ key that the pattern matches with protoKeys: 'validate'", async () => {
		const Root = await compileToZod(
			{
				type: 'object',
				patternProperties: { '^__': { type: 'number' } },
				additionalProperties: false,
			},
			{ protoKeys: 'validate' }
		);

		expect(Root.safeParse(JSON.parse('{ "__proto__": 1 }')).success).toBe(true);
		expect(Root.safeParse(JSON.parse('{ "__proto__": "a" }')).success).toBe(false);
	});

	test('checks the keyword siblings on the input', async () => {
		const Root = await compileToZod({
			...integerKeysSchema,
			minProperties: 1,
			propertyNames: { maxLength: 2 },
		});

		expect(Root.safeParse({ '1': 'a' }).success).toBe(true);
		expect(Root.safeParse({}).success).toBe(false);
		expect(Root.safeParse({ '123': 'a' }).success).toBe(false);
	});

	test('accepts null next to the record for a nullable type', async () => {
		const Root = await compileToZod({ ...integerKeysSchema, type: ['object', 'null'] });

		expect(Root.safeParse(null).success).toBe(true);
		expect(Root.safeParse({ '1': 'a' }).success).toBe(true);
		expect(Root.safeParse({ x: 'a' }).success).toBe(false);
	});

	test('parses a recursive pattern value', async () => {
		const Root = await compileToZod({
			type: 'object',
			patternProperties: { '^x-': { $ref: '#' } },
			additionalProperties: false,
		});

		expect(Root.safeParse({ 'x-a': { 'x-b': {} } }).success).toBe(true);
		expect(Root.safeParse({ 'x-a': { other: {} } }).success).toBe(false);
	});

	// The record evaluates its value schema when the module loads, so a
	// recursive pattern in a property needs a getter to defer the reference.
	test.each([
		['a property', (record: JSONSchema): JSONSchema => record, (value: object) => value],
		[
			'the items of a property',
			(record: JSONSchema): JSONSchema => ({ type: 'array', items: record }),
			(value: object) => [value],
		],
	])('parses a recursive pattern value in %s', async (_, wrapSchema, wrapValue) => {
		const Root = await compileToZod({
			type: 'object',
			properties: {
				children: wrapSchema({
					type: 'object',
					patternProperties: { '^x-': { $ref: '#' } },
					additionalProperties: false,
				}),
			},
		});
		const tree = { children: wrapValue({ 'x-a': { children: wrapValue({}) } }) };

		expect(Root.parse(tree)).toEqual(tree);
		expect(Root.safeParse({ children: wrapValue({ 'x-a': { children: 1 } }) }).success).toBe(false);
	});

	test('infers the value type of the pattern', async () => {
		await typecheckModules({
			Refs: `${await generateCode(refsSchema, { importZod: true })}
const value: Root = { subgeometryRefs: { '1': 'a' } };
const ref: string = value.subgeometryRefs['1'];
// @ts-expect-error every value is a string
const bad: Root = { subgeometryRefs: { '1': 2 } };
void ref;
void bad;
`,
			Recursive: `${await generateCode(
				{
					type: 'object',
					patternProperties: { '^x-': { $ref: '#' } },
					additionalProperties: false,
				},
				{ importZod: true }
			)}
const tree: Root = { 'x-a': { 'x-b': {} } };
const child: Root = tree['x-a'];
// @ts-expect-error every value is a tree
const bad: Root = { 'x-a': 1 };
void child;
void bad;
`,
		});
	});

	test.each([
		['properties', { properties: { name: { type: 'string' } } }],
		['required keys', { required: ['1'] }],
		[
			'several patterns',
			{ patternProperties: { '^a': { type: 'string' }, '^b': { type: 'number' } } },
		],
		['an additionalProperties schema', { additionalProperties: { type: 'number' } }],
		['open additional properties', { additionalProperties: true }],
	] satisfies [string, JSONSchema][])('keeps a loose object with %s', async (_, extra) => {
		const code = await generateCode({ ...integerKeysSchema, ...extra });

		expect(code).toContain('looseObject(');
		expect(code).not.toContain('record(');
	});
});
