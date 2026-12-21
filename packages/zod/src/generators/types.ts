import type { Dialect, ParsedJSONSchemaObject } from '@utilize/json-schema';

/**
 * Maps a JSON Schema `format` name to a Zod string expression. An entry applies
 * in both `formatMode`s, so it is also a way to validate one format while the
 * rest stay annotations. Formats that are not listed follow `formatMode`.
 * String constraints are appended to the expression, so it has to be a string
 * schema.
 */
export type FormatMap = Record<string, string>;

/**
 * What `format` becomes in the generated code. `assert` (the default) turns
 * known formats into validation (`.iso.date()`, `url` patterns, …) and keeps
 * `.meta({ format })`. `annotate` only keeps `.meta({ format })`, which is what
 * JSON Schema itself does by default.
 */
export type FormatMode = 'annotate' | 'assert';

/**
 * What happens to a `format` the generator does not know: one that is neither
 * a JSON Schema format nor a Zod string format it can validate (`url`,
 * `base64`, `cuid`, …) nor a key of `formatMap`. `annotate` (the default)
 * keeps it as `.meta({ format })`; `drop` leaves it out, so number formats
 * like `double` or `uint8` from schemars add no metadata.
 */
export type UnknownFormats = 'annotate' | 'drop';

/**
 * How an own `__proto__` key in the input is checked against
 * `additionalProperties` and `patternProperties`. Zod skips that key when it
 * parses a record or a catchall and leaves it out of the parsed value.
 * `ignore` (the default) leaves it to Zod. `validate` checks the raw input
 * first, as JSON Schema expects, which wraps the schema in
 * `z.any().superRefine(…).pipe(…)` and makes its input type `any`. A
 * `__proto__` that the schema names in `properties` or `required` is always
 * checked, against every keyword that applies to it.
 */
export type ProtoKeys = 'ignore' | 'validate';

/**
 * Returns a Zod expression for a schema node, or `undefined` to use the
 * generator. Called for every object node, `$ref` nodes and generated copies
 * included, before `formatMap`. The expression replaces the whole node, so no
 * `.meta()`, `.default()` or `.readonly()` is added to it.
 */
export type CustomSchemaResolver = (schema: ParsedJSONSchemaObject) => string | undefined;

/**
 * Options for one `generateSchema` call. Unlike the context, they do not reach
 * the subschemas of the node.
 */
export type GenerateSchemaOptions = {
	/**
	 * Whether `format` goes into `.meta()`. Off for a copy of a node that the node
	 * itself annotates (the branches of a type array, the siblings of a `$ref` or
	 * combinator, the typed checks of a schema without `type`): the node carries
	 * the format once, while a string copy still validates it.
	 */
	annotateFormat?: boolean;
	/**
	 * Whether the object keywords next to a single `allOf` reference become
	 * `Reference.extend({ … })` instead of an intersection with the reference.
	 * Only set by a caller that has checked that both accept the same values:
	 * the reference is a plain `z.object()` that declares none of the keys.
	 */
	extendReference?: boolean;
};

export type GeneratorContext = {
	/** $refs that must be emitted as `z.lazy()` because a getter cannot defer them. */
	lazyRefs: Set<ParsedJSONSchemaObject>;
	/** Set when a `oneOf` needs the single-pass helper emitted at the top of the file. */
	usesOneOf?: boolean;
	/** Map `readOnly: true` to `.readonly()`; off by default because it changes the value type. */
	readOnlyKeyword?: boolean;
	/** The standalone schema an inline subschema is an identical copy of, if any. */
	declarationOf?(schema: ParsedJSONSchemaObject): ParsedJSONSchemaObject | undefined;
	/** The variable under which a referenced schema is exported. */
	nameOf(reference: ParsedJSONSchemaObject): string;
	/**
	 * True for a standalone schema in a reference cycle. Its declaration is
	 * annotated as `z.ZodType<…>`, which hides the methods of its Zod class.
	 */
	isCyclic(reference: ParsedJSONSchemaObject): boolean;
	/**
	 * Dialect of the node being generated. Starts as the document root's dialect;
	 * `generateSchema` sets it to each node's dialect, so generators and copies
	 * without `Meta` read it from here instead of resolving it again.
	 */
	dialect: Dialect;
	/** Maps a `format` to a Zod expression; it applies in both modes, other formats follow `formatMode`. */
	formatMap?: FormatMap;
	/** Whether `format` becomes a validation or only metadata. Defaults to `assert`. */
	formatMode?: FormatMode;
	/** Whether a format the generator does not know stays metadata. Defaults to `annotate`. */
	unknownFormats?: UnknownFormats;
	/** Emits a caller-provided expression before the built-in generator runs. */
	customSchemaResolver?: CustomSchemaResolver;
	/** Whether `additionalProperties` and `patternProperties` check an own `__proto__` key. Defaults to `ignore`. */
	protoKeys?: ProtoKeys;
	/**
	 * Local name of the imported validator for a format. Registered on first
	 * use, so one format yields one import per file.
	 */
	formatOf(format: string): string;
};
