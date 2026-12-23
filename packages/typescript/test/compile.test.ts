import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { JSONSchema } from '@utilize/json-schema';
import { afterEach, describe, expect, test } from 'vitest';

import { compile, compileSchema, DEFAULT_BANNER } from '../src';

const schema: JSONSchema = { type: 'string' };
const CUSTOM_BANNER = '/* eslint-disable */\n/* Generated, do not edit. */\n\n';

const directories: string[] = [];

async function makeSchemaDirectory() {
	const directory = await mkdtemp(join(tmpdir(), 'utilize-typescript-compile-'));
	directories.push(directory);
	await writeFile(join(directory, 'schema.json'), JSON.stringify(schema));
	return directory;
}

async function compiledCode(directory: string) {
	return await compileSchema(schema, { cwd: directory, fileName: 'schema.json' });
}

afterEach(async () => {
	await Promise.all(
		directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))
	);
});

describe('compile banner', () => {
	test('writes the "do not edit" banner without lint directives by default', async () => {
		const directory = await makeSchemaDirectory();

		await compile({ input: 'schema.json', cwd: directory });

		expect(await readFile(join(directory, 'schema.generated.ts'), 'utf8')).toBe(
			`${DEFAULT_BANNER}${await compiledCode(directory)}`
		);
		expect(DEFAULT_BANNER).toContain('DO NOT MODIFY IT BY HAND');
		expect(DEFAULT_BANNER).not.toContain('eslint-disable');
	});

	test('writes a custom bannerComment in place of the default one', async () => {
		const directory = await makeSchemaDirectory();

		await compile({ input: 'schema.json', cwd: directory, bannerComment: CUSTOM_BANNER });

		expect(await readFile(join(directory, 'schema.generated.ts'), 'utf8')).toBe(
			`${CUSTOM_BANNER}${await compiledCode(directory)}`
		);
	});

	test('writes no banner for bannerComment: false', async () => {
		const directory = await makeSchemaDirectory();

		await compile({ input: 'schema.json', cwd: directory, bannerComment: false });

		expect(await readFile(join(directory, 'schema.generated.ts'), 'utf8')).toBe(
			await compiledCode(directory)
		);
	});
});
