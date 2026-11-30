import { init as initLexer, parse as parseImports } from 'es-module-lexer';

import type {
	Result as EffectResult,
	Schema as EffectSchema,
	SchemaIssue as EffectSchemaIssue,
} from 'effect';
import type { z as ZodNamespace } from 'zod';

import type { RuntimeTargetId } from './targets';

export interface RuntimeIssue {
	path: string;
	message: string;
}

export interface RuntimeResult {
	ok: boolean;
	value?: unknown;
	issues: RuntimeIssue[];
	error?: string;
}

export interface GeneratedModule {
	readonly namespace: object;
}

export type RuntimeSchema = object | ((...args: never[]) => void);

interface ZodRuntime {
	readonly z: typeof ZodNamespace;
}

interface ZodIssue {
	readonly path: readonly PropertyKey[];
	readonly message: string;
}

type ZodParseResult =
	| { readonly success: true; readonly data: unknown }
	| { readonly success: false; readonly error: { readonly issues: readonly ZodIssue[] } };

interface ZodValidator {
	safeParse(data: unknown): ZodParseResult;
}

interface EffectRuntime {
	readonly Result: typeof EffectResult;
	readonly Schema: typeof EffectSchema;
	readonly SchemaIssue: typeof EffectSchemaIssue;
}

type RuntimeModule = ZodRuntime | EffectRuntime;
type RuntimePackageName = 'zod' | 'effect';

const FORMATS_MODULE = '@utilize/json-schema/formats';

interface ZodPackage {
	readonly z: typeof ZodNamespace;
}

interface EffectPackage {
	readonly Schema: typeof EffectSchema;
}

/** Only the export names are read when the bridge module is generated. */
type FormatsPackage = object;

type RuntimePackage = ZodPackage | EffectPackage | FormatsPackage;

interface PackageBridge {
	readonly zod: ZodPackage | undefined;
	readonly effect: EffectPackage | undefined;
	readonly formats: FormatsPackage | undefined;
}

const PACKAGES_GLOBAL = '__utilizePlaygroundPackages';
const runtimeModules = new Map<RuntimePackageName, Promise<RuntimeModule>>();
const packageUrls = new Map<string, string>();
let zodPackage: ZodPackage | undefined;
let effectPackage: EffectPackage | undefined;
let formatsPackage: FormatsPackage | undefined;

const packages: PackageBridge = {
	get zod() {
		return zodPackage;
	},
	get effect() {
		return effectPackage;
	},
	get formats() {
		return formatsPackage;
	},
};

Object.freeze(packages);
Object.defineProperty(globalThis, PACKAGES_GLOBAL, {
	value: packages,
	writable: false,
	configurable: false,
	enumerable: false,
});

export async function loadModule(javascript: string): Promise<GeneratedModule> {
	await initLexer();

	const [imports] = parseImports(javascript);
	let source = '';
	let position = 0;

	for (const entry of imports) {
		if (entry.type === 'dynamic') {
			throw new Error(
				'The generated module uses a dynamic import, which the playground does not run.'
			);
		}

		// `import.meta` has no module specifier to resolve, so it stays untouched.
		if (entry.type === 'import-meta') {
			continue;
		}

		source += javascript.slice(position, entry.start) + (await packageUrl(entry.specifier));
		position = entry.end;
	}

	source += javascript.slice(position);

	const namespace: unknown = await import(/* @vite-ignore */ moduleUrl(source));

	if (typeof namespace !== 'object' || namespace === null) {
		throw new Error('The generated module did not produce an export object.');
	}

	return { namespace };
}

export function rootValidator(module: GeneratedModule, rootName: string): RuntimeSchema {
	const descriptor = Object.getOwnPropertyDescriptor(module.namespace, rootName);

	if (!descriptor) {
		throw new Error(`The generated module does not export the root schema "${rootName}".`);
	}

	const schema: unknown = descriptor.get ? descriptor.get() : descriptor.value;

	if (!isRuntimeSchema(schema)) {
		throw new Error(`The generated root schema "${rootName}" is not a runtime schema.`);
	}

	return schema;
}

function isRuntimeSchema(value: unknown): value is RuntimeSchema {
	return (typeof value === 'object' && value !== null) || typeof value === 'function';
}

export async function validateModule(
	target: RuntimeTargetId,
	module: GeneratedModule,
	rootName: string,
	data: unknown
): Promise<RuntimeResult> {
	return safely(async () => validators[target](rootValidator(module, rootName), data));
}

export async function validateWithZod(schema: unknown, data: unknown): Promise<RuntimeResult> {
	await runtimeModule('zod');

	if (!isZodValidator(schema)) {
		throw new Error('The generated root is not a Zod schema.');
	}

	const result = schema.safeParse(data);

	if (result.success) {
		return { ok: true, value: result.data, issues: [] };
	}

	return {
		ok: false,
		issues: result.error.issues.map((issue) => ({
			path: formatPath(issue.path),
			message: issue.message,
		})),
	};
}

export async function validateWithEffect(schema: unknown, data: unknown): Promise<RuntimeResult> {
	const { Result, Schema, SchemaIssue } = await runtimeModule('effect');

	if (!isEffectValidator(schema, Schema.isSchema)) {
		throw new Error('The generated root is not an Effect schema.');
	}

	// The default, `"first"`, stops at the first issue and hides the rest.
	const result = Schema.decodeUnknownResult(schema, { errors: 'all' })(data);

	if (Result.isSuccess(result)) {
		return { ok: true, value: result.success, issues: [] };
	}

	const formatted = SchemaIssue.makeFormatterStandardSchemaV1()(result.failure.issue);

	return {
		ok: false,
		issues: formatted.issues.map((issue) => ({
			path: formatPath(issue.path),
			message: issue.message,
		})),
	};
}

function isZodValidator(value: unknown): value is ZodValidator {
	return (
		typeof value === 'object' &&
		value !== null &&
		'safeParse' in value &&
		typeof value.safeParse === 'function'
	);
}

function isEffectValidator(
	schema: unknown,
	isSchema: (value: unknown) => value is EffectSchema.Top
): schema is EffectSchema.ConstraintDecoder<unknown> {
	return isSchema(schema);
}

async function safely(run: () => RuntimeResult | Promise<RuntimeResult>): Promise<RuntimeResult> {
	try {
		return await run();
	} catch (error) {
		return {
			ok: false,
			issues: [],
			error: error instanceof Error ? error.message : String(error),
		};
	}
}

function formatPath(path: readonly PathSegment[] | undefined): string {
	if (!path || path.length === 0) {
		return '$';
	}

	return path.reduce<string>((current, segment) => {
		const key = isPathKey(segment) ? segment.key : segment;

		if (typeof key === 'number') {
			return `${current}[${key}]`;
		}

		const name = String(key);

		return /^[A-Za-z_$][\w$]*$/.test(name)
			? `${current}.${name}`
			: `${current}[${JSON.stringify(name)}]`;
	}, '$');
}

type PathSegment = PropertyKey | { readonly key: PropertyKey };

function isPathKey(segment: PathSegment): segment is { readonly key: PropertyKey } {
	return typeof segment === 'object' && segment !== null && 'key' in segment;
}

const validators: Record<
	RuntimeTargetId,
	(schema: unknown, data: unknown) => Promise<RuntimeResult>
> = {
	zod: validateWithZod,
	effect: validateWithEffect,
};

function runtimeModule(name: 'zod'): Promise<ZodRuntime>;
function runtimeModule(name: 'effect'): Promise<EffectRuntime>;
function runtimeModule(name: RuntimePackageName): Promise<RuntimeModule>;
function runtimeModule(name: RuntimePackageName): Promise<RuntimeModule> {
	let module = runtimeModules.get(name);

	if (!module) {
		module = name === 'zod' ? import('zod') : import('effect');
		runtimeModules.set(name, module);
		module.catch(() => {
			if (runtimeModules.get(name) === module) {
				runtimeModules.delete(name);
			}
		});
	}

	return module;
}

async function packageUrl(name: string): Promise<string> {
	if (name !== 'zod' && name !== 'effect' && name !== FORMATS_MODULE) {
		throw new Error(
			`The generated module imports "${name}", which the playground does not provide.`
		);
	}

	const exports = await packageExports(name);
	let url = packageUrls.get(name);

	if (!url) {
		const bridgeName = name === FORMATS_MODULE ? 'formats' : name;
		const source = Object.keys(exports)
			.map(
				(exportName) =>
					`export const ${exportName} = globalThis.${PACKAGES_GLOBAL}[${JSON.stringify(bridgeName)}].${exportName};`
			)
			.join('\n');

		url = moduleUrl(source);
		packageUrls.set(name, url);
	}

	return url;
}

async function packageExports(name: string): Promise<RuntimePackage> {
	if (name === 'zod') {
		zodPackage ??= Object.freeze({ z: (await runtimeModule('zod')).z });
		return zodPackage;
	}

	if (name === 'effect') {
		effectPackage ??= Object.freeze({ Schema: (await runtimeModule('effect')).Schema });
		return effectPackage;
	}

	const loaded =
		formatsPackage ?? Object.freeze({ ...(await import('@utilize/json-schema/formats')) });
	formatsPackage = loaded;
	return loaded;
}

function moduleUrl(source: string): string {
	// The URL replaces a specifier inside its original quotes, so no quote may
	// stay unescaped. `encodeURIComponent` leaves `'` as it is.
	return `data:text/javascript;charset=utf-8,${encodeURIComponent(source).replaceAll("'", '%27')}`;
}
