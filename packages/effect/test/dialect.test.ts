import { describe, expect, test } from 'vitest';
import type { DialectIssue } from '@utilize/json-schema';

import { compile, compileToSchema, decode, ts } from './test-utils';
import type { TestSchema } from './test-utils';

const draft04 = 'http://json-schema.org/draft-04/schema#';
const draft06 = 'http://json-schema.org/draft-06/schema#';
const draft07 = 'http://json-schema.org/draft-07/schema#';
const twentyTwentyTwelve = 'https://json-schema.org/draft/2020-12/schema';

const refWithSiblings = (dialect: string): TestSchema =>
	({
		$schema: dialect,
		$defs: {
			Base: { type: 'object', properties: { name: { type: 'string' } } },
		},
		type: 'object',
		properties: {
			value: {
				$ref: '#/$defs/Base',
				properties: { extra: { type: 'number' } },
				required: ['extra'],
			},
		},
	}) satisfies TestSchema;

describe('$ref siblings', () => {
	test('draft-07 ignores them', async () => {
		const Root = await compileToSchema(refWithSiblings(draft07));

		expect(decode(Root, { value: { name: 'x' } })).toEqual({ value: { name: 'x' } });
		expect(decode(Root, { value: { extra: 1 } })).toEqual({ value: { extra: 1 } });
		expect(decode(Root, { value: {} })).toEqual({ value: {} });
	});

	test('2020-12 merges them into the reference', async () => {
		const Root = await compileToSchema(refWithSiblings(twentyTwentyTwelve));

		expect(decode(Root, { value: { name: 'x', extra: 1 } })).toEqual({
			value: { name: 'x', extra: 1 },
		});
		expect(decode(Root, { value: { name: 'x' } })).toBeUndefined();
	});

	test('draft-07 ignores filter siblings', async () => {
		const schema = {
			$schema: draft07,
			$defs: { Name: { type: 'string' } },
			type: 'object',
			properties: { value: { $ref: '#/$defs/Name', not: { const: 'x' } } },
		} satisfies TestSchema;

		const Root = await compileToSchema(schema);

		expect(decode(Root, { value: 'x' })).toEqual({ value: 'x' });
	});

	test('2020-12 applies filter siblings on a reference', async () => {
		const schema = {
			$schema: twentyTwentyTwelve,
			$defs: { Name: { type: 'string' } },
			type: 'object',
			properties: { value: { $ref: '#/$defs/Name', not: { const: 'x' } } },
		} satisfies TestSchema;

		const Root = await compileToSchema(schema);

		expect(decode(Root, { value: 'y' })).toEqual({ value: 'y' });
		expect(decode(Root, { value: 'x' })).toBeUndefined();
	});

	test('2020-12 checks siblings of a reference to a non-object schema', async () => {
		const schema = {
			$schema: twentyTwentyTwelve,
			$defs: { Name: { type: 'string' } },
			type: 'object',
			properties: { value: { $ref: '#/$defs/Name', minLength: 3, not: { const: 'abcd' } } },
		} satisfies TestSchema;

		const Root = await compileToSchema(schema);

		expect(decode(Root, { value: 'abc' })).toEqual({ value: 'abc' });
		expect(decode(Root, { value: 'a' })).toBeUndefined();
		expect(decode(Root, { value: 'abcd' })).toBeUndefined();
	});

	test('2020-12 checks siblings of a recursive reference without inlining it', async () => {
		const schema = {
			$schema: twentyTwentyTwelve,
			$defs: {
				Node: {
					type: 'object',
					properties: {
						next: { $ref: '#/$defs/Node', properties: { tag: { type: 'string' } } },
					},
				},
			},
			$ref: '#/$defs/Node',
		} satisfies TestSchema;

		const Root = await compileToSchema(schema);

		expect(decode(Root, { next: { tag: 'a', next: {} } })).toEqual({
			next: { tag: 'a', next: {} },
		});
		expect(decode(Root, { next: { tag: 1 } })).toBeUndefined();
	});
});

describe('keywords outside the dialect', () => {
	test('draft-04 ignores const with keywordPolicy ignore', async () => {
		const schema = {
			$schema: draft04,
			type: 'string',
			const: 'x',
		} satisfies TestSchema;

		await expect(compile(schema, { keywordPolicy: 'ignore' })).resolves.toMatchCode(ts`
			export const Root = Schema.String;

			export type Root = typeof Root.Type;
		`);
	});

	test('draft-04 ignores contains with keywordPolicy ignore', async () => {
		const schema = {
			$schema: draft04,
			type: 'array',
			contains: { enum: [{ id: 1 }] },
		} satisfies TestSchema;

		const Root = await compileToSchema(schema, { keywordPolicy: 'ignore' });

		expect(decode(Root, [])).toEqual([]);
		expect(decode(Root, ['a'])).toEqual(['a']);
	});

	test('draft-06 ignores if/then with keywordPolicy ignore', async () => {
		const schema = {
			$schema: draft06,
			type: 'string',
			if: { pattern: '^a' },
			then: { minLength: 2 },
		} satisfies TestSchema;

		const Root = await compileToSchema(schema, { keywordPolicy: 'ignore' });

		expect(decode(Root, 'a')).toBe('a');
	});

	test('draft-07 applies if/then', async () => {
		const schema = {
			$schema: draft07,
			type: 'string',
			if: { pattern: '^a' },
			then: { minLength: 2 },
		} satisfies TestSchema;

		const Root = await compileToSchema(schema);

		expect(decode(Root, 'ab')).toBe('ab');
		expect(decode(Root, 'a')).toBeUndefined();
	});

	test('draft-07 ignores prefixItems with keywordPolicy ignore', async () => {
		const schema = {
			$schema: draft07,
			type: 'array',
			prefixItems: [{ type: 'string' }],
		} satisfies TestSchema;

		const Root = await compileToSchema(schema, { keywordPolicy: 'ignore' });

		expect(decode(Root, [1, 2])).toEqual([1, 2]);
	});

	test('2020-12 ignores the removed tuple form of items with keywordPolicy ignore', async () => {
		const schema = {
			$schema: twentyTwentyTwelve,
			type: 'array',
			items: [{ type: 'string' }],
		} satisfies TestSchema;

		const Root = await compileToSchema(schema, { keywordPolicy: 'ignore' });

		expect(decode(Root, [1, 2])).toEqual([1, 2]);
	});

	test('draft-07 ignores unevaluatedProperties with keywordPolicy ignore', async () => {
		const schema = {
			$schema: draft07,
			type: 'object',
			properties: { a: { type: 'string' } },
			unevaluatedProperties: false,
		} satisfies TestSchema;

		const Root = await compileToSchema(schema, { keywordPolicy: 'ignore' });

		expect(decode(Root, { a: 'x', b: 1 })).toEqual({ a: 'x', b: 1 });
	});

	test('draft-07 uses the tuple form of items', async () => {
		const schema = {
			$schema: draft07,
			type: 'array',
			items: [{ type: 'string' }],
			additionalItems: false,
		} satisfies TestSchema;

		const Root = await compileToSchema(schema);

		expect(decode(Root, [])).toEqual([]);
		expect(decode(Root, ['a'])).toEqual(['a']);
		expect(decode(Root, ['a', 1])).toBeUndefined();
	});
});

describe('draft-01 and draft-02', () => {
	const draft01 = 'http://json-schema.org/draft-01/schema#';
	const draft02 = 'http://json-schema.org/draft-02/schema#';

	test('draft-01 properties are required unless optional', async () => {
		const name: TestSchema = { type: 'string' };
		const nickname: TestSchema & { optional: boolean } = { type: 'string', optional: true };
		const Root = await compileToSchema({
			$schema: draft01,
			type: 'object',
			properties: { name, nickname },
		} satisfies TestSchema);

		expect(decode(Root, { name: 'a' })).toEqual({ name: 'a' });
		expect(decode(Root, { name: 'a', nickname: 'b' })).toEqual({ name: 'a', nickname: 'b' });
		expect(decode(Root, { nickname: 'b' })).toBeUndefined();
	});

	test('draft-01 ignores uniqueItems, which draft-02 added', async () => {
		const schema = { type: 'array', uniqueItems: true } satisfies TestSchema;
		const issues: DialectIssue[] = [];

		const Draft01 = await compileToSchema(
			{ $schema: draft01, ...schema },
			{ onDialectIssue: (issue) => issues.push(issue) }
		);
		const Draft02 = await compileToSchema({ $schema: draft02, ...schema });

		expect(decode(Draft01, [1, 1])).toEqual([1, 1]);
		expect(decode(Draft02, [1, 1])).toBeUndefined();
		expect(issues).toEqual([expect.objectContaining({ keyword: 'uniqueItems' })]);
	});

	test('draft-01 ignores uniqueItems inside extends and untyped schemas', async () => {
		const extended: TestSchema & { extends: TestSchema } = {
			type: 'array',
			extends: { uniqueItems: true },
		};
		const Root = await compileToSchema({
			$schema: draft01,
			type: 'object',
			properties: { extended, untyped: { uniqueItems: true } },
		} satisfies TestSchema);
		const value = { extended: [1, 1], untyped: [1, 1] };

		expect(decode(Root, value)).toEqual(value);
	});

	test('draft-01 optional on a $ref target leaves the property optional', async () => {
		const nickname: TestSchema & { optional: boolean } = { type: 'string', optional: true };
		const Root = await compileToSchema({
			$schema: draft01,
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { $ref: '#/definitions/nickname' },
			},
			definitions: { nickname },
		} satisfies TestSchema);

		expect(decode(Root, { name: 'x' })).toEqual({ name: 'x' });
		expect(decode(Root, {})).toBeUndefined();
	});

	test('draft-01 ignores later-draft keywords with keywordPolicy ignore', async () => {
		const Root = await compileToSchema(
			{
				$schema: draft01,
				type: 'number',
				multipleOf: 2,
				allOf: [{ minimum: 0 }],
			} satisfies TestSchema,
			{ keywordPolicy: 'ignore' }
		);

		expect(decode(Root, 3)).toEqual(3);
	});

	test('draft-02 requires adds a property dependency', async () => {
		const town: TestSchema & { requires: string; optional: boolean } = {
			type: 'string',
			requires: 'state',
			optional: true,
		};
		const state: TestSchema & { optional: boolean } = { type: 'string', optional: true };
		const Root = await compileToSchema({
			$schema: draft02,
			type: 'object',
			properties: { town, state },
		} satisfies TestSchema);

		expect(decode(Root, {})).toEqual({});
		expect(decode(Root, { town: 'x', state: 'y' })).toEqual({ town: 'x', state: 'y' });
		expect(decode(Root, { town: 'x' })).toBeUndefined();
	});

	test('draft-02 minimumCanEqual and divisibleBy', async () => {
		const bounds: TestSchema & { minimumCanEqual: boolean; divisibleBy: number } = {
			type: 'number',
			minimum: 5,
			minimumCanEqual: false,
			divisibleBy: 0.5,
		};
		const Root = await compileToSchema({ $schema: draft02, ...bounds } satisfies TestSchema);

		expect(decode(Root, 5)).toBeUndefined();
		expect(decode(Root, 5.5)).toEqual(5.5);
		expect(decode(Root, 5.25)).toBeUndefined();
	});

	test('draft-02 optional on a $ref target leaves the property optional', async () => {
		const nickname: TestSchema & { optional: boolean } = { type: 'string', optional: true };
		const Root = await compileToSchema({
			$schema: draft02,
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { $ref: '#/definitions/nickname' },
			},
			definitions: { nickname },
		} satisfies TestSchema);

		expect(decode(Root, { name: 'x' })).toEqual({ name: 'x' });
		expect(decode(Root, {})).toBeUndefined();
	});

	test('draft-02 ignores later-draft keywords with keywordPolicy ignore', async () => {
		const Root = await compileToSchema(
			{
				$schema: draft02,
				type: 'number',
				multipleOf: 2,
				allOf: [{ minimum: 0 }],
			} satisfies TestSchema,
			{ keywordPolicy: 'ignore' }
		);

		expect(decode(Root, 3)).toEqual(3);
	});

	test.each([
		['draft-01', 'time', '08:30:06', '08:30:06Z'],
		['draft-01', 'ip-address', '192.168.0.1', '::1'],
		['draft-01', 'color', '#fff', 'rgb(0, 0, 0)'],
		['draft-02', 'time', '08:30:06', '08:30:06Z'],
		['draft-02', 'ip-address', '192.168.0.1', '::1'],
		['draft-02', 'color', '#fff', 'rgb(0, 0, 0)'],
	])('%s validates %s with its legacy meaning', async (draft, format, valid, invalid) => {
		const $schema = `http://json-schema.org/${draft}/schema#`;
		const Root = await compileToSchema({ $schema, type: 'string', format } satisfies TestSchema, {
			formatMode: 'assert',
		});

		expect(decode(Root, valid)).toEqual(valid);
		expect(decode(Root, invalid)).toBeUndefined();
	});
});
