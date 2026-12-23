import type { JSONSchema } from '@utilize/json-schema';
import { z } from 'zod';
import { describe, expect, test } from 'vitest';

import {
	compileToZod,
	generateCode,
	schemaWithExtensions,
	ts,
	typecheckModules,
} from './test-utils';

/** A variant of an internally tagged enum as schemars writes it for draft-07. */
function taggedReference(tag: string, definition: string, extra: JSONSchema = {}): JSONSchema {
	return {
		type: 'object',
		properties: { type: { type: 'string', const: tag } },
		allOf: [{ $ref: `#/definitions/${definition}` }],
		required: ['type'],
		...extra,
	};
}

const binaryRecord: JSONSchema = {
	type: 'object',
	properties: { points: { type: 'string' } },
	required: ['points'],
};

const popInfo: JSONSchema = {
	type: 'object',
	properties: { levels: { type: 'array', items: { type: 'string' } } },
	required: ['levels'],
};

/** The schema from the issue, with `BinaryRecord` replaced by `binary`. */
function internallyTagged(binary: JSONSchema = binaryRecord, extra: JSONSchema = {}): JSONSchema {
	return {
		$schema: 'http://json-schema.org/draft-07/schema#',
		oneOf: [
			taggedReference('Continuous', 'BinaryRecord', extra),
			taggedReference('Pop', 'PopInfo'),
		],
		definitions: { BinaryRecord: binary, PopInfo: popInfo },
	};
}

function tagged(kind: JSONSchema['const'], extra: JSONSchema = {}): JSONSchema {
	return {
		type: 'object',
		properties: { kind: { const: kind } },
		required: ['kind'],
		...extra,
	};
}

const popInfoDeclaration = String.raw`
  export const PopInfo = z.object({ levels: z.array(z.string()) });
  export type PopInfo = z.infer<typeof PopInfo>;
`;

/** Today's output for the issue schema, which a fallback keeps. */
const intersectionUnion = String.raw`
  export const Root = z.union([
    z.intersection(BinaryRecord, z.object({ type: z.literal('Continuous') })),
    z.intersection(PopInfo, z.object({ type: z.literal('Pop') })),
  ]);
  export type Root = z.infer<typeof Root>;
`;

describe('internally tagged enums', () => {
	test('extend the referenced objects in a discriminated union', async () => {
		await expect(generateCode(internallyTagged())).resolves.toMatchCode(ts`
      ${popInfoDeclaration}
      export const BinaryRecord = z.object({ points: z.string() });
      export type BinaryRecord = z.infer<typeof BinaryRecord>;

      export const Root = z.discriminatedUnion('type', [
        BinaryRecord.extend({ type: z.literal('Continuous') }),
        PopInfo.extend({ type: z.literal('Pop') }),
      ]);
      export type Root = z.infer<typeof Root>;
    `);
	});

	test('report only the issues of the branch the tag selects', async () => {
		const Root = await compileToZod(internallyTagged());
		const issues = Root.safeParse({ type: 'Continuous', points: 5 }).error?.issues;

		expect(issues).toHaveLength(1);
		expect(issues?.[0]).toMatchObject({ code: 'invalid_type', path: ['points'] });
	});

	test('report an unknown tag as a discriminator issue', async () => {
		const Root = await compileToZod(internallyTagged());
		const issues = Root.safeParse({ type: 'Other', points: '5' }).error?.issues;

		expect(issues).toEqual([
			expect.objectContaining({
				code: 'invalid_union',
				note: 'No matching discriminator',
				discriminator: 'type',
				path: ['type'],
			}),
		]);
	});

	test('keep the tag and the fields of the referenced object', async () => {
		const Root = await compileToZod(internallyTagged());

		expect(Root.parse({ type: 'Pop', levels: ['a'], other: 1 })).toEqual({
			type: 'Pop',
			levels: ['a'],
		});
		expect(Root.safeParse({ type: 'Pop', points: '5' }).success).toBe(false);
		expect(Root.safeParse('Pop').success).toBe(false);
	});

	test('convert to JSON Schema', async () => {
		const Root = await compileToZod(internallyTagged());

		expect(z.toJSONSchema(Root)).toMatchObject({
			oneOf: [
				{ properties: { type: { const: 'Continuous' } }, required: ['points', 'type'] },
				{ properties: { type: { const: 'Pop' } }, required: ['levels', 'type'] },
			],
		});
	});

	test('keep extra properties of a branch next to the reference', async () => {
		const schema = internallyTagged(binaryRecord, {
			properties: { type: { const: 'Continuous' }, scale: { type: 'number' } },
		});

		await expect(generateCode(schema)).resolves.toMatchCode(ts`
      ${popInfoDeclaration}
      export const BinaryRecord = z.object({ points: z.string() });
      export type BinaryRecord = z.infer<typeof BinaryRecord>;

      export const Root = z.discriminatedUnion('type', [
        BinaryRecord.extend({ type: z.literal('Continuous'), scale: z.number().optional() }),
        PopInfo.extend({ type: z.literal('Pop') }),
      ]);
      export type Root = z.infer<typeof Root>;
    `);
	});

	test('keep the annotations of a branch', async () => {
		const schema = internallyTagged(binaryRecord, { description: 'A record' });

		await expect(generateCode(schema)).resolves.toMatchCode(ts`
      ${popInfoDeclaration}
      export const BinaryRecord = z.object({ points: z.string() });
      export type BinaryRecord = z.infer<typeof BinaryRecord>;

      export const Root = z.discriminatedUnion('type', [
        BinaryRecord.extend({ type: z.literal('Continuous') }).meta({ description: 'A record' }),
        PopInfo.extend({ type: z.literal('Pop') }),
      ]);
      export type Root = z.infer<typeof Root>;
    `);
	});
});

describe('tagged object branches', () => {
	test('become a discriminated union', async () => {
		await expect(
			generateCode({
				oneOf: [
					tagged('a', { properties: { kind: { const: 'a' }, size: { type: 'number' } } }),
					tagged('b', { additionalProperties: false }),
				],
			})
		).resolves.toMatchCode(ts`
      export const Root = z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('a'), size: z.number().optional() }),
        z.strictObject({ kind: z.literal('b') }),
      ]);
      export type Root = z.infer<typeof Root>;
    `);
	});

	test('accept several values of the tag per branch', async () => {
		const Root = await compileToZod({
			oneOf: [
				tagged(undefined, { properties: { kind: { enum: ['a', 'b'] } } }),
				tagged(undefined, { properties: { kind: { enum: [1, null] } } }),
			],
		});

		expect(Root.safeParse({ kind: 'b' }).success).toBe(true);
		expect(Root.safeParse({ kind: null }).success).toBe(true);
		expect(Root.safeParse({ kind: 2 }).success).toBe(false);
	});

	test('use references to tagged objects as options', async () => {
		await expect(
			generateCode({
				oneOf: [{ $ref: '#/definitions/A' }, { $ref: '#/definitions/B' }],
				definitions: { A: tagged('a'), B: tagged('b') },
			})
		).resolves.toMatchCode(ts`
      export const B = z.object({ kind: z.literal('b') });
      export type B = z.infer<typeof B>;

      export const A = z.object({ kind: z.literal('a') });
      export type A = z.infer<typeof A>;

      export const Root = z.discriminatedUnion('kind', [A, B]);
      export type Root = z.infer<typeof Root>;
    `);
	});

	test('apply to anyOf', async () => {
		await expect(generateCode({ anyOf: [tagged('a'), tagged('b')] })).resolves.toMatchCode(ts`
      export const Root = z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('a') }),
        z.object({ kind: z.literal('b') }),
      ]);
      export type Root = z.infer<typeof Root>;
    `);
	});

	test('pick a property that every branch tags with different values', async () => {
		await expect(
			generateCode({
				anyOf: [
					{
						type: 'object',
						properties: { version: { const: 1 }, kind: { const: 'a' } },
						required: ['version', 'kind'],
					},
					{
						type: 'object',
						properties: { version: { const: 1 }, kind: { const: 'b' } },
						required: ['version', 'kind'],
					},
				],
			})
		).resolves.toMatchCode(ts`
      export const Root = z.discriminatedUnion('kind', [
        z.object({ version: z.literal(1), kind: z.literal('a') }),
        z.object({ version: z.literal(1), kind: z.literal('b') }),
      ]);
      export type Root = z.infer<typeof Root>;
    `);
	});
});

describe('keep a plain union', () => {
	test('when the referenced object is strict', async () => {
		const strict = { ...binaryRecord, additionalProperties: false };

		await expect(generateCode(internallyTagged(strict))).resolves.toMatchCode(ts`
      ${popInfoDeclaration}
      export const BinaryRecord = z.strictObject({ points: z.string() });
      export type BinaryRecord = z.infer<typeof BinaryRecord>;

      export const Root = z.union([
        z.any().superRefine((value, ctx) => {
          if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
            for (const key of Object.keys(value)) {
              if (!['points'].includes(key)) {
                ctx.addIssue({ code: 'custom', message: 'Unrecognized key.', path: [key] });
              }
            }
          }
        }).pipe(z.intersection(BinaryRecord, z.object({ type: z.literal('Continuous') }))),
        z.intersection(PopInfo, z.object({ type: z.literal('Pop') })),
      ]);
      export type Root = z.infer<typeof Root>;
    `);
	});

	test('when the referenced object is recursive', async () => {
		const recursive: JSONSchema = {
			...binaryRecord,
			properties: { points: { type: 'string' }, next: { $ref: '#/definitions/BinaryRecord' } },
		};

		await expect(generateCode(internallyTagged(recursive))).resolves.toMatchCode(ts`
      ${popInfoDeclaration}
      type BinaryRecordValue = { points: string; next?: BinaryRecordValue };
      export const BinaryRecord: z.ZodType<BinaryRecordValue> = z.object({
        points: z.string(),
        get next() {
          return BinaryRecord.optional();
        },
      });
      export type BinaryRecord = z.infer<typeof BinaryRecord>;
      ${intersectionUnion}
    `);
	});

	test.each<[string, JSONSchema]>([
		['a different', { type: 'string', const: 'Other' }],
		['a compatible', { type: 'string' }],
	])('when the referenced object declares the tag with %s schema', async (_, tag) => {
		const declaresTag: JSONSchema = {
			...binaryRecord,
			properties: { points: { type: 'string' }, type: tag },
		};
		const code = await generateCode(internallyTagged(declaresTag));

		expect(code).toContain('z.intersection(BinaryRecord');
		expect(code).not.toContain('discriminatedUnion');
	});

	test('when a branch has constraints next to the reference', async () => {
		const code = await generateCode(internallyTagged(binaryRecord, { minProperties: 2 }));

		expect(code).toContain('z.intersection(BinaryRecord');
		expect(code).not.toContain('discriminatedUnion');
	});

	test('when a branch combines several schemas', async () => {
		const code = await generateCode(
			internallyTagged(binaryRecord, {
				allOf: [{ $ref: '#/definitions/BinaryRecord' }, { $ref: '#/definitions/PopInfo' }],
			})
		);

		expect(code).not.toContain('discriminatedUnion');
	});

	test('when the reference is not an object', async () => {
		await expect(generateCode(internallyTagged({ type: 'string' }))).resolves.toMatchCode(ts`
      ${popInfoDeclaration}
      export const BinaryRecord = z.string();
      export type BinaryRecord = z.infer<typeof BinaryRecord>;
      ${intersectionUnion}
    `);
	});

	test('when the tag has a default', async () => {
		await expect(
			generateCode({
				anyOf: [tagged('a', { properties: { kind: { const: 'a', default: 'a' } } }), tagged('b')],
			})
		).resolves.toMatchCode(ts`
      export const Root = z.union([
        z.object({ kind: z.literal('a').default('a') }),
        z.object({ kind: z.literal('b') }),
      ]);
      export type Root = z.infer<typeof Root>;
    `);
	});

	test('when two branches share a tag value', async () => {
		const code = await generateCode({
			anyOf: [
				tagged(undefined, { properties: { kind: { enum: ['a', 'b'] } } }),
				tagged(undefined, { properties: { kind: { enum: ['b', 'c'] } } }),
			],
		});

		expect(code).not.toContain('discriminatedUnion');
	});

	test('when a tag value is not a primitive', async () => {
		const code = await generateCode({ anyOf: [tagged({ a: 1 }), tagged({ a: 2 })] });

		expect(code).not.toContain('discriminatedUnion');
	});

	test('when a branch is checked by a refinement', async () => {
		const Root = await compileToZod({
			anyOf: [tagged('a', { minProperties: 2 }), tagged('b')],
		});

		expect(Root.safeParse({ kind: 'a' }).success).toBe(false);
		expect(Root.safeParse({ kind: 'a', other: 1 }).success).toBe(true);
	});

	test('when the tag is a name on Object.prototype', async () => {
		const Root = await compileToZod({
			anyOf: [
				{ type: 'object', properties: { constructor: { const: 'a' } }, required: ['constructor'] },
				{ type: 'object', properties: { constructor: { const: 'b' } }, required: ['constructor'] },
			],
		});

		expect(Root.safeParse({ constructor: 'b' }).success).toBe(true);
		expect(Root.safeParse({}).success).toBe(false);
	});

	test('when a branch checks __proto__ on the raw input', async () => {
		const Root = await compileToZod(
			{ anyOf: [tagged('a', { additionalProperties: { type: 'number' } }), tagged('b')] },
			{ protoKeys: 'validate' }
		);

		expect(Root.safeParse(JSON.parse('{ "kind": "a", "__proto__": 1 }')).success).toBe(true);
		expect(Root.safeParse(JSON.parse('{ "kind": "a", "__proto__": "x" }')).success).toBe(false);
	});
});

describe('the discriminator keyword', () => {
	test('picks the tag when several properties tell the branches apart', async () => {
		await expect(
			generateCode({
				discriminator: 'version',
				oneOf: [
					tagged('a', {
						properties: { kind: { const: 'a' }, version: { const: 1 } },
						required: ['kind', 'version'],
					}),
					tagged('b', {
						properties: { kind: { const: 'b' }, version: { const: 2 } },
						required: ['kind', 'version'],
					}),
				],
			})
		).resolves.toMatchCode(ts`
      export const Root = z.discriminatedUnion('version', [
        z.object({ kind: z.literal('a'), version: z.literal(1) }),
        z.object({ kind: z.literal('b'), version: z.literal(2) }),
      ]);
      export type Root = z.infer<typeof Root>;
    `);
	});

	test.each<[string, JSONSchema, unknown]>([
		[
			'branches share a tag value',
			{
				discriminator: 'kind',
				oneOf: [
					tagged('a', { properties: { kind: { const: 'a' }, size: { type: 'number' } } }),
					tagged('a', { properties: { kind: { const: 'a' }, size: { type: 'string' } } }),
				],
			},
			{ kind: 'a', size: 1 },
		],
		[
			'a branch has no tag',
			{ discriminator: 'kind', oneOf: [tagged('a'), { type: 'object', required: ['size'] }] },
			{ size: 1 },
		],
		[
			'a branch is checked by a refinement',
			{ discriminator: 'kind', oneOf: [tagged('a', { minProperties: 2 }), tagged('b')] },
			{ kind: 'a', size: 1 },
		],
		[
			'the tag has a quote in its name',
			{
				discriminator: "it's",
				oneOf: [
					{ type: 'object', properties: { "it's": { const: 'a' } }, required: ["it's"] },
					{ type: 'object', properties: { "it's": { const: 'b' } }, required: ["it's"] },
				],
			},
			{ "it's": 'b' },
		],
		[
			'it is an OpenAPI discriminator object',
			schemaWithExtensions(
				{ oneOf: [tagged('a'), tagged('b')] },
				{ discriminator: { propertyName: 'kind' } }
			),
			{ kind: 'b' },
		],
	])('keeps a schema that loads when %s', async (_, schema, value) => {
		const Root = await compileToZod(schema);

		expect(Root.safeParse(value).success).toBe(true);
	});
});

describe('hoisted branches', () => {
	test('stay options when they are tagged objects', async () => {
		const first = tagged('a');

		await expect(
			generateCode({
				type: 'object',
				properties: {
					first: { anyOf: [first, tagged('b')] },
					second: { anyOf: [first, tagged('c')] },
				},
			})
		).resolves.toMatchCode(ts`
      const FirstOption = z.object({ kind: z.literal('a') });

      export const Root = z.object({
        first: z.discriminatedUnion('kind', [FirstOption, z.object({ kind: z.literal('b') })]).optional(),
        second: z.discriminatedUnion('kind', [FirstOption, z.object({ kind: z.literal('c') })]).optional(),
      });
      export type Root = z.infer<typeof Root>;
    `);
	});

	test('keep a plain union when they are intersections', async () => {
		const first = taggedReference('a', 'BinaryRecord');
		const code = await generateCode({
			type: 'object',
			properties: {
				first: { anyOf: [first, taggedReference('b', 'BinaryRecord')] },
				second: { anyOf: [first, taggedReference('c', 'BinaryRecord')] },
			},
			definitions: { BinaryRecord: binaryRecord },
		});

		expect(code).toContain('const FirstOption = z.intersection(BinaryRecord');
		expect(code).not.toContain('discriminatedUnion');
	});
});

describe('types', () => {
	test('narrow the value by its tag', async () => {
		const recursive: JSONSchema = {
			oneOf: [
				taggedReference('Leaf', 'BinaryRecord'),
				taggedReference('Node', 'BinaryRecord', {
					properties: {
						type: { const: 'Node' },
						children: { type: 'array', items: { $ref: '#' } },
					},
					required: ['type', 'children'],
				}),
			],
			definitions: { BinaryRecord: binaryRecord },
		};
		const readOnly: JSONSchema = {
			anyOf: [
				tagged('a', { readOnly: true }),
				tagged(undefined, { properties: { kind: { const: 'b', readOnly: true } } }),
			],
		};

		await typecheckModules({
			Tagged: `${await generateCode(internallyTagged(), { importZod: true })}
const value: Root = { type: 'Pop', levels: ['a'] };
const levels: string[] = value.type === 'Pop' ? value.levels : [];
// @ts-expect-error the tag selects the fields of PopInfo
const bad: Root = { type: 'Pop', points: 'a' };
void levels;
void bad;
`,
			Recursive: `${await generateCode(recursive, { importZod: true })}
const tree: Root = { type: 'Node', points: 'a', children: [{ type: 'Leaf', points: 'b' }] };
void tree;
`,
			ReadOnly: `${await generateCode(readOnly, { importZod: true, readOnlyKeyword: true })}
const value: Root = { kind: 'b' };
void value;
`,
		});
	});
});
