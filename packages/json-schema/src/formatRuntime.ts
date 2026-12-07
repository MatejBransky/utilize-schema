import { formatConstantBase } from './formatName';
import { exactEnd } from './formatSources';
import { formats } from './formats';
import type { DialectId } from './dialect';

import { allocateName } from './resolveName';

export { formatConstantBase };

/**
 * Target-neutral format metadata the generators share: names for the validators
 * a file imports, and the set of formats whose validators live in
 * `@utilize/json-schema/formats`.
 */

/** Module generated code imports the structural format validators from. */
export const formatRuntimeModule = '@utilize/json-schema/formats';

/** Legacy pattern metadata, retained for callers that already use it. */
const patterns = new Map<string, string>([
	['json-pointer', String.raw`^(?:\/(?:[^~]|~[01])*)?${exactEnd}`],
	['relative-json-pointer', String.raw`^(?:0|[1-9][0-9]*)(?:#|\/(?:[^~]|~[01])*)?${exactEnd}`],
	[
		'uuid',
		String.raw`^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}${exactEnd}`,
	],
]);

/** Legacy pattern metadata, retained for callers that already use it. */
export function formatPattern(format: string): string | undefined {
	return patterns.get(format);
}

/**
 * Whether the format needs a validator from `@utilize/json-schema/formats`.
 * Formats it returns `false` for are either a single pattern or unknown.
 */
export function hasFormatValidator(format: string): boolean {
	return Object.hasOwn(formats, format);
}

/**
 * The validator name for a `format`. Draft-03 spelled several formats
 * differently, and the older drafts accept the wider hostname rules the later
 * ones tightened.
 */
export function validationFormatName(format: string, dialect: DialectId): string {
	if (dialect === 'draft-03') {
		if (format === 'ip-address') {
			return 'ipv4';
		}

		if (format === 'host-name') {
			return 'hostname-legacy';
		}

		if (format === 'time') {
			return 'time-legacy';
		}
	}

	if (
		format === 'hostname' &&
		(dialect === 'draft-03' || dialect === 'draft-04' || dialect === 'draft-06')
	) {
		return 'hostname-legacy';
	}

	return format;
}

/** Allocates one reusable import name per format within a generated module. */
export function formatNameFor(
	format: string,
	formatNames: Map<string, string>,
	usedNames: Set<string>
): string {
	const existing = formatNames.get(format);

	if (existing !== undefined) {
		return existing;
	}

	const name = allocateName(formatConstantBase(format), usedNames);

	formatNames.set(format, name);
	return name;
}
