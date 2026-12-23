import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, describe, expect, test } from 'vitest';

import { isEntrypoint, run } from '../src/cli';
import type { CliIo } from '../src/cli';

const temporaryDirectories: string[] = [];

async function makeDirectory() {
	const directory = await mkdtemp(join(tmpdir(), 'utilize-zod-cli-'));
	temporaryDirectories.push(directory);
	return directory;
}

function createIo(stdin?: string) {
	const stdout: string[] = [];
	const stderr: string[] = [];
	const io: CliIo = {
		stdout: { write: (chunk) => stdout.push(chunk) },
		stderr: { write: (chunk) => stderr.push(chunk) },
		stdin,
	};

	return { io, stdout: () => stdout.join(''), stderr: () => stderr.join('') };
}

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((directory) => rm(directory, { recursive: true, force: true }))
	);
});

describe('CLI', () => {
	test('reads a schema from stdin and writes to stdout', async () => {
		const { io, stdout } = createIo(JSON.stringify({ type: 'string' }));

		const exitCode = await run([], io);

		expect(exitCode).toBe(0);
		expect(stdout()).toContain('DO NOT MODIFY IT BY HAND');
		expect(stdout()).not.toContain('eslint-disable');
		expect(stdout()).toContain('export const Root = z.string()');
	});

	test('--no-banner omits the header', async () => {
		const { io, stdout } = createIo(JSON.stringify({ type: 'string' }));

		const exitCode = await run(['--no-banner'], io);

		expect(exitCode).toBe(0);
		expect(stdout()).not.toContain('DO NOT MODIFY IT BY HAND');
		expect(stdout()).toContain('export const Root = z.string()');
	});

	test('compiles a directory of JSON and YAML schemas into an output directory', async () => {
		const directory = await makeDirectory();
		const output = join(directory, 'generated');

		await writeFile(join(directory, 'a.json'), JSON.stringify({ type: 'string' }));
		await mkdir(join(directory, 'nested'));
		await writeFile(join(directory, 'nested', 'b.yaml'), 'type: number\n');

		const { io } = createIo();
		const exitCode = await run(['--input', directory, '--output', output], io);

		expect(exitCode).toBe(0);
		expect(await readFile(join(output, 'a.generated.ts'), 'utf8')).toContain(
			'export const A = z.string()'
		);
		expect(await readFile(join(output, 'nested', 'b.generated.ts'), 'utf8')).toContain(
			'export const B = z.number()'
		);
	});

	test('compiles a glob into an output directory', async () => {
		const directory = await makeDirectory();
		const output = join(directory, 'generated');

		await writeFile(join(directory, 'a.json'), JSON.stringify({ type: 'string' }));
		await writeFile(join(directory, 'b.json'), JSON.stringify({ type: 'boolean' }));

		const { io } = createIo();
		const exitCode = await run(['-i', '*.json', '-o', output, '--cwd', directory], io);

		expect(exitCode).toBe(0);
		expect(await readFile(join(output, 'a.generated.ts'), 'utf8')).toContain(
			'export const A = z.string()'
		);
		expect(await readFile(join(output, 'b.generated.ts'), 'utf8')).toContain(
			'export const B = z.boolean()'
		);
	});

	test('requires an output directory for several inputs', async () => {
		const directory = await makeDirectory();
		await writeFile(join(directory, 'a.json'), JSON.stringify({ type: 'string' }));
		await writeFile(join(directory, 'b.json'), JSON.stringify({ type: 'boolean' }));

		const { io, stderr } = createIo();
		const exitCode = await run(['--input', directory], io);

		expect(exitCode).toBe(1);
		expect(stderr()).toContain('output directory');
	});
});

describe('CLI path handling', () => {
	test('preserves paths from a glob root', async () => {
		const directory = await makeDirectory();
		const output = join(directory, 'generated');

		await mkdir(join(directory, 'schemas', 'a'), { recursive: true });
		await mkdir(join(directory, 'schemas', 'b'), { recursive: true });
		await writeFile(
			join(directory, 'schemas', 'a', 'user.json'),
			JSON.stringify({ type: 'string' })
		);
		await writeFile(
			join(directory, 'schemas', 'b', 'user.json'),
			JSON.stringify({ type: 'number' })
		);

		const { io } = createIo();
		const exitCode = await run(['-i', 'schemas/**/*.json', '-o', output, '--cwd', directory], io);

		expect(exitCode).toBe(0);
		expect(await readFile(join(output, 'a', 'user.generated.ts'), 'utf8')).toContain('z.string()');
		expect(await readFile(join(output, 'b', 'user.generated.ts'), 'utf8')).toContain('z.number()');
	});

	test('refuses to overwrite colliding outputs', async () => {
		const directory = await makeDirectory();
		await writeFile(join(directory, 'a.json'), JSON.stringify({ type: 'string' }));
		await writeFile(join(directory, 'a.yaml'), 'type: string\n');

		const { io, stderr } = createIo();
		const exitCode = await run(
			['--input', directory, '--output', join(directory, 'generated')],
			io
		);

		expect(exitCode).toBe(1);
		expect(stderr()).toContain('Refusing to overwrite');
	});

	test('reports a foreign keyword by default', async () => {
		const { io, stdout, stderr } = createIo(
			JSON.stringify({
				$schema: 'http://json-schema.org/draft-07/schema#',
				type: 'array',
				prefixItems: [{ type: 'string' }],
			})
		);

		const exitCode = await run(['--no-banner'], io);

		expect(exitCode).toBe(0);
		expect(stderr()).toContain('"prefixItems" is not part of draft-07');
		expect(stdout()).toContain('export const Root');
	});

	test('--keyword-policy error rejects a foreign keyword', async () => {
		const { io, stderr } = createIo(
			JSON.stringify({
				$schema: 'http://json-schema.org/draft-07/schema#',
				type: 'array',
				prefixItems: [{ type: 'string' }],
			})
		);

		const exitCode = await run(['--no-banner', '--keyword-policy', 'error'], io);

		expect(exitCode).toBe(1);
		expect(stderr()).toContain('"prefixItems" is not part of draft-07');
	});

	test('--keyword-policy warn reports and ignores a foreign keyword', async () => {
		const { io, stdout, stderr } = createIo(
			JSON.stringify({
				$schema: 'http://json-schema.org/draft-07/schema#',
				type: 'array',
				prefixItems: [{ type: 'string' }],
			})
		);

		const exitCode = await run(['--no-banner', '--keyword-policy', 'warn'], io);

		expect(exitCode).toBe(0);
		expect(stderr()).toContain('"prefixItems" is not part of draft-07');
		expect(stdout()).toContain('export const Root');
	});

	test('--dialect forces a dialect', async () => {
		const { io, stdout } = createIo(
			JSON.stringify({ type: 'array', prefixItems: [{ type: 'string' }] })
		);

		const exitCode = await run(['--no-banner', '--dialect', '2020-12'], io);

		expect(exitCode).toBe(0);
		expect(stdout()).toContain('z.tuple(');
	});

	test('rejects an unknown --keyword-policy value', async () => {
		const { io, stderr } = createIo(JSON.stringify({ type: 'string' }));

		const exitCode = await run(['--keyword-policy', 'nope'], io);

		expect(exitCode).toBe(1);
		expect(stderr()).toContain('--keyword-policy');
	});

	test('--proto-keys validate checks an own __proto__ key of a record', async () => {
		const schema = JSON.stringify({ type: 'object', additionalProperties: { type: 'integer' } });
		const ignored = createIo(schema);
		const validated = createIo(schema);

		expect(await run([], ignored.io)).toBe(0);
		expect(await run(['--proto-keys', 'validate'], validated.io)).toBe(0);
		expect(ignored.stdout()).toContain('export const Root = z.record(z.string(), z.int())');
		expect(validated.stdout()).toContain("Object.getOwnPropertyDescriptor(value, '__proto__')");
	});

	test('rejects an unknown --proto-keys value', async () => {
		const { io, stderr } = createIo(JSON.stringify({ type: 'string' }));

		const exitCode = await run(['--proto-keys', 'nope'], io);

		expect(exitCode).toBe(1);
		expect(stderr()).toContain('--proto-keys');
	});

	test('--unknown-formats drop leaves out a format the generator does not know', async () => {
		const schema = JSON.stringify({ type: 'number', format: 'double' });
		const annotated = createIo(schema);
		const dropped = createIo(schema);

		expect(await run([], annotated.io)).toBe(0);
		expect(await run(['--unknown-formats', 'drop'], dropped.io)).toBe(0);
		expect(annotated.stdout()).toContain('export const Root = z.number().meta(');
		expect(dropped.stdout()).toContain('export const Root = z.number();');
	});

	test('rejects an unknown --unknown-formats value', async () => {
		const { io, stderr } = createIo(JSON.stringify({ type: 'string' }));

		const exitCode = await run(['--unknown-formats', 'nope'], io);

		expect(exitCode).toBe(1);
		expect(stderr()).toContain('--unknown-formats');
	});

	test('detects the entrypoint through a symlink', async () => {
		const directory = await makeDirectory();
		const real = join(directory, 'real.mjs');
		await writeFile(real, '');
		const link = join(directory, 'link.mjs');
		await symlink(real, link);

		expect(isEntrypoint(link, pathToFileURL(real).href)).toBe(true);
		expect(isEntrypoint(real, pathToFileURL(join(directory, 'other.mjs')).href)).toBe(false);
		expect(isEntrypoint(undefined, pathToFileURL(real).href)).toBe(false);
	});

	test('--validate rejects a schema that does not match its dialect', async () => {
		const { io, stdout, stderr } = createIo(JSON.stringify({ title: 'Thing', type: 'nonsense' }));

		const exitCode = await run(['--no-banner', '--validate'], io);

		expect(exitCode).toBe(1);
		expect(stdout()).toBe('');
		expect(stderr()).toContain('Root.json is not a valid draft-07 JSON Schema');
		expect(stderr()).toContain('/type must be equal to one of the allowed values');
	});

	test('--validate reads the dialect declared by $schema', async () => {
		const { io, stderr } = createIo(
			JSON.stringify({
				$schema: 'https://json-schema.org/draft/2020-12/schema',
				type: 'array',
				items: [{ type: 'string' }],
			})
		);

		const exitCode = await run(['--no-banner', '--validate'], io);

		expect(exitCode).toBe(1);
		expect(stderr()).toContain('Root.json is not a valid 2020-12 JSON Schema');
		expect(stderr()).toContain('/items must be object,boolean');
	});

	test('--validate accepts a valid schema for its dialect', async () => {
		const { io, stdout } = createIo(
			JSON.stringify({
				$schema: 'https://json-schema.org/draft/2020-12/schema',
				type: 'array',
				prefixItems: [{ type: 'string' }],
			})
		);

		const exitCode = await run(['--no-banner', '--validate'], io);

		expect(exitCode).toBe(0);
		expect(stdout()).toContain('z.tuple(');
	});

	test('--validate checks referenced files with the root dialect', async () => {
		const directory = await makeDirectory();
		await writeFile(
			join(directory, 'root.json'),
			JSON.stringify({
				$schema: 'https://json-schema.org/draft/2020-12/schema',
				$ref: './address.json',
			})
		);
		await writeFile(
			join(directory, 'address.json'),
			JSON.stringify({ type: 'object', properties: [] })
		);
		const { io, stderr } = createIo();

		const exitCode = await run(['--validate', join(directory, 'root.json')], io);

		expect(exitCode).toBe(1);
		expect(stderr()).toContain('address.json is not a valid 2020-12 JSON Schema');
		expect(stderr()).toContain('/properties must be object');
	});

	test('--validate writes no outputs when one file is invalid', async () => {
		const directory = await makeDirectory();
		const output = join(directory, 'generated');
		await writeFile(join(directory, 'a.json'), JSON.stringify({ type: 'string' }));
		await writeFile(join(directory, 'b.json'), JSON.stringify({ type: 'nonsense' }));
		const { io, stderr } = createIo();

		const exitCode = await run(['--validate', '--input', directory, '--output', output], io);

		expect(exitCode).toBe(1);
		expect(stderr()).toContain('b.json is not a valid draft-07 JSON Schema');
		await expect(readFile(join(output, 'a.generated.ts'), 'utf8')).rejects.toThrow();
	});

	test('--validator replaces the built-in validator', async () => {
		const directory = await makeDirectory();
		await writeFile(
			join(directory, 'validator.mjs'),
			'export default (schema) => schema.type === "string" ? [{ pointer: "/type", message: "strings are not allowed" }] : [];'
		);
		const { io, stderr } = createIo(JSON.stringify({ type: 'string' }));

		const exitCode = await run(
			['--no-banner', '--cwd', directory, '--validator', './validator.mjs'],
			io
		);

		expect(exitCode).toBe(1);
		expect(stderr()).toContain('/type strings are not allowed');
	});
});
