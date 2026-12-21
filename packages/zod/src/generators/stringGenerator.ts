import type { ParsedJSONSchemaObject } from '@utilize/json-schema';
import { hasFormatValidator } from '@utilize/json-schema';

import { createGenerator } from './createGenerator';
import type { GeneratorContext } from './types';

import { unicodePattern } from '../regex';
import { ts } from '../utils';

export const stringGenerator = createGenerator(
	(schema): schema is ParsedJSONSchemaObject => {
		if ('enum' in schema) {
			return false;
		}

		if (schema.type === 'string') {
			return true;
		}

		if (!schema.type && typeof schema.default === 'string') {
			return true;
		}

		return false;
	},
	(schema, context) => {
		const format = schema.format ? resolveFormat(schema.format, context) : undefined;
		let expression: string;

		if (format) {
			expression = format;
		} else {
			expression = ts`z.string()`;
		}

		expression = applyStringConstraints({ expression, schema });

		return expression;
	}
);

/**
 * Picks the expression for a format. An explicit `formatMap` entry always wins;
 * otherwise `assert` uses the built-in mapping and `annotate` leaves the
 * expression as `z.string()` so `format` stays metadata.
 */
function resolveFormat(format: string, context: GeneratorContext) {
	const mapped = ownValue(context.formatMap, format);

	if (mapped) {
		return mapped;
	}

	return (context.formatMode ?? 'assert') === 'assert'
		? formatExpression(format, context)
		: undefined;
}

/**
 * Whether the generator knows the format: every JSON Schema format, the Zod
 * string formats `assert` validates, and the formats `formatMap` maps. These
 * are the formats `assert` can turn into validation.
 */
export function isKnownFormat(format: string, context: GeneratorContext): boolean {
	return hasFormatValidator(format) || ownValue(context.formatMap, format) !== undefined;
}

function formatExpression(format: string, context: GeneratorContext) {
	const validationFormat =
		format === 'hostname' &&
		(context.dialect.id === 'draft-04' || context.dialect.id === 'draft-06')
			? 'hostname-legacy'
			: format;
	const method = ownValue(formatToZodMethod, validationFormat);

	if (method) {
		return ts`z${method}`;
	}

	if (hasFormatValidator(validationFormat)) {
		return `z.string().refine(${context.formatOf(validationFormat)}, { message: ${JSON.stringify(`Invalid ${format}`)} })`;
	}

	return undefined;
}

/**
 * Reads a format mapping without falling back to `Object.prototype`, so formats
 * named like `constructor` or `toString` count as unknown.
 */
function ownValue(map: Record<string, string> | undefined, key: string) {
	return map && Object.hasOwn(map, key) ? map[key] : undefined;
}

interface StringConstraints {
	expression: string;
	schema: {
		minLength?: number;
		maxLength?: number;
		pattern?: string;
	};
}

function applyStringConstraints({ expression, schema }: StringConstraints) {
	if (schema.minLength !== undefined) {
		expression += `.min(${schema.minLength})`;
	}

	if (schema.maxLength !== undefined) {
		expression += `.max(${schema.maxLength})`;
	}

	if (schema.pattern) {
		expression += `.regex(${unicodePattern(schema.pattern, 'pattern')})`;
	}

	return expression;
}

const formatToZodMethod = {
	url: '.url()',
	emoji: '.emoji()',
	base64: '.base64()',
	base64url: '.base64url()',
	nanoid: '.nanoid()',
	cuid: '.cuid()',
	cuid2: '.cuid2()',
	ulid: '.ulid()',
	ipv4: '.ipv4()',
	ipv6: '.ipv6()',
	cidrv4: '.cidrv4()',
	cidrv6: '.cidrv6()',
	date: '.iso.date()',
} satisfies Record<string, string>;
