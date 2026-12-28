/** Decides whether a push to a branch publishes a version: node scripts/release-plan.ts <branch> */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export interface Plan {
  publish: boolean;
  version: string;
  flags: string;
  reason: string;
}
export interface Facts {
  branch: string;
  version: string;
  tags: string[];
  lines: string[];
  /** Whether master and the branch of the line hold the same files. */ same: boolean;
}
const parse = (value: string): { line: string; numbers: number[]; test: boolean; dev: boolean } | null => {
  const match = /^(\d+)\.(\d+)\.(\d+)(-(dev|beta\.\d+|rc\.\d+))?$/.exec(value);
  return (
    match && {
      line: `${match[1]}.${match[2]}`,
      numbers: [Number(match[1]), Number(match[2]), Number(match[3])],
      test: !!match[4],
      dev: match[5] === 'dev',
    }
  );
};
const above = (a: number[], b: number[]): boolean => {
  const place = a.findIndex((part, index) => part !== b[index]);
  return place >= 0 && a[place] > b[place];
};

export function plan({ branch, version, tags, lines, same }: Facts): Plan {
  const no = (reason: string): Plan => ({ publish: false, version, flags: '', reason });
  const now = parse(version);
  if (!now) throw new Error(`${version} is not a version this project uses.`);
  if (now.dev) return no('work in progress');
  if (tags.includes(`v${version}`)) return no('already published');
  const stable = tags.flatMap((tag) => {
    const item = parse(tag.replace(/^v/, ''));
    return item && !item.test ? [item] : [];
  });
  const older = stable.some((item) => item.line !== now.line && above(item.numbers, now.numbers));
  if (branch === 'master') {
    if (now.test) throw new Error('master holds finished versions only.');
    if (older) throw new Error('master holds the newest line only.');
    if (!lines.includes(`${now.line}.x`)) throw new Error(`There is no branch ${now.line}.x.`);
    if (!same) throw new Error(`master differs from ${now.line}.x, which was tested.`);
    return { publish: true, version, flags: '--latest', reason: 'newest version' };
  }
  if (branch !== `${now.line}.x`) throw new Error(`${version} does not belong to the branch ${branch}.`);
  if (now.test) return { publish: true, version, flags: '--prerelease --latest=false', reason: 'test version' };
  return older ? { publish: true, version, flags: '--latest=false', reason: 'fix of an older line' } : no('published from master');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const git = (...args: string[]): string => execFileSync('git', args, { encoding: 'utf8' }).trim();
  const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
  const lines = git('branch', '-r', '--format=%(refname:lstrip=3)')
    .split('\n')
    .filter((name) => /^\d+\.\d+\.x$/.test(name));
  const own = `${version.split('.').slice(0, 2).join('.')}.x`;
  const same = lines.includes(own) && git('rev-parse', 'HEAD^{tree}') === git('rev-parse', `origin/${own}^{tree}`);
  const result = plan({ branch: process.argv[2] ?? '', version, tags: git('tag').split('\n'), lines, same });
  console.error(result.reason);
  console.log(`publish=${result.publish}\nversion=${result.version}\nflags=${result.flags}`);
}
