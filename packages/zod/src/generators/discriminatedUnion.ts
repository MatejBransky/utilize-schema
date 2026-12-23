import { ANNOTATION_KEYWORDS, dialectOf, Meta } from '@utilize/json-schema';
import type { ParsedJSONSchema, ParsedJSONSchemaObject } from '@utilize/json-schema';

import type { Recursion } from './createGenerator';
import { discriminatingTags } from './exclusiveBranches';
import { objectGenerator, rendersZodObject } from './objectGenerator';
import { composedSchemaParts, hasRefinementKeywords, isTypedLiteral } from './schemaParts';
import type { GenerateSchemaOptions, GeneratorContext } from './types';

import { isEveryDefined, isRefNode, isResolvedByCaller, isSchemaObject, ts } from '../utils';

function withAnnotations(...keywords: string[]): ReadonlySet<string> {
	return new Set([...keywords, ...ANNOTATION_KEYWORDS]);
}

/** Keywords of a branch whose siblings of `allOf` can extend the reference. */
const EXTENSION_KEYWORDS = withAnnotations('type', 'properties', 'required', 'allOf');

/** Keywords of a referenced object that is generated as a bare `z.object()`. */
const EXTENSIBLE_KEYWORDS = withAnnotations('type', 'properties', 'required');

/** Keywords of a tag whose Zod schema lists its values, as `z.discriminatedUnion()` needs. */
const LITERAL_KEYWORDS = withAnnotations('const', 'enum', 'type');

/** Keywords of a `$ref` option: siblings next to it would be intersected with it. */
const OPTION_REFERENCE_KEYWORDS = withAnnotations('$ref');

/** Keywords of the reference a branch extends: an annotation would add `.meta()` to it. */
const EXTENDED_REFERENCE_KEYWORDS: ReadonlySet<string> = new Set(['$ref']);

const asIs: GenerateSchemaOptions = {};

const asExtension: GenerateSchemaOptions = { extendReference: true };

/**
 * A `z.discriminatedUnion()` of the branches of a `oneOf` or `anyOf`, or
 * `undefined` when it might not accept the same values as their `z.union()`.
 *
 * Every branch has to be an object that requires the same property with
 * `const` or `enum` values of its own. A value can then only match the branch
 * that its tag selects, so Zod parses only that branch and reports only its
 * issues. Zod reads the values of the tag from each option, which therefore
 * has to be a Zod object: an inline object, a reference to one, or a
 * reference that the branch extends with the tag, as schemars writes an
 * internally tagged enum.
 *
 * `preferredKey` is tried first when several properties tell the branches
 * apart, e.g. the one that a `discriminator` keyword names.
 */
export function discriminatedUnion(
	branches: ParsedJSONSchema[],
	context: GeneratorContext,
	recursion: Recursion,
	preferredKey?: string
): string | undefined {
	if (branches.length < 2) {
		return undefined;
	}

	const tags = discriminatingTags(branches, {
		dialect: context.dialect,
		isOpaque: (node) => isResolvedByCaller(context.customSchemaResolver, node),
	});

	for (const [key, values] of preferredFirst(tags, preferredKey)) {
		if (!values.every(isLiteralList)) {
			continue;
		}

		const options = branches.map((branch) => optionFor(branch, key, context, recursion));

		if (isEveryDefined(options)) {
			const rendered = branches.map((branch, index) =>
				recursion.generateSchema(branch, context, options[index])
			);

			return ts`z.discriminatedUnion(${JSON.stringify(key)}, [${rendered.join(', ')}])`;
		}
	}

	return undefined;
}

function preferredFirst<V>(tags: Map<string, V>, preferredKey: string | undefined): [string, V][] {
	const entries = [...tags];

	return entries.sort(
		([left], [right]) => Number(right === preferredKey) - Number(left === preferredKey)
	);
}

/** How to generate the branch as an option of the union, or `undefined` when it cannot be one. */
function optionFor(
	branch: ParsedJSONSchema,
	key: string,
	context: GeneratorContext,
	recursion: Recursion
): GenerateSchemaOptions | undefined {
	if (!isSchemaObject<ParsedJSONSchemaObject>(branch)) {
		return undefined;
	}

	if (isRefNode(branch)) {
		return isTaggedObjectReference(branch, key, context, recursion) ? asIs : undefined;
	}

	if (isTaggedObject(branch, key, context, recursion)) {
		return asIs;
	}

	return isTaggedExtension(branch, key, context, recursion) ? asExtension : undefined;
}

/** An inline object, or a copy of a declared one that is not typed as `z.ZodType`. */
function isTaggedObject(
	schema: ParsedJSONSchemaObject,
	key: string,
	context: GeneratorContext,
	recursion: Recursion
): boolean {
	const declaration = context.declarationOf?.(schema);

	return (
		(declaration === undefined || !context.isCyclic(declaration)) &&
		isZodObjectWithTag(schema, key, context, recursion)
	);
}

function isTaggedObjectReference(
	reference: ParsedJSONSchemaObject,
	key: string,
	context: GeneratorContext,
	recursion: Recursion
): boolean {
	const target = reference[Meta].reference;

	return (
		hasOnlyKeywords(reference, OPTION_REFERENCE_KEYWORDS) &&
		isSchemaObject<ParsedJSONSchemaObject>(target) &&
		!context.isCyclic(target) &&
		isZodObjectWithTag(target, key, context, recursion)
	);
}

/**
 * True when the object generator emits a bare Zod object with the tag. Any
 * other keyword makes it an intersection or wraps it in a pipe, which has no
 * tag values for Zod to read.
 */
function isZodObjectWithTag(
	schema: ParsedJSONSchemaObject,
	key: string,
	context: GeneratorContext,
	recursion: Recursion
): boolean {
	return (
		isObjectSchema(schema, context, recursion) &&
		composedSchemaParts(schema) === undefined &&
		!hasRefinementKeywords(schema) &&
		rendersZodObject(schema, context) &&
		hasLiteralTag(schema, key, context)
	);
}

/**
 * `{ type: 'object', properties: { tag }, required: ['tag'], allOf: [{ $ref }] }`,
 * whose intersection `.extend()` can replace. Both accept the same values when
 * the reference is a `z.object()` that strips other keys, like the object of
 * the siblings, and declares none of their keys, which `.extend()` would
 * replace. A strict reference would reject the tag in the intersection.
 */
function isTaggedExtension(
	branch: ParsedJSONSchemaObject,
	key: string,
	context: GeneratorContext,
	recursion: Recursion
): boolean {
	const target = extendedReferenceOf(branch, context);

	return (
		target !== undefined &&
		isExtensionBranch(branch, key, context) &&
		isExtensibleObject(target, context, recursion) &&
		!sharesKeys(branch, target)
	);
}

/** The target of the only `allOf` entry, when that entry is a bare `$ref`. */
function extendedReferenceOf(
	branch: ParsedJSONSchemaObject,
	context: GeneratorContext
): ParsedJSONSchemaObject | undefined {
	const [reference, ...others] = branch.allOf ?? [];

	if (
		others.length > 0 ||
		!isSchemaObject<ParsedJSONSchemaObject>(reference) ||
		!isRefNode(reference) ||
		!hasOnlyKeywords(reference, EXTENDED_REFERENCE_KEYWORDS) ||
		isResolvedByCaller(context.customSchemaResolver, reference)
	) {
		return undefined;
	}

	const target = reference[Meta].reference;

	return isSchemaObject<ParsedJSONSchemaObject>(target) ? target : undefined;
}

/** A branch whose siblings of `allOf` render as the shape of a plain `z.object()`. */
function isExtensionBranch(
	branch: ParsedJSONSchemaObject,
	key: string,
	context: GeneratorContext
): boolean {
	return (
		branch.type === 'object' &&
		hasOnlyKeywords(branch, EXTENSION_KEYWORDS) &&
		context.declarationOf?.(branch) === undefined &&
		declaresEveryRequiredKey(branch) &&
		rendersZodObject(branch, context) &&
		hasLiteralTag(branch, key, context)
	);
}

/** A standalone schema declared as a plain `z.object({ … })`, optionally with `.meta()`. */
function isExtensibleObject(
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	recursion: Recursion
): boolean {
	return (
		!isResolvedByCaller(context.customSchemaResolver, schema) &&
		!context.isCyclic(schema) &&
		isObjectSchema(schema, context, recursion) &&
		hasOnlyKeywords(schema, EXTENSIBLE_KEYWORDS) &&
		schema.default === undefined &&
		!(context.readOnlyKeyword && schema.readOnly === true) &&
		declaresEveryRequiredKey(schema) &&
		rendersZodObject(schema, context)
	);
}

function isObjectSchema(
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	{ selectGenerator }: Recursion
): boolean {
	return selectGenerator(schema, dialectOf(schema, context.dialect)) === objectGenerator;
}

/** True when the tag is generated as `z.literal()` or `z.enum()`, whose values Zod can read. */
function hasLiteralTag(
	schema: ParsedJSONSchemaObject,
	key: string,
	context: GeneratorContext
): boolean {
	const tag = schema.properties?.[key];

	return (
		isSchemaObject<ParsedJSONSchemaObject>(tag) &&
		hasOnlyKeywords(tag, LITERAL_KEYWORDS) &&
		(tag.const === undefined || tag.enum === undefined) &&
		(tag.type === undefined || isTypedLiteral(tag, dialectOf(tag, context.dialect)))
	);
}

/** A required key without a property gets a placeholder and a `.superRefine()`. */
function declaresEveryRequiredKey(schema: ParsedJSONSchemaObject): boolean {
	const properties = schema.properties ?? {};

	return (schema.required ?? []).every((key) => Object.hasOwn(properties, key));
}

function sharesKeys(left: ParsedJSONSchemaObject, right: ParsedJSONSchemaObject): boolean {
	const rightKeys = new Set(keysOf(right));

	return keysOf(left).some((key) => rightKeys.has(key));
}

function keysOf(schema: ParsedJSONSchemaObject): string[] {
	return [...Object.keys(schema.properties ?? {}), ...(schema.required ?? [])];
}

function hasOnlyKeywords(schema: ParsedJSONSchemaObject, keywords: ReadonlySet<string>): boolean {
	return Object.keys(schema).every((keyword) => keywords.has(keyword));
}

/** Zod finds the option by the tag's value with a `Map`, which compares primitives only. */
function isLiteralList(values: unknown[]): boolean {
	return values.length > 0 && values.every(isPrimitive);
}

function isPrimitive(value: unknown): boolean {
	return value === null || ['string', 'number', 'boolean'].includes(typeof value);
}
