import { resolvePointer } from './identifiers';
import { isJSONSchema } from './model';
import type { JSONSchema } from './model';
import { isPlainObject } from './utils';

/** A `$ref` to the whole document. */
const DOCUMENT_REF = '#';
/** The start of a `$ref` that is a JSON pointer into the same document. */
const DOCUMENT_POINTER_PREFIX = '#/';

/**
 * The names in the `required` array of `node` plus every property schema that
 * `isRequired` accepts. Draft-01, draft-02 and draft-03 mark a property
 * required (or optional) on the property schema instead of on its parent, and
 * each dialect passes its own test.
 */
export function collectRequiredNames(
	node: Record<string, unknown>,
	isRequired: (property: Record<string, unknown>) => boolean
): string[] {
	const required = new Set<string>(
		Array.isArray(node.required)
			? node.required.filter((name): name is string => typeof name === 'string')
			: []
	);

	if (isPlainObject(node.properties)) {
		for (const [name, property] of Object.entries(node.properties)) {
			if (isPlainObject(property) && isRequired(property)) {
				required.add(name);
			}
		}
	}

	return [...required];
}

/**
 * Resolves a `$ref` into the same document (`#` or `#/...`) against its root.
 * Refs to another document are not followed here: each normalized document
 * resolves its own flags, and following a URI would duplicate base-URI handling.
 */
export function resolveLocalRef(
	ref: unknown,
	documentRoot: JSONSchema | boolean | undefined
): JSONSchema | boolean | undefined {
	if (typeof ref !== 'string' || documentRoot === undefined) {
		return undefined;
	}

	if (ref === DOCUMENT_REF) {
		return documentRoot;
	}

	return ref.startsWith(DOCUMENT_POINTER_PREFIX)
		? resolvePointer(documentRoot, ref.slice(DOCUMENT_REF.length))
		: undefined;
}

/** The root document schema needed to resolve local `$ref`s while normalizing. */
export function localDocumentRoot(document: unknown): JSONSchema | boolean | undefined {
	return isJSONSchema(document) ? document : undefined;
}

export interface LegacyRequiredFlagConfig {
	/** Property keyword that carries the flag. */
	readonly keyword: 'required' | 'optional';
	/** Whether the flag being true means the property is required. */
	readonly requiredWhenFlag: boolean;
	/** Whether a property without a flag is required. */
	readonly defaultRequired: boolean;
}

/**
 * Turns a legacy property flag into the `required` array on the object that
 * the generators read, one document at a time.
 *
 * A property is often a bare `$ref` whose target carries the flag, so the flag
 * is looked up through `$ref`s as well. The normalizer visits nodes in document
 * order and deletes each flag it has read, so a target visited before the
 * object that references it has already lost its flag; the removed flags are
 * remembered so the result does not depend on that order.
 *
 * Only refs into the same document (`#` and `#/...`) are followed. Every other
 * document is normalized in its own pass, before or after this one, and
 * resolving its URI here would duplicate the base-URI handling of the linker.
 * A property that takes its flag from another file can repeat the flag next
 * to its `$ref`.
 */
export class LegacyRequiredHoister {
	private readonly removedFlags = new WeakSet<object>();
	private readonly documentRoot: JSONSchema | boolean | undefined;

	constructor(
		document: unknown,
		private readonly config: LegacyRequiredFlagConfig
	) {
		this.documentRoot = localDocumentRoot(document);
	}

	/** Replaces the property flags of `node` with a `required` array on `node`. */
	hoist(node: Record<string, unknown>): void {
		const required = collectRequiredNames(node, (property) => this.isRequired(property));

		// A flag on `node` itself matters only to a `$ref` that points here, which
		// `removedFlags` still answers once the keyword is gone.
		this.removeFlag(node);
		this.removePropertyFlags(node);

		if (required.length > 0) {
			node.required = required;
		}
	}

	private isRequired(property: unknown): boolean {
		const visited = new Set<object>();
		let current = property;

		while (isPlainObject(current) && !visited.has(current)) {
			const flag = current[this.config.keyword];

			if (flag === true) {
				return this.config.requiredWhenFlag;
			}

			if (flag === false && this.config.keyword === 'optional') {
				return true;
			}

			if (this.removedFlags.has(current)) {
				return this.config.requiredWhenFlag;
			}

			visited.add(current);
			current = resolveLocalRef(current.$ref, this.documentRoot);
		}

		return this.config.defaultRequired;
	}

	private removePropertyFlags(node: Record<string, unknown>): void {
		if (!isPlainObject(node.properties)) {
			return;
		}

		for (const property of Object.values(node.properties)) {
			if (isPlainObject(property)) {
				this.removeFlag(property);
			}
		}
	}

	private removeFlag(schema: Record<string, unknown>): void {
		const value = schema[this.config.keyword];

		if (typeof value !== 'boolean') {
			return;
		}

		if (value) {
			this.removedFlags.add(schema);
		}

		delete schema[this.config.keyword];
	}
}
