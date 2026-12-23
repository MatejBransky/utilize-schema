import { dialectOf } from '@utilize/json-schema';
import type { Dialect, ParsedJSONSchema, ParsedJSONSchemaObject } from '@utilize/json-schema';

import { withoutAlwaysValidAnyOf } from './alwaysValidAnyOf';
import { withClosedKeysCheck } from './closedKeys';
import type { Recursion } from './createGenerator';
import { renderShape } from './objectGenerator';
import { refGenerator, referenceTo } from './refGenerator';
import { composedSchemaParts, refSiblingConstraints } from './schemaParts';
import { selectGenerator } from './selectGenerator';
import { isKnownFormat } from './stringGenerator';
import type { GenerateSchemaOptions, GeneratorContext } from './types';

import { applyRefinements } from '../refinements';
import { isRefNode, NEWLINE, ts } from '../utils';

export const generateSchema = (
	schema: ParsedJSONSchema | undefined,
	context: GeneratorContext,
	options: GenerateSchemaOptions = {}
): string => {
	if (typeof schema !== 'object' || schema === null) {
		return schema === true ? ts`z.any()` : schema === false ? ts`z.never()` : ts`z.unknown()`;
	}

	return generateObjectSchema(schema, context, options);
};

function generateObjectSchema(
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	options: GenerateSchemaOptions
): string {
	const customExpression = context.customSchemaResolver?.(schema);

	if (customExpression !== undefined) {
		return customExpression;
	}

	const declaration = context.declarationOf?.(schema);

	if (declaration) {
		return referenceTo(schema, declaration, context);
	}

	const dialect = dialectOf(schema, context.dialect);
	const nodeContext = dialect === context.dialect ? context : { ...context, dialect };
	const validated = withoutAlwaysValidAnyOf(schema);
	let expression = generateCore(validated, nodeContext, options);

	if (!ignoresRefSiblings(validated, dialect)) {
		expression = applyRefinements(expression, validated, nodeContext, generateSchema);
	}

	return applySchemaDecorators(expression, schema, nodeContext, options);
}

function applySchemaDecorators(
	expression: string,
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	options: GenerateSchemaOptions
): string {
	let decorated = expression;
	const format = annotatedFormat(schema, context, options);

	if (hasMetadata(schema, format)) {
		decorated = withMetadata(decorated, schema, format);
	}

	if (schema.default !== undefined) {
		decorated = withDefault(decorated, schema.default, schema);
	}

	if (context.readOnlyKeyword && schema.readOnly === true) {
		decorated = ts`${decorated}.readonly()`;
	}

	return decorated;
}

function hasMetadata(schema: ParsedJSONSchemaObject, format: string | undefined): boolean {
	return Boolean(
		schema.$id ||
		schema.title ||
		schema.description ||
		schema.examples !== undefined ||
		schema.deprecated !== undefined ||
		format !== undefined
	);
}

function annotatedFormat(
	{ format }: ParsedJSONSchemaObject,
	context: GeneratorContext,
	options: GenerateSchemaOptions
): string | undefined {
	if (format === undefined || options.annotateFormat === false) {
		return undefined;
	}

	return context.unknownFormats === 'drop' && !isKnownFormat(format, context) ? undefined : format;
}

/** Passed to every keyword generator, so it can generate its subschemas. */
const recursion: Recursion = { generateSchema, selectGenerator };

/**
 * True for a `$ref` node in a dialect that ignores every keyword next to the
 * reference (draft-07 and older), so no refinement may be applied to it.
 */
export function ignoresRefSiblings(schema: ParsedJSONSchemaObject, dialect: Dialect): boolean {
	return isRefNode(schema) && dialect.refSiblings === 'ignore';
}

/**
 * Generates the schema without applying refinements or metadata, and combines
 * keywords that would otherwise be lost.
 *
 * A schema can combine a `$ref` or a combinator with sibling keywords, e.g.
 * `{ allOf: [...], properties: {...} }` or `{ $ref: "#/x", maxItems: 2 }`. The
 * generator for the reference/combinator only reads its own keyword, so the
 * siblings are intersected with it, matching JSON Schema semantics.
 *
 * `$ref` siblings are dialect-specific: draft-07 and older override them, while
 * 2019-09 and newer apply them. Refinement keywords (`not`, `if`, ...) are left
 * for `applyRefinements`, which knows whether the dialect allows them.
 */
function generateCore(
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	options: GenerateSchemaOptions = {}
): string {
	const { dialect } = context;

	if (isRefNode(schema)) {
		const reference = refGenerator.generate(schema, context, recursion);

		if (dialect.refSiblings === 'apply') {
			const rest = refSiblingConstraints(schema);

			if (rest) {
				return withClosedKeysCheck(
					ts`z.intersection(${reference},${NEWLINE}${generateSchema(rest, context, siblingPart)})`,
					[schema, rest],
					context
				);
			}
		}

		return reference;
	}

	const parts = composedSchemaParts(schema);

	if (parts) {
		const main = generateCore(parts.main, context);

		// Only a reference to an object that is not closed is extended.
		if (options.extendReference) {
			return ts`${main}.extend(${renderShape(parts.rest, context, generateSchema)})`;
		}

		return withClosedKeysCheck(
			ts`z.intersection(${main},${NEWLINE}${generateSchema(parts.rest, context, siblingPart)})`,
			[parts.main, parts.rest],
			context
		);
	}

	return selectGenerator(schema, context.dialect).generate(schema, context, recursion);
}

/**
 * The siblings of a `$ref` or combinator are a copy of the same node, whose
 * format `applySchemaDecorators` already annotates on the intersection. The
 * other annotations are removed from the copy, but `format` must stay because
 * it can validate.
 */
const siblingPart: GenerateSchemaOptions = { annotateFormat: false };

function withMetadata(
	expression: string,
	{ $id, title, description, examples, deprecated }: ParsedJSONSchemaObject,
	format: string | undefined
) {
	return ts`${expression}.meta(${JSON.stringify({ id: $id, title, description, examples, deprecated, format })})`;
}

function withDefault(expression: string, defaultValue: unknown, schema: ParsedJSONSchemaObject) {
	if (schema.type === 'boolean' && typeof defaultValue === 'string') {
		if (defaultValue === 'true') {
			return ts`${expression}.default(true)`;
		}
		if (defaultValue === 'false') {
			return ts`${expression}.default(false)`;
		}
	}
	return ts`${expression}.default(${JSON.stringify(defaultValue)})`;
}
