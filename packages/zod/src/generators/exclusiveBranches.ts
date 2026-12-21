import { dialectOf, isKeywordApplicable, Meta, schemaRecord } from '@utilize/json-schema';
import type {
	Dialect,
	JSONSchemaTypeName,
	ParsedJSONSchema,
	ParsedJSONSchemaObject,
} from '@utilize/json-schema';

import { jsonEquals, valueHasType } from './jsonValues';

import { unicodePattern } from '../regex';
import { isEveryDefined } from '../utils';

/**
 * Zod skips an own `__proto__` key when it parses an object, so whether a
 * strict branch rejects it depends on more than the keywords read here.
 */
const PROTO = '__proto__';

/** Keywords whose subschemas can evaluate properties of the object they apply to. */
const KEY_EVALUATING_KEYWORDS = ['allOf', 'anyOf', 'oneOf', 'if', 'dependencies'] as const;

/**
 * What a branch can accept at most, read from its `const`, `enum`, `type`,
 * `required`, the `const` of its required properties and the keys that
 * `additionalProperties: false` leaves it. Any other keyword only narrows it.
 */
interface BranchShape {
	/** The only values the branch accepts. */
	values?: unknown[];
	/** The only types the branch accepts. */
	types?: JSONSchemaTypeName[];
	/** For a branch that accepts objects only: required properties and their only values. */
	tags: Map<string, unknown[]>;
	/** For a branch that accepts objects only: keys that every accepted object has. */
	requiredKeys: string[];
	/** For a branch with `additionalProperties: false`: whether an accepted object can have the key. */
	allowsKey?: (key: string) => boolean;
}

interface RequiredProperties {
	tags: Map<string, unknown[]>;
	requiredKeys: string[];
}

export interface ExclusiveBranchesOptions {
	/** Dialect of a node without `Meta`. */
	dialect: Dialect;
	/** True for a node whose generated code is not known, e.g. caller-provided code. */
	isOpaque(schema: ParsedJSONSchemaObject): boolean;
}

/**
 * True when no JSON value can match two of the branches. A `oneOf` over such
 * branches accepts the same values as an `anyOf`, so it needs no check that
 * exactly one branch matched. Returns false whenever that cannot be proven.
 */
export function areMutuallyExclusive(
	branches: ParsedJSONSchema[],
	options: ExclusiveBranchesOptions
): boolean {
	const shapes = shapesOf(branches, options);

	return shapes !== undefined && everyPairOf(shapes, areDisjoint);
}

/**
 * The required properties that tell the branches apart, each with the values
 * that every branch allows for it: every branch limits the property to `const`
 * or `enum` values and no two branches share a value, so the property alone
 * decides which branch a value can match. Keys keep the order of the first
 * branch's `required`.
 */
export function discriminatingTags(
	branches: ParsedJSONSchema[],
	options: ExclusiveBranchesOptions
): Map<string, unknown[][]> {
	const tags = new Map<string, unknown[][]>();
	const shapes = shapesOf(branches, options) ?? [];

	for (const key of shapes[0]?.tags.keys() ?? []) {
		const values = shapes.map((shape) => shape.tags.get(key));

		if (isEveryDefined(values) && everyPairOf(values, haveNoCommonValue)) {
			tags.set(key, values);
		}
	}

	return tags;
}

/** The shape of every branch, or `undefined` when one cannot be described. */
function shapesOf(
	branches: ParsedJSONSchema[],
	options: ExclusiveBranchesOptions
): BranchShape[] | undefined {
	const shapes: BranchShape[] = [];

	for (const branch of branches) {
		const shape = shapeOf(branch, options, new Set());

		if (!shape) {
			return undefined;
		}

		shapes.push(shape);
	}

	return shapes;
}

function everyPairOf<T>(items: T[], predicate: (left: T, right: T) => boolean): boolean {
	return items.every((item, index) =>
		items.slice(index + 1).every((other) => predicate(item, other))
	);
}

function shapeOf(
	schema: ParsedJSONSchema | undefined,
	options: ExclusiveBranchesOptions,
	visiting: Set<ParsedJSONSchemaObject>
): BranchShape | undefined {
	if (schema === false) {
		return { values: [], ...noRequiredProperties() };
	}

	// `default` lets Zod accept a missing value, which could then match
	// several branches.
	if (!canDescribeShape(schema, options, visiting)) {
		return undefined;
	}

	visiting.add(schema);

	if ('$ref' in schema) {
		return shapeOf(schema[Meta]?.reference, options, visiting);
	}

	const dialect = dialectOf(schema, options.dialect);
	const types = typesOf(schema);

	// `required` only applies to objects, so a branch that also accepts other
	// types does not have to contain the keys.
	const required = types?.every((type) => type === 'object')
		? requiredProperties(schema, options, visiting)
		: noRequiredProperties();

	return {
		values: valuesOf(schema, dialect),
		types,
		...required,
		// Object keywords on a branch that accepts no objects are never
		// generated, so their patterns need not even compile.
		allowsKey: acceptsObjects(types) ? closedKeys(schema) : undefined,
	};
}

function acceptsObjects(types: JSONSchemaTypeName[] | undefined): boolean {
	return types === undefined || types.includes('object');
}

function canDescribeShape(
	schema: ParsedJSONSchema | undefined,
	options: ExclusiveBranchesOptions,
	visiting: Set<ParsedJSONSchemaObject>
): schema is ParsedJSONSchemaObject {
	return (
		typeof schema === 'object' &&
		schema !== null &&
		!visiting.has(schema) &&
		schema.default === undefined &&
		!options.isOpaque(schema)
	);
}

function valuesOf(schema: ParsedJSONSchemaObject, dialect: Dialect): unknown[] | undefined {
	return schema.const !== undefined && isKeywordApplicable(dialect, 'const')
		? [schema.const]
		: schema.enum;
}

function typesOf(schema: ParsedJSONSchemaObject): JSONSchemaTypeName[] | undefined {
	if (schema.type === undefined) {
		return undefined;
	}

	const types = [schema.type].flat();

	return types.every((type) => typeof type === 'string') ? types : undefined;
}

function noRequiredProperties(): RequiredProperties {
	return { tags: new Map(), requiredKeys: [] };
}

function requiredProperties(
	schema: ParsedJSONSchemaObject,
	options: ExclusiveBranchesOptions,
	visiting: Set<ParsedJSONSchemaObject>
): RequiredProperties {
	const required = noRequiredProperties();
	const properties = schema.properties ?? {};

	for (const key of schema.required ?? []) {
		const declared = Object.hasOwn(properties, key);
		const shape = declared ? shapeOf(properties[key], options, new Set(visiting)) : undefined;

		if (shape?.values) {
			required.tags.set(key, shape.values);
		}

		if (isAlwaysPresent(declared, shape)) {
			required.requiredKeys.push(key);
		}
	}

	return required;
}

/**
 * True when the generated Zod schema rejects an object without the required
 * key. Zod lets a key be missing when its schema has a `.default()`, also on
 * one branch of a union, while a schema limited to some types or values has
 * neither. An undeclared key is checked with `Object.hasOwn`, whatever schema
 * it gets.
 */
function isAlwaysPresent(declared: boolean, shape: BranchShape | undefined): boolean {
	return !declared || shape?.types !== undefined || shape?.values !== undefined;
}

function closedKeys(schema: ParsedJSONSchemaObject): BranchShape['allowsKey'] {
	if (schema.additionalProperties !== false || mayEvaluateOtherKeys(schema)) {
		return undefined;
	}

	const properties = schema.properties ?? {};
	const patterns = Object.keys(schema.patternProperties ?? {}).map((pattern) =>
		unicodePattern(pattern, 'patternProperties')
	);

	return (key) =>
		key === PROTO ||
		Object.hasOwn(properties, key) ||
		patterns.some((pattern) => pattern.test(key));
}

/**
 * True when `additionalProperties: false` may stand for `unevaluatedProperties`,
 * which the parser maps to it, and a subschema next to it can evaluate keys
 * that `properties` does not declare. Those keys are allowed after all.
 */
function mayEvaluateOtherKeys(schema: ParsedJSONSchemaObject): boolean {
	const record = schemaRecord(schema);

	return (
		schema.unevaluatedProperties !== undefined &&
		KEY_EVALUATING_KEYWORDS.some((keyword) => record[keyword] !== undefined)
	);
}

function areDisjoint(left: BranchShape, right: BranchShape): boolean {
	return (
		haveNoCommonValue(left.values, right.values) ||
		haveNoValueOfType(left.values, right.types) ||
		haveNoValueOfType(right.values, left.types) ||
		haveNoCommonType(left.types, right.types) ||
		[...left.tags].some(([key, values]) => haveNoCommonValue(values, right.tags.get(key))) ||
		requiresRejectedKey(left, right) ||
		requiresRejectedKey(right, left)
	);
}

function requiresRejectedKey(shape: BranchShape, other: BranchShape): boolean {
	const { allowsKey } = other;

	return allowsKey !== undefined && shape.requiredKeys.some((key) => !allowsKey(key));
}

function haveNoCommonValue(left?: unknown[], right?: unknown[]): boolean {
	if (!left || !right) {
		return false;
	}

	return !left.some((value) => right.some((other) => jsonEquals(value, other)));
}

function haveNoValueOfType(values?: unknown[], types?: JSONSchemaTypeName[]): boolean {
	if (!values || !types) {
		return false;
	}

	return !values.some((value) => types.some((type) => valueHasType(value, type)));
}

function haveNoCommonType(left?: JSONSchemaTypeName[], right?: JSONSchemaTypeName[]): boolean {
	if (!left || !right) {
		return false;
	}

	return !left.some((type) => right.some((other) => typesOverlap(type, other)));
}

/** `integer` is a subset of `number`, so the two overlap. */
function normalizeNumberType(type: JSONSchemaTypeName): JSONSchemaTypeName {
	return type === 'integer' ? 'number' : type;
}

function typesOverlap(left: JSONSchemaTypeName, right: JSONSchemaTypeName): boolean {
	return normalizeNumberType(left) === normalizeNumberType(right);
}
