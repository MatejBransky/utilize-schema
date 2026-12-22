import type { DialectIssue, JSONSchema } from '@utilize/json-schema';
import { describe, expect, test } from 'vitest';

import { compileToZod, generateCode, schemaWithExtensions } from './test-utils';

const draft03 = 'http://json-schema.org/draft-03/schema#';
const draft04 = 'http://json-schema.org/draft-04/schema#';
const draft06 = 'http://json-schema.org/draft-06/schema#';
const draft07 = 'http://json-schema.org/draft-07/schema#';
const twentyTwentyTwelve = 'https://json-schema.org/draft/2020-12/schema';

const refWithSiblings = (dialect: string): JSONSchema => ({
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
});

describe('$ref siblings', () => {
	test('draft-07 ignores them', async () => {
		const Root = await compileToZod(refWithSiblings(draft07));

		expect(Root.safeParse({ value: { name: 'x' } }).success).toBe(true);
		expect(Root.safeParse({ value: { extra: 1 } }).success).toBe(true);
		expect(Root.safeParse({ value: {} }).success).toBe(true);
	});

	test('2020-12 intersects them with the reference', async () => {
		const Root = await compileToZod(refWithSiblings(twentyTwentyTwelve));

		expect(Root.safeParse({ value: { name: 'x', extra: 1 } }).success).toBe(true);
		expect(Root.safeParse({ value: { extra: 1 } }).success).toBe(true);
		expect(Root.safeParse({ value: { name: 'x' } }).success).toBe(false);
	});

	test('draft-07 ignores refinement siblings', async () => {
		const schema = {
			$schema: draft07,
			$defs: { Name: { type: 'string' } },
			type: 'object',
			properties: { value: { $ref: '#/$defs/Name', minLength: 3 } },
		} satisfies JSONSchema;

		const Root = await compileToZod(schema);

		expect(Root.safeParse({ value: 'a' }).success).toBe(true);
	});

	test('2020-12 applies refinement siblings', async () => {
		const schema = {
			$schema: twentyTwentyTwelve,
			$defs: { Name: { type: 'string' } },
			type: 'object',
			properties: { value: { $ref: '#/$defs/Name', minLength: 3 } },
		} satisfies JSONSchema;

		const Root = await compileToZod(schema);

		expect(Root.safeParse({ value: 'abc' }).success).toBe(true);
		expect(Root.safeParse({ value: 'a' }).success).toBe(false);
	});

	test('draft-07 ignores filter siblings', async () => {
		const schema = {
			$schema: draft07,
			$defs: { Name: { type: 'string' }, List: { type: 'array' } },
			type: 'object',
			properties: {
				name: { $ref: '#/$defs/Name', not: { const: 'x' } },
				list: { $ref: '#/$defs/List', uniqueItems: true },
			},
		} satisfies JSONSchema;

		const Root = await compileToZod(schema);

		expect(Root.safeParse({ name: 'x', list: [1, 1] }).success).toBe(true);
	});

	test('2020-12 applies filter siblings', async () => {
		const schema = {
			$schema: twentyTwentyTwelve,
			$defs: { Name: { type: 'string' }, List: { type: 'array' } },
			type: 'object',
			properties: {
				name: { $ref: '#/$defs/Name', not: { const: 'x' } },
				list: { $ref: '#/$defs/List', uniqueItems: true },
			},
		} satisfies JSONSchema;

		const Root = await compileToZod(schema);

		expect(Root.safeParse({ name: 'y', list: [1, 2] }).success).toBe(true);
		expect(Root.safeParse({ name: 'x' }).success).toBe(false);
		expect(Root.safeParse({ list: [1, 1] }).success).toBe(false);
	});

	test('value types keep the dialect of an embedded resource', async () => {
		const schema = {
			$schema: draft07,
			definitions: {
				List: {
					$schema: twentyTwentyTwelve,
					type: 'array',
					items: schemaWithExtensions(
						{ $ref: '#/definitions/List', type: 'array' },
						{ prefixItems: [{ type: 'string' }] }
					),
				},
			},
			$ref: '#/definitions/List',
		} satisfies JSONSchema;

		// The root keeps a `Root` alias to the referenced resource, whose dialect
		// still decides how its items are generated.
		await expect(generateCode(schema)).resolves.toContain(
			'type ListValue = (ListValue & [string?, ...unknown[]])[];'
		);
		await expect(generateCode(schema)).resolves.toContain('export const Root = List;');
	});

	test('2020-12 generates an intersection', async () => {
		await expect(generateCode(refWithSiblings(twentyTwentyTwelve))).resolves.toContain(
			'.intersection('
		);
		await expect(generateCode(refWithSiblings(draft07))).resolves.not.toContain('.intersection(');
	});
});

describe('keywords outside the dialect', () => {
	test('draft-04 ignores const with keywordPolicy ignore', async () => {
		const schema = {
			$schema: draft04,
			type: 'string',
			const: 'x',
		} satisfies JSONSchema;

		const Root = await compileToZod(schema, { keywordPolicy: 'ignore' });

		expect(Root.safeParse('y').success).toBe(true);
		expect(Root.safeParse(1).success).toBe(false);
	});

	test('draft-06 ignores if/then with keywordPolicy ignore', async () => {
		const schema = {
			$schema: draft06,
			type: 'string',
			if: { pattern: '^a' },
			then: { minLength: 2 },
		} satisfies JSONSchema;

		const Root = await compileToZod(schema, { keywordPolicy: 'ignore' });

		expect(Root.safeParse('a').success).toBe(true);
	});

	test('draft-07 applies if/then', async () => {
		const schema = {
			$schema: draft07,
			type: 'string',
			if: { pattern: '^a' },
			then: { minLength: 2 },
		} satisfies JSONSchema;

		const Root = await compileToZod(schema);

		expect(Root.safeParse('ab').success).toBe(true);
		expect(Root.safeParse('a').success).toBe(false);
	});

	test('draft-07 ignores prefixItems with keywordPolicy ignore', async () => {
		const schema = {
			$schema: draft07,
			type: 'array',
			prefixItems: [{ type: 'string' }],
		} satisfies JSONSchema;

		const Root = await compileToZod(schema, { keywordPolicy: 'ignore' });

		expect(Root.safeParse([1, 2]).success).toBe(true);
	});

	test('2020-12 ignores the removed tuple form of items with keywordPolicy ignore', async () => {
		const schema = {
			$schema: twentyTwentyTwelve,
			type: 'array',
			items: [{ type: 'string' }],
		} satisfies JSONSchema;

		const Root = await compileToZod(schema, { keywordPolicy: 'ignore' });

		expect(Root.safeParse([1, 2]).success).toBe(true);
	});

	test('2020-12 ignores a leftover dependencies keyword with keywordPolicy ignore', async () => {
		const schema = {
			$schema: twentyTwentyTwelve,
			type: 'object',
			properties: { a: { type: 'string' }, b: { type: 'string' } },
			dependencies: { a: ['b'] },
		} satisfies JSONSchema;

		const Root = await compileToZod(schema, { keywordPolicy: 'ignore' });

		expect(Root.safeParse({ a: 'x' }).success).toBe(true);
	});

	test('draft-07 uses the tuple form of items', async () => {
		const schema = {
			$schema: draft07,
			type: 'array',
			items: [{ type: 'string' }],
			additionalItems: false,
		} satisfies JSONSchema;

		const Root = await compileToZod(schema);

		expect(Root.safeParse([]).success).toBe(true);
		expect(Root.safeParse(['a']).success).toBe(true);
		expect(Root.safeParse(['a', 1]).success).toBe(false);
	});
});

describe('draft-03 formats', () => {
	test('draft-03 validates color as a CSS color', async () => {
		const schema = { $schema: draft03, type: 'string', format: 'color' } satisfies JSONSchema;

		const Root = await compileToZod(schema, { formatMode: 'assert' });

		expect(Root.safeParse('#fff').success).toBe(true);
		expect(Root.safeParse('rgb(0, 0, 0)').success).toBe(false);
	});

	test('draft-07 ignores color, which it does not define', async () => {
		const schema = { $schema: draft07, type: 'string', format: 'color' } satisfies JSONSchema;

		const Root = await compileToZod(schema, { formatMode: 'assert' });

		expect(Root.safeParse('rgb(0, 0, 0)').success).toBe(true);
	});

	test.each(['time-legacy', 'color-legacy', 'hostname-legacy'])(
		'ignores the internal %s validator name',
		async (format) => {
			const Root = await compileToZod(
				{ $schema: draft07, type: 'string', format },
				{ formatMode: 'assert' }
			);

			expect(Root.safeParse('not valid for any format').success).toBe(true);
		}
	);
});

describe('draft-03 required', () => {
	test('a required flag on a $ref target makes the property required', async () => {
		const schema = {
			$schema: draft03,
			type: 'object',
			properties: { name: { $ref: '#/definitions/name' } },
			definitions: { name: schemaWithExtensions({ type: 'string' }, { required: true }) },
		} satisfies JSONSchema;

		const Root = await compileToZod(schema);

		expect(Root.safeParse({ name: 'x' }).success).toBe(true);
		expect(Root.safeParse({}).success).toBe(false);
	});

	test('keeps the required array of a nested object', async () => {
		const schema = {
			$schema: draft03,
			type: 'object',
			properties: {
				address: {
					type: 'object',
					properties: { city: { type: 'string' } },
					required: ['city'],
				},
			},
		} satisfies JSONSchema;

		const Root = await compileToZod(schema);

		expect(Root.safeParse({ address: { city: 'x' } }).success).toBe(true);
		expect(Root.safeParse({ address: {} }).success).toBe(false);
	});
});

describe('draft-03 exclusive bounds', () => {
	test('applies a boolean exclusiveMinimum with keywordPolicy error', async () => {
		const schema = schemaWithExtensions(
			{ $schema: draft03, type: 'number', minimum: 5 },
			{ exclusiveMinimum: true }
		);

		const Root = await compileToZod(schema, { keywordPolicy: 'error' });

		expect(Root.safeParse(6).success).toBe(true);
		expect(Root.safeParse(5).success).toBe(false);
	});
});

describe('draft-01 and draft-02', () => {
	const draft01 = 'http://json-schema.org/draft-01/schema#';
	const draft02 = 'http://json-schema.org/draft-02/schema#';

	test('draft-01 properties are required unless optional', async () => {
		const name: JSONSchema = { type: 'string' };
		const nickname: JSONSchema & { optional: boolean } = { type: 'string', optional: true };
		const Root = await compileToZod({
			$schema: draft01,
			type: 'object',
			properties: { name, nickname },
		});

		expect(Root.safeParse({ name: 'a' }).success).toBe(true);
		expect(Root.safeParse({ name: 'a', nickname: 'b' }).success).toBe(true);
		expect(Root.safeParse({ nickname: 'b' }).success).toBe(false);
	});

	test('draft-01 ignores uniqueItems, which draft-02 added', async () => {
		const schema = { type: 'array', uniqueItems: true } satisfies JSONSchema;
		const issues: DialectIssue[] = [];

		const Draft01 = await compileToZod(
			{ $schema: draft01, ...schema },
			{ onDialectIssue: (issue) => issues.push(issue) }
		);
		const Draft02 = await compileToZod({ $schema: draft02, ...schema });

		expect(Draft01.safeParse([1, 1]).success).toBe(true);
		expect(Draft02.safeParse([1, 1]).success).toBe(false);
		expect(issues).toEqual([expect.objectContaining({ keyword: 'uniqueItems' })]);
	});

	test('draft-01 ignores uniqueItems inside extends and untyped schemas', async () => {
		const Root = await compileToZod({
			$schema: draft01,
			type: 'object',
			properties: {
				extended: schemaWithExtensions({ type: 'array' }, { extends: { uniqueItems: true } }),
				untyped: { uniqueItems: true },
			},
		});

		expect(Root.safeParse({ extended: [1, 1], untyped: [1, 1] }).success).toBe(true);
	});

	test('draft-01 optional on a $ref target leaves the property optional', async () => {
		const nickname: JSONSchema & { optional: boolean } = { type: 'string', optional: true };
		const schema = {
			$schema: draft01,
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { $ref: '#/definitions/nickname' },
			},
			definitions: { nickname },
		} satisfies JSONSchema;

		const Root = await compileToZod(schema);

		expect(Root.safeParse({ name: 'x' }).success).toBe(true);
		expect(Root.safeParse({}).success).toBe(false);
	});

	test('draft-01 ignores later-draft keywords with keywordPolicy ignore', async () => {
		const schema = {
			$schema: draft01,
			type: 'number',
			multipleOf: 2,
			allOf: [{ minimum: 0 }],
		} satisfies JSONSchema;

		const Root = await compileToZod(schema, { keywordPolicy: 'ignore' });

		expect(Root.safeParse(3).success).toBe(true);
	});

	test('draft-02 requires adds a property dependency', async () => {
		const town: JSONSchema & { requires: string; optional: boolean } = {
			type: 'string',
			requires: 'state',
			optional: true,
		};
		const state: JSONSchema & { optional: boolean } = { type: 'string', optional: true };
		const Root = await compileToZod({
			$schema: draft02,
			type: 'object',
			properties: { town, state },
		});

		expect(Root.safeParse({}).success).toBe(true);
		expect(Root.safeParse({ town: 'x', state: 'y' }).success).toBe(true);
		expect(Root.safeParse({ town: 'x' }).success).toBe(false);
	});

	test('draft-02 minimumCanEqual and divisibleBy', async () => {
		const bounds: JSONSchema & { minimumCanEqual: boolean; divisibleBy: number } = {
			type: 'number',
			minimum: 5,
			minimumCanEqual: false,
			divisibleBy: 0.5,
		};
		const Root = await compileToZod({ $schema: draft02, ...bounds });

		expect(Root.safeParse(5).success).toBe(false);
		expect(Root.safeParse(5.5).success).toBe(true);
		expect(Root.safeParse(5.25).success).toBe(false);
	});

	test('draft-02 optional on a $ref target leaves the property optional', async () => {
		const nickname: JSONSchema & { optional: boolean } = { type: 'string', optional: true };
		const schema = {
			$schema: draft02,
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { $ref: '#/definitions/nickname' },
			},
			definitions: { nickname },
		} satisfies JSONSchema;

		const Root = await compileToZod(schema);

		expect(Root.safeParse({ name: 'x' }).success).toBe(true);
		expect(Root.safeParse({}).success).toBe(false);
	});

	test('draft-02 ignores later-draft keywords with keywordPolicy ignore', async () => {
		const schema = {
			$schema: draft02,
			type: 'number',
			multipleOf: 2,
			allOf: [{ minimum: 0 }],
		} satisfies JSONSchema;

		const Root = await compileToZod(schema, { keywordPolicy: 'ignore' });

		expect(Root.safeParse(3).success).toBe(true);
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
		const Root = await compileToZod({ $schema, type: 'string', format }, { formatMode: 'assert' });

		expect(Root.safeParse(valid).success).toBe(true);
		expect(Root.safeParse(invalid).success).toBe(false);
	});
});

test('keeps annotations a newer draft added when draft-07 is declared', async () => {
	const schema = schemaWithExtensions({ $schema: draft07, type: 'string' }, { deprecated: true });

	expect(await generateCode(schema)).toContain('deprecated: true');
});
