import { isPlainObject } from './utils';

/**
 * The names in the `required` array of `node` plus every property schema that
 * `isRequired` accepts. Draft-02 and draft-03 mark a property required (or
 * optional) on the property schema instead of on its parent, and each dialect
 * passes its own test.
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
