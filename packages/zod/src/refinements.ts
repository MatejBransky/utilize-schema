import type { InferableType } from './inferTypes';
import {
	containsBounds,
	isKeywordApplicable,
	isParsedJSONSchemaObject,
	narrowUntypedSchema,
	withSourceMeta,
} from '@utilize/json-schema';
import type { ParsedJSONSchema, ParsedJSONSchemaObject } from '@utilize/json-schema';

import type { GenerateSchemaOptions, GeneratorContext } from './generators/types';
import { inferTypeKeywords } from './inferTypes';
import { ts } from './utils';

export type GenerateSubschema = (
	schema: ParsedJSONSchema,
	context: GeneratorContext,
	options?: GenerateSchemaOptions
) => string;

/**
 * Guards for the types `inferTypeKeywords` can infer. Keywords on an untyped
 * schema must not reject values of other types.
 */
const typeGuards: Record<InferableType, string> = {
	object: `typeof value === 'object' && value !== null && !Array.isArray(value)`,
	array: 'Array.isArray(value)',
	string: `typeof value === 'string'`,
	number: `typeof value === 'number'`,
};

/**
 * Appends Zod refinements for keywords that constrain an already generated
 * schema: `not`, `if`/`then`/`else`, `contains`, `propertyNames`,
 * `dependencies` and type-specific keywords on schemas without `type`.
 *
 * The checks run on the original input before the base schema parses it. This
 * is important for object keywords: `z.object()` strips undeclared keys before
 * a normal `.superRefine()` would see them.
 */
export function applyRefinements(
	expression: string,
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	generate: GenerateSubschema
): string {
	const checks: string[] = [];
	const contextType = typeof schema.type === 'string' ? schema.type : undefined;

	appendImplicitTypeChecks(checks, schema, context, generate);
	appendNotAndConditionalChecks(checks, schema, contextType, context, generate);
	appendContainsCheck(checks, schema, context, generate);
	appendSizeChecks(checks, schema, context);
	appendPropertyNamesCheck(checks, schema, context, generate);
	appendDependencyChecks(checks, schema, context, generate);

	if (checks.length === 0) {
		return expression;
	}

	return ts`z.any().superRefine((value, ctx) => {
    ${checks.join('\n')}
  }).pipe(${expression})`;
}

function appendImplicitTypeChecks(
	checks: string[],
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	generate: GenerateSubschema
): void {
	// Keywords on a schema without `type` only apply to their own type, so each
	// constrained type gets a separate guarded check. A schema can constrain
	// more than one type, e.g. `{ minLength: 2, minimum: 5 }`.
	for (const implicitType of inferTypeKeywords(schema, context.dialect)) {
		const typedSchema = withSourceMeta(schema, {
			...schema,
			type: implicitType,
			default: undefined,
			title: undefined,
			description: undefined,
			examples: undefined,
			not: undefined,
			if: undefined,
			then: undefined,
			else: undefined,
			contains: undefined,
			propertyNames: undefined,
			dependencies: undefined,
			// Applied by the node-level blocks below for typed and untyped
			// schemas alike, so keeping them on the typed copy would duplicate
			// every issue.
			minProperties: undefined,
			maxProperties: undefined,
			uniqueItems: undefined,
		});

		checks.push(ts`{
      if (${typeGuards[implicitType]}) {
        ${checkBlock(generate(typedSchema, context, typedCopy))}
      }
    }`);
	}
}

/**
 * The typed copy only checks the value; the format stays on it for validation,
 * but the whole schema already carries it as metadata.
 */
const typedCopy: GenerateSchemaOptions = { annotateFormat: false };

function appendNotAndConditionalChecks(
	checks: string[],
	schema: ParsedJSONSchemaObject,
	contextType: Parameters<typeof narrowUntypedSchema>[1],
	context: GeneratorContext,
	generate: GenerateSubschema
): void {
	if (schema.not !== undefined) {
		const not = generate(narrowUntypedSchema(schema.not, contextType, context.dialect), context);

		checks.push(ts`{
      const notResult = ${not}.safeParse(value);

      if (notResult.success) {
        ctx.addIssue({
          code: 'custom',
          message: 'Value must not match the "not" schema.',
          path: [],
        });
      }
    }`);
	}

	const conditionSchema = parsedSubschema(schema.if);

	if (conditionSchema !== undefined && isKeywordApplicable(context.dialect, 'if')) {
		const condition = generate(
			narrowUntypedSchema(conditionSchema, contextType, context.dialect),
			context
		);
		const thenSchema = parsedSubschema(schema.then);
		const elseSchema = parsedSubschema(schema.else);
		const thenBlock =
			thenSchema !== undefined
				? checkBlock(
						generate(narrowUntypedSchema(thenSchema, contextType, context.dialect), context)
					)
				: '';
		const elseBlock =
			elseSchema !== undefined
				? checkBlock(
						generate(narrowUntypedSchema(elseSchema, contextType, context.dialect), context)
					)
				: '';

		checks.push(ts`{
      if (${condition}.safeParse(value).success) {
        ${thenBlock}
      } else {
        ${elseBlock}
      }
    }`);
	}
}

function parsedSubschema(value: unknown): ParsedJSONSchema | undefined {
	if (typeof value === 'boolean') {
		return value;
	}

	return isParsedJSONSchemaObject(value) ? value : undefined;
}

function appendContainsCheck(
	checks: string[],
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	generate: GenerateSubschema
): void {
	if (schema.contains !== undefined && isKeywordApplicable(context.dialect, 'contains')) {
		const contains = generate(schema.contains, context);
		const bounds = containsBounds(schema, context.dialect);

		if (bounds?.counted === true) {
			const outOfRange =
				bounds.max === undefined
					? `matches < ${bounds.min}`
					: `matches < ${bounds.min} || matches > ${bounds.max}`;

			checks.push(ts`{
      if (Array.isArray(value)) {
        const matches = value.filter((item) => ${contains}.safeParse(item).success).length;

        if (${outOfRange}) {
          ctx.addIssue({
            code: 'custom',
            message: 'Array does not contain the required number of matching items.',
            path: [],
          });
        }
      }
    }`);
		} else if (bounds !== undefined) {
			checks.push(ts`{
      if (Array.isArray(value) && !value.some((item) => ${contains}.safeParse(item).success)) {
        ctx.addIssue({
          code: 'custom',
          message: 'Array must contain an item matching the "contains" schema.',
          path: [],
        });
      }
    }`);
		}
	}
}

function appendSizeChecks(
	checks: string[],
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext
): void {
	if (schema.uniqueItems === true && isKeywordApplicable(context.dialect, 'uniqueItems')) {
		checks.push(ts`{
      if (Array.isArray(value)) {
        const seen = new Set(
          value.map((item) =>
            JSON.stringify(item, (_key, entry) =>
              entry && typeof entry === 'object' && !Array.isArray(entry)
                ? Object.fromEntries(
                    Object.entries(entry).sort(([left], [right]) => left.localeCompare(right))
                  )
                : entry
            )
          )
        );

        if (seen.size !== value.length) {
          ctx.addIssue({
            code: 'custom',
            message: 'Array items must be unique.',
            path: [],
          });
        }
      }
    }`);
	}

	if (typeof schema.minProperties === 'number') {
		checks.push(ts`{
      if (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.keys(value).length < ${schema.minProperties}
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Object must have at least ${schema.minProperties} properties.',
          path: [],
        });
      }
    }`);
	}

	if (typeof schema.maxProperties === 'number') {
		checks.push(ts`{
      if (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.keys(value).length > ${schema.maxProperties}
      ) {
        ctx.addIssue({
          code: 'custom',
          message: 'Object must have at most ${schema.maxProperties} properties.',
          path: [],
        });
      }
    }`);
	}
}

function appendPropertyNamesCheck(
	checks: string[],
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	generate: GenerateSubschema
): void {
	if (schema.propertyNames !== undefined && isKeywordApplicable(context.dialect, 'propertyNames')) {
		const propertyNames = generate(
			narrowUntypedSchema(schema.propertyNames, 'string', context.dialect),
			context
		);

		checks.push(ts`{
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        for (const key of Object.keys(value)) {
          const result = ${propertyNames}.safeParse(key);

          if (!result.success) {
            ${issueBlock('key')}
          }
        }
      }
    }`);
	}
}

function appendDependencyChecks(
	checks: string[],
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	generate: GenerateSubschema
): void {
	// `dependencies` is either native to the dialect or merged from
	// `dependentRequired` / `dependentSchemas` by the normalizer. A foreign
	// `dependencies` keyword was already dropped by the parser.
	if (schema.dependencies) {
		const dependencyChecks: string[] = [];

		for (const [key, dependency] of Object.entries(schema.dependencies)) {
			if (Array.isArray(dependency)) {
				dependencyChecks.push(ts`if (Object.hasOwn(value, ${JSON.stringify(key)})) {
          for (const required of ${JSON.stringify(dependency)}) {
            if (!Object.hasOwn(value, required)) {
              ctx.addIssue({
                code: 'custom',
                message: 'Required dependency is missing.',
                path: [required],
              });
            }
          }
        }`);
				continue;
			}

			const dependencySchema = generate(
				narrowUntypedSchema(dependency, 'object', context.dialect),
				context
			);

			dependencyChecks.push(ts`if (Object.hasOwn(value, ${JSON.stringify(key)})) {
        ${checkBlock(dependencySchema)}
      }`);
		}

		checks.push(ts`{
      if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
        ${dependencyChecks.join('\n')}
      }
    }`);
	}
}

function checkBlock(expression: string): string {
	return ts`const result = ${expression}.safeParse(value);

        if (!result.success) {
          ${issueBlock()}
        }`;
}

/**
 * Emits the loop that copies Zod issues into the surrounding `superRefine`
 * context. `pathPrefix` narrows issues to a nested key.
 */
function issueBlock(pathPrefix?: string): string {
	const path = pathPrefix ? `[${pathPrefix}, ...issue.path]` : '[...issue.path]';

	return ts`for (const issue of result.error.issues) {
      ctx.addIssue({
        code: 'custom',
        message: issue.message,
        path: ${path},
      });
    }`;
}
