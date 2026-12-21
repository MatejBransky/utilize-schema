import { withSourceMeta } from '@utilize/json-schema';
import type { JSONSchemaTypeName, ParsedJSONSchemaObject } from '@utilize/json-schema';

import { createGenerator } from './createGenerator';
import type { ExpressionGenerator } from './createGenerator';

import { NEWLINE, ts } from '../utils';

/**
 * `generateSchema` adds the metadata, the default and `.readonly()` to the
 * whole union, so the branch for each type must not repeat them. `format` is
 * not listed: a string branch still needs it for validation, so the branches
 * are generated with `annotateFormat: false` instead.
 */
const withoutUnionAnnotations = {
	$id: undefined,
	title: undefined,
	description: undefined,
	examples: undefined,
	deprecated: undefined,
	default: undefined,
	readOnly: undefined,
};

export type MultipleTypeSchema = ParsedJSONSchemaObject & {
	type: JSONSchemaTypeName[];
};

export const multipleTypeGenerator: ExpressionGenerator = createGenerator<MultipleTypeSchema>(
	(schema): schema is MultipleTypeSchema => Array.isArray(schema.type),
	(schema, context, { generateSchema }) => {
		const subschemas = schema.type.map((type) =>
			generateSchema(
				withSourceMeta(schema, { ...schema, type, ...withoutUnionAnnotations }),
				context,
				{ annotateFormat: false }
			)
		);

		return ts`z.union([
      ${subschemas.join(`,${NEWLINE}`)}
    ])`;
	}
);
