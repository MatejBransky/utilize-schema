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
 * Validators that only a dialect's own spelling reaches, such as the draft-03
 * `time`. Their names are internal: a schema that writes one itself uses a
 * format no dialect defines, so it stays unvalidated like any unknown format.
 */
const internalFormatNames: ReadonlySet<string> = new Set([
	'hostname-legacy',
	'time-legacy',
	'color-legacy',
]);

/**
 * Formats draft-01 to draft-03 define that later drafts renamed, dropped or
 * redefined; draft-01 and draft-02 define the same set. `color` and `time` only
 * carry these rules before draft-04: from draft-04 on `color` is unknown and
 * `time` is the RFC 3339 time with an offset.
 */
const draft02FormatNames: ReadonlyMap<string, string> = new Map([
	['ip-address', 'ipv4'],
	['time', 'time-legacy'],
	['color', 'color-legacy'],
]);

/** Draft-03 also added `host-name`, which draft-04 renamed `hostname`. */
const draft03FormatNames: ReadonlyMap<string, string> = new Map([
	...draft02FormatNames,
	['host-name', 'hostname-legacy'],
]);

const legacyFormatNames: Partial<Record<DialectId, ReadonlyMap<string, string>>> = {
	'draft-01': draft02FormatNames,
	'draft-02': draft02FormatNames,
	'draft-03': draft03FormatNames,
};

/** Dialects that accept the wider hostname rules the later ones tightened. */
const legacyHostnameDialects: ReadonlySet<DialectId> = new Set([
	'draft-03',
	'draft-04',
	'draft-06',
]);

/**
 * The validator name for a `format`, or `undefined` when the name is one of
 * the internal validator names, which no schema can ask for directly.
 */
export function validationFormatName(format: string, dialect: DialectId): string | undefined {
	if (internalFormatNames.has(format)) {
		return undefined;
	}

	const legacyName = legacyFormatNames[dialect]?.get(format);

	if (legacyName !== undefined) {
		return legacyName;
	}

	if (format === 'hostname' && legacyHostnameDialects.has(dialect)) {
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
