/** Prints what CHANGELOG.md says about a version, for the notes of a release: node scripts/changelog.ts 0.6.0 */
import { readFileSync } from 'node:fs';

// Test versions share the entry of the version they lead to.
const version = (process.argv[2] ?? '').replace(/-.*$/, '');
const parts = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8')
  .replace(/\r\n?/g, '\n')
  .split(/^## /m);
const part = parts.find((item) => item.split(/\s/, 1)[0] === version);
const missing = ['English', 'Polski', 'Deutsch'].filter((name) => !part?.includes(`### ${name}\n`));
if (!part || missing.length) {
  console.error(
    part
      ? `CHANGELOG.md has no ${missing.join(', ')} notes for ${version}.`
      : `CHANGELOG.md does not mention ${version || 'this version'}.`,
  );
  process.exit(1);
}
console.log(part.slice(part.indexOf('\n') + 1).trim());
