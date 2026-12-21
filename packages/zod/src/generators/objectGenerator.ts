import { Meta } from '@utilize/json-schema';
import type { ParsedJSONSchema, ParsedJSONSchemaObject } from '@utilize/json-schema';

import { createGenerator } from './createGenerator';
import type { ExpressionGenerator } from './createGenerator';
import type { Recursion } from './createGenerator';
import { protoInputCheck, validatesProtoKeys } from './protoProperty';
import type { GeneratorContext } from './types';

import { unicodePattern } from '../regex';
import { isSchemaObject, NEWLINE, shapeKey, ts } from '../utils';

const PROTO = '__proto__';

export type ObjectSchema = ParsedJSONSchemaObject & { type: 'object' };

export const objectGenerator: ExpressionGenerator = createGenerator<ObjectSchema>(
	(schema): schema is ObjectSchema => schema.type === 'object',
	(schema, context, { generateSchema }) => {
		const declaredProperties = schema.properties ?? {};
		const propertiesPart = renderProperties(
			declaredProperties,
			schema.required,
			context,
			generateSchema
		).join(`,${NEWLINE}`);
		// `__proto__` is validated against the raw input below, because Zod's
		// object parser skips that key in both the shape and the output.
		const requiredWithoutProperties = (schema.required ?? []).filter(
			(key) => key !== PROTO && !Object.hasOwn(declaredProperties, key)
		);
		const additionalProperties = schema.additionalProperties;
		const patterns = Object.entries(schema.patternProperties ?? {});
		// A required key that is not declared in `properties` is validated by a
		// matching pattern, or by `additionalProperties`, not by the property
		// placeholder itself.
		const requiredValue = requiredValueFor(patterns, additionalProperties, context, generateSchema);
		const requiredPart = requiredWithoutProperties
			.map((key) => `${shapeKey(key)}: ${requiredValue}`)
			.join(`,${NEWLINE}`);
		const allProperties = [propertiesPart, requiredPart].filter(Boolean).join(`,${NEWLINE}`);
		const requiredCheck =
			requiredWithoutProperties.length > 0
				? ts`.superRefine((value, ctx) => {
        for (const key of ${JSON.stringify(requiredWithoutProperties)}) {
          if (!Object.hasOwn(value, key)) {
            ctx.addIssue({
              code: 'custom',
              message: 'Required property is missing.',
              path: [key],
            });
          }
        }
      })`
				: '';
		const expression = renderObjectExpression(
			schema,
			allProperties,
			patterns,
			additionalProperties,
			requiredCheck,
			context,
			generateSchema
		);
		const protoCheck = protoPropertyCheck(schema, context, generateSchema);
		const checked =
			protoCheck === ''
				? expression
				: ts`z.any().superRefine((value, ctx) => {
        ${protoCheck}
      }).pipe(${expression})`;

		// Zod finds a declared key with `key in input` and reads `input[key]`,
		// so a name that exists on `Object.prototype` is validated against the
		// inherited value when the input does not own it. A null-prototype
		// clone hides the inherited names.
		return needsPrototypeNamesClone(schema)
			? ts`z.preprocess((value) =>
        typeof value === 'object' && value !== null && !Array.isArray(value)
          ? Object.assign(Object.create(null), value)
          : value,
        ${checked}
      )`
			: checked;
	}
);

/**
 * True when the object schema is generated as a bare `z.object()`,
 * `z.strictObject()` or `z.looseObject()`, which `.extend()` and
 * `z.discriminatedUnion()` accept, and not wrapped to check `__proto__` or a
 * key that `Object.prototype` has.
 */
export function rendersZodObject(
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext
): boolean {
	return !needsPrototypeNamesClone(schema) && !checksProtoProperty(schema, context);
}

/** The shape of `z.object({ … })` for the declared properties, braces included. */
export function renderShape(
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	generateSchema: Recursion['generateSchema']
): string {
	const properties = renderProperties(
		schema.properties ?? {},
		schema.required,
		context,
		generateSchema
	);

	return `{${NEWLINE}${properties.join(`,${NEWLINE}`)}${NEWLINE}}`;
}

function renderProperties(
	properties: Record<string, Exclude<ParsedJSONSchema, null>>,
	required: string[] | undefined,
	context: GeneratorContext,
	generateSchema: Recursion['generateSchema']
): string[] {
	return Object.entries(properties).map(([key, value]) => {
		const keyExpression = shapeKey(key);
		let optionalPart = '.optional()';

		if (
			typeof value === 'object' &&
			value !== null &&
			'default' in value &&
			value.default !== undefined
		) {
			optionalPart = '';
		}

		if (required?.includes(key)) {
			optionalPart = '';
		}

		if (containsCircularRef(value, context)) {
			return ts`get ${keyExpression}() {
            return ${generateSchema(value, context)}${optionalPart};
          }`;
		}

		return `${keyExpression}: ${generateSchema(value, context)}${optionalPart}`;
	});
}

function requiredValueFor(
	patterns: [string, ParsedJSONSchemaObject][],
	additionalProperties: ParsedJSONSchemaObject['additionalProperties'],
	context: GeneratorContext,
	generateSchema: Recursion['generateSchema']
): string {
	if (patterns.length > 0) {
		return ts`z.unknown()`;
	}

	if (additionalProperties === false) {
		return ts`z.never()`;
	}

	return isSchemaObject<ParsedJSONSchemaObject>(additionalProperties)
		? generateSchema(additionalProperties, context)
		: ts`z.unknown()`;
}

function renderObjectExpression(
	schema: ParsedJSONSchemaObject,
	allProperties: string,
	patterns: [string, ParsedJSONSchemaObject][],
	additionalProperties: ParsedJSONSchemaObject['additionalProperties'],
	requiredCheck: string,
	context: GeneratorContext,
	generateSchema: Recursion['generateSchema']
): string {
	const recordPattern = singlePatternOf(schema);

	if (recordPattern) {
		return renderPatternRecord(recordPattern, context, generateSchema);
	}

	if (patterns.length > 0) {
		return ts`z.looseObject({
        ${allProperties}
      })${patternRefinement(schema, patterns, context, generateSchema)}${requiredCheck}`;
	}

	const catchAllPart = isSchemaObject<ParsedJSONSchemaObject>(additionalProperties)
		? ts`.catchall(${generateSchema(additionalProperties, context)})`
		: '';

	if (additionalProperties === false) {
		return ts`z.strictObject({
        ${allProperties}
      })${requiredCheck}`;
	}

	if (additionalProperties === true) {
		return ts`z.looseObject({
        ${allProperties}
      })${requiredCheck}`;
	}

	return ts`z.object({
      ${allProperties}
    })${catchAllPart}${requiredCheck}`;
}

/**
 * The only pattern of an object that allows no other keys, or `undefined` when
 * the object has other keys or patterns. Such an object is generated as a
 * `z.record()`, which keeps the value type of the pattern.
 */
export function singlePatternOf(
	schema: ParsedJSONSchemaObject
): [string, ParsedJSONSchemaObject] | undefined {
	const [pattern, ...otherPatterns] = Object.entries(schema.patternProperties ?? {});
	const allowsOnlyPatternKeys =
		schema.additionalProperties === false &&
		Object.keys(schema.properties ?? {}).length === 0 &&
		!schema.required?.length;

	return allowsOnlyPatternKeys && otherPatterns.length === 0 ? pattern : undefined;
}

/**
 * A refinement checks the keys instead of a regex key schema:
 * `z.intersection()` drops the `invalid_key` issue of a record when the other
 * side accepts the key, so an `allOf` would accept keys the pattern forbids.
 */
function renderPatternRecord(
	[pattern, subschema]: [string, ParsedJSONSchemaObject],
	context: GeneratorContext,
	generateSchema: Recursion['generateSchema']
): string {
	return ts`z.record(z.string(), ${generateSchema(subschema, context)}).superRefine((value, ctx) => {
      for (const key of Object.keys(value)) {
        if (!${unicodePattern(pattern, 'patternProperties')}.test(key)) {
          ${UNRECOGNIZED_KEY_ISSUE}
        }
      }
    })`;
}

const UNRECOGNIZED_KEY_ISSUE = ts`ctx.addIssue({
      code: 'custom',
      message: 'Unrecognized key.',
      path: [key],
    });`;

/**
 * Zod's object parser skips an own `__proto__` key: the shape never validates
 * it, a `required` one is never enforced, and the parsed output drops it. This
 * returns a check for the raw input, which still has the property when the
 * value comes from JSON, or an empty string when the schema does not use it.
 *
 * A `__proto__` that the schema names in `properties` or `required` is always
 * checked in full, because the schema asks for it explicitly. Otherwise
 * `patternProperties` and `additionalProperties` apply to the key only with
 * `protoKeys: 'validate'`: every record and catchall would pay for a key that
 * the parsed value never contains.
 */
function protoPropertyCheck(
	schema: ParsedJSONSchemaObject,
	context: GeneratorContext,
	generateSchema: Recursion['generateSchema']
): string {
	if (!checksProtoProperty(schema, context)) {
		return '';
	}

	const { required, valueSchemas, rejectAsAdditional } = protoKeyRules(schema);

	return protoInputCheck({
		required,
		rejectAsAdditional,
		valueExpressions: valueSchemas.map((subschema) => generateSchema(subschema, context)),
	});
}

function checksProtoProperty(schema: ParsedJSONSchemaObject, context: GeneratorContext): boolean {
	const { required, named, valueSchemas, rejectAsAdditional } = protoKeyRules(schema);

	if (!named && !validatesProtoKeys(context)) {
		return false;
	}

	return required || valueSchemas.length > 0 || rejectAsAdditional;
}

interface ProtoKeyRules {
	required: boolean;
	/** Whether `properties` or `required` names the key. */
	named: boolean;
	/**
	 * Every schema that an own `__proto__` value has to satisfy: its declared
	 * property and the matching `patternProperties`, or else
	 * `additionalProperties`.
	 */
	valueSchemas: (ParsedJSONSchema | undefined)[];
	rejectAsAdditional: boolean;
}

/** What the object schema asks of an own `__proto__` key. */
function protoKeyRules(schema: ParsedJSONSchemaObject): ProtoKeyRules {
	const required = schema.required?.includes(PROTO) ?? false;
	const declared = Object.hasOwn(schema.properties ?? {}, PROTO);
	const matchingPatterns = patternSchemasMatchingProto(schema);
	// A declared or matching key is not an additional one.
	const isAdditional = !declared && matchingPatterns.length === 0;

	return {
		required,
		named: required || declared,
		valueSchemas: isAdditional
			? additionalPropertiesSchema(schema)
			: [...declaredProtoSchema(schema), ...matchingPatterns],
		// Without patterns, `z.strictObject` reports the key itself.
		rejectAsAdditional:
			isAdditional && hasPatterns(schema) && schema.additionalProperties === false,
	};
}

function declaredProtoSchema(schema: ParsedJSONSchemaObject): (ParsedJSONSchema | undefined)[] {
	const properties = schema.properties ?? {};

	return Object.hasOwn(properties, PROTO) ? [properties[PROTO]] : [];
}

/** The key is constant, so a pattern that matches it is known at generation time. */
function patternSchemasMatchingProto(schema: ParsedJSONSchemaObject): ParsedJSONSchema[] {
	return Object.entries(schema.patternProperties ?? {})
		.filter(([pattern]) => unicodePattern(pattern, 'patternProperties').test(PROTO))
		.map(([, subschema]) => subschema);
}

function additionalPropertiesSchema(schema: ParsedJSONSchemaObject): ParsedJSONSchemaObject[] {
	const { additionalProperties } = schema;

	return isSchemaObject<ParsedJSONSchemaObject>(additionalProperties) ? [additionalProperties] : [];
}

export function hasPatterns(schema: ParsedJSONSchemaObject): boolean {
	return Object.keys(schema.patternProperties ?? {}).length > 0;
}

/** True when Zod could find a declared key on `Object.prototype`. */
function needsPrototypeNamesClone(schema: ParsedJSONSchemaObject): boolean {
	return [...Object.keys(schema.properties ?? {}), ...(schema.required ?? [])].some(
		(key) => key !== PROTO && Object.hasOwn(Object.prototype, key)
	);
}

/**
 * `patternProperties` can apply several schemas to the same key and only
 * applies to keys that match, so a `catchall` cannot express it. The object is
 * kept open and a refinement validates matching keys; keys that match no
 * pattern fall through to `additionalProperties`.
 */
function patternRefinement(
	schema: ParsedJSONSchemaObject,
	patterns: [string, ParsedJSONSchemaObject][],
	context: GeneratorContext,
	generateSchema: Recursion['generateSchema']
): string {
	const declared = Object.keys(schema.properties ?? {});
	// An empty array literal is typed `never[]`, so `[].includes(key)` would not
	// type-check in the generated code.
	const isKnownKey =
		declared.length > 0 ? `matched || ${JSON.stringify(declared)}.includes(key)` : 'matched';
	const additionalProperties = schema.additionalProperties;
	const additionalCheck = isSchemaObject<ParsedJSONSchemaObject>(additionalProperties)
		? ts`
        const result = ${generateSchema(additionalProperties, context)}.safeParse(entry);

        if (!result.success) {
          for (const issue of result.error.issues) {
            ctx.addIssue({
              code: 'custom',
              message: issue.message,
              path: [key, ...issue.path],
            });
          }
        }`
		: additionalProperties === false
			? UNRECOGNIZED_KEY_ISSUE
			: '';

	const checks = patterns
		.map(
			([pattern, subschema]) => ts`{
          if (${unicodePattern(pattern, 'patternProperties')}.test(key)) {
            matched = true;
            const result = ${generateSchema(subschema, context)}.safeParse(entry);

            if (!result.success) {
              for (const issue of result.error.issues) {
                ctx.addIssue({
                  code: 'custom',
                  message: issue.message,
                  path: [key, ...issue.path],
                });
              }
            }
          }
        }`
		)
		.join('\n');

	return ts`.superRefine((value, ctx) => {
      for (const [key, entry] of Object.entries(value)) {
        let matched = false;

        ${checks}

        if (${isKnownKey}) {
          continue;
        }

        ${additionalCheck}
      }
    })`;
}

function containsCircularRef(
	schema: ParsedJSONSchemaObject | boolean,
	context: GeneratorContext
): boolean {
	if (typeof schema !== 'object' || schema === null) {
		return false;
	}

	if (schema.$ref || context.declarationOf?.(schema)) {
		return schema[Meta].isCircular === true;
	}

	return subschemasOf(schema).some((subschema) => containsCircularRef(subschema, context));
}

function subschemasOf(schema: ParsedJSONSchemaObject): ParsedJSONSchemaObject[] {
	return [
		Object.values(schema.properties ?? {}),
		// The record form reads its pattern schema when the module loads. Other
		// patterns are parsed in a refinement, after every declaration exists.
		singlePatternOf(schema)?.[1],
		schema.additionalProperties,
		schema.items,
		schema.additionalItems,
		schema.allOf,
		schema.anyOf,
		schema.oneOf,
		schema.not,
	]
		.flat()
		.filter(isSchemaObject<ParsedJSONSchemaObject>);
}
