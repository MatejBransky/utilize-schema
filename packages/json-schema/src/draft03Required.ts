import { resolvePointer } from './identifiers';
import { isJSONSchema } from './model';
import type { JSONSchema } from './model';
import { isPlainObject } from './utils';

/** A `$ref` to the whole document. */
const DOCUMENT_REF = '#';
/** The start of a `$ref` that is a JSON pointer into the same document. */
const DOCUMENT_POINTER_PREFIX = '#/';

/**
 * Turns draft-03's `required: true` on property schemas into the `required`
 * array on the object that the generators read, one document at a time.
 *
 * A property is often a bare `$ref` whose target carries the flag, so the flag
 * is looked up through `$ref`s as well. The normalizer visits nodes in
 * document order and deletes each flag it has read, so a target visited before
 * the object that references it has already lost its flag; the removed flags
 * are remembered so the result does not depend on that order.
 *
 * Only refs into the same document (`#` and `#/...`) are followed. Every other
 * document is normalized in its own pass, before or after this one, and
 * resolving its URI here would duplicate the base-URI handling of the linker.
 * A property that takes its flag from another file can repeat `required: true`
 * next to its `$ref`.
 */
export class Draft03RequiredHoister {
	private readonly removedFlags = new WeakSet<object>();
	private readonly documentRoot: JSONSchema | boolean | undefined;

	constructor(document: unknown) {
		this.documentRoot = isJSONSchema(document) ? document : undefined;
	}

	/** Replaces the property flags of `node` with a `required` array on `node`. */
	hoist(node: Record<string, unknown>): void {
		const required = this.requiredNames(node);

		// A flag on `node` itself matters only to a `$ref` that points here, which
		// `removedFlags` still answers once the keyword is gone.
		this.removeFlag(node);
		this.removePropertyFlags(node);

		if (required.length > 0) {
			node.required = required;
		}
	}

	/** The names draft-03 marks required, from the array form and the property flags. */
	private requiredNames(node: Record<string, unknown>): string[] {
		const required = new Set<string>(
			Array.isArray(node.required)
				? node.required.filter((name): name is string => typeof name === 'string')
				: []
		);

		if (isPlainObject(node.properties)) {
			for (const [name, property] of Object.entries(node.properties)) {
				if (this.isMarkedRequired(property)) {
					required.add(name);
				}
			}
		}

		return [...required];
	}

	/**
	 * Whether the property, or a schema its `$ref` chain leads to, says
	 * `required: true`. A ref chain that loops back stops at the repeated node.
	 */
	private isMarkedRequired(property: unknown): boolean {
		const visited = new Set<object>();
		let current = property;

		while (isPlainObject(current) && !visited.has(current)) {
			if (current.required === true || this.removedFlags.has(current)) {
				return true;
			}

			visited.add(current);
			current = this.localRefTarget(current.$ref);
		}

		return false;
	}

	private localRefTarget(ref: unknown): JSONSchema | boolean | undefined {
		if (typeof ref !== 'string' || this.documentRoot === undefined) {
			return undefined;
		}

		if (ref === DOCUMENT_REF) {
			return this.documentRoot;
		}

		return ref.startsWith(DOCUMENT_POINTER_PREFIX)
			? resolvePointer(this.documentRoot, ref.slice(DOCUMENT_REF.length))
			: undefined;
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
		if (typeof schema.required !== 'boolean') {
			return;
		}

		if (schema.required) {
			this.removedFlags.add(schema);
		}

		delete schema.required;
	}
}
