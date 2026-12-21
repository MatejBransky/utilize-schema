import { resolveDialect } from '@utilize/json-schema';
import type { JSONSchema, ParsedJSONSchemaObject } from '@utilize/json-schema';
import { describe, expect, test } from 'vitest';

import { areMutuallyExclusive } from '../src/generators/exclusiveBranches';
import type { ExclusiveBranchesOptions } from '../src/generators/exclusiveBranches';
import { parsedSchema } from './test-utils';

const options: ExclusiveBranchesOptions = {
	dialect: resolveDialect({}).dialect,
	isOpaque: () => false,
};

function branch(schema: JSONSchema): ParsedJSONSchemaObject {
	return parsedSchema(schema);
}

/** An externally tagged variant as schemars writes it: `{ "<key>": "…" }` and nothing else. */
function strictVariant(key: string, extra: JSONSchema = {}): JSONSchema {
	return {
		type: 'object',
		properties: { [key]: { type: 'string' } },
		required: [key],
		additionalProperties: false,
		...extra,
	};
}

function tagged(kind: string): JSONSchema {
	return { type: 'object', properties: { kind: { const: kind } }, required: ['kind'] };
}

function exclusive(...schemas: JSONSchema[]): boolean {
	return areMutuallyExclusive(schemas.map(branch), options);
}

describe('areMutuallyExclusive', () => {
	test('accepts disjoint literal branches', () => {
		expect(areMutuallyExclusive([branch({ const: 'a' }), branch({ const: 'b' })], options)).toBe(
			true
		);
	});

	test('rejects overlapping enum branches', () => {
		expect(
			areMutuallyExclusive([branch({ enum: ['a', 'b'] }), branch({ enum: ['b', 'c'] })], options)
		).toBe(false);
	});

	test('uses required property constants as object tags', () => {
		const first = branch({
			type: 'object',
			required: ['kind'],
			properties: { kind: { const: 'a' } },
		});
		const second = branch({
			type: 'object',
			required: ['kind'],
			properties: { kind: { const: 'b' } },
		});

		expect(areMutuallyExclusive([first, second], options)).toBe(true);
	});

	test('rejects branches with defaults or opaque schemas', () => {
		expect(
			areMutuallyExclusive(
				[branch({ type: 'string' }), branch({ type: 'string', default: 'a' })],
				options
			)
		).toBe(false);

		const opaque = branch({ type: 'string' });
		expect(
			areMutuallyExclusive([branch({ type: 'number' }), opaque], {
				...options,
				isOpaque: (schema) => schema === opaque,
			})
		).toBe(false);
	});

	describe('strict objects', () => {
		test('accepts branches that each require a key the others reject', () => {
			expect(
				exclusive(strictVariant('socksv4'), strictVariant('socksv5'), strictVariant('http'))
			).toBe(true);
		});

		test('needs only one branch of a pair to reject the key the other requires', () => {
			const open = { ...strictVariant('a'), additionalProperties: true };

			expect(exclusive(open, strictVariant('b'))).toBe(true);
		});

		test('combines the rules pair by pair', () => {
			expect(exclusive(tagged('a'), tagged('b'), strictVariant('other'))).toBe(true);
		});

		test('lets a strict branch without a type reject the key', () => {
			const untyped = { ...strictVariant('b'), type: undefined };

			expect(exclusive(strictVariant('a'), untyped)).toBe(true);
		});

		test.each<[string, JSONSchema, JSONSchema]>([
			[
				'a subschema of the strict branch can evaluate the key',
				{ ...strictVariant('a'), additionalProperties: undefined },
				strictVariant('b', {
					unevaluatedProperties: false,
					allOf: [{ properties: { a: { type: 'string' } } }],
				}),
			],
			[
				'the branches allow additional properties',
				{ ...strictVariant('a'), additionalProperties: undefined },
				{ ...strictVariant('b'), additionalProperties: undefined },
			],
			[
				'additionalProperties is a schema',
				{ ...strictVariant('a'), additionalProperties: { type: 'string' } },
				{ ...strictVariant('b'), additionalProperties: { type: 'string' } },
			],
			[
				'each branch declares the key the other requires',
				strictVariant('a', { properties: { a: { type: 'string' }, b: { type: 'string' } } }),
				strictVariant('b', { properties: { a: { type: 'string' }, b: { type: 'string' } } }),
			],
			[
				'each branch has a pattern for the key the other requires',
				strictVariant('a', { patternProperties: { '^b$': {} } }),
				strictVariant('b', { patternProperties: { '^a$': {} } }),
			],
			[
				'the patterns only match in Unicode mode',
				strictVariant('a', { patternProperties: { '^\\p{L}$': {} } }),
				strictVariant('b', { patternProperties: { '^\\p{L}$': {} } }),
			],
			[
				'no key is required',
				{ ...strictVariant('a'), required: undefined },
				{ ...strictVariant('b'), required: undefined },
			],
			[
				'non-objects match both branches',
				{ ...strictVariant('a'), type: undefined },
				{ ...strictVariant('b'), type: undefined },
			],
			[
				'the schema of a required key has no type, const or enum',
				strictVariant('a', { properties: { a: {} } }),
				strictVariant('b', { properties: { b: true } }),
			],
			[
				'a required key has a default on a branch of its anyOf',
				strictVariant('a', {
					properties: { a: { anyOf: [{ type: 'string', default: 'a' }, { type: 'number' }] } },
				}),
				strictVariant('b', {
					properties: { b: { anyOf: [{ type: 'string', default: 'b' }, { type: 'number' }] } },
				}),
			],
			[
				'a required key has a default',
				strictVariant('a', { properties: { a: { type: 'string', default: 'a' } } }),
				strictVariant('b', { properties: { b: { type: 'string', default: 'b' } } }),
			],
			[
				'the required key is __proto__',
				strictVariant('__proto__'),
				{ type: 'object', additionalProperties: false },
			],
		])('rejects strict objects when %s', (_, first, second) => {
			expect(exclusive(first, second)).toBe(false);
		});
	});
});
