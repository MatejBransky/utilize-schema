import {
	DialectError,
	dialects,
	dropsForeignKeywords,
	keywordIssues,
	resolveDialect,
} from './dialect';
import type {
	Dialect,
	DialectId,
	DialectIssue,
	DialectOptions,
	DialectSource,
	KeywordPolicy,
	ResolvedDialect,
} from './dialect';
import { Draft03RequiredHoister } from './draft03Required';
import { SCHEMA_ARRAY_KEYWORDS, SCHEMA_MAP_KEYWORDS, SINGLE_SCHEMA_KEYWORDS } from './keywords';
import { LegacyOptionalHoister } from './legacyOptional';
import type { Path } from './model';
import { isPlainObject } from './utils';

export class UnsupportedSchemaFeatureError extends Error {
	constructor(keyword: string) {
		super(
			`"${keyword}" is not supported. The parser understands draft-04, draft-06, draft-07, 2019-09 and 2020-12 schemas, but this keyword has no generator yet.`
		);
		this.name = 'UnsupportedSchemaFeatureError';
	}
}

/** The dialect of every object node in a prepared schema. */
export type DialectMap = WeakMap<object, ResolvedDialect>;

export interface PrepareSchemaOptions extends DialectOptions {
	/** Included in diagnostics; file name or relative path. */
	filePath?: string;
	/**
	 * Dialect of the document that references this one. A schema without
	 * `$schema` inherits it instead of using `fallbackDialect`.
	 */
	inheritedDialect?: DialectId;
}

/** Keywords whose value may be a boolean even in draft-04. */
const BOOLEAN_FORM_KEYWORDS = new Set(['additionalProperties', 'additionalItems']);

/**
 * Resolves the dialect of every schema resource, reports keywords that do not
 * belong to it, and rewrites the keywords whose newer shape the generators
 * expect. Returns the dialect assigned to each node so `link` can copy it into
 * `Meta`.
 */
export function prepareSchema(schema: unknown, options: PrepareSchemaOptions = {}): DialectMap {
	return new SchemaNormalizer(schema, options).normalize();
}

class SchemaNormalizer {
	private readonly map: DialectMap = new WeakMap();
	private readonly originalNodes = new WeakSet<object>();
	private readonly seen = new Set<unknown>();
	private readonly policy: KeywordPolicy;
	private readonly draft03Required: Draft03RequiredHoister;
	private readonly legacyOptional: LegacyOptionalHoister;

	constructor(
		private readonly schema: unknown,
		private readonly options: PrepareSchemaOptions
	) {
		this.policy = options.keywordPolicy ?? 'warn';
		this.draft03Required = new Draft03RequiredHoister(schema);
		this.legacyOptional = new LegacyOptionalHoister(schema);
	}

	normalize(): DialectMap {
		const root = resolveDocumentDialect(this.schema, this.options);

		this.markOriginalNodes(this.schema);
		this.visit(this.schema, root, [], true);

		return this.map;
	}

	private markOriginalNodes(root: unknown): void {
		const pending = [root];

		while (pending.length > 0) {
			const value = pending.pop();

			if (typeof value !== 'object' || value === null || this.originalNodes.has(value)) {
				continue;
			}

			this.originalNodes.add(value);

			if (Array.isArray(value)) {
				for (const item of value as unknown[]) {
					pending.push(item);
				}
			} else if (isPlainObject(value)) {
				for (const item of Object.values(value)) {
					pending.push(item);
				}
			}
		}
	}

	private visit(
		node: unknown,
		inherited: ResolvedDialect,
		path: Path,
		isDocumentRoot: boolean
	): void {
		if (typeof node === 'boolean') {
			this.visitBoolean(inherited, path);
			return;
		}

		if (typeof node !== 'object' || node === null || this.seen.has(node)) {
			return;
		}

		this.seen.add(node);

		if (Array.isArray(node)) {
			this.visitArray(node, inherited, path);
			return;
		}

		if (isPlainObject(node)) {
			this.visitObject(node, inherited, path, isDocumentRoot);
		}
	}

	private visitBoolean(inherited: ResolvedDialect, path: Path): void {
		if (
			inherited.dialect.id === 'draft-01' ||
			inherited.dialect.id === 'draft-02' ||
			inherited.dialect.id === 'draft-03' ||
			inherited.dialect.id === 'draft-04'
		) {
			this.report(
				{
					kind: 'invalid-keyword',
					message: `${inherited.dialect.id} does not allow boolean schemas.`,
					path,
				},
				inherited
			);
		}
	}

	private visitArray(node: unknown[], inherited: ResolvedDialect, path: Path): void {
		this.map.set(node, inherited);
		node.forEach((item, index) => this.visit(item, inherited, [...path, index], false));
	}

	private visitObject(
		node: Record<string, unknown>,
		inherited: ResolvedDialect,
		path: Path,
		isDocumentRoot: boolean
	): void {
		const resolved = this.resolveNodeDialect(node, inherited, isDocumentRoot);

		this.map.set(node, resolved);
		if (this.originalNodes.has(node)) {
			this.reportNodeIssues(node, resolved, path);
		}
		if (resolved.dialect.id === 'draft-03') {
			this.draft03Required.hoist(node);
		} else if (resolved.dialect.id === 'draft-02' || resolved.dialect.id === 'draft-01') {
			this.legacyOptional.hoist(node);
		}

		normalizeNode(node, resolved.dialect, resolved.source);
		this.visitChildren(node, resolved, path);
	}

	private resolveNodeDialect(
		node: Record<string, unknown>,
		inherited: ResolvedDialect,
		isDocumentRoot: boolean
	): ResolvedDialect {
		if (isDocumentRoot || !isResourceRoot(node, inherited.dialect)) {
			return inherited;
		}

		// A bundled file keeps its `$schema` after being embedded under `$defs`,
		// so a declared `$schema` starts a dialect scope even without `$id`.
		const next = resolveDialect(node, {
			...this.options,
			fallbackDialect: inherited.dialect.id,
		});

		return next.source === 'fallback' ? { ...next, source: 'inherited' } : next;
	}

	private reportNodeIssues(
		node: Record<string, unknown>,
		resolved: ResolvedDialect,
		path: Path
	): void {
		for (const issue of keywordIssues(node, resolved.dialect)) {
			// Without a declared dialect `unevaluated*` is mapped best effort
			// (see `normalizeNode`), so it is not reported or dropped.
			const bestEffortUnevaluated =
				resolved.source === 'fallback' &&
				(issue.keyword === 'unevaluatedProperties' || issue.keyword === 'unevaluatedItems');

			if (bestEffortUnevaluated) {
				continue;
			}

			this.report({ ...issue, path }, resolved);

			if (
				issue.kind === 'unknown-keyword' &&
				issue.keyword !== undefined &&
				resolved.source !== 'fallback' &&
				dropsForeignKeywords(resolved.dialect)
			) {
				delete node[issue.keyword];
			}
		}
	}

	private visitChildren(
		node: Record<string, unknown>,
		resolved: ResolvedDialect,
		path: Path
	): void {
		for (const [key, value] of Object.entries(node)) {
			if (key !== '$schema') {
				this.visitKeyword(key, value, resolved, path);
			}
		}
	}

	private visitKeyword(key: string, value: unknown, resolved: ResolvedDialect, path: Path): void {
		if (key === 'items') {
			this.visitItems(value, resolved, [...path, key]);
			return;
		}

		if (SCHEMA_MAP_KEYWORDS.has(key) && isPlainObject(value)) {
			this.visitMapKeyword(key, value, resolved, path);
			return;
		}

		if (SINGLE_SCHEMA_KEYWORDS.has(key)) {
			this.visitSingleKeyword(key, value, resolved, path);
			return;
		}

		if (SCHEMA_ARRAY_KEYWORDS.has(key) && Array.isArray(value)) {
			this.visitArrayKeyword(key, value, resolved, path);
			return;
		}

		if (key === 'dependencies' && isPlainObject(value)) {
			this.visitDependencies(value, resolved, path);
		}
	}

	private visitItems(value: unknown, resolved: ResolvedDialect, path: Path): void {
		if (Array.isArray(value)) {
			value.forEach((item, index) => this.visit(item, resolved, [...path, index], false));
		} else {
			this.visit(value, resolved, path, false);
		}
	}

	private visitMapKeyword(
		key: string,
		value: Record<string, unknown>,
		resolved: ResolvedDialect,
		path: Path
	): void {
		for (const [name, subschema] of Object.entries(value)) {
			this.visit(subschema, resolved, [...path, key, name], false);
		}
	}

	private visitSingleKeyword(
		key: string,
		value: unknown,
		resolved: ResolvedDialect,
		path: Path
	): void {
		// Every dialect accepts a boolean here, draft-04 included.
		if (typeof value !== 'boolean' || !BOOLEAN_FORM_KEYWORDS.has(key)) {
			this.visit(value, resolved, [...path, key], false);
		}
	}

	private visitArrayKeyword(
		key: string,
		value: unknown[],
		resolved: ResolvedDialect,
		path: Path
	): void {
		value.forEach((item, index) => this.visit(item, resolved, [...path, key, index], false));
	}

	private visitDependencies(
		value: Record<string, unknown>,
		resolved: ResolvedDialect,
		path: Path
	): void {
		for (const [name, dependency] of Object.entries(value)) {
			if (!Array.isArray(dependency)) {
				this.visit(dependency, resolved, [...path, 'dependencies', name], false);
			}
		}
	}

	private report(
		issue: Omit<DialectIssue, 'dialect' | 'dialectSource' | 'filePath'>,
		resolved: ResolvedDialect
	): void {
		const full: DialectIssue = {
			...issue,
			dialect: resolved.dialect.id,
			dialectSource: resolved.source,
			filePath: this.options.filePath,
		};

		// `$ref` siblings are valid; the specification only says they are
		// ignored, so they are reported when warnings are requested.
		if (issue.kind === 'ignored-ref-siblings') {
			if (this.policy === 'warn') {
				this.emit(full);
			}

			return;
		}

		if (this.policy === 'error') {
			throw new DialectError(full);
		}

		if (this.policy === 'warn') {
			this.emit(full);
		}
	}

	// The library never writes to the console; callers decide how to show
	// issues (the CLIs print them, `parse` also returns them).
	private emit(issue: DialectIssue): void {
		this.options.onDialectIssue?.(issue);
	}
}

/**
 * Normalizes a schema for a single dialect. Newer parsers use `prepareSchema`,
 * which resolves the dialect per resource and reports issues.
 */
export function normalizeSchema(schema: unknown, dialect: DialectId | Dialect = 'draft-07'): void {
	prepareSchema(schema, {
		dialect: typeof dialect === 'string' ? dialect : dialect.id,
		keywordPolicy: 'ignore',
	});
}

/**
 * Resolves the dialect of a document root, honoring a declared `$schema` and
 * the dialect inherited from the referencing document. Shared with `parse` so
 * optional validation checks the same dialect the normalizer will use.
 */
export function resolveDocumentDialect(
	schema: unknown,
	options: PrepareSchemaOptions
): ResolvedDialect {
	const resolved = resolveDialect(schema, options);

	if (resolved.source === 'fallback' && options.inheritedDialect) {
		return { dialect: dialects[options.inheritedDialect], source: 'inherited' };
	}

	return resolved;
}

function isResourceRoot(node: Record<string, unknown>, dialect: Dialect): boolean {
	const id = dialect.id === 'draft-04' ? node.id : node.$id;

	return (
		(typeof id === 'string' && id.length > 0 && !id.startsWith('#')) ||
		typeof node.$schema === 'string'
	);
}

function normalizeNode(
	node: Record<string, unknown>,
	dialect: Dialect,
	source: DialectSource
): void {
	if (dialect.id === 'draft-01') {
		normalizeDraft01Keywords(node);
	}

	if (dialect.id === 'draft-02') {
		normalizeDraft02Keywords(node);
	}

	if (dialect.id === 'draft-03') {
		normalizeDraft03Keywords(node);
	}

	if (dialect.id === 'draft-04') {
		normalizeDraft04ExclusiveBounds(node);
	}

	normalizeUnevaluatedKeywords(node, dialect, source);

	if (dialect.unevaluated) {
		rejectUnsupportedReferences(node);
		normalizeDependentKeywords(node);
	}
}

function normalizeUnevaluatedKeywords(
	node: Record<string, unknown>,
	dialect: Dialect,
	source: DialectSource
): void {
	// These keywords have a single meaning and schemas often omit `$schema`, so
	// map them best effort for 2019-09+, and also for a schema without a declared
	// dialect. In a declared older dialect they are foreign and must be ignored.
	//
	// `additionalProperties` / `additionalItems` cover the common case, where the
	// schema does not rely on properties evaluated by applicators.
	//
	// The original keywords are kept so `$ref`s such as
	// `#/unevaluatedProperties` still resolve after normalization; generators
	// ignore them once the mapped keyword is present.
	if (!dialect.unevaluated && source !== 'fallback') {
		return;
	}

	if (node.unevaluatedProperties !== undefined && node.additionalProperties === undefined) {
		node.additionalProperties = node.unevaluatedProperties;
		markAdditionalPropertiesFromUnevaluated(node);
	}

	if (node.unevaluatedItems === undefined) {
		return;
	}

	if (node.items === undefined) {
		node.items = node.unevaluatedItems;
	} else if (Array.isArray(node.items) && node.additionalItems === undefined) {
		node.additionalItems = node.unevaluatedItems;
	}
}

/**
 * `link` copies this mark into `Meta`. A symbol keeps it out of the schema's
 * keys, and the linker reads it from the same object before generators copy it.
 */
export const AdditionalPropertiesFromUnevaluated = Symbol('additionalPropertiesFromUnevaluated');

function markAdditionalPropertiesFromUnevaluated(node: Record<string, unknown>): void {
	Object.defineProperty(node, AdditionalPropertiesFromUnevaluated, {
		enumerable: false,
		value: true,
	});
}

function rejectUnsupportedReferences(node: Record<string, unknown>): void {
	// These keywords are valid in the dialect, but no generator supports them
	// yet. `keywordPolicy` only covers keywords from other dialects, so this
	// always fails instead of producing code that is looser than the schema.
	for (const keyword of ['$recursiveRef', '$dynamicRef']) {
		if (node[keyword] !== undefined) {
			throw new UnsupportedSchemaFeatureError(keyword);
		}
	}
}

function normalizeDependentKeywords(node: Record<string, unknown>): void {
	// In 2019-09 and newer `dependencies` was replaced by `dependentRequired`
	// and `dependentSchemas`. A leftover `dependencies` keyword was reported
	// above and must not be applied to generated code.
	delete node.dependencies;

	const dependencies: Record<string, unknown> = {};

	for (const [key, value] of Object.entries(
		isPlainObject(node.dependentRequired) ? node.dependentRequired : {}
	)) {
		mergeDependency(dependencies, key, value);
	}
	for (const [key, value] of Object.entries(
		isPlainObject(node.dependentSchemas) ? node.dependentSchemas : {}
	)) {
		mergeDependency(dependencies, key, value);
	}
	if (Object.keys(dependencies).length > 0) {
		node.dependencies = dependencies;
	}
}

/** Reads a keyword that may hold one value or an array of them. */
function toUnknownArray(value: unknown): unknown[] {
	if (value === undefined) {
		return [];
	}

	return Array.isArray(value) ? value.map((entry: unknown) => entry) : [value];
}

/**
 * Draft-01 keywords. Properties are required unless `optional` is true,
 * `requires` is a property dependency, and `minimumCanEqual` /
 * `maximumCanEqual` decide whether a bound is exclusive.
 */
function normalizeDraft01Keywords(node: Record<string, unknown>): void {
	normalizeLegacyExtends(node);
	normalizeLegacyDisallow(node);
	normalizeLegacyTypeUnion(node);
	normalizeLegacyPropertyKeywords(node);
	normalizeLegacyCanEqualBounds(node);

	delete node.optional;
	delete node.requires;

	// `maxDecimal` limits how many decimal places a number may have. No
	// generator can express that yet, and ignoring it would validate looser
	// than the schema, so fail instead.
	if (node.maxDecimal !== undefined) {
		throw new UnsupportedSchemaFeatureError('maxDecimal');
	}
}

/** Draft-02 keywords: `optional`, `requires` and `divisibleBy`. */
function normalizeDraft02Keywords(node: Record<string, unknown>): void {
	normalizeLegacyExtends(node);
	normalizeLegacyDisallow(node);
	normalizeLegacyTypeUnion(node);
	normalizeLegacyPropertyKeywords(node);
	normalizeLegacyCanEqualBounds(node);
	normalizeLegacyDivisibleBy(node);

	delete node.optional;
	delete node.requires;
}

/** Draft-01/02 property dependencies spell `requires` in the schema. */
function normalizeLegacyPropertyKeywords(node: Record<string, unknown>): void {
	if (!isPlainObject(node.properties)) {
		return;
	}

	const dependencies = legacyPropertyDependencies(node.properties);

	if (dependencies !== undefined) {
		const existing = isPlainObject(node.dependencies) ? node.dependencies : {};

		node.dependencies = { ...existing, ...dependencies };
	}
}

/** The property dependencies draft-02 spells as `requires`. */
function legacyPropertyDependencies(
	properties: Record<string, unknown>
): Record<string, unknown> | undefined {
	const dependencies: Record<string, unknown> = {};
	let found = false;

	for (const [name, property] of Object.entries(properties)) {
		if (!isPlainObject(property)) {
			continue;
		}

		const requires = property.requires;

		if (typeof requires === 'string') {
			dependencies[name] = [requires];
			found = true;
		} else if (isPlainObject(requires)) {
			dependencies[name] = requires;
			found = true;
		}

		delete property.requires;
	}

	return found ? dependencies : undefined;
}

/** `minimumCanEqual: false` and `maximumCanEqual: false` make the bound exclusive. */
function normalizeLegacyCanEqualBounds(node: Record<string, unknown>): void {
	for (const [flag, bound, exclusive] of [
		['minimumCanEqual', 'minimum', 'exclusiveMinimum'],
		['maximumCanEqual', 'maximum', 'exclusiveMaximum'],
	] as const) {
		if (node[flag] === false && typeof node[bound] === 'number') {
			node[exclusive] = node[bound];
		}

		delete node[flag];
	}
}

/**
 * Draft-03 keywords whose newer shape the generators expect.
 * Draft-03 spells several constraints differently: `divisibleBy` became
 * `multipleOf`, `extends` became `allOf` and `disallow` became `not`. The
 * boolean `required` is hoisted by `Draft03RequiredHoister`, which needs the
 * whole document to follow `$ref`s.
 */
function normalizeDraft03Keywords(node: Record<string, unknown>): void {
	normalizeLegacyDivisibleBy(node);
	normalizeLegacyExtends(node);
	normalizeLegacyDisallow(node);
	normalizeLegacyTypeUnion(node);
	normalizeDraft03Dependencies(node);
	// Draft-03 has the boolean `exclusiveMinimum` / `exclusiveMaximum` form.
	normalizeDraft04ExclusiveBounds(node);
}

function normalizeLegacyDivisibleBy(node: Record<string, unknown>): void {
	// `divisibleBy` was renamed `multipleOf` in draft-04.
	if (typeof node.divisibleBy === 'number' && node.multipleOf === undefined) {
		node.multipleOf = node.divisibleBy;
	}

	delete node.divisibleBy;
}

function normalizeLegacyExtends(node: Record<string, unknown>): void {
	const value: unknown = node.extends;

	if (value === undefined) {
		return;
	}

	const allOf: unknown = node.allOf;

	node.allOf = [...toUnknownArray(allOf), ...toUnknownArray(value)];
	delete node.extends;
}

function normalizeLegacyDisallow(node: Record<string, unknown>): void {
	if (node.disallow === undefined) {
		return;
	}

	const disallowed = toUnknownArray(node.disallow);
	const branches = disallowed.map((entry) => (isPlainObject(entry) ? entry : { type: entry }));
	const excluded: unknown = branches.length === 1 ? branches[0] : { anyOf: branches };

	node.not = node.not === undefined ? excluded : { allOf: [node.not, excluded] };
	delete node.disallow;
}

function normalizeDraft03Dependencies(node: Record<string, unknown>): void {
	if (!isPlainObject(node.dependencies)) {
		return;
	}

	for (const [name, dependency] of Object.entries(node.dependencies)) {
		// Draft-03 allows a single property name where draft-04 requires an array.
		if (typeof dependency === 'string') {
			node.dependencies[name] = [dependency];
		}
	}
}

function normalizeLegacyTypeUnion(node: Record<string, unknown>): void {
	const { type } = node;

	if (!Array.isArray(type) && !isPlainObject(type)) {
		return;
	}

	if (Array.isArray(type) && !type.some(isPlainObject)) {
		return;
	}

	// Draft-03 allows schemas next to type names in `type`; every entry is an
	// alternative the instance may match.
	const branches = toUnknownArray(type).map((entry) =>
		isPlainObject(entry) ? entry : { type: entry }
	);
	const anyOf: unknown = node.anyOf;

	node.anyOf = [...toUnknownArray(anyOf), ...branches];
	delete node.type;
}

function normalizeDraft04ExclusiveBounds(node: Record<string, unknown>) {
	for (const [exclusiveKey, boundKey] of [
		['exclusiveMinimum', 'minimum'],
		['exclusiveMaximum', 'maximum'],
	] as const) {
		const exclusive = node[exclusiveKey];
		const bound = node[boundKey];

		if (exclusive === true && typeof bound === 'number') {
			node[exclusiveKey] = bound;
		} else if (exclusive === false || exclusive === true) {
			delete node[exclusiveKey];
		}
	}
}

function mergeDependency(dependencies: Record<string, unknown>, key: string, next: unknown): void {
	const current = dependencies[key];

	if (current === undefined) {
		dependencies[key] = next;
		return;
	}

	if (Array.isArray(current) && Array.isArray(next)) {
		const merged = new Set<unknown>();

		for (const item of current) {
			merged.add(item);
		}

		for (const item of next) {
			merged.add(item);
		}

		dependencies[key] = [...merged];
		return;
	}

	const currentSchema = Array.isArray(current) ? { required: current } : current;
	const nextSchema = Array.isArray(next) ? { required: next } : next;

	dependencies[key] = { allOf: [currentSchema, nextSchema] };
}
