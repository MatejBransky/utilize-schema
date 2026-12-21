import { isPlainObject } from '@utilize/json-schema';
import type { ParsedJSONSchemaObject } from '@utilize/json-schema';

import { createGenerator } from './createGenerator';
import type { ExpressionGenerator } from './createGenerator';
import { hasPatterns } from './objectGenerator';
import { protoInputCheck, validatesProtoKeys } from './protoProperty';

import { ts } from '../utils';

export type RecordSchema = ParsedJSONSchemaObject & {
	additionalProperties: ParsedJSONSchemaObject;
};

export const recordGenerator: ExpressionGenerator = createGenerator<RecordSchema>(
	// A key that matches a pattern is validated by the pattern instead of
	// `additionalProperties`, which `z.record` cannot express.
	(schema): schema is RecordSchema =>
		!schema.properties &&
		!schema.required?.length &&
		!hasPatterns(schema) &&
		isPlainObject(schema.additionalProperties),
	(schema, context, { generateSchema }) => {
		const additionalProperties = generateSchema(schema.additionalProperties, context);

		// `z.record` skips an own `__proto__` key, so `protoKeys: 'validate'`
		// checks it on the raw input. A value schema that accepts everything has
		// nothing to check.
		if (
			!validatesProtoKeys(context) ||
			additionalProperties === 'z.unknown()' ||
			additionalProperties === 'z.any()'
		) {
			return ts`z.record(z.string(), ${additionalProperties})`;
		}

		return ts`z.any().superRefine((value, ctx) => {
        ${protoInputCheck({ required: false, valueExpressions: [additionalProperties] })}
      }).pipe(z.record(z.string(), ${additionalProperties}))`;
	}
);
