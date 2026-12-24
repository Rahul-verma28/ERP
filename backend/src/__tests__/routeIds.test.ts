import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { validate } from '../middleware/request';

/** Every routes.ts under modules */
const files = (readdirSync(join(__dirname, '../modules'), { recursive: true }) as string[]).filter((f) => /routes\.ts$/.test(f)).map((f) => join(__dirname, '../modules', f));

// validate(…, 'params') keeps only the keys its schema names. A route that checks one part of its
// address and forgets another gets `undefined` for it, and every save on that route fails.
describe('route addresses', () => {
  it('keep every id that the address carries', () => {
    const lost: string[] = [];
    for (const file of files) {
      const src = readFileSync(file, 'utf8');
      const guards = new Map([...src.matchAll(/const (\w+) = validate\((.*), 'params'\);/g)].map((m) => [m[1], m[2]]));
      for (const [, method, path, rest] of src.matchAll(/router\.(get|post|put|patch|delete)\('([^']+)',(.*)/g)) {
        const parts = [...path.matchAll(/:(\w+)/g)].map((m) => m[1]);
        const used = [...guards].filter(([name]) => new RegExp(`[ ,(]${name},`).test(rest)).map(([, schema]) => schema);
        for (const schema of used) if (schema.startsWith('z.object')) for (const p of parts) if (!new RegExp(`\\b${p}:`).test(schema)) lost.push(`${method} ${path} loses ${p}`);
      }
    }
    expect(files.length).toBeGreaterThan(10);
    expect(lost).toEqual([]);
  });

  it('a broken id in the address is "not found", not a form error', () => {
    const guard = validate(z.object({ id: z.string().uuid() }), 'params');
    expect(() => guard({ params: { id: 'new' } } as unknown as Request, {} as Response, () => {})).toThrowError(expect.objectContaining({ code: 'NOT_FOUND' }));
  });
});
