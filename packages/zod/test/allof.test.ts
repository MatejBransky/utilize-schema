import { describe, expect, test } from 'vitest';
import type { JSONSchema } from '@utilize/json-schema';

import { compileToZod, generateCode, ts } from './test-utils';

describe('allOf', () => {
	test('intersects more than two schemas', async () => {
		const Root = await compileToZod({
			allOf: [
				{
					type: 'object',
					properties: { a: { type: 'string' } },
					required: ['a'],
				},
				{
					type: 'object',
					properties: { b: { type: 'number' } },
					required: ['b'],
				},
				{
					type: 'object',
					properties: { c: { type: 'boolean' } },
					required: ['c'],
				},
			],
		});

		expect(Root.safeParse({ a: 'x', b: 1, c: true }).success).toBe(true);
		expect(Root.safeParse({ a: 'x', c: true }).success).toBe(false);
		expect(Root.safeParse({ a: 1, b: 1, c: true }).success).toBe(false);
	});
});

const closedObject: JSONSchema = {
	type: 'object',
	properties: { a: { type: 'string' } },
	additionalProperties: false,
};

describe('allOf with an object that forbids additional properties', () => {
	test('checks the keys of the raw input before the intersection', async () => {
		await expect(generateCode({ allOf: [closedObject, { type: 'object' }] })).toMatchCode(ts`
			export const Root = z
				.any()
				.superRefine((value, ctx) => {
					if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
						for (const key of Object.keys(value)) {
							if (!['a'].includes(key)) {
								ctx.addIssue({ code: 'custom', message: 'Unrecognized key.', path: [key] });
							}
						}
					}
				})
				.pipe(z.intersection(z.strictObject({ a: z.string().optional() }), z.object({})));
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('rejects a key that only the open member allows', async () => {
		const Root = await compileToZod({ allOf: [closedObject, { type: 'object' }] });

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({}).success).toBe(true);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
	});

	test('rejects a key that only the other member declares', async () => {
		const Root = await compileToZod({
			allOf: [{ type: 'object', properties: { a: { type: 'string' } } }, closedObject],
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
	});

	test('accepts only keys that every closed member declares', async () => {
		const Root = await compileToZod({
			allOf: [closedObject, { type: 'object', properties: { b: {} }, additionalProperties: false }],
		});

		expect(Root.safeParse({}).success).toBe(true);
		expect(Root.safeParse({ a: 'x' }).success).toBe(false);
		expect(Root.safeParse({ b: 1 }).success).toBe(false);
	});

	test('rejects every key when the closed member declares no properties', async () => {
		const Root = await compileToZod({
			allOf: [{ type: 'object', additionalProperties: false }, { type: 'object' }],
		});

		expect(Root.safeParse({}).success).toBe(true);
		expect(Root.safeParse({ a: 1 }).success).toBe(false);
	});

	test('follows a $ref to the closed object', async () => {
		const Root = await compileToZod({
			$defs: { Closed: closedObject },
			allOf: [{ $ref: '#/$defs/Closed' }, { type: 'object' }],
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
	});

	test('rejects an extra key through a nested allOf', async () => {
		const Root = await compileToZod({
			allOf: [{ allOf: [closedObject, { type: 'object' }] }, { type: 'object' }],
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
	});

	test('rejects an extra key when the closed member also has refinements', async () => {
		const Root = await compileToZod({
			allOf: [{ ...closedObject, minProperties: 1, not: { required: ['z'] } }, { type: 'object' }],
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
	});

	test('rejects keys of the allOf members when the parent object is closed', async () => {
		const Root = await compileToZod({
			allOf: [{ properties: { a: {} } }],
			type: 'object',
			properties: { b: {} },
			additionalProperties: false,
		});

		expect(Root.safeParse({ b: 1 }).success).toBe(true);
		expect(Root.safeParse({ a: 1, b: 1 }).success).toBe(false);
	});

	test('rejects an extra key when the closed object is the only member next to properties', async () => {
		const Root = await compileToZod({
			$defs: { Closed: closedObject },
			allOf: [{ $ref: '#/$defs/Closed' }],
			type: 'object',
			properties: { a: { minLength: 1 }, b: {} },
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({ a: '' }).success).toBe(false);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
		expect(Root.safeParse({ a: 'x', c: 1 }).success).toBe(false);
	});

	test('rejects an extra key when a member only wraps the closed object in allOf', async () => {
		const Root = await compileToZod({
			allOf: [{ allOf: [{ allOf: [closedObject] }] }, { type: 'object' }],
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
	});

	test('rejects a key that no pattern of the closed member matches', async () => {
		const Root = await compileToZod({
			allOf: [
				{
					type: 'object',
					patternProperties: { '^x_': { type: 'number' } },
					additionalProperties: false,
				},
				{ type: 'object' },
			],
		});

		expect(Root.safeParse({ x_a: 1 }).success).toBe(true);
		expect(Root.safeParse({ x_a: 1, b: 1 }).success).toBe(false);
	});

	test('accepts a value that is not an object', async () => {
		const Root = await compileToZod({
			allOf: [{ ...closedObject, type: ['object', 'string'] }, { type: ['object', 'string'] }],
		});

		expect(Root.safeParse('text').success).toBe(true);
	});
});

describe('$ref siblings with a closed target', () => {
	test('rejects a key the referenced closed object does not declare', async () => {
		const Root = await compileToZod({
			$schema: 'https://json-schema.org/draft/2020-12/schema',
			$defs: { Closed: closedObject },
			$ref: '#/$defs/Closed',
			required: ['a'],
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({}).success).toBe(false);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
	});
});

describe('unevaluatedProperties next to allOf', () => {
	test('rejects a key that the only allOf member forbids', async () => {
		const Root = await compileToZod({
			$schema: 'https://json-schema.org/draft/2020-12/schema',
			type: 'object',
			properties: { b: {} },
			allOf: [closedObject],
			unevaluatedProperties: false,
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
	});

	test('accepts a key that an allOf member evaluates', async () => {
		const Root = await compileToZod({
			$schema: 'https://json-schema.org/draft/2020-12/schema',
			type: 'object',
			allOf: [{ properties: { a: { type: 'string' } } }],
			unevaluatedProperties: false,
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
	});
});

describe('closed objects the key check must not miss or invent', () => {
	test('checks explicit additionalProperties next to unevaluatedProperties', async () => {
		const closedTwice: JSONSchema = { ...closedObject, unevaluatedProperties: false };
		const Root = await compileToZod({
			$schema: 'https://json-schema.org/draft/2020-12/schema',
			allOf: [closedTwice, { type: 'object' }],
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
	});

	test.each(['oneOf', 'anyOf'])('follows %s with one closed branch', async (keyword) => {
		const Root = await compileToZod({
			[keyword]: [closedObject],
			type: 'object',
			properties: { b: {} },
		});

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
		expect(Root.safeParse({ a: 'x', b: 1 }).success).toBe(false);
		expect(Root.safeParse({ a: 'x', c: 1 }).success).toBe(false);
	});

	test('leaves a closed $ref target that customSchemaResolver replaces', async () => {
		const Root = await compileToZod(
			{ $defs: { Closed: closedObject }, allOf: [{ $ref: '#/$defs/Closed' }, { type: 'object' }] },
			{
				customSchemaResolver: (schema) =>
					schema.additionalProperties === false ? 'z.object({})' : undefined,
			}
		);

		expect(Root.safeParse({ b: 1 }).success).toBe(true);
	});
});
