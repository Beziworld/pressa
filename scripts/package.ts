import { execFileSync } from 'node:child_process';
import { createHash, createPrivateKey, sign } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, deflateRawSync, gzipSync } from 'node:zlib';
import { tarFile } from '../src/core/archive.ts';
import { PUBLIC_KEY } from '../src/core/release-key.ts';
import { FILE_LIST, listFiles } from '../src/core/integrity.ts';

/**
 * Builds the package for hosting: files to drop into the web root, with the application already
 * compiled and its libraries included. `release/` receives a zip for people, and a signed
 * tar.gz for the updater when the signing key is available.
 */
process.chdir(path.join(import.meta.dirname, '..'));
const { version, dependencies } = JSON.parse(readFileSync('package.json', 'utf8'));
const NATIVE = ['linux-x64', 'linuxmusl-x64', 'linux-arm64', 'win32-x64'];
const stage = 'release/package';
const app = `${stage}/pressa-app/app`;
const npm = (args: string[], cwd = '.'): string =>
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, {
    cwd,
    encoding: 'utf8',
    shell: process.platform === 'win32',
    stdio: ['ignore', 'pipe', 'inherit'],
  });

rmSync('release', { recursive: true, force: true });
mkdirSync(app, { recursive: true });
execFileSync(process.execPath, ['node_modules/astro/bin/astro.mjs', 'build', '--outDir', `${app}/dist`], {
  stdio: 'inherit',
  env: { ...process.env, PRESSA_PACKAGE: '1', SITE_URL: '', ASTRO_TELEMETRY_DISABLED: '1' },
});
// A package signed with another key, such as one for trials, has to trust that key, or it would refuse its own files and updates.
const trusted = process.env.RELEASE_PUBLIC || PUBLIC_KEY;
if (trusted !== PUBLIC_KEY)
  for (const name of readdirSync(`${app}/dist/server`, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('.mjs'))) {
    const code = readFileSync(`${app}/dist/server/${name}`, 'utf8');
    if (code.includes(PUBLIC_KEY)) writeFileSync(`${app}/dist/server/${name}`, code.replaceAll(PUBLIC_KEY, trusted));
  }

// Libraries that stay outside of the bundle, in the exact versions of the lock file.
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages;
const outside = ['sharp', 'mysql2', 'pg', 'nodemailer', 'sanitize-html', 'ssh2', 'pdfkit'].filter((name) => dependencies[name]);
writeFileSync(
  `${app}/package.json`,
  JSON.stringify(
    {
      name: 'pressa-app',
      private: true,
      type: 'module',
      dependencies: Object.fromEntries(outside.map((name) => [name, lock[`node_modules/${name}`].version])),
    },
    null,
    2,
  ),
);
npm(['install', '--omit=dev', '--omit=optional', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock'], app);
const natives = JSON.parse(readFileSync(`${app}/node_modules/sharp/package.json`, 'utf8')).optionalDependencies as Record<string, string>;
for (const [name, wanted] of Object.entries(natives)) {
  if (!NATIVE.some((platform) => name.endsWith(platform))) continue;
  const [{ filename }] = JSON.parse(npm(['pack', `${name}@${wanted}`, '--json', '--pack-destination', '.'], app));
  const target = `${app}/node_modules/${name}`;
  mkdirSync(target, { recursive: true });
  execFileSync('tar', ['-xzf', filename, '-C', `node_modules/${name}`, '--strip-components=1'], { cwd: app });
  rmSync(`${app}/${filename}`);
}

// Node.js for hostings without it: the newest release of the line, with its official digests.
const line = `https://nodejs.org/dist/latest-v26.x/`;
const sums = (await (await fetch(`${line}SHASUMS256.txt`, { signal: AbortSignal.timeout(60_000) })).text())
  .split('\n')
  .map((row) => row.trim().split(/\s+/));
const nodeVersion = sums.map(([, name]) => name?.match(/^node-(v[\d.]+)-/)?.[1]).find(Boolean);
const build = (platform: string, ending: string): [string, string] => {
  const row = sums.find(([, name]) => name === `node-${nodeVersion}-${platform}.${ending}`);
  if (!row) throw new Error(`No Node.js build for ${platform}`);
  return [row[1], row[0]];
};
writeFileSync(
  `${stage}/pressa-app/node.json`,
  JSON.stringify(
    {
      url: `https://nodejs.org/dist/${nodeVersion}/`,
      files: {
        'linux-x64': build('linux-x64', 'tar.gz'),
        'linux-arm64': build('linux-arm64', 'tar.gz'),
        'win-x64': build('win-x64', 'zip'),
      },
    },
    null,
    2,
  ),
);

writeFileSync(`${stage}/pressa-app/version.json`, JSON.stringify({ version }));
for (const [from, to] of [
  ['index.php', 'index.php'],
  ['.htaccess', '.htaccess'],
  ['user.ini', '.user.ini'],
  ['server.mjs', 'pressa-app/server.mjs'],
  ['deny.htaccess', 'pressa-app/.htaccess'],
  ['assets.htaccess', 'pressa-app/app/dist/client/_astro/.htaccess'],
])
  cpSync(`hosting/${from}`, `${stage}/${to}`);
if (existsSync('LICENSE')) cpSync('LICENSE', `${stage}/pressa-app/LICENSE`);

// Everything the package is made of, in the CycloneDX format that scanners of known flaws read.
const parts = JSON.parse(npm(['sbom', '--sbom-format', 'cyclonedx', '--sbom-type', 'application', '--omit', 'dev', '--package-lock-only']));
// npm names the project after its folder.
parts.metadata.component = {
  type: 'application',
  name: 'pressa',
  version,
  'bom-ref': parts.metadata.component['bom-ref'],
  purl: `pkg:github/beziworld/pressa@${version}`,
};
parts.components.push({
  type: 'platform',
  name: 'node',
  version: nodeVersion!.slice(1),
  'bom-ref': `node@${nodeVersion!.slice(1)}`,
  purl: `pkg:generic/node@${nodeVersion!.slice(1)}`,
});
const components = Buffer.from(JSON.stringify(parts, null, 1));
// It lies in the folder that an update replaces as a whole, so it is covered by the signed list of files and always describes the installed version.
writeFileSync(`${app}/sbom.cdx.json`, components);

/** Writes a plain zip; the archive has far fewer files and bytes than the limits of the format. */
function zipFile(entries: { name: string; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const index: Buffer[] = [];
  let offset = 0;
  for (const { name, data } of entries) {
    const title = Buffer.from(name);
    const packed = deflateRawSync(data, { level: 9 });
    const fields = Buffer.alloc(26);
    fields.writeUInt16LE(20, 0);
    fields.writeUInt16LE(0x0800, 2);
    fields.writeUInt16LE(8, 4);
    fields.writeUInt16LE(0x5c21, 8);
    fields.writeUInt32LE(crc32(data), 10);
    fields.writeUInt32LE(packed.length, 14);
    fields.writeUInt32LE(data.length, 18);
    fields.writeUInt16LE(title.length, 22);
    const tail = Buffer.alloc(14);
    // Regular file with permissions 644.
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6);
    tail.writeUInt32LE(offset, 10);
    index.push(Buffer.concat([Buffer.from('PK\x01\x02'), Buffer.from([20, 3]), fields, tail, title]));
    parts.push(Buffer.from('PK\x03\x04'), fields, title, packed);
    offset += 30 + title.length + packed.length;
  }
  const directory = Buffer.concat(index);
  const end = Buffer.alloc(18);
  end.writeUInt16LE(entries.length, 4);
  end.writeUInt16LE(entries.length, 6);
  end.writeUInt32LE(directory.length, 8);
  end.writeUInt32LE(offset, 12);
  return Buffer.concat([...parts, directory, Buffer.from('PK\x05\x06'), end]);
}

const NEEDLESS = /(\.map|\.d\.[cm]?ts|\.md|\.markdown|\/\.package-lock\.json)$/i;
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const file = `${dir}/${name}`;
    return statSync(file).isDirectory() ? files(file) : [file];
  });
for (const file of files(stage)) if (file.includes('/node_modules/') && NEEDLESS.test(file)) rmSync(file);
const list = files(stage).map((file) => ({ name: file.slice(stage.length + 1), data: readFileSync(file) }));
const key = process.env.RELEASE_KEY || (process.env.RELEASE_KEY_FILE ? readFileSync(process.env.RELEASE_KEY_FILE, 'utf8') : '');
const signed = (data: Buffer): string => sign(null, data, createPrivateKey(key)).toString('base64');
/** Writes one package: the files, a list of them for the running site, and the signatures. */
function pack(base: string, content: { name: string; data: Buffer }[], zip = true): void {
  // A running site compares its files with this list.
  const known = Buffer.from(listFiles(version, content));
  const whole = [
    ...content,
    { name: `pressa-app/${FILE_LIST}`, data: known },
    ...(key ? [{ name: `pressa-app/${FILE_LIST}.sig`, data: Buffer.from(signed(known)) }] : []),
  ];
  const archive = gzipSync(tarFile(whole), { level: 9 });
  writeFileSync(`${base}.tar.gz`, archive);
  if (zip) writeFileSync(`${base}.zip`, zipFile(whole));
  if (key) writeFileSync(`${base}.tar.gz.sig`, signed(archive));
}
const base = `release/pressa-${version}`;
pack(base, list);

/** For a server without the internet: the same package with Node.js inside, for example `npm run package -- --offline linux-x64`. */
const offline = process.argv.flatMap((word, at) => (word === '--offline' ? [process.argv[at + 1]] : []));
for (const platform of offline) {
  const { url, files: builds } = JSON.parse(readFileSync(`${stage}/pressa-app/node.json`, 'utf8')) as {
    url: string;
    files: Record<string, [string, string]>;
  };
  if (!builds[platform]) throw new Error(`Offline packages can be made for ${Object.keys(builds).join(', ')}`);
  const [name, digest] = builds[platform];
  const bytes = Buffer.from(await (await fetch(url + name, { signal: AbortSignal.timeout(600_000) })).arrayBuffer());
  if (createHash('sha256').update(bytes).digest('hex') !== digest) throw new Error(`The digest of ${name} does not match`);
  writeFileSync(`release/${name}`, bytes);
  const inner = `${name.replace(/\.(tar\.gz|zip)$/, '')}/${platform.startsWith('win') ? 'node.exe' : 'bin/node'}`;
  if (name.endsWith('.zip') && process.platform !== 'win32') execFileSync('unzip', ['-q', name, inner], { cwd: 'release' });
  // The one that comes with Windows reads both kinds of archives.
  else
    execFileSync(process.platform === 'win32' ? `${process.env.SystemRoot}\\System32\\tar.exe` : 'tar', ['-xf', name, inner], {
      cwd: 'release',
    });
  pack(`${base}-with-node-${platform}`, [
    ...list,
    { name: `pressa-app/node/${platform.startsWith('win') ? 'node.exe' : 'bin/node'}`, data: readFileSync(`release/${inner}`) },
  ]);
  rmSync(`release/${name}`);
  rmSync(`release/${inner.split('/')[0]}`, { recursive: true });
}
// One file that checks a hosting and installs the package from it.
writeFileSync('release/pressa-setup.php', readFileSync('hosting/pressa-setup.php', 'utf8').replace('@@KEY@@', trusted));
writeFileSync(`${base}.cdx.json`, components);
if (key) writeFileSync(`${base}.cdx.json.sig`, signed(components));
console.log(
  `${base}.zip, ${list.length} files, ${(statSync(`${base}.zip`).size / 1048576).toFixed(1)} MB, Node.js ${nodeVersion}${key ? ', signed' : ', not signed'}`,
);
