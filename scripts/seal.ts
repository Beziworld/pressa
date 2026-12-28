import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { schema } from '../src/core/schema.ts';

/**
 * Remembers which steps of the database a published version had: `node scripts/seal.ts 1.0.0`.
 * Tests rebuild databases of old versions from these steps, and refuse a change of a step that
 * is already in use somewhere.
 */
export const SEALS = path.join(import.meta.dirname, '../tests/releases.json');
export interface Seal {
  steps: number;
  seal: string;
}
/** Moments written into a step differ with every run and say nothing about the structure. */
export const sealOf = (steps: number): string =>
  createHash('sha256')
    .update(
      JSON.stringify((['sqlite', 'mysql', 'postgres'] as const).map((dialect) => schema(dialect).slice(0, steps))).replace(
        /\d{4}-\d\d-\d\dT[\d:.]+Z/g,
        'TIME',
      ),
    )
    .digest('hex');

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const version = process.argv[2] ?? '';
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Give the number of a finished version, such as 1.0.0.');
  const seals = JSON.parse(readFileSync(SEALS, 'utf8')) as Record<string, Seal>;
  const steps = schema('sqlite').length;
  if (seals[version] && seals[version].steps !== steps)
    throw new Error(`Version ${version} is already remembered with another number of steps.`);
  seals[version] = { steps, seal: sealOf(steps) };
  writeFileSync(SEALS, `${JSON.stringify(seals, null, 2)}\n`);
  console.log(`${version}: ${steps} steps.`);
}
