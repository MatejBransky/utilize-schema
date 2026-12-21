import { dialectOf } from '@utilize/json-schema';
import type { ParsedJSONSchemaObject } from '@utilize/json-schema';

import { createGenerator } from './createGenerator';
import type { ExpressionGenerator } from './createGenerator';
import { discriminatedUnion } from './discriminatedUnion';
import { areMutuallyExclusive } from './exclusiveBranches';
import { objectGenerator } from './objectGenerator';
import { composedSchemaParts } from './schemaParts';

import { isResolvedByCaller, ts } from '../utils';

export type OneOfSchema = ParsedJSONSchemaObject & {
	oneOf: ParsedJSONSchemaObject[];
	discriminator?: string;
};

export const oneOfGenerator: ExpressionGenerator = createGenerator<OneOfSchema>(
	(schema): schema is OneOfSchema => Array.isArray(schema.oneOf),
	(schema, context, recursion) => {
		const { generateSchema, selectGenerator } = recursion;
		const generateBranches = () =>
			schema.oneOf.map((subschema) => generateSchema(subschema, context));

		const discriminable = schema.oneOf.every(
			(subschema) =>
				typeof subschema === 'object' &&
				subschema !== null &&
				selectGenerator(subschema, dialectOf(subschema, context.dialect)) === objectGenerator &&
				composedSchemaParts(subschema) === undefined
		);

		if (schema.discriminator && discriminable) {
			return ts`z.discriminatedUnion('${schema.discriminator}', [${generateBranches().join(', ')}])`;
		}

		if (schema.oneOf.length === 0) {
			return ts`z.never()`;
		}

		if (schema.oneOf.length === 1) {
			return generateSchema(schema.oneOf[0], context);
		}

		// Branches that a tag tells apart can match only one at a time.
		const discriminated = discriminatedUnion(schema.oneOf, context, recursion);

		if (discriminated) {
			return discriminated;
		}

		const subschemas = generateBranches();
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
