import { Meta } from '@utilize/json-schema';
import type { JSONSchema } from '@utilize/json-schema';
import { describe, expect, test } from 'vitest';

import { generateCode, compileToZod, ts } from './test-utils';

const tag = (value: string, valueType: 'integer' | 'string'): JSONSchema => ({
	type: 'object',
	properties: { type: { type: 'string', const: value }, value: { type: valueType } },
	required: ['type', 'value'],
});

describe('const and enum next to a type they already satisfy', () => {
	test('a string const with "type": "string" is only a literal', async () => {
		await expect(generateCode({ type: 'string', const: 'circle' })).toMatchCode(ts`
			export const Root = z.literal('circle');
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('a string enum with "type": "string" is only an enum', async () => {
		await expect(generateCode({ type: 'string', enum: ['mm', 'cm'] })).toMatchCode(ts`
			export const Root = z.enum(['mm', 'cm']);
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('an enum with a nullable type array is only an enum', async () => {
		await expect(generateCode({ type: ['string', 'null'], enum: ['mm', null] })).toMatchCode(ts`
			export const Root = z.literal(['mm', null]);
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('an integer const with "type": "integer" is only a literal', async () => {
		await expect(generateCode({ type: 'integer', const: 3 })).toMatchCode(ts`
			export const Root = z.literal(3);
			export type Root = z.infer<typeof Root>;
		`);
	});

	test.each<[string, JSONSchema, unknown, unknown]>([
		['object', { type: 'object', enum: [{ a: 1 }, { b: 2 }] }, { b: 2 }, { c: 3 }],
		['record', { type: 'object', additionalProperties: true, enum: [{ a: 1 }] }, { a: 1 }, {}],
		['array', { type: 'array', enum: [[1], [2]] }, [2], [3]],
		['tuple', { type: 'array', items: [{ type: 'number' }], enum: [[1]] }, [1], [3]],
		['integer', { type: 'integer', enum: [1, 2] }, 2, 3],
	])('an %s enum with its type still checks the enum', async (_, schema, valid, invalid) => {
		const Root = await compileToZod(schema);

		expect(Root.safeParse(valid).success).toBe(true);
		expect(Root.safeParse(invalid).success).toBe(false);
	});

	test('keeps the type when a value does not satisfy it', async () => {
		const Root = await compileToZod({ type: 'integer', enum: [1, 1.5] });

		expect(Root.safeParse(1).success).toBe(true);
		expect(Root.safeParse(1.5).success).toBe(false);
	});

	test('keeps the type in draft-04, which ignores const', async () => {
		const Root = await compileToZod({
			$schema: 'http://json-schema.org/draft-04/schema#',
			type: ['string', 'null'],
			const: 'a',
		});

		expect(Root.safeParse('b').success).toBe(true);
		expect(Root.safeParse(null).success).toBe(true);
		expect(Root.safeParse(1).success).toBe(false);
	});

	test('keeps the type when other constraints sit next to it', async () => {
		const Root = await compileToZod({ type: 'string', enum: ['a', 'abc'], minLength: 2 });

		expect(Root.safeParse('abc').success).toBe(true);
		expect(Root.safeParse('a').success).toBe(false);
	});
});

describe('a type array with annotations', () => {
	test('puts the annotations on the union only, not on every type', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: {
					label: {
						$id: 'label',
						description: 'An optional label',
						examples: ['a'],
						type: ['string', 'null'],
					},
				},
			})
		).toMatchCode(ts`
			export const Root = z.object({
				label: z
					.union([z.string(), z.null()])
					.meta({ id: 'label', description: 'An optional label', examples: ['a'] })
					.optional(),
			});
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('puts .readonly() on the union only', async () => {
		await expect(
			generateCode(
				{ type: ['array', 'null'], items: { type: 'string' }, readOnly: true },
				{ readOnlyKeyword: true }
			)
		).toMatchCode(ts`
			export const Root = z.union([z.array(z.string()), z.null()]).readonly();
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('puts an unknown format on the union only', async () => {
		await expect(
			generateCode({
				description: 'Only set for string properties',
				type: ['integer', 'null'],
				format: 'uint',
				minimum: 0,
			})
		).toMatchCode(ts`
			export const Root = z
				.union([z.int().min(0), z.null()])
				.meta({ description: 'Only set for string properties', format: 'uint' });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('puts an asserted format on the union only and still validates it', async () => {
		await expect(
			generateCode({ type: ['string', 'null'], format: 'date' }, { formatMode: 'assert' })
		).toMatchCode(ts`
			export const Root = z.union([z.iso.date(), z.null()]).meta({ format: 'date' });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('still rejects a string that breaks an asserted format', async () => {
		const Root = await compileToZod(
			{ type: ['string', 'null'], format: 'email' },
			{ formatMode: 'assert' }
		);

		expect(Root.safeParse('a@example.com').success).toBe(true);
		expect(Root.safeParse(null).success).toBe(true);
		expect(Root.safeParse('not an email').success).toBe(false);
	});

	test('puts a known format on the union only in annotate mode', async () => {
		await expect(
			generateCode({ type: ['string', 'null'], format: 'email' }, { formatMode: 'annotate' })
		).toMatchCode(ts`
			export const Root = z.union([z.string(), z.null()]).meta({ format: 'email' });
			export type Root = z.infer<typeof Root>;
		`);
	});
});

describe('a format next to keywords generated as an intersection', () => {
	test('puts the format of a type array next to an enum on the outer schema only', async () => {
		await expect(generateCode({ type: ['string', 'null'], enum: ['a', null], format: 'uint' }))
			.toMatchCode(ts`
			export const Root = z
				.intersection(z.literal(['a', null]), z.union([z.string(), z.null()]))
				.meta({ format: 'uint' });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('puts the format next to an allOf on the outer schema only', async () => {
		await expect(generateCode({ allOf: [{ minimum: 0 }], type: 'number', format: 'double' }))
			.toMatchCode(ts`
			export const Root = z
				.intersection(
					z
						.any()
						.superRefine((value, ctx) => {
							{
								if (typeof value === 'number') {
									const result = z.number().min(0).safeParse(value);

									if (!result.success) {
										for (const issue of result.error.issues) {
											ctx.addIssue({ code: 'custom', message: issue.message, path: [...issue.path] });
										}
									}
								}
							}
						})
						.pipe(z.unknown()),
					z.number()
				)
				.meta({ format: 'double' });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('puts the format next to an applied $ref on the outer schema only', async () => {
		await expect(
			generateCode({
				$schema: 'https://json-schema.org/draft/2020-12/schema',
				$defs: { Text: { type: 'string' } },
				$ref: '#/$defs/Text',
				type: ['string', 'null'],
				format: 'email',
			})
		).toMatchCode(ts`
			import { formatEmail } from '@utilize/json-schema/formats';

			export const Text = z.string();
			export type Text = z.infer<typeof Text>;

			export const Root = z
				.intersection(
					Text,
					z.union([z.string().refine(formatEmail, { message: 'Invalid email' }), z.null()])
				)
				.meta({ format: 'email' });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('still validates the format in the intersection', async () => {
		const Root = await compileToZod(
			{ allOf: [{ minLength: 1 }], type: ['string', 'null'], format: 'email' },
			{ formatMode: 'assert' }
		);

		expect(Root.safeParse('a@example.com').success).toBe(true);
		expect(Root.safeParse(null).success).toBe(true);
		expect(Root.safeParse('not an email').success).toBe(false);
	});
});

describe('a format on a schema without a type', () => {
	test('is annotated on the schema only, not on the check for its implied string type', async () => {
		await expect(generateCode({ format: 'email' })).toMatchCode(ts`
			import { formatEmail } from '@utilize/json-schema/formats';

			export const Root = z
				.any()
				.superRefine((value, ctx) => {
					{
						if (typeof value === 'string') {
							const result = z
								.string()
								.refine(formatEmail, { message: 'Invalid email' })
								.safeParse(value);

							if (!result.success) {
								for (const issue of result.error.issues) {
									ctx.addIssue({ code: 'custom', message: issue.message, path: [...issue.path] });
								}
							}
						}
					}
				})
				.pipe(z.unknown())
				.meta({ format: 'email' });
			export type Root = z.infer<typeof Root>;
		`);
	});
});

describe('an anyOf with a branch that accepts every value', () => {
	const tagged: JSONSchema = {
		oneOf: [
			{
				type: 'object',
				properties: { type: { type: 'string', const: 'int' }, value: { type: 'integer' } },
				required: ['type', 'value'],
			},
			{
				type: 'object',
				properties: { type: { type: 'string', const: 'text' }, value: { type: 'string' } },
				required: ['type', 'value'],
			},
		],
	};

	test('generates no code for the anyOf', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: { label: { type: 'string' } },
				required: ['label'],
				anyOf: [tagged, {}],
			})
		).toMatchCode(ts`
			export const Root = z.object({ label: z.string() });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test.each([
		['true', true],
		['an empty schema', {}],
		['an annotation-only schema', { description: 'Anything else', $comment: 'catch-all' }],
	] as const)(
		'generates the same code as without the anyOf when a branch is %s',
		async (_, branch) => {
			await expect(generateCode({ minLength: 2, anyOf: [{ type: 'string' }, branch] })).toMatchCode(
				generateCode({ minLength: 2 })
			);
		}
	);

	test('still accepts values that match no other branch', async () => {
		const Root = await compileToZod({
			type: 'object',
			properties: { label: { type: 'string' } },
			required: ['label'],
			anyOf: [tagged, {}],
		});

		expect(Root.safeParse({ label: 'a', type: 'other' }).success).toBe(true);
		expect(Root.safeParse({ type: 'int', value: 1 }).success).toBe(false);
	});
});

/** An externally tagged enum variant as schemars writes it. */
const proxyVariant = (key: string): JSONSchema => ({
	type: 'object',
	properties: { [key]: { type: 'string' } },
	required: [key],
	additionalProperties: false,
});

const proxy: JSONSchema = {
	description: 'A proxy definition',
	oneOf: [proxyVariant('socksv4'), proxyVariant('socksv5'), proxyVariant('http')],
};

describe('a oneOf whose branches cannot match the same value', () => {
	test('different consts become a plain union', async () => {
		await expect(
			generateCode({
				description: 'The kind of shape',
				oneOf: [
					{ description: 'A circle', type: 'string', const: 'circle' },
					{ description: 'A square', type: 'string', const: 'square' },
				],
			})
		).toMatchCode(ts`
			export const Root = z
				.union([
					z.literal('circle').meta({ description: 'A circle' }),
					z.literal('square').meta({ description: 'A square' }),
				])
				.meta({ description: 'The kind of shape' });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('objects with a different const on the same required property become a discriminated union', async () => {
		await expect(generateCode({ oneOf: [tag('int', 'integer'), tag('text', 'string')] }))
			.toMatchCode(ts`
			export const Root = z.discriminatedUnion('type', [
				z.object({ type: z.literal('int'), value: z.int() }),
				z.object({ type: z.literal('text'), value: z.string() }),
			]);
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('strict objects that each require a different key become a plain union', async () => {
		await expect(generateCode(proxy)).toMatchCode(ts`
			export const Root = z
				.union([
					z.strictObject({ socksv4: z.string() }),
					z.strictObject({ socksv5: z.string() }),
					z.strictObject({ http: z.string() }),
				])
				.meta({ description: 'A proxy definition' });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('a strict object with patternProperties rejects the keys its patterns do not match', async () => {
		const schema: JSONSchema = {
			oneOf: [
				proxyVariant('socks'),
				{ ...proxyVariant('http'), patternProperties: { '^x-': { type: 'string' } } },
			],
		};
		const Root = await compileToZod(schema);

		expect(await generateCode(schema)).not.toContain('oneOfSchema');
		expect(Root.safeParse({ socks: 'a' }).success).toBe(true);
		expect(Root.safeParse({ http: 'a', 'x-trace': 'b' }).success).toBe(true);
		expect(Root.safeParse({ http: 'a', socks: 'b' }).success).toBe(false);
	});

	test('follows a $ref to a strict object', async () => {
		await expect(
			generateCode({
				oneOf: [
					{ $ref: '#/definitions/Socks' },
					{ ...proxyVariant('http'), properties: { http: { $ref: '#/definitions/Url' } } },
				],
				definitions: { Socks: proxyVariant('socks'), Url: { type: 'string' } },
			})
		).toMatchCode(ts`
			export const Url = z.string();
			export type Url = z.infer<typeof Url>;

			export const Socks = z.strictObject({ socks: z.string() });
			export type Socks = z.infer<typeof Socks>;

			export const Root = z.union([Socks, z.strictObject({ http: Url })]);
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('keeps the exactly-one check when unevaluatedProperties lets a subschema add the key', async () => {
		const evaluatesA: JSONSchema = {
			type: 'object',
			allOf: [{ properties: { a: { type: 'string' } } }],
			unevaluatedProperties: false,
		};
		const schema: JSONSchema = {
			$schema: 'https://json-schema.org/draft/2020-12/schema',
			oneOf: [
				{ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] },
				evaluatesA,
			],
		};
		const Root = await compileToZod(schema);

		expect(await generateCode(schema)).toContain('oneOfSchema([');
		expect(Root.safeParse({ a: 'x' }).success).toBe(false);
	});

	test('ignores patternProperties on a branch that accepts no objects', async () => {
		await expect(
			generateCode({
				oneOf: [
					proxyVariant('socks'),
					{ type: 'string', additionalProperties: false, patternProperties: { '[': {} } },
				],
			})
		).toMatchCode(ts`
			export const Root = z.union([z.strictObject({ socks: z.string() }), z.string()]);
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('the union of strict objects accepts exactly one variant', async () => {
		const Root = await compileToZod(proxy);

		expect(Root.safeParse({ socksv4: 'a' }).success).toBe(true);
		expect(Root.safeParse({ http: 'b' }).success).toBe(true);
		expect(Root.safeParse({ socksv4: 'a', http: 'b' }).success).toBe(false);
		expect(Root.safeParse({}).success).toBe(false);
	});

	test('branches of different types become a plain union', async () => {
		await expect(
			generateCode({ oneOf: [{ type: 'string' }, { type: 'boolean' }, { enum: [1, 2] }] })
		).toMatchCode(ts`
			export const Root = z.union([z.string(), z.boolean(), z.literal([1, 2])]);
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('follows a $ref to tell the branches apart', async () => {
		await expect(
			generateCode({
				oneOf: [{ $ref: '#/definitions/Int' }, { $ref: '#/definitions/Text' }],
				definitions: { Int: tag('int', 'integer'), Text: tag('text', 'string') },
			})
		).toMatchCode(ts`
			export const Text = z.object({ type: z.literal('text'), value: z.string() });
			export type Text = z.infer<typeof Text>;

			export const Int = z.object({ type: z.literal('int'), value: z.int() });
			export type Int = z.infer<typeof Int>;

			export const Root = z.discriminatedUnion('type', [Int, Text]);
			export type Root = z.infer<typeof Root>;
		`);
	});

	test.each<[string, JSONSchema[]]>([
		['enums share a value', [{ enum: ['a', 'b'] }, { enum: ['b', 'c'] }]],
		['an integer is also a number', [{ type: 'integer' }, { type: 'number' }]],
		['a const has the type of the other branch', [{ const: 'a' }, { type: 'string' }]],
		[
			'the tag is not required',
			[
				{ type: 'object', properties: { kind: { const: 'a' } } },
				{ type: 'object', properties: { kind: { const: 'b' } } },
			],
		],
		[
			'non-objects match both tagged branches',
			[
				{ properties: { kind: { const: 'a' } }, required: ['kind'] },
				{ properties: { kind: { const: 'b' } }, required: ['kind'] },
			],
		],
		['a branch has no constraint', [{ const: 'a' }, {}]],
		[
			'the objects are not strict',
			[
				{ ...proxyVariant('socksv4'), additionalProperties: true },
				{ ...proxyVariant('http'), additionalProperties: true },
			],
		],
		[
			'a strict object declares the key the other requires',
			[
				{
					...proxyVariant('socksv4'),
					properties: { socksv4: { type: 'string' }, http: { type: 'string' } },
				},
				{
					...proxyVariant('http'),
					properties: { socksv4: { type: 'string' }, http: { type: 'string' } },
				},
			],
		],
	])('keeps the exactly-one check when %s', async (_, oneOf) => {
		expect(await generateCode({ oneOf })).toContain('oneOfSchema([');
	});

	test('the union accepts and rejects the same values as oneOf', async () => {
		const Root = await compileToZod({ oneOf: [tag('int', 'integer'), tag('text', 'string')] });

		expect(Root.safeParse({ type: 'int', value: 1 }).success).toBe(true);
		expect(Root.safeParse({ type: 'text', value: 'a' }).success).toBe(true);
		expect(Root.safeParse({ type: 'int', value: 'a' }).success).toBe(false);
		expect(Root.safeParse({ type: 'other', value: 1 }).success).toBe(false);
	});
});

describe('an inline subschema identical to a named schema', () => {
	const value: JSONSchema = {
		oneOf: [
			{ type: 'object', properties: { int: { type: 'integer' } }, required: ['int'] },
			{ type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
		],
	};

	test('generates the same code as a $ref to the named schema', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: { value: { $ref: '#/definitions/Value' }, inline: structuredClone(value) },
				definitions: { Value: value },
			})
		).toMatchCode(
			generateCode({
				type: 'object',
				properties: {
					value: { $ref: '#/definitions/Value' },
					inline: { $ref: '#/definitions/Value' },
				},
				definitions: { Value: value },
			})
		);
	});

	test('keeps a copy that differs in an annotation', async () => {
		const code = await generateCode({
			type: 'object',
			properties: { inline: { ...structuredClone(value), description: 'Not quite the same' } },
			definitions: { Value: value },
		});

		expect(code).toContain('inline: oneOfSchema([');
	});

	test('keeps a single keyword such as a type inline', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: { name: { type: 'string' } },
				definitions: { Name: { type: 'string' } },
			})
		).toMatchCode(ts`
			export const Name = z.string();
			export type Name = z.infer<typeof Name>;

			export const Root = z.object({ name: z.string().optional() });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test.each([
		['the copy', ['properties', 'inline', 'properties', 'n']],
		['the named schema', ['definitions', 'Def', 'properties', 'n']],
	])('keeps a copy when customSchemaResolver replaces a node inside %s', async (_, path) => {
		const def: JSONSchema = { type: 'object', properties: { n: { type: 'number' } } };
		const code = await generateCode(
			{
				type: 'object',
				properties: { inline: structuredClone(def) },
				definitions: { Def: def },
			},
			{
				customSchemaResolver: (schema) =>
					schema[Meta].path.join('/') === path.join('/') ? "z.literal('custom')" : undefined,
			}
		);

		expect(code).toContain("z.literal('custom')");
		expect(code).not.toContain('inline: Def');
	});

	test('refers to a recursive schema whose copy closes a new cycle', async () => {
		const node: JSONSchema = {
			type: 'object',
			properties: { next: { $ref: '#/definitions/Wrapper' } },
		};
		const Root = await compileToZod({
			type: 'object',
			properties: { wrapper: { $ref: '#/definitions/Wrapper' } },
			definitions: {
				Node: node,
				Wrapper: { type: 'object', properties: { node: structuredClone(node) } },
			},
		});

		expect(Root.safeParse({ wrapper: { node: { next: { node: {} } } } }).success).toBe(true);
		expect(Root.safeParse({ wrapper: { node: { next: { node: 1 } } } }).success).toBe(false);
	});
});

describe('an inline subschema repeated without a named schema', () => {
	const point: JSONSchema = {
		type: 'object',
		properties: { x: { type: 'number' }, y: { type: 'number' } },
		required: ['x', 'y'],
	};

	test('is declared once and referenced where it appears', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: { start: structuredClone(point), end: structuredClone(point) },
			})
		).toMatchCode(ts`
			const Start = z.object({ x: z.number(), y: z.number() });

			export const Root = z.object({ start: Start.optional(), end: Start.optional() });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('validates every place it appears', async () => {
		const Root = await compileToZod({
			type: 'object',
			properties: { start: structuredClone(point), end: structuredClone(point) },
		});

		expect(Root.safeParse({ start: { x: 1, y: 2 }, end: { x: 3, y: 4 } }).success).toBe(true);
		expect(Root.safeParse({ start: { x: 1, y: 2 }, end: { x: 3 } }).success).toBe(false);
		expect(Root.safeParse({ start: { x: '1', y: 2 } }).success).toBe(false);
	});

	test('is shared between named schemas', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: { a: { $ref: '#/definitions/A' }, b: { $ref: '#/definitions/B' } },
				definitions: {
					A: { type: 'object', properties: { position: structuredClone(point) } },
					B: { type: 'object', properties: { location: structuredClone(point) } },
				},
			})
		).toMatchCode(ts`
			const Position = z.object({ x: z.number(), y: z.number() });

			export const B = z.object({ location: Position.optional() });
			export type B = z.infer<typeof B>;

			export const A = z.object({ position: Position.optional() });
			export type A = z.infer<typeof A>;

			export const Root = z.object({ a: A.optional(), b: B.optional() });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('is named after its title', async () => {
		const titled = { ...structuredClone(point), title: 'Point' };
		const code = await generateCode({
			type: 'object',
			properties: { start: titled, end: structuredClone(titled) },
		});

		expect(code).toContain('const Point = z');
		expect(code).toContain('start: Point.optional(), end: Point.optional()');
	});

	test('is named after array items and map values', async () => {
		const code = await generateCode({
			type: 'object',
			properties: {
				tags: { type: 'array', items: structuredClone(point) },
				byName: { type: 'object', additionalProperties: structuredClone(point) },
			},
		});

		expect(code).toContain('const TagsItem = z.object({ x: z.number(), y: z.number() });');
		expect(code).toContain('tags: z.array(TagsItem).optional()');
		expect(code).toContain('z.record(z.string(), TagsItem)');
	});

	test('takes a free name next to a named schema', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: {
					start: structuredClone(point),
					end: structuredClone(point),
					other: { $ref: '#/definitions/Start' },
				},
				definitions: { Start: { type: 'string' } },
			})
		).toMatchCode(ts`
			export const Start = z.string();
			export type Start = z.infer<typeof Start>;

			const Start1 = z.object({ x: z.number(), y: z.number() });

			export const Root = z.object({
				start: Start1.optional(),
				end: Start1.optional(),
				other: Start.optional(),
			});
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('passes the hoisted name through schemaName', async () => {
		await expect(
			generateCode(
				{
					type: 'object',
					properties: { start: structuredClone(point), end: structuredClone(point) },
				},
				{ schemaName: (name) => `${name}Schema`, typeName: (name) => `${name}Type` }
			)
		).toMatchCode(ts`
			const StartSchema = z.object({ x: z.number(), y: z.number() });

			export const RootSchema = z.object({
				start: StartSchema.optional(),
				end: StartSchema.optional(),
			});
			export type RootType = z.infer<typeof RootSchema>;
		`);
	});

	test('is declared in the module only, without an export or a type', async () => {
		const range: JSONSchema = {
			type: 'array',
			items: { type: 'number' },
			minItems: 2,
			maxItems: 2,
		};

		await expect(
			generateCode({
				type: 'object',
				properties: { filter: { $ref: '#/definitions/BboxFilter' } },
				definitions: {
					BboxFilter: {
						type: 'object',
						properties: {
							easting_range: structuredClone(range),
							northing_range: structuredClone(range),
						},
						required: ['easting_range', 'northing_range'],
					},
				},
			})
		).toMatchCode(ts`
			const EastingRange = z.array(z.number()).min(2).max(2);

			export const BboxFilter = z.object({
				easting_range: EastingRange,
				northing_range: EastingRange,
			});
			export type BboxFilter = z.infer<typeof BboxFilter>;

			export const Root = z.object({ filter: BboxFilter.optional() });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('is referred to by its inferred type in the value type of a recursive schema', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: {
					start: structuredClone(point),
					end: structuredClone(point),
					next: { $ref: '#' },
				},
			})
		).toMatchCode(ts`
			const Start = z.object({ x: z.number(), y: z.number() });

			type RootValue = {
				start?: z.infer<typeof Start>;
				end?: z.infer<typeof Start>;
				next?: RootValue;
			};
			export const Root: z.ZodType<RootValue> = z.object({
				start: Start.optional(),
				end: Start.optional(),
				get next() {
					return Root.optional();
				},
			});
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('keeps a hoisted recursive schema and its value type local', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: {
					left: { type: 'array', items: { $ref: '#' } },
					right: { type: 'array', items: { $ref: '#' } },
				},
			})
		).toMatchCode(ts`
			type RootValue = { left?: LeftValue; right?: LeftValue };
			export const Root: z.ZodType<RootValue> = z.object({
				get left() {
					return Left.optional();
				},
				get right() {
					return Left.optional();
				},
			});
			export type Root = z.infer<typeof Root>;

			type LeftValue = RootValue[];
			const Left: z.ZodType<LeftValue> = z.array(Root);
		`);
	});

	test('declares only the outer schema when the inner one repeats only inside it', async () => {
		const line: JSONSchema = {
			type: 'object',
			properties: { from: structuredClone(point), to: structuredClone(point) },
		};

		await expect(
			generateCode({
				type: 'object',
				properties: { first: structuredClone(line), second: structuredClone(line) },
			})
		).toMatchCode(ts`
			const From = z.object({ x: z.number(), y: z.number() });

			const First = z.object({ from: From.optional(), to: From.optional() });

			export const Root = z.object({ first: First.optional(), second: First.optional() });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('declares an inner schema that repeats once inside an outer one and once elsewhere', async () => {
		const line: JSONSchema = { type: 'object', properties: { from: structuredClone(point) } };

		await expect(
			generateCode({
				type: 'object',
				properties: {
					first: structuredClone(line),
					second: structuredClone(line),
					center: structuredClone(point),
				},
			})
		).toMatchCode(ts`
			const From = z.object({ x: z.number(), y: z.number() });

			const First = z.object({ from: From.optional() });

			export const Root = z.object({
				first: First.optional(),
				second: First.optional(),
				center: From.optional(),
			});
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('keeps a single keyword such as a type inline', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: { a: { type: 'string' }, b: { type: 'string' } },
			})
		).toMatchCode(ts`
			export const Root = z.object({ a: z.string().optional(), b: z.string().optional() });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('keeps the copies when customSchemaResolver replaces a node inside one', async () => {
		const code = await generateCode(
			{
				type: 'object',
				properties: { start: structuredClone(point), end: structuredClone(point) },
			},
			{
				customSchemaResolver: (schema) =>
					schema[Meta].path.join('/') === 'properties/end/properties/x'
						? "z.literal('custom')"
						: undefined,
			}
		);

		expect(code).not.toContain('const Start');
		expect(code).toContain("x: z.literal('custom')");
	});

	test('declares no copy inside a node customSchemaResolver replaces', async () => {
		await expect(
			generateCode(
				{
					type: 'object',
					properties: {
						pair: {
							type: 'object',
							properties: { p: structuredClone(point), q: structuredClone(point) },
						},
					},
				},
				{
					customSchemaResolver: (schema) =>
						schema[Meta].path.join('/') === 'properties/pair' ? 'z.literal(1)' : undefined,
				}
			)
		).toMatchCode(ts`
			export const Root = z.object({ pair: z.literal(1).optional() });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('declares nothing for a repeated anyOf with a branch that accepts every value', async () => {
		const anything: JSONSchema = { anyOf: [structuredClone(point), {}] };

		await expect(
			generateCode({
				type: 'object',
				properties: { a: structuredClone(anything), b: structuredClone(anything) },
			})
		).toMatchCode(ts`
			export const Root = z.object({ a: z.unknown().optional(), b: z.unknown().optional() });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('declares nothing for keywords that draft-07 ignores next to a $ref', async () => {
		const reference: JSONSchema = {
			$ref: '#/definitions/Def',
			properties: { p: structuredClone(point) },
		};

		await expect(
			generateCode({
				type: 'object',
				properties: {
					a: structuredClone(reference),
					b: structuredClone(reference),
					c: structuredClone(reference),
				},
				definitions: { Def: { type: 'string' } },
			})
		).toMatchCode(ts`
			export const Def = z.string();
			export type Def = z.infer<typeof Def>;

			export const Root = z.object({ a: Def.optional(), b: Def.optional(), c: Def.optional() });
			export type Root = z.infer<typeof Root>;
		`);
	});

	test('breaks a cycle through a repeated array of the recursive schema', async () => {
		const Root = await compileToZod({
			type: 'object',
			properties: {
				left: { type: 'array', items: { $ref: '#' } },
				right: { type: 'array', items: { $ref: '#' } },
			},
		});

		expect(Root.safeParse({ left: [{ right: [{}] }], right: [] }).success).toBe(true);
		expect(Root.safeParse({ left: [{ right: [1] }] }).success).toBe(false);
	});

	test('breaks a cycle through a repeated record of the recursive schema with z.lazy', async () => {
		const Root = await compileToZod({
			type: 'array',
			items: [
				{ type: 'object', additionalProperties: { type: 'array', items: { $ref: '#' } } },
				{ type: 'object', additionalProperties: { type: 'array', items: { $ref: '#' } } },
			],
		});

		expect(Root.safeParse([{ a: [[]] }, { b: [] }]).success).toBe(true);
		expect(Root.safeParse([{ a: [[1]] }]).success).toBe(false);
	});
});

const shapeType = (description: string): JSONSchema => ({
	description,
	allOf: [{ $ref: '#/definitions/ShapeType' }],
});

const withShapeType = (description: string): JSONSchema => ({
	type: 'object',
	properties: { shapeType: shapeType(description) },
	required: ['shapeType'],
});

describe('a repeated $ref wrapped in allOf to keep its annotations', () => {
	test('refers to the schema with its annotations wherever it appears', async () => {
		await expect(
			generateCode({
				type: 'object',
				properties: {
					service: { $ref: '#/definitions/Service' },
					element: { $ref: '#/definitions/Element' },
					scale: { $ref: '#/definitions/Scale' },
					feature: { $ref: '#/definitions/Feature' },
				},
				definitions: {
					ShapeType: { type: 'string', enum: ['any', 'point', 'line'] },
					Service: withShapeType('Always holds any'),
					Element: withShapeType('Always holds any'),
					Scale: withShapeType('The shape of the scale'),
					Feature: withShapeType('The shape of the scale'),
				},
			})
		).toMatchCode(ts`
			export const ShapeType = z.enum(['any', 'point', 'line']);
			export type ShapeType = z.infer<typeof ShapeType>;

			export const Feature = z.object({
				shapeType: ShapeType.meta({ description: 'The shape of the scale' }),
			});
			export type Feature = z.infer<typeof Feature>;

			export const Scale = z.object({
				shapeType: ShapeType.meta({ description: 'The shape of the scale' }),
			});
			export type Scale = z.infer<typeof Scale>;

			export const Element = z.object({
				shapeType: ShapeType.meta({ description: 'Always holds any' }),
			});
			export type Element = z.infer<typeof Element>;

			export const Service = z.object({
				shapeType: ShapeType.meta({ description: 'Always holds any' }),
			});
			export type Service = z.infer<typeof Service>;

			export const Root = z.object({
				service: Service.optional(),
				element: Element.optional(),
				scale: Scale.optional(),
				feature: Feature.optional(),
			});
			export type Root = z.infer<typeof Root>;
		`);
	});

	test.each<[string, JSONSchema]>([
		[
			'a title and examples',
			{ title: 'Shape', examples: ['any'], allOf: [{ $ref: '#/definitions/ShapeType' }] },
		],
		['a default', { default: 'any', allOf: [{ $ref: '#/definitions/ShapeType' }] }],
		['an annotated $ref', { allOf: [{ $ref: '#/definitions/ShapeType', description: 'A shape' }] }],
	])('declares nothing for a wrapper with %s', async (_, wrapper) => {
		const code = await generateCode({
			type: 'object',
			properties: { a: structuredClone(wrapper), b: structuredClone(wrapper) },
			definitions: { ShapeType: { type: 'string', enum: ['any', 'point', 'line'] } },
		});

		expect(code).not.toMatch(/^const /m);
		expect(code).toMatch(/a: ShapeType\b/);
		expect(code).toMatch(/b: ShapeType\b/);
	});

	test.each<[string, JSONSchema]>([
		['two references', { allOf: [{ $ref: '#/definitions/A' }, { $ref: '#/definitions/B' }] }],
		['a constraint next to it', { allOf: [{ $ref: '#/definitions/A' }], minProperties: 1 }],
	])('still declares a repeated allOf with %s', async (_, schema) => {
		const code = await generateCode({
			type: 'object',
			properties: { first: structuredClone(schema), second: structuredClone(schema) },
			definitions: {
				A: { type: 'object', properties: { a: { type: 'string' } } },
				B: { type: 'object', properties: { b: { type: 'string' } } },
			},
		});

		expect(code).toMatch(/^const First = /m);
		expect(code).toContain('first: First.optional(), second: First.optional()');
	});

	test('still declares it when the dialect applies a constraint next to the $ref', async () => {
		const wrapper: JSONSchema = {
			description: 'A short name',
			allOf: [{ $ref: '#/$defs/Name', maxLength: 8 }],
		};

		const code = await generateCode({
			$schema: 'https://json-schema.org/draft/2020-12/schema',
			type: 'object',
			properties: { first: structuredClone(wrapper), second: structuredClone(wrapper) },
			$defs: { Name: { type: 'string' } },
		});

		expect(code).toMatch(/^const First = /m);
		expect(code).toContain('first: First.optional(), second: First.optional()');
	});

	test('validates every place it appears', async () => {
		const Root = await compileToZod({
			type: 'object',
			properties: { a: shapeType('First'), b: shapeType('Second') },
			definitions: { ShapeType: { type: 'string', enum: ['any', 'point', 'line'] } },
		});

		expect(Root.safeParse({ a: 'point', b: 'line' }).success).toBe(true);
		expect(Root.safeParse({ a: 'point', b: 'circle' }).success).toBe(false);
	});
});
