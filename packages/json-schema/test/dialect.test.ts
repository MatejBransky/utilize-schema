import { assert, describe, expect, test, vi } from 'vitest';

import {
	DialectError,
	isParsedJSONSchemaObject,
	Meta,
	detectDialect,
	dialectOf,
	normalizeSchema,
	parse,
	prepareSchema,
	readDialectCliOptions,
	resolveDialect,
	withSourceMeta,
} from '../src';
import type { DialectIssue, JSONSchema } from '../src';
import { dialects } from '../src/dialect';

const draft07 = 'http://json-schema.org/draft-07/schema#';
const twentyTwentyTwelve = 'https://json-schema.org/draft/2020-12/schema';

describe('detectDialect', () => {
	test.each([
		['http://json-schema.org/draft-01/schema#', 'draft-01'],
		['http://json-schema.org/draft-01/hyper-schema#', 'draft-01'],
		['http://json-schema.org/draft-02/schema#', 'draft-02'],
		['http://json-schema.org/draft-02/hyper-schema#', 'draft-02'],
		['http://json-schema.org/draft-03/schema#', 'draft-03'],
		['http://json-schema.org/draft-04/schema#', 'draft-04'],
		['http://json-schema.org/draft-06/schema#', 'draft-06'],
		['http://json-schema.org/draft-07/schema#', 'draft-07'],
		['https://json-schema.org/draft/2019-09/schema', '2019-09'],
		['https://json-schema.org/draft/2020-12/schema', '2020-12'],
	] as const)('maps %s to %s', (uri, id) => {
		expect(detectDialect({ $schema: uri })?.dialect.id).toBe(id);
	});

	test('returns undefined for an unknown meta-schema', () => {
		expect(detectDialect({ $schema: 'https://example.com/meta' })).toBeUndefined();
	});

	test('returns undefined without $schema', () => {
		expect(detectDialect({ type: 'string' })).toBeUndefined();
	});
});

describe('resolveDialect', () => {
	test('forces the requested dialect', () => {
		const resolved = resolveDialect({ $schema: twentyTwentyTwelve }, { dialect: 'draft-04' });

		expect(resolved.dialect.id).toBe('draft-04');
		expect(resolved.source).toBe('forced');
	});

	test('uses the declared dialect', () => {
		const resolved = resolveDialect({ $schema: twentyTwentyTwelve });

		expect(resolved.dialect.id).toBe('2020-12');
		expect(resolved.source).toBe('declared');
	});

	test('falls back when $schema is missing', () => {
		expect(resolveDialect({}, { fallbackDialect: '2019-09' })).toEqual({
			dialect: dialects['2019-09'],
			source: 'fallback',
		});
	});

	test('falls back for an unknown $schema by default', () => {
		const resolved = resolveDialect({ $schema: 'https://example.com/meta' });

		expect(resolved.dialect.id).toBe('draft-07');
		expect(resolved.source).toBe('fallback');
	});

	test('rejects an unknown $schema with unknownDialect error', () => {
		expect(() =>
			resolveDialect({ $schema: 'https://example.com/meta' }, { unknownDialect: 'error' })
		).toThrow(DialectError);
	});

	test('allows an unknown $schema to use another fallback dialect', () => {
		const resolved = resolveDialect(
			{ $schema: 'https://example.com/meta' },
			{ fallbackDialect: 'draft-06' }
		);

		expect(resolved.dialect.id).toBe('draft-06');
		expect(resolved.source).toBe('fallback');
	});
});

describe('prepareSchema', () => {
	test('annotates the root and inherited nodes', () => {
		const schema = { $schema: twentyTwentyTwelve, type: 'object' };
		const map = prepareSchema(schema);

		expect(map.get(schema)).toEqual({
			dialect: dialects['2020-12'],
			source: 'declared',
		});
	});

	test('normalizes the draft-03 spellings', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			type: 'object',
			properties: {
				age: { type: 'integer', divisibleBy: 5, required: true },
				score: { type: 'number', divisibleBy: 0.5, required: false },
			},
			extends: { properties: { base: { type: 'string', required: true } } },
			disallow: ['integer', 'boolean'],
			dependencies: { age: 'score' },
			maximum: 3,
			exclusiveMaximum: true,
		};

		prepareSchema(schema);

		expect(schema).toEqual({
			$schema: 'http://json-schema.org/draft-03/schema#',
			type: 'object',
			properties: {
				age: { type: 'integer', multipleOf: 5 },
				score: { type: 'number', multipleOf: 0.5 },
			},
			required: ['age'],
			not: { anyOf: [{ type: 'integer' }, { type: 'boolean' }] },
			dependencies: { age: ['score'] },
			maximum: 3,
			exclusiveMaximum: 3,
			allOf: [{ properties: { base: { type: 'string' } }, required: ['base'] }],
		});
	});

	test('makes a draft-03 property required through its $ref', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			properties: { name: { $ref: '#/definitions/name' } },
			definitions: { name: { type: 'string', required: true } },
		};

		prepareSchema(schema);

		expect(schema).toEqual({
			$schema: 'http://json-schema.org/draft-03/schema#',
			properties: { name: { $ref: '#/definitions/name' } },
			required: ['name'],
			definitions: { name: { type: 'string' } },
		});
	});

	test('makes a draft-03 property required through a ref target normalized first', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			definitions: {
				name: { type: 'string', required: true },
				person: { properties: { name: { $ref: '#/definitions/name' } } },
			},
			$ref: '#/definitions/person',
		};

		prepareSchema(schema);

		expect(schema.definitions.person).toEqual({
			properties: { name: { $ref: '#/definitions/name' } },
			required: ['name'],
		});
	});

	test('follows a chain of draft-03 refs to the required flag', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			properties: { name: { $ref: '#/definitions/alias' } },
			definitions: {
				alias: { $ref: '#/definitions/name' },
				name: { type: 'string', required: true },
			},
		};

		prepareSchema(schema);

		expect(schema).toMatchObject({ required: ['name'] });
	});

	test('stops at a draft-03 ref cycle without a required flag', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			properties: { loop: { $ref: '#/definitions/a' }, self: { $ref: '#' } },
			definitions: { a: { $ref: '#/definitions/b' }, b: { $ref: '#/definitions/a' } },
		};

		prepareSchema(schema);

		expect(schema).not.toHaveProperty('required');
	});

	test('keeps the required array of a nested draft-03 object', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			type: 'object',
			properties: {
				address: {
					type: 'object',
					properties: { city: { type: 'string' } },
					required: ['city'],
				},
			},
		};

		prepareSchema(schema);

		expect(schema.properties.address).toHaveProperty('required', ['city']);
		expect(schema).not.toHaveProperty('required');
	});

	test('keeps the required array of a draft-04 resource embedded in draft-03', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			type: 'object',
			properties: {
				address: {
					$schema: 'http://json-schema.org/draft-04/schema#',
					id: 'http://example.com/address',
					type: 'object',
					properties: { city: { type: 'string' } },
					required: ['city'],
				},
			},
		};

		prepareSchema(schema);

		expect(schema.properties.address).toHaveProperty('required', ['city']);
	});

	test('accepts the draft-03 boolean exclusive bounds as valid', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			type: 'number',
			minimum: 5,
			exclusiveMinimum: true,
			maximum: 10,
			exclusiveMaximum: false,
		};
		const issues: DialectIssue[] = [];

		expect(() => prepareSchema(structuredClone(schema), { keywordPolicy: 'error' })).not.toThrow();
		prepareSchema(schema, { onDialectIssue: (issue) => issues.push(issue) });

		expect(issues).toEqual([]);
		expect(schema).toMatchObject({ minimum: 5, exclusiveMinimum: 5, maximum: 10 });
		expect(schema).not.toHaveProperty('exclusiveMaximum');
	});

	test('reports a numeric exclusive bound in draft-03', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			type: 'number',
			exclusiveMinimum: 5,
		};

		expect(() => prepareSchema(schema, { keywordPolicy: 'error' })).toThrow(
			'"exclusiveMinimum" must be a boolean in draft-03.'
		);
	});

	test('normalizes a draft-03 type union with schemas', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			type: ['string', { type: 'number', minimum: 10 }],
		};

		prepareSchema(schema);

		expect(schema).toEqual({
			$schema: 'http://json-schema.org/draft-03/schema#',
			anyOf: [{ type: 'string' }, { type: 'number', minimum: 10 }],
		});
	});

	test('normalizes the draft-02 spellings', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-02/schema#',
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { type: 'string', optional: true },
				town: { type: 'string', requires: 'state' },
				state: { type: 'string', optional: true },
				score: {
					type: 'number',
					minimum: 5,
					minimumCanEqual: false,
					divisibleBy: 0.5,
				},
			},
			extends: { properties: { base: { type: 'string' } } },
			disallow: 'boolean',
		};

		prepareSchema(schema);

		expect(schema).toEqual({
			$schema: 'http://json-schema.org/draft-02/schema#',
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { type: 'string' },
				town: { type: 'string' },
				state: { type: 'string' },
				score: { type: 'number', minimum: 5, exclusiveMinimum: 5, multipleOf: 0.5 },
			},
			required: ['name', 'town', 'score'],
			dependencies: { town: ['state'] },
			not: { type: 'boolean' },
			allOf: [{ properties: { base: { type: 'string' } }, required: ['base'] }],
		});
	});

	test('makes a draft-02 property optional through its $ref', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-02/schema#',
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { $ref: '#/definitions/nickname' },
			},
			definitions: { nickname: { type: 'string', optional: true } },
		};

		prepareSchema(schema);

		expect(schema).toEqual({
			$schema: 'http://json-schema.org/draft-02/schema#',
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { $ref: '#/definitions/nickname' },
			},
			required: ['name'],
			definitions: { nickname: { type: 'string' } },
		});
	});

	test('remembers a draft-02 optional flag when its target is normalized first', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-02/schema#',
			definitions: { nickname: { type: 'string', optional: true } },
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { $ref: '#/definitions/nickname' },
			},
		};

		prepareSchema(schema);

		expect(schema).toHaveProperty('required', ['name']);
	});

	test('follows a draft-02 ref chain to an optional flag', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-02/schema#',
			type: 'object',
			properties: { nickname: { $ref: '#/definitions/alias' } },
			definitions: {
				alias: { $ref: '#/definitions/nickname' },
				nickname: { type: 'string', optional: true },
			},
		};

		prepareSchema(schema);

		expect(schema).not.toHaveProperty('required');
	});

	test('stops at a draft-02 ref cycle and keeps the property required', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-02/schema#',
			type: 'object',
			properties: { loop: { $ref: '#/definitions/a' } },
			definitions: { a: { $ref: '#/definitions/b' }, b: { $ref: '#/definitions/a' } },
		};

		prepareSchema(schema);

		expect(schema).toHaveProperty('required', ['loop']);
	});

	test('reports and drops keywords from later drafts in draft-02', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-02/schema#',
			type: 'number',
			multipleOf: 2,
			minProperties: 1,
			maxProperties: 2,
			patternProperties: { '^x': { type: 'string' } },
			allOf: [{ minimum: 0 }],
			anyOf: [{ maximum: 10 }],
			oneOf: [{ type: 'number' }],
			not: { type: 'string' },
		};
		const issues: DialectIssue[] = [];

		prepareSchema(schema, { onDialectIssue: (issue) => issues.push(issue) });

		expect(issues.map((issue) => issue.keyword)).toEqual([
			'multipleOf',
			'minProperties',
			'maxProperties',
			'patternProperties',
			'allOf',
			'anyOf',
			'oneOf',
			'not',
		]);
		expect(issues[0]).toMatchObject({
			kind: 'unknown-keyword',
			keyword: 'multipleOf',
			dialect: 'draft-02',
		});
		expect(schema).toEqual({ $schema: 'http://json-schema.org/draft-02/schema#', type: 'number' });
	});

	test('rejects later-draft keywords in draft-02 with keywordPolicy error', () => {
		expect(() =>
			prepareSchema(
				{
					$schema: 'http://json-schema.org/draft-02/schema#',
					type: 'number',
					multipleOf: 2,
				},
				{ keywordPolicy: 'error' }
			)
		).toThrow(/"multipleOf" is not part of draft-02/);
	});

	test('reports and drops later-draft keywords in draft-03', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-03/schema#',
			type: 'number',
			multipleOf: 2,
			allOf: [{ minimum: 0 }],
			not: { type: 'string' },
		};
		const issues: DialectIssue[] = [];

		prepareSchema(schema, { onDialectIssue: (issue) => issues.push(issue) });

		expect(issues.map((issue) => issue.keyword)).toEqual(['multipleOf', 'allOf', 'not']);
		expect(schema).toEqual({ $schema: 'http://json-schema.org/draft-03/schema#', type: 'number' });
	});

	test('keeps later-draft keywords when the dialect is only a fallback', () => {
		const schema = {
			type: 'array',
			prefixItems: [{ type: 'string' }],
			deprecated: true,
		};
		const issues: DialectIssue[] = [];

		prepareSchema(schema, { onDialectIssue: (issue) => issues.push(issue) });

		expect(issues.map((issue) => issue.keyword)).toEqual(['prefixItems']);
		expect(schema).toHaveProperty('prefixItems');
		expect(schema).toHaveProperty('deprecated', true);
	});

	test.each(['http://json-schema.org/draft-04/schema#', draft07])(
		'keeps later-draft annotations without reporting them in %s',
		($schema) => {
			const schema = {
				$schema,
				type: 'string',
				$comment: 'internal',
				deprecated: true,
				examples: ['a'],
				readOnly: true,
			};
			const original = structuredClone(schema);

			prepareSchema(schema, { keywordPolicy: 'error' });

			expect(schema).toEqual(original);
		}
	);

	test('reports but keeps later-draft keywords when draft-07 is declared', () => {
		const schema = {
			$schema: draft07,
			type: 'array',
			prefixItems: [{ type: 'string' }],
			dependentSchemas: { a: { type: 'object' } },
		};
		const original = structuredClone(schema);
		const issues: DialectIssue[] = [];

		prepareSchema(schema, { onDialectIssue: (issue) => issues.push(issue) });

		expect(issues.map((issue) => issue.keyword)).toEqual(['prefixItems', 'dependentSchemas']);
		expect(schema).toEqual(original);
	});

	test('reads a schema-valued requires as a dependency schema', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-01/schema#',
			type: 'object',
			properties: {
				town: { type: 'string', requires: { properties: { state: { type: 'string' } } } },
			},
		};

		prepareSchema(schema);

		expect(schema).toEqual({
			$schema: 'http://json-schema.org/draft-01/schema#',
			type: 'object',
			properties: { town: { type: 'string' } },
			required: ['town'],
			dependencies: {
				town: { properties: { state: { type: 'string' } }, required: ['state'] },
			},
		});
	});

	test('rejects draft-01 maxDecimal', () => {
		expect(() =>
			prepareSchema({
				$schema: 'http://json-schema.org/draft-01/schema#',
				type: 'number',
				maxDecimal: 2,
			})
		).toThrow(/"maxDecimal" is not supported/);
	});

	test('reports draft-01 uniqueItems, which draft-02 added', () => {
		const issues: DialectIssue[] = [];

		prepareSchema(
			{ $schema: 'http://json-schema.org/draft-01/schema#', type: 'array', uniqueItems: true },
			{ onDialectIssue: (issue) => issues.push(issue) }
		);

		expect(issues).toEqual([
			expect.objectContaining({
				keyword: 'uniqueItems',
				message: '"uniqueItems" is not part of draft-01.',
			}),
		]);
	});

	test('accepts uniqueItems from draft-02 on', () => {
		expect(() =>
			prepareSchema(
				{ $schema: 'http://json-schema.org/draft-02/schema#', type: 'array', uniqueItems: true },
				{ keywordPolicy: 'error' }
			)
		).not.toThrow();
	});

	test('makes a draft-01 property optional through its $ref', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-01/schema#',
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { $ref: '#/definitions/nickname' },
			},
			definitions: { nickname: { type: 'string', optional: true } },
		};

		prepareSchema(schema);

		expect(schema).toEqual({
			$schema: 'http://json-schema.org/draft-01/schema#',
			type: 'object',
			properties: {
				name: { type: 'string' },
				nickname: { $ref: '#/definitions/nickname' },
			},
			required: ['name'],
			definitions: { nickname: { type: 'string' } },
		});
	});

	test('reports and drops keywords from later drafts in draft-01', () => {
		const schema = {
			$schema: 'http://json-schema.org/draft-01/schema#',
			type: 'number',
			multipleOf: 2,
			uniqueItems: true,
			patternProperties: { '^x': { type: 'string' } },
		};
		const issues: DialectIssue[] = [];

		prepareSchema(schema, { onDialectIssue: (issue) => issues.push(issue) });

		expect(issues.map((issue) => issue.keyword)).toEqual([
			'multipleOf',
			'uniqueItems',
			'patternProperties',
		]);
		expect(schema).toEqual({ $schema: 'http://json-schema.org/draft-01/schema#', type: 'number' });
	});

	test('visits a shared schema node only once', () => {
		const shared = { type: 'array', prefixItems: [{ type: 'string' }] };
		const schema = {
			$schema: draft07,
			properties: { first: shared, second: shared },
		};
		const issues: DialectIssue[] = [];

		prepareSchema(schema, { onDialectIssue: (issue) => issues.push(issue) });

		expect(issues).toHaveLength(1);
		expect(issues[0]).toMatchObject({ keyword: 'prefixItems', path: ['properties', 'first'] });
	});

	test('visits tuple items and ignores annotation values', () => {
		const item = { type: 'string' };
		const schema = {
			$schema: twentyTwentyTwelve,
			prefixItems: [item],
			default: { nested: { type: 'number' } },
			examples: [{ type: 'boolean' }],
		};
		const map = prepareSchema(schema);

		expect(map.get(item)).toEqual({
			dialect: dialects['2020-12'],
			source: 'declared',
		});
		expect(map.has(schema.default)).toBe(false);
		expect(map.has(schema.examples)).toBe(false);
	});

	test('visits schema dependencies but not property dependency arrays', () => {
		const dependency = { type: 'object', properties: { b: { type: 'string' } } };
		const schema = {
			$schema: draft07,
			dependencies: { a: dependency, b: ['c'] },
		};
		const map = prepareSchema(schema);

		expect(map.get(dependency)?.dialect.id).toBe('draft-07');
	});

	test('switches the dialect at an embedded resource', () => {
		const nested = {
			$id: 'https://example.com/nested',
			$schema: twentyTwentyTwelve,
			prefixItems: [{ type: 'string' }],
		};
		const schema = {
			$schema: draft07,
			$defs: { nested },
		};
		const map = prepareSchema(schema);

		expect(map.get(schema)?.dialect.id).toBe('draft-07');
		expect(map.get(nested)).toEqual({
			dialect: dialects['2020-12'],
			source: 'declared',
		});
	});

	test('inherits the dialect for an embedded resource without $schema', () => {
		const nested = { $id: 'https://example.com/nested', type: 'string' };
		const schema = { $schema: twentyTwentyTwelve, $defs: { nested } };
		const map = prepareSchema(schema);

		expect(map.get(nested)).toEqual({
			dialect: dialects['2020-12'],
			source: 'inherited',
		});
	});

	test('honors a bundled $schema outside a resource root', () => {
		const nested = { $schema: twentyTwentyTwelve, prefixItems: [{ type: 'string' }] };
		const schema = { $schema: draft07, $defs: { nested } };
		const map = prepareSchema(schema);

		expect(map.get(nested)).toEqual({
			dialect: dialects['2020-12'],
			source: 'declared',
		});
	});

	test('rejects prefixItems outside 2020-12 with keywordPolicy error', () => {
		expect(() =>
			prepareSchema(
				{ $schema: draft07, type: 'array', prefixItems: [{ type: 'string' }] },
				{ keywordPolicy: 'error' }
			)
		).toThrow(DialectError);
	});

	test('rejects the tuple form of items in 2020-12 with keywordPolicy error', () => {
		expect(() =>
			prepareSchema(
				{
					$schema: twentyTwentyTwelve,
					type: 'array',
					items: [{ type: 'string' }],
				},
				{ keywordPolicy: 'error' }
			)
		).toThrow(/"items" was removed/);
	});

	test('rejects const in draft-04 with keywordPolicy error', () => {
		expect(() =>
			prepareSchema(
				{ $schema: draft07.replace('07', '04'), type: 'string', const: 'x' },
				{ keywordPolicy: 'error' }
			)
		).toThrow(/"const" is not part of draft-04/);
	});

	test('rejects dependentRequired outside 2019-09 with keywordPolicy error', () => {
		expect(() =>
			prepareSchema(
				{
					$schema: draft07,
					type: 'object',
					dependentRequired: { a: ['b'] },
				},
				{ keywordPolicy: 'error' }
			)
		).toThrow(/"dependentRequired" is not part of draft-07/);
	});

	test('rejects unevaluatedProperties outside 2019-09 with keywordPolicy error', () => {
		expect(() =>
			prepareSchema(
				{ $schema: draft07, type: 'object', unevaluatedProperties: false },
				{ keywordPolicy: 'error' }
			)
		).toThrow(/"unevaluatedProperties" is not part of draft-07/);
	});

	test('rejects boolean exclusive bounds outside draft-04 with keywordPolicy error', () => {
		expect(() =>
			prepareSchema(
				{ $schema: draft07, type: 'number', minimum: 0, exclusiveMinimum: true },
				{ keywordPolicy: 'error' }
			)
		).toThrow(/"exclusiveMinimum" must be a number/);
	});

	test('warns instead of failing by default', () => {
		const issues: DialectIssue[] = [];

		expect(() =>
			prepareSchema(
				{ $schema: draft07, type: 'array', prefixItems: [{ type: 'string' }] },
				{ onDialectIssue: (issue) => issues.push(issue) }
			)
		).not.toThrow();

		expect(issues).toHaveLength(1);
		expect(issues[0]).toMatchObject({ keyword: 'prefixItems', dialect: 'draft-07' });
	});

	test('reports issues instead of failing with keywordPolicy warn', () => {
		const issues: DialectIssue[] = [];

		prepareSchema(
			{ $schema: draft07, type: 'array', prefixItems: [{ type: 'string' }] },
			{ keywordPolicy: 'warn', onDialectIssue: (issue) => issues.push(issue) }
		);

		expect(issues).toHaveLength(1);
		expect(issues[0]).toMatchObject({
			kind: 'unknown-keyword',
			keyword: 'prefixItems',
			dialect: 'draft-07',
			dialectSource: 'declared',
			path: [],
		});
	});

	test('ignores foreign keywords with keywordPolicy ignore', () => {
		expect(() =>
			prepareSchema(
				{ $schema: draft07, type: 'array', prefixItems: [{ type: 'string' }] },
				{ keywordPolicy: 'ignore' }
			)
		).not.toThrow();
	});

	test('accepts boolean additionalProperties and additionalItems in draft-04', () => {
		expect(() =>
			prepareSchema(
				{
					$schema: 'http://json-schema.org/draft-04/schema#',
					type: 'object',
					additionalProperties: false,
					items: [{ type: 'string' }],
					additionalItems: false,
				},
				{ keywordPolicy: 'error' }
			)
		).not.toThrow();
	});

	test('rejects other boolean schemas in draft-04 with keywordPolicy error', () => {
		expect(() =>
			prepareSchema(
				{
					$schema: 'http://json-schema.org/draft-04/schema#',
					type: 'object',
					properties: { name: true },
				},
				{ keywordPolicy: 'error' }
			)
		).toThrow(/draft-04 does not allow boolean schemas/);
	});

	test('marks a referenced document without $schema as inherited', () => {
		const issues: DialectIssue[] = [];
		const schema = { type: 'object', unevaluatedProperties: false };

		const map = prepareSchema(schema, {
			inheritedDialect: 'draft-07',
			onDialectIssue: (issue) => issues.push(issue),
		});

		expect(map.get(schema)).toMatchObject({ source: 'inherited' });
		expect(issues).toEqual([
			expect.objectContaining({ keyword: 'unevaluatedProperties', dialectSource: 'inherited' }),
		]);
	});

	test('reports every foreign keyword on a node', () => {
		const issues: DialectIssue[] = [];

		prepareSchema(
			{
				$schema: draft07,
				type: 'array',
				prefixItems: [{ type: 'string' }],
				dependentRequired: { a: ['b'] },
			},
			{ onDialectIssue: (issue) => issues.push(issue) }
		);

		expect(issues.map((issue) => issue.keyword)).toEqual(['prefixItems', 'dependentRequired']);
	});

	test('preserves keyword issue ordering across validators', () => {
		const issues: DialectIssue[] = [];

		prepareSchema(
			{
				$schema: twentyTwentyTwelve,
				additionalItems: false,
				dependencies: { a: ['b'] },
				items: [{ type: 'string' }],
				exclusiveMinimum: true,
				exclusiveMaximum: false,
			},
			{ onDialectIssue: (issue) => issues.push(issue) }
		);

		expect(issues.map((issue) => issue.keyword)).toEqual([
			'additionalItems',
			'dependencies',
			'items',
			'exclusiveMinimum',
			'exclusiveMaximum',
		]);
	});

	test('reports ignored $ref siblings after the other keyword issues', () => {
		const issues: DialectIssue[] = [];

		prepareSchema(
			{
				$schema: draft07,
				$ref: '#/$defs/target',
				minimum: 0,
				prefixItems: [{ type: 'string' }],
			},
			{ onDialectIssue: (issue) => issues.push(issue) }
		);

		expect(issues.map((issue) => issue.keyword)).toEqual(['prefixItems', 'minimum']);
	});

	test('keeps reporting other issues next to a best-effort unevaluated keyword', () => {
		const issues: DialectIssue[] = [];

		prepareSchema(
			{ type: 'number', minimum: 0, exclusiveMinimum: true, unevaluatedProperties: false },
			{ onDialectIssue: (issue) => issues.push(issue) }
		);

		expect(issues.map((issue) => issue.keyword)).toEqual(['exclusiveMinimum']);
	});

	test('still rejects unsupported keywords of the dialect with keywordPolicy ignore', () => {
		expect(() =>
			prepareSchema(
				{ $schema: twentyTwentyTwelve, $dynamicRef: '#node' },
				{ keywordPolicy: 'ignore' }
			)
		).toThrow(/"\$dynamicRef" is not supported/);
	});

	test('warns about $ref siblings that draft-07 ignores', () => {
		const issues: DialectIssue[] = [];

		prepareSchema(
			{
				$schema: draft07,
				$defs: { Base: { type: 'object' } },
				$ref: '#/$defs/Base',
				properties: { extra: { type: 'string' } },
			},
			{ keywordPolicy: 'warn', onDialectIssue: (issue) => issues.push(issue) }
		);

		expect(issues[0]).toMatchObject({ kind: 'ignored-ref-siblings', dialect: 'draft-07' });
	});

	test('does not warn about $ref siblings in 2020-12', () => {
		const issues: DialectIssue[] = [];

		prepareSchema(
			{
				$schema: twentyTwentyTwelve,
				$defs: { Base: { type: 'object' } },
				$ref: '#/$defs/Base',
				properties: { extra: { type: 'string' } },
			},
			{ keywordPolicy: 'warn', onDialectIssue: (issue) => issues.push(issue) }
		);

		expect(issues).toHaveLength(0);
	});
});

describe('parse metadata', () => {
	test('marks additionalProperties that the parser copied from unevaluatedProperties', async () => {
		const mappedSchema: JSONSchema = { unevaluatedProperties: false };
		const explicitSchema: JSONSchema = {
			additionalProperties: false,
			unevaluatedProperties: false,
		};
		const schema: JSONSchema = {
			$schema: twentyTwentyTwelve,
			properties: { mapped: mappedSchema, explicit: explicitSchema },
		};
		const { root } = await parse(schema, { cwd: __dirname + '/', fileName: 'Root.json' });

		assert(isParsedJSONSchemaObject(root));

		const { mapped, explicit } = root.properties ?? {};

		assert(isParsedJSONSchemaObject(mapped) && isParsedJSONSchemaObject(explicit));
		expect(mapped[Meta].additionalPropertiesFromUnevaluated).toBe(true);
		expect(explicit[Meta].additionalPropertiesFromUnevaluated).toBeUndefined();
	});

	test('copies the dialect and its source into Meta', async () => {
		const schema: JSONSchema = { $schema: twentyTwentyTwelve, type: 'object' };
		const parsed = await parse(schema, { cwd: __dirname + '/', fileName: 'Root.json' });
		const root = parsed.root;

		assert(isParsedJSONSchemaObject(root));
		expect(root[Meta].dialect).toBe('2020-12');
		expect(root[Meta].dialectSource).toBe('declared');
	});

	test('withSourceMeta keeps the dialect on a shallow copy', async () => {
		const schema: JSONSchema = { $schema: twentyTwentyTwelve, type: 'object' };
		const parsed = await parse(schema, { cwd: __dirname + '/', fileName: 'Root.json' });
		const root = parsed.root;

		assert(isParsedJSONSchemaObject(root));

		const copy = withSourceMeta(root, { ...root, title: 'Copy' });

		expect(dialectOf({ ...root }).id).toBe('draft-07');
		expect(dialectOf(copy).id).toBe('2020-12');
		expect(Object.getOwnPropertyDescriptor(copy, Meta)?.enumerable).toBe(false);
	});

	test('gives nodes outside the visited keywords the dialect of their parent', async () => {
		const schema: JSONSchema = {
			$schema: twentyTwentyTwelve,
			type: 'object',
			properties: { name: { type: 'string' } },
		};
		const parsed = await parse(schema, {
			cwd: __dirname + '/',
			fileName: 'Root.json',
			dialect: '2019-09',
		});

		assert(isParsedJSONSchemaObject(parsed.root));

		const properties = parsed.root.properties;

		assert(isParsedJSONSchemaObject(properties));
		expect(properties[Meta]).toMatchObject({ dialect: '2019-09', dialectSource: 'forced' });
	});

	test('resolves the dialect inside unevaluatedItems', async () => {
		const unevaluatedItems = Object.assign<
			JSONSchema,
			{ dependentRequired: Record<string, string[]> }
		>({ type: 'object' }, { dependentRequired: { a: ['b'] } });
		const schema: JSONSchema = {
			$schema: twentyTwentyTwelve,
			type: 'array',
			items: { type: 'string' },
			unevaluatedItems,
		};
		const parsed = await parse(schema, { cwd: __dirname + '/', fileName: 'Root.json' });

		assert(isParsedJSONSchemaObject(parsed.root));

		const unevaluated = parsed.root.unevaluatedItems;

		assert(isParsedJSONSchemaObject(unevaluated));
		expect(unevaluated[Meta]).toMatchObject({
			dialect: '2020-12',
			dialectSource: 'declared',
		});
		expect(unevaluated.dependencies).toEqual({ a: ['b'] });
	});

	test('returns dialect issues instead of writing to the console', async () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const schema: JSONSchema = { $schema: draft07, type: 'array', prefixItems: [{}] };

		const parsed = await parse(schema, { cwd: __dirname + '/', fileName: 'Root.json' });

		expect(parsed.issues).toEqual([expect.objectContaining({ keyword: 'prefixItems' })]);
		expect(warn).not.toHaveBeenCalled();
		warn.mockRestore();
	});

	test('marks a schema without $schema as a fallback', async () => {
		const parsed = await parse(
			{ type: 'string' },
			{
				cwd: __dirname + '/',
				fileName: 'Root.json',
			}
		);
		const root = parsed.root;

		assert(isParsedJSONSchemaObject(root));
		expect(root[Meta].dialect).toBe('draft-07');
		expect(root[Meta].dialectSource).toBe('fallback');
	});

	test('keeps the dialect per embedded resource', async () => {
		const schema: JSONSchema = {
			$schema: draft07,
			$defs: {
				nested: {
					$id: 'https://example.com/nested',
					$schema: twentyTwentyTwelve,
					type: 'string',
				},
			},
		};
		const parsed = await parse(schema, { cwd: __dirname + '/', fileName: 'Root.json' });
		const root = parsed.root;

		assert(isParsedJSONSchemaObject(root));

		const nested = root.$defs?.nested;

		assert(isParsedJSONSchemaObject(nested));
		expect(nested[Meta].dialect).toBe('2020-12');
	});

	test('does not mutate the caller schema', async () => {
		const schema: JSONSchema = {
			$schema: 'http://json-schema.org/draft-04/schema#',
			type: 'number',
			minimum: 0,
		};

		Object.assign(schema, { exclusiveMinimum: true });

		await parse(schema, { cwd: __dirname + '/', fileName: 'Root.json' });
		await parse(schema, { cwd: __dirname + '/', fileName: 'Root.json' });

		expect(schema.exclusiveMinimum).toBe(true);
	});
});

describe('normalizeSchema', () => {
	test('still merges dependent keywords for 2020-12', () => {
		const schema = {
			$schema: twentyTwentyTwelve,
			type: 'object',
			dependentRequired: { a: ['b'] },
			dependentSchemas: { a: { required: ['c'] } },
		};

		normalizeSchema(schema, '2020-12');

		expect(schema).toMatchObject({
			dependencies: {
				a: { allOf: [{ required: ['b'] }, { required: ['c'] }] },
			},
		});
	});

	test('still converts draft-04 boolean exclusive bounds', () => {
		const schema = {
			$schema: draft07.replace('07', '04'),
			type: 'number',
			minimum: 0,
			exclusiveMinimum: true,
		};

		normalizeSchema(schema, 'draft-04');

		expect(schema.exclusiveMinimum).toBe(0);
	});

	test('does not leak normalization across calls', () => {
		const first = { type: 'number', minimum: 0, exclusiveMinimum: true };

		normalizeSchema(first, 'draft-04');
		normalizeSchema(first, 'draft-04');

		expect(first.exclusiveMinimum).toBe(0);
	});
});

describe('readDialectCliOptions', () => {
	test('maps valid flags to dialect options', () => {
		expect(
			readDialectCliOptions({
				dialect: '2020-12',
				'fallback-dialect': 'draft-04',
				'unknown-dialect': 'error',
				'keyword-policy': 'ignore',
			})
		).toEqual({
			ok: true,
			options: {
				dialect: '2020-12',
				fallbackDialect: 'draft-04',
				unknownDialect: 'error',
				keywordPolicy: 'ignore',
			},
		});
	});

	test.each([
		[{ dialect: 'draft-05' }, 'Unknown dialect "draft-05"'],
		[{ 'fallback-dialect': 'auto' }, 'Unknown fallback dialect "auto"'],
		[{ 'unknown-dialect': 'warn' }, '--unknown-dialect'],
		[{ 'keyword-policy': 'nope' }, '--keyword-policy'],
	])('rejects %o', (values, error) => {
		expect(readDialectCliOptions(values)).toEqual({
			ok: false,
			error: expect.stringContaining(error),
		});
	});
});
