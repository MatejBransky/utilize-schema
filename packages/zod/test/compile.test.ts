import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { JSONSchema } from '@utilize/json-schema';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { compile, compileSchema } from '../src';

const recordSchema = { type: 'object', additionalProperties: { type: 'integer' } };
const PROTO_CHECK = "Object.getOwnPropertyDescriptor(value, '__proto__')";
const doubleSchema: JSONSchema = { type: 'number', format: 'double' };
const NUMBER_WITH_META = 'z.number().meta(';
const CUSTOM_BANNER = '/* eslint-disable */\n/* Generated, do not edit. */\n\n';

const directories: string[] = [];

async function makeDirectory() {
	const directory = await mkdtemp(join(tmpdir(), 'utilize-zod-compile-'));
	directories.push(directory);
	return directory;
}

afterEach(async () => {
	vi.restoreAllMocks();
	await Promise.all(
		directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))
	);
});

describe('compile', () => {
	test('compiles a boolean schema document', async () => {
		await expect(
			compileSchema(true, { cwd: join(tmpdir(), 'utilize-zod-boolean'), fileName: 'Root.json' })
		).resolves.toContain('z.any()');
	});

	test('writes to schema.generated.ts when output is omitted', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const directory = await makeDirectory();
		await writeFile(join(directory, 'schema.json'), JSON.stringify({ type: 'string' }));

		await compile({ input: 'schema.json', cwd: directory });

		expect(await readFile(join(directory, 'schema.generated.ts'), 'utf8')).toContain('z.string()');
	});

	test('keeps defaults when optional paths are explicitly undefined', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const directory = await makeDirectory();
		await writeFile(join(directory, 'schema.json'), JSON.stringify({ type: 'string' }));

		await compile({
			input: 'schema.json',
			cwd: directory,
			output: undefined as string | undefined,
		});
		expect(await readFile(join(directory, 'schema.generated.ts'), 'utf8')).toContain('z.string()');

		await compile({
			input: join(directory, 'schema.json'),
			cwd: undefined,
			output: join(directory, 'absolute.ts'),
		});
		expect(await readFile(join(directory, 'absolute.ts'), 'utf8')).toContain('z.string()');
	});

	test('writes the default banner and can omit it', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const directory = await makeDirectory();
		await writeFile(join(directory, 'schema.json'), JSON.stringify({ type: 'string' }));

		await compile({ input: 'schema.json', cwd: directory });
		const withDefaultBanner = await readFile(join(directory, 'schema.generated.ts'), 'utf8');
		expect(withDefaultBanner).toContain('DO NOT MODIFY IT BY HAND');
		expect(withDefaultBanner).not.toContain('eslint-disable');

		await compile({
			input: 'schema.json',
			cwd: directory,
			output: 'no-banner.ts',
			bannerComment: false,
		});
		expect(await readFile(join(directory, 'no-banner.ts'), 'utf8')).not.toContain(
			'DO NOT MODIFY IT BY HAND'
		);
	});

	test('writes a custom bannerComment in place of the default one', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const directory = await makeDirectory();
		const schema: JSONSchema = { type: 'string' };
		await writeFile(join(directory, 'schema.json'), JSON.stringify(schema));

		await compile({ input: 'schema.json', cwd: directory, bannerComment: CUSTOM_BANNER });

		expect(await readFile(join(directory, 'schema.generated.ts'), 'utf8')).toBe(
			`${CUSTOM_BANNER}${await compileSchema(schema, { cwd: directory, fileName: 'schema.json' })}`
		);
	});

	test('passes formatMap to the generator', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const directory = await makeDirectory();
		await writeFile(
			join(directory, 'schema.json'),
			JSON.stringify({ type: 'string', format: 'phone-number' })
		);

		await compile({
			input: 'schema.json',
			cwd: directory,
			formatMap: { 'phone-number': 'z.string().startsWith("+")' },
		});

		expect(await readFile(join(directory, 'schema.generated.ts'), 'utf8')).toContain(
			'z.string().startsWith("+")'
		);
	});

	test('passes customSchemaResolver to the generator', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const directory = await makeDirectory();
		await writeFile(
			join(directory, 'schema.json'),
			JSON.stringify({ type: 'string', format: 'date-time' })
		);

		await compile({
			input: 'schema.json',
			cwd: directory,
			customSchemaResolver: (schema) =>
				schema.format === 'date-time' ? 'z.coerce.date()' : undefined,
		});

		expect(await readFile(join(directory, 'schema.generated.ts'), 'utf8')).toContain(
			'z.coerce.date()'
		);
	});

	test('passes protoKeys to the generator', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const directory = await makeDirectory();
		await writeFile(join(directory, 'schema.json'), JSON.stringify(recordSchema));

		await compile({ input: 'schema.json', cwd: directory });
		const ignored = await readFile(join(directory, 'schema.generated.ts'), 'utf8');
		await compile({ input: 'schema.json', cwd: directory, protoKeys: 'validate' });
		const validated = await readFile(join(directory, 'schema.generated.ts'), 'utf8');

		expect(ignored).not.toContain(PROTO_CHECK);
		expect(validated).toContain(PROTO_CHECK);
	});

	test('passes unknownFormats to the generator', async () => {
		vi.spyOn(console, 'log').mockImplementation(() => {});
		const directory = await makeDirectory();
		await writeFile(join(directory, 'schema.json'), JSON.stringify(doubleSchema));

		await compile({ input: 'schema.json', cwd: directory });
		const annotated = await readFile(join(directory, 'schema.generated.ts'), 'utf8');
		await compile({ input: 'schema.json', cwd: directory, unknownFormats: 'drop' });
		const dropped = await readFile(join(directory, 'schema.generated.ts'), 'utf8');

		expect(annotated).toContain(NUMBER_WITH_META);
		expect(dropped).not.toContain(NUMBER_WITH_META);
	});

	test('compileSchema passes unknownFormats to the generator', async () => {
		const code = await compileSchema(doubleSchema, {
			cwd: process.cwd(),
			fileName: 'schema.json',
			unknownFormats: 'drop',
		});

		expect(code).toContain('export const Schema = z.number();');
	});
});
