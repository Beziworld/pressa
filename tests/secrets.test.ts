import { expect, it } from 'vitest';
import { findSecrets, hint } from '../scripts/secrets.ts';

/** Put together here, because the check would find them in this file as well. */
const made = (...parts: string[]): string => parts.join('');
const LETTERS = 'aB3dE5gH7jK9mN1pQ3sT5vW7yZ9bC1dF3hJ5';

it('finds keys and passwords of outside services', () => {
  const real = [
    made('-----BEGIN ', 'PRIVATE KEY-----\n', LETTERS, LETTERS),
    made('MC4CAQAwBQYDK2VwBCIE', 'I', LETTERS, 'aB3dE5g', '='),
    made('AKIA', 'ABCDEFGHIJKLMNOP'),
    made('ghp', '_', LETTERS),
    made('github', '_pat_', LETTERS, LETTERS),
    made('sk', '_live_', LETTERS),
    made('rk', '_test_', LETTERS),
    made('whsec', '_', LETTERS),
    made('npm', '_', LETTERS),
    made('xoxb', '-123456789012-', LETTERS),
    made('AIza', LETTERS.slice(1)),
    made('sk', '-ant-', LETTERS),
    made('postgres://shop:', 'long-password', '@db7.hosting.net/shop'),
  ];
  for (const value of real) expect(findSecrets(`first line\nconst key = '${value}';`), value.slice(0, 12)).toMatchObject([{ line: 2 }]);
  expect(hint(real[5])).not.toContain(LETTERS.slice(4));
});
it('is quiet about names of keys, examples and local servers', () => {
  for (const text of [
    "startsWith('sk_test_')",
    'whsec_x',
    'sk_live_1',
    '-----BEGIN PRIVATE KEY-----',
    'AKIAIOSFODNN7EXAMPLE',
    'postgres://postgres:ci-only@127.0.0.1:5432',
    'mysql://user:password@host',
    'https://user:password@example.com/x',
    '${user}:${password}@${host}',
  ])
    expect(findSecrets(text), text).toEqual([]);
});
