import type { ParsedJSONSchemaObject } from '@utilize/json-schema';

import { createGenerator } from './createGenerator';
import type { ExpressionGenerator } from './createGenerator';
import { discriminatedUnion } from './discriminatedUnion';
import { areMutuallyExclusive } from './exclusiveBranches';

import { isResolvedByCaller, ts } from '../utils';

export type OneOfSchema = ParsedJSONSchemaObject & {
	oneOf: ParsedJSONSchemaObject[];
};

export const oneOfGenerator: ExpressionGenerator = createGenerator<OneOfSchema>(
	(schema): schema is OneOfSchema => Array.isArray(schema.oneOf),
	(schema, context, recursion) => {
		const { generateSchema } = recursion;

		if (schema.oneOf.length === 0) {
			return ts`z.never()`;
		}

		if (schema.oneOf.length === 1) {
			return generateSchema(schema.oneOf[0], context);
		}

		// Branches that a tag tells apart can match only one at a time. The
		// `discriminator` keyword only names the tag: Zod throws when the
		// branches are not objects that it tells apart.
		const discriminated = discriminatedUnion(
			schema.oneOf,
			context,
			recursion,
			discriminatorKeyOf(schema)
		);

		if (discriminated) {
			return discriminated;
		}

		const subschemas = schema.oneOf.map((subschema) => generateSchema(subschema, context));
		const exclusive = areMutuallyExclusive(schema.oneOf, {
			dialect: context.dialect,
			isOpaque: (node) => isResolvedByCaller(context.customSchemaResolver, node),
		});

		if (exclusive) {
			return ts`z.union([${subschemas.join(', ')}])`;
		}

		// `oneOf` matches exactly one branch, while `z.union()` accepts a value
		// that matches several. The helper parses every branch once, on the
		// original input, and returns the winning result.
		context.usesOneOf = true;

		return ts`oneOfSchema([${subschemas.join(', ')}])`;
	}
);

/** The property that a `discriminator` keyword names; an OpenAPI object is not read. */
function discriminatorKeyOf(schema: ParsedJSONSchemaObject): string | undefined {
	const { discriminator } = schema;

	return typeof discriminator === 'string' ? discriminator : undefined;
}
