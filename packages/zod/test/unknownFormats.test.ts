import type { JSONSchema } from '@utilize/json-schema';
import { describe, expect, test } from 'vitest';

import { compileToZod, generateCode, ts } from './test-utils';

/** Number formats as schemars writes them; none of them is a JSON Schema format. */
const schemarsNumbers: JSONSchema = {
	type: 'object',
	properties: {
		count: { description: 'Number of values', type: 'integer', format: 'uint', minimum: 0 },
		lookupTableSize: {
			description: 'Only set for string properties',
			type: ['integer', 'null'],
			format: 'uint',
			minimum: 0,
		},
		x: { description: 'X coordinate', type: 'number', format: 'double' },
		alpha: { type: 'integer', format: 'uint8', minimum: 0, maximum: 255 },
		ordering: { type: ['integer', 'null'], format: 'int32' },
	},
	required: ['count', 'x', 'alpha'],
};

describe('unknownFormats', () => {
	describe("'annotate' (default)", () => {
		test('keeps every format as metadata', async () => {
			await expect(generateCode(schemarsNumbers)).toMatchCode(ts`
				export const Root = z.object({
					count: z.int().min(0).meta({ description: 'Number of values', format: 'uint' }),
					lookupTableSize: z
						.union([z.int().min(0), z.null()])
						.meta({ description: 'Only set for string properties', format: 'uint' })
						.optional(),
					x: z.number().meta({ description: 'X coordinate', format: 'double' }),
					alpha: z.int().min(0).max(255).meta({ format: 'uint8' }),
					ordering: z.union([z.int(), z.null()]).meta({ format: 'int32' }).optional(),
				});
				export type Root = z.infer<typeof Root>;
			`);
		});
	});

	describe("'drop'", () => {
		test('leaves out formats the generator does not know', async () => {
			await expect(generateCode(schemarsNumbers, { unknownFormats: 'drop' })).toMatchCode(ts`
				export const Root = z.object({
					count: z.int().min(0).meta({ description: 'Number of values' }),
					lookupTableSize: z
						.union([z.int().min(0), z.null()])
						.meta({ description: 'Only set for string properties' })
						.optional(),
					x: z.number().meta({ description: 'X coordinate' }),
					alpha: z.int().min(0).max(255),
					ordering: z.union([z.int(), z.null()]).optional(),
				});
				export type Root = z.infer<typeof Root>;
			`);
		});

		test.each(['email', 'date-time', 'uuid', 'url'])(
			'keeps the known format %s in annotate mode',
			async (format) => {
				await expect(
					generateCode(
						{ type: 'string', format },
						{ formatMode: 'annotate', unknownFormats: 'drop' }
					)
				).toMatchCode(ts`
					export const Root = z.string().meta({ format: '${format}' });
					export type Root = z.infer<typeof Root>;
				`);
			}
		);

		test('keeps a known format on a nullable type in assert mode', async () => {
			await expect(
				generateCode(
					{ type: ['string', 'null'], format: 'date' },
					{ formatMode: 'assert', unknownFormats: 'drop' }
				)
			).toMatchCode(ts`
				export const Root = z.union([z.iso.date(), z.null()]).meta({ format: 'date' });
				export type Root = z.infer<typeof Root>;
			`);
		});

		test('keeps a format that formatMap maps', async () => {
			await expect(
				generateCode(
					{ type: 'string', format: 'phone' },
					{ formatMap: { phone: 'z.e164()' }, unknownFormats: 'drop' }
				)
			).toMatchCode(ts`
				export const Root = z.e164().meta({ format: 'phone' });
				export type Root = z.infer<typeof Root>;
			`);
		});

		test('drops an unknown format on a string', async () => {
			await expect(generateCode({ type: 'string', format: 'password' }, { unknownFormats: 'drop' }))
				.toMatchCode(ts`
				export const Root = z.string();
				export type Root = z.infer<typeof Root>;
			`);
		});

		test('treats a format named like an Object.prototype member as unknown', async () => {
			await expect(
				generateCode({ type: 'string', format: 'constructor' }, { unknownFormats: 'drop' })
			).toMatchCode(ts`
				export const Root = z.string();
				export type Root = z.infer<typeof Root>;
			`);
		});

		test('still validates a known format', async () => {
			const Root = await compileToZod(
				{ type: ['string', 'null'], format: 'email' },
				{ formatMode: 'assert', unknownFormats: 'drop' }
			);

			expect(Root.safeParse('a@example.com').success).toBe(true);
			expect(Root.safeParse('not an email').success).toBe(false);
		});
	});
});
