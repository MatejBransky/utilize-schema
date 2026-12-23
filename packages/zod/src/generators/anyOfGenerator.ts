import type { ParsedJSONSchemaObject } from '@utilize/json-schema';

import { createGenerator } from './createGenerator';
import type { ExpressionGenerator } from './createGenerator';
import { discriminatedUnion } from './discriminatedUnion';

import { ts } from '../utils';

export type AnyOfSchema = ParsedJSONSchemaObject & {
	anyOf: ParsedJSONSchemaObject[];
};

export const anyOfGenerator: ExpressionGenerator = createGenerator<AnyOfSchema>(
	(schema): schema is AnyOfSchema => Array.isArray(schema.anyOf),
	(schema, context, recursion) => {
		const discriminated = discriminatedUnion(schema.anyOf, context, recursion);

		if (discriminated) {
			return discriminated;
		}

		const subschemas = schema.anyOf.map((subschema) =>
			recursion.generateSchema(subschema, context)
		);

		return ts`z.union([${subschemas.join(', ')}])`;
	}
);
