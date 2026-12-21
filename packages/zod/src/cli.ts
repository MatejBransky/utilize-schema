#!/usr/bin/env node
import { dialectCliHelp } from '@utilize/json-schema';
import type { DialectOptions } from '@utilize/json-schema';
import {
	formatAndDialectFlags,
	isEntrypoint,
	readFormatAndDialectFlags,
	runGeneratorCli,
	validationCliHelp,
} from '@utilize/json-schema/node';
import type { CliFlagValues, CliIo, CliOptionsResult } from '@utilize/json-schema/node';

import { compileFile, compileSchema, withBanner } from './compile';
import type { CompileSchemaOptions } from './compile';
import type { ProtoKeys, UnknownFormats } from './generator';

export { type CliIo, isEntrypoint };

const HELP = `Usage: utilize-zod [input] [output]

Compile JSON Schema (JSON or YAML) to Zod schemas.

Arguments:
  input                 schema file, directory or glob (default: stdin)
  output                output file or directory (default: stdout)

Options:
  -i, --input <path>    schema file, directory or glob
  -o, --output <path>   output file or directory
  --cwd <path>          directory used to resolve paths
  --readonly            map readOnly: true to .readonly()
  --format-mode <mode>  assert (default) validates known formats
                        (.iso.date(), url patterns, ...), annotate keeps format
                        as metadata
  --unknown-formats <mode>
                        annotate (default) keeps a format the generator does
                        not know as metadata, drop leaves it out
  --runtime-import <module>
                        import the oneOf helper from this module
                        (e.g. @utilize/zod/runtime) instead of declaring it
  --proto-keys <mode>   ignore (default) leaves an own __proto__ key to Zod,
                        validate checks it against additionalProperties and
                        patternProperties
  --no-banner           omit the generated-file banner
${dialectCliHelp}
${validationCliHelp}
  -h, --help            show this help
`;

const parseOptions = {
	readonly: { type: 'boolean', default: false },
	'runtime-import': { type: 'string' },
	'proto-keys': { type: 'string', default: 'ignore' },
	'unknown-formats': { type: 'string', default: 'annotate' },
	...formatAndDialectFlags,
} as const;

const PROTO_KEYS: readonly ProtoKeys[] = ['ignore', 'validate'];
const UNKNOWN_FORMATS: readonly UnknownFormats[] = ['annotate', 'drop'];

type CliOptions = Pick<
	CompileSchemaOptions,
	| 'readOnlyKeyword'
	| 'formatMode'
	| 'runtimeImport'
	| 'protoKeys'
	| 'unknownFormats'
	| keyof DialectOptions
>;

export async function run(
	argv: string[],
	io: CliIo = { stdout: process.stdout, stderr: process.stderr }
): Promise<number> {
	return runGeneratorCli(argv, io, {
		help: HELP,
		parseOptions,
		readOptions,
		compileSchema,
		compileFile,
		withBanner,
	});
}

function readOptions(
	values: CliFlagValues<typeof parseOptions>,
	io: CliIo
): CliOptionsResult<CliOptions> {
	const shared = readFormatAndDialectFlags(values, io);

	if (!shared.ok) {
		return shared;
	}

	const protoKeys = values['proto-keys'];

	if (!isProtoKeys(protoKeys)) {
		return { ok: false, error: '--proto-keys must be "ignore" or "validate"' };
	}

	const unknownFormats = values['unknown-formats'];

	if (!isUnknownFormats(unknownFormats)) {
		return { ok: false, error: '--unknown-formats must be "annotate" or "drop"' };
	}

	return {
		ok: true,
		options: {
			readOnlyKeyword: values.readonly,
			runtimeImport: values['runtime-import'],
			protoKeys,
			unknownFormats,
			...shared.options,
		},
	};
}

function isProtoKeys(value: string): value is ProtoKeys {
	return PROTO_KEYS.some((mode) => mode === value);
}

function isUnknownFormats(value: string): value is UnknownFormats {
	return UNKNOWN_FORMATS.some((mode) => mode === value);
}

if (isEntrypoint(process.argv[1], import.meta.url)) {
	process.exitCode = await run(process.argv.slice(2));
}
