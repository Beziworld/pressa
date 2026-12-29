import { createHmac, timingSafeEqual } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { guard, tarEntries } from './archive.ts';
import { compareConfig, importConfig } from './config.ts';
import { parseConfig, type Change } from './config-files.ts';
import { now } from './db.ts';
import { t } from './i18n.ts';
import { decrypt, option, setOption } from './options.ts';
import { requestOutside } from './outside.ts';
import { packageKind } from '../box/package.ts';
import { installPackage, propose } from './packages.ts';
import { installTheme, proposeTheme } from './theme-install.ts';
import { installedThemes, stampOf } from './theme-store.ts';
import { askCopy, copyState } from './test-copy.ts';

/**
 * Setup of a site kept in a repository. A change there goes to the copy for tests first, and after
 * somebody has looked at it, to the site. The repository holds `config/*.json`, as the panel
 * downloads them, and `packages/*.pressa` with plugins and themes.
 */
export type Host = 'github' | 'gitlab' | 'gitea';
export interface Deploy {
  host: Host;
  url: string;
  branch: string;
  token: string;
  secret: string;
  on: boolean;
  test?: Done;
  live?: Done;
  error?: string;
}
export interface Done {
  sha: string;
  message: string;
  at: string;
  remarks: string[];
}
export interface DeployFiles {
  config: { name: string; text: string }[];
  packages: { name: string; data: string }[];
}
export const deploySettings = (): Deploy | null => option<Deploy | null>('deploy', null) ?? null;
const change = async (part: Partial<Deploy>): Promise<void> => {
  const known = deploySettings();
  if (known) await setOption('deploy', { ...known, ...part });
};

function placeOf({ host, url }: Deploy): { base: string; name: string } {
  const address = URL.canParse(url) ? new URL(url) : null;
  const name = address?.pathname.replace(/^\/|\/$|\.git$/g, '') ?? '';
  if (address?.protocol !== 'https:' || !/^[\w.-]+(\/[\w.-]+)+$/.test(name))
    throw new Error('Podaj adres repozytorium, na przykład https://github.com/firma/strona.');
  const origin = address.origin;
  return host === 'github'
    ? { base: `https://api.github.com/repos/${name}`, name }
    : host === 'gitlab'
      ? { base: `${origin}/api/v4/projects/${encodeURIComponent(name)}/repository`, name }
      : { base: `${origin}/api/v1/repos/${name}`, name };
}
const headersOf = (deploy: Deploy): Record<string, string> => {
  const token = decrypt(deploy.token);
  return {
    'User-Agent': 'Pressa',
    ...(token ? (deploy.host === 'gitlab' ? { 'PRIVATE-TOKEN': token } : { Authorization: `Bearer ${token}` }) : {}),
  };
};
async function ask(deploy: Deploy, address: string, limit: number): Promise<Buffer> {
  const { status, body } = await requestOutside(address, { headers: headersOf(deploy), limit, signal: AbortSignal.timeout(120_000) });
  if (status === 401 || status === 403 || status === 404) throw new Error('Repozytorium nie odpowiada. Sprawdź adres, gałąź i token.');
  if (status >= 400) throw new Error(t('Repozytorium odpowiedziało błędem {status}.', { status }));
  return body;
}
/** The newest commit of the branch. */
export async function newest(deploy: Deploy): Promise<{ sha: string; message: string }> {
  const { base } = placeOf(deploy);
  const branch = encodeURIComponent(deploy.branch);
  const data = JSON.parse(
    (
      await ask(
        deploy,
        deploy.host === 'github'
          ? `${base}/commits/${branch}`
          : deploy.host === 'gitlab'
            ? `${base}/commits/${branch}`
            : `${base}/branches/${branch}`,
        5_000_000,
      )
    ).toString(),
  ) as Record<string, any>;
  const sha = String(data.sha ?? data.id ?? data.commit?.id ?? '');
  if (!/^[0-9a-f]{7,64}$/.test(sha)) throw new Error('Repozytorium nie odpowiada. Sprawdź adres, gałąź i token.');
  return {
    sha,
    message: String(data.commit?.message ?? data.message ?? '')
      .split('\n')[0]
      .slice(0, 200),
  };
}
/** Files of one commit that matter to a site. */
export async function filesOf(deploy: Deploy, sha: string): Promise<DeployFiles> {
  const { base } = placeOf(deploy);
  const archive = await ask(
    deploy,
    deploy.host === 'github'
      ? `${base}/tarball/${sha}`
      : deploy.host === 'gitlab'
        ? `${base}/archive.tar.gz?sha=${sha}`
        : `${base}/archive/${sha}.tar.gz`,
    100_000_000,
  );
  const files: DeployFiles = { config: [], packages: [] };
  for (const { name, data } of tarEntries(gunzipSync(archive, { maxOutputLength: 400_000_000 }))) {
    // The archive keeps everything in one folder named after the repository.
    const [, folder, file] = /^[^/]+\/(config|packages)\/([\w.-]+)$/.exec(name) ?? [];
    if (folder === 'config' && file.endsWith('.json')) files.config.push({ name: `config/${file}`, text: data.toString() });
    if (folder === 'packages' && file.endsWith('.pressa')) files.packages.push({ name: file, data: Buffer.from(data).toString('base64') });
  }
  if (!files.config.length && !files.packages.length) throw new Error('W repozytorium nie ma plików config/*.json ani packages/*.pressa.');
  return files;
}
/** Puts files on this very installation. A package of an unknown author never goes in by itself. */
export async function applyFiles(files: DeployFiles): Promise<string[]> {
  const remarks: string[] = [];
  for (const { name, data } of files.packages) {
    const bytes = Buffer.from(data, 'base64');
    if (packageKind(bytes) === 'theme') {
      const theme = await proposeTheme(bytes);
      if (installedThemes()[theme.manifest.slug]?.stamp === stampOf(bytes)) continue;
      if (theme.newKey || theme.problem) remarks.push(theme.problem || t('Motyw {name} zainstaluj ręcznie: ma nowego autora.', { name }));
      // The copy for tests has already shown it, so it does not wait to be seen once more.
      else await installTheme(bytes, { atOnce: true });
      continue;
    }
    const proposal = propose(bytes);
    if (proposal.from === proposal.manifest.version) continue;
    if (proposal.newKey || proposal.addedNeeds.length || proposal.problem) {
      remarks.push(t('Wtyczkę {name} zainstaluj ręcznie: ma nowego autora albo nowe uprawnienia.', { name }));
      continue;
    }
    await installPackage(bytes);
  }
  if (files.config.length) remarks.push(...(await importConfig(parseConfig(files.config))));
  return remarks;
}
export const changesOf = async (files: DeployFiles): Promise<Change[]> =>
  files.config.length ? compareConfig(parseConfig(files.config)) : [];
/** Brings the newest commit to the copy for tests, when it is not there yet. */
export async function deployToTest(force = false): Promise<boolean> {
  const deploy = deploySettings();
  if (!deploy?.on || !copyState()) return false;
  try {
    const commit = await newest(deploy);
    if (!force && deploy.test?.sha === commit.sha) return false;
    const { remarks } = await askCopy('deploy', await filesOf(deploy, commit.sha));
    await change({ test: { ...commit, at: now(), remarks: (remarks as string[] | undefined) ?? [] }, error: '' });
    return true;
  } catch (error) {
    await change({ error: t((error as Error).message) });
    throw error;
  }
}
/** Puts on the site exactly the commit somebody has seen on the copy. */
export async function deployToLive(sha: string): Promise<string[]> {
  const deploy = deploySettings();
  if (!deploy?.test || deploy.test.sha !== sha) throw new Error('Na kopii testowej jest już inna zmiana. Obejrzyj ją jeszcze raz.');
  const files = await filesOf(deploy, sha);
  await guard();
  const remarks = await applyFiles(files);
  await change({ live: { ...deploy.test, at: now(), remarks } });
  return remarks;
}
/** Whether a message that something has changed really comes from the repository. */
export function isFromRepository(deploy: Deploy, headers: Headers, body: Buffer): boolean {
  const secret = decrypt(deploy.secret);
  if (!secret) return false;
  const same = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
  if (deploy.host === 'gitlab') return same(headers.get('x-gitlab-token') ?? '', secret);
  const sum = createHmac('sha256', secret).update(body).digest('hex');
  return same((headers.get('x-hub-signature-256') ?? '').replace(/^sha256=/, '') || (headers.get('x-gitea-signature') ?? ''), sum);
}
