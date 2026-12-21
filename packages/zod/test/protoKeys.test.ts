import type { JSONSchema } from '@utilize/json-schema';
import { describe, expect, test } from 'vitest';

import { compileToZod, generateCode, ts } from './test-utils';

const ranksSchema: JSONSchema = {
	type: 'object',
	properties: {
		ranks: {
			description: 'Sibling rank for each parent',
			type: 'object',
			additionalProperties: { type: 'integer' },
		},
	},
	required: ['ranks'],
};

const objectWithCatchall: JSONSchema = {
	type: 'object',
	properties: { name: { type: 'string' } },
	additionalProperties: { type: 'integer' },
};

const matchingPattern: JSONSchema = {
	type: 'object',
	patternProperties: { '^__': { type: 'number' } },
};

const patternsWithoutAdditional: JSONSchema = {
	type: 'object',
	patternProperties: { '^x_': { type: 'number' } },
	additionalProperties: false,
};

/** Parsed from JSON, so `__proto__` is an own key and not the prototype. */
const protoInput = JSON.parse('{ "__proto__": "text", "a": 1 }');

describe('protoKeys', () => {
	describe("'ignore' (default)", () => {
		test('generates a record as a plain z.record', async () => {
			await expect(generateCode(ranksSchema)).resolves.toMatchCode(ts`
        export const Root = z.object({
          ranks: z.record(z.string(), z.int()).meta({ description: 'Sibling rank for each parent' }),
        });
        export type Root = z.infer<typeof Root>;
      `);
		});

		test('generates additionalProperties next to properties as a plain catchall', async () => {
			await expect(generateCode(objectWithCatchall)).resolves.toMatchCode(ts`
        export const Root = z.object({ name: z.string().optional() }).catchall(z.int());
        export type Root = z.infer<typeof Root>;
      `);
		});

		test('leaves an own __proto__ key to Zod, which drops it', async () => {
			const Root = await compileToZod(ranksSchema);

			expect(Root.parse({ ranks: protoInput })).toEqual({ ranks: { a: 1 } });
		});

		test('does not check __proto__ against a matching pattern', async () => {
			const Root = await compileToZod(matchingPattern);

			expect(Root.safeParse(JSON.parse('{ "__proto__": "text" }')).success).toBe(true);
		});

		test('does not reject __proto__ as an additional key next to patterns', async () => {
			const Root = await compileToZod(patternsWithoutAdditional);

			expect(Root.safeParse(JSON.parse('{ "__proto__": 12 }')).success).toBe(true);
		});

		test('still validates a __proto__ that the schema names', async () => {
			const Root = await compileToZod({
				type: 'object',
				properties: { ['__proto__']: { type: 'number' } },
				required: ['__proto__'],
				additionalProperties: { type: 'string' },
			});

			expect(Root.safeParse(JSON.parse('{ "__proto__": 12 }')).success).toBe(true);
			expect(Root.safeParse(JSON.parse('{ "__proto__": "text" }')).success).toBe(false);
			expect(Root.safeParse({}).success).toBe(false);
		});

		test('checks a required __proto__ against additionalProperties', async () => {
			const Root = await compileToZod({
				type: 'object',
				required: ['__proto__'],
				additionalProperties: { type: 'number' },
			});

			expect(Root.safeParse(JSON.parse('{ "__proto__": 12 }')).success).toBe(true);
			expect(Root.safeParse(JSON.parse('{ "__proto__": "text" }')).success).toBe(false);
		});

		test('checks a declared __proto__ against a matching pattern too', async () => {
			const Root = await compileToZod({
				type: 'object',
				properties: { ['__proto__']: { type: 'number' } },
				patternProperties: { '^__': { minimum: 10 } },
			});

			expect(Root.safeParse(JSON.parse('{ "__proto__": 12 }')).success).toBe(true);
			expect(Root.safeParse(JSON.parse('{ "__proto__": 5 }')).success).toBe(false);
		});
	});

	describe("'validate'", () => {
		test('checks an own __proto__ key of a record on the raw input', async () => {
			await expect(generateCode(ranksSchema, { protoKeys: 'validate' })).resolves.toMatchCode(ts`
        export const Root = z.object({
          ranks: z
            .any()
            .superRefine((value, ctx) => {
              if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
                const descriptor = Object.getOwnPropertyDescriptor(value, '__proto__');

                if (descriptor !== undefined) {
                  const result = z.int().safeParse(descriptor.value);

                  if (!result.success) {
                    for (const issue of result.error.issues) {
                      ctx.addIssue({
                        code: 'custom',
                        message: issue.message,
                        path: ['__proto__', ...issue.path],
                      });
                    }
                  }
                }
              }
            })
            .pipe(z.record(z.string(), z.int()))
            .meta({ description: 'Sibling rank for each parent' }),
        });
        export type Root = z.infer<typeof Root>;
      `);
		});

		test('checks an own __proto__ key of a catchall on the raw input', async () => {
			await expect(generateCode(objectWithCatchall, { protoKeys: 'validate' })).resolves
				.toMatchCode(ts`
        export const Root = z
          .any()
          .superRefine((value, ctx) => {
            if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
              const descriptor = Object.getOwnPropertyDescriptor(value, '__proto__');

              if (descriptor !== undefined) {
                const result = z.int().safeParse(descriptor.value);

                if (!result.success) {
                  for (const issue of result.error.issues) {
                    ctx.addIssue({
                      code: 'custom',
                      message: issue.message,
                      path: ['__proto__', ...issue.path],
                    });
                  }
                }
              }
            }
          })
          .pipe(z.object({ name: z.string().optional() }).catchall(z.int()));
        export type Root = z.infer<typeof Root>;
      `);
		});

		test('rejects an own __proto__ key that does not match the record value', async () => {
			const Root = await compileToZod(ranksSchema, { protoKeys: 'validate' });

			expect(Root.safeParse({ ranks: protoInput }).success).toBe(false);
			expect(Root.parse({ ranks: JSON.parse('{ "__proto__": 2, "a": 1 }') })).toEqual({
				ranks: { a: 1 },
			});
		});
	});
});
