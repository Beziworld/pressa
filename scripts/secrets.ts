import { execFileSync, spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/**
 * Looks for keys and passwords in everything the repository holds, also in what was removed
 * later, because a removed key stays readable in the history:
 *
 *   node scripts/secrets.ts
 *
 * It needs the whole history (`fetch-depth: 0`). A key that was found has to be revoked at the
 * service first; taking it out of the repository alone does not help.
 */
const KINDS: [name: string, pattern: RegExp][] = [
  ['private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY(?: BLOCK)?-----\s*(?:\\n)?\s*[A-Za-z0-9+/=]{40}[A-Za-z0-9+/=\s\\n]*/g],
  // The key that signs releases, kept without its header: Ed25519 in PKCS #8 always begins like this.
  ['private key', /\bMC4CAQAwBQYDK2VwBCIEI[A-Za-z0-9+/]{43}=?/g],
  ['key of AWS', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ['token of GitHub', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/g],
  ['token of GitLab', /\bglpat-[\w-]{20,}/g],
  ['token of npm', /\bnpm_[A-Za-z0-9]{36}\b/g],
  ['key of Stripe', /\b(?:[sr]k_(?:live|test)|whsec)_[A-Za-z0-9]{16,}/g],
  ['token of Slack', /\bxox[abeprs]-[\w-]{10,}|hooks\.slack\.com\/services\/T\w+\/B\w+\/\w{20,}/g],
  ['key of Google', /\bAIza[\w-]{35}\b|\bGOCSPX-[\w-]{28}\b/g],
  ['key of a language model', /\bsk-(?:ant-|proj-|or-)[\w-]{20,}/g],
  ['key of a mail service', /\bSG\.[\w-]{22}\.[\w-]{43}\b|\bxkeysib-[0-9a-f]{64}-\w{16}\b|\bkey-[0-9a-f]{32}\b/g],
  ['token of Cloudflare or Telegram', /\bcf(?:ut|at)_[\w-]{40,}|\b\d{8,10}:AA[\w-]{33}\b/g],
  [
    'password in an address',
    /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|smtps?|sftp|https?):\/\/[^\s:/@'"`<>${}]+:[^\s/@'"`<>${}]{6,}@(?!(?:127\.0\.0\.1|localhost|db|host|[\w.-]*example\.(?:com|org|net|test))\b)[\w.-]+/g,
  ],
];
/** Strings that look like a secret and are not one. Each is named whole, together with the reason, so nothing else slips through beside it. */
const HARMLESS: Record<string, string> = {
  AKIAIOSFODNN7EXAMPLE: 'The example from the documentation of AWS, with a known signature the tests compare theirs with.',
};
/** Files whose contents are digests of other people's packages. */
const SKIPPED = /(^|\/)package-lock\.json$/;

export interface Found {
  kind: string;
  value: string;
  line: number;
}
export function findSecrets(text: string): Found[] {
  const found: Found[] = [];
  for (const [kind, pattern] of KINDS)
    for (const match of text.matchAll(pattern))
      if (!Object.hasOwn(HARMLESS, match[0])) found.push({ kind, value: match[0], line: text.slice(0, match.index).split('\n').length });
  return found;
}
/** Enough to find the place, too little to use it: the output of a public build is read by everybody. */
export const hint = (value: string): string => `${value.replace(/\s+/g, ' ').slice(0, 8)}... (${value.length} characters)`;

/** Every version of every file that any branch has ever held. */
async function* contents(): AsyncGenerator<{ name: string; id: string; text: string }> {
  const git = (args: string[]): string => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1048576 });
  if (git(['rev-parse', '--is-shallow-repository']).trim() === 'true')
    throw new Error('Only a part of the history is here. Fetch the whole of it.');
  const names = new Map(
    git(['rev-list', '--objects', 'HEAD', '--branches', '--remotes', '--tags'])
      .split('\n')
      .filter((row) => row.length > 41)
      .map((row): [string, string] => [row.slice(0, 40), row.slice(41)]),
  );
  const reader = spawn('git', ['cat-file', '--batch'], { stdio: ['pipe', 'pipe', 'inherit'] });
  reader.stdin.end([...names.keys()].join('\n') + '\n');
  const parts: Buffer[] = [];
  for await (const part of reader.stdout) parts.push(part as Buffer);
  const all = Buffer.concat(parts);
  for (let at = 0; at < all.length;) {
    const end = all.indexOf(10, at);
    const [id, type, size] = all.subarray(at, end).toString().split(' ');
    const data = all.subarray(end + 1, end + 1 + Number(size));
    at = end + 2 + Number(size);
    const name = names.get(id) ?? '';
    // Pictures and fonts hold a zero byte near their beginning.
    if (type === 'blob' && !SKIPPED.test(name) && !data.subarray(0, 8000).includes(0)) yield { name, id, text: data.toString() };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  let [files, failed] = [0, 0];
  for await (const { name, id, text } of contents()) {
    files++;
    for (const { kind, value, line } of findSecrets(text)) {
      failed++;
      console.log(`FAIL ${name}:${line} (${id.slice(0, 10)}) ${kind}: ${hint(value)}`);
    }
  }
  console.log(failed ? `FAILED ${failed}` : `No secrets in ${files} versions of files.`);
  process.exit(failed ? 1 : 0);
}
