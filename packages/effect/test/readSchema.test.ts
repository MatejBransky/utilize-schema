import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, test } from 'vitest';

import { readSchema } from '../src/compile';

const temporaryDirectories: string[] = [];

afterEach(async () => {
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((directory) => rm(directory, { recursive: true, force: true }))
	);
});

test('the package re-exports readSchema for JSON and YAML schemas', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'utilize-effect-read-schema-'));
	temporaryDirectories.push(directory);
	const jsonPath = join(directory, 'schema.json');
	const yamlPath = join(directory, 'schema.yaml');
	await writeFile(jsonPath, JSON.stringify({ type: 'string' }));
	await writeFile(yamlPath, 'type: number\n');

	expect(readSchema(jsonPath)).toEqual({ type: 'string' });
	expect(readSchema(yamlPath)).toEqual({ type: 'number' });
});
